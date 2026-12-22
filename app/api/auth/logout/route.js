import { clearSessionCookie } from '../../../../lib/auth.js';
import { ok, fail } from '../../../../lib/api.js';

export const dynamic = 'force-dynamic';

/** POST /api/auth/logout */
export async function POST() {
  try {
    await clearSessionCookie();
    return ok({ ok: true });
  } catch (error) {
    return fail(error);
  }
}
