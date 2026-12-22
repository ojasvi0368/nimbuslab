'use client';

/**
 * The browser's side of the API.
 *
 * Every page talks to the backend through these two functions, so error
 * handling is written once. The server always answers with JSON, and an
 * error always carries a human sentence in `error`, so the UI can show the
 * server's own wording instead of inventing "Something went wrong".
 */

export async function apiGet(path) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  return unwrap(response);
}

export async function apiSend(path, method, body) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return unwrap(response);
}

async function unwrap(response) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError(
      `The server replied with ${response.status} and no JSON body.`,
      response.status
    );
  }

  if (!response.ok) {
    throw new ApiError(payload.error ?? `Request failed (${response.status}).`, response.status, payload);
  }
  return payload;
}

export class ApiError extends Error {
  constructor(message, status, payload = {}) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

/** Short, readable timestamps. The console shows a lot of them. */
export function formatTime(value) {
  if (!value) return '-';
  const date = new Date(value);
  return date.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatHours(hours) {
  if (hours == null) return '-';
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  return `${hours.toFixed(2)} h`;
}

export function rupees(amount) {
  return `₹${Number(amount ?? 0).toFixed(2)}`;
}
