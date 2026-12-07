// Per-sport overlay group 3 H9u (R40, R53) - UNDO OF A CARROM BREAK, ITS CARD AND ITS SPONSOR AIRING, proof of play on the real path.
// The cricket file's (`undo-proof-of-play.test.ts`) PHONE half, for carrom's two declared breaks (`board_end` minor, `game_end` major):
//
//   the scorer        `scoreEvent` (the console's own door, `_db-fixture.ts`'s `write`): the toss-less start, the boards, the take back (`core.void`)
//   the WRITING read  the REAL overlay route on the PHONE door (`host=phone` + a real phone key, `load-sponsor-plan.test.ts`'s `phoneRead`)
//   the page          the stage's own composition (`stageIncoming` over the route's answer, with CARROM'S OWN design: its `draws`, `breakCards`,
//                     `breakOrder`) into the REAL `momentQueueReducer`, every committed state through the REAL `sponsorQueueLines`
//   the phone         those lines through the REAL airing route (`POST .../overlay/airings`, Bearer = the phone's key) into a PAIRED LIVE session
//   proof of play     `sponsor_assignments` and `sponsor_airings`, read back
//
// THE COMPOSITOR IS DORMANT (R53, owner ruling): no compositor half is built here; its beat (`heartbeat` -> `recordAirings`) is the cricket
// file's and shares the one writer this file feeds through the airing route. EXPECTATIONS ARE DECLARATIONS: break kinds and sizes off the
// engine's carrom `naturalBreaks` (`breakSizeOf`), a hold is `SPONSOR_HOLD_MS_BY_SIZE[size]`, a moment id is `sponsorMomentId`. The pre-mount
// boards of a game-closing row are baseline (they never air and are not under test); a row reads the assignments of ITS break by id.
//
// `ran` pins the rows EXACTLY (anti-vacuity: zero checked is a failure).
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { sql } from "@/lib/db";
import { breakSizeOf } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { OVERLAY_AIRING_BATCH_MAX, RelayAiring } from "@/server/api-v1/schemas";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { POST as airingsRoute } from "@/app/api/v1/public/fixtures/[id]/overlay/airings/route";
import { SIGNAL_SPONSOR_END, SIGNAL_SPONSOR_START, sponsorQueueLines } from "@/lib/overlay-compositor";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { incomingKey, nextBaselines, readKey, stageIncoming, stageRead, type MomentRead, type StageBaselines } from "@/lib/overlay-incoming";
import { OVERLAY_RECENT_WINDOW } from "@/lib/overlay-recent-types";
import { SPONSOR_HOLD_MS_BY_SIZE, sponsorMomentId, type SponsorFrequency } from "@/lib/sponsor-plan";
import { INITIAL, momentQueueReducer, type MomentQueueState, type QueueAction } from "@/components/overlay/moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "@/components/overlay/moment-timing";
import { overlayPollPath, type OverlayLiveData } from "@/components/public-site/live-score-data";
import { OTHER_CARROM } from "@/components/overlay/designs/other/other-design";
import { overlayTossOf } from "@/lib/overlay-toss";
import { GET as overlayRoute } from "@/app/api/v1/public/fixtures/[id]/overlay/route";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { pairPresentPhone, rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { phoneId } from "@/server/usecases/__tests__/_capture-rig";
import { ensureStreamCode } from "@/server/usecases/stream-codes";
import { seedFixture, write, type Rig as FixtureRig, type Written } from "@/server/overlay/__tests__/_db-fixture";

const HAS_DB = !!process.env.DATABASE_URL;

const sessions: string[] = [];
beforeAll(() => {
  vi.stubEnv("REALTIME_PUBLISH", "off");
  vi.stubEnv("AUTH_SECRET", "undo-proof-of-play-carrom-test-secret");
  // The file OWNS its stream-code key. `ensureStreamCode` seals the code's tok with RELAY_KEK (503 KEK_MISSING without a valid one);
  // a developer's `.env.local` supplies it, CI smoke does not (PR #1367: 11 red). A bare `unset` locally does NOT reproduce CI,
  // because vitest.config reloads `.env.local` for any key not already in the environment: export `RELAY_KEK=` (empty) instead.
  // `afterAll`'s `vi.unstubAllEnvs()` restores the caller's value.
  vi.stubEnv("RELAY_KEK", randomBytes(32).toString("hex"));
});
beforeEach(() => {
  // Redis at the limiter's seam: every bucket counts, none is spent past its limit (the phone's report is rate-limited).
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
});
afterEach(() => {
  __setRateLimitCounterForTests(null);
});
afterAll(async () => {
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
const NATURAL = (() => {
  const declared = builtinModules.find((m) => m.key === "carrom")?.naturalBreaks;
  if (declared === undefined) throw new Error("premise: the engine's carrom declares natural breaks (>= 11.2.0)");
  return declared;
})();
const KINDS = ["board_end", "game_end"] as const;
type Kind = (typeof KINDS)[number];
const holdOf = (kind: Kind): number => SPONSOR_HOLD_MS_BY_SIZE[breakSizeOf(NATURAL, kind)];
/** The card's id: the opener's ROOT seq, kind-agnostic (`lib/overlay-break-card.ts`). */
const cardIdOf = (seq: number): string => `${seq}:breakCard`;

// ---------------------------------------------------------------------------------------------------------------------
// The rig: a Pro org with one ticked partner on Busy (every break gets a card), a PUBLIC carrom division, one started fixture,
// and the phone's door: a phone key of an active stream code PAIRED to a running session of that code.
// ---------------------------------------------------------------------------------------------------------------------
interface Rig {
  f: FixtureRig;
  sponsorId: string;
  now: () => number;
  read: () => Promise<OverlayLiveData>;
  sessionId: string;
  post: (items: RelayAiring[]) => Promise<{ status: number; body: unknown }[]>;
  page: Page;
  mount: StageBaselines | null;
  sent: number;
}

async function rig(): Promise<Rig> {
  const f = await seedFixture("carrom", { variant: "icf", homeNames: ["Hana Okafor"], awayNames: ["Abe Mensah"] });
  const [s] = await sql<{ id: string }[]>`
    insert into sponsors (org_id, name, url, tier, on_stream)
    values (${f.auth.orgId}, ${"Harbourside Building Supplies"}, ${"https://example.com/harbourside"}, ${"partner"}, true) returning id`;
  await sql`insert into sponsor_stream_settings (org_id, enabled, frequency) values (${f.auth.orgId}, true, ${"busy" satisfies SponsorFrequency})`;
  let now = Date.now();
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  // The organiser's real mint, the phone paired through the real beat, and a running session of that pairing (raw: only the READS are under test).
  await ensureStreamCode(f.auth, f.fixtureId);
  const paired = await pairPresentPhone(f.fixtureId, { phone: phoneId("r40c"), at: new Date(now) });
  const [sess] = await sql<{ id: string }[]>`
    insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id,
                                         entitlement_via_override, pairing_id, live_at)
    select f.id, ${f.auth.orgId}, 'passthrough', 'live', ${await rigTarget(f.auth.orgId)}, ${await rigUser()}, d.sport_key, d.competition_id,
           f.division_id, true, ${paired.pairingId}, ${new Date(now - 30 * 60_000)}
      from fixtures f join divisions d on d.id = f.division_id where f.id = ${f.fixtureId}
    returning id`;
  sessions.push(sess!.id);
  const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: paired.codeId });
  expect(key, "premise: the server can sign a phone key").not.toBeNull();
  const path = overlayPollPath(f.fixtureId, undefined, { phoneKey: key! });
  const post: Rig["post"] = async (items) => {
    const answers: { status: number; body: unknown }[] = [];
    for (let from = 0; from < items.length; from += OVERLAY_AIRING_BATCH_MAX) {
      const res = await airingsRoute(
        new Request(`https://test.local/api/v1/public/fixtures/${f.fixtureId}/overlay/airings`, {
          method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key!}` },
          body: JSON.stringify({ items: items.slice(from, from + OVERLAY_AIRING_BATCH_MAX) }),
        }),
        { params: Promise.resolve({ id: f.fixtureId }) },
      );
      answers.push({ status: res.status, body: await res.json() });
    }
    return answers;
  };
  const read = async (): Promise<OverlayLiveData> => {
    const res = await overlayRoute(new Request(`https://test.local${path}`, { headers: { "x-forwarded-for": ip } }), { params: Promise.resolve({ id: f.fixtureId }) });
    expect(res.status, "premise: the phone door answers").toBe(200);
    return ((await res.json()) as { data: OverlayLiveData }).data;
  };
  return { f, sponsorId: s!.id, now: () => now, read, sessionId: sess!.id, post, page: composedPage(() => now, (ms) => { now += ms; }), mount: null, sent: 0 };
}

// ---------------------------------------------------------------------------------------------------------------------
// The page (seam.test.ts's replay of `use-moment-queue`) over CARROM's own design: the REAL reducer, every committed state through the
// REAL `sponsorQueueLines`.
// ---------------------------------------------------------------------------------------------------------------------
const msg = (key: string, vars?: Record<string, string | number>) => (vars ? `${key} ${JSON.stringify(vars)}` : key);
type Staged = { list: readonly OverlayMoment[]; read: MomentRead };
function incomingFor(data: OverlayLiveData, mount: StageBaselines): Staged {
  const read = stageRead(data, "carrom");
  const list = stageIncoming({
    sportKey: "carrom",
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
    overCard: OTHER_CARROM.overCard,
    draws: OTHER_CARROM.draws,
    read,
    msg,
    sideShorts: ["HAN", "ABE"],
    sideNames: ["Harbour", "Ridge"],
    showMatchCard: false,
    awaitingDelay: false,
    breakCards: OTHER_CARROM.breakCards,
    outcomeMoments: OTHER_CARROM.outcomeMoments,
    decision: { outcome: null, decidedSeq: null, decidedType: null },
    departed: false,
  });
  return { list, read };
}
const mountOf = (mounted: OverlayLiveData): StageBaselines => nextBaselines(null, mounted, stageRead(mounted, "carrom"));

type Page = ReturnType<typeof composedPage>;
function composedPage(clock: () => number, advance: (ms: number) => void) {
  const foldMs = OVERLAY_MOMENT_FOLD_MS;
  const holdMs = OVERLAY_MOMENT_HOLD_MS;
  let state: MomentQueueState = INITIAL;
  let onAir: string | null = null;
  let lastKey: string | null = null;
  const lines: { at: number; line: string }[] = [];
  /** Every id that reached `hold`, in order (a card holds once and never again: the ledger id is never forgotten). */
  const held: string[] = [];
  const dispatch = (a: QueueAction) => { state = momentQueueReducer(state, a); };
  let lastHeld: string | null = null;
  const commit = () => {
    const step = sponsorQueueLines(onAir, { current: state.current, phase: state.phase, cutShort: state.cutShort }, new Date(clock()).toISOString());
    onAir = step.onAir;
    for (const line of step.lines) lines.push({ at: clock(), line });
    const id = state.current === null || state.phase !== "hold" ? null : `${state.current.seq}:${state.current.kind}`;
    if (id !== null && id !== lastHeld) held.push(id);
    lastHeld = id;
  };
  return {
    lines,
    held,
    get state() { return state; },
    poll({ list: incoming, read }: Staged): boolean {
      const key = `${incomingKey(incoming)}#${readKey(read)}`;
      if (key === lastKey) return false;
      lastKey = key;
      const now = clock();
      dispatch({ type: "sync", live: incoming, read, now, foldMs, holdMs });
      if (incoming.length > 0) {
        dispatch({ type: "enqueue", moments: incoming, now, foldMs, holdMs, breakOrder: OTHER_CARROM.breakOrder });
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
/** Fire the page's timers until `done` - bounded, and a page with nothing armed before `done` is a failed premise. */
function until(r: Rig, done: () => boolean, what: string): void {
  let steps = 0;
  while (!done()) {
    expect(r.page.fire(), `premise: the page reaches ${what}`).toBe(true);
    expect(++steps, `premise: ${what} within a bounded run`).toBeLessThan(96);
  }
}
/** Run every armed timer out. */
function runOut(r: Rig): void {
  let steps = 0;
  while (r.page.fire()) expect(++steps).toBeLessThan(96);
}
/** One writing read, fed to the page (its mount taken at the first). */
async function readAndPoll(r: Rig): Promise<OverlayLiveData> {
  const d = await r.read();
  r.mount ??= mountOf(d);
  r.page.poll(incomingFor(d, r.mount));
  return d;
}

/** SC1's conversion (spec 3.6.2): the line's name is `kind`, its JSON the rest - parsed by the contract twin. */
function itemOf(line: string): RelayAiring {
  const space = line.indexOf(" ");
  const signal = line.slice(0, space);
  if (signal !== SIGNAL_SPONSOR_START && signal !== SIGNAL_SPONSOR_END) throw new Error(`not a sponsor line: ${line}`);
  return RelayAiring.parse({ kind: signal === SIGNAL_SPONSOR_START ? "start" : "end", ...(JSON.parse(line.slice(space + 1)) as object) });
}
/** The phone's next report: every sponsor line the page produced since the last one, through the real airing route, each accepted. */
async function carry(r: Rig): Promise<RelayAiring[]> {
  const items = r.page.lines.slice(r.sent).map((l) => itemOf(l.line));
  r.sent = r.page.lines.length;
  if (items.length > 0) {
    for (const a of await r.post(items)) {
      expect([a.status, (a.body as { refused?: number }).refused], `the page's report is accepted: ${JSON.stringify(a.body)}`).toEqual([200, 0]);
    }
  }
  return items;
}
const startsOf = (r: Rig) => r.page.lines.map((l) => itemOf(l.line)).filter((i) => i.kind === "start").map((i) => i.momentId);

// ---------------------------------------------------------------------------------------------------------------------
// Writes and reads.
// ---------------------------------------------------------------------------------------------------------------------
/** A board banked by home with `coins` opponent coins left, the queen covered (3 more points): 9 -> 12, 7 -> 10. */
const board = (r: Rig, coins: number): Promise<Written> =>
  write(r.f, "carrom.board.summary", { winner: r.f.home, opponentCoinsLeft: coins, queenTo: r.f.home });
const undo = (r: Rig, target: Written) => write(r.f, "core.void", { event_id: target.event_id });
/** An umpire's foul adjustment against away: a module event that opens no break (the game stays far below its target). */
const foul = (r: Rig) => write(r.f, "carrom.game.adjust", { entrantId: r.f.home, delta: 1, reason: "foul", offendingEntrantId: r.f.away });
/** The start, and for a game-closing row the two boards before the mount (12 + 10 = 22 of 25: the next board closes the game). Then the mount's own read. */
async function begin(kind: Kind): Promise<Rig> {
  const r = await rig();
  await write(r.f, "core.start", {});
  if (kind === "game_end") {
    await board(r, 9);
    await board(r, 7);
  }
  await readAndPoll(r);
  return r;
}
/** The board that opens the break of `kind`: one board (a `board_end`), or the one that closes game 1 (a `game_end`, 12 more). */
const opener = (r: Rig): Promise<Written> => board(r, 9);

interface AssignmentRow { moment_id: string; sponsor_id: string | null; position: number | null; source: string }
const assignmentsOf = (r: Rig) => sql<AssignmentRow[]>`
  select moment_id, sponsor_id, position, source from sponsor_assignments where fixture_id = ${r.f.fixtureId} order by seq, moment_id`;
/** The assignments of the breaks the page can air (not the pre-mount boards'): by id. */
const assignmentIds = async (r: Rig, ids: readonly string[]) => (await assignmentsOf(r)).map((a) => a.moment_id).filter((m) => ids.includes(m));
interface AiringRow { moment_id: string; sponsor_id: string | null; source: string; cut_short: boolean; started_at: Date; ended_at: Date | null }
const airingsOf = (r: Rig) => sql<AiringRow[]>`
  select moment_id, sponsor_id, source, cut_short, started_at, ended_at from sponsor_airings where fixture_id = ${r.f.fixtureId} order by started_at, moment_id`;
const perId = (rows: readonly { moment_id: string }[]) =>
  rows.reduce<Record<string, number>>((m, x) => ({ ...m, [x.moment_id]: (m[x.moment_id] ?? 0) + 1 }), {});

// ---------------------------------------------------------------------------------------------------------------------
// The rows. Phone only (the compositor is dormant, R53): each is counted per kind.
// ---------------------------------------------------------------------------------------------------------------------
const ran: string[] = [];
const T = 180_000;

describe.skipIf(!HAS_DB)("R40 carrom: undo and proof of play on the phone door, through the real airing route", () => {
  it("the planner's own premise: busy keeps a board end, and carrom's two kinds are the engine's minor and major", () => {
    expect(NATURAL.kinds.map((k) => k.kind).sort(), "the engine's declared kinds").toEqual([...KINDS].sort());
    expect(breakSizeOf(NATURAL, "board_end")).toBe("minor");
    expect(breakSizeOf(NATURAL, "game_end")).toBe("major");
    ran.push("premise");
  });

  for (const kind of KINDS) {
    it(`queued (${kind}): the opener's own slab is on air, so its card and sponsor wait; the board is taken back -> neither ever holds, no airing row, the assignment is dropped; pair: with no take back the row stays`, async () => {
      const r = await begin(kind);
      const o = await opener(r);
      const id = sponsorMomentId(o.seq, kind);
      await readAndPoll(r);
      expect(await assignmentIds(r, [id]), "premise: the break is assigned").toEqual([id]);
      expect(currentId(r), "premise: the opener's own slab is ahead, the sponsor is queued").not.toBe(id);
      expect(r.page.state.current, "premise: something is on air").not.toBeNull();
      await undo(r, o);
      await readAndPoll(r);
      runOut(r);
      expect(r.page.held, "neither the card nor the sponsor ever held").not.toContain(id);
      expect(r.page.held).not.toContain(cardIdOf(o.seq));
      expect(await carry(r), "no start line, no end line").toEqual([]);
      expect(await assignmentIds(r, [id]), "dropped").toEqual([]);
      expect(await airingsOf(r), "no airing row").toEqual([]);

      const p = await begin(kind);
      const pO = await opener(p);
      await readAndPoll(p);
      await readAndPoll(p);
      expect(await assignmentIds(p, [sponsorMomentId(pO.seq, kind)]), "pair: no take back -> the row stays").toEqual([sponsorMomentId(pO.seq, kind)]);
      ran.push(`queued:${kind}`);
    }, T);

    it(`on air (${kind}): the sponsor holds and the board is taken back -> it goes out, ONE row cut short, the assignment KEPT; pair: shown in full, one row not cut short, on screen = its hold + its fold out`, async () => {
      const r = await begin(kind);
      const o = await opener(r);
      const id = sponsorMomentId(o.seq, kind);
      await readAndPoll(r);
      until(r, () => onAir(r, id), "the sponsor's hold");
      expect((await carry(r)).map((i) => [i.kind, i.momentId]), "the start rides the report").toEqual([["start", id]]);
      expect(r.page.held.indexOf(cardIdOf(o.seq)), "R11: the card held first").toBeGreaterThanOrEqual(0);
      expect(r.page.held.indexOf(cardIdOf(o.seq)), "R11: the card held BEFORE the sponsor").toBeLessThan(r.page.held.indexOf(id));
      expect(await airingsOf(r), "one OPEN airing").toEqual([expect.objectContaining({ moment_id: id, sponsor_id: r.sponsorId, ended_at: null })]);
      await undo(r, o);
      await readAndPoll(r);
      expect([currentId(r), r.page.state.phase], "the take back's read pulls the sponsor").toEqual([id, "out"]);
      until(r, () => currentId(r) !== id, "the sponsor's fold out");
      const ended = await carry(r);
      expect(ended, "the end line says cut short").toEqual([expect.objectContaining({ kind: "end", momentId: id, cutShort: true })]);
      const rows = await airingsOf(r);
      expect(rows, "exactly ONE row, cut short, closed at the end line's instant").toEqual([
        expect.objectContaining({ moment_id: id, sponsor_id: r.sponsorId, cut_short: true, ended_at: new Date(ended[0]!.at) }),
      ]);
      expect(await assignmentIds(r, [id]), "KEPT: it aired").toEqual([id]);
      const shown = rows[0]!.ended_at!.getTime() - rows[0]!.started_at.getTime();

      const p = await begin(kind);
      const pO = await opener(p);
      const pId = sponsorMomentId(pO.seq, kind);
      await readAndPoll(p);
      until(p, () => onAir(p, pId), "the sponsor's hold");
      await carry(p);
      until(p, () => currentId(p) !== pId, "the sponsor's natural end");
      expect(await carry(p), "pair: the end line is not cut short").toEqual([expect.objectContaining({ kind: "end", momentId: pId, cutShort: false })]);
      const pRows = await airingsOf(p);
      expect(pRows, "pair: one row, shown in full").toEqual([expect.objectContaining({ moment_id: pId, cut_short: false })]);
      const pShown = pRows[0]!.ended_at!.getTime() - pRows[0]!.started_at.getTime();
      expect(shown, "shorter than the declared hold").toBeLessThan(holdOf(kind));
      expect(pShown, "pair: on screen = the hold of the break's size + its fold out").toBe(holdOf(kind) + OVERLAY_MOMENT_FOLD_MS);
      ran.push(`onAir:${kind}`);
    }, T);

    it(`finished (${kind}): the sponsor rode out -> one row, not cut short; a take back and a re-send change nothing (no second row, no second assignment); the card never holds again`, async () => {
      const r = await begin(kind);
      const o = await opener(r);
      const id = sponsorMomentId(o.seq, kind);
      await readAndPoll(r);
      until(r, () => onAir(r, id), "the sponsor's hold");
      until(r, () => currentId(r) !== id, "the sponsor's natural end");
      const both = await carry(r);
      expect(both.map((i) => [i.kind, i.momentId, i.kind === "end" ? i.cutShort : null]), "premise: a full showing").toEqual([["start", id, null], ["end", id, false]]);
      await r.post(both); // a lost 2xx re-sent
      expect(await airingsOf(r), "pair: the re-send is one row").toEqual([expect.objectContaining({ moment_id: id, cut_short: false })]);
      await undo(r, o);
      await readAndPoll(r);
      runOut(r);
      await r.post(both);
      expect(await airingsOf(r), "after the take back, the re-send is still one row, shown in full").toEqual([expect.objectContaining({ moment_id: id, cut_short: false })]);
      expect(await assignmentIds(r, [id]), "the assignment kept (it aired), never two").toEqual([id]);
      expect(r.page.held.filter((h) => h === cardIdOf(o.seq)), "the card held once and never again").toHaveLength(1);
      expect(r.page.held.filter((h) => h === id), "the sponsor held once").toHaveLength(1);
      ran.push(`finished:${kind}`);
    }, T);

    it(`aired, then taken back (${kind}): the aired row is KEPT - in one read, in two reads and on the next board - and the redo gets its own break, rows === showings`, async () => {
      // one read: the take back and the re-record land before the next poll.
      const one = await begin(kind);
      const oneO = await opener(one);
      const oneId = sponsorMomentId(oneO.seq, kind);
      await readAndPoll(one);
      until(one, () => onAir(one, oneId), "the sponsor's hold");
      expect((await carry(one)).map((i) => i.kind), "premise: the start ingested").toEqual(["start"]);
      await undo(one, oneO);
      const oneRedo = await opener(one);
      const oneRedoId = sponsorMomentId(oneRedo.seq, kind);
      await readAndPoll(one);
      expect(await assignmentIds(one, [oneId, oneRedoId]), "one read: the aired row STAYS, the redo has its own").toEqual([oneId, oneRedoId]);
      runOut(one);
      await carry(one);
      expect(perId(await airingsOf(one))[oneId], "one read: one airing row for the undone break").toBe(1);

      // two reads: the take back, a poll, then the re-record.
      const two = await begin(kind);
      const twoO = await opener(two);
      const twoId = sponsorMomentId(twoO.seq, kind);
      await readAndPoll(two);
      until(two, () => onAir(two, twoId), "the sponsor's hold");
      await carry(two);
      await undo(two, twoO);
      await readAndPoll(two);
      expect(await assignmentIds(two, [twoId]), "two reads: after the take back's own read, the aired row STAYS").toEqual([twoId]);
      const twoRedo = await opener(two);
      const twoRedoId = sponsorMomentId(twoRedo.seq, kind);
      await readAndPoll(two);
      expect(await assignmentIds(two, [twoId, twoRedoId]), "two reads: and after the re-record").toEqual([twoId, twoRedoId]);
      runOut(two);
      await carry(two);
      const twoRows = await airingsOf(two);
      expect(perId(twoRows), "two reads: one row per showing").toEqual({ [twoId]: 1, [twoRedoId]: 1 });
      expect(twoRows.length, "rows === showings").toBe(startsOf(two).length);

      // the next board: the take back, then a later, unrelated board opening a break.
      const next = await begin(kind);
      const nextO = await opener(next);
      const nextId = sponsorMomentId(nextO.seq, kind);
      await readAndPoll(next);
      until(next, () => onAir(next, nextId), "the sponsor's hold");
      await carry(next);
      await undo(next, nextO);
      const later = await board(next, 4);
      await readAndPoll(next);
      const laterId = sponsorMomentId(later.seq, "board_end");
      expect(await assignmentIds(next, [nextId, laterId, sponsorMomentId(later.seq, "game_end")]).then((a) => a.includes(nextId)), "next board: the aired row STAYS").toBe(true);
      runOut(next);
      await carry(next);
      expect(perId(await airingsOf(next))[nextId], "next board: one row for the undone break, never two").toBe(1);

      // pair: with no start ingested the undone assignment is dropped.
      const p = await begin(kind);
      const pO = await opener(p);
      await readAndPoll(p);
      until(p, () => onAir(p, sponsorMomentId(pO.seq, kind)), "the sponsor's hold");
      await undo(p, pO);
      const pRedo = await opener(p);
      await readAndPoll(p);
      expect(await assignmentIds(p, [sponsorMomentId(pO.seq, kind), sponsorMomentId(pRedo.seq, kind)]), "pair: no start ingested -> the undone row is gone, the redo's written").toEqual([sponsorMomentId(pRedo.seq, kind)]);
      ran.push(`aired:${kind}`);
    }, T * 2);
  }

  it("re-entry (game_end): the game end's card and sponsor finished; a window of later events pushes it out and a take back brings it back -> neither holds again and no second assignment or row", async () => {
    const r = await begin("game_end");
    const o = await opener(r);
    const id = sponsorMomentId(o.seq, "game_end");
    await readAndPoll(r);
    until(r, () => onAir(r, id), "the sponsor's hold");
    until(r, () => currentId(r) !== id, "the sponsor's natural end");
    runOut(r);
    await carry(r);
    expect(r.page.held.filter((h) => h === cardIdOf(o.seq)), "premise: the card aired once").toHaveLength(1);
    expect(await airingsOf(r), "premise: one full showing").toEqual([expect.objectContaining({ moment_id: id, cut_short: false })]);
    let last: Written = o;
    for (let i = 0; i < OVERLAY_RECENT_WINDOW; i++) last = await foul(r);
    const out = await readAndPoll(r);
    expect((out.recent ?? []).map((e) => e.seq), "premise: the opener left the window").not.toContain(o.seq);
    runOut(r);
    await undo(r, last);
    const back = await readAndPoll(r);
    expect((back.recent ?? []).map((e) => e.seq), "premise: the take back brought the opener back").toContain(o.seq);
    expect((back.sponsorPlan?.cards ?? []).length, "premise: the plan is known and carries cards").toBeGreaterThan(0);
    runOut(r);
    await carry(r);
    expect(r.page.held.filter((h) => h === cardIdOf(o.seq)), "the card never holds again").toHaveLength(1);
    expect(r.page.held.filter((h) => h === id), "the sponsor never holds again").toHaveLength(1);
    expect(await assignmentIds(r, [id]), "no second assignment").toEqual([id]);
    expect(await airingsOf(r), "no second row").toHaveLength(1);
    ran.push("reentry");
  }, T * 2);

  it("a forfeit opens no break: the forfeit's own seq has no assignment of either kind; pair: the board that closes the game (a major, never thinned by the cooldown) opens one", async () => {
    const r = await begin("game_end");
    // A retirement, typed `core.forfeit` through the console's door (the write path refuses `reason: "withdrew"` and the other cascade-only reasons from it).
    const forfeit = await write(r.f, "core.forfeit", { by: r.f.away, reason: "retired" });
    const after = await readAndPoll(r);
    runOut(r);
    expect(after.outcome, "premise: the forfeit decided the match").toBeTruthy();
    expect((after.sponsorPlan?.cards ?? []).length, "premise: the plan is known and carries cards").toBeGreaterThan(0);
    expect(await assignmentIds(r, KINDS.map((k) => sponsorMomentId(forfeit.seq, k))), "the forfeit's seq opens no break").toEqual([]);
    expect(startsOf(r), "nothing aired").toEqual([]);

    const p = await begin("game_end");
    const pNext = await opener(p);
    await readAndPoll(p);
    expect(await assignmentIds(p, [sponsorMomentId(pNext.seq, "game_end")]), "pair: without the forfeit the next board opens one").toEqual([sponsorMomentId(pNext.seq, "game_end")]);
    ran.push("forfeitOpensNoBreak");
  }, T);

  it("anti-vacuity: every row ran, per kind", () => {
    expect([...ran].sort()).toEqual(
      ["premise", "forfeitOpensNoBreak", "reentry", ...KINDS.flatMap((k) => [`queued:${k}`, `onAir:${k}`, `finished:${k}`, `aired:${k}`])].sort(),
    );
  });
});
