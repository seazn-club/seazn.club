import { describe, expect, it, vi } from "vitest";
import { GATE_KEYS, type GateKey } from "../src/gate";
import { SECOND_PASS_AT_MS, SECOND_PASS_LATEST_MS, liveDeps, runDue, runJobs, type Env, type RunDeps } from "../src/run";
import { handleManual } from "../src/manual";
import { FAST_TRIGGER, JOBS, LEGACY_FAST_EVERY_MIN, TRIGGER_CRON, dueJobs, type Job } from "../src/schedule";
import { HOURLY_EVERY_ROWS } from "./hourly-rows";

const HEALTHY = JSON.stringify({ ok: true, data: { failed: 0, skipped: 0, youtube: { failed: 0 }, seazn: { failed: 0 } } });
const SUPABASE = "https://proj.supabase.co";
const RPC = `${SUPABASE}/rest/v1/rpc/cron_gate`;
/** Wednesday 2026-12-02 10:<minute> UTC: no daily or weekly row is due, :00 is the hour's first slot, :17 is the hourly trigger's. */
const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 10, minute, 0));

const stgEnv = (over: Partial<Env> = {}): Env => ({
  ENV_NAME: "stg", BASE_URL: "https://stg.seazn.club", ACTIVE: "true", CRON_SECRET: "s", GATE: "true", SUPABASE_URL: SUPABASE, SUPABASE_SERVICE_KEY: "sb_secret_x", ...over,
});
const prodEnv = (over: Partial<Env> = {}): Env => stgEnv({ ENV_NAME: "prod", BASE_URL: "https://seazn.club", ...over });

type Answer = Record<string, unknown>;
const closed = (): Answer => Object.fromEntries(GATE_KEYS.map((k) => [k, false]));
const open = (...keys: GateKey[]): Answer => ({ ...closed(), ...Object.fromEntries(keys.map((k) => [k, true])) });
const ALL_OPEN: Answer = open(...GATE_KEYS);

interface Opts {
  /** What the function answers (or the failure it is). Called once per RPC; may be changed while the Worker sleeps. */
  answer?: Answer | (() => Response | Error);
  /** Called when the Worker sleeps (the half-minute wait): the database may change while it waits. */
  onSleep?: (ms: number) => void;
  /** Answers a job POST; may advance the clock. */
  post?: (path: string, advance: (ms: number) => void) => Response | Error;
  start?: Date;
  /** The HTTP status Sentry answers an envelope with (default 200). */
  sentryStatus?: number;
}

function harness(o: Opts = {}) {
  let answer: Opts["answer"] = o.answer ?? closed();
  let clock = (o.start ?? at(3)).getTime();
  const lines: Record<string, unknown>[] = [];
  const rpcs: { url: string; method: string; at: number }[] = [];
  const posts: string[] = [];
  const envelopes: string[] = [];
  /** How many event ids the Worker minted: an event it never builds mints none. */
  const uuids = { n: 0 };
  const sleeps: number[] = [];
  const advance = (ms: number) => void (clock += ms);
  const deps: RunDeps = {
    fetch: (async (url: string, init?: RequestInit) => {
      if (url.includes("/envelope/")) {
        envelopes.push(String(init?.body));
        return new Response("{}", { status: o.sentryStatus ?? 200 });
      }
      if (url.includes("/rest/v1/")) {
        rpcs.push({ url, method: String(init?.method), at: clock });
        const a = typeof answer === "function" ? answer() : new Response(JSON.stringify(answer), { status: 200 });
        if (a instanceof Error) throw a;
        return a;
      }
      posts.push(new URL(url).pathname);
      const r = o.post?.(new URL(url).pathname, advance) ?? new Response(HEALTHY);
      if (r instanceof Error) throw r;
      return r;
    }) as never,
    sleep: async (ms) => {
      sleeps.push(ms);
      o.onSleep?.(ms);
      clock += ms;
    },
    now: () => clock,
    log: (l) => void lines.push(l),
    uuid: () => (uuids.n++, "u"),
  };
  return {
    deps, lines, rpcs, posts, sleeps, envelopes, uuids,
    setAnswer: (a: Opts["answer"]) => void (answer = a),
    gateLines: () => lines.filter((l) => l.event === "gate"),
    runLines: () => lines.filter((l) => l.event === "run"),
    /** The Sentry events sent, parsed: the job tag and the message a person reads. */
    events: () =>
      envelopes.map((e) => {
        const ev = JSON.parse(e.split("\n")[2]!) as { tags: { job: string; http_status: string }; exception: { values: { value: string }[] } };
        return { job: ev.tags.job, httpStatus: ev.tags.http_status, message: ev.exception.values[0]!.value };
      }),
  };
}

const P = { stream: "/api/cron/stream-tick", close: "/api/cron/external-play-close", ext: "/api/cron/external-play", outbox: "/api/cron/email-outbox", premint: "/api/cron/external-play-premint" };
const count = (xs: string[], x: string) => xs.filter((y) => y === x).length;
/** The rows due at a firing, from the table itself (the call budget below is derived from them, not typed). */
const dueAt = (minute: number, env: string): Job[] => dueJobs(at(minute), FAST_TRIGGER[env as "stg" | "prod"], env);

