// The top of an official's page: who they are, what they do and how much is asked of them. What an editor can do with them is passed in as
// children.
import type { ReactNode } from "react";
import { Chip, OfficialAvatar, OfficialRoles } from "@/components/v2/officials-shared";
import { plural, t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { dateRangeInWords } from "@/lib/venue-dates";
import type { OfficialAssignment, OfficialPage } from "@/server/usecases/officials-console";

export function OfficialHeader({
  official,
  email,
  photo,
  toCome,
  locale,
  ui,
  children,
}: {
  official: Pick<OfficialPage["official"], "display_name" | "role_keys" | "entrant_id" | "max_per_day">;
  /** Contact information, for whoever manages the officials. */
  email: string | null;
  /** The address of their photo, when their record has one. */
  photo: string | null;
  /** How many matches they still have to do. */
  toCome: number;
  locale: Locale;
  ui: Dict;
  children?: ReactNode;
}) {
  const limit = official.max_per_day;
  return (
    <div className="card p-4 sm:p-6">
      <div className="flex items-start gap-4">
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="" className="h-14 w-14 shrink-0 rounded-full object-cover sm:h-20 sm:w-20" />
        ) : (
          <OfficialAvatar name={official.display_name} size="lg" />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <h1 className="page-title [overflow-wrap:anywhere]">{official.display_name}</h1>
          <OfficialRoles roles={official.role_keys} teamRef={official.entrant_id !== null} />
          {email && <p className="text-sm text-slate-600 [overflow-wrap:anywhere]">{email}</p>}
        </div>
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm font-medium text-slate-800 tabular-nums" data-testid="official-facts">
        <li>{plural(ui, "officials.page.toCome", toCome, locale, { count: toCome.toLocaleString(locale) })}</li>
        <li>{limit === null ? t(ui, "officials.page.noLimit") : t(ui, "officials.list.limit", { count: limit.toLocaleString(locale) })}</li>
      </ul>
      {children}
    </div>
  );
}

/** The matches on days they cannot come, a line for each day, before anything else on the page. */
export function OfficialClash({
  assignments,
  today,
  canEdit,
  locale,
  ui,
}: {
  assignments: readonly OfficialAssignment[];
  today: string;
  canEdit: boolean;
  locale: Locale;
  ui: Dict;
}) {
  const clashing = assignments.filter((a) => a.onBlockedDate);
  if (clashing.length === 0) return null;
  const days = [...new Set(clashing.map((a) => a.day!))];
  const count = (key: string, n: number) => plural(ui, key, n, locale, { count: n.toLocaleString(locale) });
  return (
    <section
      aria-labelledby="official-clash"
      data-testid="official-clash"
      className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
    >
      <h2 id="official-clash" className="font-semibold">
        {count("officials.page.clash", clashing.length)}
      </h2>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {days.map((day) => (
          <li key={day} className="flex items-center gap-2">
            <span>{dateRangeInWords(day, day, today, locale)}</span>
            <Chip tone="amber">{count("officials.page.matches", clashing.filter((a) => a.day === day).length)}</Chip>
          </li>
        ))}
      </ul>
      {canEdit && <p className="mt-2">{t(ui, "officials.page.clash.hint")}</p>}
    </section>
  );
}
