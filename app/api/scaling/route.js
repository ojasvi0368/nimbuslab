import { requireUser, assertTenantAccess, tenantScope } from '../../../lib/auth.js';
import { listGroups, createGroup } from '../../../lib/autoscale.js';
import { ok, fail, readJson, requireInt } from '../../../lib/api.js';
import {
  DEFAULT_SCALE_OUT_CPU_PERCENT,
  DEFAULT_SCALE_IN_CPU_PERCENT,
  DEFAULT_GROUP_MIN_SIZE,
  DEFAULT_GROUP_MAX_SIZE,
} from '../../../config/system-parameters.js';

export const dynamic = 'force-dynamic';

/** GET /api/scaling - auto-scaling groups visible to the caller. */
export async function GET() {
  try {
    const user = await requireUser();
    const groups = await listGroups(tenantScope(user));
    return ok({
      groups,
      defaults: {
        scaleOutCpuPct: DEFAULT_SCALE_OUT_CPU_PERCENT,
        scaleInCpuPct: DEFAULT_SCALE_IN_CPU_PERCENT,
        minSize: DEFAULT_GROUP_MIN_SIZE,
        maxSize: DEFAULT_GROUP_MAX_SIZE,
      },
    });
  } catch (error) {
    return fail(error);
  }
}

/** POST /api/scaling - create a group and bring it to its minimum size. */
export async function POST(request) {
  try {
    const user = await requireUser();
    const body = await readJson(request);

    const tenantId =
      user.role === 'ADMIN'
        ? requireInt(body.tenantId, 'tenantId', { min: 1 })
        : Number(user.tenant_id);
    assertTenantAccess(user, tenantId);

    const { group, created } = await createGroup(
      {
        name: body.name,
        tenantId,
        imageId: requireInt(body.imageId, 'imageId', { min: 1 }),
        templateVcpu: requireInt(body.templateVcpu, 'templateVcpu', { min: 1, max: 64 }),
        templateRamGb: requireInt(body.templateRamGb, 'templateRamGb', { min: 1, max: 128 }),
        scaleOutCpuPct: requireInt(
          body.scaleOutCpuPct ?? DEFAULT_SCALE_OUT_CPU_PERCENT,
          'scaleOutCpuPct',
          { min: 1, max: 100 }
        ),
        scaleInCpuPct: requireInt(
          body.scaleInCpuPct ?? DEFAULT_SCALE_IN_CPU_PERCENT,
          'scaleInCpuPct',
          { min: 0, max: 99 }
        ),
        minSize: requireInt(body.minSize ?? DEFAULT_GROUP_MIN_SIZE, 'minSize', { min: 0, max: 20 }),
        maxSize: requireInt(body.maxSize ?? DEFAULT_GROUP_MAX_SIZE, 'maxSize', { min: 1, max: 20 }),
      },
      user.email
    );

    return ok(
      {
        group: { id: group.id, name: group.name },
        createdVms: created.map((vm) => ({ id: vm.id, name: vm.name })),
        message: `Group "${group.name}" created with ${created.length} VM(s) to meet its minimum size.`,
      },
      201
    );
  } catch (error) {
    return fail(error);
  }
}
