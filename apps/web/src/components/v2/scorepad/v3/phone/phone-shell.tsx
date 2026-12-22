"use client";

// The full-screen frame of the phone pad: a 48px bar (the way out, the sync state, the Match menu) over whatever the caller puts
// under it. The host pages use it for the start of a match and `PhonePad` for scoring, so the bar never moves between the two.
//
// The bar belongs to the scoreboard, not to the controls: it takes the sport's board colours (`--sport-*`, set by an ancestor) and
// runs into the board below it.
import { useEffect, useRef, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { useWakeLock } from "@/components/public-site/match-room/use-wake-lock";
import { coverPage } from "./cover-page";

/** What a page gives the pad to run it full screen on a phone. `exit` is null where there is nowhere to go back to. */
export interface PhoneHostProps {
  open: boolean;
  exit: { label: string; onExit: () => void } | null;
  /** What the page adds to the Match menu: match details, a time call, the language. */
  menu?: ReactNode;
}

const BAR_BUTTON_CLASS =
  "flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-sm font-semibold transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime-400";

/** The page behind must not scroll under the frame. On the root element: `body { overflow }` does not reach the viewport here,
 *  because globals.css gives `html` an overflow of its own. */
function usePageScrollLock(): void {
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, []);
}

export function PhoneShell({
  exit,
  status,
  tally,
  onMenu,
  children,
}: {
  exit: PhoneHostProps["exit"];
  status: ReactNode;
  tally?: string;
  onMenu?: () => void;
  children: ReactNode;
}): ReactNode {
  const msg = useMsg();
  const frame = useRef<HTMLDivElement>(null);
  usePageScrollLock();
  // Given back by the cleanup, so also when the pad crashes: React takes the frame away, and this with it.
  useEffect(() => (frame.current === null ? undefined : coverPage(frame.current)), []);
  useWakeLock(true);
  return (
    // `top-0 h-dvh`, not `inset-0`: a fixed `inset-0` box is as tall as the screen with the browser's bars hidden, so the keys at
    // the bottom would sit under them (globals.css, the note at `.modal-overlay`). `touch-manipulation`: quick taps must not zoom.
    <div
      ref={frame}
      data-role="phone-pad"
      className="fixed inset-x-0 top-0 z-50 flex h-dvh touch-manipulation select-none flex-col overflow-hidden bg-[var(--background)]"
    >
      <div className="pad-board pad-ink shrink-0 pt-[env(safe-area-inset-top)]">
        <div className="flex h-12 items-center gap-2 px-1">
          {exit !== null && (
            <button type="button" data-role="phone-exit" onClick={exit.onExit} className={BAR_BUTTON_CLASS}>
              {exit.label}
            </button>
          )}
          <div className={`min-w-0 flex-1 ${exit === null ? "pl-3" : ""}`}>{status}</div>
          {tally !== undefined && (
            <span data-role="phone-tally" className="pad-led shrink-0 text-2xl font-bold" style={{ fontVariantNumeric: "tabular-nums" }}>
              {tally}
            </span>
          )}
          {onMenu !== undefined && (
            <button type="button" data-role="phone-menu" aria-haspopup="dialog" onClick={onMenu} className={BAR_BUTTON_CLASS}>
              {msg("device.scan.match")}
              <ChevronDown aria-hidden size={16} />
            </button>
          )}
        </div>
      </div>
      {/* Sheets are placed against this box, so they never cover the bar: the way out always works. */}
      <div className="relative flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
