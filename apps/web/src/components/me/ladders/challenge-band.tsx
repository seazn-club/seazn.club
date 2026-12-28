"use client";
// One open challenge on its ladder's card: what it waits for, by when, what happens if nobody does anything, and the reader's own step on it. There
// is no Decline (RB7-D8): a challenge not accepted in time is a walkover, or the organiser's to decide (`organiser_decides`). The buttons are the
// server's `can`; nothing here decides one.
import { useId, useState, type ReactNode } from "react";
import { Clock } from "lucide-react";
import { ScoreTable } from "@/components/ladder/score-table";
import { ApiV1Error } from "@/lib/client-v1";
import type { FinalScoreInput, Side } from "@/lib/ladder/final-score";
import type { SelfServeRefusalCode } from "@/lib/ladder/self-serve";
import type { MyLadder, MyLadderChallenge } from "@/server/usecases/ladder-selfserve";
import { DisputeDialog } from "./dialogs";
import { ladderEffect, stepOf, themOf, waitsOnReader } from "./ladders-model";
import { ScoreForm } from "./score-form";
import type { LadderWords } from "./words";

/** The steps of a challenge the API takes, by their address; a `change` goes to `report`. */
export type ChallengeWrite = "accept" | "report" | "change" | "confirm" | "dispute";
/** The score that waits is no longer the one the reader had on their screen. */
const CHANGED: SelfServeRefusalCode = "LADDER_REPORT_CHANGED";
/** Sends one. Null when it went through, otherwise the refusal. */
export type WriteChallenge = (challenge: MyLadderChallenge, step: ChallengeWrite, json?: unknown) => Promise<unknown>;

