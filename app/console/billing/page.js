'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet, formatTime, formatHours, rupees } from '../../../lib/client.js';
import { Message, Stat, StateBadge, Loading, Empty } from '../../../components/ui.js';
import { useSession } from '../layout.js';

/**
 * Billing.
 *
 * The bill is not stored anywhere. Every time this page loads, the server
 * replays that tenant's event log, pairs each VM_STARTED with the
 * VM_STOPPED or VM_TERMINATED after it, and charges for the hours in
 * between. Expanding a row shows those exact periods, so the number can be
 * checked by hand against the event log - that is the point of showing
 * them.
 */
export default function BillingPage() {
  const user = useSession();
  const isAdmin = user.role === 'ADMIN';

  const [tenants, setTenants] = useState([]);
  const [selected, setSelected] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiGet('/api/tenants')
      .then((result) => {
        setTenants(result.tenants);
        setSelected(result.tenants[0]?.id ?? null);
      })
      .catch((err) => setError(err.message));
  }, []);

  const load = useCallback(() => {
    if (!selected) return;
    apiGet(`/api/tenants/${selected}/bill`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [selected]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  if (error) return <Message kind="error">{error}</Message>;
  if (!data) return <Loading what="the bill" />;

  const { bill, tenant } = data;

  return (
    <>
      <h1 className="page-title">Billing</h1>
      <p className="page-sub">
        Metered from the event log at {rupees(bill.rates.perVcpuHour)} per vCPU-hour and{' '}
        {rupees(bill.rates.perGbRamHour)} per GB-hour of RAM, counting only the time each VM was
        actually running. A VM created three days ago but run for twenty minutes owes twenty
        minutes.
      </p>

      {isAdmin && tenants.length > 1 ? (
        <div className="field" style={{ maxWidth: 320 }}>
          <label htmlFor="tenant-select">Tenant</label>
          <select
            id="tenant-select"
            value={selected ?? ''}
            onChange={(e) => {
              setSelected(Number(e.target.value));
              setData(null);
            }}
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div className="grid grid-stats section">
        <Stat label="Tenant" value={tenant.name} sub={`bill id ${bill.tenantId}`} />
        <Stat
          label="Total due"
          value={rupees(bill.totals.total)}
          sub={`as at ${formatTime(bill.generatedAt)}`}
        />
        <Stat
          label="vCPU-hours"
          value={bill.totals.vcpuHours.toFixed(2)}
          sub={`${rupees(bill.totals.cpuCost)} of the total`}
        />
        <Stat
          label="GB-hours of RAM"
          value={bill.totals.ramGbHours.toFixed(2)}
          sub={`${rupees(bill.totals.ramCost)} of the total`}
        />
      </div>

      {bill.lines.length === 0 ? (
        <Empty>This tenant has never had a VM, so there is nothing to bill.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>VM</th>
                <th>State</th>
                <th>Size</th>
                <th className="num">Rate / hour</th>
                <th className="num">Running time</th>
                <th className="num">vCPU-h</th>
                <th className="num">GB-h</th>
                <th className="num">Cost</th>
                <th>Periods from the log</th>
              </tr>
            </thead>
            <tbody>
              {bill.lines.map((line) => (
                <tr key={line.vmId}>
                  <td>{line.vmName}</td>
                  <td>
                    <StateBadge state={line.state} />
                  </td>
                  <td className="mono">
                    {line.vcpu} × {line.ramGb} GB
                  </td>
                  <td className="num">{rupees(line.hourlyRate)}</td>
                  <td className="num">{formatHours(line.runningHours)}</td>
                  <td className="num">{line.vcpuHours.toFixed(2)}</td>
                  <td className="num">{line.ramGbHours.toFixed(2)}</td>
                  <td className="num">
                    <strong>{rupees(line.cost)}</strong>
                  </td>
                  <td className="wrap">
                    {line.periods.length === 0 ? (
                      <span className="dim small">never ran</span>
                    ) : (
                      <details className="periods">
                        <summary>
                          {line.periods.length} running period
                          {line.periods.length === 1 ? '' : 's'}
                        </summary>
                        <ul>
                          {line.periods.map((period, index) => (
                            <li key={index}>
                              {formatTime(period.start)} → {period.open ? 'still running' : formatTime(period.end)}{' '}
                              · {formatHours(period.hours)} · {rupees(period.cost)}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={7} style={{ textAlign: 'right', fontWeight: 600 }}>
                  Total
                </td>
                <td className="num">
                  <strong>{rupees(bill.totals.total)}</strong>
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <p className="hint" style={{ marginTop: 14 }}>
        A terminated VM still appears here: the hours it really ran do not disappear because the
        machine was deleted. A live migration does not split a period, because the VM never
        stopped.
      </p>
    </>
  );
}
