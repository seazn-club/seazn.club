"use client";

// "Edit details" on a player's page: the shared person form opened on what is stored. It saves through the routes the Players list uses, so
// a new name still reaches the entrants named after the player and the public pages that show them (`patchPerson`).
import { startTransition, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { useMsg } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { PersonForm, uploadPersonPhoto, type PersonDraft, type StoredPerson } from "@/components/v2/person-form";

/** The fields that differ from what is stored: a PATCH that repeated the rest would undo a change made elsewhere meanwhile. */
function changesOf(stored: StoredPerson, draft: PersonDraft): Partial<PersonDraft> {
  const next: PersonDraft = { ...draft, full_name: draft.full_name.trim() };
  const changed: Partial<PersonDraft> = {};
  if (next.full_name !== stored.full_name) changed.full_name = next.full_name;
  if (next.dob !== stored.dob) changed.dob = next.dob;
  if (next.gender !== stored.gender) changed.gender = next.gender;
  if (next.external_ref !== stored.external_ref) changed.external_ref = next.external_ref;
  const was = stored.consent;
  if (next.consent.public_name !== was.public_name || next.consent.public_photo !== was.public_photo) changed.consent = next.consent;
  return changed;
}

export function EditPlayerDialog({
  person,
  alsoNamed,
  onClose,
}: {
  person: StoredPerson & { id: string };
  /** Somewhere else that keeps their name: a new one is sent there after the record has it. `failed` is what the dialog says when only that
   *  was refused; it stays open, and saving again sends the name there again. */
  alsoNamed?: { rename: (name: string) => Promise<unknown>; failed: string };
  onClose: () => void;
}) {
  const msg = useMsg();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What is stored now: what the dialog opened on, and what it has saved since. */
  const stored = useRef<StoredPerson>(person);
  /** The record has a new name that `alsoNamed` does not have yet. */
  const nameOwed = useRef(false);

  async function save(draft: PersonDraft, photo: File | null) {
    const changes = changesOf(stored.current, draft);
    const patch = Object.keys(changes).length > 0;
    if (!patch && !photo && !nameOwed.current) return onClose();
    setBusy(true);
    setError(null);
    let saved = false;
    try {
      if (patch) {
        await apiV1(`/api/v1/persons/${person.id}`, { method: "PATCH", json: changes });
        saved = true;
        stored.current = { ...stored.current, ...changes };
        if (alsoNamed && changes.full_name !== undefined) nameOwed.current = true;
      }
      if (alsoNamed && nameOwed.current) {
        await alsoNamed.rename(stored.current.full_name).catch(() => {
          throw new Error(alsoNamed.failed);
        });
        nameOwed.current = false;
      }
      if (photo) await uploadPersonPhoto(person.id, photo);
      // One transition: the dialog stays, saving, until the page behind it has the new details.
      startTransition(() => {
        router.refresh();
        onClose();
      });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : msg("persons.page.saveFailed"));
      setBusy(false);
      // Something after the details was refused: the page behind must not show the old ones.
      if (saved) router.refresh();
    }
  }

  return (
    // A save on its way out cannot be called back, so the dialog stays until it answers: a refusal is said here or nowhere.
    <Modal
      title={msg("persons.page.edit")}
      closeLabel={msg("persons.page.close")}
      closeSize="lg"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="space-y-3">
        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <PersonForm
          busy={busy}
          initial={person}
          autoFocusName
          testIdPrefix="player-edit"
          onSubmit={save}
          onCancel={onClose}
          submitLabel={msg("persons.page.save")}
          busyLabel={msg("persons.page.saving")}
          cancelLabel={msg("confirm.cancel")}
        />
      </div>
    </Modal>
  );
}
