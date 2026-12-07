// Hall TV court screens, Task 8: the court WALL's stage. Every court of a competition on one screen, at most nine to a page (3 by 3), more
// than nine in pages of nine that turn every 15 s and wrap. The rules under test come from the owner's ruling and the spec (§5.4 "max 9
// courts per screen, more rotate in pages of 9 every 15 s", §5.2 the bottom strip is the sponsor lockup and nothing else, the scoring QR is
// the ONLY QR on any TV screen and never on a wall), never from the stage:
//  - the grid: N courts (1..9) are N cells in `ceil(sqrt(N))` columns; 10 and more are pages of nine, every court on exactly one page, a
//    last page that is not full keeps the same cells (same size) and leaves the rest of the grid empty;
//  - the clock: the page turns every 15 s and wraps, only a wall with more than one page has one, and a poll that hands over a new
//    object for the same wall does NOT restart it (the effect is keyed on the page COUNT, a number, not on the view);
//  - each cell is its own sport's cell (a badminton court and a football pitch on one wall), an idle court is the dashed cell that says
//    what is next, and a wall draws NO scoring QR at all (and the board beside it does, so the probe can see one);
//  - the strip is the lockup and nothing else, empty with no sponsor; an empty wall and an unavailable one say so in the caller's words.
// `apps/web` vitest has no DOM, so what a browser PAINTS (the grid's real tracks, the cell sizes, the strip) is the e2e spec's and the
// visual pass's, not proven here: this file proves the structure and the clock.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { forEachSport } from "@seazn/engine/testkit";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import type { CourtView, WallView } from "@/server/tv/court-view";
import { designFor } from "../../designs";
import type { TvHealth, TvSponsor } from "../../designs/types";
import { SCORING_URL, countOf, frameOf, keyLabels, matchOf, partOf, partsOf, textOf } from "../../designs/__tests__/_frame";
import { WALL_MAX_CELLS, WALL_PAGE_MS, wallGridOf, wallPagesOf } from "../wall-layout";
import { useWallPage } from "../use-wall-page";
import { WallStage, courtKeysOf, wallPageCountOf, type WallStageProps } from "../wall-stage";

const NOW = Date.parse("2026-12-07T10:00:00.000Z");
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

// ── inputs ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A court of the wall: live on a badminton court by default. `scoringQr` is the raw read-model flag (a wall's cells carry it off). */
const courtOf = (i: number, over: Partial<CourtView> = {}): CourtView => ({
  state: "live",
  sportKey: "badminton",
  courtName: `Court ${i}`,
  match: matchOf({
    fixtureId: `fx-${i}`,
    sides: [
      { name: `Home ${i}`, colour: null },
      { name: `Away ${i}`, colour: null },
    ],
  }),
  realtime: false,
  palette: { sportKey: "badminton" },
  scoringQr: { enabled: false, fixtureId: null },
  competitionId: "co-1",
  divisionIds: ["dv-1"],
  nextRefreshAt: null,
  nextAt: null,
  timeZone: null,
  standings: null,
  sponsor: null,
  ...over,
});
const courtsOf = (n: number): CourtView[] => Array.from({ length: n }, (_, i) => courtOf(i + 1));
const wallOf = (courts: CourtView[], over: Partial<WallView> = {}): WallView => ({
  state: "ready",
  courts,
  competitionId: "co-1",
  competitionName: "Spring Open",
  realtime: false,
  divisionIds: ["dv-1"],
  nextRefreshAt: null,
  sponsor: null,
  ...over,
});
const SPONSOR: TvSponsor = { name: "Northfield Sports", logoUrl: null, colour: "#ff8a5c" };
/** The wall's own words as sentinels, so a hard-coded English one shows up among them. `page` carries its two placeholders. */
const WORDS = { page: "⟦page⟧ {n}/{total}", emptyTitle: "⟦emptyTitle⟧", emptyBody: "⟦emptyBody⟧" };
const pageProps = (view: WallView, over: Partial<WallStageProps> = {}): WallStageProps => ({
  view,
  page: 0,
  health: "live",
  labels: keyLabels,
  words: WORDS,
  locale: "en",
  reducedMotion: false,
  ...over,
});
const draw = (view: WallView, over: Partial<WallStageProps> = {}): string => renderToStaticMarkup(createElement(WallStage, pageProps(view, over)));
const nameOf = (markup: string): string[] => partsOf(markup, "tv-cell-name").map(textOf);

