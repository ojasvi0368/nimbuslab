import { requireUser, tenantScope } from '../../../lib/auth.js';
import { simulateLoad } from '../../../lib/autoscale.js';
import { ok, fail, readJson, requireInt } from '../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * POST /api/load   { percent, spread? }
 *
 * Sets a simulated CPU utilisation on the caller's running VMs so the
 * auto-scaling groups have something to react to. A tenant user can only
 * move their own VMs' load; the admin moves the whole pool.
 *
 * This is openly a simulator. Nothing is actually computing - there is no
 * guest operating system to measure, because the VMs in this console are
 * rows in a table. What is real is the scaling logic that reads the number.
 */
export async function POST(request) {
  try {
    const user = await requireUser();
    const body = await readJson(request);

    const percent = requireInt(body.percent, 'percent', { min: 0, max: 100 });
    const spread = requireInt(body.spread ?? 0, 'spread', { min: 0, max: 50 });

    const result = await simulateLoad({
      tenantId: tenantScope(user),
      percent,
      spread,
      actor: user.email,
    });

    return ok({
      ...result,
      message: `${result.updated} running VM(s) set to about ${result.percent}% CPU.`,
    });
  } catch (error) {
    return fail(error);
  }
}
