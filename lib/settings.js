import {
  DEFAULT_PLACEMENT_POLICY,
  PLACEMENT_POLICIES,
} from '../config/system-parameters.js';
import { HttpError } from './auth.js';

/**
 * Runtime settings.
 *
 * The placement policy has to be changeable by an admin while the app is
 * running, so it cannot live in the config file alone - the config file
 * only supplies the value used before anybody changes it. Keeping it in the
 * database rather than in a module variable matters because the API runs as
 * serverless functions: a value held in memory would apply to one warm
 * instance and not to the next request, which might land somewhere else.
 */

const PLACEMENT_KEY = 'placement_policy';

export async function getPlacementPolicy(client) {
  const { rows } = await client.query('SELECT value FROM settings WHERE key = $1', [PLACEMENT_KEY]);
  const stored = rows[0]?.value;
  return PLACEMENT_POLICIES.includes(stored) ? stored : DEFAULT_PLACEMENT_POLICY;
}

export async function setPlacementPolicy(client, policy) {
  if (!PLACEMENT_POLICIES.includes(policy)) {
    throw new HttpError(
      400,
      `Unknown placement policy "${policy}". Allowed: ${PLACEMENT_POLICIES.join(', ')}.`
    );
  }
  await client.query(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [PLACEMENT_KEY, policy]
  );
  return policy;
}
