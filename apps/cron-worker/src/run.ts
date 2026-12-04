import { callJob, userAgent, type CallDeps, type CallOutcome } from "./call";
import { evaluateGate, gateEnabled, gateRequest, type GateCache, type GateEnv, type GateKey } from "./gate";
import {
  FAST_TRIGGER, JOBS, LEGACY_FAST_EVERY_MIN, TRIGGER_CRON, dueJobs, firstSlotOfHour, triggerFor, triggersOf, type EnvName, type Job,
} from "./schedule";
import { captureJobFailure, parseDsn, type Dsn } from "./sentry";

export interface Env extends GateEnv {
  ENV_NAME: string;
  BASE_URL: string;
  /** Kill switch (owner 2026-10-01: "true" by default in wrangler.json). Anything but "true" runs no SCHEDULED job (the hourly firing only probes /api/health); the manual `/run` endpoint is unaffected. */
  ACTIVE: string;
  CRON_SECRET: string;
  /** Required on prod; recommended on stg. Unset means no events, and the run line says `sentry:"off"`. */
  SENTRY_DSN?: string;
}

export interface RunDeps extends CallDeps {
  log: (line: Record<string, unknown>) => void;
  uuid: () => string;
}

export interface JobResult extends CallOutcome {
  job: string;
  /** Present only when a Sentry event was attempted for this job: did Sentry accept it (I-3)? */
  sentryDelivered?: boolean;
  /** R2: a failure NOT sent to Sentry because a scheduled firing is not its trigger's first slot of the UTC hour. */
  sentryThrottled?: true;
}

export interface RunContext {
  run: "scheduled" | "manual";
  cron?: string;
  /** Present on a SCHEDULED FAST firing of an env whose gate is on (runDue sets it); absent = nothing is gated (a manual run
   *  never is). `pass` is 1 for the firing's own moment and 2 for its half-minute pass. */
  gate?: { pass: 1 | 2 };
  /** The ids of jobs whose failure already reached Sentry earlier in THIS firing (runDue passes the first pass's). The second pass
   *  of the first slot of the hour shares its scheduled time, so without this a job that fails in both passes raises two events in
   *  the one hour that is allowed one (R2). */
  alreadyReported?: ReadonlySet<string>;
}

/** The firing's second, half-minute pass (owner 2026-12-02: a 30 s cadence on a 1-minute trigger): it starts this long after the
 *  firing began, on the wall clock, and is skipped when the first pass ran so long that it would start past `SECOND_PASS_LATEST_MS`
 *  (the next firing is due at 60 s; a second pass that late only overlaps it). */
export const SECOND_PASS_AT_MS = 30_000;
export const SECOND_PASS_LATEST_MS = 50_000;

const legacyEveryMin = (envName: string): number => {
  if (!Object.hasOwn(LEGACY_FAST_EVERY_MIN, envName)) throw new Error(`legacyEveryMin: no legacy cadence for env ${JSON.stringify(envName)}`);
  return LEGACY_FAST_EVERY_MIN[envName as EnvName];
};

export const RUN_DEADLINE_MS = 12 * 60_000;
const PROBE_TIMEOUT_MS = 10_000;

/**
 * Does a gated row call the app now? One `event:"gate"` line says why, so a quiet stg is legible in the logs.
 *  - FLOOR: the first slot of the UTC hour's FIRST pass runs every gated row regardless (no gate call, no subrequest). It is the
 *    bound on whatever `cron_gate()` does not cover (retention purges, the outbox's hook redrive and scrub, the camera evidence's
 *    2-minute delay): at most an hour late, never never.
 *  - open: the function's key for this job is true. closed: it is false. Open runs the row; closed skips it.
 *  - unknown (the call failed, the answer has no boolean for this key, or the Worker has no Supabase secret): the row runs on the
 *    cadence its env's fast trigger had before the gate (`LEGACY_FAST_EVERY_MIN`), first pass only, so a gate outage never makes
 *    stg fire more often than before. A gate that is down must not be invisible, so an unknown verdict is logged at `warn`, and
 *    the first slot of the hour raises ONE Sentry event for it (`alertGateUnknown`; the floor pass of that slot makes no gate call,
 *    so it is the slot's second pass that sees the verdict).
 */
