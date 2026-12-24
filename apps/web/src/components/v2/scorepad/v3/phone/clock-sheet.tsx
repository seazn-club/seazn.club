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

export function ClockSheet({ face, clock, onClose, t }: { face: PhoneClockFace; clock: PhoneClockControls; onClose: () => void; t: TFn }): ReactNode {
  const [sum, setSum] = useState(0);
  const { elapsed, floor } = clock.read();
  const text = face.face(Math.max(floor, elapsed + sum));
  const tooFar = (step: number) => step < 0 && elapsed + sum + step < floor;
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
            <button key={seconds} type="button" data-step={seconds} data-blocked={tooFar(seconds) || undefined} disabled={tooFar(seconds)} title={t(`${label}.hint`)} onClick={() => setSum(sum + seconds)} className="phone-option tabular-nums transition-colors">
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
            if (sum !== 0) clock.onCorrect(sum);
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
