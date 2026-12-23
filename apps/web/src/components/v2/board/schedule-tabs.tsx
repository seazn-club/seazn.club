// What the division's schedule shows under the division's own tab strip: a switch of Board, Times and Courts, then "More" holding
// Health, Constraints, Officials and History (#96, owner, 2026-12-15). "Times" is the schedule's own settings (hours, match length,
// start and end), and it is the word every sentence in the product uses for them. Seven tabs on a phone was a strip you had to hunt
// along; the three an organiser reaches for on the day stay in view, and the four they visit now and then fold into one menu.
// While one of those four is open, the More button wears its name: the switch says where you are.
//
// Every `?tab=` address that worked before still opens the same view (`parseScheduleTab` reads all seven). The page decides what
// is on screen; this only draws the switch and says which view the page is on. The header and the division's tab strip above it are
// `components/v2/division-chrome.tsx`, drawn by the page, not here.
//
// THE MENU IS THE HOUSE'S OWN, `DeskOpenMenu` (the competition page's "Open" menu). It sits OUTSIDE the scrolling part on purpose: a
// drop-down inside an `overflow-x: auto` box is clipped to it, which at 320 would cut the panel to a sliver. The three tabs scroll if
// they ever do not fit (`ScrollActiveTabIntoView` brings the current one into view); More stays in sight beside them.
//
// No tab here has ever carried a count, a warning mark or a plan lock, so there is nothing to carry into More: the labels are plain
// words. If one is ever added to a tab in the menu, More has to show it too (it would otherwise hide it).
import Link from "@/components/ui/console-link";
import { ScrollActiveTabIntoView } from "@/components/ui/scroll-active-tab-into-view";
import { DeskOpenMenu, type DeskOpenItem } from "@/components/v2/desk/desk-open-menu";

/** The tabs that stay in the strip. */
export const PRIMARY_TABS = ["board", "settings", "courts"] as const;
/** The tabs inside More. */
export const MORE_TABS = ["health", "constraints", "officials", "history"] as const;
export const SCHEDULE_TABS = [...PRIMARY_TABS, ...MORE_TABS] as const;
export type ScheduleTab = (typeof SCHEDULE_TABS)[number];

/** `?tab=` as the page reads it: any of the seven, or the board for anything else (including no tab at all). */
export function parseScheduleTab(raw: string | undefined): ScheduleTab {
  return (SCHEDULE_TABS as readonly string[]).includes(raw ?? "") ? (raw as ScheduleTab) : "board";
}

export type ScheduleTabLabels = Record<ScheduleTab, string> & {
  /** The menu's name. */
  more: string;
  /** The strip's accessible name. */
  navAria: string;
};

// A switch, not a second tab strip: it sits under the strip of the division's own tabs and must not read as one.
const TAB_BASE = "inline-flex min-h-11 items-center rounded-lg px-3 text-sm max-md:px-2 font-medium transition";
const tabLook = (current: boolean) =>
  current ? "bg-purple-100 font-semibold text-purple-800" : "text-slate-600 hover:text-purple-700";

export function ScheduleTabs({
  active,
  baseHref,
  labels,
  inRow = false,
}: {
  active: ScheduleTab;
  /** The schedule page's own path; each tab is `?tab=<id>` on it. */
  baseHref: string;
  labels: ScheduleTabLabels;
  /** On the Board the switch is the first item of the board's toolbar row (owner, 2026-12-22): the row spaces it, so it carries no
   *  margin of its own. */
  inRow?: boolean;
}) {
  const hrefOf = (id: ScheduleTab) => `${baseHref}?tab=${id}`;
  const moreActive = (MORE_TABS as readonly string[]).includes(active);
  const items: DeskOpenItem[] = MORE_TABS.map((id) => ({
    id,
    label: labels[id],
    href: hrefOf(id),
    newTab: false,
    current: id === active,
  }));
  return (
    <nav
      aria-label={labels.navAria}
      className={`${inRow ? "" : "mb-6 "}flex w-fit max-w-full items-stretch gap-1 rounded-xl border border-purple-200 bg-white p-1`}
    >
      <ScrollActiveTabIntoView className="scroll-x flex min-w-0 gap-1 whitespace-nowrap max-md:gap-0">
        {PRIMARY_TABS.map((id) => (
          <Link
            key={id}
            href={hrefOf(id)}
            data-testid={`schedule-tab-${id}`}
            aria-current={active === id ? "page" : undefined}
            className={`${TAB_BASE} ${tabLook(active === id)}`}
          >
            {labels[id]}
          </Link>
        ))}
      </ScrollActiveTabIntoView>
      <DeskOpenMenu
        // The button names the open view while it is one of the four; the menu itself stays "More".
        label={moreActive ? labels[active] : labels.more}
        menuLabel={labels.more}
        items={items}
        testIdPrefix="schedule-more"
        current={moreActive}
        align="end"
        className="shrink-0"
        triggerClassName={`${TAB_BASE} gap-1 aria-expanded:bg-purple-50 ${tabLook(moreActive)}`}
      />
    </nav>
  );
}
