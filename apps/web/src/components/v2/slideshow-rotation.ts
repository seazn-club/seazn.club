// PROMPT-64 (v13) — in-play pinning for the noticeboard rotation, pure and
// unit-tested: when a pinned slide exists (live matches), it interleaves into
// every other step — a screen with live action is never parked on a static
// table for long. Without a pinned slide the rotation is the plain cycle.
// A live list too long for one slide is split into pages that share a
// `pinGroup` (2026-12-08): they take the pinned slot in turn.

type Pin = { pinned?: boolean; pinGroup?: string };
const isPinned = (s: object): boolean => (s as Pin).pinned === true;

/** The pinned slot's slides — the first pinned one and the other pages of its group — and the rest. Pinned slides outside that
 *  group rotate like normal slides. Null where there is nothing to interleave. */
function slots(slides: readonly object[]): { pins: number[]; others: number[] } | null {
  const first = slides.findIndex(isPinned);
  if (first < 0) return null;
  const group = (slides[first] as Pin).pinGroup;
  const all = slides.map((_, i) => i);
  const inSlot = (i: number) => i === first || (group !== undefined && isPinned(slides[i]!) && (slides[i] as Pin).pinGroup === group);
  const others = all.filter((i) => !inSlot(i));
  return others.length === 0 ? null : { pins: all.filter(inSlot), others };
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Rotation length: with a pinned slot, [pinned, other] pairs until both lists come round together. */
export function rotationLength(slides: readonly object[]): number {
  const at = slots(slides);
  if (at === null) return slides.length;
  return (2 * at.pins.length * at.others.length) / gcd(at.pins.length, at.others.length);
}

/** Slide index shown at a rotation step. Pinned present: even steps walk the pinned slot's pages, odd steps the others. */
export function slideAt(step: number, slides: readonly object[]): number {
  if (slides.length === 0) return 0;
  const len = rotationLength(slides);
  const s = ((step % len) + len) % len;
  const at = slots(slides);
  if (at === null) return s;
  return s % 2 === 0 ? at.pins[(s / 2) % at.pins.length]! : at.others[((s - 1) / 2) % at.others.length]!;
}

/** A step that displays the requested slide (dot / arrow-key navigation). */
export function stepFor(slideIndex: number, slides: readonly object[]): number {
  const at = slots(slides);
  if (at === null) return slideIndex;
  const page = at.pins.indexOf(slideIndex);
  if (page >= 0) return 2 * page;
  const pos = at.others.indexOf(slideIndex);
  return pos < 0 ? 0 : 2 * pos + 1;
}

// G-audit: which bracket-shaped stages earn a slideshow slide, and whether
// the shape actually lays out. Pure — shared by the server slide builder and
// its unit tests (stepladder always lays out: the rung list IS the shape).
//
// Leaf import, not the barrel (Task 11 fix) — imported by slideshow.tsx, a
// client component; see bracket-panel.tsx's comment for why the barrel breaks
// `next build`.
import {
  doubleElimBracket,
  pagePlayoffBracket,
  twoSidedBracket,
} from "@seazn/engine/scheduling/bracket-layout";

export const BRACKET_SLIDE_KINDS = new Set(["knockout", "double_elim", "stepladder", "page_playoff"]);

export function bracketSlideLaysOut(
  kind: string,
  refs: { id: string; round_no: number; seq_in_round: number }[],
): boolean {
  if (kind === "double_elim") return doubleElimBracket(refs).ok;
  if (kind === "stepladder") return true;
  if (kind === "page_playoff") return pagePlayoffBracket(refs).ok;
  return twoSidedBracket(refs).ok;
}
