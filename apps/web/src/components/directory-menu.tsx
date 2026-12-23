"use client";

// The Directory in the top bar. Its button opens the way to the landing page and to each section. How much a section holds is asked for
// when the menu opens, so no page pays for it, and the links do not wait for it.
import { useState } from "react";
import { createPortal } from "react-dom";
import { Users } from "lucide-react";
import Link from "@/components/ui/console-link";
import { GANTRY_GRIP, GANTRY_ITEM, GANTRY_PANEL, GANTRY_SCRIM, gantryPanelStyle, useGantryMenu } from "@/components/use-gantry-menu";
import { apiV1 } from "@/lib/client-v1";
import type { Locale } from "@/lib/i18n-constants";
import { interpolate } from "@/lib/i18n-runtime";
import { DIRECTORY_SECTIONS, routes, type DirectorySection } from "@/lib/routes";
import type { DirectorySummary } from "@/server/usecases/directory-summary";

/** Localized copy, resolved by the server parent (Nav), as for its other menus. */
export interface DirectoryMenuLabels {
  /** The button's name, and the menu's. */
  name: string;
  /** The landing page. */
  home: string;
  /** "{count} to check". */
  toCheck: string;
  sections: Record<DirectorySection, string>;
}

/** What each section holds, and how much of it waits for an editor. */
const SHOWN: Record<DirectorySection, (summary: DirectorySummary) => { counts: number[]; toCheck: number }> = {
  players: ({ players, attention }) => ({ counts: [players], toCheck: attention.duplicates }),
  // In the order its name says them.
  clubs: ({ clubs, teams }) => ({ counts: [clubs, teams], toCheck: 0 }),
  officials: ({ officials, attention }) => ({ counts: [officials], toCheck: attention.invitesPending }),
  venues: ({ venues, attention }) => ({ counts: [venues], toCheck: attention.courtsWithoutHours }),
};

export function DirectoryMenu({
  org,
  canEdit,
  locale,
  labels,
  className,
  labelClassName,
}: {
  org: { id: string; slug: string };
  canEdit: boolean;
  locale: Locale;
  labels: DirectoryMenuLabels;
  /** The look of the bar's links, which this button sits among. */
  className: string;
  labelClassName: string;
}) {
  const { open, position, menuId, rootRef, triggerRef, panelRef, scrimRef, toggle, close, onPanelKeyDown } = useGantryMenu();
  const [summary, setSummary] = useState<DirectorySummary | null>(null);

  const onToggle = () => {
    // Without an answer the last numbers stay, or there are none: the links are what the menu is for.
    if (!open) apiV1<DirectorySummary>(`/api/v1/orgs/${org.id}/directory/summary`).then(setSummary, () => {});
    toggle();
  };

  return (
    <div ref={rootRef} className="flex">
      <button
        ref={triggerRef}
        type="button"
        data-testid="nav-directory"
        aria-label={labels.name}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={onToggle}
        className={className}
      >
        <Users className="h-4 w-4" strokeWidth={1.75} />
        <span className={labelClassName}>{labels.name}</span>
      </button>
      {open &&
        createPortal(
          <>
            <div ref={scrimRef} aria-hidden="true" onClick={() => close()} className={GANTRY_SCRIM} />
            <div
              ref={panelRef}
              id={menuId}
              role="menu"
              aria-label={labels.name}
              data-testid="directory-menu"
              style={gantryPanelStyle(position)}
              onKeyDown={onPanelKeyDown}
              className={GANTRY_PANEL}
            >
              <div aria-hidden="true" className={GANTRY_GRIP} />
              <div role="group" className="p-1.5">
                <Link href={routes.orgDirectory(org.slug)} role="menuitem" data-testid="directory-menu-home" onClick={() => close()} className={`${GANTRY_ITEM} font-semibold text-cream`}>
                  {labels.home}
                </Link>
              </div>
              <div role="group" className="border-t border-cream/10 p-1.5">
                {DIRECTORY_SECTIONS.map((section) => {
                  const shown = summary && SHOWN[section](summary);
                  return (
                    <Link
                      key={section}
                      href={routes.orgDirectory(org.slug, section)}
                      role="menuitem"
                      data-testid={`directory-menu-${section}`}
                      onClick={() => close()}
                      className={GANTRY_ITEM}
                    >
                      <span className="min-w-0 flex-1">{labels.sections[section]}</span>{" "}
                      {canEdit && shown && shown.toCheck > 0 && (
                        <span className="shrink-0 text-xs text-lime-300">{interpolate(labels.toCheck, { count: shown.toCheck.toLocaleString(locale) })}</span>
                      )}{" "}
                      {shown && <span className="shrink-0 tabular-nums text-cream/70">{shown.counts.map((n) => n.toLocaleString(locale)).join(" · ")}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
