// Final places (Option A, owner 2026-12-02): the SEAM test. `final-places.test.ts` proves the pure reader on the engine's own rows; this drives the
// REAL producer and consumer - a stage built by the app, scored through the real scorer door, its STORED rows rebuilt by `readBracketStage`, read
// by the usecase the two pages call (`finalPlacesOfDivision`) - and asks it every step of the way. A fixture on both ends proves the fixture.
//
// EXPECTED VALUES come from the rulebook's oracle `placesRB6` (packages/reference) fed the exits read off the STORED fixtures' outcomes (who
// lost where, by the stored `ext_key` lane), and for a knockout from the stored final / semi-final rows - never from the reader, `bracketRanks`,
// or the stored snapshot (the snapshot is a second witness the finished read must AGREE with).
//
// Anti-vacuity: every scenario reports how many steps it read and how many of them showed a partial set; zero is a failure.
// Badminton only, on purpose: the reader looks at stored columns (ext_key, status, outcome, the two seats) that no sport's rule reads, and a division's scoring door is the one
// sport-dependent part - final-places.test.ts / final-places-moves.test.ts run the sport-blind rows, and the smoke suite names the same reason.
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import { sql, withTenant } from "@/lib/db";
import { placesRB6, vacatedLbRoundRB6, type DoubleElimTitle } from "../../../../../packages/reference/src/index.ts";
import type { AuthCtx } from "@/server/api-v1/auth";
import { CreateStage } from "@/server/api-v1/schemas";
import { engineRoundOf } from "@/server/engine-db/bracket-rounds";
import { parseExtKey, readStageFinalPlaces } from "@/server/engine-db/competition";
import { seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { playBadminton, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { finalPlacesOfDivision } from "@/server/usecases/final-places";
import { startDivision } from "@/server/usecases/schedule";
import { completeStage, createStages, generateStageFixtures } from "@/server/usecases/stages";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { plateRig, playRound } from "@/server/usecases/__tests__/_plate-rig";
import type { FinalPlacesRead } from "@/server/engine-db/competition";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const laneOf = (r: FixtureRow) => parseExtKey(r.ext_key).bracket;
const lbIndexOf = (extKey: string): number => Number(/^lb-r(\d+)-i\d+$/.exec(extKey)![1]);

/** The double elimination's places, off the STORED rows: the rulebook's `placesRB6` fed each entrant's exit. */
function rulebookDE(rows: readonly FixtureRow[], entrantIds: readonly string[], vacated: readonly { entrantId: string; lane: "WB" | "LB"; round: number }[] = []): Map<string, number> {
  const exits: { entrantId: string; lbRound: number | "deciding" }[] = [];
  for (const r of rows) {
    if (laneOf(r) !== "LB" || r.outcome === null) continue;
    const lbRound = lbIndexOf(r.ext_key!) + 1;
    if (r.outcome.kind === "win" && typeof r.outcome.loser === "string") exits.push({ entrantId: r.outcome.loser, lbRound });
    if (r.outcome.kind === "double_walkover") for (const id of [r.home_entrant_id, r.away_entrant_id]) if (id !== null) exits.push({ entrantId: id, lbRound });
  }
  for (const v of vacated) exits.push({ entrantId: v.entrantId, lbRound: vacatedLbRoundRB6({ lane: v.lane, round: v.round }) });
  const reset = rows.find((r) => r.ext_key === "gf-reset");
  const gf = rows.find((r) => r.ext_key === "gf")!;
  const deciding = reset?.outcome ? reset : gf;
  let title: DoubleElimTitle;
  if (deciding.outcome?.kind === "double_walkover") {
    title = { kind: "vacant", finalists: [deciding.home_entrant_id!, deciding.away_entrant_id!] };
  } else {
    if (typeof deciding.outcome?.winner !== "string") throw new Error("rig: the deciding match has no winner");
    title = { kind: "champion", champion: deciding.outcome.winner, runnerUp: typeof deciding.outcome.loser === "string" ? deciding.outcome.loser : null };
  }
  const finalists = title.kind === "vacant" ? [...title.finalists] : title.kind === "champion" ? [title.champion, ...(title.runnerUp === null ? [] : [title.runnerUp])] : [];
  const places = placesRB6({ title, exits: [...exits, ...finalists.map((entrantId) => ({ entrantId, lbRound: "deciding" as const }))] });
  expect([...places.keys()].sort(), "rig: the rulebook placed every entrant exactly once").toEqual([...entrantIds].sort());
  return new Map(places);
}

interface KoRow {
  id: string;
  round_no: number;
  is_final: boolean;
  third_place: boolean;
  outcome: FixtureRow["outcome"];
  status: string;
}
async function koRows(stageId: string): Promise<KoRow[]> {
  return sql<KoRow[]>`select id, round_no, is_final, third_place, outcome, status from fixtures where stage_id = ${stageId} order by round_no, seq_in_round`;
}
/** A single knockout's places 1..4 off the STORED final, semi-finals and play-off. */
function rulebookKnockout(rows: readonly KoRow[]): Map<string, number> {
  const final = rows.find((r) => r.is_final)!;
  const places = new Map<string, number>();
  places.set(final.outcome!.winner!, 1);
  places.set(final.outcome!.loser as string, 2);
  const playOff = rows.find((r) => r.third_place);
  if (playOff !== undefined) {
    places.set(playOff.outcome!.winner!, 3);
    places.set(playOff.outcome!.loser as string, 4);
  } else {
    for (const r of rows) if (!r.is_final && r.round_no === final.round_no - 1 && typeof r.outcome?.loser === "string") places.set(r.outcome.loser, 3);
  }
  return places;
}

const shown = (read: FinalPlacesRead | undefined): Map<string, number> =>
  new Map((read?.groups ?? []).flatMap((g) => g.holders.map((h) => [h.entrantId, g.rank] as const)));

interface Scene {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  destId: string | null;
  ids: string[];
}

/** A division of `n` badminton entrants with a double elimination (and, with `league`, a second stage), STARTED. */
async function deScene(opts: { n: number; reset: boolean; league?: boolean }): Promise<Scene> {
  const { auth } = await seedOrg("pro");
  const slug = Math.random().toString(36).slice(2, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "FPL " + slug, visibility: "public", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + slug, sport_key: "badminton", variant_key: "bwf", config: {} });
  const made = await createEntrants(
    auth,
    division.id,
    Array.from({ length: opts.n }, (_, i) => ({ kind: "individual" as const, display_name: `B${i + 1}`, seed: i + 1, members: [] })),
  );
  const [de] = await createStages(auth, division.id, CreateStage.parse({ seq: 1, kind: "double_elim", name: "Double", config: { bracketReset: opts.reset }, progression: null }));
  let destId: string | null = null;
  if (opts.league === true) {
    const [dest] = await createStages(
      auth,
      division.id,
      CreateStage.parse({
        seq: 2,
        kind: "league",
        name: "Placement league",
        config: {},
        progression: { timing: "setup", placement: "rank_order", sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 4 }] }] },
      }),
    );
    destId = dest!.id;
  }
  await generateStageFixtures(auth, de!.id);
  await startDivision(auth, division.id);
  if (destId !== null) await generateStageFixtures(auth, destId);
  return { auth, divisionId: division.id, stageId: de!.id, destId, ids: made.map((e) => e.id) };
}

