"use client";

// What is public about the player (PROMPT-53, doc 06 §4.7), one card for each club: a player can exist at several, and an account
// can hold more than one record in the same one (a player's and an official's), so a card has a block for each. Guardian-locked
// profiles render read-only with plain-language copy — the lock is server-enforced. v13 (PROMPT-65 §2): the block also carries the
// player's own photo control — upload/remove next to the public_photo consent it feeds.
import { useContext, useRef, useState } from "react";
import { apiV1 } from "@/lib/client-v1";
import { useMsg } from "@/components/i18n/dict-provider";
import { initials } from "@/components/ui/entity-logo";
import { type MessageKey } from "@/lib/messages";
import { ConsentsContext, useConsents } from "./consents";

export interface ConsentPerson {
  id: string;
  full_name: string;
  /** Two clubs can share a name. */
  org_id: string;
  org_name: string;
  consent: { public_name?: boolean; public_photo?: boolean };
  consent_locked: boolean;
  /** false for a person only ever linked as an official — officials have no
   *  photo anywhere in the product, so the toggle would be meaningless. */
  hasPhotoFeature: boolean;
  /** Resolved photo URL (PROMPT-65) — null renders initials. */
  photo?: string | null;
}

const FLAGS: { key: "public_name" | "public_photo"; labelKey: MessageKey }[] = [
  { key: "public_name", labelKey: "me.consent.name" },
  { key: "public_photo", labelKey: "me.consent.photo" },
];

