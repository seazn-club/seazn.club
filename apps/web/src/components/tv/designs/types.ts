// The hall TV seam (hall TV court screens, Task 4; spec §3, §5): the core decides everything (transport, which screen, the
// health of the feed) and hands a design ONE `TvFrame`; a design only draws it. A design imports nothing the frame does not
// carry (`__tests__/import-boundary.test.ts` and the ESLint block for this folder): one that needs more asks the core for a FRAME
// field, never for an import. The overlay's seam (`components/overlay/designs/types.ts`), for a full-screen board.
//
// NOT a `"use client"` module: the admin gallery and the server route read a design's table, which is plain data.
import type { ReactElement } from "react";
// TYPES ONLY, erased at build: the read model's own shapes are the frame's, so the two cannot drift. No design component
// names this module; they take these types from here (`import-boundary.test.ts` holds that).
import type { CourtMatch, CourtSponsor, CourtState, Side } from "@/server/tv/court-view";
import type { StandingLine, TvStandings } from "@/server/tv/standings";

export type { CourtMatch, Side, StandingLine, TvStandings };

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
  "nextAt", // a TEMPLATE, the same cell when the match has a planned time: "Next, {time}"
  "upNextAt", // a TEMPLATE, the up-next screen's note: "Scheduled for {time}"
  "free", // a court with nothing left to play
  "versus", // between two sides: "v"
  "standingsTitle", // the day-over screen
  "standingsBody",
  "standingsName", // the day-over table's column heads (its caller's words, never typed in a design)
  "standingsPlayed",
  "standingsPoints",
  "standingsPool", // a TEMPLATE, a group's name beside its division: "Group {key}"
  "unavailableTitle", // a link that opens nothing. The caller chooses the wording ("link replaced" or "not available")
  "unavailableBody",
  "levelWon", // the pill's sets (or games) won
  "levelMid", // the pill's tennis games in the set
  "historyGame", // a TEMPLATE, the set-history pill's entry: "Game {n}" (the badminton pill lists each game)
  "historyInPlay", // the pill's entry for the game being played: "in play"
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
// The labels marked TEMPLATE hold a `{name}` the design fills in (`interpolate`, the product's own `{var}` syntax): `{n}` the game's number,
// `{time}` the clock time the frame carries (`TvFrame.nextAt`), `{key}` a pool's key. The caller's dictionary owns the words around it.

/** The sponsor lockup of the bottom strip: the competition's presenting sponsor. The org's brand colour has this one slot (spec
 *  §5.2), as a swatch when there is no logo. It IS the read model's (`CourtView.sponsor`, `server/tv/sponsor.ts` says who it is and what
 *  each field was checked for), so the producer and the frame cannot drift. */
export type TvSponsor = CourtSponsor;

/** The sport's own match clock as the board draws it, already worded: a running (or stopped) reading with its period beside it, or
 *  a single word for a break or a shoot-out (`period` null). The stream overlay's rules and words decide both. */
export type TvMatchClock = { reading: string; period: string | null };

export interface TvFrame {
  sportKey: string;
  /** The screen to draw. */
  state: TvState;
  /** The court's name, for the context line and a wall cell's head; empty on an unavailable screen. */
  courtName: string;
  /** What is on the court (live), or next (up next); null for the screens that have none. Names are already masked. */
  match: CourtMatch | null;
  /** A live match's own clock (football, hockey, ice hockey), or null: every other sport and screen. The time since the start is
   *  `match.elapsed`; a frame never has both. */
  matchClock: TvMatchClock | null;
  /** The clock time the match up next is planned for, already written for the viewer (`buildTvFrame`: the venue's zone, the viewer's
   *  locale, 24-hour by that locale's own default): "14:50". Null unless this is an up-next screen with a match and a time the read
   *  model gave; a design draws it in the caller's `upNextAt` / `nextAt` words and never works out a time of its own. */
  nextAt: string | null;
  /** The compact table of the day-over screen (rank, name, played, points: each cell as the public table prints it), or null: a
   *  court with no table-stage match keeps the screen's message. Never carried on another screen. */
  standings: TvStandings | null;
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
