// The Directory's list of venues: what a row says, the search, the archived switch and a row's actions.
// The empty states and the contrast of the text are in directory-empty-states.test.tsx. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const m = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), query: "", confirm: vi.fn(async () => true) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: m.push, refresh: m.refresh }),
  useSearchParams: () => new URLSearchParams(m.query),
}));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => m.confirm }));
vi.mock("@/lib/client-v1", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/client-v1")>()), apiV1: vi.fn() }));

import { ActionMenu, type ActionMenuItem } from "@/components/ui/action-menu";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { apiV1 } from "@/lib/client-v1";
import type { VenueListRow } from "@/lib/venue-list";
import { VenueMenu } from "../venue-page/venue-menu";
import { AddVenueForm, VenueRow, VenuesPanel } from "../venues-panel";

const ORG = "00000000-0000-4000-8000-000000000000";
const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open_min: 540, close_min: 1320 }));
const row = (name: string, over: Partial<VenueListRow> = {}): VenueListRow => ({
  id: `v-${name}`, name, address: null, archived: false, courts: [{ name: "Court 1", archived: false }],
  openToday: [{ open_min: 540, close_min: 1320 }], hours: everyDay, ownHours: 0, noHours: [], closuresThisWeek: 0, ...over,
});
const HALL = row("City Sports Hall", { address: "14 Mill Road", courts: [1, 2, 3].map((n) => ({ name: `Court ${n}`, archived: false })), closuresThisWeek: 2 });
const LEISURE = row("Leisure Centre", { openToday: [], ownHours: 1, noHours: ["Table 5"] });
const OLD = row("Old Town Gym", { archived: true });
const props = (venues: VenueListRow[], canEdit = true) => ({ venues, orgId: ORG, orgSlug: "riverside", canEdit });

const markup = (venues: VenueListRow[], canEdit = true) => renderToStaticMarkup(<VenuesPanel {...props(venues, canEdit)} />);
/** Each row's words, by venue id. */
const rowsIn = (html: string): Record<string, string> =>
  Object.fromEntries(
    html.split(/(?=<li[^>]*data-testid="venue-row")/).slice(1).map((li) => [
      li.match(/data-venue-id="([^"]*)"/)![1]!,
      li.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
    ]),
  );

const drive = (venues: VenueListRow[]) => {
  const island = renderIsland(VenuesPanel, props(venues));
  const find = (id: string) => island.tree().find((e) => propsOf(e)["data-testid"] === id);
  return {
    island,
    find,
    shown: () => island.tree().filter((e) => e.type === VenueRow).map((e) => (propsOf(e).venue as VenueListRow).id),
    search: (value: string) => (propsOf(find("venues-filter")!).onChange as (e: unknown) => void)({ target: { value } }),
    showArchived: () => (propsOf(island.tree().find((e) => e.type === ToggleSwitch)!).onChange as () => void)(),
  };
};
const settled = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.mocked(apiV1).mockReset().mockResolvedValue({ id: "v-new" });
  m.push.mockReset();
  m.refresh.mockReset();
  m.confirm.mockReset().mockResolvedValue(true);
  m.query = "";
  vi.stubGlobal("window", { location: { pathname: "/o/riverside/directory/venues", search: "" }, history: { replaceState: vi.fn() } });
});

describe("a row", () => {
  it("links to the venue and says its courts, today, its hours and what needs a look", () => {
    const html = markup([HALL, LEISURE, OLD]);
    const rows = rowsIn(html);
    expect(Object.keys(rows), "the archived one is behind the switch").toEqual([HALL.id, LEISURE.id]);
    expect(html).toContain(`href="/o/riverside/directory/venues/${HALL.id}"`);
    for (const words of ["City Sports Hall", "14 Mill Road", "3 courts", "Open today 09:00–22:00", "Every day 09:00–22:00", "2 closures this week"]) {
      expect(rows[HALL.id]).toContain(words);
    }
    for (const words of ["1 court ", "Closed today", "1 court has its own hours", "Table 5: no hours set"]) expect(rows[LEISURE.id]).toContain(words);
  });

  it("a court with no hours is open all day, and a venue with no courts says only that", () => {
    const rows = rowsIn(markup([row("Unset", { hours: [], openToday: [{ open_min: 0, close_min: 1440 }] }), row("Bare", { courts: [], hours: [], openToday: [] })]));
    expect(rows["v-Unset"]).toContain("Open all day today");
    expect(rows["v-Unset"]).toContain("No hours set. Open all day.");
    expect(rows["v-Bare"]).toContain("No courts yet");
    expect(rows["v-Bare"]).not.toMatch(/Closed today|No hours set/);
  });

  it("gives a viewer the list without its actions", () => {
    const html = markup([HALL, OLD], false);
    expect(Object.keys(rowsIn(html))).toEqual([HALL.id]);
    expect(html).not.toMatch(/aria-haspopup="menu"|Add venue/);
  });
});

