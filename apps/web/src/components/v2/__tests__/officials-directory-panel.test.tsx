// The Directory's Officials list: its rows for an editor and for a viewer, ticking them, what an empty list says, the pager's links and adding
// an official. Rendered through the real panel; hrefs are typed out here, not built with the panel's own builder. The filters are in
// officials-filter-bar.test.tsx and what is done to the ticked ones in officials-bulk-actions.test.tsx. Sport: not applicable.
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf, walk, type Props } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { MarksSummaryBlock } from "@/components/officials/marks-summary-block";
import { ActionMenu, type ActionMenuItem } from "@/components/ui/action-menu";
import { ListHeader, type ListHeaderAction } from "@/components/v2/list-header";
import { OfficialsBulkActions } from "@/components/v2/officials-bulk-actions";
import { OfficialsDirectoryPanel, type DirectoryOfficial } from "@/components/v2/officials-directory-panel";
import { OfficialInviteForm, RoleChipPicker } from "@/components/v2/officials-shared";
import en from "@/dictionaries/en/ui.json";
import type { OfficialsQuery } from "@/lib/officials-list";
import { LIST_PER_PAGE } from "@/lib/paged-list";

const api = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
const confirm = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: api }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => confirm }));

const dict = en as Record<string, string>;
const BASE = "/o/riverside/directory/officials";
const PER = LIST_PER_PAGE[0];
/** A page size that is not the default, so that it is written. */
const MORE = LIST_PER_PAGE[1];
const official = (id: string, name: string, over: Partial<DirectoryOfficial> = {}): DirectoryOfficial => ({
  id, display_name: name, role_keys: ["referee"], entrant_id: null, email: null, max_per_day: null, claimed: false, blockedOn: null, invitedOn: null, next: null, ...over,
});
const ANA = official("o-1", "Ana Ruiz", {
  role_keys: ["referee", "chair_umpire"], email: "ana@x.test", max_per_day: 2, blockedOn: "2026-11-07",
  next: { matches: 5, competition: "Winter League" },
});
const BEN = official("o-2", "Ben Cole", { claimed: true, email: "ben@x.test" });
const CAT = official("o-3", "Cat Diaz", {
  invitedOn: "2026-10-28", email: "cat@x.test", max_per_day: 1, entrant_id: "e-1",
  next: { matches: 1, competition: "City Open" },
});
const DEV = official("o-4", "Dev Shah");

