import { query } from '../../../lib/db.js';
import { requireUser } from '../../../lib/auth.js';
import { parseVmRequest } from '../../../lib/nl-request.js';
import { ok, fail, readJson } from '../../../lib/api.js';

export const dynamic = 'force-dynamic';

/**
 * POST /api/parse-request   { text }
 *
 * Turns a sentence into a suggested VM shape. Rule-based, not a language
 * model - see lib/nl-request.js for why. The response always says so, so
 * nothing in the UI can imply otherwise.
 */
export async function POST(request) {
  try {
    await requireUser();
    const { text } = await readJson(request);

    const images = await query('SELECT id, name FROM images ORDER BY id');
    const result = parseVmRequest(text, images);

    return ok({ ...result, method: 'rule-based parser (no external AI service)' });
  } catch (error) {
    return fail(error);
  }
}