const readOf = async (s: { auth: AuthCtx; divisionId: string }, audience: "staff" | "public" = "staff") => finalPlacesOfDivision(s.auth.orgId, s.divisionId, audience);

/** Play one seated, scheduled line (the first in round order that `pick` accepts); null when none is left. */
async function playNext(s: Scene, homeWins: (r: FixtureRow) => boolean): Promise<FixtureRow | null> {
  const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null);
  if (next === undefined) return null;
  await playBadminton(s.auth, next.id, homeWins(next));
  return next;
}

interface Walk {
  /** What the card showed after each line, in order. */
  reads: { after: string; places: Map<string, number>; read: FinalPlacesRead | undefined }[];
}
async function walk(s: Scene, homeWins: (r: FixtureRow) => boolean): Promise<Walk> {
  const reads: Walk["reads"] = [];
  for (let guard = 0; guard < 40; guard++) {
    const played = await playNext(s, homeWins);
    if (played === null) return { reads };
    const read = (await readOf(s))[s.stageId];
    reads.push({ after: played.ext_key ?? played.id, places: shown(read), read });
  }
  throw new Error("rig: the bracket did not finish in 40 lines");
}

describe.runIf(HAS_DB)("the card's reader, through the real app: a double elimination of 8 read after every line", () => {
  const SCENARIOS: { name: string; reset: boolean; homeWins: (r: FixtureRow) => boolean; resetPlayed: boolean }[] = [
    { name: "reset off, the favourites win", reset: false, homeWins: () => true, resetPlayed: false },
    { name: "reset on, not needed (the winners' champion takes the first grand final)", reset: true, homeWins: () => true, resetPlayed: false },
    { name: "reset on, played (the losers' champion takes the first grand final)", reset: true, homeWins: (r) => r.ext_key !== "gf", resetPlayed: true },
  ];

  for (const sc of SCENARIOS) {
    it(`${sc.name}: every place shown, at every step, is the rulebook's place of the finished bracket - and the finished card is the stored snapshot`, async () => {
      const s = await deScene({ n: 8, reset: sc.reset });
      const w = await walk(s, sc.homeWins);
      const done = await completeStage(s.auth, s.stageId);
      expect(done.completed, "rig: completed").toBe(true);
      const rows = await rowsOf(s.stageId);
      const oracle = rulebookDE(rows, s.ids);
      expect(rows.some((r) => r.ext_key === "gf-reset" && r.outcome !== null), "the reset was played exactly when the scenario says").toBe(sc.resetPlayed);

      let partial = 0;
      for (const step of w.reads) {
        for (const [id, rank] of step.places) expect(rank, `after ${step.after}: ${id} is shown at a place the finished bracket confirms`).toBe(oracle.get(id));
        if (step.places.size > 0 && step.places.size < 8) partial++;
      }
      expect(w.reads.length, "anti-vacuity: lines read").toBeGreaterThanOrEqual(sc.resetPlayed ? 14 : 13);
      expect(partial, "anti-vacuity: mid-stage reads that showed some places but not all").toBeGreaterThan(3);
      // The title is withheld while a reset is owed: the first grand final decided, the reset not yet played.
      const afterGf = w.reads.find((x) => x.after === "gf")!;
      if (sc.resetPlayed) expect([...afterGf.places.values()].filter((p) => p <= 2), "owed reset: nobody is champion yet").toEqual([]);
      else expect(afterGf.places.size, "no reset owed: the stage is over at the grand final").toBe(8);

      const final = (await readOf(s))[s.stageId]!;
      expect(final.complete).toBe(true);
      expect(shown(final)).toEqual(oracle);
      const [snap] = await sql<{ rows: { entrantId: string; rank: number }[] }[]>`select rows from standings_snapshots where stage_id = ${s.stageId} and pool_id is null`;
      expect(new Map(snap!.rows.map((r) => [r.entrantId, r.rank])), "the card and the Table tab's snapshot are one answer").toEqual(shown(final));
    }, 300_000);
  }

  it("the public read of the same stage carries no staff line; the console's carries one per holder", async () => {
    const s = await deScene({ n: 8, reset: true });
    await walk(s, () => true);
    const staff = (await readOf(s, "staff"))[s.stageId]!;
    const pub = (await readOf(s, "public"))[s.stageId]!;
    const holders = (r: FinalPlacesRead) => r.groups.flatMap((g) => g.holders);
    expect(holders(staff)).toHaveLength(8);
    expect(holders(staff).every((h) => h.exit !== null), "console: an exit per holder").toBe(true);
    expect(holders(pub)).toHaveLength(8);
    expect(holders(pub).every((h) => h.exit === null), "public: no exit on any holder").toBe(true);
    expect(shown(pub), "the places themselves are the same on both").toEqual(shown(staff));
  }, 300_000);

  it("a withdrawal: the leaver is placed by the round of the seat they vacate, shared with that round's exits (RB6-R7)", async () => {
    const { withdrawEntrantCascade } = await import("@/server/usecases/withdrawal");
    const s = await deScene({ n: 8, reset: false });
    for (let g = 0; g < 20; g++) {
      const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id && r.away_entrant_id && r.ext_key?.startsWith("wb-r0-"));
      if (next === undefined) break;
      await playBadminton(s.auth, next.id, true);
    }
    const wb2 = (await rowsOf(s.stageId)).find((r) => r.ext_key === "wb-r1-i0")!;
    const leaver = wb2.away_entrant_id!;
    await withdrawEntrantCascade(s.auth, leaver);
    const mid = (await readOf(s))[s.stageId];
    const w = await walk(s, () => true);
    await completeStage(s.auth, s.stageId);
    const rows = await rowsOf(s.stageId);
    const oracle = rulebookDE(rows, s.ids, [{ entrantId: leaver, lane: "WB", round: engineRoundOf(wb2.round_no, "WB", 0) + 1 }]);
    for (const step of [{ after: "withdrawal", places: shown(mid) }, ...w.reads]) {
      for (const [id, rank] of step.places) expect(rank, `after ${step.after}: ${id}`).toBe(oracle.get(id));
    }
    expect(shown((await readOf(s))[s.stageId]), "finished: all eight, the leaver included").toEqual(oracle);
    expect([...oracle.values()].filter((p) => p === oracle.get(leaver)).length, "the leaver shares a place").toBeGreaterThan(1);
  }, 300_000);

  it("a vacant title (both finalists withdraw before the grand final): nobody is 1st, both finalists are 2nd", async () => {
    const { withdrawEntrantCascade } = await import("@/server/usecases/withdrawal");
    const s = await deScene({ n: 4, reset: true });
    for (let g = 0; g < 20; g++) {
      const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id && r.away_entrant_id);
      if (next === undefined || next.ext_key === "gf") break;
      await playBadminton(s.auth, next.id, true);
    }
    const gf = (await rowsOf(s.stageId)).find((r) => r.ext_key === "gf")!;
    expect(gf.status, "rig: the grand final is seated and unplayed").toBe("scheduled");
    const finalists = [gf.home_entrant_id!, gf.away_entrant_id!];
    expect((await readOf(s))[s.stageId]!.vacantTitle, "before they leave, the title is open").toBe(false);
    for (const id of finalists) await withdrawEntrantCascade(s.auth, id);
    await completeStage(s.auth, s.stageId);
    const read = (await readOf(s))[s.stageId]!;
    expect(read.vacantTitle).toBe(true);
    expect(read.groups.some((g) => g.rank === 1), "nobody holds 1st").toBe(false);
    expect(read.groups.find((g) => g.rank === 2)!.holders.map((h) => h.entrantId).sort()).toEqual([...finalists].sort());
    expect(read.groups.find((g) => g.rank === 2)!.shared).toBe(true);
    expect(shown(read), "and every other place is the rulebook's").toEqual(rulebookDE(await rowsOf(s.stageId), s.ids));
  }, 300_000);

  it("a double elimination that FEEDS a later stage has no card (owner ruling 2026-12-02); the same bracket with nothing after it has one", async () => {
    const s = await deScene({ n: 8, reset: false, league: true });
    expect(Object.keys(await readOf(s)), "nothing is out yet: no card on any stage").toEqual([]);
    await walk(s, () => true);
    await completeStage(s.auth, s.stageId);
    const all = await readOf(s);
    expect(s.destId, "rig: the league exists").not.toBeNull();
    expect(Object.keys(all), "the bracket feeds the placement league, so it shows no card - and the league has none").toEqual([]);
    const own = await withTenant(s.auth.orgId, (tx) => readStageFinalPlaces(tx, s.stageId));
    expect(own?.groups.flatMap((g) => g.holders).length, "anti-vacuity: the stage's own read DOES place all eight - the omission is the division-level rule").toBe(8);
    expect(all[s.destId!]).toBeUndefined();
    expect(await withTenant(s.auth.orgId, (tx) => readStageFinalPlaces(tx, s.destId!)), "asked for directly, a league stage has no card (null, not a throw)").toBeNull();
    // the positive pair: a finished bracket with nothing after it keeps its card
    const alone = await deScene({ n: 8, reset: false });
    await walk(alone, () => true);
    await completeStage(alone.auth, alone.stageId);
    expect(Object.keys(await readOf(alone)), "the bracket that feeds nothing shows its card").toEqual([alone.stageId]);
  }, 300_000);
});

