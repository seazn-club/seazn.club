"use client";

import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { useMsg } from "@/components/i18n/dict-provider";

/**
 * The date of birth, asked once, in the place of the claim button the player has just tapped (the claim itself is already done: closing
 * the page here loses nothing). Shown only when the record has none (`ask_dob` in the accept answer), and Skip is a full answer. The
 * server fills a blank and never replaces a date an organiser entered (`saveClaimedDob`).
 *
 * `onDone` goes on to where the claim was going; both buttons end there. Draws no card of its own: it takes the place of what stood in one.
 */
export function ClaimDobStep({ token, onDone }: { token: string; onDone: () => void }) {
  const msg = useMsg();
  const [dob, setDob] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The card replaces the button that had focus, so a keyboard or screen-reader user is taken to what it now says.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  async function save() {
    if (!dob) {
      setError(msg("register.errors.dob"));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await api(`/api/claims/${token}/dob`, { method: "POST", json: { dob } });
    } catch (err) {
      setError(msg(err instanceof ApiError && err.code === "DOB_IN_FUTURE" ? "claim.dob.future" : "claim.dob.failed"));
      setBusy(false);
      return;
    }
    onDone();
  }

  return (
    <div data-testid="claim-dob-step">
      <h2 ref={heading} tabIndex={-1} className="text-base font-bold text-purple-900 outline-none">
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
        <button type="button" onClick={save} disabled={busy} aria-busy={busy} className="btn btn-primary min-h-11 min-w-0 flex-1">
          {msg(busy ? "claim.dob.saving" : "claim.dob.save")}
        </button>
      </div>
    </div>
  );
}
