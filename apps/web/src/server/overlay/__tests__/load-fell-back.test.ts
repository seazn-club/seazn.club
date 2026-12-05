// Per-sport overlay T3 (R40 rule 4, r9-I2) — every loader MARK SITE, one named row per live site, driven through the REAL
// `loadOverlayLiveData` over a REAL ledger (`appendEvent`), with a ONE-SHOT fault at the site and the same fixture read
// again with no fault as the row's pair.
//
// What each row proves (the row names are the plan's; the mutant table in the T3 plan names its killers by them):
//   L1 the fold threw            L2 the window build threw      L3 the derived replay stopped   L4 the natural breaks stopped
//   L4b (T5 review m2) the breaks stopped at innings 2's close, innings 1's break already listed
//   L5 the cricket cfg did not parse   L6 the cricket scorecard threw   L7 the plan threw   L8 the planner refused
//
// Every row asserts (a) the answer's EXACT `fellBack` set, sorted — so a missing mark, an extra mark, and a duplicate
// each fail — (b) the fields the loader empties at that site, read against the PAIR (a field the pair also lacks would
// prove nothing, so each row first asserts the pair HAS it), and (c) that its fault was REACHED (`fired`), so a row whose
// fault never fired cannot pass on an unfaulted answer. The pair asserts `"fellBack" in answer` is FALSE — anchored on
// the key, never on a value (an omitted key and `fellBack: undefined` are different on the wire).
//
// THE FAULTS are real seams, never a replaced loader:
//   - the fold cache stub throws for the fold's own key (L1);
//   - `buildOverlayRecent` (L2), `deriveCricketScorecard` (L6), `loadFixtureSponsorPlan` (L7) and `planSponsors` (L8) are
//     passthrough mocks of the module that exports them, each throwing once when its flag is armed;
//   - the sport module is wrapped where the loader resolves it (`resolveModule`, the registry), once, for the next fold:
//     L3 makes a state that only the replay's PROBE ever builds (`overlay-probe` envelopes — the fold never applies one)
//     throw from `module.outcome`, so the throw is in a replay-only call at seq k (not the module's `apply`, which
//     `foldFrom` runs first); L4 makes `naturalBreaks.opensAt` throw at seq k (the fold never calls it);
//   - L5 is a REAL cfg: the stored `config_snapshot` of a fixture already scored is edited to one the cricket
//     `configSchema` refuses (`minOversForResult` past the innings) and the fold still folds, because `foldMatch` takes
//     the cfg unparsed (`withSchemaDefaults`: "never stricter than the fold it feeds"). No stub of `safeParse`.
//
// `unstable_cache` is a PASSTHROUGH that never memoises, so every read folds cold (no incremental cache outside the Next
// runtime); L1's stub is the one place it throws. The sponsor planner and every write run for real against Postgres.
//
// Sports: cricket (every site but L3 — the cricket bundle's two catches and `opensAt` are cricket's; the fold, window and
// plan sites are sport-free, so one sport carries them) and badminton (L3 — the probe is a set sport's). Single-sport
// reason for the rest: each row is ONE catch in `load.ts` / `recent.ts`, not a sport rule.
//
// Sequence (TEST-STRATEGY rule 1): the fault, then the SAME fixture with no fault (the one-shot is spent and the
// answer is whole again); L8 also reads a fixture whose rotation is OFF — `sponsorPlan: null` with NO `fellBack` key,
// the one place the "rotation off" null and the "planner refused" null are told apart.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

