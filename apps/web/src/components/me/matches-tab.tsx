// /me's Matches tab (spec 2026-12-22 player home, Part 1): the next match, the others that have a date, the ones waiting for a
// date, recent results, and the quick matches this account saved. What goes where is matches-model.ts's.
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { meEmptyState } from "@/app/me/me-empty-state";
import { Zoned } from "@/components/client-time";
import { groupUpcoming, publicMatchPage, UNDATED_ON_PHONE } from "@/components/me/matches-model";
import { meTabHref } from "@/components/me/me-tabs-model";
import { NextSteps, type NextStep } from "@/components/me/next-steps";
import { RsvpControl } from "@/components/me/rsvp-control";
import { UndatedList } from "@/components/me/undated-list";
import { QuickMatchMyList, type MyQuickMatchItem } from "@/components/quick-match/my-list";
import { creditsNobody, forfeitLedgerOfReason, forfeitLoserStatuses } from "@/lib/forfeit-tag";
import { headlineFrom } from "@/lib/headline-from";
import { t } from "@/lib/i18n";
import type { Dict } from "@/lib/i18n-constants";
import { outcomeTagWords } from "@/lib/outcome-text";
import type { MyFixture, MyResult } from "@/server/usecases/me";

/** W2a: a knockout match that ended level, held until the organiser settles it. */
const HELD_STATUS = "needs_decision";
const HEADING = "mb-2 text-xs font-medium uppercase tracking-wide text-slate-400";
const NO_MATCHES: ReadonlySet<string> = new Set();

