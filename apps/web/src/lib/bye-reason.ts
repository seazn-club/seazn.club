// P1 G3 #81 (owner 14 Dec): who sat out the first round of a bracket, and why - in the draw rule's terms
// (`server/engine-db/knockout-draw.ts`): a fed stage places its qualifiers in qualifying order, and a root bracket folds the seeded
// first, by seed, then draws the unseeded at random. The engine gives the byes to the top of that order. Client-safe.
import { byeSitter } from "./bye-words";

export const BYE_REASON_KEYS = {
  qualifiers: "knockout.byes.qualifiers",
  seeds: "knockout.byes.seeds",
  draw: "knockout.byes.draw",
  seedsAndDraw: "knockout.byes.seedsAndDraw",
} as const;
export type ByeReason = keyof typeof BYE_REASON_KEYS;

type Seeds = Readonly<Record<string, number | null>>;
/** What `byeSitter` reads, plus the line's place in the bracket. The slot labels may be absent, as on the panel's rows. */
type ByeRow = Omit<Parameters<typeof byeSitter>[0], "home_slot_label" | "away_slot_label"> & {
  home_slot_label?: unknown;
  away_slot_label?: unknown;
  round_no: number;
  seq_in_round: number;
  lane?: string | null;
};

/** The entrants with a bye in the stage's first round, best seed first (the unseeded after them, in bracket order). Only the winners'
 *  side is read: a losers'-bracket line with one side is no first-round bye. */
export function roundOneByeHolders(fixtures: readonly ByeRow[], seeds: Seeds): string[] {
  const winners = fixtures.filter((f) => (f.lane ?? "WB") === "WB");
  const first = Math.min(...winners.map((f) => f.round_no));
  const holders = winners
    .filter((f) => f.round_no === first)
    .sort((a, b) => a.seq_in_round - b.seq_in_round)
    .flatMap((f) => {
      const side = byeSitter({ ...f, home_slot_label: f.home_slot_label ?? null, away_slot_label: f.away_slot_label ?? null });
      const id = side === null ? null : side === "home" ? f.home_entrant_id : f.away_entrant_id;
      return id === null ? [] : [id];
    });
  return holders.sort((a, b) => (seeds[a] ?? Number.MAX_SAFE_INTEGER) - (seeds[b] ?? Number.MAX_SAFE_INTEGER));
}

/** Why the holders have their byes; null when nobody has one (no byes, or no entrants seated yet). Read from the holders' own seeds:
 *  the seeded are placed first, so a holder without a seed got the bye by the draw. */
export function byeReason(i: { holders: readonly string[]; seeds: Seeds; fed: boolean }): ByeReason | null {
  if (i.holders.length === 0) return null;
  if (i.fed) return "qualifiers";
  const seeded = i.holders.filter((id) => (i.seeds[id] ?? null) !== null).length;
  return seeded === i.holders.length ? "seeds" : seeded === 0 ? "draw" : "seedsAndDraw";
}
