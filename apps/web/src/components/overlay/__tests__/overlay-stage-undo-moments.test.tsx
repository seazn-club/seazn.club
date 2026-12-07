// Per-sport overlay T3 (R40, R56) — the retract guard on the REAL PATH, one named row per Calls hazard (RP1–RP17) and a
// per-sport sweep, each on BOTH page paths: `host=phone` first (the phone's own door and key, the relay fold namespace;
// R53), then the browser host (`?key=`, the public door, the public fold namespace).
//
// THE SEAM, driven end to end with ONE substitution (the network hop), exactly as `overlay-stage-undo-reopens.test.tsx`
// does it: the REAL scoring usecase writes the ledger (`scoreEvent`; an undo is `core.void` through it, a correction is
// its atomic `replaces_event_id` request) and PUBLISHES its change; the e2e bus tap in `broadcast()` hands that message to
// 4b's fake socket (`_live-harness.ts`); the REAL channel connector and REAL mint turn it into ONE read; the REAL overlay
// route answers it (`loadOverlayLiveData` → Postgres); the REAL stage (`OverlayStage` / `PhoneOverlayStage` → the core →
// `stageRead` / `nextBaselines` / `stageIncoming` → `useMomentQueue`) decides what is on air. Nothing is doubled but
// `unstable_cache` (no Next incremental cache under vitest) and the faults a row arms by name.
//
// WHAT IS READ OFF THE PAGE: the core's root carries `data-onair` (the id of the one item on air) and `data-onair-phase`;
// a hold LOG records every (id, phase) change as the fake clock walks forward in steps shorter than a fold (`AIR_STEP_MS`),
// so a row says "this id held N times" and "this id's hold ran its full length" rather than guessing. On a tree that has
// no `data-onair` (the pre-T3 surface) the same sample is read off the frame the core handed its design, so a row can be
// RUN there and its verdict recorded.
//
// EVERY EXPECTED VALUE comes from a declaration: the hold lengths from `moment-timing.ts`, the design's own `overCard`,
// `SPONSOR_HOLD_MS_BY_SIZE` and the size cricket DECLARES for `over_end`; the beats a write raises from the moment rules over
// the route's own `recent`; the window length from `OVERLAY_RECENT_WINDOW`; an over's ids from the answer's
// `lastClosedOver`. The fake clock is budgeted from those constants (AGENTS.md class 20), never a flat number.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------------------------------------------------
// The one-shot faults, armed by a row and spent at their site. `fired` records each one that was REACHED, so a row whose
// fault never ran cannot pass on an unfaulted answer (anti-vacuity).
// ---------------------------------------------------------------------------------------------------------------------
const F = vi.hoisted(() => ({
  /** The fold cache stub rejects once for the next fold key of this namespace (`overlay-fold-relay-*` is the phone's door,
   *  `overlay-fold-*` the public one). */
  fold: null as "relay" | "public" | null,
  /** `buildOverlayRecent` throws once. */
  window: false,
  /** `loadFixtureSponsorPlan` rejects once. */
  plan: false,
  /** `deriveCricketScorecard` throws once (load-fell-back's L6: the cricket bundle's catch). */
  scorecard: false,
  /** Every fault that was REACHED, in order. */
  fired: [] as string[],
  /** The namespace of every fold the loader asked the cache for. */
  keys: [] as ("relay" | "public")[],
}));

vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => unknown, keyParts?: readonly unknown[]) =>
    (...args: unknown[]) => {
      const key = String(keyParts?.[0]);
      const ns = key.startsWith("overlay-fold-relay") ? "relay" : key.startsWith("overlay-fold") ? "public" : null;
      if (ns !== null) F.keys.push(ns);
      if (ns !== null && F.fold === ns) {
        F.fold = null;
        F.fired.push("fold");
        return Promise.reject(new Error("the fold's cache is down"));
      }
      return fn(...args);
    },
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

// The window build, passed through untouched except for one throw (the loader's `recentOrEmpty` catch).
vi.mock("@/server/overlay/recent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/overlay/recent")>();
  return {
    ...actual,
    buildOverlayRecent: (...args: Parameters<typeof actual.buildOverlayRecent>) => {
      if (F.window) {
        F.window = false;
        F.fired.push("window");
        throw new Error("the window build failed");
      }
      return actual.buildOverlayRecent(...args);
    },
  };
});

// The loader's sponsor entry, passed through untouched except for one rejection (the loader's `sponsorPlanOrNull` catch).
vi.mock("@/server/sponsors/assign", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/sponsors/assign")>();
  return {
    ...actual,
    loadFixtureSponsorPlan: (...args: Parameters<typeof actual.loadFixtureSponsorPlan>) => {
      if (F.plan) {
        F.plan = false;
        F.fired.push("plan");
        return Promise.reject(new Error("the sponsor plan failed"));
      }
      return actual.loadFixtureSponsorPlan(...args);
    },
  };
});

// The cricket scorecard, passed through untouched except for one throw (the loader's cricket-bundle catch: L6).
vi.mock("@seazn/engine/sports/cricket", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@seazn/engine/sports/cricket")>();
  return {
    ...actual,
    deriveCricketScorecard: (...args: Parameters<typeof actual.deriveCricketScorecard>) => {
      if (F.scorecard) {
        F.scorecard = false;
        F.fired.push("scorecard");
        throw new Error("the scorecard failed");
      }
      return actual.deriveCricketScorecard(...args);
    },
  };
});

import type { ReactElement } from "react";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { builtinModules } from "@seazn/engine/sports";
import { cricket } from "@seazn/engine/sports/cricket";
import { CarromBoardSummary } from "@seazn/engine/sports/carrom";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { connectionOptions, sql, type Tx } from "@/lib/db";
import { log } from "@/server/logger";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putLineup } from "@/server/usecases/fixtures";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { startDivision } from "@/server/usecases/schedule";
import { scoreEvent } from "@/server/usecases/scoring";
import type { AuthCtx } from "@/server/api-v1/auth";
import { loadOverlayLiveData } from "@/server/overlay/load";
import { GET as overlayRoute } from "@/app/api/v1/public/fixtures/[id]/overlay/route";
import { GET as tokenRoute } from "@/app/api/v1/public/fixtures/[id]/realtime-token/route";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { broadcast, publishFixtureUpdate, sponsorsMessage } from "@/lib/realtime";
import { momentsFor, MOMENT_RULES, sponsorMoments, type OverlayMoment } from "@/lib/overlay-moments";
import { breakCardMoment } from "@/lib/overlay-break-card";
import { BATTER_CARD_HOLD_MS, INNINGS_CARD_HOLD_MS, endOfOverSeq } from "@/lib/overlay-end-of-over";
import { batterCardPosition } from "@/lib/overlay-cricket-cards";
import { ballGlyphText } from "@/lib/overlay-cricket";
import { OVERLAY_RECENT_WINDOW } from "@/lib/overlay-recent-types";
import { SPONSOR_COOLDOWN_MS, SPONSOR_HOLD_MS_BY_SIZE, sponsorMomentId, type SponsorPlan } from "@/lib/sponsor-plan";
import { SIGNAL_SPONSOR_END, SIGNAL_SPONSOR_START, sponsorQueueLines } from "@/lib/overlay-compositor";
import { RelayAiring } from "@/server/api-v1/schemas";
import { recordAirings } from "@/server/sponsors/airings";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { overlayKeyFor } from "@/server/overlay/overlay-key";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { insertStreamCode } from "@/server/relay/secret-columns";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { ensureRelaySecret } from "@/server/overlay/__tests__/_relay-overlay-rig";
import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../overlay-stage";
import { designFor } from "../designs";
import { compressedHoldMs } from "../moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../moment-timing";
import { expandDesigns, frameOf } from "./_design-tree";
import { byTestId, textOf } from "../designs/cricket/__tests__/_markup";
import {
  cricketMarkup,
  domKey,
  domOf,
  frameFor,
  type BatterCardFace,
  type CardKind,
  type CricketDom,
  type InningsCardFace,
  type OverCardFace,
} from "./_r40-cricket-dom";
import { MATCH_TAG_ON_LOAD_MS } from "../core/match-tag";
import { realPathHarness, type RealPath } from "./_live-harness";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const HERE = dirname(fileURLToPath(import.meta.url));
/** The English `public` dictionary, as the overlay page loads it (`getDictionary(locale, "public")`): a slab's text is
 *  read against the real copy, so a dismissal's label is the dictionary's, never a typed string. */
const DICT: Record<string, string> = JSON.parse(readFileSync(join(HERE, "../../../dictionaries/en/public.json"), "utf8"));

const HOSTS = ["phone", "browser"] as const;
type Host = (typeof HOSTS)[number];
/** The fold cache's namespace each page path reads (`load.ts`: the phone's door is the relay read). */
const FOLD_NS: Record<Host, "relay" | "public"> = { phone: "relay", browser: "public" };

// ---------------------------------------------------------------------------------------------------------------------
// The clock, budgeted from the declarations (AGENTS.md class 20). A beat is its fold in, its hold and its fold out.
// ---------------------------------------------------------------------------------------------------------------------
const FOLD_MS = OVERLAY_MOMENT_FOLD_MS;
const beatMs = (holdMs: number) => FOLD_MS + holdMs + FOLD_MS;
/** One slab beat; FOUR / OUT / GOAL play two (`doubleBeat`). */
const SLAB_BEAT_MS = beatMs(OVERLAY_MOMENT_HOLD_MS);
/** The over card, as the design every sport draws today declares it (`overCard`: a hold per beat and the beats). */
const OVER_CARD = designFor("cricket").overCard;
const OVER_CARD_MS = OVER_CARD.beats * beatMs(OVER_CARD.holdMs);

const BALLS_PER_OVER = cricket.configSchema.parse(cricket.variants.t20).ballsPerOver;
const OVER_END_SIZE = (() => {
  const kind = cricket.naturalBreaks?.kinds.find((k) => k.kind === "over_end");
  if (kind === undefined) throw new Error("rig: cricket declares no over_end break");
  return kind.size;
})();
/** The sponsor card's hold at an over's end: the size cricket DECLARES for `over_end` through the planner's size → hold declaration (T4). */
const SPONSOR_HOLD_MS = SPONSOR_HOLD_MS_BY_SIZE[OVER_END_SIZE];
const SPONSOR_MS = beatMs(SPONSOR_HOLD_MS);

/** The batter card and the innings card, each one beat of the hold its producer declares (`overlay-end-of-over.ts`). */
const BATTER_CARD_MS = beatMs(BATTER_CARD_HOLD_MS);
const INNINGS_CARD_MS = beatMs(INNINGS_CARD_HOLD_MS);
/** The longest thing the queue can have to say after one write: the slab's two beats, the batter's card, the over's card, the
 *  innings card and the sponsor behind them (a wicket that closes an over and an innings). A row that waits for quiet waits
 *  this long at most. */
const RUN_MS = 2 * SLAB_BEAT_MS + BATTER_CARD_MS + OVER_CARD_MS + INNINGS_CARD_MS + SPONSOR_MS;
/** How long a row watches for something that must NOT happen: a full run, and one more slab beat besides. */
const QUIET_MS = RUN_MS + SLAB_BEAT_MS;
/** The sampler's step while something is on air (a phase lasts at least a fold, so no phase is missed) and while idle. */
const AIR_STEP_MS = 100;
const IDLE_STEP_MS = 1_000;
/** A measured hold may differ from its declared length by the sampling grain, twice (start and end), plus the few ms a
 *  settle moves the clock. */
const HOLD_TOLERANCE_MS = 2 * AIR_STEP_MS + 20;
/** postgres.js closes a connection idle for `lib/db.ts`'s IDLE_TIMEOUT_S (60 s) on a faked timer: keep the pool alive. */
const KEEP_POOL_EVERY_MS = 20_000;

// ---------------------------------------------------------------------------------------------------------------------
// The network hop: `api()` calls `fetch(url)`; here the overlay read and the token request reach their route handlers
// in-process. Every overlay answer is RECORDED (RP9 re-serves one of them, byte for byte, and the rows read what the
// route said), and every request is tracked so a read can be awaited to completion.
// ---------------------------------------------------------------------------------------------------------------------
const OVERLAY_PATH = /^\/api\/v1\/public\/fixtures\/([0-9a-f-]{36})\/overlay(\?.*)?$/;
const TOKEN_PATH = /^\/api\/v1\/public\/fixtures\/([0-9a-f-]{36})\/realtime-token(\?.*)?$/;
interface Answer {
  n: number;
  stale: boolean;
  status: number;
  headers: [string, string][];
  body: string;
}
const inflight = new Set<Promise<unknown>>();
let reads = 0;
let mints: number[] = [];
let answers: Answer[] = [];
/** The answer the NEXT overlay read is served instead of the route's (RP9): one the route itself gave earlier. */
let serveStale: Answer | null = null;
const realFetch = globalThis.fetch;
let restoreSecret: () => void = () => {};
let harnesses: RealPath[] = [];
let islands: { unmount(): void }[] = [];

/** The route wraps its answer as `{ ok, data }` (`api()` unwraps it for the page); the rows read the same `data`. */
const dataOf = (a: Answer): OverlayLiveData => (JSON.parse(a.body) as { data: OverlayLiveData }).data;
/** The newest answer the route gave. */
const lastAnswer = (): Answer => {
  const a = answers.at(-1);
  if (a === undefined) throw new Error("rig: the route has given no answer yet");
  return a;
};
const lastData = (): OverlayLiveData => dataOf(lastAnswer());
/** The newest FRESH answer whose row stood at `seq`: the read that one write made. */
function answerAt(seq: number): Answer {
  for (let i = answers.length - 1; i >= 0; i--) if (!answers[i]!.stale && dataOf(answers[i]!).lastSeq === seq) return answers[i]!;
  throw new Error(`rig: no answer was given for a row at seq ${seq} (${answers.map((a) => dataOf(a).lastSeq).join(",")})`);
}

