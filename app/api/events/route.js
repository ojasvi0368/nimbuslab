import { query } from '../../../lib/db.js';
import { requireUser, tenantScope } from '../../../lib/auth.js';
import { describeEvent } from '../../../lib/events.js';
import { ok, fail, intParam } from '../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * GET /api/events?limit=100
 *
 * The audit trail. A tenant user sees events for their own tenant plus
 * pool-wide events that have no tenant (a host powering off, a policy
 * change) because those explain things they can see happening to their own
 * VMs. They never see another tenant's rows.
 */
export async function GET(request) {
  try {
    const user = await requireUser();
    const scope = tenantScope(user);
    const limit = Math.min(Math.max(intParam(request, 'limit', 100), 1), 500);

    const rows = await query(
      `SELECT e.id, e.type, e.actor, e.detail, e.at,
              e.tenant_id, t.name AS tenant_name,
              e.vm_id, e.host_id, h.name AS host_name
         FROM events e
         LEFT JOIN tenants t ON t.id = e.tenant_id
         LEFT JOIN hosts  h ON h.id = e.host_id
        WHERE ($1::int IS NULL OR e.tenant_id = $1 OR e.tenant_id IS NULL)
        ORDER BY e.at DESC, e.id DESC
        LIMIT $2`,
      [scope, limit]
    );

    return ok({
      events: rows.map((event) => ({
        id: Number(event.id),
        type: event.type,
        at: event.at,
        actor: event.actor,
        tenant: event.tenant_id ? { id: event.tenant_id, name: event.tenant_name } : null,
        vmId: event.vm_id,
        host: event.host_id ? { id: event.host_id, name: event.host_name } : null,
        detail: event.detail,
        description: describeEvent(event),
      })),
    });
  } catch (error) {
    return fail(error);
  }
}
