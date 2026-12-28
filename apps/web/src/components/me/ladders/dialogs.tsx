"use client";
// The two questions the Ladders tab asks before it sends: a challenge says what it can lead to, and a dispute asks what the right score is. A sheet
// from the bottom on a phone.
import { useState, type ReactNode } from "react";
import { Modal } from "@/components/modal";
import { DISPUTE_NOTE_MAX } from "@/lib/ladder/self-serve";
import type { MyLadder } from "@/server/usecases/ladder-selfserve";
import type { LadderWords } from "./words";

/** Sends, and answers null when it went through, otherwise the refusal in words. */
export type Send = () => Promise<string | null>;

function AskFirst({ title, words, busy, sendLabel, testId, onSend, onClose, children }: {
  title: string;
  words: LadderWords;
  busy: boolean;
  sendLabel: string;
  testId: string;
  onSend: Send;
  onClose: () => void;
  children: ReactNode;
}) {
  const { msg } = words;
  const [problem, setProblem] = useState<string | null>(null);
  async function send() {
    setProblem(null);
    const refused = await onSend();
    if (refused === null) onClose();
    else setProblem(refused);
  }
  return (
    <Modal
      title={title}
      closeSize="lg"
      closeLabel={msg("schedule.close")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost min-h-11" onClick={onClose}>
            {msg("editor.cancel")}
          </button>
          <button type="button" data-testid={testId} disabled={busy} className="btn btn-primary min-h-11" onClick={() => void send()}>
            {busy ? msg("ladder.saving") : sendLabel}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {children}
        {problem !== null && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {problem}
          </p>
        )}
      </div>
    </Modal>
  );
}

export function ChallengeDialog({ ladder, from, to, ...rest }: {
  ladder: MyLadder;
  /** The reader's entry that challenges, and the one it challenges. */
  from: MyLadder["mine"][number];
  to: MyLadder["rungs"][number];
  words: LadderWords;
  busy: boolean;
  onSend: Send;
  onClose: () => void;
}) {
  const { msg, plural } = rest.words;
  const { replyDays, maxOpenSent } = ladder.settings;
  const facts: [string, string][] = [
    [
      msg("me.ladder.send.win"),
      from.rung - to.rung === 1 ? msg("me.ladder.send.winNext", { n: to.rung, name: to.name, down: from.rung }) : msg("me.ladder.send.winFar", { n: to.rung, name: to.name }),
    ],
    [msg("me.ladder.send.lose"), msg("me.ladder.send.loseBody")],
    [msg("me.ladder.send.noReply"), plural("me.ladder.send.noReplyBody", replyDays)],
    ...(maxOpenSent === 1 ? [[msg("me.ladder.send.until"), msg("me.ladder.send.untilBody")] as [string, string]] : []),
  ];
  return (
    <AskFirst title={msg("me.ladder.challengeName", { name: to.name })} sendLabel={msg("me.ladder.send")} testId="ladder-send-challenge" {...rest}>
      <dl className="divide-y divide-slate-100">
        {facts.map(([when, then]) => (
          <div key={when} className="py-3 first:pt-0 last:pb-0">
            <dt className="font-semibold text-slate-800">{when}</dt>
            <dd className="mt-0.5 leading-relaxed text-slate-600 [overflow-wrap:anywhere]">{then}</dd>
          </div>
        ))}
      </dl>
    </AskFirst>
  );
}

export function DisputeDialog({ id, score, onSend, ...rest }: {
  id: string;
  /** The score that was sent, as the card draws it. */
  score: ReactNode;
  words: LadderWords;
  busy: boolean;
  onSend: (note: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const { msg } = rest.words;
  const [note, setNote] = useState("");
  return (
    <AskFirst title={msg("me.ladder.wrong.title")} sendLabel={msg("me.ladder.wrong.send")} testId="ladder-send-dispute" onSend={() => onSend(note.trim())} {...rest}>
      <p className="leading-relaxed">{msg("me.ladder.wrong.body")}</p>
      {score}
      <div>
        <label htmlFor={id} className="label !text-sm">
          {msg("me.ladder.wrong.note")}
        </label>
        <textarea
          id={id}
          data-testid="ladder-dispute-note"
          rows={3}
          maxLength={DISPUTE_NOTE_MAX}
          value={note}
          aria-describedby={`${id}-hint`}
          onChange={(e) => setNote(e.target.value)}
          className="textarea text-base"
        />
        <p id={`${id}-hint`} className="mt-1 text-[13px] text-slate-600">
          {msg("me.ladder.wrong.hint")}
        </p>
      </div>
    </AskFirst>
  );
}
