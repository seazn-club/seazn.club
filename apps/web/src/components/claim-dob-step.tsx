"use client";

import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { fmtPublicDate } from "@/lib/format";
import { consentLocked } from "@/lib/guardian";
import { isPlausibleDob } from "@/lib/registration-rules";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";

/**
 * The date of birth, asked once, in the place of the claim button the player has just tapped (the claim itself is already done: closing
 * the page here loses nothing). Shown only when the record has none (`ask_dob` in the accept answer), and "Not now" is a full answer. The
 * server fills a blank and never replaces a date an organiser entered (`saveClaimedDob`).
 *
 * A date under 16 is read back before it is saved: it locks the player's own settings, and from then on only an organiser can correct it.
 *
 * `onDone` goes on to where the claim was going; both buttons end there. Draws no card of its own: it takes the place of what stood in one.
 */
export function ClaimDobStep({ token, onDone }: { token: string; onDone: () => void }) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const [dob, setDob] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Each view replaces the button that had focus, so a keyboard or screen-reader user is taken to what the card now says.
  const said = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    said.current?.focus();
  }, [confirming]);

  async function save(confirmed: boolean) {
    if (!dob) return setError(msg("register.errors.dob"));
    if (!isPlausibleDob(dob)) return setError(msg("register.errors.dobInvalid"));
    setError(null);
    if (consentLocked(dob) && !confirmed) return setConfirming(true);
    setBusy(true);
    try {
      await api(`/api/claims/${token}/dob`, { method: "POST", json: { dob } });
    } catch (err) {
      setError(msg(err instanceof ApiError && err.code === "DOB_INVALID" ? "register.errors.dobInvalid" : "claim.dob.failed"));
      setBusy(false);
      setConfirming(false);
      return;
    }
    onDone();
  }

  if (confirming) {
    const date = fmtPublicDate(locale, "UTC", `${dob}T00:00:00Z`, { day: "numeric", month: "long", year: "numeric" });
    return (
      <div data-testid="claim-dob-confirm">
        <h2 key="confirm" ref={said} tabIndex={-1} className="text-base font-bold text-purple-900 outline-none">
          {msg("claim.dob.confirm", { date })}
        </h2>
        <p className="mt-2 text-sm text-slate-600">{msg("claim.dob.confirm.after")}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="btn btn-ghost min-h-11 flex-1">
            {msg("claim.dob.confirm.change")}
          </button>
          <button type="button" onClick={() => save(true)} disabled={busy} aria-busy={busy} className="btn btn-primary min-h-11 flex-1">
            {msg(busy ? "claim.dob.saving" : "claim.dob.confirm.save")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="claim-dob-step">
      <h2 key="ask" ref={said} tabIndex={-1} className="text-base font-bold text-purple-900 outline-none">
        {msg("claim.dob.title")}
      </h2>
      <p className="mt-2 text-sm text-slate-600">{msg("claim.dob.body")}</p>

      <label className="label mt-4" htmlFor="claim-dob">
        {msg("register.who.dob.label")}
      </label>
      <input
        id="claim-dob"
        type="date"
        className="input min-h-11 min-w-0"
        value={dob}
        onChange={(e) => setDob(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "claim-dob-error claim-dob-why" : "claim-dob-why"}
      />
      {error && (
        <p id="claim-dob-error" role="alert" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
      <p id="claim-dob-why" className="mt-2 text-xs text-slate-500">
        {msg("register.who.dob.hint")} {msg("claim.dob.under16")}
      </p>

      <div className="mt-5 flex gap-3">
        <button type="button" onClick={onDone} disabled={busy} className="btn btn-ghost min-h-11 shrink-0">
          {msg("claim.dob.skip")}
        </button>
        <button type="button" onClick={() => save(false)} disabled={busy} aria-busy={busy} className="btn btn-primary min-h-11 min-w-0 flex-1">
          {msg(busy ? "claim.dob.saving" : "claim.dob.save")}
        </button>
      </div>
    </div>
  );
}