// ── the grid ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("wallGridOf: the columns of N courts, and the pages", () => {
  it("an empty wall is the empty case first: no courts, no page, and the grid is one cell (never a division by nothing)", () => {
    expect(wallGridOf(0)).toEqual({ cols: 1, rows: 1, pages: 0 });
  });

  it("N courts of 1..9 are `ceil(sqrt(N))` columns (the ruling's rule, and the literal table it gives), one page, counted", () => {
    // 1 | 2 3 4 | 5 6 7 8 9 : the squares 1, 4 and 9 close a size; the table is the rule written out, not read back from the code.
    const COLUMNS = [1, 2, 2, 2, 3, 3, 3, 3, 3];
    const ROWS = [1, 1, 2, 2, 2, 2, 3, 3, 3];
    let checked = 0;
    for (let n = 1; n <= 9; n++) {
      const grid = wallGridOf(n);
      expect(grid.cols, `${n} courts: columns`).toBe(COLUMNS[n - 1]);
      expect(grid.cols, `${n} courts: the rule`).toBe(Math.ceil(Math.sqrt(n)));
      expect(grid.rows, `${n} courts: rows`).toBe(ROWS[n - 1]);
      expect(grid.cols * grid.rows, `${n} courts fit`).toBeGreaterThanOrEqual(n);
      expect(grid.pages, `${n} courts: one page`).toBe(1);
      checked++;
    }
    expect(checked, "anti-vacuity: nine cases ran").toBe(9);
  });

  it("10 to 27 courts are pages of nine in a 3 by 3 grid, `ceil(N/9)` pages, counted", () => {
    let checked = 0;
    for (let n = 10; n <= 27; n++) {
      expect(wallGridOf(n), `${n} courts`).toEqual({ cols: 3, rows: 3, pages: Math.ceil(n / 9) });
      checked++;
    }
    expect(checked, "anti-vacuity: eighteen cases ran").toBe(18);
    expect(WALL_MAX_CELLS, "the ruling: nine to a screen").toBe(9);
    expect(WALL_PAGE_MS, "the ruling: every 15 s").toBe(15_000);
  });
});

describe("wallPagesOf: every court on exactly one page, in the order the read model gave", () => {
  it("for 0 to 27 courts: the pages hold at most nine, only the last is short, and together they are the courts, once each, in order (counted)", () => {
    let checked = 0;
    for (let n = 0; n <= 27; n++) {
      const courts = courtsOf(n);
      const pages = wallPagesOf(courts);
      expect(pages.length, `${n} courts: page count`).toBe(Math.ceil(n / 9));
      for (const [i, page] of pages.entries()) {
        expect(page.length, `${n} courts: page ${i} is not empty and not over nine`).toBeGreaterThan(0);
        expect(page.length).toBeLessThanOrEqual(9);
        if (i < pages.length - 1) expect(page.length, `${n} courts: only the last page may be short`).toBe(9);
      }
      expect(
        pages.flat().map((c) => c.courtName),
        `${n} courts: each once, in order`,
      ).toEqual(courts.map((c) => c.courtName));
      checked++;
    }
    expect(checked, "anti-vacuity: 28 walls").toBe(28);
  });
});

