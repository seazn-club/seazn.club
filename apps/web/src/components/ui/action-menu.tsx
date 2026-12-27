"use client";

// Match Day C6: the ⋯ menu for a row's rarely-used, mutating actions (Archive, Delete on a venue and on a court). `card-menu.tsx` is the
// house's other ⋯ popover but is LINK-only by its own header ("mutating actions belong on the page they navigate to"); these actions
// are buttons that confirm and POST in place, so this is the button sibling, built the way `desk-open-menu.tsx` is:
//   - an `aria-haspopup="menu"` trigger, a `role="menu"` panel of `role="menuitem"` buttons, dismissed by an outside press, Escape, or
//     choosing an item; Escape hands focus back to the trigger (a menu that closes with focus on a vanished element drops a keyboard
//     user at the top of the page).
//   - the panel is `hidden`, not unmounted, while closed: a render test (and a crawler) can see what is folded away, and "Archive and
//     Delete are in the menu" is provable from the markup instead of being an absent string.
// No arrow-key roving, for the reason desk-open-menu gives: no menu in this house has it, and Tab reaches every item.
//
// 44px at every width: the trigger is a 44px square, each item a 44px row (the repo's tap floor; `mobile.spec.ts` measures height).
import { useEffect, useId, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";

export interface ActionMenuItem {
  id: string;
  label: string;
  /** Called after the menu closes. May be async (the venue/court actions `await confirm()` first). */
  onSelect: () => void | Promise<void>;
  /** `danger` is the red of the house's destructive text (text-red-700 clears AA on white; text-red-500 is ~3.8:1). */
  tone?: "danger";
  disabled?: boolean;
  /** A second line: what the action does, or why it is not possible now. A disabled item with one stays in the tab order, so its reason can be read. */
  hint?: string;
}

export function ActionMenu({
  label,
  items,
  testId,
  className = "",
}: {
  /** The trigger's accessible name - it names the row it acts on ("Actions for Riverside"), since a page of identical ⋯ buttons is not navigable. */
  label: string;
  items: ActionMenuItem[];
  /** Prefix for the `data-testid`s: `${testId}` (wrapper), `-toggle`, `-panel`, `-item-<id>`. */
  testId: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // A menu with hints wraps at 19rem and gives the focus back on a choice. One without them (the directory pages) is as it was before hints.
  const hinted = items.some((item) => item.hint !== undefined);

  // Nothing to choose from: no trigger (a ⋯ over an empty menu is a dead control).
  if (items.length === 0) return null;

  return (
    <div ref={rootRef} data-testid={testId} className={`relative shrink-0 ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        data-testid={`${testId}-toggle`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className={`grid min-h-11 min-w-11 place-items-center rounded-lg text-slate-600 transition hover:bg-purple-50 hover:text-purple-700 ${open ? "bg-purple-50 text-purple-700" : ""}`}
      >
        <MoreHorizontal aria-hidden className="h-5 w-5" strokeWidth={2} />
      </button>
      <div
        id={panelId}
        role="menu"
        aria-label={label}
        data-testid={`${testId}-panel`}
        hidden={!open}
        className={`absolute right-0 top-full z-30 mt-1 w-max min-w-[11rem] ${hinted ? "max-w-[min(85vw,19rem)]" : "max-w-[85vw]"} rounded-xl border border-purple-100 bg-white py-1 shadow-lg`}
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            data-testid={`${testId}-item-${item.id}`}
            disabled={item.disabled && item.hint === undefined}
            aria-disabled={(item.disabled && item.hint !== undefined) || undefined}
            onClick={() => {
              if (item.disabled) return;
              setOpen(false);
              // The item is about to be hidden: a dialog it opens gives the focus back to the trigger, not to nothing.
              if (hinted) triggerRef.current?.focus();
              void item.onSelect();
            }}
            className={`flex min-h-11 w-full ${item.hint === undefined ? "items-center px-3" : "flex-col items-start justify-center px-3 py-1.5"} text-left text-sm hover:bg-purple-50 disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed ${
              item.disabled && item.hint !== undefined ? "text-slate-500" : item.tone === "danger" ? "text-red-700 hover:text-red-800" : "text-slate-700 hover:text-purple-800"
            }`}
          >
            {item.hint === undefined ? (
              item.label
            ) : (
              <>
                <span>{item.label}</span>
                <span className="text-xs text-slate-500">{item.hint}</span>
              </>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