describe.runIf(HAS_DB)("the card's reader, through the real app: a single knockout of 8", () => {
  for (const thirdPlace of [false, true]) {
    it(`${thirdPlace ? "with" : "without"} a third-place match: 1st, 2nd and ${thirdPlace ? "3rd and 4th" : "a shared 3rd"} - nothing below the semi-finals - at every step`, async () => {
      const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 8, ...(thirdPlace ? { stageConfig: { thirdPlace: true } } : {}) });
      const scene: Scene = { auth: s.auth, divisionId: s.divisionId, stageId: s.stageId, destId: null, ids: [] };
      const w = await walk(scene, () => true);
      await completeStage(s.auth, s.stageId);
      const oracle = rulebookKnockout(await koRows(s.stageId));
      expect(oracle.size, "rig: the oracle names four (or the champion, runner-up and two semi-final losers)").toBe(4);
      let partial = 0;
      for (const step of w.reads) {
        for (const [id, rank] of step.places) expect(rank, `after ${step.after}`).toBe(oracle.get(id));
        if (step.places.size > 0 && step.places.size < 4) partial++;
      }
      expect(w.reads.length, "anti-vacuity: lines read").toBeGreaterThanOrEqual(7);
      expect(partial, "anti-vacuity: a mid-stage read showed some of the four").toBeGreaterThan(0);
      const read = (await readOf(scene))[s.stageId]!;
      expect(shown(read)).toEqual(oracle);
      expect(Math.max(...read.groups.map((g) => g.rank)), "nothing below the semi-finals").toBeLessThanOrEqual(4);
      expect(read.groups.find((g) => g.rank === 3)!.shared, "shared 3rd exactly when there is no play-off").toBe(!thirdPlace);
    }, 300_000);
  }

  it("a stage whose stored rows cannot be rebuilt leaves its card off and the page up (never a thrown read)", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4 });
    const scene: Scene = { auth: s.auth, divisionId: s.divisionId, stageId: s.stageId, destId: null, ids: [] };
    await playNext(scene, () => true);
    const [row] = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${s.stageId} and status = 'decided' limit 1`;
    await sql`update fixtures set outcome = '{"kind":"nonsense"}'::jsonb where id = ${row!.id}`;
    await expect(readOf(scene), "the read answers; it does not throw").resolves.toBeDefined();
  }, 300_000);
});

// Owner ruling 2026-12-02 (whole-branch review M4/M6, "apply rec"): the card renders ONLY on a bracket stage that feeds no later stage. A qualifying knockout feeds the
// main draw by rank, so it carries no card; a Plate (fed by the main draw's first-round losers) feeds nothing, so it keeps its own, read as the Plate's. The main draw of
// a Knockout + Plate feeds the Plate only by its LOSERS, which does not make it a feeder - the product's existing "feeds a later stage" read (`decisiveStageOf`'s own
// feeder rule, `stageFeedsOf`) is winners'-side, so the main draw keeps its card. Real producers: the templates' own stages (`buildTemplateStages`), scored through the
// scorer's events, the plate drawn by the division's auto-progress. Football (the plate rig's sport): the rule reads the stored progression, no sport field.
describe.runIf(HAS_DB)("the card's reader: a stage that feeds a later stage shows none; a Plate keeps its own", () => {
  it("a qualifying knockout (it feeds the main draw by rank) shows no card, played out and completed - though its own read places the field", async () => {
    const rig = await plateRig(8, { template: "qualifying_main" });
    await generateStageFixtures(rig.auth, rig.plateId); // the main draw's TBD lines: Complete asks for them (as the league's, above)
    for (const round of [1, 2, 3]) await playRound(rig, round);
    await completeStage(rig.auth, rig.mainId);
    const own = await withTenant(rig.auth.orgId, (tx) => readStageFinalPlaces(tx, rig.mainId));
    expect(shown(own ?? undefined), "anti-vacuity: the stage's own read places its four, the rulebook's").toEqual(rulebookKnockout(await koRows(rig.mainId)));
    expect(own!.groups.length, "premise: it has final places to hide").toBeGreaterThan(2);
    const all = await readOf(rig);
    expect(Object.keys(all), "the qualifying stage feeds the main draw: no card on either stage").toEqual([]);
    expect(Object.keys(await readOf(rig, "public")), "and none on the public read").toEqual([]);
  }, 300_000);

  it("Knockout + Plate: the main draw keeps its card, and the Plate has its own - read as the Plate's, with the rulebook's places", async () => {
    const rig = await plateRig(8, { autoProgress: true });
    await playRound(rig, 1);
    expect((await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${rig.plateId}`)[0]!.n, "premise: the plate is drawn from the first-round losers").toBeGreaterThan(0);
    for (const round of [2, 3]) await playRound(rig, round);
    for (const round of [1, 2]) await playRound(rig, round, undefined, rig.plateId);
    await completeStage(rig.auth, rig.mainId);
    await completeStage(rig.auth, rig.plateId);
    for (const audience of ["staff", "public"] as const) {
      const all = await readOf(rig, audience);
      expect(Object.keys(all).sort(), `${audience}: the main draw and the Plate each carry a card`).toEqual([rig.mainId, rig.plateId].sort());
      expect(all[rig.mainId]!.plate, `${audience}: the main draw's card is the main draw's`).toBe(false);
      expect(all[rig.plateId]!.plate, `${audience}: the Plate's card is the Plate's`).toBe(true);
      expect(shown(all[rig.mainId]), `${audience}: the main draw's places`).toEqual(rulebookKnockout(await koRows(rig.mainId)));
      expect(shown(all[rig.plateId]), `${audience}: the Plate's places - its own field, not the main draw's`).toEqual(rulebookKnockout(await koRows(rig.plateId)));
    }
  }, 300_000);
});
