// Hall TV court screens, plan Task 9: the organiser's Screens panel (`ShowOnTvPanel`). No DOM here (vitest `environment: "node"`): the
// island is driven through the no-DOM `renderIsland` harness against a FAKE SERVER that behaves as the routes do (a toggle reads back
// the link, a regenerate retires a code and mints another, a revoked link is a 404), so what the panel shows after an action is what
// the server said, not what the test typed. What a browser paints (the panel at 320, 768 and 1280) is the screenshots' and the e2e's.
//
// The contract pinned here:
//   - First paint: a court with a screen shows its address (in a field that replay never records), the scoring switch (read back from
//     the link), Regenerate and Revoke; a court without one shows "Show on a TV" only; the WALL has no switch, ever.
//   - The switch ON marks the card "Private"; OFF takes the mark away; the mark and the switch follow the server's answer.
//   - Regenerate and Revoke ask first (nothing is sent before the confirm); a second regenerate works on the NEW link; a revoked
//     card goes back to "Show on a TV"; one action at a time (a double tap is one request).
//   - A failed action says so and re-reads the list (a link revoked in another tab heals the stale card).
//   - Open is a new tab on the screen's address; Copy says "Link copied" only when the clipboard took it, else selects the field;
//     the QR is the SCREEN's address (never a score link), drawn sensitive, and closes when the code is replaced.
//
//   - The SLIDESHOW card (hall TV slideshow, Task 7): the competition's third card. Create, copy, open, regenerate, revoke like the wall's;
//     one box per division (every one ticked while `division_ids` is null, the LAST ticked one locked); all ticked sends null, fewer
//     sends the rest, and only ids of `divisions` are ever sent; the plain sentence about who can see it; no scoring switch, ever.
//
// Expected words are the dictionary's (and the brief's verbatim sentences); the copy-pin test below types those three from the brief.
// Sport: not applicable (the panel knows courts and a wall, no sport); the card key is a court id, so a court of any sport is a row.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { PHONE_HANDOVER_QR_MAX_PX, SeaznQrImage, SeaznQrPlaceholder } from "@/components/v2/seazn-qr-image";
import en from "@/dictionaries/en/ui.json";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { routes } from "@/lib/routes";
import type { TvLink, TvScreens } from "@/server/api-v1/schemas";
import { ShowOnTvPanel, type ShowOnTvPanelProps } from "../show-on-tv-panel";

const COMP = "11111111-1111-4111-8111-111111111111";
const C1 = "c0000001-0000-4000-8000-000000000001";
const C2 = "c0000002-0000-4000-8000-000000000002";
const C3 = "c0000003-0000-4000-8000-000000000003";
const D1 = "d0000001-0000-4000-8000-000000000001";
const D2 = "d0000002-0000-4000-8000-000000000002";
const D3 = "d0000003-0000-4000-8000-000000000003";
/** A division the organiser archived since the ticks were stored: in a stored list, but not one of `divisions`. */
const GONE = "d00000ff-0000-4000-8000-0000000000ff";
const DIVISIONS = [
  { id: D1, name: "Open Singles" },
  { id: D2, name: "Women\u2019s Doubles" },
  { id: D3, name: "Under 14 Mixed" },
];
const BASE = `/api/v1/competitions/${COMP}/tv-links`;
const ORIGIN = "https://play.seazn.example";
/** As it is typed on a TV: without https://. */
const TYPED = "play.seazn.example";
const SCHEDULE = "/o/club/c/spring/schedule";
const SYMBOL = { src: "data:image/svg+xml;charset=utf-8,TV-SCREEN", modules: 49 };

// ---- the fake server -------------------------------------------------------------------------------------------------------------
type Call = { method: string; url: string; json: unknown };
const server = vi.hoisted(() => ({
  calls: [] as { method: string; url: string; json: unknown }[],
  links: [] as {
    id: string;
    kind: "court" | "wall" | "slideshow";
    code: string;
    court_id: string | null;
    scoring_qr: boolean;
    revoked: boolean;
    /** A slideshow's ticks as the server stores them: null is every division. */
    ticks: string[] | null;
  }[],
  n: 0,
  /** When set, the next mutating call rejects with this status (a 404 is "revoked in another tab"). */
  failNext: null as number | null,
  /** When true a PATCH answers OFF whatever was asked: the panel must show the SERVER's answer. */
  forceOff: false,
  /** When true a ticks PATCH leaves the stored ticks as they were and answers them: the panel must show the SERVER's answer. */
  holdTicks: false,
}));
type Row = (typeof server.links)[number];
const wire = (l: Row): TvLink => ({ id: l.id, kind: l.kind, code: l.code, court_id: l.court_id, scoring_qr: l.scoring_qr });
const mint = (kind: "court" | "wall" | "slideshow", courtId: string | null, qr: boolean, ticks: string[] | null = null): Row => {
  server.n += 1;
  const row = { id: `a000000${server.n}-0000-4000-8000-00000000000${server.n}`, kind, code: `CODE000${server.n}`, court_id: courtId, scoring_qr: qr, revoked: false, ticks };
  server.links.push(row);
  return row;
};
const live = (id: string): Row | undefined => server.links.find((l) => l.id === id && !l.revoked);
const listing = (): TvScreens => ({
  courts: COURTS.map((c) => ({ ...c, link: ((l) => (l ? wire(l) : null))(server.links.find((x) => x.court_id === c.court_id && !x.revoked)) })),
  wall: ((l) => (l ? wire(l) : null))(server.links.find((x) => x.kind === "wall" && !x.revoked)),
  slideshow: ((l) => (l ? { link: wire(l), division_ids: l.ticks } : null))(server.links.find((x) => x.kind === "slideshow" && !x.revoked)),
  divisions: DIVISIONS,
});
const COURTS = [
  { court_id: C1, court_name: "Court 1", venue_name: "Harbour Vale SC" },
  { court_id: C2, court_name: "Court 2", venue_name: "Harbour Vale SC" },
  { court_id: C3, court_name: "Court 3", venue_name: "Harbour Vale SC" },
];

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual, // ApiV1Error stays the REAL class.
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
      const method = options?.method ?? "GET";
      server.calls.push({ method, url, json: options?.json });
      if (method !== "GET" && server.failNext !== null) {
        const status = server.failNext;
        server.failNext = null;
        throw new actual.ApiV1Error("refused", status, "ERR");
      }
      if (method === "GET") return listing();
      if (method === "POST" && url === BASE) {
        const body = options?.json as { kind: "court" | "wall" | "slideshow"; court_id?: string };
        // As the route does: a competition has ONE slideshow, and a second create answers it (200) instead of minting another.
        const have = body.kind === "slideshow" ? server.links.find((l) => l.kind === "slideshow" && !l.revoked) : undefined;
        if (have) return wire(have);
        return wire(mint(body.kind, body.kind === "court" ? (body.court_id ?? null) : null, false));
      }
      const regen = /^\/api\/v1\/competitions\/[^/]+\/tv-links\/([^/]+)\/regenerate$/.exec(url);
      if (method === "POST" && regen) {
        const old = live(regen[1]!);
        if (!old) throw new actual.ApiV1Error("tv link not found", 404, "NOT_FOUND");
        old.revoked = true;
        return wire(mint(old.kind, old.court_id, old.scoring_qr, old.ticks));
      }
      const one = /^\/api\/v1\/competitions\/[^/]+\/tv-links\/([^/]+)$/.exec(url);
      if (method === "PATCH" && one) {
        const row = live(one[1]!);
        if (!row) throw new actual.ApiV1Error("tv link not found", 404, "NOT_FOUND");
        const body = options?.json as { scoring_qr?: boolean; division_ids?: string[] | null };
        if ("division_ids" in body) {
          // The route's own refusals: a slideshow only, never an empty list, and only a division of this competition.
          if (row.kind !== "slideshow") throw new actual.ApiV1Error("only a slideshow has division ticks", 422, "ERR");
          const ids = body.division_ids ?? null;
          if (ids !== null && (ids.length === 0 || ids.some((id) => !DIVISIONS.some((d) => d.id === id)))) throw new actual.ApiV1Error("bad ticks", 422, "ERR");
          row.ticks = server.holdTicks ? row.ticks : ids;
          return { link: wire(row), division_ids: row.ticks };
        }
        row.scoring_qr = server.forceOff ? false : body.scoring_qr!;
        return wire(row);
      }
      if (method === "DELETE" && one) {
        const row = server.links.find((l) => l.id === one[1]);
        if (row) row.revoked = true;
        return undefined;
      }
      throw new Error(`unexpected call ${method} ${url}`);
    }),
  };
});

const seaznQr = vi.hoisted(() => ({ renderSeaznQr: vi.fn<(text: string) => Promise<{ src: string; modules: number }>>() }));
vi.mock("@/lib/seazn-qr", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/seazn-qr")>()),
  renderSeaznQr: seaznQr.renderSeaznQr,
}));
// The island loads the encoder with a dynamic import on the tap; a case that opened the QR must never reach the REAL helper (its logo
// fetch): `fetch` is a spy that refuses, and every case ends by checking it was never called.
const realDraws = vi.fn(async (): Promise<Response> => {
  throw new Error("a test reached the real Seazn QR helper (its logo fetch)");
});
beforeAll(async () => {
  expect((await import("@/lib/seazn-qr")).renderSeaznQr, "the double, for a lone import").toBe(seaznQr.renderSeaznQr);
});