describe("the gate in a FAST firing: a gated job calls the app only when its key is true", () => {
  it("OPEN: every due gated job is POSTed, and the gate WAS asked (anti-vacuity), through the one RPC", async () => {
    const h = harness({ answer: ALL_OPEN });
    await runDue(at(5), FAST_TRIGGER.stg, stgEnv(), h.deps);
    expect(h.rpcs.length, "the gate was queried").toBeGreaterThan(0);
    for (const r of h.rpcs) expect([r.url, r.method]).toEqual([RPC, "POST"]);
    expect(h.posts.slice(0, 5)).toEqual([P.stream, P.close, P.ext, P.outbox, P.premint]);
  });

  it("CLOSED: nothing is POSTed, the gate was queried, and the run line names the rows it held back", async () => {
    const h = harness({ answer: closed() });
    const results = await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), h.deps);
    expect(results).toEqual([]);
    expect(h.posts, "no call to the app").toEqual([]);
    expect(h.rpcs.length, "the gate was queried").toBeGreaterThan(0);
    expect(h.gateLines().map((l) => [l.pass, l.job, l.state, l.ran])).toEqual([
      [1, "stream-tick", "closed", false], [1, "external-play-close", "closed", false], [1, "email-outbox", "closed", false], [1, "external-play-premint", "closed", false],
      [2, "stream-tick", "closed", false], [2, "external-play-close", "closed", false], [2, "email-outbox", "closed", false], [2, "external-play-premint", "closed", false],
    ]);
    expect(h.runLines().map((l) => l.gateSkipped)).toEqual(Array(2).fill(["stream-tick", "external-play-close", "email-outbox", "external-play-premint"]));
  });

  it("each job is gated on its OWN key: one key true opens that job and no other (at a fifth minute, where all five are due)", async () => {
    const only = async (key: GateKey) => {
      const h = harness({ answer: open(key) });
      await runDue(at(5), FAST_TRIGGER.stg, stgEnv(), h.deps);
      return [...new Set(h.posts)];
    };
    expect(await only("stream-tick")).toEqual([P.stream]);
    expect(await only("email-outbox")).toEqual([P.outbox]);
    expect(await only("external-play")).toEqual([P.ext]);
    expect(await only("external-play-close"), "the close alone: the 5-minute sweep is not called with it").toEqual([P.close]);
    expect(await only("external-play-premint")).toEqual([P.premint]);
  });

  it("ONE gate call per pass, whatever the number of gated jobs: two calls in a firing with a second pass, one in a firing without", async () => {
    // :03 and :05 both run a second pass (the every-firing rows); the hourly trigger carries no gated row at all.
    for (const minute of [3, 5]) {
      const h = harness({ answer: closed(), start: at(minute) });
      await runDue(at(minute), FAST_TRIGGER.stg, stgEnv(), h.deps);
      expect(h.rpcs.length, `10:0${minute}`).toBe(2);
      expect(h.rpcs.map((r) => r.at), `10:0${minute}: pass 1 at the firing, pass 2 half a minute later`).toEqual([at(minute).getTime(), at(minute).getTime() + SECOND_PASS_AT_MS]);
    }
    const single = harness({ answer: closed() });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), single.deps);
    expect(count(single.gateLines().map((l) => String(l.pass)), "1"), "four gated jobs judged in pass 1, one call").toBe(4);
  });

  it("the subrequest budget: the gate costs at most two calls an invocation (one per pass), and the worst case, derived from the table, stays well under the Free plan's 50", () => {
    // Per pass: ONE gate call, one POST per due row, and at most one Sentry event per failing POST. The busiest firing is a fifth minute.
    let checked = 0;
    for (const env of ["stg", "prod"]) {
      const first = dueAt(5, env);
      const second = first.filter((j) => j.due.kind === "every");
      const worst = 1 + 2 * first.length + (1 + 2 * second.length);
      expect(worst, `${env} worst case`).toBeLessThanOrEqual(50);
      expect(worst, `${env} worst case is the arithmetic of 1 + 10 + 1 + 8`).toBe(20);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe("the 30 s cadence: the firing's gated every-firing rows run twice, half a minute apart", () => {
  it("at a minute that is not a multiple of five: the stream tick, the close, the outbox and the pre-mint pass are POSTed TWICE, with one 30 s sleep between", async () => {
    const h = harness({ answer: ALL_OPEN });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), h.deps);
    expect(h.posts).toEqual([P.stream, P.close, P.outbox, P.premint, P.stream, P.close, P.outbox, P.premint]);
    expect(h.sleeps).toEqual([SECOND_PASS_AT_MS]);
    expect(SECOND_PASS_AT_MS).toBe(30_000);
  });

  it("at a fifth minute: external-play (every FIVE minutes) is POSTed ONCE, not twice; the every-firing rows twice", async () => {
    const h = harness({ answer: ALL_OPEN });
    await runDue(at(5), FAST_TRIGGER.stg, stgEnv(), h.deps);
    expect(count(h.posts, P.ext), "external-play").toBe(1);
    for (const p of [P.stream, P.close, P.outbox, P.premint]) expect(count(h.posts, p), p).toBe(2);
    // The pair: it is the FIRST pass that carries it.
    expect(h.posts.indexOf(P.ext)).toBeLessThan(h.posts.indexOf(P.stream, 1));
  });

  it("the second pass is a real second LOOK, on the clock 30 s later: work that arrives during the wait is picked up; work that went away is not run", async () => {
    // Closed at +0, open at +30 s.
    const h = harness({ answer: closed(), onSleep: () => h.setAnswer(ALL_OPEN) });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), h.deps);
    expect(h.posts, "closed first pass, open second pass").toEqual([P.stream, P.close, P.outbox, P.premint]);
    expect(h.gateLines().map((l) => [l.pass, l.state])).toEqual([...Array(4).fill([1, "closed"]), ...Array(4).fill([2, "open"])]);
    expect(h.rpcs.map((r) => r.at)).toEqual([at(3).getTime(), at(3).getTime() + 30_000]);

    const gone = harness({ answer: ALL_OPEN, onSleep: () => gone.setAnswer(closed()) });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), gone.deps);
    expect(gone.posts, "open first pass, closed second pass").toEqual([P.stream, P.close, P.outbox, P.premint]);
  });

  it("a first pass that ran past the point where the second would collide with the next firing skips it, by name, and asks the gate once", async () => {
    const h = harness({ answer: ALL_OPEN, post: (_p, advance) => (advance(SECOND_PASS_LATEST_MS), new Response(HEALTHY)) });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), h.deps);
    expect(h.posts, "the first pass only").toEqual([P.stream, P.close, P.outbox, P.premint]);
    expect(h.rpcs.length, "no second call for a second pass that never runs").toBe(1);
    expect(h.sleeps).toEqual([]);
    expect(h.lines).toContainEqual(expect.objectContaining({ event: "second-pass-skipped", elapsedMs: expect.any(Number) }));
    // The positive pair: a first pass that took 10 s waits only the REST of the half minute.
    const quick = harness({ answer: ALL_OPEN, post: (_p, advance) => (advance(10_000 / 4), new Response(HEALTHY)) });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), quick.deps);
    expect(quick.sleeps.length).toBe(1);
    expect(quick.sleeps[0]).toBeGreaterThan(19_000);
    expect(quick.sleeps[0]).toBeLessThan(SECOND_PASS_AT_MS);
  });

  it("the hourly trigger is a single pass and never sleeps", async () => {
    const h = harness({ answer: ALL_OPEN });
    await runDue(at(17), TRIGGER_CRON, stgEnv(), h.deps);
    expect(h.sleeps).toEqual([]);
    expect(h.posts).toEqual(HOURLY_EVERY_ROWS.map((j) => j.path));
  });
});

