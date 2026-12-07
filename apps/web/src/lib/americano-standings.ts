// W7a app PR A, Task 8 (OWNER 309, 311, 314, 321, 327, 328; RB7-L1–L5, L4a, B5, B7, B8, B10, E11, E15, O1, O3, T3; pre-flight F13): the ONE
// americano/mexicano standings function. Pure and client-safe: the loader (`server/usecases/americano.ts`, Task 9) reads fixtures, the
// walkover's side, its standing absence rows (`standingAbsences`) and the roster, and hands them here; the panel's table, the
// carry-over's seeding and the mexicano draw input all read the rows it returns, so the table and the draw cannot order players apart.
//
// The rules, stated once in the plan and quoted where each is applied below:
//  - counted (L3): decided or finalized, not a walkover; both pairs' recorded points count, and the decided winner's pair wins a
//    match (a level result: neither, T3). The points are each sport's own unit, summed over every game or set: the loader reads them
//    from the engine's per-sport points table (app PR B Task 4, `server/engine-db/americano-points.ts`).
//  - off-script, per seated person (O1, O3, B10, E15): a walkover — the persons its absence rows name, or with none the forfeiting pair
//    (all four for "both"), get nothing, the rest one credit; an ordinary abandon (game-out) — all four one credit; cancelled — nobody;
//    expunged — nobody, not counted.
//  - abandoned in a TIMED session (O2, app PR B Task 9): the score as recorded stands - a court abandoned after play began (`began`) is
//    COUNTED at its recorded points (0-0 included, as at a Time: T4), the side ahead wins and a level score is no win (T3); one abandoned
//    before its Start has no score to stand and credits all four, as a game-out abandon does. "Play began" is an ACTIVE `core.start`
//    (Task 9 fix round 1, I2; controller ruling): the fact the engine admits a Time on, so Start -> Abandon and Start -> Time agree. A
//    leaver's in-play court the withdrawal cascade abandons is such an abandon.
//  - bye (B7, F13): a terminal round the person was in the field for and not seated in. In the field = from `joined_before_round` on
//    (app PR B Task 7: by round, off V578 `americano_presence`), not after a recorded `left_after_round` (until a recorded return), and -
//    ONLY when no leave is recorded (B4 batch-fix I-1) - not yet left by PR A's derived bound (`left_at`, `left_before_round`); a withdrawn
//    player keeps the byes sat before leaving.
//  - credit (B5, L4a): sit-outs (byes + credits) × own average (counted points ÷ counted games; 0 with no game), half-up to one
//    decimal — the shown value is the ranked value. `byeCredit: "none"` credits 0.
//  - order (L1, L2, L4, L5): total, then diff, then won; a full tie SHARES the place (1 + rows strictly better), shown by name.
//    No head-to-head. App PR B Task 6 (X-AM-8): the credit, the total and the order are the ENGINE's (`americanoPlaces` over
//    `rankAmericano`) - the comparator the mexicano draw ranks by - and PR A's own comparator is gone.
import { rankAmericano, type AmericanoRow } from "@seazn/engine/scheduling";
import type { AmericanoSettings } from "./americano-settings-of.ts"; // .ts on every import here, and the import-free -of leaf: tools/matrix (its americano twin) reaches this under node module resolution
import { engineFixtureStatus } from "./fixture-engine-status.ts";
import { PAIR_ROUND_TERMINAL_STATUSES, type FixtureStatusValue } from "./fixture-status.ts";
import { inEarlierGap, neverInField } from "./americano-presence-rules.ts";

export interface StandingsSide {
  entrant_id: string;
  persons: readonly string[];
  score: number | null;
}

