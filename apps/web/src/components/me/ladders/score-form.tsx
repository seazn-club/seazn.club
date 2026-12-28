"use client";
// "Report the result": the final score of a ladder match, typed inside its card. What it asks follows the sport (`FinalScoreForm`), the reader's own
// numbers always in the first column. The same form changes a score their side sent (`replaces`). It judges no score: it says when a field is empty,
// and the server says the rest, naming the game.
import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { FinalScoreForm, FinalScoreInput, Side } from "@/lib/ladder/final-score";
import { asksShootout, draftOf, scoreOf, setRows, winnerOf, type Draft, type Who } from "./score-draft";
import type { LadderWords } from "./words";

/** One number. Its name is the row's and the column's, both on the screen. */
function Cell({ field, draft, onType, labelledBy }: { field: string; draft: Draft; onType: (field: string, text: string) => void; labelledBy: string }) {
  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      maxLength={3}
      aria-labelledby={labelledBy}
      data-testid={`ladder-score-${field}`}
      value={draft[field] ?? ""}
      onChange={(e) => onType(field, e.target.value.replace(/\D/g, ""))}
      className="input h-12 !px-1 text-center text-xl font-semibold tabular-nums"
    />
  );
}

export function ScoreForm({
  form,
  replaces,
  sent,
  them,
  words,
  outcome,
  busy,
  onSend,
  onCancel,
}: {
  form: FinalScoreForm;
  /** The score this one corrects: the form opens with it, and sends nothing while it still says the same. */
  replaces?: FinalScoreInput;
  /** The reader's side sent the challenge. */
  sent: boolean;
  /** The other side's name. */
  them: string;
  words: LadderWords;
  /** What it does to the ladder when that side has won; null for a level match. */
  outcome: (winner: Side | null) => string;
  busy: boolean;
  /** Answers null when it went through, otherwise the refusal. */
  onSend: (score: FinalScoreInput) => Promise<unknown>;
  onCancel: () => void;
}) {
  const { msg, refusal } = words;
  const id = useId();
  const [before] = useState<Draft>(() => (replaces ? draftOf(form, replaces, sent) : {}));
  const [draft, setDraft] = useState(before);
  const [problem, setProblem] = useState<string | null>(null);
  const you = msg("me.ladder.you");

  function type(field: string, text: string) {
    setProblem(null);
    setDraft((d) => ({ ...d, [field]: text }));
  }

  const score = scoreOf(form, draft, sent);
  const winner = score === null ? undefined : winnerOf(form, score);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (score === null) return setProblem(msg("me.ladder.form.incomplete"));
    if (replaces && JSON.stringify(score) === JSON.stringify(scoreOf(form, before, sent))) return onCancel();
    setProblem(null);
    const refused = await onSend(score);
    if (refused !== null) setProblem(refusal(refused, form));
  }

  const head = (who: Who) => `${id}-${who}`;
  const cells = (field: (who: Who) => string, row: string) =>
    (["me", "them"] as const).map((who) => <Cell key={who} field={field(who)} draft={draft} onType={type} labelledBy={`${row} ${head(who)}`} />);
  const pairRow = (key: string, name: string, field: (who: Who) => string) => (
    <div key={key} className="contents">
      <span id={`${id}-${key}`} className="min-w-0 text-sm text-slate-700 [overflow-wrap:anywhere]">
        {name}
      </span>
      {cells(field, `${id}-${key}`)}
    </div>
  );
  /** The two columns of numbers, the reader's first. */
  const grid = (rows: ReactNode) => (
    <div className="grid grid-cols-[minmax(3.5rem,1fr)_minmax(0,5.25rem)_minmax(0,5.25rem)] items-center gap-x-2.5 gap-y-2">
      <span />
      <span id={head("me")} className="self-end text-center text-[13px] font-medium leading-tight text-slate-800">
        {you}
      </span>
      <span id={head("them")} className="min-w-0 self-end text-center text-[13px] font-medium leading-tight text-slate-800 [overflow-wrap:anywhere]">
        {them}
      </span>
      {rows}
    </div>
  );
  /** One answer out of two or three. */
  const choice = (field: "winner" | "first", question: string, options: readonly (readonly [string, string])[]) => (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-medium text-slate-800">{question}</legend>
      <div className="grid gap-2">
        {options.map(([value, label]) => (
          <label
            key={value}
            className={`flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-lg border bg-white px-3 py-2 text-sm text-slate-800 ${draft[field] === value ? "border-purple-500 ring-1 ring-purple-500" : "border-purple-200"}`}
          >
            <input type="radio" name={`${id}-${field}`} value={value} checked={draft[field] === value} onChange={() => type(field, value)} className="h-4 w-4 shrink-0 accent-purple-600" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
  const sides = [["me", you], ["them", them]] as const;

  return (
    <form noValidate onSubmit={(e) => void send(e)} data-testid="ladder-score-form" className="grid w-full min-w-0 gap-4 sm:max-w-md">
      {form.kind === "winner" && choice("winner", msg("score.needsDecision.whoWins"), [...sides, ...(form.draw ? [["draw", msg("schedule.outcome.draw")] as const] : [])])}

      {form.kind === "totals" &&
        grid(
          <>
            {pairRow("total", msg(form.unit === "goals" ? "stat.football.goals" : "stat.generic.points"), (who) => `${who}.total`)}
            {asksShootout(form, draft) && (
              <>
                <p className="col-span-3 text-[13px] text-slate-600">{msg("me.ladder.form.shootoutHint")}</p>
                {pairRow("so", msg("ladder.score.shootout"), (who) => `${who}.so`)}
              </>
            )}
          </>,
        )}

      {form.kind === "sets" && (
        <>
          {grid(
            setRows(form, draft).flatMap(({ i, ask, tiebreak }) => [
              pairRow(
                String(i),
                ask.matchTiebreak ? msg("ladder.score.matchTiebreak") : msg(form.unit === "game" ? "ladder.score.game" : "ladder.score.set", { n: i + 1 }),
                (who) => `${who}.${i}`,
              ),
              ...(tiebreak ? [pairRow(`tb.${i}`, msg("ladder.score.tiebreak"), (who) => `${who}.tb.${i}`)] : []),
            ]),
          )}
          <p className="text-[13px] text-slate-600">{msg(form.unit === "game" ? "me.ladder.form.onlyGames" : "me.ladder.form.onlySets")}</p>
        </>
      )}

      {form.kind === "innings" && (
        <>
          {choice("first", msg("me.ladder.form.batFirst"), sides)}
          {[0, 1].map((i) => {
            const batting = draft.first === undefined ? null : (draft.first === "me") === (i === 0) ? you : them;
            return (
              <div key={i} role="group" aria-labelledby={`${id}-innings-${i}`} className="min-w-0">
                <p id={`${id}-innings-${i}`} className="mb-2 text-sm font-medium text-slate-800 [overflow-wrap:anywhere]">
                  {batting === null ? msg("ladder.score.innings", { n: i + 1 }) : msg("me.ladder.form.batting", { name: batting })}
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {(
                    [
                      ["runs", msg("stat.cricket.runs")],
                      ["wickets", msg("stat.cricket.wickets")],
                      ["overs", msg("scorepad.skin.cricket.header.overs")],
                      ["balls", msg("ladder.score.balls")],
                    ] as const
                  ).map(([field, name]) => (
                    <div key={field} className="min-w-0">
                      <span id={`${id}-${field}-${i}`} className="mb-1 block text-center text-xs text-slate-600">
                        {name}
                      </span>
                      <Cell field={`${field}.${i}`} draft={draft} onType={type} labelledBy={`${id}-innings-${i} ${id}-${field}-${i}`} />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </>
      )}

      {winner !== undefined && (
        <p data-testid="ladder-score-outcome" className="text-sm text-slate-700">
          <strong className="font-semibold text-slate-900">{outcome(winner)}</strong> {msg("me.ladder.form.then")}
        </p>
      )}
      {problem !== null && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="btn btn-primary min-h-11">
          {msg(busy ? "ladder.saving" : replaces ? "me.ladder.form.sendChange" : "me.ladder.form.send")}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className="btn btn-ghost min-h-11">
          {msg("editor.cancel")}
        </button>
      </div>
    </form>
  );
}
