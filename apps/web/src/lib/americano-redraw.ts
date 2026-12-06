// W7a app PR B Task 8 (X-AM-7; RB7-A12, O5, O6, O8, O9, E13, E15; FX-G12): the americano redraw PLANNER - what a late arrival or an early
// leaver does to a session's stored rounds. Pure and client-safe; its driver is `server/usecases/stages/americano-redraw.ts`, which reads
// the rows under the division lock, hands them here, and writes the plan back. The plan is computed before the first write.
//
// The rules (the plan's "Redraw" and "History", stated once):
//  - only rounds with NO started fixture are redrawn: the redraw starts at the round after the last round holding a started fixture
//    (`redrawFromRound`), so a round played, or half played, is untouched (O6) - and so is every earlier round, started or not;
//  - the redraw is the engine's (`redrawAmericano`, RB7-A5's fewest-repeats heuristic from the played history, A12) over the PRESENT field;
//  - history = every drawn fixture of the earlier rounds that is neither expunged nor cancelled, whatever its status (a no-show pair is
//    history; a cancelled court's pair never is, E15);
//  - the rows are patched by key (`am-r{r}-c{c}`, the engine's match id): a key drawn again and stored is UPDATED in place (its slot kept),
//    a key drawn and not stored is INSERTED, a stored key not drawn is DELETED (the `roundrobin-reconcile` patch shape);
//  - fewer than 4 present (E13): every unstarted row is cancelled and nothing is drawn; played results stand.
import type { AmericanoHistoryRound, redrawAmericano } from "@seazn/engine/scheduling";
import { AMERICANO_MIN_PLAYERS } from "./americano-door";

/** One stored fixture of an americano stage, as the driver reads it. `started` is THE started predicate (`fixtureStartedSql`: a result or
 *  any recorded evidence). `home_persons` / `away_persons` are the two persons of each pair entrant. */
export interface StoredAmericanoRow {
  id: string;
  ext_key: string;
  round_no: number;
  started: boolean;
  status: string;
  expunged: boolean;
  home_persons: readonly string[];
  away_persons: readonly string[];
}

type Teams = { team1: [string, string]; team2: [string, string] };

export type AmericanoRedrawPlan =
  | { kind: "noop" }
  | { kind: "cancel_rest"; cancel: string[] }
  | {
      kind: "patch";
      fromRound: number;
      update: ({ id: string } & Teams)[];
      insert: ({ ext_key: string; round_no: number } & Teams)[];
      delete: string[];
    };

export interface AmericanoRedrawInput {
  rows: readonly StoredAmericanoRow[];
  /** The present field at the first redrawn round (person ids): active, joined by then, not left before it. */
  present: readonly string[];
  courtCount: number;
  /** The session's last round (`config.rounds`). */
  rounds: number;
  /** Each present player's rotation so far (B9: sit-outs + baseline); a player absent from the map reads 0 (the engine's rule). */
  sitOuts: ReadonlyMap<string, number>;
  drawSeed: number;
}

/** The first round a redraw may touch: the round after the last round holding a started fixture, or 1 when none has started. Every round
 *  from it on has no started fixture; every round before it is kept as stored. Also the round a late joiner joins before (O5). */
export function redrawFromRound(rows: readonly Pick<StoredAmericanoRow, "round_no" | "started">[]): number {
  let last = 0;
  for (const r of rows) if (r.started && r.round_no > last) last = r.round_no;
  return last + 1;
}

/** The round a late joiner joins before (RB7-O5, O7): an americano's first round with no started fixture from there on (`redrawFromRound`:
 *  the rounds from it are redrawn to seat them); a mexicano's next draw (O7: "included at the next draw"), the round after its highest
 *  drawn round, started or not. The join's writer and the panel (the late-join notice, R24 pick 6) read this one rule. */
export function lateJoinRound(mode: "americano" | "mexicano", rows: readonly Pick<StoredAmericanoRow, "round_no" | "started">[]): number {
  if (mode === "americano") return redrawFromRound(rows);
  let highest = 0;
  for (const r of rows) if (r.round_no > highest) highest = r.round_no;
  return highest + 1;
}

const CANCELLED = "cancelled";
const SCHEDULED = "scheduled";

