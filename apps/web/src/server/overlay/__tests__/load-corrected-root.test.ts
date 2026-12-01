// Per-sport overlay T3 (R56, R58, R60, R60a; Calls R40 rule 9) — the LOADER's correction root, at every server key.
//
// R55's atomic Correct writes a `core.void` of the old event and its replacement in ONE transaction, the replacement naming
// the event it replaces. The overlay answers each server-minted key from the ORIGINAL event's seq, so a Correct is the same
// moment, the same break and the same sponsor assignment as what it replaced:
//   - the window's `rootSeq` (LC1, LC2);
//   - the natural break's seq, and so the sponsor's moment id and its `sponsor_assignments` row (LC3, LC4, LC6b, LC7, LC8);
//   - the groups plan's `decidedSeq`, which maps the deciding ball's replacement through `correctionRootOf` (LC5).
//
// Every row drives the REAL chain, with nothing hand-built: the atomic Correct request (`scoreEvent` with
// `replaces_event_id`) writes the ledger, the REAL `loadOverlayLiveData` folds it (bounded at the row's `last_seq`), replays
// its natural breaks, plans the sponsors and writes the assignments, and the assertions read the loader's own answer and the
// `sponsor_assignments` / `sponsor_airings` tables. "Aired" is proof of play written by S8's own writer from the page's own
// queue lines (`load-sponsor-plan.test.ts`'s route), because an aired assignment is what a second row can only appear beside.
//
// EXPECTATIONS ARE DECLARATIONS, never typed (TEST-STRATEGY rule 2): the break kinds and their sizes are read off the cricket
// module's `naturalBreaks` (`kinds`, `breakSizeOf`), an over is its config's `ballsPerOver` legal balls, a break card's style
// and hold are the card's tier's look (`SPONSOR_STYLE_BY_TIER`, per-sport overlay T4) and `SPONSOR_HOLD_MS_BY_SIZE[size]`, a moment id is `sponsorMomentId` (the grammar's one authority), and every seq
// compared is the one a write's own answer or the ledger returned.
//
// THE PAIR (TEST-STRATEGY rule 1, the plan's "pair per row"): each row ends with the SAME sequence as an undo and a re-record
// (a plain write naming nothing) on a fresh fixture — no `rootSeq`, the redo's break is a NEW seq with its own assignment,
// the aired row of what was undone stays, and the new deciding seq maps to itself.
//
// WHAT THE REGISTRY CANNOT DO (the plan's LC6, a break that changes kind within one size): searched, none exists. Cricket
// declares one minor (`over_end`) and one major (`innings_break`). The only same-size kinds in the registry are the majors
// of football (`half_time`, `period_end`, `shootout_break`), icehockey and hockey, and a whistle's kind is a function of
// the phase it ends (`football.period` has ONE legal marker per phase, the period kernel's advance is strict on `to`), so
// no replacement of the same type can open a different major from the state it is applied in. LC6b below is the freeze's
// loader witness that DOES exist: a MAJOR that aired is corrected so its event opens a MINOR (R60a's other half).
//
// Gated on a real Postgres (`DATABASE_URL`); the loader's cache is stubbed passthrough (no incremental cache outside the Next
// runtime), the realtime push is off.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { sql, type Tx } from "@/lib/db";
import { breakSizeOf } from "@seazn/engine/sport";
import { cricket } from "@seazn/engine/sports/cricket";
import { RelayAiring } from "@/server/api-v1/schemas";
import { SIGNAL_SPONSOR_END, SIGNAL_SPONSOR_START, sponsorQueueLines } from "@/lib/overlay-compositor";
import { sponsorMoments } from "@/lib/overlay-moments";
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, sponsorMomentId, type SponsorFrequency, type SponsorPlan } from "@/lib/sponsor-plan";
import type { RecentEvent } from "@/lib/overlay-recent-types";
import type { AuthCtx } from "@/server/api-v1/auth";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putLineup } from "@/server/usecases/fixtures";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { scoreEvent } from "@/server/usecases/scoring";
import { loadFoldInputs } from "@/server/engine-db/fold";
import { recordAirings } from "@/server/sponsors/airings";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { correctionRootOf } from "../recent";
import { loadOverlayLiveData } from "../load";

const HAS_DB = !!process.env.DATABASE_URL;

