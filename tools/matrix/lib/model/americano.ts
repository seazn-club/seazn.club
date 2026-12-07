// W7a app PR B, Task 12 (design §6.7; R29; RB7-B1, L3, O4, O9, E12): the state model drives americano and mexicano.
//
// This file is the PURE half, as double-elim.ts is for the double elimination: the model an americano cell keeps (who plays, who joined
// before which round, who left after which), the kinds its command set adds, and the invariants judged over the rows the product shows
// after every command. The commands themselves (the Cmd classes) are in commands.ts beside the generic ones, which they reuse.
//
// EXPECTED VALUES come from the rulebook (RB7-B1, B6, B9, L3, M2, O4, O5, O9, T1-T5) and the engine's own declarations
// (`timeCallAdmitted`, `module.americano`), never from the code under test: a person's byes are counted from the ROWS the product
// shows, over the field the model itself recorded joining and leaving. Every check reports the items it judged; a cell that judged
// none of a check it owes is vacuous (run-cell.ts vacuityOf, R25).
//
// Where a rule's counting is the app's own design, not the rulebook's - a credited court (O1, O3) adds a sit-out to the rotation the
// NEXT draw reads (B10) - the check does not guess: B1 stands aside from the first round holding a credited court and says so
// (`model-am-b1-even-rotation:abstained`), the way the double elimination's shape check stands aside on a stale draw.
import type { OrganiserDriver } from "../driver/types.ts";
import { isTerminal } from "../observed.ts";

/** The kinds an americano cell adds to the generic Start, Score, Walkover (the forfeit: a no-show) and Complete (Finish). */
export const AMERICANO_KINDS = ["AmAbandon", "AmTime", "AmDrawNext", "AmLateJoin", "AmWithdraw"] as const;
export type AmericanoKind = (typeof AMERICANO_KINDS)[number];
/** The generic kinds an americano cell drives, in the order its arbitraries are built (the new kinds follow). */
export const AMERICANO_GENERIC_KINDS = ["Start", "Score", "Walkover", "Complete"] as const;
export type AmericanoGenericKind = (typeof AMERICANO_GENERIC_KINDS)[number];

/** The actions the cell is asserted to drive (design §6.7: score, forfeit, abandon, Time, draw next round, late join, withdraw), each by the kind that runs it. */
export const AMERICANO_ACTIONS: readonly { readonly action: string; readonly kind: AmericanoKind | AmericanoGenericKind }[] = Object.freeze([
  { action: "score", kind: "Score" }, { action: "forfeit", kind: "Walkover" }, { action: "abandon", kind: "AmAbandon" }, { action: "Time", kind: "AmTime" },
  { action: "draw next round", kind: "AmDrawNext" }, { action: "late join", kind: "AmLateJoin" }, { action: "withdraw", kind: "AmWithdraw" },
  { action: "start", kind: "Start" }, { action: "finish", kind: "Complete" },
]);

/** RB7-B1: after every round, max - min of the present players' bye count is at most 1. */
export const B1_CHECK = "model-am-b1-even-rotation";
/** RB7-L3 (M2): the draw's input is the table - each court of a mexicano round holds the places the table lists, in order. */
export const L3_CHECK = "model-am-l3-draw-input-is-table";
/** RB7-O9: no unplayed row names a player who has left, and nobody plays twice in a round. */
export const O9_CHECK = "model-am-o9-no-stale-seat";
/** RB7-O4, M5, M6: a terminal round offers the door (a refusal of it is a defect), an open one refuses it by name. */
export const O4_CHECK = "model-am-o4-terminal-offers-door";
/** RB7-T1 to T5: a Time is offered only in a timed session on a match in play, refused by name elsewhere, and scoring after one is refused by name. */
export const TIME_CHECK = "model-am-time-offered-or-named";
/** "No 5xx" over every command (one item per command that reached its step check). */
export const NO_5XX_CHECK = "model-am-no-5xx";
/** RB7-O5: the round a late joiner joins before is the first round with no started match (a mexicano's: the next draw). */
export const JOIN_CHECK = "model-am-o5-join-round";
/** RB7-O8, B4 I-1: a recorded leave keeps its byes. */
export const LEAVE_CHECK = "model-am-b4-leave-keeps-byes";
/** Task 10 m5: a name-only add after Start is refused 422 AMERICANO_LATE_ENTRY_NEEDS_PERSON, by name. */
export const NEEDS_PERSON_CHECK = "model-am-late-entry-needs-person";
/** B1's informative count: the byes the judged rounds withheld (a cell with none judged an empty rotation). */
export const B1_WITHHELD = `${B1_CHECK}:withheld`;
/** B1 rounds it stood aside from (the first credited court on). */
export const B1_ABSTAINED = `${B1_CHECK}:abstained`;

