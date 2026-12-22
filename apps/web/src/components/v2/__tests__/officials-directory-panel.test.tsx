// The Directory's Officials list: its rows for an editor and for a viewer, ticking them, what an empty list says, the pager's links and adding
// an official. Rendered through the real panel; hrefs are typed out here, not built with the panel's own builder. The filters are in
// officials-filter-bar.test.tsx and what is done to the ticked ones in officials-bulk-actions.test.tsx. Sport: not applicable.
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf, walk, type Props } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { MarksSummaryBlock } from "@/components/officials/marks-summary-block";
import { OfficialsBulkActions } from "@/components/v2/officials-bulk-actions";
import { OfficialsDirectoryPanel, type DirectoryOfficial } from "@/components/v2/officials-directory-panel";
import { OfficialInviteForm, RoleChipPicker } from "@/components/v2/officials-shared";
import en from "@/dictionaries/en/ui.json";
import type { OfficialsQuery } from "@/lib/officials-list";

const api = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
const confirm = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: api }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => confirm }));

const dict = en as Record<string, string>;
const BASE = "/o/riverside/directory/officials";
const official = (id: string, name: string, over: Partial<DirectoryOfficial> = {}): DirectoryOfficial => ({
  id, display_name: name, role_keys: ["referee"], entrant_id: null, email: null, max_per_day: null, claimed: false, invite_pending: false, ...over,
});
const ANA = official("o-1", "Ana Ruiz", { role_keys: ["referee", "chair_umpire"], email: "ana@x.test", max_per_day: 2 });
const BEN = official("o-2", "Ben Cole", { claimed: true });
const CAT = official("o-3", "Cat Diaz", { invite_pending: true, max_per_day: 1, entrant_id: "e-1" });

interface Shown { officials?: DirectoryOfficial[]; canEdit?: boolean; query?: Partial<OfficialsQuery>; total?: number; pages?: number; nothingYet?: boolean }
const propsFor = ({ officials = [ANA, BEN, CAT], canEdit = true, query, total, pages = 1, nothingYet = false }: Shown = {}) => ({
  officials,
  canEdit,
  rolesMultiAllowed: true,
  rolesInUse: ["chair_umpire", "referee", "table_lead"],
  viewerPlan: "pro" as const,
  list: {
    orgSlug: "riverside", orgId: "org-1", query: { q: "", role: "", notInvited: false, free: "", page: 1, per: 25, ...query },
    total: total ?? officials.length, pages, nothingYet,
  },
});
const render = (shown?: Shown) =>
  renderToStaticMarkup(<DictProvider dict={en as never} locale="en"><OfficialsDirectoryPanel {...propsFor(shown)} /></DictProvider>).replaceAll("<!-- -->", "");
const cellsOf = (html: string) =>
  [...html.matchAll(/<tr[ >][\s\S]*?<\/tr>/g)].map(([row]) =>
    [...row.matchAll(/<t[hd][ >][\s\S]*?<\/t[hd]>/g)].map(([cell]) => cell.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replace(/^\||\|$/g, "")));
const linksOf = (html: string) =>
  [...html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, body]) => [
    attrs!.match(/aria-label="([^"]*)"/)?.[1] ?? body!.replace(/<[^>]+>/g, ""),
    attrs!.match(/href="([^"]*)"/)![1]!.replaceAll("&amp;", "&"),
  ]);
const textIn = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&quot;", '"');

/** The parts of the panel that have state or markup of their own, each drawn with the props the panel gives it. */
const PARTS = ["OfficialRow", "OfficialActions", "AddOfficial"];

/** The panel with its state, driven without a DOM. */
function drive(shown?: Shown) {
  const island = renderIsland(OfficialsDirectoryPanel, propsFor(shown));
  const parts = new Map<string, ReturnType<typeof renderIsland<Props>>>();
  const all = () => {
    const seen = new Set<string>();
    const elements = island.tree().flatMap((el) => {
      const name = typeof el.type === "function" ? el.type.name : "";
      if (!PARTS.includes(name)) return [el];
      const id = `${name} ${(propsOf(el).official as DirectoryOfficial | undefined)?.id}`;
      seen.add(id);
      if (parts.has(id)) parts.get(id)!.rerender(propsOf(el));
      else parts.set(id, renderIsland(el.type as (props: Props) => ReactNode, propsOf(el)));
      return parts.get(id)!.tree();
    });
    for (const id of [...parts.keys()]) if (!seen.has(id)) parts.delete(id);
    return elements.map((el) => ({ el, props: propsOf(el), text: textOf(el) }));
  };
  const button = (name: string) => all().find(({ el, text }) => el.type === "button" && text.trim() === name);
  const box = (label: string) => all().find(({ props }) => props.type === "checkbox" && props["aria-label"] === label || (props.type === "checkbox" && props["data-testid"] === label))!.props;
  return {
    island, all, button,
    press: (name: string) => (button(name)!.props.onClick as () => unknown)(),
    open: (name: string) => (all().find(({ el, text, props }) => el.type === "button" && "aria-expanded" in props && text.includes(name))!.props.onClick as () => void)(),
    tick: (label: string) => (box(label).onChange as () => void)(),
    box,
    ticked: () => (all().find(({ el }) => el.type === OfficialsBulkActions)!.props.ticked as { name: string }[]).map((o) => o.name),
    bulk: () => all().find(({ el }) => el.type === OfficialsBulkActions)?.props,
    part: (type: unknown) => all().find(({ el }) => el.type === type)?.props,
    /** What the server answers next, as the page hands it over. */
    answer: (next: Shown) => island.rerender(propsFor(next)),
  };
}

