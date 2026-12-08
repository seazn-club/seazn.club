// W7a app PR B Task 4 (X-AM-9, X-AM-10 app side; RB7-S2, S3, S4, S8, L1, L3, E11; FX-G10 / D1 server half): an americano or mexicano
// court banks EACH SPORT'S OWN points, summed over every game or set played (ruling 329), through ONE reader
// (`server/engine-db/americano-points.ts` `pairPointsOf`, called by `usecases/americano.ts`'s loader) that the table, the panel's view,
// the mexicano draw input and the carry-over all read.
//
// EXPECTED VALUES come from the rulebook and this file's own arithmetic over the events it types - never from the code under test.
// RB7-S2: badminton rally points, table tennis points, tennis GAMES, carrom points (each board banks the opponent's coins left),
// generic `score` the score; both players of a pair bank the pair's figure. RB7-S4: summed across every game or set. Every court is
// scored on the sport's OWN events (`<sport>.rally`, `tennis.point`, `carrom.board.summary`, `generic.result`) through `scoreEvent`,
// each division on its stored standard variant; match length is shortened only in the stage's rules (`putStageRules`, 329). The
// engine's own declarations are read for one thing: the offered set (`templatesForSport`, R26) equals the sports that declare a points
// entry (`module.americano`), five of them.
import { afterAll, describe, expect, it } from "vitest";
import { americanoPairPoints } from "@seazn/engine/competition";
import { effectiveEntrantModel, registry, type AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { templatesForSport } from "@/lib/format-templates";
import {
  PAIR_FORMAT_NEEDS_INDIVIDUALS,
  PAIR_FORMAT_NEEDS_SCORE,
  PAIR_FORMAT_NO_POINTS_UNIT,
  pairFormatRefusalsOf,
  refusePairFormatOf,
} from "@/lib/pair-format-refusal";
import { resolveModule } from "@/server/engine-db/registry";
import type { AuthCtx } from "@/server/api-v1/auth";
import { americanoView, loadAmericanoStandings, mexicanoDrawInput } from "../americano";
import { recordAmericanoNoShow } from "../americano-off-script";
import { getFixtureState } from "../fixtures";
import { startDivision } from "../schedule";
import { finalizeFixture, scoreEvent } from "../scoring";
import { completeStage, createStages, generateStageFixtures } from "../stages";
import { putStageRules } from "../stage-rules";
import { fixturesOf, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

/** R26: the sports the product offers americano on, by its own offer (`blog-held-posts.test.ts`'s derivation). */
const OFFERED: readonly string[] = builtinModules
  .filter((m) => templatesForSport(m.key, effectiveEntrantModel(m.entrantModel, null).kinds).some((t) => t.key === "americano"))
  .map((m) => m.key)
  .sort();
/** The sports whose module declares a points entry (the engine's per-sport points table, RB7-S3). */
const DECLARED: readonly string[] = builtinModules.filter((m) => m.americano !== undefined).map((m) => m.key).sort();

/** Each sport's standard variant: the division is created on it and it stands (329: no default, no new variant). */
const STANDARD: Readonly<Record<string, string>> = { badminton: "bwf", carrom: "icf", generic: "score", tabletennis: "bo5", tennis: "tour" };
/** Tennis's short set (`short-sets`' set shape): to 4 games, win by 2, tie-break at 4-4. */
const SHORT_SET = { gamesTo: 4, winBy: 2, tiebreakAt: 4, tiebreakTo: 5, tiebreakWinBy: 1 };
/** The stage's one-game/one-set rules, per sport (329's match-scope keys). Generic has no match-scope key: its result card ends it. A
 *  best-of-1 tennis set IS the final set, so it carries `finalSet: "same"` (TN-CF-1 refuses best of 1 beside a match tie-break). */
const BEST_OF_ONE: Readonly<Record<string, Record<string, unknown> | null>> = {
  badminton: { bestOf: 1 },
  tabletennis: { bestOf: 1 },
  tennis: { bestOf: 1, set: SHORT_SET, finalSet: "same" },
  carrom: { bestOf: 1 },
  generic: null,
};

type Side = "home" | "away";
interface Ev {
  type: string;
  payload: Record<string, unknown>;
}
interface Ids {
  home: string;
  away: string;
}
/** Who wins each unit of a game won `h`-`a`, in order: alternating while both are short of the lower score (so neither side closes it
 *  early), then the winner's rest. */
function race(h: number, a: number): Side[] {
  const out: Side[] = [];
  for (let i = 0; i < Math.min(h, a); i++) out.push("home", "away");
  for (let i = 0; i < Math.abs(h - a); i++) out.push(h > a ? "home" : "away");
  return out;
}
/** A set-based sport's games, rally by rally. */
const rallies = (sport: string, games: readonly [number, number][], ids: Ids): Ev[] =>
  games.flatMap(([h, a]) => race(h, a).map((s) => ({ type: `${sport}.rally`, payload: { wonBy: ids[s] } })));
/** Tennis games won `h`-`a`, each four straight points to its winner. */
const tennisGames = (h: number, a: number, ids: Ids): Ev[] =>
  race(h, a).flatMap((s) => Array.from({ length: 4 }, () => ({ type: "tennis.point", payload: { by: ids[s] } })));
/** Carrom boards: the board's winner and the opponent's coins left (the winner's points, one a coin; no queen). */
const boards = (list: readonly [Side, number][], ids: Ids): Ev[] =>
  list.map(([s, coins]) => ({ type: "carrom.board.summary", payload: { winner: ids[s], opponentCoinsLeft: coins, queenTo: null } }));

/** Each offered sport's one-game court under `BEST_OF_ONE`, and what each pair banks by the rulebook (this file's arithmetic). */
const ONE_GAME: Readonly<Record<string, { events: (ids: Ids) => Ev[]; banked: [number, number] }>> = {
  badminton: { events: (ids) => rallies("badminton", [[21, 15]], ids), banked: [21, 15] },
  tabletennis: { events: (ids) => rallies("tabletennis", [[11, 7]], ids), banked: [11, 7] },
  // GAMES, not points: 4-2 in games is 24 points won 16-8.
  tennis: { events: (ids) => tennisGames(4, 2, ids), banked: [4, 2] },
  // To carrom's gameTo (25): 9 + 9 + 7 = 25 for home, 9 + 4 = 13 for away.
  carrom: { events: (ids) => boards([["home", 9], ["away", 9], ["home", 9], ["away", 4], ["home", 7]], ids), banked: [25, 13] },
  generic: { events: () => [{ type: "generic.result", payload: { p1Score: 9, p2Score: 4 } }], banked: [9, 4] },
};

interface Court {
  id: string;
  home: string;
  away: string;
  homeP: string[];
  awayP: string[];
}
async function membersOf(entrantId: string): Promise<string[]> {
  const rows = await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId} order by person_id`;
  return rows.map((r) => r.person_id);
}
async function courts(r: TruthRig, round: number): Promise<Court[]> {
  const out: Court[] = [];
  for (const f of (await fixturesOf(r.stageId)).filter((x) => x.round_no === round)) {
    out.push({ id: f.id, home: f.home, away: f.away, homeP: await membersOf(f.home), awayP: await membersOf(f.away) });
  }
  return out;
}
async function statusOf(fixtureId: string): Promise<string> {
  const [f] = await sql<{ status: string }[]>`select status from fixtures where id = ${fixtureId}`;
  return f!.status;
}
async function seqOf(fixtureId: string): Promise<number> {
  const [{ s }] = await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fixtureId}`;
  return s;
}
/** Start the court and post `events` in order, each at the next seq. Returns the event ids, in order. */
async function play(auth: AuthCtx, court: Court, events: readonly Ev[]): Promise<string[]> {
  let seq = await seqOf(court.id);
  const ids: string[] = [];
  for (const ev of [{ type: "core.start", payload: {} }, ...events]) {
    const out = await scoreEvent(auth, court.id, { expected_seq: seq, type: ev.type, payload: ev.payload } as never);
    seq = out.seq;
    ids.push(out.event_id);
  }
  return ids;
}

/** An americano (or mexicano) of eight on the sport's standard variant, the stage's rules written through the stage editor's door before
 *  Generate, then drawn and started. */
async function rigOf(sport: string, opts: { rules?: Record<string, unknown> | null; mode?: "americano" | "mexicano"; rounds?: number; beforeGenerate?: (r: TruthRig) => Promise<void> } = {}): Promise<TruthRig> {
  const r = await truthRig({ sport, variant: STANDARD[sport], mode: opts.mode ?? "americano", rounds: opts.rounds ?? 1, generate: false, start: false });
  if (opts.rules) await putStageRules(r.auth, r.stageId, { rules: opts.rules });
  await opts.beforeGenerate?.(r);
  await generateStageFixtures(r.auth, r.stageId);
  await startDivision(r.auth, r.divisionId);
  return r;
}

/** The four seated players' [points, diff] on the panel's table, home pair first, and the court's two printed scores. */
async function readCourt(r: TruthRig, c: Court) {
  const view = await americanoView(r.auth, r.stageId);
  const by = new Map(view.leaderboard.map((row) => [row.person_id, row]));
  const match = view.rounds.flatMap((x) => x.matches).find((m) => m.fixture_id === c.id)!;
  return {
    rows: [...c.homeP, ...c.awayP].map((p) => [by.get(p)!.points, by.get(p)!.diff]),
    shown: [match.team1.score, match.team2.score],
    view,
  };
}
const want = ([h, a]: readonly [number, number]) => [[h, h - a], [h, h - a], [a, a - h], [a, a - h]];

describe("W7a PR B Task 4: the offered set is the points table's (RB7-S3, R26)", () => {
  it("X-AM-9 RB7-S3 the offered sports are exactly the five that declare a points entry", () => {
    expect(OFFERED, "offered = declared").toEqual(DECLARED);
    expect(OFFERED.length, "anti-vacuity: five offered sports").toBe(5);
    expect(Object.keys(STANDARD).sort(), "this file scripts every offered sport").toEqual([...OFFERED]);
  });

  it("X-AM-9 RB7-S3 a sport without a points entry is refused PAIR_FORMAT_NO_POINTS_UNIT by name", () => {
    // A test double: no offered sport lacks an entry (above), so the refusal is reached through a module registered without one - a copy
    // of badminton (individual players, a points scorer) with its `americano` entry removed.
    const base = builtinModules.find((m) => m.key === "badminton")!;
    const noEntry: Record<string, unknown> = { ...base };
    delete noEntry.americano;
    const NO_POINTS = "w7a-t4-no-points";
    const NO_POINTS_TEAM = "w7a-t4-no-points-team";
    registry.register({ ...noEntry, key: NO_POINTS } as AnySportModule);
    registry.register({ ...noEntry, key: NO_POINTS_TEAM, entrantModel: { kinds: ["team"], defaultKind: "team" } } as AnySportModule);
    expect(resolveModule(NO_POINTS, base.version).americano, "premise: the double has no points entry").toBeUndefined();
    const div = (key: string, config: Record<string, unknown> = {}) => ({ sport_key: key, module_version: base.version, config });

    expect(pairFormatRefusalsOf(div(NO_POINTS), [{ kind: "americano" }]), "refused by the points table").toEqual([PAIR_FORMAT_NO_POINTS_UNIT]);
    let err: unknown;
    try {
      refusePairFormatOf(div(NO_POINTS), [{ kind: "americano", config: { mode: "mexicano" } }]);
    } catch (e) {
      err = e;
    }
    expect(err, "the door throws it").toMatchObject({ status: 422, code: PAIR_FORMAT_NO_POINTS_UNIT });
    expect((err as Error).message, "names the reason and what to do instead (RB7-R4)").toMatch(/no points.*Choose another format/);
    // A stage that mints no pairs is never asked.
    expect(pairFormatRefusalsOf(div(NO_POINTS), [{ kind: "league" }])).toEqual([null]);
    // The check is LAST: an earlier refusal still answers first, in its own words.
    expect(pairFormatRefusalsOf(div(NO_POINTS_TEAM), [{ kind: "americano" }]), "no individual kind answers before the points table").toEqual([
      PAIR_FORMAT_NEEDS_INDIVIDUALS,
    ]);
    // The engine's `result_mode_win_loss` (a generic config naming no score mode, which the pure rule does not refuse) is the win/loss refusal.
    expect(pairFormatRefusalsOf(div("generic", {}), [{ kind: "americano" }])).toEqual([PAIR_FORMAT_NEEDS_SCORE]);
    // Every offered sport on its standard variant passes the last check.
    let checked = 0;
    for (const key of OFFERED) {
      const m = builtinModules.find((x) => x.key === key)!;
      const config = (m.variants as Record<string, Record<string, unknown>>)[STANDARD[key]!]!;
      expect(pairFormatRefusalsOf({ sport_key: key, module_version: m.version, config }, [{ kind: "americano" }]), key).toEqual([null]);
      checked++;
    }
    expect(checked).toBe(5);
  });
});

describe("W7a PR B Task 4: each sport banks its own points, summed over every game or set (X-AM-9)", () => {
  it.skipIf(!HAS_DB)("X-AM-9 RB7-E11 a session with nothing counted lists every player at 0 in each offered sport", async () => {
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      const view = await americanoView(r.auth, r.stageId);
      expect(new Set(view.leaderboard.map((x) => x.person_id)), `${sport}: every player listed`).toEqual(new Set(r.persons));
      for (const row of view.leaderboard) expect([row.points, row.diff, row.total, row.games], sport).toEqual([0, 0, 0, 0]);
      const scores = view.rounds.flatMap((x) => x.matches).flatMap((m) => [m.team1.score, m.team2.score]);
      expect(scores.length, `${sport}: premise, two courts drawn`).toBe(4);
      expect(scores.every((s) => s === null), `${sport}: no court shows points before it counts`).toBe(true);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-9 RB7-S2 each offered sport's decided court banks its own unit for both players of each pair", async () => {
    // differential: on the bump, badminton reads 0 (truth row 2 / FX-G10: the loader read `state->'score'`, which only generic's score
    // mode carries, so every other sport's decided court banked 0-0 and the panel printed no score).
    // Every sport is played before anything is asserted, so a failure names EVERY sport that banks the wrong figure, not the first.
    const got: Record<string, unknown> = {};
    const expected: Record<string, unknown> = {};
    for (const sport of OFFERED) {
      const r = await rigOf(sport, { rules: BEST_OF_ONE[sport] });
      const [c] = await courts(r, 1);
      await play(r.auth, c!, ONE_GAME[sport]!.events(c!));
      expect(await statusOf(c!.id), `${sport}: premise, one game decides the court`).toBe("decided");
      const { rows, shown } = await readCourt(r, c!);
      // Each player's [points, diff], home pair first; then the court's two printed scores.
      got[sport] = { rows, shown };
      expected[sport] = { rows: want(ONE_GAME[sport]!.banked), shown: [...ONE_GAME[sport]!.banked] };
    }
    expect(Object.keys(got).length, "anti-vacuity: five sports played").toBe(5);
    expect(got, "each sport's own unit, for both players of each pair and on the court").toEqual(expected);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-9 RB7-S4 personal points sum across every game or set played", async () => {
    // The division's own match length (no stage rules): badminton best of 3 games to 21 (bwf), tennis best of 3 sets (tour). The sum
    // differs from the last game's own score, so a reader of the last game only cannot pass.
    const cases: { sport: string; events: (ids: Ids) => Ev[]; banked: [number, number]; lastOnly: [number, number] }[] = [
      { sport: "badminton", events: (ids) => rallies("badminton", [[21, 15], [18, 21], [21, 10]], ids), banked: [21 + 18 + 21, 15 + 21 + 10], lastOnly: [21, 10] },
      { sport: "tennis", events: (ids) => [...tennisGames(6, 4, ids), ...tennisGames(6, 3, ids)], banked: [6 + 6, 4 + 3], lastOnly: [6, 3] },
    ];
    let checked = 0;
    for (const k of cases) {
      expect(k.banked, "premise: the sum differs from the last game").not.toEqual(k.lastOnly);
      const r = await rigOf(k.sport);
      const [c] = await courts(r, 1);
      await play(r.auth, c!, k.events(c!));
      expect(await statusOf(c!.id), `${k.sport}: premise, the match is decided`).toBe("decided");
      const { rows, shown } = await readCourt(r, c!);
      expect(k.banked, k.sport).toEqual(k.sport === "badminton" ? [60, 46] : [12, 7]);
      expect(rows, `${k.sport}: summed over every game or set`).toEqual(want(k.banked));
      expect(shown, k.sport).toEqual([...k.banked]);
      checked++;
    }
    expect(checked).toBe(2);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-9 RB7-S8 the americano view and GET /fixtures/{id}/state agree", async () => {
    // The panel's points and the fixture's served state are one read: the view's court prints exactly what the engine's points table
    // reads from the state `GET /fixtures/{id}/state` serves (`getFixtureState`, the route's usecase), and both are the rulebook's figure.
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport, { rules: BEST_OF_ONE[sport] });
      const [c] = await courts(r, 1);
      await play(r.auth, c!, ONE_GAME[sport]!.events(c!));
      const served = await getFixtureState(r.auth, c!.id);
      expect(served.status, `${sport}: premise`).toBe("decided");
      const [d] = await sql<{ sport_key: string; module_version: string }[]>`select sport_key, module_version from divisions where id = ${r.divisionId}`;
      const fromState = americanoPairPoints(resolveModule(d!.sport_key, d!.module_version), served.state);
      const { shown } = await readCourt(r, c!);
      expect(shown, `${sport}: the view = the served state's points`).toEqual([fromState.home, fromState.away]);
      expect(shown, `${sport}: = the rulebook's`).toEqual([...ONE_GAME[sport]!.banked]);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-9 RB7-S2 a walkover in each offered sport banks 0 points for both pairs", async () => {
    // A no-show forfeits the court (`awardedMatchState` synthesises a fold - an awarded score is never points, PR A's O1/O10). Both pairs
    // bank 0; the present three are credited (O1), not counted; the court prints no points; a finalize of it changes none of that.
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      const [c] = await courts(r, 1);
      await recordAmericanoNoShow(r.auth, c!.id, [c!.homeP[0]!]);
      expect(await statusOf(c!.id), `${sport}: premise`).toBe("forfeited");
      const [st] = await sql<{ state: unknown }[]>`select state from match_states where fixture_id = ${c!.id}`;
      expect(st?.state ?? null, `${sport}: premise, the walkover stored a synthesised state the reader must not count`).not.toBeNull();
      for (const pass of ["forfeited", "finalized"]) {
        if (pass === "finalized") {
          await finalizeFixture(r.auth, c!.id, await seqOf(c!.id));
          expect(await statusOf(c!.id), sport).toBe("finalized");
        }
        const { rows, shown, view } = await readCourt(r, c!);
        expect(rows, `${sport} ${pass}: no points, no diff`).toEqual([[0, 0], [0, 0], [0, 0], [0, 0]]);
        expect(shown, `${sport} ${pass}: no points printed`).toEqual([null, null]);
        const by = new Map(view.leaderboard.map((x) => [x.person_id, x]));
        expect([...c!.homeP, ...c!.awayP].map((p) => by.get(p)!.games), `${sport} ${pass}: not a counted game`).toEqual([0, 0, 0, 0]);
      }
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-9 RB7-S2 a voided rally takes its point back", async () => {
    // Single sport (badminton): the void is the kernel's, the same for every rally sport; what is under test is that the reader takes the
    // FOLD's points, not a count of the ledger's rallies. 20-15, a rally to the away pair (20-16), voided (20-15), then 21-15.
    const r = await rigOf("badminton", { rules: { bestOf: 1 } });
    const [c] = await courts(r, 1);
    const ids = await play(r.auth, c!, [...rallies("badminton", [[20, 15]], c!), { type: "badminton.rally", payload: { wonBy: c!.away } }]);
    await scoreEvent(r.auth, c!.id, { expected_seq: await seqOf(c!.id), type: "core.void", payload: { event_id: ids[ids.length - 1]! } } as never);
    await scoreEvent(r.auth, c!.id, { expected_seq: await seqOf(c!.id), type: "badminton.rally", payload: { wonBy: c!.home } } as never);
    expect(await statusOf(c!.id), "premise: 21-15 decides it").toBe("decided");
    const { rows, shown } = await readCourt(r, c!);
    expect(shown, "the voided rally is not the away pair's").toEqual([21, 15]);
    expect(rows).toEqual(want([21, 15]));
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-9 RB7-L3 the mexicano draw input and the table read the same per-sport points", async () => {
    // Single sport (badminton, the D1 sport): the draw input is built from the table's rows (`mexicanoDrawInput`), so one sport proves
    // the wiring; every sport's points are swept above. Court 1 by rallies, court 2 by one game summary (the sport's own two scorers).
    const r = await rigOf("badminton", { rules: { bestOf: 1 }, mode: "mexicano", rounds: 7 });
    const [c1, c2] = await courts(r, 1);
    await play(r.auth, c1!, rallies("badminton", [[21, 15]], c1!));
    await play(r.auth, c2!, [{ type: "badminton.game.summary", payload: { home: 21, away: 19 } }]);
    const hand = new Map<string, [number, number]>();
    for (const [c, h, a] of [[c1!, 21, 15], [c2!, 21, 19]] as const) {
      for (const p of c.homeP) hand.set(p, [h, a]);
      for (const p of c.awayP) hand.set(p, [a, h]);
    }
    const table = await withTenant(r.auth.orgId, (tx) => loadAmericanoStandings(tx, r.stageId));
    const input = await withTenant(r.auth.orgId, (tx) => mexicanoDrawInput(tx, r.stageId, { players: r.persons, roundNo: 2, courtCount: 2, drawSeed: 1, seeds: new Map() }));
    let checked = 0;
    for (const p of r.persons) {
      const row = table.find((x) => x.person_id === p)!;
      const drawn = input.rows.find((x) => x.playerId === p)!;
      expect([row.points, row.points - row.diff], `table ${p}`).toEqual(hand.get(p));
      expect([drawn.pointsWon, drawn.pointsConceded], `draw input ${p}`).toEqual(hand.get(p));
      checked++;
    }
    expect(checked).toBe(8);
  }, 300_000);

  it.skipIf(!HAS_DB)("RB7-L1 the carry-over seeds the next stage from per-sport points", async () => {
    // Single sport (badminton): the carry-over reads the one table (`americanoPlacementTables`); the sweep above proves each sport's
    // points. The court whose home pair sorts LATER by name wins by more (21-15, +6, against 21-19, +2), so the seeding by points
    // differs from the order a table without points falls back to (the bug: every badminton point read 0, so the four winners shared
    // first place on matches won and were seeded by name).
    let koId = "";
    const r = await rigOf("badminton", {
      rules: { bestOf: 1 },
      beforeGenerate: async (rig) => {
        const [ko] = await createStages(rig.auth, rig.divisionId, [
          {
            seq: 2,
            kind: "knockout",
            name: "KO",
            config: {},
            progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 4 }] }], placement: "rank_order", timing: "on_complete" },
          },
        ] as never);
        koId = ko!.id;
      },
    });
    const nameOf = new Map(r.persons.map((p, i) => [p, `Pad ${i + 1}`]));
    const byName = (ps: readonly string[]) => [...ps].sort((a, b) => nameOf.get(a)!.localeCompare(nameOf.get(b)!, "en"));
    const [c1, c2] = await courts(r, 1);
    const firstName = (ps: readonly string[]) => nameOf.get(byName(ps)[0]!)!;
    const [better, worse] = firstName(c1!.homeP).localeCompare(firstName(c2!.homeP), "en") > 0 ? [c1!, c2!] : [c2!, c1!];
    await play(r.auth, better, rallies("badminton", [[21, 15]], better));
    await play(r.auth, worse, rallies("badminton", [[21, 19]], worse));
    // By hand: 21 (+6) the better home pair, 21 (+2) the worse home pair, then 19, then 15; a pair shares its place, split by name.
    const order = [...byName(better.homeP), ...byName(worse.homeP), ...byName(worse.awayP), ...byName(better.awayP)];
    expect(order.slice(0, 4), "premise: the points order differs from the winners by name").not.toEqual(byName([...better.homeP, ...worse.homeP]));
    const done = await completeStage(r.auth, r.stageId);
    expect(done.qualified?.stage_id).toBe(koId);
    const entrantOf = new Map(r.persons.map((p, i) => [p, r.ids[i]!]));
    expect(done.qualified?.entrants, "seeded by the per-sport points").toEqual(order.slice(0, 4).map((p) => entrantOf.get(p)));
  }, 300_000);
});
