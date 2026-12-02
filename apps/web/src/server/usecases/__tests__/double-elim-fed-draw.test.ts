// W6 double elimination, app PR A, Task 5 (RB6-B3 "...or by the draw of a stage fed from an earlier one", B4): the FED draw writes the draw
// marks, and a draw mark is never "awaits the seed draw".
//
// "Fed" means two doors, and both are driven here through the real usecases:
//   - a `timing: "setup"` stage (`writeProgressionSetupFixtures`): drawn over synthetic seats BEFORE anyone qualified, settled at the confirm;
//   - a stage drawn from a frozen `config.qualified` list (`generateStageFixtures`, F14): drawn over the FULL qualification list, so a departed
//     qualifier still holds the seat the published draw gave them. This door shares Generate's insert with the plain path.
//
// Every expected set is the REFERENCE's (`packages/reference` `doubleElimDeadLines`, written from the rulebook by a separate hand) for the DRAWN
// field size, mapped to the stored `ext_key` (`LB a.b` is `lb-r{a-1}-i{b-1}`); nothing is typed from what the app stores. Every set test prints how
// many lines it checked and fails when that is zero (anti-vacuity). Real Postgres for the usecase tests (skipped without DATABASE_URL).
// single-sport notes: generic carries the confirm cases (the league feeding the stage needs a cheap result writer); the stored-marks case and the
// F14 case repeat on the registry's first team sport, because the bracket reads no sport field and the marks must not either.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-fed-draw.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { isDrawMark } from "@/lib/draw-dead-seats";
import { isByeLine } from "@/lib/bye-line";
import type { AuthCtx } from "@/server/api-v1/auth";
import { appendEvent } from "@/server/engine-db";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { getCompetitionDesk } from "../competition-desk";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { applySchedule, autoSchedule, putScheduleSettings, startDivision } from "../schedule";
import { completeStage, confirmSeedProposal, createStages, generateStageFixtures, getSeedProposal } from "../stages";
import { drawDeadSeatsOfGen, generate } from "../stages/generators";
import { createCourt, createVenue } from "../venues";
import { withdrawEntrantCascade } from "../withdrawal";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// ─── the rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────

interface SportPick {
  sport_key: string;
  variant_key: string;
  config: Record<string, unknown>;
  kind: "individual" | "team";
}
const GENERIC: SportPick = { sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG, kind: "individual" };
/** The second sport: the first engine sport (registry order) whose entrants are teams. */
function secondSport(): SportPick {
  const m = builtinModules.find((x) => x.entrantModel?.defaultKind === "team");
  if (m === undefined) throw new Error("premise: the engine declares no team sport");
  const variant = Object.keys(m.variants)[0]!;
  return { sport_key: m.key, variant_key: variant, config: m.variants[variant] as Record<string, unknown>, kind: "team" };
}
const SECOND = secondSport();

interface Base {
  auth: AuthCtx;
  competitionId: string;
  divisionId: string;
  entrants: { id: string; display_name: string }[];
}

/** A pro org, one division of `n` seeded entrants (E1..En, seed i), two courts and saved schedule settings. */
async function base(n: number, sport: SportPick): Promise<Base> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 fed " + suffix, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: sport.sport_key,
    variant_key: sport.variant_key,
    config: sport.config,
  });
  const entrants = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind: sport.kind, display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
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
  return { auth, competitionId: comp.id, divisionId: division.id, entrants: entrants.map((e) => ({ id: e.id, display_name: e.display_name })) };
}

interface SetupRig extends Base {
  leagueId: string;
  finalsId: string;
}