export interface StandingsFixture {
  id: string;
  round_no: number;
  created_at: string;
  status: string;
  /** A withdrawal's expunge (an active `core.abandon {expunge: true}`): the match left the table. */
  expunged: boolean;
  home: StandingsSide;
  away: StandingsSide;
  /** The standing walkover's side (`core.forfeit.by`): a pair's entrant id, or "both". Null when no walkover stands. */
  forfeit_by: string | null;
  /** The standing walkover's absence rows (`standingAbsences`, Task 7); empty when none are recorded. */
  absent: readonly string[];
  /** Fix round 1 (m2): the decided result's winning side, from the engine's fold (`fixtures.outcome`) — what "matches won" reads, so a
   *  decided winner that is not the larger score (PR B's rally-point matches) credits the side the fold named. An americano abandon takes
   *  no settle (SETTLE_NOT_APPLICABLE), so an abandoned fixture carries none: a counted timed abandon's winner is its recorded lead (O2).
   *  Null for a level result (T3: at Time). Read only on a counted fixture. */
  winner: "home" | "away" | null;
  /** App PR B Task 9 (RB7-O2; fix round 1, I2): whether play began before the abandon - an ACTIVE (non-voided) `core.start` on the
   *  fixture's ledger, the fact the engine admits a Time on (a bare Start counts: Start -> Abandon keeps its 0-0 as Start -> Time does,
   *  T4). Read only for an abandoned fixture of a TIMED session, where it is required; absent elsewhere. */
  began?: boolean;
  /** B4 batch-fix (B4 I-2): the loader could not read this court (a counted court with no folded state, or a result the table refuses) -
   *  `AMERICANO_COURT_UNREADABLE`. The row degrades alone: its four are seated (no bye), and it gives no points, no game and no credit;
   *  the panel names it on that court and every other court and the table stay usable. Absent on a court read whole. */
  unreadable?: typeof AMERICANO_COURT_UNREADABLE;
}

/** B4 batch-fix (B4 I-2): the code a court the table could not read carries (`StandingsFixture.unreadable`, the view's `unreadable`). */
export const AMERICANO_COURT_UNREADABLE = "AMERICANO_COURT_UNREADABLE";

export interface StandingsPerson {
  person_id: string;
  name: string;
  /** The person's individual entrant is registered or confirmed. */
  active: boolean;
  /** App PR B Task 7 (RB7-B7, V578 `americano_presence`): the first round the person is in the field for. A round before it was MISSED -
   *  neither a bye nor a credit. The loader reads the person's presence row; with none, `joinedBeforeRoundByTime` (PR A's reading). */
  joined_before_round: number;
  /** F13: the individual entrant's withdrawal time; null while it has not left. */
  left_at: string | null;
  /** Task 9 fix round 1 (I1): the first round the person was NO LONGER in the field for, when the leave is known by round rather
   *  than by time (no withdrawal time is stored: the loader derives it from the last round that seats them). An americano draws
   *  every round in one insert, so all its rounds share one draw time and `left_at` alone cannot tell a round before the leave
   *  from one after it. Absent or null: the leave is read by time alone. Only a person who has left carries one. */
  left_before_round?: number | null;
  /** App PR B Task 7 (V578): the last round the person was in the field for, when their presence row records the leave (Task 8's writer);
   *  absent or null while it records none. A round after it was not theirs to sit. */
  left_after_round?: number | null;
  /** Task 8 fix round 1 (I5, V578): a leaver reinstated is in the field again from this round; absent or null otherwise. */
  returned_before_round?: number | null;
  /** T15 F4 (I7, V578 `earlier_gaps`): the closed gaps of earlier stints, `[left, returned]` each (rounds strictly between missed); absent
   *  or empty while she has left at most once. */
  earlier_gaps?: readonly (readonly [number, number])[];
}

/** I5: whether a person is in the field for `round` by their presence - [joined, left] u [returned, ...), less every earlier stint's gap (T15
 *  F4, I7). THE clause: the table's bye (`americanoStandings`), the redraw's field (`americanoFieldAt`) and the panel read it. */