// ---------------------------------------------------------------------------------------------------------------------
// The one-shot faults. Armed by a row, spent at the site, recorded in `fired`.
// ---------------------------------------------------------------------------------------------------------------------
const F = vi.hoisted(() => ({
  /** L1 — the fold's cache stub rejects once for the next `overlay-fold*` key. */
  fold: false,
  /** L2 — `buildOverlayRecent` throws once. */
  window: false,
  /** L3 / L4 — wrap the NEXT resolve of this sport's module. `seq`: for "probe", the seq of the synthetic envelope the
   *  replay applies to look one point ahead (the event it follows, plus one); for "opensAt", the seq of the event
   *  `opensAt` is asked about. */
  module: null as null | { sportKey: string; kind: "probe" | "opensAt"; seq: number },
  /** L6 — `deriveCricketScorecard` throws once. */
  scorecard: false,
  /** L8 — `planSponsors` throws once. */
  planner: false,
  /** Every fault that was REACHED, in order. */
  fired: [] as string[],
}));

vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => unknown, keyParts?: readonly string[]) =>
    (...args: unknown[]) => {
      if (F.fold && String(keyParts?.[0]).startsWith("overlay-fold")) {
        F.fold = false;
        F.fired.push("L1");
        return Promise.reject(new Error("L1: the fold's cache is down"));
      }
      return fn(...args);
    },
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

// L2 — the window build, passed through untouched except for one throw.
vi.mock("../recent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../recent")>();
  return {
    ...actual,
    buildOverlayRecent: (...args: Parameters<typeof actual.buildOverlayRecent>) => {
      if (F.window) {
        F.window = false;
        F.fired.push("L2");
        throw new Error("L2: the window build failed");
      }
      return actual.buildOverlayRecent(...args);
    },
  };
});

// L3 / L4 — the sport module, wrapped where the loader resolves it (the registry), for ONE fold.
vi.mock("@/server/engine-db/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/engine-db/registry")>();
  return {
    ...actual,
    resolveModule: (sportKey: string, moduleVersion: string) => {
      const real = actual.resolveModule(sportKey, moduleVersion);
      const fault = F.module;
      if (fault === null || fault.sportKey !== sportKey) return real;
      F.module = null;
      if (fault.kind === "probe") {
        // The replay's probe applies a synthetic `overlay-probe` envelope at `seq` for each side and reads the result back.
        // The fold never builds such a state, so a throw on one is a throw in a REPLAY-ONLY call.
        const probed = new WeakSet<object>();
        return {
          ...real,
          apply: (state: never, env: { id: string; seq: number }, opts: never) => {
            const next = (real.apply as (s: never, e: unknown, o: never) => unknown)(state, env, opts);
            if (env.id === "overlay-probe" && env.seq === fault.seq && typeof next === "object" && next !== null) probed.add(next);
            return next;
          },
          outcome: (state: never) => {
            if (typeof state === "object" && state !== null && probed.has(state) && !F.fired.includes("L3")) {
              F.fired.push("L3");
              throw new Error("L3: the replay's probe failed");
            }
            return real.outcome(state);
          },
        } as unknown as typeof real;
      }
      const natural = real.naturalBreaks;
      if (natural === undefined) throw new Error(`premise: ${sportKey} declares natural breaks`);
      return {
        ...real,
        naturalBreaks: {
          ...natural,
          opensAt: (ev: { seq: number }, before: never, after: never) => {
            if (ev.seq === fault.seq && !F.fired.includes("L4")) {
              F.fired.push("L4");
              throw new Error("L4: opensAt failed");
            }
            return (natural.opensAt as (e: unknown, b: never, a: never) => unknown)(ev, before, after);
          },
        },
      } as unknown as typeof real;
    },
  };
});

// L6 — the cricket scorecard.
vi.mock("@seazn/engine/sports/cricket", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@seazn/engine/sports/cricket")>();
  return {
    ...actual,
    deriveCricketScorecard: vi.fn((...args: Parameters<typeof actual.deriveCricketScorecard>) => {
      if (F.scorecard) {
        F.scorecard = false;
        F.fired.push("L6");
        throw new Error("L6: the scorecard failed");
      }
      return actual.deriveCricketScorecard(...args);
    }),
  };
});

