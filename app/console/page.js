'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet } from '../../lib/client.js';
import { Bar, Stat, Message, Loading } from '../../components/ui.js';

/**
 * Host dashboard.
 *
 * Shows, for every host, the three numbers that make virtualisation and
 * resource pooling visible at a glance:
 *
 *   physical  - what the metal has (16 cores, 32 GB)
 *   virtual   - what the hypervisor will hand out (24 vCPU after 1.5x
 *               overcommit; RAM stays at 32 GB because RAM is never
 *               overcommitted)
 *   used/free - what the running VMs are actually holding right now
 */
export default function HostsPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    apiGet('/api/hosts').then(setData).catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    load();
    // The pool changes when anyone creates or moves a VM, so refresh
    // periodically rather than leaving a stale picture on screen.
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  if (error) return <Message kind="error">{error}</Message>;
  if (!data) return <Loading what="the host pool" />;

  const { hosts, summary, placementPolicy, parameters } = data;

  return (
    <>
      <h1 className="page-title">Host pool</h1>
      <p className="page-sub">
        {parameters.hostCount} simulated physical hosts, {parameters.coresPerHost} cores and{' '}
        {parameters.ramGbPerHost} GB each. CPU is overcommitted {parameters.cpuOvercommitRatio}×, so
        the hypervisor will hand out {parameters.virtualVcpuPerHost} vCPU per host. RAM is never
        overcommitted. Placement policy in force:{' '}
        <strong>{placementPolicy.replace('_', '-').toLowerCase()}</strong>.
      </p>

      <div className="grid grid-stats section">
        <Stat
          label="Pool vCPU"
          value={`${summary.usedVcpu} / ${summary.virtualVcpu}`}
          sub={`${summary.freeVcpu} free · ${summary.cpuPercent}% used`}
        />
        <Stat
          label="Pool RAM"
          value={`${summary.usedRamGb} / ${summary.virtualRamGb} GB`}
          sub={`${summary.freeRamGb} GB free · ${summary.ramPercent}% used`}
        />
        <Stat
          label="Hosts online"
          value={`${summary.hostsOnline} / ${summary.hosts}`}
          sub={`${summary.physicalCores} physical cores in total`}
        />
        <Stat
          label="VMs"
          value={summary.runningVms}
          sub={`${summary.stoppedVms} stopped (holding nothing)`}
        />
      </div>

      <div className="grid grid-hosts">
        {hosts.map((host) => (
          <div className="card" key={host.id}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 10,
              }}
            >
              <h3 style={{ margin: 0 }}>{host.name}</h3>
              <span className={`badge ${host.poweredOn ? 'running' : 'off'}`}>
                {host.poweredOn ? 'powered on' : 'powered off'}
              </span>
            </div>

            <div className="small dim" style={{ marginBottom: 10 }}>
              Physical {host.physical.cores} cores · {host.physical.ramGb} GB &nbsp;→&nbsp; virtual{' '}
              {host.virtual.vcpu} vCPU · {host.virtual.ramGb} GB
            </div>

            <Bar used={host.used.vcpu} total={host.virtual.vcpu} label="vCPU" />
            <Bar used={host.used.ramGb} total={host.virtual.ramGb} label="RAM (GB)" />

            <div className="small dim" style={{ marginTop: 10 }}>
              {host.runningVms} running · {host.stoppedVms} stopped · {host.free.vcpu} vCPU and{' '}
              {host.free.ramGb} GB free
            </div>
          </div>
        ))}
      </div>

      <p className="hint" style={{ marginTop: 18 }}>
        A stopped VM stays assigned to its host but releases its vCPU and RAM, which is why the
        stopped count does not move these bars.
      </p>
    </>
  );
}
