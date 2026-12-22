"use client";

// The home page promotion (lib/home-promo.ts) on /admin/settings: one form, one Save, which PUTs the whole setting to
// /api/admin/settings/home-promo. Superadmin only server-side; `canWrite` is the form expressing that same split, as on the cards beside it.
// English only, as the rest of /admin is.
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PROMO_DEFAULT_LINK, PROMO_MESSAGE_MAX, PROMO_TAG_MAX, type HomePromo, type HomePromoText } from "@/lib/home-promo";
import { LOCALES, type Locale } from "@/lib/i18n-constants";

const LANGUAGE: Record<Locale, string> = { en: "English", fr: "French", es: "Spanish", nl: "Dutch" };
const BOX = "rounded bg-slate-900 border border-slate-700 px-2 py-1.5 text-sm text-white disabled:opacity-50";

type Note = { kind: "saved" | "error"; text: string };

export function AdminHomePromo({
  initial,
  live,
  defaults,
  canWrite,
}: {
  /** The stored promotion, null when none was ever saved. */
  initial: HomePromo | null;
  /** The home page shows it now, in one language at least. Read on the server: the browser's clock is not the visitor's. */
  live: boolean;
  /** The pilot message in each language: what the fields open with when no promotion was ever saved. */
  defaults: Record<Locale, HomePromoText>;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [on, setOn] = useState(initial?.on ?? false);
  const [link, setLink] = useState(initial?.link ?? PROMO_DEFAULT_LINK);
  // "2026-12-31T23:59", read and written as UTC, so every staff member sees the same end.
  const [ends, setEnds] = useState(initial?.endsAt?.slice(0, 16) ?? "");
  const endsInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(
    () =>
      Object.fromEntries(LOCALES.map((l) => [l, initial ? { tag: initial.tag[l], message: initial.message[l] } : defaults[l]])) as Record<
        Locale,
        HomePromoText
      >,
  );
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);

  const edit = (l: Locale, field: keyof HomePromoText, value: string) => {
    setNote(null);
    setText((prev) => ({ ...prev, [l]: { ...prev[l], [field]: value } }));
  };
  const inEvery = (field: keyof HomePromoText) => Object.fromEntries(LOCALES.map((l) => [l, text[l][field]])) as Record<Locale, string>;

  async function save() {
    // A half-filled end has the value "", the same as no end at all; only the browser's own check tells the two apart.
    if (endsInput.current?.validity.badInput) {
      setNote({ kind: "error", text: "The end needs a full date and time. Finish it, or clear it for no end." });
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const body: HomePromo = { on, link, endsAt: ends ? `${ends}:00.000Z` : null, tag: inEvery("tag"), message: inEvery("message") };
      const res = await fetch("/api/admin/settings/home-promo", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const answer = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(answer?.error ?? `Save failed (${res.status})`);
      }
      setNote({ kind: "saved", text: "Saved." });
      // The status line is the server's (`live`).
      router.refresh();
    } catch (err) {
      setNote({ kind: "error", text: err instanceof Error ? err.message : "Save failed" });
    } finally {
      setBusy(false);
    }
  }

  const status = live ? "Showing on the home page" : initial?.on ? "On, but not showing: it has ended or has no text" : "Off: not showing";

  return (
    <section className="max-w-3xl space-y-4 rounded-lg bg-slate-800 p-4" data-testid="admin-home-promo">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">Home page promotion</h2>
          <p className="mt-1 text-xs text-slate-400">
            A small pill above the home page headline: a tag, one line of text, and a link. Changes show as soon as you save.
          </p>
        </div>
        <span data-testid="admin-home-promo-status" className={`shrink-0 text-xs font-medium ${live ? "text-emerald-400" : "text-slate-400"}`}>
          {status}
        </span>
      </div>

      <label className="flex items-center gap-2 text-sm text-white">
        <input
          type="checkbox"
          checked={on}
          disabled={!canWrite}
          onChange={(e) => {
            setNote(null);
            setOn(e.target.checked);
          }}
          className="h-4 w-4 accent-emerald-600 disabled:opacity-50"
        />
        Show the promotion
      </label>

      <div className="flex flex-wrap gap-4">
        <label className="min-w-64 flex-1 space-y-1 text-xs text-slate-400">
          <span className="block">Link: a page on this site, such as /pilot or /pricing, or an https:// address</span>
          <input
            value={link}
            disabled={!canWrite}
            onChange={(e) => {
              setNote(null);
              setLink(e.target.value);
            }}
            className={`w-full ${BOX}`}
          />
        </label>
        <label className="space-y-1 text-xs text-slate-400">
          <span className="block">Ends (UTC), optional</span>
          <input
            ref={endsInput}
            type="datetime-local"
            value={ends}
            disabled={!canWrite}
            onChange={(e) => {
              setNote(null);
              setEnds(e.target.value);
            }}
            className={`${BOX} [color-scheme:dark]`}
          />
        </label>
      </div>

      <div className="space-y-2">
        <div className="grid grid-cols-[5rem_10rem_minmax(0,1fr)] gap-2 text-xs text-slate-400">
          <span />
          <span>Tag, {PROMO_TAG_MAX} characters at most</span>
          <span>Text, {PROMO_MESSAGE_MAX} characters at most</span>
        </div>
        {LOCALES.map((l) => (
          <div key={l} className="grid grid-cols-[5rem_10rem_minmax(0,1fr)] items-center gap-2">
            <span className="text-sm text-slate-300">{LANGUAGE[l]}</span>
            <input
              value={text[l].tag}
              maxLength={PROMO_TAG_MAX}
              disabled={!canWrite}
              onChange={(e) => edit(l, "tag", e.target.value)}
              aria-label={`Tag: ${LANGUAGE[l]}`}
              className={BOX}
            />
            <input
              value={text[l].message}
              maxLength={PROMO_MESSAGE_MAX}
              disabled={!canWrite}
              onChange={(e) => edit(l, "message", e.target.value)}
              aria-label={`Text: ${LANGUAGE[l]}`}
              className={BOX}
            />
          </div>
        ))}
        <p className="text-xs text-slate-400">A language with no text shows no promotion in that language. The tag is optional.</p>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!canWrite || busy}
          onClick={save}
          className="rounded bg-purple-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-purple-600 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>
        {!canWrite && <span className="text-xs text-slate-400">Superadmin only.</span>}
        {note && <span className={`text-xs ${note.kind === "saved" ? "text-emerald-400" : "text-red-400"}`}>{note.text}</span>}
      </div>
    </section>
  );
}
