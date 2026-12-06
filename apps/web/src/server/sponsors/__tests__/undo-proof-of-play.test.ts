// Per-sport overlay T4 (R40, round 9; Calls, R40, "Proof of play — which"; R53, R60, R60a, R21) — UNDO AND PROOF OF PLAY,
// on the real path end to end.
//
//   the scorer        `scoreEvent` (the console's own door): six legal balls, a wicket, the pad's Undo (`core.void`) and
//                     the atomic Correct (`replaces_event_id`)
//   the WRITING read  the REAL overlay route (`GET /api/v1/public/fixtures/[id]/overlay`), so the door decides: the PHONE
//                     door (`host=phone` + a real phone key, as `load-sponsor-plan.test.ts`'s `phoneRead`) is every row's
//                     FIRST half (R53: the phone is the primary host); the COMPOSITOR door (`?sid&st`, a real composed
//                     session's relay-page token) is its second
//   the page          the stage's own composition (`stageIncoming` over the route's answer) into the REAL
//                     `momentQueueReducer`, dispatched as `use-moment-queue` does, every committed state through the REAL
//                     `sponsorQueueLines` (`seam.test.ts`'s replay): on the phone it proves the card ON AIR; on the
//                     compositor its start/end lines are what the host prints
//   the compositor    those lines, as SC1 converts them, in a `RelayHeartbeat` body to the REAL `heartbeat` usecase
//   proof of play     `sponsor_airings`, read back; the organiser's figures through `sponsorOverview` (server/sponsors/report.ts)
//
// SINCE T4b (R61) THE PHONE WRITES THE AIRING. Every phone half is the compositor half's own flow with the page's lines
// carried through the REAL airing route (`POST /api/v1/public/fixtures/{id}/overlay/airings`, Bearer = the phone's key) into a
// PAIRED LIVE SESSION of the phone's code; it asserts the same rows, the same kept or deleted assignments and the same figures.
// Each phone half then carries its NO-SESSION PAIR: the same lines sent with the key of a code that has no session are refused
// `no_session` (404), nothing is written, and the assignment follows the unaired rule — the outcome every phone half asserted at
// T4, when the phone wrote no airing. Every compositor half is labelled "compositor (dormant path)": kept, because T4 changes
// the airing estimate and the style CHECK that path runs.
//
// EXPECTATIONS ARE DECLARATIONS (TEST-STRATEGY rule 2): break kinds and sizes off cricket's `naturalBreaks` (`breakSizeOf`),
// an over is the T20 config's `ballsPerOver` legal balls, a hold is `SPONSOR_HOLD_MS_BY_SIZE[size]`, a moment id is
// `sponsorMomentId`, a rotation pick is this file's OWN P7 oracle over D9's weights, a title claim is the ticked title
// cards in the answer's order at the org's title-row count (R10, m13). Time on screen of a card shown in full is its hold
// PLUS its fold out: the page logs the end line once the card has left `out` (seam.test.ts pins the same).
//
// ONE SPORT, on purpose: cricket is the one registry sport whose single event can open a minor, a major, or no break at all
// (a wide), so it is the only one that can drive every correction row (a)-(d); the undo rows read no sport past the planner.
//
// `ran` pins rows × {phone, compositor} EXACTLY (anti-vacuity: zero checked is a failure).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));
// L8's one-shot planner refusal (load-fell-back.test.ts): the route then answers `fellBack: ["plan"]`, `sponsorPlan: null`,
// and nothing is written. Off unless a row arms it.
const F = vi.hoisted(() => ({ planner: false, fired: [] as string[] }));
vi.mock("@/lib/sponsor-plan", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sponsor-plan")>();
  return {
    ...actual,
    planSponsors: vi.fn((...args: Parameters<typeof actual.planSponsors>) => {
      if (F.planner) {
        F.planner = false;
        F.fired.push("plan");
        throw new actual.SponsorPlanInputError("R40: the planner refused its input");
      }
      return actual.planSponsors(...args);
    }),
  };
});

import { sql, type Tx } from "@/lib/db";
import { breakSizeOf } from "@seazn/engine/sport";
import { cricket } from "@seazn/engine/sports/cricket";
import { OVERLAY_AIRING_BATCH_MAX, RelayAiring, RelayHeartbeat } from "@/server/api-v1/schemas";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { POST as airingsRoute } from "@/app/api/v1/public/fixtures/[id]/overlay/airings/route";
import { SIGNAL_SPONSOR_END, SIGNAL_SPONSOR_START, sponsorQueueLines } from "@/lib/overlay-compositor";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { incomingKey, nextBaselines, readKey, stageIncoming, stageRead, type MomentRead, type StageBaselines } from "@/lib/overlay-incoming";
import { TWO_BEAT_OVER_DESIGN } from "@/components/overlay/__tests__/_two-beat-over-design";
import { SPONSOR_HOLD_MS_BY_SIZE, sponsorMomentId, type SponsorFrequency, type SponsorPlan } from "@/lib/sponsor-plan";
import { SPONSOR_TIER_WEIGHTS, type SponsorTier } from "@/lib/sponsor-tiers";
import { INITIAL, momentQueueReducer, type MomentQueueState, type QueueAction } from "@/components/overlay/moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "@/components/overlay/moment-timing";
import { overlayPollPath, type OverlayLiveData } from "@/components/public-site/live-score-data";
import type { AuthCtx } from "@/server/api-v1/auth";
import { GET as overlayRoute } from "@/app/api/v1/public/fixtures/[id]/overlay/route";
import { FakeIngest, FakeRunner } from "@/server/relay/fakes";
import { setRelayDriversForTest } from "@/server/relay/drivers";
import { insertStreamCode } from "@/server/relay/secret-columns";
import { pairPresentPhone, rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { relayToken } from "@/server/overlay/__tests__/_relay-overlay-rig";
import { override, phoneId } from "@/server/usecases/__tests__/_capture-rig";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putLineup } from "@/server/usecases/fixtures";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { scoreEvent } from "@/server/usecases/scoring";
import { ensureStreamCode } from "@/server/usecases/stream-codes";
import { grantCredits } from "@/server/usecases/stream-credits";
import { createSession, heartbeat, type SessionDeps } from "@/server/usecases/stream-sessions";
import { createStreamTarget } from "@/server/usecases/stream-targets";
import { recordAirings } from "../airings";
import { sponsorOverview } from "../report";
import { overlayTossOf } from "@/lib/overlay-toss";

const HAS_DB = !!process.env.DATABASE_URL;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET", "RELAY_DRIVERS", "RELAY_IMAGE"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const KEK = randomBytes(32).toString("hex");
function baseEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RELAY_KEK = KEK;
  process.env.AUTH_SECRET = "undo-proof-of-play-test-secret";
  // A composed start is refused 503 composed_unavailable while RELAY_IMAGE is unset; the fake runner needs no real image.
  process.env.RELAY_IMAGE = "registry.fly.io/seazn-relay:undo-proof-of-play-test";
}
/** Every composed session this file started, ended in teardown: a live one reserves the database-wide recording pool. */
const sessions: string[] = [];
beforeAll(() => {
  baseEnv();
  // Nothing a local run does may reach a live realtime project (`lib/realtime.ts`).
  vi.stubEnv("REALTIME_PUBLISH", "off");
});
beforeEach(() => {
  baseEnv();
  F.planner = false;
  F.fired.length = 0;
  // Redis at the limiter's seam: every bucket counts, none is spent past its limit (the phone's report is rate-limited).
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
});
afterEach(() => {
  setRelayDriversForTest(null);
  __setRateLimitCounterForTests(null);
});
afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  if (sessions.length > 0) {
    await sql`update fixture_stream_sessions set state = 'completed', ended_at = coalesce(ended_at, now())
              where id in ${sql(sessions)} and state not in ('completed', 'failed')`;
  }
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

