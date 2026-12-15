"use client";

import { emitSavingSlow } from "@/lib/saving-status";

// Fetch helper for the /api/v1 envelope ({ ok, data | error, requestId } —
// doc 08 §1). Errors carry the typed code so callers can branch on
// SEQ_CONFLICT (resync) and PAYMENT_REQUIRED (upgrade gate).
export class ApiV1Error extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
    /** The response's `Retry-After`, in ms, when it sent a number of seconds (G4 T3). */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "ApiV1Error";
  }
}

/** G4 T3 (#266): the waits before each retry of a transient failure - three retries, so a write is tried up to four times
 *  over about seven seconds, then gives up and the caller says so. A server `Retry-After` shorter than a step shortens it. */
export const TRANSIENT_RETRY_WAITS_MS: readonly number[] = [1000, 2000, 4000];

/** G4 T3 (#266): is this failure a blip a keyed write may be sent again after? The network was down (`fetch` itself threw: a
 *  `TypeError`, never an abort), or the server said so (502/503/504, or its own TEMPORARILY_UNAVAILABLE). Never a 4xx, and
 *  never a plain 500: that one is a bug, and sending it again would only repeat it. */
export function isTransientApiError(err: unknown): boolean {
  if (err instanceof ApiV1Error) {
    return err.code === "TEMPORARILY_UNAVAILABLE" || err.status === 502 || err.status === 503 || err.status === 504;
  }
  return err instanceof TypeError;
}

export async function apiV1<T = unknown>(
  url: string,
  options?: RequestInit & {
    json?: unknown;
    /** Send a failed write again on a transient failure (G4 T3). Only for a write whose `json` carries an
     *  `idempotency_key`: the server answers a repeat of a write that landed from its ledger, so a retry cannot double it. */
    retryTransient?: boolean;
  },
): Promise<T> {
  const { json, retryTransient, ...rest } = options ?? {};
  if (retryTransient && !hasIdempotencyKey(json)) {
    throw new Error("apiV1: retryTransient needs json.idempotency_key - a retry of an unkeyed write could be applied twice");
  }
  const init: RequestInit = {
    ...rest,
    headers: { "Content-Type": "application/json", ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  };
  if (!retryTransient) return apiV1Once<T>(url, init);

  let slow = false;
  try {
    for (let retry = 0; ; retry++) {
      try {
        return await apiV1Once<T>(url, init);
      } catch (err) {
        if (retry >= TRANSIENT_RETRY_WAITS_MS.length || !isTransientApiError(err)) throw err;
        if (!slow) {
          slow = true;
          emitSavingSlow(true);
        }
        const step = TRANSIENT_RETRY_WAITS_MS[retry];
        const hinted = err instanceof ApiV1Error ? err.retryAfterMs : undefined;
        await new Promise<void>((resolve) => setTimeout(resolve, hinted === undefined ? step : Math.min(step, hinted)));
      }
    }
  } finally {
    if (slow) emitSavingSlow(false);
  }
}

function hasIdempotencyKey(json: unknown): boolean {
  if (typeof json !== "object" || json === null) return false;
  const key = (json as { idempotency_key?: unknown }).idempotency_key;
  return typeof key === "string" && key.length > 0;
}

/** `Retry-After` as ms when it is a plain number of seconds (the form the server sends); a date form is ignored. */
function retryAfterMsOf(res: Response): number | undefined {
  const raw = res.headers.get("Retry-After");
  if (raw === null || raw.trim() === "") return undefined;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

async function apiV1Once<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  // A body that is not JSON (a proxy's HTML 502) defaults to `{}` so the
  // status check below still throws a typed `ApiV1Error`. An ABORT is not
  // that: a signal that fires after the headers errors the body stream, and
  // defaulting it made a 200 resolve with `undefined` — which a bounded
  // refresh then wrote into its live state and crashed the next render on
  // (G1 review round 1). So an aborted read rethrows its own abort, and a
  // caller that tells "superseded" from "failed" by `AbortError` still can.
  const payload = (await res.json().catch((err: unknown) => {
    if (init.signal?.aborted) throw err;
    return {};
  })) as {
    ok?: boolean;
    data?: T;
    error?: { code?: string; message?: string; [k: string]: unknown };
  };
  if (!res.ok || payload.ok === false) {
    const { code = "UNKNOWN", message, ...extra } = payload.error ?? {};
    throw new ApiV1Error(message ?? `Request failed (${res.status})`, res.status, code, extra, retryAfterMsOf(res));
  }
  return payload.data as T;
}
