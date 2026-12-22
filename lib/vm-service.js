import {
  MAX_VCPU_PER_VM,
  MAX_RAM_GB_PER_VM,
  MIN_VCPU_PER_VM,
  MIN_RAM_GB_PER_VM,
  VIRTUAL_VCPU_PER_HOST,
  VIRTUAL_RAM_GB_PER_HOST,
} from '../config/system-parameters.js';
import { transaction } from './db.js';
import { loadHostsWithUsage, hostFits } from './capacity.js';
import { choosePlacement } from './placement.js';
import { appendEvent, EVENT } from './events.js';
import { HttpError } from './auth.js';
import { getPlacementPolicy } from './settings.js';

/**
 * The VM lifecycle.
 *
 * RUNNING -> STOPPED -> RUNNING -> ... -> TERMINATED
 *
 * Every transition is a transaction: capacity is read and the change is
 * written inside the same transaction, so two requests arriving together
 * cannot both claim the last free slot on a host.
 *
 * Every transition also writes an event. Because the event is written by
 * the same transaction as the state change, the log can never disagree
 * with the database - and the bill, which is built from the log, can never
 * disagree with what actually happened.
 */

/** Reject obviously impossible requests before touching the database. */
export function validateVmShape(vcpu, ramGb) {
  if (!Number.isInteger(vcpu) || !Number.isInteger(ramGb)) {
    throw new HttpError(400, 'vCPU and RAM must be whole numbers.');
  }
  if (vcpu < MIN_VCPU_PER_VM || ramGb < MIN_RAM_GB_PER_VM) {
    throw new HttpError(
      400,
      `A VM needs at least ${MIN_VCPU_PER_VM} vCPU and ${MIN_RAM_GB_PER_VM} GB RAM.`
    );
  }
  if (vcpu > MAX_VCPU_PER_VM) {
    throw new HttpError(
      400,
      `A VM cannot ask for ${vcpu} vCPU: one host offers only ${VIRTUAL_VCPU_PER_HOST} vCPU after overcommit, and a VM cannot span two hosts.`
    );
  }
  if (ramGb > MAX_RAM_GB_PER_VM) {
    throw new HttpError(
      400,
      `A VM cannot ask for ${ramGb} GB RAM: one host has only ${VIRTUAL_RAM_GB_PER_HOST} GB, and RAM is never overcommitted.`
    );
  }
}

/**
 * Create a VM and place it on a host.
 *
 * A new VM starts in RUNNING, which is how a real IaaS console behaves:
 * "create" means "boot". Two events are written - VM_CREATED, which records
 * the placement decision, and VM_STARTED, which opens the first billable
 * period.
 */
export async function createVm({ name, tenantId, vcpu, ramGb, imageId, actor, groupId = null }) {
  validateVmShape(vcpu, ramGb);

  const trimmed = String(name ?? '').trim();
  if (!trimmed) throw new HttpError(400, 'A VM needs a name.');
  if (trimmed.length > 60) throw new HttpError(400, 'A VM name must be 60 characters or fewer.');

  return transaction(async (client) => {
    const image = await one(
      client,
      'SELECT id, name, min_ram_gb FROM images WHERE id = $1',
      [imageId]
    );
    if (!image) throw new HttpError(400, 'That OS image does not exist.');
    if (ramGb < image.min_ram_gb) {
      throw new HttpError(
        400,
        `The ${image.name} image needs at least ${image.min_ram_gb} GB RAM; ${ramGb} GB was requested.`
      );
    }

    const tenant = await one(client, 'SELECT id, name FROM tenants WHERE id = $1', [tenantId]);
    if (!tenant) throw new HttpError(400, 'That tenant does not exist.');

    const clash = await one(
      client,
      `SELECT id FROM vms WHERE tenant_id = $1 AND name = $2 AND state <> 'TERMINATED'`,
      [tenantId, trimmed]
    );
    if (clash) {
      throw new HttpError(409, `This tenant already has a VM called "${trimmed}".`);
    }

    const policy = await getPlacementPolicy(client);
    const hosts = await loadHostsWithUsage(client);
    const { host, reason } = choosePlacement(hosts, vcpu, ramGb, policy);

    if (!host) {
      // A rejection is still something that happened, so it is logged. The
      // admin can see demand the pool could not serve - that is the signal
      // to add capacity.
      await appendEvent(client, {
        type: EVENT.VM_PLACEMENT_REJECTED,
        tenantId,
        actor,
        detail: { vmName: trimmed, vcpu, ramGb, reason, policy },
      });
      throw new HttpError(409, reason, { code: 'PLACEMENT_REJECTED', policy });
    }

    const vm = await one(
      client,
      `INSERT INTO vms (name, tenant_id, host_id, image_id, vcpu, ram_gb, state, cpu_util_percent)
       VALUES ($1, $2, $3, $4, $5, $6, 'RUNNING', 0)
       RETURNING *`,
      [trimmed, tenantId, host.id, image.id, vcpu, ramGb]
    );

    const detail = {
      vmName: vm.name,
      vcpu,
      ramGb,
      hostName: host.name,
      policy,
      image: image.name,
      freeOnHostBefore: { vcpu: host.free.vcpu, ramGb: host.free.ramGb },
    };

    await appendEvent(client, {
      type: EVENT.VM_CREATED,
      tenantId,
      vmId: vm.id,
      hostId: host.id,
      actor,
      detail,
    });
    await appendEvent(client, {
      type: EVENT.VM_STARTED,
      tenantId,
      vmId: vm.id,
      hostId: host.id,
      actor,
      detail: { vmName: vm.name, hostName: host.name },
    });

    if (groupId) {
      await client.query(
        'INSERT INTO scaling_group_members (group_id, vm_id) VALUES ($1, $2)',
        [groupId, vm.id]
      );
    }

    return { vm, host, policy };
  });
}