beforeEach(() => {
  reads = 0;
  mints = [];
  answers = [];
  serveStale = null;
  F.fold = null;
  F.window = false;
  F.plan = false;
  F.scorecard = false;
  F.fired = [];
  F.keys = [];
  restoreSecret = ensureRelaySecret();
  // The real mint signs with a shared secret here (no key file under vitest), and nothing leaves the process.
  vi.stubEnv("SUPABASE_JWT_PRIVATE_KEY", "");
  vi.stubEnv("SUPABASE_JWT_PRIVATE_KEY_B64", "");
  vi.stubEnv("SUPABASE_JWT_SECRET", "t3-moments-harness-shared-secret-0123456789abcdef");
  vi.stubEnv("REALTIME_PUBLISH", "off");
  // The faults log on purpose (that is the loader's own record of a fallback); a passing run stays quiet.
  vi.spyOn(log, "error").mockImplementation(() => undefined as never);
  vi.spyOn(log, "warn").mockImplementation(() => undefined as never);
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    const req = new Request(`https://test.local${url}`, { headers: { "x-forwarded-for": "10.0.0.1" } });
    let p: Promise<Response>;
    const overlay = OVERLAY_PATH.exec(url);
    const token = TOKEN_PATH.exec(url);
    if (overlay) {
      reads++;
      const n = reads;
      const replay = serveStale;
      serveStale = null;
      if (replay !== null) {
        answers.push({ ...replay, n, stale: true });
        p = Promise.resolve(new Response(replay.body, { status: replay.status, headers: replay.headers }));
      } else {
        p = overlayRoute(req, { params: Promise.resolve({ id: overlay[1]! }) }).then(async (res) => {
          answers.push({ n, stale: false, status: res.status, headers: [...res.headers.entries()], body: await res.clone().text() });
          return res;
        });
      }
    } else if (token) {
      p = tokenRoute(req, { params: Promise.resolve({ id: token[1]! }) }).then((res) => {
        mints.push(res.status);
        return res;
      });
    } else {
      throw new Error(`unexpected fetch in the overlay moments test: ${url}`);
    }
    inflight.add(p);
    void p.finally(() => inflight.delete(p)).catch(() => {});
    return p;
  }) as typeof fetch;
});
afterEach(() => {
  for (const i of islands) {
    try {
      i.unmount();
    } catch {
      /* a row that failed before its own unmount */
    }
  }
  islands = [];
  for (const h of harnesses) h.stop();
  harnesses = [];
  globalThis.fetch = realFetch;
  restoreSecret();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Let every request in flight land and the hook's state after it (T2's `settle`, with its two findings: a zero timer
 *  armed DURING a tick is due 1 ms later, so once a zero turn is quiet the clock steps 1 ms). A settle moves the page
 *  clock by a few ms at most, far below the 100 ms grain every timed assertion here reads at. */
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

const POOL_SLOTS = connectionOptions(process.env.DATABASE_URL ?? "").max;
/** One short query per pool slot, concurrently, so no connection sits idle past postgres.js's idle timer (a FAKED
 *  `setTimeout` here: 60 s of page time closes it, and the reconnect is a fake timer nothing awaits). */
async function keepPoolOpen(): Promise<void> {
  await pumped(Promise.all(Array.from({ length: POOL_SLOTS }, () => sql`select pg_sleep(0.01)`)));
}

/** Await a database call made while the page's clock is fake: run the clock by ZERO, with a real turn between, until the
 *  call settles, so a zero-delay connect is reached and no page time passes. */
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

// ---------------------------------------------------------------------------------------------------------------------
// Seed: a PUBLIC competition (the overlay route reads `public_fixtures_v`) on a pro org, one fixture. Cricket seats real
// persons in both lineups (a strict cricket ball names its striker, non-striker and bowler, and a wicket needs a batter
// left to come in); sponsors are ticked on the `busy` dial where a row wants break cards.
// ---------------------------------------------------------------------------------------------------------------------
interface Rig {
  auth: AuthCtx;
  sportKey: string;
  fixtureId: string;
  home: string;
  away: string;
  /** The ticked sponsor's id (a card's id IS its sponsor's), or null. */
  sponsorId: string | null;
}
/** A T20 side: eleven, so up to ten wickets can fall in a row's ledger. */
const CRICKET_PERSONS = cricket.configSchema.parse(cricket.variants.t20).playersPerSide;

async function seedRig(
  sportKey: string,
  variantKey: string,
  opts: { persons?: number; sponsors?: boolean; config?: Record<string, unknown>; sponsorTier?: string } = {},
): Promise<Rig> {
  const mod = builtinModules.find((m) => m.key === sportKey);
  if (!mod) throw new Error(`no builtin module ${sportKey}`);
  const persons = opts.persons ?? 0;
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const competition = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: `Moments Cup ${suffix}`,
    visibility: "public",
    branding: {},
  });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    sport_key: sportKey,
    variant_key: variantKey,
    config: { ...((mod.variants as Record<string, unknown>)[variantKey] as Record<string, unknown>), ...(opts.config ?? {}) },
  } as never);
  const kind = effectiveEntrantModel(mod.entrantModel).defaultKind;
  const members = (label: string) =>
    Array.from({ length: persons }, (_, i) => ({
      // A distinct SURNAME per person: the cricket design draws "initial. surname" (R22), so two persons sharing a surname
      // would draw alike and no card could tell one batter from the next.
      new_person: { full_name: `${label}${i + 1} Bat${i + 1}x${suffix}`, dob: null, gender: null },
      squad_number: null,
      default_position_key: null,
      is_captain: false,
      roles: [] as string[],
    }));
  await createEntrants(
    auth,
    division.id,
    ["Home", "Away"].map((name, i) => ({ kind, display_name: `${name} ${suffix}`, seed: i + 1, members: persons > 0 ? members(name[0]!) : [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string | null; away_entrant_id: string | null };
  if (!fx.home_entrant_id || !fx.away_entrant_id) throw new Error("rig: the fixture must seat both entrants");
  if (persons > 0) {
    const roster = await sql<{ entrant_id: string; person_id: string }[]>`
      select entrant_id, person_id from entrant_members where entrant_id in ${sql([fx.home_entrant_id, fx.away_entrant_id])} order by person_id`;
    for (const entrantId of [fx.home_entrant_id, fx.away_entrant_id]) {
      const side = roster.filter((m) => m.entrant_id === entrantId).map((m) => m.person_id);
      if (side.length !== persons) throw new Error(`rig: ${side.length} persons on a side, wanted ${persons}`);
      await putLineup(auth, fx.id, entrantId, { slots: side.map((person_id) => ({ person_id, slot: "starting" as const, roles: [] as string[] })) } as never);
    }
  }
  await startDivision(auth, division.id);
  let sponsorId: string | null = null;
  if (opts.sponsors === true) {
    const [row] = await sql<{ id: string }[]>`
      insert into sponsors (org_id, name, url, tier, on_stream)
      values (${auth.orgId}, ${"Quay Sponsor " + suffix}, ${"https://example.com/" + suffix}, ${opts.sponsorTier ?? "partner"}, true) returning id`;
    sponsorId = row!.id;
    await sql`insert into sponsor_stream_settings (org_id, enabled, frequency) values (${auth.orgId}, true, 'busy')`;
  }
  return { auth, sportKey, fixtureId: fx.id, home: fx.home_entrant_id, away: fx.away_entrant_id, sponsorId };
}

// ---------------------------------------------------------------------------------------------------------------------
// The writes: the REAL scoring usecase, the pad's own path.
// ---------------------------------------------------------------------------------------------------------------------
interface Wrote {
  seq: number;
  event_id: string;
}
const tip = async (fixtureId: string) =>
  (await pumped(sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fixtureId}`))[0]!.s;

async function score(r: Rig, type: string, payload: unknown = {}): Promise<Wrote> {
  const expected_seq = await tip(r.fixtureId);
  return pumped(scoreEvent(r.auth, r.fixtureId, { expected_seq, type, payload } as never)) as Promise<Wrote>;
}
/** The pad's Undo: a `core.void` naming the entry it takes back. */
async function undo(r: Rig, eventId: string): Promise<Wrote> {
  const expected_seq = await tip(r.fixtureId);
  return pumped(scoreEvent(r.auth, r.fixtureId, { expected_seq, type: "core.void", payload: { event_id: eventId } } as never)) as Promise<Wrote>;
}
/** The atomic Correct (R55): ONE request naming the event it replaces — the void and the replacement in one transaction. */
async function correct(r: Rig, replacesEventId: string, type: string, payload: unknown): Promise<Wrote & { void_event?: { seq: number; event_id: string } }> {
  const expected_seq = await tip(r.fixtureId);
  return pumped(
    scoreEvent(r.auth, r.fixtureId, { expected_seq, type, payload, replaces_event_id: replacesEventId } as never),
  ) as Promise<Wrote & { void_event?: { seq: number; event_id: string } }>;
}

// ---------------------------------------------------------------------------------------------------------------------
// The page, mounted exactly as the OBS page and the phone's page mount it, with the hold log.
// ---------------------------------------------------------------------------------------------------------------------
/** The phone's key, as its door mints it: from an ACTIVE stream code on the fixture. A fixture holds ONE active code
 *  (`fixture_stream_codes_one_active`), so a second page mounted on the same rig (a late joiner) reuses the first's key. */
const phoneKeys = new WeakMap<Rig, string>();
async function phoneKeyFor(r: Rig): Promise<string> {
  const known = phoneKeys.get(r);
  if (known !== undefined) return known;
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
  phoneKeys.set(r, key);
  return key;
}

/** What is on air, as the core says it: the id and the phase. */
interface OnAir {
  id: string;
  phase: string;
}
/** One change the log recorded: what was on air from `at` on (an empty id: nothing). */
interface Entry {
  id: string;
  phase: string;
  at: number;
}

function sampleOf(tree: readonly ReactElement[]): OnAir | null {
  const root = tree.find((el) => (el.props as Record<string, unknown>)["data-testid"] === "ovl-root");
  if (root === undefined) throw new Error("the stage drew no ovl-root");
  const p = root.props as Record<string, unknown>;
  if ("data-onair" in p) {
    const id = String(p["data-onair"]);
    return id === "" ? null : { id, phase: String(p["data-onair-phase"]) };
  }
  // A tree with no `data-onair` (the pre-T3 core): the frame the core handed its design says the same thing.
  const frame = frameOf(tree);
  const onAir = frame?.onAir ?? null;
  if (onAir === null) return null;
  const id = onAir.kind === "sponsor" ? onAir.momentId : `${onAir.moment.seq}:${onAir.moment.slot ?? onAir.moment.kind}`;
  return { id, phase: frame!.phase };
}

const seqOf = (id: string): number => Number(id.slice(0, id.indexOf(":")));
const restOf = (id: string): string => id.slice(id.indexOf(":") + 1);
type Kind = "slab" | "overCard" | "sponsor";
const kindOf = (id: string): Kind => (restOf(id).startsWith("endOfOver") ? "overCard" : restOf(id).startsWith("sponsor.") ? "sponsor" : "slab");

interface Overlay {
  r: Rig;
  host: Host;
  harness: RealPath;
  island: { tree(): ReactElement[]; unmount(): void };
  /** Every (id, phase) change since the mount, in order. */
  log: Entry[];
  /** What the last sample saw on air. */
  last: OnAir | null;
  tree(): ReactElement[];
  /** Take one sample now. */
  record(): void;
  /** Let every read land, then sample. */
  settled(): Promise<void>;
  /** Walk the page clock `ms` forward, sampling. */
  watch(ms: number): Promise<void>;
  /** Walk the clock until `pred` holds (sampling), or fail by name. */
  until(what: string, pred: () => boolean, budgetMs?: number): Promise<void>;
  /** Walk the clock until nothing is on air. */
  idle(what?: string): Promise<void>;
  /** The DOM log (cricket pages): every distinct state of the cricket design's DOM since the mount, in order, each stamped
   *  with the page clock. Sampled on EVERY `record()`, so a card that is drawn for one frame is in it. Empty for a sport
   *  whose page does not draw `CRICKET_DESIGN`. */
  domLog: { at: number; dom: CricketDom }[];
  /** How many times the DOM was sampled (anti-vacuity: a log of changes says nothing about how long it was watched). */
  samples: number;
  /** The design's DOM now (cricket pages). */
  dom(): CricketDom;
  /** The dismissal the out panel on air reads, as drawn ("BOWLED · J. Cole"), or null when no out panel is drawn. */
  outHow(): string | null;
  /** The sponsor card DRAWN now (the design's own `ovl-sponsor-card`), named by the plan's card whose name it shows, or null. */
  sponsorCard(): { id: string; look: string } | null;
}

async function mountOverlay(r: Rig, host: Host, opts: { foldFault?: boolean } = {}): Promise<Overlay> {
  // A second mount in one row starts from a clean clock and a clean channel; the pool is open, so no seed runs here.
  for (const i of islands) i.unmount();
  islands = [];
  for (const h of harnesses) h.stop();
  harnesses = [];
  vi.useRealTimers();
  reads = 0;
  mints = [];
  answers = [];
  const key = host === "phone" ? await phoneKeyFor(r) : overlayKeyFor(r.fixtureId);
  if (!key) throw new Error("rig: the server cannot sign an overlay key");
  if (opts.foldFault === true) F.fold = FOLD_NS[host];
  // The server render: the phone page reads through the relay door, the browser page through the public one.
  const initial = JSON.parse(JSON.stringify(await loadOverlayLiveData(r.fixtureId, host === "phone" ? { relay: true } : {}))) as OverlayLiveData;
  if (opts.foldFault === true) {
    expect(F.fired, `${host}: the fold fault was reached by the server render`).toContain("fold");
    expect(initial.fellBack, `${host}: the render's initial carries fellBack`).toEqual(["fold"]);
  }
  // The page's clock is fake from the mount on (the queue's holds read `Date.now()` and arm timers). Not before: the seed
  // opens the pool, and postgres.js arms a connect timer a fake clock never fires.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
  const harness = realPathHarness(r.fixtureId);
  harnesses.push(harness);
  const props: OverlayStageProps = {
    fixtureId: r.fixtureId,
    initial,
    realtime: false,
    sportKey: r.sportKey,
    sides: [
      { id: r.home, name: "Home" },
      { id: r.away, name: "Away" },
    ],
    startLabel: null,
    dict: DICT,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    overlayKey: key,
    ...(host === "phone" ? { host: "phone" as const } : {}),
    liveDeps: harness.deps,
  };
  const Stage = host === "phone" ? PhoneOverlayStage : OverlayStage;
  const island = renderIsland<OverlayStageProps>(Stage, props, expandDesigns);
  islands.push(island);
  const o: Overlay = {
    r,
    host,
    harness,
    island,
    log: [],
    last: null,
    domLog: [],
    samples: 0,
    tree: () => island.tree(),
    record() {
      if (r.sportKey === "cricket") {
        const d = domOf(cricketMarkup(o.tree()));
        o.samples++;
        cricketStats.samples++;
        const prev = o.domLog.at(-1);
        if (prev === undefined || domKey(prev.dom) !== domKey(d)) o.domLog.push({ at: Date.now(), dom: d });
      }
      const s = sampleOf(o.tree());
      if ((s?.id ?? "") === (o.last?.id ?? "") && (s?.phase ?? "") === (o.last?.phase ?? "")) return;
      o.log.push({ id: s?.id ?? "", phase: s?.phase ?? "idle", at: Date.now() });
      o.last = s;
    },
    async settled() {
      await settle();
      o.record();
    },
    async watch(ms) {
      const end = Date.now() + ms;
      let lastKeep = Date.now();
      while (Date.now() < end) {
        const step = Math.min(o.last === null ? IDLE_STEP_MS : AIR_STEP_MS, end - Date.now());
        await vi.advanceTimersByTimeAsync(step);
        await settle();
        o.record();
        if (Date.now() - lastKeep >= KEEP_POOL_EVERY_MS) {
          await keepPoolOpen();
          lastKeep = Date.now();
        }
      }
    },
    async until(what, pred, budgetMs = RUN_MS + SLAB_BEAT_MS) {
      o.record();
      const end = Date.now() + budgetMs;
      while (!pred()) {
        if (Date.now() >= end) throw new Error(`${host}: never ${what} within ${budgetMs} ms — the log's tail: ${tail(o)}`);
        await vi.advanceTimersByTimeAsync(AIR_STEP_MS);
        await settle();
        o.record();
      }
    },
    async idle(what = "idle") {
      await o.until(what, () => o.last === null, RUN_MS + SLAB_BEAT_MS);
    },
    dom() {
      return domOf(cricketMarkup(o.tree()));
    },
    outHow() {
      const html = cricketMarkup(o.tree());
      const how = byTestId(html, "cricket-out-how");
      if (how.length > 1) throw new Error(`the design drew ${how.length} out panels at once`);
      return how.length === 0 ? null : textOf(how[0]!);
    },
    sponsorCard() {
      // What the DESIGN draws, read off its markup: the legacy `SponsorCardView` element is not what cricket draws any more.
      const html = cricketMarkup(o.tree());
      const cards = byTestId(html, "ovl-sponsor-card");
      if (cards.length === 0) return null;
      if (cards.length > 1) throw new Error(`the design drew ${cards.length} sponsor cards at once`);
      const name = textOf(byTestId(cards[0]!, "cricket-sponsor-name")[0] ?? "");
      const look = /data-look="([^"]*)"/.exec(cards[0]!)?.[1] ?? "?";
      // The card's identity is the plan's (the last good plan the page draws from): the card whose name the DOM shows.
      const plan = frameFor(o.tree()).faces.plan;
      const known = (plan?.cards ?? []).filter((c) => c.name === name);
      if (known.length !== 1) throw new Error(`the drawn sponsor "${name}" names ${known.length} cards of the plan`);
      return { id: known[0]!.id, look };
    },
  };
  await settle(); // the join and its read
  // A refused mint would leave the page on its one read and every row below vacuous: fail by name.
  expect(mints, `${host}: the real token route granted the channel`).toEqual([200]);
  expect(harness.rt.channelStatus(), `${host}: the channel joined`).toBe("joined");
  expect(reads, `${host}: the join read once`).toBe(1);
  o.record();
  return o;
}

const tail = (o: Overlay, n = 8): string =>
  o.log
    .slice(-n)
    .map((e) => `${e.at}:${e.id || "-"}/${e.phase}`)
    .join(" ");

// --- reading the log ---------------------------------------------------------------------------------------------------
const holdsOf = (o: Overlay, pred: (e: Entry) => boolean = () => true): Entry[] => o.log.filter((e) => e.phase === "hold" && pred(e));
/** The ids that reached `hold`, in order. */
const heldIds = (o: Overlay, from = 0): string[] => o.log.slice(from).filter((e) => e.phase === "hold").map((e) => e.id);
const holdsAt = (o: Overlay, kind: Kind, seq: number): number => holdsOf(o, (e) => kindOf(e.id) === kind && seqOf(e.id) === seq).length;
/** How long the `n`-th hold of `id` ran: until the log's next entry for it (its `out`). */
function holdMsOf(o: Overlay, id: string, n = 0): number {
  const at = o.log.map((e, i) => ({ e, i })).filter(({ e }) => e.id === id && e.phase === "hold")[n];
  if (at === undefined) throw new Error(`the log holds no ${n + 1}th hold of ${id}: ${tail(o, 30)}`);
  const next = o.log[at.i + 1];
  if (next === undefined) throw new Error(`the hold of ${id} has not ended: ${tail(o)}`);
  return next.at - at.e.at;
}
const isOnAir = (o: Overlay, id: string, phase?: string): boolean => o.last?.id === id && (phase === undefined || o.last.phase === phase);
function expectFullHold(o: Overlay, id: string, holdMs: number, why: string) {
  expect(Math.abs(holdMsOf(o, id) - holdMs), `${why}: ${id} held ${holdMsOf(o, id)} ms, declared ${holdMs}`).toBeLessThanOrEqual(HOLD_TOLERANCE_MS);
}
function expectCutShort(o: Overlay, id: string, holdMs: number, why: string) {
  expect(holdMsOf(o, id), `${why}: ${id} was pulled, so its hold ran short of ${holdMs} ms`).toBeLessThan(holdMs - 4 * AIR_STEP_MS);
}

/** The moments the page owes the event at `seq`, over the route's own window: the moment rules' (the declared rules, not a typed count)
 *  and, since the group 1-2 switches (G4b, G5b), the DESIGN's own break card for a whistle or a set / game won (`breakCards` is the
 *  design's declaration, `[]` for cricket and the legacy bug). A set-winning write therefore brings [SET WON, its break card], the
 *  rules' moments first and the card last (the queue's own order). */
const MSG = (key: string): string => key;
function owedAt(sportKey: string, data: OverlayLiveData, seq: number): OverlayMoment[] {
  // Group 3 (H5): scoped by the EVENT (its ROOT seq, R56), never by the moment's own `seq` - a position-keyed id (carrom's BOARD n,
  // `carromBoardKey`) carries its key, not the ledger seq of the write that raised it. For every ledger-keyed rule the two agree.
  const own = (data.recent ?? []).filter((e) => (e.rootSeq ?? e.seq) === seq);
  const rules = momentsFor(sportKey, own, 0, MSG, ["HOM", "AWY"]);
  const cards = breakCardMoment({ recent: data.recent, baselineSeq: 0, breakCards: designFor(sportKey).breakCards, msg: MSG }).filter((m) => m.seq === seq);
  return [...rules, ...cards];
}
const raisedAt = (sportKey: string, data: OverlayLiveData, seq: number): number => owedAt(sportKey, data, seq).length;
/** The moment ids the page owes the event at `seq`: `${seq}:<slot or kind>`, the rules' slabs first and the break card last. */
const slabIdsAt = (sportKey: string, data: OverlayLiveData, seq: number): string[] => owedAt(sportKey, data, seq).map((m) => `${m.seq}:${m.slot ?? m.kind}`);

/** The over card's id seq for the over the answer says is the last closed (innings, over), read off the answer. */
function lastClosed(data: OverlayLiveData): { over: number; inningsIndex: number; seq: number } {
  const c = data.lastClosedOver;
  if (!c) throw new Error(`rig: the answer carries no closed over (read ${answers.length}, lastSeq ${data.lastSeq}, fellBack ${JSON.stringify(data.fellBack)}, reads ${reads}, mints ${mints.length})`);
  return { over: c.over, inningsIndex: c.inningsIndex, seq: endOfOverSeq(c) };
}
/** The over card's beat ids: one per beat the design DECLARES (`overCard.beats`; the legacy bug's two, cricket's one). */
const cardIds = (seq: number): string[] => [`${seq}:endOfOver`, `${seq}:endOfOver.bis`].slice(0, OVER_CARD.beats);
/** The batter card the route's own crease raises: the live innings' block plus the newest arrival's batting order, as the
 *  answer states them. Cricket's design draws it (`draws`), so every wicket past the openers brings one after its slab. */
function batterCardId(d: OverlayLiveData): string {
  const position = batterCardPosition(d.cricketLive);
  if (position === null) throw new Error(`rig: the answer at ${d.lastSeq} states no live innings, so no batter card`);
  return `${position}:batterCard`;
}
const sponsorId = (seq: number): string => `${seq}:sponsor.over_end`;
const recentSeqs = (d: OverlayLiveData): number[] => (d.recent ?? []).map((e) => e.seq);

// ---------------------------------------------------------------------------------------------------------------------
// The cricket scripter. A strict ball names its over, its number in the over, its striker, non-striker and bowler; all of
// it is read back from the SERVER'S fold of the ledger as it stands (`match_states`), so an undo, a void out of order or a
// correction shifts the next ball's coordinates exactly as the fold does — the scripter owns no state of its own.
// ---------------------------------------------------------------------------------------------------------------------
interface CricketStateLite {
  orders: { home: string[]; away: string[] };
  innings: {
    battingSide: "home" | "away";
    closed: boolean;
    legalBalls: number;
    fine: { striker: string | null; nonStriker: string | null; currentBowler: string | null; batterBalls?: Record<string, number>; retiredNotOut?: string[] } | null;
  }[];
}
interface Coords {
  over: number;
  ballInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  /** The batting side's members who have not batted yet, in batting order: the first is who the fold walks in by default. */
  unused: string[];
}
async function coords(r: Rig): Promise<Coords> {
  const [row] = await pumped(sql<{ state: CricketStateLite }[]>`select state from match_states where fixture_id = ${r.fixtureId}`);
  const st = row!.state;
  // The open innings; once the last one has closed this ball opens the next, batted by the other side (one innings a side).
  const last = st.innings.at(-1);
  const fresh = last === undefined || last.closed;
  const batting = last === undefined ? "home" : fresh ? (last.battingSide === "home" ? "away" : "home") : last.battingSide;
  const bat = st.orders[batting];
  const field = st.orders[batting === "home" ? "away" : "home"];
  const open = fresh ? null : last;
  const legal = open?.legalBalls ?? 0;
  const over = Math.floor(legal / BALLS_PER_OVER);
  const striker = open?.fine?.striker ?? bat[0]!;
  const nonStriker = open?.fine?.nonStriker ?? bat[1]!;
  const batted = new Set<string | null>([...Object.keys(open?.fine?.batterBalls ?? {}), striker, nonStriker, ...(open?.fine?.retiredNotOut ?? [])]);
  return {
    over,
    ballInOver: (legal % BALLS_PER_OVER) + 1,
    striker,
    nonStriker,
    // A bowler never bowls two overs running: rotate through the fielding side by over.
    bowler: open?.fine?.currentBowler ?? field[over % field.length]!,
    unused: bat.filter((p) => !batted.has(p)),
  };
}
type Wicket = { out: "bowled" | "lbw" | "caught"; /** `alt`: the SECOND unused batter walks in, not the fold's default. */ incoming?: "alt" };
type Ball = "dot" | "single" | "four" | "six" | "wide" | Wicket;
function ballPayload(c: Coords, b: Ball): Record<string, unknown> {
  const base = { over: c.over, ballInOver: c.ballInOver, striker: c.striker, nonStriker: c.nonStriker, bowler: c.bowler };
  if (b === "dot") return { ...base, runs: { bat: 0 } };
  if (b === "single") return { ...base, runs: { bat: 1 } };
  if (b === "four") return { ...base, runs: { bat: 4 }, boundary: 4 };
  if (b === "six") return { ...base, runs: { bat: 6 }, boundary: 6 };
  if (b === "wide") return { ...base, runs: { bat: 0, extras: { kind: "wide", runs: 1 } } };
  const incoming = b.incoming === "alt" ? c.unused[1] : undefined;
  if (b.incoming === "alt" && incoming === undefined) throw new Error("rig: no second unused batter to walk in");
  return { ...base, runs: { bat: 0 }, wicket: { kind: b.out, out: c.striker, bowlerCredited: true, ...(incoming === undefined ? {} : { incoming }) } };
}
interface BallWrote extends Wrote {
  payload: Record<string, unknown>;
  coords: Coords;
}
async function ball(r: Rig, b: Ball): Promise<BallWrote> {
  const c = await coords(r);
  const payload = ballPayload(c, b);
  return { ...(await score(r, "cricket.ball", payload)), payload, coords: c };
}
/** Bowl balls of one kind, letting the page read after each. Answers the last one. */
async function bowl(o: Overlay, n: number, b: Ball = "dot"): Promise<BallWrote> {
  let last: BallWrote | null = null;
  for (let i = 0; i < n; i++) {
    last = await ball(o.r, b);
    await o.settled();
  }
  if (last === null) throw new Error("rig: bowl() with no balls");
  return last;
}
/** The rest of the over the ledger is in, with dots, the LAST ball being `closing`. Answers the closing ball. */
async function finishOver(o: Overlay, closing: Ball = "dot"): Promise<BallWrote> {
  const c = await coords(o.r);
  const left = BALLS_PER_OVER - c.ballInOver + 1;
  if (left < 1) throw new Error("rig: an over already complete");
  if (left > 1) await bowl(o, left - 1);
  return bowl(o, 1, closing);
}

// ---------------------------------------------------------------------------------------------------------------------
// The per-sport kit (the sweep): each sport's moment-raising writes, read off its own `MOMENT_RULES` entry, through the
// same `scoreEvent`. `first` raises the row's first moment M1, `filler` raises nothing, `next` raises the next one.
// ---------------------------------------------------------------------------------------------------------------------
interface Play {
  start(): Promise<void>;
  /** The write that raises M1 (the last of the writes it takes). */
  first(): Promise<Wrote>;
  /** One write that raises nothing. */
  filler(): Promise<Wrote>;
  /** The write that raises the next moment; repeatable after its own undo. */
  next(): Promise<Wrote>;
  /** The ids, beyond its slabs, that the `next` write raises on this sport's design, read off the route's answer to it:
   *  cricket's wicket brings the next batter in (a card the design draws). Absent where the write raises nothing else. */
  riders?(d: OverlayLiveData): string[];
}
interface Kit {
  sportKey: string;
  variantKey: string;
  persons: number;
  play(r: Rig): Play;
}

/** The variant whose set is shortest, off the engine's own declarations (a rally game's rows write `setTo` rallies). */
function shortestSetVariant(sportKey: string): { variantKey: string; setTo: number } {
  const mod = builtinModules.find((m) => m.key === sportKey)!;
  const best = Object.keys(mod.variants)
    .map((variantKey) => ({ variantKey, setTo: (mod.configSchema.parse((mod.variants as Record<string, unknown>)[variantKey]) as { setTo: number }).setTo }))
    .sort((a, b) => a.setTo - b.setTo)[0];
  if (best === undefined) throw new Error(`${sportKey} declares no variant`);
  return best;
}
const firstVariant = (sportKey: string): string => Object.keys(builtinModules.find((m) => m.key === sportKey)!.variants)[0]!;

/** football / hockey / icehockey: a goal raises (two beats), a saved shot raises nothing. */
function goalKit(sportKey: string): Kit {
  const mod = builtinModules.find((m) => m.key === sportKey)!;
  const variantKey = firstVariant(sportKey);
  const goalKinds = (mod.configSchema.parse((mod.variants as Record<string, unknown>)[variantKey]) as { goalKinds?: string[] }).goalKinds;
  // A period sport's goal must record its type (`goalKinds`); a plain field goal is the one that names no set piece.
  const kind = goalKinds === undefined ? {} : { kind: goalKinds.includes("fg") ? "fg" : goalKinds[0]! };
  return {
    sportKey,
    variantKey,
    persons: 0,
    play: (r) => {
      const goal = () => score(r, `${sportKey}.goal`, { by: r.home, ...kind });
      return {
        start: async () => void (await score(r, "core.start")),
        first: goal,
        filler: () => score(r, `${sportKey}.shot`, { by: r.home, outcome: "saved" }),
        next: goal,
      };
    },
  };
}

