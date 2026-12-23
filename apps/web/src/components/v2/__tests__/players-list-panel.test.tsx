// The Players list: its heading, a row, the pager's links, what an empty list says, and adding a player. Rendered through the real panel; hrefs are
// typed out here, not built with the panel's own builder. Sport: not applicable.
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { expandWithHooks, propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { ClaimInviteDialog } from "@/components/v2/invite-claim";
import { ListHeader, type ListHeaderAction } from "@/components/v2/list-header";
import { ListPager } from "@/components/v2/list-pager";
import { NewPlayerDialog } from "@/components/v2/new-player-dialog";
import { PersonsPanel } from "@/components/v2/persons-panel";
import { DuplicatesBar, DuplicatesLink } from "@/components/v2/waiting-duplicates";
import { ApiV1Error } from "@/lib/client-v1";
import { LIST_PER_PAGE } from "@/lib/paged-list";
import type { PlayersQuery } from "@/lib/players-list";
import type { Locale } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import nl from "@/dictionaries/nl/ui.json";

const api = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: api }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const BASE = "/o/riverside/directory/players";
const [PER, MORE, MOST] = LIST_PER_PAGE;
const person = (n: number, over: object = {}) => ({
  id: `p-${n}`, full_name: `Player ${n}`, dob: null, gender: null, photo_path: null, user_id: null, claim_pending: false,
  clubs: [] as string[], teams: [] as string[], ...over,
});

function render(opts: {
  rows: number; total: number; pages: number; query?: Partial<PlayersQuery>; locale?: Locale; canEdit?: boolean; first?: object;
}): string {
  const locale = opts.locale ?? "en";
  return renderToStaticMarkup(
    <DictProvider dict={(locale === "nl" ? nl : en) as never} locale={locale}>
      <PersonsPanel
        persons={Array.from({ length: opts.rows }, (_, i) => person(i + 1, i === 0 ? opts.first : {}))}
        inPairs={Promise.resolve([])}
        storageBase=""
        canEdit={opts.canEdit ?? true}
        list={{
          orgSlug: "riverside",
          query: { q: "", club: "", added: false, page: 1, per: PER, ...opts.query },
          total: opts.total,
          pages: opts.pages,
          clubs: [{ id: "c-1", name: "Northgate" }],
        }}
      />
    </DictProvider>,
  );
}
/** The pager's markup, or null when there is none. */
const pagerOf = (html: string) => html.match(/<nav[^>]*data-testid="list-pager"[\s\S]*?<\/nav>/)?.[0] ?? null;
/** Every link of a piece of markup as [accessible name, href]. */
const linksOf = (html: string) =>
  [...html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, body]) => [
    attrs!.match(/aria-label="([^"]*)"/)?.[1] ?? body!.replace(/<[^>]+>/g, ""),
    attrs!.match(/href="([^"]*)"/)![1]!.replaceAll("&amp;", "&"),
  ]);

describe("the heading", () => {
  const header = (html: string) => html.slice(html.indexOf('data-testid="list-header"'), html.indexOf('role="search"'));
  it("says how many match, and gives an editor the import page and the pop-up", () => {
    const html = header(render({ rows: 1, total: 1240, pages: 83, query: { q: "a" } }));
    expect(html).toMatch(/<h2[^>]*>Players<\/h2>/);
    expect(html).toMatch(/<p role="status"[^>]*>1,240 players<\/p>/);
    expect(linksOf(html)).toEqual([["Import", "/import"]]);
    expect(html).toMatch(/<button[^>]*data-testid="add-player-open"[^>]*>Add player<\/button>/);
    const viewer = header(render({ rows: 1, total: 1, pages: 1, canEdit: false }));
    expect(viewer).toContain("1 player<");
    expect(viewer, "importing and adding are an editor's").not.toMatch(/<(a|button) /);
  });
});

