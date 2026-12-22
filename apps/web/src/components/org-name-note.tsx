"use client";

// The banner that asks an organisation for its name, on the organisation home ABOVE the time zone note and in its style (org-name
// banner, spec 2026-12-21, approach A). The server (`orgNameNoteFor`) decides whether it is there at all: only to an owner or admin, and
// only while the stored mark says the app invented the name ("My organization", "{name} organisers") and nobody has saved or kept it.
//
//   Save name        a rename through the ONE organisation PATCH Settings uses: the slug changes (the old one redirects), so the page
//                    moves to the new address before it refreshes. Disabled while the field is empty or still holds the current name.
//   Keep this name   `{ keep_name: true }` on the same PATCH: the name stays and the mark is cleared server-side, for good.
//
// Either way the server stops sending the banner, and the refresh is what takes it away.
//
// Focus and announcements, as the time zone note does them: a failed save re-enables the buttons the press had disabled, which leaves
// focus on the page, so focus moves to the banner's heading and the polite live region says what went wrong. Nothing is announced on
// arrival.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2 } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { api } from "@/lib/client";
import { routes } from "@/lib/routes";
import { ORG_NAME_MAX } from "@/lib/types";

export function OrgNameNote({ orgId, orgSlug, name }: { orgId: string; orgSlug: string; name: string }) {
  const msg = useMsg();
  const router = useRouter();
  const [draft, setDraft] = useState(name);
  /** Which button is waiting on the server, or null. */
  const [busy, setBusy] = useState<"save" | "keep" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // A failed save re-enables the buttons the press had disabled, which leaves focus on the page: bring it back to the heading.
  useEffect(() => {
    if (error !== null) headingRef.current?.focus();
  }, [error]);

  const next = draft.trim();
  const canSave = next !== "" && next !== name.trim() && busy === null;

  async function send(kind: "save" | "keep", body: { name: string } | { keep_name: true }) {
    setBusy(kind);
    setError(null);
    try {
      const org = await api<{ slug: string }>(`/api/orgs/${orgId}`, { method: "PATCH", json: body });
      // A rename regenerates the slug (PROMPT-30): move to the new address, as Settings does; the old one redirects for anyone
      // else holding it.
      if (org.slug && org.slug !== orgSlug) router.replace(routes.orgHome(org.slug));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("settings.saveFailed"));
      setBusy(null);
    }
  }

  const btn = "btn min-h-11 text-sm";
  return (
    <section
      data-testid="org-name-note"
      aria-labelledby="org-name-note-title"
      className="mb-6 flex min-w-0 gap-3 rounded-lg border border-l-4 border-purple-200 bg-purple-50 px-3.5 py-3 text-purple-900"
    >
      <span aria-hidden className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-purple-100 text-purple-700">
        <Building2 className="h-4 w-4" strokeWidth={2} />
      </span>
      <form
        className="min-w-0 flex-1 space-y-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) void send("save", { name: next });
        }}
      >
        <h2 id="org-name-note-title" ref={headingRef} tabIndex={-1} className="break-words text-sm font-semibold">
          {msg("org.nameNote.title", { name })}
        </h2>
        <p className="break-words text-sm">{msg("org.nameNote.body")}</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-56 sm:max-w-sm">
            <label htmlFor="org-name-note-input" className="mb-1 block text-xs font-medium text-purple-900">
              {msg("org.nameNote.label")}
            </label>
            <input
              id="org-name-note-input"
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={ORG_NAME_MAX}
              autoComplete="organization"
              disabled={busy !== null}
              className="input min-h-11 w-full bg-white"
              data-testid="org-name-note-input"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={!canSave} className={`${btn} btn-primary`} data-testid="org-name-note-save">
              {busy === "save" ? msg("settings.saving") : msg("org.nameNote.save")}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void send("keep", { keep_name: true })}
              className={`${btn} btn-ghost`}
              data-testid="org-name-note-keep"
            >
              {busy === "keep" ? msg("settings.saving") : msg("org.nameNote.keep")}
            </button>
          </div>
        </div>
        {error && <p className="text-sm text-red-700">{error}</p>}
        {/* Polite, and always in the page, so a change of its text is spoken. Empty on the first paint: nothing is announced on arrival. */}
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="org-name-note-status">
          {error ?? ""}
        </p>
      </form>
    </section>
  );
}
