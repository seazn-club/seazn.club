"use client";

// The first part of a long list, and the button after it that shows the rest in place.
import { useState, type ReactNode } from "react";
import { useMsg } from "@/components/i18n/dict-provider";

/** `label`: what the button says while the rest is not shown, with how many there are. `never`: the ones that are never left out, wherever in
 *  the list they are. */
export function useShowAll<T>(all: readonly T[], first: number, label: string, never: (item: T) => boolean): { shown: readonly T[]; button: ReactNode } {
  const msg = useMsg();
  const [open, setOpen] = useState(false);
  const some = all.filter((item, i) => i < first || never(item));
  if (some.length === all.length) return { shown: all, button: null };
  return {
    shown: open ? all : some,
    button: (
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="btn btn-ghost mt-3 min-h-11">
        {open ? msg("officials.page.showFewer") : label}
      </button>
    ),
  };
}
