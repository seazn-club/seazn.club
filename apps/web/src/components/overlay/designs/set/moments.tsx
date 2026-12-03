// Groups 1-2 G5a — the set design's MOMENT SLABS (tennis, badminton, table tennis, volleyball; mock g2 option A): a coloured word block
// (ACE, SET 2, GAME 2, BREAK POINT, MATCH WON), the SIDE's name and the set's score. Driven by the moment rules in
// `lib/overlay-moments.ts` (`ace`, `setWon`, `pointState`) and `matchWonMoment` (G3): the design reads the moment the queue put on air
// and DRAWS it; it decides nothing about what airs. Every word is the rule's own `headline` (R62: from the dictionary, in the org's
// language) — this file holds no literal.
//
//   - ACE: the lime word and the SERVER'S SIDE (`payload.side`: the side that won the point), named by `sideName` (R37: initial + surname
//     for a person, each partner for a pair, a masked name whole, a team in full). A doubles ace names the SIDE and never a partner (R36),
//     so the recorded `person` is never read;
//   - SET n / GAME n: the lime word, the winning side and the set's final score (`derived.setWon`, the engine's own), home first, as the
//     box's columns read. An event the recent window no longer holds draws the producer's own line (`{short} {home}–{away}`, the 8-code-point
//     labels G2b built), fitted — the moment still airs, less the side's full name;
//   - BREAK / SET / GAME / MATCH POINT: the orange word alone (the rule's `point.<kind>`; the unit word is the rule's, `GAME_UNIT_SPORTS`);
//   - MATCH WON (`graphic "matchWon"`, `outcomeMoments`): the big lime slab, the winner, and the match's SETS TALLY, the winner's figure first
//     ("3-1": one rule for all four sports, never a per-set list, which a long locale's MATCH WON word would squeeze the name out of). A CARD
//     FACE (Batch B): it reads the moment and the frame's ROW fields only (`summary`, `outcome`), never a fold- or window-sourced field, so it
//     keeps its face across a fold fallback.
//
// Hookless: the queue's phase arrives as `frame.phase`, reduced motion as `frame.reducedMotion` (one class on the root).
import type { CSSProperties, ReactNode } from "react";
import { scoreLevels } from "@/lib/score/levels";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import { eventOfMoment } from "../clock-goal/moments";
import { Fit } from "../cricket/fit";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";

/** The slab's colour family; both are defined in `set.css`. */
export type SetSlabColour = "lime" | "orange";

/** The moment's kind without the second beat's `.bis`. */
const baseKind = (moment: OverlayMoment): string => moment.kind.replace(/\.bis$/, "");

/** BREAK / SET / GAME / MATCH POINT draw orange and alone; every other slab is lime. */
export function slabColour(moment: OverlayMoment): SetSlabColour {
  return baseKind(moment).startsWith("point.") ? "orange" : "lime";
}

/** What the slab draws, resolved. Exported for the tests, which read these facts without parsing markup. */
export interface SetSlab {
  word: string;
  colour: SetSlabColour;
  /** The side named under the word (R37), or the producer's own line when the window no longer holds the event; null for none. */
  text: string | null;
  /** The set's score at the right end, or null. */
  score: string | null;
  /** True when the producer's own `line` stood in for the side's name (the event left the recent window). */
  fallback: boolean;
}

export function slabOf(frame: OverlayFrame, moment: OverlayMoment): SetSlab {
  const base = baseKind(moment);
  const colour = slabColour(moment);
  const event = eventOfMoment(frame, moment);
  if (colour === "orange") return { word: moment.headline, colour, text: null, score: null, fallback: false };
  if (base === "ace") {
    const side = event?.payload.side;
    return { word: moment.headline, colour, text: side === undefined ? null : sideName(frame.model.sides[side]), score: null, fallback: false };
  }
  if (base === "setWon") {
    const won = event?.derived?.setWon;
    if (won === undefined) return { word: moment.headline, colour, text: moment.line ?? null, score: null, fallback: true };
    return { word: moment.headline, colour, text: sideName(frame.model.sides[won.winner]), score: `${won.home}–${won.away}`, fallback: false };
  }
  // A kind this design has NO LAYOUT for (a slab another rule raised): the word alone. The producer's own `line` is never drawn here - a
  // line is the rule's free text (an ace's is the SCORER'S NAME, R36/R37), and only a layout above has validated what it may carry. A rule
  // that wants its line on this design adds a case above, with the side's name through `sideName`.
  return { word: moment.headline, colour, text: null, score: null, fallback: true };
}

