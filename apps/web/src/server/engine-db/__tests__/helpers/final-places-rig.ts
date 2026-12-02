// Final places (Option A): the pure rig the reader's tests play brackets with. It builds the engine's `BracketFixture` rows the way
// the app does (`bracketFixturesOf`): per-lane 0-BASED rounds (`engineRoundOf`), the generator's feeds (`homeFrom`/`awayFrom`)
// attached, the reset marked `conditional`, a winner seated in its next line the moment its source settles, a bye or a line with
// nobody settled at once. It plays the generator's own fixture order (a topological one), `stopAfter` decisions deep, so a test can
// freeze a bracket mid-stage and then play the SAME bracket on to its end.
//
// EXPECTED values never come from here: the oracles below turn the PLAYED rows into exits and hand those to the rulebook's own
// functions (`placesRB6`, `bracketProgression.ranks`, packages/reference) - never `bracketRanks`, never the reader under test.
import { generateDoubleElim, generateSingleElim, type BracketFixtureGen, type GeneratedBracket } from "@seazn/engine/scheduling";
import { SETTLED_FIXTURE_STATUSES, resetOwed, type BracketFixture, type BracketStage } from "@seazn/engine/competition";
import {
  bracketProgression,
  placesRB6,
  vacatedLbRoundRB6,
  type DoubleElimTitle,
  type RankInput,
} from "../../../../../../../packages/reference/src/index.ts";

export const idsOf = (n: number): string[] => Array.from({ length: n }, (_, i) => `e${i + 1}`);
export const seedsOf = (n: number): Map<string, number> => new Map(idsOf(n).map((id, i) => [id, i + 1]));

export function doubleElim(n: number, bracketReset: boolean): GeneratedBracket {
  return generateDoubleElim({ entrants: idsOf(n), seeds: seedsOf(n), bracketReset });
}
export function knockout(n: number, thirdPlace: boolean): GeneratedBracket {
  return generateSingleElim({ entrants: idsOf(n), seeds: seedsOf(n), ...(thirdPlace ? { thirdPlace: true } : {}) });
}
export function stageOf(kind: "knockout" | "double_elim", n: number): BracketStage {
  return { id: `stage-${kind}-${n}`, kind, entrants: idsOf(n), seeds: seedsOf(n) };
}

export interface PlayOpts {
  /** Who wins a two-seat line, by the order its decision is made in. Default: the better seed (lower number). */
  choose?: (home: string, away: string, decision: number) => "home" | "away";
  /** Stop making DECISIONS after this many (byes, and lines nobody can play, still settle: the app settles them at once). */
  stopAfter?: number;
  /** Fixture id -> the entrant who is out of the stage there (withdrawn): a walkover with `walkedOver: "loser"`. */
  withdraw?: ReadonlyMap<string, string>;
  /** Fixture ids both sides walk from. */
  doubleWalkover?: ReadonlySet<string>;
}

const SETTLED = SETTLED_FIXTURE_STATUSES;

/** Per-lane 0-based rounds: the engine's convention for a stored row (`engineRoundOf`). */
function laneRounds(gen: BracketFixtureGen[]): Map<string, number> {
  const min = new Map<string, number>();
  for (const g of gen) min.set(g.bracket ?? "-", Math.min(min.get(g.bracket ?? "-") ?? Infinity, g.round));
  return new Map(gen.map((g) => [g.id, g.round - min.get(g.bracket ?? "-")!]));
}