/** Every check an americano cell owes (zero items is vacuous), and the ones only a mexicano cell owes. */
export const AMERICANO_CHECKS: readonly string[] = Object.freeze([B1_CHECK, B1_WITHHELD, O9_CHECK, TIME_CHECK, NO_5XX_CHECK, JOIN_CHECK, LEAVE_CHECK, NEEDS_PERSON_CHECK]);
export const MEXICANO_CHECKS: readonly string[] = Object.freeze([L3_CHECK, O4_CHECK]);

/** The statuses whose court the app credits (O1 a no-show, O3 a game-out abandon): a sit-out for the rotation the next draw reads (B10). */
const CREDITED: readonly string[] = ["forfeited", "abandoned"];

/** What an americano cell keeps beyond the generic model. */
export interface AmericanoModel {
  readonly mode: "americano" | "mexicano";
  /** The SESSION's round format, as the model posted it (`matchLength: "timed"`): the one source of `timed` (Task 9). */
  readonly timed: boolean;
  /** The stage's `courtCount`, as posted. */
  readonly courtCount: number;
  /** A division entrant's one person (read back). */
  readonly persons: Map<string, string>;
  /** A minted pair entrant's two persons, read once. */
  readonly pairPersons: Map<string, readonly string[]>;
  /** The round a person joined before (1 for the starting field) and their rotation baseline (B9). */
  readonly joinedBefore: Map<string, number>;
  readonly baseline: Map<string, number>;
  /** The last round a leaver was in the field for. */
  readonly leftAfter: Map<string, number>;
  /** Matches a withdrawal voided before they were played (the cascade's expunged abandon): never "started" (fixtureStartedSql less expungedBeforePlaySql). */
  readonly expunged: Set<string>;
}

/** The row an americano check reads: a fixture as its four persons (home pair first). */
export interface AmRow { id: string; round: number; court: number; persons: readonly string[]; status: string; started: boolean }

export interface CheckOut { id: string; checked: number; fails: string[] }

export function newAmericanoModel(o: { mode: "americano" | "mexicano"; timed: boolean; courtCount: number }): AmericanoModel {
  return { mode: o.mode, timed: o.timed, courtCount: o.courtCount, persons: new Map(), pairPersons: new Map(), joinedBefore: new Map(), baseline: new Map(), leftAfter: new Map(), expunged: new Set() };
}

/** The court a stored match is on: the engine's id `am-r{round}-c{court}` (ext_key), else 0 (callers order by fixture number then). */
export function courtOf(extKey: string | null | undefined): number {
  const m = /-c(\d+)$/.exec(extKey ?? "");
  return m === null ? 0 : Number(m[1]);
}

/** A side's persons, read once through the driver (a minted pair entrant: its two members; a division entrant: its one person). */
export async function personsOfSide(am: AmericanoModel, d: Pick<OrganiserDriver, "entrantMembers">, entrantId: string): Promise<readonly string[]> {
  const own = am.persons.get(entrantId);
  if (own !== undefined) return [own];
  const cached = am.pairPersons.get(entrantId);
  if (cached !== undefined) return cached;
  const read = (await d.entrantMembers(entrantId)).map((m) => m.person_id);
  am.pairPersons.set(entrantId, read);
  return read;
}

/** Was the player in the field at round `r` (B7: a missed round is neither a bye nor a credit; O8: a leaver's later rounds are drawn without them). */
export function presentAt(am: AmericanoModel, person: string, r: number): boolean {
  const joined = am.joinedBefore.get(person);
  if (joined === undefined || joined > r) return false;
  const left = am.leftAfter.get(person);
  return left === undefined || r <= left;
}

/** The rows a check reads: every match with two seats, less a cancelled one (nobody plays it, E15). */
export function liveRows(rows: readonly AmRow[]): AmRow[] {
  return rows.filter((r) => r.status !== "cancelled" && r.persons.length > 0);
}

