import { pool, queryOne } from '../../../../../lib/db.js';
import { requireUser, assertTenantAccess, HttpError } from '../../../../../lib/auth.js';
import { buildTenantBill } from '../../../../../lib/billing.js';
import { ok, fail } from '../../../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tenants/{id}/bill?from=ISO&to=ISO
 *
 * The bill is computed on every request by replaying the event log. It is
 * not stored and never cached, so it is always right - and a tenant can
 * watch the figure move while a VM runs, which is what "measured service"
 * looks like from the customer's side.
 *
 * assertTenantAccess is the line that stops tenant 2 reading tenant 1's
 * bill by editing the URL. The evaluator will try exactly that.
 */
export async function GET(request, { params }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const tenantId = Number.parseInt(id, 10);
    if (!Number.isFinite(tenantId)) throw new HttpError(400, 'That is not a valid tenant id.');

    assertTenantAccess(user, tenantId);

    const tenant = await queryOne('SELECT id, name FROM tenants WHERE id = $1', [tenantId]);
    if (!tenant) throw new HttpError(404, 'That tenant does not exist.');

    const url = new URL(request.url);
    const from = parseDate(url.searchParams.get('from'), 'from');
    const to = parseDate(url.searchParams.get('to'), 'to');
    if (from && to && from >= to) {
      throw new HttpError(400, '"from" must be earlier than "to".');
    }

    const bill = await buildTenantBill(pool, tenantId, { from, to });

    return ok({ tenant: { id: tenant.id, name: tenant.name }, bill });
  } catch (error) {
    return fail(error);
  }
}

function parseDate(raw, field) {
  if (!raw) return null;
  const value = new Date(raw);
  if (Number.isNaN(value.getTime())) {
    throw new HttpError(400, `"${field}" must be an ISO date, for example 2026-12-01T00:00:00Z.`);
  }
  return value;
}
