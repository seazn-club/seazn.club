// Final places (Option A, owner 2026-12-02): the ONE reader of a bracket's places AS THE STAGE PLAYS - the "Final places" card on the public
// bracket and the console's reads it, for a double elimination and a single knockout. Pure: the engine's `BracketStage` and
// `BracketFixture[]` in (what `readBracketStage` builds from the stored rows), a plain serialisable read out. No component computes a place.
//
// WHAT "FINAL" MEANS (owner ruling 2: "an entrant's elimination makes their place final"). The engine ranks a half-played bracket
// provisionally (B3-3): everyone still in play is counted as going out LATER than everyone already out, which is only true once no
// unplayed line can still send somebody out earlier. So a place is final exactly when it would be the same in EVERY way the stage can
// finish, and the reader asks the engine itself, twice: `bracketRanks` over the bracket with every unplayed line completed on paper
// (the winners fed on through the stored feeds, the reset settled by the engine's own `resetOwed`) - once with every home side winning,
// once with every away side - and keeps an entrant who (a) is really out (seated in no unsettled line) and (b) holds the same rank in both.
// The place NUMBER then never moves later, whatever is played; a place that is still shared with a line to come says "shared" already.
// The TITLE (1st, 2nd) is not read that way: the two paper completions can crown the same side by coincidence (a reset owed, or not), so
// it is final only when the engine's `bracketTitle` has one on the real rows.
//
// A finished stage (`isBracketStageComplete`) is the engine's own `completeBracketStage` ranks - the very snapshot the Table tab reads.
// A bracket the engine cannot rank, or cannot complete on paper (a dangling feed, a cycle), is WITHHELD - an empty card, never a thrown
// error on a public page.
//
// A single knockout stops at the semi-finals (RB4-R2: below them the places are seed-ordered, not earned): ranks 1 to 4 only.
import {
  SETTLED_FIXTURE_STATUSES,
  bracketRanks,
  bracketTitle,
  completeBracketStage,
  isBracketStageComplete,
  resetOwed,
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
  | { kind: "won_third" }
  | { kind: "lost_third" }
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
/** RB4-R2: a knockout's places below its semi-finals are seed-ordered, so the card stops at 3rd / 4th. */
const KNOCKOUT_LAST_PLACE = 4;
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
    return source.walkedOver === "loser" ? undefined : source.loser; // a withdrawn entrant never takes a loser's seat onward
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
      if (f.conditional === true && !resetOwed([...rows.values()].map((r) => (r.id === f.id ? seated : r)))) next = { ...seated, status: "void" };
      else if (home !== undefined && away !== undefined) {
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

/** Who is still in the stage: seated (dead seats read through their feeds) in a line not yet settled, or a finalist of an owed reset. */
function inPlayOf(real: readonly BracketFixture[]): Set<string> {
  const inPlay = new Set<string>();
  for (const f of resolveDeadSeats(real)) {
    if (SETTLED.has(f.status)) continue;
    if (f.home !== undefined) inPlay.add(f.home);
    if (f.away !== undefined) inPlay.add(f.away);
  }
  if (resetOwed(real)) {
    const byId = new Map(real.map((f) => [f.id, f]));
    const reset = real.find((f) => f.conditional === true);
    const gf = reset?.homeFrom === undefined ? undefined : byId.get(reset.homeFrom.fixtureId);
    for (const id of [gf?.winner, gf?.loser]) if (id !== undefined) inPlay.add(id);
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
  if (title?.kind === "champion" && rank === 2) return { kind: "lost_final" };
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
    // A winners'-bracket exit (withdrawn there) went out where the loser's seat is: the losers'-bracket line its loser feed names.
    const lbLine =
      line.bracket === "LB"
        ? line
        : line.bracket === "WB"
          ? fixtures.find((f) => f.bracket === "LB" && [f.homeFrom, f.awayFrom].some((r) => r?.fixtureId === line.id && r.side === "loser"))
          : undefined;
    if (lbLine === undefined) return null;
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
  const byRank = new Map<number, string[]>();
  for (const [id, rank] of final) {
    if (kind === "knockout" && rank > KNOCKOUT_LAST_PLACE) continue;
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
  return { kind, complete, entrants: ranks.size, vacantTitle, groups };
}

const rankMap = (places: readonly { entrantId: string; rank: number }[]): Map<string, number> => new Map(places.map((p) => [p.entrantId, p.rank]));

/**
 * The places of a knockout or double elimination that are FINAL right now, or null for any other stage kind (a stepladder and a page playoff
 * have no card). Total: a bracket the engine cannot rank answers an empty read, never throws.
 */
export function finalPlacesOf(stage: BracketStage, fixtures: readonly BracketFixture[]): FinalPlacesRead | null {
  if (!CARD_KINDS.has(stage.kind)) return null;
  const kind = stage.kind as FinalPlacesRead["kind"];
  const withheld: FinalPlacesRead = { kind, complete: false, entrants: stage.entrants.length, vacantTitle: false, groups: [] };
  if (fixtures.length === 0) return withheld;
  try {
    if (isBracketStageComplete(stage, fixtures)) {
      const ranks = rankMap(completeBracketStage(stage, fixtures).finalRanks);
      return build(stage, fixtures, true, ranks, ranks);
    }
    const home = completion(fixtures, "home");
    const away = completion(fixtures, "away");
    if (home === null || away === null) return withheld;
    const onHome = rankMap(bracketRanks(stage, home));
    const onAway = rankMap(bracketRanks(stage, away));
    const inPlay = inPlayOf(fixtures);
    const real = rankMap(bracketRanks(stage, fixtures));
    const titleDecided = bracketTitle(fixtures) !== undefined;
    const final = new Map<string, number>();
    for (const [id, rank] of onHome) {
      if (inPlay.has(id) || onAway.get(id) !== rank) continue;
      if (rank <= 2) continue; // the title is read below, from the real rows
      final.set(id, rank);
    }
    if (titleDecided) for (const [id, rank] of real) if (rank <= 2) final.set(id, rank);
    return { ...build(stage, fixtures, false, onHome, final), entrants: onHome.size };
  } catch {
    return withheld;
  }
}

/** The PUBLIC wire: the same places with no staff line (the "Out in losers' round N" sub-line is staff-only and never leaves the console). */
export function withoutExits(read: FinalPlacesRead): FinalPlacesRead {
  return { ...read, groups: read.groups.map((g) => ({ ...g, holders: g.holders.map((h) => ({ entrantId: h.entrantId, exit: null })) })) };
}
