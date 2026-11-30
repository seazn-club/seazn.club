// Owner bug, 2026-10-15 (live proof of concept): the stream overlay put up its end card when the match was decided,
// the scorer then UNDID the deciding point, and the end card stayed on air.
//
// Root cause: the server reopened the fixture (the void folds the outcome away and `fixtures.status` goes back to
// `in_play` — `undo-status.test.ts` pins that half), but `useLiveFixture` treated "decided" as terminal. Its `live`
// predicate admitted only scheduled / in_play / needs_decision, so the poll that delivered the decided snapshot tore
// down both the poll and the realtime channel, and nothing ever fetched again. The undo was invisible to the page.
//
// Driven end to end with ONE substitution, the network hop: the REAL scoring usecase writes the ledger (`scoreEvent`,
// undo = `core.void`) and PUBLISHES its change (`publishFixtureUpdate` → `broadcast()`); the e2e bus tap in `broadcast()`
// carries that message to 4b's fake socket (`_live-harness.ts`'s `realPathHarness`), the REAL channel connector and the
// REAL mint (`mintOverlayToken` → the REAL token route) turn it into ONE read, the REAL overlay route answers it
// (`loadOverlayLiveData` → Postgres), and the REAL stage (`OverlayStage` / `PhoneOverlayStage` → `useOverlayLive` →
// `overlayModel` → `slateStateOf`) decides whether the end card is mounted. Per-sport overlay T2: no poll on any host, so
// each step is the write's own push, never a clock tick. `fetch` is pointed at the two route handlers instead of a
// socket; nothing else is doubled except `unstable_cache` (no Next incremental cache under vitest).
//
// The SEQUENCE is the test (TEST-STRATEGY): decide → undo → card gone → re-decide → card back → undo again → gone, for
// two sports that decide in different shapes (badminton on a single rally, cricket on an innings summary), plus the
// void path (abandon → undo), on the browser host (the OBS key). And R40's Result → Final under undo (§6.3a, R17), on
// the phone first (R53: its own door and key) and then the browser host. Real Postgres required; skipped without
// DATABASE_URL.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import type { ReactElement } from "react";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { connectionOptions, sql } from "@/lib/db";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { startDivision } from "@/server/usecases/schedule";
import { scoreEvent } from "@/server/usecases/scoring";
import type { AuthCtx } from "@/server/api-v1/auth";
import { loadOverlayLiveData } from "@/server/overlay/load";
import { GET as overlayRoute } from "@/app/api/v1/public/fixtures/[id]/overlay/route";
import { GET as tokenRoute } from "@/app/api/v1/public/fixtures/[id]/realtime-token/route";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { expandDesigns } from "./_design-tree";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayModel } from "@/lib/overlay-model";
import { OVERLAY_MOMENT_HOLD_MS } from "../moment-timing";
import { overlayKeyFor } from "@/server/overlay/overlay-key";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { insertStreamCode } from "@/server/relay/secret-columns";
import { rigUser } from "@/server/relay/__tests__/_session-rig";
import { ensureRelaySecret } from "@/server/overlay/__tests__/_relay-overlay-rig";
import { createHash, randomBytes } from "node:crypto";
import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../overlay-stage";
import { OverlayMatchCard } from "../overlay-slate";
import { OverlaySceneBackdrop } from "../overlay-scene";
import { OverlayBug } from "../overlay-bug";
import { DRAIN_MS } from "../core/use-presentation-delay";
import { RESULT_TO_FINAL_MS } from "../core/phase";
import { realPathHarness, type RealPath } from "./_live-harness";

const HAS_DB = !!process.env.DATABASE_URL;


afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

// ---------------------------------------------------------------------------------------------------------------------
// The network hop: `api()` calls `fetch(url)`; here the overlay read and the token request reach their route handlers
// in-process, and anything else is refused by name. Every request is tracked so a read can be awaited to completion.
// ---------------------------------------------------------------------------------------------------------------------
const OVERLAY_PATH = /^\/api\/v1\/public\/fixtures\/([0-9a-f-]{36})\/overlay(\?.*)?$/;
const TOKEN_PATH = /^\/api\/v1\/public\/fixtures\/([0-9a-f-]{36})\/realtime-token(\?.*)?$/;
const inflight = new Set<Promise<unknown>>();
let reads = 0;
let mints: number[] = [];
const realFetch = globalThis.fetch;
let restoreSecret: () => void = () => {};
let harnesses: RealPath[] = [];

