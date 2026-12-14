"use client";

// A label with a note behind it: the pricing table's rows that explain themselves (owner, 2026-12-13). The label is a dotted-underline
// BUTTON; the note is a bubble that opens
//   - on hover (a mouse or pen over the label) and on KEYBOARD focus (`:focus-visible`: a tap that happens to focus the button is not
//     a reason to open it, the tap itself is);
//   - on a tap or an Enter/Space press, and a second press closes it (a phone has no hover);
//   - and closes on Escape, or on a press anywhere outside.
//
// The note is in the markup from the first byte, whatever the state: a closed bubble is visually hidden (`sr-only`), never
// `display:none`, so a crawler and a screen reader get the same text the sighted reader gets on hover. The button names it with
// `aria-describedby`. Only the bubble's look changes when it opens: it takes the page's `fixed` layer, placed from the label's box
// (`placeHint`), because the table that holds most of these scrolls sideways and an `overflow` box clips an absolutely placed
// bubble (and grows a scrollbar for one that hangs below its last row). It re-places on scroll and resize while it is up.
//
// The show/dismiss rules are the desk's reason bubble's (`components/v2/desk/reason-tip-state.ts`), shared, so Escape and the
// WCAG 1.4.13 dismissal behave the same in both. This one is for a label, that one for a greyed control.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { TIP_CLOSED, tipEscape, tipLeft, tipOutside, tipShown, type TipState } from "@/components/v2/desk/reason-tip-state";
import { hintPress, placeHint, type HintPlacement } from "./hint-state";

export function Hint({ note, children }: { note: string; children: React.ReactNode }) {
  const id = useId();
  const [tip, setTip] = useState<TipState>(TIP_CLOSED);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [place, setPlace] = useState<HintPlacement | null>(null);
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);
  const engaged = hover || focus;
  const shown = tipShown(tip, engaged);

  const measure = useCallback(() => {
    const button = buttonRef.current;
    const bubble = bubbleRef.current;
    if (!button || !bubble) return;
    const r = button.getBoundingClientRect();
    setPlace(
      placeHint({
        anchor: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
        bubble: { width: bubble.offsetWidth, height: bubble.offsetHeight },
        viewport: { width: document.documentElement.clientWidth, height: window.innerHeight },
      }),
    );
  }, []);

  // Before the first paint of an opened bubble: its size is only known once it is laid out, and placing it a frame late would show it
  // in the wrong place for that frame.
  useLayoutEffect(() => {
    if (shown) measure();
  }, [shown, measure]);

  useEffect(() => {
    if (!shown) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setTip(tipOutside);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const { state, consumed } = tipEscape(tip, engaged);
      if (consumed) setTip(state);
    };
    // Capture: the table's own wrapper scrolls too, and a scroll does not bubble.
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [shown, tip, engaged, measure]);

  // A label with nothing to say is a plain label: no button, no description of nothing.
  if (note === "") return <>{children}</>;

  const side = place?.side ?? "below";
  return (
    <span
      ref={rootRef}
      className="relative inline-block max-w-full"
      data-hint
      onPointerEnter={(e) => {
        if (e.pointerType !== "touch") setHover(true);
      }}
      onPointerLeave={() => {
        setHover(false);
        setTip((t) => tipLeft(t, focus));
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-describedby={id}
        data-hint-trigger
        data-open={shown ? "true" : "false"}
        onClick={() => setTip((t) => hintPress(t, engaged))}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) setFocus(true);
        }}
        onBlur={() => {
          setFocus(false);
          setTip((t) => tipLeft(t, hover));
        }}
        className="-my-1 max-w-full cursor-help rounded-sm py-1 text-left underline decoration-purple-400 decoration-dotted decoration-[1.5px] underline-offset-[5px] transition-colors hover:decoration-purple-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-600 data-[open=true]:decoration-purple-700"
      >
        {children}
      </button>
      <span
        ref={bubbleRef}
        role="tooltip"
        // Out of the reading order: the note is already the button's description (aria-describedby reaches a hidden node), and a reader
        // walking the page would otherwise meet it a second time. The text stays in the markup either way.
        aria-hidden="true"
        id={id}
        data-hint-bubble
        data-open={shown ? "true" : "false"}
        data-side={shown ? side : undefined}
        style={shown ? { left: place?.left ?? 0, top: place?.top ?? 0 } : undefined}
        className={
          shown
            ? `fixed z-50 block w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-purple-200 bg-white px-3.5 py-3 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-slate-700 shadow-[0_10px_30px_-10px_rgba(76,29,149,0.35)] before:absolute before:inset-x-0 before:h-3 ${side === "below" ? "before:-top-3" : "before:-bottom-3"}`
            : "sr-only"
        }
      >
        {note}
        {shown && (
          // The caret: a rotated square whose two inner edges carry the border, on the side that faces the label.
          <span
            aria-hidden
            className={`absolute block h-2.5 w-2.5 rotate-45 border-purple-200 bg-white ${
              side === "below" ? "-top-[6px] border-l border-t" : "-bottom-[6px] border-b border-r"
            }`}
            style={{ left: (place?.caret ?? 24) - 5 }}
          />
        )}
      </span>
    </span>
  );
}