// ---- the island ------------------------------------------------------------------------------------------------------------------
type Island = ReturnType<typeof renderIsland<ShowOnTvPanelProps>>;

function browser(nav: Record<string, unknown> = {}, doc: Record<string, unknown> = {}) {
  vi.stubGlobal("window", { location: { origin: ORIGIN } });
  vi.stubGlobal("navigator", nav);
  vi.stubGlobal("document", doc);
}
/** Seed the server with some links, then mount the panel on what its listing says (as the page does). */
function mount(seed: (s: typeof server) => void = () => {}, opts: { courts?: boolean; competitionPrivate?: boolean } = {}): Island {
  seed(server);
  const initial: TvScreens = opts.courts === false ? { ...listing(), courts: [] } : listing();
  server.calls.length = 0;
  return renderIsland(ShowOnTvPanel, { competitionId: COMP, initial, scheduleHref: SCHEDULE, competitionPrivate: opts.competitionPrivate ?? false }, undefined, { hydrate: true });
}

async function flush() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
const byId = (tree: ReactElement[], id: string) => tree.filter((el) => propsOf(el)["data-testid"] === id);
const click = (el: ReactElement) => (propsOf(el).onClick as () => unknown)();
const classOf = (el: ReactElement) => String(propsOf(el).className ?? "").split(/\s+/);
/** One card's elements: a court's by id, or the wall's. */
function card(i: Island, key: string): ReactElement[] {
  const root = i
    .tree()
    .find((el) => (key === "wall" || key === "slideshow" ? propsOf(el)["data-testid"] === `tv-${key}` : propsOf(el)["data-court-id"] === key));
  expect(root, `a card for ${key}`).toBeDefined();
  return walk(root);
}
const in_ = (els: ReactElement[], id: string): ReactElement => {
  const hits = byId(els, id);
  expect(hits, `exactly one [data-testid=${id}] in the card`).toHaveLength(1);
  return hits[0]!;
};
const has = (els: ReactElement[], id: string) => byId(els, id).length > 0;
const calls = (method: string): Call[] => server.calls.filter((c) => c.method === method);
const toggle = (i: Island, key: string, on: boolean) =>
  (propsOf(in_(card(i, key), "tv-scoring-qr")).onChange as (e: { currentTarget: { checked: boolean } }) => unknown)({ currentTarget: { checked: on } });
/** The box of a screen's address as it is drawn, and its words. */
const boxOf = (i: Island, key: string) => renderToStaticMarkup(in_(card(i, key), "tv-link-url"));
const fieldValue = (i: Island, key: string) => boxOf(i, key).replace(/<[^>]+>/g, "");

beforeEach(() => {
  server.calls.length = 0;
  server.links.length = 0;
  server.n = 0;
  server.failNext = null;
  server.forceOff = false;
  server.holdTicks = false;
  seaznQr.renderSeaznQr.mockReset();
  seaznQr.renderSeaznQr.mockImplementation(async () => SYMBOL);
  realDraws.mockClear();
  vi.stubGlobal("fetch", realDraws);
});
afterEach(async () => {
  vi.useRealTimers();
  await flush();
  const reached = realDraws.mock.calls.length;
  vi.unstubAllGlobals();
  expect(reached, "every draw went through the double: the real helper (its logo fetch) never ran").toBe(0);
});

const seedTwoCourtsAndWall = (s: typeof server) => {
  mint("court", C1, false);
  mint("court", C2, true); // Court 2's scoring QR is ON: the "Private" card
  mint("wall", null, false);
  expect(s.links).toHaveLength(3);
};

describe("first paint", () => {
  it("the server's HTML: an address field replay never records, a switch per court screen, none on the wall; Private only where the switch is on", () => {
    seedTwoCourtsAndWall(server);
    const html = renderToStaticMarkup(<ShowOnTvPanel competitionId={COMP} initial={listing()} scheduleHref={SCHEDULE} competitionPrivate={false} />);
    const count = (id: string) => html.split(`data-testid="${id}"`).length - 1;
    expect(count("tv-court"), "three court cards").toBe(3);
    expect(count("tv-wall"), "one wall card").toBe(1);
    expect(count("tv-link-url"), "two courts and the wall have a screen").toBe(3);
    expect(count("tv-create"), "Court 3 and the slideshow have none: two Show on a TV").toBe(2);
    expect(count("tv-slideshow"), "one slideshow card").toBe(1);
    expect(count("tv-scoring-qr"), "a switch on each COURT screen and never the wall's or the slideshow's").toBe(2);
    expect(count("tv-private"), "only Court 2's switch is on").toBe(1);
    expect(html).toContain(en["tvScoringQr.private"]);
    // Every address is in a box replay blocks, on the path (the server has no trusted origin).
    const fields = [...html.matchAll(/<div[^>]*data-testid="tv-link-url"[^>]*>.*?<\/div>/g)].map((m) => m[0]);
    expect(fields).toHaveLength(3);
    for (const f of fields) expect(f, f).toMatch(/class="[^"]*\bph-no-capture\b/);
    expect(fields[0]!.replace(/<[^>]+>/g, "")).toBe("/tv/CODE0001");
    // Each field is named for its screen, so a screen reader can tell them apart.
    expect(html).toContain(tRuntime(en, "tvScreens.linkLabel", { name: "Court 1" }));
    expect(html).toContain(tRuntime(en, "tvScreens.linkLabel", { name: en["tvScreens.wall.title"] }));
    expect(html).not.toContain("<img");
    expect(seaznQr.renderSeaznQr).not.toHaveBeenCalled();
  });

  it("the switch is read back from the link: Court 2's is checked, Court 1's is not", () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    expect(propsOf(in_(card(i, C1), "tv-scoring-qr")).checked).toBe(false);
    expect(propsOf(in_(card(i, C2), "tv-scoring-qr")).checked).toBe(true);
    expect(has(card(i, C1), "tv-private")).toBe(false);
    expect(textOf(in_(card(i, C2), "tv-private"))).toBe(en["tvScoringQr.private"]);
    expect(fieldValue(i, C1), "the address on the page's own origin").toBe(`${TYPED}/tv/CODE0001`);
  });

  it("no courts: the empty-state words and the way to the schedule; the wall is still offered", () => {
    browser();
    const i = mount(() => {}, { courts: false });
    expect(byId(i.tree(), "tv-court")).toHaveLength(0);
    const empty = in_(i.tree(), "tv-courts-empty");
    expect(textOf(empty)).toContain(en["tvScreens.courts.empty"]);
    const cta = walk(empty).find((el) => propsOf(el).href === SCHEDULE);
    expect(cta, "a link to the schedule").toBeDefined();
    expect(textOf(cta)).toBe(en["tvScreens.courts.emptyCta"]);
    expect(has(card(i, "wall"), "tv-create"), "a wall with no courts can still be set up").toBe(true);
  });
});

describe("Show on a TV", () => {
  it("a court's create posts the court; the card then shows its address with the switch OFF and no Private mark", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    click(in_(card(i, C3), "tv-create"));
    await flush();
    expect(calls("POST")).toEqual([{ method: "POST", url: BASE, json: { kind: "court", court_id: C3 } }]);
    expect(has(card(i, C3), "tv-create")).toBe(false);
    expect(fieldValue(i, C3)).toBe(`${TYPED}/tv/CODE0004`);
    expect(propsOf(in_(card(i, C3), "tv-scoring-qr")).checked, "a new screen is OFF").toBe(false);
    expect(has(card(i, C3), "tv-private")).toBe(false);
  });

  it("the wall's create posts no court and gets no switch", async () => {
    browser();
    const i = mount((s) => {
      mint("court", C1, false);
      expect(s.links).toHaveLength(1);
    });
    expect(has(card(i, "wall"), "tv-create")).toBe(true);
    click(in_(card(i, "wall"), "tv-create"));
    await flush();
    expect(calls("POST")).toEqual([{ method: "POST", url: BASE, json: { kind: "wall" } }]);
    expect(has(card(i, "wall"), "tv-link-url")).toBe(true);
    expect(has(card(i, "wall"), "tv-scoring-qr"), "a wall never has the switch").toBe(false);
    expect(has(card(i, "wall"), "tv-private")).toBe(false);
  });

  it("a double tap is one request: the second tap lands while the first is in flight", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const create = in_(card(i, C3), "tv-create");
    click(create);
    click(create);
    await flush();
    expect(calls("POST"), "one create").toHaveLength(1);
    expect(server.links.filter((l) => l.court_id === C3)).toHaveLength(1);
  });
});

