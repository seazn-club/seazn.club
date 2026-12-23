// A venue's hours: one week for the courts that share it, and the courts with a week of their own. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/client-v1")>()), apiV1: vi.fn() }));

import { ActionMenu, type ActionMenuItem } from "@/components/ui/action-menu";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { apiV1 } from "@/lib/client-v1";
import type { Court } from "@/lib/venue-list";
import type { CourtHoursRange } from "@/server/usecases/venues";
import { HoursTab } from "../hours-tab";
import { TimeChips } from "../time-chips";
import { WeekEditor } from "../week-editor";

const URL = "/api/v1/orgs/org-1/venues/v-1/hours";
const week = (open_min: number, close_min: number, days = [1, 2, 3, 4, 5]): CourtHoursRange[] => days.map((weekday) => ({ weekday, open_min, close_min }));
const HALL = week(540, 1320);
const SCHOOL = week(720, 840);
const court = (n: number, hours: CourtHoursRange[], over: Partial<Court> = {}): Court => ({
  id: `c-${n}`, venue_id: "v-1", name: `Court ${n}`, sort: n, tags: [], archived_at: null, created_at: `2026-01-0${n}T00:00:00Z`, hours, exceptions: [], ...over,
});
const COURTS = [court(1, HALL), court(2, HALL), court(3, SCHOOL), court(4, []), court(5, HALL, { archived_at: "2026-02-01T00:00:00Z" })];
const props = (courts = COURTS, canEdit = true) => ({ venueId: "v-1", courts, orgId: "org-1", canEdit });

const drive = (courts = COURTS, opened?: string) => {
  const tab = renderIsland<Parameters<typeof HoursTab>[0]>(HoursTab, { ...props(courts), opened });
  const editors = () => tab.tree().filter((e) => e.type === WeekEditor).map((e) => propsOf(e) as unknown as Parameters<typeof WeekEditor>[0]);
  const press = (label: string) => (propsOf(tab.tree().find((e) => propsOf(e)["aria-label"] === label)!).onClick as () => unknown)();
  return { tab, editors, press };
};
const sent = () => vi.mocked(apiV1).mock.calls.map(([url, init]) => [init?.method, url, init?.json]);

beforeEach(() => {
  vi.mocked(apiV1).mockReset().mockResolvedValue({ courts: [], strandedFixtureCount: 0, newlyStrandedFixtureCount: 0 });
});

