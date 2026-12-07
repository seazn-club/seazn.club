// W7a app PR B Task 9 (X-AM-11, X-DR-1 app side; RB7-T1-T8, O2, O3, L1; rulings 312, 319, 323, 329): timed rounds on the server. A
// timed americano or mexicano session's fixtures fold under `timed: true` (`fixture-cfg.ts`, the stage layer), so a scorer's Time
// (`core.time_called`) ends the match at the score played: the side ahead wins, a level score is a DRAW (never DRAW_NOT_ALLOWED - the
// exemption reads the fold's `timeCall`), both pairs bank the points as recorded (RB7-S2's unit, summed over every game). After a Time
// only a note, the finalize or a void of that Time is written; everything else answers 422 TIME_CALLED_NOT_OFFERED `time_called`. An
// abandoned court of a timed session counts its recorded points once play began (O2); game out still credits all four (O3).
//
// EXPECTED VALUES come from the rulebook (RB7-T2/T3/T4/T7, O2/O3; the §12 level scores) and this file's own arithmetic over the events
// it types - never from the code under test. The offered sports are the engine's (`module.americano` declared, R26), five; every sweep
// counts what it checked. Each court is scored on the sport's OWN events through the real scoring door (`scoreEvent`), each division on
// its stored standard variant (329: the target is the merged cfg's).
//
// Real Postgres for every case but the first (pure); skipped without DATABASE_URL.
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

// T8: every fold epoch is 1 today and the schema's minimum is 1, so a client one epoch BEHIND is unreachable with the real table;
// `foldEpochOf` answers the real value plus a per-sport bump this file sets (scoring-engine-epoch.test.ts's wrap), nothing else.
const bump = vi.hoisted(() => new Map<string, number>());
vi.mock("@seazn/engine/sport", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@seazn/engine/sport")>();
  return { ...actual, foldEpochOf: (sport: string) => actual.foldEpochOf(sport) + (bump.get(sport) ?? 0) };
});

import { timeCallAdmitted } from "@seazn/engine/core";
import { foldEpochOf } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { liveStageCfg } from "@/lib/stage-decider-off";
import { resolveFixtureCfg, withSchemaDefaults } from "@/server/engine-db/fixture-cfg";
import { readPlayerMatchLines } from "@/server/public-site/public-player-matches";
import type { AuthCtx } from "@/server/api-v1/auth";
import { americanoView } from "../americano";
import { loadFixturePadCfg } from "../fixtures";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { completeStage, drawNextMexicanoRound, generateStageFixtures } from "../stages";
import { recomputeStandings } from "@/server/engine-db/competition/standings";
import { deviceFor } from "./_sheets-rig";
import { putStageRules } from "../stage-rules";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterEach(() => bump.clear());
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** R26: the sports that declare a points entry - the ones a Time can end (`timeCallAdmitted`). */
const OFFERED: readonly string[] = builtinModules.filter((m) => m.americano !== undefined).map((m) => m.key).sort();
/** Each sport's standard variant (Task 4's; 329: no default, no new variant). */
const STANDARD: Readonly<Record<string, string>> = { badminton: "bwf", carrom: "icf", generic: "score", tabletennis: "bo5", tennis: "tour" };
/** RB7-T1, R24 pick 3: a timed session, the minutes at the chips' 12. */
const TIMED = { matchLength: "timed", roundMinutes: 12 };
const TIME = "core.time_called";
const NOT_OFFERED = "TIME_CALLED_NOT_OFFERED";

type Side = "home" | "away";
interface Ev {
  type: string;
  payload: Record<string, unknown>;
}
interface Court {
  id: string;
  home: string;
  away: string;
  homeP: string[];
  awayP: string[];
}

/** Who wins each unit of a game `h`-`a`, alternating while both are short of the lower score, then the leader's rest. */
function race(h: number, a: number): Side[] {
  const out: Side[] = [];
  for (let i = 0; i < Math.min(h, a); i++) out.push("home", "away");
  for (let i = 0; i < Math.abs(h - a); i++) out.push(h > a ? "home" : "away");
  return out;
}
const idOf = (c: Court, s: Side) => (s === "home" ? c.home : c.away);
/** ONE unit of play to `side`, in the sport's own event (a rally, a point, a board of one coin, a point on the tally). */
function unit(sport: string, c: Court, side: Side, n = 1): Ev {
  if (sport === "badminton" || sport === "tabletennis") return { type: `${sport}.rally`, payload: { wonBy: idOf(c, side) } };
  if (sport === "tennis") return { type: "tennis.point", payload: { by: idOf(c, side) } };
  if (sport === "carrom") return { type: "carrom.board.summary", payload: { winner: idOf(c, side), opponentCoinsLeft: n, queenTo: null } };
  return { type: "generic.score", payload: { by: idOf(c, side), points: n } };
}
/** A score of `h`-`a` in the sport's banked unit (RB7-S2: rally points; tennis GAMES, four straight points each; carrom boards, each
 *  banking the opponent's coins left - one board per side here; generic, the tally), no game closed. */
function scoreOf(sport: string, c: Court, h: number, a: number): Ev[] {
  if (sport === "tennis") return race(h, a).flatMap((s) => Array.from({ length: 4 }, () => unit(sport, c, s)));
  if (sport === "carrom" || sport === "generic") return [...(h > 0 ? [unit(sport, c, "home", h)] : []), ...(a > 0 ? [unit(sport, c, "away", a)] : [])];
  return race(h, a).map((s) => unit(sport, c, s));
}
/** The home pair ahead (RB7-T2): 5-3, tennis 2-1 in games. */
const LEAD: Readonly<Record<string, [number, number]>> = { badminton: [5, 3], carrom: [5, 3], generic: [5, 3], tabletennis: [5, 3], tennis: [2, 1] };
/** §12's level scores at Time (RB7-T3): badminton 15-15, tennis 3-3 games, carrom 7-7, table tennis 5-5, generic 4-4. */
const LEVEL: Readonly<Record<string, number>> = { badminton: 15, carrom: 7, generic: 4, tabletennis: 5, tennis: 3 };

