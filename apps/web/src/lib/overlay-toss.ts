// The overlay's toss, per sport (R2005 change 11). Pure / client-safe.
//
// Two sports declare a toss today (their engine modules' `<sport>.toss` events), and they record different facts:
// CRICKET's says who won it and what they elected (bat / bowl); CARROM's says only who BREAKS FIRST (Law 42 — there is
// no "won" and no election). So the overlay carries each in its own shape and the warming line reads a per-sport union
// — carrom's is never cast into cricket's `OverlayCricketToss`, whose copy ("won the toss and elected to …") could not
// say it.
import type { OverlaySource } from "@/components/public-site/live-score-data";
import type { OverlayCricketToss } from "@/lib/overlay-cricket";
import { EVENT_KEY } from "@/lib/scoring-vocab";

/** Carrom's toss on the wire: the side that breaks first in game 1. Null on the wire = no toss taken. */
export interface OverlayCarromToss {
  firstBreakSide: 0 | 1;
}

/** Tennis's toss on the wire (S2-7, TN-TS-1, engine 8.0.0): the side that serves first. Null = no toss taken. */
export interface OverlayTennisToss {
  servesFirstSide: 0 | 1;
}

export type OverlayToss =
  | { sport: "cricket"; toss: OverlayCricketToss }
  | { sport: "carrom"; toss: OverlayCarromToss }
  | { sport: "tennis"; toss: OverlayTennisToss };

/**
 * Carrom's toss off its folded STATE, by shape — the way `project.ts` reads everything else off a module's state (no
 * sport-key branch): the engine's fold records `tossTaken: true` and `firstBreak: "home" | "away"`
 * (`packages/engine/src/sports/carrom/carrom.ts`, `applyToss`). `tossTaken` is the authority: `firstBreak` holds a
 * default before any toss, so reading it alone would announce a toss nobody took. A voided toss is folded away by the
 * engine, so `tossTaken` is false again and this answers null.
 */
export function carromTossOf(state: unknown): OverlayCarromToss | null {
  if (typeof state !== "object" || state === null) return null;
  const s = state as { tossTaken?: unknown; firstBreak?: unknown };
  if (s.tossTaken !== true) return null;
  if (s.firstBreak === "home") return { firstBreakSide: 0 };
  if (s.firstBreak === "away") return { firstBreakSide: 1 };
  return null;
}

/**
 * Tennis's toss (S2-7, TN-TS-1): the side the fold seated as the opener. The fold's `opener` is `"home" | "away"`, but it
 * is a field of the shared nested kernel, so it alone does not say a TENNIS toss was taken — the void-resolved stream
 * must still hold a `tennis.toss`. A voided toss leaves the stream and the fold's opener with it, so this answers null.
 */
export function tennisTossOf(state: unknown, active: ReadonlyArray<{ type: string }>): OverlayTennisToss | null {
  if (!active.some((e) => e.type === "tennis.toss")) return null;
  if (typeof state !== "object" || state === null) return null;
  const opener = (state as { opener?: unknown }).opener;
  if (opener === "home") return { servesFirstSide: 0 };
  if (opener === "away") return { servesFirstSide: 1 };
  return null;
}

/** The overlay payload's toss as the union the warming line and the toss card read. Each field is present only for its
 *  own sport (the loader projects cricket's off the scorecard, carrom's off the state), so presence picks the arm. */
export function overlayTossOf(data: {
  cricketToss?: OverlayCricketToss | null;
  carromToss?: OverlayCarromToss | null;
  tennisToss?: OverlayTennisToss | null;
}): OverlayToss | null {
  if (data.cricketToss) return { sport: "cricket", toss: data.cricketToss };
  if (data.carromToss) return { sport: "carrom", toss: data.carromToss };
  if (data.tennisToss) return { sport: "tennis", toss: data.tennisToss };
  return null;
}

/** The toss's position when its source is KNOWN and carries no toss (it was never taken, or it was undone): below the toss
 *  card's own seq (0), so a toss that aired is forgotten and a re-recorded one airs once (R40 rule 8). Lives here, not in
 *  `overlay-incoming.ts`, because the position reader below needs it and `overlay-incoming` imports this file. */