/** A league of six feeding a double elimination of the top five, `timing: "setup"`; the division is started and the finals drawn day-one. */
async function setupRig(sport: SportPick = GENERIC, take = 5): Promise<SetupRig> {
  const b = await base(6, sport);
  const [league] = await createStages(b.auth, b.divisionId, { seq: 1, kind: "league", name: "League", config: {}, progression: null });
  const [finals] = await createStages(b.auth, b.divisionId, {
    seq: 2,
    kind: "double_elim",
    name: "Finals",
    config: {},
    progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: take }] }], placement: "rank_order", timing: "setup" },
  });
  await generateStageFixtures(b.auth, league!.id);
  await startDivision(b.auth, b.divisionId);
  await generateStageFixtures(b.auth, finals!.id);
  return { ...b, leagueId: league!.id, finalsId: finals!.id };
}

/** Play the generic league (the lower seed number wins every game), complete it, and return the finals' seed proposal id. */
async function playLeagueAndComplete(r: SetupRig): Promise<string> {
  const lf = await sql<{ id: string; h: string; a: string }[]>`
    select f.id, h.display_name as h, a.display_name as a from fixtures f
      join entrants h on h.id = f.home_entrant_id join entrants a on a.id = f.away_entrant_id
     where f.stage_id = ${r.leagueId} order by f.fixture_no`;
  expect(lf.length, "premise: a six-entrant round robin has 15 fixtures").toBe(15);
  for (const f of lf) {
    const homeWins = Number(f.h.slice(1)) < Number(f.a.slice(1));
    await appendEvent(r.auth.orgId, f.id, 0, { type: "core.start", payload: {} });
    await appendEvent(r.auth.orgId, f.id, 1, { type: "generic.result", payload: homeWins ? { p1Score: 2, p2Score: 1 } : { p1Score: 1, p2Score: 2 } });
  }
  const done = await completeStage(r.auth, r.leagueId);
  expect(done.seed_proposal, "premise: completing the league computed the finals' proposal").toBeTruthy();
  return done.seed_proposal!.id;
}

/** BUILD the whole stage and apply it, the way the Schedule tab's "Build" does. */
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
/** The ENGINE's own structural byes for a draw of `n` named E1..En (seed i): the lines it awards over exactly one seat and who holds each. */
const byeLinesOf = (n: number): { ext_key: string; holder: string }[] =>
  generate("double_elim", {}, Array.from({ length: n }, (_, i) => ({ id: `E${i + 1}`, seed: i + 1, swiss_first_round: null })), new Map())
    .filter((g) => g.award !== undefined && (g.home === null) !== (g.away === null))
    .map((g) => ({ ext_key: g.extKey, holder: g.award! }));
const byeHolders = (n: number): string[] => byeLinesOf(n).map((b) => b.holder);
const marksOf = (l: Line) => (isDrawMark(l.home_label) ? 1 : 0) + (isDrawMark(l.away_label) ? 1 : 0);
const markSet = (lines: readonly Line[]) =>
  lines
    .flatMap((l) => [isDrawMark(l.home_label) ? `${l.ext_key}:home` : null, isDrawMark(l.away_label) ? `${l.ext_key}:away` : null])
    .filter((x): x is string => x !== null)
    .sort();
const placed = (l: Line) => l.court_id !== null && l.scheduled_at !== null;
/** An unplayed line: nothing settled it (status `scheduled` or `abandoned`, no outcome). */
const unplayed = (l: Line) => (l.status === "scheduled" || l.status === "abandoned") && l.outcome === null;
const byeRowOf = (l: Line) => ({
  ext_key: l.ext_key, status: l.status, outcome: l.outcome, home_entrant_id: l.home, away_entrant_id: l.away, home_slot_label: l.home_label, away_slot_label: l.away_label,
});

