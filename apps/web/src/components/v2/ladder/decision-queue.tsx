"use client";

// What a ladder waits on its organiser for (W7b PR 2; rulebook-W7 RB7-D11, D17): the results two players do not agree on, those nobody on the other
// side can answer, the challenges nobody accepted in time, and the matches nobody played in time. The server says which (`ladderQueue`), in the order it wants them dealt with. A result
// that is not the reported one is entered on the match's own page, as any other.
import { ScoreTable } from "@/components/ladder/score-table";
import Link from "@/components/ui/console-link";
import { CHIP_BASE } from "@/components/ui/status-chip-style";
import type { OrganiserLadder } from "@/server/usecases/ladder";
import type { LadderQueueItem } from "@/server/usecases/ladder-selfserve";
import { AMBER, ChallengeSides } from "./challenge-sides";
import { dayOf, type Speech } from "./words";

/** What a card says of its match: the chip, and the line under the two sides. */
const SAYS = {
  disputed: { chip: "ladder.queue.disputed", line: "ladder.queue.disputedLine" },
  nobody_to_answer: { chip: "ladder.queue.nobody", line: "ladder.queue.nobodyLine" },
  no_reply: { chip: "ladder.queue.noReply", line: "ladder.queue.noReplyLine" },
  overdue: { chip: "ladder.queue.overdue", line: "ladder.queue.overdueLine" },
  /** An `overdue` match with a reported result: it was played, and the result should have counted by now. */
  stuck: { chip: "ladder.queue.stuck", line: "ladder.queue.stuckLine" },
} as const;

/** The date on a card: when the result came, or the one that has passed. */
function dateOf({ report, play_due_at, reply_due_at }: LadderQueueItem) {
  if (report !== null) return { key: "ladder.card.reportedOn", at: report.at } as const;
  return play_due_at === null ? ({ key: "ladder.card.replyDue", at: reply_due_at } as const) : ({ key: "ladder.card.playDue", at: play_due_at } as const);
}

export function DecisionQueue({
  items,
  rungs,
  matchHref,
  speech,
  busy,
  onConfirm,
  onAccept,
  onCancel,
}: {
  /** Never empty. */
  items: readonly LadderQueueItem[];
  rungs: OrganiserLadder["rungs"];
  /** A match's own page, by its id. */
  matchHref: Readonly<Record<string, string>>;
  speech: Speech;
  /** A write is under way. */
  busy: boolean;
  /** Absent for somebody who may only look. */
  onConfirm?: (item: LadderQueueItem) => void;
  /** Absent for somebody who may only look. */
  onAccept?: (item: LadderQueueItem) => void;
  /** Absent when a challenge can not be cancelled: somebody who may only look, or a locked schedule. */
  onCancel?: (item: LadderQueueItem) => void;
}) {
  const { msg } = speech;
  const rungOf = (entrantId: string) => rungs.find((r) => r.entrant_id === entrantId)?.rung ?? null;

  return (
    <ul role="list" className="space-y-3">
      {items.map((item) => {
        const { fixture_id, reason, challenger, opponent, report } = item;
        const between = msg("ladder.card.pair", { challenger: challenger.name, opponent: opponent.name });
        const href = matchHref[fixture_id];
        const link = msg(onConfirm === undefined ? "ladder.card.openMatch" : report === null ? "ladder.card.enterScore" : "ladder.queue.other");
        const byChallenger = report?.by_entrant_id === challenger.entrant_id;
        const who = { reporter: (byChallenger ? challenger : opponent).name, other: (byChallenger ? opponent : challenger).name, opponent: opponent.name };
        const says = SAYS[reason === "overdue" && report !== null ? "stuck" : reason];
        const date = dateOf(item);

        // What confirming it does: a challenger who wins takes the rung of the one they challenged, and nothing else moves anybody.
        const winner = report && [challenger, opponent].find((s) => s.entrant_id === report.winner_entrant_id);
        const [up, down] = [rungOf(opponent.entrant_id), rungOf(challenger.entrant_id)];
        const outcome =
          report === null ? null
          : !winner ? msg("ladder.out.level")
          : winner === challenger && up !== null && (down === null || down > up) ? msg("ladder.out.takes", { name: winner.name, n: up })
          : msg("ladder.out.stays", { name: winner.name });

        return (
          <li key={fixture_id} data-testid="ladder-queue-item" data-reason={reason} data-fixture={fixture_id} className="card min-w-0 space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className={`${CHIP_BASE} ${AMBER}`}>{msg(says.chip)}</span>
              <span className="text-xs text-slate-600">{msg(date.key, { date: dayOf(speech, date.at) })}</span>
            </div>
            <ChallengeSides challenger={{ ...challenger, rung: down }} opponent={{ ...opponent, rung: up }} speech={speech} />
            <p className="text-sm leading-relaxed text-slate-700 [overflow-wrap:anywhere]">{msg(says.line, who)}</p>
            {report !== null && (
              <>
                <ScoreTable score={report.score} names={{ home: challenger.name, away: opponent.name }} first="away" msg={msg} />
                <p className="text-sm font-medium text-slate-900 [overflow-wrap:anywhere]">{outcome}</p>
                {report.dispute_note !== null && (
                  <p className="whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700 [overflow-wrap:anywhere]">
                    {msg("ladder.queue.noteFrom", { name: who.other, note: report.dispute_note })}
                  </p>
                )}
              </>
            )}
            <div className="flex flex-wrap gap-2">
              {onConfirm && report !== null && (
                <button type="button" data-testid="ladder-queue-confirm" aria-label={`${msg("ladder.queue.confirm")}: ${between}`} disabled={busy} onClick={() => onConfirm(item)} className="btn btn-primary min-h-11">
                  {msg("ladder.queue.confirm")}
                </button>
              )}
              {href !== undefined && (
                <Link href={href} aria-label={`${link}: ${between}`} className={`btn min-h-11 ${onConfirm && report === null ? "btn-primary" : "btn-ghost"}`}>
                  {link}
                </Link>
              )}
              {onAccept && reason === "no_reply" && (
                <button type="button" data-testid="ladder-queue-accept" aria-label={`${msg("ladder.accept")}: ${between}`} disabled={busy} onClick={() => onAccept(item)} className="btn btn-ghost min-h-11">
                  {msg("ladder.accept")}
                </button>
              )}
              {onCancel && (
                <button type="button" aria-label={`${msg("ladder.cancel")}: ${between}`} disabled={busy} onClick={() => onCancel(item)} className="btn btn-ghost min-h-11">
                  {msg("ladder.cancel")}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
