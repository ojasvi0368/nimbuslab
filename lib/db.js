import { Pool } from 'pg';

/**
 * One Postgres pool per server instance.
 *
 * Why the pool is cached on globalThis: in development Next.js reloads
 * modules on every edit, and in production a serverless function may be
 * re-entered while a previous invocation's module scope is still warm.
 * Caching keeps us from opening a new pool each time, which would exhaust
 * the database's connection limit.
 *
 * max is deliberately small. Each serverless instance should hold only a
 * couple of connections, because many instances may be alive at once. On
 * Neon we connect through the pooled (pgbouncer) host, which multiplexes
 * those connections onto far fewer real backends.
 */
const globalForDb = globalThis;

function createPool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.'
    );
  }

  // Neon (and every other managed Postgres) requires TLS. A local Postgres
  // used for development usually does not have a certificate, so TLS is only
  // switched on for remote hosts.
  const isLocal =
    connectionString.includes('localhost') || connectionString.includes('127.0.0.1');

  return new Pool({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  });
}

export const pool = globalForDb.__nimbuslabPool ?? createPool();
if (!globalForDb.__nimbuslabPool) globalForDb.__nimbuslabPool = pool;

/**
 * Run a parameterised query.
 *
 * Values are always passed as parameters, never concatenated into the SQL
 * string, so a tenant name containing a quote cannot change the query.
 * That is the defence against SQL injection.
 */
export async function query(text, params = []) {
  const result = await pool.query(text, params);
  return result.rows;
}

/** Run a query expected to return at most one row. */
export async function queryOne(text, params = []) {
  const rows = await query(text, params);
  return rows[0] ?? null;
}

/**
 * Run several statements inside one transaction.
 *
 * Placement, migration and auto-scaling each read the current capacity and
 * then write a change based on it. Without a transaction two requests
 * arriving at the same moment could both see the same free space and both
 * place a VM into it, overcommitting the host. The callback receives a
 * dedicated client; everything it does either all commits or all rolls back.
 */
export async function transaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