describe("one action at a time, and the wall is never private", () => {
  it("while a request is in flight every control of every card is disabled; they come back when it lands", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const controls = ["tv-create", "tv-scoring-qr", "tv-regenerate", "tv-revoke"];
    const disabled = () =>
      [C1, C2, C3, "wall"].flatMap((k) => controls.flatMap((id) => byId(card(i, k), id).map((el) => Boolean(propsOf(el).disabled))));
    const idle = disabled();
    expect(idle.length, "the controls were counted, not assumed").toBeGreaterThanOrEqual(8);
    expect(idle.every((d) => d === false)).toBe(true);
    click(in_(card(i, C3), "tv-create"));
    const busy = disabled();
    expect(busy).toHaveLength(idle.length);
    expect(busy.every((d) => d === true), "every control waits for the one request").toBe(true);
    await flush();
    expect(disabled().every((d) => d === false)).toBe(true);
  });

  it("a wall row that arrives with the switch on (bad data) still shows no switch and no Private mark", () => {
    browser();
    seedTwoCourtsAndWall(server);
    const bad = listing();
    expect(bad.wall).not.toBeNull();
    bad.wall!.scoring_qr = true;
    const i = renderIsland(ShowOnTvPanel, { competitionId: COMP, initial: bad, scheduleHref: SCHEDULE, competitionPrivate: false }, undefined, { hydrate: true });
    expect(has(card(i, "wall"), "tv-link-url")).toBe(true);
    expect(has(card(i, "wall"), "tv-scoring-qr")).toBe(false);
    expect(has(card(i, "wall"), "tv-private")).toBe(false);
  });
});

describe("the scoring QR switch", () => {
  it("ON patches the link and marks the card Private; OFF patches again and takes the mark away", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const id = server.links.find((l) => l.court_id === C1)!.id;
    toggle(i, C1, true);
    await flush();
    expect(calls("PATCH")).toEqual([{ method: "PATCH", url: `${BASE}/${id}`, json: { scoring_qr: true } }]);
    expect(propsOf(in_(card(i, C1), "tv-scoring-qr")).checked).toBe(true);
    expect(textOf(in_(card(i, C1), "tv-private"))).toBe(en["tvScoringQr.private"]);
    toggle(i, C1, false);
    await flush();
    expect(calls("PATCH").map((c) => c.json)).toEqual([{ scoring_qr: true }, { scoring_qr: false }]);
    expect(propsOf(in_(card(i, C1), "tv-scoring-qr")).checked).toBe(false);
    expect(has(card(i, C1), "tv-private")).toBe(false);
    // The other court's mark was never touched.
    expect(has(card(i, C2), "tv-private")).toBe(true);
  });

  it("shows what the SERVER holds: an ON the server answers OFF to is not shown as ON", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    server.forceOff = true;
    toggle(i, C1, true);
    await flush();
    expect(propsOf(in_(card(i, C1), "tv-scoring-qr")).checked).toBe(false);
    expect(has(card(i, C1), "tv-private")).toBe(false);
  });

  it("the switch answers the tap at once, then settles on the server's answer: a refused ON snaps back, a failed OFF is not kept, a second tap while one is out is ignored", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const checked = (key: string) => propsOf(in_(card(i, key), "tv-scoring-qr")).checked;
    // The server answers OFF to an ON: the tap shows ON at once, the answer then puts it back.
    server.forceOff = true;
    toggle(i, C1, true);
    expect(checked(C1), "shows the tap while the request is out").toBe(true);
    expect(has(card(i, C1), "tv-private"), "the mark is the server's, not the tap's").toBe(false);
    await flush();
    expect(checked(C1), "the server's answer settles it").toBe(false);
    expect(has(card(i, C1), "tv-private")).toBe(false);
    server.forceOff = false;
    // The same tap, accepted: ON at once, the mark when the answer lands.
    toggle(i, C1, true);
    expect(checked(C1)).toBe(true);
    expect(has(card(i, C1), "tv-private")).toBe(false);
    await flush();
    expect(checked(C1)).toBe(true);
    expect(has(card(i, C1), "tv-private")).toBe(true);
    // A request that fails: the tap is not kept (the list is re-read and Court 1 is still ON).
    server.failNext = 500;
    toggle(i, C1, false);
    expect(checked(C1), "the tap shows OFF at once").toBe(false);
    await flush();
    expect(checked(C1), "the failed OFF is not kept").toBe(true);
    expect(byId(i.tree(), "tv-error")).toHaveLength(1);
    // One at a time: a second tap on another card while the first is out is neither shown nor sent.
    server.calls.length = 0;
    toggle(i, C1, false);
    toggle(i, C2, false);
    expect(checked(C2), "Court 2 is still ON: its tap was ignored").toBe(true);
    await flush();
    expect(calls("PATCH"), "one request").toHaveLength(1);
    expect(checked(C1)).toBe(false);
    expect(checked(C2)).toBe(true);
  });

  it("the switch carries its words and its help (named and described), and is a real switch", () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const sw = in_(card(i, C1), "tv-scoring-qr");
    expect(propsOf(sw)).toMatchObject({ type: "checkbox", role: "switch" });
    const text = textOf(card(i, C1));
    expect(text).toContain(en["tvScoringQr.label"]);
    expect(text).toContain(en["tvScoringQr.help"]);
    const helpId = String(propsOf(sw)["aria-describedby"]);
    expect(card(i, C1).some((el) => propsOf(el).id === helpId), "aria-describedby names the help").toBe(true);
  });
});

describe("Regenerate and Revoke", () => {
  it("Regenerate asks first and sends nothing until confirmed; Keep it cancels; the confirm mints a new code", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const before = fieldValue(i, C1);
    const oldId = server.links.find((l) => l.court_id === C1)!.id;
    click(in_(card(i, C1), "tv-regenerate"));
    expect(textOf(in_(card(i, C1), "tv-confirm"))).toContain(en["tvScreens.regenerate.warn"]);
    expect(server.calls, "nothing sent by the first tap").toEqual([]);
    click(in_(card(i, C1), "tv-confirm-keep"));
    expect(has(card(i, C1), "tv-confirm")).toBe(false);
    expect(server.calls).toEqual([]);
    click(in_(card(i, C1), "tv-regenerate"));
    click(in_(card(i, C1), "tv-confirm-yes"));
    await flush();
    expect(calls("POST")).toEqual([{ method: "POST", url: `${BASE}/${oldId}/regenerate`, json: undefined }]);
    const after = fieldValue(i, C1);
    expect(after).not.toBe(before);
    expect(JSON.stringify(i.tree().map((el) => propsOf(el).value))).not.toContain(before);
    expect(has(card(i, C1), "tv-confirm"), "the question closes").toBe(false);
  });

  it("a second Regenerate acts on the NEW link, and a switch tap after it patches the new link", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const codes = [fieldValue(i, C1)];
    for (let n = 0; n < 2; n++) {
      click(in_(card(i, C1), "tv-regenerate"));
      click(in_(card(i, C1), "tv-confirm-yes"));
      await flush();
      codes.push(fieldValue(i, C1));
    }
    expect(new Set(codes).size, "three different codes").toBe(3);
    const regens = calls("POST").map((c) => c.url);
    expect(regens).toHaveLength(2);
    expect(regens[1], "the second regenerate names the link the first one minted").not.toBe(regens[0]);
    const current = server.links.find((l) => l.court_id === C1 && !l.revoked)!;
    toggle(i, C1, true);
    await flush();
    expect(calls("PATCH").map((c) => c.url)).toEqual([`${BASE}/${current.id}`]);
  });

  it("Regenerate keeps Court 2's switch ON (the new link carries it) and its Private mark", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    click(in_(card(i, C2), "tv-regenerate"));
    click(in_(card(i, C2), "tv-confirm-yes"));
    await flush();
    expect(propsOf(in_(card(i, C2), "tv-scoring-qr")).checked).toBe(true);
    expect(has(card(i, C2), "tv-private")).toBe(true);
  });

  it("Revoke asks first; the confirm deletes the link and the card goes back to Show on a TV; the other cards stay", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const id = server.links.find((l) => l.court_id === C2)!.id;
    click(in_(card(i, C2), "tv-revoke"));
    expect(textOf(in_(card(i, C2), "tv-confirm"))).toContain(en["tvScreens.revoke.warn"]);
    expect(server.calls).toEqual([]);
    click(in_(card(i, C2), "tv-confirm-yes"));
    await flush();
    expect(calls("DELETE")).toEqual([{ method: "DELETE", url: `${BASE}/${id}`, json: undefined }]);
    expect(has(card(i, C2), "tv-create")).toBe(true);
    expect(has(card(i, C2), "tv-link-url")).toBe(false);
    expect(has(card(i, C2), "tv-scoring-qr"), "no switch on a card with no screen").toBe(false);
    expect(has(card(i, C2), "tv-private"), "no Private mark on a revoked screen").toBe(false);
    expect(has(card(i, C1), "tv-link-url") && has(card(i, "wall"), "tv-link-url"), "the others still have their screens").toBe(true);
  });

  it("the wall can be regenerated and revoked, and then offered again", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    click(in_(card(i, "wall"), "tv-revoke"));
    click(in_(card(i, "wall"), "tv-confirm-yes"));
    await flush();
    expect(has(card(i, "wall"), "tv-create")).toBe(true);
    click(in_(card(i, "wall"), "tv-create"));
    await flush();
    expect(has(card(i, "wall"), "tv-link-url")).toBe(true);
    expect(has(card(i, "wall"), "tv-scoring-qr")).toBe(false);
  });
});

