import { pool } from '../../../../lib/db.js';
import { requireUser, tenantScope } from '../../../../lib/auth.js';
import { buildHeatmap } from '../../../../lib/heatmap.js';
import { ok, fail, intParam } from '../../../../lib/api.js';
import { HEATMAP_HOURS } from '../../../../config/system-parameters.js';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/heatmap?hours=24
 *
 * Bonus feature: host utilisation over time, reconstructed by replaying
 * the event log. A tenant user sees only the load their own VMs put on
 * each host; the admin sees the whole pool.
 */
export async function GET(request) {
  try {
    const user = await requireUser();
    const hours = Math.min(Math.max(intParam(request, 'hours', HEATMAP_HOURS), 1), 72);
    const heatmap = await buildHeatmap(pool, { hours, tenantId: tenantScope(user) });
    return ok({ heatmap, scope: user.role === 'ADMIN' ? 'pool' : 'tenant' });
  } catch (error) {
    return fail(error);
  }
}
