"use client";

// One week of opening times, day by day. Used for the week a venue's courts share and for a court with its own. It shows the saved week
// until something in it is changed, and then holds that draft. Mount it afresh (`key`) to drop the draft.
import { useState } from "react";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { ActionMenu } from "@/components/ui/action-menu";
import { weekdayName } from "@/components/v2/venue-page/hours-words";
import { dayProblem, TimeChips } from "@/components/v2/venue-page/time-chips";
import { intlLocaleFor } from "@/lib/public-date-locale";
import { MONDAY_FIRST, weekKey } from "@/lib/venue-hours";
import type { OpenRange } from "@/lib/venue-opening";
import type { CourtHoursRange } from "@/server/usecases/venues";

/** A week as seven lists of times, 0 = Sunday. */
const byDay = (hours: readonly CourtHoursRange[]): OpenRange[][] =>
  Array.from({ length: 7 }, (_, day) =>
    hours.filter((h) => h.weekday === day).map(({ open_min, close_min }) => ({ open_min, close_min })),
  );
const asHours = (days: readonly OpenRange[][]): CourtHoursRange[] => days.flatMap((ranges, weekday) => ranges.map((r) => ({ weekday, ...r })));

/** 2023-01-01 was a Sunday, so its day `n` is weekday `n`. */
const longWeekday = (day: number, locale: string): string =>
  new Intl.DateTimeFormat(intlLocaleFor(locale), { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2023, 0, 1 + day));

export function WeekEditor({
  hours,
  busy,
  onChange,
  onSave,
  onCancel,
}: {
  hours: CourtHoursRange[];
  busy: boolean;
  /** Something in the week was changed, and is not saved yet. */
  onChange?: () => void;
  onSave: (hours: CourtHoursRange[]) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const [changed, setChanged] = useState<OpenRange[][] | null>(null);
  const days = changed ?? byDay(hours);
  const [open, setOpen] = useState<{ day: number; range: number } | null>(null);
  const draft = asHours(days);

  const hold = (next: OpenRange[][]) => {
    setChanged(next);
    onChange?.();
  };
  const setDay = (day: number, ranges: OpenRange[]) => hold(days.map((d, i) => (i === day ? ranges : d)));
  const copy = (day: number, to: readonly number[]) => {
    hold(days.map((d, i) => (to.includes(i) ? days[day]!.map((r) => ({ ...r })) : d)));
    setOpen(null);
  };

  return (
    <div>
      <ul className="divide-y divide-slate-100">
        {MONDAY_FIRST.map((day) => {
          const ranges = days[day]!;
          const problem = dayProblem(ranges);
          const name = longWeekday(day, locale);
          return (
            <li key={day} data-testid="week-day" data-weekday={day} className="py-2">
              <div className="flex flex-wrap items-start gap-2">
                <span className="flex min-h-11 w-10 shrink-0 items-center text-sm font-semibold text-slate-700">{weekdayName(day, msg)}</span>
                <TimeChips
                  of={name}
                  empty={msg("venues.calendar.dayClosed")}
                  ranges={ranges}
                  onChange={(next) => setDay(day, next)}
                  open={open?.day === day ? open.range : null}
                  onOpen={(range) => setOpen(range === null ? null : { day, range })}
                />
                <ActionMenu
                  label={msg("venues.menu.actionsFor", { name })}
                  testId="day-menu"
                  items={[
                    { id: "weekdays", label: msg("venues.week.copyToWeekdays"), onSelect: () => copy(day, [1, 2, 3, 4, 5]) },
                    { id: "all", label: msg("venues.calendar.copyToAllDays"), onSelect: () => copy(day, MONDAY_FIRST) },
                  ]}
                />
                {problem && (
                  <p className="order-last w-full text-sm text-amber-800">
                    {msg(problem === "order" ? "venues.times.orderWarning" : "venues.times.overlapWarning")}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {draft.length === 0 && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{msg("venues.week.empty")}</p>}
      <div className="flex flex-wrap gap-2 border-t border-slate-100 bg-white py-3 max-md:sticky max-md:bottom-0 max-md:z-10">
        <button
          type="button"
          data-testid="week-save"
          disabled={busy || weekKey(draft) === weekKey(hours) || days.some((ranges) => dayProblem(ranges) !== null)}
          onClick={() => void onSave(draft)}
          className="btn btn-primary min-h-11"
        >
          {msg("venues.hours.save")}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="btn btn-ghost min-h-11">
            {msg("confirm.cancel")}
          </button>
        )}
      </div>
    </div>
  );
}
