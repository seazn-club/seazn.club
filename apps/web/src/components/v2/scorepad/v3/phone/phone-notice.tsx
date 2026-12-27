"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";
import type { TFn } from "../context-strip";

/**
 * How many characters of a notice the last-tap line holds without growing: three lines of 13/15 px between the edge and the cross on a screen of
 * 320 px, where the shortest text we have that needs a fourth is 53 long under the two halves (65 on the board with a clock, whose edge is smaller).
 */
export const NOTICE_ON_LINE = 50;

/**
 * What the pad has to say to the scorer, a refusal most of the time, with the cross that takes it away, on a board where it may take no room of its
 * own because every key would move. A short one is in the last-tap line in place of the last tap. `over` is where a longer one lies until it is read.
 * The cross is on the left there, away from Undo: the second tap of a quick double must not take away what the first one was told.
 */
export function PhoneNotice({ text, onDismiss, over, t }: { text: string; onDismiss: () => void; over: string | null; t: TFn }): ReactNode {
  const words = <p data-role="v3-rejection" role="alert" className={`break-words text-[13px] leading-[15px] ${over === null ? "min-w-0 flex-1" : ""}`}>{text}</p>;
  const cross = (
    <button type="button" data-testid="pad-rejection-dismiss" aria-label={t("scorepad.rejection.dismiss")} onClick={onDismiss} className={`flex size-11 shrink-0 items-center justify-center rounded-xl border-[1.5px] border-phone-caution text-phone-caution active:bg-phone-press ${over === null ? "" : "float-left mr-2"}`}>
      <X aria-hidden size={20} strokeWidth={2.5} />
    </button>
  );
  if (over === null) return <>{words}{cross}</>;
  return (
    <div data-role="phone-notice" className={`absolute z-10 rounded-xl border-[1.5px] border-phone-caution bg-phone-surface p-1.5 text-left text-phone-ink ${over}`}>
      {cross}
      {words}
    </div>
  );
}
