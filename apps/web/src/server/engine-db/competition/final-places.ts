// Final places (Option A, owner 2026-12-02): the ONE reader of a bracket's places AS THE STAGE PLAYS - the "Final places" card on the public
// bracket and the console's reads it, for a double elimination and a single knockout. Pure: the engine's `BracketStage` and
// `BracketFixture[]` in (what `readBracketStage` builds from the stored rows), a plain serialisable read out. No component computes a place.
//
// WHAT "FINAL" MEANS (owner ruling 2: "an entrant's elimination makes their place final"). The engine ranks a half-played bracket
// provisionally (B3-3): everyone still in play is counted as going out LATER than everyone already out, which is only true once no
// unplayed line can still send somebody out earlier. A place NUMBER is structural - 1 plus the entrants who go out later - so it is settled the
// moment an entrant is out and the rest of the stage is played as a bracket plays: matches decided, withdrawals, byes. The reader asks the engine itself for it: `bracketRanks` over
// the bracket with every unplayed line completed on paper (the winners fed on through the stored feeds; the home side wins every line - the
// number does not depend on who). An entrant who is really out - seated, dead seats read through their feeds, in no unsettled line - holds that
// place. A place that is still shared with a line to come says "shared" already.
//
// THE ONE EXCEPTION (review I-1, controller ruling 2026-12-02): a LATER DOUBLE WALKOVER - both sides absent, RB6-F5 / R10, `core.forfeit` by
// "both" - on a line still open takes two more entrants out at once, so it can re-rank entrants already placed behind them: a losers'-bracket
// exit that shared its place with a line still to come moves up (RB6-R10's own example), and a knockout's "3rd, shared" becomes a lone "3rd"
// when the other semi-final is walked by both sides. The card then simply UPDATES to the rulebook's new places. Nothing else moves a shown
// place: a single withdrawal never does (final-places-moves.test.ts walks every open line x withdraw / double walkover at every prefix, and
// checks what is shown afterwards against the rulebook's oracle). Never claim more than that.
// The title needs no rule of its own: an unsettled final seats its sides (through their feeds when the row does not), so they are in play
// and the champion and runner-up are final exactly when the last final is - a reset still owed included.
//
// A finished stage (`isBracketStageComplete`) is the engine's own `completeBracketStage` ranks - the very snapshot the Table tab reads.
// A bracket the engine cannot rank, or cannot complete on paper (a dangling feed, a cycle), is WITHHELD - an empty card, never a thrown
// error on a public page.
//
// A single knockout stops at the semi-finals (RB4-R2: below them the places are seed-ordered, not earned): the card prints the champion and
// whoever went out in the final or the semi-final round (the third-place match included), and nobody who went out earlier. That is a rule about
// WHERE an entrant went out, not a rank cut: a double walkover in a quarter-final leaves fewer than two semi-final losers, so the best of the
// rest would take 4th - by seed, among a field that may not have finished going out - and a shown place must not depend on that.
import {
  SETTLED_FIXTURE_STATUSES,
  bracketRanks,
  bracketTitle,
  completeBracketStage,
  isBracketStageComplete,
  resolveDeadSeats,
  roundRole,
  type BracketFixture,
  type BracketStage,
  type RoundRole,
} from "@seazn/engine/competition";

/** Where an entrant's run ended - the console's staff line. Never on a public surface (`withoutExits`). */
export type PlaceExit =
  | { kind: "won_final" }
  | { kind: "lost_final" }
  /** P2 #347: a double elimination's 2nd who won the first grand final and lost the reset. */
  | { kind: "lost_reset" }
  | { kind: "won_third" }
  | { kind: "lost_third" }
  /** P2 #347: a double elimination entrant walked out of the line their run ended in (withdrawn or disqualified there). */
  | { kind: "withdrew" }
  | { kind: "out"; role: RoundRole };

export interface PlaceHolder {
  entrantId: string;
  exit: PlaceExit | null;
}

export interface PlaceGroup {
  rank: number;
  /** Another entrant holds (or, with a line still to play, will hold) the same place. */
  shared: boolean;
  /** Only the entrants whose place is final NOW, in seed order. */
  holders: PlaceHolder[];
}

