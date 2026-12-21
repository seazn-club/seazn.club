// Task 13 of the schedule and standings batch: the division schedule page shows Board, Times and Courts, then "More" holding
// Health, Constraints, Officials and History. Every `?tab=` address that worked before still opens the same view, and while a
// tab inside More is open, More says so.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MORE_TABS, PRIMARY_TABS, ScheduleTabs, parseScheduleTab } from "@/components/v2/board/schedule-tabs";

// The seven views the page has always had, written out here rather than read back from the module under test.
const EXISTING_TABS = ["board", "health", "settings", "courts", "constraints", "officials", "history"];

const LABELS = {
  board: "Board",
  settings: "Times",
  courts: "Courts",
  health: "Health",
  constraints: "Constraints",
  officials: "Officials",
  history: "History",
  more: "More",
  navAria: "Schedule sections",
};
const BASE = "/o/riverside/c/summer-league/d/under-11s/schedule";

const nav = (active: Parameters<typeof ScheduleTabs>[0]["active"]) =>
  renderToStaticMarkup(<ScheduleTabs active={active} baseHref={BASE} labels={LABELS} />);

/** The opening tag of the element with this test id. */
const tagOf = (html: string, testId: string): string => {
  const tag = html.match(new RegExp(`<[a-z]+[^>]*data-testid="${testId}"[^>]*>`))?.[0];
  if (!tag) throw new Error(`no element with data-testid="${testId}" in the tab strip`);
  return tag;
};

describe("division schedule tabs", () => {
  it("shows three tabs and a More menu that together hold the same seven views, and every old ?tab= address still lands", () => {
    expect(PRIMARY_TABS).toHaveLength(3);
    expect(MORE_TABS).toHaveLength(4);
    expect([...PRIMARY_TABS, ...MORE_TABS].sort()).toEqual([...EXISTING_TABS].sort());
    for (const id of EXISTING_TABS) expect(parseScheduleTab(id), `?tab=${id}`).toBe(id);
    expect(parseScheduleTab(undefined)).toBe("board");
    expect(parseScheduleTab("nonsense")).toBe("board");
    // Every view has an address in the strip: the three tabs as links, the four others as items in the menu.
    const html = nav("board");
    for (const id of EXISTING_TABS) expect(html, `${id} has a link`).toContain(`href="${BASE}?tab=${id}"`);
  });

  it("marks More as the current tab while a tab inside it is open, and Board when Board is", () => {
    for (const id of MORE_TABS) {
      const html = nav(id);
      expect(tagOf(html, "schedule-more-menu-toggle"), `More while ${id} is open`).toContain('aria-current="page"');
      expect(tagOf(html, `schedule-more-item-${id}`), `${id} in the menu`).toContain('aria-current="page"');
    }
    const onBoard = nav("board");
    expect(tagOf(onBoard, "schedule-tab-board")).toContain('aria-current="page"');
    expect(tagOf(onBoard, "schedule-more-menu-toggle")).not.toContain("aria-current");
  });

  it("makes the More button wear the name of the tab inside it that is open, and say More otherwise", () => {
    const wording = (html: string) =>
      html.match(/<button[^>]*data-testid="schedule-more-menu-toggle"[^>]*>(.*?)<\/button>/)?.[1]?.replace(/<[^>]+>/g, "").trim();
    for (const id of MORE_TABS) expect(wording(nav(id)), `More while ${id} is open`).toBe(LABELS[id]);
    expect(wording(nav("board"))).toBe(LABELS.more);
    expect(wording(nav("settings"))).toBe(LABELS.more);
  });
});