/** The marks a stage stores are exactly the reference's for the DRAWN field of `n`. Returns how many lines were compared. */
function expectMarksAre(lines: readonly Line[], n: number, label: string): number {
  const ref = referenceDead(n);
  expect(ref.size, `${label}: the reference lists dead lines at n=${n}`).toBeGreaterThan(0);
  let checked = 0;
  for (const l of lines) {
    expect(marksOf(l), `${label}: ${l.ext_key}: draw marks on the line = the reference's dead count`).toBe(ref.get(l.ext_key) ?? 0);
    checked++;
  }
  const total = [...ref.values()].reduce((s, v) => s + v, 0);
  expect(markSet(lines).length, `${label}: the stage holds exactly the reference's ${total} marked seats`).toBe(total);
  expect(checked, `${label}: anti-vacuity, every stored line checked`).toBe(lines.length);
  expect(checked).toBeGreaterThan(0);
  return checked;
}

// ─── pure: the setup generator's shape ─────────────────────────────────────────────────────────────────────────────────

describe("W6 fed draw (pure)", () => {
  it("X-DE-7 W6 fed draw: the generator's setup output (slot ids in the seats) yields the reference's dead set at n=5", () => {
    // The setup path draws over synthetic seats (`slot:N` in the seats, as writeProgressionSetupFixtures' generator call returns them).
    const gen = generate("double_elim", {}, Array.from({ length: 5 }, (_, i) => ({ id: `slot:${i + 1}`, seed: i + 1, swiss_first_round: null })), new Map());
    const dead = drawDeadSeatsOfGen("double_elim", gen);
    const ref = referenceDead(5);
    expect(ref.size, "the reference's n=5 set is three lines").toBeGreaterThan(0);
    expect(dead.lines.size, "three dead lines").toBe(ref.size);
    expect(new Map(dead.lines), "by ext_key, the reference's").toEqual(ref);
    expect(dead.size, "four dead seats").toBe([...ref.values()].reduce((s, v) => s + v, 0));
    expect(dead.size).toBeGreaterThan(0);
  });

  // The guard (M-6): a dead seat is unseated. A doctored draw that seats a seed slot on a dead losers'-bracket seat reaches it.
  it("X-DE-7 W6 fed draw: a draw-dead seat that already holds a seat is refused by name", () => {
    const gen = () => generate("double_elim", {}, Array.from({ length: 5 }, (_, i) => ({ id: `slot:${i + 1}`, seed: i + 1, swiss_first_round: null })), new Map());
    const dead = drawDeadSeatsOfGen("double_elim", gen());
    expect(dead.size, "premise: the n=5 draw has dead seats").toBeGreaterThan(0);
    let reached = 0;
    for (const key of dead.seats) {
      const line = key.slice(0, key.lastIndexOf(":"));
      const side = key.slice(key.lastIndexOf(":") + 1);
      const seated = gen().map((g) => (g.extKey === line ? { ...g, [side]: "slot:1" } : g));
      expect(() => drawDeadSeatsOfGen("double_elim", seated), `${key} seated`).toThrow(/is seated/);
      reached++;
    }
    expect(reached, "anti-vacuity: every dead seat of n=5 doctored").toBe(dead.size);
  });
});

// ─── the setup path ────────────────────────────────────────────────────────────────────────────────────────────────────

