'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet, formatTime } from '../../../lib/client.js';
import { Message, Loading, Empty } from '../../../components/ui.js';
import { useSession } from '../layout.js';

/**
 * The event log.
 *
 * Append-only, and the source of truth for billing and for the heatmap.
 * Showing it in full matters: a tenant can check their own bill against
 * the same rows the billing code reads.
 */
export default function EventsPage() {
  const user = useSession();
  const [events, setEvents] = useState(null);
  const [filter, setFilter] = useState('ALL');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    apiGet('/api/events?limit=200')
      .then((data) => setEvents(data.events))
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  if (error) return <Message kind="error">{error}</Message>;
  if (!events) return <Loading what="the event log" />;

  const types = ['ALL', ...Array.from(new Set(events.map((event) => event.type))).sort()];
  const shown = filter === 'ALL' ? events : events.filter((event) => event.type === filter);

  return (
    <>
      <h1 className="page-title">Event log</h1>
      <p className="page-sub">
        Every state change, written inside the same database transaction as the change itself, so
        the log can never disagree with what happened.{' '}
        {user.role === 'ADMIN'
          ? 'As admin you see every tenant.'
          : `You see ${user.tenantName}'s events plus pool-wide events such as a host powering off.`}
      </p>

      <div className="section-head">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <label htmlFor="type" style={{ margin: 0 }}>
            Type
          </label>
          <select
            id="type"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            style={{ width: 'auto' }}
          >
            {types.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
          <span className="dim small">
            {shown.length} of {events.length} shown
          </span>
        </div>
        <button className="tiny" onClick={load}>
          Refresh
        </button>
      </div>

      {shown.length === 0 ? (
        <Empty>No events of that type.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Type</th>
                {user.role === 'ADMIN' && <th>Tenant</th>}
                <th>What happened</th>
                <th>By</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((event) => (
                <tr key={event.id}>
                  <td className="small dim">{formatTime(event.at)}</td>
                  <td className="mono small">{event.type}</td>
                  {user.role === 'ADMIN' && (
                    <td className="small">{event.tenant?.name ?? <span className="dim">pool</span>}</td>
                  )}
                  <td className="wrap">{event.description}</td>
                  <td className="small dim">{event.actor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
