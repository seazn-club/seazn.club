// W6 double elimination, app PR A, Task 4 (RB6-B1, B2, B3, B4, B5, E6; rulings 299, 305(c), 264): Generate marks the draw's dead seats, and a
// line with a draw-dead seat is never scheduled. Plain draw path only (the fed path is Task 5).
//
// Every expected set is the REFERENCE's (`packages/reference` `doubleElimDeadLines`, written from the rulebook by a separate hand), mapped
// to the stored `ext_key` (`LB a.b` is `lb-r{a-1}-i{b-1}`); nothing is typed from what the app stores. Each set test prints how many lines
// it checked and fails when that is zero (anti-vacuity). Real Postgres for the usecase tests (skipped without DATABASE_URL); the pure
// adapter and guard tests run without one.
// single-sport notes: badminton carries the bracket cases (the bracket reads no sport field); the second sport (the registry's first
// team-default one) repeats the n=5 set case, the stored marks and the withdrawal.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-dead-seats.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { isDrawMark } from "@/lib/draw-dead-seats";
import { isByeLine } from "@/lib/bye-line";
import type { AuthCtx } from "@/server/api-v1/auth";
import { bracketStageIsDecided } from "@/server/engine-db/competition";
import { fixtureRow, playBadminton, post, rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { applySchedule, autoSchedule, putScheduleSettings, startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { drawDeadSeatsOfGen, drawLinesOfGen, generate, walkoverDepartedQualifiers } from "../stages/generators";
import type { GenFixture } from "../stages/types";
import { createCourt, createVenue } from "../venues";
import { withdrawEntrantCascade } from "../withdrawal";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// ─── the rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The second sport: the first engine sport (registry order) whose entrants are teams. */
function secondSport(): string {
  const m = builtinModules.find((x) => x.entrantModel?.defaultKind === "team");
  if (m === undefined) throw new Error("premise: the engine declares no team sport");
  return m.key;
}
const SECOND_SPORT = secondSport();

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  entrants: string[];
  stageId: string;
}

/** A pro org, a division of `n` seeded entrants, two courts with saved schedule settings, and one generated `double_elim` stage. */
async function rig(n: number, opts: { sport?: string; generate?: boolean } = {}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 dead " + suffix, visibility: "private", branding: {} });
  const sport = opts.sport ?? "badminton";
  const m = builtinModules.find((x) => x.key === sport)!;
  const variant = Object.keys(m.variants)[0]!;
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: sport,
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  const kind = m.entrantModel?.defaultKind ?? "individual";
  const created = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind, display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
  );
  const venue = await createVenue(auth, { name: "Main " + suffix, sort: 0 });
  const courts = [
    (await createCourt(auth, venue.id, { name: "Court 1", sort: 0, tags: [] })).id,
    (await createCourt(auth, venue.id, { name: "Court 2", sort: 1, tags: [] })).id,
  ];
  await putScheduleSettings(auth, division.id, {
    config: { startAt: "2030-08-01T09:00:00.000Z", matchMinutes: 30, gapMinutes: 0, courts, perEntrantMinRest: 0, blackouts: [], sessionWindows: [] },
    tz: "UTC",
  });
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null });
  if (opts.generate !== false) await generateStageFixtures(auth, stage!.id);
  return { auth, divisionId: division.id, entrants: created.map((e) => e.id), stageId: stage!.id };
}

/** BUILD the whole stage and apply it, the way the Schedule tab's "Build" does (template-placement-sweep.test.ts:316-318). */
async function buildAndApply(auth: AuthCtx, stageId: string): Promise<number> {
  const build = await autoSchedule(auth, stageId, { only_unlocked: false, mode: "build" });
  await applySchedule(auth, stageId, {
    assignments: build.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })),
    source: "auto",
  });
  return build.assignments.length;
}

