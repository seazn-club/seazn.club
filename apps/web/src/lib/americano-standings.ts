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
//  - bye (B7, F13): a terminal round the person was in the field for and not seated in. In the field = joined by the round's draw, and
//    not yet left (`left_at`, and `left_before_round` when the leave is known by round); a withdrawn player keeps the byes sat
//    before leaving.
//  - credit (B5, L4a): sit-outs (byes + credits) × own average (counted points ÷ counted games; 0 with no game), half-up to one
//    decimal — the shown value is the ranked value. `byeCredit: "none"` credits 0.
//  - order (L1, L2, L4, L5): total, then diff, then won; a full tie SHARES the place (1 + rows strictly better), shown by name.
//    No head-to-head.
import type { AmericanoSettings } from "./americano-settings";
import { engineFixtureStatus } from "./fixture-engine-status";
import { PAIR_ROUND_TERMINAL_STATUSES, type FixtureStatusValue } from "./fixture-status";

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
   *  sport whose points PR A cannot read yet (score null) still credits its winner, and a decided winner that is not the larger score (PR B's rally-point
   *  matches) credits the side the fold named. An americano abandon takes no settle (SETTLE_NOT_APPLICABLE). Null for a level result (T3: at Time). Read only on a counted fixture. */
  winner: "home" | "away" | null;
}

export interface StandingsPerson {
  person_id: string;
  name: string;
  /** The person's individual entrant is registered or confirmed. */
  active: boolean;
  /** The individual entrant's `created_at`. */
  joined_at: string;
  /** F13: the individual entrant's withdrawal time; null while it has not left. */
  left_at: string | null;
  /** Task 9 fix round 1 (I1): the first round the person was NO LONGER in the field for, when the leave is known by round rather
   *  than by time (no withdrawal time is stored: the loader derives it from the last round that seats them). An americano draws
   *  every round in one insert, so all its rounds share one draw time and `left_at` alone cannot tell a round before the leave
   *  from one after it. Absent or null: the leave is read by time alone. Only a person who has left carries one. */
  left_before_round?: number | null;
}

export interface StandingsRow {
  person_id: string;
  name: string;
  place: number;
  shared: boolean;
  /** Counted points. */
  points: number;
  /** The bye credit, one decimal (L4a). */
  credit: number;
  total: number;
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
      // O3: an ordinary abandon in game-out mode credits all four. O2 (timed: the recorded score stands) arrives with app PR B, which
      // lifts AMERICANO_TIMED_NOT_YET; until then no stage can be stored timed, so meeting one here is a broken assumption.
      if (settings.matchLength !== "game_out") refuse(f, "an abandon in timed mode is RB7-O2's, which arrives with app PR B");
      return { kind: "credit", to: new Set(seated) };
    default:
      // scheduled, in_play, the held needs_decision: not played yet.
      return { kind: "nothing" };
  }
}

/** A counted side's points: a whole, non-negative number. Both missing reads 0–0 on points and its winner still wins (`winner`); the
 *  loader never hands one over since app PR B Task 4 (it reads every counted fixture's points from its folded state, and refuses a
 *  counted fixture with no state by name). One missing is a broken read. */