describe("a failed action", () => {
  it("says so, re-reads the list, and the stale card heals: a screen revoked in another tab, then its switch tapped", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    // Another tab revokes Court 1's screen; this tab still shows it.
    server.links.find((l) => l.court_id === C1)!.revoked = true;
    expect(has(card(i, C1), "tv-scoring-qr")).toBe(true);
    toggle(i, C1, true);
    await flush();
    expect(textOf(in_(i.tree(), "tv-error"))).toBe(en["tvScreens.error"]);
    expect(calls("GET"), "the list was re-read once").toHaveLength(1);
    expect(has(card(i, C1), "tv-create"), "the stale card now says it has no screen").toBe(true);
    expect(has(card(i, C1), "tv-scoring-qr")).toBe(false);
    // The next action clears the notice.
    click(in_(card(i, C1), "tv-create"));
    await flush();
    expect(byId(i.tree(), "tv-error")).toHaveLength(0);
  });

  it("a failed Revoke leaves the screen where the server has it (still live) and the question closed", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    server.failNext = 500;
    click(in_(card(i, C1), "tv-revoke"));
    click(in_(card(i, C1), "tv-confirm-yes"));
    await flush();
    expect(byId(i.tree(), "tv-error")).toHaveLength(1);
    expect(has(card(i, C1), "tv-link-url"), "the server still holds it").toBe(true);
    expect(has(card(i, C1), "tv-confirm")).toBe(false);
  });
});

describe("reading the address, and naming a screen (review I3, m4, m6)", () => {
  it("the address stands in a screen's details once (owner: \"why duplicates?\")", () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    // Open's href is where it leads to, nothing a person reads.
    const read = ([[C1, "CODE0001"], [C2, "CODE0002"], ["wall", "CODE0003"]] as const).map(
      ([key, code]) => renderToStaticMarkup(in_(card(i, key), "tv-details")).replaceAll(/ href="[^"]*"/g, "").split(code).length - 1,
    );
    expect(read).toEqual([1, 1, 1]);
  });

  // I3: at 320 a real field shows ~24 of ~30 characters and truncates before the code, so an organiser cannot read the code to type
  // it on a TV's browser. The box wraps, and has the address without its scheme, the code in bold.
  it("prints the address without its scheme as wrapping text with the code in bold: never truncated, never a field; Copy still copies the full URL", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    browser({ clipboard: { writeText } });
    const i = mount(seedTwoCourtsAndWall);
    let checked = 0;
    for (const [key, code] of [[C1, "CODE0001"], [C2, "CODE0002"], ["wall", "CODE0003"]] as const) {
      const box = boxOf(i, key);
      expect(box.replace(/<[^>]+>/g, ""), `${key}: host and path, no scheme`).toBe(`${TYPED}/tv/${code}`);
      expect([...box.matchAll(/<strong[^>]*>([^<]*)</g)].map((m) => m[1]), `${key}: the code, and only the code, is bold`).toEqual([code]);
      const cls = /^<div[^>]* class="([^"]*)"/.exec(box)![1]!.split(" ");
      expect(cls, `${key}: it wraps rather than truncating`).not.toContain("truncate");
      expect(cls.join(" ")).toMatch(/\[overflow-wrap:anywhere\]|break-all/);
      expect(cls, `${key}: replay never records it`).toContain("ph-no-capture");
      checked++;
    }
    expect(checked, "anti-vacuity: two courts and the wall").toBe(3);
    // Only on a card that HAS a screen.
    expect(has(card(i, C3), "tv-link-url"), "Court 3 has no screen: no address").toBe(false);
    click(in_(card(i, C1), "tv-copy"));
    await flush();
    expect(writeText.mock.calls).toEqual([[`${ORIGIN}/tv/CODE0001`]]);
  });

  // Review (re-review 3): a route that stops ending in the code cannot be split to bold it. The render must not throw: the whole address
  // stands in the box as it is. The pair: with the route as shipped, the code is bold.
  it("a route that no longer ends in the code shows the whole address, with nothing bold (no throw), and Copy still carries it", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    browser({ clipboard: { writeText } });
    const spy = vi.spyOn(routes, "tv").mockImplementation((code: string) => `/tv/${code}/screen`);
    try {
      seedTwoCourtsAndWall(server);
      const html = renderToStaticMarkup(<ShowOnTvPanel competitionId={COMP} initial={listing()} scheduleHref={SCHEDULE} competitionPrivate={false} />);
      expect(html.split('data-testid="tv-link-url"').length - 1, "the three screens are drawn (no throw)").toBe(3);
      expect(html, "the path, whole: the server has no trusted origin").toMatch(/data-testid="tv-link-url"[^>]*>\/tv\/CODE0001\/screen<\/div>/);
      server.links.length = 0;
      server.n = 0;
      const i = mount(seedTwoCourtsAndWall);
      expect(boxOf(i, C1)).not.toContain("<strong");
      expect(fieldValue(i, C1), "the full address").toBe(`${ORIGIN}/tv/CODE0001/screen`);
      click(in_(card(i, C1), "tv-copy"));
      await flush();
      expect(writeText.mock.calls).toEqual([[`${ORIGIN}/tv/CODE0001/screen`]]);
    } finally {
      spy.mockRestore();
    }
    // Restored: the code is bold again.
    server.links.length = 0;
    server.n = 0;
    seedTwoCourtsAndWall(server);
    const back = renderToStaticMarkup(<ShowOnTvPanel competitionId={COMP} initial={listing()} scheduleHref={SCHEDULE} competitionPrivate={false} />);
    expect(back).toMatch(/<strong[^>]*>CODE0001<\/strong>/);
  });

  it("the server's HTML (no origin yet) prints the path with the bold code, and a regenerated screen prints its NEW code", async () => {
    seedTwoCourtsAndWall(server);
    const html = renderToStaticMarkup(<ShowOnTvPanel competitionId={COMP} initial={listing()} scheduleHref={SCHEDULE} competitionPrivate={false} />);
    expect(html).toMatch(/data-testid="tv-link-url"[^>]*>\/tv\/<strong[^>]*>CODE0001<\/strong>/);
    server.links.length = 0;
    server.n = 0;
    browser();
    const i = mount(seedTwoCourtsAndWall);
    click(in_(card(i, C1), "tv-regenerate"));
    click(in_(card(i, C1), "tv-confirm-yes"));
    await flush();
    expect(fieldValue(i, C1), "the text follows the new code").toBe(`${TYPED}/tv/CODE0004`);
  });

  // m4: the switch's accessible name is its label sentence only; the help is its description, never part of the name.
  it("the switch is named by its label sentence alone (aria-labelledby on that span), described by the help", () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    let checked = 0;
    for (const key of [C1, C2]) {
      const els = card(i, key);
      const sw = in_(els, "tv-scoring-qr");
      const nameId = String(propsOf(sw)["aria-labelledby"]);
      const helpId = String(propsOf(sw)["aria-describedby"]);
      expect(nameId, `${key}: a name id is given`).not.toBe("undefined");
      expect(nameId).not.toBe(helpId);
      const named = els.filter((el) => propsOf(el).id === nameId);
      expect(named, `${key}: exactly one element carries the name id`).toHaveLength(1);
      expect(textOf(named[0]), "the name is the label sentence, not label plus help").toBe(en["tvScoringQr.label"]);
      expect(textOf(els.find((el) => propsOf(el).id === helpId))).toBe(en["tvScoringQr.help"]);
      checked++;
    }
    expect(checked).toBe(2);
  });

  // m6: two courts of one name in two venues must not read the same in the field's label or in Open's name.
  it("when a court name repeats across venues the label and Open's name carry the venue; a name that is unique stays as it was", () => {
    browser();
    const C4 = "c0000004-0000-4000-8000-000000000004";
    COURTS.push({ court_id: C4, court_name: "Court 1", venue_name: "North Hall" });
    try {
      const i = mount((s) => {
        mint("court", C1, false);
        mint("court", C2, false);
        mint("court", C4, false);
        expect(s.links).toHaveLength(3);
      });
      const labelOf = (key: string) => {
        const els = card(i, key);
        const { labelledBy } = propsOf(in_(els, "tv-link-url"));
        return textOf(els.filter((el) => propsOf(el).id === labelledBy));
      };
      expect(labelOf(C1)).toBe(tRuntime(en, "tvScreens.linkLabel", { name: "Court 1 \u00b7 Harbour Vale SC" }));
      expect(labelOf(C4)).toBe(tRuntime(en, "tvScreens.linkLabel", { name: "Court 1 \u00b7 North Hall" }));
      expect(propsOf(in_(card(i, C1), "tv-open"))["aria-label"]).toBe(tRuntime(en, "tvScreens.openAria", { name: "Court 1 \u00b7 Harbour Vale SC" }));
      expect(propsOf(in_(card(i, C4), "tv-open"))["aria-label"]).toBe(tRuntime(en, "tvScreens.openAria", { name: "Court 1 \u00b7 North Hall" }));
      expect(labelOf(C2), "Court 2 is the only Court 2: its name alone").toBe(tRuntime(en, "tvScreens.linkLabel", { name: "Court 2" }));
    } finally {
      COURTS.pop();
    }
    expect(COURTS, "the shared list is restored").toHaveLength(3);
  });
});

