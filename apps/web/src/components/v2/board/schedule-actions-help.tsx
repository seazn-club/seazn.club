"use client";

// The schedule row's ONE help button (owner, 2026-12-15, option A): a question mark after Lock, Publish and Print that says, in a
// line each, what those buttons do. It replaced the information button that sat beside Advanced; what that one said about pinning a
// single match is the last line here.
//
// It lists only what this person has on the row: a viewer who can only print is told about printing and nothing else. Escape, or a
// press outside, closes it (the house popover rule, `useDismiss`, the same one <Tip> uses). The panel is anchored to the button's
// right edge and then pulled back inside the screen after it is drawn: at 320 the button can sit near either edge of the row, and a
// fixed anchor would run the panel off the glass.
import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CircleQuestionMark, Lock, Pin, QrCode, Send } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { useDismiss } from "@/components/ui/use-dismiss";
import { helpUrl } from "@/lib/help";

/** Space kept between the panel and the screen's edge when it has to move. */
const EDGE = 8;

export function ScheduleActionsHelp({
  lock,
  publish,
  print,
  inAdvanced = { lock: false, print: false },
  pin,
}: {
  /** The Lock button is on this person's row. */
  lock: boolean;
  /** The Publish button is on this person's row. A private competition has no public page, so its line says who does see the times. */
  publish: false | "public" | "private";
  /** The print button is on this person's row. */
  print: boolean;
  /** On a phone these two sit inside Advanced, so their line says where to look. */
  inAdvanced?: { lock: boolean; print: boolean };
  /** This person can pin a match (anyone who can edit the board). */
  pin: boolean;
}) {
  const msg = useMsg();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useDismiss(open, () => setOpen(false), rootRef);

  // Keep the panel inside the screen: measure where the right-anchored panel landed and slide it back by the overshoot.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    const fit = () => {
      panel.style.transform = "";
      const box = panel.getBoundingClientRect();
      const room = document.documentElement.clientWidth;
      const shift = box.left < EDGE ? EDGE - box.left : box.right > room - EDGE ? room - EDGE - box.right : 0;
      if (shift !== 0) panel.style.transform = `translateX(${shift}px)`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open]);

  const named = (key: "board.freezeBtn" | "sheets.print", folded: boolean) =>
    folded ? `${msg(key)} (${msg("board.advanced.toggle")})` : msg(key);
  const rows: { key: string; icon: ReactNode; title: string; body: string }[] = [];
  if (lock) {
    rows.push({ key: "lock", icon: <Lock />, title: named("board.freezeBtn", inAdvanced.lock), body: msg("board.actionsHelp.lock") });
  }
  if (publish) {
    rows.push({
      key: "publish",
      icon: <Send />,
      title: msg("board.publish"),
      body: msg(publish === "private" ? "board.actionsHelp.publishPrivate" : "board.actionsHelp.publish"),
    });
  }
  if (print) {
    rows.push({ key: "print", icon: <QrCode />, title: named("sheets.print", inAdvanced.print), body: msg("board.actionsHelp.print") });
  }
  if (pin) {
    rows.push({ key: "pin", icon: <Pin />, title: msg("board.actionsHelp.pin.title"), body: msg("board.actionsHelp.pin.body") });
  }
  if (rows.length === 0) return null;
  const href = helpUrl("scheduling/board");

  return (
    <span ref={rootRef} className="relative inline-flex">
      <button
        type="button"
        data-testid="schedule-actions-help"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={msg("board.actionsHelp.toggle")}
        title={msg("board.actionsHelp.toggle")}
        onClick={() => setOpen((v) => !v)}
        // The toolbar's button height (`board/toolbar-button.ts`): 44px below lg, 36px from lg.
        className={`grid h-11 w-11 place-items-center rounded-lg transition hover:bg-purple-50 hover:text-purple-700 lg:h-9 lg:w-9 ${
          open ? "bg-purple-100 text-purple-700" : "text-slate-500"
        }`}
      >
        <CircleQuestionMark aria-hidden className="h-[18px] w-[18px]" strokeWidth={2} />
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="note"
          data-testid="schedule-actions-help-panel"
          className="absolute right-0 top-full z-30 mt-1 flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-3 rounded-xl border border-purple-100 bg-white p-3.5 text-left text-xs normal-case shadow-lg"
        >
          {rows.map((r) => (
            <div key={r.key} data-testid={`schedule-actions-help-${r.key}`} className="flex gap-2.5">
              <span aria-hidden className="mt-px shrink-0 text-purple-600 [&>svg]:h-4 [&>svg]:w-4">
                {r.icon}
              </span>
              <p className="min-w-0 leading-relaxed text-slate-600">
                <span className="block font-semibold text-slate-900">{r.title}</span>
                {r.body}
              </p>
            </div>
          ))}
          {href && (
            <Link href={href} className="text-xs font-medium text-purple-600 hover:underline">
              {msg("tips.learnMore")} →
            </Link>
          )}
        </div>
      )}
    </span>
  );
}
