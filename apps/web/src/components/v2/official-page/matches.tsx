"use client";

// Everything an official still has to do, a day at a time, in every competition. Each match opens the schedule of its own division, which is
// where it is given to somebody else.
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { Section } from "@/components/v2/official-page/section";
import { useShowAll } from "@/components/v2/official-page/show-all";
import { Chip, roleWord } from "@/components/v2/officials-shared";
import { fmtPublicTime } from "@/lib/format";
import { routes } from "@/lib/routes";
import { dateRangeInWords } from "@/lib/venue-dates";
import type { OfficialAssignment } from "@/server/usecases/officials-console";

/** How many a page opens with, and every later one that is on a day they cannot come: the warning at the top speaks of those. */
export const FIRST_MATCHES = 10;

export function OfficialMatches({
  orgSlug,
  assignments,
  today,
  tz,
}: {
  orgSlug: string;
  /** Soonest first, the ones with no time yet last. */
  assignments: OfficialAssignment[];
  today: string;
  /** The organisation's zone. */
  tz: string;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const total = assignments.length;
  const { shown, button } = useShowAll(
    assignments,
    FIRST_MATCHES,
    plural("officials.page.showMatches", total, { count: total.toLocaleString(locale) }),
    (match) => match.onBlockedDate,
  );
  const days: { day: string | null; matches: OfficialAssignment[] }[] = [];
  for (const match of shown) {
    const last = days.at(-1);
    if (last && last.day === match.day) last.matches.push(match);
    else days.push({ day: match.day, matches: [match] });
  }
  return (
    <Section id="matches" title={msg("officials.page.matches.title")}>
      <p className="mb-3 text-sm text-slate-500">{msg(total === 0 ? "officials.page.matches.none" : "officials.page.matches.hint")}</p>
      <div className="space-y-4">
        {days.map(({ day, matches }) => (
          <div key={day ?? "none"}>
            <h3 className="mb-1 flex flex-wrap items-center gap-2 text-sm font-medium text-slate-700">
              {day === null ? msg("officials.page.noTime") : dateRangeInWords(day, day, today, locale)}
              {matches[0]!.onBlockedDate && <Chip tone="amber">{msg("officials.page.unavailableThatDay")}</Chip>}
            </h3>
            <ul className="card divide-y divide-purple-100 overflow-hidden">
              {matches.map((m) => (
                <li key={m.fixtureId} data-testid="official-match">
                  <Link
                    href={routes.divisionSchedule(orgSlug, m.competitionSlug, m.divisionSlug)}
                    className="flex min-h-11 gap-3 px-4 py-3 transition hover:bg-purple-50"
                  >
                    {m.scheduledAt && (
                      <span className="w-11 shrink-0 text-sm font-semibold tabular-nums text-purple-800">{fmtPublicTime(locale, tz, m.scheduledAt)}</span>
                    )}{" "}
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <span className="block text-sm font-medium text-slate-900">{m.title}</span>{" "}
                      <span className="mt-0.5 block text-xs text-slate-500">
                        {m.divisionName}, {m.competitionName}
                      </span>{" "}
                      <span className="mt-1 flex flex-wrap gap-1">
                        {m.roles.map((role) => (
                          <Chip key={role.key} tone={role.accepted ? "purple" : "plain"}>
                            <span className="capitalize">{roleWord(role.key)}</span>
                            {!role.accepted && ` (${msg("officials.page.notAnswered")})`}
                          </Chip>
                        ))}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {button}
    </Section>
  );
}