describe("Open, Copy and the QR of the screen's address", () => {
  it("Open is the screen's address in a new tab, named for its screen", () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const open = in_(card(i, C1), "tv-open");
    expect(propsOf(open)).toMatchObject({ href: `${ORIGIN}/tv/CODE0001`, target: "_blank" });
    expect(String(propsOf(open).rel)).toContain("noopener");
    expect(classOf(open), "the href holds the screen's address: replay never records it").toContain("ph-no-capture");
    expect(propsOf(open)["aria-label"]).toBe(tRuntime(en, "tvScreens.openAria", { name: "Court 1" }));
    // The wall's Open names the wall, not a court.
    expect(propsOf(in_(card(i, "wall"), "tv-open"))["aria-label"]).toBe(tRuntime(en, "tvScreens.openAria", { name: en["tvScreens.wall.title"] }));
  });

  it("Copy puts the address on the clipboard, says Link copied, and announces it", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    browser({ clipboard: { writeText } });
    const i = mount(seedTwoCourtsAndWall);
    expect(textOf(in_(card(i, C1), "tv-copy"))).toBe(en["tvScreens.copy"]);
    click(in_(card(i, C1), "tv-copy"));
    await flush();
    expect(writeText.mock.calls).toEqual([[`${ORIGIN}/tv/CODE0001`]]);
    expect(textOf(in_(card(i, C1), "tv-copy"))).toBe(en["tvScreens.copied"]);
    expect(textOf(in_(i.tree(), "tv-copy-status"))).toBe(en["tvScreens.copied"]);
    expect(textOf(in_(card(i, C2), "tv-copy")), "the other card's button is unchanged").toBe(en["tvScreens.copy"]);
  });

  it("with no clipboard it selects the address instead and never says Link copied", async () => {
    const node = { focus: vi.fn() };
    const selectAllChildren = vi.fn();
    const getElementById = vi.fn((id: string) => (id === propsOf(in_(card(i, C1), "tv-link-url")).id ? node : null));
    browser({}, { getElementById });
    vi.stubGlobal("window", { location: { origin: ORIGIN }, getSelection: () => ({ selectAllChildren }) });
    const i = mount(seedTwoCourtsAndWall);
    click(in_(card(i, C1), "tv-copy"));
    await flush();
    expect(node.focus).toHaveBeenCalledTimes(1);
    expect(selectAllChildren.mock.calls, "all of the box, whatever is in it").toEqual([[node]]);
    expect(textOf(in_(card(i, C1), "tv-copy"))).toBe(en["tvScreens.copy"]);
    expect(textOf(in_(i.tree(), "tv-copy-status"))).toBe("");
  });

  it("a refusing clipboard selects the address too", async () => {
    const node = { focus: vi.fn() };
    const selectAllChildren = vi.fn();
    browser({ clipboard: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) } }, { getElementById: () => node });
    vi.stubGlobal("window", { location: { origin: ORIGIN }, getSelection: () => ({ selectAllChildren }) });
    const i = mount(seedTwoCourtsAndWall);
    click(in_(card(i, C1), "tv-copy"));
    await flush();
    expect(selectAllChildren.mock.calls).toEqual([[node]]);
    expect(textOf(in_(card(i, C1), "tv-copy"))).toBe(en["tvScreens.copy"]);
  });

  it("Show QR draws the SCREEN's address (never a score link), sensitive; Hide closes it; a second opening draws nothing new", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const toggleQr = () => in_(card(i, C2), "tv-qr-toggle");
    expect(propsOf(toggleQr())["aria-expanded"]).toBe(false);
    expect(textOf(toggleQr())).toBe(en["tvScreens.showQr"]);
    expect(has(card(i, C2), "tv-qr")).toBe(false);
    click(toggleQr());
    expect(propsOf(toggleQr())["aria-expanded"]).toBe(true);
    expect(textOf(toggleQr())).toBe(en["tvScreens.hideQr"]);
    expect(card(i, C2).filter((el) => el.type === SeaznQrPlaceholder), "the frame holds the place while it draws").toHaveLength(1);
    await flush();
    expect(seaznQr.renderSeaznQr.mock.calls).toEqual([[`${ORIGIN}/tv/CODE0002`]]);
    expect(seaznQr.renderSeaznQr.mock.calls[0]![0]).not.toMatch(/\/score\/|\/app\//);
    const img = card(i, C2).filter((el) => el.type === SeaznQrImage);
    expect(img).toHaveLength(1);
    expect(propsOf(img[0]!)).toMatchObject({ qr: SYMBOL, alt: en["tvScreens.qrAlt"], sensitive: true, maxSize: PHONE_HANDOVER_QR_MAX_PX });
    expect(classOf(in_(card(i, C2), "tv-qr"))).toContain("ph-no-capture");
    // The other cards' QRs are closed.
    expect(has(card(i, C1), "tv-qr")).toBe(false);
    click(toggleQr());
    expect(has(card(i, C2), "tv-qr")).toBe(false);
    click(toggleQr());
    await flush();
    expect(seaznQr.renderSeaznQr, "the symbol is kept").toHaveBeenCalledTimes(1);
    expect(card(i, C2).filter((el) => el.type === SeaznQrImage)).toHaveLength(1);
  });

  it("Regenerate closes the open QR, and opening it again draws the NEW code's address", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    click(in_(card(i, C1), "tv-qr-toggle"));
    await flush();
    click(in_(card(i, C1), "tv-regenerate"));
    click(in_(card(i, C1), "tv-confirm-yes"));
    await flush();
    expect(has(card(i, C1), "tv-qr"), "the old symbol is not left under the new code").toBe(false);
    click(in_(card(i, C1), "tv-qr-toggle"));
    await flush();
    const drawn = seaznQr.renderSeaznQr.mock.calls.map((c) => c[0]);
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toBe(`${ORIGIN}/tv/${server.links.find((l) => l.court_id === C1 && !l.revoked)!.code}`);
    expect(drawn[1]).not.toBe(drawn[0]);
  });

  it("Revoke then Show on a TV again: the card comes back with its QR closed, not an open frame waiting on a symbol that was never asked for", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    click(in_(card(i, C1), "tv-qr-toggle"));
    await flush();
    expect(has(card(i, C1), "tv-qr")).toBe(true);
    click(in_(card(i, C1), "tv-revoke"));
    click(in_(card(i, C1), "tv-confirm-yes"));
    await flush();
    click(in_(card(i, C1), "tv-create"));
    await flush();
    expect(has(card(i, C1), "tv-link-url")).toBe(true);
    expect(has(card(i, C1), "tv-qr"), "no open frame").toBe(false);
    expect(propsOf(in_(card(i, C1), "tv-qr-toggle"))["aria-expanded"]).toBe(false);
  });

  it("each address has its label, tied by id (a screen reader names it for its screen), and the keyboard comes to it", () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    let checked = 0;
    for (const k of [C1, C2, "wall"]) {
      const els = card(i, k);
      const { labelledBy } = propsOf(in_(els, "tv-link-url"));
      expect(textOf(els.filter((el) => propsOf(el).id === labelledBy)), `a label for ${k}'s address`).toMatch(/^Screen link for ./);
      expect(boxOf(i, k)).toContain(` aria-labelledby="${String(labelledBy)}"`);
      expect(boxOf(i, k)).toMatch(/^<div[^>]* role="textbox" aria-readonly="true"[^>]* tabindex="0"/);
      checked += 1;
    }
    expect(checked).toBe(3);
  });

  it("a QR that fails to draw closes its toggle again (no empty card), and the next tap tries again", async () => {
    browser();
    seaznQr.renderSeaznQr.mockRejectedValueOnce(new Error("chunk failed to load"));
    const i = mount(seedTwoCourtsAndWall);
    click(in_(card(i, C1), "tv-qr-toggle"));
    await flush();
    expect(has(card(i, C1), "tv-qr")).toBe(false);
    expect(propsOf(in_(card(i, C1), "tv-qr-toggle"))["aria-expanded"]).toBe(false);
    click(in_(card(i, C1), "tv-qr-toggle"));
    await flush();
    expect(card(i, C1).filter((el) => el.type === SeaznQrImage)).toHaveLength(1);
    expect(seaznQr.renderSeaznQr).toHaveBeenCalledTimes(2);
  });
});

describe("the words", () => {
  it("the three scoring-QR sentences are the brief's, verbatim, in the shared namespace the quick-match sheet reuses", () => {
    expect(en["tvScoringQr.label"]).toBe("Score from a phone by scanning the QR");
    expect(en["tvScoringQr.help"]).toBe("The TV shows a QR code. Anyone who can see the screen can scan it and score this match. Untick to show the score only.");
    expect(en["tvScoringQr.private"]).toBe("Private: anyone with this screen can score");
  });
});