async function gateRuns(
  job: Job,
  key: GateKey,
  scheduledTime: Date,
  env: Env,
  deps: RunDeps,
  pass: 1 | 2,
  cache: GateCache,
  at: string,
  dsn: Dsn | null,
): Promise<boolean> {
  const trigger = triggerFor(job, env.ENV_NAME);
  let state: string;
  let via: string;
  let ran: boolean;
  if (pass === 1 && firstSlotOfHour(trigger, scheduledTime)) {
    state = "floor";
    via = "first-slot-of-hour";
    ran = true;
  } else {
    const v = await evaluateGate(key, env, deps, cache);
    state = v.state;
    via = v.via;
    ran = v.state === "open" || (v.state === "unknown" && pass === 1 && scheduledTime.getUTCMinutes() % legacyEveryMin(env.ENV_NAME) === 0);
    // ONE event per pass, not one per job: the verdict is shared (the cache), and so is its failure.
    if (v.state === "unknown" && !cache.alerted && firstSlotOfHour(trigger, scheduledTime)) {
      cache.alerted = true;
      await alertGateUnknown(scheduledTime, env, deps, dsn, v.via);
    }
  }
  deps.log({ event: "gate", ...(state === "unknown" ? { level: "warn" } : {}), env: env.ENV_NAME, scheduledTime: at, pass, job: job.id, state, via, ran });
  return ran;
}

/**
 * A gate that cannot answer (a 401, a 406 for a schema not yet exposed, a timeout, a malformed body, or no Supabase secret at all)
 * leaves the Worker on its old cadence and saves nothing, silently. So the first slot of the hour says so once, as a Sentry event
 * (best-effort, like every Sentry call here: it never throws). `via` is the verdict's own vocabulary (`http_406`, `timeout`,
 * `unconfigured`, ...): a status or a word, never a URL, a key or a response body. A caller that is not at the first slot of the
 * hour does not call this.
 */
async function alertGateUnknown(scheduledTime: Date, env: Env, deps: RunDeps, dsn: Dsn | null, via: string): Promise<void> {
  if (!dsn) return;
  const http = /^http_(\d{3})$/.exec(via);
  await captureJobFailure(deps.fetch, dsn, {
    environment: env.ENV_NAME,
    run: "scheduled",
    failure: { job: "cron-worker-gate", status: "degraded", httpStatus: http ? Number(http[1]) : null, attempts: 1, ms: 0, degraded: { [`gate-unknown:${via}`]: 1 } },
    eventId: deps.uuid().replace(/-/g, ""),
    nowMs: deps.now(),
  });
}

/**
 * Run the given jobs sequentially. Every job yields a result and a log line.
 * A job that is not ok (error, or degraded under R3) also raises ONE Sentry
 * error event when a DSN is set, and its job line says whether Sentry accepted
 * it (`sentryDelivered`, I-3): a failed delivery is logged, never thrown, and
 * never stops the next job. R2 (option S): a SCHEDULED firing that is not its
 * trigger's first slot of the UTC hour sends no event; its job line says
 * `sentryThrottled` instead. A manual run is never throttled (R6). One closing `event:"run"` line names the Sentry
 * state and lists any undelivered events, so a missing DSN or a rejected one
 * shows in the log rather than as silence.
 */
