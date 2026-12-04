// The overlay's ONE name-shortening rule, shared by every design (per-sport overlay T6a R22, then groups 1-2 G4a):
// "Ravi Okafor" → "R. Okafor". A name arrives consent-resolved (`liveFromScorecard`'s `nameOf`, the recent window's
// `RecentPerson`, the page doors' side names); this only shortens it, and never guesses a mask from the name's shape — the
// `masked` flag is the policy's DECISION (`isEntrantNameMasked` / `isPersonNameMasked`).
import type { OverlaySide, OverlaySideKind } from "@/lib/overlay-model";

/**
 * The name one PERSON is drawn with. A masked name (a youth division's first initial, an opted-out player: "Kit M.") is drawn
 * as it came — R22 would make it "K. M.", and two such people would read alike. Every other name reads initial + surname: the
 * first token's initial, a full stop, then every other token; one token is drawn unchanged; whitespace collapses; a blank
 * name answers "" so the caller draws no name. `Array.from` splits by code point, so an astral first letter is never cut in
 * half. THE one rule: cricket's `drawnName` and the group designs' `initialSurname` both end here.
 */
function personName(name: string, masked: boolean): string {
  if (masked) return name.trim();
  const tokens = name.trim().split(/\s+/).filter((t) => t !== "");
  if (tokens.length === 0) return "";
  if (tokens.length === 1) return tokens[0]!;
  const initial = Array.from(tokens[0]!)[0]!;
  return `${initial}. ${tokens.slice(1).join(" ")}`;
}

/**
 * A SIDE's name on a slab, card, banner or tag (R22 / R37): `masked` → the name whole, as the policy made it; otherwise
 * initial + surname, applied to each partner of a pair (split on `&` and `/` as `maskDisplayName` splits,
 * `lib/name-display.ts`), joined ` / ` or ` & ` as they arrived. A team's name is never routed here — see `sideName`.
 */
export function initialSurname(name: string, masked: boolean): string {
  if (masked) return name.trim();
  return name
    .split(/\s*([&/])\s*/)
    .map((part, i) => (i % 2 === 1 ? ` ${part} ` : personName(part, false)))
    .join("")
    .trim();
}

/**
 * T6a review I2: the name a person is DRAWN with (cricket's batters, a scorer on a goal slab). One person, so a "/" inside
 * the name is the name's own, never a pair separator. Nothing here guesses a mask from the name's shape.
 */
export function drawnName(person: { name?: string; masked?: boolean } | undefined): string {
  return personName(person?.name ?? "", person?.masked === true);
}

/**
 * R37: the name a side is drawn with beside a card or slab — a TEAM in full; an individual or a pair by `initialSurname`
 * (per partner, the masked flag deciding). A side that names no kind (the staff gallery, the organiser's preview, which carry
 * no entrant) reads as a team: a person-shaped string is never initialled on a guess.
 */
export function sideName(side: { name: string; masked?: boolean; kind?: OverlaySideKind }): string {
  return side.kind === "person" || side.kind === "pair" ? initialSurname(side.name, side.masked === true) : side.name;
}

/** OWNER RULING 2026-12-04 (the compact scorebug): a side's name is drawn WHOLE on the bug when it is at most this many characters, else its code. */
export const NAME_MAX_CHARS = 12;

type BugLabelSide = Pick<OverlaySide, "name" | "short"> & { kind?: OverlaySideKind; masked?: boolean };

/** The side's displayed name (R22 / R37: `sideName`), upper-cased as it is drawn and counted in code points, when it fits `NAME_MAX_CHARS` and has
 *  letters to read; null otherwise. A pair is ONE name (`A. NG / B. LI` is its whole length), not a name per partner. */
function wholeNameOf(side: BugLabelSide): string | null {
  const shown = sideName(side).trim().replace(/\s+/g, " ").toUpperCase();
  return /[\p{L}\p{N}]/u.test(shown) && Array.from(shown).length <= NAME_MAX_CHARS ? shown : null;
}

/**
 * THE one rule for what the scorebug's name cells read (both designs: the set box's rows and the clock-and-goal bug's sides; the match centre, the
 * hub, the poster and every slab keep reading `OverlaySide.short`, the R49 / R51 label, unchanged). A side reads its whole displayed name when that is
 * at most `NAME_MAX_CHARS` characters; a longer one (or one with no letters: the em dash of an empty seat) reads `OverlaySide.short`, the existing code
 * ladder (R49 / R51: the code, a pair its partners' initials, a masked person the first name) - never an ellipsis, never a smaller size.
 * C16 as in `disambiguatedShorts`: two labels that read the same (ignoring case) send BOTH sides to their codes, so the two rows are never alike.
 */
export function bugLabelsOf(sides: readonly [BugLabelSide, BugLabelSide]): [string, string] {
  const [a, b] = [wholeNameOf(sides[0]) ?? sides[0].short, wholeNameOf(sides[1]) ?? sides[1].short];
  return a.toUpperCase() === b.toUpperCase() ? [sides[0].short, sides[1].short] : [a, b];
}