// ---- the slideshow card (hall TV slideshow, Task 7) ------------------------------------------------------------------------------
describe("the slideshow card", () => {
  const seedSlideshow = (ticks: string[] | null = null) => {
    mint("wall", null, false);
    return mint("slideshow", null, false, ticks);
  };
  /** The boxes of the slideshow card, in the order the page shows them. */
  const boxes = (i: Island): ReactElement[] => byId(card(i, "slideshow"), "tv-division");
  const checkedOf = (i: Island): boolean[] => boxes(i).map((b) => Boolean(propsOf(b).checked));
  const flip = (box: ReactElement, on: boolean) =>
    (propsOf(box).onChange as (e: { currentTarget: { checked: boolean } }) => unknown)({ currentTarget: { checked: on } });
  const patches = () => calls("PATCH").map((c) => c.json);

  it("with no link: the card, its words and one Show on a TV, and no box, no switch, no address", () => {
    browser();
    const i = mount();
    const els = card(i, "slideshow");
    expect(textOf(walk(in_(els, "tv-slideshow-title")))).toBe(en["tvScreens.slideshow.title"]);
    expect(has(els, "tv-create")).toBe(true);
    for (const id of ["tv-division", "tv-scoring-qr", "tv-link-url", "tv-regenerate", "tv-revoke", "tv-private"]) expect(has(els, id), id).toBe(false);
  });

  it("Show on a TV posts a slideshow (no court); the card then shows its address with EVERY division ticked, in the order the panel was given, and no switch", async () => {
    browser();
    const i = mount((s) => {
      mint("wall", null, false);
      expect(s.links).toHaveLength(1);
    });
    click(in_(card(i, "slideshow"), "tv-create"));
    await flush();
    expect(calls("POST")).toEqual([{ method: "POST", url: BASE, json: { kind: "slideshow" } }]);
    expect(fieldValue(i, "slideshow")).toBe(`${TYPED}/tv/CODE0002`);
    expect(boxes(i)).toHaveLength(DIVISIONS.length);
    expect(checkedOf(i), "a new slideshow shows every division").toEqual([true, true, true]);
    expect(boxes(i).map((b) => String(propsOf(b)["data-division-id"])), "the order of `divisions`").toEqual(DIVISIONS.map((d) => d.id));
    const els = card(i, "slideshow");
    expect(has(els, "tv-scoring-qr"), "no scoring switch on a slideshow").toBe(false);
    expect(has(els, "tv-private"), "and nothing to mark private").toBe(false);
  });

  it("every box is named by its division: a label wrapping the box and the division's own name", () => {
    browser();
    seedSlideshow();
    const i = mount((s) => {
      expect(s.links.length).toBeGreaterThan(0);
    });
    const els = card(i, "slideshow");
    const labels = els.filter((el) => el.type === "label" && walk(el).some((c) => propsOf(c)["data-testid"] === "tv-division"));
    expect(labels, "one label per box").toHaveLength(DIVISIONS.length);
    expect(labels.map((l) => textOf(l))).toEqual(DIVISIONS.map((d) => d.name));
    const fieldset = els.find((el) => el.type === "fieldset");
    expect(fieldset, "the boxes are one group").toBeDefined();
    expect(textOf(walk(fieldset).find((el) => el.type === "legend"))).toBe(en["tvScreens.slideshow.divisions"]);
  });

  it("all ticked sends null; unticking one sends the REST; ticking it back is all ticked again and sends null (the sequence, not one tap)", async () => {
    browser();
    const i = mount(() => void seedSlideshow());
    const id = server.links.find((l) => l.kind === "slideshow")!.id;
    flip(boxes(i)[1]!, false);
    await flush();
    expect(calls("PATCH")).toEqual([{ method: "PATCH", url: `${BASE}/${id}`, json: { division_ids: [D1, D3] } }]);
    expect(checkedOf(i), "the server's answer is what is drawn").toEqual([true, false, true]);
    flip(boxes(i)[0]!, false);
    await flush();
    expect(patches()).toEqual([{ division_ids: [D1, D3] }, { division_ids: [D3] }]);
    expect(checkedOf(i)).toEqual([false, false, true]);
    flip(boxes(i)[0]!, true);
    flip(boxes(i)[0]!, true); // a second tap while the first is out is nothing
    await flush();
    expect(patches()).toEqual([{ division_ids: [D1, D3] }, { division_ids: [D3] }, { division_ids: [D1, D3] }]);
    flip(boxes(i)[1]!, true);
    await flush();
    expect(patches().at(-1), "every box ticked is `null`, which also shows a division added later").toEqual({ division_ids: null });
    expect(checkedOf(i)).toEqual([true, true, true]);
    expect(server.links.find((l) => l.kind === "slideshow")!.ticks, "the server holds null").toBeNull();
  });

  it("the ticks are read back from the link: a stored list shows exactly those boxes ticked", () => {
    browser();
    const i = mount(() => void seedSlideshow([D3, D1]));
    expect(checkedOf(i)).toEqual([true, false, true]);
  });

  it("a tab that was stale at Show on a TV gets the slideshow that already exists WITH its ticks, not a fresh all-ticked one (the create is idempotent, so the answer alone cannot say)", async () => {
    browser();
    const i = mount(); // the page was drawn before anyone made a slideshow
    expect(has(card(i, "slideshow"), "tv-division"), "premise: no boxes yet").toBe(false);
    mint("slideshow", null, false, [D1, D2]); // another tab made it and ticked two divisions
    click(in_(card(i, "slideshow"), "tv-create"));
    await flush();
    expect(calls("POST")).toHaveLength(1);
    expect(checkedOf(i), "the boxes are the server's ticks").toEqual([true, true, false]);
    expect(patches(), "and nothing was written to get there").toEqual([]);
    expect(fieldValue(i, "slideshow"), "the link is the existing one").toBe(`${TYPED}/tv/CODE0001`);
  });

  it("the help line is true of what is STORED: null says a later division is shown too; a list, even one that names every current division, says it is not until ticked", async () => {
    browser();
    const help = (i: Island) => textOf(in_(card(i, "slideshow"), "tv-divisions-help"));
    const shownToo = en["tvScreens.slideshow.divisionsHelp"];
    const notShown = en["tvScreens.slideshow.divisionsFixed"];
    expect(shownToo, "premise: the two sentences differ").not.toBe(notShown);
    let checked = 0;
    for (const [name, ticks, boxesTicked, want] of [
      ["every division, as null", null, [true, true, true], shownToo],
      ["a list of some", [D1, D2], [true, true, false], notShown],
      ["a list naming every current division", [D1, D2, D3], [true, true, true], notShown],
      ["a list naming every current division and one archived since", [D1, D2, D3, GONE], [true, true, true], notShown],
    ] as const) {
      server.links.length = 0;
      const i = mount(() => void seedSlideshow(ticks as string[] | null));
      expect(checkedOf(i), name).toEqual(boxesTicked);
      expect(help(i), name).toBe(want);
      checked++;
    }
    expect(checked, "anti-vacuity: four stored shapes checked").toBe(4);
    // The sequence: from a list that names everything, a tap that leaves every box ticked stores null, and the line follows the store.
    server.links.length = 0;
    const i = mount(() => void seedSlideshow([D1, D2, D3]));
    flip(boxes(i)[0]!, false);
    await flush();
    flip(boxes(i)[0]!, true);
    await flush();
    expect(patches().at(-1)).toEqual({ division_ids: null });
    expect(help(i), "back to null: the later division is shown again").toBe(shownToo);
  });

  it("the LAST ticked box is locked: it is disabled, and a change on it sends nothing (the two guards, each on its own)", async () => {
    browser();
    const i = mount(() => void seedSlideshow([D2]));
    expect(checkedOf(i)).toEqual([false, true, false]);
    expect(boxes(i).map((b) => Boolean(propsOf(b).disabled)), "only the lone ticked box is locked").toEqual([false, true, false]);
    expect(textOf(in_(card(i, "slideshow"), "tv-divisions-last")), "and it says why").toBe(en["tvScreens.slideshow.last"]);
    flip(boxes(i)[1]!, false); // a handler reached some other way than a click
    await flush();
    expect(calls("PATCH"), "nothing was sent for it").toHaveLength(0);
    expect(checkedOf(i)).toEqual([false, true, false]);
    // Pair: with two ticked, neither is locked and no hint is drawn.
    flip(boxes(i)[0]!, true);
    await flush();
    expect(patches()).toEqual([{ division_ids: [D1, D2] }]);
    expect(boxes(i).map((b) => Boolean(propsOf(b).disabled))).toEqual([false, false, false]);
    expect(has(card(i, "slideshow"), "tv-divisions-last")).toBe(false);
  });

  it("only ids of `divisions` are ever sent: a stored id for a division since archived is dropped, not echoed", async () => {
    browser();
    const i = mount(() => void seedSlideshow([D1, D2, GONE]));
    expect(checkedOf(i), "the archived id is no box, so it ticks nothing").toEqual([true, true, false]);
    flip(boxes(i)[1]!, false);
    await flush();
    expect(patches()).toEqual([{ division_ids: [D1] }]);
    expect(JSON.stringify(patches())).not.toContain(GONE);
  });

  it("a stored list that holds ONLY archived divisions ticks nothing and locks nothing; ticking one sends just that one", async () => {
    browser();
    const i = mount(() => void seedSlideshow([GONE]));
    expect(checkedOf(i)).toEqual([false, false, false]);
    expect(boxes(i).every((b) => propsOf(b).disabled === false)).toBe(true);
    flip(boxes(i)[2]!, true);
    await flush();
    expect(patches()).toEqual([{ division_ids: [D3] }]);
  });

  it("shows what the SERVER holds, not what was tapped: a refused untick snaps back, and a failed one re-reads the list", async () => {
    browser();
    const i = mount(() => void seedSlideshow());
    server.holdTicks = true;
    flip(boxes(i)[0]!, false);
    await flush();
    expect(checkedOf(i), "the server kept every division: so does the card").toEqual([true, true, true]);
    server.holdTicks = false;
    server.failNext = 422;
    flip(boxes(i)[0]!, false);
    await flush();
    expect(has(i.tree(), "tv-error")).toBe(true);
    expect(calls("GET").length, "a failed action re-reads the list").toBeGreaterThanOrEqual(1);
    expect(checkedOf(i)).toEqual([true, true, true]);
  });

  it("while a request is out every box waits with the rest of the controls, and the tapped box answers at once", async () => {
    browser();
    const i = mount(() => void seedSlideshow());
    flip(boxes(i)[0]!, false);
    expect(boxes(i).map((b) => Boolean(propsOf(b).disabled)), "every box waits").toEqual([true, true, true]);
    expect(checkedOf(i), "the tapped box shows as tapped before the answer").toEqual([false, true, true]);
    await flush();
    expect(boxes(i).every((b) => propsOf(b).disabled === false)).toBe(true);
    expect(checkedOf(i)).toEqual([false, true, true]);
  });

  it("Regenerate keeps the ticks on the NEW link; Revoke takes the boxes away; a fresh Show on a TV starts with every division ticked again", async () => {
    browser();
    const i = mount(() => void seedSlideshow([D1, D3]));
    click(in_(card(i, "slideshow"), "tv-regenerate"));
    click(in_(card(i, "slideshow"), "tv-confirm-yes"));
    await flush();
    expect(fieldValue(i, "slideshow"), "a new code").toBe(`${TYPED}/tv/CODE0003`);
    expect(checkedOf(i), "the new link carries the ticks").toEqual([true, false, true]);
    click(in_(card(i, "slideshow"), "tv-revoke"));
    click(in_(card(i, "slideshow"), "tv-confirm-yes"));
    await flush();
    expect(has(card(i, "slideshow"), "tv-create")).toBe(true);
    expect(boxes(i)).toHaveLength(0);
    click(in_(card(i, "slideshow"), "tv-create"));
    await flush();
    expect(checkedOf(i), "a new slideshow shows every division").toEqual([true, true, true]);
    // The patches that follow act on the NEW link, not the retired one.
    flip(boxes(i)[0]!, false);
    await flush();
    const latest = server.links.filter((l) => l.kind === "slideshow" && !l.revoked);
    expect(latest).toHaveLength(1);
    expect(calls("PATCH").at(-1)!.url).toBe(`${BASE}/${latest[0]!.id}`);
  });

  // Capture review, 2026-12-13: a PUBLIC competition's card said "even if this competition is private". Only a private competition gets that
  // clause (and the "until you revoke the link" that goes with it: revoking this link hides nothing a public competition shows anyway).
  it("the card names who can see it, with and without a link: the plain sentence for a competition anyone can read, the private one only for a private one", () => {
    browser();
    let checked = 0;
    for (const competitionPrivate of [false, true]) {
      for (const seed of [() => {}, () => void seedSlideshow()]) {
        server.links.length = 0;
        server.n = 0;
        const i = mount(seed, { competitionPrivate });
        const reach = textOf(in_(card(i, "slideshow"), "tv-slideshow-reach"));
        const where = `${competitionPrivate ? "private" : "public"}, ${server.links.length === 0 ? "no link yet" : "with a link"}`;
        expect(reach, where).toBe(en[competitionPrivate ? "tvScreens.slideshow.reachPrivate" : "tvScreens.slideshow.reach"]);
        // The facts, typed from the brief (not read back from the dictionary): every table, bracket and result; player names follow the
        // privacy settings. A private competition is also told it is shown anyway, and until when.
        expect(reach, where).toMatch(/every table, bracket and result/);
        expect(reach, where).toMatch(/privacy settings/);
        if (competitionPrivate) {
          expect(reach, where).toMatch(/even if this competition is private/);
          expect(reach, where).toMatch(/until you revoke/);
        } else {
          expect(reach, `${where}: a public competition is not told it is private`).not.toMatch(/private/i);
          expect(reach, `${where}: nor that revoking hides it`).not.toMatch(/revoke/i);
        }
        checked++;
      }
    }
    expect(checked, "anti-vacuity: two visibilities, with and without a link").toBe(4);
    expect(en["tvScreens.slideshow.reach"], "the two sentences are two").not.toBe(en["tvScreens.slideshow.reachPrivate"]);
  });

  it("the server's HTML carries the same sentence for each state (the first paint is the one a person reads)", () => {
    for (const competitionPrivate of [false, true]) {
      const html = renderToStaticMarkup(<ShowOnTvPanel competitionId={COMP} initial={listing()} scheduleHref={SCHEDULE} competitionPrivate={competitionPrivate} />);
      const mark = html.indexOf('data-testid="tv-slideshow-reach"');
      expect(mark, "premise: the reach line is drawn").toBeGreaterThan(-1);
      const line = html.slice(mark, html.indexOf("</p>", mark)).replace(/&#x27;/g, "'");
      const words = en[competitionPrivate ? "tvScreens.slideshow.reachPrivate" : "tvScreens.slideshow.reach"];
      expect(line, competitionPrivate ? "private" : "public").toContain(words);
      expect(line.includes("even if this competition is private"), competitionPrivate ? "private" : "public").toBe(competitionPrivate);
    }
  });

  it("no scoring QR switch on the slideshow card in the server's HTML either, and the wall and slideshow cards sit beside the courts'", () => {
    seedSlideshow();
    mint("court", C1, true);
    const html = renderToStaticMarkup(<ShowOnTvPanel competitionId={COMP} initial={listing()} scheduleHref={SCHEDULE} competitionPrivate={false} />);
    // The slideshow is the last card on the page, so its markup is everything from its own opening tag (a nested `<li>` per division
    // would end a lazy match early).
    const at = html.indexOf('data-testid="tv-slideshow"');
    expect(at, "the slideshow card is drawn").toBeGreaterThan(-1);
    const slideshow = html.slice(at);
    expect(html.indexOf('data-testid="tv-court"', at), "and no court card follows it").toBe(-1);
    expect(slideshow).not.toContain('data-testid="tv-scoring-qr"');
    expect(slideshow).not.toContain(en["tvScoringQr.label"]);
    expect(slideshow).toContain('data-testid="tv-division"');
    expect((slideshow!.match(/data-testid="tv-division"/g) ?? []).length).toBe(DIVISIONS.length);
    expect(html, "positive pair: the court's own card does carry the switch").toContain('data-testid="tv-scoring-qr"');
    // Its address is in a box replay never records, like every screen's.
    expect(/<div[^>]*data-testid="tv-link-url"[^>]*>/.exec(slideshow!)?.[0]).toMatch(/class="[^"]*\bph-no-capture\b/);
  });

  it("a competition with no division yet says so in the card and offers no box", () => {
    browser();
    seedSlideshow();
    const initial: TvScreens = { ...listing(), divisions: [] };
    const i = renderIsland(ShowOnTvPanel, { competitionId: COMP, initial, scheduleHref: SCHEDULE, competitionPrivate: false }, undefined, { hydrate: true });
    expect(boxes(i)).toHaveLength(0);
    expect(textOf(in_(card(i, "slideshow"), "tv-divisions-empty"))).toBe(en["tvScreens.slideshow.noDivisions"]);
  });
});

