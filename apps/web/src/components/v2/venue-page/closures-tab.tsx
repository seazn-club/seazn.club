"use client";

// Days a venue's courts are closed, or open at other times than usual. It opens ready to close every court today: that is one press from
// here. A date holds one rule per court, so saving over a closure changes it, and saving over special times asks first. "Usual hours" takes
// the rule away again, for as many of the courts and days as are chosen; Remove, on an entry, does it for the whole entry.
import { useState, type ReactNode } from "react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { DateTimeField } from "@/components/v2/shared/datetime-field";
import { datesInWords } from "@/components/v2/venue-page/hours-words";
import { dayProblem, TimeChips } from "@/components/v2/venue-page/time-chips";
import { OutsideHours, useVenueWrites, WriteNotice, type SavedCourts } from "@/components/v2/venue-page/use-venue-writes";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { dateRangeInWords, daysInRange, daysInWords, thisWeekend, venueDates, weekEnd, type VenueDates } from "@/lib/venue-dates";
import type { Court } from "@/lib/venue-list";
import type { OpenRange } from "@/lib/venue-opening";
import { addYmdDays } from "@/lib/zoned-datetime";

/** The most days one write takes (server/usecases/venue-calendar.ts). */
const MOST_DAYS = 366;
type When = "today" | "tomorrow" | "weekend" | "range";
type How = "closed" | "special" | "usual";
/** What the button says it will do, by the choice under "How". */
const SUBMIT: Record<How, string> = { closed: "venues.closures.close", special: "venues.closures.set", usual: "venues.closures.reset" };

