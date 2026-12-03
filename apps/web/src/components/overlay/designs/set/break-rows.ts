// Groups 1-2 G5b — the FACTS of a set design's BREAK CARD (tennis, badminton, table tennis, volleyball; mock g2 option A `.bcard`): the
// caption over the two sides, the figure between their names and the cells under them. PURE: a function of the frame and the card.
//
//   END OF SET 1            ·  NADIRA OKONKWO  0 – 1  ELIN MARSH   ·  [SET 1  4 – 6] [TO PLAY  SET 2]
//   CHANGE OF ENDS, SET 2   ·                  3 – 2               ·  [SET 1  4 – 6] [SET 2, LIVE  3 – 2] [SERVING  MARSH]
//   INTERVAL, GAME 2        ·                  11 – 8              ·  [GAME 1  17 – 21] [GAME 2, LIVE  11 – 8]
//   TIMEOUT, SET 2          ·                  8 – 6               ·  [SET 1  25 – 21] [SET 2, LIVE  8 – 6]
//
// WHERE EACH FACT COMES FROM — the engine's own, folded and projected; this file counts nothing the wire does not hold, and it
// names no break kind beyond the five the engine declares for these sports (`SET_BREAK_CARDS`, held to `naturalBreaks` by
// `break-mapping.test.ts`):
//   - the break KIND is the card's own payload (`OverlayMoment.breakCard.kind`): never read from `intermission`, `periodPlan` or the
//     window, which move on while the card is held. A set sport's `closedPhase` / `nextPhase` are both `live`, so they name nothing here;
//   - the SET (or game) number is the set table's, `summary.detail.sets` read by `setBreakdown` — a ROW field no loader fallback
//     touches, so a card kept across a fold fallback keeps its words. The set that just CLOSED is the last closed entry; the set in play
//     is the entry the engine marks `closed: false`, else the next one;
//   - the sets won are `scoreLevels(summary).won` (each side's own `perSide` line — a forfeit's credited sets read as the engine
//     credits them); tennis's games in the set are its `mid`; a set sport's points in the open set are its `live`;
//   - the server at a change of ends is `serveOf` (the SIDE only, R36: a doubles pair names no partner). It is a fold-sourced fact for the
//     set-based sports, so on a fold fallback the cell is OMITTED rather than drawn wrong (the accepted G4b degradation, the same one);
//   - the side that CALLED a timeout is the opening event's own `by` (`payload.side` of the recent window's timeout row, `server/overlay/
//     recent.ts`), found by the moment's seq like every window-sourced fact. A window that no longer holds the event, or a technical
//     timeout (no side's call), names nobody: the sentence is OMITTED, never a guessed side.
//
// The card names its own words from dictionary keys that are LITERALS (the gate scans for them; a template would excuse a prefix).
import type { OverlayMoment } from "@/lib/overlay-moments";
import { serveOf } from "@/lib/overlay-serve";
import { GAME_UNIT_SPORTS, setBreakdown } from "@/lib/public-site";
import { scoreLevels } from "@/lib/score/levels";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";
import type { StatCell } from "../clock-goal/break-rows";
import { eventOfMoment } from "../clock-goal/moments";

/** The card's facts as its payload carries them (`OverlayMoment.breakCard`). */
export interface SetCardFacts {
  kind: string;
}

/** The called-by sentence split around the side's name (R23: the name is a fitted text, the words around it are the dictionary's). */
export interface SetCardBy {
  /** The words before the name (empty where the locale puts the name first). */
  before: string;
  /** The calling side, as `sideName` draws it (R37: a team in full, a person initial + surname, a pair each partner). */
  name: string;
  /** The words after the name (empty where the locale ends on it). */
  after: string;
}

export interface SetCardView {
  /** The caption over the sides: the break's own name and the set or game it is in. */
  title: string;
  /** A timeout's calling side, or absent: only a timeout card whose window still holds its event names one. */
  by?: SetCardBy;
  /** The figure between the two names, home then away (the sets or games won; the games in the set; the live points). */
  score: [string, string];
  cells: StatCell[];
}

const pair = (home: number, away: number): string => `${home} – ${away}`;

/** Where the called-by sentence's `{side}` sits in a locale's word order: the sentence is translated with this in the slot, then cut at it
 *  (a private-use character no dictionary word holds), so a locale that puts the side first or last needs no code. */
const SIDE_SLOT = "\uE000";

