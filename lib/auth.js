import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { queryOne } from './db.js';

const COOKIE_NAME = 'nimbuslab_session';
const TOKEN_TTL_SECONDS = 60 * 60 * 8; // 8 hours

function secret() {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error('JWT_SECRET is not set.');
  return value;
}

export async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

/**
 * Build the signed session token.
 *
 * The token carries the user id, role and tenant id. Nothing is stored on
 * the server, so any instance can verify any request: that is what lets the
 * API scale horizontally and survive a cold start without losing logins.
 */
export function signSession(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, tenantId: user.tenant_id },
    secret(),
    { expiresIn: TOKEN_TTL_SECONDS }
  );
}

export async function setSessionCookie(token) {
  const store = await cookies();
  store.set(COOKIE_NAME, token, {
    httpOnly: true, // JavaScript on the page cannot read it, so XSS cannot steal it
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: TOKEN_TTL_SECONDS,
  });
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}

/**
 * Read and verify the caller's session.
 * Returns null when there is no valid token, rather than throwing.
 */
export async function getSession() {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;

  let payload;
  try {
    payload = jwt.verify(token, secret());
  } catch {
    return null; // expired, tampered with, or signed by a different secret
  }

  // The token is trusted for identity, but the user row is re-read so that a
  // deleted or changed account stops working immediately.
  const user = await queryOne(
    `SELECT u.id, u.email, u.role, u.tenant_id, t.name AS tenant_name
       FROM users u
       LEFT JOIN tenants t ON t.id = u.tenant_id
      WHERE u.id = $1`,
    [payload.sub]
  );
  return user ?? null;
}

/** An error carrying the HTTP status the route should reply with. */
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Require any logged-in user. */
export async function requireUser() {
  const user = await getSession();
  if (!user) throw new HttpError(401, 'You are not signed in.');
  return user;
}

/** Require the platform admin. */
export async function requireAdmin() {
  const user = await requireUser();
  if (user.role !== 'ADMIN') {
    throw new HttpError(403, 'This action is restricted to the platform admin.');
  }
  return user;
}

/**
 * The tenant isolation rule, in one place.
 *
 * An admin may act on any tenant. A tenant user may act only on their own.
 * Every route that touches tenant-owned data calls this, so isolation cannot
 * be forgotten in one route and enforced in another. Changing an id in the
 * URL therefore gets a 403, not somebody else's data.
 */
export function assertTenantAccess(user, tenantId) {
  if (user.role === 'ADMIN') return;
  if (Number(user.tenant_id) !== Number(tenantId)) {
    throw new HttpError(403, 'You can only access your own tenant resources.');
  }
}

/**
 * The tenant filter to apply to a listing.
 * Admin gets null, meaning "no filter"; a tenant user gets their own id.
 */
export function tenantScope(user) {
  return user.role === 'ADMIN' ? null : Number(user.tenant_id);
}