describe("the shared week", () => {
  it("is saved to the courts that follow it, and to no other", async () => {
    const { editors } = drive();
    expect(editors()).toHaveLength(1);
    expect(editors()[0]!.hours).toEqual(HALL);
    await editors()[0]!.onSave(week(480, 1320));
    expect(sent()).toEqual([["PUT", URL, { court_ids: ["c-1", "c-2"], hours: week(480, 1320) }]]);
  });

  const NOT_SAVED = "No court has the week you were changing any more, so your changes were not saved.";
  const MORNING = { open_min: 480, close_min: 1320 };
  const CHANGED = [{ weekday: 1, ...MORNING }, ...HALL.slice(1)];
  /** The tab with its real shared editor, in which Monday is changed as a person does it. */
  const changing = (courts: Court[]) => {
    const driven = drive(courts);
    const { tab, editors } = driven;
    const editor = renderIsland(WeekEditor, editors()[0]!);
    const monday = () => propsOf(editor.tree().find((e) => e.type === TimeChips)!) as unknown as Parameters<typeof TimeChips>[0];
    return {
      ...driven,
      change: () => monday().onChange([MORNING]),
      monday: () => monday().ranges,
      /** What the page brings, given to both. */
      brings: (...weeks: CourtHoursRange[][]) => {
        tab.rerender(props(weeks.map((hours, n) => court(n + 1, hours))));
        editor.rerender(editors()[0]!);
      },
      save: async () => {
        const button = propsOf(editor.tree().find((e) => propsOf(e)["data-testid"] === "week-save")!);
        expect(button.disabled).toBe(false);
        (button.onClick as () => void)();
        await new Promise((done) => setTimeout(done, 0));
      },
      /** An editor holds what was changed for as long as it is the same one. */
      which: () => tab.tree().find((e) => e.type === WeekEditor)!.key,
      says: () => tab.text().replace(/\s+/g, " "),
    };
  };

  it("its changes go to the court that still has the week they began with, and not to the one given hours of its own meanwhile", async () => {
    const { change, monday, brings, save, which, says, press, editors } = changing([court(1, HALL), court(2, HALL)]);
    const first = which();
    change();
    void press("Court 1: set its own hours");
    await editors()[1]!.onSave(SCHOOL);
    // Two courts, two weeks: the older court's is now the one read as shared.
    brings(SCHOOL, HALL);
    expect([which(), monday()]).toEqual([first, [MORNING]]);
    expect(says()).toContain("Court 2 uses these hours.");
    expect(says()).toMatch(/Court 1 (?!Uses the shared week)/);
    await save();
    expect(sent()).toEqual([
      ["PUT", URL, { court_ids: ["c-1"], hours: SCHOOL }],
      ["PUT", URL, { court_ids: ["c-2"], hours: CHANGED }],
    ]);
    brings(SCHOOL, HALL);
    expect(which(), "a page asked for before the save does not have it yet").toBe(first);
    brings(SCHOOL, CHANGED);
    const second = which();
    expect(second, "saved, so it starts afresh").not.toBe(first);
    expect(says()).not.toContain(NOT_SAVED);
    brings(SCHOOL, SCHOOL);
    expect(which()).toBe(second);
  });

  it("a refused save keeps the changes and the courts they are for", async () => {
    const { change, brings, save, which } = changing([court(1, HALL), court(2, HALL), court(3, SCHOOL)]);
    const first = which();
    change();
    brings(HALL, SCHOOL, SCHOOL);
    vi.mocked(apiV1).mockRejectedValueOnce(new Error("offline"));
    await save();
    brings(HALL, SCHOOL, SCHOOL);
    expect(which()).toBe(first);
    await save();
    expect(sent()).toEqual(Array(2).fill(["PUT", URL, { court_ids: ["c-1"], hours: CHANGED }]));
  });

  it("its changes are dropped, and that is said, once no court has the week they began with", async () => {
    const { change, brings, which, says, editors } = changing([court(1, HALL), court(2, HALL)]);
    const first = which();
    brings(SCHOOL, SCHOOL);
    expect([which(), says().includes(NOT_SAVED)], "nothing was changed yet").toEqual([first, false]);
    change();
    brings(HALL, HALL);
    expect(which()).not.toBe(first);
    expect(says()).toContain(NOT_SAVED);
    expect(editors()[0]!.hours).toEqual(HALL);
    editors()[0]!.onChange!();
    expect(says()).not.toContain(NOT_SAVED);
  });

  it("with no hours anywhere at first, its changes are for the courts that still have none", async () => {
    const { change, brings, save, says } = changing([court(1, []), court(2, [])]);
    change();
    brings(HALL, []);
    expect(says()).toContain("Court 2: no hours set");
    await save();
    expect(sent()).toEqual([["PUT", URL, { court_ids: ["c-2"], hours: [{ weekday: 1, ...MORNING }] }]]);
  });

  it("goes to every court of a venue where none has hours yet", async () => {
    const { tab, editors } = drive([court(1, []), court(2, [])]);
    expect(tab.text()).toContain("No court has hours yet, so each one is open all day.");
    await editors()[0]!.onSave(HALL);
    expect(sent()).toEqual([["PUT", URL, { court_ids: ["c-1", "c-2"], hours: HALL }]]);
  });

  it("after a save, says how many matches now fall outside the hours", async () => {
    vi.mocked(apiV1).mockResolvedValue({ courts: [], strandedFixtureCount: 3, newlyStrandedFixtureCount: 1 });
    const { tab, editors } = drive();
    await editors()[0]!.onSave(HALL);
    const said = renderToStaticMarkup(<>{tab.tree()[0]}</>);
    expect(said).toContain("1 match on the courts you saved now falls outside the hours.");
    expect(said).toContain("In all, 3 matches on the courts you saved are outside the hours.");
  });
});

