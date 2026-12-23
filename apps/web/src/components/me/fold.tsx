"use client";
// A row that opens what is under it, closed at first. What it holds is in the page from the start, rendered by the server, as
// the tabs themselves are (me-tabs.tsx): only a tap needs the script. The card around it clips its corners, so the ring is drawn
// inside.
import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export function Fold({
  label,
  about,
  testId,
  children,
}: {
  label: ReactNode;
  /** The id of the heading this row belongs to, for a label that is the same on every card: the button's name is then both. */
  about?: string;
  testId: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const labelId = useId();
  return (
    <>
      <button
        type="button"
        data-testid={testId}
        aria-expanded={open}
        aria-controls={bodyId}
        aria-labelledby={about && `${labelId} ${about}`}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left hover:bg-purple-50 focus-visible:-outline-offset-2!"
      >
        <span id={labelId} className="min-w-0 flex-1">
          {label}
        </span>
        <ChevronDown
          aria-hidden
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div id={bodyId} hidden={!open}>
        {children}
      </div>
    </>
  );
}
