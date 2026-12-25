"use client";

// Move somebody to a rung (W7b T6, RB7-D23): choose the rung, see the order it makes, confirm. The order after is the replay the server itself runs
// (`replayLadder`), never a second version of it. Only the rungs that change, and one on each side, are listed.
import { ArrowDown, ArrowUp } from "lucide-react";
import { useId, useState } from "react";
import { Modal } from "@/components/modal";
import { replayLadder } from "@/lib/ladder/replay";
import type { OrganiserLadder, OrganiserLadderRung } from "@/server/usecases/ladder";
import { NumberStepper } from "./number-stepper";
import { wholeNumber, type Speech } from "./words";

export function MoveDialog({
  view,
  mover,
  busy,
  speech,
  onMove,
  onClose,
}: {
  view: OrganiserLadder;
  mover: OrganiserLadderRung;
  busy: boolean;
  speech: Speech;
  /** Null when it went through, otherwise why not, in words. */
  onMove: (rung: number) => Promise<string | null>;
  onClose: () => void;
}) {
  const { msg } = speech;
  const rungId = useId();
  const hintId = `${rungId}-hint`;
  const [text, setText] = useState(String(mover.rung));
  const [error, setError] = useState<string | null>(null);
  const bounds = { min: 1, max: view.rungs.length };
  const rung = wholeNumber(text, bounds);
  const moves = rung !== null && rung !== mover.rung;
  const players = new Map(view.rungs.map((r) => [r.entrant_id, r]));
  const after = moves ? replayLadder([...players.keys()], [{ kind: "place", entrant: mover.entrant_id, rung }]) : [];
  const shown = after
    .map((id, i) => ({ ...players.get(id)!, now: i + 1 }))
    .filter(({ now }) => now >= Math.min(rung!, mover.rung) - 1 && now <= Math.max(rung!, mover.rung) + 1);

  async function confirm() {
    if (!moves) return;
    setError(null);
    setError(await onMove(rung));
  }

  return (
    <Modal
      title={msg("ladder.move.title", { name: mover.name })}
      placement="side"
      closeSize="lg"
      closeLabel={msg("editor.cancel")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost min-h-11" onClick={onClose}>
            {msg("editor.cancel")}
          </button>
          <button type="button" data-testid="ladder-move-confirm" className="btn btn-primary min-h-11" disabled={busy || !moves} onClick={() => void confirm()}>
            {busy ? msg("ladder.saving") : moves ? msg("ladder.move.confirm", { n: rung }) : msg("ladder.move.choose")}
          </button>
        </>
      }
    >
      <div className="min-w-0 space-y-5 pb-1" data-testid="ladder-move">
        {error !== null && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <label htmlFor={rungId} className="block text-sm font-medium text-slate-900">
              {msg("ladder.move.rung")}
            </label>
            <p id={hintId} className="text-xs text-slate-600">
              {msg("ladder.move.range", { max: bounds.max, now: mover.rung })}
            </p>
          </div>
          <NumberStepper
            id={rungId}
            testId="ladder-move-rung"
            text={text}
            fallback={mover.rung}
            bounds={bounds}
            less={{ label: msg("ladder.move.up"), icon: ArrowUp }}
            more={{ label: msg("ladder.move.down"), icon: ArrowDown }}
            describedBy={hintId}
            onText={setText}
          />
        </div>
        {moves && (
          <div className="min-w-0">
            <h4 className="mb-2 text-sm font-semibold text-slate-900">{msg("ladder.move.after")}</h4>
            <ol role="list" aria-live="polite" data-testid="ladder-move-after" className="divide-y divide-purple-50 rounded-xl border border-purple-100">
              {shown.map((r) => {
                const isMover = r.entrant_id === mover.entrant_id;
                const change = isMover ? msg("ladder.move.from", { n: mover.rung }) : r.now === r.rung ? msg("ladder.move.same") : msg("ladder.move.was", { n: r.rung });
                return (
                  <li key={r.entrant_id} className={`flex min-w-0 items-baseline gap-3 px-3 py-2.5 ${isMover ? "bg-purple-50" : ""}`}>
                    <span className="w-6 shrink-0 text-center font-display text-base font-semibold tabular-nums text-purple-900">{r.now}</span>
                    <span className={`min-w-0 flex-1 text-sm text-slate-900 [overflow-wrap:anywhere] ${isMover ? "font-semibold" : ""}`}>{r.name}</span>
                    <span className="shrink-0 text-xs text-slate-600">{change}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>
    </Modal>
  );
}