// ── what a page draws ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe("WallStage: N courts are N cells in the grid the rule gives", () => {
  it("1 to 9 courts: N cells, a grid of the rule's columns and rows (as data and as the tracks themselves), counted", () => {
    let checked = 0;
    for (let n = 1; n <= 9; n++) {
      const markup = draw(wallOf(courtsOf(n)));
      const { cols, rows } = { cols: Math.ceil(Math.sqrt(n)), rows: Math.ceil(n / Math.ceil(Math.sqrt(n))) };
      const grid = partOf(markup, "tv-wall-grid")!;
      expect(grid, `${n} courts: a grid`).not.toBeNull();
      expect(countOf(grid, "tv-cell"), `${n} courts: ${n} cells`).toBe(n);
      expect(grid, `${n}: columns as data`).toContain(`data-cols="${cols}"`);
      expect(grid, `${n}: rows as data`).toContain(`data-rows="${rows}"`);
      expect(grid, `${n}: the column tracks`).toContain(`grid-template-columns:repeat(${cols}, minmax(0, 1fr))`);
      expect(grid, `${n}: the row tracks`).toContain(`grid-template-rows:repeat(${rows}, minmax(0, 1fr))`);
      expect(nameOf(grid), `${n}: the courts, in order`).toEqual(courtsOf(n).map((c) => c.courtName));
      checked++;
    }
    expect(checked, "anti-vacuity: nine cases ran").toBe(9);
  });

  it("more than nine courts: every page is 3 by 3 and the last page keeps the same grid with fewer cells (the cell size does not grow)", () => {
    const view = wallOf(courtsOf(10));
    const first = partOf(draw(view, { page: 0 }), "tv-wall-grid")!;
    const last = partOf(draw(view, { page: 1 }), "tv-wall-grid")!;
    expect(countOf(first, "tv-cell")).toBe(9);
    expect(countOf(last, "tv-cell")).toBe(1);
    for (const grid of [first, last]) {
      expect(grid).toContain('data-cols="3"');
      expect(grid).toContain('data-rows="3"');
      expect(grid).toContain("grid-template-columns:repeat(3, minmax(0, 1fr))");
      expect(grid).toContain("grid-template-rows:repeat(3, minmax(0, 1fr))");
    }
    expect(nameOf(last)).toEqual(["Court 10"]);
  });

  it("a page past the end (a wall that shrank under the clock) is read modulo the page count, never an empty grid", () => {
    expect(nameOf(draw(wallOf(courtsOf(12)), { page: 2 })), "page 2 of 2 is page 0").toEqual(courtsOf(9).map((c) => c.courtName));
    expect(nameOf(draw(wallOf(courtsOf(5)), { page: 7 })), "one page is always page 0").toHaveLength(5);
  });

  it("a page before the start is read from the end, never an empty grid or a blank page marker (a guard: nothing in the shell goes negative, so it is reached here)", () => {
    const twelve = wallOf(courtsOf(12));
    const lastPage = courtsOf(12)
      .slice(9)
      .map((c) => c.courtName);
    expect(nameOf(draw(twelve, { page: -1 })), "page -1 of 2 is the last page").toEqual(lastPage);
    expect(textOf(partOf(draw(twelve, { page: -1 }), "tv-wall-page")!), "and says which page it is").toBe("⟦page⟧ 2/2");
    expect(nameOf(draw(twelve, { page: -2 })), "page -2 of 2 is page 0").toEqual(courtsOf(9).map((c) => c.courtName));
  });
});

describe("WallStage: a cell's identity is its court's, never its place on the page", () => {
  /** The keys React was handed for a page's cell elements, in order. */
  const keysOf = (view: WallView, page = 0): (string | null)[] =>
    renderIsland(WallStage, pageProps(view, { page }))
      .tree()
      .filter((e) => propsOf(e)["frame"] !== undefined)
      .map((e) => e.key);
  const named = (...names: string[]): CourtView[] => names.map((n, i) => courtOf(i + 1, { courtName: n }));

  it("an empty wall has no keys, and courts of one name (two venues) still get one key each (the empty case, then the duplicate one)", () => {
    expect(courtKeysOf([])).toEqual([]);
    const twins = named("Court 1", "Court 1", "Court 2", "Court 1");
    const keys = courtKeysOf(twins);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size, "every court its own key, so React never sees a duplicate").toBe(4);
  });

  it("the cells carry their court's key: a court that leaves the wall does not hand its cell to the next one", () => {
    const before = keysOf(wallOf(named("Court 1", "Court 2", "Court 3", "Court 4")));
    expect(before, "premise: four keyed cells").toHaveLength(4);
    expect(
      before.every((k) => typeof k === "string" && k !== ""),
      "and every one has a key",
    ).toBe(true);
    const after = keysOf(wallOf(named("Court 2", "Court 3", "Court 4")));
    expect(after, "Court 2, 3 and 4 keep the keys they had").toEqual(before.slice(1));
    // the pair: an index would have renumbered them
    expect(before.slice(1)).not.toEqual(["1", "2", "3"]);
  });

  it("every cell of every page of a 20-court wall has a distinct key (counted), whatever the names", () => {
    const wall = wallOf(named(...Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? "Court A" : `Court ${i}`))));
    let cells = 0;
    for (const page of [0, 1, 2]) {
      const keys = keysOf(wall, page);
      expect(new Set(keys).size, `page ${page}`).toBe(keys.length);
      cells += keys.length;
    }
    expect(cells, "anti-vacuity: 9 + 9 + 2 cells").toBe(20);
  });
});

