// A step of a guided sheet with a button of its own (`submit`, types.ts): what is picked or set there is only marked, and the button sends it. The
// phone pad's sheets use it, for an answer that may be left out or that is worth one more look. A plain function like the other step renderers in
// guided-sheet.tsx, for the reason given there: the sheet holds the draft, this draws it.
import type { ReactNode } from "react";
import type { MessageKey } from "@/lib/messages";
import type { TFn } from "./context-strip";
import type { SheetChoiceStep, SheetConfirmStep, SheetNumberStep } from "./types";

export type SubmitStep = (SheetChoiceStep | SheetNumberStep | SheetConfirmStep) & { submit: MessageKey };

const RING = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime-400";
const CHIP_CLASS = `min-w-0 max-w-full break-words rounded-full border border-slate-200 bg-white px-4 py-1.5 text-sm font-medium text-slate-700 ${RING}`;
const STEP_CLASS = `flex size-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-lg font-semibold leading-none text-slate-700 ${RING}`;
const SUBMIT_CLASS = `min-h-11 min-w-0 break-words rounded-full border-2 border-transparent bg-violet-600 px-6 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40 ${RING}`;

function choice(step: SheetChoiceStep, value: string, t: TFn, onChange: (value: string) => void): ReactNode {
  return (
    <>
      {step.hintKey !== undefined && <p className="text-sm text-slate-600">{t(step.hintKey)}</p>}
      <div role="group" aria-label={step.titleText ?? t(step.title)} data-role="sheet-chips" className="flex flex-wrap gap-2">
        {step.options.map(({ id, label, labelText }) => (
          <button key={id} type="button" data-choice-option-id={id} aria-pressed={id === value} onClick={() => onChange(id === value ? "" : id)} style={{ minHeight: 44 }} className={CHIP_CLASS}>
            {labelText ?? t(label)}
          </button>
        ))}
      </div>
    </>
  );
}

function number(step: SheetNumberStep, value: string, t: TFn, onChange: (value: string) => void, start: number, clamp: (value: number) => number): ReactNode {
  const title = t(step.label ?? step.title);
  const by = (delta: number) => () => onChange(String(value === "" ? start : clamp(Number(value) + delta)));
  return (
    <div className="flex items-center gap-2">
      {/* The field says it to a screen reader. */}
      <span aria-hidden className="min-w-0 flex-1 break-words font-phone text-lg font-semibold leading-tight text-slate-700">{title}</span>
      <button type="button" aria-label={t("pad.sheet.decrease", { title })} onClick={by(-1)} className={STEP_CLASS}>
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        data-testid="pad-sheet-number"
        aria-label={title}
        min={step.min}
        max={step.max}
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const raw = e.target.value;
          onChange(raw === "" ? "" : String(clamp(Number(raw))));
        }}
        className={`h-11 w-16 shrink-0 rounded-lg border border-slate-200 bg-white px-1 text-center text-base font-semibold tabular-nums text-slate-700 ${RING}`}
      />
      <button type="button" aria-label={t("pad.sheet.increase", { title })} onClick={by(1)} className={STEP_CLASS}>
        +
      </button>
    </div>
  );
}

/** `start`: what a number begins at. `clamp`: the sheet's own, for the step's limits. */
export function renderSubmitStep({
  step,
  value,
  readBack,
  t,
  start,
  clamp,
  onChange,
  onSubmit,
}: {
  step: SubmitStep;
  /** What the button sends. `""`: nothing marked, or no number yet. */
  value: string;
  /** A confirm step's sentence, drawn by the sheet. Null for the others. */
  readBack: ReactNode;
  t: TFn;
  start: number;
  clamp: (value: number) => number;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
}): ReactNode {
  return (
    <div className="flex flex-col gap-3">
      {step.kind === "choice" && choice(step, value, t, onChange)}
      {step.kind === "number" && number(step, value, t, onChange, start, clamp)}
      {readBack}
      <button type="button" data-role="sheet-confirm" data-testid="pad-sheet-confirm" disabled={step.kind === "number" && value === ""} onClick={() => onSubmit(value)} className={SUBMIT_CLASS}>
        {t(step.submit)}
      </button>
    </div>
  );
}
