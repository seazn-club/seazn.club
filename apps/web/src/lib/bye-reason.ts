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

const rank = (seeds: Seeds, id: string): number => seeds[id] ?? Number.MAX_SAFE_INTEGER;

/** The stage's first round: who has a bye (best seed first, the unseeded after them in bracket order) and who plays in it. Only the
 *  winners' side is read: a losers'-bracket line with one side is no first-round bye. */
export function roundOneByes(fixtures: readonly ByeRow[], seeds: Seeds): { holders: string[]; others: string[] } {
  const winners = fixtures.filter((f) => (f.lane ?? "WB") === "WB");
  const first = Math.min(...winners.map((f) => f.round_no));
  const holders: string[] = [];
  const others: string[] = [];
  for (const f of winners.filter((x) => x.round_no === first).sort((a, b) => a.seq_in_round - b.seq_in_round)) {
    const side = byeSitter({ ...f, home_slot_label: f.home_slot_label ?? null, away_slot_label: f.away_slot_label ?? null });
    if (side === null) others.push(...[f.home_entrant_id, f.away_entrant_id].filter((id) => id !== null));
    else {
      const id = side === "home" ? f.home_entrant_id : f.away_entrant_id;
      if (id !== null) holders.push(id);
    }
  }
  return { holders: holders.sort((a, b) => rank(seeds, a) - rank(seeds, b)), others };
}

/** Is the field's order a QUALIFYING order? A fed stage's is - except a Plate's (fed only by the losers' takes), whose field is
 *  re-seeded by main-draw seed and drawn like a root bracket (`usecases/plate-field.ts`, `reseedPlateQualifiers`). */
export function placedByQualifying(progression: unknown, config: Record<string, unknown>): boolean {
  const sources = (progression as { sources?: { take?: { kind?: unknown }[] }[] } | null | undefined)?.sources ?? [];
  const takes = sources.flatMap((s) => s.take ?? []);
  if (takes.length > 0 && takes.every((t) => t.kind === "firstLosses" || t.kind === "roundLosers")) return false;
  return (progression !== null && progression !== undefined) || Array.isArray(config.qualified);
}

/** Why the holders have their byes; null when nobody has one (no byes, or no entrants seated yet). Read from the holders' own seeds:
 *  the seeded are placed first, so a holder without a seed got the bye by the draw. Null too when someone without a bye now
 *  outranks a holder: the seeds were changed after the draw, and any reason would be false. */
export function byeReason(i: { holders: readonly string[]; others: readonly string[]; seeds: Seeds; fed: boolean }): ByeReason | null {
  if (i.holders.length === 0) return null;
  if (i.fed) return "qualifiers";
  if (Math.min(...i.others.map((id) => rank(i.seeds, id))) < Math.max(...i.holders.map((id) => rank(i.seeds, id)))) return null;
  const seeded = i.holders.filter((id) => (i.seeds[id] ?? null) !== null).length;
  return seeded === i.holders.length ? "seeds" : seeded === 0 ? "draw" : "seedsAndDraw";
}