/**
 * Start a stopped VM.
 *
 * The interesting case the problem statement calls out: while the VM was
 * stopped its resources were released, so another VM may have taken them.
 * If the VM's own host no longer has room we try to migrate it somewhere
 * that does, and only reject if the whole pool is full.
 */
export async function startVm(vmId, actor) {
  return transaction(async (client) => {
    const vm = await lockVm(client, vmId);

    if (vm.state === 'RUNNING') throw new HttpError(409, `"${vm.name}" is already running.`);
    if (vm.state === 'TERMINATED') {
      throw new HttpError(409, `"${vm.name}" has been terminated and cannot be started.`);
    }

    const hosts = await loadHostsWithUsage(client);
    const currentHost = hosts.find((h) => Number(h.id) === Number(vm.host_id));

    let targetHost = currentHost;
    let migrated = false;

    if (!currentHost || !hostFits(currentHost, vm.vcpu, vm.ram_gb)) {
      const policy = await getPlacementPolicy(client);
      const exclude = currentHost ? [currentHost.id] : [];
      const { host, reason } = choosePlacement(hosts, vm.vcpu, vm.ram_gb, policy, exclude);

      if (!host) {
        const where = currentHost
          ? `Host ${currentHost.name} no longer has ${vm.vcpu} vCPU and ${vm.ram_gb} GB free, and no other host can take it. `
          : '';
        throw new HttpError(409, `${where}${reason}`, { code: 'RESTART_REJECTED' });
      }

      targetHost = host;
      migrated = true;
    }

    await client.query('UPDATE vms SET state = $1, host_id = $2 WHERE id = $3', [
      'RUNNING',
      targetHost.id,
      vm.id,
    ]);

    if (migrated) {
      await appendEvent(client, {
        type: EVENT.VM_MIGRATED,
        tenantId: vm.tenant_id,
        vmId: vm.id,
        hostId: targetHost.id,
        actor,
        detail: {
          vmName: vm.name,
          fromHostName: currentHost ? currentHost.name : 'unassigned',
          toHostName: targetHost.name,
          automatic: true,
          why: 'the original host no longer had room at restart',
        },
      });
    }

    await appendEvent(client, {
      type: EVENT.VM_STARTED,
      tenantId: vm.tenant_id,
      vmId: vm.id,
      hostId: targetHost.id,
      actor,
      detail: { vmName: vm.name, hostName: targetHost.name },
    });

    return { vm: { ...vm, state: 'RUNNING', host_id: targetHost.id }, host: targetHost, migrated };
  });
}

/**
 * Stop a VM.
 * It keeps its host assignment but releases vCPU and RAM, and its billable
 * period closes here.
 */
