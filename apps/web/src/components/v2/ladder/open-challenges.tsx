"use client";

// The open challenges, late replies first: who is challenged, by whom, the date a reply is wanted, and the way to the match (W7b T6). The date is only
// ever a date: nothing happens on its own when it passes.
import Link from "@/components/ui/console-link";
import { CHIP_BASE, CHIP_STYLE } from "@/components/ui/status-chip-style";
import type { MessageKey } from "@/lib/messages";
import type { OrganiserLadder } from "@/server/usecases/ladder";
import { dayOf, type Speech } from "./words";

export type OpenChallenge = OrganiserLadder["challenges"][number];

const AMBER = "border border-amber-200 bg-amber-50 text-amber-800";

function chipOf({ match_status, live_stale, reply_overdue }: OpenChallenge): { key: MessageKey; tone: string } {
  if (match_status === "in_play") return live_stale ? { key: "ladder.card.idle", tone: AMBER } : { key: "ladder.card.playing", tone: CHIP_STYLE.in_progress };
  if (match_status === "needs_decision") return { key: "score.needsDecision.title", tone: AMBER };
  if (match_status === "abandoned") return { key: "ladder.card.abandoned", tone: AMBER };
  return reply_overdue ? { key: "ladder.card.overdue", tone: AMBER } : { key: "ladder.card.open", tone: CHIP_STYLE.scheduled };
}

export const pairOf = ({ challenger, opponent }: OpenChallenge) => ({ challenger: challenger.name ?? "—", opponent: opponent.name ?? "—" });

export function OpenChallenges({
  challenges,
  matchHref,
  speech,
  canScore,
  busy,
  onCancel,
}: {
  challenges: readonly OpenChallenge[];
  /** A match's own page, by its id. */
  matchHref: Readonly<Record<string, string>>;
  speech: Speech;
  /** The match page takes this person's score. */
  canScore: boolean;
  /** A write is under way. */
  busy: boolean;
  /** Absent when a challenge can not be cancelled: somebody who may only look, or a locked schedule. */
  onCancel?: (challenge: OpenChallenge) => void;
}) {
  const { msg } = speech;
  if (challenges.length === 0) return <p className="rounded-xl border border-dashed border-purple-200 px-4 py-5 text-sm text-slate-600">{msg("ladder.open.none")}</p>;

  const side = (seat: OpenChallenge["challenger"], sends: boolean) => (
    <p className="flex min-w-0 items-baseline gap-3">
      <span className="w-6 shrink-0 text-center font-display text-base font-semibold tabular-nums text-purple-900">{seat.rung ?? "—"}</span>
      <span className="min-w-0 text-sm font-medium text-slate-900 [overflow-wrap:anywhere]">
        {seat.name ?? "—"}
        {sends && <span className="ml-2 text-xs font-normal text-slate-600">{msg("ladder.card.challenger")}</span>}
      </span>
    </p>
  );

  return (
    <ul role="list" className="space-y-3" data-testid="ladder-challenges">
      {challenges.map((c) => {
        const chip = chipOf(c);
        const href = matchHref[c.fixture_id];
        const link = msg(canScore ? "ladder.card.enterScore" : "ladder.card.openMatch");
        const between = msg("ladder.card.pair", pairOf(c));
        // Once they play, or it waits for a decision, the date they had to answer by is behind them.
        const reply = c.match_status === "scheduled" && c.status === "open" ? c.reply_due_at : null;
        return (
          <li key={c.fixture_id} data-testid="ladder-challenge" data-fixture={c.fixture_id} className="card min-w-0 space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className={`${CHIP_BASE} ${chip.tone}`}>{msg(chip.key)}</span>
              {reply !== null && (
                <span className={`text-xs ${c.reply_overdue ? "font-medium text-amber-800" : "text-slate-600"}`}>
                  {msg(c.reply_overdue ? "ladder.card.replyDue" : "ladder.card.replyBy", { date: dayOf(speech, reply) })}
                </span>
              )}
            </div>
            <div className="min-w-0 space-y-1">
              {side(c.opponent, false)}
              {side(c.challenger, true)}
            </div>
            <div className="flex flex-wrap gap-2">
              {href !== undefined && (
                <Link href={href} aria-label={`${link}: ${between}`} className={`btn min-h-11 ${canScore ? "btn-primary" : "btn-ghost"}`}>
                  {link}
                </Link>
              )}
              {onCancel && (
                <button type="button" aria-label={`${msg("ladder.cancel")}: ${between}`} disabled={busy} onClick={() => onCancel(c)} className="btn btn-ghost min-h-11">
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