describe("WallStage: each cell is its own court's, in its own sport's design", () => {
  it("a badminton court and a football pitch on one wall: each cell carries its own sport, and only the badminton cell draws the badminton surface", () => {
    const view = wallOf([
      courtOf(1),
      courtOf(2, { sportKey: "football", palette: { sportKey: "football" }, match: matchOf({ fixtureId: "fx-2", levels: null, lines: ["2", "1"] }) }),
      courtOf(3, { sportKey: "generic", palette: { sportKey: "generic" } }),
    ]);
    const cells = partsOf(draw(view), "tv-cell");
    expect(cells, "premise: three cells").toHaveLength(3);
    expect(cells.map((c) => /data-sport="([^"]*)"/.exec(c)![1])).toEqual(["badminton", "football", "generic"]);
    expect(
      cells.map((c) => c.includes('data-court="badminton"')),
      "only badminton draws its own surface",
    ).toEqual([true, false, false]);
  });

  it("every engine sport draws its own cell on a wall, with its own sport on it (counted over the engine's registry, page by page)", () => {
    const keys: string[] = [];
    forEachSport(({ key }) => void keys.push(key));
    const view = wallOf(keys.map((key, i) => courtOf(i + 1, { sportKey: key, palette: { sportKey: key } })));
    const seen: string[] = [];
    for (let page = 0; page < wallGridOf(keys.length).pages; page++) {
      seen.push(...partsOf(draw(view, { page }), "tv-cell").map((c) => /data-sport="([^"]*)"/.exec(c)![1]!));
    }
    expect(seen).toEqual(keys);
    // The design a cell comes from is the sport's own row (`designFor`), asked of the registry, not read back off the markup.
    for (const key of keys) expect(designFor(key).WallCell, key).toBeTypeOf("function");
    expect(seen.length, "anti-vacuity: the registry's sports were drawn").toBeGreaterThan(0);
  });

  it("a live court is the full cell and an idle one the dashed cell that says what is next (and a court with nothing left says so)", () => {
    const next = courtOf(2, {
      state: "upnext",
      match: matchOf({
        fixtureId: "fx-9",
        status: "scheduled",
        elapsed: null,
        sides: [
          { name: "Ada Park", colour: null },
          { name: "Bo Wren", colour: null },
        ],
      }),
      nextAt: "2026-12-07T13:50:00.000Z",
      timeZone: "Europe/Amsterdam",
    });
    const free = courtOf(3, { state: "standings", match: null });
    const nothing = courtOf(4, { state: "upnext", match: null });
    const markup = draw(wallOf([courtOf(1), next, free, nothing]), { locale: "en" });
    const cells = partsOf(markup, "tv-cell");
    expect(
      cells.map((c) => /data-idle="([^"]*)"/.exec(c)![1]),
      "live, then three idle",
    ).toEqual(["false", "true", "true", "true"]);
    const upnext = cells[1]!;
    expect(textOf(partOf(upnext, "tv-cell-next")!), "the next fixture, at the venue's clock (14:50 in Amsterdam)").toBe(
      "⟦nextAt⟧ 14:50 Ada Park ⟦versus⟧ Bo Wren",
    );
    expect(countOf(upnext, "tv-cell-free")).toBe(0);
    for (const c of [cells[2]!, cells[3]!]) expect(textOf(partOf(c, "tv-cell-free")!), "nothing to say but that").toBe("⟦free⟧");
    expect(countOf(cells[0]!, "tv-cell-next") + countOf(cells[0]!, "tv-cell-free"), "a live court says neither").toBe(0);
  });

  it("the wall's locale reaches every cell's clock: the same match up next reads in the dictionary's own numerals (a probe locale, as the board's test does)", () => {
    const at = "2026-12-07T13:50:00.000Z";
    const next = courtOf(1, {
      state: "upnext",
      match: matchOf({
        fixtureId: "fx-9",
        status: "scheduled",
        elapsed: null,
        sides: [
          { name: "Ada Park", colour: null },
          { name: "Bo Wren", colour: null },
        ],
      }),
      nextAt: at,
      timeZone: "Europe/Amsterdam",
    });
    const persian = new Intl.DateTimeFormat("fa", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Amsterdam" }).format(new Date(at));
    expect(persian, "premise: the probe locale writes the time differently from English").not.toBe("14:50");
    expect(textOf(partOf(draw(wallOf([next]), { locale: "en" }), "tv-cell-next")!)).toContain("14:50");
    const fa = textOf(partOf(draw(wallOf([next]), { locale: "fa" }), "tv-cell-next")!);
    expect(fa).toContain(persian);
    expect(fa, "and not English's digits").not.toContain("14:50");
  });
});

