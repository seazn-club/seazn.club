"use client";

// The division's Start: POST /divisions/{id}/start and every refusal it can answer with, read ONE way for each surface that offers
// it - the division header (`launch-actions.tsx`) and Start match on a match page whose division nobody has started
// (`fixture-console.tsx`, owner ruling 2026-12-22). Each surface says what follows a start that landed (`onStarted`) and where the
// refusal sits; how each refusal is told apart and put in the reader's language lives here alone.
//
// The refusal is drawn by two plain functions, not by a component of its own: each surface keeps these elements in its own output,
// where its tests read them (`components/__tests__/_hook-harness.tsx` renders one level deep).
import { useState, type ReactNode } from "react";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { PUBLISH_BLOCKED, PUBLISH_UNACKNOWLEDGED } from "@/lib/schedule-board";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { isSwissRefusalCode } from "@/lib/swiss-refusals";
import { swissRefusalText } from "@/lib/swiss-refusal-text";
import { isKnockoutRefusalCode, knockoutRefusalText } from "@/lib/knockout-refusals";
import { isDoubleElimRefusalCode, doubleElimRefusalText } from "@/lib/double-elim-refusals";
import { americanoErrorText } from "@/lib/americano-error";
import { isRoundRobinRefusalCode } from "@/lib/roundrobin-refusals";
import { undoRefusalText } from "@/lib/undo-refusals";
import { ThirdPlaceUseShared, tooFewOfferFrom } from "@/components/v2/third-place-use-shared";
import { UpdateDrawAction, updateDrawOfferFrom } from "@/components/v2/update-draw-action";
import { ScheduleGateDialog } from "@/components/v2/board/schedule-gate-dialog";
import type { BoardConflict, BoardFixture } from "@/components/v2/board/types";

export interface StartDivision {
  busy: boolean;
  error: string | null;
  /** A play-off stage that fell under four entrants: the stage, and its count. */
  tooFew: { stageId: string; entrants: number } | null;
  /** W6 T14d (sign-off 4a): refused because the bracket must be drawn again - the stage whose Update draw is the remedy. */
  updateDraw: { stageId: string } | null;
  /** The green line after an inline Update draw landed. */
  notice: string | null;
  /** Fix round 1 (M3): the inline Update draw is in flight - Start waits (two writes to one division at once would see a half-moved draw). */
  redrawing: boolean;
  paywall: string | null;
  /** The publish gate's refusal: Start publishes the schedule, so it is refused the two ways publish is (#230 item 2 follow-up). */
  gate: { kind: "blocking" | "warnings"; conflicts: BoardConflict[] } | null;
  /** POST the start. Resolves true once it landed and `onStarted` has run; false on a refusal, which is now in this state. */
  start: (acknowledgeWarnings?: boolean) => Promise<boolean>;
  /** Forget the last refusal's line (a surface clears it as the confirmation opens). */
  clearError: () => void;
  dismissGate: () => void;
  setRedrawing: (on: boolean) => void;
  /** An inline Update draw landed: the refusal is answered and `notice` says what the redraw did. */
  redrawDone: (notice: string) => void;
}