async function membersOf(entrantId: string): Promise<string[]> {
  return (await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId} order by person_id`).map((r) => r.person_id);
}
async function courtsOf(r: TruthRig): Promise<Court[]> {
  const out: Court[] = [];
  for (const f of await fixturesOf(r.stageId)) out.push({ id: f.id, home: f.home, away: f.away, homeP: await membersOf(f.home), awayP: await membersOf(f.away) });
  return out;
}
async function seqOf(fixtureId: string): Promise<number> {
  const [{ s }] = await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fixtureId}`;
  return s;
}
async function rowOf(fixtureId: string): Promise<{ status: string; outcome: { kind?: string; winner?: string } | null }> {
  const [f] = await sql<{ status: string; outcome: { kind?: string; winner?: string } | null }[]>`select status, outcome from fixtures where id = ${fixtureId}`;
  return f!;
}
async function ledgerOf(fixtureId: string): Promise<{ id: string; type: string }[]> {
  return sql<{ id: string; type: string }[]>`select id, type from score_events where fixture_id = ${fixtureId} order by seq`;
}
/** Post `events` in order at the next seq; returns their ids. */
async function post(auth: AuthCtx, fixtureId: string, events: readonly Ev[]): Promise<string[]> {
  let seq = await seqOf(fixtureId);
  const ids: string[] = [];
  for (const ev of events) {
    const out = await scoreEvent(auth, fixtureId, { expected_seq: seq, type: ev.type, payload: ev.payload } as never);
    seq = out.seq;
    ids.push(out.event_id);
  }
  return ids;
}
const START: Ev = { type: "core.start", payload: {} };
const TIME_EV: Ev = { type: TIME, payload: {} };
async function refusalOf(p: Promise<unknown>): Promise<HttpError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error("expected a refusal, the write was accepted");
}

/** A timed (or game-out) americano of eight on the sport's standard variant; the stage's rules written before Generate; drawn and started. */
async function rigOf(sport: string, opts: { timed?: boolean; rules?: Record<string, unknown>; rounds?: number; mode?: "americano" | "mexicano"; config?: Record<string, unknown> } = {}): Promise<TruthRig> {
  const r = await truthRig({
    sport,
    ...(opts.config ? { config: opts.config } : {}),
    variant: STANDARD[sport],
    mode: opts.mode ?? "americano",
    rounds: opts.rounds ?? 2,
    stageConfig: (opts.timed ?? true) ? TIMED : {},
    generate: false,
    start: false,
  });
  if (opts.rules) await putStageRules(r.auth, r.stageId, { rules: opts.rules });
  await generateStageFixtures(r.auth, r.stageId);
  await startDivision(r.auth, r.divisionId);
  return r;
}

interface Tally {
  points: number;
  diff: number;
  won: number;
  drawn: number;
  games: number;
}
/** Each player's figures on the table the panel reads (`americanoView`). */
async function tableOf(r: TruthRig): Promise<Map<string, Tally>> {
  const view = await americanoView(r.auth, r.stageId);
  return new Map(view.leaderboard.map((x) => [x.person_id, { points: x.points, diff: x.diff, won: x.won, drawn: x.drawn, games: x.games }]));
}
/** What the court added for its four players, home pair first: [points, diff, won, drawn, games] each. */
function delta(before: Map<string, Tally>, after: Map<string, Tally>, c: Court): number[][] {
  return [...c.homeP, ...c.awayP].map((p) => {
    const [b, a] = [before.get(p)!, after.get(p)!];
    return [a.points - b.points, a.diff - b.diff, a.won - b.won, a.drawn - b.drawn, a.games - b.games];
  });
}
/** Each player's bye credits on the table the panel reads. */
async function creditsOf(r: TruthRig): Promise<Map<string, number>> {
  return new Map((await americanoView(r.auth, r.stageId)).leaderboard.map((x) => [x.person_id, x.credits]));
}
/** The bye credits the court added for its four players, home pair first (review m1: `delta` reads no credit). */
async function creditDelta(r: TruthRig, before: Map<string, number>, c: Court): Promise<number[]> {
  const after = await creditsOf(r);
  return [...c.homeP, ...c.awayP].map((p) => after.get(p)! - before.get(p)!);
}
/** The rulebook's tally of one counted court `h`-`a` for its four players (RB7-L1: the side ahead wins; level, a draw each). */
const counted = (h: number, a: number): number[][] => {
  const [hw, aw, d] = [h > a ? 1 : 0, a > h ? 1 : 0, h === a ? 1 : 0];
  return [[h, h - a, hw, d, 1], [h, h - a, hw, d, 1], [a, a - h, aw, d, 1], [a, a - h, aw, d, 1]];
};
async function courtScore(r: TruthRig, c: Court): Promise<[number | null, number | null]> {
  const view = await americanoView(r.auth, r.stageId);
  const m = view.rounds.flatMap((x) => x.matches).find((x) => x.fixture_id === c.id)!;
  return [m.team1.score, m.team2.score];
}