/** badminton / tabletennis / volleyball. The kit reads the CURRENT set off the server's own fold (`match_states`), never a
 *  count of its own, so an undo (which the rows make directly) leaves the kit exactly where the fold is.
 *    first   home wins `setTo - 1` rallies unanswered → SET POINT (fresh: M1).
 *    filler  the side NOT leading wins: from set point that keeps home at set point (`pointState` `fresh: false`), and from a
 *            fresh set it keeps the score level, far from either side's set point — raises nothing.
 *    next    home to set point if it is not there yet (the last of those rallies raises it), else home wins the SET (M2). */
function setKit(sportKey: string): Kit {
  const { variantKey, setTo } = shortestSetVariant(sportKey);
  return {
    sportKey,
    variantKey,
    persons: 0,
    play: (r) => {
      const rally = (wonBy: string) => score(r, `${sportKey}.rally`, { wonBy });
      const current = async (): Promise<{ home: number; away: number }> => {
        const [row] = await pumped(sql<{ state: { sets: { home: number; away: number; closed: boolean }[] } }[]>`select state from match_states where fixture_id = ${r.fixtureId}`);
        const last = row!.state.sets.at(-1);
        return last === undefined || last.closed ? { home: 0, away: 0 } : last;
      };
      /** Home to set point; answers the write that got it there (the one that raises). */
      const toSetPoint = async (): Promise<Wrote> => {
        let w: Wrote | null = null;
        for (let s = await current(); s.home < setTo - 1; s = await current()) w = await rally(r.home);
        if (w === null) throw new Error("rig: home is already at set point");
        return w;
      };
      return {
        start: async () => void (await score(r, "core.start")),
        first: toSetPoint,
        filler: async () => {
          const s = await current();
          return rally(s.home >= s.away ? r.away : r.home);
        },
        next: async () => ((await current()).home >= setTo - 1 ? rally(r.home) : toSetPoint()),
      };
    },
  };
}

/** tennis: an ace (a point whose shot type is `ace`) raises; the fillers alternate winners, which keeps the SERVER (home,
 *  named on every point) from ever facing a break point, and never ends a game on a moment. */
function tennisKit(): Kit {
  const sportKey = "tennis";
  return {
    sportKey,
    variantKey: firstVariant(sportKey),
    persons: 0,
    play: (r) => {
      const point = (by: string, ace = false) => score(r, "tennis.point", { by, server: r.home, ...(ace ? { meta: { kind: "ace" } } : {}) });
      let i = 0;
      return {
        start: async () => void (await score(r, "core.start")),
        first: () => point(r.home, true),
        // Away, home, away, home …: the server is never behind, so no break point arises.
        filler: async () => point(i++ % 2 === 0 ? r.away : r.home),
        // An ace is an ace whatever the score: undone and redone it is the same write.
        next: () => point(r.home, true),
      };
    },
  };
}

function cricketKit(): Kit {
  return {
    sportKey: "cricket",
    variantKey: "t20",
    persons: CRICKET_PERSONS,
    play: (r) => ({
      start: async () => void (await score(r, "core.start")),
      first: () => ball(r, "four"),
      filler: () => ball(r, "wide"),
      next: () => ball(r, { out: "bowled" }),
      riders: (d) => [batterCardId(d)],
    }),
  };
}

/** carrom (group 3 H5): a board raises BOARD n (position-keyed: its id is `carromBoardKey`, not the write's seq); an umpire's `other`
 *  adjustment raises nothing (R45). Each board is ONE coin and each filler one point, so the game (`gameTo`) never closes inside a row. */
function carromKit(): Kit {
  const sportKey = "carrom";
  return {
    sportKey,
    variantKey: firstVariant(sportKey),
    persons: 0,
    play: (r) => {
      const board = () => score(r, "carrom.board.summary", { winner: r.home, opponentCoinsLeft: 1 });
      return {
        start: async () => void (await score(r, "core.start")),
        first: board,
        filler: () => score(r, "carrom.game.adjust", { entrantId: r.away, delta: 1, reason: "other" }),
        next: board,
      };
    },
  };
}

/** generic (group 3 H5): a press that ADDS raises SCORE; a take-back (a negative press) raises nothing. The tally cannot go below zero, so
 *  the first press is large enough to carry every filler a row writes (`OVERLAY_RECENT_WINDOW - 1`, then two more). */
function genericKit(): Kit {
  const sportKey = "generic";
  const OPENING = OVERLAY_RECENT_WINDOW + 2;
  return {
    sportKey,
    variantKey: "score",
    persons: 0,
    play: (r) => ({
      start: async () => void (await score(r, "core.start")),
      first: () => score(r, "generic.score", { by: r.home, points: OPENING }),
      filler: () => score(r, "generic.score", { by: r.home, points: -1 }),
      next: () => score(r, "generic.score", { by: r.home, points: 1 }),
    }),
  };
}

const KITS: Record<string, Kit> = {
  cricket: cricketKit(),
  football: goalKit("football"),
  hockey: goalKit("hockey"),
  icehockey: goalKit("icehockey"),
  tennis: tennisKit(),
  badminton: setKit("badminton"),
  tabletennis: setKit("tabletennis"),
  volleyball: setKit("volleyball"),
  carrom: carromKit(),
  generic: genericKit(),
};

/** Group 3 (H5, review-2 m3): the sport the sweep skips BY NAME, with the reason held by a refusal the tests assert (not a comment): chess's one
 *  raising event, `boardgame.result`, ends or suspends the game, so `OVERLAY_RECENT_WINDOW` later module events cannot follow it and P17 (a)
 *  (a moment leaving the window while the match goes on) has no ledger to run on. `overlay-moments-group3.test.ts` drives the engine to its
 *  refusal over a decisive result, a drawn result and a drawn result sent to the tie-break. */
const SKIPPED_BY_NAME: readonly string[] = ["boardgame"];
/** The sweep's sports: every `MOMENT_RULES` entry with a non-empty rule set, read off the registry, less the sport skipped by name. */
const SWEEP = Object.entries(MOMENT_RULES)
  .filter(([sportKey, rules]) => Object.keys(rules).length > 0 && !SKIPPED_BY_NAME.includes(sportKey))
  .map(([sportKey]) => sportKey);
/** …and the sports left out, counted as skipped by name (an empty rule set, or the named skip). */
const SKIPPED = Object.entries(MOMENT_RULES)
  .filter(([sportKey, rules]) => Object.keys(rules).length === 0 || SKIPPED_BY_NAME.includes(sportKey))
  .map(([sportKey]) => sportKey);

/** One row's number each, counted (anti-vacuity): a row ran on a host exactly once. */
const ran: string[] = [];
const sweepStats = { p17a: 0, windowFallback: 0, mountFallback: 0 };
/** What the cricket-design rows (C1–C19) looked at, counted (anti-vacuity: zero checked is a failure). `samples`: DOM states
 *  read; `drawsReads`: times a row asked how often a card was drawn; `drawn`: card appearances those reads found. */
const cricketStats = { samples: 0, drawsReads: 0, drawn: 0 };

// =====================================================================================================================
// RP1 … RP14
// =====================================================================================================================

/** A cricket rig with the page mounted before the first ball (core.start written first), the sponsors on or off. */
async function cricketPage(host: Host, sponsors: boolean, opts: { config?: Record<string, unknown>; sponsorTier?: string } = {}) {
  const r = await seedRig("cricket", "t20", { persons: CRICKET_PERSONS, sponsors, ...opts });
  await score(r, "core.start");
  const o = await mountOverlay(r, host);
  return { r, o };
}

/** RP1 — the over card, its break sponsor queued behind it. Undo the closing ball during the card's hold → the card goes
 *  `out`, the sponsor never holds. Pair: no undo → the card, then the sponsor. */
async function rp1(host: Host) {
  const { r, o } = await cricketPage(host, true);
  // The pair, first: over 1, no undo → the card's two beats, then the break's sponsor.
  const c1 = await finishOver(o);
  const card1 = lastClosed(lastData());
  expect(card1.over, "premise: the first closed over is over 1").toBe(1);
  expect(card1.inningsIndex).toBe(0);
  await o.idle();
  expect(heldIds(o), "no undo: the card (both beats), then the sponsor").toEqual([...cardIds(card1.seq), sponsorId(c1.seq)]);
  expectFullHold(o, cardIds(card1.seq)[0]!, OVER_CARD.holdMs, "no undo");
  expectFullHold(o, sponsorId(c1.seq), SPONSOR_HOLD_MS, "no undo");
  await o.watch(SPONSOR_COOLDOWN_MS); // the planner's cooldown on a minor break's card (spec §3.2)

  // The row: over 2, its closing ball undone while the card holds.
  const before = o.log.length;
  await bowl(o, BALLS_PER_OVER - 1);
  const c2 = await bowl(o, 1);
  const closed2 = lastClosed(lastData());
  expect(closed2.over, "premise: over 2 closed").toBe(2);
  expect(
    lastData().sponsorPlan?.airings.map((a) => a.momentId),
    "premise: the break's sponsor is in the plan, queued behind the card (so its never holding is not vacuous)",
  ).toContain(sponsorId(c2.seq));
  const card2 = cardIds(closed2.seq)[0]!;
  /** A second beat the declared design (one beat) never stages: the id the legacy bug's second beat carries. */
  const card2bis = `${closed2.seq}:endOfOver.bis`;
  await o.until("over 2's card holds", () => isOnAir(o, card2, "hold"));
  await undo(r, c2.event_id);
  await o.settled();
  expect(o.last, "the undo's read sends the card on air to `out` at once").toEqual({ id: card2, phase: "out" });
  await o.idle();
  expect(holdsAt(o, "overCard", closed2.seq), "over 2's card held once (its first beat) and never again").toBe(1);
  expect(heldIds(o, before)).toEqual([card2]);
  expect(holdsOf(o, (e) => e.id === card2bis), "the second beat never held").toHaveLength(0);
  expectCutShort(o, card2, OVER_CARD.holdMs, "the undo");
  expect(holdsAt(o, "sponsor", c2.seq), "the undone break's sponsor never held").toBe(0);
  await o.watch(QUIET_MS);
  expect(heldIds(o, before), "and nothing airs afterwards either").toEqual([card2]);
  expect(lastData().sponsorPlan?.airings.map((a) => a.momentId), "the plan no longer names the undone break").not.toContain(sponsorId(c2.seq));
  o.island.unmount();
}

/** RP2 — OUT on the over's last ball. Undo during the slab's hold → pulled; the ball re-recorded → the new OUT holds once. */
async function rp2(host: Host) {
  const { r, o } = await cricketPage(host, false);
  await finishOver(o); // over 1 closed: over 2's undo then has a position to fall to
  await o.idle();
  const before = o.log.length;
  await bowl(o, BALLS_PER_OVER - 1);
  const out = await bowl(o, 1, { out: "bowled" });
  const [out1, out2] = slabIdsAt("cricket", lastData(), out.seq);
  expect(slabIdsAt("cricket", lastData(), out.seq), "premise: a wicket raises two beats (the rules' own)").toHaveLength(2);
  await o.until("the OUT holds", () => isOnAir(o, out1!, "hold"));
  await undo(r, out.event_id);
  await o.settled();
  expect(o.last, "the undo pulls the OUT on air").toEqual({ id: out1, phase: "out" });
  await o.idle();
  expect(heldIds(o, before), "the OUT's first beat held; nothing else of the voided ball did").toEqual([out1]);
  expectCutShort(o, out1!, OVERLAY_MOMENT_HOLD_MS, "the undo");
  expect(holdsOf(o, (e) => e.id === out2)).toHaveLength(0);

  // The ball re-recorded: the new OUT holds once (both its beats), then the over's card, which never aired.
  const redo = await ball(r, { out: "bowled" });
  await o.settled();
  const closed = lastClosed(lastData());
  expect(closed.over, "premise: the redo closes over 2 again").toBe(2);
  await o.idle();
  // Cricket now DRAWS the batter card (`draws`): the wicket raised one for the batter who walked in — queued with the OUT the
  // first time and dropped with it (never held), raised again by the redo. The queue ranks score moments and the batter card
  // first (rank 0), the over card after them as a break item (`queueRank`), so the card follows the OUT and precedes the over's.
  expect(heldIds(o, before), `the redo: its OUT once (two beats), the new batter's card once, then over 2's card once — ${JSON.stringify(heldIds(o, before))}`).toEqual([
    out1,
    ...slabIdsAt("cricket", lastData(), redo.seq),
    batterCardId(lastData()),
    ...cardIds(closed.seq),
  ]);
  expect(redo.seq, "a redo is a new seq").not.toBe(out.seq);
  o.island.unmount();
}

/** RP3 — P17 (a). A FOUR, then OVERLAY_RECENT_WINDOW more module events, the last a wicket; the FOUR leaves `recent` (asserted).
 *  Undo the wicket → the FOUR is back in `recent` (asserted) and never holds again. Pair: a new FOUR holds once. */
async function p17a(host: Host, sportKey: string) {
  const kit = KITS[sportKey]!;
  const r = await seedRig(sportKey, kit.variantKey, { persons: kit.persons });
  const play = kit.play(r);
  await play.start();
  const o = await mountOverlay(r, host);
  const m1 = await play.first();
  await o.settled();
  const n1 = raisedAt(sportKey, lastData(), m1.seq);
  expect(n1, `${sportKey}: premise: M1's write raises a moment`).toBeGreaterThan(0);
  expect(recentSeqs(lastData()), "M1 is in the window while it is the newest").toContain(m1.seq);
  await o.idle();
  // M1's OWN moments: `play.first()` walks a set sport to its set point, and the writes on the way may raise breaks of their own (badminton's
  // interval card at half the target, since G5b), so "everything that aired" is more than M1's.
  // By the ids the write owes (group 3 H5: carrom's BOARD n id carries its position key, never the write's seq).
  const m1Ids = new Set(slabIdsAt(sportKey, lastData(), m1.seq));
  const ofM1 = (e: Entry): boolean => m1Ids.has(e.id);
  expect(holdsOf(o, ofM1), `${sportKey}: M1 held, once per beat it raises`).toHaveLength(n1);
  const m1Holds = holdsOf(o, ofM1).length;

  for (let i = 0; i < OVERLAY_RECENT_WINDOW - 1; i++) {
    await play.filler();
    await o.settled();
  }
  const m2 = await play.next();
  await o.settled();
  const d2 = lastData();
  // ANTI-VACUITY (asserted on the route's own answer): the window moved on — M1 is out, M2 is in, and it is full.
  expect(recentSeqs(d2), `${sportKey}: M1 left the window`).not.toContain(m1.seq);
  expect(recentSeqs(d2), `${sportKey}: M2 is in it`).toContain(m2.seq);
  expect(recentSeqs(d2), `${sportKey}: the window is full`).toHaveLength(OVERLAY_RECENT_WINDOW);
  const n2 = raisedAt(sportKey, d2, m2.seq);
  expect(n2, `${sportKey}: premise: M2's write raises a moment`).toBeGreaterThan(0);
  const m2Ids = new Set(slabIdsAt(sportKey, d2, m2.seq));
  const [m2first] = slabIdsAt(sportKey, d2, m2.seq);
  await o.until(`${sportKey}: M2 holds`, () => isOnAir(o, m2first!, "hold"));
  await undo(r, m2.event_id);
  await o.settled();
  expect(o.last, `${sportKey}: the undo pulls M2 on air`).toEqual({ id: m2first, phase: "out" });
  // The window is now what it was one write ago: M1 is back in it (asserted), and a page that forgot ledger ids would air it.
  expect(recentSeqs(lastData()), `${sportKey}: M1 is back in the window`).toContain(m1.seq);
  await o.idle();
  expect(holdsOf(o, ofM1), `${sportKey}: M1 never holds again`).toHaveLength(m1Holds);
  expect(holdsOf(o, (e) => m2Ids.has(e.id)), `${sportKey}: M2's first beat held, then was pulled; nothing of it after`).toHaveLength(1);
  expectCutShort(o, m2first!, OVERLAY_MOMENT_HOLD_MS, `${sportKey}: the undo`);
  await o.watch(QUIET_MS);
  expect(holdsOf(o, ofM1), `${sportKey}: still once, a run later`).toHaveLength(m1Holds);

  // Pair: a NEW moment of the same kind holds, once per beat — the page is not simply dead after an undo. Counted from here on: a
  // POSITION-keyed id (carrom's BOARD n) is the SAME id as the undone M2's (its position fell, so it was forgotten), and M2's pulled
  // first beat is in the log already.
  const before3 = o.log.length;
  const m3 = await play.next();
  await o.settled();
  const n3 = raisedAt(sportKey, lastData(), m3.seq);
  expect(n3, `${sportKey}: premise: the new write raises a moment`).toBeGreaterThan(0);
  await o.idle();
  const m3Ids = new Set(slabIdsAt(sportKey, lastData(), m3.seq));
  expect(
    o.log.slice(before3).filter((e) => e.phase === "hold" && m3Ids.has(e.id)),
    `${sportKey}: a new moment holds once per beat`,
  ).toHaveLength(n3);
  expect(holdsOf(o, ofM1), `${sportKey}: and M1 still did not`).toHaveLength(m1Holds);
  o.island.unmount();
  sweepStats.p17a++;
}

/** RP4 — P17 (b). Overs 1 and 2 complete; undo over 2's closing ball → over 1's card never holds again. Re-bowl it → over 2's
 *  card holds once more. */
async function rp4(host: Host) {
  const { r, o } = await cricketPage(host, true);
  const c1 = await finishOver(o);
  const over1 = lastClosed(lastData());
  expect(over1.over).toBe(1);
  await o.idle();
  const card1Holds = holdsAt(o, "overCard", over1.seq);
  expect(card1Holds, "premise: over 1's card held (both beats)").toBe(OVER_CARD.beats);
  await o.watch(SPONSOR_COOLDOWN_MS);
  const c2 = await finishOver(o);
  const over2 = lastClosed(lastData());
  expect(over2.over).toBe(2);
  await o.idle();
  expect(holdsAt(o, "overCard", over2.seq), "premise: over 2's card held").toBe(OVER_CARD.beats);
  expect(holdsAt(o, "sponsor", c1.seq) + holdsAt(o, "sponsor", c2.seq), "premise: each over's break sponsor held").toBe(2);

  await undo(r, c2.event_id);
  await o.settled();
  expect(lastClosed(lastData()).over, "the undo reopens over 2: over 1 is the last closed again").toBe(1);
  await o.watch(QUIET_MS);
  expect(holdsAt(o, "overCard", over1.seq), "over 1's card never holds again").toBe(card1Holds);
  expect(holdsAt(o, "overCard", over2.seq), "over 2's card did not hold again either (it is not closed)").toBe(OVER_CARD.beats);

  // Re-bowl: over 2 closes again → its card holds once more (its id left the page's memory with the undo).
  await o.watch(SPONSOR_COOLDOWN_MS);
  const redo = await bowl(o, 1);
  const again = lastClosed(lastData());
  expect(again.over, "premise: the re-bowl closes over 2").toBe(2);
  await o.idle();
  expect(holdsAt(o, "overCard", over2.seq), "over 2's card holds once more (two beats again)").toBe(2 * OVER_CARD.beats);
  expect(holdsAt(o, "overCard", over1.seq), "over 1's card still did not").toBe(card1Holds);
  expect(holdsAt(o, "sponsor", redo.seq), "the redo's break has its own sponsor").toBe(1);
  o.island.unmount();
}

/** RP5 — out of order (r7-I3). Over 3 closes (card, then sponsor, both finished), then a wide, then the activity Void of the
 *  closing ball → the route's `lastClosedOver` is over 2. A legal ball then re-closes over 3 → over 3's card holds exactly once
 *  more, then the redo's sponsor once; the voided break's sponsor never holds again. Pair: the void of the WIDE instead →
 *  nothing holds again. */
async function rp5(host: Host) {
  const { r, o } = await cricketPage(host, true);
  const bowlAndAir = async () => {
    const c = await finishOver(o);
    await o.idle();
    await o.watch(SPONSOR_COOLDOWN_MS);
    return c;
  };
  await bowlAndAir(); // over 1
  // The pair, on over 2: a wide after the closing ball, then the void of THE WIDE → nothing holds again.
  const c2 = await bowlAndAir();
  const wide2 = await ball(r, "wide");
  await o.settled();
  const afterPair = o.log.length;
  await undo(r, wide2.event_id);
  await o.settled();
  expect(lastClosed(lastData()).over, "pair: voiding the wide leaves over 2 closed").toBe(2);
  await o.watch(QUIET_MS);
  expect(o.log.length, "pair: nothing changed on air after the wide's void").toBe(afterPair);
  expect(holdsAt(o, "overCard", lastClosed(lastData()).seq)).toBe(OVER_CARD.beats);
  expect(holdsAt(o, "sponsor", c2.seq)).toBe(1);

  // The row: over 3 closes and airs; a wide; then the void of the CLOSING ball (not the newest seq).
  const c3 = await bowlAndAir();
  const over3 = lastClosed(lastData());
  expect(over3.over, "premise: over 3 closed").toBe(3);
  expect(holdsAt(o, "overCard", over3.seq) + holdsAt(o, "sponsor", c3.seq), "premise: over 3's card and sponsor aired").toBe(OVER_CARD.beats + 1);
  const wide3 = await ball(r, "wide");
  await o.settled();
  expect(wide3.seq, "premise: the wide is newer than the closing ball").toBeGreaterThan(c3.seq);
  const before = o.log.length;
  await undo(r, c3.event_id);
  await o.settled();
  expect(lastClosed(lastData()).over, "the void of the closing ball: the route's last closed over is over 2").toBe(2);
  await o.watch(QUIET_MS);
  expect(o.log.length, "nothing airs on the void itself").toBe(before);

  // A legal ball re-closes over 3 → its card once more, then the redo's sponsor; the voided break's sponsor never again.
  await o.watch(SPONSOR_COOLDOWN_MS);
  const redo = await bowl(o, 1);
  expect(lastClosed(lastData()).over, "premise: the redo re-closes over 3").toBe(3);
  await o.idle();
  expect(heldIds(o, before), "the redo: over 3's card once more, then the redo's sponsor once").toEqual([...cardIds(over3.seq), sponsorId(redo.seq)]);
  expect(holdsAt(o, "sponsor", c3.seq), "the voided break's sponsor held once, before the void, and never again").toBe(1);
  expect(redo.seq).not.toBe(c3.seq);
  o.island.unmount();
}

