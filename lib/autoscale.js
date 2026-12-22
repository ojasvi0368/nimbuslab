import { transaction, query } from './db.js';
import { appendEvent, EVENT } from './events.js';
import { createVm, stopVm } from './vm-service.js';
import { HttpError } from './auth.js';

/**
 * Auto-scaling groups (bonus feature).
 *
 * This is the "elasticity" half of the brief. A group owns a VM template
 * and a pair of CPU thresholds. When the average CPU across the group's
 * running VMs climbs above the scale-out threshold, another VM is created
 * from the template; when it falls below the scale-in threshold, one is
 * stopped. min_size and max_size bound the group so a runaway metric
 * cannot fill the pool.
 *
 * Where the CPU number comes from: a real console would read it from the
 * hypervisor's metrics agent. Here there is no real guest to measure, so
 * simulateLoad() writes a utilisation figure onto each VM and the scaler
 * reacts to that. The decision logic is identical either way - only the
 * source of the measurement is simulated, which is the same thing the
 * problem statement does with hosts and VMs themselves.
 *
 * Scaling decisions are deliberately one step at a time. Adding every VM
 * the metric might justify in a single pass is how real autoscalers
 * oscillate: the new capacity needs time to absorb load before the next
 * decision is taken.
 */

export async function listGroups(tenantId = null) {
  const rows = await query(
    `SELECT g.*,
            i.name AS image_name,
            t.name AS tenant_name,
            COUNT(m.vm_id) FILTER (WHERE v.state = 'RUNNING')::int AS running_members,
            COALESCE(ROUND(AVG(v.cpu_util_percent) FILTER (WHERE v.state = 'RUNNING')), 0)::int AS avg_cpu
       FROM scaling_groups g
       JOIN images i ON i.id = g.image_id
       JOIN tenants t ON t.id = g.tenant_id
       LEFT JOIN scaling_group_members m ON m.group_id = g.id
       LEFT JOIN vms v ON v.id = m.vm_id AND v.state <> 'TERMINATED'
      WHERE ($1::int IS NULL OR g.tenant_id = $1)
      GROUP BY g.id, i.name, t.name
      ORDER BY g.id`,
    [tenantId]
  );

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    image: row.image_name,
    imageId: row.image_id,
    templateVcpu: row.template_vcpu,
    templateRamGb: row.template_ram_gb,
    scaleOutCpuPct: row.scale_out_cpu_pct,
    scaleInCpuPct: row.scale_in_cpu_pct,
    minSize: row.min_size,
    maxSize: row.max_size,
    runningMembers: row.running_members,
    avgCpu: row.avg_cpu,
  }));
}