describe("a row", () => {
  const cellsOf = (html: string) =>
    [...html.matchAll(/<tr[ >][\s\S]*?<\/tr>/g)].map(([row]) =>
      [...row.matchAll(/<t[hd][ >][\s\S]*?<\/t[hd]>/g)].map(([cell]) => cell.replaceAll("<!-- -->", "").replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replace(/^\||\|$/g, "")));
  const shown = (first: object, canEdit = true) => cellsOf(render({ rows: 1, total: 1, pages: 1, canEdit, first }));

  it("is the player, their clubs and teams in one column, and their account, the same for an editor and a viewer", () => {
    const first = { full_name: "Aarav Shah", dob: "1990-04-02", gender: "m", clubs: ["Eastfield", "Northgate"], teams: ["U15 Boys", "Vets"], user_id: "u-1" };
    const [head, row] = shown(first);
    expect(head).toEqual(["Player", "Club &amp; teams", "Account"]);
    // Two lines under the column's heading; on a phone one line, with the dot between them.
    expect(row).toEqual(["AS|Aarav Shah|2 Apr 1990 · Male", "Eastfield, Northgate| · |U15 Boys, Vets", "Linked"]);
    expect(shown(first, false)).toEqual([head, row]);
    const html = render({ rows: 1, total: 1, pages: 1, first });
    expect(html.match(/<tr[\s\S]*<\/tr>/)![0], "nothing to press but the name in the row of a linked player").not.toContain("<button");
  });

  it("says where the account stands, in words that are not broken over two lines; an editor can invite whoever has none", () => {
    const accounts = (canEdit: boolean) => [{ user_id: "u-1" }, { claim_pending: true }, {}].map((first) => shown(first, canEdit)[1]!.at(-1));
    expect(accounts(false)).toEqual(["Linked", "Invited", "No login"]);
    expect(accounts(true)).toEqual(["Linked", "Invited", "Invite"]);
    const chips = [...render({ rows: 1, total: 1, pages: 1, canEdit: false }).matchAll(/class="(badge [^"]*)"/g)].map(([, cls]) => cls!.split(" "));
    expect(chips).toHaveLength(1);
    expect(chips[0], "beside any name, and in the words' own capitals").toEqual(expect.arrayContaining(["shrink-0", "whitespace-nowrap", "normal-case"]));
  });

  it("names two teams and counts the rest, and is one dash when there is no club or team", () => {
    const cell = (clubs: string[], ...teams: string[]) => shown({ clubs, teams })[1]![1];
    expect([cell([]), cell([], "A"), cell([], "A", "B"), cell([], "A", "B", "C"), cell(["Northgate"], "A", "B", "C", "D"), cell(["Northgate"])]).toEqual([
      "—", "A", "A, B", "A, B and 1 more", "Northgate| · |A, B and 2 more", "Northgate",
    ]);
  });

  it("the Invite button says who it invites, and is 44px to press", () => {
    const button = render({ rows: 1, total: 1, pages: 1, first: { full_name: "Aarav Shah" } }).match(/<tr[\s\S]*<\/tr>/)![0].match(/<button[^>]*>/)![0];
    expect(button).toContain('aria-label="Invite Aarav Shah"');
    expect(button.match(/class="([^"]*)"/)![1]!.split(" "), "and the name gives way to it").toEqual(expect.arrayContaining(["min-h-11", "shrink-0", "whitespace-nowrap"]));
  });

  it("without a photo has the initials of the first two names", () => {
    const initials = ["Aarav Shah", "Zed", "Ana van Dijk"].map((full_name) => shown({ full_name })[1]![0]!.split("|")[0]);
    expect(initials).toEqual(["AS", "Z", "AV"]);
    expect(render({ rows: 1, total: 1, pages: 1, first: { photo_path: "p.png" } })).toMatch(/<img[^>]*src="\/p\.png"/);
  });
});

describe("a player's name in the list", () => {
  it("opens their page with the list's own state, once whatever the width", () => {
    const html = render({ rows: 2, total: 60, pages: 4, query: { q: "a b", club: "c-1", page: 2 } });
    const at = (id: string) => `${BASE}/${id}?q=a+b&club=c-1&page=2`;
    expect(linksOf(html).filter(([name]) => name!.startsWith("Player "))).toEqual([["Player 1", at("p-1")], ["Player 2", at("p-2")]]);
    const classes = [...html.matchAll(/<a ([^>]*href="[^"]*players\/p-[^>]*)>/g)].map(([, attrs]) => attrs!.match(/class="([^"]*)"/)![1]!.split(/\s+/));
    expect(classes).toHaveLength(2);
    expect([...html.matchAll(/<a (?:[^>]*\s)?id="([^"]*)"/g)].map(([, id]) => id), "where the focus goes once they were invited").toEqual(["player-p-1", "player-p-2"]);
    // `relative`: above the record on the next line, which it reaches over and which is drawn later.
    for (const cls of classes) expect(cls, "44px to press").toEqual(expect.arrayContaining(["min-h-11", "min-w-11", "relative"]));
  });
});