export async function runJobs(
  jobs: readonly Job[],
  scheduledTime: Date,
  env: Env,
  deps: RunDeps,
  ctx: RunContext,
): Promise<JobResult[]> {
  const deadline = deps.now() + RUN_DEADLINE_MS;
  const target = { baseUrl: env.BASE_URL, secret: env.CRON_SECRET, userAgent: userAgent(env.ENV_NAME) };
  const dsn = parseDsn(env.SENTRY_DSN);
  const at = scheduledTime.toISOString();
  const results: JobResult[] = [];
  const gated = ctx.run === "scheduled" && ctx.gate !== undefined && gateEnabled(env);
  // One gate call per pass, made by the first job that needs a verdict and read by the rest (gate.ts `GateCache`).
  const gateCache: GateCache = {};
  const gateSkipped: string[] = [];
  for (const job of jobs) {
    if (gated && job.gate && !(await gateRuns(job, job.gate, scheduledTime, env, deps, ctx.gate!.pass, gateCache, at, dsn))) {
      gateSkipped.push(job.id);
      continue;
    }
    const result: JobResult = { job: job.id, ...(await callJob(job, target, deps, deadline)) };
    // R2: one event per hour per job: only the trigger's first slot reports, and (M2) only once in that slot's firing even when the
    // firing runs the job in both passes (they share the scheduled time, so both are "the first slot").
    const throttled = ctx.run === "scheduled" && (!firstSlotOfHour(triggerFor(job, env.ENV_NAME), scheduledTime) || ctx.alreadyReported?.has(job.id) === true);
    if (result.status !== "ok" && throttled) {
      result.sentryThrottled = true;
    } else if (dsn && result.status !== "ok") {
      result.sentryDelivered = await captureJobFailure(deps.fetch, dsn, {
        environment: env.ENV_NAME,
        run: ctx.run,
        failure: result,
        eventId: deps.uuid().replace(/-/g, ""),
        nowMs: deps.now(),
      });
    }
    deps.log({ event: "job", env: env.ENV_NAME, run: ctx.run, scheduledTime: at, ...result });
    results.push(result);
  }
  deps.log({
    event: "run",
    env: env.ENV_NAME,
    run: ctx.run,
    cron: ctx.cron ?? null,
    scheduledTime: at,
    jobs: results.length,
    pass: ctx.gate?.pass ?? null,
    gateSkipped,
    notOk: results.filter((r) => r.status !== "ok").map((r) => r.job),
    sentry: dsn ? "on" : env.SENTRY_DSN ? "misconfigured" : "off",
    sentryUndelivered: results.filter((r) => r.sentryDelivered === false).map((r) => r.job),
  });
  return results;
}

/**
 * M3 (Task 4 review): an ENV_NAME the table has no trigger for is a misconfigured Worker, and `triggersOf` throws for it.
 * The throw alone reaches only Cloudflare's own invocation log, so say it here first: an error line on every firing, and
 * one Sentry event an hour (only the hourly trigger's firing sends it, so a Worker that fires every minute is one event an
 * hour, not sixty). Best-effort like every Sentry call here: it never throws, and the caller rethrows the ORIGINAL error.
 */
async function reportUnknownEnv(scheduledTime: Date, cron: string, env: Env, deps: RunDeps, err: unknown): Promise<void> {
  deps.log({
    event: "unknown-env",
    level: "error",
    env: env.ENV_NAME,
    cron,
    scheduledTime: scheduledTime.toISOString(),
    error: err instanceof Error ? err.message : String(err),
  });
  const dsn = parseDsn(env.SENTRY_DSN);
  if (!dsn || cron !== TRIGGER_CRON) return;
  await captureJobFailure(deps.fetch, dsn, {
    environment: env.ENV_NAME,
    run: "scheduled",
    failure: { job: "cron-worker", status: "degraded", httpStatus: null, attempts: 0, ms: 0, degraded: { "unknown-env": 1 } },
    eventId: deps.uuid().replace(/-/g, ""),
    nowMs: deps.now(),
  });
}

