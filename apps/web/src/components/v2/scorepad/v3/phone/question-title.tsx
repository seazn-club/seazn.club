"use client";

// The top of a question the pad asks: its title, and the way to More, whose own key the question covers.
import type { ReactNode } from "react";
import type { TFn } from "../context-strip";

export function QuestionTitle({
  title,
  onMore,
  moreRole,
  t,
}: {
  title: string;
  /** Null when there is nothing in More. */
  onMore: (() => void) | null;
  moreRole?: string;
  t: TFn;
}): ReactNode {
  return (
    // The room around More hangs over the sheet's padding, so the row reaches there: a button outside its own row is an overflow.
    <div className={`flex items-start gap-2 ${onMore === null ? "" : "-mr-2"}`}>
      <h2 className="min-w-0 flex-1 break-words font-phone text-2xl font-bold leading-[1.1]">{title}</h2>
      {onMore !== null && (
        <button type="button" data-key="more" data-role={moreRole} onClick={onMore} className="-mt-2 min-h-11 min-w-11 shrink-0 rounded-lg px-2 font-phone text-lg font-semibold text-phone-led underline underline-offset-4 transition-colors active:bg-phone-press">
          {t("scorepad.skin.more")}
        </button>
      )}
    </div>
  );
}
