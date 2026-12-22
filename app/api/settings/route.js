import { pool, transaction } from '../../../lib/db.js';
import { requireUser, requireAdmin } from '../../../lib/auth.js';
import { getPlacementPolicy, setPlacementPolicy } from '../../../lib/settings.js';
import { appendEvent, EVENT } from '../../../lib/events.js';
import { ok, fail, readJson } from '../../../lib/api.js';
import { PLACEMENT_POLICIES, SYSTEM_PARAMETERS } from '../../../config/system-parameters.js';

export const dynamic = 'force-dynamic';

/** GET /api/settings - the active placement policy and the fixed parameters. */
export async function GET() {
  try {
    await requireUser();
    const policy = await getPlacementPolicy(pool);
    return ok({
      placementPolicy: policy,
      availablePolicies: PLACEMENT_POLICIES,
      parameters: SYSTEM_PARAMETERS,
    });
  } catch (error) {
    return fail(error);
  }
}

/**
 * PATCH /api/settings  { placementPolicy: "BEST_FIT" | "FIRST_FIT" }
 *
 * Admin only. The change takes effect for the next placement; VMs already
 * placed are not moved, because a scheduling policy decides where new work
 * goes, not where old work lives. Use Consolidate to re-pack.
 */
export async function PATCH(request) {
  try {
    const user = await requireAdmin();
    const { placementPolicy } = await readJson(request);

    const result = await transaction(async (client) => {
      const previous = await getPlacementPolicy(client);
      const next = await setPlacementPolicy(client, placementPolicy);

      if (previous !== next) {
        await appendEvent(client, {
          type: EVENT.POLICY_CHANGED,
          actor: user.email,
          detail: { from: previous, to: next },
        });
      }
      return { previous, next };
    });

    return ok({
      placementPolicy: result.next,
      changed: result.previous !== result.next,
      message: `Placement policy is now ${result.next.replace('_', '-').toLowerCase()}. It applies to the next VM placed; existing VMs stay where they are.`,
    });
  } catch (error) {
    return fail(error);
  }
}
