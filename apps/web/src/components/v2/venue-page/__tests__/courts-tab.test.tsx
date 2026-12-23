// A venue's courts: each row, its menu, the order, and a new court. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const m = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), confirm: vi.fn<(asked: { size?: string }) => Promise<boolean>>(async () => true) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: m.push, refresh: m.refresh }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => m.confirm }));
vi.mock("@/lib/client-v1", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/client-v1")>()), apiV1: vi.fn() }));

import { ActionMenu, type ActionMenuItem } from "@/components/ui/action-menu";
import { TagChipInput } from "@/components/ui/tag-chip-input";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import type { Court } from "@/lib/venue-list";
import { AddCourtForm, CourtRow, CourtsTab, RenameForm } from "../courts-tab";

const ORG = "org-1";
const WEEK = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_min: 540, close_min: 1320 }));
const court = (n: number, over: Partial<Court> = {}): Court => ({
  id: `c-${n}`, venue_id: "v-1", name: `Court ${n}`, sort: 0, tags: [], archived_at: null, created_at: `2026-01-0${n}T00:00:00Z`, hours: WEEK, exceptions: [], ...over,
});
const COURTS = [court(1, { tags: ["indoor"] }), court(2), court(3, { hours: [] }), court(4, { archived_at: "2026-02-01T00:00:00Z" })];
const props = (courts = COURTS, canEdit = true) => ({ venueId: "v-1", courts, orgId: ORG, orgSlug: "riverside", canEdit, tagSuggestions: ["clay"] });

const drive = (courts = COURTS) => {
  const tab = renderIsland(CourtsTab, props(courts));
  const row = (id: string) => tab.tree().find((e) => e.type === CourtRow && (propsOf(e).court as Court).id === id)!;
  return { tab, row };
};
const itemsOf = (courts: Court[], id: string) => {
  const { tab, row } = drive(courts);
  const inner = renderIsland(CourtRow, propsOf(row(id)) as never);
  const items = propsOf(inner.tree().find((e) => e.type === ActionMenu)!).items as ActionMenuItem[];
  return { tab, row, items, pick: (item: string) => items.find((i) => i.id === item)!.onSelect() };
};
const calls = () => vi.mocked(apiV1).mock.calls.map(([url, init]) => [init?.method, url, init?.json]);

beforeEach(() => {
  vi.mocked(apiV1).mockReset().mockResolvedValue({ id: "c-new" });
  m.push.mockReset();
  m.refresh.mockReset();
  m.confirm.mockReset().mockResolvedValue(true);
});

describe("the rows", () => {
  it("say each court's tags and hours, and leave archived ones behind the switch", () => {
    const html = renderToStaticMarkup(<CourtsTab {...props()} />);
    const rows = html.split(/(?=<li[^>]*data-testid="court-row")/).slice(1).map((r) => r.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Court 1 indoor Mon–Fri 09:00–22:00");
    expect(rows[2]).toContain("No hours set. Open all day.");
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/);
  });

  it("a viewer sees them without any action", () => {
    const html = renderToStaticMarkup(<CourtsTab {...props(COURTS, false)} />);
    expect(html.match(/data-testid="court-row"/g)).toHaveLength(3);
    expect(html).not.toMatch(/aria-haspopup="menu"|data-testid="court-add-form"/);
  });
});

