'use client';

/** Small presentational pieces shared by the console pages. */

export function Bar({ used, total, label }) {
  const percent = total ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const tone = percent >= 90 ? 'danger' : percent >= 70 ? 'warn' : '';

  return (
    <div>
      <div className="bar-row">
        <span>{label}</span>
        <span>
          {used} / {total} ({percent}%)
        </span>
      </div>
      <div className={`bar ${tone}`}>
        <div style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function Stat({ label, value, sub }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub ? <div className="sub">{sub}</div> : null}
    </div>
  );
}

export function StateBadge({ state }) {
  const className = String(state ?? '').toLowerCase();
  return <span className={`badge ${className}`}>{state}</span>;
}

export function Message({ kind, children, onDismiss }) {
  if (!children) return null;
  return (
    <div className={`msg ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
      {onDismiss ? (
        <button
          className="tiny"
          style={{ marginLeft: 10, background: 'transparent', border: 'none' }}
          onClick={onDismiss}
          aria-label="Dismiss"
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

export function Loading({ what = 'data' }) {
  return <div className="empty">Loading {what}…</div>;
}
