import { getSession } from '../../../../lib/auth.js';
import { ok, fail } from '../../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * GET /api/auth/me
 * Who is calling. Returns { user: null } rather than 401 when nobody is
 * signed in, so the frontend can ask on every page load without treating
 * "logged out" as an error.
 */
export async function GET() {
  try {
    const user = await getSession();
    if (!user) return ok({ user: null });

    return ok({
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        tenantId: user.tenant_id,
        tenantName: user.tenant_name,
      },
    });
  } catch (error) {
    return fail(error);
  }
}