export function inFieldByPresence(
  p: { joined_before_round: number; left_after_round?: number | null; returned_before_round?: number | null; earlier_gaps?: readonly (readonly [number, number])[] },
  round: number,
): boolean {
  if (round < p.joined_before_round) return false;
  if (inEarlierGap(p.earlier_gaps, round)) return false;
  const left = p.left_after_round ?? null;
  if (left === null || round <= left) return true;
  const back = p.returned_before_round ?? null;
  return back !== null && round >= back;
}

export interface StandingsRow {
  person_id: string;
  name: string;
  place: number;
  shared: boolean;
  /** Counted points. */
  points: number;
  /** The bye credit, one decimal (L4a): `creditTenths / 10`. */
  credit: number;
  /** The ranked total, one decimal: `pointsTenths / 10`. */
  total: number;
  /** App PR B Task 6 (RB7-L4a, ruling 328): the ranked total and the credit in whole tenths, AS THE ENGINE GIVES THEM (`rankAmericano`) -
   *  the app shows these and never re-rounds or re-ranks by an exact fraction. */
  pointsTenths: number;
  creditTenths: number;
  /** App PR B Task 6 (RB7-L6): the newest mexicano draw split this player's still-shared place by the stage's draw seed
   *  (`fixtures_generated.payload.split_by_draw_seed`); false on an americano and on every place that is no longer shared. */
  split: boolean;
  diff: number;
  won: number;
  /** T15 fix wave (I1): counted matches with no winner (a level result, T3) - neither won nor lost. The stored table's D column. */
  drawn: number;
  /** Counted matches. */
  games: number;
  /** Rounds sat — the Byes column (B8, F13: byes only). */
  byes: number;
  /** Off-script credits (O1, O3) — sit-outs for the credit (B10), never games and never shown as byes. */
  credits: number;
}

/** RB7-L7: the dictionary key of the line printed under the table (the order and the shared place, in words). */
export const TIE_LINE_KEY = "americano.tieLine";

/** W7a T15 round 2 (re-review N2): the stored table's row (`americanoStoredTable`) carries the two facts the public table explains a
 *  credited total with - rounds sat out and the credit included in `points` - under these `metrics` keys (namespaced, so no sport's
 *  own metric can be read as one). */
export const AMERICANO_BYES_METRIC = "americano_byes";
export const AMERICANO_CREDIT_METRIC = "americano_credit";

const TERMINAL: ReadonlySet<string> = new Set(PAIR_ROUND_TERMINAL_STATUSES);

/** Fix round 1 (m7): the statuses a standing walkover sits on — forfeited, or finalized after it (Task 7). THE one list: the absence
 *  reader (`standingAbsences`, server/usecases/americano-off-script.ts) filters its SQL on it, and this function reads a walkover's
 *  side and rows only on it, so the reader and the table can never disagree about when an absence counts. */
export const ABSENCE_READ_STATUSES: readonly FixtureStatusValue[] = ["forfeited", "finalized"];
const ABSENCE_READ: ReadonlySet<string> = new Set(ABSENCE_READ_STATUSES);

/** Every fixture of `round` is in the one terminal set (`PAIR_ROUND_TERMINAL_STATUSES`). Empty case first: a round with no fixture was
 *  never drawn, so it is not finished — a vacuous "all terminal" would offer a door on nothing. */
export function roundIsTerminal(fixtures: readonly Pick<StandingsFixture, "round_no" | "status">[], round: number): boolean {
  const inRound = fixtures.filter((f) => f.round_no === round);
  return inRound.length > 0 && inRound.every((f) => TERMINAL.has(f.status));
}

/**
 * App PR B Task 7 (RB7-B7): the round a person with NO presence row joined the field before - PR A's reading by time, kept for them only
 * (a stage drawn before V578, or a person added since Generate whose join no writer recorded yet: the late join is Task 8's). In the
 * field for round r iff their entrant existed at r's draw (its earliest court; joined AT that instant = one transaction = in the field):
 * the first round, by number, drawn at or after `joinedAt`; past every drawn round, one beyond the last; with no round, 1.
 */
