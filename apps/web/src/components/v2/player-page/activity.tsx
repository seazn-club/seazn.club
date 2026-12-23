// What a player has done, on their own page: the next match, the latest ones, their teams and the competitions they entered. There are no
// totals here. Every match, team and competition opens the organiser's own page for it.
import type { ReactNode } from "react";
import Link from "@/components/ui/console-link";
import { fmtPublicDate, fmtPublicTime } from "@/lib/format";
import { t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { routes } from "@/lib/routes";
import type { PersonMatch, PersonPage } from "@/server/usecases/person-page";

const ROW_LINK = "px-4 py-3 transition hover:bg-purple-50";
const DAY = { day: "numeric", month: "short", year: "numeric" } as const;

export function PlayerActivity({
  orgSlug,
  playerName,
  page,
  tz,
  locale,
  ui,
}: {
  orgSlug: string;
  playerName: string;
  page: PersonPage;
  /** The organisation's zone: a match is on the day it is on where it is played. */
  tz: string;
  locale: Locale;
  ui: Dict;
}) {
  const hrefOf = (m: PersonMatch) => routes.fixture(orgSlug, m.competitionSlug, m.divisionSlug, m.fixtureNo);
  const opponentOf = (m: PersonMatch) => (m.opponent === null ? t(ui, "persons.page.noOpponent") : t(ui, "persons.page.vs", { name: m.opponent }));
  const whereOf = (m: PersonMatch) => `${m.divisionName}, ${m.competitionName}`;
  const { next } = page;
  return (
    <div className="mt-8 grid gap-8 md:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0 space-y-8">
        <Section id="next" title={t(ui, "persons.page.next")} empty={next === null && t(ui, "persons.page.noNext")}>
          {next && (
            <Link
              href={hrefOf(next)}
              className="block rounded-2xl border border-purple-200 bg-purple-50 px-4 py-3 transition hover:border-purple-400"
            >
              <span className="block text-sm font-semibold text-purple-800">
                {fmtPublicDate(locale, tz, next.scheduledAt, { weekday: "short", ...DAY })}, {fmtPublicTime(locale, tz, next.scheduledAt)}
              </span>{" "}
              <span className="mt-1 block text-base font-medium text-slate-900 [overflow-wrap:anywhere]">{opponentOf(next)}</span>{" "}
              <span className="mt-0.5 block text-xs text-slate-600 [overflow-wrap:anywhere]">{whereOf(next)}</span>
            </Link>
          )}
        </Section>

        <Section id="recent" title={t(ui, "persons.page.recent")} empty={page.recent.length === 0 && t(ui, "persons.page.noRecent")}>
          <ul className="card divide-y divide-purple-100 overflow-hidden">
            {page.recent.map((m) => (
              <li key={m.fixtureId}>
                <Link href={hrefOf(m)} className={`${ROW_LINK} grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-0.5`}>
                  <span className="text-sm font-medium text-slate-900 [overflow-wrap:anywhere]">{opponentOf(m)}</span>{" "}
                  <span className="flex items-baseline justify-end gap-2">
                    {m.won !== null && (
                      <span className={`badge ${m.won ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                        {t(ui, m.won ? "persons.page.won" : "persons.page.lost")}
                      </span>
                    )}{" "}
                    {m.score !== null && <span className="text-sm font-semibold tabular-nums text-slate-900">{m.score}</span>}
                  </span>{" "}
                  {m.result !== null && <span className="col-span-2 text-xs text-slate-600 [overflow-wrap:anywhere]">{m.result}</span>}{" "}
                  <span className="text-xs text-slate-500 [overflow-wrap:anywhere]">{whereOf(m)}</span>{" "}
                  <span className="text-right text-xs text-slate-500">{fmtPublicDate(locale, tz, m.scheduledAt, DAY)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      <div className="min-w-0 space-y-8">
        <Section id="teams" title={t(ui, "persons.page.teams")} empty={page.teams.length === 0 && t(ui, "persons.page.noTeams")}>
          <ul className="card divide-y divide-purple-100 overflow-hidden">
            {page.teams.map((team) => (
              <li key={team.id}>
                <Link href={routes.directoryTeam(orgSlug, team.id)} className={`${ROW_LINK} block text-xs text-slate-500`}>
                  <span className="block text-sm font-medium text-slate-900 [overflow-wrap:anywhere]">{team.name}</span>{" "}
                  {team.club && <span className="block [overflow-wrap:anywhere]">{team.club.name}</span>}{" "}
                  {(team.squad_number !== null || team.is_captain) && (
                    <span className="mt-1 flex items-center gap-2">
                      {team.squad_number !== null && <span>{t(ui, "persons.page.squadNo", { n: team.squad_number })}</span>}{" "}
                      {team.is_captain && <span className="badge bg-purple-100 text-purple-700">{t(ui, "persons.page.captain")}</span>}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="entries" title={t(ui, "persons.page.entries")} empty={page.entries.length === 0 && t(ui, "persons.page.noEntries")}>
          <ul className="card divide-y divide-purple-100 overflow-hidden">
            {page.entries.map((e) => (
              <li key={e.entrant.id}>
                <Link href={routes.division(orgSlug, e.competition.slug, e.division.slug)} className={`${ROW_LINK} block text-xs text-slate-500`}>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 text-sm font-medium text-slate-900 [overflow-wrap:anywhere]">{e.division.name}</span>{" "}
                    {(e.status === "withdrawn" || e.status === "disqualified") && (
                      <span className="badge bg-amber-100 text-amber-800">{t(ui, `entrants.status.${e.status}`)}</span>
                    )}
                  </span>{" "}
                  <span className="block [overflow-wrap:anywhere]">{e.competition.name}</span>{" "}
                  {e.entrant.name !== playerName && (
                    <span className="block [overflow-wrap:anywhere]">{t(ui, "persons.page.enteredAs", { name: e.entrant.name })}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}

/** A heading and what is under it, or the line that says there is nothing. */
function Section({ id, title, empty, children }: { id: string; title: string; empty: string | false; children: ReactNode }) {
  return (
    <section aria-labelledby={`player-${id}`}>
      <h2 id={`player-${id}`} className="mb-2 text-base font-semibold text-slate-800">
        {title}
      </h2>{" "}
      {empty === false ? children : <p className="text-sm text-slate-500">{empty}</p>}
    </section>
  );
}