/** The timeout's calling side from the window event the card's moment names, or undefined (no moment, no event, no side). */
function calledBy(frame: OverlayFrame, moment: OverlayMoment | undefined): SetCardBy | undefined {
  if (moment === undefined) return undefined;
  const side = eventOfMoment(frame, moment)?.payload.side;
  if (side === undefined) return undefined;
  const [before = "", after = ""] = frame.msg("overlay.break.timeoutBy", { side: SIDE_SLOT }).split(SIDE_SLOT);
  return { before: before.trim(), name: sideName(frame.model.sides[side]), after: after.trim() };
}

/** The unit's label key: a set sport's sets or a game sport's games (`GAME_UNIT_SPORTS`, the engine-facing list the box uses too). */
const unitKey = (sportKey: string): "overlay.header.game" | "overlay.header.set" => (GAME_UNIT_SPORTS.has(sportKey) ? "overlay.header.game" : "overlay.header.set");

/**
 * The card for `card` over `frame`, or null when the frame holds no set table at all (a wire with no summary): the caller then draws the
 * break's own headline word (`overlay.break.<kind>`, the producer's) with the model's own figures, never an invented set number.
 */
export function setCardOf(frame: OverlayFrame, card: SetCardFacts, moment?: OverlayMoment): SetCardView | null {
  const { live, msg, sportKey, model } = frame;
  const table = setBreakdown(live.summary, sportKey);
  const levels = scoreLevels(live.summary);
  // A summary whose set table or per-side tally the readers cannot parse is one this card does not understand: the caller draws the break's own
  // headline word and the model's figures (an assumption held as a guard, `cards.test.tsx`'s "no set table" row), never an invented number.
  if (table === null || levels === null) return null;
  const finished = table.sets.filter((s) => s.closed);
  const open = table.sets.find((s) => !s.closed);
  // The set in play, or the one about to begin: the next number after the closed ones.
  const inPlay = finished.length + 1;
  const cells: StatCell[] = finished.map((s, i) => ({ id: `set:${i + 1}`, label: msg(unitKey(sportKey), { n: i + 1 }), value: pair(s.home, s.away) }));
  const sets = levels.won;
  const openPair: [number, number] | null = open === undefined ? null : [open.home, open.away];
  // The set (or game) in play is named by the title over the sides ("TIMEOUT, SET 2"), so its cell needs only the one word: it stays short
  // enough for the four-column row a best-of-seven table tennis card takes (`cards-fit.test.tsx`).
  const liveCell = (id: string, figure: [number, number]): StatCell => ({ id, label: msg("overlay.box.live"), value: pair(figure[0], figure[1]) });

  switch (card.kind) {
    case "set_end":
    case "game_end": {
      if (finished.length === 0) return null;
      cells.push({ id: "toPlay", label: msg("overlay.box.toPlay"), value: msg(unitKey(sportKey), { n: inPlay }) });
      const title = card.kind === "set_end" ? msg("overlay.break.endOfSetN", { n: finished.length }) : msg("overlay.break.endOfGameN", { n: finished.length });
      return { title, score: [String(sets[0]), String(sets[1])], cells };
    }
    case "changeover": {
      // Tennis only (the engine declares it for no other sport): the games in the set in play, then who serves next.
      const games = levels.mid ?? openPair ?? [0, 0];
      cells.push(liveCell("live", [games[0], games[1]]));
      const serve = serveOf(live);
      if (serve !== null) cells.push({ id: "serving", label: msg("overlay.box.serving"), value: sideName(model.sides[serve.side === "home" ? 0 : 1]) });
      return { title: msg("overlay.break.changeoverN", { n: inPlay }), score: [String(games[0]), String(games[1])], cells };
    }
    case "interval":
    case "timeout": {
      // The points of the set in play: nothing is in play before its first point, so the figure reads 0 – 0 rather than vanishing.
      const points = openPair ?? [0, 0];
      cells.push(liveCell("live", [points[0], points[1]]));
      const title =
        card.kind === "interval" ? msg("overlay.break.intervalN", { n: inPlay }) : GAME_UNIT_SPORTS.has(sportKey) ? msg("overlay.break.timeoutGameN", { n: inPlay }) : msg("overlay.break.timeoutSetN", { n: inPlay });
      const by = card.kind === "timeout" ? calledBy(frame, moment) : undefined;
      return { title, score: [String(points[0]), String(points[1])], cells, ...(by === undefined ? {} : { by }) };
    }
    default:
      return null;
  }
}
