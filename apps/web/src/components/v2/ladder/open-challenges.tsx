"use client";

// The open challenges, late replies first: who is challenged, by whom, the date a reply is wanted or the match is due, a reported result the other
// player has not answered yet, and the way to the match (W7b T6). An unanswered
// one is a walkover once that date has passed, unless nobody on the challenged side has an account: that one waits for the organiser, who can accept
// for them here (W7b PR 2, RB7-D12).
import Link from "@/components/ui/console-link";
import { CHIP_BASE, CHIP_STYLE } from "@/components/ui/status-chip-style";
import type { MessageKey } from "@/lib/messages";
import type { OrganiserLadder } from "@/server/usecases/ladder";
import { AMBER, ChallengeSides } from "./challenge-sides";
import { dayOf, type Speech } from "./words";

export type OpenChallenge = OrganiserLadder["challenges"][number];

function chipOf({ status, match_status, live_stale, reply_overdue, reported_by_entrant_id }: OpenChallenge): { key: MessageKey; tone: string } {
  if (match_status === "in_play") return live_stale ? { key: "ladder.card.idle", tone: AMBER } : { key: "ladder.card.playing", tone: CHIP_STYLE.in_progress };
  if (match_status === "needs_decision") return { key: "score.needsDecision.title", tone: AMBER };
  if (match_status === "abandoned") return { key: "ladder.card.abandoned", tone: AMBER };
  if (reported_by_entrant_id !== null) return { key: "ladder.card.reported", tone: CHIP_STYLE.scheduled };
  if (status === "accepted") return { key: "ladder.card.accepted", tone: CHIP_STYLE.scheduled };
  return reply_overdue ? { key: "ladder.card.overdue", tone: AMBER } : { key: "ladder.card.open", tone: CHIP_STYLE.scheduled };
}

export const pairOf = ({ challenger, opponent }: Record<"challenger" | "opponent", { name: string | null }>) => ({ challenger: challenger.name ?? "—", opponent: opponent.name ?? "—" });

export function OpenChallenges({
  challenges,
  matchHref,
  speech,
  canScore,
  busy,
  onAccept,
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
  /** Accepts for the player challenged. Absent for somebody who may only look. */
  onAccept?: (challenge: OpenChallenge) => void;
  /** Absent when a challenge can not be cancelled: somebody who may only look, or a locked schedule. */
  onCancel?: (challenge: OpenChallenge) => void;
}) {
  const { msg } = speech;
  if (challenges.length === 0) return <p className="rounded-xl border border-dashed border-purple-200 px-4 py-5 text-sm text-slate-600">{msg("ladder.open.none")}</p>;

  return (
    <ul role="list" className="space-y-3" data-testid="ladder-challenges">
      {challenges.map((c) => {
        const chip = chipOf(c);
        const href = matchHref[c.fixture_id];
        const link = msg(canScore ? "ladder.card.enterScore" : "ladder.card.openMatch");
        // Once they play, or it waits for a decision, the date they had to answer by is behind them.
        const reply = c.match_status === "scheduled" && c.status === "open" ? c.reply_due_at : null;
        // A reported result means that it was played.
        const play = c.match_status === "scheduled" && c.reported_by_entrant_id === null ? c.play_due_at : null;
        const names = pairOf(c);
        const between = msg("ladder.card.pair", names);
        const byChallenger = c.reported_by_entrant_id === c.challenger.entrant_id;
        return (
          <li key={c.fixture_id} data-testid="ladder-challenge" data-fixture={c.fixture_id} className="card min-w-0 space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className={`${CHIP_BASE} ${chip.tone}`}>{msg(chip.key)}</span>
              {reply !== null && (
                <span className={`text-xs ${c.reply_overdue ? "font-medium text-amber-800" : "text-slate-600"}`}>
                  {msg(c.reply_overdue ? "ladder.card.replyDue" : "ladder.card.replyBy", { date: dayOf(speech, reply) })}
                </span>
              )}
              {play !== null && <span className="text-xs text-slate-600">{msg("ladder.card.playBy", { date: dayOf(speech, play) })}</span>}
            </div>
            <ChallengeSides challenger={c.challenger} opponent={c.opponent} speech={speech} />
            {c.reported_by_entrant_id !== null && (
              <p className="text-sm leading-relaxed text-slate-700 [overflow-wrap:anywhere]">
                {msg("ladder.card.reportedLine", { reporter: byChallenger ? names.challenger : names.opponent, other: byChallenger ? names.opponent : names.challenger })}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {href !== undefined && (
                <Link href={href} aria-label={`${link}: ${between}`} className={`btn min-h-11 ${canScore ? "btn-primary" : "btn-ghost"}`}>
                  {link}
                </Link>
              )}
              {onAccept && reply !== null && (
                <button type="button" data-testid="ladder-accept-for" aria-label={`${msg("ladder.accept")}: ${between}`} disabled={busy} onClick={() => onAccept(c)} className="btn btn-ghost min-h-11">
                  {msg("ladder.accept")}
                </button>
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
