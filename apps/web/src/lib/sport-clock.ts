// Which sports a screen may count time since the start for: one rule for the stream overlay and the hall TV. No "use client"
// here, so a server read model and a browser hook import the same values (a constant a server module imports from a client
// file is a client reference, not the set).
import { isChessSport } from "@/lib/chess-individual-only-rule";

/** The sports whose scorebug carries a match clock of its own: the engine modules that declare a `<sport>.clock` event
 *  (`components/overlay/__tests__/use-match-elapsed.test.ts` holds this list to the engine's). They NEVER get the timer, not
 *  even before their clock is started, when no clock shows yet: a timer that vanishes at kick-off is worse than no timer. */
export const CLOCK_SPORT_KEYS: ReadonlySet<string> = new Set(["football", "hockey", "icehockey"]);

/** Which way a sport's match clock reads: ice hockey counts the time left in the period down, the others count up. The stream
 *  overlay's design and the hall TV court board both ask here. */
export const clockDirectionOf = (sportKey: string): "up" | "down" => (sportKey === "icehockey" ? "down" : "up");

/** The hall TV's question. No for a clock sport, and no for chess: an elapsed 41:01 reads as a chess clock (overlay R41,
 *  `components/overlay/designs/other/chess/header.tsx`). */
export const countsTimeSinceStart = (sportKey: string): boolean => !CLOCK_SPORT_KEYS.has(sportKey) && !isChessSport(sportKey);