/** RP6 — the fold fell back (r7-I2, r8-m2). An OUT holds. For the next write's read the fold's cache throws once for THIS path's
 *  namespace, so the answer carries `fellBack: ["fold"]` and `recent: []`. The OUT keeps its full hold and nothing queued is
 *  dropped. The next write's read recovers → the moment the fallback missed holds once, and no id holds twice. Pair: undo the OUT
 *  on a known read → pulled. */
async function rp6(host: Host) {
  const { r, o } = await cricketPage(host, false);
  const out = await bowl(o, 1, { out: "bowled" });
  const [out1, out2] = slabIdsAt("cricket", lastData(), out.seq);
  // The wicket raised the arriving batter's card too (rank 0, after the slab's beats): it is queued behind the OUT while the
  // fold falls back, a source this read cannot see, so it is kept and airs after the OUT.
  const batter1 = batterCardId(lastData());
  await o.until("the OUT holds", () => isOnAir(o, out1!, "hold"));
  F.fold = FOLD_NS[host];
  const four = await ball(r, "four");
  await o.settled();
  const faulted = dataOf(answerAt(four.seq));
  expect(F.fired, "the fold fault was reached").toEqual(["fold"]);
  expect(faulted.fellBack, "the faulted answer says the fold fell back").toEqual(["fold"]);
  expect(faulted.recent, "and carries no window").toEqual([]);
  expect(F.keys.every((k) => k === FOLD_NS[host]), `${host}: every fold read this page's namespace`).toBe(true);
  expect(o.last, "the OUT is still on air after the fallback read").toEqual({ id: out1, phase: "hold" });
  await o.idle("the fallback read's queue ran out");
  expect(heldIds(o), "the OUT kept both its beats through the fallback, and the card queued behind it aired").toEqual([out1, out2, batter1]);
  expectFullHold(o, out1!, OVERLAY_MOMENT_HOLD_MS, "the fallback");
  expectFullHold(o, out2!, OVERLAY_MOMENT_HOLD_MS, "the fallback");
  expectFullHold(o, batter1, BATTER_CARD_HOLD_MS, "the fallback: the batter card kept across it");

  // The next write's read recovers: the FOUR the fallback missed holds once (two beats), the OUT does not hold twice.
  await ball(r, "dot");
  await o.settled();
  expect(lastData().fellBack, "the recovered answer names no fallback").toBeUndefined();
  await o.idle();
  expect(heldIds(o), "the recovery: the missed FOUR once; no id twice (the batter card was not re-raised)").toEqual([
    out1,
    out2,
    batter1,
    ...slabIdsAt("cricket", lastData(), four.seq),
  ]);
  expect(new Set(heldIds(o)).size, "no id holds twice").toBe(heldIds(o).length);

  // Pair: a second OUT, undone on a KNOWN read → pulled.
  const out3 = await bowl(o, 1, { out: "bowled" });
  const [o31] = slabIdsAt("cricket", lastData(), out3.seq);
  await o.until("the second OUT holds", () => isOnAir(o, o31!, "hold"));
  await undo(r, out3.event_id);
  await o.settled();
  expect(lastData().fellBack, "pair: the undo's read is a known one").toBeUndefined();
  expect(o.last, "pair: the undo on a known read pulls the OUT").toEqual({ id: o31, phase: "out" });
  await o.idle();
  expectCutShort(o, o31!, OVERLAY_MOMENT_HOLD_MS, "pair");
  o.island.unmount();
}

/** RP7 — the window fell back (r8-I1). An OUT holds and a FOUR is queued. For one read `buildOverlayRecent` throws, so the answer
 *  carries `recent: []` and `fellBack: ["window"]` with `lastClosedOver` intact. Nothing is pulled; the recovered read → nothing
 *  holds twice. Pair: RP2 (the undo on a known read pulls). */
async function rp7(host: Host) {
  const { r, o } = await cricketPage(host, false);
  await finishOver(o); // so the window's fallback has a closed over to leave intact
  await o.idle();
  const closedBefore = lastData().lastClosedOver;
  expect(closedBefore, "premise: an over is closed").toBeTruthy();
  const before = o.log.length;
  const out = await ball(r, { out: "bowled" });
  const four = await ball(r, "four");
  await o.settled();
  const [out1, out2] = slabIdsAt("cricket", lastData(), out.seq);
  const [four1, four2] = slabIdsAt("cricket", lastData(), four.seq);
  const batter1 = batterCardId(lastData()); // the OUT's arriving batter: a rank-0 card, queued with the slabs
  await o.until("the OUT holds", () => isOnAir(o, out1!, "hold"));
  F.window = true;
  const dot = await ball(r, "dot");
  await o.settled();
  const faulted = dataOf(answerAt(dot.seq));
  expect(F.fired, "the window fault was reached").toEqual(["window"]);
  expect(faulted.fellBack, "the answer says the window fell back").toEqual(["window"]);
  expect(faulted.recent, "and carries no window").toEqual([]);
  expect(
    { over: faulted.lastClosedOver?.over, inningsIndex: faulted.lastClosedOver?.inningsIndex, score: faulted.lastClosedOver?.score, glyphs: faulted.lastClosedOver?.glyphs },
    "with the closed over intact",
  ).toEqual({ over: closedBefore!.over, inningsIndex: closedBefore!.inningsIndex, score: closedBefore!.score, glyphs: closedBefore!.glyphs });
  expect(o.last, "nothing is pulled: the OUT is still on air").toEqual({ id: out1, phase: "hold" });
  await o.watch(SLAB_BEAT_MS);
  // The recovered read.
  await ball(r, "dot");
  await o.settled();
  expect(lastData().fellBack).toBeUndefined();
  await o.idle();
  // The OUT's own read queued its batter's card (rank 0) before the FOUR's read arrived: slab, card, then the FOUR.
  expect(heldIds(o, before), `the recovery: the OUT, its batter's card, the FOUR, each once per beat, nothing twice — ${JSON.stringify(heldIds(o, before))}`).toEqual([
    out1,
    out2,
    batter1,
    four1,
    four2,
  ]);
  // G10 F1: the OUT held with the FOUR (another event) waiting behind it, so its hold is the queue's own compressed one for ONE waiting
  // event, not the declared 2 s; "full" here means the compressed hold ran once, neither pulled short nor held twice.
  expectFullHold(o, out1!, compressedHoldMs(OVERLAY_MOMENT_HOLD_MS, 1), "the window fallback");

  // Pair (RP2's shape): the undo on a known read pulls.
  const out3 = await ball(r, { out: "bowled" });
  await o.settled();
  const [o31] = slabIdsAt("cricket", lastData(), out3.seq);
  await o.until("the second OUT holds", () => isOnAir(o, o31!, "hold"));
  await undo(r, out3.event_id);
  await o.settled();
  expect(o.last, "pair: on a known read the undo pulls it").toEqual({ id: o31, phase: "out" });
  o.island.unmount();
}

/** RP8 — mount on a fallback (r8-I2). Overs 1–3 bowled before the page mounts, with the server render's fold stubbed to throw
 *  (`initial` carries `fellBack: ["fold"]`). The first client read recovers → no slab and no over card holds. The next ball →
 *  its slab holds once. Pair: the same ledger with a known mount → the same holds, exactly. */
async function rp8(host: Host) {
  const faultedRig = await seedRig("cricket", "t20", { persons: CRICKET_PERSONS });
  const knownRig = await seedRig("cricket", "t20", { persons: CRICKET_PERSONS });
  for (const r of [faultedRig, knownRig]) {
    await score(r, "core.start");
    // Overs 1–3 before any page exists; a FOUR and a wicket in the last, so the window the recovery reads is not empty.
    for (let over = 0; over < 3; over++) {
      for (let i = 0; i < BALLS_PER_OVER; i++) await ball(r, over === 2 && i === 0 ? "four" : over === 2 && i === 1 ? { out: "bowled" } : "dot");
    }
  }
  const runOne = async (r: Rig, fault: boolean) => {
    const o = await mountOverlay(r, host, { foldFault: fault });
    const joinRead = dataOf(lastAnswer());
    expect(joinRead.fellBack, `${fault ? "faulted" : "known"} mount: the first client read is a whole one`).toBeUndefined();
    expect(joinRead.recent?.length, "and carries the window (so the replay a recovery could cause is real)").toBe(OVERLAY_RECENT_WINDOW);
    expect(lastClosed(joinRead).over, "with over 3 closed").toBe(3);
    await o.watch(QUIET_MS);
    expect(o.log.filter((e) => e.phase !== "idle"), `${fault ? "faulted" : "known"} mount: no slab and no over card holds on the recovery`).toEqual([]);
    const next = await ball(r, "four");
    await o.settled();
    await o.idle();
    const ids = heldIds(o);
    expect(ids, "the next ball's slab holds once, both beats").toEqual(slabIdsAt("cricket", lastData(), next.seq));
    o.island.unmount();
    return ids;
  };
  const faulted = await runOne(faultedRig, true);
  const known = await runOne(knownRig, false);
  expect(faulted, "the same ledger, the same holds").toEqual(known);
}

/** RP9 — a stale read (r7-I2). An OUT finished, then a FOUR holds and finishes. The harness re-serves, for one `changed`, an
 *  answer the route gave BEFORE the FOUR (the route's own bytes, recorded by the stub) → nothing changes on the page. The next
 *  fresh read → the FOUR never holds again. Pair: a fresh read with the FOUR undone → retracted. */
async function rp9(host: Host) {
  const { r, o } = await cricketPage(host, false);
  const out = await bowl(o, 1, { out: "bowled" });
  await o.idle();
  const beforeFour = lastAnswer(); // the route's answer with the OUT and no FOUR
  const four = await bowl(o, 1, "four");
  const [four1, four2] = slabIdsAt("cricket", lastData(), four.seq);
  await o.until("the FOUR holds", () => isOnAir(o, four1!, "hold"));
  const mark = o.log.length;
  // A stale answer arrives while the FOUR holds: dropped by the hook — no `out`, no new hold.
  serveStale = beforeFour;
  await pumped(publishFixtureUpdate(r.fixtureId, "event"));
  await o.settled();
  const served = answers.at(-1)!;
  expect(served.stale, "premise: the read was served the route's EARLIER bytes").toBe(true);
  expect(served.body, "byte for byte").toBe(beforeFour.body);
  expect(recentSeqs(dataOf(served)), "and those bytes predate the FOUR").not.toContain(four.seq);
  expect(o.last, "the stale read changed nothing: the FOUR is still on air in its hold").toEqual({ id: four1, phase: "hold" });
  expect(o.log.length, "no new entry in the log at all").toBe(mark);
  await o.idle();
  expect(heldIds(o), "the OUT's two beats and its arriving batter's card, then the FOUR's two").toEqual([
    ...slabIdsAt("cricket", dataOf(beforeFour), out.seq),
    batterCardId(dataOf(beforeFour)),
    four1,
    four2,
  ]);
  expectFullHold(o, four1!, OVERLAY_MOMENT_HOLD_MS, "the stale read");
  // A stale answer once the FOUR has finished, then the next FRESH read: the FOUR never holds again.
  serveStale = beforeFour;
  await pumped(publishFixtureUpdate(r.fixtureId, "event"));
  await o.settled();
  expect(answers.at(-1)!.stale, "premise: a second stale read was served").toBe(true);
  await ball(r, "dot");
  await o.settled();
  await o.watch(QUIET_MS);
  expect(holdsAt(o, "slab", four.seq), "the next fresh read does not bring the FOUR back").toBe(2);

  // Pair: a fresh read with a FOUR undone → retracted.
  const four3 = await ball(r, "four");
  await o.settled();
  const [f31] = slabIdsAt("cricket", lastData(), four3.seq);
  await o.until("the second FOUR holds", () => isOnAir(o, f31!, "hold"));
  await undo(r, four3.event_id);
  await o.settled();
  expect(answers.at(-1)!.stale, "pair: the read was fresh").toBe(false);
  expect(o.last, "pair: a fresh read with the FOUR undone pulls it").toEqual({ id: f31, phase: "out" });
  o.island.unmount();
}

/** RP10 — undo and redo inside one rejoin read (r8-m9). Over n's card finished; the harness cuts the channel. Over n's closing
 *  ball is undone and re-bowled while the page is away; the page rejoins and its join read carries both. Over n's card does NOT
 *  hold again (its id never left the list) and the redo's sponsor holds exactly once with no over-card hold before it. Pair: the
 *  same undo and redo with the page joined (two reads) → the card holds once more, then the sponsor. */
async function rp10(host: Host) {
  const { r, o } = await cricketPage(host, true);
  // Over 1 airs first: an undone over 1 has NO closed over to fall to (a null position is no evidence, calls row 37 — T5's
  // first-over position closes that), so the undo/redo pair and the row both run on the overs after it.
  await finishOver(o);
  await o.idle();
  await o.watch(SPONSOR_COOLDOWN_MS);

  // Pair, on over 2, the page joined: undo (read 1), redo (read 2) → the card once more, then the redo's sponsor.
  const c2 = await finishOver(o);
  const over2 = lastClosed(lastData());
  expect(over2.over, "premise: the pair runs on over 2").toBe(2);
  await o.idle();
  const pairAt = o.log.length;
  await undo(r, c2.event_id);
  await o.settled();
  const redo2 = await bowl(o, 1);
  await o.idle();
  expect(heldIds(o, pairAt), `pair: the card once more (two beats), then the redo's sponsor — ${tail(o, 30)}`).toEqual([
    ...cardIds(over2.seq),
    sponsorId(redo2.seq),
  ]);
  await o.watch(SPONSOR_COOLDOWN_MS);

  // The row, over 3: aired, then the page goes away.
  const c3 = await finishOver(o);
  const over3 = lastClosed(lastData());
  expect(over3.over, "premise: the row runs on over 3").toBe(3);
  await o.idle();
  const at = o.log.length;
  const cardHolds = holdsAt(o, "overCard", over3.seq);
  expect(cardHolds, "premise: over 3's card held").toBe(OVER_CARD.beats);
  o.harness.rt.drop(); // the socket goes: the page hears nothing
  await o.settled();
  const readsAway = reads;
  await undo(r, c3.event_id);
  const redo3 = await ball(r, "dot");
  await o.settled();
  expect(reads, "away: the page read nothing while the writes were made").toBe(readsAway);
  o.harness.rt.restore();
  await o.settled();
  expect(reads - readsAway, "the page's join read is ONE read").toBe(1);
  expect(lastData().lastSeq, "and it carries both writes").toBe(redo3.seq);
  expect(lastClosed(lastData()).seq, "over 3 is closed again in it").toBe(over3.seq);
  await o.idle();
  expect(heldIds(o, at), "no over-card hold: only the redo's sponsor, once").toEqual([sponsorId(redo3.seq)]);
  expect(holdsAt(o, "overCard", over3.seq), "over 3's card did not hold again").toBe(cardHolds);
  o.island.unmount();
}

/** RP11 — a sponsor stays VISIBLE across a plan fallback (r9-I1). Over n's card, then its break sponsor, holds. During the
 *  sponsor's hold the harness publishes the `sponsors_changed` nudge through the bus, with `loadFixtureSponsorPlan` throwing once
 *  → the answer carries `fellBack: ["plan"]` and `sponsorPlan: null`. The sponsor card stays in the DOM on every frame until its
 *  natural `out`; its hold is the full sponsor hold. Inverse pair: the closing ball undone during the sponsor's hold on a known
 *  plan → the card goes `out` at that read. Second pair: the undo lands ON the plan-fallback read → the card stays drawn; the
 *  nudge's recovery read at the same `lastSeq` pulls it. */
async function rp11(host: Host) {
  const { r, o } = await cricketPage(host, true);
  const sponsor = r.sponsorId!;
  const nudge = () => pumped(broadcast([sponsorsMessage(r.fixtureId)], "t3 sponsors nudge"));
  const drawn = (id: string) => o.sponsorCard()?.id === sponsor && o.last?.id === id;

  // Main: over 1, the card, then the sponsor on air; the plan falls back during its hold.
  const c1 = await finishOver(o);
  const sp1 = sponsorId(c1.seq);
  await o.until("the sponsor holds", () => isOnAir(o, sp1, "hold"));
  expect(o.sponsorCard()?.id, "premise: the sponsor card is drawn, and it is the ticked sponsor's").toBe(sponsor);
  F.plan = true;
  await nudge();
  await o.settled();
  expect(F.fired, "the plan fault was reached").toEqual(["plan"]);
  const fell = lastData();
  expect(fell.fellBack, "the nudge's answer says the plan fell back").toEqual(["plan"]);
  expect(fell.sponsorPlan, "with no plan").toBeNull();
  // Every frame until its natural out: still drawn.
  let frames = 0;
  while (o.last !== null && isOnAir(o, sp1) && o.last.phase !== "out") {
    expect(drawn(sp1), `the card is drawn on every frame (${o.last.phase})`).toBe(true);
    frames++;
    await vi.advanceTimersByTimeAsync(AIR_STEP_MS);
    await settle();
    o.record();
  }
  expect(frames, "premise: the loop saw frames (not vacuous)").toBeGreaterThan(SPONSOR_HOLD_MS / AIR_STEP_MS / 2);
  expectFullHold(o, sp1, SPONSOR_HOLD_MS, "the plan fallback");
  await o.idle();
  expect(holdsAt(o, "sponsor", c1.seq), "it held once").toBe(1);
  await o.watch(SPONSOR_COOLDOWN_MS);

  // Inverse pair: over 2's closing ball undone during the sponsor's hold, on a known plan → pulled at that read.
  const c2 = await finishOver(o);
  const sp2 = sponsorId(c2.seq);
  await o.until("over 2's sponsor holds", () => isOnAir(o, sp2, "hold"));
  await undo(r, c2.event_id);
  await o.settled();
  expect(lastData().fellBack, "pair: a known plan").toBeUndefined();
  expect(o.last, "pair: the card goes out at that read").toEqual({ id: sp2, phase: "out" });
  await o.idle();
  expect(o.sponsorCard(), "and it is gone from the DOM").toBeNull();
  await o.watch(SPONSOR_COOLDOWN_MS);

  // Second pair: over 2 re-bowled; this time the undo lands ON the plan-fallback read.
  const c3 = await finishOver(o);
  const sp3 = sponsorId(c3.seq);
  await o.until("over 2's redo sponsor holds", () => isOnAir(o, sp3, "hold"));
  F.plan = true;
  await undo(r, c3.event_id);
  await o.settled();
  expect(lastData().fellBack, "second pair: the undo's own read is the plan fallback").toEqual(["plan"]);
  expect(drawn(sp3), "and the card stays drawn on it").toBe(true);
  expect(o.last?.phase, "still in its hold").toBe("hold");
  await nudge(); // the recovery read, at the SAME lastSeq (K2's shape)
  await o.settled();
  expect(lastData().fellBack, "the recovery read is whole").toBeUndefined();
  expect(o.last, "and it pulls the card").toEqual({ id: sp3, phase: "out" });
  await o.idle();
  expect(o.sponsorCard()).toBeNull();
  o.island.unmount();
}

/** RP12 — a fixture whose cricket cfg never parses (Calls row 29; r9-I2). L5's fault held for every read, so every route answer
 *  carries `fellBack: ["cricket"]`. An OUT holds; its ball undone → pulled, and the re-recorded ball's OUT holds once; no over card
 *  ever stages. Pair: the same ledger with the cfg parsing → the over card holds at the over's end. */
async function rp12(host: Host) {
  const parsing = await seedRig("cricket", "t20", { persons: CRICKET_PERSONS });
  const broken = await seedRig("cricket", "t20", { persons: CRICKET_PERSONS });
  await score(parsing, "core.start");
  await score(broken, "core.start");
  // The broken fixture's frozen cfg: one the cricket `configSchema` refuses (`minOversForResult` past the innings) and the
  // fold still folds, because it takes the cfg unparsed (`withSchemaDefaults`: never stricter than the fold it feeds).
  const [row] = await sql<{ config_snapshot: Record<string, unknown> }[]>`select config_snapshot from fixtures where id = ${broken.fixtureId}`;
  const stored = row!.config_snapshot;
  const refused = { ...stored, minOversForResult: 1000 };
  expect(cricket.configSchema.safeParse(stored).success, "premise: the cfg as scored parses").toBe(true);
  expect(cricket.configSchema.safeParse(refused).success, "premise: the edited cfg is one the schema refuses").toBe(false);
  await sql`update fixtures set config_snapshot = ${sql.json(refused as never)} where id = ${broken.fixtureId}`;

  // Pair: the cfg parses → the over card holds at the over's end.
  const p = await mountOverlay(parsing, host);
  await finishOver(p);
  await p.idle();
  const card = lastClosed(lastData());
  expect(holdsAt(p, "overCard", card.seq), "pair: with the cfg parsing the over card holds").toBe(OVER_CARD.beats);
  p.island.unmount();

  // The row: every read says the cricket bundle fell back.
  const o = await mountOverlay(broken, host);
  expect(dataOf(lastAnswer()).fellBack, "the join read says cricket fell back").toEqual(["cricket"]);
  const out = await bowl(o, 1, { out: "bowled" });
  const [out1] = slabIdsAt("cricket", lastData(), out.seq);
  await o.until("the OUT holds", () => isOnAir(o, out1!, "hold"));
  await undo(broken, out.event_id);
  await o.settled();
  expect(o.last, "the undone ball's OUT is pulled").toEqual({ id: out1, phase: "out" });
  await o.idle();
  const redo = await bowl(o, 1, { out: "bowled" });
  await o.idle();
  expect(heldIds(o), "the re-recorded ball's OUT holds once (two beats)").toEqual([out1, ...slabIdsAt("cricket", lastData(), redo.seq)]);
  await finishOver(o);
  await o.watch(QUIET_MS);
  expect(holdsOf(o, (e) => kindOf(e.id) === "overCard"), "no over card ever stages").toHaveLength(0);
  const live = answers.filter((a) => !a.stale);
  expect(live.length, "premise: reads were made").toBeGreaterThan(5);
  for (const a of live) expect(dataOf(a).fellBack, `read ${a.n}: the cricket bundle fell back`).toEqual(["cricket"]);
  o.island.unmount();
}