// ---------------------------------------------------------------------------------------------------------------------
// What the engine declares.
// ---------------------------------------------------------------------------------------------------------------------
// Resolved in one expression, so the narrowing holds inside a hoisted `async function` (a no-session pair) as well as an `it`.
const NATURAL = (() => {
  const declared = cricket.naturalBreaks;
  if (declared === undefined) throw new Error("cricket declares no natural breaks");
  return declared;
})();
const kindOfSize = (size: "minor" | "major"): string => {
  const kinds = NATURAL.kinds.filter((k) => k.size === size);
  if (kinds.length !== 1) throw new Error(`premise: cricket declares ${kinds.length} ${size} kinds, the rows need exactly one`);
  return kinds[0]!.kind;
};
const MINOR = kindOfSize("minor"); // the over's end
const MAJOR = kindOfSize("major"); // the innings break
/** Law 17.1: an over is `ballsPerOver` LEGAL balls — the T20 config's, never typed. */
const BALLS_PER_OVER: number = cricket.configSchema.parse({ ...(cricket.variants.t20 as object) }).ballsPerOver;
/** The hold of a break card at `kind` (T4, R10 / §6.5: the hold from the break's size). Read where asserted, so a tree
 *  without the table fails at the assertion that needs it, never before the behaviour above it. */
const holdOf = (kind: string): number => SPONSOR_HOLD_MS_BY_SIZE[breakSizeOf(NATURAL, kind)];

// ---------------------------------------------------------------------------------------------------------------------
// The rig: a Pro org with the given ticked sponsors on Busy (every break gets a card), a PUBLIC cricket T20, a started
// fixture with `players` a side (two make one wicket an all-out — the innings break; four make it ordinary), and the host's
// door: a phone key of an active stream code, or a composed session started through the organiser's real path on fake
// drivers and the page's clock.
// ---------------------------------------------------------------------------------------------------------------------
type Host = "phone" | "compositor";
interface SponsorSeed { name: string; tier: SponsorTier }
const PARTNER: SponsorSeed = { name: "Harbourside Building Supplies and Timber Co", tier: "partner" };
const PARTNER_B: SponsorSeed = { name: "Quay Fisheries", tier: "partner" };
const TITLE_1: SponsorSeed = { name: "Ridge Motors", tier: "title" };
const TITLE_2: SponsorSeed = { name: "Cove Insurance", tier: "title" };

const NEVER = 3_600_000;
const ROOMY_STORAGE_MINUTES = 100_000_000;

interface Rig {
  host: Host;
  auth: AuthCtx;
  orgId: string;
  competitionId: string;
  fixtureId: string;
  home: string[];
  away: string[];
  /** Seeded sponsor ids, in seed order. */
  sponsorIds: string[];
  now: () => number;
  /** The host's WRITING read, through the real route. */
  read: () => Promise<OverlayLiveData>;
  /** The host's running session: the compositor's composed one, or the phone's paired live one (absent on a phone with none). */
  sessionId?: string;
  /** The host's carrier of the page's lines: the compositor's Machine beat (the REAL usecase), or the phone's report through the
   *  REAL airing route, asserting every item accepted. Absent on a phone with no session. */
  beat?: (items: RelayAiring[]) => Promise<unknown>;
  /** The phone's report, through the REAL airing route, as answered (one per batch): the no-session pair reads its refusal. */
  post?: (items: RelayAiring[]) => Promise<{ status: number; body: unknown }[]>;
  page: Page;
  mount: StageBaselines | null;
  /** How many of the page's lines the compositor has already carried. */
  sent: number;
}

/** `session`: the phone's door is its key; with a "live" session (the default) the phone is PAIRED to a running one, so the
 *  page's report is accepted; with "none" the key still reads the fixture but no session of its code exists, so the same report
 *  is refused `no_session` (404) — the pair every phone row carries. A compositor row has its own composed session. */
