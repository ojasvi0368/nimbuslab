import { queryOne } from '../../../../lib/db.js';
import {
  verifyPassword,
  signSession,
  setSessionCookie,
  HttpError,
} from '../../../../lib/auth.js';
import { ok, fail, readJson } from '../../../../lib/api.js';

export const dynamic = 'force-dynamic';

/** POST /api/auth/login  { email, password } */
export async function POST(request) {
  try {
    const { email, password } = await readJson(request);

    if (!email || !password) {
      throw new HttpError(400, 'Email and password are both required.');
    }

    const user = await queryOne(
      `SELECT u.id, u.email, u.password_hash, u.role, u.tenant_id, t.name AS tenant_name
         FROM users u
         LEFT JOIN tenants t ON t.id = u.tenant_id
        WHERE lower(u.email) = lower($1)`,
      [String(email).trim()]
    );

    // The same message for an unknown email and a wrong password, so the
    // endpoint cannot be used to find out which accounts exist.
    const invalid = new HttpError(401, 'Email or password is incorrect.');
    if (!user) throw invalid;
    if (!(await verifyPassword(String(password), user.password_hash))) throw invalid;

    await setSessionCookie(signSession(user));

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