describe("FAIL OPEN, at the cadence the env's fast trigger had before the gate", () => {
  const failures: [string, () => Response | Error][] = [
    ["a 500", () => new Response("boom", { status: 500 })],
    ["a 401 (a key PostgREST refuses)", () => new Response("{}", { status: 401 })],
    ["a 404 (no such function)", () => new Response("{}", { status: 404 })],
    ["a 406 (the schema is not exposed to the API yet)", () => new Response('{"code":"PGRST106"}', { status: 406 })],
    ["a 403 (a role without execute)", () => new Response("{}", { status: 403 })],
    ["a body that is not an object", () => new Response("<html>", { status: 200 })],
    ["an array body", () => new Response("[]", { status: 200 })],
    ["a network failure", () => new TypeError("fetch failed")],
    ["a timeout", () => Object.assign(new Error("t"), { name: "TimeoutError" })],
  ];

  it("stg, every way a gate can fail: the five fast rows run on a fifth minute (as the old */5 did) and NOT on any other minute, and there is no second pass", async () => {
    expect(LEGACY_FAST_EVERY_MIN.stg).toBe(5);
    for (const [name, answer] of failures) {
      const five = harness({ answer });
      await runDue(at(5), FAST_TRIGGER.stg, stgEnv(), five.deps);
      expect(five.posts, `${name} at :05`).toEqual([P.stream, P.close, P.ext, P.outbox, P.premint]);
      // Pass 1 ran the five rows on the legacy cadence; pass 2 (the half-minute look) ran NONE of them: an unknown gate never runs a second pass.
      expect(five.gateLines().filter((l) => l.pass === 1).every((l) => l.state === "unknown" && l.ran === true), `${name} at :05`).toBe(true);
      expect(five.gateLines().filter((l) => l.pass === 2).length, `${name} pass 2 was judged`).toBeGreaterThan(0);
      expect(five.gateLines().filter((l) => l.pass === 2).every((l) => l.state === "unknown" && l.ran === false), `${name} at :05 pass 2`).toBe(true);
      expect(five.rpcs.length, `${name}: one call per pass even when it fails`).toBe(2);
      const other = harness({ answer });
      await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), other.deps);
      expect(other.posts, `${name} at :03`).toEqual([]);
      expect(other.rpcs.length, `${name} asked the gate`).toBeGreaterThan(0);
    }
  });

  it("the Worker deployed BEFORE its secrets are set behaves the same, and makes no request to Supabase at all", async () => {
    for (const secrets of [{ SUPABASE_URL: undefined }, { SUPABASE_SERVICE_KEY: undefined }, { SUPABASE_URL: undefined, SUPABASE_SERVICE_KEY: undefined }]) {
      const five = harness({});
      await runDue(at(5), FAST_TRIGGER.stg, stgEnv(secrets), five.deps);
      expect(five.posts).toEqual([P.stream, P.close, P.ext, P.outbox, P.premint]);
      expect(five.rpcs, "no call without a URL and key").toEqual([]);
      const other = harness({});
      await runDue(at(4), FAST_TRIGGER.stg, stgEnv(secrets), other.deps);
      expect(other.posts, "not a fifth minute").toEqual([]);
    }
  });

  it("prod's legacy cadence is every minute: an unreachable gate there never slows it", async () => {
    expect(LEGACY_FAST_EVERY_MIN.prod).toBe(1);
    const h = harness({ answer: () => new Response("boom", { status: 500 }) });
    await runDue(at(3), FAST_TRIGGER.prod, prodEnv(), h.deps);
    expect(h.posts, "pass 1 only: an unknown gate never runs a row in the second pass").toEqual([P.stream, P.close, P.outbox, P.premint]);
    expect(h.gateLines().filter((l) => l.pass === 2).every((l) => l.state === "unknown" && l.ran === false)).toBe(true);
  });

  it("an answer WITHOUT one job's key makes that job alone unknown: the others in the same answer are judged, and the unknown one runs on the legacy cadence only", async () => {
    const { "email-outbox": _dropped, ...partial } = open("stream-tick", "external-play-premint");
    // :03 is not a fifth minute: the outbox (unknown) stays quiet; the stream tick and the pre-mint (open) run, twice.
    const three = harness({ answer: partial });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), three.deps);
    expect(three.posts).toEqual([P.stream, P.premint, P.stream, P.premint]);
    expect(three.gateLines().find((l) => l.job === "email-outbox" && l.pass === 1)).toMatchObject({ state: "unknown", via: "missing_key:email-outbox", ran: false });
    expect(three.rpcs.length, "one call per pass").toBe(2);
    // :05 is: the unknown outbox runs once, on the legacy cadence, and the open rows run as ever.
    const five = harness({ answer: partial });
    await runDue(at(5), FAST_TRIGGER.stg, stgEnv(), five.deps);
    expect(count(five.posts, P.outbox), "legacy cadence, first pass only").toBe(1);
    expect(count(five.posts, P.stream)).toBe(2);
    expect(count(five.posts, P.ext), "external-play is closed").toBe(0);
  });
});

