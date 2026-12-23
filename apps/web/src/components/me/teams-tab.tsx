// /me's Teams tab (spec 2026-12-22 player home, Part 1): the teams and pairs the player is in, under their club. What they
// entered alone is the same line over and over, their own name, so a club has one row for all of it, which opens the list.
import { Fold } from "@/components/me/fold";
import { teamsByClub } from "@/components/me/teams-model";
import { plural, t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import type { MyTeam } from "@/server/usecases/me";

const ROW = "border-t border-purple-100 px-4 py-2.5 first:border-t-0";

export function TeamsTab({ ui, locale, teams }: { ui: Dict; locale: Locale; teams: readonly MyTeam[] }) {
  if (teams.length === 0) return <p className="card p-6 text-sm text-slate-500">{t(ui, "me.teams.empty")}</p>;
  return (
    <>
      {teamsByClub(teams).map((club) => (
        <section key={club.org_id} data-testid="me-club-teams" className="mb-8">
          <h2 id={headingId(club)} className="mb-2 text-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">
            {club.org_name}
          </h2>
          <div className="card overflow-hidden">
            {club.teams.length > 0 && (
              <ul>
                {club.teams.map((team) => (
                  <li key={team.entrant_id} className={ROW}>
                    <Lines title={team.entrant_name} detail={`${team.division_name} · ${team.competition_name}`} />
                  </li>
                ))}
              </ul>
            )}
            {club.alone.length > 0 && (
              <div className={club.teams.length > 0 ? "border-t border-purple-100" : ""}>
                <Alone entries={club.alone} about={headingId(club)} ui={ui} locale={locale} />
              </div>
            )}
          </div>
        </section>
      ))}
    </>
  );
}

const headingId = (club: { org_id: string }) => `me-club-${club.org_id}`;

function Alone({ entries, about, ui, locale }: { entries: readonly MyTeam[]; about: string; ui: Dict; locale: Locale }) {
  const [only, ...more] = entries;
  if (only && more.length === 0) {
    return (
      <div data-testid="me-teams-self" className="px-4 py-2.5">
        <Lines title={t(ui, "me.teams.self")} detail={`${only.division_name} · ${where(only)}`} />
      </div>
    );
  }
  return (
    <Fold
      testId="me-teams-self"
      about={about}
      label={<Lines title={t(ui, "me.teams.self")} detail={plural(ui, "career.divisions", entries.length, locale)} />}
    >
      <ul className="border-t border-purple-100 bg-slate-50">
        {entries.map((entry) => (
          <li key={entry.entrant_id} className={ROW}>
            <Lines title={entry.division_name} detail={where(entry)} />
          </li>
        ))}
      </ul>
    </Fold>
  );
}

/** The competition, after the name of the entry where the club entered them under another than the one it has on file. */
function where(entry: MyTeam): string {
  return entry.entrant_name === entry.person_name ? entry.competition_name : `${entry.entrant_name} · ${entry.competition_name}`;
}

/** Spans, because the fold puts the pair inside its button. Names wrap: nothing else on the page has them whole. */
function Lines({ title, detail }: { title: string; detail: string }) {
  return (
    <span className="block [overflow-wrap:anywhere]">
      <span className="block text-sm font-medium text-slate-800">{title}</span>{" "}
      <span className="mt-0.5 block text-xs text-slate-500">{detail}</span>
    </span>
  );
}
