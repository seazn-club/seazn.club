// /me's Stats tab: the career by sport, then each division's own block. Moved here from the page as it was (player home
// redesign, task 1).
import Link from "next/link";
import { plural, t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { routes } from "@/lib/routes";
import type { listMyCareerStats, MyStatBlock } from "@/server/usecases/me";

export function StatsTab({
  ui,
  locale,
  career,
  stats,
}: {
  ui: Dict;
  locale: Locale;
  career: Awaited<ReturnType<typeof listMyCareerStats>>;
  stats: readonly MyStatBlock[];
}) {
  return (
    <>
      {/* S9/#418 — the Career section: one card per sport, summed across
          every division/competition/org the player has ever recorded
          stats in. ALWAYS renders (unlike the per-division block below,
          which disappears entirely when empty) — a career with zero
          sports is itself a state worth showing, not a layout gap. */}
      <section className="mb-8" data-testid="me-career">
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">
          {t(ui, "me.career.title")}
        </h2>
        {career.length === 0 ? (
          <p
            className="card p-6 text-sm text-slate-500"
            data-testid="me-career-empty"
          >
            {t(ui, "me.career.empty")}
          </p>
        ) : (
          <ul className="space-y-3">
            {career.map((c) => (
              <li
                key={c.sport_key}
                data-testid={`career-sport-${c.sport_key}`}
                className="card space-y-2 p-4"
              >
                <p className="text-sm font-medium text-slate-800">{c.sport_label}</p>
                <p className="text-xs text-slate-400">
                  {plural(ui, "career.divisions", c.divisions, locale)}
                  {" · "}
                  {plural(ui, "career.variants", c.variants, locale)}
                  {" · "}
                  {plural(ui, "career.matches", c.matches, locale)}
                </p>
                {/* Audit 5.1: a played sport with no figure (a footballer who scored nothing, ruling 120; badminton,
                    whose one figure is the match count above) says so in the empty-state words — never an empty
                    list. The section's own empty state is the pattern (`me-career-empty`, muted small text). */}
                {c.metrics.length > 0 ? (
                  <dl className="flex flex-wrap gap-x-6 gap-y-2">
                    {c.metrics.map((m) => (
                      <div key={m.key} className="min-w-16">
                        <dt className="text-[11px] uppercase tracking-wide text-slate-400">
                          {m.label}
                        </dt>
                        <dd className="font-display text-2xl font-bold tabular-nums text-slate-900">
                          {m.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="text-sm text-slate-500" data-testid="career-sport-no-stats">
                    {t(ui, "me.career.noStats")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* G6 — my stat blocks (PROMPT-65 self-view): every snapshot for my
          claimed persons, private competitions included; the public-profile
          link shows only on the rule every public link to the card uses
          (`public_card`, `playerLinkId`). */}
      {stats.length > 0 && (
        <section className="mb-8" data-testid="me-stats">
          <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">
            {t(ui, "me.stats.title")}
          </h2>
          <ul className="space-y-3">
            {stats.map((s) => {
              return (
                <li key={`${s.person_id}:${s.division_slug}`} className="card space-y-2 p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-medium text-slate-800">
                      {s.division_name} · {s.competition_name}
                      <span className="ml-1.5 text-xs text-slate-400">{s.org_name}</span>
                    </p>
                    {s.public_card && (
                      <Link
                        href={routes.publicPlayer(s.org_slug, s.competition_slug, s.person_id)}
                        className="text-xs font-medium text-purple-700 hover:underline"
                      >
                        {t(ui, "me.stats.publicProfile")}
                      </Link>
                    )}
                  </div>
                  <dl className="flex flex-wrap gap-x-6 gap-y-2">
                    {s.metrics.map((m) => (
                      <div key={m.key} className="min-w-16">
                        <dt className="text-[11px] uppercase tracking-wide text-slate-400">
                          {m.label}
                        </dt>
                        <dd className="font-display text-2xl font-bold tabular-nums text-slate-900">
                          {m.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
