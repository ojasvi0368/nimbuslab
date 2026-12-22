import { PROBLEM_NUMBER } from '../config/system-parameters.js';

/**
 * The payload for GET /health.
 *
 * Required by the brief:
 *   { "roll_no": "...", "problem": 1, "commit": "a1b2c3d" }
 *
 * The commit is read from the environment rather than from a file in the
 * repository, because a value committed to the repository could never be
 * the hash of the commit that contains it. Vercel injects
 * VERCEL_GIT_COMMIT_SHA at build time from the commit it actually built,
 * which is what makes this field proof that the running deployment came
 * from the repository the evaluator is looking at.
 */
export function healthPayload() {
  const sha =
    process.env.VERCEL_GIT_COMMIT_SHA || // Vercel
    process.env.RENDER_GIT_COMMIT ||     // Render, if this is ever hosted there
    process.env.GIT_COMMIT_SHA ||        // set by hand anywhere else
    'local-dev';

  return {
    roll_no: process.env.ROLL_NO ?? 'ROLL_NO not set',
    problem: PROBLEM_NUMBER,
    commit: sha === 'local-dev' ? sha : sha.slice(0, 7),
  };
}
