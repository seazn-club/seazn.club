"use client";

// The Directory in the top bar. Its button opens the way to the landing page and to each section. How much a section holds is asked for
// when the menu opens, so no page pays for it, and the links do not wait for it.
import { useState } from "react";
import { createPortal } from "react-dom";
import { Users } from "lucide-react";
import Link from "@/components/ui/console-link";
import { GANTRY_GRIP, GANTRY_ITEM, GANTRY_PANEL, GANTRY_SCRIM, gantryPanelStyle, useGantryMenu } from "@/components/use-gantry-menu";
import { apiV1 } from "@/lib/client-v1";
import { WAITING } from "@/lib/directory-attention";
import type { Locale } from "@/lib/i18n-constants";
import { interpolate } from "@/lib/i18n-runtime";
import { DIRECTORY_SECTIONS, routes, type DirectorySection } from "@/lib/routes";
import type { DirectoryAttention, DirectoryCounts, DirectorySummary } from "@/server/usecases/directory-summary";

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

/** What each section holds, in the order its name says it. */
const HELD: Record<DirectorySection, (keyof DirectoryCounts)[]> = { players: ["players"], clubs: ["clubs", "teams"], officials: ["officials"], venues: ["venues"] };
const KINDS = Object.keys(WAITING) as (keyof DirectoryAttention)[];

export function DirectoryMenu({
  org,
  locale,
  labels,
  className,
  labelClassName,
}: {
  org: { id: string; slug: string };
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
        title={labels.name}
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
                  // Only an editor's answer says what waits.
                  const waits = KINDS.find((kind) => WAITING[kind].section === section && (summary?.attention?.[kind] ?? 0) > 0);
                  const toCheck = waits && interpolate(labels.toCheck, { count: summary!.attention![waits].toLocaleString(locale) });
                  return (
                    <div key={section} className="flex">
                      <Link
                        href={routes.orgDirectory(org.slug, section)}
                        role="menuitem"
                        data-testid={`directory-menu-${section}`}
                        onClick={() => close()}
                        className={GANTRY_ITEM}
                      >
                        <span className="min-w-0">{labels.sections[section]}</span>{" "}
                        {summary && (
                          <span className="shrink-0 tabular-nums text-cream/70">{HELD[section].map((held) => summary[held].toLocaleString(locale)).join(" · ")}</span>
                        )}
                      </Link>
                      {waits && (
                        <Link
                          href={WAITING[waits].href(org.slug)}
                          role="menuitem"
                          data-testid={`directory-menu-${section}-check`}
                          aria-label={`${labels.sections[section]}: ${toCheck}`}
                          onClick={() => close()}
                          className="flex min-h-12 shrink-0 items-center rounded-lg px-2.5 text-xs text-lime-300 underline underline-offset-4 transition-colors hover:bg-cream/10 md:min-h-10"
                        >
                          {toCheck}
                        </Link>
                      )}
                    </div>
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