describe("the search and the archived switch", () => {
  it("start from the address and are written back to it", () => {
    m.query = "q=hall&archived=1";
    const list = drive([HALL, LEISURE, OLD]);
    expect(list.shown()).toEqual([HALL.id]);
    list.search("");
    expect(list.shown()).toEqual([HALL.id, LEISURE.id, OLD.id]);
    list.showArchived();
    expect(list.shown()).toEqual([HALL.id, LEISURE.id]);
    expect(vi.mocked(window.history.replaceState).mock.lastCall![2]).toBe("/o/riverside/directory/venues");
    list.search("leis");
    expect(vi.mocked(window.history.replaceState).mock.lastCall![2]).toBe("/o/riverside/directory/venues?q=leis");
  });

  it("a search with no hit says so with the words in it, and Clear brings the list back", () => {
    const list = drive([HALL]);
    list.search("zzz");
    expect(list.shown()).toEqual([]);
    expect(list.island.text()).toContain("No venues or courts match 'zzz'");
    (propsOf(list.find("venues-filter-clear")!).onClick as () => void)();
    expect(list.shown()).toEqual([HALL.id]);
  });

  it("the switch is a role=switch button, there only when something is archived", () => {
    expect(markup([HALL])).not.toContain('role="switch"');
    const button = markup([HALL, OLD]).match(/<button[^>]*role="switch"[^>]*>[\s\S]*?<\/button>/)![0];
    expect(button).toContain('type="button"');
    expect(button).toContain('aria-checked="false"');
    expect(button).toContain("min-h-11");
    expect(button.replace(/<[^>]*>/g, "")).toBe("Show archived");
  });
});

describe("actions", () => {
  const venueMenu = (over: Partial<Parameters<typeof VenueMenu>[0]> = {}) => {
    const run = vi.fn((write: () => Promise<unknown>) => write().then(() => true));
    const menu = renderIsland(VenueMenu, { venue: HALL, orgId: ORG, busy: false, run, ...over });
    const items = () => propsOf(menu.tree().find((e) => e.type === ActionMenu)!).items as ActionMenuItem[];
    return { items, restore: () => menu.tree().find((e) => propsOf(e)["data-testid"] === "venue-restore") };
  };

  it("Archive and Delete ask first, then send one request each", async () => {
    const onDeleted = vi.fn();
    const { items, restore } = venueMenu({ onDeleted });
    expect(items().map((i) => i.id)).toEqual(["archive", "delete"]);
    expect(restore()).toBeUndefined();
    for (const [id, method, url] of [["archive", "POST", `${HALL.id}/archive`], ["delete", "DELETE", HALL.id]] as const) {
      const item = items().find((i) => i.id === id)!;
      m.confirm.mockResolvedValueOnce(false);
      await item.onSelect();
      expect(apiV1, `${id} declined`).not.toHaveBeenCalled();
      expect(onDeleted).not.toHaveBeenCalled();
      await item.onSelect();
      expect(vi.mocked(apiV1).mock.calls, id).toEqual([[`/api/v1/orgs/${ORG}/venues/${url}`, { method }]]);
      expect(m.confirm, `${id}: buttons for a finger`).toHaveBeenLastCalledWith(expect.objectContaining({ size: "touch" }));
      vi.mocked(apiV1).mockClear();
    }
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it("an archived venue offers Restore, and only Delete in its menu", () => {
    const { items, restore } = venueMenu({ venue: OLD });
    expect(items().map((i) => i.id)).toEqual(["delete"]);
    (propsOf(restore()!).onClick as () => void)();
    expect(vi.mocked(apiV1).mock.calls).toEqual([[`/api/v1/orgs/${ORG}/venues/${OLD.id}/archive`, { method: "DELETE" }]]);
  });

  it("adding a venue opens its page", async () => {
    const list = drive([HALL]);
    const form = () => list.island.tree().find((e) => e.type === AddVenueForm);
    expect(form()).toBeUndefined();
    (propsOf(list.find("venue-add")!).onClick as () => void)();
    (propsOf(form()!).onAdd as (name: string, address: string) => void)("Fresh Hall", "");
    await settled();
    expect(vi.mocked(apiV1).mock.calls).toEqual([[`/api/v1/orgs/${ORG}/venues`, { method: "POST", json: { name: "Fresh Hall", address: null } }]]);
    expect(m.push).toHaveBeenCalledWith("/o/riverside/directory/venues/v-new");
  });

  it("with no venues the form is open from the start", () => {
    expect(markup([])).toContain('data-testid="venue-add-form"');
    expect(markup([], false)).not.toContain('data-testid="venue-add-form"');
  });

  it("and it opens when the last venue is deleted from the list, with nothing to go back to", () => {
    const list = drive([HALL]);
    const form = () => list.island.tree().find((e) => e.type === AddVenueForm);
    expect(form()).toBeUndefined();
    list.island.rerender(props([]));
    expect(propsOf(form()!).onCancel).toBeUndefined();
  });
});
