import {
  RATE_PER_VCPU_HOUR,
  RATE_PER_GB_RAM_HOUR,
} from '../config/system-parameters.js';
import { BILLING_START_EVENTS, BILLING_STOP_EVENTS } from './events.js';

/**
 * Metering and billing.
 *
 * The problem statement is specific: a bill is worked out from the event
 * log, using the start and stop time of every Running period, and never
 * from "time since the VM was created". Those two give very different
 * answers - a VM created three days ago but run for twenty minutes owes
 * twenty minutes.
 *
 * So the algorithm here never looks at vms.created_at for money. It replays
 * the log, pairs each VM_STARTED with the VM_STOPPED or VM_TERMINATED that
 * follows it, and charges for the resulting intervals. A VM still running
 * has an open interval, which is charged up to "now".
 *
 * This is what "measured service" means in the NIST definition: usage is
 * metered, reported, and charged for, rather than estimated.
 */

/** Rupees per hour for a VM of this shape while it is running. */
export function hourlyRate(vcpu, ramGb) {
  return vcpu * RATE_PER_VCPU_HOUR + ramGb * RATE_PER_GB_RAM_HOUR;
}

/**
 * Turn one VM's events into a list of closed [start, end) Running periods.
 *
 * Defensive about a log that is not perfectly paired: a second START while
 * one is already open is ignored rather than opening a nested period, and a
 * STOP with nothing open is ignored rather than producing a negative
 * duration. An append-only log written inside transactions should never be
 * malformed, but a billing routine that can produce a negative charge is
 * worse than one that drops a stray row.
 */
export function buildRunningPeriods(events, { now = new Date() } = {}) {
  const periods = [];
  let openedAt = null;

  for (const event of events) {
    const at = new Date(event.at);

    if (BILLING_START_EVENTS.includes(event.type)) {
      if (openedAt === null) openedAt = at;
      continue;
    }

    if (BILLING_STOP_EVENTS.includes(event.type)) {
      if (openedAt !== null) {
        periods.push({ start: openedAt, end: at, open: false });
        openedAt = null;
      }
    }
  }

  // Still running: charge up to the moment the bill is produced.
  if (openedAt !== null) {
    periods.push({ start: openedAt, end: now, open: true });
  }

  return periods;
}

/**
 * Clip a period to the billing window, so a bill for one month does not
 * charge for hours that fell in another.
 * Returns null when the period lies entirely outside the window.
 */
function clip(period, from, to) {
  const start = from && period.start < from ? from : period.start;
  const end = to && period.end > to ? to : period.end;
  if (end <= start) return null;
  return { ...period, start, end };
}

/** Exact hours between two dates, not rounded: billing is per second. */
export function hoursBetween(start, end) {
  return (end.getTime() - start.getTime()) / 3_600_000;
}