describe("the hourly floor: housekeeping the gate does not see is never more than an hour late", () => {
  it("the :00 firing's first pass runs every gated row due with NO gate call, even when every key is false; its second pass is gated as usual", async () => {
    const h = harness({ answer: closed(), start: at(0) });
    await runDue(at(0), FAST_TRIGGER.stg, stgEnv(), h.deps);
    expect(h.posts, "floor: all five, external-play included (:00 is a fifth minute)").toEqual([P.stream, P.close, P.ext, P.outbox, P.premint]);
    expect(h.gateLines().slice(0, 5).map((l) => [l.pass, l.job, l.state, l.ran])).toEqual([
      [1, "stream-tick", "floor", true], [1, "external-play-close", "floor", true], [1, "external-play", "floor", true], [1, "email-outbox", "floor", true], [1, "external-play-premint", "floor", true],
    ]);
    expect(h.rpcs.length, "no call for the floor pass; ONE for the second").toBe(1);
    expect(h.rpcs[0]!.at, "the call is the second pass's").toBe(at(0).getTime() + SECOND_PASS_AT_MS);
    expect(h.gateLines().slice(5).every((l) => l.pass === 2 && l.state === "closed" && l.ran === false)).toBe(true);
    // Every minute of the hour except :00 is gated: the floor is once an hour, not a loophole.
    let gated = 0;
    for (let m = 1; m < 60; m++) {
      const x = harness({ answer: closed() });
      await runDue(at(m), FAST_TRIGGER.stg, stgEnv(), x.deps);
      expect(x.posts, `:${m}`).toEqual([]);
      gated++;
    }
    expect(gated).toBe(59);
  });
});