// ---- the list (owner, 2026-12-13: Option B, the Screens page is one list of collapsed rows) ----------------------------------------
// A row that has a screen is a disclosure button over its details; a row that has none is a row with "Show on a TV" on it. The details
// stay in the tree, `hidden`, while collapsed: the id `aria-controls` names always exists, and what is in them (an open QR) survives.
const rowToggle = (i: Island, key: string) => in_(card(i, key), "tv-row-toggle");
const rowDetails = (i: Island, key: string) => in_(card(i, key), "tv-details");
const expanded = (i: Island, key: string) => propsOf(rowToggle(i, key))["aria-expanded"];
const hiddenDetails = (i: Island, key: string) => propsOf(rowDetails(i, key)).hidden;
const press = async (el: ReactElement) => {
  click(el);
  await flush();
};
const seedRows = (s: typeof server) => {
  seedTwoCourtsAndWall(s);
  mint("slideshow", null, false);
};

describe("the list: a collapsed row per screen, its details under it", () => {
  it("the server's HTML: every row with a screen is a collapsed disclosure button, and the id it controls is the hidden details", () => {
    seedRows(server);
    const html = renderToStaticMarkup(<ShowOnTvPanel competitionId={COMP} initial={listing()} scheduleHref={SCHEDULE} competitionPrivate={false} />);
    const toggles = [...html.matchAll(/<button[^>]*data-testid="tv-row-toggle"[^>]*>/g)].map((m) => m[0]);
    expect(toggles, "two courts, the wall and the slideshow have a screen").toHaveLength(4);
    let paired = 0;
    for (const t of toggles) {
      expect(t, t).toContain('type="button"');
      expect(t, t).toContain('aria-expanded="false"');
      const controls = /aria-controls="([^"]+)"/.exec(t)?.[1];
      expect(controls, "the toggle names what it opens").toBeTruthy();
      const details = new RegExp(`<div[^>]*id="${controls!.replace(/[:]/g, "\\:")}"[^>]*>`).exec(html)?.[0];
      expect(details, `the id ${controls} exists in the page`).toBeDefined();
      expect(details, "collapsed: the attribute that takes it out of the page").toMatch(/\shidden(=""|\s|>)/);
      paired++;
    }
    expect(paired, "anti-vacuity: four toggles were paired with their details").toBe(4);
  });

  it("a row with no screen has no toggle and no details: Show on a TV is on the row itself, and the slideshow's reach is said there too", () => {
    browser();
    const i = mount(seedTwoCourtsAndWall); // Court 3 and the slideshow have none
    for (const key of [C3, "slideshow"]) {
      expect(has(card(i, key), "tv-row-toggle"), `${key}: nothing to open`).toBe(false);
      expect(has(card(i, key), "tv-details"), `${key}: no details`).toBe(false);
      expect(has(card(i, key), "tv-create"), `${key}: Show on a TV is on the row`).toBe(true);
      expect(textOf(in_(card(i, key), "tv-row-address")), `${key}: the address slot says so`).toBe(en["tvScreens.none"]);
    }
    expect(textOf(in_(card(i, "slideshow"), "tv-slideshow-reach")), "said before the link exists").toBe(en["tvScreens.slideshow.reach"]);
    server.links.length = 0;
    server.n = 0;
    const hidden = mount(seedTwoCourtsAndWall, { competitionPrivate: true });
    expect(textOf(in_(card(hidden, "slideshow"), "tv-slideshow-reach")), "and the private one, before the link exists too").toBe(en["tvScreens.slideshow.reachPrivate"]);
    // And never inside a details region: no row hides its way to a screen behind a tap.
    let regions = 0;
    for (const key of [C1, C2, "wall"]) {
      const inside = walk(rowDetails(i, key));
      expect(inside.some((el) => propsOf(el)["data-testid"] === "tv-create"), `${key}: no Show on a TV inside the details`).toBe(false);
      regions++;
    }
    expect(regions, "anti-vacuity: three details regions were searched").toBe(3);
  });

  it("the collapsed row says the court, the venue, the short address and a status; Private is a status of its own", () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    const row = (key: string) => textOf(rowToggle(i, key));
    expect(row(C1)).toContain(tRuntime(en, "tvScreens.court.title", { court: "Court 1" }));
    expect(row(C1)).toContain("Harbour Vale SC");
    expect(textOf(in_(card(i, C1), "tv-row-address")), "the path of the screen, not the page's origin").toBe("/tv/CODE0001");
    expect(String(propsOf(in_(card(i, C1), "tv-row-address")).className), "an address replay never records").toMatch(/\bph-no-capture\b/);
    expect(textOf(in_(card(i, C1), "tv-row-status"))).toBe(en["tvScreens.status.on"]);
    expect(propsOf(in_(card(i, C1), "tv-row-status"))["data-private"]).toBe("false");
    expect(textOf(in_(card(i, C2), "tv-row-status")), "Court 2's scoring QR is on").toBe(en["tvScreens.status.private"]);
    expect(propsOf(in_(card(i, C2), "tv-row-status"))["data-private"]).toBe("true");
    expect(textOf(in_(card(i, "wall"), "tv-row-status")), "a wall is never private").toBe(en["tvScreens.status.on"]);
    expect(en["tvScreens.status.on"], "premise: the two statuses are different words").not.toBe(en["tvScreens.status.private"]);
  });

  it("a tap opens the row and the next closes it; the other rows are not touched", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    expect([C1, C2, "wall"].map((k) => expanded(i, k)), "all collapsed on first paint").toEqual([false, false, false]);
    expect([C1, C2, "wall"].map((k) => hiddenDetails(i, k))).toEqual([true, true, true]);
    await press(rowToggle(i, C1));
    expect(expanded(i, C1)).toBe(true);
    expect(hiddenDetails(i, C1), "open: the details are shown").toBe(false);
    expect([expanded(i, C2), expanded(i, "wall")], "the others stay collapsed").toEqual([false, false]);
    expect([hiddenDetails(i, C2), hiddenDetails(i, "wall")]).toEqual([true, true]);
    await press(rowToggle(i, C2)); // more than one row may be open at once
    expect([expanded(i, C1), expanded(i, C2)]).toEqual([true, true]);
    await press(rowToggle(i, C1));
    expect(expanded(i, C1), "the second tap closes it").toBe(false);
    expect(hiddenDetails(i, C1)).toBe(true);
    expect(expanded(i, C2), "and Court 2's stays open").toBe(true);
    await press(rowToggle(i, C1));
    expect(expanded(i, C1), "a third tap opens it again").toBe(true);
  });

  it("collapsing keeps what the details held: an open QR is still there when the row is opened again", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    await press(rowToggle(i, C1));
    await press(in_(card(i, C1), "tv-qr-toggle"));
    expect(has(card(i, C1), "tv-qr")).toBe(true);
    await press(rowToggle(i, C1));
    expect(hiddenDetails(i, C1)).toBe(true);
    await press(rowToggle(i, C1));
    expect(hiddenDetails(i, C1)).toBe(false);
    expect(has(card(i, C1), "tv-qr"), "the QR was not thrown away by the collapse").toBe(true);
  });

  it("a row you have just made a screen for opens by itself, whatever kind it is; the rest stay collapsed", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    await press(in_(card(i, C3), "tv-create"));
    expect(expanded(i, C3), "the new court screen is open").toBe(true);
    expect(hiddenDetails(i, C3)).toBe(false);
    expect([expanded(i, C1), expanded(i, C2), expanded(i, "wall")], "nothing else moved").toEqual([false, false, false]);
    await press(in_(card(i, "slideshow"), "tv-create"));
    expect(expanded(i, "slideshow"), "the new slideshow is open").toBe(true);
    expect(has(card(i, "slideshow"), "tv-division"), "with its ticks in the details").toBe(true);
  });

  it("and so does a new wall, while the court that had its screen before stays collapsed", async () => {
    browser();
    const i = mount(() => {
      mint("court", C1, false);
    });
    await press(in_(card(i, "wall"), "tv-create"));
    expect(expanded(i, "wall"), "the new wall is open").toBe(true);
    expect(expanded(i, C1)).toBe(false);
  });

  it("a sequence: revoke takes the toggle away, the next Show on a TV opens the row again, and a regenerate or a failed action leaves rows as they were", async () => {
    browser();
    const i = mount(seedTwoCourtsAndWall);
    await press(rowToggle(i, C1));
    await press(in_(card(i, C1), "tv-regenerate"));
    await press(in_(card(i, C1), "tv-confirm-yes"));
    expect(expanded(i, C1), "a regenerate keeps the row open").toBe(true);
    expect(expanded(i, C2), "and the other row collapsed").toBe(false);
    // A refused toggle re-reads the whole list: which rows are open is the organiser's, not the server's.
    server.failNext = 500;
    toggle(i, C1, true);
    await flush();
    expect(expanded(i, C1), "a failed action and its re-read keep the open row open").toBe(true);
    expect(expanded(i, C2), "and the collapsed one collapsed").toBe(false);
    await press(in_(card(i, C1), "tv-revoke"));
    await press(in_(card(i, C1), "tv-confirm-yes"));
    expect(has(card(i, C1), "tv-row-toggle"), "a revoked row has nothing to open").toBe(false);
    expect(has(card(i, C1), "tv-create")).toBe(true);
    await press(in_(card(i, C1), "tv-create"));
    expect(expanded(i, C1), "a new screen on that court opens it again").toBe(true);
  });
});