async function rig(host: Host, players: number, seeds: readonly SponsorSeed[], session: "live" | "none" = "live"): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  if (host === "compositor") {
    await override(auth.orgId, "streaming.overlay", true);
    await override(auth.orgId, "streaming.relay", true);
  }
  const suffix = randomUUID().slice(0, 6);
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `Undo Cup ${suffix}`, visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, { name: "T20", sport_key: "cricket", variant_key: "t20", config: {} } as never);
  const members = (label: string) =>
    Array.from({ length: players }, (_, i) => ({
      new_person: { full_name: `${label}${i + 1} ${suffix}`, dob: null, gender: null },
      squad_number: null, default_position_key: null, is_captain: false, roles: [] as string[],
    }));
  await createEntrants(auth, division.id, [
    { kind: "team", display_name: "Harbour XI", seed: 1, members: members("H") },
    { kind: "team", display_name: "Ridge XI", seed: 2, members: members("R") },
  ] as never);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string; away_entrant_id: string };
  const roster = await sql<{ entrant_id: string; person_id: string }[]>`
    select entrant_id, person_id from entrant_members where entrant_id in ${sql([fx.home_entrant_id, fx.away_entrant_id])} order by person_id`;
  const side = (entrantId: string) => roster.filter((r) => r.entrant_id === entrantId).map((r) => r.person_id);
  for (const entrantId of [fx.home_entrant_id, fx.away_entrant_id]) {
    await putLineup(auth, fx.id, entrantId, { slots: side(entrantId).map((person_id) => ({ person_id, slot: "starting" as const, roles: [] as string[] })) } as never);
  }
  await startDivision(auth, division.id);
  const sponsorIds: string[] = [];
  for (const s of seeds) {
    const [row] = await sql<{ id: string }[]>`
      insert into sponsors (org_id, name, url, tier, on_stream)
      values (${auth.orgId}, ${s.name}, ${"https://example.com/" + encodeURIComponent(s.name)}, ${s.tier}, true) returning id`;
    sponsorIds.push(row!.id);
  }
  await sql`insert into sponsor_stream_settings (org_id, enabled, frequency) values (${auth.orgId}, true, ${"busy" satisfies SponsorFrequency})`;
  const home = side(fx.home_entrant_id);
  const away = side(fx.away_entrant_id);
  expect([home.length, away.length], "premise: both lineups are seated").toEqual([players, players]);

  let now = Date.now();
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  let path: string;
  let sessionId: string | undefined;
  let beat: Rig["beat"];
  let post: Rig["post"];
  if (host === "phone") {
    let codeId: string;
    if (session === "none") {
      // A code and its key, and NO session of that code: the page's report has nowhere to land.
      codeId = (await sql.begin(async (tx) => insertStreamCode(tx, {
        orgId: auth.orgId, fixtureId: fx.id, code: Array.from(randomBytes(12), (b) => "0123456789abcdefghjkmnpqrstvwxyz"[b % 32]).join(""),
        tokHash: createHash("sha256").update(randomBytes(16)).digest("hex"), tokEnc: Buffer.from("sealed-in-test"), issuedBy: await rigUser(),
      }))).id;
    } else {
      // The organiser's real mint, the phone paired through the real beat, and a running session of that pairing (raw: only the
      // READS are under test here, never `decide`).
      await ensureStreamCode(auth, fx.id);
      const paired = await pairPresentPhone(fx.id, { phone: phoneId("r40"), at: new Date(now) });
      codeId = paired.codeId;
      const [s] = await sql<{ id: string }[]>`
        insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id,
                                             entitlement_via_override, pairing_id, live_at)
        select f.id, ${auth.orgId}, 'passthrough', 'live', ${await rigTarget(auth.orgId)}, ${await rigUser()}, d.sport_key, d.competition_id,
               f.division_id, true, ${paired.pairingId}, ${new Date(now - 30 * 60_000)}
          from fixtures f join divisions d on d.id = f.division_id where f.id = ${fx.id}
        returning id`;
      sessionId = s!.id;
      sessions.push(sessionId);
    }
    const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: codeId });
    expect(key, "premise: the server can sign a phone key").not.toBeNull();
    path = overlayPollPath(fx.id, undefined, { phoneKey: key! });
    // The page's report queue: batches of at most the route's own cap, Bearer = the page's key, through the REAL route.
    post = async (items) => {
      const answers: { status: number; body: unknown }[] = [];
      for (let from = 0; from < items.length; from += OVERLAY_AIRING_BATCH_MAX) {
        const res = await airingsRoute(
          new Request(`https://test.local/api/v1/public/fixtures/${fx.id}/overlay/airings`, {
            method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key!}` },
            body: JSON.stringify({ items: items.slice(from, from + OVERLAY_AIRING_BATCH_MAX) }),
          }),
          { params: Promise.resolve({ id: fx.id }) },
        );
        answers.push({ status: res.status, body: await res.json() });
      }
      return answers;
    };
    if (session === "live") {
      beat = async (items) => {
        const answers = await post!(items);
        for (const a of answers) expect([a.status, (a.body as { refused?: number }).refused], `the page's report is accepted: ${JSON.stringify(a.body)}`).toEqual([200, 0]);
        return answers;
      };
    }
  } else {
    await grantCredits({ orgId: auth.orgId, delta: 1, createdBy: auth.userId!, note: "R40 undo proof of play", idempotencyKey: randomUUID() });
    const target = await createStreamTarget(auth, auth.orgId, { kind: "youtube", label: "Club", streamKey: `yt-${randomUUID()}` });
    const ingest = new FakeIngest({ clock: () => now, connectAfterMs: NEVER });
    ingest.storage = { totalStorageMinutes: 0, totalStorageMinutesLimit: ROOMY_STORAGE_MINUTES, videoCount: 0 };
    const runner = new FakeRunner();
    const deps: SessionDeps = { drivers: { ingest, runner }, now: () => new Date(now), appUrl: "http://app.test" };
    await ensureStreamCode(auth, fx.id);
    await pairPresentPhone(fx.id, { phone: phoneId("r40"), at: new Date(now) });
    sessionId = (await createSession(auth, fx.id, { mode: "composed", targetId: target.id }, deps)).sessionId;
    sessions.push(sessionId);
    const jobToken = runner.created[0]!.jobToken;
    const sid = sessionId;
    beat = (items) => heartbeat(sid, jobToken, RelayHeartbeat.parse({ state: "playing", airings: items }), deps);
    path = overlayPollPath(fx.id, { sid, st: await relayToken(sid) });
  }
  const read = async (): Promise<OverlayLiveData> => {
    const res = await overlayRoute(new Request(`https://test.local${path}`, { headers: { "x-forwarded-for": ip } }), { params: Promise.resolve({ id: fx.id }) });
    expect(res.status, `premise: the ${host} door answers`).toBe(200);
    return ((await res.json()) as { data: OverlayLiveData }).data;
  };
  return {
    host, auth, orgId: auth.orgId, competitionId: competition.id, fixtureId: fx.id, home, away, sponsorIds, now: () => now, read,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(beat === undefined ? {} : { beat }),
    ...(post === undefined ? {} : { post }),
    page: composedPage(() => now, (ms) => { now += ms; }),
    mount: null,
    sent: 0,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The page (seam.test.ts's replay of `use-moment-queue`): the stage's OWN composition over the route's answer, the REAL
// reducer, every committed state through the REAL `sponsorQueueLines`.
// ---------------------------------------------------------------------------------------------------------------------
const msg = (key: string, vars?: Record<string, string | number>) => (vars ? `${key} ${JSON.stringify(vars)}` : key);
type Staged = { list: readonly OverlayMoment[]; read: MomentRead };
function incomingFor(data: OverlayLiveData, mount: StageBaselines): Staged {
  const read = stageRead(data, "cricket");
  const list = stageIncoming({
    sportKey: "cricket",
    recent: data.recent,
    lastClosedOver: data.lastClosedOver,
    toss: overlayTossOf(data),
    scoringStarted: data.scoringStarted === true,
    sponsorPlan: data.sponsorPlan ?? null,
    momentBaseline: mount.moment,
    sponsorsAtMount: mount.sponsorsAtMount,
    inningsBreaksAtMount: mount.inningsBreaksAtMount,
    closedOverBaseline: mount.closedOver,
    cricketLive: data.cricketLive,
    cricketInningsBreak: data.cricketInningsBreak,
    batterBaseline: mount.batter,
    overCard: TWO_BEAT_OVER_DESIGN.overCard,
    draws: TWO_BEAT_OVER_DESIGN.draws,
    read,
    msg,
    sideShorts: ["HAR", "RID"],
    sideNames: ["Harbour XI", "Ridge XI"],
    showMatchCard: false,
    awaitingDelay: false,
    // Groups 1-2 (G3): a design with no break card and no outcome moment (the two-beat double, cricket), nothing decided.
    breakCards: [],
    outcomeMoments: [],
    decision: { outcome: null, decidedSeq: null, decidedType: null },
    departed: false,
  });
  return { list, read };
}
const mountOf = (mounted: OverlayLiveData): StageBaselines => nextBaselines(null, mounted, stageRead(mounted, "cricket"));

type Page = ReturnType<typeof composedPage>;
function composedPage(clock: () => number, advance: (ms: number) => void) {
  const foldMs = OVERLAY_MOMENT_FOLD_MS;
  const holdMs = OVERLAY_MOMENT_HOLD_MS;
  let state: MomentQueueState = INITIAL;
  let onAir: string | null = null;
  let lastKey: string | null = null;
  const lines: { at: number; line: string }[] = [];
  const dispatch = (a: QueueAction) => { state = momentQueueReducer(state, a); };
  const commit = () => {
    const step = sponsorQueueLines(onAir, { current: state.current, phase: state.phase, cutShort: state.cutShort }, new Date(clock()).toISOString());
    onAir = step.onAir;
    for (const line of step.lines) lines.push({ at: clock(), line });
  };
  return {
    lines,
    get state() { return state; },
    poll({ list: incoming, read }: Staged): boolean {
      const key = `${incomingKey(incoming)}#${readKey(read)}`;
      if (key === lastKey) return false;
      lastKey = key;
      const now = clock();
      dispatch({ type: "sync", live: incoming, read, now, foldMs, holdMs });
      if (incoming.length > 0) {
        dispatch({ type: "enqueue", moments: incoming, now, foldMs, holdMs, breakOrder: TWO_BEAT_OVER_DESIGN.breakOrder });
      }
      commit();
      return true;
    },
    fire(): boolean {
      if (state.deadline === null) return false;
      advance(Math.max(0, state.deadline - clock()));
      dispatch({ type: "tick", now: clock(), foldMs, holdMs });
      commit();
      return true;
    },
  };
}
const currentId = (r: Rig): string | null => (r.page.state.current === null ? null : `${r.page.state.current.seq}:${r.page.state.current.kind}`);
const onAir = (r: Rig, id: string) => currentId(r) === id && r.page.state.phase === "hold";
/** Fire the page's timers until `done` — bounded, and a page with nothing armed before `done` is a failed premise. */
function until(r: Rig, done: () => boolean, what: string): void {
  let steps = 0;
  while (!done()) {
    expect(r.page.fire(), `premise: the page reaches ${what}`).toBe(true);
    expect(++steps, `premise: ${what} within a bounded run`).toBeLessThan(64);
  }
}
/** Run every armed timer out. */
function runOut(r: Rig): void {
  let steps = 0;
  while (r.page.fire()) expect(++steps).toBeLessThan(64);
}
/** One writing read, fed to the page (its mount taken at the first). */
async function readAndPoll(r: Rig): Promise<OverlayLiveData> {
  const d = await r.read();
  r.mount ??= mountOf(d);
  r.page.poll(incomingFor(d, r.mount));
  return d;
}

/** SC1's conversion (spec §3.6.2): the line's name is `kind`, its JSON the rest — parsed by the contract twin. */
function itemOf(line: string): RelayAiring {
  const space = line.indexOf(" ");
  const signal = line.slice(0, space);
  if (signal !== SIGNAL_SPONSOR_START && signal !== SIGNAL_SPONSOR_END) throw new Error(`not a sponsor line: ${line}`);
  return RelayAiring.parse({ kind: signal === SIGNAL_SPONSOR_START ? "start" : "end", ...(JSON.parse(line.slice(space + 1)) as object) });
}
/** The page's sponsor lines this rig has not yet carried. */
function unsent(r: Rig): RelayAiring[] {
  const items = r.page.lines.slice(r.sent).map((l) => itemOf(l.line));
  r.sent = r.page.lines.length;
  return items;
}
/** The host's next carry: every line the page produced since the last one — the compositor's beat, or the phone's report
 *  through the real airing route (a phone with no session has no carrier: its pair reads `expectCarryRefused`). */
async function beatLines(r: Rig): Promise<RelayAiring[]> {
  const items = unsent(r);
  if (items.length > 0) await r.beat!(items);
  return items;
}
/** Items the no-session pairs saw refused, and how many pairs ran (anti-vacuity: the pins below require some, and one per row). */
let refused = 0;
let pairsRun = 0;
/** THE NO-SESSION PAIR: the lines the page produced, sent through the real airing route with the key of a code that has NO
 *  session, are each refused `no_session` (404) and nothing is written. Returns how many items it refused (0 when the page
 *  produced no line, as in a row where the card never started). */
async function expectCarryRefused(r: Rig): Promise<number> {
  expect(r.host, "premise: only the phone has a no-session pair").toBe("phone");
  expect(r.sessionId, "premise: the pair's rig has no session").toBeUndefined();
  pairsRun++;
  const items = unsent(r);
  if (items.length === 0) return 0;
  for (const a of await r.post!(items)) {
    expect([a.status, JSON.stringify(a.body)], "no session: the report is refused").toEqual([404, expect.stringContaining("no_session")]);
  }
  expect(await airingCount(r), "refused: nothing written").toBe(0);
  return items.length;
}
const startsOf = (r: Rig) => r.page.lines.map((l) => itemOf(l.line)).filter((i) => i.kind === "start").map((i) => i.momentId);

// ---------------------------------------------------------------------------------------------------------------------
// Writes — through the console's own door.
// ---------------------------------------------------------------------------------------------------------------------
const tipOf = async (fixtureId: string) =>
  (await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fixtureId}`)[0]!.s;
interface Written { seq: number; event_id: string }
async function write(r: Rig, type: string, payload: unknown): Promise<Written> {
  return scoreEvent(r.auth, r.fixtureId, { expected_seq: await tipOf(r.fixtureId), type, payload } as never);
}
const undo = (r: Rig, target: Written) => write(r, "core.void", { event_id: target.event_id });
/** The atomic Correct, and the shape every accepted one leaves (load-corrected-root.test.ts's `correct`). */
async function correct(r: Rig, target: Written, payload: unknown): Promise<Written> {
  const before = await tipOf(r.fixtureId);
  const out = await scoreEvent(r.auth, r.fixtureId, { expected_seq: before, type: "cricket.ball", payload, replaces_event_id: target.event_id } as never);
  const added = await sql<{ seq: number; type: string; voids_event_id: string | null; replaces_event_id: string | null }[]>`
    select seq, type, voids_event_id, replaces_event_id from score_events where fixture_id = ${r.fixtureId} and seq > ${before} order by seq`;
  expect(added.map((e) => [e.seq, e.type, e.voids_event_id, e.replaces_event_id]), "premise: the Correct is a void then its linked replacement").toEqual([
    [before + 1, "core.void", target.event_id, null], [before + 2, "cricket.ball", null, target.event_id],
  ]);
  return { seq: out.seq, event_id: out.event_id };
}
interface Delivery {
  over: number; ballInOver: number; striker: string; nonStriker: string; bowler: string;
  runs: { bat: number; extras?: { kind: "wide"; runs: number } };
  wicket?: { kind: string; out: string; bowlerCredited: boolean };
}
const delivery = (r: Rig, ballInOver: number, over: Partial<Delivery> = {}): Delivery => ({
  over: 0, ballInOver, striker: r.home[0]!, nonStriker: r.home[1]!, bowler: r.away[0]!, runs: { bat: 0 }, ...over,
});
const ball = (r: Rig, d: Delivery) => write(r, "cricket.ball", d);
/** The striker is bowled — all out on a two-player side. */
const bowled = (r: Rig): NonNullable<Delivery["wicket"]> => ({ kind: "bowled", out: r.home[0]!, bowlerCredited: true });
/** The start (the page mounts on its read), then the first `n` legal balls of over 0 (dots). */
async function begin(r: Rig, n: number): Promise<Written[]> {
  await write(r, "core.start", {});
  await readAndPoll(r);
  const out: Written[] = [];
  for (let b = 1; b <= n; b++) out.push(await ball(r, delivery(r, b)));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reads — the tables, the figures, and this file's own P7 oracle.
// ---------------------------------------------------------------------------------------------------------------------
interface AssignmentRow { moment_id: string; sponsor_id: string | null; position: number | null; source: string }
const assignmentsOf = (r: Rig) => sql<AssignmentRow[]>`
  select moment_id, sponsor_id, position, source from sponsor_assignments where fixture_id = ${r.fixtureId} order by seq, moment_id`;
interface AiringRow { moment_id: string; sponsor_id: string | null; source: string; cut_short: boolean; started_at: Date; ended_at: Date | null }
const airingsOf = (r: Rig) => sql<AiringRow[]>`
  select moment_id, sponsor_id, source, cut_short, started_at, ended_at from sponsor_airings where fixture_id = ${r.fixtureId} order by started_at, moment_id`;
const airingCount = async (r: Rig) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from sponsor_airings where fixture_id = ${r.fixtureId}`)[0]!.n;
/** Rows per moment id (a count map — "never two for one id" is a per-id count, never a total). */
const perId = (rows: readonly { moment_id: string }[]) =>
  rows.reduce<Record<string, number>>((m, x) => ({ ...m, [x.moment_id]: (m[x.moment_id] ?? 0) + 1 }), {});
async function figures(r: Rig, sponsorId: string) {
  const overview = await sponsorOverview(r.auth, r.orgId, { kind: "competition", competitionId: r.competitionId }, new Date(Math.max(r.now(), Date.now()) + 1_000));
  const row = overview.find((o) => o.sponsorId === sponsorId);
  expect(row, "premise: the Overview lists the sponsor").toBeDefined();
  return row!;
}

type Card = NonNullable<SponsorPlan>["cards"][number];
const tickedOf = (plan: SponsorPlan | null | undefined): Card[] => (plan?.cards ?? []).filter((c) => c.onStream === true);
/** P7, the test's OWN oracle: smooth weighted round robin over D9's weights (a tie to the earlier card). */
function p7(plan: SponsorPlan | null | undefined): (position: number) => string {
  const cards = tickedOf(plan);
  const weights = cards.map((c) => SPONSOR_TIER_WEIGHTS[c.tier]);
  const total = weights.reduce((s, w) => s + w, 0);
  expect(total, "premise: the rotation has ticked cards").toBeGreaterThan(0);
  const scores = weights.map(() => 0);
  const cycle: string[] = [];
  for (let step = 0; step < total; step++) {
    let pick = 0;
    for (let k = 0; k < cards.length; k++) {
      scores[k] = scores[k]! + weights[k]!;
      if (scores[k]! > scores[pick]!) pick = k;
    }
    scores[pick] = scores[pick]! - total;
    cycle.push(cards[pick]!.sponsorId);
  }
  return (position) => cycle[position % cycle.length]!;
}
/** The ticked title cards in the answer's order — the title round robin's list (R10, m13). */
const titlesOf = (plan: SponsorPlan | null | undefined) => tickedOf(plan).filter((c) => c.tier === "title").map((c) => c.sponsorId);

// ---------------------------------------------------------------------------------------------------------------------
// The rows. Each row's PHONE half runs first (R53), then its "compositor (dormant path)" half.
// ---------------------------------------------------------------------------------------------------------------------
const ROWS = [
  "queued", "onAir", "finished", "redo", "oneRead", "title", "voidRace", "fallback", "fallbackInverse",
  "correctionA", "correctionB", "correctionC", "correctionD",
] as const;
const HALVES = ["phone", "compositor"] as const;
const ran: string[] = [];
const T = 120_000;

describe.skipIf(!HAS_DB)("R40: undo and proof of play, phone first, on the real path", () => {
  // --- queued → dropped -------------------------------------------------------------------------------------------
  async function queuedNoSession(): Promise<void> {
    const r = await rig("phone", 4, [PARTNER], "none");
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "premise: the break is assigned").toEqual([id]);
    expect(currentId(r), "premise: the card is QUEUED behind the over's card, not on air").not.toBe(id);
    await undo(r, closing);
    await readAndPoll(r);
    runOut(r);
    expect(startsOf(r), "the card never started").toEqual([]);
    expect(await assignmentsOf(r), "dropped").toEqual([]);
    expect(await airingCount(r)).toBe(0);

    const p = await rig("phone", 4, [PARTNER], "none");
    const pClosing = (await begin(p, BALLS_PER_OVER)).at(-1)!;
    await readAndPoll(p);
    await readAndPoll(p);
    expect((await assignmentsOf(p)).map((a) => a.moment_id), "pair: no undo → the row stays").toEqual([sponsorMomentId(pClosing.seq, MINOR)]);
    expect(await airingCount(p)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function queuedRow(host: Host): Promise<void> {
    const r = await rig(host, 4, [PARTNER]);
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "premise: the break is assigned").toEqual([id]);
    expect(currentId(r), "premise: queued, not on air").not.toBe(id);
    await undo(r, closing);
    await readAndPoll(r);
    runOut(r);
    expect(await beatLines(r), "no start line, no end line").toEqual([]);
    expect(await assignmentsOf(r), "dropped").toEqual([]);
    expect(await airingsOf(r)).toEqual([]);

    const p = await rig(host, 4, [PARTNER]);
    const pClosing = (await begin(p, BALLS_PER_OVER)).at(-1)!;
    await readAndPoll(p);
    await readAndPoll(p);
    expect((await assignmentsOf(p)).map((a) => a.moment_id), "pair: no undo → the row stays").toEqual([sponsorMomentId(pClosing.seq, MINOR)]);
  }

  it("R40-queued phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await queuedRow("phone");
    await queuedNoSession();
    ran.push("queued:phone");
  }, T);

  it("R40-queued compositor (dormant path): queued, never started, undone → the assignment dropped, the page prints no line, the beat carries nothing, no airing row; pair: no undo → the row stays", async () => {
    await queuedRow("compositor");
    ran.push("queued:compositor");
  }, T);

  // --- on air → pulled ---------------------------------------------------------------------------------------------
  async function onAirNoSession(): Promise<void> {
    const r = await rig("phone", 4, [PARTNER], "none");
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the card's hold");
    await undo(r, closing);
    await readAndPoll(r);
    expect([currentId(r), r.page.state.phase], "the undo's read pulls the card").toEqual([id, "out"]);
    expect(await assignmentsOf(r), "deleted: it never aired as far as the database knows").toEqual([]);
    expect(await airingCount(r)).toBe(0);

    const p = await rig("phone", 4, [PARTNER], "none");
    const pClosing = (await begin(p, BALLS_PER_OVER)).at(-1)!;
    const pId = sponsorMomentId(pClosing.seq, MINOR);
    await readAndPoll(p);
    until(p, () => onAir(p, pId), "the card's hold");
    await readAndPoll(p);
    expect(onAir(p, pId), "pair: a read with no undo leaves it on air").toBe(true);
    runOut(p);
    expect((await assignmentsOf(p)).map((a) => a.moment_id), "pair: the assignment stays").toEqual([pId]);
    expect(await airingCount(p)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function onAirRow(host: Host): Promise<void> {
    const r = await rig(host, 4, [PARTNER]);
    const sponsor = r.sponsorIds[0]!;
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the card's hold");
    expect((await beatLines(r)).map((i) => [i.kind, i.momentId]), "the start rides the beat").toEqual([["start", id]]);
    expect(await airingsOf(r), "one OPEN airing").toEqual([expect.objectContaining({ moment_id: id, sponsor_id: sponsor, ended_at: null })]);
    await undo(r, closing);
    await readAndPoll(r);
    expect([currentId(r), r.page.state.phase], "the undo's read pulls the card").toEqual([id, "out"]);
    until(r, () => currentId(r) !== id, "the card's fold out");
    const ended = await beatLines(r);
    expect(ended, "the end line says cut short").toEqual([expect.objectContaining({ kind: "end", momentId: id, cutShort: true })]);
    const rows = await airingsOf(r);
    expect(rows, "exactly ONE row, cut short, closed at the end line's at").toEqual([
      expect.objectContaining({ moment_id: id, sponsor_id: sponsor, cut_short: true, ended_at: new Date(ended[0]!.at) }),
    ]);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "KEPT: it aired").toEqual([id]);
    const shown = rows[0]!.ended_at!.getTime() - rows[0]!.started_at.getTime();
    expect(await figures(r, sponsor), "the report: shown once, on screen = ended − started").toMatchObject({ timesShown: 1, onScreenMs: shown });

    const p = await rig(host, 4, [PARTNER]);
    const pClosing = (await begin(p, BALLS_PER_OVER)).at(-1)!;
    const pId = sponsorMomentId(pClosing.seq, MINOR);
    await readAndPoll(p);
    until(p, () => onAir(p, pId), "the card's hold");
    await beatLines(p);
    until(p, () => currentId(p) !== pId, "the card's natural end");
    expect(await beatLines(p), "pair: the end line is not cut short").toEqual([expect.objectContaining({ kind: "end", momentId: pId, cutShort: false })]);
    const pRows = await airingsOf(p);
    expect(pRows, "pair: one row, shown in full").toEqual([expect.objectContaining({ moment_id: pId, cut_short: false })]);
    const pShown = pRows[0]!.ended_at!.getTime() - pRows[0]!.started_at.getTime();
    expect(await figures(p, p.sponsorIds[0]!)).toMatchObject({ timesShown: 1, onScreenMs: pShown });
    // The declared hold, read last (a tree without the table fails here, after the behaviour above).
    expect(shown, "shorter than the hold").toBeLessThan(holdOf(MINOR));
    expect(pShown, "pair: on screen = the hold + its fold out").toBe(holdOf(MINOR) + OVERLAY_MOMENT_FOLD_MS);
  }

  it("R40-onAir phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await onAirRow("phone");
    await onAirNoSession();
    ran.push("onAir:phone");
  }, T);

  it("R40-onAir compositor (dormant path): start ingested, ball undone → the end line says cutShort, ONE row cut_short, ended_at = the end line's at < started_at + the hold, the assignment KEPT, the report counts it once at ended − started; pair: no undo → cut_short false, on screen = the hold + its fold out", async () => {
    await onAirRow("compositor");
    ran.push("onAir:compositor");
  }, T);

  // --- finished → never counted twice ------------------------------------------------------------------------------
  async function finishedNoSession(): Promise<void> {
    const r = await rig("phone", 4, [PARTNER], "none");
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the card's hold");
    until(r, () => currentId(r) !== id, "the card's natural end");
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "pair (before the undo): shown in full, the row stays").toEqual([id]);
    await undo(r, closing);
    await readAndPoll(r);
    await readAndPoll(r);
    expect(await assignmentsOf(r), "deleted as unaired").toEqual([]);
    expect(await airingCount(r), "never counted, let alone twice").toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function finishedRow(host: Host): Promise<void> {
    const r = await rig(host, 4, [PARTNER]);
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the card's hold");
    until(r, () => currentId(r) !== id, "the card's natural end");
    const both = await beatLines(r);
    expect(both.map((i) => [i.kind, i.momentId, i.kind === "end" ? i.cutShort : null]), "premise: a full showing").toEqual([["start", id, null], ["end", id, false]]);
    // Pair: a re-send with no undo (a lost 2xx).
    await r.beat!(both);
    expect(await airingsOf(r), "pair: the re-send is one row").toEqual([expect.objectContaining({ moment_id: id, cut_short: false })]);
    await undo(r, closing);
    await readAndPoll(r);
    await r.beat!(both);
    expect(await airingsOf(r), "after the undo, the re-send is still one row, shown in full").toEqual([expect.objectContaining({ moment_id: id, cut_short: false })]);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "the assignment kept (it aired)").toEqual([id]);
    // Through the beat a thrown conflict only rolls back the savepoint and the beat still answers: the row count alone
    // cannot see the `on conflict` clause (r7-I5), so the writer's own answer is read.
    const scope = { sessionId: r.sessionId!, orgId: r.orgId, fixtureId: r.fixtureId };
    const again = await sql.begin((tx: Tx) => recordAirings(tx, scope, [both[0]!], new Date(r.now())));
    // The airtime PR (#1339) added startsWritten (the phone's start budget): a re-sent start spends none.
    expect(again, "the re-sent start: neither written nor refused").toEqual({ written: 0, refused: 0, why: [], startsWritten: 0 });
    expect(await airingsOf(r)).toHaveLength(1);
  }

  it("R40-finished phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await finishedRow("phone");
    await finishedNoSession();
    ran.push("finished:phone");
  }, T);

  it("R40-finished compositor (dormant path): start and end (not cut short) ingested; the lines re-sent → one row; the ball undone, the lines re-sent again → still one row, cut_short false, the assignment kept; the start re-sent through recordAirings directly answers { written: 0, refused: 0, why: [], startsWritten: 0 }", async () => {
    await finishedRow("compositor");
    ran.push("finished:compositor");
  }, T);

  // --- undo, then redo → one showing per break ---------------------------------------------------------------------
  async function redoNoSession(): Promise<void> {
    const r = await rig("phone", 4, [PARTNER, PARTNER_B], "none");
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const first = await readAndPoll(r);
    const pick = p7(first.sponsorPlan);
    expect(pick(0), "premise: positions 0 and 1 name different sponsors").not.toBe(pick(1));
    expect(await assignmentsOf(r)).toEqual([{ moment_id: sponsorMomentId(closing.seq, MINOR), sponsor_id: pick(0), position: 0, source: "rotation" }]);
    await undo(r, closing);
    await readAndPoll(r);
    expect(await assignmentsOf(r), "premise: the unaired row went").toEqual([]);
    const redo = await ball(r, delivery(r, BALLS_PER_OVER));
    const redoId = sponsorMomentId(redo.seq, MINOR);
    await readAndPoll(r);
    expect(await assignmentsOf(r), "one new assignment: the SAME sponsor at the SAME position").toEqual([
      { moment_id: redoId, sponsor_id: pick(0), position: 0, source: "rotation" },
    ]);
    until(r, () => onAir(r, redoId), "the redo's card");
    runOut(r);
    expect(await airingCount(r)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function redoRow(host: Host): Promise<void> {
    const r = await rig(host, 4, [PARTNER, PARTNER_B]);
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    const first = await readAndPoll(r);
    const pick = p7(first.sponsorPlan);
    expect(pick(0), "premise: positions 0 and 1 name different sponsors").not.toBe(pick(1));
    until(r, () => onAir(r, id), "the card's hold");
    await beatLines(r);
    await undo(r, closing);
    await readAndPoll(r);
    runOut(r);
    await beatLines(r);
    const redo = await ball(r, delivery(r, BALLS_PER_OVER));
    const redoId = sponsorMomentId(redo.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, redoId), "the redo's card");
    runOut(r);
    await beatLines(r);
    expect(await assignmentsOf(r), "the aired row kept at 0; the redo's break the next").toEqual([
      { moment_id: id, sponsor_id: pick(0), position: 0, source: "rotation" },
      { moment_id: redoId, sponsor_id: pick(1), position: 1, source: "rotation" },
    ]);
    const rows = await airingsOf(r);
    expect(perId(rows), "one airing row per break").toEqual({ [id]: 1, [redoId]: 1 });
    expect(rows.length, "rows === showings").toBe(startsOf(r).length);
    expect(rows.find((x) => x.moment_id === redoId), "the redone break airs in full").toMatchObject({ sponsor_id: pick(1), cut_short: false });
  }

  it("R40-redo phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await redoRow("phone");
    await redoNoSession();
    ran.push("redo:phone");
  }, T);

  it("R40-redo compositor (dormant path): the aired undone row keeps its position → the redo's break takes the NEXT sponsor; the redone break airs once; airing rows === showings, one per break", async () => {
    await redoRow("compositor");
    ran.push("redo:compositor");
  }, T);

  // --- aired, then undone and redone in ONE read (P23) ---------------------------------------------------------------
  async function oneReadNoSession(): Promise<void> {
    const r = await rig("phone", 4, [PARTNER], "none");
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    await readAndPoll(r);
    until(r, () => onAir(r, sponsorMomentId(closing.seq, MINOR)), "the card's hold");
    await undo(r, closing);
    const redo = await ball(r, delivery(r, BALLS_PER_OVER));
    await readAndPoll(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "the undone row gone, the redo's own written, in one read").toEqual([sponsorMomentId(redo.seq, MINOR)]);
    expect(await airingCount(r)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function oneReadRow(host: Host): Promise<void> {
    const r = await rig(host, 4, [PARTNER]);
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the card's hold");
    expect((await beatLines(r)).map((i) => i.kind), "premise: the start ingested").toEqual(["start"]);
    await undo(r, closing);
    const redo = await ball(r, delivery(r, BALLS_PER_OVER));
    const redoId = sponsorMomentId(redo.seq, MINOR);
    await readAndPoll(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "the aired row STAYS; the redo has its own").toEqual([id, redoId]);
    runOut(r);
    await beatLines(r);
    expect(perId(await airingsOf(r))[id], "one airing row for the undone break").toBe(1);

    const p = await rig(host, 4, [PARTNER]);
    const pClosing = (await begin(p, BALLS_PER_OVER)).at(-1)!;
    await readAndPoll(p);
    until(p, () => onAir(p, sponsorMomentId(pClosing.seq, MINOR)), "the card's hold");
    await undo(p, pClosing);
    const pRedo = await ball(p, delivery(p, BALLS_PER_OVER));
    await readAndPoll(p);
    expect((await assignmentsOf(p)).map((a) => a.moment_id), "pair: no start ingested → the undone row is gone").toEqual([sponsorMomentId(pRedo.seq, MINOR)]);
  }

  it("R40-oneRead phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await oneReadRow("phone");
    await oneReadNoSession();
    ran.push("oneRead:phone");
  }, T);

  it("R40-oneRead compositor (dormant path): the start ingested, then undone AND re-bowled before the next writing read → the aired assignment STAYS beside the redo's own row, one airing row for the undone break; pair: no start ingested → the undone assignment is gone", async () => {
    await oneReadRow("compositor");
    ran.push("oneRead:compositor");
  }, T);

  // --- the title claim under undo (R10, R21) -----------------------------------------------------------------------
  async function titleNoSession(): Promise<void> {
    const r = await rig("phone", 2, [TITLE_1, TITLE_2], "none");
    await write(r, "core.start", {});
    await readAndPoll(r);
    const wicket = await ball(r, delivery(r, 1, { wicket: bowled(r) }));
    expect(breakSizeOf(NATURAL, MAJOR), "premise: the innings break is a major").toBe("major");
    const first = await readAndPoll(r);
    const titles = titlesOf(first.sponsorPlan);
    expect(titles, "premise: two ticked title cards").toHaveLength(2);
    expect(await assignmentsOf(r), "title card 1, by the title claim").toEqual([
      { moment_id: sponsorMomentId(wicket.seq, MAJOR), sponsor_id: titles[0], position: null, source: "title" },
    ]);
    await undo(r, wicket);
    await readAndPoll(r);
    expect(await assignmentsOf(r), "premise: the unaired claim went").toEqual([]);
    const redo = await ball(r, delivery(r, 1, { wicket: bowled(r) }));
    await readAndPoll(r);
    expect(await assignmentsOf(r), "the cursor stepped back: title card 1 again").toEqual([
      { moment_id: sponsorMomentId(redo.seq, MAJOR), sponsor_id: titles[0], position: null, source: "title" },
    ]);
    expect(await airingCount(r)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function titleRow(host: Host): Promise<void> {
    const r = await rig(host, 2, [TITLE_1, TITLE_2]);
    await write(r, "core.start", {});
    await readAndPoll(r);
    const wicket = await ball(r, delivery(r, 1, { wicket: bowled(r) }));
    const id = sponsorMomentId(wicket.seq, MAJOR);
    const first = await readAndPoll(r);
    const titles = titlesOf(first.sponsorPlan);
    expect(titles, "premise: two ticked title cards").toHaveLength(2);
    until(r, () => onAir(r, id), "title card 1's hold");
    await beatLines(r);
    await undo(r, wicket);
    await readAndPoll(r);
    runOut(r);
    await beatLines(r);
    const redo = await ball(r, delivery(r, 1, { wicket: bowled(r) }));
    await readAndPoll(r);
    expect(await assignmentsOf(r), "the aired claim stays; the redo's major takes the cursor's next").toEqual([
      { moment_id: id, sponsor_id: titles[0], position: null, source: "title" },
      { moment_id: sponsorMomentId(redo.seq, MAJOR), sponsor_id: titles[1], position: null, source: "title" },
    ]);
    expect(await airingsOf(r), "the aired claim's proof of play, sourced from its assignment").toEqual([
      expect.objectContaining({ moment_id: id, sponsor_id: titles[0], source: "title", cut_short: true }),
    ]);
  }

  it("R40-title phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await titleRow("phone");
    await titleNoSession();
    ran.push("title:phone");
  }, T);

  it("R40-title compositor (dormant path): two title cards, the innings break claimed by title card 1 and aired, then undone → the row stays, the redo's major claims title card 2", async () => {
    await titleRow("compositor");
    ran.push("title:compositor");
  }, T);

  // --- the void race, pinned as today's label ----------------------------------------------------------------------
  async function voidRaceNoSession(): Promise<void> {
    const r = await rig("phone", 2, [TITLE_1], "none");
    await write(r, "core.start", {});
    await readAndPoll(r);
    const wicket = await ball(r, delivery(r, 1, { wicket: bowled(r) }));
    const id = sponsorMomentId(wicket.seq, MAJOR);
    await readAndPoll(r);
    expect(await assignmentsOf(r), "premise: the title claim").toEqual([{ moment_id: id, sponsor_id: r.sponsorIds[0], position: null, source: "title" }]);
    until(r, () => onAir(r, id), "the title card's hold");
    await undo(r, wicket);
    await readAndPoll(r);
    expect(await assignmentsOf(r), "deleted").toEqual([]);
    expect(await airingCount(r)).toBe(0);

    const p = await rig("phone", 2, [TITLE_1], "none");
    await write(p, "core.start", {});
    await readAndPoll(p);
    const pWicket = await ball(p, delivery(p, 1, { wicket: bowled(p) }));
    await readAndPoll(p);
    await readAndPoll(p);
    expect(await assignmentsOf(p), "pair: the claim stays").toEqual([
      { moment_id: sponsorMomentId(pWicket.seq, MAJOR), sponsor_id: p.sponsorIds[0], position: null, source: "title" },
    ]);
    refused += await expectCarryRefused(r);
  }
  async function voidRaceRow(host: Host): Promise<void> {
    const r = await rig(host, 2, [TITLE_1]);
    await write(r, "core.start", {});
    await readAndPoll(r);
    const wicket = await ball(r, delivery(r, 1, { wicket: bowled(r) }));
    const id = sponsorMomentId(wicket.seq, MAJOR);
    await readAndPoll(r);
    expect(await assignmentsOf(r), "premise: the title claim").toEqual([{ moment_id: id, sponsor_id: r.sponsorIds[0], position: null, source: "title" }]);
    until(r, () => onAir(r, id), "the title card's hold");
    await undo(r, wicket);
    await readAndPoll(r);
    expect(await assignmentsOf(r), "premise: the undo's read deleted the claim before any beat").toEqual([]);
    runOut(r);
    const carried = await beatLines(r);
    expect(carried.map((i) => [i.kind, i.momentId]), "premise: the late beat carries both lines").toEqual([["start", id], ["end", id]]);
    expect(await airingsOf(r), "the void race: recorded, sourced 'rotation'").toEqual([
      expect.objectContaining({ moment_id: id, sponsor_id: r.sponsorIds[0], source: "rotation", cut_short: true }),
    ]);

    const p = await rig(host, 2, [TITLE_1]);
    await write(p, "core.start", {});
    await readAndPoll(p);
    const pWicket = await ball(p, delivery(p, 1, { wicket: bowled(p) }));
    const pId = sponsorMomentId(pWicket.seq, MAJOR);
    await readAndPoll(p);
    until(p, () => onAir(p, pId), "the title card's hold");
    await beatLines(p);
    await undo(p, pWicket);
    await readAndPoll(p);
    runOut(p);
    await beatLines(p);
    expect(await airingsOf(p), "pair: the start carried first reads the claim's own source").toEqual([
      expect.objectContaining({ moment_id: pId, sponsor_id: p.sponsorIds[0], source: "title", cut_short: true }),
    ]);
    expect((await assignmentsOf(p)).map((a) => a.moment_id), "pair: the claim kept (it aired)").toEqual([pId]);
  }

  it("R40-voidRace phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await voidRaceRow("phone");
    await voidRaceNoSession();
    ran.push("voidRace:phone");
  }, T);

  it("R40-voidRace compositor (dormant path): the undo's read deletes the title claim BEFORE the beat carries its start → one row with the card's sponsor, source 'rotation' (airings.ts rule 3's fallback — today's label, not fixed here), cut_short true; pair: the start carried first → source 'title', the claim kept", async () => {
    await voidRaceRow("compositor");
    ran.push("voidRace:compositor");
  }, T);

  // --- a plan fallback during the airing (r9-I1; round 12) ---------------------------------------------------------
  async function fallbackNoSession(): Promise<void> {
    F.fired.length = 0; // the live leg above armed and fired the planner fault once; this leg arms its own
    const r = await rig("phone", 4, [PARTNER], "none");
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the card's hold");
    F.planner = true;
    const fell = await readAndPoll(r);
    expect(F.fired, "the planner fault was reached").toEqual(["plan"]);
    expect([fell.fellBack, fell.sponsorPlan], "the answer: the plan fell back").toEqual([["plan"], null]);
    expect(onAir(r, id), "the card stays on air across the fallback").toBe(true);
    until(r, () => currentId(r) !== id, "the card's natural end");
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "kept").toEqual([id]);
    expect(await airingCount(r)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function fallbackRow(host: Host): Promise<void> {
    const r = await rig(host, 4, [PARTNER]);
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the card's hold");
    await beatLines(r);
    F.planner = true;
    const fell = await readAndPoll(r);
    expect(F.fired, "the planner fault was reached").toEqual(["plan"]);
    expect([fell.fellBack, fell.sponsorPlan], "the answer: the plan fell back").toEqual([["plan"], null]);
    until(r, () => currentId(r) !== id, "the card's natural end");
    expect(await beatLines(r), "the page's own end line: not cut short").toEqual([expect.objectContaining({ kind: "end", momentId: id, cutShort: false })]);
    const rows = await airingsOf(r);
    expect(rows, "ONE row, shown in full").toEqual([expect.objectContaining({ moment_id: id, cut_short: false })]);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "kept").toEqual([id]);
    const shown = rows[0]!.ended_at!.getTime() - rows[0]!.started_at.getTime();
    expect(await figures(r, r.sponsorIds[0]!)).toMatchObject({ timesShown: 1, onScreenMs: shown });
    expect(shown, "on screen = the hold + its fold out").toBe(holdOf(MINOR) + OVERLAY_MOMENT_FOLD_MS);
  }

  it("R40-fallback phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await fallbackRow("phone");
    await fallbackNoSession();
    ran.push("fallback:phone");
  }, T);

  it("R40-fallback compositor (dormant path): start ingested, one read whose plan falls back, then the hold ends → END cutShort false, ONE row cut_short false, on screen = the hold + its fold out, the assignment kept", async () => {
    await fallbackRow("compositor");
    ran.push("fallback:compositor");
  }, T);

  async function fallbackInverseNoSession(): Promise<void> {
    F.fired.length = 0; // the live leg above armed and fired the planner fault once; this leg arms its own
    const r = await rig("phone", 4, [PARTNER], "none");
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the card's hold");
    F.planner = true;
    await readAndPoll(r);
    expect(F.fired).toEqual(["plan"]);
    expect(onAir(r, id), "premise: the fallback kept it on air").toBe(true);
    await undo(r, closing);
    const known = await readAndPoll(r);
    expect(known.fellBack, "a known plan").toBeUndefined();
    expect([currentId(r), r.page.state.phase], "a real undo still pulls").toEqual([id, "out"]);
    expect(await assignmentsOf(r), "deleted").toEqual([]);
    expect(await airingCount(r)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function fallbackInverseRow(host: Host): Promise<void> {
    const r = await rig(host, 4, [PARTNER]);
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the card's hold");
    await beatLines(r);
    F.planner = true;
    await readAndPoll(r);
    expect(F.fired).toEqual(["plan"]);
    expect(onAir(r, id), "premise: the fallback kept it on air").toBe(true);
    await undo(r, closing);
    expect((await readAndPoll(r)).fellBack, "a known plan").toBeUndefined();
    expect([currentId(r), r.page.state.phase], "a real undo still pulls").toEqual([id, "out"]);
    until(r, () => currentId(r) !== id, "the card's fold out");
    expect(await beatLines(r)).toEqual([expect.objectContaining({ kind: "end", momentId: id, cutShort: true })]);
    const rows = await airingsOf(r);
    expect(rows, "ONE row, cut short").toEqual([expect.objectContaining({ moment_id: id, cut_short: true })]);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "kept (it aired)").toEqual([id]);
    expect(rows[0]!.ended_at!.getTime(), "ended before its hold was out").toBeLessThan(rows[0]!.started_at.getTime() + holdOf(MINOR));
  }

  it("R40-fallbackInverse phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await fallbackInverseRow("phone");
    await fallbackInverseNoSession();
    ran.push("fallbackInverse:phone");
  }, T);

  it("R40-fallbackInverse compositor (dormant path): start ingested, a plan fallback keeps it, then the ball undone on a KNOWN read → END cutShort true, ONE row cut_short true, ended_at < started_at + the hold, the assignment kept (it aired)", async () => {
    await fallbackInverseRow("compositor");
    ran.push("fallbackInverse:compositor");
  }, T);

  // --- a correction opens a break (R60, R60a) ----------------------------------------------------------------------
  async function correctionANoSession(): Promise<void> {
    const r = await rig("phone", 4, [PARTNER], "none");
    await begin(r, BALLS_PER_OVER - 1);
    const wide = await ball(r, delivery(r, BALLS_PER_OVER, { runs: { bat: 0, extras: { kind: "wide", runs: 1 } } }));
    await readAndPoll(r);
    expect(await assignmentsOf(r), "premise: the wide opened no break").toEqual([]);
    await correct(r, wide, delivery(r, BALLS_PER_OVER));
    await readAndPoll(r);
    await readAndPoll(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "ONE row, the original's seq").toEqual([sponsorMomentId(wide.seq, MINOR)]);
    expect(await airingCount(r)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function correctionARow(host: Host): Promise<void> {
    const r = await rig(host, 4, [PARTNER]);
    await begin(r, BALLS_PER_OVER - 1);
    const wide = await ball(r, delivery(r, BALLS_PER_OVER, { runs: { bat: 0, extras: { kind: "wide", runs: 1 } } }));
    await readAndPoll(r);
    expect(await assignmentsOf(r), "premise: the wide opened no break").toEqual([]);
    await correct(r, wide, delivery(r, BALLS_PER_OVER));
    const id = sponsorMomentId(wide.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the new break's card");
    runOut(r);
    await readAndPoll(r);
    runOut(r);
    await beatLines(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id)).toEqual([id]);
    expect(perId(await airingsOf(r)), "aired once").toEqual({ [id]: 1 });
  }

  it("R40-correctionA phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await correctionARow("phone");
    await correctionANoSession();
    ran.push("correctionA:phone");
  }, T);

  it("R40-correctionA compositor (dormant path): a wide corrected so the ball closes the over → ONE assignment row, and its card airs ONCE", async () => {
    await correctionARow("compositor");
    ran.push("correctionA:compositor");
  }, T);

  async function correctionBNoSession(): Promise<void> {
    const r = await rig("phone", 2, [TITLE_1, PARTNER], "none");
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const minorId = sponsorMomentId(closing.seq, MINOR);
    const majorId = sponsorMomentId(closing.seq, MAJOR);
    const first = await readAndPoll(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "premise: the minor assigned").toEqual([minorId]);
    await correct(r, closing, delivery(r, BALLS_PER_OVER, { wicket: bowled(r) }));
    await readAndPoll(r);
    expect(await assignmentsOf(r), "the major's own row, by the title claim").toEqual([
      { moment_id: majorId, sponsor_id: titlesOf(first.sponsorPlan)[0], position: null, source: "title" },
    ]);
    expect(await airingCount(r)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function correctionBRow(host: Host): Promise<void> {
    const r = await rig(host, 2, [TITLE_1, PARTNER]);
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const minorId = sponsorMomentId(closing.seq, MINOR);
    const majorId = sponsorMomentId(closing.seq, MAJOR);
    const first = await readAndPoll(r);
    until(r, () => onAir(r, minorId), "the minor's card");
    runOut(r);
    await beatLines(r);
    await correct(r, closing, delivery(r, BALLS_PER_OVER, { wicket: bowled(r) }));
    await readAndPoll(r);
    until(r, () => onAir(r, majorId), "the major's card");
    runOut(r);
    await beatLines(r);
    const rows = await assignmentsOf(r);
    expect(rows.map((a) => a.moment_id), "two rows at the original's seq").toEqual([majorId, minorId].sort());
    expect(rows.find((a) => a.moment_id === majorId), "the major: the title claim").toEqual({
      moment_id: majorId, sponsor_id: titlesOf(first.sponsorPlan)[0], position: null, source: "title",
    });
    expect(perId(await airingsOf(r)), "one airing row per aired break, never two for one id").toEqual({ [minorId]: 1, [majorId]: 1 });
  }

  it("R40-correctionB phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await correctionBRow("phone");
    await correctionBNoSession();
    ran.push("correctionB:phone");
  }, T);

  it("R40-correctionB compositor (dormant path): minor → MAJOR, the minor aired → the major has its OWN row claimed by the title, the minor's row kept: two rows, one airing row per aired break", async () => {
    await correctionBRow("compositor");
    ran.push("correctionB:compositor");
  }, T);

  async function correctionCNoSession(): Promise<void> {
    const r = await rig("phone", 4, [PARTNER], "none");
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    await correct(r, closing, delivery(r, BALLS_PER_OVER, { runs: { bat: 2 } }));
    await readAndPoll(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "ONE row, frozen").toEqual([id]);
    expect(await airingCount(r)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function correctionCRow(host: Host): Promise<void> {
    const r = await rig(host, 4, [PARTNER]);
    const closing = (await begin(r, BALLS_PER_OVER)).at(-1)!;
    const id = sponsorMomentId(closing.seq, MINOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the card");
    runOut(r);
    await beatLines(r);
    await correct(r, closing, delivery(r, BALLS_PER_OVER, { runs: { bat: 2 } }));
    await readAndPoll(r);
    runOut(r);
    await beatLines(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id)).toEqual([id]);
    expect(startsOf(r), "one start line").toEqual([id]);
    expect(perId(await airingsOf(r))).toEqual({ [id]: 1 });
  }

  it("R40-correctionC phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await correctionCRow("phone");
    await correctionCNoSession();
    ran.push("correctionC:phone");
  }, T);

  it("R40-correctionC compositor (dormant path): minor → the same minor, the minor aired → ONE row under the frozen id, ONE airing row, no second start line", async () => {
    await correctionCRow("compositor");
    ran.push("correctionC:compositor");
  }, T);

  async function correctionDNoSession(): Promise<void> {
    const r = await rig("phone", 2, [PARTNER], "none");
    await begin(r, BALLS_PER_OVER - 1);
    const closing = await ball(r, delivery(r, BALLS_PER_OVER, { wicket: bowled(r) }));
    const id = sponsorMomentId(closing.seq, MAJOR);
    await readAndPoll(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "premise: the major assigned").toEqual([id]);
    await correct(r, closing, delivery(r, BALLS_PER_OVER));
    await readAndPoll(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id), "ONE row, the frozen major's").toEqual([id]);
    expect(await airingCount(r)).toBe(0);
    refused += await expectCarryRefused(r);
  }
  async function correctionDRow(host: Host): Promise<void> {
    const r = await rig(host, 2, [PARTNER]);
    await begin(r, BALLS_PER_OVER - 1);
    const closing = await ball(r, delivery(r, BALLS_PER_OVER, { wicket: bowled(r) }));
    const id = sponsorMomentId(closing.seq, MAJOR);
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the major's card");
    runOut(r);
    await beatLines(r);
    await correct(r, closing, delivery(r, BALLS_PER_OVER));
    await readAndPoll(r);
    runOut(r);
    await beatLines(r);
    expect((await assignmentsOf(r)).map((a) => a.moment_id)).toEqual([id]);
    expect(startsOf(r), "no new start line").toEqual([id]);
    expect(perId(await airingsOf(r)), "no new airing").toEqual({ [id]: 1 });
  }

  it("R40-correctionD phone: the compositor row's flow below, the page's lines carried through the real airing route into a paired live session; pair: with NO session the same lines are refused 404, no row, and the assignment follows the unaired rule", async () => {
    await correctionDRow("phone");
    await correctionDNoSession();
    ran.push("correctionD:phone");
  }, T);

  it("R40-correctionD compositor (dormant path): MAJOR → minor, the major aired → ONE row under the frozen major id, and no new airing", async () => {
    await correctionDRow("compositor");
    ran.push("correctionD:compositor");
  }, T);

  it("the block checked every row × {phone, compositor}, once each (anti-vacuity: zero checked is a failure)", () => {
    const want = ROWS.flatMap((row) => HALVES.map((h) => `${row}:${h}`));
    expect(want).toHaveLength(26);
    expect([...ran].sort()).toEqual([...want].sort());
    // The no-session pairs reached their refusal: lines were produced and every one was refused, not skipped.
    expect(pairsRun, "every row has its no-session pair, and each one ran").toBe(ROWS.length);
    expect(refused, "anti-vacuity: the no-session pairs refused real lines").toBeGreaterThan(0);
  });
});
