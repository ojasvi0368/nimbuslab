'use client';

import { useEffect, useState, createContext, useContext } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { apiGet, apiSend } from '../../lib/client.js';

/**
 * The console shell: navigation, the signed-in identity, and sign-out.
 *
 * The session is fetched once here and handed to every page through
 * context, so each page does not ask the server who the user is again.
 * Admin-only links are hidden for tenant users - but hiding a link is only
 * cosmetic, and every one of those endpoints checks the role again on the
 * server. The UI is a convenience; the API is the boundary.
 */

const SessionContext = createContext(null);

export function useSession() {
  return useContext(SessionContext);
}

const LINKS = [
  { href: '/console', label: 'Hosts', adminOnly: false },
  { href: '/console/vms', label: 'Virtual machines', adminOnly: false },
  { href: '/console/billing', label: 'Billing', adminOnly: false },
  { href: '/console/scaling', label: 'Auto-scaling', adminOnly: false },
  { href: '/console/events', label: 'Event log', adminOnly: false },
  { href: '/console/admin', label: 'Admin', adminOnly: true },
];

export default function ConsoleLayout({ children }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    apiGet('/api/auth/me')
      .then((data) => {
        if (!data.user) {
          router.replace('/');
          return;
        }
        setUser(data.user);
        setReady(true);
      })
      .catch(() => router.replace('/'));
  }, [router]);

  async function signOut() {
    await apiSend('/api/auth/logout', 'POST');
    router.replace('/');
  }

  if (!ready) {
    return <div className="empty" style={{ paddingTop: 80 }}>Loading the console…</div>;
  }

  const links = LINKS.filter((link) => !link.adminOnly || user.role === 'ADMIN');

  return (
    <SessionContext.Provider value={user}>
      <div className="shell">
        <header className="topbar">
          <div className="brand">
            Nimbus<span>Lab</span>
          </div>
          <nav className="nav">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={
                  pathname === link.href || (link.href !== '/console' && pathname.startsWith(link.href))
                    ? 'active'
                    : ''
                }
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <div className="topbar-right">
            <span>
              {user.email}{' '}
              <span className="badge neutral">
                {user.role === 'ADMIN' ? 'admin' : user.tenantName}
              </span>
            </span>
            <button className="tiny" onClick={signOut}>
              Sign out
            </button>
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
    </SessionContext.Provider>
  );
}