describe("W6 fed draw: a timing-setup stage", () => {
  for (const sport of [GENERIC, SECOND]) {
    it.skipIf(!HAS_DB)(`X-DE-7 W6 fed draw: the marks are written at setup (${sport.sport_key})`, async () => {
      const r = await setupRig(sport);
      const lines = await linesOf(r.finalsId);
      const ref = referenceDead(5);
      expectMarksAre(lines, 5, "before the confirm");
      const stored = lines.reduce((s, l) => s + marksOf(l), 0);
      expect(stored, "draw marks stored (the rulebook's n=5: 1 + 2 + 1)").toBe(4);
      expect(stored).toBeGreaterThan(0);
      // the two-dead line is void BEFORE the confirm (nothing else has settled it: no resolver runs until the confirm)
      const voidKey = [...ref].find(([, v]) => v === 2)![0];
      const v = lines.find((l) => l.ext_key === voidKey)!;
      expect(v.status, `${voidKey} is void at setup`).toBe("abandoned");
      expect(v.outcome).toBeNull();
      expect([v.home, v.away]).toEqual([null, null]);
      // a one-dead line is a bye line to the one predicate, still scheduled
      const oneDead = lines.filter((l) => ref.get(l.ext_key) === 1);
      expect(oneDead.length, "two one-dead lines at n=5").toBe(2);
      for (const l of oneDead) {
        expect(l.status, l.ext_key).toBe("scheduled");
        expect(isByeLine(byeRowOf(l)), `${l.ext_key} reads as a bye line`).toBe(true);
      }
    }, 240_000);
  }

  it.skipIf(!HAS_DB)("X-DE-7 W6 fed draw: a second setup Generate changes nothing", async () => {
    const r = await setupRig();
    const before = await linesOf(r.finalsId);
    const again = await generateStageFixtures(r.auth, r.finalsId);
    expect(again, "a second Generate answers").toBeDefined();
    const after = await linesOf(r.finalsId);
    expect(after.length, "the same lines").toBe(before.length);
    expect(markSet(after), "the same marks").toEqual(markSet(before));
    expect(markSet(after).length, "anti-vacuity: marks exist").toBeGreaterThan(0);
    expect(after.map((l) => `${l.ext_key}:${l.status}`)).toEqual(before.map((l) => `${l.ext_key}:${l.status}`));
  }, 240_000);

  it.skipIf(!HAS_DB)("X-DE-8 W6 fed draw: none of the three dead lines holds a slot after auto-schedule, every other unplayed line is placed", async () => {
    const r = await setupRig();
    const assigned = await buildAndApply(r.auth, r.finalsId);
    const lines = await linesOf(r.finalsId);
    const ref = referenceDead(5);
    const open = lines.filter(unplayed);
    // Before the confirm the WB structural byes (bye lines, unsettled until a seat is filled) are unplaced too. Which lines they are comes from the
    // ENGINE's own generator output (an award over exactly one seat), never from the stored rows or `isByeLine`: the exact set, three lines at n=5.
    const byeKeys = byeLinesOf(5).map((b) => b.ext_key);
    expect(byeKeys.length, "the engine draws three structural byes at n=5").toBe(3);
    expect(open.length, "every stored line is unplayed before the confirm").toBe(lines.length);
    const unplaced = open.filter((l) => !placed(l)).map((l) => l.ext_key).sort();
    expect(unplaced, "the unplaced unplayed lines are exactly the reference's dead lines plus the engine's structural byes").toEqual([...ref.keys(), ...byeKeys].sort());
    for (const k of ref.keys()) {
      const l = lines.find((x) => x.ext_key === k)!;
      expect(l.court_id, `${k} holds no court`).toBeNull();
      expect(l.scheduled_at, `${k} holds no time`).toBeNull();
    }
    const rest = open.filter((l) => !ref.has(l.ext_key) && !byeKeys.includes(l.ext_key));
    expect(rest.length, "the other unplayed lines: 14 lines - 3 dead - 3 byes").toBe(lines.length - ref.size - byeKeys.length);
    expect(rest.length).toBeGreaterThan(0);
    expect(assigned, "BUILD placed exactly the lines that are neither dead nor a bye").toBe(rest.length);
    for (const l of rest) expect(placed(l), `${l.ext_key} is placed`).toBe(true);
  }, 240_000);

  it.skipIf(!HAS_DB)("X-DE-7 W6 fed draw: before the confirm the stage owes its draw; after it, not, and the marks do not move", async () => {
    const r = await setupRig();
    const proposalId = await playLeagueAndComplete(r);
    const owed = await getCompetitionDesk(r.auth, r.competitionId);
    const d0 = owed.divisions.get(r.divisionId)!;
    expect(d0.needs_draw_stage, "before the confirm the desk's draw row names the stage").not.toBeNull();
    expect(d0.attention.some((a) => a.kind === "needs_draw"), "and the attention row is there").toBe(true);
    const before = await linesOf(r.finalsId);
    expect(markSet(before).length, "marks counted before").toBeGreaterThan(0);

    await confirmSeedProposal(r.auth, r.finalsId, { proposalId });
    const again = await confirmSeedProposal(r.auth, r.finalsId, { proposalId }).then(() => "accepted", (e: unknown) => (e as Error).message);
    expect(again, "a second confirm of the same proposal is refused by name").toMatch(/already filled/);
    const after = await linesOf(r.finalsId);
    expect(markSet(after), "the confirm moves no mark").toEqual(markSet(before));
    expectMarksAre(after, 5, "after the confirm");
    expect(after.find((l) => l.ext_key === lbKey(1, 2))!.status, "the void line is still void").toBe("abandoned");

    const done = await getCompetitionDesk(r.auth, r.competitionId);
    const d1 = done.divisions.get(r.divisionId)!;
    expect(d1.attention.some((a) => a.kind === "needs_draw"), "after the confirm no draw is owed (Review Focus 5)").toBe(false);
    expect(d1.needs_draw_stage, "and the draw row is gone").toBeNull();

    // sequence: the dead lines still take no court once the confirm has filled the seats
    await buildAndApply(r.auth, r.finalsId);
    const placedLines = await linesOf(r.finalsId);
    for (const k of referenceDead(5).keys()) expect(placed(placedLines.find((l) => l.ext_key === k)!), `${k} holds no slot after the confirm`).toBe(false);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-DE-7 W6 fed draw: a qualifier withdrawn before the confirm moves no draw mark", async () => {
    const r = await setupRig();
    const proposalId = await playLeagueAndComplete(r);
    const before = await linesOf(r.finalsId);
    // Rank i of the strict league is E{i} and slot:i of the finals is that rank, so the engine's bye holder named `E2` (seed 2) is this entrant:
    // they hold a structural bye in the draw and leave before it is confirmed.
    expect(byeHolders(5), "premise: E2 holds a structural bye at n=5 (the engine's own draw)").toContain("E2");
    await patchEntrant(r.auth, r.entrants.find((e) => e.display_name === "E2")!.id, { status: "withdrawn" });
    // the withdrawal replaced the proposal (a newer draft); the old one is refused, the current one is confirmed
    const stale = await confirmSeedProposal(r.auth, r.finalsId, { proposalId }).then(() => "accepted", (e: unknown) => (e as Error).message);
    expect(stale, "premise: the withdrawal made the earlier proposal stale").toMatch(/newer proposal/);
    const current = await getSeedProposal(r.auth, r.finalsId);
    expect(current, "premise: a current proposal exists").not.toBeNull();
    expect(current!.id, "premise: it is a different proposal").not.toBe(proposalId);
    await confirmSeedProposal(r.auth, r.finalsId, { proposalId: current!.id });
    const after = await linesOf(r.finalsId);
    expect(markSet(before).length, "marks counted").toBeGreaterThan(0);
    expect(markSet(after), "a departure moves no draw mark").toEqual(markSet(before));
    expectMarksAre(after, 5, "after a departure and the confirm");
  }, 300_000);
});

