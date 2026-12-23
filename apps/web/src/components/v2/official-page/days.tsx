"use client";

// The days an official cannot come: what they are, which of them have matches, and, for an editor, blocking one and taking one back.
import { useState } from "react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { useOfficialWrites } from "@/components/v2/official-dialogs";
import { Section } from "@/components/v2/official-page/section";
import { useShowAll } from "@/components/v2/official-page/show-all";
import { Chip } from "@/components/v2/officials-shared";
import { apiV1 } from "@/lib/client-v1";
import { dateRangeInWords } from "@/lib/venue-dates";
import type { ViewerPlan } from "@/lib/viewer-plan";

/** How many the section opens with, and every later one with a match on it. */
export const FIRST_DAYS = 8;

export function OfficialDays({
  officialId,
  days,
  today,
  viewerPlan,
  canEdit,
}: {
  officialId: string;
  /** Soonest first. `matches`: how many they still have to do on it. */
  days: { date: string; note: string | null; matches: number }[];
  today: string;
  viewerPlan: ViewerPlan;
  canEdit: boolean;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const [date, setDate] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const { busy, refusal, write } = useOfficialWrites(viewerPlan, () => setDone(null));
  const inWords = (day: string) => dateRangeInWords(day, day, today, locale);
  const { shown, button } = useShowAll(
    days,
    FIRST_DAYS,
    plural("officials.page.showDays", days.length, { count: days.length.toLocaleString(locale) }),
    (d) => d.matches > 0,
  );
  // Sent again, it would wipe the note the day has.
  const already = days.some((d) => d.date === date);

  async function block() {
    if (await write(() => apiV1(`/api/v1/officials/${officialId}/availability`, { method: "POST", json: { date } }))) {
      setDate("");
      setDone(msg("officials.page.days.blocked", { day: inWords(date) }));
    }
  }
  async function free(day: string) {
    if (await write(() => apiV1(`/api/v1/officials/${officialId}/availability?date=${day}`, { method: "DELETE" })))
      setDone(msg("officials.page.days.freed", { day: inWords(day) }));
  }

  return (
    <Section id="days" title={msg("officials.page.days.title")}>
      {days.length === 0 ? (
        <p className="text-sm text-slate-500">{msg("officials.list.notBlocked")}</p>
      ) : (
        <ul className="card divide-y divide-purple-100">
          {shown.map((d) => (
            <li key={d.date} data-testid="official-day" className="flex items-center gap-2 py-1 pl-4 pr-1">
              <span className="min-w-0 flex-1 py-1.5 text-sm">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium text-slate-900">{inWords(d.date)}</span>{" "}
                  {d.matches > 0 && <Chip tone="amber">{plural("officials.page.matches", d.matches, { count: d.matches.toLocaleString(locale) })}</Chip>}
                </span>{" "}
                {d.note && <span className="block text-xs text-slate-500 [overflow-wrap:anywhere]">{d.note}</span>}
              </span>
              {canEdit && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => free(d.date)}
                  aria-label={msg("officials.page.days.removeDay", { day: inWords(d.date) })}
                  className="btn btn-ghost min-h-11 shrink-0"
                >
                  {msg("officials.page.days.remove")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {button}
      {canEdit && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          data-testid="official-block-day"
          onSubmit={(e) => {
            e.preventDefault();
            if (date && !already) void block();
          }}
        >
          <label className="min-w-40 flex-1">
            <span className="label">{msg("officials.page.days.date")}</span>
            <input type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} className="input h-11" />
          </label>
          <button type="submit" className="btn btn-primary min-h-11" disabled={busy || !date || already}>
            {msg("officials.page.days.block")}
          </button>
        </form>
      )}
      <div role="status" className="text-sm">
        {already ? (
          <p className="mt-2 text-slate-600">{msg("officials.page.days.already", { day: inWords(date) })}</p>
        ) : (
          done && <p className="mt-2 rounded-md bg-emerald-50 px-3 py-2 text-emerald-800">{done}</p>
        )}
      </div>
      {refusal && <div className="mt-2">{refusal}</div>}
    </Section>
  );
}
