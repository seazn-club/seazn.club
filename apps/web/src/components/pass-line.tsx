// The Event Pass's dates, drawn (plan 2026-12-06 Task C2b). The line arrives FINISHED from the server (lib/event-pass-dates.ts): this only
// sets it in type, so it works in a server page and in a client island alike and formats nothing itself. One component for every screen that
// shows the line - the competition page, the buy page, the paywall - so they cannot draw it in three ways.
//
// The owner's design A: slate text; the date (or, before the first match, the first sentence) in ink and semi-bold; and, in the last
// PASS_ENDING_SOON_DAYS, that same piece in amber. `data-pass-line-*` carry the state for specs, so a test never matches prose.
import type { PassLine } from "@/lib/event-pass-dates";

/** `size` is the type size: 13px beside the competition header's eyebrow (the approved design), `text-sm` inside the buy page's ticket, whose
 *  other body copy is that size. */
export function PassLineView({ line, className = "", size = "header" }: { line: PassLine; className?: string; size?: "header" | "body" }) {
  return (
    <p
      data-pass-line
      data-pass-line-phase={line.phase}
      data-pass-line-soon={line.soon || undefined}
      className={`${size === "body" ? "text-sm" : "text-[13px]"} leading-snug text-slate-600 ${className}`.trim()}
    >
      {line.segments.map((seg, i) =>
        seg.strong ? (
          <b key={i} className={line.soon ? "font-semibold text-amber-800" : "font-semibold text-slate-900"}>
            {seg.text}
          </b>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </p>
  );
}
