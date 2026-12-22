import { queryOne } from '../../../../lib/db.js';
import { requireUser, assertTenantAccess, HttpError } from '../../../../lib/auth.js';
import { startVm, stopVm, terminateVm, migrateVm } from '../../../../lib/vm-service.js';
import { ok, fail, readJson, requireInt } from '../../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/vms/{id}
 * { action: "start" | "stop" | "terminate" | "migrate", targetHostId? }
 *
 * One endpoint for the whole lifecycle, because every transition is the
 * same kind of thing: a state change on one VM. The ownership check runs
 * before the action, so changing the id in the URL to another tenant's VM
 * returns 403 and nothing happens.
 */
export async function PATCH(request, { params }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const vmId = Number.parseInt(id, 10);
    if (!Number.isFinite(vmId)) throw new HttpError(400, 'That is not a valid VM id.');

    const vm = await queryOne('SELECT id, tenant_id, name FROM vms WHERE id = $1', [vmId]);
    if (!vm) throw new HttpError(404, 'That VM does not exist.');
    assertTenantAccess(user, vm.tenant_id);

    const body = await readJson(request);
    const action = String(body.action ?? '').toLowerCase();

    switch (action) {
      case 'start': {
        const result = await startVm(vmId, user.email);
        return ok({
          vm: { id: vmId, state: 'RUNNING' },
          host: { id: result.host.id, name: result.host.name },
          migrated: result.migrated,
          message: result.migrated
            ? `"${vm.name}" was started on ${result.host.name}. Its original host no longer had room, so it was migrated automatically.`
            : `"${vm.name}" was started on ${result.host.name}.`,
        });
      }

      case 'stop': {
        await stopVm(vmId, user.email);
        return ok({
          vm: { id: vmId, state: 'STOPPED' },
          message: `"${vm.name}" was stopped. Its vCPU and RAM are free again; it stays on its host.`,
        });
      }

      case 'terminate': {
        await terminateVm(vmId, user.email);
        return ok({
          vm: { id: vmId, state: 'TERMINATED' },
          message: `"${vm.name}" was terminated. Its past usage stays on the bill.`,
        });
      }

      case 'migrate': {
        // Live migration is an infrastructure operation: a tenant does not
        // get to choose which host their VM sits on.
        if (user.role !== 'ADMIN') {
          throw new HttpError(403, 'Only the platform admin can migrate a VM between hosts.');
        }
        const targetHostId = requireInt(body.targetHostId, 'targetHostId', { min: 1 });
        const result = await migrateVm(vmId, targetHostId, user.email);
        return ok({
          vm: { id: vmId },
          from: result.from ? { id: result.from.id, name: result.from.name } : null,
          to: { id: result.to.id, name: result.to.name },
          message: `"${vm.name}" was live-migrated from ${result.from?.name ?? 'unassigned'} to ${result.to.name} without stopping, so its billing period was not interrupted.`,
        });
      }

      default:
        throw new HttpError(
          400,
          'action must be one of: start, stop, terminate, migrate.'
        );
    }
  } catch (error) {
    return fail(error);
  }
}

/** GET /api/vms/{id} - one VM with its own event history. */
export async function GET(request, { params }) {
  try {
    const user = await requireUser();
    const { id } = await params;
    const vmId = Number.parseInt(id, 10);

    const vm = await queryOne(
      `SELECT v.*, h.name AS host_name, i.name AS image_name, t.name AS tenant_name
         FROM vms v
         LEFT JOIN hosts h ON h.id = v.host_id
         JOIN images i ON i.id = v.image_id
         JOIN tenants t ON t.id = v.tenant_id
        WHERE v.id = $1`,
      [vmId]
    );
    if (!vm) throw new HttpError(404, 'That VM does not exist.');
    assertTenantAccess(user, vm.tenant_id);

    return ok({ vm });
  } catch (error) {
    return fail(error);
  }
}
