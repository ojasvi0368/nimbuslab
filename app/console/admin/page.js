'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiSend, rupees } from '../../../lib/client.js';
import { Message, Stat, Loading } from '../../../components/ui.js';

/**
 * Admin: placement policy, consolidation, host power, and the utilisation
 * heatmap.
 *
 * These are the operator's controls. Each one maps to a cloud concept the
 * problem statement names: the policy is the scheduler, consolidation is
 * what makes resource pooling pay, and the heatmap is measured service
 * looked at over time instead of right now.
 */
export default function AdminPage() {
  const [hosts, setHosts] = useState(null);
  const [policy, setPolicy] = useState('');
  const [parameters, setParameters] = useState(null);
  const [heatmap, setHeatmap] = useState(null);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [hostData, heat] = await Promise.all([
        apiGet('/api/hosts'),
        apiGet('/api/admin/heatmap?hours=24'),
      ]);
      setHosts(hostData.hosts);
      setPolicy(hostData.placementPolicy);
      setParameters(hostData.parameters);
      setHeatmap(heat.heatmap);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function changePolicy(next) {
    setBusy(true);
    setError('');
    try {
      const result = await apiSend('/api/settings', 'PATCH', { placementPolicy: next });
      setPolicy(result.placementPolicy);
      setSuccess(result.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function consolidate(dryRun) {
    setBusy(true);
    setError('');
    try {
      const result = await apiSend('/api/admin/consolidate', 'POST', { dryRun });
      setPlan(result);
      setSuccess(result.message);
      if (!dryRun) await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function power(host, on) {
    setBusy(true);
    setError('');
    try {
      await apiSend(`/api/hosts/${host.id}/power`, 'POST', { on });
      setSuccess(`${host.name} is now powered ${on ? 'on' : 'off'}.`);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!hosts || !parameters) return <Loading what="admin controls" />;

  return (
    <>
      <h1 className="page-title">Admin</h1>
      <p className="page-sub">Operator controls for the whole pool.</p>

      <Message kind="error" onDismiss={() => setError('')}>
        {error}
      </Message>
      <Message kind="success" onDismiss={() => setSuccess('')}>
        {success}
      </Message>

      <div className="grid grid-2 section">
        <div className="card">
          <h3>Placement policy</h3>
          <p className="small dim" style={{ marginTop: 0 }}>
            <strong>Best-fit</strong> puts a VM on the host that will have the least room left
            afterwards, packing the pool tightly and keeping big gaps free for big VMs.{' '}
            <strong>First-fit</strong> takes the first host with room: cheaper to decide, but it
            fragments the pool. The change applies to the next VM placed; nothing already running
            moves.
          </p>
          <div className="btn-row">
            {['BEST_FIT', 'FIRST_FIT'].map((option) => (
              <button
                key={option}
                className={policy === option ? 'primary' : ''}
                disabled={busy}
                onClick={() => changePolicy(option)}
              >
                {option.replace('_', '-').toLowerCase()}
                {policy === option ? ' · active' : ''}
              </button>
            ))}
          </div>
        </div>

        <div className="card">
          <h3>Consolidation</h3>
          <p className="small dim" style={{ marginTop: 0 }}>
            Re-packs every running VM onto as few hosts as possible with best-fit-decreasing, then
            powers off the hosts left empty. Idle hardware still burns power, so this is where
            virtualisation turns into money saved.
          </p>
          <div className="btn-row">
            <button disabled={busy} onClick={() => consolidate(true)}>
              Preview plan
            </button>
            <button className="primary" disabled={busy} onClick={() => consolidate(false)}>
              Consolidate now
            </button>
          </div>

          {plan ? (
            <div style={{ marginTop: 14 }}>
              <div className="grid grid-stats">
                <Stat label="VMs moved" value={plan.migrations.length} />
                <Stat label="Hosts off" value={plan.hostsPoweredOff.length} />
                <Stat
                  label="Energy saved"
                  value={`${plan.savings.kwhPerMonth} kWh`}
                  sub={`about ${rupees(plan.savings.rupeesPerMonth)} a month`}
                />
              </div>
              {plan.migrations.length > 0 ? (
                <ul className="small dim" style={{ marginTop: 10, paddingLeft: 18 }}>
                  {plan.migrations.map((migration) => (
                    <li key={migration.vmId}>
                      {migration.vmName}: {migration.fromHostName} → {migration.toHostName}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="small dim" style={{ marginTop: 10 }}>
                  Nothing to move: the pool is already packed as tightly as this policy can make
                  it.
                </p>
              )}
              <p className="hint">
                Assumes {plan.savings.assumptions.idleWattsPerHost} W per idle host at{' '}
                {rupees(plan.savings.assumptions.rupeesPerKwh)} per kWh — both set in
                config/system-parameters.js.
              </p>
            </div>
          ) : null}
        </div>
      </div>

      <div className="section">
        <h2 style={{ fontSize: 17, marginBottom: 10 }}>Host power</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Host</th>
                <th>State</th>
                <th className="num">Running</th>
                <th className="num">Stopped</th>
                <th className="num">Free vCPU</th>
                <th className="num">Free RAM</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {hosts.map((host) => (
                <tr key={host.id}>
                  <td>{host.name}</td>
                  <td>
                    <span className={`badge ${host.poweredOn ? 'running' : 'off'}`}>
                      {host.poweredOn ? 'on' : 'off'}
                    </span>
                  </td>
                  <td className="num">{host.runningVms}</td>
                  <td className="num">{host.stoppedVms}</td>
                  <td className="num">{host.poweredOn ? host.free.vcpu : '-'}</td>
                  <td className="num">{host.poweredOn ? `${host.free.ramGb} GB` : '-'}</td>
                  <td>
                    <button
                      className="tiny"
                      disabled={busy}
                      onClick={() => power(host, !host.poweredOn)}
                    >
                      Power {host.poweredOn ? 'off' : 'on'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint">
          A host with running VMs cannot be powered off: killing a tenant&apos;s VM to free
          hardware is exactly what a multi-tenant platform must never do. Consolidate first.
        </p>
      </div>

      <Heatmap heatmap={heatmap} />
    </>
  );
}

function Heatmap({ heatmap }) {
  if (!heatmap) return null;

  return (
    <div className="section">
      <h2 style={{ fontSize: 17, marginBottom: 4 }}>Host utilisation, last 24 hours</h2>
      <p className="small dim" style={{ marginTop: 0, maxWidth: '70ch' }}>
        No sampler and no extra table: this is reconstructed by replaying the event log, working
        out which VM was on which host in each hour and for how long. Each cell is that
        hour&apos;s time-weighted average vCPU use as a share of the host&apos;s 24 vCPU.
      </p>

      <div className="card">
        {heatmap.rows.map((row) => (
          <div className="heat-row" key={row.hostId}>
            <div className="heat-label">{row.hostName}</div>
            <div className="heat-grid">
              {row.cells.map((cell) => (
                <div
                  key={cell.bucket}
                  className="heat-cell"
                  style={{ background: heatColour(cell.cpuPercent) }}
                  title={`${new Date(cell.at).toLocaleString(undefined, {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                  })} — ${cell.cpuPercent}% vCPU (avg ${cell.avgVcpu} vCPU, ${cell.avgRamGb} GB)`}
                />
              ))}
            </div>
          </div>
        ))}

        <div className="heat-legend">
          <span>idle</span>
          {[0, 20, 40, 60, 80, 100].map((value) => (
            <i key={value} style={{ background: heatColour(value) }} />
          ))}
          <span>full</span>
          <span style={{ marginLeft: 'auto' }}>
            oldest hour on the left, current hour on the right
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Utilisation to colour: a dark base that moves through blue to red.
 * Returning a colour from one function keeps the scale consistent between
 * the cells and the legend.
 */
function heatColour(percent) {
  if (percent <= 0) return '#1e222b';
  const clamped = Math.min(100, percent);
  const hue = 210 - (clamped / 100) * 210; // 210 = blue, 0 = red
  const lightness = 28 + (clamped / 100) * 22;
  return `hsl(${hue}, 70%, ${lightness}%)`;
}
