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
  /** Collected only for a player who exists already (`initial`). */
  external_ref?: string | null;
}

/** What the form opens on for a player who exists already. */
export type StoredPerson = PersonDraft & { external_ref: string | null };

/** The longest player ID the API takes (`PatchPerson`). */
const PERSON_REF_MAX = 200;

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
  initial,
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
  /** Edit this player: every field opens on what is stored, and their player ID is a field too. Read once, as the form opens. */
  initial?: StoredPerson;
  testIdPrefix?: string;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  const msg = useMsg();
  const [name, setName] = useState(initial?.full_name ?? initialName);
  const [dob, setDob] = useState(initial?.dob ?? "");
  const [gender, setGender] = useState(initial?.gender ?? "");
  const [ref, setRef] = useState(initial?.external_ref ?? "");
  const [publicName, setPublicName] = useState(initial?.consent.public_name ?? false);
  const [publicPhoto, setPublicPhoto] = useState(initial?.consent.public_photo ?? false);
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
            ...(initial ? { external_ref: ref.trim() || null } : {}),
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
          className="input min-h-11"
          placeholder={msg("persons.form.namePlaceholder")}
        />
      </label>
      <label className="block min-w-0">
        <span className="label">{msg("persons.form.dob")}</span>
        <input type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="input min-h-11" />
      </label>
      <label className="block min-w-0">
        <span className="label">{msg("persons.form.gender")}</span>
        <select value={gender} onChange={(e) => setGender(e.target.value)} className="select min-h-11">
          <option value="">—</option>
          <option value="m">{msg("register.who.gender.m")}</option>
          <option value="f">{msg("register.who.gender.f")}</option>
          <option value="x">{msg("register.who.gender.x")}</option>
        </select>
      </label>
      {initial && (
        <label className="block min-w-0">
          <span className="label">{msg("persons.form.ref")}</span>
          <input
            data-testid={testId("ref")}
            maxLength={PERSON_REF_MAX}
            autoComplete="off"
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            className="input min-h-11"
          />
        </label>
      )}
      <label className="block min-w-0">
        <span className="label">{msg("persons.form.photo")}</span>
        <input
          ref={photoInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label={msg("persons.form.photoAria")}
          className="block min-h-11 w-full py-1 text-sm text-slate-600 file:mr-2 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-white hover:file:bg-slate-700"
          onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
        />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm text-slate-600">
        <input type="checkbox" checked={publicName} onChange={(e) => setPublicName(e.target.checked)} className={CHECKBOX} />
        {msg("persons.form.consentName")}
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm text-slate-600">
        <input type="checkbox" checked={publicPhoto} onChange={(e) => setPublicPhoto(e.target.checked)} className={CHECKBOX} />
        {msg("persons.form.consentPhoto")}
      </label>
      <div className={card ? "flex flex-wrap gap-2 sm:col-span-2" : "flex flex-wrap justify-end gap-2"}>
        {onCancel && (
          <button type="button" data-testid={testId("cancel")} onClick={onCancel} disabled={busy} className="btn btn-ghost min-h-11">
            {cancelLabel}
          </button>
        )}
        <button
          type="submit"
          data-testid={testId("add")}
          disabled={busy || !name.trim()}
          className={card ? "btn btn-primary min-h-11 w-full sm:w-auto" : "btn btn-primary min-h-11"}
        >
          {busy ? busyLabel : submitLabel}
        </button>
      </div>
    </form>
  );
}
