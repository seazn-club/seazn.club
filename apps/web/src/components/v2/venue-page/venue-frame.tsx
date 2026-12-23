// What a venue's three tabs share: the way back, the venue today, and the tabs. A server component: "today" is the organisation's day
// when the page is made, and the words are in the reader's language.
import type { ReactNode } from "react";
import { BackLink } from "@/components/back-link";
import Link from "@/components/ui/console-link";
import { ScrollActiveTabIntoView } from "@/components/ui/scroll-active-tab-into-view";
import { ScrollHintX } from "@/components/ui/scroll-hint-x";
import { courtsInWords, datesInWords, openTodayWords, weekLines, type Say } from "@/components/v2/venue-page/hours-words";
import { TodayMap } from "@/components/v2/venue-page/today-map";
import { VenueHeader } from "@/components/v2/venue-page/venue-header";
import { getDictionary, plural, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { routes } from "@/lib/routes";
import { resolveVenueTz } from "@/lib/tz";
import { dateRangeInWords, venueDates, weekEnd } from "@/lib/venue-dates";
import { hourGroups, sharedWeek } from "@/lib/venue-hours";
import { openOn, openTogether } from "@/lib/venue-opening";
import { zonedDateInput } from "@/lib/zoned-datetime";
import type { VenueWithCourts } from "@/server/usecases/venues";

export type VenueTab = "courts" | "hours" | "closures";

export async function VenueFrame({
  venue,
  org,
  orgId,
  canEdit,
  tab,
  children,
}: {
  venue: VenueWithCourts;
  org: { slug: string; timezone?: string | null };
  orgId: string;
  canEdit: boolean;
  tab: VenueTab;
  children: ReactNode;
}) {
  const locale = await resolveLocale();
  const ui = await getDictionary(locale, "ui");
  const say: Say = (key, vars) => t(ui, key, vars);
  const tz = resolveVenueTz(org.timezone);
  const now = new Date();
  const today = zonedDateInput(now, tz);

  const courts = venue.courts.filter((c) => !c.archived_at);
  const archived = venue.archived_at !== null;
  const open = courts.map((c) => openOn(c, today, tz));
  const upcoming = venueDates(courts).filter((d) => d.to >= today);
  const thisWeek = upcoming.filter((d) => d.from <= weekEnd(today));
  const closures = thisWeek.filter((d) => d.closed).length;
  const own = new Set(sharedWeek(courts).exceptions);
  const change = canEdit && !archived;

  const tabs: { id: VenueTab; label: string; count?: number }[] = [
    { id: "courts", label: say("venues.tab.courts"), count: courts.length },
    { id: "hours", label: say("venues.tab.hours") },
    { id: "closures", label: say("venues.tab.closures"), count: upcoming.length },
  ];

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <BackLink href={routes.orgDirectory(org.slug, "venues")} label={say("directory.tab.venues")} className="min-h-11" />
      <section className="card mb-6">
        <VenueHeader
          venue={{ id: venue.id, name: venue.name, address: venue.address, archived }}
          orgId={orgId}
          orgSlug={org.slug}
          canEdit={canEdit}
          compact={tab !== "courts"}
          facts={
            courts.length === 0
              ? [say("venues.header.noCourts")]
              : [
                  plural(ui, "venues.header.courts", courts.length, locale),
                  openTodayWords(openTogether(open), say, locale),
                  ...(closures > 0 ? [plural(ui, "venues.week.closures", closures, locale)] : []),
                ]
          }
        />
        {courts.length > 0 && (
          <div
            className={`grid gap-6 border-t border-slate-100 p-4 sm:p-5 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] ${tab === "courts" ? "" : "max-md:hidden"}`}
          >
            <div className="min-w-0 space-y-2">
              <h2 className="font-semibold text-slate-900">
                {say("venues.page.today", { date: dateRangeInWords(today, today, today, locale) })}
              </h2>
              <TodayMap
                courts={courts.map((c, i) => ({ id: c.id, name: c.name, open: open[i]!, hasHours: c.hours.length > 0 }))}
                today={today}
                now={now.getTime()}
                tz={tz}
              />
            </div>
            <div className="min-w-0 space-y-5 text-sm">
              <div className="space-y-2">
                <h2 className="font-semibold text-slate-900">{say("venues.calendar.weeklyHours")}</h2>
                <ul className="space-y-2">
                  {hourGroups(courts).map((group) => {
                    const named = courtsInWords(group.courtIds, courts, say, locale);
                    return (
                      <li key={group.courtIds[0]} className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="break-words font-medium text-slate-800">{named}</p>
                          {weekLines(group.hours, say, locale).map((line) => (
                            <p key={line} className="tabular-nums text-slate-600">
                              {line}
                            </p>
                          ))}
                        </div>
                        {change && (
                          <Link
                            href={routes.directoryVenue(org.slug, venue.id, "hours", own.has(group.courtIds[0]!) ? group.courtIds[0] : undefined)}
                            aria-label={say("venues.page.editHoursOf", { courts: named })}
                            className="-my-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center px-2 font-medium text-purple-700 underline"
                          >
                            {say("venues.page.edit")}
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
              <div className="space-y-2">
                <h2 className="font-semibold text-slate-900">{say("venues.page.thisWeek")}</h2>
                {thisWeek.length === 0 ? (
                  <p className="text-slate-500">{say("venues.page.noClosures")}</p>
                ) : (
                  <ul className="space-y-2">
                    {thisWeek.map((d) => (
                      <li key={`${d.from} ${d.courtIds[0]}`}>
                        <p className="font-medium text-slate-800">{dateRangeInWords(d.from, d.to, today, locale)}</p>
                        <p className={d.closed ? "text-red-700" : "text-slate-600"}>{datesInWords(d, courts, say, locale)}</p>
                      </li>
                    ))}
                  </ul>
                )}
                {upcoming.length > thisWeek.length && (
                  <Link
                    href={routes.directoryVenue(org.slug, venue.id, "closures")}
                    className="-ml-2 inline-flex min-h-11 items-center px-2 font-medium text-purple-700 underline"
                  >
                    {say("venues.page.seeAll")}
                  </Link>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      <ScrollActiveTabIntoView>
        <nav className="mb-6 border-b border-slate-200" aria-label={say("venues.page.sections")}>
          <ScrollHintX label={say("venues.page.sections")} className="scroll-x whitespace-nowrap">
            {/* As wide as its tabs, so the hint sees them grow. */}
            <div className="flex w-max gap-1">
              {tabs.map(({ id, label, count }) => (
                <Link
                  key={id}
                  href={routes.directoryVenue(org.slug, venue.id, id === "courts" ? undefined : id)}
                  aria-current={id === tab ? "page" : undefined}
                  className={`flex min-h-11 items-center gap-1.5 border-b-2 px-4 py-2 text-sm font-medium transition max-sm:px-3 ${
                    id === tab ? "border-purple-600 text-purple-700" : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {label}
                  {!!count && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs tabular-nums text-slate-600">{count}</span>}
                </Link>
              ))}
            </div>
          </ScrollHintX>
        </nav>
      </ScrollActiveTabIntoView>
      {children}
    </main>
  );
}
