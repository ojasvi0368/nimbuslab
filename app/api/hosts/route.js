import { pool } from '../../../lib/db.js';
import { requireUser } from '../../../lib/auth.js';
import { loadHostsWithUsage, poolSummary } from '../../../lib/capacity.js';
import { getPlacementPolicy } from '../../../lib/settings.js';
import { ok, fail } from '../../../lib/api.js';
import { SYSTEM_PARAMETERS } from '../../../config/system-parameters.js';

export const dynamic = 'force-dynamic';

/**
 * GET /api/hosts
 *
 * The host dashboard: for every host, its physical capacity, its virtual
 * capacity after overcommit, and what is used and free right now.
 *
 * Any signed-in user may read this. Hosts are shared infrastructure, not
 * tenant data - a tenant seeing that the pool is nearly full is how
 * on-demand self-service is supposed to work. Tenant-owned things (VMs,
 * bills, events) are filtered by tenant elsewhere.
 */
export async function GET() {
  try {
    await requireUser();

    const hosts = await loadHostsWithUsage(pool);
    const policy = await getPlacementPolicy(pool);

    return ok({
      hosts,
      summary: poolSummary(hosts),
      placementPolicy: policy,
      parameters: SYSTEM_PARAMETERS,
    });
  } catch (error) {
    return fail(error);
  }
}
