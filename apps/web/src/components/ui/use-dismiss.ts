"use client";

// The house popover's way out: Escape, or a press anywhere outside `rootRef`, closes it. One rule shared by <Tip> and the schedule
// row's help button, so the two cannot drift. Listens only while open.
import { useEffect, useRef, type RefObject } from "react";

export function useDismiss(open: boolean, onClose: () => void, rootRef: RefObject<HTMLElement | null>) {
  // The latest `onClose`, so a caller can pass an inline arrow without the listeners being re-attached on every render.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, rootRef]);
}
