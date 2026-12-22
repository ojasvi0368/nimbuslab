/**
 * NimbusLab - System Parameters
 * Cloud Hackathon 2026, Problem 1 (NimbusLab).
 *
 * ============================================================================
 * THIS IS THE SINGLE CONFIG FILE REQUIRED BY PAGE 1 OF THE PROBLEM STATEMENT.
 * Every value fixed by the problem statement lives here and nowhere else.
 * Changing a number here changes the behaviour of the whole application,
 * because no other file hard-codes any of these values.
 * ============================================================================
 */

/** Number of simulated physical hosts in the resource pool. */
export const HOST_COUNT = 4;

/** Physical CPU cores on each host. */
export const CORES_PER_HOST = 16;

/** Physical RAM on each host, in GB. */
export const RAM_GB_PER_HOST = 32;

/**
 * CPU overcommit ratio.
 *
 * A hypervisor can hand out more vCPUs than the host has physical cores,
 * because VMs are rarely all busy at the same time. With 16 physical cores
 * and a ratio of 1.5 the scheduler is allowed to allocate 24 vCPU per host.
 */
export const CPU_OVERCOMMIT_RATIO = 1.5;

/**
 * RAM is never overcommitted.
 *
 * Memory cannot be time-shared the way CPU can: if a VM is promised 8 GB it
 * must actually have 8 GB. This flag exists so the rule is visible in config
 * rather than buried in the scheduler.
 */
export const RAM_OVERCOMMIT_RATIO = 1.0;

/** Billing rate: rupees per vCPU-hour of a VM in the Running state. */
export const RATE_PER_VCPU_HOUR = 3.0;

/** Billing rate: rupees per GB-hour of RAM of a VM in the Running state. */
export const RATE_PER_GB_RAM_HOUR = 0.5;

/** Placement policy used until an admin changes it at runtime. */
export const DEFAULT_PLACEMENT_POLICY = 'BEST_FIT';

/** The placement policies an admin may switch between. */
export const PLACEMENT_POLICIES = ['BEST_FIT', 'FIRST_FIT'];

// --------------------------------------------------------------------------
// Derived values. Computed from the numbers above so they can never drift.
// --------------------------------------------------------------------------

/** Schedulable vCPU per host after overcommit: 16 x 1.5 = 24. */
export const VIRTUAL_VCPU_PER_HOST = Math.floor(CORES_PER_HOST * CPU_OVERCOMMIT_RATIO);

/** Schedulable RAM per host: 32 x 1.0 = 32 GB. */
export const VIRTUAL_RAM_GB_PER_HOST = Math.floor(RAM_GB_PER_HOST * RAM_OVERCOMMIT_RATIO);

/** Total schedulable capacity of the whole pool. */
export const POOL_VCPU = VIRTUAL_VCPU_PER_HOST * HOST_COUNT;
export const POOL_RAM_GB = VIRTUAL_RAM_GB_PER_HOST * HOST_COUNT;

// --------------------------------------------------------------------------
// Limits applied when a VM is requested. Not fixed by the problem statement,
// but kept here so that validation rules are configuration, not magic numbers.
// --------------------------------------------------------------------------

/** A single VM may not be larger than one host can hold. */
export const MAX_VCPU_PER_VM = VIRTUAL_VCPU_PER_HOST;
export const MAX_RAM_GB_PER_VM = VIRTUAL_RAM_GB_PER_HOST;
export const MIN_VCPU_PER_VM = 1;
export const MIN_RAM_GB_PER_VM = 1;

// --------------------------------------------------------------------------
// Bonus feature: consolidation and the energy saving it reports.
// --------------------------------------------------------------------------

/** Assumed draw of a powered-on host under load, in watts. */
export const HOST_POWER_ACTIVE_W = 400;

/** Assumed draw of a host that is powered on but idle, in watts. */
export const HOST_POWER_IDLE_W = 120;

/** Tariff used to turn saved kWh into rupees. */
export const ELECTRICITY_RATE_PER_KWH = 8.0;

// --------------------------------------------------------------------------
// Bonus feature: auto-scaling groups.
// --------------------------------------------------------------------------

/** Average group CPU percentage above which a group scales out. */
export const DEFAULT_SCALE_OUT_CPU_PERCENT = 75;

/** Average group CPU percentage below which a group scales in. */
export const DEFAULT_SCALE_IN_CPU_PERCENT = 25;

/** Bounds on the number of VMs an auto-scaling group may hold. */
export const DEFAULT_GROUP_MIN_SIZE = 1;
export const DEFAULT_GROUP_MAX_SIZE = 5;

// --------------------------------------------------------------------------
// Bonus feature: utilisation heatmap.
// --------------------------------------------------------------------------

/** How many hourly buckets the heatmap replays out of the event log. */
export const HEATMAP_HOURS = 24;

// --------------------------------------------------------------------------
// Identity of this submission. Printed by GET /health.
// --------------------------------------------------------------------------

/** Problem number, per the hackathon brief. */
export const PROBLEM_NUMBER = 1;

/**
 * One object so a page or an API route can show every parameter at once
 * without importing each name separately.
 */
export const SYSTEM_PARAMETERS = {
  hostCount: HOST_COUNT,
  coresPerHost: CORES_PER_HOST,
  ramGbPerHost: RAM_GB_PER_HOST,
  cpuOvercommitRatio: CPU_OVERCOMMIT_RATIO,
  ramOvercommitRatio: RAM_OVERCOMMIT_RATIO,
  virtualVcpuPerHost: VIRTUAL_VCPU_PER_HOST,
  virtualRamGbPerHost: VIRTUAL_RAM_GB_PER_HOST,
  poolVcpu: POOL_VCPU,
  poolRamGb: POOL_RAM_GB,
  ratePerVcpuHour: RATE_PER_VCPU_HOUR,
  ratePerGbRamHour: RATE_PER_GB_RAM_HOUR,
  defaultPlacementPolicy: DEFAULT_PLACEMENT_POLICY,
  placementPolicies: PLACEMENT_POLICIES,
};