/** The side the model names the winner, or null: ONLY once the match is decided (`model.led` is the SERVING side while it is not, so a
 *  MATCH WON read before the status says so must not name the server as the winner - never a winner on a guess). */
function winnerOf(frame: OverlayFrame): 0 | 1 | null {
  if (!frame.model.decided) return null;
  const i = frame.model.sides.findIndex((s) => s.led);
  return i === 0 || i === 1 ? i : null;
}

/** The match's score as MATCH WON draws it: the sets TALLY (`scoreLevels`' `won`, the engine's own `perSide` lines), the winner's figure
 *  first ("3\u20131" whoever the home side is) - home first when no winner is known to put first. The same line for every set sport (a
 *  volleyball match and a five-set tennis match alike). Row fields only. Null when the summary holds no tally. */
export function matchScoreOf(frame: OverlayFrame): string | null {
  const levels = scoreLevels(frame.live.summary);
  if (levels === null) return null;
  const [first, second] = winnerOf(frame) === 1 ? [1, 0] : [0, 1];
  return `${levels.won[first]}\u2013${levels.won[second]}`;
}

export function SetMoment({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase } = frame;
  const moment = onAir?.kind === "moment" ? onAir.moment : null;
  return (
    <div
      data-testid="ovl-moment-slot"
      className="ovl-moment-slot st-moment-slot"
      style={{ "--ovl-slab-fold": `${OVERLAY_MOMENT_FOLD_MS}ms` } as CSSProperties}
    >
      {moment === null ? null : moment.graphic === "matchWon" ? <MatchWonView frame={frame} moment={moment} /> : <SlabView frame={frame} moment={moment} phase={phase} />}
    </div>
  );
}

function SlabView({ frame, moment, phase }: { frame: OverlayFrame; moment: OverlayMoment; phase: OverlayFrame["phase"] }): ReactNode {
  const slab = slabOf(frame, moment);
  return (
    <div
      data-testid="overlay-moment"
      data-kind={moment.kind}
      data-tone={moment.tone}
      data-phase={phase}
      data-seq={moment.seq}
      className={`st-slab st-slab--${slab.colour} st-slab--${phase}${slab.text === null ? " st-slab--solo" : ""}`}
    >
      <b data-testid="overlay-moment-word" className="st-slab-word">
        {slab.word}
      </b>
      {slab.text !== null ? (
        <Fit className="st-slab-text" testId="overlay-moment-side">
          {slab.text}
        </Fit>
      ) : null}
      {slab.score !== null ? (
        <em data-testid="overlay-moment-score" className="st-slab-score">
          {slab.score}
        </em>
      ) : null}
    </div>
  );
}

function MatchWonView({ frame, moment }: { frame: OverlayFrame; moment: OverlayMoment }): ReactNode {
  const { model, phase } = frame;
  const winner = winnerOf(frame);
  const score = matchScoreOf(frame);
  return (
    <div
      data-testid="overlay-moment"
      data-kind={moment.kind}
      data-tone={moment.tone}
      data-phase={phase}
      data-seq={moment.seq}
      className={`st-slab st-slab--lime st-slab--big st-slab--${phase}`}
    >
      <b data-testid="overlay-moment-word" className="st-slab-word">
        {moment.headline}
      </b>
      {winner !== null ? (
        <Fit className="st-slab-text" testId="overlay-moment-side">
          {sideName(model.sides[winner])}
        </Fit>
      ) : null}
      {score !== null ? (
        <em data-testid="overlay-moment-score" className="st-slab-score">
          {score}
        </em>
      ) : null}
    </div>
  );
}