export function joinedBeforeRoundByTime(joinedAt: string, fixtures: readonly Pick<StandingsFixture, "round_no" | "created_at">[]): number {
  const joined = timeOf(joinedAt, "joined_at");
  const drawnAt = new Map<number, number>();
  for (const f of fixtures) {
    const at = timeOf(f.created_at, `a round ${f.round_no} court's created_at`);
    drawnAt.set(f.round_no, Math.min(drawnAt.get(f.round_no) ?? at, at));
  }
  const rounds = [...drawnAt.keys()].sort((a, b) => a - b);
  for (const r of rounds) if (joined <= drawnAt.get(r)!) return r;
  return rounds.length === 0 ? 1 : rounds[rounds.length - 1]! + 1;
}

/** What a fixture gives the four seated: its counted result, a credit for each named person, or nothing. */
type Reading = { kind: "counted" } | { kind: "credit"; to: ReadonlySet<string> } | { kind: "nothing" };

function refuse(f: StandingsFixture, why: string): never {
  throw new Error(`americanoStandings: fixture ${f.id} (round ${f.round_no}, ${f.status}): ${why}`);
}

function timeOf(value: string, what: string): number {
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw new Error(`americanoStandings: ${what} "${value}" is not a time`);
  return t;
}

function readingOf(f: StandingsFixture, settings: AmericanoSettings): Reading {
  // B4 I-2: a court the loader could not read gives nothing - its four were seated, so no bye either.
  if (f.unreadable !== undefined) return { kind: "nothing" };
  const seated = [...f.home.persons, ...f.away.persons];
  // expunged — nobody, not counted (O10; Task 6b: a withdrawal before round 1 expunges too).
  if (f.expunged) {
    if (f.status !== "abandoned") refuse(f, "expunged is a withdrawal's abandon, so the fixture must be abandoned");
    return { kind: "nothing" };
  }
  if (f.forfeit_by !== null) {
    // A walkover stands on a forfeited fixture, or on one finalized after it (Task 7: absences count while forfeited OR finalized).
    if (!ABSENCE_READ.has(f.status)) refuse(f, "a walkover side on a status that holds no walkover");
    const both = f.forfeit_by === "both";
    const forfeiting = both ? seated : f.forfeit_by === f.home.entrant_id ? f.home.persons : f.forfeit_by === f.away.entrant_id ? f.away.persons : null;
    if (forfeiting === null) refuse(f, `the walkover's side "${f.forfeit_by}" is neither pair of the fixture`);
    // O1: the persons the absence rows name are absent — the writer marks them on the forfeiting side; with no rows, the forfeiting pair.
    for (const p of f.absent) if (!forfeiting.includes(p)) refuse(f, `absent person ${p} is not seated on the forfeiting side`);
    const absent = new Set(f.absent.length > 0 ? f.absent : forfeiting);
    return { kind: "credit", to: new Set(seated.filter((p) => !absent.has(p))) };
  }
  if (f.absent.length > 0) refuse(f, "absent persons with no standing walkover");
  switch (engineFixtureStatus(f.status)) {
    case "decided":
      return { kind: "counted" };
    case "walkover":
      return refuse(f, "a forfeited fixture names no side");
    case "void":
      // E15 (OWNER 327): a cancelled court credits no one.
      if (f.status === "cancelled") return { kind: "nothing" };
      // O3: an ordinary abandon in game-out mode credits all four.
      if (settings.matchLength === "game_out") return { kind: "credit", to: new Set(seated) };
      // O2 (app PR B Task 9; fix round 1, I2): in a timed session the score as recorded stands - counted once play began (an active
      // Start, 0-0 included); before the Start there is no score to stand, and the four are credited as O3 credits them. The loader
      // reads `began` for every abandon it hands over.
      if (f.began === undefined) refuse(f, "an abandon in a timed session carries no began fact (RB7-O2 reads whether play began)");
      return f.began ? { kind: "counted" } : { kind: "credit", to: new Set(seated) };
    default:
      // scheduled, in_play, the held needs_decision: not played yet.
      return { kind: "nothing" };
  }
}