describe("what the gate must NOT touch", () => {
  it("ungated rows never query the gate: the hourly trigger, with the gate on, POSTs its rows and makes no Supabase request", async () => {
    const h = harness({ answer: closed() });
    await runDue(at(17), TRIGGER_CRON, stgEnv(), h.deps);
    expect(HOURLY_EVERY_ROWS.length, "hourly rows checked").toBeGreaterThan(0);
    expect(h.posts).toEqual(HOURLY_EVERY_ROWS.map((j) => j.path));
    expect(h.rpcs).toEqual([]);
    expect(h.gateLines()).toEqual([]);
  });

  it("a manual run is never gated: POST /run for each of the five gated jobs calls the app with every key false and no gate call", async () => {
    let checked = 0;
    for (const id of ["stream-tick", "external-play-close", "external-play", "email-outbox", "external-play-premint"]) {
      const h = harness({ answer: closed() });
      const req = new Request(`https://w.example/run?job=${id}`, { method: "POST", headers: { "x-cron-secret": "s" } });
      const res = await handleManual(req, stgEnv(), h.deps);
      expect(res.status, id).toBe(200);
      expect(h.posts, id).toEqual([JOBS.find((j) => j.id === id)!.path]);
      expect(h.rpcs, id).toEqual([]);
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("the kill switch is unchanged: ACTIVE != 'true' runs nothing and asks nothing, with every key true and the gate on", async () => {
    for (const active of ["false", "", "TRUE"]) {
      const h = harness({ answer: ALL_OPEN });
      expect(await runDue(at(5), FAST_TRIGGER.stg, stgEnv({ ACTIVE: active }), h.deps), active).toEqual([]);
      expect(h.posts).toEqual([]);
      expect(h.rpcs).toEqual([]);
      expect(h.sleeps).toEqual([]);
    }
  });

  it("GATE off (anything but the exact string 'true'): no gate call, one pass, every row as before, with every key false", async () => {
    for (const gate of [undefined, "false", "TRUE", "1", ""]) {
      const h = harness({ answer: closed() });
      await runDue(at(3), FAST_TRIGGER.stg, stgEnv({ GATE: gate }), h.deps);
      expect(h.posts, String(gate)).toEqual([P.stream, P.close, P.outbox, P.premint]);
      expect(h.rpcs, String(gate)).toEqual([]);
      expect(h.sleeps, String(gate)).toEqual([]);
    }
  });
});

// Two checks that guard the same thing each hide the other's removal (TEST-STRATEGY: mutate one at a time). runDue decides WHICH
// firing is gated and which rows run twice; runJobs decides, per pass, whether a row is judged at all. Each is driven on its own
// here, past the other, with a positive twin so a "nothing was gated" answer cannot be a harness that never gates.
describe("each guard on its own: the firing's and the run loop's refusals do not lean on each other", () => {
  const stream = JOBS.find((j) => j.id === "stream-tick")!;
  const synthetic = (id: string, over: Partial<Job> = {}): Job => ({ id, path: `/api/cron/${id}`, trigger: FAST_TRIGGER, due: { kind: "every" }, retry: false, manual: false, ...over });

  it("runJobs with a gate context but GATE off judges nothing: every row is POSTed and the function is not called; with GATE on the same context holds them all back", async () => {
    const rows = dueAt(3, "stg");
    expect(rows.length, "rows due at minute 3").toBeGreaterThan(0);
    expect(rows.every((j) => j.gate !== undefined), "every row on the fast trigger is gated").toBe(true);
    const ctx = { run: "scheduled", cron: FAST_TRIGGER.stg, gate: { pass: 1 } } as const;
    const off = harness({ answer: closed() });
    await runJobs(rows, at(3), stgEnv({ GATE: "false" }), off.deps, ctx);
    expect(off.posts).toEqual(rows.map((j) => j.path));
    expect(off.rpcs).toEqual([]);
    const on = harness({ answer: closed() });
    await runJobs(rows, at(3), stgEnv({ GATE: "true" }), on.deps, ctx);
    expect(on.posts, "the positive twin: with GATE on, every key false holds every row back").toEqual([]);
    expect(on.rpcs.length, "the positive twin asked the function, once").toBe(1);
  });

  it("runJobs with a MANUAL context judges nothing even when a gate pass is attached to it; the same context as a scheduled run holds every row back", async () => {
    const rows = dueAt(3, "stg");
    expect(rows.length, "rows due at minute 3").toBeGreaterThan(0);
    const manual = harness({ answer: closed() });
    await runJobs(rows, at(3), stgEnv(), manual.deps, { run: "manual", gate: { pass: 1 } });
    expect(manual.posts).toEqual(rows.map((j) => j.path));
    expect(manual.rpcs).toEqual([]);
    const scheduled = harness({ answer: closed() });
    await runJobs(rows, at(3), stgEnv(), scheduled.deps, { run: "scheduled", cron: FAST_TRIGGER.stg, gate: { pass: 1 } });
    expect(scheduled.posts, "the positive twin").toEqual([]);
    expect(scheduled.rpcs.length, "the positive twin asked the function, once").toBe(1);
  });

  it("an every-firing row with NO gate on the fast trigger is run once; the gated row beside it runs in both passes", async () => {
    const h = harness({ answer: open("stream-tick") });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), h.deps, [stream, synthetic("ungated-fast")]);
    expect(h.posts).toEqual([P.stream, "/api/cron/ungated-fast", P.stream]);
    expect(h.sleeps).toEqual([SECOND_PASS_AT_MS]);
    expect(h.rpcs.length, "one gate call per pass").toBe(2);
  });

  it("a gated row misplaced on the hourly trigger is not gated and not repeated: the gate belongs to the FAST firing alone", async () => {
    const h = harness({ answer: closed() });
    await runDue(at(17), TRIGGER_CRON, stgEnv(), h.deps, [{ ...stream, trigger: TRIGGER_CRON }]);
    expect(h.posts).toEqual([P.stream]);
    expect(h.rpcs).toEqual([]);
    expect(h.sleeps).toEqual([]);
    expect(h.gateLines()).toEqual([]);
  });
});

// ─── review fixes M2-M5 ──────────────────────────────────────────────────────────────────────────────────────────────────────

const DSN = "https://pubkey@o1.ingest.sentry.io/1";
const BOOM = () => new Response("boom", { status: 500 });
const FAST_IDS = ["stream-tick", "external-play-close", "external-play", "email-outbox", "external-play-premint"];

// M2: R2's rule is ONE Sentry event per hour per job. The first slot of the hour runs a job in BOTH passes (they share the scheduled
// time, so both are "the first slot"), so without a dedupe a job that fails twice raised two events.
describe("M2: one Sentry event per hour per job, even when the first slot runs the job in both passes", () => {
  it("a job that fails in BOTH passes raises ONE event: the second pass's failure is throttled, by name", async () => {
    const h = harness({ answer: ALL_OPEN, start: at(0), post: BOOM });
    const results = await runDue(at(0), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN }), h.deps);
    // Pass 1 (the floor) ran all five rows; pass 2 ran the four every-firing rows (external-play is a fifth-minute row, first pass only).
    expect(h.posts.length, "anti-vacuity: both passes POSTed and failed").toBe(9);
    expect(results.length).toBe(9);
    for (const id of FAST_IDS) expect(h.events().filter((e) => e.job === id).length, id).toBe(1);
    expect(h.events().length, "five jobs, one event each").toBe(5);
    for (const r of results.slice(0, 5)) expect(r.sentryDelivered, `${r.job} pass 1`).toBe(true);
    for (const r of results.slice(5)) {
      expect(r.sentryThrottled, `${r.job} pass 2`).toBe(true);
      expect(r.sentryDelivered, `${r.job} pass 2 sent nothing`).toBeUndefined();
    }
  });

  it("the twin: a job that fails ONLY in the second pass still raises its one event (the first pass reported nothing for it)", async () => {
    const seen: Record<string, number> = {};
    const h = harness({
      answer: ALL_OPEN,
      start: at(0),
      post: (path) => ((seen[path] = (seen[path] ?? 0) + 1) === 1 ? new Response(HEALTHY) : new Response("boom", { status: 500 })),
    });
    await runDue(at(0), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN }), h.deps);
    // stream-tick, the no-show close, email-outbox and the pre-mint ran twice and failed the second time; external-play ran once and was fine.
    expect(h.events().map((e) => e.job).sort()).toEqual(["email-outbox", "external-play-close", "external-play-premint", "stream-tick"]);
  });

  it("an event Sentry REJECTED in the first pass is not counted as reported: the second pass tries once more", async () => {
    const h = harness({ answer: ALL_OPEN, start: at(0), post: BOOM, sentryStatus: 500 });
    const results = await runDue(at(0), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN }), h.deps);
    expect(results.every((r) => r.sentryDelivered === false), "nothing was delivered").toBe(true);
    expect(h.envelopes.length, "five tries in pass 1, four more in pass 2").toBe(9);
  });

  it("any other minute reports nothing, in either pass (R2's throttle is unchanged), with the failure still on the result", async () => {
    const h = harness({ answer: ALL_OPEN, start: at(3), post: BOOM });
    const results = await runDue(at(3), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN }), h.deps);
    expect(results.length, "two passes of four rows").toBe(8);
    expect(h.envelopes).toEqual([]);
    expect(results.every((r) => r.sentryThrottled === true && r.status !== "ok")).toBe(true);
  });
});