beforeAll(() => {
  // Nothing a local run does may reach a live realtime project (`lib/realtime.ts`).
  vi.stubEnv("REALTIME_PUBLISH", "off");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

// ---------------------------------------------------------------------------------------------------------------------
// What the engine declares.
// ---------------------------------------------------------------------------------------------------------------------
const NATURAL = cricket.naturalBreaks;
if (NATURAL === undefined) throw new Error("cricket declares no natural breaks");
/** The cricket kind of each size, off the declaration (a sport with two kinds of one size would make `find` ambiguous). */
const kindOfSize = (size: "minor" | "major"): string => {
  const kinds = NATURAL.kinds.filter((k) => k.size === size);
  if (kinds.length !== 1) throw new Error(`premise: cricket declares ${kinds.length} ${size} kinds, the rows need exactly one`);
  return kinds[0]!.kind;
};
const MINOR = kindOfSize("minor"); // the over's end
const MAJOR = kindOfSize("major"); // the innings break
/** Law 17.1: an over is `ballsPerOver` LEGAL balls — the config the T20 variant resolves to, never typed. */
const BALLS_PER_OVER: number = cricket.configSchema.parse({ ...(cricket.variants.t20 as object) }).ballsPerOver;

// ---------------------------------------------------------------------------------------------------------------------
// The rig: a Pro org with one ticked sponsor on Busy (every break gets a card), a PUBLIC cricket T20 (the loader's public
// door reads the public view), a started fixture, and `players` per side in each lineup. Home bats first. Two players a
// side makes ONE wicket an all-out (`allOutWickets`); four make a wicket an ordinary event.
// ---------------------------------------------------------------------------------------------------------------------
interface Rig {
  auth: AuthCtx;
  orgId: string;
  fixtureId: string;
  homeEntrant: string;
  awayEntrant: string;
  home: string[];
  away: string[];
  sessionId?: string;
}

/** The rig's sponsor tier: a break card's look is its tier's (T4, R10). */
const SPONSOR_TIER = "partner" as const;
async function sponsor(orgId: string, name: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into sponsors (org_id, name, url, tier, on_stream)
    values (${orgId}, ${name}, ${"https://example.com/" + encodeURIComponent(name)}, ${SPONSOR_TIER}, true) returning id`;
  return row!.id;
}
const rotationOn = (orgId: string, frequency: SponsorFrequency) => sql`
  insert into sponsor_stream_settings (org_id, enabled, frequency) values (${orgId}, true, ${frequency})`;

async function cricketRig(players: number): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 6);
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `Root Cup ${suffix}`, visibility: "public", branding: {} });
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
  await sponsor(auth.orgId, `Harbourside ${suffix}`);
  await rotationOn(auth.orgId, "busy");
  const home = side(fx.home_entrant_id);
  const away = side(fx.away_entrant_id);
  expect([home.length, away.length], "premise: both lineups are seated").toEqual([players, players]);
  return { auth, orgId: auth.orgId, fixtureId: fx.id, homeEntrant: fx.home_entrant_id, awayEntrant: fx.away_entrant_id, home, away };
}

// ---------------------------------------------------------------------------------------------------------------------
// Writes — all through the console's own door (`scoreEvent`), so the Correct is the REAL atomic request.
// ---------------------------------------------------------------------------------------------------------------------
const tipOf = async (fixtureId: string) =>
  (await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fixtureId}`)[0]!.s;

interface Written { seq: number; event_id: string }

/** One ordinary write at the ledger's tip. */
async function write(r: Rig, type: string, payload: unknown): Promise<Written> {
  return scoreEvent(r.auth, r.fixtureId, { expected_seq: await tipOf(r.fixtureId), type, payload } as never);
}
/** The pad's Undo: a `core.void` naming the entry it takes back. */
const undo = (r: Rig, target: Written) => write(r, "core.void", { event_id: target.event_id });

/** The Correct: ONE request naming the event it replaces — and the shape every accepted one must leave: the void of the
 *  target at tip + 1, the replacement at tip + 2 carrying the link, and the answer naming the void. */
async function correct(r: Rig, target: Written, type: string, payload: unknown): Promise<Written> {
  const before = await tipOf(r.fixtureId);
  const out = await scoreEvent(r.auth, r.fixtureId, { expected_seq: before, type, payload, replaces_event_id: target.event_id } as never);
  const added = await sql<{ id: string; seq: number; type: string; voids_event_id: string | null; replaces_event_id: string | null }[]>`
    select id, seq, type, voids_event_id, replaces_event_id from score_events
     where fixture_id = ${r.fixtureId} and seq > ${before} order by seq`;
  expect(added.map((e) => e.seq), "the Correct took exactly the next two slots").toEqual([before + 1, before + 2]);
  expect(added[0], "the void lands first, naming the target").toMatchObject({ type: "core.void", voids_event_id: target.event_id, replaces_event_id: null });
  expect(added[1], "the replacement carries the link").toMatchObject({ id: out.event_id, type, voids_event_id: null, replaces_event_id: target.event_id });
  expect(out.seq).toBe(before + 2);
  expect(out.void_event, "the answer names the void too").toEqual({ seq: before + 1, event_id: added[0]!.id });
  return { seq: out.seq, event_id: out.event_id };
}

// A cricket delivery. Over 0, the home pair at the crease, away[0] bowling, unless a row says otherwise.
interface Delivery {
  over: number;
  ballInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runs: { bat: number; extras?: { kind: "wide"; runs: number } };
  boundary?: 4 | 6;
  wicket?: { kind: string; out: string; fielder?: string; bowlerCredited: boolean };
}
const delivery = (r: Rig, ballInOver: number, over: Partial<Delivery> = {}): Delivery => ({
  over: 0, ballInOver, striker: r.home[0]!, nonStriker: r.home[1]!, bowler: r.away[0]!, runs: { bat: 0 }, ...over,
});
const ball = (r: Rig, d: Delivery) => write(r, "cricket.ball", d);
/** The striker is bowled — all out on a two-player side, an ordinary wicket on a four-player one. */
const bowled = (r: Rig): NonNullable<Delivery["wicket"]> => ({ kind: "bowled", out: r.home[0]!, bowlerCredited: true });

/** The start and the first `n` legal balls of over 0 (dots). */
async function openOver(r: Rig, n: number): Promise<Written[]> {
  await write(r, "core.start", {});
  const out: Written[] = [];
  for (let b = 1; b <= n; b++) out.push(await ball(r, delivery(r, b)));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reads — the loader's own answer, and the tables.
// ---------------------------------------------------------------------------------------------------------------------
const poll = (r: Rig) => loadOverlayLiveData(r.fixtureId);
const airedIds = (plan: SponsorPlan | null | undefined) => (plan?.airings ?? []).map((a) => a.momentId).sort();
/** T3 review I1: each airing's id and the seq of the event that OPENED its break — the replacement's own seq for a break a
 *  Correct opened (the page compares it to its mount baseline), null for a break its own event opened. */
const openedOf = (plan: SponsorPlan | null | undefined) =>
  (plan?.airings ?? []).map((a) => [a.momentId, a.openedSeq ?? null] as const).sort(([x], [y]) => x.localeCompare(y));
interface AssignmentRow { seq: number; moment_id: string; break_kind: string; style: string; hold_ms: number }
const assignmentsOf = (r: Rig) => sql<AssignmentRow[]>`
  select seq, moment_id, break_kind, style, hold_ms from sponsor_assignments where fixture_id = ${r.fixtureId} order by seq, moment_id`;
const idsOf = (rows: readonly AssignmentRow[]) => rows.map((x) => x.moment_id);
/** The pair's window half: the window HOLDS events (an empty one proves nothing) and none of them names a root. */
function expectNoRoots(recent: readonly RecentEvent[] | undefined, why: string): void {
  expect(recent?.length ?? 0, `premise: the window holds events (${why})`).toBeGreaterThan(0);
  expect(recent!.filter((e) => "rootSeq" in e), why).toEqual([]);
}
const sorted = (ids: readonly string[]) => [...ids].sort();
const airingIdsOf = async (r: Rig) =>
  (await sql<{ moment_id: string }[]>`select moment_id from sponsor_airings where fixture_id = ${r.fixtureId} order by moment_id`).map((x) => x.moment_id);

/** A live session row on the fixture (proof of play keys on it), seated the way `load-sponsor-plan.test.ts` seats one. */
async function liveSession(r: Rig): Promise<string> {
  const targetId = await rigTarget(r.orgId);
  const createdBy = await rigUser();
  const [row] = await sql<{ id: string }[]>`
    insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id, entitlement_via_override)
    select f.id, ${r.orgId}, 'passthrough', 'live', ${targetId}, ${createdBy}, d.sport_key, d.competition_id, f.division_id, true
      from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureId}
    returning id`;
  return row!.id;
}
/** SC1's conversion (spec §3.6.2): the line's name is `kind`, its JSON the rest — parsed by the contract twin. */
function itemOf(line: string): RelayAiring {
  const space = line.indexOf(" ");
  const signal = line.slice(0, space);
  if (signal !== SIGNAL_SPONSOR_START && signal !== SIGNAL_SPONSOR_END) throw new Error(`not a sponsor line: ${line}`);
  return RelayAiring.parse({ kind: signal === SIGNAL_SPONSOR_START ? "start" : "end", ...(JSON.parse(line.slice(space + 1)) as object) });
}
/** Proof of play for the break the plan serves at (`seq`, `kind`): the page's own queue line, S8's own writer. After it the
 *  assignment is AIRED — the state in which a re-plan keeps its row whatever happens to the break. */
async function air(r: Rig, plan: SponsorPlan | null | undefined, seq: number, kind: string): Promise<void> {
  const moment = sponsorMoments(plan ?? null).find((m) => m.seq === seq && m.sponsor?.breakKind === kind);
  expect(moment, `premise: the plan queues ${sponsorMomentId(seq, kind)}`).toBeDefined();
  const on = sponsorQueueLines(null, { current: moment!, phase: "hold", cutShort: [] }, new Date().toISOString());
  expect(on.lines, "premise: the page prints the start line").toHaveLength(1);
  r.sessionId ??= await liveSession(r);
  const scope = { sessionId: r.sessionId, orgId: r.orgId, fixtureId: r.fixtureId };
  const wrote = await sql.begin((tx: Tx) => recordAirings(tx, scope, on.lines.map(itemOf), new Date()));
  expect(wrote).toMatchObject({ written: 1, refused: 0 });
  expect(await airingIdsOf(r), "premise: the break aired").toContain(sponsorMomentId(seq, kind));
}

// ---------------------------------------------------------------------------------------------------------------------
// The rows. `ran` is the block's `checked` count (TEST-STRATEGY: zero checked is a failure): each row records itself when
// it reaches its end, and the last test pins the list EXACTLY.
// ---------------------------------------------------------------------------------------------------------------------
const ran: string[] = [];
const ROWS = ["LC1", "LC2", "LC3", "LC4", "LC5", "LC6b", "LC7", "LC8"] as const;

describe.skipIf(!HAS_DB)("load-corrected-root: the loader's root, at every server key (R56)", () => {
  it("LC1 a wicket corrected: the replacement's window entry has rootSeq = the original's seq", async () => {
    const r = await cricketRig(4);
    await write(r, "core.start", {});
    const original = await ball(r, delivery(r, 1, { wicket: bowled(r) }));
    const before = await poll(r);
    const asked = before.recent?.find((e) => e.seq === original.seq);
    expect(asked, "premise: the wicket is in the window").toBeDefined();
    expect("rootSeq" in asked!, "an event that replaces nothing is its own root: no rootSeq").toBe(false);

    const out = await correct(r, original, "cricket.ball", delivery(r, 1, { wicket: { kind: "caught", out: r.home[0]!, fielder: r.away[1]!, bowlerCredited: true } }));
    const after = await poll(r);
    expect(out.seq).not.toBe(original.seq);
    expect(after.recent?.map((e) => e.seq), "the voided original is gone: the replacement is the one entry").toEqual([out.seq]);
    expect(after.recent?.map((e) => [e.seq, e.rootSeq]), "the replacement points at the original").toEqual([[out.seq, original.seq]]);

    // THE PAIR: the same sequence as an undo and a re-record names no link, so no root.
    const p = await cricketRig(4);
    await write(p, "core.start", {});
    const first = await ball(p, delivery(p, 1, { wicket: bowled(p) }));
    await undo(p, first);
    const redo = await ball(p, delivery(p, 1, { wicket: { kind: "caught", out: p.home[0]!, fielder: p.away[1]!, bowlerCredited: true } }));
    const paired = await poll(p);
    expect(paired.recent?.map((e) => e.seq), "premise: the redo is the window").toEqual([redo.seq]);
    expect(redo.seq).not.toBe(first.seq);
    expect("rootSeq" in paired.recent![0]!, "an undo and a re-record is a NEW moment: no rootSeq").toBe(false);
    ran.push("LC1");
  });

  it("LC2 a wicket corrected twice: rootSeq is the FIRST event's seq", async () => {
    const r = await cricketRig(4);
    await write(r, "core.start", {});
    const original = await ball(r, delivery(r, 1, { wicket: bowled(r) }));
    const first = await correct(r, original, "cricket.ball", delivery(r, 1, { wicket: { kind: "caught", out: r.home[0]!, fielder: r.away[1]!, bowlerCredited: true } }));
    const one = await poll(r);
    expect(one.recent?.map((e) => [e.seq, e.rootSeq]), "one link: the root is the original").toEqual([[first.seq, original.seq]]);

    const second = await correct(r, first, "cricket.ball", delivery(r, 1, { wicket: { kind: "lbw", out: r.home[0]!, bowlerCredited: true } }));
    expect(new Set([original.seq, first.seq, second.seq]).size, "premise: three different seqs").toBe(3);
    const two = await poll(r);
    expect(two.recent?.map((e) => [e.seq, e.rootSeq]), "two links: still the FIRST event, never the middle one").toEqual([[second.seq, original.seq]]);

    // THE PAIR: undo and re-record twice — the ledger holds no link at all.
    const p = await cricketRig(4);
    await write(p, "core.start", {});
    const a = await ball(p, delivery(p, 1, { wicket: bowled(p) }));
    await undo(p, a);
    const b = await ball(p, delivery(p, 1, { wicket: { kind: "caught", out: p.home[0]!, fielder: p.away[1]!, bowlerCredited: true } }));
    await undo(p, b);
    const c = await ball(p, delivery(p, 1, { wicket: { kind: "lbw", out: p.home[0]!, bowlerCredited: true } }));
    const paired = await poll(p);
    expect(paired.recent?.map((e) => e.seq), "premise: only the last redo survives").toEqual([c.seq]);
    expect("rootSeq" in paired.recent![0]!, "no link anywhere in the chain: no rootSeq").toBe(false);
    ran.push("LC2");
  });

  it("LC3 the over's closing ball corrected — the break and sponsor-assignment key: the original break's seq, ONE assignment row", async () => {
    const r = await cricketRig(4);
    const balls = await openOver(r, BALLS_PER_OVER);
    const closing = balls.at(-1)!;
    const wantId = sponsorMomentId(closing.seq, MINOR);
    const first = await poll(r);
    expect(airedIds(first.sponsorPlan), "premise: the closing ball opened the over's end and it has its card").toEqual([wantId]);
    expect(idsOf(await assignmentsOf(r)), "premise: one assignment, at the closing ball").toEqual([wantId]);
    await air(r, first.sponsorPlan, closing.seq, MINOR);

    const out = await correct(r, closing, "cricket.ball", delivery(r, BALLS_PER_OVER, { runs: { bat: 2 } }));
    const after = await poll(r);
    expect(out.seq).not.toBe(closing.seq);
    expect(airedIds(after.sponsorPlan), "the plan's sponsor moment is the ORIGINAL break's").toEqual([wantId]);
    expect(openedOf(after.sponsorPlan), "I1: opened by the replacement (the page's mount plan decides whether it is new)").toEqual([[wantId, out.seq]]);
    const rows = await assignmentsOf(r);
    expect(rows, "ONE row for that break, the original's — read from the table").toEqual([
      { seq: closing.seq, moment_id: wantId, break_kind: MINOR, style: SPONSOR_STYLE_BY_TIER[SPONSOR_TIER], hold_ms: SPONSOR_HOLD_MS_BY_SIZE[breakSizeOf(NATURAL, MINOR)] },
    ]);
    expect(idsOf(rows)).not.toContain(sponsorMomentId(out.seq, MINOR));
    expect(await airingIdsOf(r), "the aired row stays the one proof of play").toEqual([wantId]);
    // …and a third read changes nothing: the frozen row is served, nothing is written twice.
    expect(airedIds((await poll(r)).sponsorPlan)).toEqual([wantId]);
    expect(await assignmentsOf(r)).toHaveLength(1);

    // THE PAIR: an undo and a re-record is a NEW break at its own seq, with its own assignment; the aired one stays.
    const p = await cricketRig(4);
    const pBalls = await openOver(p, BALLS_PER_OVER);
    const pClosing = pBalls.at(-1)!;
    const pFirst = await poll(p);
    await air(p, pFirst.sponsorPlan, pClosing.seq, MINOR);
    await undo(p, pClosing);
    const redo = await ball(p, delivery(p, BALLS_PER_OVER, { runs: { bat: 2 } }));
    const paired = await poll(p);
    expect(redo.seq).not.toBe(pClosing.seq);
    expect(airedIds(paired.sponsorPlan), "the redo's break is its own").toEqual([sponsorMomentId(redo.seq, MINOR)]);
    expect(openedOf(paired.sponsorPlan), "pair: a break its own event opened names no opener").toEqual([[sponsorMomentId(redo.seq, MINOR), null]]);
    expect(idsOf(await assignmentsOf(p)), "its own row beside the aired one").toEqual([sponsorMomentId(pClosing.seq, MINOR), sponsorMomentId(redo.seq, MINOR)]);
    expectNoRoots(paired.recent, "no link: no rootSeq anywhere in the window");
    ran.push("LC3");
  });

  it("LC4 the closing ball corrected twice: LC3's outcome", async () => {
    const r = await cricketRig(4);
    const balls = await openOver(r, BALLS_PER_OVER);
    const closing = balls.at(-1)!;
    const wantId = sponsorMomentId(closing.seq, MINOR);
    const first = await poll(r);
    expect(idsOf(await assignmentsOf(r)), "premise: one assignment, at the closing ball").toEqual([wantId]);
    await air(r, first.sponsorPlan, closing.seq, MINOR);

    const one = await correct(r, closing, "cricket.ball", delivery(r, BALLS_PER_OVER, { runs: { bat: 2 } }));
    expect(airedIds((await poll(r)).sponsorPlan), "one link").toEqual([wantId]);
    const two = await correct(r, one, "cricket.ball", delivery(r, BALLS_PER_OVER, { runs: { bat: 4 }, boundary: 4 }));
    expect(new Set([closing.seq, one.seq, two.seq]).size, "premise: three different seqs").toBe(3);
    const after = await poll(r);
    expect(airedIds(after.sponsorPlan), "two links: still the original break").toEqual([wantId]);
    const rows = await assignmentsOf(r);
    expect(idsOf(rows), "ONE row, the original's").toEqual([wantId]);
    expect(rows[0]).toMatchObject({ seq: closing.seq, break_kind: MINOR });

    // THE PAIR: undo and re-record, twice. The unaired middle row goes (its break was undone), the aired original stays,
    // the last redo has its own.
    const p = await cricketRig(4);
    const pBalls = await openOver(p, BALLS_PER_OVER);
    const pClosing = pBalls.at(-1)!;
    await air(p, (await poll(p)).sponsorPlan, pClosing.seq, MINOR);
    await undo(p, pClosing);
    const redo1 = await ball(p, delivery(p, BALLS_PER_OVER, { runs: { bat: 2 } }));
    expect(airedIds((await poll(p)).sponsorPlan), "premise: the first redo has its own card").toEqual([sponsorMomentId(redo1.seq, MINOR)]);
    await undo(p, redo1);
    const redo2 = await ball(p, delivery(p, BALLS_PER_OVER, { runs: { bat: 4 }, boundary: 4 }));
    const paired = await poll(p);
    expect(airedIds(paired.sponsorPlan)).toEqual([sponsorMomentId(redo2.seq, MINOR)]);
    expect(idsOf(await assignmentsOf(p)), "the aired original and the last redo").toEqual([sponsorMomentId(pClosing.seq, MINOR), sponsorMomentId(redo2.seq, MINOR)]);
    expectNoRoots(paired.recent, "an undo and a re-record names no link");
    ran.push("LC4");
  });

  it("LC5 the deciding ball corrected — the decidedSeq key: correctionRootOf maps the new deciding seq to the original's", async () => {
    // Two a side: the first ball's wicket is an all-out (a duck), so the chase is decided by the second innings' first ball.
    const decide = async (r: Rig): Promise<Written> => {
      await write(r, "core.start", {});
      await ball(r, delivery(r, 1, { wicket: bowled(r) })); // home all out for 0
      return write(r, "cricket.ball", { over: 0, ballInOver: 1, striker: r.away[0], nonStriker: r.away[1], bowler: r.home[0], runs: { bat: 4 }, boundary: 4 });
    };
    const decidedBy = async (r: Rig) => {
      const [f] = await sql<{ status: string; outcome: { kind?: string; winner?: string } | null }[]>`select status, outcome from fixtures where id = ${r.fixtureId}`;
      return f!;
    };
    /** The loader's OWN envelopes, bounded at the row's last_seq as the loader bounds its fold. */
    const envelopesOf = async (r: Rig) => {
      const inputs = await sql.begin((tx: Tx) => loadFoldInputs(tx, r.fixtureId));
      const [m] = await sql<{ last_seq: number }[]>`select last_seq from match_states where fixture_id = ${r.fixtureId}`;
      expect(inputs, "premise: the fixture folds").not.toBeNull();
      const bounded = inputs!.envelopes.filter((e) => e.seq <= m!.last_seq);
      expect(bounded.length, "premise: envelopes were checked").toBeGreaterThan(0);
      return bounded;
    };

    const r = await cricketRig(2);
    const deciding = await decide(r);
    const decided = await decidedBy(r);
    expect(decided.outcome?.kind, "premise: the ball decided the match").toBe("win");
    expect(decided.outcome?.winner).toBe(r.awayEntrant);

    // The atomic Correct validates the stream WITHOUT the voided ball, so correcting the deciding one is accepted.
    const out = await correct(r, deciding, "cricket.ball", { over: 0, ballInOver: 1, striker: r.away[0], nonStriker: r.away[1], bowler: r.home[0], runs: { bat: 6 }, boundary: 6 });
    expect((await decidedBy(r)).outcome?.kind, "the replacement decides it again").toBe("win");
    const envelopes = await envelopesOf(r);
    expect(envelopes.find((e) => e.seq === out.seq)?.replaces, "the loader's own envelope carries the stored link").toBe(deciding.event_id);
    const rootOf = correctionRootOf(envelopes);
    expect(out.seq).not.toBe(deciding.seq);
    expect(rootOf(out.seq), "the new deciding seq maps to the original's").toBe(deciding.seq);
    expect(rootOf(deciding.seq), "the original is its own root").toBe(deciding.seq);

    // THE PAIR: undo the deciding ball and re-record it — no link, so the new deciding seq maps to itself.
    const p = await cricketRig(2);
    const pDeciding = await decide(p);
    await undo(p, pDeciding);
    expect((await decidedBy(p)).outcome, "premise: the undo reopened the match").toBeNull();
    const redo = await write(p, "cricket.ball", { over: 0, ballInOver: 1, striker: p.away[0], nonStriker: p.away[1], bowler: p.home[0], runs: { bat: 6 }, boundary: 6 });
    expect((await decidedBy(p)).outcome?.kind, "premise: the redo decides it").toBe("win");
    const pEnvelopes = await envelopesOf(p);
    expect(pEnvelopes.some((e) => e.replaces !== undefined), "no link in the ledger").toBe(false);
    expect(redo.seq).not.toBe(pDeciding.seq);
    expect(correctionRootOf(pEnvelopes)(redo.seq), "the new deciding seq maps to itself").toBe(redo.seq);
    ran.push("LC5");
  });

  it("LC6b a MAJOR that aired is corrected so its event opens a MINOR (R58's freeze, R60a's other half): the frozen row keeps the break, no second row", async () => {
    // Two a side: a wicket on the over's last ball is an all-out, so that ball opens the innings break (the major wins the
    // over's end, P1); replaced by a legal dot, the same ball opens only the over's end.
    const r = await cricketRig(2);
    const balls = await openOver(r, BALLS_PER_OVER - 1);
    expect(balls).toHaveLength(BALLS_PER_OVER - 1);
    const closing = await ball(r, delivery(r, BALLS_PER_OVER, { wicket: bowled(r) }));
    const wantId = sponsorMomentId(closing.seq, MAJOR);
    const first = await poll(r);
    expect(breakSizeOf(NATURAL, MAJOR), "premise: the declared size of the first break").toBe("major");
    expect(airedIds(first.sponsorPlan), "premise: the all-out ball opened the innings break, and only it").toEqual([wantId]);
    await air(r, first.sponsorPlan, closing.seq, MAJOR);

    const out = await correct(r, closing, "cricket.ball", delivery(r, BALLS_PER_OVER));
    const after = await poll(r);
    expect(out.seq).not.toBe(closing.seq);
    expect(breakSizeOf(NATURAL, MINOR), "premise: the replacement's break is the smaller").toBe("minor");
    expect(airedIds(after.sponsorPlan), "the card airs under the frozen id: the larger break already aired there").toEqual([wantId]);
    const rows = await assignmentsOf(r);
    expect(idsOf(rows), "ONE row at that seq, no second assignment").toEqual([wantId]);
    expect(rows[0]).toMatchObject({ seq: closing.seq, break_kind: MAJOR });
    expect(idsOf(rows)).not.toContain(sponsorMomentId(closing.seq, MINOR));
    expect(await airingIdsOf(r)).toEqual([wantId]);

    // THE PAIR: an undo and a re-record is a new break of its own kind at its own seq, beside the aired one.
    const p = await cricketRig(2);
    await openOver(p, BALLS_PER_OVER - 1);
    const pClosing = await ball(p, delivery(p, BALLS_PER_OVER, { wicket: bowled(p) }));
    await air(p, (await poll(p)).sponsorPlan, pClosing.seq, MAJOR);
    await undo(p, pClosing);
    const redo = await ball(p, delivery(p, BALLS_PER_OVER));
    const paired = await poll(p);
    expect(airedIds(paired.sponsorPlan)).toEqual([sponsorMomentId(redo.seq, MINOR)]);
    expect(idsOf(await assignmentsOf(p)), "the aired major and the redo's own minor").toEqual(sorted([sponsorMomentId(pClosing.seq, MAJOR), sponsorMomentId(redo.seq, MINOR)]));
    expectNoRoots(paired.recent, "an undo and a re-record names no link");
    ran.push("LC6b");
  });

  it("LC7 a correction opens a break that did not exist (R60): ONE new assignment at the original's seq", async () => {
    // A wide is not a legal ball (Law 17.1), so the over's sixth ball as a wide opens no break; replaced by a legal dot it
    // closes the over.
    const r = await cricketRig(4);
    await openOver(r, BALLS_PER_OVER - 1);
    const wide = await ball(r, delivery(r, BALLS_PER_OVER, { runs: { bat: 0, extras: { kind: "wide", runs: 1 } } }));
    const before = await poll(r);
    expect(airedIds(before.sponsorPlan), "premise: the wide opened no break").toEqual([]);
    expect(await assignmentsOf(r), "premise: no assignment yet").toEqual([]);

    const out = await correct(r, wide, "cricket.ball", delivery(r, BALLS_PER_OVER));
    const after = await poll(r);
    const wantId = sponsorMomentId(wide.seq, MINOR);
    expect(out.seq).not.toBe(wide.seq);
    expect(airedIds(after.sponsorPlan), "the new break airs at the original's seq").toEqual([wantId]);
    expect(openedOf(after.sponsorPlan), "I1: opened by the replacement's OWN seq").toEqual([[wantId, out.seq]]);
    const rows = await assignmentsOf(r);
    expect(rows, "ONE new assignment row for that break").toEqual([
      { seq: wide.seq, moment_id: wantId, break_kind: MINOR, style: SPONSOR_STYLE_BY_TIER[SPONSOR_TIER], hold_ms: SPONSOR_HOLD_MS_BY_SIZE[breakSizeOf(NATURAL, MINOR)] },
    ]);
    expect(idsOf(rows)).not.toContain(sponsorMomentId(out.seq, MINOR));
    const again = await poll(r);
    expect(again.sponsorPlan?.airings, "a second read serves the same airing and writes nothing").toHaveLength(1);
    expect(openedOf(again.sponsorPlan), "I1: and still names the replacement once the row is stored").toEqual([[wantId, out.seq]]);
    expect(await assignmentsOf(r)).toHaveLength(1);

    // THE PAIR: an undo and a re-record is a new break at its own seq.
    const p = await cricketRig(4);
    await openOver(p, BALLS_PER_OVER - 1);
    const pWide = await ball(p, delivery(p, BALLS_PER_OVER, { runs: { bat: 0, extras: { kind: "wide", runs: 1 } } }));
    await undo(p, pWide);
    const redo = await ball(p, delivery(p, BALLS_PER_OVER));
    const paired = await poll(p);
    expect(redo.seq).not.toBe(pWide.seq);
    expect(airedIds(paired.sponsorPlan)).toEqual([sponsorMomentId(redo.seq, MINOR)]);
    expect(openedOf(paired.sponsorPlan), "pair: no opener").toEqual([[sponsorMomentId(redo.seq, MINOR), null]]);
    expect(idsOf(await assignmentsOf(p)), "its own row").toEqual([sponsorMomentId(redo.seq, MINOR)]);
    expectNoRoots(paired.recent, "an undo and a re-record names no link");
    ran.push("LC7");
  });

  it("LC8 minor → MAJOR (R60a): the major has its OWN row at the original's seq; the minor's aired row is kept — two rows at that seq", async () => {
    // Two a side: the over's closing ball is a dot (the over's end, minor); replaced by the all-out wicket it ends the
    // innings too, and the major wins the event (P1).
    const r = await cricketRig(2);
    const balls = await openOver(r, BALLS_PER_OVER);
    const closing = balls.at(-1)!;
    const minorId = sponsorMomentId(closing.seq, MINOR);
    const majorId = sponsorMomentId(closing.seq, MAJOR);
    const first = await poll(r);
    expect(breakSizeOf(NATURAL, MINOR), "premise: the first break is the smaller").toBe("minor");
    expect(airedIds(first.sponsorPlan), "premise: the dot opened the over's end").toEqual([minorId]);
    await air(r, first.sponsorPlan, closing.seq, MINOR);

    const out = await correct(r, closing, "cricket.ball", delivery(r, BALLS_PER_OVER, { wicket: bowled(r) }));
    const after = await poll(r);
    expect(out.seq).not.toBe(closing.seq);
    expect(breakSizeOf(NATURAL, MAJOR), "premise: the replacement's break is the larger").toBe("major");
    expect(airedIds(after.sponsorPlan), "the plan serves the major: it is the break the event opens now").toEqual([majorId]);
    expect(openedOf(after.sponsorPlan), "I1: the major was opened by the replacement's OWN seq").toEqual([[majorId, out.seq]]);
    const rows = await assignmentsOf(r);
    expect(rows.map((x) => x.seq), "two rows at the original's seq, one per break").toEqual([closing.seq, closing.seq]);
    expect(idsOf(rows)).toEqual(sorted([minorId, majorId]));
    const major = rows.find((x) => x.moment_id === majorId)!;
    expect(major).toMatchObject({ break_kind: MAJOR, style: SPONSOR_STYLE_BY_TIER[SPONSOR_TIER], hold_ms: SPONSOR_HOLD_MS_BY_SIZE[breakSizeOf(NATURAL, MAJOR)] });
    expect(rows.find((x) => x.moment_id === minorId), "the minor's aired row is kept").toMatchObject({ break_kind: MINOR });
    expect(await airingIdsOf(r), "the minor's proof of play is never deleted").toEqual([minorId]);
    expect(idsOf(rows)).not.toContain(sponsorMomentId(out.seq, MAJOR));

    // THE PAIR: an undo and a re-record is a new major at its own seq beside the aired minor.
    const p = await cricketRig(2);
    const pBalls = await openOver(p, BALLS_PER_OVER);
    const pClosing = pBalls.at(-1)!;
    await air(p, (await poll(p)).sponsorPlan, pClosing.seq, MINOR);
    await undo(p, pClosing);
    const redo = await ball(p, delivery(p, BALLS_PER_OVER, { wicket: bowled(p) }));
    const paired = await poll(p);
    expect(redo.seq).not.toBe(pClosing.seq);
    expect(airedIds(paired.sponsorPlan)).toEqual([sponsorMomentId(redo.seq, MAJOR)]);
    expect(idsOf(await assignmentsOf(p)), "the aired minor and the redo's own major").toEqual(sorted([sponsorMomentId(pClosing.seq, MINOR), sponsorMomentId(redo.seq, MAJOR)]));
    expectNoRoots(paired.recent, "an undo and a re-record names no link");
    ran.push("LC8");
  });

  it("the block checked every row, once each (anti-vacuity: zero checked is a failure)", () => {
    expect([...ran].sort()).toEqual([...ROWS].sort());
  });
});