/**
 * App PR B Task 9: whether a fixture's points COUNT (RB7-L3, O2) - THE predicate, asked by the loader before it reads a fixture's points
 * (`server/usecases/americano.ts`) and by the table below, so the two can never widen apart: decided or finalized with no standing
 * walkover and not expunged, or, in a timed session, abandoned after play began. Throws on the shapes the table refuses.
 */
export function countsPoints(f: StandingsFixture, settings: AmericanoSettings): boolean {
  return readingOf(f, settings).kind === "counted";
}

/** A counted side's points: a whole, non-negative number. Task 4 review M2 (app PR B Task 9): a counted fixture with no points is a
 *  broken read, refused by name - never a silent 0–0 (the loader reads every counted fixture's points from its folded state, through
 *  `countsPoints`, and refuses one with no state). */
function countedScores(f: StandingsFixture): readonly [number, number] {
  const h = f.home.score;
  const a = f.away.score;
  if (h === null && a === null) refuse(f, "a counted match with no points read (a counted fixture's points come from its folded state)");
  if (h === null || a === null) refuse(f, "a counted match with one side's score missing");
  for (const s of [h, a]) if (!Number.isInteger(s) || s < 0) refuse(f, `the recorded points ${s} are not a whole non-negative number`);
  return [h, a];
}

/** T15 F10 (review m-14): who won an ABANDONED court, for a reader of one court outside the table (the public player line): the table's own
 *  answer - null when it counts no game there (game out, abandoned before play began, expunged), else the side ahead, or "level". `points`
 *  is asked only of a court that counts. */
export function abandonedCourtWinner(
  court: { id: string; home: string; away: string; expunged: boolean; began: boolean },
  settings: AmericanoSettings,
  points: () => { home: number; away: number },
): "home" | "away" | "level" | null {
  const side = (entrant_id: string) => ({ entrant_id, persons: [], score: null });
  const fx: StandingsFixture = {
    id: court.id, round_no: 1, created_at: "", status: "abandoned", expunged: court.expunged, home: side(court.home), away: side(court.away),
    forfeit_by: null, absent: [], winner: null, began: court.began,
  };
  if (!countsPoints(fx, settings)) return null;
  const { home, away } = points();
  return countedWinner(fx, home, away) ?? "level";
}

/** The winner of a counted fixture: the fold's (`winner`); for a timed abandon counted at its recorded points (O2), which carries none
 *  (an americano abandon is never settled), the side ahead - level is no win (T3). An abandon naming a winner is a broken read. */
function countedWinner(f: StandingsFixture, h: number, a: number): "home" | "away" | null {
  if (f.status !== "abandoned") return f.winner;
  if (f.winner !== null) refuse(f, "an abandoned fixture names a winner (an americano abandon is never settled)");
  return h > a ? "home" : a > h ? "away" : null;
}

interface Tally {
  person: StandingsPerson;
  points: number;
  conceded: number;
  won: number;
  drawn: number;
  games: number;
  byes: number;
  credits: number;
}

/**
 * App PR B Task 6 (RB7-B9, B10; X-MX-2): the engine's row of each tallied player - THE one mapping the table's order and the mexicano draw
 * both read. `byes` = seats withheld + credited sit-outs (B10: a credit is a sit-out, never a game; the credit's multiplier), `rotation` =
 * byes + the player's stored joiner baseline (B9; who sits next). A player with no presence row has baseline 0 (a stage with no row reads
 * `{1, 0, null}`). A negative or fractional baseline is the engine's `row_invalid`, an internal fault (americano-engine-refusal.ts).
 */
export function americanoRowsOf(rows: readonly StandingsRow[], presence: ReadonlyMap<string, { sit_out_baseline: number }>): AmericanoRow[] {
  return rows.map((r) => {
    const sitOuts = r.byes + r.credits;
    return {
      playerId: r.person_id,
      pointsWon: r.points,
      pointsConceded: r.points - r.diff,
      matchesWon: r.won,
      gamesPlayed: r.games,
      byes: sitOuts,
      rotation: sitOuts + (presence.get(r.person_id)?.sit_out_baseline ?? 0),
    };
  });
}