// M3: a gate that cannot answer saves nothing and leaves the Worker on its old cadence, and until now said so nowhere a person looks.
describe("M3: a gate that cannot answer is not invisible", () => {
  const FAILURES: [string, () => Response | Error, string][] = [
    ["a 500", BOOM, "http_500"],
    ["a 401 (a key PostgREST refuses)", () => new Response("{}", { status: 401 }), "http_401"],
    ["a 404 (no such function)", () => new Response("{}", { status: 404 }), "http_404"],
    ["a 406 (the schema is not exposed to the API yet)", () => new Response('{"code":"PGRST106"}', { status: 406 }), "http_406"],
    ["a 403 (a role without execute)", () => new Response("{}", { status: 403 }), "http_403"],
    ["a body that is not an object", () => new Response("<html>", { status: 200 }), "not_object"],
    ["an array body", () => new Response("[]", { status: 200 }), "not_object"],
    ["a network failure", () => new TypeError("fetch failed"), "network"],
    ["a timeout", () => Object.assign(new Error("t"), { name: "TimeoutError" }), "timeout"],
  ];

  it("every way the gate can fail: the first slot raises ONE event naming the way, from its second pass (the floor pass makes no call), and carries nothing secret", async () => {
    let checked = 0;
    for (const [name, answer, via] of FAILURES) {
      const h = harness({ answer, start: at(0) });
      await runDue(at(0), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN }), h.deps);
      const events = h.events();
      expect(events.length, `${name}: one event, not one per job`).toBe(1);
      expect(events[0]!.job, name).toBe("cron-worker-gate");
      expect(events[0]!.message, name).toContain(`gate-unknown:${via}`);
      // The tag a person filters Sentry on: the status the gate answered with when it answered a failing one, read off the very response the
      // row serves (a 200 with a bad body, and every transport failure, have none).
      const served = answer();
      const status = served instanceof Response && !served.ok ? String(served.status) : "none";
      expect(events[0]!.httpStatus, `${name}: the http_status tag`).toBe(status);
      const wire = h.envelopes.join("\n");
      for (const secret of ["sb_secret_x", "proj.supabase.co", RPC]) expect(wire, `${name}: ${secret} stays out of the event`).not.toContain(secret);
      checked++;
    }
    expect(checked, "failure shapes checked").toBe(9);
  });

  it("it is one event an HOUR: none at any of the other 59 minutes (the gate WAS asked and failed at each), none for a healthy verdict, none without a DSN", async () => {
    let judged = 0;
    for (let m = 1; m < 60; m++) {
      const h = harness({ answer: BOOM, start: at(m) });
      await runDue(at(m), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN }), h.deps);
      expect(h.envelopes, `:${m}`).toEqual([]);
      expect(h.rpcs.length, `:${m}: the gate was asked`).toBeGreaterThan(0);
      judged++;
    }
    expect(judged).toBe(59);
    for (const [name, answer] of [["open", ALL_OPEN], ["closed", closed()]] as const) {
      const h = harness({ answer, start: at(0) });
      await runDue(at(0), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN }), h.deps);
      expect(h.envelopes, `a ${name} verdict at :00 raises nothing`).toEqual([]);
    }
    const noDsn = harness({ answer: BOOM, start: at(0) });
    await expect(runDue(at(0), FAST_TRIGGER.stg, stgEnv(), noDsn.deps)).resolves.toBeDefined();
    expect(noDsn.envelopes, "no DSN, no event").toEqual([]);
    expect(noDsn.uuids.n, "and no event is even built: the Worker mints no id for it (the callee's own try/catch would swallow a null DSN, so only this tells the guard from its absence)").toBe(0);
    // The positive twin: with a DSN the same firing builds exactly one.
    const withDsn = harness({ answer: BOOM, start: at(0) });
    await runDue(at(0), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN }), withDsn.deps);
    expect(withDsn.uuids.n).toBe(1);
  });

  it("a key missing from the answer is unknown for that job alone, and the first slot says which", async () => {
    const { "email-outbox": _dropped, ...partial } = ALL_OPEN;
    const h = harness({ answer: partial, start: at(0) });
    await runDue(at(0), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN }), h.deps);
    expect(h.events().map((e) => [e.job, e.message.includes("gate-unknown:missing_key:email-outbox")])).toEqual([["cron-worker-gate", true]]);
  });

  it("no Supabase secret: the first slot raises the same event, naming `unconfigured`, and there is still no request to Supabase", async () => {
    const h = harness({ start: at(0) });
    await runDue(at(0), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN, SUPABASE_URL: undefined, SUPABASE_SERVICE_KEY: undefined }), h.deps);
    expect(h.rpcs).toEqual([]);
    expect(h.events().map((e) => [e.job, e.message.includes("gate-unknown:unconfigured")])).toEqual([["cron-worker-gate", true]]);
    // ...and not at any other minute
    const other = harness({ start: at(7) });
    await runDue(at(7), FAST_TRIGGER.stg, stgEnv({ SENTRY_DSN: DSN, SUPABASE_URL: undefined }), other.deps);
    expect(other.envelopes).toEqual([]);
  });

  it("the gate line of an unknown verdict is a WARNING; open, closed and floor lines carry no level", async () => {
    const warn = harness({ answer: BOOM, start: at(3) });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), warn.deps);
    expect(warn.gateLines().length, "gate lines").toBeGreaterThan(0);
    for (const l of warn.gateLines()) expect(l, `${l.job} pass ${l.pass}`).toMatchObject({ state: "unknown", level: "warn" });
    const calm = harness({ answer: ALL_OPEN, start: at(0) });
    await runDue(at(0), FAST_TRIGGER.stg, stgEnv(), calm.deps);
    expect(new Set(calm.gateLines().map((l) => l.state)), "the quiet harness saw both a floor and an open verdict").toEqual(new Set(["floor", "open"]));
    for (const l of calm.gateLines()) expect(l.level, String(l.state)).toBeUndefined();
  });

  it("liveDeps writes a warn-level line with console.warn and every other line with console.log", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      liveDeps().log({ event: "gate", level: "warn", state: "unknown" });
      liveDeps().log({ event: "gate", state: "open" });
      liveDeps().log({ event: "unknown-env", level: "error" });
      expect(warn.mock.calls.map((c) => JSON.parse(String(c[0])).state)).toEqual(["unknown"]);
      expect(log.mock.calls.map((c) => JSON.parse(String(c[0])).event)).toEqual(["gate", "unknown-env"]);
    } finally {
      warn.mockRestore();
      log.mockRestore();
    }
  });
});