/** RP13 — a wicket corrected (R56). Through the atomic Correct request. While the OUT holds → `data-onair` names `s:ball` on
 *  every frame until its natural out, its hold log has ONE entry, and the slab's text is the replacement's dismissal. After the
 *  OUT finished → a second Correct of it brings no new hold. Pair: the same wicket undone and re-recorded (a void and a new
 *  event, no link) → pulled, and the new OUT holds once. */
async function rp13(host: Host) {
  const { r, o } = await cricketPage(host, false);
  const out = await bowl(o, 1, { out: "bowled" });
  const [out1, out2] = slabIdsAt("cricket", lastData(), out.seq);
  const batter1 = batterCardId(lastData()); // the arriving batter's card, queued behind the OUT: a correction keeps its id too
  await o.until("the OUT holds", () => isOnAir(o, out1!, "hold"));
  const holdStart = o.log.at(-1)!.at;
  // What the design DRAWS of the dismissal: the out panel's second line (the dictionary's words, then the bowler).
  const lineBefore = o.outHow();
  // The dismissal the replacement records: a different mode than the original's, so the slab's text can tell them apart.
  const replacement = { ...out.payload, wicket: { kind: "lbw", out: out.coords.striker, bowlerCredited: true } };
  const fix = await correct(r, out.event_id, "cricket.ball", replacement);
  expect(fix.void_event, "the Correct was ONE request: it answers the void too").toBeTruthy();
  await o.settled();
  const dismissal = (kind: string) => DICT[`overlay.cricket.how.${kind}`]!;
  expect(dismissal("lbw"), "premise: the dictionary words differ").not.toBe(dismissal("bowled"));
  const rootRow = lastData().recent!.find((e) => e.seq === fix.seq);
  expect(rootRow?.rootSeq, "the window names the corrected event's ROOT").toBe(out.seq);
  expect(lineBefore?.startsWith(dismissal("bowled")), `premise: the out panel read the original's dismissal ("${lineBefore}")`).toBe(true);
  // Every frame until the natural out: the same id, and the text is the replacement's.
  let frames = 0;
  while (o.last !== null && o.last.id === out1 && o.last.phase !== "out") {
    expect(o.outHow()?.startsWith(dismissal("lbw")), `the out panel says the replacement's dismissal (${o.last.phase}): "${o.outHow()}"`).toBe(true);
    frames++;
    await vi.advanceTimersByTimeAsync(AIR_STEP_MS);
    await settle();
    o.record();
  }
  expect(frames, "premise: frames were read").toBeGreaterThan(OVERLAY_MOMENT_HOLD_MS / AIR_STEP_MS / 2);
  expect(holdsOf(o, (e) => e.id === out1), "the first beat's hold log has ONE entry").toHaveLength(1);
  expect(holdsOf(o, (e) => e.id === out1)[0]!.at, "and its hold was not restarted by the correction").toBe(holdStart);
  expectFullHold(o, out1!, OVERLAY_MOMENT_HOLD_MS, "the correction");
  await o.idle();
  expect(heldIds(o), "the correction made no new moment: the OUT's two beats, once, and its batter's card once").toEqual([out1, out2, batter1]);

  // After the OUT finished: a second Correct of the replacement brings no new hold.
  const mark = o.log.length;
  await correct(r, fix.event_id, "cricket.ball", { ...out.payload, wicket: { kind: "caught", out: out.coords.striker, bowlerCredited: true } });
  await o.settled();
  await o.watch(QUIET_MS);
  expect(o.log.length, "a later Correct brings nothing new on air").toBe(mark);
  expect(heldIds(o)).toEqual([out1, out2, batter1]);

  // Pair: undone and re-recorded (a void and a new event, no link) → pulled, and the new OUT holds once.
  const out3 = await bowl(o, 1, { out: "bowled" });
  const [o31] = slabIdsAt("cricket", lastData(), out3.seq);
  await o.until("the pair's OUT holds", () => isOnAir(o, o31!, "hold"));
  await undo(r, out3.event_id);
  await o.settled();
  expect(o.last, "pair: pulled").toEqual({ id: o31, phase: "out" });
  const redo = await bowl(o, 1, { out: "bowled" });
  await o.idle();
  expect(heldIds(o).slice(3), "pair: pulled, then the new OUT once, then the batter it brings in once").toEqual([
    o31,
    ...slabIdsAt("cricket", lastData(), redo.seq),
    batterCardId(lastData()),
  ]);
  expect(lastData().recent!.find((e) => e.seq === redo.seq)?.rootSeq, "pair: no link, no root").toBeUndefined();
  o.island.unmount();
}

/** RP14 — the over's closing ball corrected (R56). Over n's card and its break sponsor both finished; the closing ball corrected →
 *  neither holds again, and `sponsor_assignments` has ONE row for the break. Pair: an undo and a re-bowl → the card holds once more,
 *  then the redo's sponsor (RP5's outcome). */
async function rp14(host: Host) {
  const { r, o } = await cricketPage(host, true);
  const c1 = await finishOver(o);
  const over1 = lastClosed(lastData());
  await o.idle();
  const held = heldIds(o);
  expect(held, "premise: over 1's card and sponsor aired").toEqual([...cardIds(over1.seq), sponsorId(c1.seq)]);
  const rowsOf = () => sql<{ moment_id: string }[]>`select moment_id from sponsor_assignments where fixture_id = ${r.fixtureId} order by seq`;
  expect((await rowsOf()).map((x) => x.moment_id), "premise: one assignment, for the closing ball").toEqual([sponsorId(c1.seq)]);

  // The closing ball corrected: a single off the bat instead of a dot — a different ball, the same over.
  const fix = await correct(r, c1.event_id, "cricket.ball", { ...c1.payload, runs: { bat: 1 } });
  await o.settled();
  expect(lastClosed(lastData()).over, "the correction leaves over 1 closed").toBe(1);
  await o.watch(QUIET_MS);
  expect(heldIds(o), "neither the card nor the sponsor holds again").toEqual(held);
  expect((await rowsOf()).map((x) => x.moment_id), "and sponsor_assignments has ONE row for the break, at the ORIGINAL seq").toEqual([sponsorId(c1.seq)]);
  expect(lastData().sponsorPlan?.airings.map((a) => a.momentId), "the plan's moment id is the original's").toEqual([sponsorId(c1.seq)]);
  expect(fix.seq, "premise: the replacement is a new seq").toBeGreaterThan(c1.seq);

  // Pair: over 2, an undo and a re-bowl → the card once more, then the redo's sponsor.
  await o.watch(SPONSOR_COOLDOWN_MS);
  const c2 = await finishOver(o);
  const over2 = lastClosed(lastData());
  await o.idle();
  const mark = o.log.length;
  await undo(r, c2.event_id);
  await o.settled();
  const redo = await bowl(o, 1);
  await o.idle();
  expect(heldIds(o, mark), "pair: over 2's card once more, then the redo's sponsor").toEqual([...cardIds(over2.seq), sponsorId(redo.seq)]);
  o.island.unmount();
}

/** RP15 — T3 review I1 (class 13): the page MOUNTS between the original and its Correct (an OBS scene switch at the over's
 *  end, or the phone's stream start). Five dots and a wide are bowled with no page; the page loads, its baseline the wide's
 *  seq; the wide corrected to a legal dot closes the over (R60) → over 1's card, then the break's sponsor, ONCE each, and
 *  ONE assignment row, at the wide's seq. Pair: a page mounted the same way whose Correct opens nothing (a dot corrected to
 *  a single mid-over) → nothing holds and nothing is assigned. */
async function rp15(host: Host) {
  const mountAfter = async (balls: Ball[]) => {
    const r = await seedRig("cricket", "t20", { persons: CRICKET_PERSONS, sponsors: true });
    await score(r, "core.start");
    let last: BallWrote | null = null;
    for (const b of balls) last = await ball(r, b);
    const o = await mountOverlay(r, host);
    return { r, o, last: last! };
  };
  const rowsOf = (r: Rig) => sql<{ moment_id: string }[]>`select moment_id from sponsor_assignments where fixture_id = ${r.fixtureId} order by seq`;

  const { r, o, last: wide } = await mountAfter([...Array<Ball>(BALLS_PER_OVER - 1).fill("dot"), "wide"]);
  expect(lastData().lastSeq, "premise: the page mounted at the wide").toBe(wide.seq);
  expect(lastData().lastClosedOver ?? null, "premise: no over has closed").toBeNull();
  const mark = o.log.length;
  const fix = await correct(r, wide.event_id, "cricket.ball", ballPayload(wide.coords, "dot"));
  await o.settled();
  const over1 = lastClosed(lastData());
  expect(over1.over, "the corrected ball closes over 1").toBe(1);
  expect(fix.seq, "premise: the replacement is a new seq").toBeGreaterThan(wide.seq);
  await o.idle();
  await o.watch(QUIET_MS);
  expect(heldIds(o, mark), "the card, then the sponsor, once each").toEqual([...cardIds(over1.seq), sponsorId(wide.seq)]);
  expect((await rowsOf(r)).map((x) => x.moment_id), "ONE assignment row, at the wide's seq").toEqual([sponsorId(wide.seq)]);
  o.island.unmount();

  const pair = await mountAfter(["dot", "dot"]);
  const pMark = pair.o.log.length;
  await correct(pair.r, pair.last.event_id, "cricket.ball", { ...pair.last.payload, runs: { bat: 1 } });
  await pair.o.settled();
  await pair.o.watch(QUIET_MS);
  expect(heldIds(pair.o, pMark), "pair: a Correct that opens no break holds nothing").toEqual([]);
  expect(await rowsOf(pair.r), "pair: and assigns nothing").toEqual([]);
  pair.o.island.unmount();
}

/** RP16 — T3 review m3: a Correct, then an UNDO of its replacement. The OUT holds; corrected while on air it holds on (RP13);
 *  the replacement undone → the OUT is pulled and never holds again; the delivery re-recorded → its own OUT holds once.
 *  Pair: that OUT corrected and its replacement left alone → it runs its full hold, no pull. */
async function rp16(host: Host) {
  const { r, o } = await cricketPage(host, false);
  const lbw = (b: BallWrote) => ({ ...b.payload, wicket: { kind: "lbw", out: b.coords.striker, bowlerCredited: true } });
  const out = await bowl(o, 1, { out: "bowled" });
  const [out1] = slabIdsAt("cricket", lastData(), out.seq);
  await o.until("the OUT holds", () => isOnAir(o, out1!, "hold"));
  const fix = await correct(r, out.event_id, "cricket.ball", lbw(out));
  await o.settled();
  expect(o.last, "corrected on air: the same id holds on").toEqual({ id: out1, phase: "hold" });
  expect(lastData().recent!.find((e) => e.seq === fix.seq)?.rootSeq, "premise: the window names the root").toBe(out.seq);
  await undo(r, fix.event_id);
  await o.settled();
  expect(o.last, "the replacement undone: the OUT is pulled").toEqual({ id: out1, phase: "out" });
  expect(recentSeqs(lastData()), "premise: the undone replacement has left the window").not.toContain(fix.seq);
  await o.idle();
  expect(holdsOf(o, (e) => e.id === out1), "the pulled OUT never holds again").toHaveLength(1);
  expectCutShort(o, out1!, OVERLAY_MOMENT_HOLD_MS, "the replacement undone");

  // The delivery re-recorded: its own OUT. The pair: corrected while on air and left alone → its full hold.
  const redo = await bowl(o, 1, { out: "bowled" });
  const redoIds = slabIdsAt("cricket", lastData(), redo.seq);
  await o.until("the re-recorded OUT holds", () => isOnAir(o, redoIds[0]!, "hold"));
  await correct(r, redo.event_id, "cricket.ball", lbw(redo));
  await o.settled();
  await o.idle();
  expect(heldIds(o), "the first OUT once, then the re-recorded OUT's beats once, then the batter it brings in once").toEqual([
    out1,
    ...redoIds,
    batterCardId(lastData()),
  ]);
  expectFullHold(o, redoIds[0]!, OVERLAY_MOMENT_HOLD_MS, "pair: the replacement left alone");
  o.island.unmount();
}

// ---------------------------------------------------------------------------------------------------------------------
// RP17 — carrom's breaks under a Correct (T3 review m2, R60a). Engine 11.2.0 gives carrom two natural breaks; their kinds
// and sizes are read off the module's declaration, never typed. Since group 3 (H5) carrom raises BOARD n / GAME n WON slabs of its own, so
// the row reads them too: a Correct of a board at the same (game, board) is the SAME BOARD id and re-airs nothing (R52); a Correct that
// CLOSES the game turns the board into GAME 1 WON, which is the SAME moment under its corrected kind (R58, BN11): the board already
// aired, so nothing airs for the game (the rules still raise it - the page recognises it as the aired board's twin).
// ---------------------------------------------------------------------------------------------------------------------
const CARROM = builtinModules.find((m) => m.key === "carrom");
/** The carrom kind of one size, off the declaration (exactly one each, or the row's premise is gone). */
function carromKind(size: "minor" | "major"): string {
  const kinds = (CARROM?.naturalBreaks?.kinds ?? []).filter((k) => k.size === size);
  if (kinds.length !== 1) throw new Error(`premise: carrom declares ${kinds.length} ${size} break kinds, RP17 needs exactly one`);
  return kinds[0]!.kind;
}
/** ICF 52(b)(ii): the most coins a board's winner can leave the opponent — the schema's own bound. */
const CARROM_COINS_MAX = CarromBoardSummary.shape.opponentCoinsLeft.maxValue;

/** A live session on the fixture: proof of play keys on one (the compositor's writer, `load-sponsor-plan.test.ts`'s seat). */
async function liveSession(r: Rig): Promise<string> {
  const targetId = await rigTarget(r.auth.orgId);
  const createdBy = await rigUser();
  const [row] = await pumped(sql<{ id: string }[]>`
    insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id, entitlement_via_override)
    select f.id, ${r.auth.orgId}, 'passthrough', 'live', ${targetId}, ${createdBy}, d.sport_key, d.competition_id, f.division_id, true
      from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureId}
    returning id`);
  return row!.id;
}
/** SC1's conversion (spec §3.6.2): a queue line's name is its `kind`, its JSON the rest — parsed by the contract twin. */
function airingOf(line: string): RelayAiring {
  const space = line.indexOf(" ");
  const signal = line.slice(0, space);
  if (signal !== SIGNAL_SPONSOR_START && signal !== SIGNAL_SPONSOR_END) throw new Error(`not a sponsor line: ${line}`);
  return RelayAiring.parse({ kind: signal === SIGNAL_SPONSOR_START ? "start" : "end", ...(JSON.parse(line.slice(space + 1)) as object) });
}
/** Proof of play for a card the page HELD: its start line, built from the plan's own moment, through S8's writer. After it
 *  the assignment is AIRED — the state in which a re-plan keeps its row whatever happens to the break (LC8's `air`). */
async function proofOfPlay(r: Rig, plan: SponsorPlan | null | undefined, id: string): Promise<void> {
  const moment = sponsorMoments(plan ?? null).find((m) => `${m.seq}:${m.kind}` === id);
  expect(moment, `premise: the plan queues ${id}`).toBeDefined();
  const on = sponsorQueueLines(null, { current: moment!, phase: "hold", cutShort: [] }, new Date().toISOString());
  expect(on.lines, "premise: the page prints the start line").toHaveLength(1);
  const sessionId = await liveSession(r);
  const wrote = await pumped(
    sql.begin((tx: Tx) => recordAirings(tx, { sessionId, orgId: r.auth.orgId, fixtureId: r.fixtureId }, on.lines.map(airingOf), new Date())),
  );
  expect(wrote).toMatchObject({ written: 1, refused: 0 });
}

/** RP17 — T3 review m2, R60a on carrom, through the real fold, loader and page. Home banks maximum boards until one more
 *  closes game 1, the cooldown runs out, and a SMALL board is banked: its `board_end` card holds once and its proof of play
 *  is written. Then two Corrects of that board, in sequence:
 *    1. the same size (a few more coins, the game still open) → the freeze (R58): nothing holds again, ONE row;
 *    2. the replacement corrected again to the maximum, which now CLOSES game 1 (`board_end` → `game_end`, minor → MAJOR)
 *       → a break that did not exist: its own card, at the ORIGINAL board's seq under the new kind, holds ONCE for the
 *       major's full hold; the aired `board_end` card never holds again and its row is KEPT — two rows at that seq, none at
 *       either replacement's. GAME 1 WON, the board's corrected kind (R58), airs nothing: the board already aired. */
async function rp17(host: Host) {
  const variantKey = firstVariant("carrom");
  const cfg = CARROM!.configSchema.parse((CARROM!.variants as Record<string, unknown>)[variantKey]) as { gameTo: number; pointsPerCoin: number };
  const MINOR = carromKind("minor");
  const MAJOR = carromKind("major");
  // The boards, off the cfg: `k` maximum boards stay short of the game, one more closes it, and one coin does not.
  const maxBoard = CARROM_COINS_MAX! * cfg.pointsPerCoin;
  const k = Math.ceil(cfg.gameTo / maxBoard) - 1;
  expect(k * maxBoard + cfg.pointsPerCoin, "premise: a one-coin board leaves game 1 open").toBeLessThan(cfg.gameTo);
  expect(k * maxBoard + 2 * cfg.pointsPerCoin, "premise: so does a two-coin board").toBeLessThan(cfg.gameTo);
  expect((k + 1) * maxBoard, "premise: a maximum board after them closes it").toBeGreaterThanOrEqual(cfg.gameTo);

  const r = await seedRig("carrom", variantKey, { sponsors: true });
  await score(r, "core.start");
  const o = await mountOverlay(r, host);
  const board = (coins: number) => ({ winner: r.home, opponentCoinsLeft: coins });
  for (let i = 0; i < k; i++) {
    await score(r, "carrom.board.summary", board(CARROM_COINS_MAX!));
    await o.settled();
  }
  await o.idle();
  await o.watch(SPONSOR_COOLDOWN_MS);
  const small = await score(r, "carrom.board.summary", board(1));
  await o.settled();
  const minorId = sponsorMomentId(small.seq, MINOR);
  const majorId = sponsorMomentId(small.seq, MAJOR);
  const rowsOf = () => sql<{ seq: number; moment_id: string; break_kind: string }[]>`
    select seq, moment_id, break_kind from sponsor_assignments where fixture_id = ${r.fixtureId} and seq >= ${small.seq} order by moment_id`;
  /** The plan's airings from the small board on (the first board's own card is in the window too). */
  const airingsFrom = (plan: SponsorPlan | null | undefined) => (plan?.airings ?? []).filter((a) => a.seq >= small.seq);
  await o.until(`${minorId} holds`, () => isOnAir(o, minorId, "hold"));
  await o.idle();
  expect(holdsOf(o, (e) => e.id === minorId), "premise: the small board's card held once").toHaveLength(1);
  expectFullHold(o, minorId, SPONSOR_HOLD_MS_BY_SIZE.minor, "premise: a minor break's card");
  await proofOfPlay(r, lastData().sponsorPlan, minorId);
  const mark = o.log.length;
  const heldBefore = heldIds(o);

  // 1. The same size: the board corrected to two coins — still a banked board, the game still open.
  const fix1 = await correct(r, small.event_id, "carrom.board.summary", board(2));
  await o.settled();
  expect(fix1.seq, "premise: the replacement is a new seq").toBeGreaterThan(small.seq);
  expect(lastData().lastSeq, "premise: the page read the correction").toBe(fix1.seq);
  await o.watch(QUIET_MS);
  expect(heldIds(o, mark), "the same size: the corrected board's card never holds again").toEqual([]);
  expect((await rowsOf()).map((x) => x.moment_id), "ONE row, the original's").toEqual([minorId]);
  expect(airingsFrom(lastData().sponsorPlan).map((a) => a.momentId), "the plan airs the original's id").toEqual([minorId]);

  // 2. Minor → MAJOR: the replacement corrected again, to the board that closes game 1.
  const fix2 = await correct(r, fix1.event_id, "carrom.board.summary", board(CARROM_COINS_MAX!));
  await o.settled();
  expect(lastData().lastSeq, "premise: the page read the second correction").toBe(fix2.seq);
  const airings = airingsFrom(lastData().sponsorPlan);
  expect(airings.map((a) => a.momentId), "the plan airs the MAJOR at the original board's seq").toEqual([majorId]);
  expect(airings[0]?.openedSeq, "opened by the second replacement's own seq").toBe(fix2.seq);
  await o.until(`${majorId} holds`, () => isOnAir(o, majorId, "hold"));
  await o.idle();
  await o.watch(QUIET_MS);
  // The replacement closes game 1, so its root now raises GAME 1 WON at the original board's seq and the BOARD slab the original raised
  // is gated off by `carromGame` (C4). R58: the board already aired, GAME 1 WON is that SAME moment corrected into the other kind, so
  // the page airs nothing for it - the major's sponsor card is a break of its own (the planner's, keyed by kind) and holds once.
  // What the page owes the event: the rules' moment, then the design's break card for the break the closed game OPENS (H9; `owedAt`'s own order).
  // The card's kind is the engine's declared MAJOR (`naturalBreaks`, read above), and its id is kind-agnostic (`<root seq>:breakCard`, so it is the
  // aired board_end card's TWIN, the same id): the board's card already held, so the corrected game's card re-airs nothing either (R52, R58).
  const owed = owedAt("carrom", lastData(), small.seq);
  const owedSlabs = owed.filter((m) => m.graphic !== "breakCard").map((m) => `${m.seq}:${m.slot ?? m.kind}`);
  const owedCards = owed.filter((m) => m.graphic === "breakCard");
  expect(owedSlabs, "premise: the closed game raises exactly one slab, GAME 1 WON, at the original board's seq").toEqual([`${small.seq}:gameWon`]);
  expect(owedCards.map((m) => m.breakCard?.kind), "premise: and exactly one break card, the engine's declared MAJOR break the closed game opens").toEqual([MAJOR]);
  expect(owedCards.map((m) => `${m.seq}:${m.slot ?? m.kind}`), "premise: the card's id is the aired board card's twin (kind-agnostic)").toEqual([`${small.seq}:breakCard`]);
  expect(heldBefore, "premise: the board's own card held under that same id before the Correct").toContain(`${small.seq}:breakCard`);
  expect(heldIds(o, mark), "the major's card once; GAME 1 WON never (the aired board's twin, R58); the minor's never again").toEqual([majorId]);
  expectFullHold(o, majorId, SPONSOR_HOLD_MS_BY_SIZE.major, "a major break's card");
  const rows = await rowsOf();
  expect(rows.map((x) => [x.seq, x.moment_id, x.break_kind]), "two rows at the original's seq: the aired minor KEPT, the major its own").toEqual(
    [
      [small.seq, majorId, MAJOR],
      [small.seq, minorId, MINOR],
    ].sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
  );
  expect(rows.map((x) => x.seq), "no row at either replacement's seq").not.toContain(fix1.seq);
  expect(rows.map((x) => x.seq)).not.toContain(fix2.seq);
  o.island.unmount();
}

