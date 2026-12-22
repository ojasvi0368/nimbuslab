import { query } from '../../../lib/db.js';
import { requireUser, tenantScope } from '../../../lib/auth.js';
import { ok, fail } from '../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tenants
 * Admin sees every tenant; a tenant user sees only their own row, so the
 * tenant picker in the UI can be driven by the same endpoint for both.
 */
export async function GET() {
  try {
    const user = await requireUser();
    const scope = tenantScope(user);

    const tenants = await query(
      `SELECT t.id, t.name, t.created_at,
              COUNT(v.id) FILTER (WHERE v.state = 'RUNNING')::int     AS running_vms,
              COUNT(v.id) FILTER (WHERE v.state = 'STOPPED')::int     AS stopped_vms,
              COUNT(v.id) FILTER (WHERE v.state = 'TERMINATED')::int  AS terminated_vms,
              COALESCE(SUM(v.vcpu)   FILTER (WHERE v.state = 'RUNNING'), 0)::int AS vcpu_in_use,
              COALESCE(SUM(v.ram_gb) FILTER (WHERE v.state = 'RUNNING'), 0)::int AS ram_in_use
         FROM tenants t
         LEFT JOIN vms v ON v.tenant_id = t.id
        WHERE ($1::int IS NULL OR t.id = $1)
        GROUP BY t.id
        ORDER BY t.id`,
      [scope]
    );

    return ok({
      tenants: tenants.map((t) => ({
        id: t.id,
        name: t.name,
        createdAt: t.created_at,
        runningVms: t.running_vms,
        stoppedVms: t.stopped_vms,
        terminatedVms: t.terminated_vms,
        vcpuInUse: t.vcpu_in_use,
        ramGbInUse: t.ram_in_use,
      })),
    });
  } catch (error) {
    return fail(error);
  }
}
