// The focus column's panel (owner 2026-12-22: with 64 boards, a press far down the list opened a panel at the top of the page, out of sight).
// One section for a court, a match on no court, a round and a board. From `md` it stays in view under the app's sticky bar while the list
// scrolls; when it is taller than the window it scrolls by itself. Below `md` it is the full-screen panel it was: every class here is `md:`.
// So it is in a window under 30rem (480px) high, whatever its width: a phone held sideways is wider than `md` and about 340px high, and a
// panel held in the 260px left under the bar would show a slice of itself. There it scrolls with the page.
//
// What the classes answer for, each of them a way this breaks:
//  - `--app-header-h` is the bar's rendered height (globals.css). The box ends 20px above the window's foot, which is where the page's own
//    bottom padding ends it too, so the last of the page never pushes the panel's title up under the bar.
//  - `-m-3 p-3`: a scroll box clips what is painted outside it, so it is 12px wider than its content on every side and the cards' shadows
//    and focus rings stay whole. The content sits exactly where it sat.
//  - `has-[[aria-modal=true]]:z-50`: a sticky box is a stacking context, and a sheet opened from the panel is drawn inside it. Without this
//    the app's bar (z-20) covers the top of the sheet.
//  - `has-[[role=menu]…]:overflow-visible`: an open Court tools menu is not clipped by the scroll box (see IN_VIEW).
//  - no `overscroll-contain`: at rest the panel starts below the page's header, so its foot can be past the window's. The wheel has to go on
//    to the page when the panel has no more to scroll.
import type { ReactNode } from "react";

const IN_VIEW = [
  "md:[@media(min-height:30rem)]:sticky md:top-[calc(var(--app-header-h)+0.25rem)] md:has-[[aria-modal=true]]:z-50",
  "md:[@media(min-height:30rem)]:max-h-[calc(100dvh-var(--app-header-h)-1.5rem)] md:[@media(min-height:30rem)]:overflow-y-auto",
  "md:-m-3 md:scroll-py-3 md:p-3",
  // An open Court tools menu (court-tools.tsx) is 20rem wide and hangs from the header's right edge, so in a panel narrower than that
  // (768) its left part lies outside this scroll box: clipped, and a press there reaches the list under it. While it is open the box lets
  // it show, as it did before the panel scrolled.
  "md:has-[[role=menu]:not([hidden])]:overflow-visible",
].join(" ");

/** A short card in the panel's place ("no longer on this list"): it stays in view as the panel does, its top where the panel's content starts. */
export const FOCUS_CARD_IN_VIEW = "md:[@media(min-height:30rem)]:sticky md:top-[calc(var(--app-header-h)+1rem)]";

/** `testAttrs`: the `data-*` that say what the panel shows. A caller that keeps one panel mounted for more than one thing (the court's) gives it
 *  a `key` per thing: a new box starts at its top, not where the last one was scrolled to. */
export function FocusPanel({
  testAttrs,
  label,
  hiddenOnPhone,
  children,
}: {
  testAttrs: Record<string, string>;
  label: string;
  hiddenOnPhone: boolean;
  children: ReactNode;
}) {
  return (
    <section
      data-testid="md-focus"
      {...testAttrs}
      aria-label={label}
      // The box scrolls from `md`, so it is a tab stop (AGENTS class 23). A media query cannot vary `tabindex`: it is one on a phone too.
      tabIndex={0}
      className={`grid min-w-0 content-start gap-4 ${IN_VIEW}${hiddenOnPhone ? " max-md:hidden" : ""}`}
    >
      {children}
    </section>
  );
}