// =====================================================================================================================
// The sweep: the window fallback and the mount on a fallback, per sport (P17 (a) is `p17a`, above)
// =====================================================================================================================

/** The window fell back (RP7's shape), for one sport: a moment holds and another is queued; for one read the window build throws;
 *  nothing is pulled; the recovered read → nothing holds twice. Pair: an undo on a known read pulls (RP2's shape). */
async function windowFallback(host: Host, sportKey: string) {
  const kit = KITS[sportKey]!;
  const r = await seedRig(sportKey, kit.variantKey, { persons: kit.persons });
  const play = kit.play(r);
  await play.start();
  const o = await mountOverlay(r, host);
  const a = await play.first();
  const b = await play.next();
  await o.settled();
  const nA = raisedAt(sportKey, lastData(), a.seq);
  const nB = raisedAt(sportKey, lastData(), b.seq);
  expect(nA, `${sportKey}: premise: the first write raises`).toBeGreaterThan(0);
  expect(nB, `${sportKey}: premise: the second write raises`).toBeGreaterThan(0);
  const [aFirst] = slabIdsAt(sportKey, lastData(), a.seq);
  await o.until(`${sportKey}: the first moment holds`, () => isOnAir(o, aFirst!, "hold"));
  F.window = true;
  const f1 = await play.filler();
  await o.settled();
  const faulted = dataOf(answerAt(f1.seq));
  expect(F.fired, `${sportKey}: the window fault was reached`).toEqual(["window"]);
  expect(faulted.fellBack, `${sportKey}: the answer says the window fell back`).toEqual(["window"]);
  expect(faulted.recent, `${sportKey}: and carries no window`).toEqual([]);
  expect(o.last, `${sportKey}: nothing is pulled`).toEqual({ id: aFirst, phase: "hold" });
  await o.watch(SLAB_BEAT_MS);
  await play.filler(); // the recovered read
  await o.settled();
  expect(lastData().fellBack, `${sportKey}: the recovered read names no fallback`).toBeUndefined();
  await o.idle();
  const aIds = new Set(slabIdsAt(sportKey, lastData(), a.seq));
  const bIds = new Set(slabIdsAt(sportKey, lastData(), b.seq));
  expect(holdsOf(o, (e) => aIds.has(e.id)), `${sportKey}: the first moment held once per beat`).toHaveLength(nA);
  expect(holdsOf(o, (e) => bIds.has(e.id)), `${sportKey}: the second held once per beat`).toHaveLength(nB);
  expect(new Set(heldIds(o)).size, `${sportKey}: no id twice`).toBe(heldIds(o).length);
  // G10 F1: the second event waited behind the first, so the first's hold is the queue's compressed one for ONE waiting event.
  expectFullHold(o, aFirst!, compressedHoldMs(OVERLAY_MOMENT_HOLD_MS, 1), `${sportKey}: the window fallback`);

  // Pair: the undo of the newest raise on a KNOWN read pulls it, and the re-raise holds once.
  const c = await play.next();
  await o.settled();
  const nC = raisedAt(sportKey, lastData(), c.seq);
  expect(nC, `${sportKey}: premise: the pair's write raises`).toBeGreaterThan(0);
  const [cFirst] = slabIdsAt(sportKey, lastData(), c.seq);
  const cIds = new Set(slabIdsAt(sportKey, lastData(), c.seq));
  await o.until(`${sportKey}: pair: the moment holds`, () => isOnAir(o, cFirst!, "hold"));
  await undo(r, c.event_id);
  await o.settled();
  expect(lastData().fellBack, `${sportKey}: pair: a known read`).toBeUndefined();
  expect(o.last, `${sportKey}: pair: the undo pulls it`).toEqual({ id: cFirst, phase: "out" });
  await o.idle();
  expect(holdsOf(o, (e) => cIds.has(e.id)), `${sportKey}: pair: the pulled one held its first beat only`).toHaveLength(1);
  // The re-raise, counted from here: a POSITION-keyed id (carrom's BOARD n) is the SAME id again once its position fell and rose.
  const beforeD = o.log.length;
  const d = await play.next();
  await o.settled();
  const nD = raisedAt(sportKey, lastData(), d.seq);
  await o.idle();
  const dIds = new Set(slabIdsAt(sportKey, lastData(), d.seq));
  expect(
    o.log.slice(beforeD).filter((e) => e.phase === "hold" && dIds.has(e.id)),
    `${sportKey}: pair: the re-raise holds once per beat`,
  ).toHaveLength(nD);
  o.island.unmount();
  sweepStats.windowFallback++;
}

/** Mount on a fallback (RP8's shape), for one sport: moments written before the page mounts, the server render's fold stubbed to
 *  throw; the first client read recovers → nothing holds; the next raise holds once. Pair: the same ledger with a known mount →
 *  the same holds, exactly. */
async function mountFallback(host: Host, sportKey: string) {
  const kit = KITS[sportKey]!;
  const faultedRig = await seedRig(sportKey, kit.variantKey, { persons: kit.persons });
  const knownRig = await seedRig(sportKey, kit.variantKey, { persons: kit.persons });
  const plays = [faultedRig, knownRig].map((r) => kit.play(r));
  for (const play of plays) {
    await play.start();
    await play.first(); // a moment the page never saw: before the mount
  }
  const runOne = async (r: Rig, play: Play, fault: boolean) => {
    const tag = `${sportKey}: ${fault ? "faulted" : "known"} mount`;
    const o = await mountOverlay(r, host, { foldFault: fault });
    const joinRead = dataOf(lastAnswer());
    expect(joinRead.fellBack, `${tag}: the first client read is a whole one`).toBeUndefined();
    expect(recentSeqs(joinRead).length, `${tag}: and carries a window with the pre-mount moment in it`).toBeGreaterThan(0);
    await o.watch(QUIET_MS);
    expect(o.log.filter((e) => e.phase !== "idle"), `${tag}: nothing holds on the recovery`).toEqual([]);
    const w = await play.next();
    await o.settled();
    const n = raisedAt(sportKey, lastData(), w.seq);
    expect(n, `${tag}: premise: the next write raises`).toBeGreaterThan(0);
    await o.idle();
    const ids = heldIds(o);
    expect(ids, `${tag}: the next moment holds once per beat (and what its write brings with it: ${JSON.stringify(ids)})`).toEqual([
      ...slabIdsAt(sportKey, lastData(), w.seq),
      ...(play.riders?.(lastData()) ?? []),
    ]);
    o.island.unmount();
    return ids;
  };
  const faulted = await runOne(faultedRig, plays[0]!, true);
  const known = await runOne(knownRig, plays[1]!, false);
  expect(faulted, `${sportKey}: the same ledger, the same holds`).toEqual(known);
  sweepStats.mountFallback++;
}

// =====================================================================================================================
// R40 on the cricket design (per-sport overlay T6b Step 5; plan round 9): 19 rows, each on BOTH hosts, `host=phone` first.
//
// Cricket draws CRICKET_DESIGN now, not the legacy bug: its over, batter and innings cards, match tag and strip are the
// design's own components, and every row reads what a viewer would SEE — the design's markup (`_r40-cricket-dom.ts`),
// sampled on every step the page clock takes (`o.record()`), never the element tree (a child that returns null is still an
// element there). The DOM log therefore says "this card was drawn N times, from here to there", and a card drawn for a single
// frame is in it.
//
// EVERY EXPECTED NUMBER comes from the route's own answer (`lastData()`: the engine's fold of the ledger through the real
// loader) or from a declaration (the hold lengths, the fold, the beats, the dictionary). The writes are the real
// `scoreEvent`; an undo is `core.void`; a Correct is its atomic request.
// =====================================================================================================================

/** Two overs an innings (the engine's own `ballsPerInnings`), so innings 1 closes in twelve balls and the chase can be reached
 *  through the real route. One innings a side. The bowler's quota (`maxOversPerBowler`, T20's four) must not exceed the
 *  innings (`CricketCfg`'s own refinement), so it is set to the two overs there are. */
const SHORT_OVERS = 2;
const SHORT_BALLS = SHORT_OVERS * BALLS_PER_OVER;
const SHORT = { ballsPerInnings: SHORT_BALLS, minOversForResult: 1, maxOversPerBowler: SHORT_OVERS };

const FACE = { over: "overFace", batter: "batterFace", innings: "inningsFace" } as const;

/** How many SEPARATE times each card of `kind` was drawn from log index `from` on, by the `data-moment` it carried (a rising
 *  edge: absent in one sample, drawn in the next). A card already drawn at `from` is not an appearance. */
function draws(o: Overlay, kind: CardKind, from = 0): Record<string, number> {
  let held = new Set<string>(from > 0 ? (o.domLog[from - 1]?.dom[kind] ?? []) : []);
  const out: Record<string, number> = {};
  for (const { dom } of o.domLog.slice(from)) {
    const now = new Set(dom[kind]);
    for (const k of now) if (!held.has(k)) out[k] = (out[k] ?? 0) + 1;
    held = now;
  }
  cricketStats.drawsReads++;
  cricketStats.drawn += Object.values(out).reduce((a, n) => a + n, 0);
  return out;
}
/** The face of `key`'s card at the START of each of its appearances. */
function appearanceFaces<T>(o: Overlay, kind: CardKind, key: string): T[] {
  const out: T[] = [];
  let was = false;
  for (const { dom } of o.domLog) {
    const now = dom[kind].includes(key);
    if (now && !was) out.push(dom[FACE[kind]] as T);
    was = now;
  }
  return out;
}
/** When the card was in the DOM on its `n`-th appearance, on the page clock (`to` null while it is still drawn). */
function presence(o: Overlay, kind: CardKind, key: string, n = 0): { from: number; to: number | null } {
  let seen = -1;
  let from: number | null = null;
  let was = false;
  for (const { at, dom } of o.domLog) {
    const now = dom[kind].includes(key);
    if (now && !was) {
      seen++;
      if (seen === n) from = at;
    }
    if (!now && was && seen === n) return { from: from!, to: at };
    was = now;
  }
  if (from === null) throw new Error(`the DOM never drew ${key} (${n + 1}th time); it drew ${JSON.stringify(draws(o, kind))}`);
  return { from, to: null };
}
/** A card drawn for its whole beat (fold in, hold, fold out), within the sampling grain; the declared length is the caller's. */
function expectFullBeat(o: Overlay, kind: CardKind, key: string, beatLen: number, why: string, n = 0) {
  const p = presence(o, kind, key, n);
  expect(p.to, `${why}: ${key} left the DOM`).not.toBeNull();
  expect(Math.abs(p.to! - p.from - beatLen), `${why}: ${key} was drawn ${p.to! - p.from} ms, a beat is ${beatLen}`).toBeLessThanOrEqual(HOLD_TOLERANCE_MS);
}
/** A card pulled by an undo leaves the DOM within one fold of the undo's read, and ran short of its beat. */
function expectPulled(o: Overlay, kind: CardKind, key: string, undoneAt: number, beatLen: number, why: string, n = 0) {
  const p = presence(o, kind, key, n);
  expect(p.to, `${why}: ${key} left the DOM`).not.toBeNull();
  expect(p.to! - undoneAt, `${why}: ${key} left ${p.to! - undoneAt} ms after the undo's read, a fold is ${FOLD_MS}`).toBeLessThanOrEqual(FOLD_MS + HOLD_TOLERANCE_MS);
  expect(p.to! - p.from, `${why}: ${key} was cut short of its ${beatLen} ms beat (drawn ${p.to! - p.from})`).toBeLessThan(beatLen - 4 * AIR_STEP_MS);
}
/** The page watched at least `n` clock steps since `s0` — a "never drawn" over a handful of samples is not a proof. */
function expectWatched(o: Overlay, s0: number, why: string, minSteps = 40) {
  expect(o.samples - s0, `${why}: the DOM was sampled ${o.samples - s0} times (anti-vacuity: at least ${minSteps})`).toBeGreaterThanOrEqual(minSteps);
}
const key0 = (seq: number): string => cardIds(seq)[0]!;
/** The innings card's key: the break's own ledger seq (`seq:kind`, as the card is keyed). */
function inningsKey(d: OverlayLiveData): string {
  const brk = d.cricketInningsBreak;
  if (!brk) throw new Error(`rig: the answer at ${d.lastSeq} states no innings break`);
  return `${brk.seq}:inningsCard`;
}
/** The wire's batter of that arrival order (the engine's batting line), or fail by name. */
function batterAt(d: OverlayLiveData, order: number) {
  const b = d.cricketLive?.batters.find((x) => x.order === order);
  if (b === undefined) throw new Error(`rig: the answer at ${d.lastSeq} has no batter of order ${order}`);
  return b;
}
/** The tokens after the first, as the wire names them: R22 draws "initial. surname", and the rig's surnames are one per person. */
const surnameOf = (name: string | undefined): string => (name ?? "").trim().split(/\s+/).slice(1).join(" ");

/** Innings 1 of the short match, up to its closing ball: a wicket first (the arriving batter's card airs and finishes — T5b's
 *  m1 probe needs a card of the closing innings), a four, then dots; the page ends idle. Answers the four's... nothing: the
 *  closing ball is the caller's. */
async function shortInnings1(o: Overlay): Promise<void> {
  await bowl(o, 1, { out: "bowled" });
  await o.idle("the wicket's slab and its batter's card ran");
  await bowl(o, 1, "four");
  await bowl(o, SHORT_BALLS - 3);
  await o.idle("over 1's card ran");
}

// --- over card ------------------------------------------------------------------------------------------------------

/** C1 — the over card QUEUED → never in the DOM. Over n closes on a wicket, so the OUT's two beats and the batter's card are
 *  ahead of it; the closing ball is undone while the OUT holds. Pair: no undo → the card is drawn exactly once. */
async function c1(host: Host) {
  const { r, o } = await cricketPage(host, false);
  expect(o.dom().design, "the page draws CRICKET_DESIGN").toBe(true);
  await finishOver(o, { out: "bowled" });
  const over1 = lastClosed(lastData());
  expect(over1.over, "premise: the pair closes over 1").toBe(1);
  await o.idle();
  expect(draws(o, "over"), "pair: no undo → over 1's card is drawn exactly once").toEqual({ [key0(over1.seq)]: 1 });

  const mark = o.domLog.length;
  const s0 = o.samples;
  await bowl(o, BALLS_PER_OVER - 1);
  const closing = await bowl(o, 1, { out: "bowled" });
  const over2 = lastClosed(lastData());
  expect(over2.over, "premise: over 2 closed on the wicket (so its card is queued)").toBe(2);
  const [out1] = slabIdsAt("cricket", lastData(), closing.seq);
  await o.until("the OUT holds", () => isOnAir(o, out1!, "hold"));
  expect(draws(o, "over", mark), "queued behind the OUT: not in the DOM").toEqual({});
  await undo(r, closing.event_id);
  await o.settled();
  expect(lastClosed(lastData()).over, "the undo reopened over 2: over 1 is the last closed again").toBe(1);
  await o.idle();
  await o.watch(QUIET_MS);
  expect(draws(o, "over", mark), "queued, then undone: over 2's card was never in the DOM").toEqual({});
  expect(holdsAt(o, "overCard", over2.seq), "and never held").toBe(0);
  expectWatched(o, s0, "C1");
  o.island.unmount();
}

/** C2 — the over card ON AIR → leaves the DOM within one fold of the undo's read. Pair: no undo → drawn for its whole beat. */
async function c2(host: Host) {
  const { r, o } = await cricketPage(host, false);
  await finishOver(o);
  const over1 = lastClosed(lastData());
  await o.idle();
  expect(draws(o, "over"), "pair: no undo → drawn once").toEqual({ [key0(over1.seq)]: 1 });
  expectFullBeat(o, "over", key0(over1.seq), OVER_CARD_MS, "pair: no undo");

  const mark = o.domLog.length;
  const s0 = o.samples;
  const closing = await finishOver(o);
  const key2 = key0(lastClosed(lastData()).seq);
  await o.until("over 2's card holds", () => isOnAir(o, key2, "hold"));
  expect(o.dom().over, "premise: the card is in the DOM while it is on air").toEqual([key2]);
  const undoneAt = Date.now();
  await undo(r, closing.event_id);
  await o.settled();
  await o.until("the card has left the DOM", () => o.dom().over.length === 0, FOLD_MS + 4 * AIR_STEP_MS);
  expectPulled(o, "over", key2, undoneAt, OVER_CARD_MS, "the undo");
  await o.idle();
  await o.watch(QUIET_MS);
  expect(draws(o, "over", mark), "drawn once, and not again").toEqual({ [key2]: 1 });
  expectWatched(o, s0, "C2");
  o.island.unmount();
}

/** C3 — the over card FINISHED → never back (P17 (b)). Overs 1 and 2 aired; over 2's closing ball undone → neither card
 *  returns. Pair: no undo → each drawn exactly once. */
async function c3(host: Host) {
  const { r, o } = await cricketPage(host, false);
  await finishOver(o);
  const over1 = lastClosed(lastData());
  await o.idle();
  const closing = await finishOver(o);
  const over2 = lastClosed(lastData());
  await o.idle();
  expect(over2.over, "premise").toBe(2);
  expect(draws(o, "over"), "pair: no undo → each over's card exactly once").toEqual({ [key0(over1.seq)]: 1, [key0(over2.seq)]: 1 });

  const mark = o.domLog.length;
  const s0 = o.samples;
  await undo(r, closing.event_id);
  await o.settled();
  expect(lastClosed(lastData()).over, "the undo reopens over 2: over 1 is the last closed again (so a page that forgot would draw it)").toBe(1);
  await o.watch(QUIET_MS);
  expect(draws(o, "over", mark), "P17 (b): neither over 1's card nor over 2's is drawn again").toEqual({});
  expectWatched(o, s0, "C3");
  o.island.unmount();
}

/** C4 — the over card undone, then REDONE → drawn exactly once more, carrying the redone ball's runs and chips. */
async function c4(host: Host) {
  const { r, o } = await cricketPage(host, false);
  const closing = await finishOver(o); // a dot closes over 1
  const over1 = lastClosed(lastData());
  const first = lastData().lastClosedOver!;
  await o.idle();
  const key = key0(over1.seq);
  expect(draws(o, "over"), "pair: before the undo the card was drawn once").toEqual({ [key]: 1 });

  const mark = o.domLog.length;
  await undo(r, closing.event_id);
  await o.settled();
  expect(lastData().lastClosedOver ?? null, "the undo reopens over 1: no over is closed").toBeNull();
  await o.watch(QUIET_MS);
  expect(draws(o, "over", mark), "undone, not redone: nothing is drawn").toEqual({});
  await bowl(o, 1, "four"); // the redone closing ball: a boundary, not the dot
  const redone = lastData().lastClosedOver!;
  expect(key0(lastClosed(lastData()).seq), "premise: the redo closes the SAME over (same card id)").toBe(key);
  expect(redone.runs, "premise: the redone ball changed the over's runs").not.toBe(first.runs);
  await o.idle();
  expect(draws(o, "over"), "undone and redone → drawn exactly once more").toEqual({ [key]: 2 });
  const faces = appearanceFaces<OverCardFace>(o, "over", key);
  expect(faces, "two appearances, two faces").toHaveLength(2);
  expect(faces[0]!.runs, "the first airing carried the original over").toBe(first.runs);
  expect(faces[1]!.runs, "the second carries the REDONE ball's runs, the engine's").toBe(redone.runs);
  expect(faces[1]!.chips.map((c) => c.text), "and its chips: the over's six balls, the last the redone one").toEqual(redone.glyphs.map(ballGlyphText));
  expect(faces[1]!.chips.map((c) => c.text), "which are not the first airing's").not.toEqual(faces[0]!.chips.map((c) => c.text));
  o.island.unmount();
}

// --- batter card ----------------------------------------------------------------------------------------------------

/** C5 — the batter card QUEUED → never in the DOM. A wicket's arriving batter's card waits behind the OUT's two beats; the
 *  wicket is undone while the OUT holds. Pair: no undo → the card is drawn exactly once. */
async function c5(host: Host) {
  const { r, o } = await cricketPage(host, false);
  await bowl(o, 1, { out: "bowled" });
  const key1 = batterCardId(lastData());
  await o.idle();
  expect(draws(o, "batter"), "pair: no undo → the first arrival's card exactly once").toEqual({ [key1]: 1 });

  const mark = o.domLog.length;
  const s0 = o.samples;
  const w2 = await bowl(o, 1, { out: "bowled" });
  const key2 = batterCardId(lastData());
  expect(key2, "premise: a second arrival, another card").not.toBe(key1);
  const [out1] = slabIdsAt("cricket", lastData(), w2.seq);
  await o.until("the OUT holds", () => isOnAir(o, out1!, "hold"));
  expect(draws(o, "batter", mark), "queued behind the OUT: not in the DOM").toEqual({});
  await undo(r, w2.event_id);
  await o.settled();
  expect(batterCardId(lastData()), "the undo took the arrival back: the crease is the first wicket's").toBe(key1);
  await o.idle();
  await o.watch(QUIET_MS);
  expect(draws(o, "batter", mark), "queued, then undone: the second batter's card was never in the DOM").toEqual({});
  expectWatched(o, s0, "C5");
  o.island.unmount();
}