interface Line {
  ext_key: string;
  status: string;
  outcome: unknown;
  court_id: string | null;
  scheduled_at: Date | null;
  home: string | null;
  away: string | null;
  home_label: { key?: string; params?: unknown } | null;
  away_label: { key?: string; params?: unknown } | null;
}
const linesOf = (stageId: string) =>
  sql<Line[]>`
    select ext_key, status, outcome, court_id, scheduled_at, home_entrant_id as home, away_entrant_id as away,
           home_slot_label as home_label, away_slot_label as away_label
      from fixtures where stage_id = ${stageId} order by round_no, seq_in_round, ext_key`;

/** The stored name of the rulebook's `LB a.b`. */
const lbKey = (round: number, game: number) => `lb-r${round - 1}-i${game - 1}`;
/** The reference's dead lines for n, as `{ext_key -> 1 | 2}`. */
const referenceDead = (n: number) => new Map(doubleElimDeadLines(n).map((d) => [lbKey(d.round, d.game), d.dead]));
const marksOf = (l: Line) => (isDrawMark(l.home_label) ? 1 : 0) + (isDrawMark(l.away_label) ? 1 : 0);
/** `ext_key:home|away` of every draw-marked seat, sorted. */
const markSet = (lines: readonly Line[]) =>
  lines.flatMap((l) => [isDrawMark(l.home_label) ? `${l.ext_key}:home` : null, isDrawMark(l.away_label) ? `${l.ext_key}:away` : null]).filter((x): x is string => x !== null).sort();
const byeRowOf = (l: Line) => ({
  ext_key: l.ext_key, status: l.status, outcome: l.outcome, home_entrant_id: l.home, away_entrant_id: l.away, home_slot_label: l.home_label, away_slot_label: l.away_label,
});
const scoreEventCount = async (stageId: string, extKey: string) =>
  (await sql<{ n: number }[]>`
    select count(*)::int as n from score_events e join fixtures f on f.id = e.fixture_id where f.stage_id = ${stageId} and f.ext_key = ${extKey}`)[0]!.n;

/** An unplayed line: nothing settled it (status `scheduled` or `abandoned`, no outcome). */
const unplayed = (l: Line) => (l.status === "scheduled" || l.status === "abandoned") && l.outcome === null;
const placed = (l: Line) => l.court_id !== null && l.scheduled_at !== null;

// ─── pure: the adapter and the guard ───────────────────────────────────────────────────────────────────────────────────

const genOf = (n: number): GenFixture[] =>
  generate("double_elim", {}, Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, seed: i + 1 })) as never, new Map());