export function ConsentCard({
  persons,
  readOnly = false,
  onPhotoChange,
}: {
  persons: ConsentPerson[];
  /** A staff view of the account, which may change neither the choices nor the photo. */
  readOnly?: boolean;
  /** Told once a photo is saved or removed, for whatever else on the page shows it (/me's header). */
  onPhotoChange?: () => void;
}) {
  const msg = useMsg();
  const own = useConsents();
  const consents = useContext(ConsentsContext) ?? own;
  // The photo's, by record, so a refusal is read beside what it is about.
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const setError = (person: ConsentPerson, message: string | null) => setErrors((s) => ({ ...s, [person.id]: message }));
  const [busyPhoto, setBusyPhoto] = useState<string | null>(null);
  // Photo URLs live in state so the preview flips from the API response —
  // no router dependency (keeps the card renderable in markup tests).
  const [photos, setPhotos] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(persons.map((p) => [p.id, p.photo ?? null])),
  );
  // Ref'd hidden input + button — never label-wrap a file input (repo gotcha).
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});

  async function uploadPhoto(person: ConsentPerson, file: File) {
    setBusyPhoto(person.id);
    setError(person, null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`/api/v1/me/persons/${person.id}/photo`, {
        method: "POST",
        body: form,
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; data?: { photo?: string | null }; error?: { message?: string } }
        | null;
      if (!res.ok) throw new Error(body?.error?.message ?? `upload failed (${res.status})`);
      setPhotos((s) => ({ ...s, [person.id]: body?.data?.photo ?? null }));
      onPhotoChange?.();
    } catch (err) {
      setError(person, err instanceof Error ? err.message : "Failed");
    } finally {
      setBusyPhoto(null);
    }
  }

  async function removePhoto(person: ConsentPerson) {
    setBusyPhoto(person.id);
    setError(person, null);
    try {
      await apiV1(`/api/v1/me/persons/${person.id}/photo`, { method: "DELETE" });
      setPhotos((s) => ({ ...s, [person.id]: null }));
      onPhotoChange?.();
    } catch (err) {
      setError(person, err instanceof Error ? err.message : "Failed");
    } finally {
      setBusyPhoto(null);
    }
  }

  return (
    <section>
      <h2 className="text-sm font-semibold text-slate-800">{msg("me.consent.title")}</h2>
      <p className="mt-1 text-sm text-slate-500">{msg("me.consent.line")}</p>
      {readOnly && <p className="mt-1 text-sm text-slate-500">{msg("me.share.staff")}</p>}
      <div className="mt-3 space-y-3">
        {clubsOf(persons).map((club) => (
          <section
            key={club[0]!.org_id}
            // Named by its club, or the same switches in two clubs sound the same.
            aria-labelledby={`me-settings-${club[0]!.org_id}`}
            data-testid="me-club-settings"
            className="card divide-y divide-purple-100 px-4">
            <h3 id={`me-settings-${club[0]!.org_id}`} className="py-3 text-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">{club[0]!.org_name}</h3>
            {club.map((p) => (
              <div key={p.id} className="py-3">
                <p className="text-xs text-slate-500 [overflow-wrap:anywhere]">{p.full_name}</p>
                {/* PROMPT-65 §2: my photo — preview + upload/remove. Locked
                    profiles keep the organiser-managed photo untouched. */}
                {p.hasPhotoFeature && (
                  <div className="mt-2 flex flex-wrap items-center gap-3" data-testid="me-photo">
                    {photos[p.id] ? (
                      // eslint-disable-next-line @next/next/no-img-element -- storage URL
                      <img src={photos[p.id]!} alt="" className="h-12 w-12 rounded-lg object-cover" />
                    ) : (
                      <span
                        aria-hidden
                        className="flex h-12 w-12 items-center justify-center rounded-lg bg-purple-50 text-sm font-bold text-purple-600"
                      >
                        {initials(p.full_name)}
                      </span>
                    )}
                    {!p.consent_locked && !readOnly && (
                      <span className="flex flex-wrap items-center gap-2">
                        <input
                          ref={(el) => {
                            fileInputs.current[p.id] = el;
                          }}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void uploadPhoto(p, f);
                            e.target.value = "";
                          }}
                        />
                        <button
                          type="button"
                          disabled={busyPhoto === p.id}
                          onClick={() => fileInputs.current[p.id]?.click()}
                          className="btn btn-ghost min-h-11 px-3 text-sm"
                        >
                          {busyPhoto === p.id
                            ? msg("me.photo.working")
                            : photos[p.id]
                              ? msg("me.photo.change")
                              : msg("me.photo.upload")}
                        </button>
                        {photos[p.id] && (
                          <button
                            type="button"
                            disabled={busyPhoto === p.id}
                            onClick={() => void removePhoto(p)}
                            className="btn btn-ghost min-h-11 px-3 text-sm text-slate-500"
                          >
                            {msg("me.photo.remove")}
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                )}
                <div className="mt-1">
                  {FLAGS.filter((f) => f.key !== "public_photo" || p.hasPhotoFeature).map((f) => (
                    <label
                      key={f.key}
                      className={`flex min-h-11 items-center gap-3 text-sm ${
                        p.consent_locked ? "text-slate-400" : "text-slate-600"
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={p.consent_locked || readOnly}
                        checked={!!consents.of(p)[f.key]}
                        onChange={() => consents.set([p.id], f.key, !consents.of(p)[f.key])}
                        className="h-5 w-5 shrink-0 rounded border-purple-200 accent-purple-600"
                      />
                      {msg(f.labelKey)}
                    </label>
                  ))}
                </div>
                {p.consent_locked && (
                  <p className="mt-1 text-xs text-slate-500">{msg("me.consent.locked")}</p>
                )}
                {[errors[p.id], consents.errors[p.id]].map(
                  // "" is a change with no answer, so with no words of the server's.
                  (error, i) => typeof error === "string" && <p key={i} className="mt-1 text-xs text-red-600">{error || msg("me.share.error.failed")}</p>,
                )}
              </div>
            ))}
          </section>
        ))}
      </div>
    </section>
  );
}

/** The records by club, clubs and records in the order given. */
function clubsOf(persons: readonly ConsentPerson[]): ConsentPerson[][] {
  const clubs = new Map<string, ConsentPerson[]>();
  for (const p of persons) clubs.set(p.org_id, [...(clubs.get(p.org_id) ?? []), p]);
  return [...clubs.values()];
}
