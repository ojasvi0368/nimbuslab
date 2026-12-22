import { NextResponse } from 'next/server';
import { healthPayload } from '../../lib/health.js';

/**
 * GET /health
 *
 * The endpoint the evaluators call. It must answer even when the database
 * is asleep, so it touches nothing: no query, no session, no cookie. A
 * health check that depends on a dependency reports the dependency, not
 * the service.
 *
 * force-dynamic stops Next.js from rendering this at build time and
 * serving a frozen copy.
 */
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(healthPayload(), {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