// M4: the second pass's two time limits. A mutation of `>=` to `>` (or `<` to `<=`) moved neither of the old tests, which crossed the line by 5 s.
describe("M4: the second pass's overrun and wait boundaries are exact", () => {
  /** A firing whose first pass took EXACTLY `ms` on the Worker's clock (it moves only on the first POST and on a sleep). */
  async function firstPassTook(ms: number) {
    let first = true;
    const h = harness({
      answer: ALL_OPEN,
      post: (_p, advance) => {
        if (first) {
          first = false;
          advance(ms);
        }
        return new Response(HEALTHY);
      },
    });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), h.deps);
    return h;
  }
  const FIRST = [P.stream, P.close, P.outbox, P.premint];
  const BOTH = [...FIRST, ...FIRST];

  it("the two figures are the design's: wait until 30 s, give up at 50 s (the next firing is due at 60 s)", () => {
    expect(SECOND_PASS_AT_MS).toBe(30_000);
    expect(SECOND_PASS_LATEST_MS).toBe(50_000);
  });

  it("a first pass of EXACTLY 50 s skips the second, by name, and so does one ms over; one ms under runs it", async () => {
    for (const over of [0, 1]) {
      const h = await firstPassTook(SECOND_PASS_LATEST_MS + over);
      expect(h.posts, `+${over} ms`).toEqual(FIRST);
      expect(h.sleeps, `+${over} ms`).toEqual([]);
      expect(h.lines.filter((l) => l.event === "second-pass-skipped"), `+${over} ms`).toEqual([expect.objectContaining({ elapsedMs: SECOND_PASS_LATEST_MS + over })]);
    }
    const under = await firstPassTook(SECOND_PASS_LATEST_MS - 1);
    expect(under.posts, "49 999 ms: the second pass runs").toEqual(BOTH);
    expect(under.lines.filter((l) => l.event === "second-pass-skipped")).toEqual([]);
  });

  it("a first pass of EXACTLY 30 s waits nothing more; one ms under waits exactly that one ms; an instant one waits the whole 30 s", async () => {
    const exact = await firstPassTook(SECOND_PASS_AT_MS);
    expect(exact.sleeps, "30 000 ms: no sleep call at all (not a sleep of 0)").toEqual([]);
    expect(exact.posts).toEqual(BOTH);
    const under = await firstPassTook(SECOND_PASS_AT_MS - 1);
    expect(under.sleeps).toEqual([1]);
    expect(under.posts).toEqual(BOTH);
    const instant = await firstPassTook(0);
    expect(instant.sleeps).toEqual([SECOND_PASS_AT_MS]);
    expect(instant.posts).toEqual(BOTH);
  });
});

