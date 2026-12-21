"use client";

// Schedule settings: a stage can play at a match length of its own (a 20-minute final after 10-minute group matches). It sits under the
// division's Match length field and starts closed; it opens itself when any stage already has a length. One row per stage, empty means
// "the division's length" (the row's placeholder says what that is), and clearing a row removes the entry instead of storing a 0.
// The settings panel owns the draft and the save; this is the rows and nothing else. A wrong entry is said under the block whether
// it is open or closed, because Save refuses it either way.
import { useState } from "react";
import { useMsg } from "@/components/i18n/dict-provider";

/** The longest a match can be set to: a whole day. The same ceiling as the division's own Match length field and the server's schema. */
const MAX_MINUTES = 24 * 60;

/** What one row's text means: empty is "no length of its own" (`null`, never 0), a whole number from 1 to 1440 is that many minutes,
 *  anything else is `"invalid"` (0, a negative, a fraction, too long, or not a number). */
export function parseStageMinutes(raw: string): number | null | "invalid" {
  const text = raw.trim();
  if (text === "") return null;
  if (!/^\d+$/.test(text)) return "invalid";
  const n = Number(text);
  return n >= 1 && n <= MAX_MINUTES ? n : "invalid";
}

/** Whether there is a block to draw: two or more stages can play at different lengths, and a division left with one stage still
 *  has its stored length to show and clear. */
export function hasStageLengthBlock(stages: readonly { id: string }[], stored: Readonly<Record<string, number>> | null | undefined): boolean {
  return stages.length >= 2 || (stored != null && stages.some((s) => Object.hasOwn(stored, s.id)));
}

/** The stage lengths after one row's text changes: a number sets that stage's entry, an empty row REMOVES it (never stores 0), and text that
 *  is not a valid length leaves the lengths as they were (`null`, the row shows the error and nothing is saved over it). */
export function withStageText(value: Record<string, number>, stageId: string, text: string): Record<string, number> | null {
  const parsed = parseStageMinutes(text);
  if (parsed === "invalid") return null;
  const next = { ...value };
  if (parsed === null) delete next[stageId];
  else next[stageId] = parsed;
  return next;
}

export interface StageMatchLengthsProps {
  stages: readonly { id: string; name: string }[];
  /** The division's own match length: what an empty row uses. */
  divisionMinutes: number;
  /** The stage lengths in force, by stage id. A stage without an entry plays the division's length. */
  value: Record<string, number>;
  onChange: (value: Record<string, number>) => void;
  /** Told when a row holds text that is not a valid length (and again when none does), so the panel can refuse to save over it. */
  onInvalidChange?: (invalid: boolean) => void;
  disabled?: boolean;
}

export function StageMatchLengths({ stages, divisionMinutes, value, onChange, onInvalidChange, disabled = false }: StageMatchLengthsProps) {
  const msg = useMsg();
  const [open, setOpen] = useState(() => stages.some((s) => Object.hasOwn(value, s.id)));
  // What each row's box holds as typed: a half-typed or wrong entry stays on screen while `value` keeps the last good one.
  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries(stages.flatMap((s) => (Object.hasOwn(value, s.id) ? [[s.id, String(value[s.id])]] : []))),
  );
  // Asked of the lengths as they were when the block was drawn, so clearing the box while typing does not take the box away.
  const [stored] = useState(() => value);
  if (!hasStageLengthBlock(stages, stored)) return null;

  const invalidIds = new Set(stages.filter((s) => parseStageMinutes(typed[s.id] ?? "") === "invalid").map((s) => s.id));

  function edit(stageId: string, text: string) {
    const nextTyped = { ...typed, [stageId]: text };
    setTyped(nextTyped);
    const anyInvalid = stages.some((s) => parseStageMinutes(nextTyped[s.id] ?? "") === "invalid");
    onInvalidChange?.(anyInvalid);
    const next = withStageText(value, stageId, text);
    if (next !== null) onChange(next);
  }

  const panelId = "stage-match-lengths-body";
  const errorId = "stage-match-lengths-error";
  return (
    <div data-testid="stage-match-lengths" className="mt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="stage-match-lengths-toggle"
        onClick={() => setOpen((o) => !o)}
        // 44px tall on a phone and a tablet, like the board's other small controls.
        className="inline-flex items-center gap-1.5 text-xs font-medium text-purple-700 hover:underline max-lg:min-h-11"
      >
        <svg aria-hidden viewBox="0 0 12 12" className={`h-3 w-3 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4.5 2.5 8 6l-3.5 3.5" />
        </svg>
        {msg("schedule.stageLengths.title")}
      </button>
      {open && (
        <div id={panelId} className="mt-1 min-w-0 space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
          <p className="text-xs text-slate-500">{msg("schedule.stageLengths.hint", { minutes: divisionMinutes })}</p>
          {stages.map((s) => {
            const invalid = invalidIds.has(s.id);
            return (
              <label key={s.id} className="block min-w-0">
                <span className="label break-words">{msg("schedule.stageLengths.row", { stage: s.name })}</span>
                <input
                  data-testid="stage-match-length"
                  data-stage-id={s.id}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={typed[s.id] ?? ""}
                  placeholder={String(divisionMinutes)}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? errorId : undefined}
                  onChange={(e) => edit(s.id, e.target.value)}
                  className={`input w-full ${invalid ? "border-red-400" : ""}`}
                  disabled={disabled}
                />
              </label>
            );
          })}
        </div>
      )}
      {invalidIds.size > 0 && (
        <p id={errorId} role="alert" data-testid="stage-match-length-error" className="mt-1 text-xs text-red-600">
          {msg("schedule.stageLengths.invalid", { max: MAX_MINUTES })}
        </p>
      )}
    </div>
  );
}
