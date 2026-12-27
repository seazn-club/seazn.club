"use client";

// The question that opens by itself after an entry (`PhoneFollowUp`). The entry has counted already, so the note says so and the pad's own Undo,
// which the question covers, is on it. Tapping outside leaves it for later (`PhoneSheet`); *skip* says there is nothing to add. The title and the
// foot stay in sight: a squad is longer than the screen.
import type { ReactNode } from "react";
import type { TFn } from "../context-strip";
import { QuestionTitle } from "./question-title";
import type { PhoneAnswer, PhoneFollowUp, PhoneFollowUpRow } from "./types";

/** The id of the note. One question is open at a time. */
export const FOLLOW_UP_NOTE = "phone-follow-up-note";

export function FollowUpSheet({
  spec,
  onAnswer,
  onStep,
  onAdd,
  onSkip,
  onUndo,
  onMore,
  t,
}: {
  spec: PhoneFollowUp;
  onAnswer: (answer: PhoneAnswer) => void;
  /** To this number. */
  onStep: (value: number) => void;
  /** The row that records an entry of its own. */
  onAdd: () => void;
  onSkip: () => void;
  onUndo: (() => void) | null;
  /** The question covers the More key, so it has its own way there. Null: nothing is in More, no link. */
  onMore: (() => void) | null;
  t: TFn;
}): ReactNode {
  const row = ({ id, label, lead, note, blocked, answer }: PhoneFollowUpRow) => {
    const off = blocked !== undefined;
    const aside = blocked ?? note;
    return (
      <li key={id}>
        <button
          type="button"
          data-answer={id}
          data-blocked={off || undefined}
          disabled={off}
          onClick={() => onAnswer(answer)}
          className="phone-option flex w-full min-w-0 items-center gap-2.5 text-left transition-colors"
        >
          {/* The spaces are for a screen reader: the row does not draw them. */}
          {lead !== undefined && <><span className={`min-w-[25px] shrink-0 tabular-nums ${off ? "" : "text-phone-led"}`}>{lead}</span>{" "}</>}
          <span className="min-w-0 flex-1 break-words">{label}</span>
          {aside !== undefined && <>{" "}<small className="shrink-0 break-words">{aside}</small></>}
        </button>
      </li>
    );
  };
  const { stepper, adds } = spec;
  const step = (to: "less" | "more", value: number, label: string) => {
    const off = stepper === undefined || value < stepper.min || value > stepper.max;
    return (
      <button type="button" data-step={to} data-blocked={off || undefined} disabled={off} onClick={() => onStep(value)} className="phone-option min-w-21 shrink-0 whitespace-nowrap tabular-nums transition-colors">
        {label}
      </button>
    );
  };
  return (
    <div data-role="phone-follow-up">
      {/* `-top-1 -mt-1`: over the sheet's own top padding, or the list shows in it. The corners are the sheet's. */}
      <div className="sticky -top-1 z-10 -mt-1 flex flex-col gap-1 rounded-t-[20px] bg-phone-raised px-3.5 pb-2.5 pt-4">
        <QuestionTitle title={spec.title} onMore={onMore} moreRole="phone-follow-up-more" t={t} />
        {spec.note !== null && <p id={FOLLOW_UP_NOTE} className="break-words text-[15px] leading-snug text-phone-ink-2">{spec.note}</p>}
      </div>
      <div className="flex flex-col gap-2 px-3.5 pb-2.5">
        {spec.switches.map(({ id, label, on, answer }) => (
          <button key={id} type="button" role="switch" aria-checked={on} data-switch={id} onClick={() => onAnswer(answer)} className="phone-option phone-outline flex w-full min-w-0 items-center justify-between gap-2.5 text-left transition-colors">
            <span className="min-w-0 break-words">{label}</span>
            <span aria-hidden className={`flex h-6 w-10 shrink-0 items-center rounded-full border-2 p-0.5 transition-colors ${on ? "justify-end border-phone-led bg-phone-led" : "border-phone-line"}`}>
              <span className={`h-4 w-4 rounded-full ${on ? "bg-phone-raised" : "bg-phone-line"}`} />
            </span>
          </button>
        ))}
        {stepper !== undefined && (
          <div role="group" aria-label={stepper.label} data-role="phone-follow-up-stepper" className="flex items-center justify-between gap-2 rounded-xl bg-phone-surface p-2">
            {step("less", stepper.value - 1, stepper.words?.less ?? "−1")}{" "}
            {/* As high as the number over two lines, so the rows under it do not move with the words. */}
            <p aria-live="polite" className="flex min-h-15 min-w-0 flex-1 flex-col justify-center break-words text-center">
              <span className="block font-phone text-[26px] font-bold leading-7 tabular-nums">{stepper.words?.value ?? stepper.value}</span>{" "}
              <span className="block text-[13px] leading-4 text-phone-ink-2">{stepper.usual}</span>
            </p>{" "}
            {step("more", stepper.value + 1, stepper.words?.more ?? "+1")}
          </div>
        )}
        {adds !== undefined && (
          <button type="button" data-role="phone-follow-up-adds" onClick={onAdd} className="phone-option w-full min-w-0 break-words text-left transition-colors">
            {adds.label}
          </button>
        )}
        {spec.groups
          .filter(({ rows }) => rows.length > 0)
          .map(({ heading, rows }, index) => (
            <section key={heading ?? index} className="flex flex-col gap-2">
              {heading !== undefined && <h3 className="break-words pt-1.5 text-sm text-phone-ink-2">{heading}</h3>}
              <ul className="flex flex-col gap-2">{rows.map(row)}</ul>
            </section>
          ))}
      </div>
      <div className="sticky bottom-0 z-10 flex gap-2 border-t border-phone-rule bg-phone-raised px-3.5 py-2.5">
        <button type="button" data-role="phone-follow-up-undo" disabled={onUndo === null} onClick={onUndo ?? undefined} className="phone-option phone-outline min-w-0 flex-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40">
          {t("history.undo")}
        </button>
        <button type="button" data-role="phone-follow-up-skip" onClick={onSkip} className="phone-option phone-quiet min-w-0 flex-1 break-words transition-colors">
          {spec.skip}
        </button>
      </div>
    </div>
  );
}