describe("WallStage: the wall never carries a scoring QR", () => {
  it("a wall of live courts, every one raw-flagged scoring_qr on, draws no QR symbol, no QR slot and no `data-qr`; the board for the SAME frame does (positive pair)", () => {
    const flagged = courtsOf(4).map((c) => ({ ...c, scoringQr: { enabled: true, fixtureId: c.match!.fixtureId } }));
    const markup = draw(wallOf(flagged));
    expect(countOf(markup, "tv-cell"), "premise: four live cells").toBe(4);
    for (const probe of ["tv-qr", "tv-qr-symbol", "tv-qr-hint", "ph-no-capture", "data-qr", "/score/"]) {
      expect(markup.includes(probe), `no '${probe}' on a wall`).toBe(false);
    }
    // the positive pair: the probe can see a QR where one is drawn
    const board = renderToStaticMarkup(createElement(designFor("badminton").Board, { frame: frameOf({ qr: { scoring: SCORING_URL } }) }));
    expect(partOf(board, "tv-qr-symbol"), "the board draws one for a frame that carries a link").not.toBeNull();
  });

  it("the frames the wall hands its cells carry no scoring link, whatever the courts say (every cell frame counted)", () => {
    const flagged = courtsOf(3).map((c) => ({ ...c, scoringQr: { enabled: true, fixtureId: c.match!.fixtureId } }));
    const island = renderIsland(WallStage, pageProps(wallOf(flagged)));
    const frames = island
      .tree()
      .map((e) => propsOf(e)["frame"] as { qr: { scoring: string | null } } | undefined)
      .filter((f) => f !== undefined);
    expect(frames, "anti-vacuity: three cell frames").toHaveLength(3);
    for (const f of frames) expect(f!.qr).toEqual({ scoring: null });
  });

  it("the wall's modules import no QR code at all (source scan, counted)", () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
    const files = ["wall-stage.tsx", "wall-layout.ts", "use-wall-page.ts", "wall-screen.tsx"];
    for (const file of files) {
      const src = readFileSync(join(dir, file), "utf8");
      expect(src, file).not.toMatch(/scoring-qr|seazn-qr|qrSymbolOf|renderSeaznQr|scoringUrlOf/);
    }
    expect(files.length, "anti-vacuity: four modules scanned").toBe(4);
  });
});

