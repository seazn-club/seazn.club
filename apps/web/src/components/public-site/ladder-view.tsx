// W7b T7 (RB7-D27, ST-G19; owner's option A "the climb"): a ladder as a spectator reads it - the rules in one line, then one list of rungs: who
// is there, who they are challenging or challenged by, how they last did and how it moved them. A line in the gutter runs from each challenger up
// to the rung they want; the lines are decoration (hidden from a screen reader, `climbLines`) and the words say it all.
//
// One DOM at every width: from `md` a row is one line of columns under a header; below it the same parts stack under the name. A name wraps, never
// truncates. Server-safe and pure: the caller hands it the read model (`getPublicLadder`), the org's words, its locale and its time zone.
import { Info } from "lucide-react";
import { ClimbGutter } from "@/components/ladder/climb-gutter";
import { LastResult, Moved } from "@/components/ladder/last-result";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { t, type TKey } from "@/lib/i18n-runtime";
import { climbLines } from "@/lib/ladder/climb-lines";
import { publicRulesLine } from "@/lib/ladder/rules-line";
import type { EntrantNoun } from "@/lib/standings-display";
import { NAME_HEADER_KEYS } from "@/server/public-site/standings-view";
import type { ShownLadder } from "@/server/public-site/ladder";

export interface LadderViewProps {
  ladder: ShownLadder;
  /** What an entrant of the division is called (`entrantNounOf`). */
  noun: EntrantNoun;
  /** The PUBLIC dictionary, and the locale and zone a date is written in: the org's. */
  dict: Dict;
  locale: Locale;
  tz: string;
}

interface NowLine {
  /** The challenge it tells of: two opponents may share a name. */
  match: string;
  text: string;
  own: boolean;
}

/** What each player is doing now, a line per challenge. */
function nowLines(ladder: ShownLadder, say: (key: TKey, vars: { name: string }) => string): ReadonlyMap<string, readonly NowLine[]> {
  const lines = new Map<string, NowLine[]>();
  const add = (id: string, line: NowLine) => lines.set(id, [...(lines.get(id) ?? []), line]);
  for (const { fixture_id: match, challenger, opponent, in_play } of ladder.challenges) {
    add(challenger.entrant_id, { match, text: say(in_play ? "ladder.now.playing" : "ladder.now.challenging", { name: opponent.name }), own: true });
    add(opponent.entrant_id, { match, text: say(in_play ? "ladder.now.playing" : "ladder.now.challenged", { name: challenger.name }), own: in_play });
  }
  return lines;
}

