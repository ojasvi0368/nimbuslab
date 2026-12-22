import { queryOne } from '../../../../../lib/db.js';
import { requireUser, assertTenantAccess, HttpError } from '../../../../../lib/auth.js';
import { evaluateGroup } from '../../../../../lib/autoscale.js';
import { ok, fail } from '../../../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * POST /api/scaling/{id}/evaluate
 *
 * Runs one scaling decision for the group and reports what it decided and
 * why. A real platform would run this on a timer; here it is triggered
 * explicitly so the decision can be shown happening, and so no background
 * job is burning free-tier compute while nobody is watching.
 */
export async function POST(request, { params }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const groupId = Number.parseInt(id, 10);
    if (!Number.isFinite(groupId)) throw new HttpError(400, 'That is not a valid group id.');

    const group = await queryOne('SELECT id, tenant_id FROM scaling_groups WHERE id = $1', [groupId]);
    if (!group) throw new HttpError(404, 'That scaling group does not exist.');
    assertTenantAccess(user, group.tenant_id);

    const decision = await evaluateGroup(groupId, user.email);
    return ok({ decision });
  } catch (error) {
    return fail(error);
  }
}