// L7 — the loader's sponsor entry (one rejection); L8 — the planner behind it (one `SponsorPlanInputError`).
vi.mock("@/server/sponsors/assign", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/sponsors/assign")>();
  return { ...actual, loadFixtureSponsorPlan: vi.fn(actual.loadFixtureSponsorPlan) };
});
vi.mock("@/lib/sponsor-plan", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sponsor-plan")>();
  return {
    ...actual,
    planSponsors: vi.fn((...args: Parameters<typeof actual.planSponsors>) => {
      if (F.planner) {
        F.planner = false;
        F.fired.push("L8");
        throw new actual.SponsorPlanInputError("L8: the planner refused its input");
      }
      return actual.planSponsors(...args);
    }),
  };
});

import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { deriveCricketScorecard } from "@seazn/engine/sports/cricket";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { planSponsors, sponsorMomentId } from "@/lib/sponsor-plan";
import { appendEvent } from "@/server/engine-db/append-event";
import { loadFixtureSponsorPlan } from "@/server/sponsors/assign";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putLineup } from "@/server/usecases/fixtures";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { loadOverlayLiveData } from "../load";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

// ---------------------------------------------------------------------------------------------------------------------
// The rig: a PUBLIC competition on a pro org (the public door reads `public_fixtures_v`), a started division, ONE fixture,
// a sponsor and the rotation ON (so every pair carries a plan, and a plan that is emptied is visibly emptied).
// ---------------------------------------------------------------------------------------------------------------------
interface Rig {
  orgId: string;
  fixtureId: string;
  homeEntrant: string;
  awayEntrant: string;
  /** Person ids per side (cricket only: the lineups name them). */
  home: string[];
  away: string[];
  tip: number;
}

async function seed(sportKey: "cricket" | "badminton", variantKey: string): Promise<Rig> {
  const mod = builtinModules.find((m) => m.key === sportKey);
  if (!mod) throw new Error(`no builtin module ${sportKey}`);
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 6);
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `Mark Cup ${suffix}`, visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    sport_key: sportKey,
    variant_key: variantKey,
    config: sportKey === "cricket" ? {} : ((mod.variants as Record<string, unknown>)[variantKey] as Record<string, unknown>),
  } as never);
  const members = (label: string) =>
    sportKey !== "cricket"
      ? []
      : Array.from({ length: 2 }, (_, i) => ({
          new_person: { full_name: `${label}${i + 1} ${suffix}`, dob: null, gender: null },
          squad_number: null, default_position_key: null, is_captain: false, roles: [] as string[],
        }));
  const kind = effectiveEntrantModel(mod.entrantModel).defaultKind;
  await createEntrants(auth, division.id, [
    { kind, display_name: "Harbour", seed: 1, members: members("H") },
    { kind, display_name: "Ridge", seed: 2, members: members("R") },
  ] as never);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string; away_entrant_id: string };
  const roster = await sql<{ entrant_id: string; person_id: string }[]>`
    select entrant_id, person_id from entrant_members where entrant_id in ${sql([fx.home_entrant_id, fx.away_entrant_id])} order by person_id`;
  const side = (entrantId: string) => roster.filter((r) => r.entrant_id === entrantId).map((r) => r.person_id);
  if (sportKey === "cricket") {
    for (const entrantId of [fx.home_entrant_id, fx.away_entrant_id]) {
      await putLineup(auth, fx.id, entrantId, { slots: side(entrantId).map((person_id) => ({ person_id, slot: "starting" as const, roles: [] as string[] })) } as never);
    }
  }
  await startDivision(auth, division.id);
  return { orgId: auth.orgId, fixtureId: fx.id, homeEntrant: fx.home_entrant_id, awayEntrant: fx.away_entrant_id, home: side(fx.home_entrant_id), away: side(fx.away_entrant_id), tip: 0 };
}

async function append(r: Rig, type: string, payload: unknown) {
  const res = await appendEvent(r.orgId, r.fixtureId, r.tip, { type, payload });
  r.tip = res.seq;
  return res;
}

