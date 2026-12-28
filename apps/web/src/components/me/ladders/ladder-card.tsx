"use client";
// One ladder of the player's: their rung, their open challenges with what waits on them first, and the rungs around theirs (owner's option A). The
// whole ladder opens in place. A ladder with nothing going on that is not the first is a short card until it is opened.
import { useEffect, useId, useRef, useState } from "react";
import { apiV1 } from "@/lib/client-v1";
import type { Dict } from "@/lib/i18n-constants";
import type { MyLadder } from "@/server/usecases/ladder-selfserve";
import { ChallengeBand, type ChallengeWrite, type WriteChallenge } from "./challenge-band";
import { ChallengeDialog } from "./dialogs";
import { ladderNotice, stepOf, waitsOnReader, windowOf } from "./ladders-model";
import { RungRows } from "./rung-rows";
import { useLadderWords } from "./words";

/** One write at a time over the whole tab; null when it went through, otherwise the refusal. The page is read again either way. */
export type Write = (send: () => Promise<unknown>) => Promise<unknown>;

const DONE = {
  accept: "me.ladder.done.accepted",
  report: "me.ladder.done.reported",
  change: "me.ladder.done.changed",
  confirm: "me.ladder.done.confirmed",
  dispute: "me.ladder.done.disputed",
} as const satisfies Record<ChallengeWrite, string>;

const NOTICE = {
  intro: "me.ladder.intro",
  top: "me.ladder.top",
  notStarted: "me.ladder.notStarted",
  locked: "me.ladder.locked",
  away: "me.ladder.away",
  sentLimit: "me.ladder.sentLimit",
  nobody: "me.ladder.nobody",
} as const satisfies Record<NonNullable<ReturnType<typeof ladderNotice>>, string>;

export function LadderCard({ ladder, short, publicWords, now, busy, readOnly, write }: {
  ladder: MyLadder;
  /** Starts as a short card. */
  short: boolean;
  publicWords: Dict;
  now: number;
  busy: boolean;
  readOnly: boolean;
  write: Write;
}) {
  const words = useLadderWords(ladder.venue_tz);
  const { msg, plural, refusal } = words;
  const id = useId();
  const [open, setOpen] = useState(!short);
  const [whole, setWhole] = useState(false);
  const [asking, setAsking] = useState<{ from: string; to: string } | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  // What was pressed goes away once the page has been read again. Focus left on nothing goes to the line that says what happened.
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (said !== null && !busy && document.activeElement === document.body) status.current?.focus({ preventScroll: true });
  }, [said, busy]);

  const answer: WriteChallenge = async (c, step, json) => {
    setSaid(null);
    const refused = await write(() => apiV1(`/api/v1/me/ladder/challenges/${c.fixture_id}/${step === "change" ? "report" : step}`, { method: "POST", json }));
    if (refused === null) setSaid(msg(DONE[step]));
    return refused;
  };

  const from = ladder.mine.find((m) => m.entrant_id === asking?.from);
  const to = ladder.rungs.find((r) => r.entrant_id === asking?.to);
  async function send(): Promise<string | null> {
    if (!from || !to) return msg("ladder.failed");
    setSaid(null);
    const refused = await write(() => apiV1("/api/v1/me/ladder/challenges", { method: "POST", json: { stage_id: ladder.stage_id, challenger_id: from.entrant_id, opponent_id: to.entrant_id } }));
    if (refused !== null) return refusal(refused);
    setSaid(msg("me.ladder.done.challenged", { name: to.name }));
    return null;
  }

  const { rungs, mine, challenges } = ladder;
  const own = mine.length === 1 ? mine[0]! : null;
  const free = new Set(mine.flatMap((m) => m.reach.filter((r) => r.blocked === null).map((r) => r.entrant_id))).size;
  const waiting = (c: (typeof challenges)[number]) => Number(waitsOnReader(stepOf(ladder, c)));
  const near = windowOf(ladder);
  const { top, bottom } = whole ? { top: 1, bottom: rungs.length } : near;
  const more = near.top > 1 || near.bottom < rungs.length;
  const about = ladderNotice(ladder);
  const notice = msg(about === null ? "ladder.finished" : NOTICE[about]);
  const link = "inline-flex min-h-11 items-center text-sm font-medium text-purple-700 underline underline-offset-2 hover:text-purple-800";

  return (
    <section data-testid="my-ladder" data-stage={ladder.stage_id} aria-labelledby={`${id}-name`} className="card overflow-hidden">
      <header className="flex items-start justify-between gap-4 px-4 pb-4 pt-4 sm:px-5">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h2 id={`${id}-name`} className="text-lg font-semibold leading-snug text-slate-900">
            {ladder.division.name}
          </h2>
          <p className="mt-0.5 text-[13px] leading-snug text-slate-600">
            {ladder.competition.name}, {ladder.org.name}
          </p>
        </div>
        {own && (
          <p className="shrink-0">
            <span className="sr-only">{msg("me.ladder.rung", { n: own.rung, count: rungs.length })}</span>
            <span aria-hidden="true" className="flex items-baseline gap-1.5">
              <span data-testid="my-ladder-rung" className={`app-display font-bold leading-none tabular-nums ${open ? "text-5xl text-purple-700" : "text-4xl text-slate-700"}`}>
                {own.rung}
              </span>
              <span className="text-[13px] text-slate-600">{msg("me.ladder.of", { count: rungs.length })}</span>
            </span>
          </p>
        )}
      </header>

      <div ref={status} role="status" tabIndex={-1} className="outline-none">
        {said !== null && <p className="border-t border-lime-200 bg-lime-50 px-4 py-3 text-sm font-medium text-lime-900 sm:px-5">{said}</p>}
      </div>

      {open ? (
        <>
          {/* What waits on the reader first, each kind in the order it was sent. */}
          {[...challenges]
            .sort((a, b) => waiting(b) - waiting(a))
            .map((c) => (
              <ChallengeBand key={c.fixture_id} ladder={ladder} challenge={c} words={words} now={now} busy={busy} readOnly={readOnly} write={answer} />
            ))}
          <div className="border-t border-slate-100 px-4 py-3.5 sm:px-5">
            <h3 className="text-sm font-semibold text-slate-900">{msg(whole || !more ? "me.ladder.all" : "me.ladder.around")}</h3>
            <p data-testid="my-ladder-notice" className="mt-0.5 text-[13px] leading-relaxed text-slate-600">
              {notice}
            </p>
          </div>
          <RungRows
            ladder={ladder}
            from={top}
            to={bottom}
            words={words}
            publicWords={publicWords}
            busy={busy}
            onChallenge={readOnly ? undefined : (m, r) => setAsking({ from: m.entrant_id, to: r.entrant_id })}
          />
          {more && (
            <div className="border-t border-slate-100 px-4 sm:px-5">
              <button type="button" data-testid="my-ladder-whole" aria-expanded={whole} onClick={() => setWhole(!whole)} className={link}>
                {msg(whole ? "me.ladder.showLess" : "me.ladder.showAll")}
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-slate-100 px-4 sm:px-5">
          <p className="min-w-0 py-2 text-sm text-slate-600">
            {free > 0 ? plural("me.ladder.free", free) : notice}
          </p>
          <button type="button" data-testid="my-ladder-open" aria-describedby={`${id}-name`} onClick={() => setOpen(true)} className={link}>
            {msg("me.ladder.open")}
          </button>
        </div>
      )}

      {from && to && <ChallengeDialog ladder={ladder} from={from} to={to} words={words} busy={busy} onSend={send} onClose={() => setAsking(null)} />}
    </section>
  );
}