export function useStartDivision({
  divisionId,
  onStarted,
}: {
  divisionId: string;
  /** What follows a start that landed: the header goes to the fixtures and reads the page again; the match page starts its match. */
  onStarted: (out: { generated: number }) => void | Promise<void>;
}): StartDivision {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tooFew, setTooFew] = useState<{ stageId: string; entrants: number } | null>(null);
  const [updateDraw, setUpdateDraw] = useState<{ stageId: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [redrawing, setRedrawing] = useState(false);
  const [paywall, setPaywall] = useState<string | null>(null);
  // Without this the 422 was flattened into `err.message` in a red span, `extra.conflicts` was dropped, and there was no control
  // that could send `acknowledge_warnings` - the same dead end the BOARD's start button had, left behind when that one was fixed.
  const [gate, setGate] = useState<StartDivision["gate"]>(null);

  async function start(acknowledgeWarnings = false): Promise<boolean> {
    setBusy(true);
    setError(null);
    setTooFew(null);
    setUpdateDraw(null);
    setNotice(null);
    try {
      const out = await apiV1<{ generated: number }>(`/api/v1/divisions/${divisionId}/start`, {
        method: "POST",
        // No body unless the organiser is acknowledging: /start parses an absent one as `{}` and every existing key client POSTs
        // it with none, so the console must not start requiring one.
        json: acknowledgeWarnings ? { acknowledge_warnings: true } : undefined,
      });
      setGate(null);
      await onStarted(out);
      return true;
    } catch (err) {
      if (err instanceof ApiV1Error && err.code === "PAYMENT_REQUIRED") {
        setPaywall(String(err.extra.feature_key ?? ""));
      } else if (err instanceof ApiV1Error && (err.code === PUBLISH_BLOCKED || err.code === PUBLISH_UNACKNOWLEDGED)) {
        // Re-opened rather than closed on a second refusal: an organiser who acknowledges warnings while somebody else drags a card
        // into a court clash must be told THAT, not dropped back believing it started. `kind` is read off the CODE, never recomputed
        // from the rows - the server's blocking test and the rows' own `blocking` flags disagree by design.
        setGate({
          kind: err.code === PUBLISH_BLOCKED ? "blocking" : "warnings",
          conflicts: (err.extra.conflicts as BoardConflict[] | undefined) ?? [],
        });
      } else if (err instanceof ApiV1Error && isSwissRefusalCode(err.code)) {
        // W3 T11 (X-SW-16): a Swiss with more rounds than its field can pair - the refusal and the field's guidance in the reader's
        // language, never the server's English sentence.
        setError(swissRefusalText(err.code, err.extra, msg, msgPlural));
      } else if (tooFewOfferFrom(err) !== null) {
        // B4 fix round 1 (I-2; pick 7A): a play-off stage that fell under four entrants - the count, and the button that saves
        // Shared on the stage the refusal names and starts again.
        const offer = tooFewOfferFrom(err)!;
        setError(msg("thirdPlace.tooFewCount", { count: offer.entrants }));
        setTooFew(offer);
      } else if (err instanceof ApiV1Error && isKnockoutRefusalCode(err.code)) {
        // W4 B2 fix round 1 (G1): Start reconciles a root knockout drawn before its roster moved, and refuses by name when that
        // would redraw over organiser setup - the knockout table's sentence, in the reader's language.
        setError(knockoutRefusalText(err.code, err.extra, msg));
        // W6 T14d: "press Update draw first" carries the button (the stage the refusal names; none for the frozen variant, whose
        // remedy is Unfreeze).
        setUpdateDraw(updateDrawOfferFrom(err));
      } else if (err instanceof ApiV1Error && isDoubleElimRefusalCode(err.code)) {
        // W6 T11 (RB6-E1, RB6-E2): Start draws the first stage, so a double elimination of 0 or 1 entrants is refused here, by name.
        setError(doubleElimRefusalText(err.code, err.extra, msg));
      } else if (err instanceof ApiV1Error && isRoundRobinRefusalCode(err.code)) {
        // W5 stress fix F7: a round-robin refusal (a stored group stage of more pools than A-Z holds, RR_TOO_MANY_POOLS, or a
        // redraw Start would make over setup) - the table's sentence in the reader's language, never the server's English.
        setError(undoRefusalText(err.code, err.extra, msg, locale));
      } else if (err instanceof ApiV1Error && americanoErrorText(err, msg) !== null) {
        // W7a T10 fix round 1 (I1; RB7-E2, E3, R4): Start draws the first stage, so an americano or mexicano under 4 players, with
        // no court, holding a team entrant or a pair format the division cannot play is refused here - in the reader's language,
        // off its code.
        setError(americanoErrorText(err, msg));
      } else {
        setError(err instanceof Error ? err.message : msg("launch.failedStart"));
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  return {
    busy,
    error,
    tooFew,
    updateDraw,
    notice,
    redrawing,
    paywall,
    gate,
    start,
    clearError: () => setError(null),
    dismissGate: () => setGate(null),
    setRedrawing,
    redrawDone: (redrawNotice) => {
      setError(null);
      setUpdateDraw(null);
      setNotice(`${redrawNotice} ${msg("launch.updateDrawDone")}`);
    },
  };
}

/** The refusal's inline lines, in the order the header always drew them: the paywall, the sentence, Update draw beside it, the
 *  green line after a redraw, and Use shared for a play-off under four. `onRedrawn` is the surface's own re-read after an inline
 *  Update draw (the organiser then presses Start again). */
export function startDivisionRefusalLines(
  run: StartDivision,
  { viewerPlan, onRedrawn }: { viewerPlan: ViewerPlan; onRedrawn: () => void },
): ReactNode {
  return (
    <>
      {run.paywall && <UpgradeGate feature={run.paywall} compact viewerPlan={viewerPlan} />}
      {run.error && <span className="text-xs text-red-600">{run.error}</span>}
      {run.error && run.updateDraw && (
        <UpdateDrawAction
          stageId={run.updateDraw.stageId}
          disabled={run.busy}
          onBusyChange={run.setRedrawing}
          onDone={(redrawNotice) => {
            // The same Generate the stage card's Update draw runs landed: the refusal is answered, the card's own notice says what
            // the redraw did (I1), and Start is pressed again by the organiser.
            run.redrawDone(redrawNotice);
            onRedrawn();
          }}
        />
      )}
      {run.notice && !run.error && (
        <span role="status" data-testid="launch-update-draw-done" className="text-xs text-emerald-700">
          {run.notice}
        </span>
      )}
      {run.error && run.tooFew && (
        <ThirdPlaceUseShared
          stageId={run.tooFew.stageId}
          onDone={async () => {
            await run.start();
          }}
          disabled={run.busy}
        />
      )}
    </>
  );
}

/** The way through the publish gate - and, for a blocking board, the honest report that there is none. The same dialog the
 *  board's start button opens, so every path to the same endpoint refuses identically. `board` and `entrantNames` only name the
 *  matches it refuses. */
export function startDivisionGateDialog(
  run: StartDivision,
  { board, entrantNames }: { board: BoardFixture[]; entrantNames: Record<string, string> },
): ReactNode {
  return (
    <ScheduleGateDialog
      gate={run.gate ? { ...run.gate, action: "start" } : null}
      board={board}
      entrantNames={entrantNames}
      feedLabels={{}}
      busy={run.busy}
      onConfirm={() => void run.start(true)}
      onDismiss={run.dismissGate}
    />
  );
}