describe("a court's menu", () => {
  it("holds everything that can be done to a court", () => {
    expect(itemsOf(COURTS, "c-1").items.map((i) => [i.id, !!i.disabled])).toEqual([
      ["rename", false], ["tags", false], ["hours", false], ["closures", false], ["up", true], ["down", false], ["archive", false], ["delete", false],
    ]);
    expect(itemsOf(COURTS, "c-3").items.find((i) => i.id === "down")!.disabled, "the last active court").toBe(true);
  });

  it("Hours and Close days open those tabs for that court", () => {
    const { pick } = itemsOf(COURTS, "c-2");
    void pick("hours");
    void pick("closures");
    expect(m.push.mock.calls.flat()).toEqual([
      "/o/riverside/directory/venues/v-1/hours?court=c-2",
      "/o/riverside/directory/venues/v-1/closures?court=c-2",
    ]);
  });

  it("Move down numbers every court by its new place", async () => {
    await itemsOf(COURTS, "c-1").pick("down");
    expect(calls()).toEqual([
      ["PATCH", "/api/v1/orgs/org-1/courts/c-1", { sort: 1 }],
      ["PATCH", "/api/v1/orgs/org-1/courts/c-3", { sort: 2 }],
    ]);
  });

  it("Archive and Delete ask first; an archived court offers Restore and Delete", async () => {
    const { pick } = itemsOf(COURTS, "c-2");
    m.confirm.mockResolvedValueOnce(false);
    await pick("archive");
    expect(apiV1).not.toHaveBeenCalled();
    await pick("archive");
    await pick("delete");
    expect(calls()).toEqual([
      ["POST", "/api/v1/orgs/org-1/courts/c-2/archive", undefined],
      ["DELETE", "/api/v1/orgs/org-1/courts/c-2", undefined],
    ]);
    expect(m.confirm.mock.calls.map(([asked]) => asked.size), "buttons for a finger").toEqual(["touch", "touch", "touch"]);

    vi.mocked(apiV1).mockClear();
    const { tab } = drive();
    const base = propsOf(tab.tree().find((e) => e.type === CourtRow)!);
    const archived = renderIsland(CourtRow, { ...base, court: COURTS[3]! } as never);
    expect((propsOf(archived.tree().find((e) => e.type === ActionMenu)!).items as ActionMenuItem[]).map((i) => i.id)).toEqual(["delete"]);
    (propsOf(archived.tree().find((e) => propsOf(e)["data-testid"] === "court-restore")!).onClick as () => void)();
    expect(calls()).toEqual([["DELETE", "/api/v1/orgs/org-1/courts/c-4/archive", undefined]]);
  });

  it("Rename and Edit tags change the court in its row", async () => {
    const { row, pick } = itemsOf(COURTS, "c-1");
    void pick("rename");
    const renaming = renderIsland(CourtRow, propsOf(row("c-1")) as never);
    await (propsOf(renaming.tree().find((e) => e.type === RenameForm)!).onSave as (name: string) => Promise<void>)("Show Court");
    expect(propsOf(row("c-1")).editing, "the form closes").toBeNull();
    void pick("tags");
    const tagging = renderIsland(CourtRow, propsOf(row("c-1")) as never);
    (propsOf(tagging.tree().find((e) => e.type === TagChipInput)!).onChange as (t: string[]) => void)(["indoor", "clay"]);
    expect(calls()).toEqual([
      ["PATCH", "/api/v1/orgs/org-1/courts/c-1", { name: "Show Court" }],
      ["PATCH", "/api/v1/orgs/org-1/courts/c-1", { tags: ["indoor", "clay"] }],
    ]);
  });
});

describe("adding a court", () => {
  const add = (courts: Court[]) => {
    const { tab } = drive(courts);
    return { tab, form: propsOf(tab.tree().find((e) => e.type === AddCourtForm)!) as unknown as Parameters<typeof AddCourtForm>[0] };
  };

  it("offers the shared week, ticked, and gives it to the new court", async () => {
    const { form } = add(COURTS);
    const html = renderToStaticMarkup(<AddCourtForm {...form} />);
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*checked=""/);
    expect(html).toContain("Use the shared week: Mon–Fri 09:00–22:00");
    await form.onAdd("Court 7", true);
    expect(calls()).toEqual([
      ["POST", "/api/v1/orgs/org-1/venues/v-1/courts", { name: "Court 7" }],
      ["PUT", "/api/v1/orgs/org-1/venues/v-1/hours", { court_ids: ["c-new"], hours: WEEK }],
    ]);
  });

  it("leaves the hours alone when that is unticked, or when no court has any", async () => {
    await add(COURTS).form.onAdd("Court 7", false);
    const bare = add([court(1, { hours: [] })]);
    expect(renderToStaticMarkup(<AddCourtForm {...bare.form} />)).not.toContain("checkbox");
    await bare.form.onAdd("Court 8", true);
    expect(calls().map(([method]) => method)).toEqual(["POST", "POST"]);
  });

  it("says the court is there when only its hours were refused, and lets go of its name", async () => {
    vi.mocked(apiV1).mockResolvedValueOnce({ id: "c-new" }).mockRejectedValueOnce(new ApiV1Error("boom", 500, "X"));
    const { tab, form } = add(COURTS);
    const typed = renderIsland(AddCourtForm, form);
    const name = () => propsOf(typed.tree().find((e) => propsOf(e).placeholder)!);
    const submit = () => (propsOf(typed.tree()[0]!).onSubmit as (e: object) => Promise<void>)({ preventDefault: () => {} });
    (name().onChange as (e: object) => void)({ target: { value: "Court 7" } });
    await submit();
    expect(name().value, "a second press must not add it again").toBe("");
    expect(m.refresh).toHaveBeenCalled();
    expect(renderToStaticMarkup(<>{tab.tree()[0]}</>)).toContain("Court 7 was added, but its hours were not saved.");

    // A court that was refused is not there: its name stays.
    vi.mocked(apiV1).mockRejectedValueOnce(new ApiV1Error("boom", 500, "X"));
    (name().onChange as (e: object) => void)({ target: { value: "Court 8" } });
    await submit();
    expect(name().value).toBe("Court 8");
  });
});