describe("the slideshow words", () => {
  it("every language has every slideshow card key, and the plain sentence is not the English one outside English", async () => {
    const keys = Object.keys(en).filter((k) => k.startsWith("tvScreens.slideshow."));
    expect(keys.length, "the keys were counted").toBeGreaterThanOrEqual(8);
    expect(keys, "both sentences are here").toEqual(expect.arrayContaining(["tvScreens.slideshow.reach", "tvScreens.slideshow.reachPrivate"]));
    let checked = 0;
    for (const lang of ["es", "fr", "nl"]) {
      const dict = (await import(`@/dictionaries/${lang}/ui.json`)).default as Record<string, string>;
      for (const k of keys) {
        expect(dict[k], `${lang} ${k}`).toBeTruthy();
        checked++;
      }
      for (const key of ["tvScreens.slideshow.reach", "tvScreens.slideshow.reachPrivate"]) {
        expect(dict[key], `${lang} ${key} is translated`).not.toBe(en[key as keyof typeof en]);
      }
      // The private sentence is the plain one with its private clause added: longer, in every language.
      expect(dict["tvScreens.slideshow.reachPrivate"]!.length, `${lang}: the private sentence says more`).toBeGreaterThan(dict["tvScreens.slideshow.reach"]!.length);
    }
    expect(checked).toBe(keys.length * 3);
  });
});
