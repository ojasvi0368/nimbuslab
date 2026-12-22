import { requireAdmin } from '../../../../lib/auth.js';
import { runConsolidation } from '../../../../lib/consolidation.js';
import { ok, fail, readJson } from '../../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/consolidate   { dryRun?: boolean }
 *
 * Bonus feature. With dryRun the plan is returned without being applied,
 * so the admin can see which VMs would move before anything does. Showing
 * a destructive-looking operation before performing it is the difference
 * between a tool an operator trusts and one they avoid.
 */
export async function POST(request) {
  try {
    const user = await requireAdmin();

    let dryRun = false;
    try {
      const body = await readJson(request);
      dryRun = Boolean(body?.dryRun);
    } catch {
      // An empty body is fine and means "apply it".
    }

    const summary = await runConsolidation(user.email, { dryRun });

    return ok({
      ...summary,
      message: dryRun
        ? `Plan only: ${summary.migrations.length} VM(s) would move and ${summary.hostsPoweredOff.length} host(s) would power off.`
        : `Moved ${summary.migrations.length} VM(s) and powered off ${summary.hostsPoweredOff.length} host(s), saving about ${summary.savings.kwhPerMonth} kWh a month.`,
    });
  } catch (error) {
    return fail(error);
  }
}
