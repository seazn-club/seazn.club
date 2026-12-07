// The hall TV seam (hall TV court screens, Task 4; spec §3, §5): the core decides everything (transport, which screen, the
// health of the feed) and hands a design ONE `TvFrame`; a design only draws it. A design imports nothing the frame does not
// carry (`__tests__/import-boundary.test.ts` and the ESLint block for this folder): one that needs more asks the core for a FRAME
// field, never for an import. The overlay's seam (`components/overlay/designs/types.ts`), for a full-screen board.
//
// NOT a `"use client"` module: the admin gallery and the server route read a design's table, which is plain data.
import type { ReactElement } from "react";
// TYPES ONLY, erased at build: the read model's own shapes are the frame's, so the two cannot drift. No design component
// names this module; they take these types from here (`import-boundary.test.ts` holds that).
import type { CourtMatch, CourtState, Side } from "@/server/tv/court-view";

export type { CourtMatch, Side };

/** The screens a court can draw: the read model's own states, listed at run time so a sweep can walk them. */
export const TV_STATES = ["live", "upnext", "standings", "unavailable"] as const satisfies readonly CourtState[];
export type TvState = (typeof TV_STATES)[number];
// A guard, not a comment: a state added to the read model that this list lacks is a TYPE error here, not a blank screen.
const allStatesListed: [Exclude<CourtState, TvState>] extends [never] ? true : never = true;
void allStatesListed;

/** How the feed to this screen is doing: `live` is a push or a fresh poll, `stale` a feed that missed its beat, `offline` one
 *  that has been gone past the threshold (the overlay's own three, `overlay-health`). */
export type TvHealth = "live" | "stale" | "offline";

/** The words a design draws, in the viewer's language: BUILT BY THE CALLER from its dictionary, never typed in a design. The
 *  list is data so a sweep can prove every label is drawn somewhere (a dead word is a string nobody needs to translate) and so the
 *  caller builds exactly this set. */
export const TV_LABEL_KEYS = [
  "brand", // the product's name, the watermark
  "live", // the chip on a match in play
  "upNext", // the heading of the between-matches screen
  "next", // a wall cell's idle court that has a next match
  "free", // a court with nothing left to play
  "versus", // between two sides: "v"
  "standingsTitle", // the day-over screen
  "standingsBody",
  "unavailableTitle", // a link that opens nothing. The caller chooses the wording ("link replaced" or "not available")
  "unavailableBody",
  "levelWon", // the pill's sets (or games) won
  "levelMid", // the pill's tennis games in the set
  "advantage", // a game point called advantage: the reader's word
  "servingAria", // the serving dot's name
  "presentedBy", // the sponsor lockup's lead-in
  "scoreThisMatch", // the QR rail's heading
  "scoreThisMatchHint", // and its caption
  "qrAlt", // the QR's accessible name
  "reconnecting", // the stage's marker for a stale feed
  "offline", // and for a feed that has gone
] as const;
export type TvLabels = Record<(typeof TV_LABEL_KEYS)[number], string>;

/** The sponsor lockup of the bottom strip: the competition's presenting sponsor. The org's brand colour has this one slot (spec
 *  §5.2), as a swatch when there is no logo. */
export interface TvSponsor {
  name: string;
  logoUrl: string | null;
  colour: string | null;
}

export interface TvFrame {
  sportKey: string;
  /** The screen to draw. */
  state: TvState;
  /** The court's name, for the context line and a wall cell's head; empty on an unavailable screen. */
  courtName: string;
  /** What is on the court (live), or next (up next); null for the screens that have none. Names are already masked. */
  match: CourtMatch | null;
  /** From the viewer's `prefers-reduced-motion`, resolved by the CALLER (the route's client shell reads the media query and passes it
   *  to `buildTvFrame`; the core never reads it itself): a design animates only while this is false. */
  reducedMotion: boolean;
  /** The scoring QR (the ONLY QR on any TV screen): the URL to encode, or null while the screen shows none. */
  qr: { scoring: string | null };
  health: TvHealth;
  sponsor?: TvSponsor;
  labels: TvLabels;
}

export interface TvDesign {
  /** The full-screen court board, drawn at 16:9 in its container. */
  Board: (p: { frame: TvFrame }) => ReactElement;
  /** One cell of the court wall: the same court made small. It NEVER carries a QR. */
  WallCell: (p: { frame: TvFrame }) => ReactElement;
}
