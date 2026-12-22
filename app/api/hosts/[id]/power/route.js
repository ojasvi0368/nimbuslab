import { requireAdmin, HttpError } from '../../../../../lib/auth.js';
import { powerOnHost } from '../../../../../lib/consolidation.js';
import { transaction } from '../../../../../lib/db.js';
import { loadHostsWithUsage } from '../../../../../lib/capacity.js';
import { appendEvent, EVENT } from '../../../../../lib/events.js';
import { ok, fail, readJson } from '../../../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * POST /api/hosts/{id}/power   { on: true | false }
 *
 * Admin-only. Powering a host off is refused while it still has running
 * VMs: a real console would have to evacuate them first, and silently
 * killing somebody's VM to free a host is exactly the kind of thing a
 * multi-tenant platform must never do. Use Consolidate to move them.
 */
export async function POST(request, { params }) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    const hostId = Number.parseInt(id, 10);
    const { on } = await readJson(request);

    if (typeof on !== 'boolean') {
      throw new HttpError(400, 'Send { "on": true } or { "on": false }.');
    }

    if (on) {
      const result = await powerOnHost(hostId, user.email);
      if (!result) throw new HttpError(404, 'That host does not exist.');
      return ok({ hostId, poweredOn: true, changed: result.changed });
    }

    const result = await transaction(async (client) => {
      const hosts = await loadHostsWithUsage(client);
      const host = hosts.find((h) => Number(h.id) === hostId);
      if (!host) throw new HttpError(404, 'That host does not exist.');

      if (host.runningVms > 0) {
        throw new HttpError(
          409,
          `Host ${host.name} still has ${host.runningVms} running VM(s). Migrate them or run Consolidate before powering it off.`
        );
      }
      if (!host.poweredOn) return { changed: false, host };

      await client.query('UPDATE hosts SET powered_on = FALSE WHERE id = $1', [hostId]);
      await appendEvent(client, {
        type: EVENT.HOST_POWERED_OFF,
        hostId,
        actor: user.email,
        detail: { hostName: host.name },
      });
      return { changed: true, host };
    });

    return ok({ hostId, poweredOn: false, changed: result.changed });
  } catch (error) {
    return fail(error);
  }
}