/** The first round holding a court the app credits (B10), or Infinity. */
export function firstCreditedRound(rows: readonly AmRow[]): number {
  let first = Number.POSITIVE_INFINITY;
  for (const r of rows) if (CREDITED.includes(r.status) && r.round < first) first = r.round;
  return first;
}

/** Each present player's rotation (baseline + the rounds they sat) through round `through`, over the players present at `through + 1`
 *  (B9's "present field"): what a late joiner's baseline is read from. Credits are not counted (the callers stand aside once a court
 *  was credited). */
export function rotationThrough(am: AmericanoModel, rows: readonly AmRow[], through: number): Map<string, number> {
  const live = liveRows(rows);
  const rot = new Map<string, number>();
  for (const p of am.joinedBefore.keys()) if (presentAt(am, p, through + 1)) rot.set(p, am.baseline.get(p) ?? 0);
  for (const r of [...new Set(live.map((x) => x.round))].filter((x) => x <= through).sort((a, b) => a - b)) {
    const seated = new Set(live.filter((x) => x.round === r).flatMap((x) => x.persons));
    for (const p of rot.keys()) if (presentAt(am, p, r) && !seated.has(p)) rot.set(p, (rot.get(p) ?? 0) + 1);
  }
  return rot;
}

/** RB7-B9: a joiner's baseline is the present field's fewest rotation, 0 with nobody present. */
export function baselineOf(rotation: ReadonlyMap<string, number>): number {
  return rotation.size === 0 ? 0 : Math.min(...rotation.values());
}

/** RB7-O5: the round a player added now joins before. An americano: the first round with no started match from there on - the round
 *  after the last round holding a started one. A mexicano: its next draw, the round after the highest drawn (O7). */
export function joinRoundOf(mode: "americano" | "mexicano", rows: readonly Pick<AmRow, "round" | "started">[]): number {
  if (mode === "mexicano") return rows.reduce((hi, r) => Math.max(hi, r.round), 0) + 1;
  return rows.reduce((hi, r) => (r.started ? Math.max(hi, r.round) : hi), 0) + 1;
}

/** RB7-B1 (and B9): over every drawn round, the spread of the present players' rotation is at most 1. Judged per round; stands aside from
 *  the first credited court on (named). */
export function b1Check(am: AmericanoModel, rows: readonly AmRow[]): CheckOut[] {
  const live = liveRows(rows);
  const rounds = [...new Set(live.map((r) => r.round))].sort((a, b) => a - b);
  const stop = firstCreditedRound(live);
  const rot = new Map<string, number>();
  const out: CheckOut = { id: B1_CHECK, checked: 0, fails: [] };
  const withheldTotal: CheckOut = { id: B1_WITHHELD, checked: 0, fails: [] };
  const abstained: CheckOut = { id: B1_ABSTAINED, checked: 0, fails: [] };
  for (const r of rounds) {
    const present = [...am.joinedBefore.keys()].filter((p) => presentAt(am, p, r));
    for (const p of present) if (!rot.has(p)) rot.set(p, am.baseline.get(p) ?? 0);
    const seated = new Set(live.filter((x) => x.round === r).flatMap((x) => x.persons));
    const withheld = present.filter((p) => !seated.has(p));
    for (const p of withheld) rot.set(p, (rot.get(p) ?? 0) + 1);
    if (r >= stop) { abstained.checked++; continue; }
    if (present.length === 0) continue;
    out.checked++;
    withheldTotal.checked += withheld.length;
    const values = present.map((p) => rot.get(p) ?? 0);
    const spread = Math.max(...values) - Math.min(...values);
    if (spread > 1) {
      const worst = present.filter((p) => rot.get(p) === Math.max(...values)).slice(0, 2).join(", ");
      const least = present.filter((p) => rot.get(p) === Math.min(...values)).slice(0, 2).join(", ");
      out.fails.push(`after round ${r} the rotation spread is ${spread} (${worst} sat ${Math.max(...values)}, ${least} sat ${Math.min(...values)}), over the 1 RB7-B1 allows`);
    }
  }
  return [out, withheldTotal, abstained];
}

/** RB7-O9: no unplayed row names a player who has left (a row after their last round), and nobody plays twice in a round. One item per
 *  seat judged. A leaver's court in a round they were still in is the cascade's no-show (314), already started. */
