"use client";

// The one add-a-person form (owner, 2026-12-08): the Players page and the add-entrant form's New player panel both draw
// it, so their fields, labels, defaults and consent behaviour are the same by construction. It only collects: what a
// submit does with the payload and the photo is the caller's.
import { useRef, useState } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import { PERSON_NAME_MAX } from "@/lib/person-name";

/** The `POST /api/v1/persons` body this form collects. */
export interface PersonDraft {
  full_name: string;
  dob: string | null;
  gender: string | null;
  consent: { public_name: boolean; public_photo: boolean };
}

/** A chosen photo goes up after the person exists. Throws the server's message when it is refused. */
export async function uploadPersonPhoto(personId: string, photo: File): Promise<void> {
  const form = new FormData();
  form.append("file", photo);
  const res = await fetch(`/api/v1/persons/${personId}/photo`, { method: "POST", body: form });
  if (!res.ok) {
    const p = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(p.error?.message ?? "Photo upload failed");
  }
}

const CHECKBOX = "h-4 w-4 shrink-0 rounded border-purple-200 accent-purple-600";

export function PersonForm({
  busy,
  onSubmit,
  submitLabel,
  busyLabel,
  layout,
  resetOnSubmit = false,
  autoFocusName = false,
  initialName = "",
  testIdPrefix,
  onCancel,
  cancelLabel,
}: {
  busy: boolean;
  onSubmit: (payload: PersonDraft, photo: File | null) => void;
  submitLabel: string;
  busyLabel: string;
  /** `card`: the Players page's two-column card. `dialog`: one column inside a panel. */
  layout: "card" | "dialog";
  /** Clear every field as the submit leaves. Off where a refusal must find the typed values still there. */
  resetOnSubmit?: boolean;
  autoFocusName?: boolean;
  /** The Full name box opens with this (the pair picker's search text); read once, as the form opens. */
  initialName?: string;
  testIdPrefix?: string;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  const msg = useMsg();
  const [name, setName] = useState(initialName);
  const [dob, setDob] = useState("");
  const [gender, setGender] = useState("");
  const [publicName, setPublicName] = useState(false);
  const [publicPhoto, setPublicPhoto] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const card = layout === "card";
  const testId = (part: string) => (testIdPrefix ? `${testIdPrefix}-${part}` : undefined);

  return (
    <form
      className={card ? "card grid w-full grid-cols-1 gap-3 p-4 sm:grid-cols-2" : "grid w-full grid-cols-1 gap-3"}
      onSubmit={(e) => {
        e.preventDefault();
        // React bubbles a portal's events to its React ancestors, and the panel sits inside the entry form.
        e.stopPropagation();
        onSubmit(
          {
            full_name: name,
            dob: dob || null,
            gender: gender || null,
            consent: { public_name: publicName, public_photo: publicPhoto },
          },
          photo,
        );
        if (!resetOnSubmit) return;
        setName("");
        setDob("");
        setGender("");
        setPublicName(false);
        setPublicPhoto(false);
        setPhoto(null);
        if (photoInput.current) photoInput.current.value = "";
      }}
    >
      <label className="block min-w-0">
        <span className="label">{msg("persons.form.fullName")}</span>
        <input
          required
          autoFocus={autoFocusName}
          data-testid={testId("name")}
          maxLength={PERSON_NAME_MAX}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="input"
          placeholder={msg("persons.form.namePlaceholder")}
        />
      </label>
      <label className="block min-w-0">
        <span className="label">{msg("persons.form.dob")}</span>
        <input type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="input" />
      </label>
      <label className="block min-w-0">
        <span className="label">{msg("persons.form.gender")}</span>
        <select value={gender} onChange={(e) => setGender(e.target.value)} className="select">
          <option value="">—</option>
          <option value="m">m</option>
          <option value="f">f</option>
          <option value="x">x</option>
        </select>
      </label>
      <label className="block min-w-0">
        <span className="label">{msg("persons.form.photo")}</span>
        <input
          ref={photoInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label={msg("persons.form.photoAria")}
          className="block w-full text-sm text-slate-600 file:mr-2 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-white hover:file:bg-slate-700"
          onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
        />
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-600">
        <input type="checkbox" checked={publicName} onChange={(e) => setPublicName(e.target.checked)} className={CHECKBOX} />
        {msg("persons.form.consentName")}
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-600">
        <input type="checkbox" checked={publicPhoto} onChange={(e) => setPublicPhoto(e.target.checked)} className={CHECKBOX} />
        {msg("persons.form.consentPhoto")}
      </label>
      <div className={card ? "flex flex-wrap gap-2 sm:col-span-2" : "flex flex-wrap justify-end gap-2"}>
        {onCancel && (
          <button type="button" data-testid={testId("cancel")} onClick={onCancel} disabled={busy} className="btn btn-ghost">
            {cancelLabel}
          </button>
        )}
        <button
          type="submit"
          data-testid={testId("add")}
          disabled={busy || !name.trim()}
          className={card ? "btn btn-primary w-full sm:w-auto" : "btn btn-primary"}
        >
          {busy ? busyLabel : submitLabel}
        </button>
      </div>
    </form>
  );
}
