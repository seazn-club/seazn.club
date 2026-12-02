"use client";
// W6 app PR B, Task 10 (X-DE-9; R24 pick 2, option A; owner rulings 293, 305(a)): a double-elimination stage's Grand final, in the stage card's settings -
// the Third place mount's twin (`stage-third-place.tsx`). An organiser changes it until the FIRST grand final has a result (PATCH /stages/{id}
// `{ bracketReset }`, which adds or removes the unplayed reset row in the stage's own fixtures); once it has one the control is READ-ONLY and says the
// owner's sentence. `locked` is the SERVER's answer (the page reads `grandFinalHasResult`, the one predicate the PATCH refuses on), never a guess made
// here from the lines on screen: a vacant title, joint winners or a walkover lock it as surely as a played match.
//
// The flip writes no ledger row and has no Undo (Task 9): flipping back is the undo. So the one thing an organiser could lose without noticing - the time
// and court the removed reset held - is said once, here, in a notice that outlives the page's re-read. The PATCH answer names only the removed row
// (`released_slot.fixture_id`); the words for its slot are the card's own (`resetSlot`, read off the stage's fixtures BEFORE the row goes).
//
// BUSY UNTIL THE PAGE IS READ AGAIN (fix round 1, M1). `router.refresh()` returns at once; the new `config` arrives some time later. Releasing `busy` at the
// PATCH's end left a window where the control showed the OLD stored value, enabled, and `reset === stored` swallowed a tap that put it back. So a saved flip
// holds the control busy until a newer `config` arrives: the page's re-read hands this card a freshly deserialised object, so an unchanged reference means the
// read has not landed. Only a SAVED flip holds; a refusal and a failure release at once (nothing was written, and the page is read again on a refusal).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMsg } from "@/components/i18n/dict-provider";
import { GrandFinalChoice } from "@/components/v2/grand-final-choice";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { doubleElimRefusalText } from "@/lib/double-elim-refusals";
import { bracketResetOf } from "@/lib/grand-final";
import { SCHEDULE_LOCKED_CODE } from "@/lib/schedule-lock";

/** The part of `PATCH /stages/{id} { bracketReset }`'s answer this card reads. */
interface PatchAnswer {
  /** On -> off: the removed reset's time or court, reported once; null when it held none or nothing changed. */
  released_slot: { fixture_id: string } | null;
}

export function StageGrandFinal({
  stageId,
  config,
  locked,
  resetSlot,
  canEdit,
}: {
  stageId: string;
  config: Record<string, unknown> | null | undefined;
  /** The first grand final has a result (`grandFinalHasResult`, read by the page): the setting cannot change any more. */
  locked: boolean;
  /** The stage's reset row and the words for the slot it holds, as the card shows it now (`resetSlotOf`); null when it has no reset row. */
  resetSlot: { fixtureId: string; label: string | null } | null;
  canEdit: boolean;
}) {
  const msg = useMsg();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The `config` the card held when a flip was saved: until a different one arrives the page has not been read again.
  const [savedAt, setSavedAt] = useState<{ config: Record<string, unknown> | null | undefined } | null>(null);
  const reading = savedAt !== null && savedAt.config === config;
  const stored = bracketResetOf(config);

  async function pick(reset: boolean) {
    // a saved flip is waiting for the page to be read again: `stored` is stale, so a pick now would be judged against the wrong value
    if (reset === stored || reading) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const answer = await apiV1<PatchAnswer>(`/api/v1/stages/${stageId}`, { method: "PATCH", json: { bracketReset: reset } });
      const released = answer?.released_slot ?? null;
      if (released !== null) {
        const named = resetSlot !== null && resetSlot.fixtureId === released.fixture_id ? resetSlot.label : null;
        setNotice(named === null ? msg("grandFinal.releasedNoSlot") : msg("grandFinal.released", { slot: named }));
      }
      setSavedAt({ config });
      router.refresh();
    } catch (err) {
      const named = err instanceof ApiV1Error ? (err.code === SCHEDULE_LOCKED_CODE ? msg("stage.error.scheduleFrozen") : doubleElimRefusalText(err.code, err.extra, msg)) : null;
      setError(named ?? (err instanceof Error ? err.message : msg("schedule.error.failed")));
      // A refusal means the page's last read is stale (a result landed, so the lock is on): read it again.
      if (err instanceof ApiV1Error) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (!canEdit) return null;
  return (
    <div className="min-w-0 space-y-2 border-b border-slate-100 px-4 py-3" data-testid="stage-grand-final">
      <GrandFinalChoice value={stored} onChange={(reset) => void pick(reset)} readOnlyReason={locked ? msg("grandFinal.locked") : null} busy={busy || reading} testId="stage-grand-final-choice" />
      {notice && (
        <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800" data-testid="stage-grand-final-notice">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600" data-testid="stage-grand-final-error">
          {error}
        </p>
      )}
    </div>
  );
}