export function playRows(gen: GeneratedBracket, opts: PlayOpts = {}): { rows: BracketFixture[]; decisions: number } {
  const rounds = laneRounds(gen.fixtures);
  const choose = opts.choose ?? ((home, away) => ((seedOf(away) < seedOf(home)) ? "away" : "home"));
  const byId = new Map<string, BracketFixture>();
  const rows: BracketFixture[] = [];
  let decisions = 0;
  const seat = (ref: BracketFixtureGen["homeFrom"]): string | undefined => {
    if (ref === undefined) return undefined;
    const source = byId.get(ref.fixtureId);
    if (source === undefined || !SETTLED.has(source.status)) return undefined;
    if (ref.side === "winner") return source.winner;
    return source.walkedOver === "loser" ? undefined : source.loser; // a withdrawn entrant never takes a loser's seat onward
  };
  const sourcesSettled = (g: BracketFixtureGen): boolean =>
    [g.homeFrom, g.awayFrom].every((r) => r === undefined || (byId.get(r.fixtureId) !== undefined && SETTLED.has(byId.get(r.fixtureId)!.status)));
  for (const g of gen.fixtures) {
    const home = g.home ?? seat(g.homeFrom);
    const away = g.away ?? seat(g.awayFrom);
    const base: BracketFixture = {
      id: g.id,
      round: rounds.get(g.id)!,
      ...(g.bracket === undefined ? {} : { bracket: g.bracket }),
      ...(g.isFinal === undefined ? {} : { isFinal: g.isFinal }),
      ...(g.thirdPlace === undefined ? {} : { thirdPlace: g.thirdPlace }),
      ...(g.conditional === true ? { conditional: true } : {}),
      ...(g.homeFrom === undefined ? {} : { homeFrom: g.homeFrom }),
      ...(g.awayFrom === undefined ? {} : { awayFrom: g.awayFrom }),
      ...(home === undefined ? {} : { home }),
      ...(away === undefined ? {} : { away }),
      status: "scheduled",
    };
    let row: BracketFixture = base;
    if (sourcesSettled(g)) {
      const walkover = (loser: string): BracketFixture => ({ ...base, status: "walkover", winner: loser === home ? away : home, loser });
      if (g.award !== undefined) row = { ...base, status: "walkover", winner: g.award };
      else if (g.conditional === true && !resetOwed([...rows, { ...base, conditional: true }])) row = { ...base, status: "void" };
      else if (home !== undefined && away !== undefined) {
        if (opts.doubleWalkover?.has(g.id) === true) row = { ...base, status: "walkover", walkedOver: "both" };
        else if (opts.withdraw?.has(g.id) === true) row = { ...walkover(opts.withdraw.get(g.id)!), walkedOver: "loser" };
        else if (opts.stopAfter === undefined || decisions < opts.stopAfter) {
          const side = choose(home, away, decisions);
          decisions += 1;
          const [winner, loser] = side === "home" ? [home, away] : [away, home];
          row = { ...base, status: "decided", winner, loser };
        }
      } else if (home !== undefined || away !== undefined) row = { ...base, status: "walkover", winner: (home ?? away)! };
      else row = { ...base, status: "void" };
    }
    byId.set(g.id, row);
    rows.push(row);
  }
  return { rows, decisions };
}

function seedOf(id: string): number {
  return Number(id.slice(1));
}

/** How many decisions a full play of this bracket makes (a probe run to the end). */
export function decisionsToEnd(gen: GeneratedBracket, opts: PlayOpts = {}): number {
  return playRows(gen, opts).decisions;
}

// ------------------------------------------------------------------------------------------------------------------------------
// Oracles: the played rows' own outcomes -> exits -> the rulebook's functions.
// ------------------------------------------------------------------------------------------------------------------------------

/** RB6-R1..R10 from who went out where, on a bracket played to its end. Returns the entrant -> place map. */
export function placesDoubleElim(rows: readonly BracketFixture[], entrants: readonly string[]): ReadonlyMap<string, number> {
  const exits: { entrantId: string; lbRound: number | "deciding" }[] = [];
  for (const r of rows) {
    if (!SETTLED.has(r.status) || r.bracket === undefined || r.bracket === "GF") continue;
    const lane = r.bracket;
    const roundNo = r.round + 1; // the lane's 1-BASED round
    const out = (id: string | undefined): void => {
      if (id === undefined) return;
      exits.push({ entrantId: id, lbRound: lane === "LB" ? roundNo : vacatedLbRoundRB6({ lane: "WB", round: roundNo }) });
    };
    if (r.walkedOver === "both") {
      out(r.home);
      out(r.away);
    } else if (r.loser !== undefined && (lane === "LB" || r.walkedOver === "loser")) {
      out(r.loser);
    }
  }
  const reset = rows.find((r) => r.conditional === true);
  const gf = rows.find((r) => r.bracket === "GF" && r.conditional !== true)!;
  const deciding = reset !== undefined && reset.status !== "void" && SETTLED.has(reset.status) ? reset : gf;
  let title: DoubleElimTitle;
  if (deciding.walkedOver === "both") {
    title = { kind: "vacant", finalists: [deciding.home!, deciding.away!] };
  } else if (deciding.jointWinners === true) {
    // X-CH-4 / RB6-R9: a final ruled a joint win crowns both seats; the stored row names no winner and no loser.
    title = { kind: "joint", winners: [deciding.home!, deciding.away!] };
  } else {
    title = { kind: "champion", champion: deciding.winner!, runnerUp: deciding.loser ?? null };
  }
  const finalists =
    title.kind === "vacant" ? [...title.finalists] : title.kind === "joint" ? [...title.winners] : [title.champion, ...(title.runnerUp !== null ? [title.runnerUp] : [])];
  const places = placesRB6({ title, exits: [...exits, ...finalists.map((entrantId) => ({ entrantId, lbRound: "deciding" as const }))] });
  if ([...places.keys()].sort().join() !== [...entrants].sort().join()) throw new Error("rig: the rulebook did not place every entrant exactly once");
  return places;
}

