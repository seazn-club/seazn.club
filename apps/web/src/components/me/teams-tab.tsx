// /me's Teams tab: every team and draw the player is in. Moved here from the page as it was (player home redesign, task 1);
// the empty line is new, because on its own tab an absent list would be a blank one.
import { t } from "@/lib/i18n";
import type { Dict } from "@/lib/i18n-constants";
import type { MyTeam } from "@/server/usecases/me";

export function TeamsTab({ ui, teams }: { ui: Dict; teams: readonly MyTeam[] }) {
  if (teams.length === 0) return <p className="card p-6 text-sm text-slate-500">{t(ui, "me.teams.empty")}</p>;
  return (
    <section className="mb-8">
      <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">
        {t(ui, "me.teams.title")}
      </h2>
      <ul className="flex flex-wrap gap-2">
        {teams.map((t) => (
          <li
            key={t.entrant_id}
            className="rounded-full border border-slate-200 bg-surface px-3 py-1.5 text-xs text-slate-600"
          >
            <span className="font-medium text-slate-800">{t.entrant_name}</span>{" "}
            · {t.division_name} · {t.org_name}
          </li>
        ))}
      </ul>
    </section>
  );
}