export function ClosuresTab({
  venueId,
  courts,
  orgId,
  canEdit,
  today,
  opened,
}: {
  venueId: string;
  courts: Court[];
  orgId: string;
  canEdit: boolean;
  /** The organisation's day. */
  today: string;
  /** The one court the address asks to close. */
  opened?: string;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const { busy, notice, error, run } = useVenueWrites();
  const active = courts.filter((c) => !c.archived_at);
  const all = active.map((c) => c.id);

  const [when, setWhen] = useState<When>("today");
  const [range, setRange] = useState({ from: today, to: today });
  const [ticked, setTicked] = useState(opened !== undefined && all.includes(opened) ? [opened] : all);
  const [how, setHow] = useState<How>("closed");
  const [times, setTimes] = useState<OpenRange>({ open_min: 9 * 60, close_min: 17 * 60 });
  const [picking, setPicking] = useState<number | null>(null);
  /** The days whose special times the last try would have replaced. */
  const [asked, setAsked] = useState<string[] | null>(null);
  const [saved, setSaved] = useState<SavedCourts | null>(null);
  const [showPast, setShowPast] = useState(false);

  const tomorrow = addYmdDays(today, 1);
  const { from, to } = { today: { from: today, to: today }, tomorrow: { from: tomorrow, to: tomorrow }, weekend: thisWeekend(today), range }[when];
  const days = daysInRange(from, to);
  const courtIds = all.filter((id) => ticked.includes(id));
  const ready = days > 0 && days <= MOST_DAYS && courtIds.length > 0 && (how !== "special" || dayProblem([times]) === null);
  const inWords = (a: string, b: string) => dateRangeInWords(a, b, today, locale);

  /** Any change to the form is a different question. */
  const change = (apply: () => void) => {
    apply();
    setAsked(null);
  };

  const save = async (replace: boolean) => {
    setAsked(null);
    setSaved(null);
    await run(async () => {
      const rule = how === "special" ? { closed: false, ...times } : { closed: true };
      try {
        setSaved(await apiV1<SavedCourts>(`/api/v1/orgs/${orgId}/venues/${venueId}/dates`, { method: "PUT", json: { court_ids: courtIds, from, to, rule, ...(replace ? { replace } : {}) } }));
      } catch (err) {
        if (!(err instanceof ApiV1Error) || err.code !== "SPECIAL_OPENING_EXISTS") throw err;
        setAsked(err.extra.dates as string[]);
        return false;
      }
    }, msg(how === "special" ? "venues.closures.savedOpen" : "venues.closures.savedClosed", { dates: inWords(from, to) }));
  };

  /** Takes the closures and special times of these courts away on these days: their usual hours count again. */
  const clear = async (court_ids: string[], first: string, last: string, done: string) => {
    setAsked(null);
    setSaved(null);
    await run(async () => setSaved(await apiV1<SavedCourts>(`/api/v1/orgs/${orgId}/venues/${venueId}/dates`, { method: "DELETE", json: { court_ids, from: first, to: last } })), done);
  };

  const submit = () =>
    how === "usual" ? clear(courtIds, from, to, msg("venues.closures.savedUsual", { dates: inWords(from, to) })) : save(false);

  if (active.length === 0) return <p className="card p-6 text-center text-sm text-slate-500">{msg("venues.courts.empty")}</p>;

  const dates = venueDates(active);
  const upcoming = dates.filter((d) => d.to >= today);
  const past = dates.filter((d) => d.to < today).reverse();
  const groups = [
    { title: msg("venues.page.thisWeek"), rows: upcoming.filter((d) => d.from <= weekEnd(today)) },
    { title: msg("venues.closures.later"), rows: upcoming.filter((d) => d.from > weekEnd(today)) },
    { title: msg("venues.closures.past"), rows: showPast ? past : [] },
  ].filter((g) => g.rows.length > 0);

  return (
    <div className="space-y-4">
      <WriteNotice notice={notice} error={error} />
      <OutsideHours saved={saved} />
      <div className={`grid items-start gap-6 ${canEdit ? "md:grid-cols-2" : ""}`}>
        {canEdit && (
          <section className="card space-y-5 p-4 sm:p-5">
            <h2 className="font-semibold text-slate-900">{msg("venues.page.closeCourts")}</h2>

            <Group legend={msg("venues.closures.when")}>
              {(["today", "tomorrow", "weekend", "range"] as const).map((value) => (
                <Choice key={value} type="radio" name="when" value={value} checked={when === value} onChange={() => change(() => setWhen(value))}>
                  {msg(`venues.closures.${value}`)}
                </Choice>
              ))}
              {when === "range" && (
                <div className="grid w-full gap-3 sm:grid-cols-2">
                  <DateTimeField
                    kind="date"
                    label={msg("venues.closures.from")}
                    value={range.from}
                    onChange={(day) => change(() => setRange({ ...range, from: day }))}
                  />
                  <DateTimeField
                    kind="date"
                    label={msg("venues.closures.to")}
                    value={range.to}
                    onChange={(day) => change(() => setRange({ ...range, to: day }))}
                  />
                </div>
              )}
              <p className={`w-full text-sm ${days > 0 && days <= MOST_DAYS ? "text-slate-500" : "text-amber-800"}`}>
                {days > MOST_DAYS
                  ? msg("venues.closures.longRange", { days: MOST_DAYS })
                  : days > 0
                    ? inWords(from, to)
                    : range.from && range.to
                      ? msg("venues.closures.badRange")
                      : null}
              </p>
            </Group>

            <Group legend={msg("venues.closures.which")}>
              {active.length > 1 && (
                <Choice
                  type="checkbox"
                  name="courts"
                  value="all"
                  checked={courtIds.length === all.length}
                  onChange={() => change(() => setTicked(courtIds.length === all.length ? [] : all))}
                >
                  {msg("venues.allCourts", { count: all.length })}
                </Choice>
              )}
              {active.map((court) => (
                <Choice
                  key={court.id}
                  type="checkbox"
                  name="courts"
                  value={court.id}
                  checked={ticked.includes(court.id)}
                  onChange={() =>
                    change(() => setTicked(ticked.includes(court.id) ? ticked.filter((id) => id !== court.id) : [...ticked, court.id]))
                  }
                >
                  {court.name}
                </Choice>
              ))}
            </Group>

            <Group legend={msg("venues.closures.how")}>
              <Choice type="radio" name="how" value="closed" checked={how === "closed"} onChange={() => change(() => setHow("closed"))}>
                {msg("venues.calendar.exceptionClosed")}
              </Choice>
              <Choice type="radio" name="how" value="special" checked={how === "special"} onChange={() => change(() => setHow("special"))}>
                {msg("venues.closures.special")}
              </Choice>
              <Choice type="radio" name="how" value="usual" checked={how === "usual"} onChange={() => change(() => setHow("usual"))}>
                {msg("venues.closures.usual")}
              </Choice>
              {how === "usual" && <p className="w-full text-sm text-slate-500">{msg("venues.closures.usualNote")}</p>}
              {how === "special" && (
                <div className="flex w-full flex-wrap gap-2">
                  <TimeChips
                    single
                    of={msg("venues.closures.special")}
                    ranges={[times]}
                    onChange={([next]) => change(() => setTimes(next!))}
                    open={picking}
                    onOpen={setPicking}
                  />
                  <p className={`order-last w-full text-sm ${dayProblem([times]) ? "text-amber-800" : "text-slate-500"}`}>
                    {msg(dayProblem([times]) ? "venues.times.orderWarning" : "venues.closures.specialNote")}
                  </p>
                </div>
              )}
            </Group>

            {asked ? (
              <div role="alert" data-testid="closures-ask" className="space-y-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                <p>{msg("venues.closures.ask", { dates: daysInWords(asked, today, locale) })}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" data-testid="closures-replace" disabled={busy} onClick={() => save(true)} className="btn btn-primary min-h-11">
                    {msg("venues.closures.replace")}
                  </button>
                  {/* The submit button that had the focus is gone: it lands on the answer that changes nothing. */}
                  <button type="button" autoFocus data-testid="closures-keep" onClick={() => setAsked(null)} className="btn btn-ghost min-h-11">
                    {msg("venues.closures.keep")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-white max-md:sticky max-md:bottom-0 max-md:z-10 max-md:border-t max-md:border-slate-100 max-md:py-3">
                <button
                  type="button"
                  data-testid="closures-submit"
                  disabled={busy || !ready}
                  onClick={submit}
                  className="btn btn-primary min-h-11 w-full"
                >
                  {plural(SUBMIT[how], courtIds.length)}
                </button>
              </div>
            )}
          </section>
        )}

        <section className="card space-y-4 p-4 sm:p-5">
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">{msg("venues.closures.upcoming")}</h2>
            {past.length > 0 && (
              <ToggleSwitch checked={showPast} onChange={setShowPast} testId="closures-show-past">
                {msg("venues.closures.showPast")}
              </ToggleSwitch>
            )}
          </div>
          {upcoming.length === 0 && <p className="text-sm text-slate-500">{msg("venues.closures.none")}</p>}
          {groups.map((group) => (
            <div key={group.title}>
              <h3 className="border-b border-slate-100 pb-1 text-sm font-medium text-slate-500">{group.title}</h3>
              <ul className="divide-y divide-slate-100">
                {group.rows.map((row) => {
                  // Under way already: what has passed stays on record.
                  const since = row.to >= today && row.from < today ? today : row.from;
                  return (
                    <DatesRow
                      key={`${row.from} ${row.courtIds[0]}`}
                      dates={row}
                      days={inWords(row.from, row.to)}
                      what={datesInWords(row, active, msg, locale)}
                      busy={busy}
                      onRemove={
                        canEdit
                          ? () => clear(row.courtIds, since, row.to, msg("venues.closures.removed", { dates: inWords(since, row.to) }))
                          : undefined
                      }
                    />
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

export function DatesRow({
  dates,
  days,
  what,
  busy,
  onRemove,
}: {
  dates: VenueDates;
  days: string;
  what: string;
  busy: boolean;
  onRemove?: () => Promise<void>;
}) {
  const msg = useMsg();
  return (
    <li data-testid="venue-dates" data-from={dates.from} data-to={dates.to} className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0 text-sm">
        <p className="font-semibold text-slate-900">{days}</p>
        <p className="break-words tabular-nums text-slate-600">{what}</p>
      </div>
      {onRemove && (
        <button
          type="button"
          disabled={busy}
          aria-label={msg("venues.closures.removeFor", { dates: days, what })}
          onClick={onRemove}
          className="btn btn-ghost min-h-11 shrink-0 px-3 text-xs"
        >
          {msg("venues.closures.remove")}
        </button>
      )}
    </li>
  );
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 [min-inline-size:0]">
      <legend className="label">{legend}</legend>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </fieldset>
  );
}

/** A native radio or checkbox drawn as a chip: arrows, Space and a screen reader work as they do on any form. */
function Choice({
  type,
  name,
  value,
  checked,
  onChange,
  children,
}: {
  type: "radio" | "checkbox";
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  return (
    <label
      className={`relative inline-flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-medium has-focus-visible:ring-2 has-focus-visible:ring-purple-400 ${
        checked ? "border-purple-600 bg-purple-50 text-purple-800" : "border-slate-200 bg-white text-slate-600"
      }`}
    >
      <input type={type} name={name} value={value} checked={checked} onChange={onChange} className="h-4 w-4 shrink-0 accent-purple-600" />
      <span className="min-w-0 break-words">{children}</span>
    </label>
  );
}
