"use client";

// Puts the match clock right: four steps, the time they come to, and one Done. Nothing is sent before Done, and then it is one entry with their sum. The
// time in it goes on running, and it is never one that the pad would not take: `floor` is where the last entry is by now, on any device.
import { useState, type ReactNode } from "react";
import { CLOCK_NUDGE_FINE_SECONDS, CLOCK_NUDGE_SECONDS } from "../clock";
import type { TFn } from "../context-strip";
import { faceFontSize } from "./fit-clock-board";
import type { PhoneClockControls, PhoneClockFace } from "./types";

const STEPS = [
  { seconds: -CLOCK_NUDGE_SECONDS, label: "scorepad.clock.minute.off" },
  { seconds: -CLOCK_NUDGE_FINE_SECONDS, label: "scorepad.clock.second.off" },
  { seconds: CLOCK_NUDGE_FINE_SECONDS, label: "scorepad.clock.second.on" },
  { seconds: CLOCK_NUDGE_SECONDS, label: "scorepad.clock.minute.on" },
] as const;
const DIGITS = 58;

/** The seconds on the face, as it is drawn: counting down it stands still at 0:00. */
const faceSeconds = (played: number, countsDownFrom: number | undefined) => (countsDownFrom === undefined ? played : Math.max(0, countsDownFrom - played));

/** The seconds played after the FACE has gone so far. Counting down it goes the other way, stands still at 0:00 however long is played on, and is never
 *  over a whole period. A step that cannot move the face gives `elapsed` back. */
export function stepPlayed(elapsed: number, faceDelta: number, countsDownFrom: number | undefined): number {
  if (countsDownFrom === undefined) return elapsed + faceDelta;
  const face = faceSeconds(elapsed, countsDownFrom);
  const next = Math.min(countsDownFrom, Math.max(0, face + faceDelta));
  return next === face ? elapsed : countsDownFrom - next;
}

export function ClockSheet({ face, clock, onClose, t }: { face: PhoneClockFace; clock: PhoneClockControls; onClose: () => void; t: TFn }): ReactNode {
  const [sum, setSum] = useState(0);
  const { elapsed, floor } = clock.read();
  // The time on the face is the one a step starts from: another scorer can have recorded something later since the last step.
  const played = Math.max(floor, elapsed + sum);
  const text = face.face(played);
  const after = (step: number) => stepPlayed(played, step, face.countsDownFrom);
  const tooFar = (step: number) => after(step) < played && after(step) < floor;
  const isOff = (step: number) => tooFar(step) || after(step) === played;
  const onFace = (time: number) => faceSeconds(time, face.countsDownFrom);
  /** Back at the time the board shows is no correction. Played on past 0:00 the way back ends at 0:00, and not at the seconds it began with. */
  const correct = (time: number) => setSum(onFace(time) === onFace(Math.max(floor, elapsed)) ? 0 : time - elapsed);
  return (
    <div data-role="phone-clock-sheet">
      <div className="flex flex-col gap-2 px-3.5 pb-2.5">
        <div className="text-center [container-type:inline-size]">
          <p data-role="phone-clock-corrected" className="whitespace-nowrap font-phone font-bold tabular-nums text-phone-led" style={{ fontSize: faceFontSize(text, DIGITS), lineHeight: `${DIGITS}px` }}>
            {text}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {STEPS.map(({ seconds, label }) => (
            <button key={seconds} type="button" data-step={seconds} data-blocked={isOff(seconds) || undefined} disabled={isOff(seconds)} title={t(`${label}.hint`)} onClick={() => correct(after(seconds))} className="phone-option tabular-nums transition-colors">
              {t(label)}
            </button>
          ))}
        </div>
        {/* Its two lines are always there, so the steps never move under the thumb. */}
        <p aria-live="polite" className="min-h-10 break-words text-center text-[15px] leading-5 text-phone-ink-2">
          {STEPS.some(({ seconds }) => tooFar(seconds)) && face.atFloor(floor)}
        </p>
      </div>
      <div className="sticky bottom-0 z-10 flex gap-2 border-t border-phone-rule bg-phone-raised px-3.5 py-2.5">
        <button type="button" data-role="phone-clock-cancel" onClick={onClose} className="phone-option phone-quiet min-w-0 flex-1 break-words transition-colors">
          {t("pad.sheet.cancel")}
        </button>
        <button
          type="button"
          data-role="phone-clock-done"
          onClick={() => {
            if (sum !== 0 && played !== elapsed) clock.onCorrect(played - elapsed);
            onClose();
          }}
          className="phone-option phone-chosen min-w-0 flex-1 break-words transition-colors"
        >
          {t("pad.phone.clock.done")}
        </button>
      </div>
    </div>
  );
}
