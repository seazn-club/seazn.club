"use client";

// Opening times as chips. Pressing one opens its hours and quarters underneath: every step is a button, so it works the same with a
// thumb, a mouse and a keyboard, at every width. Mount it in a wrapping flex row: the picker takes a line of its own under that row.
import { useState } from "react";
import { X } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { clock } from "@/lib/venue-hours";
import type { OpenRange } from "@/lib/venue-opening";

const DAY_END = 24 * 60;

/** What the server would refuse in one day's times. */
export function dayProblem(ranges: readonly OpenRange[]): "order" | "overlap" | null {
  if (ranges.some((r) => r.open_min >= r.close_min)) return "order";
  const sorted = [...ranges].sort((a, b) => a.open_min - b.open_min);
  return sorted.some((r, i) => i > 0 && r.open_min < sorted[i - 1]!.close_min) ? "overlap" : null;
}

/** A first guess at another range in a day: an hour after the last one, or before the first when the evening is taken. */
export function nextRange(ranges: readonly OpenRange[]): OpenRange {
  if (ranges.length === 0) return { open_min: 9 * 60, close_min: 17 * 60 };
  const last = Math.max(...ranges.map((r) => r.close_min));
  if (last + 60 < DAY_END) return { open_min: last + 60, close_min: Math.min(last + 240, DAY_END) };
  const first = Math.min(...ranges.map((r) => r.open_min));
  const close = Math.max(first - 60, 60);
  return { open_min: Math.max(close - 180, 0), close_min: close };
}

const rangeInWords = (r: OpenRange) => `${clock(r.open_min)}–${clock(r.close_min)}`;

export function TimeChips({
  ranges,
  onChange,
  open,
  onOpen,
  of,
  single = false,
  empty,
}: {
  ranges: OpenRange[];
  onChange: (ranges: OpenRange[]) => void;
  /** Which range is being changed. Held by the parent, so that a week has one open at a time. */
  open: number | null;
  onOpen: (index: number | null) => void;
  /** What the times belong to, "Monday": the start of every control's name. */
  of: string;
  /** Exactly one range: none is added or removed. */
  single?: boolean;
  /** What to say where there are no times. */
  empty?: string;
}) {
  const msg = useMsg();
  const changing = open === null ? undefined : ranges[open];
  return (
    <>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        {ranges.length === 0 && empty && <span className="text-sm text-slate-500">{empty}</span>}
        {ranges.map((range, i) => (
          <span
            key={i}
            className={`inline-flex min-h-11 items-center rounded-lg border text-sm font-medium tabular-nums ${
              i === open ? "border-purple-600 bg-purple-600 text-white" : "border-purple-200 bg-purple-50 text-purple-800"
            }`}
          >
            <button
              type="button"
              aria-expanded={i === open}
              aria-label={msg("venues.times.change", { of, times: rangeInWords(range) })}
              onClick={() => onOpen(i === open ? null : i)}
              className={`min-h-11 rounded-lg pl-3 ${single ? "pr-3" : "pr-1"}`}
            >
              {rangeInWords(range)}
            </button>
            {!single && (
              <button
                type="button"
                aria-label={msg("venues.times.remove", { of, times: rangeInWords(range) })}
                onClick={() => {
                  onChange(ranges.filter((_, n) => n !== i));
                  onOpen(null);
                }}
                className="grid min-h-11 w-11 shrink-0 place-items-center rounded-lg"
              >
                <X aria-hidden className="h-4 w-4" strokeWidth={2} />
              </button>
            )}
          </span>
        ))}
        {!single && (
          <button
            type="button"
            aria-label={msg("venues.times.addTo", { of })}
            onClick={() => {
              onChange([...ranges, nextRange(ranges)]);
              onOpen(ranges.length);
            }}
            className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-medium text-purple-700 underline"
          >
            {msg("venues.times.add")}
          </button>
        )}
      </div>
      {changing && (
        // As wide as the row, whatever the picker inside it takes: a narrower one would sit beside the chips and squeeze them.
        <div className="order-last w-full">
          <RangePicker
            key={open}
            range={changing}
            of={of}
            onChange={(range) => onChange(ranges.map((r, i) => (i === open ? range : r)))}
            onDone={() => onOpen(null)}
          />
        </div>
      )}
    </>
  );
}

export function RangePicker({
  range,
  onChange,
  onDone,
  of,
}: {
  range: OpenRange;
  onChange: (range: OpenRange) => void;
  onDone?: () => void;
  of: string;
}) {
  const msg = useMsg();
  const [edge, setEdge] = useState<"open_min" | "close_min">("open_min");
  const value = range[edge];
  const hour = Math.floor(value / 60);
  const minute = value % 60;
  const set = (minutes: number) => onChange({ ...range, [edge]: minutes });
  const hours = Array.from({ length: edge === "open_min" ? 24 : 25 }, (_, h) => h);
  // A time set through the API may be off the quarters: it stays on offer until another is picked.
  const quarters = [...new Set([0, 15, 30, 45, minute])].sort((a, b) => a - b);
  const cell = "grid min-h-11 place-items-center rounded-lg border text-sm font-medium tabular-nums disabled:opacity-40";
  const picked = "border-purple-600 bg-purple-600 text-white";
  const plain = "border-slate-200 bg-white text-slate-700 hover:border-purple-300";

  return (
    <div role="group" aria-label={`${of}, ${rangeInWords(range)}`} className="max-w-[39rem] space-y-3 rounded-lg bg-purple-50/60 p-2 sm:p-3">
      <div className="flex gap-1.5">
        {(["open_min", "close_min"] as const).map((which) => (
          <button
            key={which}
            type="button"
            aria-pressed={edge === which}
            onClick={() => setEdge(which)}
            className={`min-h-11 min-w-0 flex-1 rounded-lg border px-3 text-sm font-medium tabular-nums sm:flex-none ${
              edge === which ? "border-purple-600 bg-white text-purple-800 ring-1 ring-purple-600" : "border-slate-200 bg-white text-slate-600"
            }`}
          >
            {msg(which === "open_min" ? "venues.map.opensAt" : "venues.times.closesAt", { time: clock(range[which]) })}
          </button>
        ))}
      </div>
      <div role="group" aria-label={msg("venues.times.hour")} className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1.5">
        {hours.map((h) => (
          <button
            key={h}
            type="button"
            aria-pressed={h === hour}
            onClick={() => set(h === 24 ? DAY_END : h * 60 + minute)}
            className={`${cell} ${
              h === hour ? picked : h * 60 >= range.open_min && h * 60 < range.close_min ? "border-purple-200 bg-purple-100 text-purple-800" : plain
            }`}
          >
            {String(h).padStart(2, "0")}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {/* On a phone the minutes have the line to themselves; a fifth one, off the quarters, wraps rather than shrinks them all. */}
        <div
          role="group"
          aria-label={msg("venues.times.minutes")}
          className="grid flex-1 grid-cols-[repeat(auto-fit,minmax(2.75rem,1fr))] gap-1.5 max-sm:basis-full sm:max-w-64"
        >
          {quarters.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={m === minute}
              disabled={hour === 24}
              onClick={() => set(hour * 60 + m)}
              className={`${cell} ${m === minute ? picked : plain}`}
            >
              {`:${String(m).padStart(2, "0")}`}
            </button>
          ))}
        </div>
        {onDone && (
          <button type="button" onClick={onDone} className="btn btn-ghost min-h-11 px-3 max-sm:w-full">
            {msg("venues.court.done")}
          </button>
        )}
      </div>
    </div>
  );
}
