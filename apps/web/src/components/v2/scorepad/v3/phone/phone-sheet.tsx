"use client";

// A sheet from the bottom of the phone pad, over the board and the keys but never over the bar. Goes inside `PhoneShell`.
//
// Tapping outside and Escape dismiss it, and dismissing records nothing. `onDismiss: null` is a question that must be answered, or
// cancelled from its own button. Its title is then read out and not drawn, because those questions draw their own. So does one that can be
// dismissed and says what it `asks`.
//
// Sheets are as dark as the pad (`.phone-night`, globals.css). `day` keeps the house's light theme, for the two that hold parts of
// the page: the match details and the activity.
//
// A list that is longer than the sheet can end exactly after a row. So it fades at its lower edge while there is more below (`data-more-below`, globals.css):
// over the row of buttons that stays in reach (`phone-foot`), or over the sheet's edge where there is none.
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { FOCUSABLE_SELECTOR } from "@/components/modal";
import { NoticeOverPad, OVER_PAD, sheetTabTarget } from "./cover-page";
import { useFreshGuard } from "./tap-guard";

/** Whether the list goes on below its lower edge, and the ref of the mark at its end. The browser says when the mark comes into view, for a scroll and for
 *  a list that got longer or shorter alike. The 2 px: a list at its end can stand on a fraction of one. */
function useMoreBelow() {
  const [more, setMore] = useState(false);
  const end = useCallback((mark: HTMLElement | null) => {
    if (mark === null) return;
    const seen = new IntersectionObserver((news) => setMore(!news.at(-1)!.isIntersecting), { root: mark.parentElement, rootMargin: "0px 0px 2px" });
    seen.observe(mark);
    return () => seen.disconnect();
  }, []);
  return { more, end };
}

export function PhoneSheet({
  title,
  of,
  shown,
  asks,
  describedBy,
  onDismiss,
  notice = null,
  day = false,
  reads = false,
  children,
}: {
  title: string;
  /** Whose it is, after the title. The two have two lines at most; a screen reader has the whole of it. */
  of?: string;
  /** What it asks now. A press made too soon after this changed does nothing, outside the sheet too (`useFreshGuard`). */
  shown: string;
  /** The question in it, which draws its own title. A new one starts at its top, however far down the last one was read. */
  asks?: string;
  /** The id of what a screen reader says after the title. */
  describedBy?: string;
  onDismiss: (() => void) | null;
  /** Above everything else in the sheet, and never scrolled away: what the sheet would otherwise hide. */
  notice?: ReactNode;
  day?: boolean;
  /** Its list is there to be read, and can have nothing to press in it. So the keyboard can stop on the list itself and scroll it, and what it stops on in
   *  the list is never under the row of buttons. It too starts at its top, whatever was read in this sheet before. */
  reads?: boolean;
  children: ReactNode;
}): ReactNode {
  const heading = of === undefined ? title : `${title} ${of}`;
  const hasNotice = notice !== null;
  const noticeOverPad = useContext(NoticeOverPad);
  const sheetRef = useRef<HTMLDivElement>(null);
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  });
  // Read while rendering: by the time an effect runs, the key that opened the sheet is disabled and has lost its focus.
  const [opener] = useState<Element | null>(() => (typeof document === "undefined" ? null : document.activeElement));

  // The sheet itself takes the focus, not its first control: a number field would bring the keyboard up over the question. Again on
  // a new title, because one sheet can turn into another (More into the action it opens) and take the focused button away. A notice
  // takes its own button away in the same manner. `preventScroll`: the sheet is still below the screen when this runs, and the
  // browser would scroll the whole pad up to it.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (sheet !== null && !sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true });
  }, [title, of, asks, hasNotice]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const sheet = sheetRef.current;
      // A dialog opened from inside the sheet (the recording level) answers its own keys.
      if (sheet === null || sheet.querySelector('[role="dialog"]') !== null) return;
      if (event.key === "Escape") {
        onDismissRef.current?.();
        return;
      }
      if (event.key !== "Tab") return;
      const stopsIn = (at: Element) => Array.from(at.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      const over = Array.from(document.querySelectorAll(`[${OVER_PAD}]`)).flatMap(stopsIn);
      const inside = stopsIn(sheet);
      const active = document.activeElement as HTMLElement | null;
      const within = active !== sheet && sheet.contains(active);
      const target = over.length + inside.length === 0 ? sheet : sheetTabTarget(over, inside, active, event.shiftKey, within);
      if (target === null) return;
      event.preventDefault();
      target.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      (opener as HTMLElement | null)?.focus?.();
    };
  }, [opener]);

  const guard = useFreshGuard(shown);
  const { more, end } = useMoreBelow();
  return (
    <div onClickCapture={guard} className={`absolute inset-0 z-10 flex flex-col justify-end ${day ? "text-[#1e1b2e]" : "phone-night"}`}>
      <div aria-hidden data-role="phone-sheet-outside" onClick={onDismiss ?? undefined} className={`absolute inset-0 ${day ? "bg-slate-950/50" : "bg-phone-dim"}`} />
      <div
        ref={sheetRef}
        data-role="phone-sheet"
        role="dialog"
        aria-modal={noticeOverPad ? undefined : true}
        aria-label={heading}
        aria-describedby={describedBy}
        tabIndex={-1}
        // `starting:` slides it in and leaves no transform behind. One that stayed would become the frame of anything `fixed` inside.
        className="relative flex max-h-[min(88dvh,100%)] flex-col rounded-t-[20px] bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl outline-none transition-transform duration-200 ease-out starting:translate-y-full motion-reduce:transition-none"
      >
        {notice}
        {onDismiss !== null && asks === undefined && (
          <h2 className={`shrink-0 break-words pt-4 text-slate-900 ${of === undefined ? "" : "line-clamp-2"} ${day ? "px-4 text-base font-semibold leading-snug" : "px-3.5 font-phone text-2xl font-bold leading-[1.1]"}`}>
            {heading}
          </h2>
        )}
        <div
          key={reads ? heading : asks}
          data-more-below={more || undefined}
          {...(reads ? { role: "group", "aria-label": heading, tabIndex: 0 } : {})}
          className={`min-h-0 overflow-y-auto overscroll-contain pt-1${reads ? " scroll-pb-20 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-600" : ""}`}
        >
          {children}
          {/* `flow-root`: the fade's negative margin must not pull it up, or it would come into view too early. */}
          <div ref={end} aria-hidden className="flow-root" />
        </div>
      </div>
    </div>
  );
}
