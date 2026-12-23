"use client";

// Today on a venue's courts: when each is open, and where in the day it is now. Every bar has its words beside it.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import type { Say } from "@/components/v2/venue-page/hours-words";
import { clock, timesInWords } from "@/lib/venue-hours";
import { courtStateAt, isAllDay, minuteOfDay, type OpenRange } from "@/lib/venue-opening";
import { zonedDateInput } from "@/lib/zoned-datetime";

export interface MapCourt {
  id: string;
  name: string;
  /** When it is open today. */
  open: OpenRange[];
  /** False when it has no weekly hours at all, which leaves it open all day. */
  hasHours: boolean;
}

const HALF_MINUTE = 30_000;
const EARLY = 6 * 60;
const DAY_END = 24 * 60;

/** `today` is the organisation's day and `now` the moment the page was made, so the first paint is the server's. */
export function TodayMap({ courts, today, now: madeAt, tz }: { courts: MapCourt[]; today: string; now: number; tz: string }) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const [now, setNow] = useState(madeAt);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      if (zonedDateInput(Date.now(), tz) !== today) router.refresh();
    }, HALF_MINUTE);
    return () => clearInterval(timer);
  }, [router, today, tz]);

  // The night is left out, unless a court opens in it.
  const early = courts.some((c) => c.open.some((r) => r.open_min < EARLY && !isAllDay(c.open)));
  const from = early ? 0 : EARLY;
  const at = (minute: number) => `${(Math.max(0, minute - from) / (DAY_END - from)) * 100}%`;
  const minute = minuteOfDay(now, tz);
  const hours = Array.from({ length: (DAY_END - from) / 180 }, (_, i) => from + i * 180);
  const columns = "sm:grid sm:grid-cols-[6.5rem_minmax(0,1fr)_8rem] sm:items-center sm:gap-x-3";

  return (
    <div data-testid="venue-today-map">
      <div aria-hidden="true" className={columns}>
        <div className="relative h-5 text-xs tabular-nums text-slate-500 sm:col-start-2">
          {hours.map((h) => (
            <span key={h} className="absolute" style={{ left: at(h) }}>
              {clock(h).slice(0, 2)}
            </span>
          ))}
        </div>
      </div>
      <ul className="space-y-2 sm:space-y-1.5">
        {courts.map((court) => (
          <li key={court.id} data-court-id={court.id} className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm ${columns}`}>
            <span className="min-w-0 truncate font-medium text-slate-800" title={court.name}>
              {court.name}
            </span>
            <span className="relative order-last col-span-2 h-4 overflow-hidden rounded bg-slate-100 sm:order-none sm:col-span-1">
              {court.open.map((r) => (
                <span
                  key={r.open_min}
                  aria-hidden="true"
                  className="absolute inset-y-0 rounded bg-purple-300"
                  style={{ left: at(r.open_min), right: `calc(100% - ${at(r.close_min)})` }}
                />
              ))}
              {minute >= from && <span aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-slate-900" style={{ left: at(minute) }} />}
              {court.open.length > 0 && !isAllDay(court.open) && <span className="sr-only">{timesInWords(court.open, locale)}</span>}
            </span>
            <State court={court} minute={minute} say={msg} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function State({ court, minute, say }: { court: MapCourt; minute: number; say: Say }) {
  const state = courtStateAt(court.open, minute);
  const open = state.kind === "open" || state.kind === "allDay";
  return <span className={`text-xs ${open ? "font-medium text-emerald-700" : "text-slate-500"}`}>{words()}</span>;

  function words(): string {
    switch (state.kind) {
      case "allDay":
        return court.hasHours ? say("venues.map.allDay") : say("venues.hours.none");
      case "open":
        return say("venues.map.openUntil", { time: clock(state.until) });
      case "opens":
        return say("venues.map.opensAt", { time: clock(state.at) });
      case "over":
        return say("venues.map.closedNow");
      case "closed":
        return say("venues.today.closed");
    }
  }
}