describe("W6 fed draw: after the confirm (the un-fill) and the empty case", () => {
  it.skipIf(!HAS_DB)("X-DE-7 W6 fed draw: a bye holder withdrawn after the confirm un-fills the draw and the marks and the void line come back, no dead line takes a slot", async () => {
    const r = await setupRig();
    await buildAndApply(r.auth, r.finalsId); // courts given before the draw stand through the un-fill (nothing is regenerated)
    const proposalId = await playLeagueAndComplete(r);
    await confirmSeedProposal(r.auth, r.finalsId, { proposalId });
    const confirmed = await linesOf(r.finalsId);
    expect(confirmed.filter((l) => l.home !== null || l.away !== null).length, "premise: the confirm seated entrants").toBeGreaterThan(0);

    expect(byeHolders(5), "premise: E1 holds a structural bye at n=5").toContain("E1");
    await withdrawEntrantCascade(r.auth, r.entrants.find((e) => e.display_name === "E1")!.id, {});

    const after = await linesOf(r.finalsId);
    // premise: the un-fill ran (it wipes every seat and every label, then re-runs the setup writer)
    expect(after.filter((l) => l.home !== null || l.away !== null).length, "premise: the un-fill emptied every seat").toBe(0);
    expect((await sql<{ status: string }[]>`select status from stage_seed_proposals where stage_id = ${r.finalsId} and status = 'confirmed'`).length, "premise: no confirmed proposal stands").toBe(0);
    // the writer re-ran over wiped rows: the reference's marks and the void line are back
    expectMarksAre(after, 5, "after the un-fill");
    const ref = referenceDead(5);
    const voidKey = [...ref].find(([, v]) => v === 2)![0];
    const v = after.find((l) => l.ext_key === voidKey)!;
    expect(v.status, `${voidKey} is void again after the un-fill`).toBe("abandoned");
    expect(v.outcome).toBeNull();
    // the draw is owed again, and BUILD gives no dead line a time or court
    const desk = await getCompetitionDesk(r.auth, r.competitionId);
    expect(desk.divisions.get(r.divisionId)!.needs_draw_stage, "the draw row is back").not.toBeNull();
    await buildAndApply(r.auth, r.finalsId);
    const built = await linesOf(r.finalsId);
    for (const k of ref.keys()) {
      const l = built.find((x) => x.ext_key === k)!;
      expect(placed(l), `${k} holds no slot after the un-fill`).toBe(false);
    }
    expect(built.filter((l) => !ref.has(l.ext_key) && unplayed(l) && placed(l)).length, "anti-vacuity: some other line is placed").toBeGreaterThan(0);
  }, 400_000);

  // The empty case (a field that fills its frame): no dead seat, no mark, no void line, on the setup door.
  it.skipIf(!HAS_DB)("X-DE-7 W6 fed draw: a setup double elimination of four (a power of two) writes no mark and voids no line", async () => {
    expect(referenceDead(4).size, "the reference's dead set at n=4 is empty").toBe(0);
    const r = await setupRig(GENERIC, 4);
    const lines = await linesOf(r.finalsId);
    expect(lines.length, "anti-vacuity: the draw has lines").toBeGreaterThan(0);
    expect(lines.reduce((s, l) => s + marksOf(l), 0), "zero draw marks").toBe(0);
    expect(lines.filter((l) => l.status === "abandoned").length, "zero void lines").toBe(0);
    // positive pair: the draw is still owed before the confirm, and not after
    const proposalId = await playLeagueAndComplete(r);
    expect((await getCompetitionDesk(r.auth, r.competitionId)).divisions.get(r.divisionId)!.needs_draw_stage, "owed before the confirm").not.toBeNull();
    await confirmSeedProposal(r.auth, r.finalsId, { proposalId });
    expect((await getCompetitionDesk(r.auth, r.competitionId)).divisions.get(r.divisionId)!.needs_draw_stage, "not owed after the confirm").toBeNull();
    expect((await linesOf(r.finalsId)).reduce((s, l) => s + marksOf(l), 0), "still zero marks").toBe(0);
  }, 300_000);
});