export interface FinalPlacesRead {
  kind: "knockout" | "double_elim";
  /** The stage is a PLATE (fed only by another stage's losers): its card is titled "Plate places". Always false from `finalPlacesOf` - a bracket's rows do not
   *  say whether another stage feeds it; the division-level read (`readDivisionFinalPlaces`) knows the progression graph and sets it. */
  plate: boolean;
  /** Every line is settled and the engine ranked the stage. */
  complete: boolean;
  /** The entrants the stage ranks ("8 entrants"). */
  entrants: number;
  /** Both finalists left before the deciding match: nobody is 1st (RB6-R8). The card prints "Title vacant". */
  vacantTitle: boolean;
  /** Ascending by rank. Empty until somebody's place is final. */
  groups: PlaceGroup[];
}

const CARD_KINDS: ReadonlySet<string> = new Set(["knockout", "double_elim"]);
const SETTLED: ReadonlySet<string> = SETTLED_FIXTURE_STATUSES;

/** The same bracket with every unsettled line completed on paper: `side` wins every line with two seats. Null when it cannot be (a feed that
 *  names no fixture, a cycle): the caller withholds. Pure - the rows it is given are not touched. */
function completion(real: readonly BracketFixture[], side: "home" | "away"): BracketFixture[] | null {
  const rows = new Map<string, BracketFixture>(real.map((f) => [f.id, { ...f }]));
  const settled = (id: string): boolean => {
    const row = rows.get(id);
    return row !== undefined && SETTLED.has(row.status);
  };
  const seatFrom = (ref: BracketFixture["homeFrom"]): string | undefined => {
    const source = ref === undefined ? undefined : rows.get(ref.fixtureId);
    if (ref === undefined || source === undefined || !SETTLED.has(source.status)) return undefined;
    if (ref.side === "winner") return source.winner;
    return source.loser;
  };
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const f of rows.values()) {
      if (SETTLED.has(f.status)) continue;
      const feeds = [f.homeFrom, f.awayFrom].filter((r): r is NonNullable<typeof r> => r !== undefined);
      if (!feeds.every((r) => settled(r.fixtureId))) continue;
      const home = f.home ?? seatFrom(f.homeFrom);
      const away = f.away ?? seatFrom(f.awayFrom);
      const seated: BracketFixture = { ...f, ...(home === undefined ? {} : { home }), ...(away === undefined ? {} : { away }) };
      let next: BracketFixture;
      if (home !== undefined && away !== undefined) {
        const [winner, loser] = side === "home" ? [home, away] : [away, home];
        next = { ...seated, status: "decided", winner, loser };
      } else if (home !== undefined || away !== undefined) next = { ...seated, status: "walkover", winner: (home ?? away)! };
      else next = { ...seated, status: "void" };
      rows.set(f.id, next);
      progressed = true;
    }
  }
  const all = [...rows.values()];
  return all.every((f) => SETTLED.has(f.status)) ? all : null;
}

/** Who is still in the stage: seated (dead seats read through their feeds) in a line not yet settled. */
function inPlayOf(real: readonly BracketFixture[]): Set<string> {
  const inPlay = new Set<string>();
  for (const f of resolveDeadSeats(real)) {
    if (SETTLED.has(f.status)) continue;
    if (f.home !== undefined) inPlay.add(f.home);
    if (f.away !== undefined) inPlay.add(f.away);
  }
  return inPlay;
}

const laneKey = (f: BracketFixture): number => (f.bracket === "GF" ? 2_000 : f.bracket === "LB" ? 1_000 : 0) + f.round;

/** The line an entrant's run ended in: the EARLIEST one they were walked out at (withdrawn, disqualified, both absent), else the LATEST they lost. */
function exitLineOf(id: string, fixtures: readonly BracketFixture[]): BracketFixture | undefined {
  let walked: BracketFixture | undefined;
  let lost: BracketFixture | undefined;
  for (const f of fixtures) {
    if (!SETTLED.has(f.status)) continue;
    const walkedOut = (f.walkedOver === "both" && (f.home === id || f.away === id)) || (f.walkedOver === "loser" && f.loser === id);
    if (walkedOut) {
      if (walked === undefined || laneKey(f) < laneKey(walked)) walked = f;
    } else if (f.loser === id && (lost === undefined || laneKey(f) > laneKey(lost))) lost = f;
  }
  return walked ?? lost;
}