beforeEach(() => {
  router.refresh.mockReset();
  confirm.mockReset().mockResolvedValue(true);
  api.mockReset().mockResolvedValue({ id: "o-9" });
});

describe("the rows", () => {
  it("say who, their roles, their daily limit and their login", () => {
    expect(cellsOf(render())).toEqual([
      ["Select", "Official", "Roles", "Daily limit", "Login"],
      ["", "AR|Ana Ruiz|ana@x.test", "referee|chair umpire", "2 matches a day", "Not invited"],
      ["", "BC|Ben Cole", "referee", "—", "Linked"],
      ["", "CD|Cat Diaz", "referee|team-ref", "1 match a day", "Invited"],
    ]);
  });

  it("a viewer reads the same rows without a tick, an action or an email", () => {
    const html = render({ canEdit: false });
    expect(cellsOf(html).map((row) => row[0])).toEqual(["Official", "AR|Ana Ruiz", "BC|Ben Cole", "CD|Cat Diaz"]);
    expect([html.includes("ana@x.test"), html.includes('type="checkbox"'), html.includes("aria-expanded")]).toEqual([false, false, false]);
    expect(textIn(html)).not.toContain(dict["officials.list.new"]);
    expect(html, "the pair: an editor has all three").not.toBe(render());
  });

  it("everything to press is 44px high", () => {
    const pressed = [...render({ total: 60, pages: 3 }).matchAll(/<(a|button|select|label|input)( [^>]*)>/g)]
      // A box is pressed through the label round it.
      .filter(([, tag, attrs]) => !(tag === "input" && attrs!.includes("checkbox")));
    for (const [, tag, attrs] of pressed) expect(attrs!.match(/class="([^"]*)"/)![1]!.split(/\s+/).some((c) => c === "min-h-11" || c === "h-11"), `${tag} ${attrs}`).toBe(true);
    expect(pressed.length).toBeGreaterThan(12);
  });
});

