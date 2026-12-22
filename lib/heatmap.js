import { HEATMAP_HOURS } from '../config/system-parameters.js';
import { virtualVcpu, virtualRamGb } from './capacity.js';
import { EVENT } from './events.js';

/**
 * Host utilisation heatmap (bonus feature).
 *
 * No extra table and no background sampler. The event log already contains
 * everything needed to know which VM was running on which host at any past
 * moment, so the history is *reconstructed* by replaying it. That is the
 * real payoff of keeping an append-only log: a question nobody thought to
 * record the answer to can still be answered later.
 *
 * For each VM the log is turned into a list of [start, end) intervals, each
 * tagged with the host it was on. A migration ends one interval and starts
 * another on the new host without ending the billable period. Each hourly
 * bucket then gets the time-weighted average of the vCPU and RAM in use.
 */

const HOUR_MS = 3_600_000;

/** Turn one VM's event stream into host-tagged running intervals. */
export function buildResidencyIntervals(events, now) {
  const intervals = [];
  let runningSince = null;
  let currentHostId = null;

  for (const event of events) {
    const at = new Date(event.at);

    switch (event.type) {
      case EVENT.VM_STARTED:
        if (runningSince === null) {
          runningSince = at;
          currentHostId = event.host_id;
        }
        break;

      case EVENT.VM_MIGRATED:
        // Live migration: the VM keeps running, but on a different host
        // from this instant on.
        if (runningSince !== null) {
          intervals.push({ start: runningSince, end: at, hostId: currentHostId });
          runningSince = at;
        }
        currentHostId = event.host_id;
        break;

      case EVENT.VM_STOPPED:
      case EVENT.VM_TERMINATED:
        if (runningSince !== null) {
          intervals.push({ start: runningSince, end: at, hostId: currentHostId });
          runningSince = null;
        }
        break;

      default:
        break;
    }
  }

  if (runningSince !== null) {
    intervals.push({ start: runningSince, end: now, hostId: currentHostId });
  }

  return intervals;
}

/** Overlap in milliseconds between [aStart, aEnd) and [bStart, bEnd). */
function overlapMs(aStart, aEnd, bStart, bEnd) {
  const start = Math.max(aStart.getTime(), bStart.getTime());
  const end = Math.min(aEnd.getTime(), bEnd.getTime());
  return Math.max(0, end - start);
}

/**
 * Build the heatmap.
 *
 * @returns buckets newest-last, each with a per-host average utilisation
 *          percentage for CPU and RAM.
 */
export async function buildHeatmap(client, { hours = HEATMAP_HOURS, tenantId = null } = {}) {
  const now = new Date();
  // Align to the top of the current hour so bucket labels are clean.
  const end = new Date(Math.ceil(now.getTime() / HOUR_MS) * HOUR_MS);
  const start = new Date(end.getTime() - hours * HOUR_MS);

  const { rows: hosts } = await client.query(
    'SELECT id, name, physical_cores, physical_ram_gb FROM hosts ORDER BY id'
  );

  const { rows: vms } = await client.query(
    tenantId
      ? 'SELECT id, vcpu, ram_gb FROM vms WHERE tenant_id = $1'
      : 'SELECT id, vcpu, ram_gb FROM vms',
    tenantId ? [tenantId] : []
  );
  if (vms.length === 0) return emptyHeatmap(hosts, start, hours);

  const vmIds = vms.map((vm) => vm.id);
  const vmById = new Map(vms.map((vm) => [vm.id, vm]));

  const { rows: events } = await client.query(
    `SELECT vm_id, type, host_id, at
       FROM events
      WHERE vm_id = ANY($1::int[])
        AND type = ANY($2::text[])
      ORDER BY vm_id, at, id`,
    [vmIds, [EVENT.VM_STARTED, EVENT.VM_STOPPED, EVENT.VM_TERMINATED, EVENT.VM_MIGRATED]]
  );

  const eventsByVm = new Map(vmIds.map((id) => [id, []]));
  for (const event of events) eventsByVm.get(event.vm_id)?.push(event);

  // vCPU-ms and GB-ms accumulated per host per bucket.
  const accumulator = new Map();
  const keyOf = (hostId, bucket) => `${hostId}:${bucket}`;

  for (const vm of vms) {
    const intervals = buildResidencyIntervals(eventsByVm.get(vm.id) ?? [], now);

    for (const interval of intervals) {
      if (interval.hostId == null) continue;
      if (interval.end <= start || interval.start >= end) continue;

      for (let bucket = 0; bucket < hours; bucket += 1) {
        const bucketStart = new Date(start.getTime() + bucket * HOUR_MS);
        const bucketEnd = new Date(bucketStart.getTime() + HOUR_MS);
        const ms = overlapMs(interval.start, interval.end, bucketStart, bucketEnd);
        if (ms === 0) continue;

        const key = keyOf(interval.hostId, bucket);
        const cell = accumulator.get(key) ?? { vcpuMs: 0, ramMs: 0 };
        cell.vcpuMs += ms * vmById.get(vm.id).vcpu;
        cell.ramMs += ms * vmById.get(vm.id).ram_gb;
        accumulator.set(key, cell);
      }
    }
  }

  const rows = hosts.map((host) => {
    const capacityVcpu = virtualVcpu(host);
    const capacityRam = virtualRamGb(host);

    const cells = [];
    for (let bucket = 0; bucket < hours; bucket += 1) {
      const cell = accumulator.get(keyOf(host.id, bucket)) ?? { vcpuMs: 0, ramMs: 0 };
      // Average over the whole hour, so an hour with one VM running for
      // thirty minutes reads as half that VM's load, not all of it.
      const avgVcpu = cell.vcpuMs / HOUR_MS;
      const avgRam = cell.ramMs / HOUR_MS;
      cells.push({
        bucket,
        at: new Date(start.getTime() + bucket * HOUR_MS).toISOString(),
        cpuPercent: Math.round((avgVcpu / capacityVcpu) * 100),
        ramPercent: Math.round((avgRam / capacityRam) * 100),
        avgVcpu: Math.round(avgVcpu * 100) / 100,
        avgRamGb: Math.round(avgRam * 100) / 100,
      });
    }

    return { hostId: host.id, hostName: host.name, cells };
  });

  return { from: start.toISOString(), to: end.toISOString(), hours, rows };
}

function emptyHeatmap(hosts, start, hours) {
  return {
    from: start.toISOString(),
    to: new Date(start.getTime() + hours * HOUR_MS).toISOString(),
    hours,
    rows: hosts.map((host) => ({
      hostId: host.id,
      hostName: host.name,
      cells: Array.from({ length: hours }, (_, bucket) => ({
        bucket,
        at: new Date(start.getTime() + bucket * HOUR_MS).toISOString(),
        cpuPercent: 0,
        ramPercent: 0,
        avgVcpu: 0,
        avgRamGb: 0,
      })),
    })),
  };
}