/** Round money to paise. Floating point must never leak into a total. */
export function toRupees(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Build a bill for one tenant.
 *
 * @param client   pool or transaction client
 * @param tenantId the tenant to bill
 * @param options  { from, to } optional Date window; omitted means all time
 */
export async function buildTenantBill(client, tenantId, { from = null, to = null } = {}) {
  const now = new Date();
  const windowEnd = to ?? now;

  // Every VM the tenant has ever had, terminated ones included: a bill must
  // still show what a deleted VM cost.
  const { rows: vms } = await client.query(
    `SELECT v.id, v.name, v.vcpu, v.ram_gb, v.state, v.created_at,
            h.name AS host_name, i.name AS image_name
       FROM vms v
       LEFT JOIN hosts h  ON h.id = v.host_id
       LEFT JOIN images i ON i.id = v.image_id
      WHERE v.tenant_id = $1
      ORDER BY v.id`,
    [tenantId]
  );

  if (vms.length === 0) {
    return emptyBill(tenantId, from, windowEnd);
  }

  // One query for all the billing events of all the tenant's VMs, rather
  // than one query per VM.
  const vmIds = vms.map((vm) => vm.id);
  const { rows: events } = await client.query(
    `SELECT vm_id, type, at
       FROM events
      WHERE vm_id = ANY($1::int[])
        AND type = ANY($2::text[])
      ORDER BY vm_id, at, id`,
    [vmIds, [...BILLING_START_EVENTS, ...BILLING_STOP_EVENTS]]
  );

  const eventsByVm = new Map(vmIds.map((id) => [id, []]));
  for (const event of events) eventsByVm.get(event.vm_id)?.push(event);

  const lines = [];
  let totalVcpuHours = 0;
  let totalRamGbHours = 0;
  let total = 0;

  for (const vm of vms) {
    const rawPeriods = buildRunningPeriods(eventsByVm.get(vm.id) ?? [], { now: windowEnd });

    const periods = rawPeriods
      .map((period) => clip(period, from, windowEnd))
      .filter(Boolean)
      .map((period) => {
        const hours = hoursBetween(period.start, period.end);
        return {
          start: period.start.toISOString(),
          end: period.end.toISOString(),
          open: period.open,
          hours: Math.round(hours * 10000) / 10000,
          cost: toRupees(hours * hourlyRate(vm.vcpu, vm.ram_gb)),
        };
      });

    const runningHours = periods.reduce((sum, p) => sum + p.hours, 0);
    const vcpuHours = runningHours * vm.vcpu;
    const ramGbHours = runningHours * vm.ram_gb;
    const cpuCost = vcpuHours * RATE_PER_VCPU_HOUR;
    const ramCost = ramGbHours * RATE_PER_GB_RAM_HOUR;

    totalVcpuHours += vcpuHours;
    totalRamGbHours += ramGbHours;
    total += cpuCost + ramCost;

    lines.push({
      vmId: vm.id,
      vmName: vm.name,
      state: vm.state,
      vcpu: vm.vcpu,
      ramGb: vm.ram_gb,
      image: vm.image_name,
      host: vm.host_name,
      hourlyRate: toRupees(hourlyRate(vm.vcpu, vm.ram_gb)),
      runningHours: Math.round(runningHours * 10000) / 10000,
      vcpuHours: Math.round(vcpuHours * 10000) / 10000,
      ramGbHours: Math.round(ramGbHours * 10000) / 10000,
      cpuCost: toRupees(cpuCost),
      ramCost: toRupees(ramCost),
      cost: toRupees(cpuCost + ramCost),
      periods,
    });
  }

  return {
    tenantId: Number(tenantId),
    generatedAt: now.toISOString(),
    period: {
      from: from ? from.toISOString() : null,
      to: windowEnd.toISOString(),
    },
    rates: {
      perVcpuHour: RATE_PER_VCPU_HOUR,
      perGbRamHour: RATE_PER_GB_RAM_HOUR,
      currency: 'INR',
    },
    totals: {
      vcpuHours: Math.round(totalVcpuHours * 10000) / 10000,
      ramGbHours: Math.round(totalRamGbHours * 10000) / 10000,
      cpuCost: toRupees(totalVcpuHours * RATE_PER_VCPU_HOUR),
      ramCost: toRupees(totalRamGbHours * RATE_PER_GB_RAM_HOUR),
      total: toRupees(total),
    },
    lines,
  };
}

function emptyBill(tenantId, from, to) {
  return {
    tenantId: Number(tenantId),
    generatedAt: new Date().toISOString(),
    period: { from: from ? from.toISOString() : null, to: to.toISOString() },
    rates: {
      perVcpuHour: RATE_PER_VCPU_HOUR,
      perGbRamHour: RATE_PER_GB_RAM_HOUR,
      currency: 'INR',
    },
    totals: { vcpuHours: 0, ramGbHours: 0, cpuCost: 0, ramCost: 0, total: 0 },
    lines: [],
  };
}
