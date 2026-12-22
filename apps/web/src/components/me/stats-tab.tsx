// /me's Stats tab (spec 2026-12-22 player home, Part 1): one card for each sport, the career totals over every division,
// competition and club the player was ever scored in, private ones included. A sport's divisions fold inside its card, so the
// totals and what they are made of are never side by side; where there is one division its numbers ARE the card's, so the card
// names it and nothing opens. What goes where is stats-model.ts's.
import Link from "next/link";
import { Fold } from "@/components/me/fold";
import { figuresLeft, statsBySport } from "@/components/me/stats-model";
import { plural, t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { routes } from "@/lib/routes";
import type { CareerSportStats, LabelledPlayerStat } from "@/server/player-stats";
import type { MyStatBlock } from "@/server/usecases/me";

export function StatsTab({
  ui,
  locale,
  career,
  stats,
}: {
  ui: Dict;
  locale: Locale;
  career: readonly CareerSportStats[];
  stats: readonly MyStatBlock[];
}) {
  return (
    <section className="mb-8" data-testid="me-career">
      {career.length === 0 ? (
        <p className="card p-6 text-sm text-slate-500" data-testid="me-career-empty">
          {t(ui, "me.career.empty")}
        </p>
      ) : (
        <ul className="space-y-3">
          {statsBySport(career, stats, locale).map(({ sport, divisions }) => (
            <li key={sport.sport_key} className="card overflow-hidden">
              <SportTotals sport={sport} ui={ui} locale={locale} />
              {divisions.length > 0 &&
                (sport.divisions === 1 ? (
                  <Divisions rows={divisions.map((d) => ({ division: d, figures: figuresLeft(sport, d) }))} ui={ui} />
                ) : (
                  <div className="border-t border-purple-100">
                    <Fold
                      testId={`me-sport-fold-${sport.sport_key}`}
                      about={headingId(sport)}
                      label={<span className="text-sm font-medium text-purple-700">{t(ui, "me.stats.byDivision")}</span>}
                    >
                      <Divisions rows={divisions.map((d) => ({ division: d, figures: d.metrics }))} ui={ui} />
                    </Fold>
                  </div>
                ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** How many figures a card sets large, in the order the sport declares them: every figure of most sports. Cricket, football and
 *  the hockeys go on to twenty and more, and those follow small. */
const LARGE = 6;

const headingId = (sport: CareerSportStats) => `me-sport-${sport.sport_key}`;

/** The sport, how much of it was played, and its figures added up. Audit 5.1: a played sport with no figure (a footballer who
 *  scored nothing, ruling 120; badminton, whose one figure can be the match count above) says so, never an empty list. */
function SportTotals({ sport, ui, locale }: { sport: CareerSportStats; ui: Dict; locale: Locale }) {
  return (
    <div data-testid={`career-sport-${sport.sport_key}`} className="p-4">
      <div className="md:flex md:items-baseline md:justify-between md:gap-4">
        <h2 id={headingId(sport)} className="text-base font-semibold text-slate-800 [overflow-wrap:anywhere]">
          {sport.sport_label}
        </h2>
        <p className="text-xs text-slate-500 max-md:mt-0.5">
          {[
            plural(ui, "career.matches", sport.matches, locale),
            plural(ui, "career.divisions", sport.divisions, locale),
            plural(ui, "career.variants", sport.variants, locale),
          ].join(", ")}
        </p>
      </div>
      {sport.metrics.length > 0 ? (
        <>
          <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
            {sport.metrics.slice(0, LARGE).map((m) => (
              <div key={m.key} className="flex flex-col-reverse justify-end">
                <dt className="text-xs text-slate-500">{m.label}</dt>
                <dd className="font-display text-2xl font-bold leading-tight tabular-nums text-slate-900">{m.value}</dd>
              </div>
            ))}
          </dl>
          <SmallFigures figures={sport.metrics.slice(LARGE)} className="mt-3" />
        </>
      ) : (
        <p className="mt-3 text-sm text-slate-500" data-testid="career-sport-no-stats">
          {t(ui, "me.career.noStats")}
        </p>
      )}
    </div>
  );
}

function SmallFigures({ figures, className }: { figures: readonly LabelledPlayerStat[]; className: string }) {
  if (figures.length === 0) return null;
  return (
    <dl className={`flex flex-wrap gap-x-4 gap-y-1 ${className}`}>
      {figures.map((m) => (
        <div key={m.key} className="flex items-baseline gap-1.5">
          <dt className="text-xs text-slate-500">{m.label}</dt>
          <dd className="text-sm font-semibold tabular-nums text-slate-800">{m.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Each division with its competition, its club and its figures. The link to the player's public card shows on the rule every
 *  public link to it uses (`public_card`). */
function Divisions({
  rows,
  ui,
}: {
  rows: readonly { division: MyStatBlock; figures: readonly LabelledPlayerStat[] }[];
  ui: Dict;
}) {
  return (
    <ul data-testid="me-sport-divisions">
      {rows.map(({ division: d, figures }) => (
        // A division's slug is its competition's, and a competition's its club's.
        <li
          key={`${d.person_id}:${d.org_slug}:${d.competition_slug}:${d.division_slug}`}
          className="border-t border-purple-100 px-4 py-3 [overflow-wrap:anywhere] md:flex md:items-center md:justify-between md:gap-4"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-800">{d.division_name}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              {d.competition_name} · {d.org_name}
            </p>
            <SmallFigures figures={figures} className="mt-1.5" />
          </div>
          {d.public_card && (
            <Link
              href={routes.publicPlayer(d.org_slug, d.competition_slug, d.person_id)}
              // The target is 44px tall, its words 20: on both layouts the rest sits in the row's own padding.
              className="-mb-2 inline-flex min-h-11 shrink-0 items-center text-sm font-medium text-purple-700 hover:underline md:-my-2"
            >
              {t(ui, "me.stats.publicProfile")}
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
