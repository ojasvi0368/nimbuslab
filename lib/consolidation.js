import {
  HOST_POWER_ACTIVE_W,
  HOST_POWER_IDLE_W,
  ELECTRICITY_RATE_PER_KWH,
} from '../config/system-parameters.js';
import { transaction } from './db.js';
import { loadHostsWithUsage } from './capacity.js';
import { planConsolidation } from './placement.js';
import { appendEvent, EVENT } from './events.js';

/**
 * Consolidation (bonus feature).
 *
 * Over time a pool fragments: VMs are created and destroyed, and what is
 * left is a little load spread thinly over every host. Consolidation packs
 * the running VMs back onto as few hosts as possible and powers the empty
 * ones off.
 *
 * This is the lever that makes a cloud provider's economics work. Idle
 * hardware still burns power; turning it off is real money saved, and it is
 * only possible because the workload is virtualised and can be moved.
 *
 * The plan is computed by the pure function planConsolidation() in
 * placement.js; this module applies it and records what happened.
 */

export async function runConsolidation(actor, { dryRun = false } = {}) {
  return transaction(async (client) => {
    const before = await loadHostsWithUsage(client);
    const { rows: runningVms } = await client.query(
      `SELECT id, name, vcpu, ram_gb, host_id FROM vms WHERE state = 'RUNNING'`
    );

    const plan = planConsolidation(before, runningVms);

    const hostsOnBefore = before.filter((h) => h.poweredOn).length;
    const hostsToPowerOff = plan.emptyHostIds.filter((id) => {
      const host = before.find((h) => Number(h.id) === Number(id));
      return host && host.poweredOn;
    });

    const savings = estimateSavings(hostsToPowerOff.length);

    const summary = {
      dryRun,
      hostsOnBefore,
      hostsOnAfter: hostsOnBefore - hostsToPowerOff.length,
      migrations: plan.migrations.map((m) => ({
        ...m,
        fromHostName: nameOf(before, m.fromHostId),
        toHostName: nameOf(before, m.toHostId),
      })),
      hostsPoweredOff: hostsToPowerOff.map((id) => ({ id, name: nameOf(before, id) })),
      unplaceable: plan.unplaceable.map((vm) => vm.name),
      savings,
    };

    if (dryRun) return summary;

    for (const migration of plan.migrations) {
      await client.query('UPDATE vms SET host_id = $1 WHERE id = $2', [
        migration.toHostId,
        migration.vmId,
      ]);

      const vm = await oneRow(client, 'SELECT tenant_id FROM vms WHERE id = $1', [migration.vmId]);
      await appendEvent(client, {
        type: EVENT.VM_MIGRATED,
        tenantId: vm?.tenant_id ?? null,
        vmId: migration.vmId,
        hostId: migration.toHostId,
        actor,
        detail: {
          vmName: migration.vmName,
          fromHostName: nameOf(before, migration.fromHostId),
          toHostName: nameOf(before, migration.toHostId),
          automatic: true,
          why: 'consolidation',
        },
      });
    }

    for (const hostId of hostsToPowerOff) {
      await client.query('UPDATE hosts SET powered_on = FALSE WHERE id = $1', [hostId]);
      await appendEvent(client, {
        type: EVENT.HOST_POWERED_OFF,
        hostId,
        actor,
        detail: { hostName: nameOf(before, hostId) },
      });
    }

    await appendEvent(client, {
      type: EVENT.CONSOLIDATION_RUN,
      actor,
      detail: {
        migrations: plan.migrations.length,
        hostsPoweredOff: hostsToPowerOff.length,
        wattsSaved: savings.wattsSaved,
      },
    });

    return summary;
  });
}

/** Power a host back on so the scheduler may use it again. */
export async function powerOnHost(hostId, actor) {
  return transaction(async (client) => {
    const host = await oneRow(client, 'SELECT id, name, powered_on FROM hosts WHERE id = $1', [
      hostId,
    ]);
    if (!host) return null;
    if (host.powered_on) return { host, changed: false };

    await client.query('UPDATE hosts SET powered_on = TRUE WHERE id = $1', [hostId]);
    await appendEvent(client, {
      type: EVENT.HOST_POWERED_ON,
      hostId,
      actor,
      detail: { hostName: host.name },
    });
    return { host, changed: true };
  });
}

/**
 * What powering off N hosts is worth.
 *
 * A host that is powered off draws nothing instead of its idle draw, so the
 * saving per host is HOST_POWER_IDLE_W. Both wattages and the tariff live
 * in the config file; they are stated assumptions, not measurements.
 */
export function estimateSavings(hostsPoweredOff) {
  const wattsSaved = hostsPoweredOff * HOST_POWER_IDLE_W;
  const kwhPerDay = (wattsSaved * 24) / 1000;
  return {
    hostsPoweredOff,
    wattsSaved,
    kwhPerDay: Math.round(kwhPerDay * 100) / 100,
    kwhPerMonth: Math.round(kwhPerDay * 30 * 100) / 100,
    rupeesPerMonth: Math.round(kwhPerDay * 30 * ELECTRICITY_RATE_PER_KWH * 100) / 100,
    assumptions: {
      idleWattsPerHost: HOST_POWER_IDLE_W,
      activeWattsPerHost: HOST_POWER_ACTIVE_W,
      rupeesPerKwh: ELECTRICITY_RATE_PER_KWH,
    },
  };
}

function nameOf(hosts, hostId) {
  return hosts.find((h) => Number(h.id) === Number(hostId))?.name ?? 'unassigned';
}

async function oneRow(client, sql, params) {
  const { rows } = await client.query(sql, params);
  return rows[0] ?? null;
}