describe("W6 drawLinesOfGen and the guard (pure)", () => {
  it("X-DE-7 W6 drawLinesOfGen reads a structural bye as a bye and the draw's dead lines come out as the reference's", () => {
    let checked = 0;
    for (const n of [3, 5, 6, 7, 9, 11, 12, 13, 17, 33]) {
      const gen = genOf(n);
      const dead = drawDeadSeatsOfGen("double_elim", gen);
      const ref = referenceDead(n);
      expect(ref.size, `n=${n}: the reference lists dead lines`).toBeGreaterThan(0);
      expect(new Map(dead.lines), `n=${n}: dead lines by ext_key`).toEqual(ref);
      checked += ref.size;
    }
    expect(checked, "anti-vacuity: lines compared").toBeGreaterThan(0);
  });

  it("X-DE-7 W6 a power of two draws no dead seat, and a kind that is not double elimination is never read", () => {
    let checked = 0;
    for (const n of [2, 4, 8, 16, 32]) {
      expect(drawDeadSeatsOfGen("double_elim", genOf(n)).size, `n=${n}`).toBe(0);
      checked++;
    }
    expect(drawDeadSeatsOfGen("knockout", genOf(5)).size, "a non-double-elim kind is not read").toBe(0);
    expect(checked).toBe(5);
  });

  it("W6 the departed-qualifier walkover is not a bye: drawLinesOfGen reads only a one-seated award", () => {
    const gen = genOf(5);
    const lines = drawLinesOfGen(gen);
    expect(lines.length, "anti-vacuity: one line per generated line").toBe(gen.length);
    const byes = lines.filter((l) => l.bye).map((l) => l.id).sort();
    const structural = gen.filter((g) => g.award !== undefined && (g.home === null) !== (g.away === null)).map((g) => g.extKey).sort();
    expect(byes.length, "n=5 draws three byes").toBe(3);
    expect(byes).toEqual(structural);
    // F14 hands a two-seated award to a survivor: that is a departure, never the draw.
    const f14 = gen.map((g) => (g.extKey === "wb-r0-i1" ? { ...g, home: "e4", away: "e5", award: "e5" } : g));
    expect(drawLinesOfGen(f14).find((l) => l.id === "wb-r0-i1")!.bye, "a two-seated award is no bye").toBe(false);
  });

  it("X-DE-7 W6 a departed bye holder at n=5: the draw's dead set is the reference's, read before the departed-qualifier walkover", () => {
    // F14: `walkoverDepartedQualifiers` strips the award from a departed bye holder and voids its line, so a bye read AFTER it would lose
    // that bye. The draw's lines are therefore read from the generator's output BEFORE it (the fed path's order, Task 5).
    const gen = genOf(5);
    const walked = walkoverDepartedQualifiers("s", "double_elim", gen, new Set(["e1"]));
    expect(walked.voided.size, "premise: the departed bye holder's line was voided and its award stripped").toBeGreaterThan(0);
    const ref = new Map(doubleElimDeadLines(5).map((d) => [lbKey(d.round, d.game), d.dead]));
    expect(new Map(drawDeadSeatsOfGen("double_elim", gen).lines), "before F14: the reference's n=5 set").toEqual(ref);
    // differential: read after F14 the stripped bye is lost and the set is not the reference's.
    expect(new Map(drawDeadSeatsOfGen("double_elim", walked.gen).lines), "after F14 the set differs").not.toEqual(ref);
  });

  it("X-DE-7 W6 a double elimination with byes that draws no dead seat is refused by name", () => {
    // The guard (an assumption made an assertion): a double elimination with a structural bye and a losers'-bracket line must give a
    // dead seat. A doctored draw reaches it: the byes are kept, the loser feeds are cut.
    const doctored = genOf(5).map((g) => {
      const { homeFrom, awayFrom, ...rest } = g;
      void homeFrom;
      void awayFrom;
      return rest;
    });
    expect(doctored.some((g) => g.award !== undefined), "premise: the doctored draw keeps its byes").toBe(true);
    expect(doctored.some((g) => g.lane === "LB"), "premise: it keeps a losers'-bracket line").toBe(true);
    expect(() => drawDeadSeatsOfGen("double_elim", doctored)).toThrow("a double elimination with byes drew no dead seat");
  });
});

// ─── usecases ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Generate, BUILD, apply; then the lines the reference names hold no time and no court, and every other unplayed line holds both. */
async function expectDeadLinesUnplaced(n: number, sport: string): Promise<{ checked: number; ref: ReadonlyMap<string, 1 | 2> }> {
  const r = await rig(n, { sport });
  const assigned = await buildAndApply(r.auth, r.stageId);
  const lines = await linesOf(r.stageId);
  const ref = referenceDead(n);
  expect(ref.size, `n=${n}: the reference lists dead lines (printed ${ref.size})`).toBeGreaterThan(0);
  expect(assigned, `n=${n}: BUILD placed something`).toBeGreaterThan(0);
  const open = lines.filter(unplayed);
  const unplaced = open.filter((l) => !placed(l)).map((l) => l.ext_key).sort();
  expect(unplaced, `n=${n} ${sport}: the unplaced unplayed lines are the reference's dead lines`).toEqual([...ref.keys()].sort());
  for (const k of ref.keys()) {
    const l = lines.find((x) => x.ext_key === k)!;
    expect(l.court_id, `${k} holds no court`).toBeNull();
    expect(l.scheduled_at, `${k} holds no time`).toBeNull();
  }
  const rest = open.filter((l) => !ref.has(l.ext_key));
  expect(rest.length, `n=${n}: some other unplayed line exists, so "everything else is placed" is not vacuous`).toBeGreaterThan(0);
  for (const l of rest) expect(placed(l), `n=${n} ${sport}: ${l.ext_key} holds a time and a court`).toBe(true);
  expect(assigned, `n=${n}: BUILD placed exactly the lines that are not dead`).toBe(rest.length);
  return { checked: ref.size + rest.length, ref };
}

