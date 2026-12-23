"use client";

// "Edit details" on a player's page: the shared person form opened on what is stored. It saves through the routes the Players list uses, so
// a new name still reaches the entrants named after the player and the public pages that show them (`patchPerson`).
import { startTransition, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { useMsg } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { PersonForm, uploadPersonPhoto, type PersonDraft } from "@/components/v2/person-form";

type Changes = Partial<Omit<PersonDraft, "consent">> & { consent?: Partial<PersonDraft["consent"]> };

/** The fields that differ from what is stored, each consent by itself: a PATCH that repeated the rest would undo a change made elsewhere
 *  meanwhile. */
function changesOf(stored: PersonDraft, draft: PersonDraft): Changes {
  const next: PersonDraft = { ...draft, full_name: draft.full_name.trim() };
  const changed: Changes = {};
  if (next.full_name !== stored.full_name) changed.full_name = next.full_name;
  if (next.dob !== stored.dob) changed.dob = next.dob;
  if (next.gender !== stored.gender) changed.gender = next.gender;
  for (const consent of ["public_name", "public_photo"] as const) {
    if (next.consent[consent] !== stored.consent[consent]) changed.consent = { ...changed.consent, [consent]: next.consent[consent] };
  }
  return changed;
}

export function EditPlayerDialog({
  person,
  alsoNamed,
  onClose,
}: {
  person: PersonDraft & { id: string };
  /** Somewhere else that keeps their name, `name` there now. A save leaves the form's name there too, after the record has it: `differs` says
   *  so beforehand when the two are not the same, and `failed` when only that was refused. */
  alsoNamed?: { name: string; differs: string; rename: (name: string) => Promise<unknown>; failed: string };
  onClose: () => void;
}) {
  const msg = useMsg();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What is stored now: what the dialog opened on, and what it has saved since. */
  const stored = useRef<PersonDraft>(person);
  /** The name `alsoNamed` has now. */
  const named = useRef(alsoNamed?.name);
  const saying = (err: unknown) => (err instanceof Error && err.message ? err.message : msg("persons.page.saveFailed"));

  async function save(draft: PersonDraft, photo: File | null) {
    const changes = changesOf(stored.current, draft);
    const patch = Object.keys(changes).length > 0;
    const name = draft.full_name.trim();
    const rename = alsoNamed !== undefined && name !== named.current;
    if (!patch && !photo && !rename) return onClose();
    setBusy(true);
    setError(null);
    let saved = false;
    try {
      if (patch) {
        await apiV1(`/api/v1/persons/${person.id}`, { method: "PATCH", json: changes });
        saved = true;
        stored.current = { ...stored.current, ...changes, consent: { ...stored.current.consent, ...changes.consent } };
      }
      // The name there and the photo do not wait for each other: whichever is refused is said, and the other is saved.
      const refused: string[] = [];
      if (rename) {
        await alsoNamed.rename(name).then(
          () => {
            named.current = name;
            saved = true;
          },
          () => {
            refused.push(alsoNamed.failed);
          },
        );
      }
      if (photo) {
        await uploadPersonPhoto(person.id, photo).then(
          () => {
            saved = true;
          },
          (err: unknown) => {
            refused.push(saying(err));
          },
        );
      }
      if (refused.length > 0) throw new Error(refused.join(" "));
      // One transition: the dialog stays, saving, until the page behind it has the new details.
      startTransition(() => {
        router.refresh();
        onClose();
      });
    } catch (err) {
      setError(saying(err));
      setBusy(false);
      // Something was saved before the refusal: the page behind must not show what it was.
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
        {error ? (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : (
          alsoNamed &&
          alsoNamed.name !== person.full_name && <p className="text-sm text-slate-600 [overflow-wrap:anywhere]">{alsoNamed.differs}</p>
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
