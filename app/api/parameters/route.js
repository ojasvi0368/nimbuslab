import { NextResponse } from 'next/server';
import { SYSTEM_PARAMETERS } from '../../../config/system-parameters.js';

export const dynamic = 'force-dynamic';

/**
 * GET /api/parameters
 *
 * Exposes the contents of config/system-parameters.js. Open without a
 * login: these are the published rules of the platform, not data, and
 * showing them makes the "small live change" in the viva visible without
 * signing in - change the overcommit ratio, redeploy, refresh this.
 */
export async function GET() {
  return NextResponse.json(
    { source: 'config/system-parameters.js', parameters: SYSTEM_PARAMETERS },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