describe("RB7-T1 the timed flag (pure)", () => {
  it("RB7-T1 the resolved cfg carries timed only for a timed americano or mexicano, whatever the division stores", () => {
    // The pre-task cfg is the stage composition `liveStageCfg` (lib/stage-decider-off.ts, untouched by this task) with the schema's
    // defaults filled: a game-out session, a league and a knockout resolve to exactly it; a timed americano or mexicano to it plus
    // `timed: true`. Whether the engine then admits a Time is the engine's own answer (`timeCallAdmitted`), read here, not typed.
    // Fix round 1, I1 (controller ruling: the SESSION setting is the one source of `timed`): the division doors store what the sport's
    // schema admits, so a division may carry a stray `timed: true` - it is stripped from every cfg but a timed session's, so "pre" is
    // composed over the division WITHOUT it. m7: a JSON-null division config composes to null, and a timed session over it still gets
    // the flag (`{ timed: true }`, the schema's defaults filling the rest).
    const STAGES: { name: string; kind: string; config: Record<string, unknown>; timed: boolean }[] = [
      { name: "game-out americano", kind: "americano", config: { mode: "americano", courtCount: 2, rounds: 3, matchLength: "game_out" }, timed: false },
      { name: "league", kind: "league", config: { matchLength: "timed", roundMinutes: 12 }, timed: false },
      { name: "knockout", kind: "knockout", config: {}, timed: false },
      { name: "timed americano", kind: "americano", config: { mode: "americano", courtCount: 2, rounds: 3, ...TIMED }, timed: true },
      { name: "timed mexicano", kind: "americano", config: { mode: "mexicano", courtCount: 2, rounds: 3, ...TIMED }, timed: true },
    ];
    expect(OFFERED, "anti-vacuity: five offered sports").toHaveLength(5);
    let checked = 0;
    const unsupported: string[] = [];
    for (const sport of OFFERED) {
      const m = builtinModules.find((x) => x.key === sport)!;
      const variantCfg = (m.variants as Record<string, Record<string, unknown>>)[STANDARD[sport]!]!;
      expect(variantCfg.timed, `${sport}: premise, the variant holds no flag`).toBeUndefined();
      // [the division as stored, the division "pre" is composed over]
      const DIVISIONS: [string, Record<string, unknown> | null, Record<string, unknown> | null][] = [
        ["variant division", variantCfg, variantCfg],
        ["division with a stray timed", { ...variantCfg, timed: true }, variantCfg],
        ["JSON-null division", null, null],
      ];
      for (const [divName, divisionCfg, clean] of DIVISIONS) {
        for (const st of STAGES) {
          const at = `${sport} ${divName} ${st.name}`;
          const stage = { kind: st.kind, config: st.config };
          const raw = liveStageCfg(clean, stage, m as never);
          const pre = withSchemaDefaults(m as never, raw) as Record<string, unknown> | null;
          expect(pre?.timed, `${at}: premise, the pre-task cfg holds no flag`).toBeUndefined();
          const want = !st.timed ? pre : raw === null ? withSchemaDefaults(m as never, { timed: true }) : { ...pre, timed: true };
          const cfg = resolveFixtureCfg({ config_snapshot: null, rules_override: null }, divisionCfg, stage, m as never);
          expect(cfg, at).toEqual(want);
          // The engine's own declaration of which cfgs its points entry reads (`americano.admits`): generic's composes to `win_loss`
          // over a null division, which RB7-S5 never lets host an americano - the flag is set, the sport still offers no Time.
          const admits = m.americano!.admits?.((cfg ?? {}) as never) !== false;
          if (!admits) unsupported.push(at);
          expect(timeCallAdmitted(m as never, cfg as never), `${at}: the engine admits a Time`).toBe(st.timed && admits);
          checked++;
        }
      }
    }
    expect(checked, "five stage shapes x three division forms x five sports").toBe(75);
    expect(unsupported, "only generic over a JSON-null division composes to a cfg its points entry does not read").toEqual(
      STAGES.map((st) => `generic JSON-null division ${st.name}`),
    );
  });
});