// M5: with no Supabase URL or key the gate is unknown for ever, and an unknown gate never runs a row in the second pass.
describe("M5: a second pass that can never run is not waited for", () => {
  const UNCONFIGURED: Partial<Env>[] = [{ SUPABASE_URL: undefined }, { SUPABASE_SERVICE_KEY: undefined }, { SUPABASE_URL: undefined, SUPABASE_SERVICE_KEY: undefined }];

  it("no URL or no key: the second pass is skipped BY NAME, with no 30 s sleep and no second look, at a first slot, a fifth minute and any other", async () => {
    let checked = 0;
    for (const secrets of UNCONFIGURED) {
      for (const minute of [0, 3, 5]) {
        const h = harness({ start: at(minute) });
        await runDue(at(minute), FAST_TRIGGER.stg, stgEnv(secrets), h.deps);
        expect(h.sleeps, `${JSON.stringify(secrets)} :${minute}`).toEqual([]);
        expect(h.rpcs).toEqual([]);
        expect(h.gateLines().filter((l) => l.pass === 2), "the second pass is not even judged").toEqual([]);
        expect(h.lines).toContainEqual(expect.objectContaining({ event: "second-pass-skipped", reason: "gate-unconfigured", level: "warn" }));
        checked++;
      }
    }
    expect(checked).toBe(9);
    // Pass 1 is as before: the rows run on the legacy cadence (a fifth minute), and only then.
    const five = harness({ start: at(5) });
    await runDue(at(5), FAST_TRIGGER.stg, stgEnv(UNCONFIGURED[2]), five.deps);
    expect(five.posts).toEqual([P.stream, P.close, P.ext, P.outbox, P.premint]);
  });

  it("the twin: a CONFIGURED gate that is merely failing still waits for the second look (it may have recovered), and then runs the rows", async () => {
    const h = harness({ answer: BOOM, start: at(3), onSleep: () => h.setAnswer(ALL_OPEN) });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv(), h.deps);
    expect(h.sleeps).toEqual([SECOND_PASS_AT_MS]);
    expect(h.posts, "pass 1 unknown (not a fifth minute): nothing; pass 2 open: the four every-firing rows").toEqual([P.stream, P.close, P.outbox, P.premint]);
    expect(h.lines.filter((l) => l.event === "second-pass-skipped")).toEqual([]);
  });

  it("an env with the gate OFF is untouched: one pass, no sleep, and no 'unconfigured' line even with no secrets", async () => {
    const h = harness({ start: at(3) });
    await runDue(at(3), FAST_TRIGGER.stg, stgEnv({ GATE: "false", SUPABASE_URL: undefined, SUPABASE_SERVICE_KEY: undefined }), h.deps);
    expect(h.posts).toEqual([P.stream, P.close, P.outbox, P.premint]);
    expect(h.sleeps).toEqual([]);
    expect(h.lines.filter((l) => l.event === "second-pass-skipped")).toEqual([]);
  });
});