export function o9Check(am: AmericanoModel, rows: readonly AmRow[]): CheckOut {
  const live = liveRows(rows);
  const out: CheckOut = { id: O9_CHECK, checked: 0, fails: [] };
  for (const r of [...new Set(live.map((x) => x.round))].sort((a, b) => a - b)) {
    const seen = new Map<string, number>();
    for (const row of live.filter((x) => x.round === r)) {
      for (const p of row.persons) {
        out.checked++;
        seen.set(p, (seen.get(p) ?? 0) + 1);
        const left = am.leftAfter.get(p);
        if (!row.started && left !== undefined && row.round > left) out.fails.push(`unplayed ${row.id} (round ${row.round}) seats ${p}, who left after round ${left}`);
      }
    }
    for (const [p, c] of seen) if (c > 1) out.fails.push(`round ${r}: ${p} is seated ${c} times`);
  }
  out.fails = out.fails.slice(0, 12);
  return out;
}

/** RB7-L3, M2: a mexicano round's courts hold the table's places in order - every place on court c is at or above every place on court c+1
 *  (a shared place may straddle two courts: the draw seed splits it, L6). `place` is the table the draw read, read BEFORE it was drawn. One
 *  item per court judged; a player the table does not list is a failure (the draw's input is the table). */
export function l3Check(round: readonly AmRow[], place: ReadonlyMap<string, number>): CheckOut {
  const out: CheckOut = { id: L3_CHECK, checked: 0, fails: [] };
  const courts = [...liveRows(round)].sort((a, b) => a.court - b.court || a.id.localeCompare(b.id));
  const range = courts.map((c) => {
    const places = c.persons.map((p) => place.get(p));
    const missing = c.persons.filter((p) => !place.has(p));
    for (const p of missing) out.fails.push(`${c.id} seats ${p}, whom the table the draw read does not list`);
    return { id: c.id, lo: Math.min(...places.filter((x): x is number => x !== undefined)), hi: Math.max(...places.filter((x): x is number => x !== undefined)) };
  });
  out.checked = courts.length;
  for (let i = 0; i + 1 < range.length; i++) {
    if (range[i]!.hi > range[i + 1]!.lo) out.fails.push(`${range[i]!.id} holds place ${range[i]!.hi}, below place ${range[i + 1]!.lo} on ${range[i + 1]!.id}: the draw is not in the table's order (M2)`);
  }
  return out;
}

/** O4/M5/M6: is every court of the highest drawn round terminal - the state in which the door is offered. */
export function roundIsOver(rows: readonly { round: number; status: string }[]): boolean {
  if (rows.length === 0) return false;
  const top = Math.max(...rows.map((r) => r.round));
  return rows.filter((r) => r.round === top).every((r) => isTerminal(r.status));
}

/** The step check an americano cell adds after every command, over the rows the product shows now (zero rows judge nothing yet). */
export async function americanoRows(
  am: AmericanoModel,
  d: Pick<OrganiserDriver, "entrantMembers">,
  mine: readonly { id: string; round_no: number | null; fixture_no?: number | null; home_entrant_id: string | null; away_entrant_id: string | null; status: string; ext_key?: string | null }[],
  started: (id: string, status: string) => boolean,
): Promise<AmRow[]> {
  const out: AmRow[] = [];
  for (const r of mine) {
    if (r.round_no === null || r.home_entrant_id === null || r.away_entrant_id === null) continue;
    const persons = [...(await personsOfSide(am, d, r.home_entrant_id)), ...(await personsOfSide(am, d, r.away_entrant_id))];
    out.push({ id: r.id, round: r.round_no, court: courtOf(r.ext_key) || (r.fixture_no ?? 0), persons, status: r.status, started: started(r.id, r.status) });
  }
  return out;
}

/** Every americano check judged on the rows now (the model's own bookkeeping against what the product shows). */
export function americanoChecks(am: AmericanoModel, rows: readonly AmRow[]): CheckOut[] {
  return [...b1Check(am, rows), o9Check(am, rows)];
}

/** Has the match started, as the product's predicate reads it (fixtureStartedSql): any recorded event or a status past scheduled, less a match a
 *  withdrawal expunged before it was played and a cancelled one. A ledger the model lost (null) is read as started. */
export function matchStarted(am: AmericanoModel, id: string, status: string, ledgerLength: number | null): boolean {
  if (am.expunged.has(id)) return false;
  if (ledgerLength === null || ledgerLength > 0) return true;
  return status !== "scheduled" && status !== "cancelled";
}
