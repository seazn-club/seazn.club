"use client";

// Schedule board, exact times (Task 6): the grid's row size, beside the density switch. Four buttons, the minutes one row stands for. It
// only changes how the day is DRAWN: every match stays where it is, at the minute it is at (`minute-layout.ts`). Remembered on this device by
// the board, which owns the state; this is the buttons and nothing else.
import { useMsg } from "@/components/i18n/dict-provider";
import { ROW_SIZES, type RowMinutes } from "./minute-layout";

export function RowSizeControl({ value, onChange }: { value: RowMinutes; onChange: (v: RowMinutes) => void }) {
  const msg = useMsg();
  return (
    <div role="group" aria-label={msg("board.rowsAria")} data-testid="board-row-size" className="flex items-center gap-1.5">
      <span aria-hidden className="text-xs font-medium text-slate-500">
        {msg("board.rows")}
      </span>
      <div className="flex rounded-lg border border-purple-100 bg-white p-0.5">
        {ROW_SIZES.map((r) => (
          <button
            key={r}
            type="button"
            data-row={r}
            aria-pressed={value === r}
            aria-label={msg("board.rowsOption", { n: r })}
            title={msg("board.rowsOption", { n: r })}
            onClick={() => onChange(r)}
            // 44px on a phone and on a tablet (the width matrix holds both to it); the density buttons beside it are the board's older, smaller ones.
            className={`rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition max-lg:min-h-11 max-lg:min-w-11 ${
              value === r ? "bg-purple-100 text-purple-800" : "text-slate-500 hover:text-purple-700"
            }`}
          >
            {r}
          </button>
        ))}
      </div>
    </div>
  );
}