const byPersonId = (a: StandingsRow, b: StandingsRow) => (a.person_id < b.person_id ? -1 : a.person_id > b.person_id ? 1 : 0);

/**
 * App PR B Task 6 (X-AM-8; RB7-L1, L2, L4, L4a, L5; rulings 311, 328): the table's places from the ENGINE's one order (`rankAmericano`, the
 * comparator the mexicano draw ranks by), so the table and the draw cannot order players apart. Each row takes the engine's rank, its
 * tenths as given (the credit half-up to one decimal, ranked as shown: 26.25 and 26.2857… are both 26.3 and share a place), and `shared`
 * when another row holds the same rank. Display: by place, a shared place by name, then id (L4: never by playerId alone). A player listed
 * twice is refused by name - the engine's ranking would place them twice.
 */
export function americanoPlaces(rows: readonly StandingsRow[], settings: AmericanoSettings): StandingsRow[] {
  const byId = new Map<string, StandingsRow>();
  for (const r of rows) {
    if (byId.has(r.person_id)) throw new Error(`americanoPlaces: person ${r.person_id} is listed twice`);
    byId.set(r.person_id, r);
  }
  const places = rankAmericano(americanoRowsOf(rows, new Map()), settings.byeCredit);
  const holders = new Map<number, number>();
  for (const p of places) holders.set(p.rank, (holders.get(p.rank) ?? 0) + 1);
  return places
    .map((p): StandingsRow => ({
      ...byId.get(p.playerId)!,
      place: p.rank,
      shared: holders.get(p.rank)! > 1,
      pointsTenths: p.pointsTenths,
      creditTenths: p.creditTenths,
      total: p.pointsTenths / 10,
      credit: p.creditTenths / 10,
    }))
    .sort((a, b) => a.place - b.place || a.name.localeCompare(b.name, "en") || byPersonId(a, b));
}

/** The table in display order: place (shared places by name, then id) — see the module comment for every rule. `splitByDrawSeed` is the
 *  newest mexicano draw's seed-split runs (RB7-L6, `MexicanoRound.splitByDrawSeed` as stored): a player is `split` while their place is
 *  still shared with another player of the same run - a run the table no longer ties (the round was played since), or one naming a person
 *  off the roster (a merged-away id), labels nobody. */
