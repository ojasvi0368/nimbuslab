import { NextResponse } from 'next/server';
import { healthPayload } from '../../../lib/health.js';

/**
 * GET /api/health
 *
 * The same payload as GET /health. Both paths exist because the brief
 * names /health while every other endpoint of this app lives under /api,
 * and a health check is not worth a 404 over a slash.
 */
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(healthPayload(), {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