export function LadderView({ ladder, noun, dict, locale, tz }: LadderViewProps) {
  const say = (key: TKey, vars?: Record<string, string | number>) => t(dict, key, vars);
  if (ladder.rungs.length === 0) {
    return <p className="rounded-xl border border-dashed border-zinc-300 bg-surface p-6 text-center text-sm text-ink-muted">{say("ladder.notYet")}</p>;
  }

  const now = ladder.finished ? new Map<string, never[]>() : nowLines(ladder, say);
  const lines = ladder.finished ? null : climbLines(ladder.challenges);
  // Nothing to say beside the names yet: the rungs alone, under no column titles.
  const untouched = !ladder.finished && ladder.challenges.length === 0 && ladder.rungs.every((r) => r.last === null);
  const rules = publicRulesLine(dict, locale, ladder.settings, ladder.draws);

  // The gutter holds the lines; with none to draw it is only the card's own margin.
  const gutter = lines === null ? "[--gutter:12px]" : "[--gutter:32px] md:[--gutter:52px]";
  const columns = untouched
    ? "grid-cols-[var(--gutter)_32px_minmax(0,1fr)] md:grid-cols-[var(--gutter)_44px_minmax(0,1fr)]"
    : `grid-cols-[var(--gutter)_32px_minmax(0,1fr)_auto] ${
        now.size > 0
          ? "md:grid-cols-[var(--gutter)_44px_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_120px]"
          : "md:grid-cols-[var(--gutter)_44px_minmax(0,1.3fr)_minmax(0,1fr)_120px]"
      }`;

  return (
    <div className="space-y-3" data-testid="public-ladder">
      <p className="flex min-w-0 gap-2.5 rounded-xl border border-accent-line bg-accent-soft px-4 py-3 text-sm leading-relaxed text-ink">
        <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-accent-strong" />
        <span className="min-w-0 max-w-[80ch]">
          <strong className="font-semibold">{say(ladder.finished ? "ladder.finished.title" : "ladder.how.title")}</strong>{" "}
          {ladder.finished ? say("ladder.finished.body") : rules}
        </span>
      </p>
      <div className={`overflow-hidden rounded-xl border border-zinc-200/80 bg-surface shadow-sm ${gutter}`}>
        {untouched && ladder.starting ? (
          <p className="border-b border-zinc-100 px-4 py-3 text-sm text-ink-muted">
            <strong className="font-semibold text-ink">{say("ladder.empty.title")}</strong> {say("ladder.empty.body")}
          </p>
        ) : null}
        {untouched ? null : (
          <div aria-hidden="true" className={`hidden border-b border-zinc-200 py-2.5 text-xs font-semibold text-ink-muted md:grid ${columns}`}>
            <span className="col-start-2 text-center">{say("ladder.col.rung")}</span>
            <span className="pl-1.5">{say(NAME_HEADER_KEYS[noun])}</span>
            {now.size > 0 ? <span>{say("ladder.col.now")}</span> : null}
            <span>{say("ladder.col.last")}</span>
          </div>
        )}
        <ol role="list" className="divide-y divide-zinc-100">
          {ladder.rungs.map((r) => {
            const doing = now.get(r.entrant_id) ?? [];
            return (
              <li key={r.entrant_id} data-testid={`ladder-rung-${r.rung}`} className={`relative grid items-start ${columns}`}>
                <ClimbGutter pieces={lines?.get(r.rung) ?? []} />
                <span className="col-start-2 pt-3.5 text-center font-display text-xl font-semibold leading-7 tabular-nums text-ink">
                  <span className="sr-only">{say("ladder.rung", { n: r.rung })}</span>
                  <span aria-hidden="true">{r.rung}</span>
                </span>
                <p className={`min-w-0 pl-1.5 pr-3 pt-[17px] text-[15px] font-medium leading-[22px] text-ink [overflow-wrap:anywhere] md:pb-[17px] ${untouched ? "pb-[17px]" : "pb-1"}`}>
                  {/* The gap is the name's, so a chip that moves to the next line starts level with the name. */}
                  <span className="mr-2">{r.name}</span>
                  {r.away && !ladder.finished ? (
                    <span className="inline-block rounded-full bg-zinc-100 px-2 text-[11px] font-medium leading-[18px] text-zinc-600">{say("ladder.away")}</span>
                  ) : null}
                </p>
                {now.size > 0 ? (
                  <div className={`min-w-0 text-sm leading-5 [overflow-wrap:anywhere] max-md:col-span-2 max-md:col-start-3 max-md:row-start-2 max-md:pb-1 max-md:pl-1.5 max-md:pr-4 md:py-[18px] md:pr-3 ${doing.length === 0 ? "max-md:hidden" : ""}`}>
                    {doing.map(({ match, text, own }) => (
                      <p key={match} className={own ? "font-medium text-ink" : "text-ink-muted"}>
                        {text}
                      </p>
                    ))}
                  </div>
                ) : null}
                {untouched ? null : (
                  <>
                    <p className={`min-w-0 text-[13px] leading-5 text-ink-muted [overflow-wrap:anywhere] max-md:col-span-2 max-md:col-start-3 max-md:pb-3.5 max-md:pl-1.5 max-md:pr-4 md:py-[18px] md:pr-3 ${doing.length > 0 ? "max-md:row-start-3" : "max-md:row-start-2"}`}>
                      {r.last === null ? say("ladder.last.none") : <LastResult last={r.last} words={dict} locale={locale} tz={tz} />}
                    </p>
                    <span className="pr-4 pt-4 text-right max-md:col-start-4 max-md:row-start-1">{r.last === null ? null : <Moved by={r.last.moved} words={dict} />}</span>
                  </>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