describe("the way to the possible duplicates", () => {
  it("knows the list it leaves, whichever of the two leads there", () => {
    const list = drive([1, 2], { q: "a b", club: "c-1", page: 2 });
    const to = `${BASE}/duplicates?list_q=a+b&club=c-1&page=2`;
    expect(list.duplicates()).toEqual([to, to]);
  });
});

describe("the Players pager", () => {
  it("says where you are and links every way on, keeping the search and the filters", () => {
    const html = render({ rows: PER, total: 1240, pages: 50, query: { q: "a b", club: "c-1", added: true, page: 5 } });
    const pager = pagerOf(html)!;
    expect(pager).toContain(`${4 * PER + 1}–${5 * PER} of 1,240`);
    const kept = `${BASE}?q=a+b&club=c-1&added=30`;
    const links = linksOf(pager);
    expect(links).toEqual([
      ["Previous page", `${kept}&page=4`],
      ["Page 1", kept],
      ["Page 4", `${kept}&page=4`],
      ["Page 5", `${kept}&page=5`],
      ["Page 6", `${kept}&page=6`],
      ["Page 50", `${kept}&page=50`],
      ["Next page", `${kept}&page=6`],
      [`${PER} per page`, kept],
      [`${MORE} per page`, `${kept}&per=${MORE}`],
      [`${MOST} per page`, `${kept}&per=${MOST}`],
    ]);
    expect(pager.match(/aria-current="page"/g)).toHaveLength(1);
    expect(pager).toMatch(/^<nav[^>]*aria-label="[^"]+"/);
  });

  it("switches Previous off on the first page and Next off on the last, without taking the control away from under the focus", () => {
    const off = (page: number) => {
      const arrows = pagerOf(render({ rows: 10, total: 60, pages: 3, query: { page } }))!.match(/<a [^>]*aria-label="(?:Previous|Next) page"[^>]*>/g)!;
      expect(arrows, "both are there on every page").toHaveLength(2);
      return arrows.map((a) => a.includes('aria-disabled="true"'));
    };
    expect([off(1), off(2), off(3)]).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ]);
  });

  it("an arrow switched off goes nowhere when it is pressed, and starts no loading bar", () => {
    const press = (page: number, rel: string) => {
      const pager = expandWithHooks(ListPager, {
        label: "Pages of players",
        page,
        per: PER,
        total: 60,
        pages: 3,
        hrefOf: (p: number, per: number) => `${BASE}?page=${p}&per=${per}`,
        onPaged: () => {},
      });
      const arrow = propsOf(walk(pager).find((el) => propsOf(el)["aria-label"] === rel)!);
      const held = vi.fn();
      (arrow.onNavigate as (event: { preventDefault: () => void }) => void)({ preventDefault: held });
      return [held.mock.calls.length, arrow["data-nav-bar"]];
    };
    expect(press(3, "Next page")).toEqual([1, "off"]);
    expect(press(1, "Previous page")).toEqual([1, "off"]);
    expect(press(2, "Next page"), "the pair: one that is on is let through").toEqual([0, undefined]);
  });

  it("says the new range politely", () => {
    expect(pagerOf(render({ rows: PER, total: 60, pages: 4 }))).toMatch(new RegExp(`<p[^>]*role="status"[^>]*data-testid="list-range"[^>]*>1–${PER} of 60<`));
  });

  it("writes its numbers the reader's way", () => {
    expect(pagerOf(render({ rows: PER, total: 1240, pages: 50, locale: "nl" }))).toContain("1.240");
  });

  it("is not drawn when everyone fits on one page of the smallest size, and is drawn for one more", () => {
    expect(pagerOf(render({ rows: PER, total: PER, pages: 1 }))).toBeNull();
    expect(pagerOf(render({ rows: PER + 1, total: PER + 1, pages: 1, query: { per: MORE } }))).toContain(`1–${PER + 1} of ${PER + 1}`);
  });
});