export async function stopVm(vmId, actor) {
  return transaction(async (client) => {
    const vm = await lockVm(client, vmId);

    if (vm.state === 'STOPPED') throw new HttpError(409, `"${vm.name}" is already stopped.`);
    if (vm.state === 'TERMINATED') throw new HttpError(409, `"${vm.name}" has been terminated.`);

    await client.query(
      'UPDATE vms SET state = $1, cpu_util_percent = 0 WHERE id = $2',
      ['STOPPED', vm.id]
    );

    const host = await one(client, 'SELECT name FROM hosts WHERE id = $1', [vm.host_id]);

    await appendEvent(client, {
      type: EVENT.VM_STOPPED,
      tenantId: vm.tenant_id,
      vmId: vm.id,
      hostId: vm.host_id,
      actor,
      detail: {
        vmName: vm.name,
        hostName: host?.name ?? 'unknown',
        vcpu: vm.vcpu,
        ramGb: vm.ram_gb,
      },
    });

    return { vm: { ...vm, state: 'STOPPED' } };
  });
}

/**
 * Terminate a VM for good.
 * The row stays so the bill keeps its history; only the state changes.
 */
export async function terminateVm(vmId, actor) {
  return transaction(async (client) => {
    const vm = await lockVm(client, vmId);
    if (vm.state === 'TERMINATED') throw new HttpError(409, `"${vm.name}" is already terminated.`);

    await client.query(
      'UPDATE vms SET state = $1, cpu_util_percent = 0 WHERE id = $2',
      ['TERMINATED', vm.id]
    );
    await client.query('DELETE FROM scaling_group_members WHERE vm_id = $1', [vm.id]);

    await appendEvent(client, {
      type: EVENT.VM_TERMINATED,
      tenantId: vm.tenant_id,
      vmId: vm.id,
      hostId: vm.host_id,
      actor,
      detail: { vmName: vm.name, wasRunning: vm.state === 'RUNNING' },
    });

    return { vm: { ...vm, state: 'TERMINATED' } };
  });
}

/**
 * Live migration: move a running VM to another host.
 *
 * "Live" because the VM is never stopped, so no billable period closes and
 * no event pair opens or closes - only a VM_MIGRATED record is written. The
 * move is allowed only if the target genuinely has room, which is checked
 * inside the transaction against freshly read capacity.
 */
export async function migrateVm(vmId, targetHostId, actor) {
  return transaction(async (client) => {
    const vm = await lockVm(client, vmId);

    if (vm.state !== 'RUNNING') {
      throw new HttpError(
        409,
        `Only a running VM can be live-migrated. "${vm.name}" is ${vm.state.toLowerCase()}.`
      );
    }
    if (Number(vm.host_id) === Number(targetHostId)) {
      throw new HttpError(400, `"${vm.name}" is already on that host.`);
    }

    const hosts = await loadHostsWithUsage(client);
    const target = hosts.find((h) => Number(h.id) === Number(targetHostId));
    const source = hosts.find((h) => Number(h.id) === Number(vm.host_id));

    if (!target) throw new HttpError(404, 'That target host does not exist.');
    if (!target.poweredOn) {
      throw new HttpError(409, `Host ${target.name} is powered off. Power it on before migrating to it.`);
    }
    if (!hostFits(target, vm.vcpu, vm.ram_gb)) {
      throw new HttpError(
        409,
        `Host ${target.name} does not have room: "${vm.name}" needs ${vm.vcpu} vCPU and ${vm.ram_gb} GB, but ${target.name} has only ${target.free.vcpu} vCPU and ${target.free.ramGb} GB free.`
      );
    }

    await client.query('UPDATE vms SET host_id = $1 WHERE id = $2', [target.id, vm.id]);

    await appendEvent(client, {
      type: EVENT.VM_MIGRATED,
      tenantId: vm.tenant_id,
      vmId: vm.id,
      hostId: target.id,
      actor,
      detail: {
        vmName: vm.name,
        fromHostName: source ? source.name : 'unassigned',
        toHostName: target.name,
        automatic: false,
        vcpu: vm.vcpu,
        ramGb: vm.ram_gb,
      },
    });

    return { vm: { ...vm, host_id: target.id }, from: source, to: target };
  });
}

/**
 * Lock one VM row for the rest of the transaction.
 *
 * SELECT ... FOR UPDATE makes a second transaction touching the same VM
 * wait here, which is what stops a double-click from starting a VM twice
 * and opening two billable periods.
 */
async function lockVm(client, vmId) {
  const vm = await one(client, 'SELECT * FROM vms WHERE id = $1 FOR UPDATE', [vmId]);
  if (!vm) throw new HttpError(404, 'That VM does not exist.');
  return vm;
}

async function one(client, sql, params) {
  const { rows } = await client.query(sql, params);
  return rows[0] ?? null;
}
