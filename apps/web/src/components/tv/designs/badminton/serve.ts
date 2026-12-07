// WHERE the serving dot rests on a badminton court (hall TV Task 5). The frame names a SIDE (`match.serving`: 0 home, 1 away; null when
// the data names none, and then no dot is drawn at all); the court it serves from is a rule of the game, read here from the score.
//
// BWF Laws 10.1 (singles) and 11.1 (doubles), engine row BD-CT-1: the server serves from the RIGHT service court when ITS OWN score in
// the game is even (0 included), from the LEFT when it is odd. The engine declares the same parity as `badmintonPadRules.serviceCourt`
// (what the scorer's pad shows); it is not imported here because `@seazn/engine/pad` carries every sport's kernel (~375 kB) onto a TV page
// for one line of parity, and `__tests__/badminton-design.test.tsx` holds this to the engine's declaration over every score of a game.
//
// "Right" is the server's right hand, facing the net. The board draws the home side in the left half, facing right, so its right hand is
// DOWN the page; the away side stands in the right half facing left, so its right hand is UP. The two courts a side can serve from are the
// `upper` and `lower` ones; the sheet (`badminton.css`) rests the dot inside the named one.
import type { CourtMatch } from "../types";

/** Where the dot rests in the serving half: a service court, or `mid` (the centre line between the two) when the court is not known. */
export type ServiceSpot = "upper" | "lower" | "mid";

/** The side's score in the open game as a whole number, or null: the figure is the engine's own string, and anything that is not a count of
 *  points (empty, negative, fractional, not a number) is a score no game holds. */
function pointsOf(figure: string | undefined): number | null {
  return figure !== undefined && /^\d+$/.test(figure) ? Number(figure) : null;
}

/** The spot of the serving side's dot, or undefined when no side serves. NEVER guessed: with no open game (between games, nothing played
 *  yet) or a score that is not a count, the side is still known and the court is not, so the dot rests on the centre line. */
export function serviceSpotOf(match: CourtMatch | null): ServiceSpot | undefined {
  if (match === null || match.serving === null) return undefined;
  const points = pointsOf(match.levels?.live?.sides[match.serving]);
  if (points === null) return "mid";
  const right = points % 2 === 0;
  // The right-hand court is the lower one for the home side (it faces right, so its right hand is down the page), the upper for the away.
  const rightIsLower = match.serving === 0;
  return right === rightIsLower ? "lower" : "upper";
}