describe("WallStage: the header, the page marker and the health marker", () => {
  it("names the competition and the product; a wall of one page has no page marker, a wall of several says which page of how many", () => {
    const one = draw(wallOf(courtsOf(4)));
    expect(textOf(partOf(one, "tv-wall-title")!)).toBe("Spring Open");
    // Owner 2026-12-07: the product is its logo (the overlay's), named by the brand word.
    const mark = /<img[^>]*data-testid="tv-wall-mark"[^>]*>/.exec(one)?.[0] ?? "";
    expect(mark).toContain('src="/brand/seazn-logo-night-tight.png"');
    expect(mark).toContain('alt="⟦brand⟧"');
    expect(countOf(one, "tv-wall-page"), "one page: no marker").toBe(0);
    const many = wallOf(courtsOf(20));
    expect(textOf(partOf(draw(many, { page: 0 }), "tv-wall-page")!)).toBe("⟦page⟧ 1/3");
    expect(textOf(partOf(draw(many, { page: 2 }), "tv-wall-page")!)).toBe("⟦page⟧ 3/3");
  });

  it("a feed that is not live shows the stage's marker in the caller's words, inside the wall; a live feed shows none (positive pair)", () => {
    const view = wallOf(courtsOf(2));
    expect(countOf(draw(view, { health: "live" }), "tv-health"), "live").toBe(0);
    for (const [health, word] of [
      ["stale", keyLabels.reconnecting],
      ["offline", keyLabels.offline],
    ] as const) {
      const marker = partOf(draw(view, { health }), "tv-health")!;
      expect(textOf(marker), health).toBe(word);
      expect(marker).toContain(`data-health="${health}"`);
      expect(marker).toContain('role="status"');
    }
  });

  it("the feed's health and the viewer's reduced motion reach every cell (the cell's own root attributes)", () => {
    const view = wallOf(courtsOf(3));
    for (const health of ["live", "stale", "offline"] as TvHealth[]) {
      const cells = partsOf(draw(view, { health, reducedMotion: health === "stale" }), "tv-cell");
      expect(cells, health).toHaveLength(3);
      for (const c of cells) {
        expect(c).toContain(`data-health="${health}"`);
        expect(c).toContain(`data-motion="${health === "stale" ? "reduced" : "on"}"`);
      }
    }
  });
});

describe("WallStage: the bottom strip is the sponsor lockup and nothing else", () => {
  it("a wall with a sponsor draws one strip in the caller's `presented by` words; with none it draws none (the pair)", () => {
    const strip = partOf(draw(wallOf(courtsOf(4), { sponsor: SPONSOR })), "tv-strip")!;
    expect(strip, "premise: the strip is drawn").not.toBeNull();
    expect(textOf(strip), "the lead-in and the name, and no other chip").toBe("⟦presentedBy⟧ Northfield Sports");
    expect(countOf(draw(wallOf(courtsOf(4), { sponsor: SPONSOR })), "tv-strip"), "one strip for the wall, not one per cell").toBe(1);
    expect(countOf(draw(wallOf(courtsOf(4), { sponsor: null })), "tv-strip")).toBe(0);
    expect(countOf(draw(wallOf(courtsOf(4))), "tv-strip"), "a view with no sponsor key at all").toBe(0);
    const old = wallOf(courtsOf(4));
    delete (old as Partial<WallView>).sponsor;
    expect(countOf(draw(old), "tv-strip"), "an older server's view has none").toBe(0);
  });

  it("the lockup is the board's own (a swatch in the org's colour when there is no logo, the logo when there is one)", () => {
    expect(draw(wallOf(courtsOf(1), { sponsor: SPONSOR }))).toContain("background-color:#ff8a5c");
    const logo = draw(wallOf(courtsOf(1), { sponsor: { ...SPONSOR, logoUrl: "https://cdn.example.test/n.png" } }));
    expect(logo).toContain('src="https://cdn.example.test/n.png"');
    expect(logo).not.toContain("background-color:#ff8a5c");
  });

  it("an empty wall (nothing placed on a court yet) still shows its sponsor", () => {
    const markup = draw(wallOf([], { sponsor: SPONSOR }));
    expect(textOf(partOf(markup, "tv-strip")!)).toBe("⟦presentedBy⟧ Northfield Sports");
  });
});

