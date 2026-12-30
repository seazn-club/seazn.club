"use client";

// What stands in the pad's place on the organiser's fixture page while the phone pad is closed: the page's own score, and the one
// button that opens the pad. The score wears the board the pad opens on. It is the page's text, drawn as it is given.
import { Fragment, type ReactNode, type Ref } from "react";
import { headlineRuns } from "@/lib/score-headline";
import { sportThemeAttr, sportThemeStyle } from "../sport-theme";

export interface PhonePadDoorProps {
  /** Whose board colours to wear. */
  sportKey: string;
  /** `null`: nothing has been scored. */
  score: string | null;
  label: string;
  onOpen: () => void;
  /** The way back in for the focus, when the pad closes. */
  buttonRef: Ref<HTMLButtonElement>;
}

export function PhonePadDoor({ sportKey, score, label, onOpen, buttonRef }: PhonePadDoorProps): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-3" style={sportThemeStyle(sportKey)} data-sport-theme={sportThemeAttr(sportKey)}>
      {score !== null && (
        <p data-role="phone-pad-score" className="pad-board pad-led rounded-xl px-3 py-4 text-center text-[clamp(1.5rem,8.5vw,2.5rem)] font-bold leading-tight tabular-nums">
          {/* One line for each part of the score. A part too long for a line breaks between the two sides, or between two sets. */}
          {headlineRuns(score).map((runs, index) => (
            <span key={index} className="block">
              {runs.map((run, at) => (
                <Fragment key={at}>
                  <span className="inline-block whitespace-nowrap">{run}</span>{" "}
                </Fragment>
              ))}
            </span>
          ))}
        </p>
      )}
      <button ref={buttonRef} type="button" data-testid="phone-pad-open" onClick={onOpen} className="btn btn-primary min-h-14 w-full text-lg">
        {label}
      </button>
    </div>
  );
}