function pairOf(row: StoredAmericanoRow, side: "home_persons" | "away_persons"): [string, string] {
  const p = row[side];
  // An americano side is a pair of two persons (`pairEntrantsFor`); anything else is a broken read, refused by name.
  if (p.length !== 2) throw new Error(`planAmericanoRedraw: row ${row.id} (${row.ext_key}) ${side} holds ${p.length} persons, not a pair`);
  return [p[0]!, p[1]!];
}

const sameSide = (stored: readonly string[], drawn: readonly string[]) =>
  stored.length === drawn.length && [...stored].sort().join(",") === [...drawn].sort().join(",");

/**
 * The plan for the stored rounds given the present field. `redraw` is the engine's `redrawAmericano` (a parameter, so a test hands it the
 * engine itself and never a stub of the rule). Refused by name: a present player listed twice, a key stored twice in the redrawn rounds,
 * a side that is not two persons.
 */
export function planAmericanoRedraw(input: AmericanoRedrawInput, redraw: typeof redrawAmericano): AmericanoRedrawPlan {
  const { rows, present, courtCount, rounds, sitOuts, drawSeed } = input;
  if (new Set(present).size !== present.length) throw new Error("planAmericanoRedraw: a present player is listed twice");
  const fromRound = redrawFromRound(rows);

  // E13 (OWNER 314, 321): below four present nothing can be drawn - every unstarted row is cancelled (already cancelled or expunged: left as
  // it is), so the stage can be completed. Nothing started is touched: played results stand. A second call finds nothing left: noop.
  if (present.length < AMERICANO_MIN_PLAYERS) {
    const cancel = rows.filter((r) => !r.started && !r.expunged && r.status !== CANCELLED).map((r) => r.id);
    return cancel.length === 0 ? { kind: "noop" } : { kind: "cancel_rest", cancel };
  }
  // Every round already holds a started fixture: nothing is left to redraw.
  if (fromRound > rounds) return { kind: "noop" };

  // History (A12, M4, O1, E15): the earlier rounds' drawn fixtures, neither expunged nor cancelled, whatever their status.
  const historyByRound = new Map<number, AmericanoHistoryRound["matches"][number][]>();
  for (const r of rows) {
    if (r.round_no >= fromRound || r.expunged || r.status === CANCELLED) continue;
    const list = historyByRound.get(r.round_no) ?? [];
    list.push({ team1: pairOf(r, "home_persons"), team2: pairOf(r, "away_persons") });
    historyByRound.set(r.round_no, list);
  }
  const history: AmericanoHistoryRound[] = [...historyByRound.entries()].sort((a, b) => a[0] - b[0]).map(([roundNo, matches]) => ({ roundNo, matches }));

  const drawn = redraw({
    players: [...present].sort(),
    courtCount,
    fromRound,
    toRound: rounds,
    history,
    sitOuts: new Map([...sitOuts].filter(([p]) => present.includes(p))),
    drawSeed,
  });

  const stored = new Map<string, StoredAmericanoRow>();
  for (const r of rows) {
    // `fromRound` is past every started row (`redrawFromRound`), so every row kept here is unstarted.
    if (r.round_no < fromRound) continue;
    if (stored.has(r.ext_key)) throw new Error(`planAmericanoRedraw: key ${r.ext_key} is stored twice`);
    stored.set(r.ext_key, r);
  }
  const update: ({ id: string } & Teams)[] = [];
  const insert: ({ ext_key: string; round_no: number } & Teams)[] = [];
  const drawnKeys = new Set<string>();
  for (const round of drawn) {
    for (const m of round.matches) {
      drawnKeys.add(m.id);
      const teams: Teams = { team1: [m.team1[0], m.team1[1]], team2: [m.team2[0], m.team2[1]] };
      const row = stored.get(m.id);
      if (row === undefined) {
        insert.push({ ext_key: m.id, round_no: m.roundNo, ...teams });
        continue;
      }
      // Updated in place when its pairs change, or when it is not scheduled (a court an earlier `cancel_rest` cancelled is drawn again).
      const same = sameSide(pairOf(row, "home_persons"), teams.team1) && sameSide(pairOf(row, "away_persons"), teams.team2);
      if (!same || row.status !== SCHEDULED) update.push({ id: row.id, ...teams });
    }
  }
  const remove = [...stored.values()].filter((r) => !drawnKeys.has(r.ext_key)).map((r) => r.id);
  if (update.length === 0 && insert.length === 0 && remove.length === 0) return { kind: "noop" };
  return { kind: "patch", fromRound, update, insert, delete: remove };
}
