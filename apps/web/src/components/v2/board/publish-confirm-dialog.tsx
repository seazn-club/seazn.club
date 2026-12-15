"use client";

// The question asked before a schedule goes to players (#100, D5, owner 2026-12-15). Publishing sends nothing: it lets the public
// page and the calendar feeds show the times, and the dialog says exactly that, because "Publish" on its own reads as "tell the
// players".
//
// ONE dialog for BOTH routes: the division board's own Publish button, and the competition board's "Publish all". They differ
// only in the title (the second names how many divisions go). The sentence under it is the same, so the two cannot disagree
// about who sees what.
//
// THE TRUTH FOLLOWS THE COMPETITION'S VISIBILITY. A private competition has no public page and no calendar feed (both answer
// 404), so "players and visitors see these times" would be false there: nobody outside the organisation sees anything until it is
// made public. Public and link-only competitions are read by anyone with the page's address.
import { ConfirmDialog } from "@/components/v2/confirm-dialog";
import { useMsg, usePlural } from "@/components/i18n/dict-provider";

/** What is waiting for the organiser's yes. `null` = nothing asked. */
export type PublishAsk = { scope: "division" } | { scope: "competition"; count: number };

export function PublishConfirmDialog({
  ask,
  visibility,
  busy,
  onConfirm,
  onCancel,
}: {
  ask: PublishAsk | null;
  /** The competition's visibility (`private`, `unlisted` or `public`). Unknown reads as shown to the public. */
  visibility?: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const msg = useMsg();
  const plural = usePlural();
  return (
    <ConfirmDialog
      open={ask !== null}
      testId="board-publish"
      title={
        ask?.scope === "competition"
          ? plural("board.publishConfirm.titleAll", ask.count)
          : msg("board.publishConfirm.title")
      }
      confirmLabel={ask?.scope === "competition" ? msg("board.publishAll.cta") : msg("board.publish")}
      confirmVariant="primary"
      cancelLabel={msg("board.cancel")}
      // The confirm label is a whole sentence in French and Dutch; side by side with Cancel it wraps to three lines at 320.
      stackActions
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p data-testid="board-publish-body" data-visibility={visibility === "private" ? "private" : "public"}>
        {msg(visibility === "private" ? "board.publishConfirm.bodyPrivate" : "board.publishConfirm.body")}
      </p>
    </ConfirmDialog>
  );
}