export function ChallengeBand({ ladder, challenge: c, words, now, busy, readOnly, write }: {
  ladder: MyLadder;
  challenge: MyLadderChallenge;
  words: LadderWords;
  now: number;
  busy: boolean;
  /** A staff member looking at somebody's page: they answer nothing for them. */
  readOnly: boolean;
  write: WriteChallenge;
}) {
  const { msg, plural, day, moment, refusal, changeLimit } = words;
  const id = useId();
  const [open, setOpen] = useState<"report" | "dispute" | null>(null);
  /** The score the reader is changing, as it stood when they opened the form: the change replaces that one and no other. */
  const [changes, setChanges] = useState<FinalScoreInput | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const step = stepOf(ladder, c);
  // The card moved on while the form was open: a report that waits later is another one, and the last change may have been made meanwhile.
  if (changes !== null && (step !== "reported" || !c.can.change)) setChanges(null);
  const them = themOf(c);
  const name = them.name;
  const rung = c.opponent.rung ?? "—";
  const date = day(step === "asked" || step === "waiting" ? c.reply_due_at : (c.play_due_at ?? c.reply_due_at));
  const held = c.organiser_decides;
  const late = c.play_due_at !== null && Date.parse(c.play_due_at) < now;
  const say = (winner: string | null) => {
    const { key, vars } = ladderEffect(c, winner);
    return msg(key, vars);
  };
  const idOf = (side: Side | null) => side && (side === "home" ? c.challenger : c.opponent).entrant_id;

  async function press(what: ChallengeWrite, json?: unknown): Promise<string | null> {
    setProblem(null);
    const refused = await write(c, what, json);
    return refused === null ? null : refusal(refused);
  }
  const button = (what: "accept" | "confirm", label: string, json?: unknown) => (
    <button type="button" data-testid={`ladder-${what}`} aria-describedby={id} disabled={busy} className="btn btn-primary min-h-11" onClick={() => void press(what, json).then(setProblem)}>
      {busy ? msg("ladder.saving") : label}
    </button>
  );

  const { report } = c;
  const table = report && (
    <ScoreTable
      score={report.score}
      names={c.sent ? { home: msg("me.ladder.you"), away: name } : { home: name, away: msg("me.ladder.you") }}
      first={c.sent ? "home" : "away"}
      msg={msg}
      unit={c.score_form?.kind === "sets" ? c.score_form.unit : undefined}
      ballsPerOver={c.score_form?.kind === "innings" ? c.score_form.ballsPerOver : undefined}
    />
  );
  const result = report && say(report.winner_entrant_id);
  const changing = changes !== null;
  const byThem = report !== null && report.by_entrant_id !== c.entrant_id;

  const said: Record<typeof step, { title: string; lines: string[]; due?: string; note?: string; act?: ReactNode }> = {
    asked: {
      title: msg("me.ladder.asked.title", { name }),
      lines: [msg("me.ladder.asked.line", { from: c.challenger.rung ?? "—", to: rung })],
      due: msg(held ? "ladder.card.replyDue" : "me.ladder.asked.due", { date }),
      note: held ? msg("me.ladder.asked.late") : plural("me.ladder.asked.note", ladder.settings.playDays, { date, name }),
      act: button("accept", msg("me.ladder.accept")),
    },
    waiting: {
      title: msg("me.ladder.wait.title", { name }),
      lines: [msg("me.ladder.wait.line", { date: day(c.issued_at), rung })],
      due: msg(held ? "ladder.card.replyDue" : "ladder.card.replyBy", { date }),
      note: held ? msg("me.ladder.wait.late", { name }) : msg("me.ladder.wait.note"),
    },
    play: {
      title: msg(late ? "me.ladder.play.late" : "me.ladder.play.title", { name, date }),
      lines: [late ? msg("me.ladder.play.lateLine") : msg("me.ladder.play.line", { rung })],
      act: open !== "report" && (
        <button type="button" data-testid="ladder-report" aria-describedby={id} disabled={busy} className="btn btn-primary min-h-11" onClick={() => setOpen("report")}>
          {msg("me.ladder.report")}
        </button>
      ),
    },
    organiser: {
      title: msg(late ? "me.ladder.play.late" : "me.ladder.play.title", { name, date }),
      lines: [...(late ? [] : [msg("me.ladder.play.line", { rung })]), msg("me.ladder.play.organiser")],
    },
    notStarted: { title: msg("me.ladder.play.title", { name, date }), lines: [msg("me.ladder.play.notStarted")] },
    scoring: { title: msg("me.ladder.scoring.title", { name }), lines: [msg("me.ladder.scoring.line")] },
    answer: {
      title: msg("me.ladder.answer.title"),
      lines: report ? [msg("me.ladder.answer.line", { name, when: moment(report.at) })] : [],
      note: report?.counts_at ? msg("me.ladder.answer.counts", { when: moment(report.counts_at) }) : undefined,
      act: (
        <>
          {button("confirm", msg("me.ladder.confirm"), report && { score: report.score })}
          <button type="button" data-testid="ladder-dispute" aria-describedby={id} disabled={busy} className="btn btn-ghost min-h-11" onClick={() => setOpen("dispute")}>
            {msg("me.ladder.wrong")}
          </button>
        </>
      ),
    },
    reported: {
      // Nobody on the other side can answer it: it never counts by itself (`counts_at` null).
      title: report?.counts_at ? msg("me.ladder.sent.title", { name }) : msg("me.ladder.sent.titleOrganiser"),
      lines: report ? [msg("me.ladder.sent.line", { when: moment(report.at) })] : [],
      note: report?.counts_at ? msg("me.ladder.sent.counts", { when: moment(report.counts_at) }) : msg("me.ladder.sent.organiser", { name }),
      act: c.can.change && report && !changing && (
        <button
          type="button"
          data-testid="ladder-change"
          aria-describedby={id}
          disabled={busy}
          className="btn btn-ghost min-h-11"
          onClick={() => {
            setProblem(null);
            setChanges(report.score);
          }}
        >
          {msg("me.ladder.sent.change")}
        </button>
      ),
    },
    disputed: {
      title: msg("me.ladder.disputed.title"),
      lines: [byThem ? msg("me.ladder.disputed.byYou") : msg("me.ladder.disputed.byThem", { name })],
      note: report?.dispute_note ? msg("ladder.note", { note: report.dispute_note }) : undefined,
    },
  };
  const { title, lines, due, note, act } = said[step];
  const hot = waitsOnReader(step);

  return (
    <section
      data-testid="ladder-band"
      data-step={step}
      data-fixture={c.fixture_id}
      aria-labelledby={id}
      className={`grid min-w-0 justify-items-start gap-2.5 border-t px-4 py-4 sm:px-5 ${hot ? "border-purple-100 bg-purple-50" : "border-slate-100 bg-slate-50"}`}
    >
      <h3 id={id} className="min-w-0 font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere]">
        {title}
      </h3>
      {lines.map((line) => (
        <p key={line} className="min-w-0 text-sm leading-relaxed text-slate-600 [overflow-wrap:anywhere]">
          {line}
        </p>
      ))}
      {due !== undefined && (
        <p className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${hot ? "text-amber-800" : "text-slate-700"}`}>
          <Clock aria-hidden className="h-4 w-4 shrink-0" />
          {due}
        </p>
      )}
      {!changing && table}
      {result !== null && step !== "disputed" && !changing && <p className="min-w-0 text-sm font-medium text-slate-800 [overflow-wrap:anywhere]">{result}</p>}
      {note !== undefined && !changing && <p className="min-w-0 whitespace-pre-line text-[13px] leading-relaxed text-slate-600 [overflow-wrap:anywhere]">{note}</p>}
      {c.change_limit_reached && (
        <p data-testid="ladder-change-limit" className="min-w-0 text-[13px] leading-relaxed text-slate-600 [overflow-wrap:anywhere]">
          {changeLimit}
        </p>
      )}
      {!readOnly && act && <div className="mt-0.5 flex flex-wrap gap-2">{act}</div>}
      {!readOnly && step === "play" && open === "report" && c.score_form !== null && (
        <ScoreForm
          form={c.score_form}
          sent={c.sent}
          them={name}
          words={words}
          outcome={(winner) => say(idOf(winner))}
          busy={busy}
          onSend={async (score) => {
            const refused = await write(c, "report", { score });
            if (refused === null) setOpen(null);
            return refused;
          }}
          onCancel={() => setOpen(null)}
        />
      )}
      {!readOnly && changing && c.score_form !== null && (
        <ScoreForm
          form={c.score_form}
          replaces={changes}
          sent={c.sent}
          them={name}
          words={words}
          outcome={(winner) => say(idOf(winner))}
          busy={busy}
          onSend={async (score) => {
            const refused = await write(c, "change", { score, replaces: changes });
            if (refused === null) setChanges(null);
            // Somebody else on this side changed it first: the card shows theirs again, and says so.
            if (refused instanceof ApiV1Error && refused.code === CHANGED) {
              setChanges(null);
              setProblem(refusal(refused));
              return null;
            }
            return refused;
          }}
          onCancel={() => setChanges(null)}
        />
      )}
      {problem !== null && (
        <p role="alert" className="w-full rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {problem}
        </p>
      )}
      {open === "dispute" && step === "answer" && report && (
        <DisputeDialog
          id={`${id}-note`}
          score={table}
          words={words}
          busy={busy}
          onSend={(text) => press("dispute", { score: report.score, ...(text === "" ? {} : { note: text }) })}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}