describe("an empty Players list", () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&quot;", '"');

  it("nobody matches: says so, and offers to clear the search and the filters, each on its own", () => {
    const html = render({ rows: 0, total: 0, pages: 1, query: { q: "okafr", club: "c-1", per: MORE } });
    expect(text(html)).toContain('No players match "okafr" with these filters');
    const links = linksOf(html);
    expect(links).toContainEqual(["Clear search", `${BASE}?club=c-1&per=${MORE}`]);
    expect(links).toContainEqual(["Clear filters", `${BASE}?q=okafr&per=${MORE}`]);
    expect(text(html)).not.toContain(en["persons.empty"]);
  });

  it("offers only what is set", () => {
    const names = (query: Partial<PlayersQuery>) => {
      const html = render({ rows: 0, total: 0, pages: 1, query });
      return linksOf(html.match(/data-testid="players-no-match"[\s\S]*?<\/section>/)![0]).map(([name]) => name);
    };
    expect(names({ q: "zz" })).toEqual(["Clear search"]);
    expect(names({ added: true })).toEqual(["Clear filters"]);
  });

  it("nobody at all: where players come from, what is never public, and nothing to search", () => {
    const html = render({ rows: 0, total: 0, pages: 1 });
    expect(text(html)).toContain(en["persons.empty"]);
    expect(text(html)).toContain(en["directory.players.desc"]);
    expect(html).not.toContain('role="search"');
    expect(render({ rows: 1, total: 1, pages: 1 }), "the pair: one player brings the search").toContain('role="search"');
  });
});

/** The panel with its state, driven without a DOM: a page turned, a player added, and the answers that follow. */
function drive(rows: number[], first: Partial<PlayersQuery> = {}, inPairs = Promise.resolve<string[]>([])) {
  const propsFor = (ids: number[], q: Partial<PlayersQuery>, pages = 10, marks = inPairs) => ({
    persons: ids.map((n) => person(n)),
    inPairs: marks,
    storageBase: "",
    canEdit: true,
    list: {
      orgSlug: "riverside",
      query: { q: "", club: "", added: false, page: 1, per: PER, ...q },
      total: 230,
      pages,
      clubs: [],
    },
  });
  const island = renderIsland(PersonsPanel, propsFor(rows, first));
  const find = (test: (props: Record<string, unknown>) => boolean): ReactElement | undefined => island.tree().find((el) => test(propsOf(el)));
  const scrolled = vi.fn();
  (propsOf(find((p) => typeof p.className === "string" && p.className.includes("scroll-mt-"))!).ref as { current: unknown }).current = { scrollIntoView: scrolled };
  const popup = () => island.tree().find((el) => el.type === NewPlayerDialog);
  const invite = () => {
    const el = island.tree().find((e) => e.type === ClaimInviteDialog);
    return el && propsOf(el);
  };
  const opener = () => (propsOf(island.tree().find((el) => el.type === ListHeader)!).actions as ListHeaderAction[]).find((action) => action.testId === "add-player-open");
  return {
    scrolled,
    answer: (ids: number[], q: Partial<PlayersQuery> = {}, pages?: number, marks?: Promise<string[]>) => island.rerender(propsFor(ids, q, pages, marks)),
    answerWith: (persons: ReturnType<typeof person>[]) => island.rerender({ ...propsFor(rows, first), persons }),
    invite,
    pressInvite: (id: string) => (propsOf(find((p) => (p.person as { id: string } | undefined)?.id === id)!).onInvite as () => void)(),
    duplicates: () => island.tree().filter((el) => el.type === DuplicatesBar || el.type === DuplicatesLink).map((el) => propsOf(el).href),
    /** Who each row is, and the read its mark comes from. */
    rows: () => island.tree().filter((el) => "person" in propsOf(el)).map((el) => [(propsOf(el).person as { id: string }).id, propsOf(el).inPairs]),
    turnTo: (href: string) => (propsOf(find((p) => typeof p.onPaged === "function")!).onPaged as (href: string) => void)(href),
    openPopup: () => (opener() as { onSelect: () => void }).onSelect(),
    popup: () => popup() && propsOf(popup()!),
    add: (draft: object, photo: File | null = null) => (propsOf(popup()!).onCreate as (draft: object, photo: File | null) => Promise<void>)(draft, photo),
    notice: () => {
      const el = find((p) => p["data-testid"] === "player-added");
      return el && { text: textOf(el), href: propsOf(walk(el).find((x) => "href" in propsOf(x))!).href };
    },
  };
}

