"use client";

// A number box with a button on each side, for the ladder's settings and for a new rung. The box holds what is typed, so the caller keeps text and
// judges it (`wholeNumber`): an empty box is not a zero.
import type { ComponentType } from "react";
import { wholeNumber } from "./words";

export interface StepButton {
  label: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
}

export function NumberStepper({
  id,
  testId,
  text,
  fallback,
  bounds,
  less,
  more,
  describedBy,
  onText,
}: {
  id: string;
  testId: string;
  text: string;
  /** Where the buttons step from while the box holds no number it can use. */
  fallback: number;
  bounds: { min: number; max: number };
  less: StepButton;
  more: StepButton;
  describedBy?: string;
  onText: (text: string) => void;
}) {
  const typed = wholeNumber(text, bounds);
  const from = typed ?? Math.min(bounds.max, Math.max(bounds.min, fallback));
  const step = ({ label, icon: Icon }: StepButton, to: number, part: string) => (
    <button
      type="button"
      aria-label={label}
      disabled={to < bounds.min || to > bounds.max}
      onClick={() => onText(String(to))}
      data-testid={`${testId}-${part}`}
      className="btn btn-ghost h-11 w-11 shrink-0 px-0"
    >
      <Icon aria-hidden className="h-4 w-4" />
    </button>
  );
  return (
    <div className="flex shrink-0 items-center gap-2">
      {step(less, from - 1, "less")}
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={text}
        aria-describedby={describedBy}
        aria-invalid={typed === null || undefined}
        onChange={(e) => onText(e.target.value)}
        data-testid={testId}
        className="input h-11 w-16 px-1 text-center font-semibold tabular-nums aria-invalid:border-red-400"
      />
      {step(more, from + 1, "more")}
    </div>
  );
}
