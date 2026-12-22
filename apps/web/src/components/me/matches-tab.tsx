// /me's Matches tab: the next match, the rest coming up, recent results, and the quick matches this account saved. Moved here
// from the page as it was (player home redesign, task 1); the lines and their rules are unchanged.
import Link from "next/link";
import type { ReactNode } from "react";
import { meEmptyState } from "@/app/me/me-empty-state";
import { Zoned } from "@/components/client-time";
import { RsvpControl } from "@/components/me/rsvp-control";
import { QuickMatchMyList, type MyQuickMatchItem } from "@/components/quick-match/my-list";
import { creditsNobody, forfeitLedgerOfReason, forfeitLoserStatuses } from "@/lib/forfeit-tag";
import { headlineFrom } from "@/lib/headline-from";
import { t } from "@/lib/i18n";
import type { Dict } from "@/lib/i18n-constants";
import { outcomeTagWords } from "@/lib/outcome-text";
import { routes } from "@/lib/routes";
import type { MyFixture, MyResult } from "@/server/usecases/me";

export function MatchesTab({
  ui,
  upcoming,
  results,
  teamsCount,
  quickMatches,
}: {
  ui: Dict;
  upcoming: readonly MyFixture[];
  results: readonly MyResult[];
  /** How many teams and draws the player is in: with none and no match, the line says so. */
  teamsCount: number;
  quickMatches: readonly MyQuickMatchItem[];
}) {
  const [next, ...rest] = upcoming;
  const empty = meEmptyState(upcoming.length, results.length, teamsCount);
  return (
    <>
      {/* A saved quick match is something here: the tab is not empty (quick match plan 3 T6, B26). */}
      {empty === "unrostered" && quickMatches.length === 0 && (
        <p className="card flex min-h-[40vh] items-center justify-center p-6 text-center text-sm text-slate-500">
          {t(ui, "me.empty")}
        </p>
      )}

      {empty === "rostered" && <p className="card mb-8 p-6 text-sm text-slate-500">{t(ui, "me.emptyRostered")}</p>}

      {next && (
        <section className="app-empty-tile mb-8 rounded-2xl p-5 sm:p-6">
          <p className="app-eyebrow mb-3 !text-lime-400">{t(ui, "me.next.title")}</p>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="app-display text-2xl font-bold leading-tight text-cream sm:text-3xl">
                {next.entrant_name ?? t(ui, "me.tbd")}{" "}
                <span className="text-cream/50">{t(ui, "schedule.vs")}</span>{" "}
                {next.opponent_name ?? t(ui, "me.tbd")}
              </p>
              <p className="mt-1.5 text-sm text-cream/70">
                <FixtureContext f={next} />
                {next.venue_name ? ` · ${next.venue_name}` : ""}
                {next.court_name ? ` · ${next.court_name}` : ""}
              </p>
              <p className="mt-1 text-sm font-medium text-cream/90">
                {next.scheduled_at ? (
                  <Zoned
                    value={next.scheduled_at}
                    tz={next.venue_tz ?? "UTC"}
                    mode="datetime"
                    showZone
                    you="subtitle"
                  />
                ) : (
                  t(ui, "me.unscheduled")
                )}
              </p>
              {publicHref(next) && (
                <Link
                  href={publicHref(next)!}
                  className="mt-1 inline-block text-xs text-lime-400 underline decoration-lime-400/40 underline-offset-2 hover:decoration-lime-400"
                >
                  {t(ui, "me.matchPage")}
                </Link>
              )}
            </div>
            <div className="w-full sm:w-auto sm:min-w-[16rem]">
              <RsvpControl
                fixtureId={next.id}
                initial={next.availability}
                checkedInAt={next.checked_in_at}
                onDark
              />
            </div>
          </div>
        </section>
      )}

      {rest.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">
            {t(ui, "me.upcoming.title")}
          </h2>
          <ul className="space-y-2">
            {rest.map((f) => (
              <li key={`${f.id}:${f.person_id}`} className="card space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-800">
                      {f.entrant_name ?? t(ui, "me.tbd")} <span className="text-slate-400">{t(ui, "schedule.vs")}</span>{" "}
                      {f.opponent_name ?? t(ui, "me.tbd")}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      <FixtureContext f={f} />
                      {f.venue_name ? ` · ${f.venue_name}` : ""}
                    </p>
                    <p className="mt-0.5 text-xs font-medium text-slate-600">
                      {f.scheduled_at ? (
                        <Zoned
                          value={f.scheduled_at}
                          tz={f.venue_tz ?? "UTC"}
                          mode="datetime"
                          showZone
                          you="subtitle"
                        />
                      ) : (
                        t(ui, "me.unscheduled")
                      )}
                    </p>
                  </div>
                  {publicHref(f) && (
                    <Link
                      href={publicHref(f)!}
                      className="text-xs text-purple-600 hover:underline"
                    >
                      {t(ui, "me.matchPage")}
                    </Link>
                  )}
                </div>
                <RsvpControl
                  fixtureId={f.id}
                  initial={f.availability}
                  checkedInAt={f.checked_in_at}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {results.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">
            {t(ui, "me.results.title")}
          </h2>
          <ul className="space-y-2">
            {results.map((r) => (
              <li key={r.id} className="card flex flex-wrap items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-800">
                    {sidesOf(r)[0] ?? t(ui, "me.tbd")} <span className="text-slate-400">{t(ui, "schedule.vs")}</span>{" "}
                    {sidesOf(r)[1] ?? t(ui, "me.tbd")}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {r.competition_name} · {r.division_name} · {r.org_name}
                  </p>
                </div>
                {creditsNobody(r.outcome) ? (
                  // Design re-review N-1 — a double walkover credits nobody, but its stored summary carries 0 — 0
                  // (the console can finalize one): the line prints the house tag, muted, as a symbol named by the
                  // full words (`components/v2/outcome-tag-text.tsx`). The tag keeps its case on an INNER span:
                  // `.app-display` (globals.css) is unlayered and uppercases, so it beats a `normal-case` utility on
                  // the same element ("2× W/O" in the browser); on a child it is only inherited, and overridden.
                  <span className="app-display text-lg font-bold text-slate-500">
                    <span
                      role="img"
                      aria-label={t(ui, "forfeit.tagFull.doubleWalkover")}
                      title={t(ui, "forfeit.tagFull.doubleWalkover")}
                      className="normal-case"
                    >
                      {t(ui, "forfeit.tag.doubleWalkover")}
                    </span>
                  </span>
                ) : (
                  <span className="app-display text-lg font-bold text-slate-700">{scoreLine(r, ui)}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* The empty case first (B26): with no saved quick match the list renders nothing, no section and no heading. */}
      <QuickMatchMyList items={quickMatches} />
    </>
  );
}

function FixtureContext({ f }: { f: MyFixture }) {
  return (
    <>
      {f.competition_name} · {f.division_name} · {f.org_name}
    </>
  );
}

/** Spectator link — only competitions with a public page get one. */
function publicHref(f: MyFixture): string | null {
  if (f.competition_visibility !== "public" && f.competition_visibility !== "unlisted") return null;
  return routes.publicFixture(f.org_slug, f.competition_slug, f.division_slug, f.id);
}

/** The stored headline, home first. */
function storedHeadline(r: MyResult): string | null {
  const s = r.summary as { headline?: string } | null;
  return s?.headline ?? null;
}

/** Fix round 3 — the line names the player's side first, so its score is read from her side (`headlineFrom`): a
 *  walkover she won away from home reads "2 — 0", never the stored "0 — 2". A stored headline in no shape it can turn
 *  keeps the stored order, and the names follow it instead (`sidesOf`), so the line never pairs the two orders. */
function headline(r: MyResult): string | null {
  const stored = storedHeadline(r);
  if (stored === null) return null;
  return headlineFrom(stored, r.player_home ? "home" : "away") ?? stored;
}

/** Loop R M-11 — a credited result keeps its score and says why after it: the house tag ("w/o", "ret.", "Aband. ·
 *  DLS", UI-2) from `outcomeTagWords`, the one reader, over the row's outcome, its active abandon's reason and its
 *  seats, in the page's locale; nothing for a played result. Muted, a symbol named by the full words, its case kept on
 *  its own span (`.app-display` uppercases and is unlayered, re-review N-1). */
function resultTag(r: MyResult, ui: Dict): ReactNode {
  // W3 T15 ruling 2: with the loser's status — a disqualified opponent's cascade walkover (reason `withdrew`) is named
  // the plain walkover, never a withdrawal. A player's page is no organiser surface: it reads as the public ones (I4).
  const tag = outcomeTagWords(
    (key, vars) => t(ui, key, vars),
    r.outcome,
    forfeitLedgerOfReason(r.abandon_reason),
    r,
    forfeitLoserStatuses(r),
  );
  if (tag === null) return null;
  return (
    <span role="img" aria-label={tag.full} title={tag.full} className="ml-1.5 normal-case text-slate-500">
      {tag.word}
    </span>
  );
}

/** Loop R2 N-5 — the score cell: the headline, then its house tag (`resultTag`); a line with no stored headline prints
 *  the dash alone, since a tag beside nothing ("— w/o") gives a reason with no score for it to explain. */
function scoreLine(r: MyResult, ui: Dict): ReactNode {
  const score = headline(r);
  if (score === null) return "—";
  return (
    <>
      {score}
      {resultTag(r, ui)}
    </>
  );
}

/** The line's two names in the order its score reads: hers first, unless her away score could not be turned. */
function sidesOf(r: MyResult): [string | null, string | null] {
  const stored = storedHeadline(r);
  const kept = !r.player_home && stored !== null && !creditsNobody(r.outcome) && headlineFrom(stored, "away") === null;
  return kept ? [r.opponent_name, r.entrant_name] : [r.entrant_name, r.opponent_name];
}
