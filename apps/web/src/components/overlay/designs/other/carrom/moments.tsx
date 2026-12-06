// Per-sport overlay group 3 H6 - the carrom SLABS: what each moment the carrom rules (`lib/overlay-moments.ts`, H5) and the outcome producers raise is drawn as.
//
//   BOARD n    : the lime word, the board's winner (R44: initial + surname for a singles side, each partner of a pair, a team in full) - or, where the queen counted and the
//                wire names who covered it (`RecentPayload.person`, consent-resolved, C6), THAT person by initial + surname (K6: in doubles it is the partner) - the queen
//                mark, and `+points` the engine banked;
//   FOUL / COINS DUE : the orange word (the caution tone), the offender, the signed delta;
//   GAME n WON : the word, the game's winner and the GAMES tally after it ("1 – 0", never the game's points); a drawn game (`tieBoard: "draw"`) is "GAME n" over DRAW;
//   MATCH WON  : the big lime slab, the winner and the games tally, the winner's figure first;
//   DRAW       : the big orange slab, the games tally home first, NO name (nobody won).
//
// The moment's `line` and `value` are the rule's, composed with the dictionary and the shared names helper; this file draws them as they came. A kind this design has no
// layout for draws its headline alone (`slab.tsx`).
import { carromBoardKey, type OverlayMoment } from "@/lib/overlay-moments";
import { drawnName } from "../../shared/names";
import type { OverlayFrame } from "../../types";
import { baseKindOf, outcomeSlabOf, type OtherSlab } from "../slab";

/** The games tally as the box states it: each side's `big` (the engine's `perSide` line, the games WON), `first` side first. */
const tallyOf = (frame: OverlayFrame, first: 0 | 1): string => {
  const [a, b] = frame.model.sides;
  const sides = [a, b] as const;
  return `${sides[first].big} – ${sides[first === 0 ? 1 : 0].big}`;
};

/** The person the wire names as covering the queen on the board this moment is: the recent event whose (game, board) is the moment's position key. */
function queenCovererOf(frame: OverlayFrame, moment: OverlayMoment): string | null {
  const event = frame.live.recent?.find((e) => {
    const b = e.derived?.carromBoard;
    return b !== undefined && carromBoardKey(b.game, b.board) === moment.seq;
  });
  const name = drawnName(event?.payload.person);
  return name === "" ? null : name;
}

export function carromSlabOf(frame: OverlayFrame, moment: OverlayMoment): OtherSlab {
  const outcome = outcomeSlabOf(frame, moment, tallyOf);
  if (outcome !== null) return outcome;
  const base = baseKindOf(moment);
  switch (base) {
    case "board": {
      const queen = moment.queen === true;
      return { word: moment.headline, colour: "lime", text: (queen ? queenCovererOf(frame, moment) : null) ?? moment.line ?? null, value: moment.value ?? null, queen, big: false };
    }
    case "adjust":
      return { word: moment.headline, colour: "orange", text: moment.line ?? null, value: moment.value ?? null, queen: false, big: false };
    case "gameWon":
      // A won game is lime (the rule's `led` tone); a drawn one (`tieBoard: "draw"`) is the caution tone, orange.
      return { word: moment.headline, colour: moment.tone === "caution" ? "orange" : "lime", text: moment.line ?? null, value: moment.value ?? null, queen: false, big: false };
    default:
      return { word: moment.headline, colour: "lime", text: null, value: null, queen: false, big: false };
  }
}