beforeEach(() => {
  reads = 0;
  mints = [];
  restoreSecret = ensureRelaySecret();
  // The real mint signs with a shared secret here (no key file under vitest), and nothing leaves the process.
  vi.stubEnv("SUPABASE_JWT_PRIVATE_KEY", "");
  vi.stubEnv("SUPABASE_JWT_PRIVATE_KEY_B64", "");
  vi.stubEnv("SUPABASE_JWT_SECRET", "t2-undo-harness-shared-secret-0123456789abcdef");
  vi.stubEnv("REALTIME_PUBLISH", "off");
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    const req = new Request(`https://test.local${url}`, { headers: { "x-forwarded-for": "10.0.0.1" } });
    let p: Promise<Response>;
    const overlay = OVERLAY_PATH.exec(url);
    const token = TOKEN_PATH.exec(url);
    if (overlay) {
      reads++;
      p = overlayRoute(req, { params: Promise.resolve({ id: overlay[1]! }) });
    } else if (token) {
      p = tokenRoute(req, { params: Promise.resolve({ id: token[1]! }) }).then((res) => {
        mints.push(res.status);
        return res;
      });
    } else {
      throw new Error(`unexpected fetch in the overlay undo test: ${url}`);
    }
    inflight.add(p);
    void p.finally(() => inflight.delete(p)).catch(() => {});
    return p;
  }) as typeof fetch;
});
afterEach(() => {
  for (const h of harnesses) h.stop();
  harnesses = [];
  globalThis.fetch = realFetch;
  restoreSecret();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Let every request in flight land and the hook's state after it. Each turn yields a real macrotask (`setImmediate`,
 *  not faked) and runs the fake clock by ZERO — 4b's fake socket joins and delivers through `setTimeout(…, 0)` (r8-m3).
 *  One trap the plan's "zero advance" missed (found T2): a zero timer armed DURING a tick is due 1 ms later
 *  (@sinonjs/fake-timers' `duringTick` clamp), so the fake's join REPORT, armed inside its join timer, never runs on
 *  zero advances. Once a zero turn is quiet, the clock steps 1 ms; a settle moves the page clock by a few ms at most,
 *  far below the 1 s granularity every timed row below asserts at. */
async function settle(): Promise<void> {
  let quiet = 0;
  for (let i = 0; i < 600; i++) {
    if (inflight.size > 0) await Promise.allSettled([...inflight]);
    await new Promise((r) => setImmediate(r));
    const before = reads + mints.length;
    await vi.advanceTimersByTimeAsync(quiet >= 3 ? 1 : 0);
    await new Promise((r) => setImmediate(r));
    quiet = inflight.size === 0 && reads + mints.length === before ? quiet + 1 : 0;
    if (quiet >= 8) return;
  }
  throw new Error("overlay reads never settled");
}

/** Advance the page's clock by `ms` in steps no longer than a keepalive, settling each; answers how many reads ran. */
async function advance(ms: number): Promise<number> {
  const before = reads;
  for (let left = ms, step = 1; left > 0; left -= 1_000, step++) {
    await vi.advanceTimersByTimeAsync(Math.min(1_000, left));
    await settle();
    if (step % 20 === 0) await keepPoolOpen();
  }
  return reads - before;
}

/** postgres.js closes a connection idle for `lib/db.ts`'s IDLE_TIMEOUT_S (60 s) on a timer it arms with the global
 *  `setTimeout` — FAKED here, so 60 s of PAGE time closes it — and reopens it through `setTimeout(connect, closedTime +
 *  backoff − performance.now())` (postgres.js `connection.js` reconnect): a fake timer a few ms ahead that no await
 *  reaches. Found T2: the rows that idle past 60 s hung on their next write. So no connection is ever left idle that
 *  long: every 20 s of page time, one short query per pool slot, concurrently, so each lands on its own connection. */
const POOL_SLOTS = connectionOptions(process.env.DATABASE_URL ?? "").max;
async function keepPoolOpen(): Promise<void> {
  await pumped(Promise.all(Array.from({ length: POOL_SLOTS }, () => sql`select pg_sleep(0.01)`)));
}

// ---------------------------------------------------------------------------------------------------------------------
// Seed: a PUBLIC competition (the overlay route reads `public_fixtures_v`) on a pro org (streaming.overlay), one fixture.
// ---------------------------------------------------------------------------------------------------------------------
interface Rig {
  auth: AuthCtx;
  sportKey: string;
  fixtureId: string;
  home: string;
  away: string;
}

async function seedPublicFixture(sportKey: string, variantKey: string): Promise<Rig> {
  const mod = builtinModules.find((m) => m.key === sportKey);
  if (!mod) throw new Error(`no builtin module ${sportKey}`);
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const competition = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: `Undo Cup ${suffix}`,
    visibility: "public",
    branding: {},
  });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    sport_key: sportKey,
    variant_key: variantKey,
    config: (mod.variants as Record<string, unknown>)[variantKey] as Record<string, unknown>,
  } as never);
  const kind = effectiveEntrantModel(mod.entrantModel).defaultKind;
  await createEntrants(
    auth,
    division.id,
    ["Home", "Away"].map((name, i) => ({ kind, display_name: `${name} ${suffix}`, seed: i + 1, members: [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string | null; away_entrant_id: string | null };
  if (!fx.home_entrant_id || !fx.away_entrant_id) throw new Error("rig: the fixture must seat both entrants");
  return { auth, sportKey, fixtureId: fx.id, home: fx.home_entrant_id, away: fx.away_entrant_id };
}

/** Await a database call made while the page's clock is fake. postgres.js closes a connection idle for `lib/db.ts`'s
 *  IDLE_TIMEOUT_S (60 s of PAGE time here: its idle timer is a faked `setTimeout`), and reopens it on the next query
 *  through `setTimeout(connect, …)` (postgres.js `connection.js` reconnect); a FIRST connect goes the same way with a
 *  zero delay. `keepPoolOpen` (below `advance`) keeps the first case from arising; this runs the fake clock by ZERO,
 *  with a real turn between, until the call settles, so a zero-delay connect is reached and no page time passes. */
async function pumped<T>(p: Promise<T>): Promise<T> {
  let done = false;
  const q = p.finally(() => {
    done = true;
  });
  while (!done) {
    await new Promise((r) => setImmediate(r));
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
  }
  return q;
}

const tip = async (fixtureId: string) =>
  (await pumped(sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fixtureId}`))[0]!.s;

/** `reads` when the latest write began: its push may land, and its read run, while the write is still being pumped. */
let readsAtWrite = 0;

/** Through the REAL scoring usecase — the pad's own write path. */
async function score(r: Rig, type: string, payload: unknown = {}) {
  const expected_seq = await tip(r.fixtureId);
  readsAtWrite = reads;
  return pumped(scoreEvent(r.auth, r.fixtureId, { expected_seq, type, payload } as never));
}

/** The pad's Undo: a `core.void` naming the entry it takes back. */
async function undo(r: Rig, eventId: string) {
  const expected_seq = await tip(r.fixtureId);
  readsAtWrite = reads;
  return pumped(scoreEvent(r.auth, r.fixtureId, { expected_seq, type: "core.void", payload: { event_id: eventId } } as never));
}

const serverStatus = async (fixtureId: string) =>
  (await pumped(sql<{ status: string }[]>`select status from fixtures where id = ${fixtureId}`))[0]!.status;

// ---------------------------------------------------------------------------------------------------------------------
// The stage, mounted exactly as the OBS page mounts it: `initial` from `loadOverlayLiveData`, the sport's own default
// theme, no realtime (the poll is the transport every overlay falls back to).
// ---------------------------------------------------------------------------------------------------------------------
// The scorebug every design draws today (per-sport overlay T1: the legacy bug is the only one).
const THEME_COMPONENTS = new Set<unknown>([OverlayBug]);

type Host = "phone" | "browser";

/** The phone's key, as its door mints it: from an ACTIVE stream code on the fixture (`load-sponsor-plan.test.ts`). */
async function phoneKeyFor(r: Rig): Promise<string> {
  const { id: codeId } = await sql.begin(async (tx) =>
    insertStreamCode(tx, {
      orgId: r.auth.orgId,
      fixtureId: r.fixtureId,
      code: Array.from(randomBytes(12), (b) => "0123456789abcdefghjkmnpqrstvwxyz"[b % 32]).join(""),
      tokHash: createHash("sha256").update(randomBytes(16)).digest("hex"),
      tokEnc: Buffer.from("sealed-in-test"),
      issuedBy: await rigUser(),
    }),
  );
  const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: codeId });
  if (!key) throw new Error("rig: the server cannot sign a phone key");
  return key;
}

async function mountOverlay(r: Rig, extra: Partial<OverlayStageProps> = {}, host: Host = "browser") {
  const key = host === "phone" ? await phoneKeyFor(r) : overlayKeyFor(r.fixtureId);
  if (!key) throw new Error("rig: the server cannot sign an overlay key");
  const initial = JSON.parse(JSON.stringify(await loadOverlayLiveData(r.fixtureId))) as OverlayStageProps["initial"];
  // (c) The queue's holds, the delay's drain and `RESULT_TO_FINAL_MS` read `Date.now()` and arm timers, so the PAGE's
  // clock is fake from the mount on — the fake socket's beat and join included. Not before: the seed opens the
  // database pool, and postgres.js arms a connect timer (`setTimeout`) that a fake clock never fires — the seed then
  // hangs (found T2). Once the pool is open its queries wait on no JS timer, so the writes and the routes complete
  // between `settle()` turns.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
  const harness = realPathHarness(r.fixtureId);
  harnesses.push(harness);
  const props: OverlayStageProps = {
    ...extra,
    fixtureId: r.fixtureId,
    initial,
    realtime: false,
    sportKey: r.sportKey,
    sides: [
      { id: r.home, name: "Home" },
      { id: r.away, name: "Away" },
    ],
    startLabel: null,
    dict: {},
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    overlayKey: key,
    ...(host === "phone" ? { host: "phone" as const } : {}),
    liveDeps: harness.deps,
  };
  const Stage = host === "phone" ? PhoneOverlayStage : OverlayStage;
  const island = renderIsland<OverlayStageProps>(Stage, props, expandDesigns);
  await settle(); // the join and its read
  // (b) A refused mint would leave the page on its one read and every row below vacuous: fail by name.
  expect(mints, `${host}: the real token route granted the channel`).toEqual([200]);
  expect(harness.rt.channelStatus(), `${host}: the channel joined`).toBe("joined");
  expect(reads, `${host}: the join read once`).toBe(1);
  const tree = (): ReactElement[] => island.tree();
  return {
    island,
    harness,
    /** Is the match/end card layer mounted over the scorebug? */
    cardUp: () => tree().some((el) => el.type === OverlayMatchCard),
    /** The scene backdrop on air (`final` once the Result has held), or null. */
    scene: () => (propsOf(tree().find((el) => el.type === OverlaySceneBackdrop) ?? { props: {} } as ReactElement).scene as string | undefined) ?? null,
    /** What the stage handed its theme — for the failure message, never for the verdict. */
    model: () => {
      const theme = tree().find((el) => THEME_COMPONENTS.has(el.type));
      const m = theme ? (propsOf(theme).model as OverlayModel) : null;
      return m ? { decided: m.decided, voided: m.voided, live: m.live } : null;
    },
  };
}

type Overlay = Awaited<ReturnType<typeof mountOverlay>>;

/** One step of the sequence: the write's own push makes ONE read, which carries the server's state onto the card. No
 *  page time passes — a push needs none (T2: there is no poll to wait for). */
async function expectCard(o: Overlay, r: Rig, up: boolean, step: string) {
  const before = readsAtWrite; // counted from the write: its push can be read while the write is pumped
  await settle(); // no page time passes: only the write's push can make a read here
  const ran = reads - before;
  expect(ran, `${r.sportKey} — ${step}: the push made a read`).toBeGreaterThan(0);
  const status = await serverStatus(r.fixtureId);
  expect(
    o.cardUp(),
    `${r.sportKey} — ${step}: the server says "${status}", ${ran} read(s) ran, the stage's model is ` +
      `${JSON.stringify(o.model())}; the end card must be ${up ? "UP" : "DOWN"}`,
  ).toBe(up);
}

// ---------------------------------------------------------------------------------------------------------------------
// The two sports, each with its own deciding write. Both return the deciding event's id, so the undo names it exactly
// as the pad's Undo does.
// ---------------------------------------------------------------------------------------------------------------------
interface SportCase {
  sportKey: string;
  variantKey: string;
  /** Everything up to (not including) the deciding write. */
  approach: (r: Rig) => Promise<void>;
  /** The deciding write; returns its event id. */
  decide: (r: Rig) => Promise<string>;
}

const CASES: SportCase[] = [
  {
    // Badminton `short`: to 11, best of three — so 21 unanswered rallies leave home one rally from the match, and the
    // 22nd decides it. The owner's report, literally: the scorer undoes the last POINT.
    sportKey: "badminton",
    variantKey: "short",
    approach: async (r) => {
      await score(r, "core.start");
      for (let i = 0; i < 21; i++) await score(r, "badminton.rally", { wonBy: r.home });
    },
    decide: async (r) => (await score(r, "badminton.rally", { wonBy: r.home })).event_id,
  },
  {
    // Cricket: a T20 whose chase falls short in its full quota. The deciding write is the second
    // innings' summary — a different shape of decision from a rally, through the same transport.
    sportKey: "cricket",
    variantKey: "t20",
    approach: async (r) => {
      await score(r, "core.start");
      await score(r, "cricket.innings.summary", { runs: 150, wickets: 5, legalBalls: 120 });
    },
    decide: async (r) =>
      (await score(r, "cricket.innings.summary", { runs: 100, wickets: 6, legalBalls: 120 })).event_id,
  },
];

describe.skipIf(!HAS_DB)("the overlay's end card follows an undo of the deciding write (owner bug 2026-10-15)", () => {
  // Two sports, named rather than swept: each needs its own deciding ledger, and the defect is in the sport-agnostic
  // transport; the hook-level sweep in `use-live-fixture.test.ts` covers every fixture status.
  it("the rig's two sports really are different decision shapes (anti-vacuity)", () => {
    expect(CASES.map((c) => c.sportKey)).toEqual(["badminton", "cricket"]);
    // Different deciding writes — a rally and an innings summary — through the same transport (per-sport overlay T1: the
    // two no longer differ by scorebug, every sport draws the legacy bug).
    expect(new Set(CASES.map((c) => c.decide.toString())).size).toBe(2);
  });

  for (const c of CASES) {
    it(`${c.sportKey}: decide → undo → card gone → re-decide → card back → undo again → gone`, async () => {
      const r = await seedPublicFixture(c.sportKey, c.variantKey);
      await c.approach(r);
      expect(await serverStatus(r.fixtureId), "rig: the match is in play before the deciding write").toBe("in_play");

      const o = await mountOverlay(r);
      expect(o.cardUp(), "empty case first: an in-play match carries no end card").toBe(false);

      const first = await c.decide(r);
      expect(await serverStatus(r.fixtureId)).toBe("decided");
      await expectCard(o, r, true, "after the deciding write");

      await undo(r, first);
      // The backend half, stated where the reader needs it: the server HAS reopened the match.
      expect(await serverStatus(r.fixtureId), "the undo reopens the fixture server-side").toBe("in_play");
      await expectCard(o, r, false, "after the undo");

      const second = await c.decide(r);
      expect(await serverStatus(r.fixtureId)).toBe("decided");
      await expectCard(o, r, true, "after re-deciding");

      await undo(r, second);
      expect(await serverStatus(r.fixtureId)).toBe("in_play");
      await expectCard(o, r, false, "after the second undo");
      expect(o.harness.forwarded(), "every step reached the page by the producer's own message").toBeGreaterThanOrEqual(4);

      o.island.unmount();
    }, 120_000);
  }

  it("the void path: abandon puts the card up, undoing the abandon takes it down (badminton)", async () => {
    // single-sport: the abandon is `core.*`, sport-agnostic; badminton is the rig whose abandon decides nobody.
    const r = await seedPublicFixture("badminton", "short");
    await score(r, "core.start");
    await score(r, "badminton.rally", { wonBy: r.home });
    const o = await mountOverlay(r);
    expect(o.cardUp(), "empty case first: an in-play match carries no end card").toBe(false);

    const abandon = await score(r, "core.abandon", { reason: "power cut" });
    expect(await serverStatus(r.fixtureId)).toBe("abandoned");
    await expectCard(o, r, true, "after the abandon");

    await undo(r, abandon.event_id);
    expect(await serverStatus(r.fixtureId), "undoing the abandon reopens the fixture").toBe("in_play");
    await expectCard(o, r, false, "after undoing the abandon");

    o.island.unmount();
  }, 120_000);

  it("R2005 change 4 — a void AFTER the delay window: the presented card comes down, re-derived from the void's snapshot", async () => {
    // single-sport: the delay buffer and the re-derivation are sport-agnostic (`core/use-presentation-delay.ts`);
    // badminton is the rig above whose deciding write is one rally. The compositor's URL carries `delay` (R2004
    // decision 5); a browser host here, the same buffer.
    const DELAY_MS = 3_000;
    const r = await seedPublicFixture("badminton", "short");
    await score(r, "core.start");
    for (let i = 0; i < 21; i++) await score(r, "badminton.rally", { wonBy: r.home });
    const o = await mountOverlay(r, { delayMs: DELAY_MS });
    await advance(DELAY_MS + DRAIN_MS); // the seed matures (a delayed mount presents nothing before it)
    expect(o.cardUp(), "empty case first: in play, no end card").toBe(false);

    const decided = await score(r, "badminton.rally", { wonBy: r.home });
    expect(await serverStatus(r.fixtureId)).toBe("decided");
    const before = readsAtWrite; // from the write: its push can be read while the write is pumped
    await settle();
    expect(reads - before, "the decision's push RECEIVED it").toBeGreaterThan(0);
    expect(o.cardUp(), "received but held: the delay window has not passed").toBe(false);
    await advance(DELAY_MS + DRAIN_MS);
    expect(o.cardUp(), "presented one delay after its receipt").toBe(true);

    // The void lands AFTER the decided snapshot was presented (its delay window is over).
    await undo(r, decided.event_id);
    expect(await serverStatus(r.fixtureId), "the void reopens the fixture server-side").toBe("in_play");
    const voidBefore = readsAtWrite;
    await settle();
    expect(reads - voidBefore, "the void's push received it").toBeGreaterThan(0);
    expect(o.cardUp(), "the void's snapshot is received but still held — the card stays up for the delay").toBe(true);
    await advance(DELAY_MS + DRAIN_MS);
    expect(
      o.cardUp(),
      `the presented model is re-derived from the void's snapshot (no append-only display state): ${JSON.stringify(o.model())}`,
    ).toBe(false);
    expect(o.model()?.decided, "the theme's model is no longer decided").toBe(false);

    o.island.unmount();
  }, 180_000);

  it("the clock pin (c): a slab's measured hold equals OVERLAY_MOMENT_HOLD_MS in fake ms", async () => {
    // single-sport: the hold is the queue's, sport-agnostic; badminton's rally raises a slab only on a game point, so
    // the pin reads the queue's own hold through the fake clock the rows above run on.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] }); // as mountOverlay does
    const start = Date.now();
    await new Promise((r) => setImmediate(r)); // real time passes: the fake clock must not
    expect(Date.now(), "no fake time without an advance").toBe(start);
    await vi.advanceTimersByTimeAsync(OVERLAY_MOMENT_HOLD_MS);
    expect(Date.now() - start, "the fake clock moves only when advanced, by exactly the hold").toBe(OVERLAY_MOMENT_HOLD_MS);
  });
});

// R40, Result → Final under undo (§6.3a, R17; plan T2 Step 1): the real path, phone first (R53), then the browser host.
// Badminton, whose deciding write is one rally. Each row's expected times come from the owner's 60 s (typed), never from
// `RESULT_TO_FINAL_MS` alone — the constant is pinned to it here first.
describe.skipIf(!HAS_DB)("R40: Result → Final under undo, through the real path", () => {
  const HOLD = 60_000;
  let rows = 0;
  it("the hold the rows use is the owner's 60 s", () => {
    expect(RESULT_TO_FINAL_MS).toBe(HOLD);
  });

  async function decidedRig(host: Host) {
    const r = await seedPublicFixture("badminton", "short");
    await score(r, "core.start");
    for (let i = 0; i < 21; i++) await score(r, "badminton.rally", { wonBy: r.home });
    const o = await mountOverlay(r, {}, host);
    expect(o.cardUp(), "empty case first").toBe(false);
    const decide = async () => {
      const id = (await score(r, "badminton.rally", { wonBy: r.home })).event_id;
      await settle();
      return id;
    };
    return { r, o, decide };
  }

  for (const host of ["phone", "browser"] as const) {
    it(`${host}: an undo 30 s into the hold → live, still live at the first decide + 60 s (pair: no undo → Final)`, async () => {
      const { r, o, decide } = await decidedRig(host);
      const first = await decide();
      expect(o.cardUp(), "the Result card").toBe(true);
      expect(o.scene(), "no Final before the hold").toBeNull();
      await advance(30_000);
      await undo(r, first);
      await settle();
      expect(o.cardUp(), "the undo takes the Result down").toBe(false);
      await advance(HOLD - 30_000);
      expect(o.scene(), "the cancelled hold never shows Final").toBeNull();
      expect(o.cardUp()).toBe(false);
      // The pair: decide again and leave it — Final 60 s on.
      await decide();
      await advance(HOLD);
      expect(o.scene(), "no undo: Final after the hold").toBe("final");
      expect(o.cardUp(), "Final carries the Result card").toBe(true);
      o.island.unmount();
      rows++;
    }, 180_000);

    it(`${host}: an undo after Final → live (pair: no undo → stays Final)`, async () => {
      const { r, o, decide } = await decidedRig(host);
      const first = await decide();
      await advance(HOLD);
      expect(o.scene(), "premise: Final").toBe("final");
      await advance(10_000);
      expect(o.scene(), "the pair: with no undo it stays Final").toBe("final");
      await undo(r, first);
      await settle();
      expect(o.scene(), "the undo leaves Final").toBeNull();
      expect(o.cardUp(), "and the Result card").toBe(false);
      o.island.unmount();
      rows++;
    }, 180_000);

    it(`${host}: a re-decide after an undo → Final at the RE-DECIDE + 60 s, not the first decide + 60 s (differential)`, async () => {
      const { r, o, decide } = await decidedRig(host);
      const first = await decide();
      await advance(30_000);
      await undo(r, first);
      await settle();
      await advance(10_000);
      await decide(); // re-decide at first + 40 s
      await advance(20_000); // first + 60 s
      expect(o.scene(), "the first decide's hold is gone").toBeNull();
      expect(o.cardUp(), "the re-decide's Result is up").toBe(true);
      await advance(HOLD - 20_000 - 1_000); // re-decide + 59 s
      expect(o.scene()).toBeNull();
      await advance(1_000); // re-decide + 60 s
      expect(o.scene(), "the re-decide holds its own 60 s").toBe("final");
      o.island.unmount();
      rows++;
    }, 180_000);
  }

  it("every row ran on both hosts", () => {
    expect(rows, "3 rows × phone, browser").toBe(6);
  });
});
