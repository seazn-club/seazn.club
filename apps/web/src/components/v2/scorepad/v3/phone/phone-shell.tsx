"use client";

// The full-screen frame of the phone pad: a 48px bar (Back, the sync state, the match details and the activity) over whatever the caller puts
// under it. The host pages use it for the start of a match and `PhonePad` for scoring, so the bar never moves between the two.
//
// The whole frame wears the sport's board colours (`--sport-*`, set by an ancestor), as `.phone-night` in globals.css has them.
import { useEffect, useRef, type ReactNode } from "react";
import { ChevronLeft, History, Info } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { useWakeLock } from "@/components/public-site/match-room/use-wake-lock";
import { coverPage } from "./cover-page";

/** What a page gives the pad to run it full screen on a phone. */
export interface PhoneHostProps {
  open: boolean;
  /** To the match's start screen. */
  onBack: () => void;
  /** What stands in the pad's place while it is not open, given the word on what it has not sent. Without it that word stands alone. */
  closed?: (unsent: string | null) => ReactNode;
  /** What the page knows of the match, for the sheet of the match details. */
  details?: ReactNode;
  /** The page's own way to take an entry back, above the list of the activity. */
  activityTop?: ReactNode;
  /** What was answered at Start and no entry holds yet, by context slot: who serves first (`StartWithToss.picks`). A pick made on the pad goes before it. */
  picks?: Readonly<Record<string, string>>;
}

export const BACK_KEY = "pad.sheet.back";
const ICON_BUTTON_CLASS =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-[1.5px] border-phone-line text-phone-ink-2 transition-colors active:bg-phone-press";
export const DETAILS_KEY = "pad.phone.details";
export const ACTIVITY_KEY = "pad.activity.heading";

/** The tally with its word beside it. On the narrowest phones the word is above, 41 of the bar's 48 px together: beside, it would take the room of the
 *  sync state's longest words. */
const NAMED_TALLY = {
  box: "flex items-baseline gap-1.5 [@media(max-width:359px)]:flex-col [@media(max-width:359px)]:items-center [@media(max-width:359px)]:gap-0",
  word: "font-sans text-xs font-semibold leading-none text-phone-ink-2 [@media(max-width:359px)]:text-[11px]",
  figures: "[@media(max-width:359px)]:leading-[30px]",
};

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
  onBack,
  status,
  tally,
  onDetails,
  onActivity,
  children,
}: {
  /** Null where there is nowhere to go back to. */
  onBack: (() => void) | null;
  status: ReactNode;
  /** What a match of several periods stands at. `label` says what is counted: on the bar when it is `named`, else for a screen reader alone. */
  tally?: { label: string; value: string; named?: boolean };
  /** Both open a sheet, on the pad only. */
  onDetails?: () => void;
  onActivity?: () => void;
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
    // `overflow-clip`, not `hidden`: a sheet comes up from below, and the browser would scroll the whole pad to anything in it that asks to be seen.
    <div
      ref={frame}
      data-role="phone-pad"
      className="pad-board pad-ink fixed inset-x-0 top-0 z-50 flex h-dvh touch-manipulation select-none flex-col overflow-clip"
    >
      <div className="phone-night shrink-0 pt-[env(safe-area-inset-top)]">
        <div className="flex h-12 items-center gap-1 px-1">
          {onBack !== null && (
            <button type="button" data-role="phone-back" aria-label={msg(BACK_KEY)} onClick={onBack} className={ICON_BUTTON_CLASS}>
              <ChevronLeft aria-hidden size={24} />
            </button>
          )}
          {tally !== undefined && (
            // Between Back and the sync state, with the room that is free shared out around the two.
            <span data-role="phone-tally" className={`relative mx-auto shrink-0 px-1 font-phone text-[38px] font-bold leading-none text-phone-led${tally.named === true ? ` ${NAMED_TALLY.box}` : ""}`} style={{ fontVariantNumeric: "tabular-nums" }}>
              <span className={tally.named === true ? NAMED_TALLY.word : "sr-only"}>{tally.label} </span>
              {tally.named === true ? <span className={NAMED_TALLY.figures}>{tally.value}</span> : tally.value}
            </span>
          )}
          <div className={`flex min-w-0 ${tally !== undefined ? "mr-auto" : onBack === null ? "flex-1 pl-2" : "flex-1 justify-center"}`}>{status}</div>
          {onDetails !== undefined && (
            <button type="button" data-role="phone-details" aria-haspopup="dialog" aria-label={msg(DETAILS_KEY)} onClick={onDetails} className={ICON_BUTTON_CLASS}>
              <Info aria-hidden size={20} />
            </button>
          )}
          {onActivity !== undefined && (
            <button type="button" data-role="phone-activity" aria-haspopup="dialog" aria-label={msg(ACTIVITY_KEY)} onClick={onActivity} className={ICON_BUTTON_CLASS}>
              <History aria-hidden size={20} />
            </button>
          )}
        </div>
      </div>
      {/* Sheets are placed against this box, so they never cover the bar: Back always works. */}
      <div className="relative flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
