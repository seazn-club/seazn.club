"use client";

// The Advanced disclosure (scheduling board redesign, Task 1): one toggle in the
// action bar and, once opened, a warned panel holding the bulk scheduling tools.
//
// Closed on every visit and not remembered (nothing persisted): an organiser who
// never opens it can never run a bulk tool by accident. The body is rendered
// CONDITIONALLY, not hidden by a class, so a closed panel puts no control in the
// tab order and no second copy of a testid in the page.
//
// Three parts, because the board draws the toggle and the body in different boxes: the open state (`useAdvancedToolsOpen`, held by
// the board), the toggle (`AdvancedToolsToggle`, in the action bar) and the body (`AdvancedToolsPanel`). On the competition board
// the body is a flex item of the action bar's wrapping row, after the toggle; on a division's Schedule tab the action bar shares a
// row with the schedule's tabs and the body is an item of THAT row (owner, 2026-12-22), so opening it never pushes the toolbar off
// the tabs' line. Either way the body takes its own full-width line at the end of its row (`order-last basis-full`).
//
// The body has up to two parts. The AMBER one carries the standing warning and the tools it is true of: the ones that move many
// matches. The PLAIN one (phones only, `plain`) holds Lock and Print, which move nothing: a phone has no room for them beside
// Publish, so they sit here, but outside the box that says "these tools move many matches", so that sentence stays true. With
// no moving tool on the board (`warned` false) the amber box is not drawn at all, rather than warning about tools that are absent.
import { useState, type ReactNode } from "react";
import { TOOLBAR_BUTTON_SIZE } from "./toolbar-button";

/** Whether the body is open, and the toggle's press. `forceOpen` opens it when it turns true (a failed run's note lives inside and
 *  must be seen); the toggle still closes it. */
export function useAdvancedToolsOpen(forceOpen: boolean): [open: boolean, toggle: () => void] {
  const [open, setOpen] = useState(forceOpen);
  const [wasForced, setWasForced] = useState(forceOpen);
  if (forceOpen !== wasForced) {
    setWasForced(forceOpen);
    if (forceOpen) setOpen(true);
  }
  return [open, () => setOpen(!open)];
}

export function AdvancedToolsToggle({
  label,
  open,
  controls,
  onToggle,
}: {
  label: string;
  open: boolean;
  /** The body's id. */
  controls: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      data-testid="board-advanced-toggle"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={`btn btn-ghost ${TOOLBAR_BUTTON_SIZE} ${open ? "bg-purple-100" : ""}`}
    >
      {label}
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`ms-1 h-3 w-3 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
      >
        <path d="m4 6 4 4 4-4" />
      </svg>
    </button>
  );
}

/** The body. Nothing at all while closed; the element is always drawn by the board, so the tools it holds are always its children. */
export function AdvancedToolsPanel({
  id,
  open,
  warning,
  children,
  warned = true,
  plain = null,
}: {
  /** What the toggle's `aria-controls` names. */
  id: string;
  open: boolean;
  warning: string;
  /** The tools the warning is true of: those that move many matches. */
  children: ReactNode;
  /** False when the board has no tool that moves matches (a phone user who may only print): the warning and its box are left out. */
  warned?: boolean;
  /** Controls that move nothing (Lock, Print on a phone), shown below the warned box and outside it. */
  plain?: ReactNode;
}) {
  if (!open) return null;
  return (
    <div id={id} data-testid="board-advanced-panel" className="order-last flex min-w-0 basis-full flex-col gap-3">
      {warned && (
        <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3">
          {/* The standing warning, read before any button below it. The amber notice
              style `board-freeze` already uses when a division is frozen. */}
          <p className="flex items-start gap-2 text-xs text-amber-900">
            <svg aria-hidden viewBox="0 0 16 16" fill="currentColor" className="mt-px h-3.5 w-3.5 shrink-0 text-amber-700">
              <path d="M8 1a3.5 3.5 0 0 0-3.5 3.5V6H4a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 4 14h8a1.5 1.5 0 0 0 1.5-1.5v-5A1.5 1.5 0 0 0 12 6h-.5V4.5A3.5 3.5 0 0 0 8 1Zm2 5H6V4.5a2 2 0 1 1 4 0V6Z" />
            </svg>
            <span>{warning}</span>
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">{children}</div>
        </div>
      )}
      {plain ? <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-3">{plain}</div> : null}
    </div>
  );
}