describe("W6 dead seats: scheduling", () => {
  // differential: today lb-r0-i0 and lb-r1-i1 take a court (Task 1 observation 1)
  for (const n of [5, 6, 7, 9]) {
    it.skipIf(!HAS_DB)(`X-DE-8 W6 dead seats n=${n}: exactly the reference's lines hold no time and no court, and every other unplayed line is placed`, async () => {
      const { checked, ref } = await expectDeadLinesUnplaced(n, "badminton");
      expect(checked, "anti-vacuity: lines checked").toBeGreaterThan(0);
      if (n === 5) expect([...ref.values()].sort(), "n=5: three dead lines, two with one dead seat and one void").toEqual([1, 1, 2]);
      if (n === 9) expect(doubleElimDeadLines(9).some((d) => d.round >= 2), "n=9: a dead line is reached only through a winner edge").toBe(true);
    }, 240_000);
  }

  it.skipIf(!HAS_DB)("X-DE-8 W6 dead seats n=5 in a second sport: the same set holds no time and no court", async () => {
    const { checked } = await expectDeadLinesUnplaced(5, SECOND_SPORT);
    expect(checked).toBeGreaterThan(0);
  }, 240_000);

  it.skipIf(!HAS_DB)("X-DE-7 W6 dead seats n=8: a power of two marks nothing", async () => {
    // pin (named): a field that fills its frame has no bye and no dead seat (RB6-B1).
    const r = await rig(8);
    const assigned = await buildAndApply(r.auth, r.stageId);
    const lines = await linesOf(r.stageId);
    expect(lines.length, "anti-vacuity: the draw has lines").toBeGreaterThan(0);
    expect(lines.reduce((s, l) => s + marksOf(l), 0), "zero draw marks").toBe(0);
    expect(lines.filter((l) => l.status === "abandoned").length, "zero void lines").toBe(0);
    const open = lines.filter(unplayed);
    expect(open.length, "every line is unplayed").toBe(lines.length);
    for (const l of open) expect(placed(l), `${l.ext_key} is placed`).toBe(true);
    expect(assigned).toBe(open.length);
  }, 240_000);
});

