"use client";
// What a match on /me's Officiating tab says about itself: its sides, the reader's roles, where it is, and where each role stands.
// The next-match card, the day lists and the finished list all say it with these.
import { useDict, useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { rolesThat, standingOf, type OfficiatingMatch } from "@/components/me/officiating-model";
import { dayDateShort, dayLabel, dayLabelLong } from "@/lib/day-label";
import { fmtList } from "@/lib/format";
import { officialRolesText } from "@/lib/official-role-names";
import { intlLocaleFor } from "@/lib/public-date-locale";
import { resolveSlotLabel } from "@/lib/slot-label";

export const OFF_HEADING = "text-[15px] font-semibold text-slate-800";
/** A row of a list: time, match, controls side by side from `md`, under one another on a phone. */
export const OFF_ROW =
  "grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-purple-100 p-4 first:border-t-0 md:grid-cols-[6.5rem_minmax(0,1fr)_auto] md:items-center";

export function useOfficiatingWords() {
  const msg = useMsg();
  const dict = useDict();
  const locale = useLocaleOrDefault();
  const tag = intlLocaleFor(locale);
  const sides = (m: OfficiatingMatch) => ({
    home: m.home_name ?? resolveSlotLabel(m.home_slot_label, msg, "me.tbd"),
    away: m.away_name ?? resolveSlotLabel(m.away_slot_label, msg, "me.tbd"),
  });
  return {
    msg,
    locale,
    sides,
    match: (m: OfficiatingMatch) => `${sides(m).home} ${msg("schedule.vs")} ${sides(m).away}`,
    roles: (keys: readonly string[]) => officialRolesText(keys, dict, locale),
    list: (items: readonly string[]) => fmtList(locale, items),
    /** "Sunday 27 December", "Sun 27 Dec", "27 Dec". */
    day: (ymd: string) => dayLabelLong(ymd, tag),
    dayShort: (ymd: string) => dayLabel(ymd, tag),
    date: (ymd: string) => dayDateShort(ymd, tag),
  };
}

/** Both sides. One named in a seat she had already left (ruling 116) carries the entrant list's own word for it. */
export function MatchNames({ m, vsClassName }: { m: OfficiatingMatch; vsClassName: string }) {
  const { msg, sides } = useOfficiatingWords();
  const { home, away } = sides(m);
  const withdrawn = (
    <span data-testid="me-withdrawn" className="ml-1.5 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-xs font-normal text-slate-600">
      {msg("entrants.status.withdrawn")}
    </span>
  );
  return (
    <>
      {home}
      {m.home_withdrew && m.home_name !== null && withdrawn} <span className={vsClassName}>{msg("schedule.vs")}</span> {away}
      {m.away_withdrew && m.away_name !== null && withdrawn}
    </>
  );
}

/** The reader's roles and the place, then the competition and who runs it. `court` false where it is already in the big line. */
export function MatchDetails({ m, court = true }: { m: OfficiatingMatch; court?: boolean }) {
  const { roles } = useOfficiatingWords();
  // Two courts of one name carry their venue already: "Court 1 (Riverside)".
  const venue = m.venue_name !== null && m.court_name?.includes(m.venue_name) ? null : m.venue_name;
  return (
    <>
      <span className="block">
        {[roles(m.roles.map((r) => r.role_key)), court ? m.court_name : null, venue].filter(Boolean).join(", ")}
      </span>
      <span className="block">{[m.competition_name, m.division_name, m.org_name].join(", ")}</span>
    </>
  );
}

/** Where each role stands: "Umpire accepted", "Scorer: no answer yet". A match under a heading that says it already (`Accepted`)
 *  names them only when they differ; a finished one, which has no such heading, whenever a role was not accepted. */
export function RoleAnswers({ m, onDark = false, finished = false }: { m: OfficiatingMatch; onDark?: boolean; finished?: boolean }) {
  const { msg, roles } = useOfficiatingWords();
  const answers = (
    [
      ["accepted", "me.off.roles.accepted", onDark ? "text-lime-400" : "text-lime-800"],
      ["declined", "me.off.roles.declined", onDark ? "text-cream/70" : "text-slate-600"],
      ["pending", "me.off.roles.pending", "text-amber-800"],
    ] as const
  ).filter(([response]) => rolesThat(m, response).length > 0);
  if (answers.length < 2 && !(finished && standingOf(m) !== "accepted")) return null;
  return (
    <p data-testid="me-official-roles" className="mt-1 text-[13px] font-medium">
      {answers.map(([response, key, tone]) => (
        <span key={response} className={`block ${tone}`}>
          {msg(key, { roles: roles(rolesThat(m, response)) })}
        </span>
      ))}
    </p>
  );
}