describe("adding a player", () => {
  const DRAFT = { full_name: "Zed Okafor", dob: null, gender: null, consent: { public_name: false, public_photo: false } };
  beforeEach(() => {
    router.refresh.mockReset();
    api.mockReset().mockImplementation(async (_url: string, init: { json: { full_name: string } }) => ({ id: "p-new", full_name: init.json.full_name }));
  });

  it("the button opens the pop-up; adding closes it, refreshes the list and links to the new player's page", async () => {
    const panel = drive([1], { q: "Player", page: 2 });
    expect(panel.popup(), "closed until it is asked for").toBeUndefined();
    panel.openPopup();
    await panel.add(DRAFT);
    expect(api.mock.calls).toEqual([["/api/v1/persons", { method: "POST", json: DRAFT }]]);
    expect(panel.popup()).toBeUndefined();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(panel.notice()!.text).toContain("Zed Okafor was added.");
    expect(panel.notice()!.href, "and Back from there is this list").toBe(`${BASE}/p-new?q=Player&page=2`);
    panel.openPopup();
    expect(panel.notice(), "the next one starts clean").toBeUndefined();
  });

  it("a refusal stays in the pop-up, in the server's words, and nobody is said to be added", async () => {
    api.mockRejectedValueOnce(new ApiV1Error("Date of birth is in the future", 422, "INVALID", {}));
    const panel = drive([1]);
    panel.openPopup();
    await panel.add(DRAFT);
    expect(panel.popup()).toMatchObject({ busy: false, note: { tone: "error", text: "Date of birth is in the future" } });
    expect(panel.notice()).toBeUndefined();
    expect(router.refresh).not.toHaveBeenCalled();
    api.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await panel.add(DRAFT);
    expect(panel.popup()!.note, "no answer at all has no words of its own").toMatchObject({ text: en["entrants.add.newPlayer.failed"] });
  });

  it("a photo that did not upload is said once the player exists, and the pop-up closes: a second try would add them twice", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    try {
      const panel = drive([1]);
      panel.openPopup();
      await panel.add(DRAFT, new File(["x"], "face.png"));
      expect(api).toHaveBeenCalledTimes(1);
      expect(vi.mocked(fetch).mock.calls[0]![0]).toBe("/api/v1/persons/p-new/photo");
      expect(panel.popup()).toBeUndefined();
      expect(panel.notice()!.text).toContain("Zed Okafor was added, but the photo did not upload.");
      expect(panel.notice()!.href).toBe(`${BASE}/p-new`);
      expect(router.refresh).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("while the player is on the way it adds nobody else and does not close", async () => {
    let arrive!: (person: object) => void;
    api.mockReset().mockReturnValue(new Promise((done) => (arrive = done)));
    const panel = drive([1]);
    panel.openPopup();
    const first = panel.add(DRAFT);
    await panel.add(DRAFT);
    (panel.popup()!.onClose as () => void)();
    expect(api).toHaveBeenCalledTimes(1);
    expect(panel.popup()).toMatchObject({ busy: true });
    arrive({ id: "p-new", full_name: "Zed Okafor" });
    await first;
    expect(panel.popup()).toBeUndefined();
  });
});

describe("inviting a player from their row", () => {
  it("opens the pop-up of their own page, which stays while the row behind it turns to invited", () => {
    const panel = drive([1, 2]);
    expect(panel.invite(), "closed until it is asked for").toBeUndefined();
    panel.pressInvite("p-2");
    expect(panel.invite()).toMatchObject({ personId: "p-2", personName: "Player 2", invitedFocusId: "player-p-2" });
    panel.answerWith([person(1), person(2, { claim_pending: true })]);
    expect(panel.invite(), "its answer is still being read").toMatchObject({ personId: "p-2" });
    (panel.invite()!.onClose as () => void)();
    expect(panel.invite()).toBeUndefined();
  });
});

describe("a page turned from the pager", () => {
  it("shows its rows at once: their marks are the last ones that arrived until their own have", async () => {
    const before = Promise.resolve(["p-1"]);
    const panel = drive([1, 2], {}, before);
    let arrive!: (ids: string[]) => void;
    const after = new Promise<string[]>((done) => (arrive = done));
    panel.answer([2, 3], { page: 2 }, 10, after);
    expect(panel.rows().map(([id]) => id)).toEqual(["p-2", "p-3"]);
    // One by one with `toBe`: two promises are equal to `toEqual` whatever they are of.
    for (const [id, marks] of panel.rows()) expect(marks, `${id}`).toBe(before);
    arrive(["p-3"]);
    await vi.waitFor(() => expect(panel.rows()[0]![1]).toBe(after));
  });

  it("shows its first player; one overtaken by a search does not leave the next Back scrolling", () => {
    const panel = drive([1]);
    panel.turnTo(`${BASE}?page=2`);
    panel.answer([2], { page: 2 });
    expect(panel.scrolled).toHaveBeenCalledTimes(1);

    panel.turnTo(`${BASE}?page=3`);
    panel.answer([9], { q: "ada" }); // a search asked for a moment later wins
    panel.answer([2], { page: 2 }); // Back
    expect(panel.scrolled, "only the page that was turned").toHaveBeenCalledTimes(1);
  });
});
