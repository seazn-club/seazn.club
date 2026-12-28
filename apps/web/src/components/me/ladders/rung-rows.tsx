"use client";
// The rungs of a ladder on the player's own page: who stands there, what they are to the reader, and a Challenge button on each they may challenge
// now. Every reason why not is in words under the name. The lines in the gutter are the reader's own challenges.
import { Lock } from "lucide-react";
import { ClimbGutter } from "@/components/ladder/climb-gutter";
import { LastResult, Moved } from "@/components/ladder/last-result";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { climbLines } from "@/lib/ladder/climb-lines";
import type { MyLadder } from "@/server/usecases/ladder-selfserve";
import { rungSay } from "./ladders-model";
import type { LadderWords } from "./words";

export function RungRows({ ladder, from, to, words, publicWords, busy, onChallenge }: {
  ladder: MyLadder;
  /** The first and the last rung to draw. */
  from: number;
  to: number;
  words: LadderWords;
  /** The public dictionary's `LAST_RESULT_WORDS`. */
  publicWords: Dict;
  busy: boolean;
  /** Absent for somebody who may only look. */
  onChallenge?: (mine: MyLadder["mine"][number], rung: MyLadder["rungs"][number]) => void;
}) {
  const { msg, blocked, locale, tz } = words;
  const drawn = ladder.challenges.flatMap(({ challenger, opponent }) => {
    const [a, b] = [challenger.rung, opponent.rung];
    return a !== null && b !== null && Math.min(a, b) >= from && Math.max(a, b) <= to ? [{ challenger: { rung: a }, opponent: { rung: b } }] : [];
  });
  const lines = climbLines(drawn);
  return (
    <ol role="list" className={`divide-y divide-slate-100 border-t border-slate-100 ${lines === null ? "[--gutter:12px]" : "[--gutter:32px] md:[--gutter:52px]"}`}>
      {ladder.rungs.slice(from - 1, to).map((r) => {
        const say = rungSay(ladder, r);
        const me = ladder.mine.find((m) => m.entrant_id === (say.kind === "free" ? say.from : r.entrant_id));
        const sub = {
          me: () =>
            me?.last ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0">
                  <LastResult last={me.last} words={publicWords} locale={locale} tz={tz} />
                </span>
                <Moved by={me.last.moved} words={publicWords} />
              </span>
            ) : (
              t(publicWords, "ladder.last.none")
            ),
          yours: () => msg("me.ladder.row.yours"),
          theirs: () => msg("me.ladder.row.theirs"),
          free: () => <span className="font-medium text-emerald-700">{msg("ladder.form.free")}</span>,
          blocked: () => (say.kind === "blocked" ? blocked(say.block, r.challenged_by) : null),
          other: () => (ladder.state === "finished" ? null : r.away ? msg("ladder.why.away") : null),
        }[say.kind]();
        return (
          <li
            key={r.entrant_id}
            data-testid={`my-rung-${r.rung}`}
            data-say={say.kind}
            className={`relative grid grid-cols-[var(--gutter)_2rem_minmax(0,1fr)_auto] items-start ${r.mine ? "bg-purple-50" : ""}`}
          >
            <ClimbGutter pieces={lines?.get(r.rung) ?? []} />
            <span className={`app-display col-start-2 pt-3.5 text-center text-xl font-semibold leading-7 tabular-nums ${r.mine ? "text-purple-700" : "text-slate-900"}`}>
              <span className="sr-only">{msg("ladder.rung", { n: r.rung })}</span>
              <span aria-hidden="true">{r.rung}</span>
            </span>
            <div className="min-w-0 py-[17px] pl-2 pr-3 [overflow-wrap:anywhere]">
              <p className={`text-[15px] font-medium leading-[22px] ${say.kind === "blocked" ? "text-slate-600" : "text-slate-900"}`}>
                <span className="mr-2">{r.name}</span>
                {r.mine && <span className="inline-block rounded-full bg-purple-600 px-2 text-xs font-medium leading-[18px] text-white">{msg("me.ladder.you")}</span>}
              </p>
              {sub !== null && <div className="mt-0.5 text-[13px] leading-5 text-slate-600">{sub}</div>}
            </div>
            {say.kind === "free" && me && onChallenge && (
              <button
                type="button"
                data-testid={`ladder-challenge-${r.rung}`}
                aria-label={msg("me.ladder.challengeName", { name: r.name })}
                disabled={busy}
                onClick={() => onChallenge(me, r)}
                className="btn btn-ghost my-3 mr-3 min-h-11 sm:mr-4"
              >
                {msg("me.ladder.challenge")}
              </button>
            )}
            {say.kind === "blocked" && <Lock aria-hidden className="mr-4 mt-5 h-4 w-4 text-slate-400" />}
          </li>
        );
      })}
    </ol>
  );
}