describe("WallStage: an empty wall and an unavailable one say so", () => {
  it("a wall with no court says it in the wall's words, draws no grid and no page marker, and is not the unavailable screen (the pair)", () => {
    const markup = draw(wallOf([], {}));
    const message = partOf(markup, "tv-wall-message")!;
    expect(message).toContain('data-kind="empty"');
    expect(textOf(message)).toBe("⟦emptyTitle⟧ ⟦emptyBody⟧");
    expect(countOf(markup, "tv-wall-grid")).toBe(0);
    expect(countOf(markup, "tv-cell")).toBe(0);
    expect(countOf(markup, "tv-wall-page")).toBe(0);
    expect(textOf(partOf(markup, "tv-wall-title")!), "the competition is still named").toBe("Spring Open");
    // and the pair: a wall with courts draws no message
    expect(countOf(draw(wallOf(courtsOf(2))), "tv-wall-message")).toBe(0);
  });

  it("an unavailable wall (its link was replaced or switched off) says it in the caller's unavailable words, draws no court, no title and no sponsor", () => {
    const gone = wallOf([], { state: "unavailable", competitionId: "", competitionName: "", sponsor: null });
    const markup = draw(gone);
    const message = partOf(markup, "tv-wall-message")!;
    expect(message).toContain('data-kind="unavailable"');
    expect(textOf(message)).toBe("⟦unavailableTitle⟧ ⟦unavailableBody⟧");
    for (const id of ["tv-wall-grid", "tv-cell", "tv-wall-title", "tv-strip", "tv-wall-page"]) expect(countOf(markup, id), id).toBe(0);
  });

  it("an unavailable wall draws no sponsor strip even if its view carries one (the strip is a ready wall's), and the same sponsor on a ready wall does (the pair)", () => {
    const gone = wallOf([], { state: "unavailable", competitionId: "", competitionName: "", sponsor: SPONSOR });
    expect(countOf(draw(gone), "tv-strip"), "unavailable").toBe(0);
    expect(countOf(draw(wallOf(courtsOf(2), { sponsor: SPONSOR })), "tv-strip"), "ready, the same sponsor").toBe(1);
  });

  it("a wall whose competition has no name draws no title (and still the product's mark and its cells)", () => {
    const markup = draw(wallOf(courtsOf(2), { competitionName: "" }));
    expect(countOf(markup, "tv-wall-title"), "no empty title").toBe(0);
    expect(countOf(markup, "tv-wall-mark"), "the mark stays").toBe(1);
    expect(countOf(markup, "tv-cell")).toBe(2);
    expect(countOf(draw(wallOf(courtsOf(2), { competitionName: "Spring Open" })), "tv-wall-title"), "the pair: a named one draws it").toBe(1);
  });

  it("only a READY wall draws courts: a court-shaped or half-built view in the wall's seat draws the unavailable message and never throws (a guard, reached)", () => {
    const shaped = { ...courtOf(1), competitionName: "Spring Open" } as unknown as WallView; // a court's view: state `live`, no `courts`
    expect(() => draw(shaped)).not.toThrow();
    expect(partOf(draw(shaped), "tv-wall-message")).toContain('data-kind="unavailable"');
    const noCourts = { ...wallOf([]), courts: undefined } as unknown as WallView;
    expect(() => draw(noCourts)).not.toThrow();
    expect(countOf(draw(noCourts), "tv-cell")).toBe(0);
    // the pair: an unavailable wall that still holds courts (a neutral view never does) draws none of them
    expect(countOf(draw(wallOf(courtsOf(3), { state: "unavailable" })), "tv-cell"), "unavailable draws no court even if it holds some").toBe(0);
  });
});

describe("WallStage: one 16:9 frame", () => {
  it("is drawn inside the stage's one frame (the same stage and frame a court board is drawn in), and is not a board", () => {
    const markup = draw(wallOf(courtsOf(4)));
    expect(countOf(markup, "tv-stage")).toBe(1);
    expect(partOf(markup, "tv-stage")).toContain("tv-stage-frame");
    expect(partOf(partOf(markup, "tv-stage")!, "tv-wall")).not.toBeNull();
    expect(countOf(markup, "tv-board"), "a wall is not a board").toBe(0);
  });
});

