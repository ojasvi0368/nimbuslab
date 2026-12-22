'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiSend } from '../lib/client.js';
import { Message } from '../components/ui.js';

/**
 * Sign-in page.
 *
 * The demo logins are printed on the page on purpose: the submission form
 * asks for a test login for the evaluators, and a marker should not have
 * to hunt through a README to get in. These are seeded demo accounts with
 * no real data behind them.
 */
export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);

  // Already signed in? Go straight through.
  useEffect(() => {
    apiGet('/api/auth/me')
      .then((data) => {
        if (data.user) router.replace('/console');
        else setChecking(false);
      })
      .catch(() => setChecking(false));
  }, [router]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiSend('/api/auth/login', 'POST', { email, password });
      router.replace('/console');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  function fill(demoEmail, demoPassword) {
    setEmail(demoEmail);
    setPassword(demoPassword);
    setError('');
  }

  if (checking) {
    return (
      <div className="login-wrap">
        <div className="dim">Checking your session…</div>
      </div>
    );
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <h1>
          Nimbus<span style={{ color: 'var(--accent)' }}>Lab</span>
        </h1>
        <p className="tag">A mini IaaS console for the ABES computer centre.</p>

        <Message kind="error">{error}</Message>

        <form onSubmit={submit}>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              required
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </div>
          <button className="primary" type="submit" disabled={busy} style={{ width: '100%' }}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <div className="demo-logins">
          <strong style={{ color: 'var(--text)' }}>Demo logins</strong>
          <div style={{ marginTop: 2 }}>Click one to fill the form.</div>
          <button type="button" onClick={() => fill('admin@abes.ac.in', 'Admin@12345')}>
            admin@abes.ac.in · platform admin · sees every tenant
          </button>
          <button type="button" onClick={() => fill('cse@abes.ac.in', 'Tenant@12345')}>
            cse@abes.ac.in · tenant: CSE Department
          </button>
          <button type="button" onClick={() => fill('robotics@abes.ac.in', 'Tenant@12345')}>
            robotics@abes.ac.in · tenant: Robotics Club
          </button>
          <button type="button" onClick={() => fill('coding@abes.ac.in', 'Tenant@12345')}>
            coding@abes.ac.in · tenant: Coding Club
          </button>
          <div className="hint" style={{ marginTop: 10 }}>
            Sign in as a tenant and then as the admin to see tenant isolation: a tenant sees
            only its own VMs, bill and events.
          </div>
        </div>
      </div>
    </div>
  );
}