/** C6 — the batter card ON AIR → leaves the DOM within one fold. Pair: no undo → drawn for its whole beat. */
async function c6(host: Host) {
  const { r, o } = await cricketPage(host, false);
  await bowl(o, 1, { out: "bowled" });
  const key1 = batterCardId(lastData());
  await o.idle();
  expectFullBeat(o, "batter", key1, BATTER_CARD_MS, "pair: no undo");

  const mark = o.domLog.length;
  const s0 = o.samples;
  const w2 = await bowl(o, 1, { out: "bowled" });
  const key2 = batterCardId(lastData());
  await o.until("the second batter's card holds", () => isOnAir(o, key2, "hold"), RUN_MS);
  expect(o.dom().batter, "premise: the card is in the DOM while it is on air").toEqual([key2]);
  const undoneAt = Date.now();
  await undo(r, w2.event_id);
  await o.settled();
  await o.until("the card has left the DOM", () => o.dom().batter.length === 0, FOLD_MS + 4 * AIR_STEP_MS);
  expectPulled(o, "batter", key2, undoneAt, BATTER_CARD_MS, "the undo");
  await o.idle();
  await o.watch(QUIET_MS);
  expect(draws(o, "batter", mark), "drawn once, and not again").toEqual({ [key2]: 1 });
  expectWatched(o, s0, "C6");
  o.island.unmount();
}

/** C7 — the batter card FINISHED → never back (P17 (c)). Wickets 1 and 2 both aired; wicket 2 undone → the order-3 card does
 *  not return (the crease is order 3 again, whose id the page has seen). Pair: no undo → each exactly once. */
async function c7(host: Host) {
  const { r, o } = await cricketPage(host, false);
  await bowl(o, 1, { out: "bowled" });
  const key1 = batterCardId(lastData());
  await o.idle();
  const w2 = await bowl(o, 1, { out: "bowled" });
  const key2 = batterCardId(lastData());
  await o.idle();
  expect(draws(o, "batter"), "pair: no undo → each arrival's card exactly once").toEqual({ [key1]: 1, [key2]: 1 });

  const mark = o.domLog.length;
  const s0 = o.samples;
  await undo(r, w2.event_id);
  await o.settled();
  expect(batterCardId(lastData()), "the undo lowers the crease to order 3 (so a page that forgot would draw its card again)").toBe(key1);
  await o.watch(QUIET_MS);
  expect(draws(o, "batter", mark), "P17 (c): the order-3 card does not return, nor does the order-4 card").toEqual({});
  expectWatched(o, s0, "C7");
  o.island.unmount();
}

/** C8 — the batter card undone, then REDONE → drawn exactly once more, carrying the REDONE wicket's batter. The redo walks in
 *  a DIFFERENT batter (the second unused one), so the line the card draws differs from the first airing's. */
async function c8(host: Host) {
  const { r, o } = await cricketPage(host, false);
  const w1 = await bowl(o, 1, { out: "bowled" });
  const key = batterCardId(lastData());
  const first = batterAt(lastData(), 3);
  await o.idle();
  expect(draws(o, "batter"), "pair: before the undo the card was drawn once").toEqual({ [key]: 1 });

  const mark = o.domLog.length;
  await undo(r, w1.event_id);
  await o.settled();
  await o.watch(QUIET_MS);
  expect(draws(o, "batter", mark), "undone, not redone: nothing is drawn").toEqual({});
  await bowl(o, 1, { out: "bowled", incoming: "alt" });
  const redone = batterAt(lastData(), 3);
  expect(batterCardId(lastData()), "premise: the redo's arrival is order 3 again (the same card id)").toBe(key);
  expect(surnameOf(redone.name), "premise: the redo walked in a different batter").not.toBe(surnameOf(first.name));
  await o.idle();
  expect(draws(o, "batter"), "undone and redone → drawn exactly once more").toEqual({ [key]: 2 });
  const faces = appearanceFaces<BatterCardFace>(o, "batter", key);
  expect(faces, "two appearances").toHaveLength(2);
  expect(faces[0]!.name.endsWith(surnameOf(first.name)), `the first airing named the first arrival (${faces[0]!.name})`).toBe(true);
  expect(faces[1]!.name.endsWith(surnameOf(redone.name)), `the second names the REDONE wicket's batter (${faces[1]!.name})`).toBe(true);
  expect([faces[1]!.runs, faces[1]!.balls], "with the engine's line for him").toEqual([redone.runs, redone.balls]);
  o.island.unmount();
}

// --- innings card ---------------------------------------------------------------------------------------------------

/** C9 — the innings card QUEUED → never in the DOM. Innings 1's closing ball closes the over and the innings; the closing ball
 *  is undone while the over's card holds, the innings card queued behind it. Also T5b's m1 probe: the page read the break and
 *  the undo's read after it — the wicket's batter's card of the closed innings is not drawn again. Pair: no undo → once. */
async function c9(host: Host) {
  const pair = await cricketPage(host, false, { config: SHORT });
  await shortInnings1(pair.o);
  const pairClosing = await bowl(pair.o, 1);
  const pairKey = inningsKey(lastData());
  expect(lastData().cricketInningsBreak?.seq, "premise: the closing ball opened the break").toBe(pairClosing.seq);
  await pair.o.idle();
  expect(draws(pair.o, "innings"), "pair: no undo → the innings card exactly once").toEqual({ [pairKey]: 1 });
  pair.o.island.unmount();

  const { r, o } = await cricketPage(host, false, { config: SHORT });
  await shortInnings1(o);
  const batterKey = batterCardId(lastData());
  expect(draws(o, "batter"), "premise: the closed innings' wicket card aired once, before the break").toEqual({ [batterKey]: 1 });
  const mark = o.domLog.length;
  const s0 = o.samples;
  const closing = await bowl(o, 1);
  const over2Key = key0(lastClosed(lastData()).seq);
  expect(lastData().cricketInningsBreak?.seq, "premise: the innings card is derived (the break is on the wire)").toBe(closing.seq);
  await o.until("over 2's card holds, the innings card queued behind it", () => isOnAir(o, over2Key, "hold"));
  expect(draws(o, "innings", mark), "queued: not in the DOM").toEqual({});
  await undo(r, closing.event_id);
  await o.settled();
  expect(lastData().cricketInningsBreak ?? null, "the undo reopened innings 1").toBeNull();
  await o.idle();
  await o.watch(QUIET_MS);
  expect(draws(o, "innings", mark), "queued, then undone: never in the DOM").toEqual({});
  expect(draws(o, "batter"), "m1: the break's read and the undo's read did not draw the closed innings' wicket card again").toEqual({ [batterKey]: 1 });
  expectWatched(o, s0, "C9");
  o.island.unmount();
}

/** C10 — the innings card ON AIR → leaves the DOM within one fold. Pair: no undo → drawn for its whole beat. */
async function c10(host: Host) {
  const pair = await cricketPage(host, false, { config: SHORT });
  await shortInnings1(pair.o);
  await bowl(pair.o, 1);
  const pairKey = inningsKey(lastData());
  await pair.o.idle();
  expectFullBeat(pair.o, "innings", pairKey, INNINGS_CARD_MS, "pair: no undo");
  pair.o.island.unmount();

  const { r, o } = await cricketPage(host, false, { config: SHORT });
  await shortInnings1(o);
  const mark = o.domLog.length;
  const s0 = o.samples;
  const closing = await bowl(o, 1);
  const key = inningsKey(lastData());
  await o.until("the innings card holds", () => isOnAir(o, key, "hold"), RUN_MS);
  expect(o.dom().innings, "premise: the card is in the DOM while it is on air").toEqual([key]);
  const undoneAt = Date.now();
  await undo(r, closing.event_id);
  await o.settled();
  await o.until("the card has left the DOM", () => o.dom().innings.length === 0, FOLD_MS + 4 * AIR_STEP_MS);
  expectPulled(o, "innings", key, undoneAt, INNINGS_CARD_MS, "the undo");
  await o.idle();
  await o.watch(QUIET_MS);
  expect(draws(o, "innings", mark), "drawn once, and not again").toEqual({ [key]: 1 });
  expectWatched(o, s0, "C10");
  o.island.unmount();
}

/** C11 — the innings card FINISHED → never back: innings 2's FIRST ball undone brings the break back, and the card does not
 *  return with it. Pair: that ball bowled and not undone → still exactly one. Then, T5's `inningsBreaksAtMount` and T5b's m7:
 *  a page that mounts DURING the break never draws the card, not even across an atomic Correct of the closing ball (R56), and
 *  that Correct puts the replacement's own seq on the wire as the break's `openedSeq`. Pair: a page mounted BEFORE a Correct
 *  that opens the break (R60) draws the card exactly once. */
async function c11(host: Host) {
  const { r, o } = await cricketPage(host, false, { config: SHORT });
  await shortInnings1(o);
  const closing = await bowl(o, 1);
  const key = inningsKey(lastData());
  await o.idle();
  expect(draws(o, "innings"), "premise: the card aired once").toEqual({ [key]: 1 });
  const chase1 = await bowl(o, 1); // innings 2's first ball: the break is over
  expect(lastData().cricketInningsBreak ?? null, "innings 2 is under way: no break").toBeNull();
  await o.watch(QUIET_MS);
  expect(draws(o, "innings"), "pair: no undo → still exactly one").toEqual({ [key]: 1 });

  const mark = o.domLog.length;
  const s0 = o.samples;
  await undo(r, chase1.event_id);
  await o.settled();
  expect(inningsKey(lastData()), "the undo brought the break back, at the same ledger seq").toBe(key);
  await o.watch(QUIET_MS);
  expect(draws(o, "innings", mark), "the card does not come back with it").toEqual({});
  expectWatched(o, s0, "C11");
  o.island.unmount();

  // A page that mounts DURING the break: the break is in its mount snapshot, so a Correct of the closing ball (the same break,
  // re-opened at the same root seq by a new event) draws nothing — and the wire says which event opened it.
  const late = await mountOverlay(r, host);
  expect(inningsKey(lastData()), "the late page's mount snapshot carries the break").toBe(key);
  const fix = await correct(r, closing.event_id, "cricket.ball", { ...closing.payload, runs: { bat: 1 } });
  await late.settled();
  const brk = lastData().cricketInningsBreak;
  expect(brk?.seq, "the corrected break is still keyed at the ORIGINAL ball's seq").toBe(closing.seq);
  expect(brk?.openedSeq, "T5b m7: and the wire names the replacement as the event that opened it").toBe(fix.seq);
  await late.watch(QUIET_MS + INNINGS_CARD_MS);
  expect(draws(late, "innings"), "a late page never draws a break it mounted into, corrected or not").toEqual({});
  expectWatched(late, 0, "C11 late page");
  late.island.unmount();

  // Pair: a page mounted BEFORE a Correct that opens the break draws it once. The innings' twelfth delivery is a wide, so the
  // innings is still open at the mount; the wide corrected to a legal ball closes it.
  const pairRig = await seedRig("cricket", "t20", { persons: CRICKET_PERSONS, config: SHORT });
  await score(pairRig, "core.start");
  for (let i = 0; i < SHORT_BALLS - 1; i++) await ball(pairRig, "dot");
  const wide = await ball(pairRig, "wide");
  const p = await mountOverlay(pairRig, host);
  expect(lastData().cricketInningsBreak ?? null, "pair: the wide left the innings open").toBeNull();
  await correct(pairRig, wide.event_id, "cricket.ball", ballPayload(wide.coords, "dot"));
  await p.settled();
  const opened = inningsKey(lastData());
  expect(opened, "pair: the Correct opened the break, keyed at the wide's seq").toBe(`${wide.seq}:inningsCard`);
  await p.idle();
  await p.watch(QUIET_MS);
  expect(draws(p, "innings"), "pair: a Correct that OPENS the break draws the card exactly once").toEqual({ [opened]: 1 });
  p.island.unmount();
}

/** C12 — the innings card undone, then REDONE → drawn exactly once more, carrying the redone ball's total and target. */
async function c12(host: Host) {
  const { r, o } = await cricketPage(host, false, { config: SHORT });
  await shortInnings1(o);
  const closing = await bowl(o, 1);
  const firstKey = inningsKey(lastData());
  const first = lastData();
  await o.idle();
  expect(draws(o, "innings"), "pair: before the undo the card was drawn once").toEqual({ [firstKey]: 1 });

  const mark = o.domLog.length;
  await undo(r, closing.event_id);
  await o.settled();
  await o.watch(QUIET_MS);
  expect(draws(o, "innings", mark), "undone, not redone: nothing is drawn").toEqual({});
  await bowl(o, 1, "six"); // the redone closing ball
  const second = lastData();
  const secondKey = inningsKey(second);
  expect(secondKey, "premise: the redo opened a NEW break (a new ledger seq: a redo is a new event)").not.toBe(firstKey);
  expect(second.cricketInningsBreak?.target, "premise: the redone ball moved the target").not.toBe(first.cricketInningsBreak?.target);
  await o.idle();
  expect(draws(o, "innings", mark), "undone and redone → drawn exactly once more, under the new break's key").toEqual({ [secondKey]: 1 });
  const [face] = appearanceFaces<InningsCardFace>(o, "innings", secondKey);
  const total = second.cricket?.innings[second.cricketInningsBreak!.inningsIndex];
  expect(face?.score, "the card carries the redone innings' total, the engine's").toBe(`${total?.runs}-${total?.wickets}`);
  expect(face?.target, "and its target").toBe(DICT["overlay.cricket.target"]!.replace("{target}", String(second.cricketInningsBreak!.target)));
  const prior = first.cricket?.innings[first.cricketInningsBreak!.inningsIndex];
  expect(face?.score, "which is not the undone ball's total").not.toBe(`${prior?.runs}-${prior?.wickets}`);
  o.island.unmount();
}

// --- out of order (r7-I3): the two position cards ---------------------------------------------------------------------

/** C13 — the batter card, out of order. Wicket 2's card aired and finished, then only NON-BALL module events, then the
 *  ACTIVITY Void of wicket 2 (`scoring.ts` allows it: no later ball) → the card does not return; the wicket re-recorded → its
 *  card is drawn exactly once more, naming the batter the fold walked in. Pair: the void of the later event instead → neither
 *  card returns. */
async function c13(host: Host) {
  const { r, o } = await cricketPage(host, false);
  const nonBall = () => score(r, "cricket.newball", {});
  await bowl(o, 1, { out: "bowled" });
  const key1 = batterCardId(lastData());
  await o.idle();
  const x1 = await nonBall();
  await o.settled();
  const pairMark = o.domLog.length;
  const s0 = o.samples;
  await undo(r, x1.event_id);
  await o.settled();
  expect(batterCardId(lastData()), "pair: voiding the later event leaves wicket 1's arrival in place").toBe(key1);
  await o.watch(QUIET_MS);
  expect(draws(o, "batter", pairMark), "pair: the void of the later event instead → neither card returns").toEqual({});

  const w2 = await bowl(o, 1, { out: "bowled" });
  const key2 = batterCardId(lastData());
  await o.idle();
  await nonBall();
  await o.settled();
  expect(draws(o, "batter"), "premise: both arrivals' cards aired once, wicket 2's with a non-ball event after it").toEqual({ [key1]: 1, [key2]: 1 });
  const mark = o.domLog.length;
  await undo(r, w2.event_id); // the activity Void: wicket 2 is not the newest entry
  await o.settled();
  expect(batterCardId(lastData()), "the void took wicket 2's arrival back (the crease is order 3 again)").toBe(key1);
  await o.watch(QUIET_MS);
  expect(draws(o, "batter", mark), "the card does not return").toEqual({});
  await bowl(o, 1, { out: "bowled", incoming: "alt" });
  const redone = batterAt(lastData(), 4);
  expect(batterCardId(lastData()), "premise: the re-recorded wicket's arrival is order 4 again").toBe(key2);
  await o.idle();
  expect(draws(o, "batter", mark), "the re-recorded wicket's card: exactly once more").toEqual({ [key2]: 1 });
  const faces = appearanceFaces<BatterCardFace>(o, "batter", key2);
  expect(faces, "wicket 2's card was drawn twice in all").toHaveLength(2);
  expect(faces[1]!.name.endsWith(surnameOf(redone.name)), `it names the folded line's batter (${faces[1]!.name})`).toBe(true);
  expect(surnameOf(batterAt(lastData(), 4).name), "premise: and he is not the batter of the voided wicket").not.toBe(
    faces[0]!.name.slice(faces[0]!.name.indexOf(" ") + 1),
  );
  expect([faces[1]!.runs, faces[1]!.balls], "with the engine's line").toEqual([redone.runs, redone.balls]);
  expectWatched(o, s0, "C13");
  o.island.unmount();
}

/** C14 — the over card, out of order (review-7's sequence). Over 3 closes and airs, a wide follows, then the ACTIVITY Void of
 *  the closing ball → the card does not return; a legal ball re-closes over 3 → its card is drawn exactly once more, carrying
 *  the re-closed over's chips (the wide among them). Pair: the void of the WIDE instead → nothing returns. */
async function c14(host: Host) {
  const { r, o } = await cricketPage(host, false);
  const bowlAndAir = async () => {
    const c = await finishOver(o);
    await o.idle();
    return c;
  };
  await bowlAndAir(); // over 1
  const over1 = lastClosed(lastData());
  await bowlAndAir();
  const over2 = lastClosed(lastData());
  const wide2 = await ball(r, "wide");
  await o.settled();
  const pairMark = o.domLog.length;
  const s0 = o.samples;
  await undo(r, wide2.event_id);
  await o.settled();
  expect(lastClosed(lastData()).seq, "pair: voiding the wide leaves over 2 closed").toBe(over2.seq);
  await o.watch(QUIET_MS);
  expect(draws(o, "over", pairMark), "pair: the void of the later event instead → nothing returns").toEqual({});

  const c3 = await bowlAndAir();
  const over3 = lastClosed(lastData());
  const key3 = key0(over3.seq);
  expect(over3.over, "premise: over 3 closed").toBe(3);
  expect(draws(o, "over"), "premise: overs 1–3 each aired once").toEqual({
    [key0(over1.seq)]: 1,
    [key0(over2.seq)]: 1,
    [key3]: 1,
  });
  const wide3 = await ball(r, "wide");
  await o.settled();
  expect(wide3.seq, "premise: the wide is newer than the closing ball").toBeGreaterThan(c3.seq);
  const mark = o.domLog.length;
  await undo(r, c3.event_id); // out of order: the wide is after it
  await o.settled();
  expect(lastClosed(lastData()).over, "the void of the closing ball: the route's last closed over is over 2").toBe(2);
  await o.watch(QUIET_MS);
  expect(draws(o, "over", mark), "nothing is drawn on the void itself").toEqual({});
  await bowl(o, 1); // a legal ball re-closes over 3, the wide inside it
  const reclosed = lastData().lastClosedOver!;
  expect(reclosed.over, "premise: the legal ball re-closed over 3").toBe(3);
  await o.idle();
  expect(draws(o, "over", mark), "over 3's card exactly once more").toEqual({ [key3]: 1 });
  const faces = appearanceFaces<OverCardFace>(o, "over", key3);
  expect(faces, "over 3's card was drawn twice in all").toHaveLength(2);
  expect(faces[0]!.chips.some((c) => c.kind === "wide"), "the first airing had no wide in it").toBe(false);
  expect(faces[1]!.chips.map((c) => c.text), "the second carries the re-closed over's chips, the engine's").toEqual(reclosed.glyphs.map(ballGlyphText));
  expect(faces[1]!.chips.some((c) => c.kind === "wide"), "the wide is among them").toBe(true);
  expectWatched(o, s0, "C14");
  o.island.unmount();
}

// --- the match tag ----------------------------------------------------------------------------------------------------

/** The match tag's own rule, read off every logged state from `from`: drawn exactly while a position card is. Answers how
 *  many states it read, how many had the tag up, and how many times it ROSE. */
function tagWithCard(o: Overlay, from: number): { states: number; up: number; rises: number } {
  let was = from > 0 ? (o.domLog[from - 1]?.dom.tag ?? false) : false;
  let up = 0;
  let rises = 0;
  const slice = o.domLog.slice(from);
  for (const { at, dom } of slice) {
    const card = dom.over.length > 0 || dom.innings.length > 0;
    expect(dom.tag, `at ${at}: the tag is drawn exactly while a position card is (over ${JSON.stringify(dom.over)}, innings ${JSON.stringify(dom.innings)})`).toBe(card);
    if (dom.tag) up++;
    if (dom.tag && !was) rises++;
    was = dom.tag;
  }
  return { states: slice.length, up, rises };
}

/** C15 — the match tag leaves with a PULLED over card, in the same step. Pair: no undo → it rose with the card and left with it. */
async function c15(host: Host) {
  const { r, o } = await cricketPage(host, false);
  await o.watch(MATCH_TAG_ON_LOAD_MS + 4 * AIR_STEP_MS);
  expect(o.dom().tag, "premise: the page's on-load showing is over — no tag with nothing on air").toBe(false);
  const mark0 = o.domLog.length;
  const s0 = o.samples;
  await finishOver(o);
  await o.idle();
  const pair = tagWithCard(o, mark0);
  expect(pair.up, "pair: the tag was up with the card (the invariant read a tag, not an empty log)").toBeGreaterThan(0);
  expect(pair.rises, "pair: no undo → it rose once, with the card, and left with it").toBe(1);
  expect(o.dom().tag, "pair: and it is down now").toBe(false);

  const mark = o.domLog.length;
  const closing = await finishOver(o);
  const key = key0(lastClosed(lastData()).seq);
  await o.until("the over's card holds", () => isOnAir(o, key, "hold"));
  expect([o.dom().over, o.dom().tag], "premise: the card and the tag are both in the DOM").toEqual([[key], true]);
  await undo(r, closing.event_id);
  await o.settled();
  await o.idle();
  const row = tagWithCard(o, mark);
  expect(row.up, "the tag was up with the pulled card").toBeGreaterThan(0);
  expect(row.rises, "it rose once, with the card, and left with it in the same step (never a step without the card)").toBe(1);
  expect(o.dom().tag, "and it is down").toBe(false);
  await o.watch(QUIET_MS);
  expect(tagWithCard(o, mark).rises, "and it does not come back").toBe(1);
  expectWatched(o, s0, "C15");
  o.island.unmount();
}

