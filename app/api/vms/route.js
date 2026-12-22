import { query } from '../../../lib/db.js';
import { requireUser, assertTenantAccess, tenantScope, HttpError } from '../../../lib/auth.js';
import { createVm } from '../../../lib/vm-service.js';
import { ok, fail, readJson, requireInt } from '../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * GET /api/vms
 *
 * Tenant isolation lives in the WHERE clause, not in the frontend. A
 * tenant user's id is taken from their signed session, never from a query
 * parameter, so there is no parameter for them to tamper with.
 */
export async function GET() {
  try {
    const user = await requireUser();
    const scope = tenantScope(user);

    const vms = await query(
      `SELECT v.id, v.name, v.vcpu, v.ram_gb, v.state, v.cpu_util_percent, v.created_at,
              v.tenant_id, t.name AS tenant_name,
              v.host_id,  h.name AS host_name, h.powered_on AS host_powered_on,
              v.image_id, i.name AS image_name, i.os_family,
              g.id AS group_id, g.name AS group_name
         FROM vms v
         JOIN tenants t ON t.id = v.tenant_id
         JOIN images  i ON i.id = v.image_id
         LEFT JOIN hosts h ON h.id = v.host_id
         LEFT JOIN scaling_group_members m ON m.vm_id = v.id
         LEFT JOIN scaling_groups g ON g.id = m.group_id
        WHERE ($1::int IS NULL OR v.tenant_id = $1)
        ORDER BY v.state = 'TERMINATED', v.id DESC`,
      [scope]
    );

    return ok({
      vms: vms.map((vm) => ({
        id: vm.id,
        name: vm.name,
        vcpu: vm.vcpu,
        ramGb: vm.ram_gb,
        state: vm.state,
        cpuUtilPercent: vm.cpu_util_percent,
        createdAt: vm.created_at,
        tenant: { id: vm.tenant_id, name: vm.tenant_name },
        host: vm.host_id
          ? { id: vm.host_id, name: vm.host_name, poweredOn: vm.host_powered_on }
          : null,
        image: { id: vm.image_id, name: vm.image_name, osFamily: vm.os_family },
        group: vm.group_id ? { id: vm.group_id, name: vm.group_name } : null,
      })),
    });
  } catch (error) {
    return fail(error);
  }
}

/**
 * POST /api/vms
 * { name, tenantId?, vcpu, ramGb, imageId }
 *
 * A tenant user may only create for themselves; tenantId is ignored for
 * them and taken from the session. An admin must say which tenant.
 */
export async function POST(request) {
  try {
    const user = await requireUser();
    const body = await readJson(request);

    const tenantId =
      user.role === 'ADMIN'
        ? requireInt(body.tenantId, 'tenantId', { min: 1 })
        : Number(user.tenant_id);

    assertTenantAccess(user, tenantId);

    const vcpu = requireInt(body.vcpu, 'vcpu', { min: 1, max: 1024 });
    const ramGb = requireInt(body.ramGb, 'ramGb', { min: 1, max: 1024 });
    const imageId = requireInt(body.imageId, 'imageId', { min: 1 });

    if (!body.name) throw new HttpError(400, 'A VM needs a name.');

    const { vm, host, policy } = await createVm({
      name: body.name,
      tenantId,
      vcpu,
      ramGb,
      imageId,
      actor: user.email,
    });

    return ok(
      {
        vm: { id: vm.id, name: vm.name, state: vm.state, vcpu: vm.vcpu, ramGb: vm.ram_gb },
        placedOn: { id: host.id, name: host.name },
        policy,
        message: `"${vm.name}" was placed on ${host.name} by the ${policy.replace('_', '-').toLowerCase()} policy.`,
      },
      201
    );
  } catch (error) {
    return fail(error);
  }
}