/** A sponsor on the stream and the rotation on (Busy), so the plan carries cards and a break card. */
async function rotationOn(r: Rig): Promise<void> {
  await sql`insert into sponsors (org_id, name, url, tier, on_stream) values (${r.orgId}, ${"Acme Physio"}, ${"https://example.com/acme"}, 'partner', true)`;
  await sql`insert into sponsor_stream_settings (org_id, enabled, frequency) values (${r.orgId}, true, 'busy')`;
}

const BALLS_PER_OVER = 6;
/** One dot ball: the home pair bats, the striker alternates by over (they change ends), the away pair bowls by over. */
const ball = (r: Rig, over: number, ballInOver: number) => ({
  over, ballInOver, striker: r.home[over % 2], nonStriker: r.home[(over + 1) % 2], bowler: r.away[over % 2], runs: { bat: 0 },
});

/** Cricket: the toss (home bats), the start, ONE closed over (its sixth ball opens `over_end`) and two balls of the next.
 *  Returns the sixth ball's seq. */
async function cricketLedger(r: Rig): Promise<{ sixth: number }> {
  await append(r, "cricket.toss", { wonBy: r.homeEntrant, elected: "bat" });
  await append(r, "core.start", {});
  let sixth = 0;
  for (let b = 1; b <= BALLS_PER_OVER; b++) sixth = (await append(r, "cricket.ball", ball(r, 0, b))).seq;
  for (let b = 1; b <= 2; b++) await append(r, "cricket.ball", ball(r, 1, b));
  return { sixth };
}

async function cricketRig(): Promise<Rig & { sixth: number }> {
  const r = await seed("cricket", "t20");
  await rotationOn(r);
  const { sixth } = await cricketLedger(r);
  return { ...r, sixth };
}

// ---------------------------------------------------------------------------------------------------------------------
// The assertions every row shares.
// ---------------------------------------------------------------------------------------------------------------------
/** The answer's marks, sorted — the plan's exact-set form. A duplicate survives the sort, so it fails the equality. */
const marks = (a: OverlayLiveData): string[] => [...(a.fellBack ?? [])].sort();
/** The pair: no fault, so NO `fellBack` key (anchored on the key, never on a value). */
function expectWhole(pair: OverlayLiveData, why: string): void {
  expect("fellBack" in pair, `${why}: the unfaulted read carries no fellBack key`).toBe(false);
}
const planIds = (a: OverlayLiveData) => (a.sponsorPlan?.airings ?? []).map((x) => x.momentId);

/** How many rows ran, by name — the block's anti-vacuity count. */
const ran: string[] = [];
const ROWS = ["L1", "L2", "L3", "L4", "L4b", "L5", "L6", "L7", "L8"] as const;

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  F.fold = false;
  F.window = false;
  F.module = null;
  F.scorecard = false;
  F.planner = false;
  F.fired = [];
  vi.mocked(loadFixtureSponsorPlan).mockClear();
  vi.mocked(planSponsors).mockClear();
  vi.mocked(deriveCricketScorecard).mockClear();
  warn = vi.spyOn(log, "warn").mockImplementation(() => undefined as never);
  error = vi.spyOn(log, "error").mockImplementation(() => undefined as never);
});
afterEach(() => {
  warn.mockRestore();
  error.mockRestore();
});

