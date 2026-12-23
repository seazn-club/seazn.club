/**
 * The work gate (owner decision 2026-12-02: a direct database read, NOT a KV flag; 2026-12-03: through ONE SECURITY DEFINER
 * function, not through schema exposure). A FAST-trigger job that carries a `gate` key calls the Seazn app only when the database
 * says there may be work for it; otherwise the Worker never touches the app, so stg's Fly machine (`min_machines_running = 0`)
 * stays asleep through an idle night.
 *
 * The database side is `seazn_club.cron_gate()` (db/migration/deltas/V570__stream_cron_gate.sql, redefined by every later
 * `V<n>__stream_cron_gate*.sql`, e.g. V598__stream_cron_gate_close_boards.sql; the NEWEST is the live definition): one read-only function that answers a
 * jsonb object with one boolean per gated job, `{"stream-tick": bool, "external-play-close": bool, "external-play": bool,
 * "external-play-premint": bool, "email-outbox": bool}`. A key is TRUE when ANY of that job's candidate queries could return a row. The function's predicates are a
 * SUPERSET of the route's own (a key may say "maybe work", never "no work" when there is some): the route re-judges every
 * candidate itself, so a false open costs one idle call, while a false closed would strand work. Housekeeping the function does
 * not cover is bounded by the hourly floor (run.ts `gateRuns`), not left to chance.
 *
 * One call per PASS, shared by every gated job in it (`GateCache`): a pass with five gated jobs asks once, not five times.
 *
 * FAIL OPEN, at the pre-gate cadence: a call that errors, times out, answers non-2xx, answers a body that is not a JSON object, or
 * answers an object WITHOUT a boolean for the job asked about is "unknown", never "closed". The caller then runs the job on the
 * cadence it had before the gate existed (run.ts, `LEGACY_FAST_EVERY_MIN`), so a Supabase blip, a Worker deployed before its
 * secrets are set, a project whose API does not expose the schema yet, or a function a newer Worker knows a key of and an older
 * migration does not, can neither strand work nor turn stg's 1-minute trigger into a minute-by-minute wake-up.
 */

/** The keys of the function's answer, which are also the ids of the jobs they gate. test/gate-sql.test.ts holds the migration's text
 *  to exactly these five, and apps/web/src/server/__tests__/cron-gate-migration.test.ts (the one CI runs against a database) holds
 *  the live answer to them. */
export const GATE_KEYS = ["stream-tick", "external-play-close", "external-play", "external-play-premint", "email-outbox"] as const;
export type GateKey = (typeof GATE_KEYS)[number];

export type GateState = "open" | "closed" | "unknown";
export interface GateVerdict {
  state: GateState;
  /** Why: `cron_gate` (open or closed: the function said so), or the failure (`http_500`, `timeout`, `missing_key:<job>`, ...). */
  via: string;
}

export interface GateEnv {
  /** "true" turns the gate on for this env. Anything else leaves every FAST job as before: no call, no second pass. */
  GATE?: string;
  /** Secret. The Supabase project URL, e.g. https://<ref>.supabase.co. */
  SUPABASE_URL?: string;
  /** Secret. The project's service_role key: the only role the function is granted to (see README.md "The work gate"). */
  SUPABASE_SERVICE_KEY?: string;
  /** The schema the function lives in (`Content-Profile`). The app's own default is `seazn_club`. */
  GATE_SCHEMA?: string;
}

export interface GateDeps {
  fetch: typeof fetch;
  now: () => number;
}

export const GATE_TIMEOUT_MS = 5_000;
export const DEFAULT_GATE_SCHEMA = "seazn_club";
export const GATE_FUNCTION = "cron_gate";

export const gateEnabled = (env: GateEnv): boolean => env.GATE === "true";

type GateRead = { ok: true; body: Record<string, unknown> } | { ok: false; why: string };

/** One pass's answer, read at most once: the first job that needs a verdict makes the call, the rest reuse it (a failure included). */
export interface GateCache {
  read?: Promise<GateRead>;
  /** Set by run.ts once this pass has raised its one "the gate cannot answer" Sentry event, so the other gated jobs of the pass do not. */
  alerted?: boolean;
}

/** Exported for the tests that pin the wire shape: the URL, headers and body the one call sends. Null without a URL or a key. */
export function gateRequest(env: GateEnv): { url: string; headers: Record<string, string>; body: string } | null {
  const base = env.SUPABASE_URL?.replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_KEY;
  if (!base || !key) return null;
  const schema = env.GATE_SCHEMA || DEFAULT_GATE_SCHEMA;
  const headers: Record<string, string> = {
    apikey: key,
    accept: "application/json",
    "content-type": "application/json",
    // PostgREST picks the schema of an RPC from Content-Profile on a POST (Accept-Profile on a GET); both are sent.
    "content-profile": schema,
    "accept-profile": schema,
  };
  // A legacy service_role key is a JWT and is also sent as the bearer; a new-style `sb_secret_` key is not one and must not be.
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`;
  return { url: `${base}/rest/v1/rpc/${GATE_FUNCTION}`, headers, body: "{}" };
}

async function readGate(env: GateEnv, deps: GateDeps): Promise<GateRead> {
  const req = gateRequest(env);
  if (!req) return { ok: false, why: "unconfigured" };
  try {
    const res = await deps.fetch(req.url, { method: "POST", headers: req.headers, body: req.body, redirect: "manual", signal: AbortSignal.timeout(GATE_TIMEOUT_MS) });
    if (!res.ok) {
      await res.text().catch(() => undefined);
      return { ok: false, why: `http_${res.status}` };
    }
    const body: unknown = await res.json().catch(() => undefined);
    if (body === null || typeof body !== "object" || Array.isArray(body)) return { ok: false, why: "not_object" };
    return { ok: true, body: body as Record<string, unknown> };
  } catch (err) {
    const name = (err as { name?: unknown } | null)?.name;
    return { ok: false, why: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network" };
  }
}

/**
 * The verdict for one gated job. `cache` is per pass: the first call makes the request, every other job in the pass reads its
 * answer. A key that is absent or not a boolean is `unknown` for THAT job (the others stay judged), never closed.
 */
export async function evaluateGate(key: GateKey, env: GateEnv, deps: GateDeps, cache: GateCache): Promise<GateVerdict> {
  if (!(GATE_KEYS as readonly string[]).includes(key)) throw new Error(`evaluateGate: ${JSON.stringify(key)} is not a key of the gate's answer`);
  cache.read ??= readGate(env, deps);
  const r = await cache.read;
  if (!r.ok) return { state: "unknown", via: r.why };
  const v = r.body[key];
  if (typeof v !== "boolean") return { state: "unknown", via: `missing_key:${key}` };
  return { state: v ? "open" : "closed", via: GATE_FUNCTION };
}