export function MatchesTab({
  ui,
  upcoming,
  results,
  teamsCount,
  quickMatches,
  steps,
  ladderMatches = NO_MATCHES,
}: {
  ui: Dict;
  upcoming: readonly MyFixture[];
  results: readonly MyResult[];
  /** How many teams and draws the player is in: with none and no match, the line says so. */
  teamsCount: number;
  quickMatches: readonly MyQuickMatchItem[];
  /** What this account can do while it has no match. */
  steps: readonly NextStep[];
  /** The matches of the player's open ladder challenges, by id. Theirs is dealt with on the Ladders tab, so that is where the row goes. */
  ladderMatches?: ReadonlySet<string>;
}) {
  const { next, later, undated } = groupUpcoming(upcoming, results);
  const empty = meEmptyState(upcoming.length, results.length, teamsCount);
  return (
    <>
      {/* No match can also mean one whose results went with her place in a league, so the line is true of both. A saved quick match
          is something here: then only the steps show (quick match plan 3 T6, B26). */}
      {empty === "unrostered" && quickMatches.length === 0 && (
        <p className="card mb-6 p-6 text-sm text-slate-500">{t(ui, "me.empty")}</p>
      )}

      {empty === "rostered" && <p className="card mb-6 p-6 text-sm text-slate-500">{t(ui, "me.emptyRostered")}</p>}

      {empty !== null && <NextSteps steps={steps} ui={ui} />}

      {next ? (
        <section data-testid="me-next" className="app-empty-tile mb-8 rounded-2xl p-5 sm:p-6">
          <h2 className="app-eyebrow mb-3 !text-lime-400">{t(ui, "me.next.title")}</h2>
          {/* The second, local time is teal for a light page; on this card it takes the card's own ink. */}
          <p className="min-h-6 text-base font-medium text-cream [--tz-you:color-mix(in_srgb,var(--color-cream)_75%,transparent)] sm:min-h-7 sm:text-lg">
            <MatchTime f={next} ui={ui} />
          </p>
          <p className="app-display mt-1 text-2xl font-bold leading-tight text-cream [overflow-wrap:anywhere] sm:text-3xl">
            {next.entrant_name ?? t(ui, "me.tbd")} <span className="text-cream/50">{t(ui, "schedule.vs")}</span>{" "}
            {next.opponent_name ?? t(ui, "me.tbd")}
          </p>
          <p className="mt-1.5 text-sm text-cream/70 [overflow-wrap:anywhere]">
            {contextOf(next)}
            {next.venue_name ? ` · ${next.venue_name}` : ""}
            {next.court_name ? ` · ${next.court_name}` : ""}
          </p>
          {publicHref(next) && (
            <Link
              href={publicHref(next)!}
              className="inline-flex min-h-11 items-center text-sm text-lime-400 underline decoration-lime-400/40 underline-offset-2 hover:decoration-lime-400"
            >
              {t(ui, "me.matchPage")}
            </Link>
          )}
          {asksForAnswer(next) ? (
            <div className="mt-3">
              {/* Keyed: when another match becomes the next one, it starts from its own answer. */}
              <RsvpControl
                key={`${next.id}:${next.person_id}`}
                fixtureId={next.id}
                initial={next.availability}
                checkedInAt={next.checked_in_at}
                onDark
              />
            </div>
          ) : (
            <CheckedIn f={next} ui={ui} />
          )}
        </section>
      ) : (
        undated.length > 0 && (
          <p data-testid="me-next-undated" className="card mb-8 p-4 text-sm text-slate-600">
            {t(ui, "me.next.undated")}
          </p>
        )
      )}

      {later.length > 0 && (
        <section data-testid="me-later" className="mb-8">
          <h2 className={HEADING}>{t(ui, "me.upcoming.title")}</h2>
          <ul className="space-y-2">
            {later.map((f) => (
              <li key={`${f.id}:${f.person_id}`} className="card p-4">
                <p className="min-h-4 text-xs font-medium text-slate-600">
                  <MatchTime f={f} ui={ui} />
                </p>
                <p className="mt-0.5 text-sm font-medium text-slate-800 [overflow-wrap:anywhere]">
                  {f.entrant_name ?? t(ui, "me.tbd")} <span className="text-slate-400">{t(ui, "schedule.vs")}</span>{" "}
                  {f.opponent_name ?? t(ui, "me.tbd")}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 [overflow-wrap:anywhere]">
                  {contextOf(f)}
                  {f.venue_name ? ` · ${f.venue_name}` : ""}
                </p>
                {publicHref(f) && (
                  <Link
                    href={publicHref(f)!}
                    className="inline-flex min-h-11 items-center text-sm text-purple-600 hover:underline"
                  >
                    {t(ui, "me.matchPage")}
                  </Link>
                )}
                {asksForAnswer(f) ? (
                  <div className="mt-2">
                    <RsvpControl
                      fixtureId={f.id}
                      initial={f.availability}
                      checkedInAt={f.checked_in_at}
                    />
                  </div>
                ) : (
                  <CheckedIn f={f} ui={ui} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* An answer needs a day to be about: none is asked here, and one already given shows again once the match has a date. */}
      {undated.length > 0 && (
        <section data-testid="me-undated" className="mb-8">
          <h2 className={HEADING}>{t(ui, "me.undated.title", { count: undated.length })}</h2>
          <UndatedList
            rows={undated.map((f) => ({ key: `${f.id}:${f.person_id}`, row: <UndatedRow f={f} href={ladderMatches.has(f.id) ? meTabHref("ladders") : publicHref(f)} ui={ui} /> }))}
            moreLabel={t(ui, "me.undated.more", { count: undated.length - UNDATED_ON_PHONE })}
            lessLabel={t(ui, "me.undated.less")}
          />
        </section>
      )}

      {results.length > 0 && (
        <section data-testid="me-results" className="mb-8">
          <h2 className={HEADING}>{t(ui, "me.results.title")}</h2>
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
                  {/* Played and level in a knockout: a bare "1 — 1" would read as a draw, and who goes on is the organiser's to say. */}
                  {r.status === HELD_STATUS && (
                    <p className="mt-1 text-xs font-medium text-slate-600">{t(ui, "score.status.needs_decision")}</p>
                  )}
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

function contextOf(f: MyFixture): string {
  return `${f.competition_name} · ${f.division_name} · ${f.org_name}`;
}

/** When the match is, in its venue's time, with the viewer's own under it where that differs. Written after hydration, so the
 *  line that holds it keeps its height (`min-h-*`) and nothing moves when it arrives. One with no date is here because it is
 *  being played, and says that much. */
function MatchTime({ f, ui }: { f: MyFixture; ui: Dict }) {
  if (f.scheduled_at === null) return t(ui, "me.started");
  return <Zoned value={f.scheduled_at} tz={f.venue_tz ?? "UTC"} mode="datetime" showZone you="subtitle" />;
}

/** One match waiting for a date: the other side leads, because a phone cuts the line and the player knows their own name. Their
 *  side is named only when it plays under another one (a team, a pair). The row is the link to `href` where there is one. */
function UndatedRow({ f, href, ui }: { f: MyFixture; href: string | null; ui: Dict }) {
  const side = f.entrant_name !== null && f.entrant_name !== f.person_name ? `${f.entrant_name} · ` : "";
  const line = (
    <>
      {/* On a phone the check-in goes under the names: beside them it would leave the other side three letters. */}
      <span className="flex min-w-0 flex-1 flex-col gap-1 md:flex-row md:items-center md:gap-3">
        <span className="min-w-0 md:flex-1">
          <span className="block truncate text-sm font-medium text-slate-800">
            <span className="text-slate-400">{t(ui, "schedule.vs")}</span> {f.opponent_name ?? t(ui, "me.tbd")}
          </span>
          <span className="mt-0.5 block truncate text-xs text-slate-500">
            {side}
            {contextOf(f)}
          </span>
        </span>
        {f.checked_in_at && (
          <span className="badge shrink-0 bg-lime-100 text-lime-800 max-md:self-start">{t(ui, "me.checkedin")}</span>
        )}
      </span>
    </>
  );
  const row = "flex min-h-14 min-w-0 items-center gap-3 px-4 py-2.5";
  if (href === null) return <div className={row}>{line}</div>;
  return (
    <Link href={href} className={`${row} hover:bg-purple-50 focus-visible:-outline-offset-2!`}>
      {line}
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-slate-400" />
    </Link>
  );
}

const publicHref = (f: MyFixture): string | null => publicMatchPage(f, f.id);

/** "Can you play?" is about a day, and it is over once the match has started. */
function asksForAnswer(f: MyFixture): boolean {
  return f.scheduled_at !== null && f.status !== "in_play";
}

/** The check-in of a match that asks for no answer: the control shows it beside the answers everywhere else. */
function CheckedIn({ f, ui }: { f: MyFixture; ui: Dict }) {
  if (f.checked_in_at === null) return null;
  return (
    <p className="mt-2">
      <span className="badge bg-lime-100 text-lime-800">{t(ui, "me.checkedin")}</span>
    </p>
  );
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
function tagWords(r: MyResult, ui: Dict) {
  // W3 T15 ruling 2: with the loser's status — a disqualified opponent's cascade walkover (reason `withdrew`) is named
  // the plain walkover, never a withdrawal. A player's page is no organiser surface: it reads as the public ones (I4).
  return outcomeTagWords(
    (key, vars) => t(ui, key, vars),
    r.outcome,
    forfeitLedgerOfReason(r.abandon_reason),
    r,
    forfeitLoserStatuses(r),
  );
}

/** Loop R2 N-5 — the score cell: the headline, then its house tag; a line with no stored headline prints the dash alone, since
 *  a tag beside nothing ("— w/o") gives a reason with no score for it to explain.
 *
 *  A headline need not hold a number. In letters it is how the line says who won ("W — L"), so it stays. Of dashes alone ("— — —",
 *  no ball bowled, won by walkover or not) it says nothing, so the tag stands alone. Where it already reads "W/O" (the generic
 *  sport's walkover) the tag would say that twice, so its full words are the hover text instead. */
function scoreLine(r: MyResult, ui: Dict): ReactNode {
  const score = headline(r);
  if (score === null) return "—";
  const tag = tagWords(r, ui);
  if (tag === null) return score;
  if (score.includes("W/O")) return <span title={tag.full}>{score}</span>;
  return (
    <>
      {/[\p{L}\p{N}]/u.test(score) && score}
      <span role="img" aria-label={tag.full} title={tag.full} className="ml-1.5 normal-case text-slate-500">
        {tag.word}
      </span>
    </>
  );
}

/** The line's two names in the order its score reads: hers first, unless her away score could not be turned. */
function sidesOf(r: MyResult): [string | null, string | null] {
  const stored = storedHeadline(r);
  const kept = !r.player_home && stored !== null && !creditsNobody(r.outcome) && headlineFrom(stored, "away") === null;
  return kept ? [r.opponent_name, r.entrant_name] : [r.entrant_name, r.opponent_name];
}