describe("X-AM-11 Time ends a timed match at the score played", () => {
  it.skipIf(!HAS_DB)("X-AM-11 RB7-T4 Time at 0–0 is a draw with 0 points each and diff 0", async () => {
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      const [c] = await courtsOf(r);
      const before = await tableOf(r);
      await post(r.auth, c!.id, [START, TIME_EV]);
      const row = await rowOf(c!.id);
      expect([row.status, row.outcome?.kind, row.outcome?.winner], sport).toEqual(["decided", "draw", undefined]);
      expect(delta(before, await tableOf(r), c!), sport).toEqual(counted(0, 0));
      expect(await courtScore(r, c!), `${sport}: the court prints 0-0`).toEqual([0, 0]);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-11 RB7-T2 the leading pair at Time wins and both pairs bank the points as recorded", async () => {
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      const [, c] = await courtsOf(r);
      const [h, a] = LEAD[sport]!;
      const before = await tableOf(r);
      await post(r.auth, c!.id, [START, ...scoreOf(sport, c!, h, a)]);
      expect((await rowOf(c!.id)).status, `${sport}: premise, still in play before the Time`).toBe("in_play");
      await post(r.auth, c!.id, [TIME_EV]);
      const row = await rowOf(c!.id);
      expect([row.status, row.outcome?.winner], sport).toEqual(["decided", c!.home]);
      expect(delta(before, await tableOf(r), c!), sport).toEqual(counted(h, a));
      expect(await courtScore(r, c!), sport).toEqual([h, a]);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-11 RB7-T7 the target is the merged cfg's: badminton best of 3, Time at 0–0 in game 2 after 21–15 wins 21–15", async () => {
    // 329: the stage plays the division's standard variant (bwf: best of 3 games to 21) - no rule written. Game 1 is closed 21-15, game 2
    // stands 0-0 at Time: the home pair leads on games and wins; the pairs bank every game's points, 21 and 15.
    const r = await rigOf("badminton");
    const [c] = await courtsOf(r);
    const before = await tableOf(r);
    await post(r.auth, c!.id, [START, ...scoreOf("badminton", c!, 21, 15)]);
    expect((await rowOf(c!.id)).status, "premise: one game of three is not the match").toBe("in_play");
    await post(r.auth, c!.id, [TIME_EV]);
    const row = await rowOf(c!.id);
    expect([row.status, row.outcome?.winner]).toEqual(["decided", c!.home]);
    expect(delta(before, await tableOf(r), c!)).toEqual(counted(21, 15));
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-11 X-DR-1 RB7-T3 a level score at Time is a draw in each offered sport, no win", async () => {
    // differential: on Task 2's commit, tennis answers DRAW_NOT_ALLOWED (its module offers no draw outside a timed Time; X-DR-1).
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      const [c] = await courtsOf(r);
      const n = LEVEL[sport]!;
      const before = await tableOf(r);
      await post(r.auth, c!.id, [START, ...scoreOf(sport, c!, n, n), TIME_EV]);
      const row = await rowOf(c!.id);
      expect([row.status, row.outcome?.kind, row.outcome?.winner], sport).toEqual(["decided", "draw", undefined]);
      expect(delta(before, await tableOf(r), c!), sport).toEqual(counted(n, n));
      // The sequence (R27): the level result stands through what follows a Time - a note, then the finalize - never DRAW_NOT_ALLOWED,
      // because the exemption is the fold's active Time, not the event that happens to be written.
      await post(r.auth, c!.id, [{ type: "core.note", payload: { text: "level at Time" } }, { type: "core.finalize", payload: {} }]);
      const locked = await rowOf(c!.id);
      expect([locked.status, locked.outcome?.kind], `${sport}: finalized level`).toEqual(["finalized", "draw"]);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-11 RB7-T2 RB7-T3 M2 a timed MEXICANO, each offered sport: the lead wins, level is a draw, and the next round is drawn from those points", async () => {
    // Court 1 ends at the sport's lead (home ahead), court 2 level at Time. The draw reads the same table (M2): its top four play court 1.
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport, { mode: "mexicano" });
      const [ahead, level] = await courtsOf(r);
      const [h, a] = LEAD[sport]!;
      const n = LEVEL[sport]!;
      const before = await tableOf(r);
      await post(r.auth, ahead!.id, [START, ...scoreOf(sport, ahead!, h, a), TIME_EV]);
      await post(r.auth, level!.id, [START, ...scoreOf(sport, level!, n, n), TIME_EV]);
      const [won, drew] = [await rowOf(ahead!.id), await rowOf(level!.id)];
      expect([won.status, won.outcome?.winner], `${sport}: ahead`).toEqual(["decided", ahead!.home]);
      expect([drew.status, drew.outcome?.kind, drew.outcome?.winner], `${sport}: level`).toEqual(["decided", "draw", undefined]);
      const after = await tableOf(r);
      expect(delta(before, after, ahead!), `${sport}: ahead`).toEqual(counted(h, a));
      expect(delta(before, after, level!), `${sport}: level`).toEqual(counted(n, n));
      expect((await drawNextMexicanoRound(r.auth, r.stageId)).created, `${sport}: round 2 drawn`).toBe(2);
      const points = new Map([...ahead!.homeP.map((p) => [p, h] as const), ...ahead!.awayP.map((p) => [p, a] as const), ...[...level!.homeP, ...level!.awayP].map((p) => [p, n] as const)]);
      const sums = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2).map((f) => f.people.map((p) => points.get(p)!).sort((x, y) => y - x));
      const ranked = [...points.values()].sort((x, y) => y - x);
      expect(sums, `${sport}: court 1 holds the four highest scores, court 2 the rest`).toEqual([ranked.slice(0, 4), ranked.slice(4)]);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-11 RB7-T3 Time mid tie-break in tennis (4–4 games, tie-break 3–2) is a draw on games", async () => {
    // A short set (to 4, tie-break at 4-4; best of 1, `finalSet: "same"` - Task 4's shape) written as the stage's rules. 4-4 in games, the
    // tie-break 3-2 to home: the tie-break decides the set only when it is won, so at Time the games are level - a draw, 4 games each.
    const SHORT_SET = { gamesTo: 4, winBy: 2, tiebreakAt: 4, tiebreakTo: 5, tiebreakWinBy: 1 };
    const r = await rigOf("tennis", { rules: { bestOf: 1, set: SHORT_SET, finalSet: "same" } });
    const [c] = await courtsOf(r);
    const before = await tableOf(r);
    const tieBreak = (["home", "away", "home", "away", "home"] as const).map((s) => unit("tennis", c!, s));
    await post(r.auth, c!.id, [START, ...scoreOf("tennis", c!, 4, 4), ...tieBreak]);
    expect((await rowOf(c!.id)).status, "premise: the tie-break is under way").toBe("in_play");
    await post(r.auth, c!.id, [TIME_EV]);
    const row = await rowOf(c!.id);
    expect([row.status, row.outcome?.kind, row.outcome?.winner]).toEqual(["decided", "draw", undefined]);
    expect(delta(before, await tableOf(r), c!)).toEqual(counted(4, 4));
  }, 300_000);
});