describe("what one official's row does", () => {
  it("opens under the name, one at a time, with every action the row has", async () => {
    const list = drive();
    expect(list.button("Edit roles")).toBeUndefined();
    list.open("Ana Ruiz");
    expect(["Invite", "Edit roles", "Marks", "Delete"].filter((name) => list.button(name))).toEqual(["Invite", "Edit roles", "Marks", "Delete"]);
    list.press("Invite");
    expect(list.part(OfficialInviteForm)).toMatchObject({ officialId: "o-1", initialEmail: "ana@x.test" });
    list.press("Marks");
    expect([list.part(MarksSummaryBlock)!.officialId, list.part(OfficialInviteForm)]).toEqual(["o-1", undefined]);
    list.open("Ben Cole");
    expect([list.button("Invite"), !!list.button("Edit roles"), list.part(MarksSummaryBlock)], "a linked official has nothing to be invited to").toEqual([undefined, true, undefined]);
    list.open("Ben Cole");
    expect(list.button("Edit roles")).toBeUndefined();
  });

  it("deletes after asking, and not when the organiser backs out", async () => {
    const list = drive();
    list.open("Ana Ruiz");
    confirm.mockResolvedValueOnce(false);
    await list.press("Delete");
    expect(api).not.toHaveBeenCalled();
    await list.press("Delete");
    expect(api.mock.calls).toEqual([["/api/v1/officials/o-1", { method: "DELETE" }]]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("the invite's link, when its email did not go", () => {
  const invite = async (email_sent: boolean) => {
    api.mockResolvedValue({ claim_url: "https://x.test/claim/one", email_sent });
    const form = renderIsland(OfficialInviteForm, { officialId: "o-1", initialEmail: "ana@x.test", onClose: () => {} });
    await (propsOf(form.tree().find((el) => el.type === "form")!).onSubmit as (e: unknown) => Promise<void>)({ preventDefault: () => {} });
    return form;
  };

  it("stays until the organiser is done with it: a refresh takes the row out of a list of those not invited", async () => {
    const form = await invite(false);
    expect(router.refresh).not.toHaveBeenCalled();
    const done = form.tree().find((el) => el.type === "button" && textOf(el).trim() === dict["officials.done"])!;
    (propsOf(done).onClick as () => void)();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    router.refresh.mockReset();
    await invite(true);
    expect(router.refresh, "an email that went leaves nothing to copy").toHaveBeenCalledTimes(1);
  });
});

describe("ticking", () => {
  it("one at a time or the whole page, and hands them on by name with the roles that can be given", () => {
    const list = drive();
    expect(list.ticked()).toEqual([]);
    list.tick("Select Cat Diaz");
    list.tick("Select Ana Ruiz");
    expect(list.ticked(), "in the list's order").toEqual(["Ana Ruiz", "Cat Diaz"]);
    expect([list.box("Select Ana Ruiz").checked, list.box("Select Ben Cole").checked, list.box("tick-page").checked]).toEqual([true, false, false]);
    list.tick("tick-page");
    expect([list.ticked(), list.box("tick-page").checked]).toEqual([["Ana Ruiz", "Ben Cole", "Cat Diaz"], true]);
    list.tick("tick-page");
    expect(list.ticked()).toEqual([]);
    expect(list.bulk()!.roles).toEqual(expect.arrayContaining(["referee", "scorer", "table_lead"]));
    list.tick("Select Ana Ruiz");
    (list.bulk()!.onClear as () => void)();
    expect(list.ticked()).toEqual([]);
  });

  it("lasts while the same officials are listed, and goes when the results change, for good", () => {
    const list = drive();
    list.tick("Select Ana Ruiz");
    list.answer({ officials: [{ ...ANA, role_keys: ["judge"] }, BEN, CAT] });
    expect(list.ticked(), "a saved role is the same page of results").toEqual(["Ana Ruiz"]);
    list.answer({ officials: [ANA, BEN] });
    expect(list.ticked()).toEqual([]);
    list.answer({});
    expect(list.ticked(), "back to the first page").toEqual([]);
  });

  it("nobody left on the page still has the result of what was just done", () => {
    expect(drive({ officials: [], query: { notInvited: true } }).bulk()).toBeDefined();
    expect(drive({ canEdit: false }).bulk()).toBeUndefined();
  });
});

describe("an empty list says why", () => {
  it("nobody yet: says so, with nothing to search", () => {
    const html = render({ officials: [], nothingYet: true });
    expect(textIn(html)).toContain(dict["officials.list.none"]);
    expect(html).not.toContain('role="search"');
    expect(render(), "the pair").toContain('role="search"');
  });

  it("no match: names the search, and offers to clear the search or the filters, keeping the rest", () => {
    const said = (query: Partial<OfficialsQuery>) => {
      const html = render({ officials: [], query: { per: 50, ...query } });
      return [textIn(html).match(/No officials match[^.]*?(?=\s{2})/)?.[0], ...linksOf(html).filter(([name]) => name!.startsWith("Clear"))];
    };
    expect(said({ q: "zz" })).toEqual(['No officials match "zz"', ["Clear search", `${BASE}?per=50`]]);
    expect(said({ notInvited: true })).toEqual(["No officials match these filters", ["Clear filters", `${BASE}?per=50`]]);
    expect(said({ q: "zz", role: "judge", free: "2027-05-10" })).toEqual([
      'No officials match "zz" with these filters', ["Clear search", `${BASE}?role=judge&free=2027-05-10&per=50`], ["Clear filters", `${BASE}?q=zz&per=50`],
    ]);
  });
});

describe("the pager", () => {
  it("keeps the search and the filters, and names what it pages", () => {
    const html = render({ query: { q: "a", role: "judge", notInvited: true, free: "2027-05-10", page: 2 }, total: 60, pages: 3 });
    const pager = html.match(/<nav[^>]*data-testid="list-pager"[\s\S]*?<\/nav>/)![0];
    expect(pager).toContain('aria-label="Pages of officials"');
    const kept = `${BASE}?q=a&role=judge&invited=no&free=2027-05-10`;
    expect(linksOf(pager)).toEqual(expect.arrayContaining([["Previous page", kept], ["Page 3", `${kept}&page=3`], ["50 per page", `${kept}&per=50`]]));
  });
});

describe("adding an official", () => {
  it("sends the name and the roles, then says who was added and leads to them", async () => {
    const list = drive();
    expect(list.part(RoleChipPicker)).toBeUndefined();
    list.press("New official");
    (list.all().find(({ props }) => props.id === "off-add-name")!.props.onChange as (e: unknown) => void)({ target: { value: " Eve & Co " } });
    (list.part(RoleChipPicker)!.onChange as (roles: string[]) => void)(["judge"]);
    (list.all().find(({ props }) => props["data-testid"] === "official-add-form")!.props.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(api.mock.calls).toEqual([["/api/v1/officials", { method: "POST", json: { display_name: "Eve & Co", role_keys: ["judge"] } }]]);
    const line = list.all().find(({ props }) => props["data-testid"] === "official-added")!;
    expect(line.text).toContain("Eve & Co was added to your officials.");
    expect(propsOf(walk(line.el).find((el) => "href" in propsOf(el))!).href).toBe(`${BASE}?q=Eve+%26+Co`);
    expect(list.part(RoleChipPicker), "the form is closed").toBeUndefined();
  });
});
