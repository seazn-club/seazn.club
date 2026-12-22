"use client";

// The New player pop-up (owner, 2026-12-08 and 2026-12-22): the app's Modal (a bottom sheet on a phone) round the one person form. The
// Players list and the add-entrant form both open it. State and the create itself belong to whoever opened it; this only draws.
import { createPortal } from "react-dom";
import { Modal } from "@/components/modal";
import { useMsg } from "@/components/i18n/dict-provider";
import { PersonForm, type PersonDraft } from "@/components/v2/person-form";

export interface NewPlayerNote {
  tone: "done" | "error";
  text: string;
}

export function NewPlayerDialog({
  busy,
  note,
  initialName,
  onCreate,
  onClose,
}: {
  busy: boolean;
  note: NewPlayerNote | null;
  /** The Full name the form opens with (the pair picker's search text); absent, a blank box. */
  initialName?: string;
  onCreate: (payload: PersonDraft, photo: File | null) => unknown;
  /** Cancel, the close button, Escape and a tap outside. */
  onClose: () => void;
}) {
  const msg = useMsg();
  const panel = (
    <Modal title={msg("entrants.add.newPlayer.label")} closeLabel={msg("entrants.add.newPlayer.close")} closeSize="lg" onClose={onClose}>
      <div data-testid="new-player-dialog" className="min-w-0 space-y-3">
        {note && (
          <p role="alert" data-testid="new-player-note" data-tone={note.tone} className="text-sm text-red-600">
            {note.text}
          </p>
        )}
        <PersonForm
          busy={busy}
          onSubmit={onCreate}
          onCancel={onClose}
          autoFocusName
          initialName={initialName}
          testIdPrefix="new-player"
          submitLabel={msg("entrants.add.newPlayer.create")}
          busyLabel={msg("entrants.add.newPlayer.creating")}
          cancelLabel={msg("entrants.add.newPlayer.cancel")}
        />
      </div>
    </Modal>
  );
  // Out of the opener's DOM: the entry form is a form, a form may not sit inside a form, and Enter in here must reach only this one.
  return typeof document === "undefined" ? panel : createPortal(panel, document.body);
}