describe("X-AM-11 RB7-T2 Time is final", () => {
  it.skipIf(!HAS_DB)("X-AM-11 RB7-T2 after Time seven kinds are refused", async () => {
    // Design §10 call 26 (I5): after a Time the ledger takes a note, the finalize and a void of THAT Time - nothing else. Each kind below
    // answers the app's 422 TIME_CALLED_NOT_OFFERED `time_called` and writes nothing, whichever guard meets it first.
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      const [c] = await courtsOf(r);
      const [first] = await post(r.auth, c!.id, [START, unit(sport, c!, "home")]).then((ids) => ids.slice(1));
      await post(r.auth, c!.id, [TIME_EV]);
      const ledger = await ledgerOf(c!.id);
      const kinds: [string, Ev][] = [
        ["a sport event", unit(sport, c!, "away")],
        ["a second Time", TIME_EV],
        ["core.forfeit", { type: "core.forfeit", payload: { by: c!.away, reason: "retired" } }],
        ["core.settle", { type: "core.settle", payload: { winner: c!.home, method: "organiser" } }],
        ["core.abandon", { type: "core.abandon", payload: { reason: "rain" } }],
        ["core.award", { type: "core.award", payload: { person: c!.homeP[0]!, key: "mvp" } }],
        ["a void of another event", { type: "core.void", payload: { event_id: first! } }],
      ];
      for (const [name, ev] of kinds) {
        const e = await refusalOf(post(r.auth, c!.id, [ev]));
        expect([e.status, e.code, e.extra], `${sport}: ${name}`).toEqual([422, NOT_OFFERED, { fixtureId: c!.id, reason: "time_called" }]);
        checked++;
      }
      expect(await ledgerOf(c!.id), `${sport}: nothing written`).toEqual(ledger);
    }
    expect(checked, "seven kinds x five sports").toBe(35);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-AM-11 RB7-T2 after Time core.finalize, core.note and the void of the Time are admitted", async () => {
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      const [c] = await courtsOf(r);
      // 1-0 to home (tennis: a game - a lone point leaves the games level).
      const ids = await post(r.auth, c!.id, [START, ...scoreOf(sport, c!, 1, 0), TIME_EV]);
      const timeId = ids.at(-1);
      // a note: the result stands
      await post(r.auth, c!.id, [{ type: "core.note", payload: { text: "Time called by the desk" } }]);
      expect([(await rowOf(c!.id)).status, (await rowOf(c!.id)).outcome?.winner], `${sport}: note`).toEqual(["decided", c!.home]);
      checked++;
      // the void of the Time: play reopens - the match is in play again and takes a sport event
      await post(r.auth, c!.id, [{ type: "core.void", payload: { event_id: timeId! } }]);
      expect([(await rowOf(c!.id)).status, (await rowOf(c!.id)).outcome], `${sport}: void of the Time`).toEqual(["in_play", null]);
      await post(r.auth, c!.id, scoreOf(sport, c!, 1, 0));
      checked++;
      // a Time again, then the finalize
      await post(r.auth, c!.id, [TIME_EV, { type: "core.finalize", payload: {} }]);
      expect([(await rowOf(c!.id)).status, (await rowOf(c!.id)).outcome?.winner], `${sport}: finalize`).toEqual(["finalized", c!.home]);
      checked++;
    }
    expect(checked, "three kinds x five sports").toBe(15);
  }, 300_000);

  it.skipIf(!HAS_DB)("RB7-T2 a void of the Time reopens play and a second Time decides by the new score", async () => {
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      const [c] = await courtsOf(r);
      const before = await tableOf(r);
      // 2-1 to home (tennis: games), Time: home wins.
      const ids = await post(r.auth, c!.id, [START, ...scoreOf(sport, c!, 2, 1), TIME_EV]);
      expect((await rowOf(c!.id)).outcome?.winner, `${sport}: the first Time`).toBe(c!.home);
      // The Time voided; away takes two more (2-3); Time again: away wins, and the table holds the second result only.
      await post(r.auth, c!.id, [{ type: "core.void", payload: { event_id: ids.at(-1)! } }, ...scoreOf(sport, c!, 0, 2), TIME_EV]);
      const row = await rowOf(c!.id);
      expect([row.status, row.outcome?.winner], sport).toEqual(["decided", c!.away]);
      expect(delta(before, await tableOf(r), c!), sport).toEqual(counted(2, 3));
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("RB7-T7 Time after badminton reaches 21 is refused by name", async () => {
    // A one-game match (the stage's rules, 329): 21-15 decides it; a Time after is the engine's ALREADY_DECIDED, said as `already_decided`.
    const r = await rigOf("badminton", { rules: { bestOf: 1 } });
    const [c] = await courtsOf(r);
    await post(r.auth, c!.id, [START, ...scoreOf("badminton", c!, 21, 15)]);
    expect((await rowOf(c!.id)).status, "premise: decided at 21").toBe("decided");
    const ledger = await ledgerOf(c!.id);
    const e = await refusalOf(post(r.auth, c!.id, [TIME_EV]));
    expect([e.status, e.code, e.extra]).toEqual([422, NOT_OFFERED, { fixtureId: c!.id, reason: "already_decided" }]);
    expect(await ledgerOf(c!.id)).toEqual(ledger);
  }, 300_000);
});

