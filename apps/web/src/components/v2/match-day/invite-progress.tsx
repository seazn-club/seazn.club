"use client";
// How far a round's invites have got, drawn twice over one read (use-invite-progress.ts): the pop-up an Open round turns into, and the line the
// round panel keeps ("Sending invites: 57 of 128") until the last email is out. Closing either stops nothing.
//
// Everything said here is a stored fact: the emails the provider took, the check-in windows, who is here. The one thing that runs by itself is
// the countdown to a group's opening, a clock over a stored instant. "Sent" is the provider's word and never "read".
import { useState } from "react";
import { useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import type { InviteProgress, InviteProgressGroup, InviteProgressProblem } from "@/lib/invite-progress";
import type { MessageKey } from "@/lib/messages";
import { BUTTON_QUIET, MUTED, SOFT } from "../arbiter-flag-cards";
import { useExtendClock } from "../use-extend-clock";
import { BUTTON_PRIMARY, INK } from "./round-focus-style";

type Msg = ReturnType<typeof useMsg>;
type Plural = ReturnType<typeof useMsgPlural>;

/** The line's button: where focus goes when the pop-up closes over a confirmation that has gone (round-focus.tsx). */
export const SHOW_PROGRESS_ID = "md-invite-progress-show";

/** Emails are still going out. False at the day's limit, where some are left and none will go. */
const isSending = (p: InviteProgress): boolean => p.left > 0 && !p.dailyLimit;

function Bar({ sent, total, labelledBy }: { sent: number; total: number; labelledBy: string }) {
  return (
    <div role="progressbar" aria-labelledby={labelledBy} aria-valuemin={0} aria-valuenow={sent} aria-valuemax={total} className="h-2 w-full overflow-hidden rounded-full bg-[#e7e3f3]">
      <div className="h-full rounded-full bg-[#7c3aed]" style={{ width: `${Math.round((sent * 100) / total)}%` }} />
    </div>
  );
}

/** The round panel's line while emails are left. */
export function InviteProgressLine({ progress: p, onShow }: { progress: InviteProgress; onShow(): void }) {
  const msg = useMsg();
  if (p.left === 0) return null;
  return (
    <div data-testid="md-invite-line" className="flex min-w-0 flex-col gap-2 rounded-xl border border-[#e7e3f3] bg-[#faf9ff] p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <p id="md-invite-line-text" className={`m-0 min-w-0 text-sm font-semibold tabular-nums ${INK}`}>
          {msg(isSending(p) ? "matchDay.progress.line" : "matchDay.progress.lineStopped", { sent: p.sent, total: p.total })}
        </p>
        <button type="button" id={SHOW_PROGRESS_ID} data-testid="md-invite-line-show" onClick={onShow} className={BUTTON_QUIET}>
          {msg("matchDay.progress.show")}
        </button>
      </div>
      <Bar sent={p.sent} total={p.total} labelledBy="md-invite-line-text" />
    </div>
  );
}

/** "57 of 128 emails sent", or "All 128 emails sent". */
function totalText(p: InviteProgress, plural: Plural): string {
  return p.sent === p.total ? plural("matchDay.progress.allSent", p.total) : plural("matchDay.progress.sent", p.total, { sent: p.sent });
}

function timeLeftText(p: InviteProgress, msg: Msg, plural: Plural): string | null {
  if (p.dailyLimit) return msg("matchDay.progress.stopped");
  if (p.msLeft === null) return null;
  return p.msLeft < 60_000 ? msg("matchDay.progress.timeLeft.short") : plural("matchDay.progress.timeLeft", Math.round(p.msLeft / 60_000));
}

/** "0:45": whole minutes and seconds, rounded up, so a clock still counting never reads 0:00. */
function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Null when nobody of these boards can check in (every one is held, decided or empty), and before this screen's clock is read. */
function checkinText(g: InviteProgressGroup, nowMs: number | null, msg: Msg): string | null {
  if (g.players === 0 || nowMs === null) return null;
  const toOpening = Date.parse(g.opensAt) - nowMs;
  if (toOpening > 0) return msg("matchDay.progress.checkin.opens", { time: countdown(toOpening) });
  const here = { here: g.here, total: g.players };
  return nowMs < Date.parse(g.closesAt) ? msg("matchDay.progress.checkin.open", here) : msg("matchDay.progress.checkin.closed", here);
}

const GROUP_TONE: Record<InviteProgressGroup["state"], string> = {
  waiting: MUTED,
  sending: "text-[#5b21b6]",
  sent: "text-[#166534]",
  problem: "text-[#b42318]",
};

function GroupIcon({ state }: { state: InviteProgressGroup["state"] }) {
  if (state === "sending") {
    return <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-[#ddd6fe] border-t-[#7c3aed] motion-reduce:animate-none" />;
  }
  return (
    <svg aria-hidden viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0">
      {state === "waiting" && <circle cx="8" cy="8" r="6" />}
      {state === "sent" && <path d="M3 8.5l3.2 3.2L13 5" />}
      {state === "problem" && <path d="M8 2.2L14.4 13.4H1.6zM8 6.6v3M8 11.4v.1" />}
    </svg>
  );
}

function groupText(g: InviteProgressGroup, msg: Msg): string {
  if (g.state === "waiting") return msg("matchDay.progress.group.waiting");
  if (g.state === "sent") return msg("matchDay.progress.group.sent");
  return msg(g.state === "sending" ? "matchDay.progress.group.sending" : "matchDay.progress.group.problem", { sent: g.sent, total: g.total });
}

const PROBLEM_COPY: Readonly<Record<InviteProgressProblem["kind"], readonly [what: MessageKey, todo: MessageKey]>> = {
  bounced: ["matchDay.progress.problem.bounced", "matchDay.progress.problem.bouncedTodo"],
  not_delivered: ["matchDay.progress.problem.notDelivered", "matchDay.progress.problem.notDeliveredTodo"],
  lichess_unlinked: ["matchDay.progress.problem.lichess", "matchDay.progress.problem.lichessLinkTodo"],
  lichess_reconnect: ["matchDay.progress.problem.lichess", "matchDay.progress.problem.lichessReconnectTodo"],
};

const AMBER_NOTE = "border-[#f5d27a] bg-[#fef3c7] text-[#713f12]";
const RED_NOTE = "border-[#f1c4c0] bg-[#fef2f2] text-[#7f1d1d]";

function Note({ kind, tone, title, children }: { kind: string; tone: string; title: string; children?: string }) {
  return (
    <div data-testid="md-invite-problem" data-kind={kind} className={`min-w-0 rounded-lg border px-3 py-2 text-[13px] leading-[1.45] ${tone}`}>
      <p className="m-0 font-semibold [overflow-wrap:anywhere]">{title}</p>
      {children !== undefined && <p className="m-0">{children}</p>}
    </div>
  );
}

/** What a screen reader is told of the running total: a line at each quarter and at the end, never at every email. */
function useSpokenTotal(p: InviteProgress, text: string): string {
  const step = p.left === 0 ? "end" : Math.floor((p.sent * 4) / p.total);
  const [spoken, setSpoken] = useState({ step, text });
  if (spoken.step !== step) setSpoken({ step, text });
  return spoken.step === step ? spoken.text : text;
}

/** The pop-up. Its caller draws it only over a press with emails (`total` above 0). */
export function InviteProgressDialog({ progress: p, round, onClose }: { progress: InviteProgress; round: number; onClose(): void }) {
  const msg = useMsg();
  const plural = useMsgPlural();
  // The groups' openings and closings are the edges: a line changes at the instant, not at the next read.
  const nowMs = useExtendClock(true, p.groups.flatMap((g) => [Date.parse(g.opensAt), Date.parse(g.closesAt)]), true);
  const total = totalText(p, plural);
  const spoken = useSpokenTotal(p, total);
  const timeLeft = timeLeftText(p, msg, plural);
  const sending = isSending(p);
  const title = !sending ? "matchDay.progress.title.open" : p.opening ? "matchDay.progress.title.opening" : "matchDay.progress.title.inviting";

  return (
    <Modal
      title={msg(title, { round })}
      onClose={onClose}
      size="lg"
      closeSize="lg"
      closeLabel={msg("matchDay.progress.close")}
      footer={
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {sending && <p className={`m-0 min-w-0 text-[13px] ${MUTED}`}>{msg("matchDay.progress.canClose")}</p>}
          <button type="button" data-testid="md-invite-progress-close" onClick={onClose} className={`${sending ? `${BUTTON_QUIET} w-full sm:w-auto` : BUTTON_PRIMARY} sm:ml-auto`}>
            {msg(p.left === 0 ? "matchDay.progress.done" : "matchDay.progress.close")}
          </button>
        </div>
      }
    >
      <div data-testid="md-invite-progress" data-sent={p.sent} data-total={p.total} data-left={p.left} className="flex min-w-0 flex-col gap-3.5">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
            <p id="md-invite-progress-total" className={`m-0 text-base font-semibold tabular-nums ${INK}`}>
              {total}
            </p>
            {timeLeft !== null && (
              <p data-testid="md-invite-progress-time" className={`m-0 text-[13px] ${MUTED}`}>
                {timeLeft}
              </p>
            )}
          </div>
          <Bar sent={p.sent} total={p.total} labelledBy="md-invite-progress-total" />
          <p role="status" className="sr-only">
            {spoken}
          </p>
        </div>

        <ul className="m-0 min-w-0 list-none divide-y divide-[#e7e3f3] border-y border-[#e7e3f3] p-0">
          {p.groups.map((g) => {
            const checkin = checkinText(g, nowMs, msg);
            return (
              <li
                key={g.fromBoard}
                data-testid="md-invite-group"
                data-state={g.state}
                className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-2.5 text-sm sm:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1.15fr)]"
              >
                <span className={`min-w-0 font-semibold ${INK}`}>
                  {g.fromBoard === g.toBoard ? msg("arbiter.boardNo", { n: g.fromBoard }) : msg("matchDay.progress.boards", { from: g.fromBoard, to: g.toBoard })}
                </span>
                <span className={`flex min-w-0 items-center gap-1.5 font-medium tabular-nums ${GROUP_TONE[g.state]}`}>
                  <GroupIcon state={g.state} />
                  {groupText(g, msg)}
                </span>
                {checkin !== null && <span className={`col-span-2 min-w-0 text-[13px] tabular-nums sm:col-span-1 sm:text-sm ${SOFT}`}>{checkin}</span>}
              </li>
            );
          })}
        </ul>

        {p.dailyLimit && (
          <Note kind="daily_limit" tone={RED_NOTE} title={plural("matchDay.progress.limit.title", p.left)}>
            {msg("matchDay.progress.limit.todo")}
          </Note>
        )}
        {p.delayed && <Note kind="delayed" tone={AMBER_NOTE} title={msg("matchDay.progress.delayed")} />}
        {p.problems.map((x, i) => {
          const [what, todo] = PROBLEM_COPY[x.kind];
          return (
            <Note key={`${x.fixtureId}:${i}`} kind={x.kind} tone={AMBER_NOTE} title={msg(what, { board: x.boardNo, player: x.player ?? "" })}>
              {msg(todo)}
            </Note>
          );
        })}
      </div>
    </Modal>
  );
}