describe("useWallPage: the page clock", () => {
  /** The clock for a wall, the way the shell wires it: keyed on `wallPageCountOf(view)`, the one number. */
  function Probe({ view }: { view: WallView }): ReactElement {
    const page = useWallPage(wallPageCountOf(view));
    return createElement("i", { "data-page": page });
  }
  function mount(first: WallView) {
    let current = first;
    const island = renderIsland(Probe, { view: first });
    const index = () => propsOf(island.tree()[0]!)["data-page"] as number;
    const names = () => nameOf(draw(current, { page: index() }));
    return {
      ...island,
      index,
      names,
      rerenderWith: (v: WallView) => {
        current = v;
        island.rerender({ view: v });
      },
    };
  }

  it("turns every 15 s and wraps, and across one whole turn every court is shown exactly once (12, 20 and 27 courts)", async () => {
    let checked = 0;
    for (const n of [12, 20, 27]) {
      const view = wallOf(courtsOf(n));
      const s = mount(view);
      const pages = Math.ceil(n / 9);
      const seen: string[] = [];
      for (let i = 0; i < pages; i++) {
        expect(s.index(), `${n} courts: page ${i}`).toBe(i);
        seen.push(...s.names());
        await advance(WALL_PAGE_MS - 1);
        expect(s.index(), `${n} courts: one tick short of the turn stays on page ${i}`).toBe(i);
        await advance(1);
      }
      expect(s.index(), `${n} courts: after a whole turn, back on page 0`).toBe(0);
      expect(seen.slice().sort(), `${n} courts: every court once`).toEqual(
        courtsOf(n)
          .map((c) => c.courtName)
          .sort(),
      );
      expect(new Set(seen).size, `${n} courts: no court twice`).toBe(n);
      s.unmount();
      checked++;
    }
    expect(checked, "anti-vacuity: three walls").toBe(3);
  });

  it("a wall of one page, or of none, never turns and starts no timer (the empty and the single-page case)", async () => {
    let checked = 0;
    for (const n of [0, 1, 9]) {
      const s = mount(wallOf(courtsOf(n)));
      await advance(WALL_PAGE_MS * 4);
      expect(s.index(), `${n} courts`).toBe(0);
      s.unmount();
      checked++;
    }
    expect(checked).toBe(3);
    expect(vi.getTimerCount(), "no timer left behind").toBe(0);
  });

  it("a view that is not a ready wall (unavailable, or a court's in the wall's seat) has no pages and no clock", async () => {
    const s = mount(wallOf(courtsOf(12), { state: "unavailable" }));
    expect(wallPageCountOf(wallOf(courtsOf(12), { state: "unavailable" }))).toBe(0);
    await advance(WALL_PAGE_MS * 2);
    expect(s.index()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    s.unmount();
  });

  it("a poll that hands over a NEW view of the same wall does not restart the clock (keyed on the page count, a number): the turn lands 15 s after the load, not 15 s after the last poll", async () => {
    const s = mount(wallOf(courtsOf(12)));
    await advance(WALL_PAGE_MS - 5_000);
    s.rerenderWith(wallOf(courtsOf(12))); // a poll answered: a new object, the same wall
    await advance(2_000);
    s.rerenderWith(wallOf(courtsOf(12)));
    await advance(3_000);
    expect(s.index(), "the load's own 15 s elapsed (10 + 2 + 3)").toBe(1);
    s.unmount();
  });

  it("a wall that loses courts under the clock keeps going: down to one page it shows page 0 and stops turning; back up to two it turns again; the timer count never grows", async () => {
    const s = mount(wallOf(courtsOf(12)));
    await advance(WALL_PAGE_MS);
    expect(s.index()).toBe(1);
    s.rerenderWith(wallOf(courtsOf(5)));
    expect(s.index(), "one page now").toBe(0);
    expect(s.names()).toHaveLength(5);
    expect(vi.getTimerCount(), "a one-page wall holds no timer").toBe(0);
    s.rerenderWith(wallOf(courtsOf(12)));
    expect(vi.getTimerCount(), "two pages again: ONE timer").toBe(1);
    await advance(WALL_PAGE_MS);
    expect(s.names().length, "turning again").toBeGreaterThan(0);
    expect(vi.getTimerCount()).toBe(1);
    s.unmount();
    expect(vi.getTimerCount(), "unmounted: none").toBe(0);
  });
});