describe("W6 dead seats: the stored marks", () => {
  for (const sport of ["badminton", SECOND_SPORT]) {
    it.skipIf(!HAS_DB)(`X-DE-7 W6 dead seats: the stored marks at n=5 (${sport})`, async () => {
      const r = await rig(5, { sport });
      const lines = await linesOf(r.stageId);
      const ref = referenceDead(5);
      let checked = 0;
      for (const l of lines) {
        expect(marksOf(l), `${l.ext_key}: draw marks on the line = the reference's dead count`).toBe(ref.get(l.ext_key) ?? 0);
        checked++;
      }
      const total = [...ref.values()].reduce((s, v) => s + v, 0);
      expect(total, "the rulebook's n=5: 1 + 2 + 1 dead seats").toBe(4);
      expect(lines.reduce((s, l) => s + marksOf(l), 0), "no other label in the stage is a draw mark").toBe(total);
      expect(checked, "anti-vacuity: every stored line checked").toBe(lines.length);
      // the void line: both seats are marks, nothing else is written on it
      const voidKey = [...ref].find(([, v]) => v === 2)![0];
      const v = lines.find((l) => l.ext_key === voidKey)!;
      expect(v.status).toBe("abandoned");
      expect(v.outcome).toBeNull();
      expect([v.home, v.away]).toEqual([null, null]);
      expect(isDrawMark(v.home_label) && isDrawMark(v.away_label), "both seats of the void line are marks").toBe(true);
      expect(await scoreEventCount(r.stageId, voidKey), "no score event on a void line").toBe(0);
      // a one-dead line is a bye line to the one predicate, with no predicate edit (RB6-B4)
      const oneDead = lines.find((l) => ref.get(l.ext_key) === 1)!;
      expect(oneDead.status).toBe("scheduled");
      expect(isByeLine(byeRowOf(oneDead))).toBe(true);
    }, 240_000);
  }

  it.skipIf(!HAS_DB)("X-DE-7 W6 n=3: LB 1.1 is marked, the LB final is not", async () => {
    // the dead-seat mapping at the smallest frame: marks = 1.
    const r = await rig(3);
    await buildAndApply(r.auth, r.stageId);
    const lines = await linesOf(r.stageId);
    const ref = referenceDead(3);
    expect([...ref]).toEqual([["lb-r0-i0", 1]]);
    expect(lines.reduce((s, l) => s + marksOf(l), 0), "one mark in the stage").toBe(1);
    const lb11 = lines.find((l) => l.ext_key === "lb-r0-i0")!;
    expect(marksOf(lb11), "LB 1.1 carries one mark").toBe(1);
    expect(placed(lb11), "LB 1.1 takes no slot").toBe(false);
    for (const k of ["lb-r1-i0", "gf"]) expect(placed(lines.find((l) => l.ext_key === k)!), `${k} is placed`).toBe(true);
  }, 240_000);

  it.skipIf(!HAS_DB)("X-DE-7 W6 Generate twice writes nothing the second time", async () => {
    const r = await rig(5);
    const before = await linesOf(r.stageId);
    await generateStageFixtures(r.auth, r.stageId);
    const after = await linesOf(r.stageId);
    expect(before.length, "anti-vacuity: lines present").toBeGreaterThan(0);
    expect(after.length, "row count unchanged").toBe(before.length);
    expect(after, "labels, statuses and seats byte-equal").toEqual(before);
    expect(markSet(after).length, "the marks are still there").toBe(4);
  }, 240_000);

  it.skipIf(!HAS_DB)("X-DE-7 W6 a live entrant reaching a draw bye advances with no win credited", async () => {
    // n=7: lb-r0-i0 holds one mark; its live seat is fed by wb-r0-i1's loser. The script plays wb-r0-i1 as a HOME win, so the loser is the
    // AWAY seat read before the play (taken from the script, never from the stored outcome).
    const r = await rig(7);
    await startDivision(r.auth, r.divisionId);
    const wb = (await rowsOf(r.stageId)).find((f) => f.ext_key === "wb-r0-i1")!;
    expect(wb.away_entrant_id, "premise: wb-r0-i1 is seated").not.toBeNull();
    const scriptedLoser = wb.away_entrant_id!;
    await playBadminton(r.auth, wb.id, true);
    const lb = (await rowsOf(r.stageId)).find((f) => f.ext_key === "lb-r0-i0")!;
    expect(lb.status).toBe("forfeited");
    expect(lb.outcome?.kind).toBe("award");
    expect(lb.outcome?.reason).toBe("bye");
    expect(lb.outcome?.loser ?? null, "a bye names no loser").toBeNull();
    expect(lb.outcome?.winner, "the scripted loser is the one awarded").toBe(scriptedLoser);
    expect(await scoreEventCount(r.stageId, "lb-r0-i0"), "no score event").toBe(0);
    const next = (await rowsOf(r.stageId)).find((f) => f.ext_key === "lb-r1-i0")!;
    expect([next.home_entrant_id, next.away_entrant_id], "the entrant sits in the next losers' line").toContain(scriptedLoser);
  }, 240_000);

  it.skipIf(!HAS_DB)("X-DE-7 W6 a winner-edge dead seat at n=5: lb-r1-i1's mark sits on the seat the void line feeds, and the arriving loser is awarded", async () => {
    // lb-r1-i1 (LB 2.2) is fed on one seat by the WINNER of the void lb-r0-i1 (a dead seat) and on the other by the LOSER of a WB round 2 game.
    // Which seat is which comes from the stored feed edges (the generator's own declarations). W6 app PR B Task 0 (X-LE-16 family; engine 11,
    // crossed drops): this test used to TYPE the feeder as `wb-r1-i1` (a straight drop, WB 2.i -> LB 2.i). RB6-X2 reverses WB round 2 on a
    // frame of 8 (G = 2, c = 0: the loser of WB 2.i lands in LB 2.(G+1-i)), so LB 2.2 takes the loser of WB 2.1 = `wb-r1-i0`, and that game
    // is not seated until the one real round-1 game (4 v 5, `wb-r0-i1`) is played. The feeder is read off the stored edge and pinned against the
    // rulebook's own cell (typed from RB6-X2 above, never from the generator); the script plays the 4 v 5 game, then the feeder, as home wins.
    const r = await rig(5);
    await startDivision(r.auth, r.divisionId);
    const rows = await rowsOf(r.stageId);
    const by = (k: string) => rows.find((f) => f.ext_key === k)!;
    const voidFeeder = by("lb-r0-i1");
    const target = by("lb-r1-i1");
    const feeders = rows.filter((f) => f.loser_to_fixture === target.id);
    expect(feeders.map((f) => f.ext_key), "premise: exactly one line feeds lb-r1-i1 by its loser, and it is the one RB6-X2 names (WB 2.1)").toEqual(["wb-r1-i0"]);
    const feeder0 = feeders[0]!;
    expect(voidFeeder.winner_to_fixture, "premise: the void line feeds lb-r1-i1 by its winner").toBe(target.id);
    const deadSlot = voidFeeder.winner_to_slot!;
    const liveSlot = feeder0.loser_to_slot!;
    expect(deadSlot, "the two edges name different seats").not.toBe(liveSlot);
    expect(feeder0.home_entrant_id && feeder0.away_entrant_id, "premise: WB 2.1 is NOT seated until the 4 v 5 game is played").toBeFalsy();
    await playBadminton(r.auth, (await liveFeeder(r)).id, true);
    const wb = (await rowsOf(r.stageId)).find((f) => f.id === feeder0.id)!;
    expect(wb.home_entrant_id && wb.away_entrant_id, "premise: WB 2.1 is seated once the 4 v 5 game is decided").toBeTruthy();
    const labelAt = (f: typeof target, slot: number | null) => (slot === 1 ? f.home_slot_label : f.away_slot_label);
    expect(isDrawMark(labelAt(target, deadSlot)), "the mark is on the seat the void line feeds").toBe(true);
    expect(isDrawMark(labelAt(target, liveSlot)), "the live seat carries no mark").toBe(false);
    const scriptedLoser = wb.away_entrant_id!;
    await playBadminton(r.auth, wb.id, true);
    const after = await rowsOf(r.stageId);
    const lb = after.find((f) => f.ext_key === "lb-r1-i1")!;
    expect(lb.status).toBe("forfeited");
    expect(lb.outcome?.kind).toBe("award");
    expect(lb.outcome?.reason, "a draw bye, not a withdrawal walkover").toBe("bye");
    expect(lb.outcome?.loser ?? null).toBeNull();
    expect(lb.outcome?.winner, "the arriving loser is awarded").toBe(scriptedLoser);
    const nextLb = after.find((f) => f.id === lb.winner_to_fixture)!;
    expect([nextLb.home_entrant_id, nextLb.away_entrant_id], "and advances").toContain(scriptedLoser);
    expect(await scoreEventCount(r.stageId, "lb-r1-i1"), "no score event").toBe(0);
  }, 240_000);

  it.skipIf(!HAS_DB)("X-DE-7 W6 a take-back of the result that fed a one-dead line leaves the draw mark and the line a bye line", async () => {
    // n=7, the arrival case above, then the feeding result is voided (the take-back): the line goes back to waiting, it is no departure.
    const r = await rig(7);
    await startDivision(r.auth, r.divisionId);
    const wb = (await rowsOf(r.stageId)).find((f) => f.ext_key === "wb-r0-i1")!;
    const scriptedLoser = wb.away_entrant_id!;
    await playBadminton(r.auth, wb.id, true);
    const before = (await linesOf(r.stageId)).find((l) => l.ext_key === "lb-r0-i0")!;
    expect(before.status, "premise: the line was awarded").toBe("forfeited");
    const [last] = await sql<{ id: string }[]>`
      select e.id from score_events e where e.fixture_id = ${wb.id} and e.type = 'badminton.game.summary'
         and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
       order by e.seq desc limit 1`;
    await post(r.auth, wb.id, "core.void", { event_id: last!.id });
    expect((await fixtureRow(wb.id)).status, "premise: the result is taken back").not.toBe("decided");
    const lines = await linesOf(r.stageId);
    const lb = lines.find((l) => l.ext_key === "lb-r0-i0")!;
    expect(lb.status, "the line waits again").toBe("scheduled");
    expect(lb.outcome).toBeNull();
    expect(marksOf(lb), "the draw mark is still there").toBe(1);
    expect(isByeLine(byeRowOf(lb)), "and the line is still a bye line").toBe(true);
    expect(lb.home ?? lb.away, "nobody holds the released seat").toBeNull();
    const next = lines.find((l) => l.ext_key === "lb-r1-i0")!;
    expect([next.home, next.away], "the advanced entrant is released from the next line").not.toContain(scriptedLoser);
    expect(markSet(lines).length, "no other mark moved").toBe(1);
  }, 240_000);
});