/** A knockout's final with ONE finalist: a semi-final both sides walked from leaves the other semi's winner meeting nobody. RB4 names a champion and a
 *  runner-up (or a vacant title, both finalists out), so the rulebook has no place for the entrants it leaves unplaced here; a caller asks first. */
export function loneFinalist(rows: readonly BracketFixture[]): boolean {
  const final = rows.find((r) => r.isFinal === true && r.thirdPlace !== true)!;
  return final.walkedOver !== "both" && final.jointWinners !== true && final.loser === undefined;
}

/** RB4-T2/T3/T6, C1/C3/C4 for a knockout played to its end: the places 1 to 4 only (below the semi-finals the rulebook is seed-ordered). The rest of the
 *  field is handed over as `others` (the round each went out in, and its seed) because with fewer than two semi-final losers the best of them takes 4th. */
export function placesKnockout(rows: readonly BracketFixture[]): ReadonlyMap<string, number> {
  const lone = loneFinalist(rows);
  const final = rows.find((r) => r.isFinal === true && r.thirdPlace !== true)!;
  const playOff = rows.find((r) => r.thirdPlace === true);
  const semiLosers = rows
    .filter((r) => r.round === final.round - 1 && r.thirdPlace !== true && SETTLED.has(r.status) && r.loser !== undefined)
    .map((r) => r.loser!);
  const playedOff = playOff !== undefined && playOff.status !== "void" && semiLosers.length === 2;
  const title: RankInput["title"] =
    final.walkedOver === "both"
      ? { kind: "vacant", finalists: [final.home!, final.away!] }
      : final.jointWinners === true
        ? { kind: "joint", winners: [final.home!, final.away!] }
        : { kind: "champion", champion: final.winner!, runnerUp: lone ? NO_RUNNER_UP : final.loser! };
  const finalists = title.kind === "vacant" ? [...title.finalists] : title.kind === "joint" ? [...title.winners] : [title.champion, title.runnerUp];
  const placed = new Set<string>([...finalists, ...semiLosers]);
  // The round each remaining entrant went out in: the line it lost, or walked out of (both sides absent), outside the third-place match.
  const wentOut = new Map<string, number>();
  for (const r of rows) {
    if (!SETTLED.has(r.status) || r.thirdPlace === true) continue;
    for (const id of r.walkedOver === "both" ? [r.home, r.away] : [r.loser]) if (id !== undefined) wentOut.set(id, r.round);
  }
  const everyone = new Set<string>(rows.flatMap((r) => [r.home, r.away, r.winner, r.loser]).filter((id): id is string => id !== undefined));
  // With a lone finalist the rulebook names neither a runner-up nor the place of the pair walked out beside them, so nobody else is asked for.
  const others = lone ? [] : [...everyone].filter((id) => !placed.has(id)).map((entrant) => ({ entrant, eliminatedRound: wentOut.get(entrant) ?? 0, seed: seedOf(entrant) }));
  const input: RankInput = {
    thirdPlace: playedOff ? "playoff" : "shared",
    title,
    semiLosers,
    ...(playedOff
      ? {
          playoff:
            playOff!.walkedOver === "both"
              ? { kind: "both_out" as const }
              : playOff!.loser === undefined
                ? // A semi-final loser who withdrew never took the play-off seat: the other walks it over (the rulebook's `walkover`, the absent one its loser).
                  { kind: "walkover" as const, winner: playOff!.winner!, loser: semiLosers.find((id) => id !== playOff!.winner)! }
                : { kind: "decided" as const, winner: playOff!.winner!, loser: playOff!.loser! },
        }
      : {}),
    others,
  };
  // The card stops at the semi-finals: the places the rulebook gives below 4th are not printed, so they are not compared.
  return new Map(bracketProgression.ranks(input).filter((p) => p.rank <= 4 && p.entrant !== NO_RUNNER_UP).map((p) => [p.entrant, p.rank]));
}

/** The stand-in named as runner-up of a final with one finalist (RB4 has none); dropped from the oracle's answer. */
const NO_RUNNER_UP = "<no-runner-up>";