export const TOSS_ABSENT = -1;

/**
 * Does this sport have a toss at all — does its engine module declare a `<sport>.toss` event? Read off `EVENT_KEY`,
 * this app's vocabulary of the engine's declared event types (client-safe, so the overlay bundle never imports the
 * engine registry); `overlay-openers-end-of-over.test.ts` sweeps this answer against every overlay sport's own
 * `eventSchemas`. Review d (PR #974, from #782): the warming card promised "Toss pending" on every sport — football,
 * badminton, tennis — that will never have one. (Moved here from `overlay-openers.ts`, which re-exports it, so the
 * toss's position and source readers sit with the toss union without an import cycle.)
 */
export function declaresToss(sportKey: string): boolean {
  return sportKey !== "" && Object.hasOwn(EVENT_KEY, `${sportKey}.toss`);
}

/**
 * The toss producer's live position on a snapshot (R40 rule 8; groups 1-2 G1, P21). A sport that declares a toss: `0`
 * while the toss stands, `TOSS_ABSENT` once its source is known and carries none. A sport with no toss: `null` — nothing
 * is ever staged under it, so nothing is forgotten. For cricket this IS T3's own `cricketToss ? 0 : TOSS_ABSENT`.
 * `stageRead` nulls the result itself whenever `tossSourceOf` fell back.
 */
export function tossPositionOf(sportKey: string, toss: OverlayToss | null): number | null {
  if (!declaresToss(sportKey)) return null;
  return toss !== null ? 0 : TOSS_ABSENT;
}

/**
 * Which loader source produces a sport's wire toss (R40 rule 4): cricket's rides the cricket BUNDLE (`load.ts`); tennis's
 * and carrom's are read off the FOLD (`tennisTossOf` / `carromTossOf`, `project.ts`), so a fold fallback makes them
 * unknown. A sport with no toss answers the fold: no id is ever staged under it, so the answer is never consulted.
 */
export function tossSourceOf(sportKey: string): OverlaySource {
  return sportKey === "cricket" ? "cricket" : "fold";
}

/**
 * Has play begun on a sport whose toss is not cricket's — the void-resolved ledger holds a `<sport>.*` event other than
 * the toss itself. (Cricket answers from its scorecard, `scoringStartedFromScorecard`; `wireScoringStarted` routes around
 * this for it.) A voided point leaves the void-resolved stream, so the answer falls back to false. Group 3 may override
 * carrom's arm.
 *
 * KNOWN, ACCEPTED (G1 review M6): this counts ANY `<sport>.*` event that is not the toss — a tennis sanction or interruption
 * recorded before the first point also reads as play begun, so a toss not yet aired is suppressed on a mount after it. The
 * plan allows it (the toss card is a pre-match opener; a ledger with any non-toss sport event is not pre-match).
 */
export function playStartedOf(sportKey: string, active: ReadonlyArray<{ type: string }>): boolean {
  const prefix = `${sportKey}.`;
  const toss = `${sportKey}.toss`;
  return active.some((e) => e.type.startsWith(prefix) && e.type !== toss);
}

/**
 * The wire's `scoringStarted` (groups 1-2 G1, review-3 I2): a toss card airs only before play begins, and the loader's
 * cricket bundle says so for cricket alone — for another sport it is EMPTY_CRICKET's `false` whatever was played, so a
 * widened toss card would air on any mount. Cricket and an UNFOLDED read (no events, or a fold fallback: `active` null,
 * where no toss field is on the wire anyway) keep the bundle's value; a read that cannot name its sport answers `true`,
 * failing closed (no toss card airs on it); every other sport reads its own ledger (`playStartedOf`).
 */
export function wireScoringStarted(
  sportKey: string | null,
  cricketScoringStarted: boolean,
  active: ReadonlyArray<{ type: string }> | null,
): boolean {
  if (sportKey === "cricket") return cricketScoringStarted;
  if (active === null) return cricketScoringStarted;
  if (sportKey === null) return true;
  return playStartedOf(sportKey, active);
}
