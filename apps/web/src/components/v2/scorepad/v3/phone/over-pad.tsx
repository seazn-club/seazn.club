"use client";

// The page's own dialogs over the open phone pad: the division's Start confirmation and the publish gate, which Start match opens.
import type { ReactNode, SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { OVER_PAD } from "./cover-page";
import { TapGuard } from "./tap-guard";

/** On the dialog's ground, which is the dialog's outermost element, and not on the dialog. */
const beside = (event: SyntheticEvent): boolean => (event.target as Element).matches('[role="dialog"]');

/**
 * In the page such a dialog would be behind the pad and out of reach, so while the pad is `up` it is drawn at the end of the body.
 * Marked, because the pad covers the page again when the phone is turned on its side and back, and by then the dialog is there.
 *
 * `dialog` names the one that is open, null for none. Its buttons lie where the pad's Start is, so the taps are taken for a moment
 * after each change, as for a sheet of the pad.
 *
 * A dialog of the page goes as soon as a finger is put down beside it, and a slow tap would end on the pad. Here it goes when the tap
 * is over (`onOutside`), as a sheet of the pad does.
 */
export function OverPad({ up, dialog, onOutside, children }: { up: boolean; dialog: string | null; onOutside: () => void; children: ReactNode }): ReactNode {
  if (!up || typeof document === "undefined") return children;
  return createPortal(
    <div
      className="contents"
      {...{ [OVER_PAD]: "" }}
      onPointerDownCapture={(event) => beside(event) && event.stopPropagation()}
      onClick={(event) => beside(event) && onOutside()}
    >
      {children}
      <TapGuard key={dialog ?? "none"} overDialog />
    </div>,
    document.body,
  );
}