// ─── the sequence cases ────────────────────────────────────────────────────────────────────────────────────────────────

/** n=5: the line `wb-r0-i1` is the one real round-1 game (4 v 5); its loser feeds `lb-r0-i0`'s live seat. */
async function liveFeeder(r: Rig) {
  const wb = (await rowsOf(r.stageId)).find((f) => f.ext_key === "wb-r0-i1")!;
  expect(wb.home_entrant_id, "premise: wb-r0-i1 is a seated match").not.toBeNull();
  expect(wb.away_entrant_id, "premise: wb-r0-i1 is a seated match").not.toBeNull();
  return wb;
}

describe("W6 dead seats: sequences", () => {
  for (const sport of ["badminton", SECOND_SPORT]) {
    it.skipIf(!HAS_DB)(`W6 the entrant heading for a draw bye withdraws: the line is void, never a double walkover (${sport})`, async () => {
      // Product path: n=5, Start, an entrant of wb-r0-i1 withdraws before it is played (the walkover names them as the loser, RB6-B5).
      // The cascade reaches this end state through the loser feed (no departure stamp is written), so the stamped state the next test builds
      // is not reachable here; this one pins the marks surviving the withdrawal and the line ending void. (Killed by the plain-label mutant.)
      const r = await rig(5, { sport });
      await startDivision(r.auth, r.divisionId);
      const wb = await liveFeeder(r);
      const leaver = wb.home_entrant_id!;
      await withdrawEntrantCascade(r.auth, leaver, {});
      const rows = await rowsOf(r.stageId);
      const line = rows.find((f) => f.ext_key === "lb-r0-i0")!;
      const marks = [line.home_slot_label, line.away_slot_label].filter((l) => isDrawMark(l)).length;
      expect(marks, "premise: the line still carries its one draw mark").toBe(1);
      expect(line.outcome?.kind ?? null, "never a double walkover").not.toBe("double_walkover");
      expect(line.status, "the line is void").toBe("abandoned");
      expect(line.outcome, "a void line has no outcome").toBeNull();
      expect(await scoreEventCount(r.stageId, "lb-r0-i0")).toBe(0);
    }, 240_000);
  }

  it.skipIf(!HAS_DB)("W6 a draw-marked seat beside a departed loser's stamped seat is void, never a double walkover (raw SQL)", async () => {
    // differential: guards the new reading; with the marks written and seatDeparted unchanged this line is a double walkover.
    // raw SQL: the product's withdrawal settles the line through the loser feed, never writing the departure stamp
    // (`stampDepartedSeat`), so the state the resolver meets (a draw mark on one seat, the stamp on the other) is built directly
    // and the resolver is asked. (Killed by reverting seatDeparted's argument.)
    const r = await rig(5);
    await startDivision(r.auth, r.divisionId);
    const [lb] = await sql<{ id: string; away_slot_label: unknown; home_slot_label: unknown }[]>`
      select id, home_slot_label, away_slot_label from fixtures where stage_id = ${r.stageId} and ext_key = 'lb-r0-i0'`;
    const markedHome = isDrawMark(lb!.home_slot_label);
    expect(markedHome !== isDrawMark(lb!.away_slot_label), "premise: exactly one seat is the draw mark").toBe(true);
    const liveSide = markedHome ? "away" : "home";
    const stamp = sql.json({ key: "bracket.slot.bye", params: {} } as never);
    if (liveSide === "away") await sql`update fixtures set away_slot_label = ${stamp} where id = ${lb!.id}`;
    else await sql`update fixtures set home_slot_label = ${stamp} where id = ${lb!.id}`;
    const { resolveBracketSeats } = await import("../stages/bracket-seats");
    await sql.begin(async (tx) => {
      await resolveBracketSeats(tx as never, r.stageId);
    });
    const after = await fixtureRow(lb!.id);
    expect(after.outcome?.kind ?? null, "never a double walkover").not.toBe("double_walkover");
    expect(after.status, "void").toBe("abandoned");
    expect(after.outcome).toBeNull();
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 a WB withdrawal after Start, then Reinstate, moves no draw mark", async () => {
    const r = await rig(5);
    const before = markSet(await linesOf(r.stageId));
    expect(before.length, "anti-vacuity: four marks to keep").toBe(4);
    await startDivision(r.auth, r.divisionId);
    const wb = await liveFeeder(r);
    const leaver = wb.home_entrant_id!;
    await withdrawEntrantCascade(r.auth, leaver, {});
    const between = await linesOf(r.stageId);
    const walked = between.find((l) => l.ext_key === "wb-r0-i1")!;
    // ruling 264: a withdrawal's seat keeps its walkover, written `withdrew` and naming the loser; it is NOT a draw mark.
    expect((walked.outcome as { reason?: string; loser?: string } | null)?.reason).toBe("withdrew");
    expect((walked.outcome as { loser?: string } | null)?.loser).toBe(leaver);
    expect(markSet(between), "the draw marks are unchanged by the withdrawal").toEqual(before);
    await patchEntrant(r.auth, leaver, { status: "registered" });
    const after = await linesOf(r.stageId);
    expect(markSet(after), "the draw marks are unchanged by the reinstatement").toEqual(before);
    // (Reinstate does not reverse a bracket walkover today: wb-r0-i1 stays forfeited. Not this task's to change; the marks are the claim.)
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 the completion read does not throw after Generate, a withdrawal and a reinstatement", async () => {
    const r = await rig(5);
    const read = async () => sql.begin((tx) => bracketStageIsDecided(tx as never, r.stageId));
    expect(await read(), "after Generate").toBe(false);
    await startDivision(r.auth, r.divisionId);
    const wb = await liveFeeder(r);
    await withdrawEntrantCascade(r.auth, wb.home_entrant_id!, {});
    expect(await read(), "after the withdrawal").toBe(false);
    await patchEntrant(r.auth, wb.home_entrant_id!, { status: "registered" });
    expect(await read(), "after the reinstatement").toBe(false);
  }, 240_000);
});
