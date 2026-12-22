/**
 * The event log.
 *
 * Every state change in NimbusLab is written here as an immutable row. The
 * log is not a side note for debugging: it is the source of truth for
 * billing and for the utilisation heatmap. Both of those are computed by
 * replaying the log rather than by reading the current state of a VM, which
 * is what the problem statement requires ("worked out from the event log,
 * using the start and stop time of every Running period, never time since
 * creation").
 */

export const EVENT = {
  VM_CREATED: 'VM_CREATED',
  VM_STARTED: 'VM_STARTED',
  VM_STOPPED: 'VM_STOPPED',
  VM_TERMINATED: 'VM_TERMINATED',
  VM_MIGRATED: 'VM_MIGRATED',
  VM_PLACEMENT_REJECTED: 'VM_PLACEMENT_REJECTED',
  HOST_POWERED_OFF: 'HOST_POWERED_OFF',
  HOST_POWERED_ON: 'HOST_POWERED_ON',
  POLICY_CHANGED: 'POLICY_CHANGED',
  CONSOLIDATION_RUN: 'CONSOLIDATION_RUN',
  SCALE_OUT: 'SCALE_OUT',
  SCALE_IN: 'SCALE_IN',
  LOAD_SIMULATED: 'LOAD_SIMULATED',
};

/**
 * Events that begin a billable Running period, and events that end one.
 * Billing reads only these; every other event type is informational.
 */
export const BILLING_START_EVENTS = [EVENT.VM_STARTED];
export const BILLING_STOP_EVENTS = [EVENT.VM_STOPPED, EVENT.VM_TERMINATED];

/**
 * Append one event.
 *
 * `client` is a transaction client when the caller is inside a transaction,
 * so that the event and the state change it describes commit together. An
 * event must never exist for a change that was rolled back.
 */
export async function appendEvent(client, { type, tenantId, vmId, hostId, actor, detail }) {
  const rows = await client.query(
    `INSERT INTO events (type, tenant_id, vm_id, host_id, actor, detail)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, at`,
    [
      type,
      tenantId ?? null,
      vmId ?? null,
      hostId ?? null,
      actor ?? 'system',
      JSON.stringify(detail ?? {}),
    ]
  );
  return rows.rows[0];
}

/** A short human sentence for each event type, used by the UI. */
export function describeEvent(event) {
  const d = event.detail || {};
  switch (event.type) {
    case EVENT.VM_CREATED:
      return `VM "${d.vmName}" created (${d.vcpu} vCPU, ${d.ramGb} GB) and placed on ${d.hostName} by ${d.policy} policy`;
    case EVENT.VM_STARTED:
      return `VM "${d.vmName}" started on ${d.hostName}`;
    case EVENT.VM_STOPPED:
      return `VM "${d.vmName}" stopped, releasing ${d.vcpu} vCPU and ${d.ramGb} GB on ${d.hostName}`;
    case EVENT.VM_TERMINATED:
      return `VM "${d.vmName}" terminated`;
    case EVENT.VM_MIGRATED:
      return `VM "${d.vmName}" migrated from ${d.fromHostName} to ${d.toHostName}${d.automatic ? ' (automatic)' : ''}`;
    case EVENT.VM_PLACEMENT_REJECTED:
      return `Request for "${d.vmName}" (${d.vcpu} vCPU, ${d.ramGb} GB) rejected: ${d.reason}`;
    case EVENT.HOST_POWERED_OFF:
      return `Host ${d.hostName} powered off (no running VMs)`;
    case EVENT.HOST_POWERED_ON:
      return `Host ${d.hostName} powered on`;
    case EVENT.POLICY_CHANGED:
      return `Placement policy changed from ${d.from} to ${d.to}`;
    case EVENT.CONSOLIDATION_RUN:
      return `Consolidation moved ${d.migrations} VM(s) and powered off ${d.hostsPoweredOff} host(s)`;
    case EVENT.SCALE_OUT:
      return `Group "${d.groupName}" scaled out to ${d.newSize} VMs (average CPU ${d.avgCpu}% above ${d.threshold}%)`;
    case EVENT.SCALE_IN:
      return `Group "${d.groupName}" scaled in to ${d.newSize} VMs (average CPU ${d.avgCpu}% below ${d.threshold}%)`;
    case EVENT.LOAD_SIMULATED:
      return `Load simulated: ${d.vmCount} VM(s) set to an average of ${d.avgCpu}% CPU`;
    default:
      return event.type;
  }
}
