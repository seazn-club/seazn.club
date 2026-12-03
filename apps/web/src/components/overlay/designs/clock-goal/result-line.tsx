// Groups 1-2 G4b review (owner call 4, 2026-12-03) — the CREDITED-RESULT line of the clock-and-goal bug (football, hockey, ice hockey): a
// match decided by a forfeit, a withdrawal, a retirement, a disqualification or a double walkover says SO, in the words the rest of the
// product uses (`forfeitTag`'s sentences, `lib/forfeit-tag.ts`: "{loser} withdrew — walkover" is not "{loser} didn't turn up — walkover").
// The legacy bug drew that sentence in its footer (`model.result`); the clock-and-goal bug has no footer and MATCH WON is win-only (a
// forfeit, an award and a departed side never raise it, G3), so without this line a walkover and a withdrawal both read a bare "Forfeited".
//
// The words are the MODEL's, not a second authority: `model.result` is `forfeitWords`' sentence over the page's forfeit copy (the entrants
// and their departed statuses are the model's inputs, which the frame does not carry), exactly what the legacy footer printed. What this
// file adds is the QUESTION "is this a credited result?" — the same reader the model asks (`forfeitTag`, no ledger: an abandon is a status
// word, not a credited result) — so a played match's "X won" never draws here. Pure: a function of the frame.
import type { ReactNode } from "react";
import { forfeitTag, NO_LEDGER, type ForfeitTag } from "@/lib/forfeit-tag";
import { Fit } from "../cricket/fit";
import type { OverlayFrame } from "../types";

/** The forfeit tag of a DECIDED match's outcome, or null when it was played (or is not decided). */
export function creditedTagOf(frame: Pick<OverlayFrame, "live" | "model">): ForfeitTag | null {
  return frame.model.decided ? forfeitTag(frame.live.outcome, NO_LEDGER) : null;
}

/** The line under the bug: the credited result's sentence. Draws nothing for a played match. */
export function ClockGoalResultLine({ frame }: { frame: OverlayFrame }): ReactNode {
  const tag = creditedTagOf(frame);
  const sentence = frame.model.result;
  if (tag === null || sentence === undefined || sentence === null || sentence === "") return null;
  return (
    <div data-testid="ovl-forfeit-line" data-kind={tag.kind} className="cg-fo">
      <Fit className="cg-fo-text" testId="ovl-forfeit-sentence">
        {sentence}
      </Fit>
    </div>
  );
}
