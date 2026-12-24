"use client";
// Match Day's Start match on a called court whose division nobody has started (owner rulings 2026-12-22, mdc01): the press asks the
// division's own Start confirmation HERE, over Match Day. Cancel sends nothing - the match stays called and the organiser stays on
// the day. Confirm starts the division, then goes on to the pad to start the match exactly as the card's plain Start match does
// (`START_ON_OPEN`: the console presses its own Start once; the division being open now, it asks nothing more).
//
// The start and every refusal it can answer with are the shared hook's (`use-start-division.tsx`, the division header's and the
// match page's), so a refusal reads the same here as there; the confirmation is the header's own dialog, in its from-a-match form.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { t } from "@/lib/i18n-runtime";
import { START_ON_OPEN } from "@/lib/match-day/start-on-open";
import { StartConfirmDialog } from "@/components/v2/start-confirm-dialog";
import { startDivisionGateDialog, startDivisionRefusalLines, useStartDivision } from "@/components/v2/use-start-division";
import type { DivisionStartIn } from "@/components/v2/fixture-console";
import type { MatchDayCtx } from "./court-focus";

export function CalledStartMatch({ ctx, padHref, offer }: { ctx: MatchDayCtx; padHref: string; offer: DivisionStartIn }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  /** The division started and the pad is loading: the button stays off, so a second press cannot start it twice. */
  const [leaving, setLeaving] = useState(false);
  const run = useStartDivision({
    divisionId: offer.divisionId,
    onStarted: () => {
      setLeaving(true);
      router.push(`${padHref}${START_ON_OPEN}`);
    },
  });
  return (
    <>
      <button
        type="button"
        data-testid="md-start-match"
        aria-haspopup="dialog"
        disabled={run.busy || run.redrawing || leaving}
        onClick={() => {
          run.clearError();
          setConfirming(true);
        }}
        className="btn btn-primary mt-4 min-h-11 w-full justify-center disabled:opacity-60"
      >
        {t(ctx.dict, "matchDay.called.start")}
      </button>
      {/* A refusal on the card's dark face: on a light strip of its own, so the header's red line stays readable. Empty, it draws nothing. */}
      <div data-testid="md-start-refusal" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-white p-2 empty:hidden">
        {startDivisionRefusalLines(run, { viewerPlan: ctx.viewerPlan, onRedrawn: () => router.refresh() })}
      </div>
      <StartConfirmDialog
        open={confirming}
        fromMatch
        entrantsLine={offer.entrantsLine}
        competitionPromotes={offer.competitionPromotes}
        // This match is one of them.
        fixturesExist
        unlistedDraft={offer.unlistedDraft}
        settingsHref={offer.settingsHref}
        busy={run.busy}
        onConfirm={() => {
          // Closed BEFORE the POST, as the match page does: a refusal can then land in the publish gate's dialog below, never two at once.
          setConfirming(false);
          void run.start();
        }}
        onCancel={() => setConfirming(false)}
      />
      {startDivisionGateDialog(run, { board: offer.board, entrantNames: offer.entrantNames })}
    </>
  );
}
