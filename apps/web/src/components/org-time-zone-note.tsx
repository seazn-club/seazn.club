"use client";

// The note that asks an organisation for its time zone AFTER landing (owner, 2026-12-15) - never while creating the organisation. One
// component, mounted on the organisation's landing page and on a division's Schedule tab; the server (`timeZoneNoteFor`) decides
// whether it is there at all, so it is already gone once a zone is set and never reaches a viewer who may not set one.
//
//   ask      "Use <the browser's zone>" and "Choose another". The browser's zone is only known in the browser, so the first button
//            appears after the page hydrates (a server snapshot of null keeps the markup the same on both sides); for a browser on UTC,
//            or one that does not know its zone, only "Choose another" is offered.
//   choose   the zone picker, then "Use this time zone".
//   confirm  only while a match already has a time: what one real upcoming match reads now and what it will read, BEFORE anything is
//            saved. The matches themselves never move, only the clock they are read on.
//
// It saves through the one request the Settings control uses (`saveOrgTimezone`, PATCH /api/orgs/{id}) and refreshes the page.
import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Clock } from "lucide-react";
import { TimezoneCombobox } from "@/components/ui/timezone-combobox";
import { useLocale, useMsg } from "@/components/i18n/dict-provider";
import { saveOrgTimezone } from "@/lib/org-timezone-client";
import { exampleShift, offerableBrowserZone } from "@/lib/org-time-zone-note";

const noSubscription = () => () => {};

/** The browser's offerable zone, or null on the server, while the page hydrates, and for a browser on UTC or with no zone. */
function useBrowserZone(): string | null {
  return useSyncExternalStore(
    noSubscription,
    () => {
      try {
        return offerableBrowserZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
      } catch {
        return null;
      }
    },
    () => null,
  );
}

type Step = "ask" | "choose" | "confirm";

export function OrgTimeZoneNote({ orgId, example }: { orgId: string; example: string | null }) {
  const msg = useMsg();
  const locale = useLocale();
  const router = useRouter();
  const browserZone = useBrowserZone();
  const [step, setStep] = useState<Step>("ask");
  /** The zone the picker holds ("" until one is picked). */
  const [picked, setPicked] = useState("");
  /** The zone waiting for a yes, on the confirm step. */
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(zone: string) {
    setBusy(true);
    setError(null);
    try {
      await saveOrgTimezone(orgId, zone, msg("settings.saveFailed"));
      // The server stops sending the note once the zone is set; this refresh is what takes it away.
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("settings.saveFailed"));
      setBusy(false);
    }
  }

  /** A zone was chosen: ask first when a match already has a time (its shown time will move), else save at once. */
  function choose(zone: string) {
    if (example === null) {
      void save(zone);
      return;
    }
    setPending(zone);
    setError(null);
    setStep("confirm");
  }

  const btn = "btn min-h-11 text-sm";
  const shift = pending !== null && example !== null ? exampleShift(example, pending, locale) : null;

  return (
    <section
      data-testid="time-zone-note"
      aria-labelledby="time-zone-note-title"
      className="mb-6 flex min-w-0 gap-3 rounded-lg border border-l-4 border-purple-200 bg-purple-50 px-3.5 py-3 text-purple-900"
    >
      <span aria-hidden className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-purple-100 text-purple-700">
        <Clock className="h-4 w-4" strokeWidth={2} />
      </span>
      <div className="min-w-0 flex-1 space-y-2.5">
        {step === "confirm" && shift !== null && pending !== null ? (
          <>
            <h2 id="time-zone-note-title" className="text-sm font-semibold">
              {msg("timezone.note.confirmTitle")}
            </h2>
            <p data-testid="time-zone-note-example" className="break-words text-sm">
              {msg("timezone.note.confirmBody", { zone: pending, before: shift.before, after: shift.after })}
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void save(pending)} className={`${btn} btn-primary`} data-testid="time-zone-note-confirm">
                {busy ? msg("settings.saving") : msg("timezone.note.confirmYes", { zone: pending })}
              </button>
              <button type="button" disabled={busy} onClick={() => setStep(picked === "" ? "ask" : "choose")} className={`${btn} btn-ghost`}>
                {msg("timezone.note.back")}
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 id="time-zone-note-title" className="text-sm font-semibold">
              {msg("timezone.note.title")}
            </h2>
            <p className="break-words text-sm">{msg("timezone.note.body")}</p>
            {step === "choose" ? (
              <div className="space-y-2.5" data-testid="time-zone-note-choose">
                <TimezoneCombobox
                  value={picked}
                  onChange={setPicked}
                  ariaLabel={msg("timezone.note.pick")}
                  emptyLabel={msg("timezone.note.empty")}
                  suggested={browserZone === null ? [] : [browserZone]}
                  disabled={busy}
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={picked === "" || busy} onClick={() => choose(picked)} className={`${btn} btn-primary`} data-testid="time-zone-note-save">
                    {busy ? msg("settings.saving") : msg("timezone.note.save")}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setStep("ask")} className={`${btn} btn-ghost`}>
                    {msg("timezone.note.back")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {browserZone !== null && (
                  <button type="button" disabled={busy} onClick={() => choose(browserZone)} className={`${btn} btn-primary max-w-full`} data-testid="time-zone-note-use">
                    <span className="min-w-0 truncate">{msg("timezone.note.use", { zone: browserZone })}</span>
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => setStep("choose")} className={`${btn} btn-ghost`} data-testid="time-zone-note-other">
                  {msg("timezone.note.other")}
                </button>
              </div>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
