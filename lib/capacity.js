import {
  CPU_OVERCOMMIT_RATIO,
  RAM_OVERCOMMIT_RATIO,
} from '../config/system-parameters.js';

/**
 * Capacity accounting for the host pool.
 *
 * The rule the whole console rests on:
 *
 *   - A host's *physical* capacity is what the metal has: 16 cores, 32 GB.
 *   - A host's *virtual* capacity is what the hypervisor will hand out.
 *     CPU is overcommitted by the ratio in the config file (16 x 1.5 = 24
 *     vCPU) because VMs rarely all burn CPU at the same instant. RAM is
 *     not overcommitted: a VM promised 8 GB must really have 8 GB.
 *   - Only VMs in the RUNNING state consume anything. A STOPPED VM keeps
 *     its host assignment but releases its vCPU and RAM, exactly as a
 *     powered-off guest does on a real hypervisor.
 *
 * Virtual capacity is derived here at read time instead of being stored on
 * the host row, so changing CPU_OVERCOMMIT_RATIO in the config file changes
 * every host immediately with no database migration. That is the "small
 * live change" the viva asks for.
 */

export function virtualVcpu(host) {
  return Math.floor(host.physical_cores * CPU_OVERCOMMIT_RATIO);
}

export function virtualRamGb(host) {
  return Math.floor(host.physical_ram_gb * RAM_OVERCOMMIT_RATIO);
}

/**
 * Load every host together with the resources its RUNNING VMs consume.
 *
 * One query with a LEFT JOIN rather than one query per host: the N+1 query
 * pattern is what makes a console slow once the pool grows.
 *
 * `client` may be a pool or a transaction client.
 */
export async function loadHostsWithUsage(client, { includePoweredOff = true } = {}) {
  const { rows } = await client.query(
    `SELECT h.id,
            h.name,
            h.physical_cores,
            h.physical_ram_gb,
            h.powered_on,
            COALESCE(SUM(v.vcpu)   FILTER (WHERE v.state = 'RUNNING'), 0)::int AS used_vcpu,
            COALESCE(SUM(v.ram_gb) FILTER (WHERE v.state = 'RUNNING'), 0)::int AS used_ram_gb,
            COUNT(v.id)            FILTER (WHERE v.state = 'RUNNING')::int     AS running_vms,
            COUNT(v.id)            FILTER (WHERE v.state = 'STOPPED')::int     AS stopped_vms
       FROM hosts h
       LEFT JOIN vms v ON v.host_id = h.id AND v.state <> 'TERMINATED'
      GROUP BY h.id
      ORDER BY h.id`
  );

  const hosts = rows.map(decorate);
  return includePoweredOff ? hosts : hosts.filter((h) => h.powered_on);
}

/** Attach the derived capacity numbers to a raw host row. */
export function decorate(host) {
  const totalVcpu = virtualVcpu(host);
  const totalRamGb = virtualRamGb(host);
  const usedVcpu = Number(host.used_vcpu ?? 0);
  const usedRamGb = Number(host.used_ram_gb ?? 0);

  return {
    id: host.id,
    name: host.name,
    poweredOn: host.powered_on,
    physical: {
      cores: host.physical_cores,
      ramGb: host.physical_ram_gb,
    },
    virtual: {
      vcpu: totalVcpu,
      ramGb: totalRamGb,
    },
    used: {
      vcpu: usedVcpu,
      ramGb: usedRamGb,
    },
    free: {
      vcpu: totalVcpu - usedVcpu,
      ramGb: totalRamGb - usedRamGb,
    },
    utilisation: {
      // Guard against a divide-by-zero if a host were ever configured with 0.
      cpuPercent: totalVcpu ? Math.round((usedVcpu / totalVcpu) * 100) : 0,
      ramPercent: totalRamGb ? Math.round((usedRamGb / totalRamGb) * 100) : 0,
    },
    runningVms: Number(host.running_vms ?? 0),
    stoppedVms: Number(host.stopped_vms ?? 0),
  };
}

/** Does this host have room for a VM of this size right now? */
export function hostFits(host, vcpu, ramGb) {
  return host.poweredOn && host.free.vcpu >= vcpu && host.free.ramGb >= ramGb;
}

/** Pool-wide totals, for the dashboard header. */
export function poolSummary(hosts) {
  const sum = (pick) => hosts.reduce((total, host) => total + pick(host), 0);
  const onlineHosts = hosts.filter((h) => h.poweredOn);

  const totalVcpu = sum((h) => (h.poweredOn ? h.virtual.vcpu : 0));
  const totalRamGb = sum((h) => (h.poweredOn ? h.virtual.ramGb : 0));
  const usedVcpu = sum((h) => h.used.vcpu);
  const usedRamGb = sum((h) => h.used.ramGb);

  return {
    hosts: hosts.length,
    hostsOnline: onlineHosts.length,
    physicalCores: sum((h) => h.physical.cores),
    physicalRamGb: sum((h) => h.physical.ramGb),
    virtualVcpu: totalVcpu,
    virtualRamGb: totalRamGb,
    usedVcpu,
    usedRamGb,
    freeVcpu: totalVcpu - usedVcpu,
    freeRamGb: totalRamGb - usedRamGb,
    cpuPercent: totalVcpu ? Math.round((usedVcpu / totalVcpu) * 100) : 0,
    ramPercent: totalRamGb ? Math.round((usedRamGb / totalRamGb) * 100) : 0,
    runningVms: sum((h) => h.runningVms),
    stoppedVms: sum((h) => h.stoppedVms),
  };
}
