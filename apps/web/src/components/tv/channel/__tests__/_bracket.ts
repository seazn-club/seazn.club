// Bracket slides as production makes them: the app's own generator (the stored round numbers, keys and feed edges) through the
// real public slide builder. Never a node typed in by hand, so the wire's own markers (void line, reset form, feeder names)
// are the ones a hall screen gets.
import { buildPublicDivisionSlides, type PublicSlideInput } from "@/server/slideshow-data";
import { generate } from "@/server/usecases/stages/generators";
import type { BracketSlide } from "../types";

export type StageKind = "knockout" | "double_elim" | "stepladder" | "page_playoff";
export type StoredRow = PublicSlideInput["fixtures"][number];

export const entrantIds = (n: number): string[] => Array.from({ length: n }, (_, i) => `e${i + 1}`);
/** A pair, as the rotating formats write one. */
export const pairName = (i: number): string => `Player ${i} Rao / Partner ${i} Iyer`;

export function storedRows(kind: StageKind, n: number, cfg: Record<string, unknown> = {}): StoredRow[] {
  const gen = generate(
    kind,
    cfg,
    entrantIds(n).map((id, i) => ({ id, seed: i + 1, swiss_first_round: null })),
    new Map(),
  );
  // The stored feed edges are the generator's `homeFrom` / `awayFrom` read from the feeder's side (slot 1 home, 2 away).
  const feeds = new Map<string, Partial<StoredRow>>();
  for (const g of gen) {
    for (const [from, slot] of [
      [g.homeFrom, 1],
      [g.awayFrom, 2],
    ] as const) {
      if (from === undefined) continue;
      const edge = from.side === "winner" ? { winner_to_fixture: g.extKey, winner_to_slot: slot } : { loser_to_fixture: g.extKey, loser_to_slot: slot };
      feeds.set(from.extKey, { ...feeds.get(from.extKey), ...edge });
    }
  }
  return gen.map((g) => ({
    id: g.extKey,
    stage_id: "s1",
    round_no: g.roundNo,
    seq_in_round: g.seqInRound,
    home_entrant_id: g.home,
    away_entrant_id: g.away,
    status: "scheduled",
    summary: null,
    lane: g.lane ?? null,
    is_final: g.isFinal === true,
    third_place: g.thirdPlace === true,
    conditional: g.conditional === true,
    ext_key: g.extKey,
    ...feeds.get(g.extKey),
  }));
}

export async function slideFrom(kind: StageKind, rows: StoredRow[], n: number, nameOf: (i: number) => string = pairName, orgLocale = "en"): Promise<BracketSlide> {
  const slides = await buildPublicDivisionSlides({
    orgLocale,
    division: { id: "d1", name: "Open" },
    stages: [{ id: "s1", kind, name: "Cup" }],
    pools: [],
    fixtures: rows,
    standings: [],
    entrants: entrantIds(n).map((id, i) => ({ id, display_name: nameOf(i + 1) })),
  });
  const slide = slides.find((s): s is BracketSlide => s.kind === "bracket");
  if (slide === undefined) throw new Error(`premise: the builder draws a ${kind} of ${n}`);
  return slide;
}

export const bracketSlide = (kind: StageKind, n: number, cfg: Record<string, unknown> = {}, nameOf?: (i: number) => string): Promise<BracketSlide> =>
  slideFrom(kind, storedRows(kind, n, cfg), n, nameOf);

/** Every knockout shape the product draws, at every size the sweeps walk. */
export const SHAPES: readonly { label: string; kind: StageKind; n: number; cfg: Record<string, unknown> }[] = [
  ...Array.from({ length: 63 }, (_, i) => ({ label: `knockout ${i + 2}`, kind: "knockout" as const, n: i + 2, cfg: {} })),
  ...[4, 8, 16, 32, 64].map((n) => ({ label: `knockout ${n} + third place`, kind: "knockout" as const, n, cfg: { thirdPlace: true } })),
  ...Array.from({ length: 29 }, (_, i) => ({ label: `double_elim ${i + 4}`, kind: "double_elim" as const, n: i + 4, cfg: {} })),
  ...[4, 8, 16, 32].map((n) => ({ label: `double_elim ${n} + reset`, kind: "double_elim" as const, n, cfg: { bracketReset: true } })),
  ...Array.from({ length: 15 }, (_, i) => ({ label: `stepladder ${i + 2}`, kind: "stepladder" as const, n: i + 2, cfg: {} })),
  { label: "page_playoff", kind: "page_playoff", n: 4, cfg: {} },
];
