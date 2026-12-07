"use client";

// W7a app PR B Task 10 (RB7-T2, T6, S1; R24 pick 2 "A", owner 332): "Call time" - the row a scorer door offers on a timed americano or
// mexicano match that is in play (`timeCallOffer`, lib/time-call-offer.ts: the one predicate the server asks too). The organiser's console
// puts it at the top of its Match actions panel, above Forfeit and Abandon (one panel of the one panel bar - never a phone twin); the
// device link, which has no panel bar, puts it under its pad. Pressing it asks once, inline, with the score that will stand:
// "Call time at 15–12?" / "Ana and Dev win. This ends the match." / [Keep playing] [Call time]. Only the second press posts
// `core.time_called {}` (the door's own send). The round length is shown, never timed (RB7-T6: no product clock or horn).
import { useState } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import type { TimeCallOffer } from "@/lib/time-call-offer";

export interface TimeCallControlProps {
  offer: TimeCallOffer;
  homeName: string;
  awayName: string;
  /** The session's round length (`americanoTiming.roundMinutes`), shown only; null when the page has none to show. */
  roundMinutes: number | null;
  busy: boolean;
  /** Posts `core.time_called {}`; resolves true when the server took it. A refusal is said by the door's own error line. */
  onCall: () => Promise<boolean>;
  /** `light`: the console's panel; `dark`: the device link's court-side page. */
  tone?: "light" | "dark";
}

export function TimeCallControl({ offer, homeName, awayName, roundMinutes, busy, onCall, tone = "light" }: TimeCallControlProps) {
  const msg = useMsg();
  const [confirming, setConfirming] = useState(false);
  const dark = tone === "dark";
  const winner = offer.winner === "home" ? homeName : offer.winner === "away" ? awayName : null;
  const score = `${offer.home}–${offer.away}`;
  return (
    <div data-role="time-call" className="min-w-0">
      <div
        className={`flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${
          dark ? "border-white/10 bg-white/5" : "border-purple-100 bg-white"
        }`}
      >
        <div className="min-w-0 flex-1 basis-56">
          <p className={`text-sm font-semibold ${dark ? "text-white" : "text-slate-900"}`}>{msg("pad.timeCall.title")}</p>
          <p className={`mt-0.5 text-xs ${dark ? "text-slate-300" : "text-slate-600"}`}>{msg("pad.timeCall.body")}</p>
          {roundMinutes !== null && (
            <p data-testid="pad-round-length" className={`mt-1 text-xs font-medium ${dark ? "text-lime-300" : "text-purple-700"}`}>
              {msg("pad.timeCall.roundLength", { minutes: roundMinutes })}
            </p>
          )}
        </div>
        <button
          type="button"
          data-testid="pad-time-call"
          aria-expanded={confirming}
          aria-controls="pad-time-confirm-panel"
          disabled={busy}
          onClick={() => setConfirming(true)}
          className={dark ? "btn min-h-11 border border-white/20 bg-transparent text-white hover:bg-white/10" : "btn btn-ghost min-h-11"}
        >
          {msg("pad.timeCall.button")}
        </button>
      </div>
      {confirming && (
        <div
          id="pad-time-confirm-panel"
          role="group"
          aria-labelledby="pad-time-confirm-title"
          data-testid="pad-time-confirm-panel"
          className={`mt-2 min-w-0 rounded-xl border p-3 ${dark ? "border-lime-400/40 bg-lime-400/10" : "border-purple-300 bg-purple-50"}`}
        >
          <p id="pad-time-confirm-title" className={`text-sm font-semibold ${dark ? "text-white" : "text-slate-900"}`}>
            {msg("pad.timeCall.confirmTitle", { score })}
          </p>
          <p data-testid="pad-time-confirm-outcome" className={`mt-0.5 break-words text-xs ${dark ? "text-slate-200" : "text-slate-600"}`}>
            {winner === null ? msg("pad.timeCall.confirmDraw") : msg("pad.timeCall.confirmWin", { side: winner })}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="pad-time-keep-playing"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className={dark ? "btn min-h-11 border border-white/20 bg-transparent text-white hover:bg-white/10" : "btn btn-ghost min-h-11"}
            >
              {msg("pad.timeCall.keepPlaying")}
            </button>
            <button
              type="button"
              data-testid="pad-time-confirm"
              disabled={busy}
              onClick={() => {
                void onCall().then((ok) => {
                  if (ok) setConfirming(false);
                });
              }}
              className="btn btn-primary min-h-11"
            >
              {msg("pad.timeCall.button")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