/** The `scheduled` handler's body: one invocation of one trigger. */
export async function runDue(
  scheduledTime: Date,
  cron: string,
  env: Env,
  deps: RunDeps,
  jobs: readonly Job[] = JOBS,
): Promise<JobResult[]> {
  // R4: a trigger no row names is config drift (a dashboard-added cron, or
  // wrangler.json ahead of the table). Refuse it BY NAME and never guess.
  let triggers: string[];
  try {
    triggers = triggersOf(env.ENV_NAME, jobs);
  } catch (err) {
    await reportUnknownEnv(scheduledTime, cron, env, deps, err);
    throw err;
  }
  if (!triggers.includes(cron)) {
    deps.log({ event: "unknown-trigger", level: "error", env: env.ENV_NAME, cron, scheduledTime: scheduledTime.toISOString() });
    return [];
  }
  if (env.ACTIVE !== "true") {
    // Inactive (the kill switch is off): prove reachability from real
    // Cloudflare infra (spec §9 R1) without running a job. Once an hour,
    // never on every tick of a faster trigger.
    if (cron === TRIGGER_CRON) await probe(scheduledTime, env, deps);
    return [];
  }
  const due = dueJobs(scheduledTime, cron, env.ENV_NAME, jobs);
  // A FAST firing of an env whose gate is on runs its gated rows twice, 30 s apart (a 30 s cadence on a 1-minute trigger).
  if (!(gateEnabled(env) && cron === FAST_TRIGGER[env.ENV_NAME as EnvName])) {
    return runJobs(due, scheduledTime, env, deps, { run: "scheduled", cron });
  }
  const startedMs = deps.now();
  const first = await runJobs(due, scheduledTime, env, deps, { run: "scheduled", cron, gate: { pass: 1 } });
  // Only a row due on EVERY firing is run again: a `minuteMod` row (external-play, every 5 minutes) is due once per its period and
  // would fire twice in that minute. An ungated row is never run again either.
  const again = due.filter((j) => j.gate !== undefined && j.due.kind === "every");
  if (again.length === 0) return first;
  // M5: with no Supabase URL or key the gate is unknown for ever, and an unknown gate never runs a row in the second pass, so waiting
  // 30 s for it would hold the invocation open (billed wall-clock) to do nothing. Say so, once an hour (M3), and finish.
  if (gateRequest(env) === null) {
    deps.log({ event: "second-pass-skipped", level: "warn", env: env.ENV_NAME, cron, scheduledTime: scheduledTime.toISOString(), reason: "gate-unconfigured" });
    if (firstSlotOfHour(cron, scheduledTime)) await alertGateUnknown(scheduledTime, env, deps, parseDsn(env.SENTRY_DSN), "unconfigured");
    return first;
  }
  const late = deps.now() - startedMs;
  if (late >= SECOND_PASS_LATEST_MS) {
    deps.log({ event: "second-pass-skipped", env: env.ENV_NAME, cron, scheduledTime: scheduledTime.toISOString(), elapsedMs: late });
    return first;
  }
  if (late < SECOND_PASS_AT_MS) await deps.sleep(SECOND_PASS_AT_MS - late);
  // M2: a job whose failure reached Sentry in the first pass does not raise a second event for the same firing.
  const alreadyReported = new Set(first.filter((r) => r.sentryDelivered === true).map((r) => r.job));
  return [...first, ...(await runJobs(again, scheduledTime, env, deps, { run: "scheduled", cron, gate: { pass: 2 }, alreadyReported }))];
}

async function probe(scheduledTime: Date, env: Env, deps: RunDeps): Promise<void> {
  let httpStatus: number | null = null;
  let error: string | undefined;
  try {
    const res = await deps.fetch(`${env.BASE_URL}/api/health`, {
      headers: { "user-agent": userAgent(env.ENV_NAME) },
      redirect: "manual", // M-3: a redirecting /api/health is a finding, not something to chase
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    httpStatus = res.status;
    await res.text().catch(() => undefined);
  } catch (err) {
    error = String(err);
  }
  deps.log({ event: "probe", env: env.ENV_NAME, scheduledTime: scheduledTime.toISOString(), httpStatus, error });
}

export function liveDeps(): RunDeps {
  return {
    fetch: (input, init) => fetch(input, init),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    // A line that says `level: "warn"` (a gate that cannot answer) is written at warn level, so Workers Logs can filter on it.
    log: (line) => (line.level === "warn" ? console.warn : console.log)(JSON.stringify(line)),
    uuid: () => crypto.randomUUID(),
  };
}