describe("court by court", () => {
  const rows = (html: string) => html.split(/(?=<li[^>]*data-testid="court-hours")/).slice(1).map((li) => li.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
  it("says which courts share the week, and what the others have", () => {
    const listed = rows(renderToStaticMarkup(<HoursTab {...props()} />));
    expect(listed).toHaveLength(4);
    expect(listed[0]).toContain("Court 1 Uses the shared week");
    expect(listed[2]).toContain("Court 3 Mon–Fri 12:00–14:00");
    expect(listed[3]).toContain("Court 4 No hours set. Open all day.");
  });

  it("an exception goes back to the shared week in one press", async () => {
    const { press } = drive();
    await press("Court 3: use the shared week");
    expect(sent()).toEqual([["PUT", URL, { court_ids: ["c-3"], hours: HALL }]]);
  });

  it("a court gets hours of its own, starting from the ones it has now", async () => {
    const { editors, press } = drive();
    void press("Court 2: set its own hours");
    expect(editors()).toHaveLength(2);
    expect(editors()[1]!.hours).toEqual(HALL);
    await editors()[1]!.onSave(SCHOOL);
    expect(sent()).toEqual([["PUT", URL, { court_ids: ["c-2"], hours: SCHOOL }]]);
    expect(editors(), "the court's editor closes").toHaveLength(1);
  });

  it("opens on the court the address names, and on none for one that is not here", () => {
    expect(drive(COURTS, "c-3").editors()[1]!.hours).toEqual(SCHOOL);
    expect(drive(COURTS, "c-9").editors()).toHaveLength(1);
  });

  it("brings the court the address names into view, and can be left where scrollIntoView answers with a promise", () => {
    const scrollIntoView = vi.fn(() => Promise.resolve());
    const Placed = (p: Parameters<typeof HoursTab>[0]) => {
      const page = HoursTab(p);
      // As React does before it runs effects: the row's element goes into the ref.
      for (const e of walk(page)) if (propsOf(e).ref) (propsOf(e).ref as { current: unknown }).current = { scrollIntoView };
      return page;
    };
    const tab = renderIsland(Placed, { ...props(), opened: "c-3" });
    expect(scrollIntoView.mock.calls).toEqual([[{ block: "center" }]]);
    expect(tab.unmount, "React calls what the effect returned").not.toThrow();
  });

  it("a court's open editor stays open while the shared week, or another court, is saved", async () => {
    const { editors, press } = drive(COURTS, "c-4");
    await editors()[0]!.onSave(week(480, 1320));
    expect(editors()).toHaveLength(2);
    await press("Court 3: use the shared week");
    expect(editors()).toHaveLength(2);
    expect(sent().map(([, , json]) => (json as { court_ids: string[] }).court_ids)).toEqual([["c-1", "c-2"], ["c-3"]]);
  });

  it("a viewer reads the weeks and is offered nothing to change", () => {
    const html = renderToStaticMarkup(<HoursTab {...props(COURTS, false)} />);
    expect(html).not.toContain("<button");
    expect(html.replace(/<[^>]*>/g, " ")).toContain("Mon–Fri 09:00–22:00");
  });
});

describe("WeekEditor", () => {
  const edit = (hours = HALL) => {
    const onSave = vi.fn(async () => {});
    const editor = renderIsland(WeekEditor, { hours, busy: false, onSave });
    const chips = () => editor.tree().filter((e) => e.type === TimeChips).map((e) => propsOf(e) as unknown as Parameters<typeof TimeChips>[0]);
    const save = () => propsOf(editor.tree().find((e) => propsOf(e)["data-testid"] === "week-save")!);
    const menus = () => editor.tree().filter((e) => e.type === ActionMenu).map((e) => propsOf(e).items as ActionMenuItem[]);
    return { editor, onSave, chips, save, menus };
  };

  it("runs Monday to Sunday, and copies a day to the weekdays or the whole week", () => {
    const { chips, menus, save, onSave } = edit(week(540, 720, [6]));
    expect(chips().map((c) => c.of)).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
    expect(save().disabled, "nothing to save yet").toBe(true);
    void menus()[5]!.find((i) => i.id === "weekdays")!.onSelect();
    (save().onClick as () => void)();
    expect(onSave).toHaveBeenLastCalledWith(week(540, 720, [1, 2, 3, 4, 5, 6]));
    void menus()[5]!.find((i) => i.id === "all")!.onSelect();
    (save().onClick as () => void)();
    expect(onSave).toHaveBeenLastCalledWith(week(540, 720, [0, 1, 2, 3, 4, 5, 6]));
  });

  it("keeps what was changed when the court's saved week changes under it, and otherwise shows the new week", () => {
    const { editor, chips, onSave } = edit(HALL);
    editor.rerender({ hours: SCHOOL, busy: false, onSave });
    expect(chips()[0]!.ranges, "nothing changed here yet").toEqual([{ open_min: 720, close_min: 840 }]);
    chips()[0]!.onChange([{ open_min: 600, close_min: 660 }]);
    editor.rerender({ hours: HALL, busy: false, onSave });
    expect(chips()[0]!.ranges).toEqual([{ open_min: 600, close_min: 660 }]);
  });

  it("takes several times in a day, and will not save times that overlap", () => {
    const { editor, chips, save } = edit();
    chips()[0]!.onChange([{ open_min: 540, close_min: 720 }, { open_min: 700, close_min: 900 }]);
    expect(editor.text()).toContain("These times overlap.");
    expect(save().disabled).toBe(true);
    chips()[0]!.onChange([{ open_min: 540, close_min: 720 }, { open_min: 840, close_min: 900 }]);
    expect(save().disabled).toBe(false);
  });

  it("says that a week with no times at all means open all day", () => {
    const { editor, chips } = edit(week(540, 720, [1]));
    chips()[0]!.onChange([]);
    expect(editor.text()).toContain("With no times on any day, these courts are open all day, every day.");
  });
});