export function americanoStandings(
  persons: readonly StandingsPerson[],
  fixtures: readonly StandingsFixture[],
  settings: AmericanoSettings,
  splitByDrawSeed: readonly (readonly string[])[] = [],
): StandingsRow[] {
  const tally = new Map<string, Tally>();
  // Ruling "defect I-2": a departed person (not active) NEVER in the field (`neverInField`: a joiner withdrawn before their first round, a
  // leaver before round 1, a withdrawal the draw never seated) and seated on no court is left off the table - ranking a person who never
  // played at zero is false, and she counts for no one else (no bye, no seat, no credit). The entrants panel still shows the withdrawal.
  // A seat keeps a person on the roster whatever her presence (the roster holds everyone seated).
  const seatedAnywhere = new Set(fixtures.flatMap((f) => [...f.home.persons, ...f.away.persons]));
  const seen = new Set<string>();
  for (const person of persons) {
    if (seen.has(person.person_id)) throw new Error(`americanoStandings: person ${person.person_id} is on the roster twice`);
    seen.add(person.person_id);
    if (!person.active && !seatedAnywhere.has(person.person_id) && neverInField(person)) continue;
    tally.set(person.person_id, { person, points: 0, conceded: 0, won: 0, drawn: 0, games: 0, byes: 0, credits: 0 });
  }
  const of = (f: StandingsFixture, p: string): Tally => {
    const t = tally.get(p);
    if (t === undefined) refuse(f, `seated person ${p} is not on the roster (the roster holds everyone seated in the stage)`);
    return t;
  };

  // Per round: when it was drawn (its EARLIEST court — the draw seats a round at once, and a court added later does not move the
  // moment the round's field was fixed) and who it seats. A cancelled or expunged court seats its four as much as a played one
  // (E15: not a sit-out).
  const rounds = new Map<number, { drawnAt: number; seated: Set<string> }>();
  for (const f of fixtures) {
    const at = timeOf(f.created_at, `fixture ${f.id}'s created_at`);
    const r = rounds.get(f.round_no) ?? { drawnAt: at, seated: new Set<string>() };
    r.drawnAt = Math.min(r.drawnAt, at);
    for (const p of [...f.home.persons, ...f.away.persons]) {
      of(f, p);
      // G4: one seat per person per round. Two seats (a merge of two individual entrants of one division, a stale redraw) would tally
      // the person twice, silently.
      if (r.seated.has(p)) refuse(f, `person ${p} is seated twice in round ${f.round_no}`);
      r.seated.add(p);
    }
    rounds.set(f.round_no, r);
  }

  for (const f of fixtures) {
    const reading = readingOf(f, settings);
    if (reading.kind === "counted") {
      const [h, a] = countedScores(f);
      const winner = countedWinner(f, h, a);
      for (const [side, own, other] of [[f.home, h, a], [f.away, a, h]] as const) {
        for (const p of side.persons) {
          const t = of(f, p);
          t.points += own;
          t.conceded += other;
          t.games += 1;
          // m2: the decided result's winner wins — a null winner is a level result, neither a win nor a loss (T3).
          if (winner !== null && side === f[winner]) t.won += 1;
          if (winner === null) t.drawn += 1;
        }
      }
    } else if (reading.kind === "credit") {
      for (const p of reading.to) of(f, p).credits += 1;
    }
  }

  // Byes (B7, F13): per terminal round, the persons in the field at its draw and seated on none of its courts.
  const left = new Map(persons.map((p) => [p.person_id, p.left_at === null ? null : timeOf(p.left_at, `person ${p.person_id}'s left_at`)]));
  const leftBefore = new Map<string, number | null>();
  for (const p of persons) {
    // App PR B Task 7 (V578): the field by round - a whole round from 1, and a recorded leave a whole round from 0 not before the join.
    const j = p.joined_before_round;
    if (!Number.isInteger(j) || j < 1) throw new Error(`americanoStandings: person ${p.person_id}'s joined_before_round ${j} is not a round`);
    // App PR B Task 8 (Task 7 review m-2): the same range as V578's `americano_presence_leave_after_join` CHECK - a leave no earlier than the
    // round before joining (a joiner who leaves before playing left after round j - 1) - so no row the table accepts is refused here.
    const l = p.left_after_round ?? null;
    if (l !== null && (!Number.isInteger(l) || l < 0 || l < j - 1)) {
      throw new Error(`americanoStandings: person ${p.person_id}'s left_after_round ${l} is before the round before joining (round ${j - 1})`);
    }
    // I5: V578's `americano_presence_return_after_leave` - a return only after a recorded leave, and after its round.
    const back = p.returned_before_round ?? null;
    if (back !== null && (!Number.isInteger(back) || l === null || back <= l)) {
      throw new Error(`americanoStandings: person ${p.person_id}'s returned_before_round ${back} is not after a recorded leave (left after round ${l})`);
    }
    // T15 F4 (I7): the earlier gaps, oldest first, each a leave and a later return, from the round before joining, all before the current
    // stint (its leave, when recorded, is at or after the last return: she played that round).
    let floor = j - 1;
    for (const g of p.earlier_gaps ?? []) {
      const [gl, gb] = g;
      if (!Number.isInteger(gl) || !Number.isInteger(gb) || gl < floor || gb <= gl) {
        throw new Error(`americanoStandings: person ${p.person_id}'s earlier gap ${JSON.stringify(g)} is not a leave and a later return after round ${floor}`);
      }
      floor = gb;
    }
    if ((p.earlier_gaps?.length ?? 0) > 0 && l !== null && l < floor) {
      throw new Error(`americanoStandings: person ${p.person_id}'s left_after_round ${l} is before their last return (round ${floor})`);
    }
    const r = p.left_before_round ?? null;
    // I1: a leave by round is a positive whole round, and only a person who has left (a leave time, not active) carries one.
    if (r !== null && (!Number.isInteger(r) || r < 1)) throw new Error(`americanoStandings: person ${p.person_id}'s left_before_round ${r} is not a round`);
    if (r !== null && (p.left_at === null || p.active)) throw new Error(`americanoStandings: person ${p.person_id} carries left_before_round but has not left`);
    leftBefore.set(p.person_id, r);
  }
  for (const [roundNo, r] of rounds) {
    if (!roundIsTerminal(fixtures, roundNo)) continue;
    for (const t of tally.values()) {
      const id = t.person.person_id;
      if (r.seated.has(id)) continue;
      // B7 (app PR B Task 7, V578): a round before the person joined the field was missed, not sat - read by ROUND off their presence
      // (`joined_before_round`), never off a time: a redraw updates rows in place, so a draw time no longer says when the field was fixed.
      if (roundNo < t.person.joined_before_round) continue;
      // A recorded leave (V578): a round after the last one in the field was not theirs to sit - until a recorded return (I5): the field
      // is [joined, left] u [returned, ...), so the gap is missed and a bye sat before leaving stands.
      if (!inFieldByPresence(t.person, roundNo)) continue;
      // B4 batch-fix (B4 I-1; RB7-B7, F13): a RECORDED leave is authoritative - presence alone says she was in the field for this round, so
      // the bye she sat while present stands. PR A's derived bound (time and round below) is only for a person with no recorded leave.
      // T15 F4 (I5): authoritative for a round of a CLOSED stint (at or before the recorded leave), or of an open return while she is still
      // in the field; a departed player in an open return (gone by a door that recorded no leave) is read by the derived bound below.
      const recorded = t.person.left_after_round ?? null;
      if (recorded !== null && (roundNo <= recorded || t.person.active)) {
        t.byes += 1;
        continue;
      }
      const leftAt = left.get(id)!;
      // F13: once left, no further byes — the byes sat before leaving stand. Left AT the draw instant = gone before the draw read the
      // field (in the field ⇔ joined ≤ draw < left), so no bye. With no leave time, an inactive entrant was never in the field.
      // I1: and, when the leave is known by round, a round before it (a round at or after it was not theirs to sit).
      const before = leftBefore.get(id)!;
      const inField = (leftAt === null ? t.person.active : r.drawnAt < leftAt) && (before === null || roundNo < before);
      if (inField) t.byes += 1;
    }
  }

  // The tallied counts; the credit, the total, the place and `shared` are the engine's (`americanoPlaces`, B5, B10, L1, L4, L4a).
  const tallied = [...tally.values()].map(
    (t): StandingsRow => ({
      person_id: t.person.person_id,
      name: t.person.name,
      place: 0,
      shared: false,
      points: t.points,
      credit: 0,
      total: 0,
      pointsTenths: 0,
      creditTenths: 0,
      split: false,
      diff: t.points - t.conceded, // L2: a credit adds 0
      won: t.won,
      drawn: t.drawn,
      games: t.games,
      byes: t.byes,
      credits: t.credits,
    }),
  );
  const placed = americanoPlaces(tallied, settings);

  // L6: a seed-split run labels the players of it who still share one place with another player of the same run.
  const placeOf = new Map(placed.map((r) => [r.person_id, r.place]));
  const split = new Set<string>();
  for (const run of splitByDrawSeed) {
    for (const p of run) {
      const at = placeOf.get(p);
      if (at !== undefined && run.some((q) => q !== p && placeOf.get(q) === at)) split.add(p);
    }
  }
  return split.size === 0 ? placed : placed.map((r) => (split.has(r.person_id) ? { ...r, split: true } : r));
}
