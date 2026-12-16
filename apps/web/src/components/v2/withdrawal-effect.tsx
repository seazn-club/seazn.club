"use client";

// The Withdraw confirmation's body (#254, owner decision D7): ONE plain sentence saying what withdrawing does to THIS entrant's matches - "played 2 of 4,
// so the 2 still to play become walkovers" - read when the dialog opens from the cascade's own decision (`GET /entrants/{id}/withdrawal-preview`, which
// calls the functions the withdrawal applies; the numbers are `withdrawalEffectOf`'s, never worked out here).
//
// It NEVER gates the write. The dialog is open and the Withdraw button live from the first frame; while the answer is coming the body says so, and when it
// cannot be read - or the answer would need more than a sentence (an americano, a lucky loser, mixed stages) - the general per-format words (ruling 260)
// stand in, so the confirmation is never less truthful than it was. The confirm dialog renders this OUTSIDE the console's dictionary provider, so the
// words come in as functions, resolved by the caller (like `disqualifyConfirmBody`).
import { useEffect, useState } from "react";
import { isWithdrawalPreview, withdrawalEffectLine } from "@/lib/withdrawal-consequence";

type T = (key: string, vars?: Record<string, string | number>) => string;
type Plural = (key: string, count: number, vars?: Record<string, string | number>) => string;

/** Where the read stands: coming, read (`line` null = more than one sentence's worth), or not readable. */
export type WithdrawalEffectState = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; line: string | null };

/** The body for a state. A pure function of its inputs, so the three states are one function the tests and the screen share. */
export function WithdrawalEffectBody({ state, t, removable }: { state: WithdrawalEffectState; t: T; removable: boolean }) {
  return (
    <div className="min-w-0 space-y-2" data-testid="withdraw-effect" data-state={state.kind === "ready" && state.line === null ? "general" : state.kind} aria-live="polite">
      {state.kind === "loading" && <p className="text-sm text-slate-600">{t("withdrawal.consequence.loading")}</p>}
      {state.kind === "ready" && state.line !== null && (
        <>
          <p data-testid="withdraw-effect-line" className="text-sm leading-snug text-slate-800">
            {state.line}
          </p>
          {removable && (
            <p data-testid="withdraw-effect-remove-hint" className="text-xs leading-snug text-slate-600">
              {t("withdrawal.effect.useRemove")}
            </p>
          )}
        </>
      )}
      {state.kind === "failed" && <p className="text-sm text-slate-600">{t("withdrawal.consequence.failed")}</p>}
      {(state.kind === "failed" || (state.kind === "ready" && state.line === null)) && <p>{t("confirm.withdrawEntrant.body")}</p>}
    </div>
  );
}

export function WithdrawalEffect({ read, t, plural, removable }: { read: () => Promise<unknown>; t: T; plural: Plural; removable: boolean }) {
  const [state, setState] = useState<WithdrawalEffectState>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    read().then(
      (preview) => {
        if (live) setState(isWithdrawalPreview(preview) ? { kind: "ready", line: withdrawalEffectLine(preview, t, plural) } : { kind: "failed" });
      },
      () => {
        if (live) setState({ kind: "failed" });
      },
    );
    return () => {
      live = false;
    };
  }, [read, t, plural]);
  return <WithdrawalEffectBody state={state} t={t} removable={removable} />;
}