/** The staff line for one placed entrant, or null when there is nothing honest to say (a joint or vacant title's finalists, an unreadable exit). */
function exitOf(
  id: string,
  rank: number,
  stage: BracketStage,
  fixtures: readonly BracketFixture[],
  title: ReturnType<typeof bracketTitle>,
): PlaceExit | null {
  if (title?.kind === "champion" && rank === 1) return { kind: "won_final" };
  if (title?.kind === "champion" && rank === 2) {
    const reset = fixtures.find((f) => f.conditional === true && f.status === "decided");
    return reset !== undefined && reset.loser === id ? { kind: "lost_reset" } : { kind: "lost_final" };
  }
  if (title?.kind === "joint" || title?.kind === "vacant") {
    if (rank <= 2) return null;
  }
  const playOff = fixtures.find((f) => f.thirdPlace === true && SETTLED.has(f.status));
  if (playOff !== undefined && playOff.walkedOver === undefined) {
    if (playOff.winner === id) return { kind: "won_third" };
    if (playOff.loser === id) return { kind: "lost_third" };
  }
  const line = exitLineOf(id, fixtures);
  if (line === undefined) return null;
  if (stage.kind === "double_elim") {
    // P2 #347: walked out (in a double elimination only a withdrawal or a disqualification walks a loser out): said as that, not as the
    // losers' round of the seat they vacate, which reads as a match they lost. Their PLACE is still that round's (below, `ranks`).
    const walkedOut = (line.walkedOver === "loser" && line.loser === id) || (line.walkedOver === "both" && (line.home === id || line.away === id));
    if (walkedOut) return { kind: "withdrew" };
    // A winners'-bracket exit (withdrawn there) went out where the loser's seat is: the losers'-bracket line its loser feed names.
    const lbLine =
      line.bracket === "LB"
        ? line
        : line.bracket === "WB"
          ? fixtures.find((f) => f.bracket === "LB" && [f.homeFrom, f.awayFrom].some((r) => r?.fixtureId === line.id && r.side === "loser"))
          : undefined;
    if (lbLine === undefined) return null;
    // NOT dead (a whole-branch review read it as dead from engine-db/bracket-rounds.ts's header; the real producer, final-places-db.test.ts, proves it live):
    // on the rows the app stores, the losers' lane carries the generator's GLOBAL round - it opens at the winners' round count, not at 0 (`bracketToGen`
    // adds the lane offset to it, `engineRoundOf` takes only one back). The lane's own first round is subtracted so `roundInLane` is 0-based in the lane,
    // whichever way the rows number it. A lane that already opens at 0 (the unit rigs') subtracts nothing.
    const lb = fixtures.filter((f) => f.bracket === "LB").map((f) => f.round);
    const first = Math.min(...lb);
    return { kind: "out", role: roundRole({ stageKind: "double_elim", lane: "LB", roundInLane: lbLine.round - first, lastRoundInLane: Math.max(...lb) - first, isFinal: false, thirdPlace: false, conditional: false, extKey: null }) };
  }
  const rounds = fixtures.filter((f) => f.thirdPlace !== true).map((f) => f.round);
  return { kind: "out", role: roundRole({ stageKind: "knockout", lane: null, roundInLane: line.round, lastRoundInLane: Math.max(...rounds), isFinal: false, thirdPlace: false, conditional: false, extKey: null }) };
}