describe.skipIf(!HAS_DB)("per-sport overlay T3 (R40 rule 4): every loader mark site, a one-shot fault each, and its pair", () => {
  it("L1 the fold threw: the fold cache fails for the door's key → exactly [fold]; nothing folded, so no window and no crease band — and no `cricket` or `window` mark either", async () => {
    const r = await cricketRig();
    const whole = await loadOverlayLiveData(r.fixtureId);
    expectWhole(whole, "premise");
    expect(whole.recent?.length, "premise: the whole answer has a window").toBeGreaterThan(0);
    expect(whole.cricketLive, "premise: and a crease band").toBeDefined();

    // Both doors fold under their own key (`overlay-fold-v7`, `overlay-fold-relay-v7`); each is faulted once.
    for (const relay of [false, true]) {
      F.fold = true;
      const down = await loadOverlayLiveData(r.fixtureId, relay ? { relay: true } : {});
      expect(F.fired, `the ${relay ? "relay" : "public"} door's fold key was reached`).toEqual(["L1"]);
      expect(marks(down), `${relay ? "relay" : "public"}: only the fold fell back (nothing was folded to mark the others from)`).toEqual(["fold"]);
      expect(down.recent, "no fold, no window").toEqual([]);
      expect("cricketLive" in down, "no fold, no crease band").toBe(false);
      expect(down.scoringStarted, "no fold, nothing started").toBe(false);
      F.fired = [];
      expectWhole(await loadOverlayLiveData(r.fixtureId, relay ? { relay: true } : {}), `${relay ? "relay" : "public"} pair`);
    }
    ran.push("L1");
  });

  it("L2 the window build threw: buildOverlayRecent throws once → exactly [window], recent is [] and the cricket band (lastClosedOver) is intact", async () => {
    const r = await cricketRig();
    F.window = true;
    const faulted = await loadOverlayLiveData(r.fixtureId);
    const pair = await loadOverlayLiveData(r.fixtureId);
    expect(F.fired, "the window build was reached").toEqual(["L2"]);
    expect(marks(faulted)).toEqual(["window"]);
    expectWhole(pair, "pair");
    expect(pair.recent?.length, "premise: the pair has a window").toBeGreaterThan(0);
    expect(pair.lastClosedOver, "premise: the pair has a closed over").toBeDefined();
    expect(faulted.recent, "the window is emptied").toEqual([]);
    expect(faulted.lastClosedOver, "lastClosedOver is intact: the window failing costs the window only").toEqual(pair.lastClosedOver);
    expect(faulted.cricketLive).toEqual(pair.cricketLive);
    ran.push("L2");
  });

  it("L3 the derived replay stopped: a replay-only call throws at seq k on a badminton fixture → exactly [plan, window]; the annotations from k on are gone, the events are not", async () => {
    const r = await seed("badminton", "short");
    await rotationOn(r);
    await append(r, "core.start", {});
    // Badminton `short`: a game to 11. Eleven unanswered rallies close game 1 — the last one carries `setWon`, the tenth
    // a set point (a `pointState`). Both are the replay's, so a replay that stops before them loses them.
    const rallies: number[] = [];
    for (let i = 0; i < 11; i++) rallies.push((await append(r, "badminton.rally", { wonBy: r.homeEntrant })).seq);
    const k = rallies[8]!; // the ninth rally: the replay stops AFTER it, so the tenth and eleventh are unannotated

    F.module = { sportKey: "badminton", kind: "probe", seq: k + 1 };
    const faulted = await loadOverlayLiveData(r.fixtureId);
    const pair = await loadOverlayLiveData(r.fixtureId);
    expect(F.fired, "the replay's probe was reached (a call only the replay makes)").toEqual(["L3"]);
    expect(marks(faulted), "the replay stopping marks the window AND the breaks").toEqual(["plan", "window"]);
    expectWhole(pair, "pair");

    const annotated = (a: OverlayLiveData, seq: number) => a.recent?.find((e) => e.seq === seq)?.derived;
    const last = rallies.at(-1)!;
    expect(annotated(pair, last)?.setWon, "premise: the pair's closing rally carries its set").toBeDefined();
    expect(annotated(pair, rallies[9]!)?.pointState, "premise: and the one before it, a set point").toBeDefined();
    expect(annotated(faulted, last), "the faulted window lost the closing rally's annotation").toBeUndefined();
    expect(annotated(faulted, rallies[9]!), "and the set point's").toBeUndefined();
    expect(faulted.recent?.map((e) => e.seq), "but not a single event: the window itself is whole").toEqual(pair.recent?.map((e) => e.seq));
    // The plan site: the set-ending break the replay never reached is not planned (and the interval before k still is).
    expect(planIds(pair).filter((id) => id.startsWith(`${last}:`)), "premise: the pair plans the break the closing rally opens").toHaveLength(1);
    expect(planIds(faulted).filter((id) => id.startsWith(`${last}:`)), "the break past the stop is not planned").toEqual([]);
    expect(planIds(faulted).length, "the breaks before it are").toBeGreaterThan(0);

    // Deduped, in `OverlaySource` order (fold, window, cricket, plan): the replay stopping, the window build throwing AND the
    // planner refusing mark `window` and `plan` from TWO sites each, and each is named once.
    F.fired = [];
    F.module = { sportKey: "badminton", kind: "probe", seq: k + 1 };
    F.window = true;
    F.planner = true;
    const compound = await loadOverlayLiveData(r.fixtureId);
    expect([...F.fired].sort(), "all three faults were reached").toEqual(["L2", "L3", "L8"]);
    expect(compound.fellBack, "each source once, in OverlaySource order").toEqual(["window", "plan"]);
    ran.push("L3");
  });

  it("L4 the natural breaks stopped: cricket's naturalBreaks.opensAt throws at the over's sixth ball → exactly [plan]; the window is whole and the over's card is not planned", async () => {
    const r = await cricketRig();
    F.module = { sportKey: "cricket", kind: "opensAt", seq: r.sixth };
    const faulted = await loadOverlayLiveData(r.fixtureId);
    const pair = await loadOverlayLiveData(r.fixtureId);
    expect(F.fired, "opensAt was reached").toEqual(["L4"]);
    expect(marks(faulted), "only the breaks (the plan) are incomplete: the replay itself ran to the end").toEqual(["plan"]);
    expectWhole(pair, "pair");
    const overEnd = sponsorMomentId(r.sixth, "over_end");
    expect(planIds(pair), "premise: the pair plans the over's break").toContain(overEnd);
    expect(planIds(faulted), "the break the sport never reported has no card").not.toContain(overEnd);
    // The window is whole: the same events with the same payloads. The ONE difference is `derived.breaksOpened`, which is
    // the very fact the fault withholds (G2: it is the same `opensAt` call), so it is compared apart.
    const noBreaks = (recent: OverlayLiveData["recent"]) =>
      (recent ?? []).map((e) => {
        if (e.derived === undefined) return e;
        const rest: Record<string, unknown> = { ...e.derived };
        delete rest.breaksOpened;
        const out: Record<string, unknown> = { ...e };
        if (Object.keys(rest).length > 0) out.derived = rest;
        else delete out.derived;
        return out;
      });
    expect(noBreaks(faulted.recent), "the window is whole").toEqual(noBreaks(pair.recent));
    const sixthOf = (d: typeof pair) => d.recent?.find((e) => e.seq === r.sixth);
    expect(sixthOf(pair)?.derived?.breaksOpened?.length, "premise: the pair names the break the over's sixth ball opened").toBeGreaterThan(0);
    expect(sixthOf(faulted)?.derived?.breaksOpened, "the faulted read names none").toBeUndefined();
    expect(faulted.lastClosedOver, "and so is the crease band").toEqual(pair.lastClosedOver);
    ran.push("L4");
  });

  // T5 review m2 (MW9): the loader names an innings break only off a COMPLETE break list. A list cut short still holds
  // the EARLIER innings' break, so without the guard the read would name that stale seq and the stage would swallow the
  // real card as seen. Two innings a side (the `test` variant), each closed by a declaration: the fault is at the second.
  it("L4b the natural breaks stopped AT innings 2's close, with innings 1's break already in the list → exactly [plan] and NO innings break named; pair: the second break, at its seq", async () => {
    const r = await seed("cricket", "test");
    await append(r, "cricket.toss", { wonBy: r.homeEntrant, elected: "bat" });
    await append(r, "core.start", {});
    await append(r, "cricket.ball", ball(r, 0, 1));
    const first = (await append(r, "cricket.innings.declare", {})).seq;
    // Innings 2: the away pair bats, the home pair bowls.
    await append(r, "cricket.ball", { over: 0, ballInOver: 1, striker: r.away[0], nonStriker: r.away[1], bowler: r.home[0], runs: { bat: 0 } });
    const second = (await append(r, "cricket.innings.declare", {})).seq;
    const pair = await loadOverlayLiveData(r.fixtureId);
    expectWhole(pair, "pair");
    expect(pair.cricketInningsBreak?.seq, "pair: innings 2's break, at its declaration's seq").toBe(second);
    expect(pair.cricketInningsBreak?.inningsIndex, "pair: innings 2 is index 1").toBe(1);
    expect(first, "premise: an earlier innings break the cut list still holds").toBeLessThan(second);
    // The cache stub folds on every read (it passes through), so the faulted read follows the pair at the same position.
    F.module = { sportKey: "cricket", kind: "opensAt", seq: second };
    const faulted = await loadOverlayLiveData(r.fixtureId);
    expect(F.fired, "opensAt was reached at innings 2's close").toEqual(["L4"]);
    expect(marks(faulted), "only the break list is incomplete").toEqual(["plan"]);
    expect("cricketInningsBreak" in faulted, "no innings break named off a cut list — never innings 1's stale seq").toBe(false);
    ran.push("L4b");
  });

  it("L5 the cricket cfg did not parse: a stored cfg the cricket configSchema refuses and the fold still folds → exactly [cricket], and the cricket fields are emptied", async () => {
    const r = await cricketRig();
    const pair = await loadOverlayLiveData(r.fixtureId);
    expectWhole(pair, "pair (the cfg as scored)");
    for (const field of ["cricketLive", "cricketToss", "lastClosedOver"] as const) expect(pair[field], `premise: the pair has ${field}`).toBeDefined();
    expect(pair.scoringStarted, "premise: and scoring has started").toBe(true);

    // The fixture's frozen cfg, edited to one the schema refuses: `minOversForResult * ballsPerOver` past `ballsPerInnings`
    // (its last refinement). The fold reads the cfg unparsed, so the ledger still folds.
    const cfg = builtinModules.find((m) => m.key === "cricket")!.configSchema;
    const stored = (await sql<{ config_snapshot: Record<string, unknown> }[]>`select config_snapshot from fixtures where id = ${r.fixtureId}`)[0]!.config_snapshot;
    const refused = { ...stored, minOversForResult: 1000 };
    expect(cfg.safeParse(stored).success, "premise: the cfg as scored parses").toBe(true);
    expect(cfg.safeParse(refused).success, "premise: the edited cfg is one the schema refuses").toBe(false);
    await sql`update fixtures set config_snapshot = ${sql.json(refused as never)} where id = ${r.fixtureId}`;

    vi.mocked(deriveCricketScorecard).mockClear();
    const faulted = await loadOverlayLiveData(r.fixtureId);
    expect(vi.mocked(deriveCricketScorecard), "the scorecard was never reached: the cfg's catch is a different site from L6's").not.toHaveBeenCalled();
    expect(marks(faulted), "only the cricket bundle fell back: the fold itself still folded").toEqual(["cricket"]);
    expect(faulted.lastSeq, "the fold ran to the ledger's tip").toBe(pair.lastSeq);
    expect(faulted.recent, "the window is whole").toEqual(pair.recent);
    for (const field of ["cricketLive", "cricketToss", "lastClosedOver"] as const) expect(field in faulted, `${field} is emptied`).toBe(false);
    expect(faulted.scoringStarted, "scoringStarted is emptied").toBe(false);

    // The cfg put back: the very next read is whole again (the mark follows the cfg, it is not sticky).
    await sql`update fixtures set config_snapshot = ${sql.json(stored as never)} where id = ${r.fixtureId}`;
    expectWhole(await loadOverlayLiveData(r.fixtureId), "the cfg restored");
    ran.push("L5");
  });

  it("L6 the cricket scorecard threw: deriveCricketScorecard throws once → exactly [cricket], and the cricket fields are emptied", async () => {
    const r = await cricketRig();
    F.scorecard = true;
    const faulted = await loadOverlayLiveData(r.fixtureId);
    const pair = await loadOverlayLiveData(r.fixtureId);
    expect(F.fired, "the scorecard was reached").toEqual(["L6"]);
    expect(marks(faulted)).toEqual(["cricket"]);
    expectWhole(pair, "pair");
    for (const field of ["cricketLive", "cricketToss", "lastClosedOver"] as const) {
      expect(pair[field], `premise: the pair has ${field}`).toBeDefined();
      expect(field in faulted, `${field} is emptied`).toBe(false);
    }
    expect(pair.scoringStarted, "premise: the pair has started scoring").toBe(true);
    expect(faulted.scoringStarted, "scoringStarted is emptied").toBe(false);
    expect(faulted.recent, "the window is whole: the scorecard failing costs the crease band only").toEqual(pair.recent);
    ran.push("L6");
  });

  it("L7 the plan threw: loadFixtureSponsorPlan rejects once → exactly [plan] and sponsorPlan is null; the planner behind it was never reached", async () => {
    const r = await cricketRig();
    vi.mocked(loadFixtureSponsorPlan).mockRejectedValueOnce(new Error("L7: the sponsor store is down"));
    const faulted = await loadOverlayLiveData(r.fixtureId);
    expect(vi.mocked(planSponsors), "the throw was the loader's own entry, before the planner").not.toHaveBeenCalled();
    const pair = await loadOverlayLiveData(r.fixtureId);
    expect(marks(faulted)).toEqual(["plan"]);
    expectWhole(pair, "pair");
    expect(pair.sponsorPlan, "premise: the pair is served a plan").not.toBeNull();
    expect(faulted.sponsorPlan, "no plan").toBeNull();
    expect(faulted.recent, "the window is whole").toEqual(pair.recent);
    ran.push("L7");
  });

  it("L8 the planner refused: planSponsors throws a SponsorPlanInputError once → exactly [plan] and sponsorPlan is null; rotation OFF is a null with NO fellBack key", async () => {
    const r = await cricketRig();
    F.planner = true;
    const faulted = await loadOverlayLiveData(r.fixtureId);
    const pair = await loadOverlayLiveData(r.fixtureId);
    expect(F.fired, "the planner was reached").toEqual(["L8"]);
    expect(marks(faulted)).toEqual(["plan"]);
    expect(faulted.sponsorPlan, "no plan").toBeNull();
    expectWhole(pair, "pair");
    expect(pair.sponsorPlan, "premise: the pair is served a plan").not.toBeNull();

    // The second pair: rotation OFF on a fresh fixture. The answer's `sponsorPlan` is null here too — and NO fellBack key,
    // the one place the "rotation is off" null and the "the planner refused" null are told apart.
    const off = await seed("badminton", "short");
    await append(off, "core.start", {});
    await append(off, "badminton.rally", { wonBy: off.homeEntrant });
    const plannerCalls = vi.mocked(planSponsors).mock.calls.length;
    const unplanned = await loadOverlayLiveData(off.fixtureId);
    expect(unplanned.sponsorPlan, "rotation off serves no plan").toBeNull();
    expect(F.planner, "the planner fault was spent before this read").toBe(false);
    expect(vi.mocked(planSponsors).mock.calls.length, "rotation off never asks the planner (so the null is not a refusal)").toBe(plannerCalls);
    expectWhole(unplanned, "rotation off");
    ran.push("L8");
  });

  it("the block ran every named row: 9 of 9, once each (zero checked is a failure)", () => {
    expect(ran).toEqual([...ROWS]);
    expect(ran.length).toBe(9);
  });
});