// ─── the config.qualified door (F14) ───────────────────────────────────────────────────────────────────────────────────

interface QualRig extends Base {
  stageId: string;
}
/** A division of `n` seeded entrants whose single `double_elim` stage draws from a frozen `config.qualified` list (E1..En in order). */
async function qualifiedRig(n: number, sport: SportPick = GENERIC): Promise<QualRig> {
  const b = await base(n, sport);
  const [stage] = await createStages(b.auth, b.divisionId, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null });
  await sql`update stages set config = ${sql.json({ qualified: b.entrants.map((e) => e.id) } as never)} where id = ${stage!.id}`;
  return { ...b, stageId: stage!.id };
}

describe("W6 fed draw: a stage drawn from config.qualified keeps the draw's marks when a bye holder has departed", () => {
  // differential: with the dead-seat read AFTER F14, the departed holder's bye is no bye any more and the marks are not the reference's.
  for (const n of [5, 6, 7]) {
    it.skipIf(!HAS_DB)(`X-DE-7 W6 fed Generate n=${n}: every bye holder departing in turn, the marks are the reference's for the drawn field`, async () => {
      const holders = byeHolders(n);
      expect(holders.length, `n=${n}: the draw has byes`).toBeGreaterThan(0);
      let checked = 0;
      for (const holder of holders) {
        const r = await qualifiedRig(n);
        const departed = r.entrants.find((e) => e.display_name === holder)!;
        await patchEntrant(r.auth, departed.id, { status: "withdrawn" });
        await generateStageFixtures(r.auth, r.stageId);
        const lines = await linesOf(r.stageId);
        checked += expectMarksAre(lines, n, `n=${n}, ${holder} departed`);
        const own = lines.filter((l) => l.home === departed.id || l.away === departed.id);
        expect(own.map((l) => `${l.ext_key}:${l.status}`), `n=${n}, ${holder} departed: the departed holder's own bye line is void (F14 reached)`).toEqual([`${own[0]?.ext_key}:abandoned`]);
        // the departed holder is seated in no scheduled line (F14 never carries a departed entrant into the next round)
        expect(lines.filter((l) => (l.home === departed.id || l.away === departed.id) && l.status === "scheduled").map((l) => l.ext_key), `${holder} is seated in no live line`).toEqual([]);
      }
      expect(checked, `n=${n}: anti-vacuity, lines compared`).toBeGreaterThan(0);
    }, 300_000);
  }

  it.skipIf(!HAS_DB)("X-DE-7 W6 fed Generate n=8: a power of two stores no mark and no void line", async () => {
    expect(referenceDead(8).size, "the reference's dead set at n=8 is empty").toBe(0);
    expect(byeHolders(8).length, "the engine draws no bye at n=8").toBe(0);
    const r = await qualifiedRig(8);
    await generateStageFixtures(r.auth, r.stageId);
    const lines = await linesOf(r.stageId);
    expect(lines.length, "anti-vacuity: the draw has lines").toBeGreaterThan(0);
    expect(lines.reduce((s, l) => s + marksOf(l), 0), "zero draw marks").toBe(0);
    expect(lines.filter((l) => l.status === "abandoned").length, "zero void lines").toBe(0);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-DE-7 W6 fed Generate n=5 in a second sport: a departed bye holder, the marks are the reference's", async () => {
    const r = await qualifiedRig(5, SECOND);
    const departed = r.entrants.find((e) => e.display_name === byeHolders(5)[0])!;
    await patchEntrant(r.auth, departed.id, { status: "withdrawn" });
    await generateStageFixtures(r.auth, r.stageId);
    expect(expectMarksAre(await linesOf(r.stageId), 5, `${SECOND.sport_key}`)).toBeGreaterThan(0);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-DE-7 W6 fed Generate n=5: a second Generate over the same stage leaves the marks as they were", async () => {
    const r = await qualifiedRig(5);
    await patchEntrant(r.auth, r.entrants.find((e) => e.display_name === byeHolders(5)[0])!.id, { status: "withdrawn" });
    await generateStageFixtures(r.auth, r.stageId);
    const first = await linesOf(r.stageId);
    await generateStageFixtures(r.auth, r.stageId);
    const second = await linesOf(r.stageId);
    expect(markSet(second)).toEqual(markSet(first));
    expect(markSet(second).length, "anti-vacuity: marks exist").toBeGreaterThan(0);
  }, 300_000);
});