function build(
  stage: BracketStage,
  fixtures: readonly BracketFixture[],
  complete: boolean,
  /** Every entrant's rank in the finished (or completed-on-paper) bracket: what a place is SHARED with. */
  ranks: ReadonlyMap<string, number>,
  /** The entrants whose place is final now. */
  final: ReadonlyMap<string, number>,
): FinalPlacesRead {
  const kind = stage.kind as FinalPlacesRead["kind"];
  const title = bracketTitle(fixtures);
  const holdersAt = new Map<number, number>();
  for (const rank of ranks.values()) holdersAt.set(rank, (holdersAt.get(rank) ?? 0) + 1);
  const seed = (id: string): number => stage.seeds?.get(id) ?? Number.MAX_SAFE_INTEGER;
  // RB4-R2: a knockout's places below its semi-finals are seed-ordered, not earned, so the card stops there: it prints the champion and whoever
  // went out in the final or the semi-final round (the third-place match is in the final's round). `fixtures` is never empty here.
  const semiRound = Math.max(...fixtures.filter((f) => f.thirdPlace !== true).map((f) => f.round)) - 1;
  // NEVER SEATED, NOT PRINTED (both kinds): an entrant on the roster who never held a seat in the stage (a qualifier who left before the draw) is ranked
  // last by the engine, but a place never played for is not a place earned - and with no line behind it the card would list them last with no staff line.
  // A seat held anywhere - a home or away side, the winner or the loser of a line (a bye's winner included) - is what "seated" means.
  const seated = new Set<string>();
  for (const f of fixtures) for (const id of [f.home, f.away, f.winner, f.loser]) if (id !== undefined) seated.add(id);
  // A knockout also stops below its semi-finals (RB4-R2, above).
  const printable = (id: string, rank: number): boolean => {
    if (!seated.has(id)) return false;
    if (kind !== "knockout" || rank === 1) return true;
    const line = exitLineOf(id, fixtures);
    return line !== undefined && line.round >= semiRound;
  };
  const byRank = new Map<number, string[]>();
  for (const [id, rank] of final) {
    if (!printable(id, rank)) continue;
    byRank.set(rank, [...(byRank.get(rank) ?? []), id]);
  }
  const groups: PlaceGroup[] = [...byRank.keys()]
    .sort((a, b) => a - b)
    .map((rank) => ({
      rank,
      shared: (holdersAt.get(rank) ?? 0) > 1,
      holders: byRank
        .get(rank)!
        .sort((a, b) => seed(a) - seed(b) || (a < b ? -1 : a > b ? 1 : 0))
        .map((entrantId) => ({ entrantId, exit: exitOf(entrantId, rank, stage, fixtures, title) })),
    }));
  const vacantTitle = title?.kind === "vacant" && groups.some((g) => g.rank === 2);
  return { kind, plate: false, complete, entrants: ranks.size, vacantTitle, groups };
}

const rankMap = (places: readonly { entrantId: string; rank: number }[]): Map<string, number> => new Map(places.map((p) => [p.entrantId, p.rank]));

/**
 * The places of a knockout or double elimination that are FINAL right now, or null for any other stage kind (a stepladder and a page playoff
 * have no card). Total: a bracket the engine cannot rank answers an empty read, never throws.
 */
export function finalPlacesOf(stage: BracketStage, fixtures: readonly BracketFixture[]): FinalPlacesRead | null {
  if (!CARD_KINDS.has(stage.kind)) return null;
  const kind = stage.kind as FinalPlacesRead["kind"];
  const withheld: FinalPlacesRead = { kind, plate: false, complete: false, entrants: stage.entrants.length, vacantTitle: false, groups: [] };
  if (fixtures.length === 0) return withheld;
  try {
    if (isBracketStageComplete(stage, fixtures)) {
      const ranks = rankMap(completeBracketStage(stage, fixtures).finalRanks);
      return build(stage, fixtures, true, ranks, ranks);
    }
    const completed = completion(fixtures, "home");
    if (completed === null) return withheld;
    const ranks = rankMap(bracketRanks(stage, completed));
    const inPlay = inPlayOf(fixtures);
    return build(stage, fixtures, false, ranks, new Map([...ranks].filter(([id]) => !inPlay.has(id))));
  } catch {
    return withheld;
  }
}

/** The PUBLIC wire: the same places with no staff line (the "Out in losers' round N" sub-line is staff-only and never leaves the console). */
export function withoutExits(read: FinalPlacesRead): FinalPlacesRead {
  return { ...read, groups: read.groups.map((g) => ({ ...g, holders: g.holders.map((h) => ({ entrantId: h.entrantId, exit: null })) })) };
}
