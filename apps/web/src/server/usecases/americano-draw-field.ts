import "server-only";
// W7a app PR B, T15 fix round 3 (re-review 2, N-1; RB7-O7, B7, B9, E14): the next mexicano draw takes every active player, and the session's
// field (`americano_presence`) may not hold one of them. Past 32 nobody is admitted at the door: a player whose place was given away before Start
// and came back reads as left, and one confirmed with no organiser at the screen has no row. The draw that seats them is their arrival.
// Its own module: it reads the one table (americano.ts), which reads the presence rows (americano-presence.ts).
import { joinerSitOutBaseline } from "@seazn/engine/scheduling";
import type { Tx } from "@/lib/db";
import { inFieldByPresence } from "@/lib/americano-standings";
import { americanoFieldAt } from "./americano";
import { readPresence, writeJoin } from "./americano-presence";

/**
 * Records, before round `round` is drawn for `players`, the arrival of each one the field does not hold: a row that says they left, or no row
 * and entered after every round was drawn (the table's own reading by time, so a session drawn before V578 is left as it is). The baseline is the late
 * joiner's: the fewest sit-outs of the players already in the field (B9). In the draw's transaction, so a refused draw writes nothing.
 */
export async function admitDrawnArrivals(tx: Tx, stageId: string, players: readonly string[], round: number): Promise<void> {
  const presence = await readPresence(tx, stageId);
  const gone = (p: string) => {
    const row = presence.get(p);
    return row !== undefined && row.left_after_round !== null && !inFieldByPresence(row, round);
  };
  if (players.every((p) => presence.has(p) && !gone(p))) return;
  const field = await americanoFieldAt(tx, stageId, round);
  const arrivals = players.filter((p) => gone(p) || (!presence.has(p) && field.joined.get(p) === round));
  const others = field.present.filter((p) => !arrivals.includes(p));
  const baseline = joinerSitOutBaseline(new Map(others.map((p) => [p, field.rotation.get(p) ?? 0])));
  for (const p of arrivals) await writeJoin(tx, stageId, p, round, baseline, field.rotation.get(p) ?? 0);
}