export async function createGroup(input, actor) {
  const {
    name,
    tenantId,
    imageId,
    templateVcpu,
    templateRamGb,
    scaleOutCpuPct,
    scaleInCpuPct,
    minSize,
    maxSize,
  } = input;

  if (!String(name ?? '').trim()) throw new HttpError(400, 'A scaling group needs a name.');
  if (scaleInCpuPct >= scaleOutCpuPct) {
    throw new HttpError(
      400,
      'The scale-in threshold must be below the scale-out threshold, otherwise the group would scale in and out on the same reading.'
    );
  }
  if (minSize < 0 || maxSize < minSize) {
    throw new HttpError(400, 'Maximum size must be at least the minimum size.');
  }

  const rows = await query(
    `INSERT INTO scaling_groups
       (name, tenant_id, image_id, template_vcpu, template_ram_gb,
        scale_out_cpu_pct, scale_in_cpu_pct, min_size, max_size)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [
      String(name).trim(),
      tenantId,
      imageId,
      templateVcpu,
      templateRamGb,
      scaleOutCpuPct,
      scaleInCpuPct,
      minSize,
      maxSize,
    ]
  );

  const group = rows[0];

  // Bring the group up to its minimum size immediately, so "min 1" really
  // means one VM is running from the moment the group exists.
  const created = [];
  for (let i = 0; i < group.min_size; i += 1) {
    created.push(await addMember(group, actor, i + 1));
  }

  return { group, created };
}

/**
 * Evaluate one group and take at most one scaling action.
 * Returns a description of what it decided and why.
 */
export async function evaluateGroup(groupId, actor) {
  const [group] = await query('SELECT * FROM scaling_groups WHERE id = $1', [groupId]);
  if (!group) throw new HttpError(404, 'That scaling group does not exist.');

  const members = await query(
    `SELECT v.id, v.name, v.state, v.cpu_util_percent
       FROM scaling_group_members m
       JOIN vms v ON v.id = m.vm_id
      WHERE m.group_id = $1 AND v.state <> 'TERMINATED'
      ORDER BY v.id`,
    [groupId]
  );

  const running = members.filter((vm) => vm.state === 'RUNNING');
  const size = running.length;
  const avgCpu = size
    ? Math.round(running.reduce((sum, vm) => sum + vm.cpu_util_percent, 0) / size)
    : 0;

  // Below the floor: grow regardless of the metric.
  if (size < group.min_size) {
    const vm = await addMember(group, actor, size + 1);
    return decision('SCALE_OUT', group, avgCpu, size, size + 1, 'the group was below its minimum size', vm);
  }

  if (avgCpu > group.scale_out_cpu_pct) {
    if (size >= group.max_size) {
      return decision('NONE', group, avgCpu, size, size, `average CPU ${avgCpu}% is above the ${group.scale_out_cpu_pct}% threshold, but the group is already at its maximum of ${group.max_size}`);
    }
    try {
      const vm = await addMember(group, actor, size + 1);
      return decision('SCALE_OUT', group, avgCpu, size, size + 1, `average CPU ${avgCpu}% is above the ${group.scale_out_cpu_pct}% threshold`, vm);
    } catch (error) {
      // The pool is full. An autoscaler that cannot get capacity has to say
      // so rather than fail silently - this is exactly the limit of
      // elasticity on a fixed private pool.
      return decision('BLOCKED', group, avgCpu, size, size, `scale-out was needed but the pool had no room: ${error.message}`);
    }
  }

  if (avgCpu < group.scale_in_cpu_pct && size > group.min_size) {
    const victim = running[running.length - 1];
    await stopVm(victim.id, actor);
    await recordScaling(EVENT.SCALE_IN, group, { avgCpu, newSize: size - 1, threshold: group.scale_in_cpu_pct, vmName: victim.name });
    return decision('SCALE_IN', group, avgCpu, size, size - 1, `average CPU ${avgCpu}% is below the ${group.scale_in_cpu_pct}% threshold`, victim);
  }

  return decision('NONE', group, avgCpu, size, size, `average CPU ${avgCpu}% is between the ${group.scale_in_cpu_pct}% and ${group.scale_out_cpu_pct}% thresholds`);
}

async function addMember(group, actor, ordinal) {
  const { vm } = await createVm({
    name: `${group.name}-${String(ordinal).padStart(2, '0')}-${Date.now().toString(36).slice(-4)}`,
    tenantId: group.tenant_id,
    vcpu: group.template_vcpu,
    ramGb: group.template_ram_gb,
    imageId: group.image_id,
    actor,
    groupId: group.id,
  });

  await recordScaling(EVENT.SCALE_OUT, group, {
    newSize: ordinal,
    vmName: vm.name,
    threshold: group.scale_out_cpu_pct,
  });

  return vm;
}

async function recordScaling(type, group, detail) {
  await transaction((client) =>
    appendEvent(client, {
      type,
      tenantId: group.tenant_id,
      actor: 'autoscaler',
      detail: { groupName: group.name, avgCpu: detail.avgCpu ?? null, ...detail },
    })
  );
}

function decision(action, group, avgCpu, from, to, reason, vm = null) {
  return {
    action,
    groupId: group.id,
    groupName: group.name,
    avgCpu,
    sizeBefore: from,
    sizeAfter: to,
    reason,
    vm: vm ? { id: vm.id, name: vm.name } : null,
  };
}

/**
 * Load simulator.
 *
 * Writes a CPU utilisation figure onto running VMs so the autoscaler has
 * something to react to during a demo. Either a flat percentage for every
 * VM, or a spread around a centre value.
 */
export async function simulateLoad({ tenantId = null, percent, spread = 0, actor }) {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new HttpError(400, 'Load must be a percentage between 0 and 100.');
  }

  const vms = await query(
    `SELECT id FROM vms
      WHERE state = 'RUNNING' AND ($1::int IS NULL OR tenant_id = $1)`,
    [tenantId]
  );

  for (const vm of vms) {
    const jitter = spread ? Math.round((Math.random() * 2 - 1) * spread) : 0;
    const value = Math.max(0, Math.min(100, Math.round(percent) + jitter));
    await query('UPDATE vms SET cpu_util_percent = $1 WHERE id = $2', [value, vm.id]);
  }

  await transaction((client) =>
    appendEvent(client, {
      type: EVENT.LOAD_SIMULATED,
      tenantId,
      actor,
      detail: { vmCount: vms.length, avgCpu: Math.round(percent) },
    })
  );

  return { updated: vms.length, percent: Math.round(percent) };
}
