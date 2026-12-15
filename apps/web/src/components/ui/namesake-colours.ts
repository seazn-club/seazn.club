// Telling NAMESAKES apart on a public page, by colour alone (P1 g5; owner ruling:
// NO "(1 of 2)" number on public pages — the organiser table numbers its
// duplicates, a spectator page never does).
//
// The problem. `autoColour` (entity-logo.tsx) derives a tile's colour from the
// entrant's NAME, so two entrants of one division who share a name — "Ana Silva"
// and "Ana Silva", two people — wear the same tile, and a fixtures row between
// them reads as one entity playing itself. Where the name is the only handle a
// spectator has, the colour is the only thing left that can differ.
//
// The rule, in one sentence: among the entrants of ONE division that share a
// normalised name and are painted from the palette, rank them by entrant id;
// the first keeps the colour its name already gives it, and each next one moves
// one more palette slot on (its `colourStep`). Pure and total — no I/O, no clock, no randomness — so a
// producer can call it where its entrant list is already loaded and every page
// built from that list agrees.
//
// Why rank-by-id and not "hash the id": a hash picks the namesakes' slots
// independently, so two of them collide one time in sixteen; a rank cannot.
// What it costs is stability under a changing roster — a namesake registered
// later with a lower id moves the others one slot on — which is the right
// trade for a colour that identifies nobody by itself.
//
// What it does NOT touch, by construction:
//   - a name nobody shares: absent from the result, so it renders exactly the
//     colour it always had (pinned literally in `entity-logo.test.tsx`);
//   - an entrant with a colour of its own that CSS will paint (a club's navy):
//     absent, and it takes no rank — its tile is not palette-painted, so it
//     cannot collide with one;
//   - a badge: `EntityLogo` draws an <img> whenever it has a `src`, before any
//     colour is looked at, so a step on a badged entrant is inert.
//
// KNOWN LIMIT: the palette (`AUTO_PALETTE`) has 16 entries, so a 17th
// namesake of one name repeats the first's colour. Seventeen people of one name
// in one division is not a case worth a wider palette; it is stated here and
// pinned in the test rather than left to be discovered.
//
// SCOPE: "the same division" is the CALLER's job. This takes one list and treats
// everybody in it as one field, so a producer holding several divisions calls it
// once per division — two divisions' "Ana Silva" are never listed together and
// keep the shared name colour.
import { autoColourKey, monogramInk } from "./entity-logo";

interface Named {
  id: string;
  name: string;
}

/** Plain code-unit order: the same answer on every engine and locale, which
 *  `localeCompare` is not. Entrant ids are opaque strings; only determinism matters. */
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * `id → rank` for every entrant that shares a normalised name with at least one
 * other entrant of `entrants`; rank 0 is the lowest id of its name. An entrant
 * with a unique name is absent. One entrant listed twice is one entrant.
 */
export function namesakeSlots(entrants: readonly Named[]): Map<string, number> {
  const idsByName = new Map<string, Set<string>>();
  for (const e of entrants) {
    const key = autoColourKey(e.name);
    const ids = idsByName.get(key) ?? new Set<string>();
    ids.add(e.id);
    idsByName.set(key, ids);
  }
  const slots = new Map<string, number>();
  for (const ids of idsByName.values()) {
    if (ids.size < 2) continue;
    [...ids].sort(byId).forEach((id, rank) => slots.set(id, rank));
  }
  return slots;
}

/**
 * `id → colour step` for the namesakes whose tile must move off their name's
 * colour: the entrants of `entrants` that share a normalised name with another
 * palette-painted entrant and are not the first of them (rank 0 keeps its
 * name's colour, so it is absent). The step is how many palette slots on to
 * paint — hand it to `EntityLogo`'s `colourStep`.
 *
 * A STEP and not a colour, on purpose. `Side.colour` is the entrant's OWN
 * colour and more than the tile reads it (the stream overlay paints its kit bar
 * from it); writing a palette colour into it would colour a scorebug nobody
 * asked to change. A separate number leaves every other reader of `colour`
 * exactly as it was.
 *
 * `colour` is the entrant's own, as the producer holds it (free text, possibly
 * unpaintable): one `monogramInk` refuses counts as no colour at all, because
 * `EntityLogo` falls through to the palette for it too.
 */
export function colourSteps(entrants: readonly (Named & { colour?: string | null })[]): Map<string, number> {
  const painted = entrants.filter((e) => monogramInk(e.colour) === null);
  const steps = new Map<string, number>();
  for (const [id, rank] of namesakeSlots(painted)) {
    if (rank > 0) steps.set(id, rank);
  }
  return steps;
}

/**
 * An entrant's OWN colour as a producer of a namesake ranking reads it off `team_display_v.colors`: the club's `home_primary`
 * (ruling 15: never `.primary`, a key nothing writes), or null when it has none. ONE reading for every producer - the hub, the
 * division page, the embed and the match page - because the rank rule is "an entrant with a colour of its own takes no rank",
 * and two readings of "has a colour" would rank the same entrants differently on two pages.
 */
export function primaryColour(colors: unknown): string | null {
  if (typeof colors !== "object" || colors === null) return null;
  const primary = (colors as { home_primary?: unknown }).home_primary;
  return typeof primary === "string" && primary !== "" ? primary : null;
}