function countedScores(f: StandingsFixture): readonly [number, number] {
  const h = f.home.score;
  const a = f.away.score;
  if (h === null && a === null) return [0, 0];
  if (h === null || a === null) refuse(f, "a counted match with one side's score missing");
  for (const s of [h, a]) if (!Number.isInteger(s) || s < 0) refuse(f, `the recorded points ${s} are not a whole non-negative number`);
  return [h, a];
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

/** The table in display order: place (shared places by name, then id) — see the module comment for every rule. */
export function americanoStandings(
  persons: readonly StandingsPerson[],
  fixtures: readonly StandingsFixture[],
  settings: AmericanoSettings,
): StandingsRow[] {
  const tally = new Map<string, Tally>();
  for (const person of persons) {
    if (tally.has(person.person_id)) throw new Error(`americanoStandings: person ${person.person_id} is on the roster twice`);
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
      for (const [side, own, other] of [[f.home, h, a], [f.away, a, h]] as const) {
        for (const p of side.persons) {
          const t = of(f, p);
          t.points += own;
          t.conceded += other;
          t.games += 1;
          // m2: the decided result's winner wins — a null winner is a level result, neither a win nor a loss (T3).
          if (f.winner !== null && side === f[f.winner]) t.won += 1;
          if (f.winner === null) t.drawn += 1;
        }
      }
    } else if (reading.kind === "credit") {
      for (const p of reading.to) of(f, p).credits += 1;
    }
  }

  // Byes (B7, F13): per terminal round, the persons in the field at its draw and seated on none of its courts.
  const joined = new Map(persons.map((p) => [p.person_id, timeOf(p.joined_at, `person ${p.person_id}'s joined_at`)]));
  const left = new Map(persons.map((p) => [p.person_id, p.left_at === null ? null : timeOf(p.left_at, `person ${p.person_id}'s left_at`)]));
  const leftBefore = new Map<string, number | null>();
  for (const p of persons) {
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
      // B7: a round drawn before the person joined was missed, not sat. Joined AT the draw instant (one transaction) = in the field
      // the draw saw: the plan's "created_at ≤ the earliest fixtures.created_at of r".
      if (joined.get(id)! > r.drawnAt) continue;
      const leftAt = left.get(id)!;
      // F13: once left, no further byes — the byes sat before leaving stand. Left AT the draw instant = gone before the draw read the
      // field (in the field ⇔ joined ≤ draw < left), so no bye. With no leave time, an inactive entrant was never in the field.
      // I1: and, when the leave is known by round, a round before it (a round at or after it was not theirs to sit).
      const before = leftBefore.get(id)!;
      const inField = (leftAt === null ? t.person.active : r.drawnAt < leftAt) && (before === null || roundNo < before);
      if (inField) t.byes += 1;
    }
  }

  const rows = [...tally.values()].map((t) => {
    const sitOuts = t.byes + t.credits;
    // B5, B10, L4a: sit-outs × points ÷ games (a credit is no game), half-up to one decimal, in whole tenths so the shown value is the
    // ranked value: round(10·s·p / g) = ⌊(20·s·p + g) / 2g⌋.
    const creditTenths = settings.byeCredit === "none" || t.games === 0 ? 0 : Math.floor((20 * sitOuts * t.points + t.games) / (2 * t.games));
    const totalTenths = t.points * 10 + creditTenths;
    const row: StandingsRow = {
      person_id: t.person.person_id,
      name: t.person.name,
      place: 0,
      shared: false,
      points: t.points,
      credit: creditTenths / 10,
      total: totalTenths / 10,
      diff: t.points - t.conceded, // L2: a credit adds 0
      won: t.won,
      drawn: t.drawn,
      games: t.games,
      byes: t.byes,
      credits: t.credits,
    };
    return { totalTenths, row };
  });

  // L1: total, then diff, then won — and nothing else ranks (L5: no head-to-head).
  type Ranked = (typeof rows)[number];
  const better = (a: Ranked, b: Ranked) => b.totalTenths - a.totalTenths || b.row.diff - a.row.diff || b.row.won - a.row.won;
  for (const x of rows) {
    // L4: the place is 1 + the rows strictly better; a place another row holds too is shared.
    x.row.place = 1 + rows.filter((y) => better(y, x) < 0).length;
    x.row.shared = rows.some((y) => y !== x && better(x, y) === 0);
  }
  // Display: by place, and within a shared place by name (then id, so the order never depends on the input's).
  return rows
    .sort((a, b) => better(a, b) || a.row.name.localeCompare(b.row.name, "en") || (a.row.person_id < b.row.person_id ? -1 : a.row.person_id > b.row.person_id ? 1 : 0))
    .map((x) => x.row);
}