describe("RB7-T2 a time-called match is decided everywhere it is read", () => {
  it.skipIf(!HAS_DB)("RB7-T2 withdrawal and the public player-matches line read a time-called match as decided", async () => {
    // C2: the withdrawal cascade asks `deciderPending` over the stored fold (its Time included) - a time-called court owes nothing and is
    // left as it is; the public profile's line reads the result like any decided match: won / lost for a lead, drawn for a level Time.
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      await sql`update competitions set visibility = 'unlisted' where id = ${r.competitionId}`;
      const [lead, level] = await courtsOf(r);
      const [h, a] = LEAD[sport]!;
      await post(r.auth, lead!.id, [START, ...scoreOf(sport, lead!, h, a), TIME_EV]);
      await post(r.auth, level!.id, [START, TIME_EV]);
      const lineOf = async (personId: string, fixtureId: string) =>
        (await readPlayerMatchLines(sql as never, { personId, competitionId: r.competitionId, orgSlug: "o", compSlug: "c", locale: "en" })).find((l) => l.fixtureId === fixtureId)?.result;
      expect(
        [await lineOf(lead!.homeP[0]!, lead!.id), await lineOf(lead!.awayP[0]!, lead!.id), await lineOf(level!.homeP[0]!, level!.id)],
        `${sport}: the public lines`,
      ).toEqual(["won", "lost", "drawn"]);
      // A player of the time-called court leaves: the court stands as decided, nothing is written to it.
      const ledger = await ledgerOf(lead!.id);
      const leaver = r.ids[r.persons.indexOf(lead!.homeP[0]!)]!;
      const before = await rowOf(lead!.id);
      const out = await withdrawEntrantCascade(r.auth, leaver);
      expect((out as { walked_over_held?: number }).walked_over_held ?? 0, `${sport}: nothing was held`).toBe(0);
      expect(await rowOf(lead!.id), `${sport}: the court stands`).toEqual(before);
      expect(await ledgerOf(lead!.id), `${sport}: nothing written`).toEqual(ledger);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);
});

describe("RB7-O2 RB7-O3 an abandoned court", () => {
  it.skipIf(!HAS_DB)("RB7-O2 an abandoned court in a timed session counts its recorded points, the leader wins, level is no win", async () => {
    // differential: on the base, the table refused a timed abandon outright ("an abandon in timed mode is RB7-O2's") - the panel threw.
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport, { rounds: 3 });
      const [ahead, level, bare, timeZero, voided] = await courtsOf(r);
      const [h, a] = LEAD[sport]!;
      const n = LEVEL[sport]!;
      const before = await tableOf(r);
      await post(r.auth, ahead!.id, [START, ...scoreOf(sport, ahead!, h, a), { type: "core.abandon", payload: { reason: "rain" } }]);
      await post(r.auth, level!.id, [START, ...scoreOf(sport, level!, n, n), { type: "core.abandon", payload: { reason: "rain" } }]);
      expect([(await rowOf(ahead!.id)).status, (await rowOf(level!.id)).status], `${sport}: premise`).toEqual(["abandoned", "abandoned"]);
      const after = await tableOf(r);
      expect(delta(before, after, ahead!), `${sport}: ahead`).toEqual(counted(h, a));
      expect(delta(before, after, level!), `${sport}: level`).toEqual(counted(n, n));
      expect(await courtScore(r, ahead!), `${sport}: the court prints its score`).toEqual([h, a]);
      // Fix round 1, I2 (controller ruling: "play began" = an active core.start): Start -> Abandon keeps its recorded 0-0 - a counted
      // level game for all four, no credit - exactly what Start -> Time banks (RB7-T4).
      const [pre, preC] = [await tableOf(r), await creditsOf(r)];
      await post(r.auth, bare!.id, [START, { type: "core.abandon", payload: { reason: "rain" } }]);
      await post(r.auth, timeZero!.id, [START, TIME_EV]);
      const post2 = await tableOf(r);
      expect(delta(pre, post2, bare!), `${sport}: Start -> Abandon`).toEqual(counted(0, 0));
      expect(delta(pre, post2, timeZero!), `${sport}: Start -> Time`).toEqual(counted(0, 0));
      expect(await creditDelta(r, preC, bare!), `${sport}: Start -> Abandon credits no one`).toEqual([0, 0, 0, 0]);
      expect(await creditDelta(r, preC, timeZero!), `${sport}: Start -> Time credits no one`).toEqual([0, 0, 0, 0]);
      expect(await courtScore(r, bare!), `${sport}: the bare-Start court prints 0-0`).toEqual([0, 0]);
      // R27, the empty input: a Start voided before the abandon - play never began - counts no game, and the four get a credit each
      // (O3's; review m1: the credit itself asserted).
      const [pre3, pre3C] = [await tableOf(r), await creditsOf(r)];
      const [startId] = await post(r.auth, voided!.id, [START]);
      await post(r.auth, voided!.id, [{ type: "core.void", payload: { event_id: startId } }, { type: "core.abandon", payload: { reason: "rain" } }]);
      expect((await rowOf(voided!.id)).status, `${sport}: premise, abandoned`).toBe("abandoned");
      expect(delta(pre3, await tableOf(r), voided!), `${sport}: abandoned before play`).toEqual([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]);
      expect(await creditDelta(r, pre3C, voided!), `${sport}: a credit each`).toEqual([1, 1, 1, 1]);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("RB7-O3 an abandoned game-out court still credits all four", async () => {
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport, { timed: false });
      const [c] = await courtsOf(r);
      const [h, a] = LEAD[sport]!;
      const before = await tableOf(r);
      await post(r.auth, c!.id, [START, ...scoreOf(sport, c!, h, a), { type: "core.abandon", payload: { reason: "rain" } }]);
      expect(delta(before, await tableOf(r), c!), `${sport}: no game counted`).toEqual([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]);
      const view = await americanoView(r.auth, r.stageId);
      for (const p of [...c!.homeP, ...c!.awayP]) expect(view.leaderboard.find((x) => x.person_id === p)!.credits, `${sport}: a credit`).toBe(1);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("RB7-O2 a player who leaves mid-round in a timed session: her court in play is abandoned and counts, never refused", async () => {
    // Coordinator carry (B4 review): the withdrawal cascade abandons her court in play (`core.abandon`, withdrawal.ts). In a timed session
    // that abandon is O2's: counted at the recorded points - the write is never refused and the table never locks. Her own row keeps her
    // played points (ruling 314; review m10). Fix round 1, I2: after a bare Start play began, so the same holds at 0-0 - all four, her
    // row included, bank a counted level game and nobody is credited.
    let checked = 0;
    for (const sport of OFFERED) {
      const [h, a] = LEAD[sport]!;
      for (const [what, scored] of [["played", [h, a]], ["bare Start", [0, 0]]] as const) {
        const at = `${sport} ${what}`;
        const r = await rigOf(sport);
        const [c] = await courtsOf(r);
        const [before, beforeC] = [await tableOf(r), await creditsOf(r)];
        await post(r.auth, c!.id, [START, ...(what === "played" ? scoreOf(sport, c!, h, a) : [])]);
        const leaver = c!.awayP[0]!;
        await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(leaver)]!);
        const ledger = await ledgerOf(c!.id);
        expect([(await rowOf(c!.id)).status, ledger.at(-1)!.type], `${at}: her court was abandoned`).toEqual(["abandoned", "core.abandon"]);
        const after = await tableOf(r);
        expect(after.has(leaver), `${at}: her row is still on the table`).toBe(true);
        expect(delta(before, after, c!), `${at}: all four, her row included`).toEqual(counted(scored[0], scored[1]));
        expect(await creditDelta(r, beforeC, c!), `${at}: nobody credited`).toEqual([0, 0, 0, 0]);
        expect(await courtScore(r, c!), `${at}: the court prints its score`).toEqual([...scored]);
        checked++;
      }
    }
    expect(checked, "two legs x five sports").toBe(10);
  }, 600_000);
});

describe("RB7-T8 RB7-T6 the scorer's device", () => {
  it.skipIf(!HAS_DB)("RB7-T8 a time-called badminton fixture refuses a write at engine_epoch foldEpochOf − 1 (426)", async () => {
    const r = await rigOf("badminton");
    const [c] = await courtsOf(r);
    const [timeId] = await post(r.auth, c!.id, [START, unit("badminton", c!, "home"), TIME_EV]).then((ids) => ids.slice(2));
    bump.set("badminton", 1);
    const epoch = foldEpochOf("badminton");
    const ledger = await ledgerOf(c!.id);
    // The void of the Time - the one write that changes the fold after it - from a phone one epoch behind.
    const seq = await seqOf(c!.id);
    const e = await refusalOf(scoreEvent(r.auth, c!.id, { expected_seq: seq, type: "core.void", payload: { event_id: timeId! }, engine_epoch: epoch - 1 }));
    expect([e.status, e.code]).toEqual([426, "ENGINE_OUTDATED"]);
    expect(await ledgerOf(c!.id), "nothing written").toEqual(ledger);
    // ...and at the server's epoch it is accepted (the other direction).
    await scoreEvent(r.auth, c!.id, { expected_seq: seq, type: "core.void", payload: { event_id: timeId! }, engine_epoch: epoch });
    expect((await rowOf(c!.id)).status).toBe("in_play");
  }, 300_000);

  it.skipIf(!HAS_DB)("RB7-T6 the pad load carries the round length for a timed americano fixture and null otherwise", async () => {
    const timed = await rigOf("generic");
    const gameOut = await rigOf("generic", { timed: false });
    const mexicano = await rigOf("badminton", { mode: "mexicano" });
    const [t] = await courtsOf(timed);
    const [g] = await courtsOf(gameOut);
    const [m] = await courtsOf(mexicano);
    expect((await loadFixturePadCfg(timed.auth, t!.id)).americanoTiming, "timed americano").toEqual({ roundMinutes: 12 });
    expect((await loadFixturePadCfg(mexicano.auth, m!.id)).americanoTiming, "timed mexicano").toEqual({ roundMinutes: 12 });
    expect((await loadFixturePadCfg(gameOut.auth, g!.id)).americanoTiming, "game out").toBeNull();
    // A league fixture of the same org: no session, no round length.
    const { seedBracket, declaredVariant } = await import("@/server/engine-db/__tests__/helpers/seed-bracket");
    const league = await seedBracket({ sport: "generic", variant: declaredVariant("generic", "score"), stageKind: "league", entrants: 4 });
    expect((await loadFixturePadCfg(league.auth, league.fixtureIds[0]!)).americanoTiming, "league").toBeNull();
  }, 300_000);
});

describe("T15 F2 a mexicano round drawn from a result carries that result forward (review I3)", () => {
  it.skipIf(!HAS_DB)("RB7-M5 RB7-T2 a device link's void of a Time is admitted before Draw next round and refused 403 RESULT_CARRIED_FORWARD after it", async () => {
    // Round N + 1 of a mexicano is drawn from round N's table; a scorer's takeback afterwards would leave the table and the drawn round
    // disagreeing, silently. The organiser corrects it (the device link may not), as after a Swiss pairing (scorer sheets 4.3).
    // differential: today the device's void after the draw is admitted (the predicate asks swiss only).
    const r = await rigOf("generic", { mode: "mexicano" });
    const [c1, c2] = await courtsOf(r);
    const device = await deviceFor(r.auth, c1!.id);
    const [timeId] = (await post(device, c1!.id, [START, ...scoreOf("generic", c1!, 5, 3), TIME_EV])).slice(-1);
    // Before the draw: the device's own takeback is admitted (empty case: nothing has moved on), and its Time again decides the court.
    await post(device, c1!.id, [{ type: "core.void", payload: { event_id: timeId! } }]);
    expect((await rowOf(c1!.id)).status, "before the draw: the void is admitted").toBe("in_play");
    const [again] = (await post(device, c1!.id, [TIME_EV])).slice(-1);
    await post(r.auth, c2!.id, [START, ...scoreOf("generic", c2!, 4, 2), TIME_EV]);
    await drawNextMexicanoRound(r.auth, r.stageId);
    expect((await fixturesOf(r.stageId)).filter((f) => f.round_no === 2).length, "premise: round 2 drawn").toBe(2);
    const ledger = await ledgerOf(c1!.id);
    const e = await refusalOf(scoreEvent(device, c1!.id, { expected_seq: await seqOf(c1!.id), type: "core.void", payload: { event_id: again! } }));
    expect([e.status, e.code], "after the draw: carried forward").toEqual([403, "RESULT_CARRIED_FORWARD"]);
    expect(await ledgerOf(c1!.id), "nothing written").toEqual(ledger);
    // The organiser still corrects it (the house contract for a carried result).
    await post(r.auth, c1!.id, [{ type: "core.void", payload: { event_id: again! } }]);
    expect((await rowOf(c1!.id)).status, "the organiser's void stands").toBe("in_play");
    // Another mode: an americano draws every round at Generate, so its later rounds never carry a round's result forward.
    const am = await rigOf("generic");
    const [a1] = await courtsOf(am);
    const amDevice = await deviceFor(am.auth, a1!.id);
    const [amTime] = (await post(amDevice, a1!.id, [START, ...scoreOf("generic", a1!, 5, 3), TIME_EV])).slice(-1);
    await post(amDevice, a1!.id, [{ type: "core.void", payload: { event_id: amTime! } }]);
    expect((await rowOf(a1!.id)).status, "an americano's device takeback stays admitted").toBe("in_play");
  }, 300_000);
});

// T15 F7 (review I4; engine hand-over): a set kernel's `matchPoints` throws INVALID_EVENT on a time-called WIN at a set score its `pointsMap`
// does not price (a lead inside set 1 is a win at 0-0 sets). An americano's table is `americanoStoredTable` (personal points), and its
// completion needs statuses only: the league fold's competition points (`standingsDelta`) must never be asked of it.
describe('T15 F7 a timed set-sport americano under a division pointsMap with no "*"', () => {
  it.skipIf(!HAS_DB)("I4 RB7-T2 RB7-T4 Time at 0-0 sets (a lead on one court, level on the rest): the stored table reads it and Complete succeeds", async () => {
    const r = await rigOf("badminton", { config: { pointsMap: { "2-0": [3, 0], "2-1": [2, 1] } } });
    const [div] = await sql<{ map: Record<string, unknown> }[]>`select config -> 'pointsMap' as map from divisions where id = ${r.divisionId}`;
    expect(Object.keys(div!.map).sort(), "premise: the division's own door stored a map with no '*'").toEqual(["2-0", "2-1"]);
    const courts = await courtsOf(r);
    const all = await fixturesOf(r.stageId);
    expect(all.length, "premise: two rounds of two courts").toBe(4);
    const lead = courts[0]!;
    await post(r.auth, lead.id, [START, ...scoreOf("badminton", lead, 5, 3), TIME_EV]);
    for (const c of all.filter((x) => x.id !== lead.id)) await post(r.auth, c.id, [START, TIME_EV]);
    const kinds = await Promise.all(all.map(async (c) => (await rowOf(c.id)).outcome?.kind));
    expect(kinds.filter((k) => k === "win").length, "premise: one win at 0-0 sets").toBe(1);
    expect(kinds.filter((k) => k === "draw").length, "premise: three level").toBe(3);
    await recomputeStandings(r.auth.orgId, r.stageId);
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
    const [snap] = await sql<{ rows: { points: number }[] }[]>`select rows from standings_snapshots where stage_id = ${r.stageId} and pool_id is null`;
    // The lead court's four: 5 + 5 + 3 + 3 personal points; every other court 0 (RB7-T2, T4). Bye credit: eight on two courts, nobody sits.
    expect(snap!.rows.length).toBe(8);
    expect(snap!.rows.reduce((n, x) => n + x.points, 0)).toBe(16);
  }, 120_000);
});

// ─── T15 F10: what the panel and the public profile say of a court (review m-10, m-11, m-14) ──────────────────────────────────────────────

describe("T15 F10 the court row and the public line say what the table counts", () => {
  const courtIn = async (r: TruthRig, c: Court) => (await americanoView(r.auth, r.stageId)).rounds.flatMap((x) => x.matches).find((x) => x.fixture_id === c.id)!;

  it.skipIf(!HAS_DB)("m-11 a court in play shows its points so far, in each offered sport; they count nothing on the table yet", async () => {
    // differential: today [null, null] - a dash under the Score chip while the match is being scored.
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      const [c, untouched] = await courtsOf(r);
      const [h, a] = LEAD[sport]!;
      const before = await tableOf(r);
      await post(r.auth, c!.id, [START, ...scoreOf(sport, c!, h, a)]);
      expect((await rowOf(c!.id)).status, `${sport}: premise`).toBe("in_play");
      expect(await courtScore(r, c!), `${sport}: the points so far`).toEqual([h, a]);
      expect(await courtScore(r, untouched!), `${sport}: a court not started has none`).toEqual([null, null]);
      expect(delta(before, await tableOf(r), c!), `${sport}: nothing counted`).toEqual([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("m-10 a walkover stays a walkover on the court once it is finalized; a played court is none", async () => {
    let checked = 0;
    for (const sport of OFFERED) {
      const r = await rigOf(sport);
      const [gone, played] = await courtsOf(r);
      const [h, a] = LEAD[sport]!;
      await post(r.auth, gone!.id, [{ type: "core.forfeit", payload: { by: gone!.away, reason: "walkover" } }]);
      expect([(await rowOf(gone!.id)).status, (await courtIn(r, gone!)).walkover], `${sport}: forfeited`).toEqual(["forfeited", true]);
      await post(r.auth, gone!.id, [{ type: "core.finalize", payload: {} }]);
      await post(r.auth, played!.id, [START, ...scoreOf(sport, played!, h, a), TIME_EV, { type: "core.finalize", payload: {} }]);
      expect([(await rowOf(gone!.id)).status, (await rowOf(played!.id)).status], `${sport}: premise, both finalized`).toEqual(["finalized", "finalized"]);
      expect([(await courtIn(r, gone!)).walkover, (await courtIn(r, played!)).walkover], `${sport}: the walkover, the played court`).toEqual([true, false]);
      expect(await courtScore(r, gone!), `${sport}: a walkover has no points`).toEqual([null, null]);
      checked++;
    }
    expect(checked).toBe(5);
  }, 300_000);

  it.skipIf(!HAS_DB)("m-14 RB7-O2 a timed court abandoned after Start: the public line says won, lost or drawn as the table counts it; game out says none", async () => {
    // differential: today null for every player of an abandoned court, while the same court is a win, a loss or a draw on the table.
    let checked = 0;
    for (const sport of OFFERED) {
      const [h, a] = LEAD[sport]!;
      const n = LEVEL[sport]!;
      const ABANDON: Ev = { type: "core.abandon", payload: { reason: "rain" } };
      for (const timed of [true, false]) {
        const r = await rigOf(sport, { timed });
        await sql`update competitions set visibility = 'unlisted' where id = ${r.competitionId}`;
        const [ahead, level, behind] = await courtsOf(r);
        await post(r.auth, ahead!.id, [START, ...scoreOf(sport, ahead!, h, a), ABANDON]);
        await post(r.auth, level!.id, [START, ...scoreOf(sport, level!, n, n), ABANDON]);
        await post(r.auth, behind!.id, [START, ...scoreOf(sport, behind!, a, h), ABANDON]);
        const said = async (personId: string, c: Court) => {
          const line = (await readPlayerMatchLines(sql as never, { personId, competitionId: r.competitionId, orgSlug: "o", compSlug: "c", locale: "en" })).find((l) => l.fixtureId === c.id);
          expect(line, `${sport}: premise, the court is listed`).toBeDefined();
          return line!.result;
        };
        const got = [
          await said(ahead!.homeP[0]!, ahead!), await said(ahead!.awayP[0]!, ahead!),
          await said(level!.homeP[0]!, level!), await said(level!.awayP[0]!, level!),
          await said(behind!.homeP[0]!, behind!), await said(behind!.awayP[0]!, behind!),
        ];
        expect(got, `${sport} ${timed ? "timed (O2: counted)" : "game out (O3: a credit, no result)"}`).toEqual(
          timed ? ["won", "lost", "drawn", "drawn", "lost", "won"] : [null, null, null, null, null, null],
        );
        checked++;
      }
    }
    expect(checked, "two round formats x five sports").toBe(10);
  }, 600_000);
});
