"use client";
// Match Day's "Court tools" (owner rulings 2026-12-22, court card Option A): the side jobs of a court in ONE menu by its heading,
// so the card itself keeps one filled button. "Stream this court" (pair a phone to film the court, court-stream-sheet.tsx) and
// "Scoring QR" (the match's scorer QR, the console's own Remote scoring panel in a sheet), and while a match is only
// called, "Open pad" without starting it. Once a match is in play the pad is the card's own button, so the menu does not repeat it.
//
// From md the menu hangs from its trigger as a dropdown; below md it is a sheet from the bottom of the screen, one DOM for both.
// The house menu's manners (desk-open-menu.tsx): `aria-haspopup="menu"`, the panel `hidden` rather than unmounted, Escape and a
// press outside close it, Escape hands focus back to the trigger.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import Link from "@/components/ui/console-link";
import { Modal } from "@/components/modal";
import { DeviceLinkPanel } from "@/components/v2/device-link-panel";
import { t } from "@/lib/i18n-runtime";
import type { MatchDayFixture } from "@/lib/match-day/types";
import { matchLabel } from "@/lib/match-day/view";
import type { MatchDayCtx } from "./court-focus";

export interface CourtToolItem {
  /** The item's test id (`md-cs-link` keeps the old header button's, so a stream test finds it in its new place). */
  testId: string;
  label: string;
  /** One line under the label: what the item does. */
  hint: string;
  /** A same-page action (it opens a sheet); or `href`, a page. */
  onSelect?: () => void;
  href?: string;
  /** The item opens a dialog (a sheet), said to assistive tech. */
  dialog?: boolean;
  /** A mark after the label (the desk's "No scorer" on Scoring QR). */
  mark?: ReactNode;
}

export function CourtTools({ ctx, items }: { ctx: MatchDayCtx; items: CourtToolItem[] }) {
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
  if (items.length === 0) return null;
  const label = t(ctx.dict, "matchDay.tools.label");
  const itemClass =
    "flex min-h-11 w-full min-w-0 flex-col items-start justify-center gap-0.5 px-4 py-2.5 text-left hover:bg-purple-50 focus-visible:bg-purple-50 focus-visible:outline-none";
  const body = (item: CourtToolItem) => (
    <>
      <span className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 text-sm font-semibold text-slate-900">
        <span className="min-w-0">{item.label}</span>
        {item.mark}
      </span>
      <span className="min-w-0 max-w-full text-xs text-slate-600 [overflow-wrap:anywhere]">{item.hint}</span>
    </>
  );
  return (
    <div ref={rootRef} data-testid="md-court-tools" className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        data-testid="md-court-tools-toggle"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className={`btn btn-ghost min-h-11 gap-1.5 text-sm ${open ? "bg-purple-50 text-purple-700" : ""}`}
      >
        <span>{label}</span>
        <ChevronDown aria-hidden className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} strokeWidth={1.75} />
      </button>
      {/* Below md: the sheet's backdrop. Inside the root, so a press on it is the root's own and closes through here. */}
      {open && <div aria-hidden onClick={() => setOpen(false)} className="fixed inset-0 z-30 bg-slate-950/30 md:hidden" />}
      <div
        id={panelId}
        role="menu"
        aria-label={label}
        hidden={!open}
        className="z-40 overflow-hidden bg-white py-1 shadow-lg max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:rounded-t-2xl max-md:pb-[max(0.5rem,env(safe-area-inset-bottom))] md:absolute md:right-0 md:top-full md:mt-1 md:w-80 md:rounded-xl md:border md:border-purple-100"
      >
        <p aria-hidden className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-slate-500 md:hidden">
          {label}
        </p>
        {items.map((item) =>
          item.href !== undefined ? (
            <Link key={item.testId} role="menuitem" href={item.href} data-testid={item.testId} className={itemClass}>
              {body(item)}
            </Link>
          ) : (
            <button
              key={item.testId}
              type="button"
              role="menuitem"
              data-testid={item.testId}
              aria-haspopup={item.dialog ? "dialog" : undefined}
              onClick={() => {
                setOpen(false);
                // The sheet this opens hands focus back to whatever held it when it opened. The item is about to be hidden with its
                // menu, so it would hand focus to nothing: the trigger holds it instead, and closing the sheet lands on Court tools.
                triggerRef.current?.focus();
                item.onSelect?.();
              }}
              className={itemClass}
            >
              {body(item)}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

/** "Scoring QR": the match's scorer QR in a sheet - the console's own Remote scoring panel, which makes the link (or shows
 *  the live one again: ENSURE never revokes) as it opens. Keyed by the match, so another match never shows this one's link. */
export function ScoringLinkSheet({
  ctx,
  fixture,
  onClose,
  onChanged,
}: {
  ctx: MatchDayCtx;
  fixture: MatchDayFixture;
  onClose: () => void;
  /** A link made here re-reads the board: a live link IS a scorer (the desk, I1), so "No scorer" goes. */
  onChanged: () => void;
}) {
  return (
    <Modal title={t(ctx.dict, "matchDay.tools.scoringLink")} onClose={onClose} closeLabel={t(ctx.dict, "matchDay.code.close")}>
      <section data-testid="md-scorer" aria-label={matchLabel(ctx.dict, fixture)} className="min-w-0">
        <p className="mb-3 text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{matchLabel(ctx.dict, fixture)}</p>
        <DeviceLinkPanel
          key={fixture.id}
          fixtureId={fixture.id}
          sportKey={fixture.sport_key}
          stageKind={fixture.stage_kind}
          embedded
          compact
          autoShow
          onChanged={onChanged}
          viewerPlan={ctx.viewerPlan}
        />
      </section>
    </Modal>
  );
}
