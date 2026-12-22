"use client";
// Match Day's court in play (owner rulings 2026-12-22, court card Option A; mocks 2026-12-22_court-card-live-score_ccl01). One dark
// card, the same parts in the same places for every sport:
//
//   status   "In play" (the match's own status, in the public scoreboard's words) and the round's chip; a small "Live" beside it
//            only while a STREAM is on air - on Match Day, Live means a stream;
//   rows     each side on one line: its mark (who serves, bats or breaks; chess's colour), its name (one line, ending in an
//            ellipsis, the whole name in its title), its big figure;
//   line     ONE quiet line under the rows: where the match is (`courtCardScore`, lib/match-day/court-card-score.ts: one rule per
//            sport, the engine's own summary in the product's existing words);
//   button   Open pad (Open match for a view-only reader), the card's one way into the match.
//
// The division leaves the card (the court list carries it), and so does the format pill: the rows ARE the format. A long figure
// (cricket's total with its overs) steps down a size so it never squeezes the name to nothing (the hall TV board's buckets).
import Link from "@/components/ui/console-link";
import { figureSize } from "@/components/tv/designs/shared/figures";
import { fmtPublicTime } from "@/lib/format";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { courtCardScore, type CardMark } from "@/lib/match-day/court-card-score";
import type { MatchDayFixture } from "@/lib/match-day/types";
import { MatchRoundChip } from "./round-chip";

/** A figure's type size by its length (`figureSize`): a score, a three-digit run, a short total, a longer line. */
const FIGURE_SIZE = {
  xl: "text-[40px] md:text-5xl",
  l: "text-[40px] md:text-5xl",
  m: "text-3xl md:text-4xl",
  s: "text-2xl md:text-3xl",
} as const;

/** The mark's word (said to assistive tech; chess's colour is also shown). */
const MARK_KEY: Record<CardMark, string> = {
  serving: "matchDay.live.serving",
  batting: "matchDay.live.batting",
  breaks: "matchDay.live.breaks",
  white: "matchDay.live.white",
  black: "matchDay.live.black",
};

function MarkDot({ mark }: { mark: CardMark | null }) {
  if (mark === null) return <span aria-hidden className="h-2.5 w-2.5 shrink-0" />;
  const look =
    mark === "white" ? "bg-white" : mark === "black" ? "ring-2 ring-inset ring-court-muted" : "bg-amber-400";
  return <span aria-hidden data-md-mark={mark} className={`h-2.5 w-2.5 shrink-0 rounded-full ${look}`} />;
}

export function CourtScoreboard({
  fixture,
  label,
  padHref,
  dict,
  scoreDict,
  locale,
  tz,
  readOnly = false,
}: {
  fixture: MatchDayFixture;
  /** The card's accessible name: "Score on Court 3", or for a match on no court (B4) "Score: Ana v Ben". */
  label: string;
  /** The match's console page: its pad. */
  padHref: string;
  dict: Dict;
  /** Match Day's slice of the public dictionary (`matchDayScoreDict`). */
  scoreDict: Dict;
  locale: Locale;
  tz: string;
  /** A view-only reader (B4, owner ruling Q1b): the button reads "Open match" (the console decides what they may do there). */
  readOnly?: boolean;
}) {
  const started =
    fixture.started_at === null ? null : t(dict, "matchDay.focus.started", { time: fmtPublicTime(locale, tz, fixture.started_at) });
  const score = courtCardScore(
    {
      sportKey: fixture.sport_key,
      summary: fixture.summary,
      serving: fixture.serving,
      homeId: fixture.home_entrant_id,
      awayId: fixture.away_entrant_id,
    },
    { dict, scoreDict, started },
  );
  const tbd = t(dict, "matchDay.tbd");
  const names: [string, string] = [fixture.home ?? tbd, fixture.away ?? tbd];
  const line = score === null ? [t(dict, "matchDay.focus.noScore")] : score.line;
  return (
    <section
      data-testid="md-scoreboard"
      data-sport={fixture.sport_key}
      aria-label={label}
      className="min-w-0 rounded-2xl bg-court p-4 text-court-ink shadow-lg sm:p-5"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold">
          <span data-md-status="in_play" className="inline-flex items-center gap-2 text-emerald-300">
            <span aria-hidden className="animate-live-pulse h-2 w-2 rounded-full bg-emerald-400" />
            {t(scoreDict, "matchCentre.status.in_play")}
          </span>
          {fixture.stream === "live" && (
            <span data-md-stream="live" className="inline-flex items-center gap-1.5 text-xs text-red-300">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-red-500" />
              {t(dict, "matchDay.stream.live")}
            </span>
          )}
        </p>
        <MatchRoundChip round={fixture.round} tone="dark" />
      </div>
      <div className="mt-2 divide-y divide-white/10">
        {([0, 1] as const).map((i) => {
          const mark = score?.marks[i] ?? null;
          const figure = score?.figures?.[i] ?? null;
          const colour = mark === "white" || mark === "black";
          return (
            <div key={i} data-md-side={i === 0 ? "home" : "away"} className="flex min-w-0 items-center gap-3 py-2">
              <MarkDot mark={mark} />
              {/* The sr-only mark below is absolutely placed: without `relative` here and its own `left-0 top-0`, its box sits after
                  the whole untruncated name - past a phone's edge, widening the page (142px at 320 with a 48-character pair). */}
              <span className="relative min-w-0 flex-1 truncate text-base font-semibold sm:text-lg" title={names[i]}>
                {names[i]}
                {mark !== null && !colour && <span className="sr-only left-0 top-0">{`, ${t(dict, MARK_KEY[mark])}`}</span>}
              </span>
              {figure !== null ? (
                <span
                  data-md-figure={i === 0 ? "home" : "away"}
                  className={`shrink-0 font-display font-bold leading-none tabular-nums ${FIGURE_SIZE[figureSize(figure)]}`}
                >
                  {figure}
                </span>
              ) : colour ? (
                <span data-md-colour={mark} className="shrink-0 text-sm text-court-muted">
                  {t(dict, MARK_KEY[mark])}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      {line.length > 0 && (
        <p data-testid="md-score-line" className="mt-2 line-clamp-2 text-sm text-court-muted [overflow-wrap:anywhere]">
          {line.join(" · ")}
        </p>
      )}
      <Link
        href={padHref}
        data-testid="md-open-pad"
        className="btn mt-4 min-h-11 w-full justify-center border border-white/30 text-court-ink hover:bg-white/10"
      >
        {t(dict, readOnly ? "matchDay.focus.openMatch" : "matchDay.focus.openPad")}
      </Link>
    </section>
  );
}
