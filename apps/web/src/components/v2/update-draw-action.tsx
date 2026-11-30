"use client";
// W6 T14d (sign-off 4a): a Start refused with KO_START_NEEDS_UPDATE_DRAW says "press Update draw first", and the button was a screen away
// (864 px at 1280, 1370 at 320, and at 320 inside the Stage tools sheet). Both Start doors - the launch card and the schedule board - now
// carry Update draw beside the sentence. It is NOT a second writer: it posts the stage card's own Generate (`/api/v1/stages/{id}/generate`,
// the call `stages-panel.tsx` `act("generate")` makes), whose answer is "Update draw" on a drawn bracket whose roster moved.
// The shape of `third-place-use-shared.tsx`: a pure reader of the refusal (`updateDrawOfferFrom`) and one button.
// Fix round 1 (I1): the Generate's ANSWER is not thrown away. Start refuses a redraw precisely because it has no notice to say what the redraw did
// (generate-tx.ts), so `onDone` receives the card's own notice text (`generateNoticeText`, the stage card's one spelling): the redraw, the slots it
// freed, the manual ranks it cleared, "printed scorer sheets stop working". The card's Update draw asks no confirm, so neither does this.
import { useState } from "react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { generateNoticeText, type GenerateNoticeWire } from "@/lib/generate-notice";
import { knockoutRefusalText } from "@/lib/knockout-refusals";

/** The stage a KO_START_NEEDS_UPDATE_DRAW refusal names; null for every other refusal, and for one that names no stage to act on.
 *  The FROZEN variant is deliberately not an offer: Update draw is refused while the schedule is frozen, so its sentence says unfreeze first. */
export function updateDrawOfferFrom(err: unknown): { stageId: string } | null {
  if (!(err instanceof ApiV1Error) || err.code !== "KO_START_NEEDS_UPDATE_DRAW") return null;
  const stageId = err.extra.stageId;
  return typeof stageId === "string" && stageId.length > 0 ? { stageId } : null;
}

export function UpdateDrawAction({
  stageId,
  onDone,
  onBusyChange,
  disabled = false,
}: {
  stageId: string;
  /** Called once the Generate landed, with the notice the stage card would show for the same answer. */
  onDone: (notice: string) => void | Promise<void>;
  /** Told when the Generate starts and ends, so the surface can hold its Start while a redraw is in flight. */
  onBusyChange?: (busy: boolean) => void;
  disabled?: boolean;
}) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function update() {
    setBusy(true);
    onBusyChange?.(true);
    setError(null);
    let out: GenerateNoticeWire;
    try {
      out = await apiV1<GenerateNoticeWire>(`/api/v1/stages/${stageId}/generate`, { method: "POST", json: {} });
    } catch (err) {
      setError(err instanceof ApiV1Error ? (knockoutRefusalText(err.code, err.extra, msg) ?? err.message) : msg("schedule.error.failed"));
      setBusy(false);
      onBusyChange?.(false);
      return;
    }
    setBusy(false);
    onBusyChange?.(false);
    await onDone(generateNoticeText(out, msg, msgPlural, locale));
  }
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" data-testid="start-refusal-update-draw" disabled={busy || disabled} onClick={() => void update()} className="btn btn-ghost min-h-11 px-3 py-1.5 text-xs">
        {msg("schedule.updateDraw")}
      </button>
      {error && <span className="text-xs text-red-600" data-testid="start-refusal-update-draw-error">{error}</span>}
    </span>
  );
}
