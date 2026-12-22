"use client";
// "Waiting for a date" on /me: every row from `md` up; on a phone the first three, then a button that opens the rest. The rows
// arrive rendered and all of them are in the page: the width is known to CSS only, and a script that chose would move the page
// as it loads. It is one button, open or closed, so focus stays on it. The card clips its corners, so the ring is drawn inside.
import { useState, type ReactNode } from "react";
import { UNDATED_ON_PHONE } from "./matches-model";

const LIST_ID = "me-undated-list";

export function UndatedList({
  rows,
  moreLabel,
  lessLabel,
}: {
  rows: readonly { key: string; row: ReactNode }[];
  moreLabel: string;
  lessLabel: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="card overflow-hidden">
      <ul id={LIST_ID}>
        {rows.map(({ key, row }, i) => (
          <li
            key={key}
            className={`border-t border-purple-100 first:border-t-0 ${!open && i >= UNDATED_ON_PHONE ? "max-md:hidden" : ""}`}
          >
            {row}
          </li>
        ))}
      </ul>
      {rows.length > UNDATED_ON_PHONE && (
        <button
          type="button"
          data-testid="me-undated-more"
          aria-expanded={open}
          aria-controls={LIST_ID}
          onClick={() => setOpen(!open)}
          className="min-h-11 w-full border-t border-purple-100 px-4 text-left text-sm font-medium text-purple-700 focus-visible:-outline-offset-2! md:hidden"
        >
          {open ? lessLabel : moreLabel}
        </button>
      )}
    </div>
  );
}
