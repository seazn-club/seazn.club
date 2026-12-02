"use client";
// W6 app PR B, Task 10 (X-DE-9; R24 picks 1 and 2, option A; owner 2026-11-30): "Grand final: Reset if needed | Single match", ONE two-segment control for
// the division builder's format picker (and the Format dialog, which renders the same picker) and the double-elimination stage's settings. It is the Third
// place control's twin on purpose (`third-place-choice.tsx`): the same two equal 44px segments side by side down to 320, the same purple edge on the picked
// one, one helper line under them - an organiser who has set Third place already knows how to read it. House look; the mock board was layout only.
//
// The value is the stored setting itself, a boolean: true is "Reset if needed" (a second grand final is played when the losers' bracket champion wins the
// first), false is "Single match" (whoever wins the grand final is champion). The helper line shows the PICKED option's sentence, so the organiser reads
// what each choice means by choosing it. `readOnlyReason` is the stage settings once the first grand final has a result: both segments are inert and dimmed
// but stay on screen - what was chosen is still information - and the lock's own sentence takes the helper line's place.
import { useId } from "react";
import { useMsg } from "@/components/i18n/dict-provider";

export function GrandFinalChoice({
  value,
  onChange,
  readOnlyReason,
  busy = false,
  testId = "grand-final-choice",
}: {
  /** true: "Reset if needed". false: "Single match". */
  value: boolean;
  onChange: (reset: boolean) => void;
  /** Set once the first grand final has a result: the control is read-only and this sentence says why. */
  readOnlyReason?: string | null;
  busy?: boolean;
  testId?: string;
}) {
  const msg = useMsg();
  const name = useId();
  const readOnly = readOnlyReason != null;
  const options = [
    { which: "reset", reset: true, label: msg("grandFinal.reset") },
    { which: "single", reset: false, label: msg("grandFinal.single") },
  ] as const;
  const noteId = `${name}-note`;
  return (
    <fieldset data-testid={testId} data-grand-final={value ? "reset" : "single"} data-read-only={readOnly ? "" : undefined} disabled={readOnly || busy} className="min-w-0" aria-describedby={noteId}>
      <legend className="label">{msg("grandFinal.label")}</legend>
      <div className="mt-1 grid grid-cols-2 gap-2">
        {options.map(({ which, reset, label }) => {
          const checked = value === reset;
          return (
            <label
              key={which}
              data-grand-final-option={which}
              data-selected={checked ? "true" : undefined}
              aria-disabled={readOnly ? "true" : undefined}
              className={`flex min-h-11 min-w-0 items-center justify-center rounded-lg border px-3 py-2 text-center text-sm leading-tight transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-purple-300 ${
                checked ? "border-purple-500 bg-purple-50 font-medium text-purple-800" : "border-slate-200 bg-white text-slate-600"
              } ${readOnly ? "cursor-not-allowed" : "cursor-pointer hover:border-purple-200"} ${readOnly && !checked ? "opacity-60" : ""}`}
            >
              <input type="radio" name={name} value={which} checked={checked} disabled={readOnly || busy} onChange={() => onChange(reset)} className="sr-only" />
              {label}
            </label>
          );
        })}
      </div>
      <p id={noteId} data-testid={`${testId}-note`} className={`mt-1.5 text-xs ${readOnly ? "text-amber-800" : "text-slate-500"}`}>
        {readOnly ? readOnlyReason : msg(value ? "grandFinal.resetHint" : "grandFinal.singleHint")}
      </p>
    </fieldset>
  );
}