const ANYONE: OfficialsQuery = { q: "", role: "", invited: "", free: "", page: 1, per: PER };
interface Shown { officials?: DirectoryOfficial[]; canEdit?: boolean; query?: Partial<OfficialsQuery>; total?: number; pages?: number; nothingYet?: boolean }
const propsFor = ({ officials = [ANA, BEN, CAT, DEV], canEdit = true, query, total, pages = 1, nothingYet = false }: Shown = {}) => ({
  officials,
  canEdit,
  rolesMultiAllowed: true,
  rolesInUse: ["chair_umpire", "referee", "table_lead"],
  viewerPlan: "pro" as const,
  today: "2026-10-30",
  list: {
    orgSlug: "riverside", orgId: "org-1", query: { ...ANYONE, ...query },
    total: total ?? officials.length, pages, notInvited: 1, nothingYet,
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
const PARTS = ["OfficialRow", "OfficialInviteDialog", "OfficialMarksDialog", "OfficialRolesDialog", "AddOfficial"];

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
    // A dialog's buttons are in its footer, a prop.
    return elements.flatMap((el) => (el.type === Modal ? [el, ...walk(propsOf(el).footer as ReactNode)] : [el])).map((el) => ({ el, props: propsOf(el), text: textOf(el) }));
  };
  const button = (name: string) => all().find(({ el, text }) => el.type === "button" && text.trim() === name);
  const box = (label: string) => all().find(({ props }) => props.type === "checkbox" && (props["aria-label"] === label || props["data-testid"] === label))!.props;
  const menu = (name: string) => all().find(({ el, props }) => el.type === ActionMenu && props.label === `Actions for ${name}`)!.props.items as ActionMenuItem[];
  const part = (type: unknown) => all().find(({ el }) => el.type === type)?.props;
  return {
    island, all, button, box, part,
    press: (name: string) => (button(name)!.props.onClick as () => unknown)(),
    menu: (name: string) => menu(name).map((item) => item.label),
    choose: (name: string, item: string) => menu(name).find((i) => i.label === item)!.onSelect(),
    dialog: () => part(Modal)?.title,
    add: () => ((part(ListHeader)!.actions as ListHeaderAction[]).at(-1) as { onSelect: () => void }).onSelect(),
    tick: (label: string) => (box(label).onChange as () => void)(),
    ticked: () => (part(OfficialsBulkActions)!.ticked as { name: string }[]).map((o) => o.name),
    bulk: () => part(OfficialsBulkActions),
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
  it("say who, their roles, their limit, the day they blocked, what is next and their login, with the rest in the row's menu", () => {
    expect(cellsOf(render())).toEqual([
      ["Select everyone on this page", "Official", "Roles", "Max a day", "Availability", "Next assigned", "Login", "Actions"],
      ["", "AR|Ana Ruiz|ana@x.test", "referee|chair umpire", "Up to 2 a day|2", "Unavailable Sat 7 Nov", "5 matches · Winter League", "Invite", "Edit roles|Marks|Delete"],
      ["", "BC|Ben Cole|ben@x.test", "referee", "No limit", "No dates blocked", "None yet", "Linked", "Edit roles|Marks|Delete"],
      ["", "CD|Cat Diaz|cat@x.test", "referee|team-ref", "Up to 1 a day|1", "No dates blocked", "1 match · City Open", "Invited 28 Oct", "Invite|Edit roles|Marks|Delete"],
      ["", "DS|Dev Shah", "referee", "No limit", "No dates blocked", "None yet", "No email", "Invite|Edit roles|Marks|Delete"],
    ]);
  });

  it("a blocked day in another year says which", () => {
    const html = render({ officials: [official("o-1", "Ana Ruiz", { blockedOn: "2027-01-02" })] });
    expect(cellsOf(html)[1]).toContain("Unavailable Sat, 2 Jan 2027");
  });

  it("an email the column cuts short is whole behind the name and itself, and nobody else has a box of that kind", () => {
    const long = "wilhelmina.featherstonehaugh@resend.dev";
    const html = render({ officials: [official("o-1", "Ana Ruiz", { email: long }), official("o-4", "Dev Shah")] });
    expect([...html.matchAll(/<div title="([^"]*)"/g)].map((m) => m[1])).toEqual([long]);
    expect(html).toMatch(new RegExp(`<p class="[^"]*md:truncate[^"]*">${long}</p>`));
  });

  it("a name and what is next lead to the official's own page, which knows the way back to this list", () => {
    const page = (id: string) => `${BASE}/${id}?q=a&role=judge&page=2`;
    expect(linksOf(render({ query: { q: "a", role: "judge", page: 2 } })).filter(([, href]) => href!.startsWith(`${BASE}/`))).toEqual([
      ["Ana Ruiz", page("o-1")], ["5 matches · Winter League", page("o-1")], ["Ben Cole", page("o-2")],
      ["Cat Diaz", page("o-3")], ["1 match · City Open", page("o-3")], ["Dev Shah", page("o-4")],
    ]);
    expect(linksOf(render())[0]).toEqual(["Ana Ruiz", `${BASE}/o-1`]);
  });

  it("a viewer reads the same rows without a tick, an action or an email", () => {
    const html = render({ canEdit: false });
    expect(cellsOf(html).map((row) => [row[0], row.at(-1)])).toEqual([
      ["Official", "Login"], ["AR|Ana Ruiz", "Not invited"], ["BC|Ben Cole", "Linked"], ["CD|Cat Diaz", "Invited 28 Oct"], ["DS|Dev Shah", "Not invited"],
    ]);
    expect([html.includes("ana@x.test"), html.includes('type="checkbox"'), html.includes("official-menu"), textIn(html).includes(dict["officials.add"]!)]).toEqual([false, false, false, false]);
    const editors = render();
    expect([editors.includes('type="checkbox"'), editors.includes("official-menu"), textIn(editors).includes(dict["officials.add"]!)], "the pair: an editor has them").toEqual([true, true, true]);
  });

  it("everything to press is 44px high", () => {
    const pressed = [...render({ total: 3 * PER, pages: 3 }).matchAll(/<(a|button|select|label|input)( [^>]*)>/g)]
      // A box is pressed through the label round it.
      .filter(([, tag, attrs]) => !(tag === "input" && attrs!.includes("checkbox")));
    for (const [, tag, attrs] of pressed) expect(attrs!.match(/class="([^"]*)"/)![1]!.split(/\s+/).some((c) => ["min-h-11", "h-11", "max-md:min-h-11"].includes(c)), `${tag} ${attrs}`).toBe(true);
    expect(pressed.length).toBeGreaterThan(20);
  });
});

describe("the heading", () => {
  it("says how many are listed, and holds the one way to add an official", () => {
    const heading = (shown?: Shown) => {
      const { title, count, actions } = drive(shown).part(ListHeader)!;
      return [title, count, (actions as ListHeaderAction[]).map((a) => a.label)];
    };
    expect(heading({ total: 1240 })).toEqual(["Officials", "1,240 officials", ["Add official"]]);
    expect(heading({ total: 1, canEdit: false })).toEqual(["Officials", "1 official", []]);
  });
});

describe("what one official's row does", () => {
  it("invites from the row or its menu, gives roles and shows the marks, each in a dialog that names the official", () => {
    const list = drive();
    expect(list.dialog()).toBeUndefined();
    list.press("Invite");
    expect([list.dialog(), list.part(OfficialInviteForm)!.officialId, list.part(OfficialInviteForm)!.initialEmail]).toEqual(["Invite Ana Ruiz", "o-1", "ana@x.test"]);
    (list.part(OfficialInviteForm)!.onClose as () => void)();
    expect(list.dialog()).toBeUndefined();
    list.choose("Dev Shah", "Invite");
    expect([list.dialog(), list.part(OfficialInviteForm)!.initialEmail]).toEqual(["Invite Dev Shah", null]);
    list.choose("Ben Cole", "Marks");
    expect([list.dialog(), list.part(MarksSummaryBlock)!.officialId]).toEqual(["Marks for Ben Cole", "o-2"]);
    list.choose("Ana Ruiz", "Edit roles");
    expect([list.dialog(), list.part(RoleChipPicker)!.value]).toEqual(["Roles for Ana Ruiz", ["referee", "chair_umpire"]]);
  });

  it("neither the roles nor a new official can be closed while they are on their way", async () => {
    const list = drive();
    const close = () => (list.part(Modal)!.onClose as () => void)();
    list.choose("Ben Cole", "Edit roles");
    let answer!: () => void;
    api.mockReturnValueOnce(new Promise((resolve) => (answer = () => resolve({}))));
    const saving = list.press("Save roles");
    close();
    expect(list.dialog()).toBe("Roles for Ben Cole");
    answer();
    await saving;
    expect(list.dialog()).toBeUndefined();

    list.add();
    const form = () => list.all().find(({ props }) => props["data-testid"] === "official-add-form")!.props;
    (list.all().find(({ props }) => props.id === "off-add-name")!.props.onChange as (e: unknown) => void)({ target: { value: "Eva Lund" } });
    let refuse!: (e: Error) => void;
    api.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
    (form().onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
    close();
    expect(list.dialog()).toBe("Add an official");
    refuse(new Error("name is taken"));
    await vi.waitFor(() => expect(list.all().find(({ props }) => props.role === "alert")?.text).toBe("name is taken"));
    close();
    expect(list.dialog()).toBeUndefined();
  });

  it("an invite cannot be closed while it is on its way; once it is out, closing leads to the official's name", () => {
    const list = drive();
    const close = () => (list.part(Modal)!.onClose as () => void)();
    const now = (state: string) => (list.part(OfficialInviteForm)!.onState as (s: string) => void)(state);
    list.press("Invite");
    now("sending");
    close();
    (list.part(OfficialInviteForm)!.onClose as () => void)();
    expect(list.dialog()).toBe("Invite Ana Ruiz");
    now("asking");
    expect(list.part(Modal)!.returnFocusId, "refused: the Invite button is still there for it").toBeUndefined();
    now("sending");
    now("sent");
    const id = list.part(Modal)!.returnFocusId;
    expect(list.all().find(({ props }) => props.id === id)).toMatchObject({ text: "Ana Ruiz", props: { href: `${BASE}/o-1` } });
    close();
    expect(list.dialog()).toBeUndefined();
  });

  it("an invite's dialog stays when the refresh takes the official out of the list", () => {
    const list = drive({ officials: [ANA], query: { invited: "no" } });
    list.press("Invite");
    list.answer({ officials: [], query: { invited: "no" } });
    expect([list.dialog(), list.part(OfficialInviteForm)!.officialId]).toEqual(["Invite Ana Ruiz", "o-1"]);
  });

  it("saves the roles and closes; a refusal stays in the dialog, in the server's words", async () => {
    const list = drive();
    list.choose("Ben Cole", "Edit roles");
    (list.part(RoleChipPicker)!.onChange as (roles: string[]) => void)(["judge"]);
    api.mockRejectedValueOnce(new Error("official not found"));
    await list.press("Save roles");
    expect(list.dialog()).toBe("Roles for Ben Cole");
    // Once: not above the list behind the dialog as well.
    expect(list.all().filter(({ props }) => props.role === "alert").map(({ text }) => text)).toEqual(["official not found"]);
    expect(router.refresh).not.toHaveBeenCalled();
    await list.press("Save roles");
    expect(api.mock.lastCall).toEqual(["/api/v1/officials/o-2", { method: "PATCH", json: { role_keys: ["judge"] } }]);
    expect([list.dialog(), router.refresh.mock.calls.length, list.all().some(({ props }) => props.role === "alert")]).toEqual([undefined, 1, false]);
  });

  it("deletes after asking, and not when the organiser backs out", async () => {
    const list = drive();
    confirm.mockResolvedValueOnce(false);
    await list.choose("Ana Ruiz", "Delete");
    expect(api).not.toHaveBeenCalled();
    await list.choose("Ana Ruiz", "Delete");
    expect(api.mock.calls).toEqual([["/api/v1/officials/o-1", { method: "DELETE" }]]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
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
    expect([list.ticked(), list.box("tick-page").checked]).toEqual([["Ana Ruiz", "Ben Cole", "Cat Diaz", "Dev Shah"], true]);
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
    list.answer({ officials: [{ ...ANA, role_keys: ["judge"] }, BEN, CAT, DEV] });
    expect(list.ticked(), "a saved role is the same page of results").toEqual(["Ana Ruiz"]);
    list.answer({ officials: [ANA, BEN] });
    expect(list.ticked()).toEqual([]);
    list.answer({});
    expect(list.ticked(), "back to the first page").toEqual([]);
  });

  it("nobody left on the page still has the result of what was just done", () => {
    expect(drive({ officials: [], query: { invited: "no" } }).bulk()).toBeDefined();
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
      const html = render({ officials: [], query: { per: MORE, ...query } });
      return [textIn(html).match(/No officials match[^.]*?(?=\s{2})/)?.[0], ...linksOf(html).filter(([name]) => name!.startsWith("Clear"))];
    };
    expect(said({ q: "zz" })).toEqual(['No officials match "zz"', ["Clear search", `${BASE}?per=${MORE}`]]);
    for (const invited of ["no", "open"] as const) {
      expect(said({ invited }), invited).toEqual(["No officials match these filters", ["Clear filters", `${BASE}?per=${MORE}`]]);
    }
    expect(said({ q: "zz", role: "judge", free: "2027-05-10" })).toEqual([
      'No officials match "zz" with these filters', ["Clear search", `${BASE}?role=judge&free=2027-05-10&per=${MORE}`], ["Clear filters", `${BASE}?q=zz&per=${MORE}`],
    ]);
  });
});

describe("the pager", () => {
  it("keeps the search and the filters, and names what it pages", () => {
    const html = render({ query: { q: "a", role: "judge", invited: "no", free: "2027-05-10", page: 2 }, total: 3 * PER, pages: 3 });
    const pager = html.match(/<nav[^>]*data-testid="list-pager"[\s\S]*?<\/nav>/)![0];
    expect(pager).toContain('aria-label="Pages of officials"');
    const kept = `${BASE}?q=a&role=judge&invited=no&free=2027-05-10`;
    expect(linksOf(pager)).toEqual(expect.arrayContaining([["Previous page", kept], ["Page 3", `${kept}&page=3`], [`${MORE} per page`, `${kept}&per=${MORE}`]]));
  });
});

describe("adding an official", () => {
  it("asks for the name and the roles in a dialog, then says who was added and leads to them", async () => {
    const list = drive();
    expect(list.part(RoleChipPicker)).toBeUndefined();
    list.add();
    expect([list.dialog(), list.button("Add official")!.props.disabled]).toEqual(["Add an official", true]);
    (list.all().find(({ props }) => props.id === "off-add-name")!.props.onChange as (e: unknown) => void)({ target: { value: " Eve & Co " } });
    (list.part(RoleChipPicker)!.onChange as (roles: string[]) => void)(["judge"]);
    const form = list.all().find(({ props }) => props["data-testid"] === "official-add-form")!.props;
    expect([list.button("Add official")!.props.disabled, list.button("Add official")!.props.form], "the button outside the form sends it").toEqual([false, form.id]);
    (form.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(api.mock.calls).toEqual([["/api/v1/officials", { method: "POST", json: { display_name: "Eve & Co", role_keys: ["judge"] } }]]);
    const line = list.all().find(({ props }) => props["data-testid"] === "official-added")!;
    expect(line.text).toContain("Eve & Co was added to your officials.");
    expect(propsOf(walk(line.el).find((el) => "href" in propsOf(el))!).href).toBe(`${BASE}?q=Eve+%26+Co`);
    expect(list.dialog(), "the dialog is closed").toBeUndefined();
  });

  it("a refusal stays in the dialog with what was typed", async () => {
    api.mockRejectedValueOnce(new Error("no room"));
    const list = drive();
    list.add();
    (list.all().find(({ props }) => props.id === "off-add-name")!.props.onChange as (e: unknown) => void)({ target: { value: "Eve" } });
    (list.all().find(({ props }) => props["data-testid"] === "official-add-form")!.props.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
    await vi.waitFor(() => expect(list.all().find(({ props }) => props.role === "alert")?.text).toContain("no room"));
    expect([list.dialog(), list.all().find(({ props }) => props.id === "off-add-name")!.props.value]).toEqual(["Add an official", "Eve"]);
  });
});