/** C16 — the match tag RETURNS once with the REDONE over card. Pair: undone and not redone → it does not return. */
async function c16(host: Host) {
  const { r, o } = await cricketPage(host, false);
  await o.watch(MATCH_TAG_ON_LOAD_MS + 4 * AIR_STEP_MS);
  expect(o.dom().tag, "premise: the on-load showing is over").toBe(false);
  const s0 = o.samples;
  const closing = await finishOver(o);
  const key = key0(lastClosed(lastData()).seq);
  await o.until("the over's card holds", () => isOnAir(o, key, "hold"));
  await undo(r, closing.event_id);
  await o.settled();
  await o.idle();
  const afterUndo = o.domLog.length;
  await o.watch(QUIET_MS);
  expect(tagWithCard(o, afterUndo).rises, "pair: undone and not redone → the tag does not return").toBe(0);
  expect(o.dom().tag, "pair: it stays down").toBe(false);

  const mark = o.domLog.length;
  await bowl(o, 1); // the redo of the closing ball
  expect(key0(lastClosed(lastData()).seq), "premise: the redo closes the same over, so the same card id").toBe(key);
  await o.idle();
  const redo = tagWithCard(o, mark);
  expect(draws(o, "over", mark), "the redone card is drawn once").toEqual({ [key]: 1 });
  expect(redo.up, "the tag was up with it").toBeGreaterThan(0);
  expect(redo.rises, "the tag returned exactly once, with the redone card").toBe(1);
  expectWatched(o, s0, "C16");
  o.island.unmount();
}

// --- the strip --------------------------------------------------------------------------------------------------------

/** What the strip draws equals the route's own answer `wire`, and the face it draws FROM is the wire's crease. */
function expectStripIs(o: Overlay, wire: OverlayLiveData, why: string) {
  const crease = wire.cricketLive;
  if (!crease) throw new Error(`rig: the answer at ${wire.lastSeq} states no live innings`);
  expect(frameFor(o.tree()).faces.cricket?.cricketLive, `${why}: the face the strip draws from is the wire's crease`).toEqual(crease);
  const strip = o.dom().strip;
  expect(
    strip.batters.map((b) => [b.runs, b.balls, b.onStrike]),
    `${why}: the batters' runs, balls and who is on strike`,
  ).toEqual(crease.batters.map((b) => [b.runs, b.balls, b.onStrike]));
  const inn = wire.cricket?.innings.at(-1);
  expect(strip.score, `${why}: the plate's score is the open innings'`).toBe(`${inn?.runs}-${inn?.wickets}`);
  const b = crease.bowler;
  expect(strip.figures, `${why}: the bowler's figures`).toBe(b === undefined ? null : `${b.wickets}-${b.runs} (${b.overs})`);
  expect(strip.chips.length, `${why}: one chip a ball of this over`).toBe(crease.thisOver.length);
  expect(strip.chips.map((c) => c.text), `${why}: the over's chips, the engine's glyphs`).toEqual(crease.thisOver.map(ballGlyphText));
  if (crease.needRuns !== null) {
    expect(strip.note, `${why}: the chase's note names the runs needed`).toContain(String(crease.needRuns));
    if (crease.rrr !== null) expect(strip.note, `${why}: and the required rate`).toContain(crease.rrr.toFixed(2));
  } else if (crease.crr !== null) {
    expect(strip.note, `${why}: the run rate`).toContain(crease.crr.toFixed(2));
  }
}
/** The crease numbers the strip and the cards draw from: the ones R40 owes (partnership, rates, need, target, the batters'
 *  fours, sixes and strike rate), off the route's answer. */
const creaseNumbers = (d: OverlayLiveData) => {
  const c = d.cricketLive;
  if (!c) throw new Error(`rig: the answer at ${d.lastSeq} states no live innings`);
  return {
    partnership: c.partnership,
    crr: c.crr,
    rrr: c.rrr,
    needRuns: c.needRuns,
    ballsLeft: c.ballsLeft,
    target: c.target,
    batters: c.batters.map((b) => ({ order: b.order, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes, strikeRate: b.strikeRate, onStrike: b.onStrike })),
    thisOver: c.thisOver,
  };
};
/** Undo and redo one ball: the strip after the undo is the fold WITHOUT it, after the redo the fold WITH the redone ball. */
async function stripCycle(o: Overlay, r: Rig, why: string, played: Ball, redone: Ball) {
  const without = lastData();
  const stripWithout = o.dom().strip;
  const wrote = await ball(r, played);
  await o.settled();
  const withBall = lastData();
  expect(creaseNumbers(withBall), `${why}: premise: the ball changed what the strip carries`).not.toEqual(creaseNumbers(without));
  expectStripIs(o, withBall, `${why}: with the ball`);
  const withDom = o.dom().strip;

  await undo(r, wrote.event_id);
  await o.settled();
  const after = lastData();
  expect(creaseNumbers(after), `${why}: the wire after the undo is the fold without the ball`).toEqual(creaseNumbers(without));
  expectStripIs(o, after, `${why}: after the undo`);
  expect(withDom, `${why}: premise: the ball changed what the strip draws`).not.toEqual(stripWithout);
  expect(o.dom().strip, `${why}: the strip after the undo reads exactly as it did before the ball`).toEqual(stripWithout);

  await ball(r, redone);
  await o.settled();
  const redoneWire = lastData();
  expect(creaseNumbers(redoneWire), `${why}: premise: the redone ball is not the undone one`).not.toEqual(creaseNumbers(withBall));
  expectStripIs(o, redoneWire, `${why}: after the redo`);
  return { without, withBall, after, redoneWire };
}

/** C17 — the strip, first innings (partnership, crr, the batters' fours, sixes and strike rate, the chips): after the undo it
 *  equals the fold without the ball; after the redo (a SIX, not the FOUR) the fold with it. */
async function c17(host: Host) {
  const { r, o } = await cricketPage(host, false);
  await bowl(o, 2);
  await bowl(o, 1, "single");
  const s0 = o.samples;
  const stripBefore = o.dom().strip;
  const c = await stripCycle(o, r, "first innings", "four", "six");
  expect(o.dom().strip, "the strip equals the fold with the redone ball, and not the undone one's").not.toEqual(stripBefore);
  const [wFour, wSix] = [c.withBall.cricketLive!.batters.map((b) => [b.fours, b.sixes]), c.redoneWire.cricketLive!.batters.map((b) => [b.fours, b.sixes])];
  expect(wFour, "premise: the four counted a four").not.toEqual(wSix);
  await o.watch(2 * AIR_STEP_MS);
  expectWatched(o, s0, "C17", 2);
  o.island.unmount();
}

/** C18 — the strip in the chase (rrr, needRuns, target): the innings break's target after an undo and a redo of the closing
 *  ball, then the chase's need and rate after an undo and a redo of a chase ball. */
async function c18(host: Host) {
  const { r, o } = await cricketPage(host, false, { config: SHORT });
  const s0 = o.samples;
  await shortInnings1(o);
  // The innings break: the strip names the target the engine states.
  const closing = await bowl(o, 1);
  const brk = lastData().cricketInningsBreak!;
  expect(brk.target, "premise: the break states a target").toEqual(expect.any(Number));
  const note = () => o.dom().strip.note;
  expect(note(), "the strip's note names the break and the engine's target").toContain(DICT["overlay.cricket.target"]!.replace("{target}", String(brk.target)));
  await undo(r, closing.event_id);
  await o.settled();
  expect(lastData().cricketInningsBreak ?? null, "the undo reopened innings 1").toBeNull();
  expect(note(), "after the undo the strip no longer names a target").not.toContain(DICT["overlay.cricket.target"]!.replace("{target}", String(brk.target)));
  expect(note(), "it is back to the run rate").toContain(lastData().cricketLive!.crr!.toFixed(2));
  await bowl(o, 1, "six"); // the redone closing ball
  const brk2 = lastData().cricketInningsBreak!;
  expect(brk2.target, "premise: the redone ball moved the target").not.toBe(brk.target);
  expect(note(), "after the redo: the redone innings' target, the engine's").toContain(DICT["overlay.cricket.target"]!.replace("{target}", String(brk2.target)));

  // The chase.
  await bowl(o, 1, "single");
  expect(lastData().cricketLive?.target, "premise: the chase states its target").toBe(brk2.target);
  expect(lastData().cricketLive?.needRuns, "premise: and the runs needed").toEqual(expect.any(Number));
  expectStripIs(o, lastData(), "chase, before the cycle");
  const c = await stripCycle(o, r, "chase", "four", "six");
  expect(c.withBall.cricketLive!.needRuns, "need falls with the boundary").toBeLessThan(c.without.cricketLive!.needRuns!);
  expect(c.redoneWire.cricketLive!.needRuns, "and falls further with the redone six").toBeLessThan(c.withBall.cricketLive!.needRuns!);
  expect(c.redoneWire.cricketLive!.rrr, "premise: the required rate is stated").toEqual(expect.any(Number));
  await o.watch(2 * AIR_STEP_MS);
  expectWatched(o, s0, "C18", 2);
  o.island.unmount();
}

// --- the fallback -----------------------------------------------------------------------------------------------------

/** C19 — a card stays drawn across a cricket FALLBACK (round 12, r9-I1). The batter's card is on air; one read's scorecard
 *  throws (L6's fault: the answer says `fellBack: ["cricket"]` and carries no crease) → the card stays in the DOM with the same
 *  line until its natural out. Pair: the wicket undone on a KNOWN read → it leaves within one fold. */
async function c19(host: Host) {
  const { r, o } = await cricketPage(host, false);
  const s0 = o.samples;
  await bowl(o, 1, { out: "bowled" });
  const key = batterCardId(lastData());
  const arrival = batterAt(lastData(), 3);
  await o.until("the batter's card holds", () => isOnAir(o, key, "hold"), RUN_MS);
  const before = appearanceFaces<BatterCardFace>(o, "batter", key)[0]!;
  expect(before.name.endsWith(surnameOf(arrival.name)), "premise: the card draws the arriving batter").toBe(true);

  // The read that falls back is a NON-ball event, so no later (known) read can move the batter's line: the card's line staying
  // put is the fallback's doing alone.
  F.scorecard = true;
  const faultAt = Date.now();
  await score(r, "cricket.newball", {});
  await o.settled();
  expect(F.fired, "the scorecard fault was reached").toEqual(["scorecard"]);
  const faulted = lastData();
  expect(faulted.fellBack, "the faulted answer says the cricket source fell back").toEqual(["cricket"]);
  expect(faulted.cricketLive ?? null, "and carries no crease").toBeNull();
  expect(frameFor(o.tree()).live.cricketLive ?? null, "the frame's own `live` has none (a card drawn from it would vanish)").toBeNull();
  // Every frame until the natural out: drawn, the same line.
  let frames = 0;
  while (o.last !== null && o.last.id === key && o.last.phase !== "out") {
    const d = o.dom();
    expect(d.batter, `the card is in the DOM on every frame (${o.last.phase})`).toEqual([key]);
    expect([d.batterFace?.name, d.batterFace?.runs, d.batterFace?.balls], "with the same line").toEqual([before.name, before.runs, before.balls]);
    frames++;
    await vi.advanceTimersByTimeAsync(AIR_STEP_MS);
    await settle();
    o.record();
  }
  expect(frames, "premise: frames were read after the fault (not vacuous)").toBeGreaterThan(BATTER_CARD_HOLD_MS / AIR_STEP_MS / 4);
  await o.idle(); // the fold-out: the card leaves the DOM only when its beat is over
  expectFullBeat(o, "batter", key, BATTER_CARD_MS, "the fallback");
  expect(presence(o, "batter", key).to! - faultAt, "the card outlived the fault: it left at its own natural out").toBeGreaterThan(AIR_STEP_MS);
  await o.idle();
  expect(draws(o, "batter"), "drawn once through the fallback").toEqual({ [key]: 1 });

  // Pair: the next wicket undone on a KNOWN read → the card leaves within one fold.
  const w2 = await bowl(o, 1, { out: "bowled" });
  const key2 = batterCardId(lastData());
  expect(lastData().fellBack, "pair: a known read").toBeUndefined();
  await o.until("the second batter's card holds", () => isOnAir(o, key2, "hold"), RUN_MS);
  const undoneAt = Date.now();
  await undo(r, w2.event_id);
  await o.settled();
  expect(lastData().fellBack, "pair: the undo's read is a known one").toBeUndefined();
  await o.until("the card has left the DOM", () => o.dom().batter.length === 0, FOLD_MS + 4 * AIR_STEP_MS);
  expectPulled(o, "batter", key2, undoneAt, BATTER_CARD_MS, "pair: the undo on a known read");
  expectWatched(o, s0, "C19");
  o.island.unmount();
}

const CRICKET_ROWS: { id: string; name: string; run: (host: Host) => Promise<void> }[] = [
  { id: "C1", name: "the over card QUEUED behind a wicket → never in the DOM when the closing ball is undone (pair: no undo → drawn once)", run: c1 },
  { id: "C2", name: "the over card ON AIR → leaves the DOM within one fold of the undo's read (pair: no undo → its whole beat)", run: c2 },
  { id: "C3", name: "P17 (b) the over card FINISHED → neither over's card is drawn again after the closing ball is undone (pair: no undo → once each)", run: c3 },
  { id: "C4", name: "the over card undone then REDONE → drawn exactly once more, carrying the redone ball's runs and chips", run: c4 },
  { id: "C5", name: "the batter card QUEUED behind the OUT → never in the DOM when the wicket is undone (pair: no undo → drawn once)", run: c5 },
  { id: "C6", name: "the batter card ON AIR → leaves the DOM within one fold of the undo's read (pair: no undo → its whole beat)", run: c6 },
  { id: "C7", name: "P17 (c) the batter card FINISHED → undo of wicket 2 draws neither the order-3 nor the order-4 card (pair: no undo → once each)", run: c7 },
  { id: "C8", name: "the batter card undone then REDONE → drawn exactly once more, naming the redone wicket's batter", run: c8 },
  { id: "C9", name: "the innings card QUEUED behind the over's card → never in the DOM when the closing ball is undone; m1: the closed innings' wicket card is not re-drawn (pair: no undo → once)", run: c9 },
  { id: "C10", name: "the innings card ON AIR → leaves the DOM within one fold of the undo's read (pair: no undo → its whole beat)", run: c10 },
  { id: "C11", name: "the innings card FINISHED → innings 2's first ball undone does not bring it back; a late page never draws it across a Correct, and the wire carries openedSeq (pair: a Correct that opens the break → once)", run: c11 },
  { id: "C12", name: "the innings card undone then REDONE → drawn exactly once more, carrying the redone total and target", run: c12 },
  { id: "C13", name: "out of order (r7-I3): the activity Void of wicket 2 under a later non-ball event → its card does not return, the re-recorded wicket's is drawn once (pair: the later event voided → nothing)", run: c13 },
  { id: "C14", name: "out of order (r7-I3): the closing ball voided under a later wide → the card does not return, the re-closed over's is drawn once with the wide in its chips (pair: the wide voided → nothing)", run: c14 },
  { id: "C15", name: "the match tag leaves with a PULLED over card, in the same step (pair: no undo → it rose with the card and left with it)", run: c15 },
  { id: "C16", name: "the match tag returns once with the REDONE over card (pair: undone and not redone → it does not return)", run: c16 },
  { id: "C17", name: "the strip, first innings: after the undo the fold without the ball, after the redo the fold with it", run: c17 },
  { id: "C18", name: "the strip in the chase: the break's target and the chase's need and rate follow an undo and a redo", run: c18 },
  { id: "C19", name: "a batter's card stays drawn across a cricket fallback, same line, until its natural out (pair: the wicket undone on a known read → it leaves within one fold)", run: c19 },
];

// =====================================================================================================================
// The rows
// =====================================================================================================================
const ROWS: { name: string; run: (host: Host) => Promise<void> }[] = [
  { name: "RP1 the over card undone during its hold: the card goes out and the sponsor never holds (pair: no undo → the card, then the sponsor)", run: rp1 },
  { name: "RP2 an OUT on the over's last ball undone during its hold is pulled; the re-recorded ball's OUT holds once", run: rp2 },
  { name: "RP3 P17 (a): a FOUR out of the window, the wicket undone → the FOUR is back in recent and never holds again (pair: a new FOUR holds once)", run: (h) => p17a(h, "cricket") },
  { name: "RP4 P17 (b): over 2's closing ball undone → over 1's card never holds again; re-bowled → over 2's card holds once more", run: rp4 },
  { name: "RP5 out of order: the closing ball voided under a later wide → over 3's card once more, then the redo's sponsor (pair: the wide voided → nothing)", run: rp5 },
  { name: "RP6 the fold fell back: the OUT keeps its full hold, the recovery holds the missed moment once (pair: an undo on a known read pulls)", run: rp6 },
  { name: "RP7 the window fell back: nothing is pulled and nothing holds twice on recovery (pair: RP2)", run: rp7 },
  { name: "RP8 mount on a fallback: the recovery airs nothing, the next ball's slab holds once (pair: a known mount, the same holds)", run: rp8 },
  { name: "RP9 a stale read changes nothing and the next fresh read does not bring the FOUR back (pair: a fresh read with the FOUR undone retracts)", run: rp9 },
  { name: "RP10 undo and redo inside one rejoin read: the card does not hold again, the redo's sponsor holds once (pair: joined → the card once more, then the sponsor)", run: rp10 },
  { name: "RP11 a sponsor stays visible across a plan fallback (pairs: a real undo pulls; the undo ON the fallback read stays until the recovery read)", run: rp11 },
  { name: "RP12 a cricket cfg that never parses: every read says cricket fell back, the OUT is pulled and re-held, no over card (pair: the cfg parsing → the card)", run: rp12 },
  { name: "RP13 a wicket corrected through the atomic Correct: the OUT keeps its id, hold and place, the text is the replacement's (pair: undo + re-record → pulled, new OUT once)", run: rp13 },
  { name: "RP14 the over's closing ball corrected: neither the card nor the sponsor holds again, one assignment row (pair: undo + re-bowl → the card once more, then the sponsor)", run: rp14 },
  { name: "RP15 mounted between a wide and its Correct to a legal ball (T3 review I1, R60): the over card, then its sponsor, once each, one row (pair: a Correct opening nothing → nothing)", run: rp15 },
  { name: "RP16 a Correct, then an Undo of its replacement (T3 review m3): the OUT is pulled and never holds again; the re-recorded OUT once (pair: its replacement left alone → full hold)", run: rp16 },
  { name: "RP17 carrom (T3 review m2, R60a): a banked board corrected at the same size holds nothing again; corrected again to close the game, only the game_end card holds (GAME 1 WON is the aired board's twin, R58) and the aired board_end row is kept", run: rp17 },
];

describe.skipIf(!HAS_DB)("the overlay's moments under undo, on the real path (R40, R56)", () => {
  it("the sweep is read off the registry and every swept sport has a kit; the empty sets are skipped by name", () => {
    expect(SWEEP.length, "the sweep has sports (zero is a failure)").toBeGreaterThan(0);
    expect([...SWEEP].sort(), "every sport the moment rules cover has a kit — a new one fails here until it has").toEqual(Object.keys(KITS).sort());
    expect([...SKIPPED].sort(), "the sports left out of the sweep, skipped by name (group 3 H5: carrom and generic now run; chess is skipped for its asserted refusal)").toEqual(["boardgame"]);
    expect(Object.keys(MOMENT_RULES.boardgame ?? {}), "the one raising event of the skipped sport: the one that ends or suspends the game").toEqual(["boardgame.result"]);
    expect(SWEEP, "group 3 H5: carrom and generic run in the sweep, chess does not").toEqual(expect.arrayContaining(["carrom", "generic"]));
    expect(SWEEP).not.toContain("boardgame");
    expect(MOMENT_RULES.cricket, "cricket raises").toBeTruthy();
  });

  for (const row of ROWS) {
    for (const host of HOSTS) {
      it(`${host}: ${row.name}`, async () => {
        await row.run(host);
        ran.push(`${host}:${row.name.split(" ")[0]}`);
      }, 600_000);
    }
  }

  for (const row of CRICKET_ROWS) {
    for (const host of HOSTS) {
      it(`${host}: ${row.id} ${row.name}`, async () => {
        await row.run(host);
        ran.push(`${host}:${row.id}`);
      }, 600_000);
    }
  }

  for (const sportKey of SWEEP) {
    const rows: [string, string, (host: Host, sportKey: string) => Promise<void>][] = [
      ["P17a", "P17 (a): the window moves on, the newest undone → the older moment is back and never holds again", p17a],
      ["window", "the window fallback and its recovery: nothing pulled, nothing twice (pair: an undo on a known read pulls)", windowFallback],
      ["mount", "the mount on a fallback: the recovery airs nothing, the next moment holds once (pair: a known mount)", mountFallback],
    ];
    for (const [tag, name, run] of rows) {
      for (const host of HOSTS) {
        it(`${host}: sweep ${sportKey} — ${name}`, async () => {
          await run(host, sportKey);
          ran.push(`${host}:sweep:${sportKey}:${tag}`);
        }, 600_000);
      }
    }
  }

  it("every row ran on both hosts: checked === 2 × (17 + 19 + 3 × the swept sports), counted", () => {
    const expected = HOSTS.length * (ROWS.length + CRICKET_ROWS.length + 3 * SWEEP.length);
    expect(SWEEP.length, "the swept sports, read from the registry").toBeGreaterThan(0);
    expect(ROWS.length, "the named rows").toBe(17);
    expect(CRICKET_ROWS.length, "the cricket-design rows (T6b Step 5)").toBe(19);
    expect(
      CRICKET_ROWS.map((r) => r.id),
      "named C1…C19, in order",
    ).toEqual(Array.from({ length: 19 }, (_, i) => `C${i + 1}`));
    // Anti-vacuity: the design's DOM was read, cards were found in it, and every row asked.
    expect(cricketStats.samples, "DOM states read across the cricket rows").toBeGreaterThan(CRICKET_ROWS.length * HOSTS.length * 40);
    expect(cricketStats.drawsReads, "draw counts taken").toBeGreaterThanOrEqual(CRICKET_ROWS.filter((r) => !["C17", "C18"].includes(r.id)).length * HOSTS.length);
    expect(cricketStats.drawn, "card appearances those counts found (a row that never saw a card proves no absence)").toBeGreaterThan(CRICKET_ROWS.length);
    expect(ran.length, "rows that ran to their end").toBe(expected);
    expect(new Set(ran).size, "each exactly once").toBe(expected);
    expect(sweepStats, "each sweep row ran for every sport on both hosts").toEqual({
      p17a: HOSTS.length * SWEEP.length + HOSTS.length /* RP3 is cricket's P17 (a) */,
      windowFallback: HOSTS.length * SWEEP.length,
      mountFallback: HOSTS.length * SWEEP.length,
    });
  });
});
