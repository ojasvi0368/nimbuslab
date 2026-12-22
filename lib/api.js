import { NextResponse } from 'next/server';
import { HttpError } from './auth.js';

/**
 * Shared helpers for the API routes.
 *
 * Every route returns JSON with the same shape, so the frontend has one
 * error path rather than one per endpoint:
 *
 *   success -> { ...payload }
 *   failure -> { error: "a sentence a human can act on", code?: "..." }
 */

export function ok(payload, status = 200) {
  return NextResponse.json(payload, { status });
}

/**
 * Turn any thrown value into a response.
 *
 * An HttpError carries the status the route meant. Anything else is a bug,
 * so it is logged on the server and reported as a generic 500: internal
 * messages and stack traces must not reach the browser, because they leak
 * table names and file paths to anybody who can hit the API.
 */
export function fail(error) {
  if (error instanceof HttpError) {
    return NextResponse.json({ error: error.message, ...error.extra }, { status: error.status });
  }

  // Postgres unique-violation, in case one slips past an explicit check.
  if (error?.code === '23505') {
    return NextResponse.json({ error: 'That name is already taken.' }, { status: 409 });
  }

  console.error('[nimbuslab] unhandled error:', error);
  return NextResponse.json(
    { error: 'Something went wrong on the server. Please try again.' },
    { status: 500 }
  );
}

/** Parse a JSON body, rejecting a malformed one with a clear message. */
export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'The request body must be valid JSON.');
  }
}

/** Read an integer query parameter, or a fallback. */
export function intParam(request, name, fallback = null) {
  const raw = new URL(request.url).searchParams.get(name);
  if (raw === null || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : fallback;
}

/** Require a field to be an integer within bounds. */
export function requireInt(value, field, { min = -Infinity, max = Infinity } = {}) {
  const number = typeof value === 'string' ? Number.parseInt(value, 10) : value;
  if (!Number.isInteger(number)) throw new HttpError(400, `${field} must be a whole number.`);
  if (number < min || number > max) {
    throw new HttpError(400, `${field} must be between ${min} and ${max}.`);
  }
  return number;
}
