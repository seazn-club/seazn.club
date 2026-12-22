# Chess: online or over the board

**Status:** APPROVED by the owner 2026-12-21 (tiles, tag style B, and the three calls below).
**Mockup (layout and wording only; build with the house theme):**
`~/seazn-artifacts/2026-12-21_chess-online-or-over-the-board_cob01/index.html`

## Why

The owner finds it hard to tell online and over-the-board chess apart when creating a division. Today the choice is a
dropdown inside step 3 (Rules), set to "Off (over the board)". It comes after Format, although online play refuses some
formats, and Review names the type only when it is online. After creation, both kinds carry the same format words
("Rapid", "Blitz").

## Goals

- The organiser picks the type with the sport, in step 1, before choosing a format.
- Every chess division says which type it is, in the builder and afterwards.

## Non-goals

- No new sport key, migration, or change to pairing, standings, results, credits, pricing or Lichess play.
- No change to refund amounts or to when a package freezes.
- No tag for any sport other than chess.

**Anti-goal:** a tag that says "Over the board" on a division that is played online. A wrong tag is worse than none.

## Approaches

- **A. A question under the sport tile in step 1.** Clear, but adds a tap and a second control.
- **B. Two chess tiles in step 1. Picked by the owner.** Fastest to see. Both tiles are named "Chess", so it still
  reads as one sport.
- **C. Larger cards in step 3.** Smallest change, but the choice still comes after Format.

## Design

### Builder

- **Step 1.** Where Online Chess is offered to the club, the one chess tile becomes two adjacent tiles: "Chess / Over the
  board / Players meet at a venue" and "Chess / Online / Seazn board, Lichess account needed". The type is on its own bold
  line. They are two radios in the existing sport group. Both set the sport to `boardgame`; they differ only in the
  existing `onlinePlay` value. Where Online Chess is not offered, there is one plain chess tile, as today.
- **Moving between the two chess tiles** changes only the online settings and any format online play refuses. It keeps
  the name, age and entrant settings, and the rules that apply to both.
- **Step 2.** Online shows refused formats greyed with the existing "Not available for Online Chess" note.
- **Step 3.** The online dropdown is not drawn in the builder. Online keeps its Lichess time control, player limit,
  camera and price line. The type tag is shown at the top of steps 2 and 3.
- **Step 4.** The Sport row always shows the type, for both kinds.

### The type is locked at creation (owner, 2026-12-21, after the first approval)

Online or over the board cannot change once the division exists, in either direction. This covers existing divisions too;
the owner states production holds none that matter. A wrong pick is fixed by deleting the division and creating it again.

- **Server:** a save naming a different `onlinePlay` than the stored one is refused, 422 `ONLINE_PLAY_LOCKED`, and writes
  nothing. A save that re-sends the stored value is accepted, because settings saves re-send the whole config.
- **Division rules:** no dropdown. The Lichess clock, size, camera and missing-Lichess-link warnings stay for an online
  division, under today's rules.
- **Credits:** deleting a paid division before a round opens still returns its credits. "Switch it off" stops being a
  way to get them back, so the archive message says to delete the division instead.
- The code that existed only to switch a division is removed, not left unreachable. This supersedes the switching
  parts of decision 14 and §7.3 of `2026-11-23-online-chess-credits-design.md`.

### Tag

One shared component, style B: a screen icon with "Online", or a map-pin icon with "Over the board". The words are always
in the accessible name. It appears on:

| Surface | Place |
|---|---|
| Organiser's competition page | division row, phone and desktop |
| Division page | under the heading |
| Public match card | beside the division name |
| Registration card | under the division name, with the existing online note kept |

The match card's link has an `aria-label` that replaces its contents, so the type must be added to its description.
If the words crowd out a long division name on a phone match card, show the icon alone there; decide from screenshots.

### Where the type is read from

Always the division's own config, through the existing `readOnlinePlay` / `divisionPlaysOnline`.

**Do not infer it from the public hub's `onlinePlay` field.** That field comes from the registration panel and is absent
for an online division with no panel, so "absent" does not mean over the board. The hub needs its own field, set from
the config. It must be optional, because cached documents predate it: when it is missing, show no tag.

## My calls, for the owner to check

1. When the builder opens on chess because it was the club's last sport, the Over the board tile is preselected, as the
   dropdown is today. It is now visible in step 1, and Review repeats it.
2. The two chess tiles count as one sport for "Show more sports", so no other sport loses its place.
3. The line under the tiles becomes: "The sport can't change after you create the division. For chess, that includes online
   or over the board." Clubs with one chess tile keep today's line.

## Testing

Happy path, plus the cases that could make a tag lie:

- Unit: the tag for online, over the board, another sport, and a missing hub field; an online division **without** a
  registration panel is tagged Online on the hub.
- Builder: each tile creates a division with the right stored `onlinePlay`; switching tiles drops a refused format; one
  tile where Online Chess is not offered.
- E2E: update the specs that use `division-online-play` or `label[data-sport="boardgame"]` (`division-settings`,
  `walkthrough/division-builder`, `mobile/rules-panels`, `helpers.ts`), and create one division of each type through the
  browser.
- Screens: 320, 768 and 1280 for every surface above, with a long division name, in all four languages.

## Ships with it

All four dictionaries, and the help pages `getting-started/add-a-division` and `sports/chess`. Check blog and marketing
for the old step 3 dropdown.

## Left to the builder

File layout, the component's name, the hub field's name, and exact test placement.
