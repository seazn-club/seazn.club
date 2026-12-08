// The noticeboard's rows on a TV, priced without a browser. K-2 (visual gate, 2026-09-15): rows cut entrant names beside empty
// space. Owner layout A (2026-12-08) made a match two lines of a scoreboard: the name takes everything the fixed columns leave and
// shrinks to it before it is cut. The standings slide's half of this suite is unchanged.
//
// What this suite measures. `apps/web` vitest has no layout, so it prices a row the way a browser would, from the board's OWN
// rendered classes and styles (tracks, padding, gaps, text sizes, the slide cap and its breakpoint), Tailwind's own theme, and the
// committed display face (`public-site/__tests__/font-advance.ts`). Nothing about a row is typed in here except the names.
//
// What it cannot see, and the screenshots and the kiosk e2e exist for: a real browser's layout, kerning (unkerned widths are an
// over-estimate, the safe direction for "fits") and team badges (these rows have none).
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { Slideshow, standingsTemplate } from "@/components/v2/slideshow";
import { buildPublicDivisionSlides, type FixtureSlideItem, type Slide, type StandingsSlideColumn } from "@/server/slideshow-data";
import { iihfLeague } from "@/server/engine-db/__tests__/helpers/stored-table-rows";
import { unpinnedRulesDoc } from "@/server/engine-db/__tests__/helpers/table-rules-doc";
import { builtinModules } from "@seazn/engine/sports";
import { slideshowLabels } from "@/server/slideshow-labels";
import { DERIVED_METRICS, pointsText, ratioText } from "@seazn/engine/competition";
import { resultColumns } from "@/lib/public-site";
import { declaredCfgs, forEachSport } from "@seazn/engine/testkit";
import { columnHeader, compactKeysOf, tableLayoutFor } from "@/server/public-site/standings-view";
import { getDictionary } from "@/lib/i18n";
import { t } from "@/lib/i18n-runtime";
import { openFace, textWidth, type Face } from "@/components/public-site/__tests__/font-advance";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, "../../../..");
const FONTS = path.join(WEB, "assets/fonts");
// `font-display` on the kiosk is Barlow Condensed (both kiosk layouts mount it
// as `--ps-font-display`); a weight is a different file.
const DISPLAY: Record<number, Face> = {
  600: openFace(path.join(FONTS, "BarlowCondensed-SemiBold.ttf"), "Barlow Condensed SemiBold"),
  700: openFace(path.join(FONTS, "BarlowCondensed-Bold.ttf"), "Barlow Condensed Bold"),
};

// ---- Tailwind's theme, as the rail test reads it -----------------------------
const THEME_CSS = [
  path.join(path.dirname(createRequire(import.meta.url).resolve("tailwindcss/package.json")), "theme.css"),
  path.join(WEB, "src/app/globals.css"),
].map((file) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""));

/** A theme length in px (rem at 16px). A later declaration wins, as in the cascade. */
function themePx(name: string): number {
  let raw: string | undefined;
  for (const css of THEME_CSS) {
    for (const m of css.matchAll(new RegExp(`(?:^|[\\s;{])--${name}:\\s*([^;}]+)`, "g"))) raw = m[1]!.trim();
  }
  if (raw === undefined) throw new Error(`the theme declares no --${name}`);
  return lengthPx(raw);
}
function lengthPx(raw: string): number {
  const v = /^([0-9.]+)(rem|px)$/.exec(raw);
  if (!v) throw new Error(`"${raw}" is not a length this test can price`);
  return v[2] === "rem" ? Number(v[1]) * 16 : Number(v[1]);
}
const spacingPx = (steps: string) => Number(steps) * themePx("spacing");

// ---- The board's rendered classes -------------------------------------------
type Loc = Parameters<typeof slideshowLabels>[0];
const board = (slide: Slide, locale: Loc = "en") =>
  renderToStaticMarkup(createElement(Slideshow, { competitionId: "c1", title: "Cup", slides: [slide], backHref: "/", liveHref: "/live/o/c", labels: slideshowLabels(locale) }));

/** Class tokens of the first element whose class list satisfies `pick`. */
function classesWhere(html: string, pick: (tokens: string[]) => boolean, what: string): string[] {
  for (const m of html.matchAll(/class="([^"]*)"/g)) {
    const tokens = m[1]!.split(/\s+/).filter(Boolean);
    if (pick(tokens)) return tokens;
  }
  throw new Error(`no ${what} in the rendered board`);
}
/** Class tokens of the element wrapping exactly `text`. */
function classesAround(html: string, text: string): string[] {
  const m = new RegExp(`class="([^"]*)">${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</`).exec(html);
  if (!m) throw new Error(`no element wrapping "${text}"`);
  return m[1]!.split(/\s+/).filter(Boolean);
}
const one = (tokens: string[], re: RegExp, what: string): RegExpExecArray => {
  const hits = tokens.map((tk) => re.exec(tk)).filter((m): m is RegExpExecArray => m !== null);
  if (hits.length !== 1) throw new Error(`expected one ${what} class, saw ${hits.length} in "${tokens.join(" ")}"`);
  return hits[0]!;
};

type Track = { kind: "fixed"; px: number } | { kind: "need" } | { kind: "fr" } | { kind: "content" } | { kind: "auto" };

/** `grid-cols-[...]` as tracks. `repeat(n,x)` is expanded. Anything else refuses. */
function tracksOf(tokens: string[]): Track[] {
  const template = one(tokens, /^grid-cols-\[(.+)\]$/, "grid-cols-[…]")[1]!;
  return template.split("_").flatMap((raw): Track[] => {
    const rep = /^repeat\((\d+),(.+)\)$/.exec(raw);
    if (rep) return Array.from({ length: Number(rep[1]) }, () => trackOf(rep[2]!));
    return [trackOf(raw)];
  });
}
function trackOf(raw: string): Track {
  if (/^[0-9.]+(rem|px)$/.test(raw)) return { kind: "fixed", px: lengthPx(raw) };
  if (raw === "minmax(0,auto)") return { kind: "need" };
  if (raw === "minmax(0,1fr)") return { kind: "fr" };
  if (raw === "max-content") return { kind: "content" };
  if (raw === "auto") return { kind: "auto" };
  throw new Error(`track "${raw}" is not one this model prices: re-derive it`);
}
/** Under `justify-content: normal`, an `auto`-max track and an `fr` track both take free space. */
const grows = (tr: Track) => tr.kind === "need" || tr.kind === "fr" || tr.kind === "auto";

/** The slide's width at a viewport: the main's padding, then the slide cap in force at that width. */
function slideWidth(html: string, vw: number): number {
  const main = classesWhere(html, (tk) => tk.includes("flex-1") && tk.some((c) => /^px-\d+$/.test(c)), "board <main>");
  const pad = spacingPx(one(main, /^px-(\d+)$/, "main px")[1]!);
  const wrapper = classesWhere(html, (tk) => tk.includes("animate-slide-in"), "slide wrapper");
  let cap = Infinity;
  let capFrom = -1;
  for (const token of wrapper) {
    const m = /^(?:([a-z0-9]+):)?max-w-(?:\[([^\]]+)\]|([a-z0-9]+))$/.exec(token);
    if (!m) continue;
    const from = m[1] ? themePx(`breakpoint-${m[1]}`) : 0;
    if (vw < from || from < capFrom) continue;
    cap = m[2] ? lengthPx(m[2]) : themePx(`container-${m[3]}`);
    capFrom = from;
  }
  return Math.min(vw - 2 * pad, cap);
}

function weightOf(tokens: string[]): number {
  if (tokens.includes("font-bold")) return 700;
  if (tokens.includes("font-semibold")) return 600;
  throw new Error(`no priced weight in "${tokens.join(" ")}"`);
}

// ---- The fixtures rows (owner layout A, 2026-12-08) --------------------------
//
// A match is two lines: the name takes whatever the fixed columns leave, and shrinks to it before it is cut. The row's size comes from
// the screen's height AND width, so priced here at the LARGEST size the width term allows (the least room a name ever gets).
const FIVE_SETS: FixtureSlideItem["score"] = {
  kind: "board",
  figures: [{ main: "3" }, { main: "2" }],
  columns: [0, 1, 2, 3, 4].map((i) => ({ kind: "set" as const, cells: [{ value: "7" }, { value: "6", ...(i === 2 ? { tiebreak: "5" } : {}) }], won: 0 as const })),
};
const item = (home: string, away: string, score: FixtureSlideItem["score"], roundName?: string): FixtureSlideItem => ({
  home,
  away,
  homeLogo: null,
  awayLogo: null,
  score,
  status: "decided",
  round: 1,
  ...(roundName === undefined ? {} : { roundName }),
});
const fixtures = (home: string, away: string, named: boolean, score: FixtureSlideItem["score"] = FIVE_SETS): Slide => ({
  kind: "fixtures", key: "results", scene: "results",
  division: "Cup",
  title: "Latest results",
  items: [item(home, away, score, named ? "Semi-finals" : undefined)],
});

/** A realistic long entrant name (AGENTS.md: the one that found the phone overflow). */
const LONG43 = "Northern Harbour Rovers Football Club U18 A";
const PAIR = "Vandenberghe-Okonkwo / Featherstonehaugh";

const LOCALES4 = ["en", "es", "fr", "nl"] as const;

async function pairs(locale: (typeof LOCALES4)[number]): Promise<[string, string][]> {
  const [ui, pub] = await Promise.all([getDictionary(locale, "ui"), getDictionary(locale, "public")]);
  const round = t(ui, "bracket.round.semi");
  const feeder = (seq: number) => t(pub, "knockout.feederWinner", { round, seq });
  expect(feeder(1).startsWith("knockout."), "the feeder key resolves").toBe(false);
  return [
    ["North Harbour Rovers", "West"], // kiosk-shots.cjs seed
    [feeder(1), feeder(2)], // the final between two unplayed semi-finals
    [LONG43, LONG43],
    [PAIR, "Kalb / Ruiz"],
  ];
}

/** The row's px widths at a viewport, read off the rendered row: its em tracks, padding and gap, and the size the width allows. */
function rowAt(html: string, vw: number, font?: number) {
  const li = /<li class="([^"]*)" style="grid-template-columns:([^;"]*)/.exec(html);
  if (!li) throw new Error("no fixtures row in the rendered board");
  const tokens = li[1]!.split(/\s+/);
  const tracks = li[2]!
    .replace(/repeat\((\d+),([^)]*)\)/g, (_, n: string, track: string) => Array.from({ length: Number(n) }, () => track).join(" "))
    .split(" ");
  const em = (raw: string) => {
    const m = /^([0-9.]+)em$/.exec(raw);
    if (!m) throw new Error(`track "${raw}" is not an em width this model prices`);
    return Number(m[1]);
  };
  const fixed = tracks.filter((tr) => tr !== "minmax(0,1fr)");
  expect(tracks.length - fixed.length, "the name's is the one track that takes free space").toBe(1);
  const around =
    2 * Number(one(tokens, /^px-\[([0-9.]+)em\]$/, "row px")[1]) + (tracks.length - 1) * Number(one(tokens, /^gap-x-\[([0-9.]+)em\]$/, "row gap")[1]);
  const widthTerm = /--ss-font:clamp\([^;"]*?calc\(100cqw \/ ([0-9.]+)\)/.exec(html);
  // `--ss-font` is the size from `lg` (every TV); `--ss-font-narrow` is the phone's.
  const largest = Number(/--ss-font:clamp\([^;"]*?, ?([0-9.]+)rem\)/.exec(html)![1]) * 16;
  const size = font ?? Math.min(largest, widthTerm ? slideWidth(html, vw) / Number(widthTerm[1]) : Infinity);
  return { size, nameRoom: slideWidth(html, vw) - size * (fixed.reduce((sum, tr) => sum + em(tr), 0) + around) };
}

/** The name's own type: the size of its cell in em of the row, and the floor it shrinks to. */
function nameType(html: string, name: string) {
  const m = new RegExp(`font-size:clamp\\(([0-9.]+)em[^"]*">${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</span>`).exec(html);
  if (!m) throw new Error(`no shrinking name span for "${name}"`);
  const cell = /class="flex min-w-0 items-center [^"]*text-\[([0-9.]+)em\]/.exec(html)!;
  return { floor: Number(m[1]), em: Number(cell[1]) };
}

const TVS = [1280, 1920];

describe("the fixtures row on a TV: five set columns beside names that are whole", () => {
  it("at 1280 and 1920, in every locale, no name is cut: the feeder final, two 43-character names and a long pair (counted)", async () => {
    let checked = 0;
    for (const locale of LOCALES4) {
      for (const [home, away] of await pairs(locale)) {
        for (const named of [true, false]) {
          const html = board(fixtures(home, away, named), locale);
          for (const vw of TVS) {
            const row = rowAt(html, vw);
            for (const name of [home, away]) {
              const type = nameType(html, name);
              const smallest = textWidth(DISPLAY[700]!, name, row.size * type.em * type.floor);
              expect(smallest, `${locale} ${vw} "${name}" in ${row.nameRoom.toFixed(0)}px at ${row.size.toFixed(1)}px`).toBeLessThanOrEqual(row.nameRoom);
              checked++;
            }
          }
        }
      }
    }
    expect(checked, "4 locales x 4 pairs x 2 rows x 2 widths x 2 names").toBe(4 * 4 * 2 * 2 * 2);
  });

  it("an ordinary name is drawn at full size, not merely uncut", () => {
    const html = board(fixtures("North Harbour Rovers", "West", true));
    for (const vw of TVS) {
      const row = rowAt(html, vw);
      const type = nameType(html, "North Harbour Rovers");
      expect(textWidth(DISPLAY[700]!, "North Harbour Rovers", row.size * type.em), `${vw}`).toBeLessThanOrEqual(row.nameRoom);
    }
  });

  it("the probe can see a cut: at the largest row size with no width term, the 43-character name does not fit at 1280", () => {
    const html = board(fixtures(LONG43, LONG43, true));
    const row = rowAt(html, 1280, 36);
    const type = nameType(html, LONG43);
    expect(textWidth(DISPLAY[700]!, LONG43, row.size * type.em * type.floor)).toBeGreaterThan(row.nameRoom);
  });

  it("below 2xl the slide keeps its old cap, so lg and 1280 are sized as before", () => {
    const html = board(fixtures("North Harbour Rovers", "West", true));
    const pad = 2 * spacingPx("12");
    for (const vw of [themePx("breakpoint-lg"), 1280, themePx("breakpoint-2xl") - 1]) {
      expect(slideWidth(html, vw), `slide width at ${vw}`).toBe(Math.min(vw - pad, themePx("container-6xl")));
    }
  });
});

/** A plain table's result columns as the builder hands them (P · W · D · L, nothing folds: `slideshow-point-ratio.test.ts`
 *  sweeps every sport's builder output to this). Renderer input, not an expected value. */
const PLAIN_COLUMNS: StandingsSlideColumn[] = (["played", "won", "drawn", "lost"] as const).map((key) => ({ key, compact: true }));

describe("K-2: the standings slide already gives its free space to the team name", () => {
  const standings: Slide = {
    kind: "standings", key: "table:s1:-:1",
    division: "Cup",
    caption: "Table",
    columns: PLAIN_COLUMNS,
    rows: [
      { rank: "1", name: "North Harbour Rovers", results: ["3", "3", "0", "0"], points: "9" },
      { rank: "2", name: "West", results: ["3", "1", "0", "2"], points: "3" },
    ],
    level: false,
  };

  it("W2d T17 fix 1 (X-TB-6): a level slide draws no row as first — no accent bar, no accent chip; a played one does", () => {
    const BAR = "absolute inset-y-0 left-0 w-1 rounded-l-lg bg-accent";
    const CHIP = "rounded-md bg-accent font-display";
    const played = board(standings);
    expect(played).toContain(BAR);
    expect(played).toContain(CHIP);
    const level = board({ ...standings, level: true, rows: standings.rows.map((r) => ({ ...r, rank: "–", points: "0" })) });
    expect(level).not.toContain(BAR);
    expect(level).not.toContain(CHIP);
    expect(level.match(/>–</g)?.length, "every rank prints the level dash").toBe(2);
  });

  it("the header and every row share one template whose only growing track is the team name", () => {
    const html = board(standings);
    const grids = [...html.matchAll(/class="([^"]*\bgrid-cols-\[[^"]*)"/g)].map((m) => m[1]!.split(/\s+/).filter(Boolean));
    expect(grids.length, "a header and at least one row").toBeGreaterThanOrEqual(2);
    const templates = new Set(grids.map((tk) => one(tk, /^grid-cols-\[(.+)\]$/, "grid-cols")[1]));
    expect([...templates]).toHaveLength(1);
    expect(tracksOf(grids[0]!).flatMap((tr, i) => (grows(tr) ? [i] : []))).toEqual([1]);
  });
});

// The standings slide's "Pts ratio" column (the normal table's `point_ratio`
// derived column, shown on the wall only when the division's cascade earns it —
// the builder decides that and hands the text down as `pointRatio`, see
// server/__tests__/slideshow-point-ratio.test.ts). What this pins is the BOARD
// half: the column is there with the row that carries it, sits after Pts as it
// does in the normal table, takes one track without taking the name's free
// space, and a slide with no ratio is the slide it always was.
describe("the standings slide's Pts ratio column (layout half)", () => {
  /** The template the slide had before the column existed. The "exactly as
   *  before" claim is this literal, so it is typed on purpose. */
  const TEMPLATE_BEFORE = "4rem_minmax(0,1fr)_repeat(4,4rem)_7rem";
  const played = { results: ["3", "3", "0", "0"], points: "9" };
  const slide = (ratios: (string | undefined)[]): Slide => ({
    kind: "standings", key: "table:s1:-:1",
    division: "Cup",
    caption: "Table",
    columns: PLAIN_COLUMNS,
    level: false,
    rows: ratios.map((pointRatio, i) => ({
      rank: `${i + 1}`,
      name: ["North Harbour Rovers", "West", "Ghana"][i]!,
      ...played,
      ...(pointRatio !== undefined ? { pointRatio } : {}),
    })),
  });
  const withRatio = slide(["1.50", "∞"]);
  const withoutRatio = slide([undefined, undefined]);

  /** Every `grid-cols-[…]` class list on the board (header, then rows). */
  const gridsOf = (html: string) =>
    [...html.matchAll(/class="([^"]*\bgrid-cols-\[[^"]*)"/g)].map((m) => m[1]!.split(/\s+/).filter(Boolean));
  const sharedTemplate = (html: string): string => {
    const templates = new Set(gridsOf(html).map((tk) => one(tk, /^grid-cols-\[(.+)\]$/, "grid-cols")[1]!));
    expect([...templates], "the header and every row share one template").toHaveLength(1);
    return [...templates][0]!;
  };
  /** The header's labels, in order. */
  const headerOf = (html: string): string[] => {
    const m = /<div class="[^"]*\bgrid-cols-\[[^"]*">((?:<span[^>]*>[^<]*<\/span>)+)<\/div>/.exec(html);
    if (!m) throw new Error("no header row in the rendered board");
    return [...m[1]!.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map((x) => x[1]!);
  };
  /** Each body row's text nodes, in order: rank, name, P, W, D, L, Pts[, ratio]. */
  const rowsOf = (html: string): string[][] =>
    [...html.matchAll(/<div class="relative grid grid-cols-\[[^"]*"[^>]*>(.*?)<\/div>/g)].map((m) =>
      [...m[1]!.matchAll(/>([^<>]+)</g)].map((x) => x[1]!),
    );

  it("a slide with no ratio is the slide it always was: the old template, seven columns, no ratio label", () => {
    const html = board(withoutRatio);
    const labels = slideshowLabels("en");
    expect(sharedTemplate(html)).toBe(TEMPLATE_BEFORE);
    expect(headerOf(html)).toEqual(["#", labels.entrant, labels.played, labels.won, labels.drawn, labels.lost, labels.points]);
    for (const cells of rowsOf(html)) expect(cells).toHaveLength(7);
    expect(rowsOf(html)).toHaveLength(withoutRatio.kind === "standings" ? withoutRatio.rows.length : -1);
    expect(html).not.toContain(`>${labels.pointRatio}<`);
  });

  it("a slide whose rows carry a ratio adds ONE fixed track after Pts, and the name still takes the free space", () => {
    const html = board(withRatio);
    const template = sharedTemplate(html);
    expect(template.startsWith(`${TEMPLATE_BEFORE}_`), `"${template}" extends the old template on the right`).toBe(true);
    const tracks = tracksOf(gridsOf(html)[0]!);
    expect(tracks).toHaveLength(tracksOf(gridsOf(board(withoutRatio))[0]!).length + 1);
    expect(tracks.at(-1)!.kind).toBe("fixed");
    expect(tracks.flatMap((tr, i) => (grows(tr) ? [i] : []))).toEqual([1]);
  });

  it("the header names the column after Pts, and each row prints its own ratio in the last cell", () => {
    const html = board(withRatio);
    const labels = slideshowLabels("en");
    expect(headerOf(html)).toEqual([
      "#", labels.entrant, labels.played, labels.won, labels.drawn, labels.lost, labels.points, labels.pointRatio,
    ]);
    expect(rowsOf(html).map((cells) => cells.at(-1))).toEqual(["1.50", "∞"]);
    for (const cells of rowsOf(html)) expect(cells).toHaveLength(8);
  });

  it("the header is the board's own locale (es), and differs from English so the probe can see a leak", () => {
    const en = slideshowLabels("en");
    const es = slideshowLabels("es");
    expect(es.pointRatio).not.toBe(en.pointRatio);
    expect(headerOf(board(withRatio, "es")).at(-1)).toBe(es.pointRatio);
  });

  it("the column is the slide's, not a row's: a row with no ratio prints the table's dash under it", () => {
    const html = board(slide(["1.50", undefined]));
    expect(rowsOf(html).map((cells) => cells.at(-1))).toEqual(["1.50", "—"]);
    expect(headerOf(html).at(-1)).toBe(slideshowLabels("en").pointRatio);
  });

  // ---- what the extra track can hold, priced from the rendered classes --------
  //
  // Same method as the fixtures rows above: the board's OWN classes, Tailwind's
  // theme, the committed display face, no browser. Nothing about the track is
  // typed here — its width, the header's size/tracking/case and the cell's size
  // are all read off the markup, so moving the track moves these with it.

  /** The ratio track's px, from the header row's last track. */
  const ratioTrackPx = (html: string): number => {
    const last = tracksOf(gridsOf(html)[0]!).at(-1)!;
    if (last.kind !== "fixed") throw new Error("the ratio track is no longer fixed: re-derive this model");
    return last.px;
  };
  /** The header row's own classes (the first `grid-cols-[…]` element). */
  const headerClasses = (html: string) => gridsOf(html)[0]!;
  /** Painted width of a header label, as the header's own type would set it. */
  function headerLabelPx(html: string, label: string): number {
    const header = headerClasses(html);
    expect(header, "the header is set in capitals").toContain("uppercase");
    const size = themePx(`text-${one(header, /^text-(\d?xl|lg|base|sm)$/, "header size")[1]}`);
    const tracking = Number(one(header, /^tracking-\[([0-9.]+)em\]$/, "header tracking")[1]);
    return textWidth(DISPLAY[weightOf(header)]!, label.toUpperCase(), size, tracking);
  }

  it("I1 — the header label fits the ratio track on ONE line in every locale (a two-line header was the defect)", async () => {
    const wider: string[] = [];
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const html = board(withRatio, locale);
      const label = headerOf(html).at(-1)!;
      expect(label, `${locale} shows its own label`).toBe(slideshowLabels(locale).pointRatio);
      const width = headerLabelPx(html, label);
      if (width > ratioTrackPx(html)) wider.push(`${locale} "${label}" is ${width.toFixed(1)}px in a ${ratioTrackPx(html)}px track`);
    }
    expect(wider, "a label wider than its track wraps to a second line").toEqual([]);
  });

  it("I1 — the probe can see a wrap: the long es/fr forms (the public table's own words) do NOT fit the same track", async () => {
    const html = board(withRatio);
    for (const locale of ["es", "fr"] as const) {
      const pub = await getDictionary(locale, "public");
      const long = t(pub, "table.abbr.pointRatio");
      expect(long.startsWith("table."), `${locale} resolves the key`).toBe(false);
      expect(long, "the slideshow label is the shorter one").not.toBe(slideshowLabels(locale).pointRatio);
      expect(headerLabelPx(html, long), `${locale} "${long}" needs more than the track`).toBeGreaterThan(ratioTrackPx(html));
    }
  });

  it("M2 — the ratio track holds the widest realistic cell with air to spare (a 2rem or 4rem track cannot)", () => {
    const html = board(withRatio);
    const cell = classesAround(html, "1.50");
    const size = themePx(`text-${one(cell, /^text-(\d?xl|lg|base|sm)$/, "ratio cell size")[1]}`);
    // The cell sets no weight, so it paints in the regular face; SemiBold is
    // wider, which makes this the safe direction. "1000.00" is a thousand points
    // won to one lost, formatted by the engine's own ratio text.
    const widest = textWidth(DISPLAY[600]!, ratioText(1000, 1, 2), size);
    // A value filling its track edge to edge reads as running into the Pts
    // beside it: two spacing steps of air (8px), on top of the column gap.
    const air = spacingPx("2");
    expect(ratioTrackPx(html), `track for a ${widest.toFixed(1)}px cell + ${air}px`).toBeGreaterThanOrEqual(widest + air);
    // Positive pair: the model can say no. The P/W/D/L count tracks (read off
    // the same template) are narrower than that cell plus its air, which is why
    // the ratio could not reuse one of them.
    const countTrack = tracksOf(gridsOf(html)[0]!)[2]!;
    if (countTrack.kind !== "fixed") throw new Error("the played track is no longer fixed: re-derive this model");
    expect(countTrack.px, "a P/W/D/L track").toBeLessThan(widest + air);
  });

  // ---- what the extra track costs the name -------------------------------------

  /** The entrant's track at a viewport: the slide, less the row's padding, the
   *  fixed tracks and the gaps. The name is the only growing track (asserted). */
  function nameTrackPx(html: string, vw: number): number {
    const row = classesWhere(html, (tk) => tk.includes("relative") && tk.some((c) => c.startsWith("grid-cols-[")), "standings row grid");
    const tracks = tracksOf(row);
    expect(tracks.flatMap((tr, i) => (grows(tr) ? [i] : [])), "the entrant is the only growing track").toEqual([1]);
    const pad = spacingPx(one(row, /^px-(\d+(?:\.\d+)?)$/, "row px")[1]!);
    const gap = spacingPx(one(row, /^gap-x-(\d+)$/, "row gap-x")[1]!);
    const fixed = tracks.reduce((sum, tr) => sum + (tr.kind === "fixed" ? tr.px : 0), 0);
    return slideWidth(html, vw) - 2 * pad - fixed - (tracks.length - 1) * gap;
  }
  const oneName = (name: string, pointRatio?: string): Slide => ({
    kind: "standings", key: "table:s1:-:1",
    division: "Cup",
    caption: "Table",
    columns: PLAIN_COLUMNS,
    rows: [{ rank: "1", name, ...played, ...(pointRatio !== undefined ? { pointRatio } : {}) }],
    level: false,
  });
  /** What the name needs on one line (`truncate`), from the rendered name cell. */
  function namePx(html: string, name: string): number {
    const cell = classesAround(html, name);
    expect(cell, "the entrant is cut, not wrapped").toContain("truncate");
    return textWidth(DISPLAY[weightOf(cell)]!, name, themePx(`text-${one(cell, /^text-(\d?xl|lg|base|sm)$/, "name size")[1]}`));
  }

  // The owner accepted that a long name is cut EARLIER on a ratio slide at
  // lg/1280 (the column takes width from the entrant; ratio-only, on a TV), so
  // those widths are deliberately not pinned. From 2xl the slide widens
  // (`slideshow-tv-rows` above), and a ratio slide must still hold the
  // realistic worst case there.
  it("M1 — at 1920 a ratio slide holds the 43-character name on one line", () => {
    const html = board(oneName(LONG43, "1.50"));
    const track = nameTrackPx(html, 1920);
    expect(track, `${LONG43} needs ${namePx(html, LONG43).toFixed(0)}px`).toBeGreaterThanOrEqual(namePx(html, LONG43));

    // The probe can see a cut: two of them do not fit the same track...
    const twice = `${LONG43} ${LONG43}`;
    expect(namePx(board(oneName(twice, "1.50")), twice)).toBeGreaterThan(track);
    // ...and the number is the ratio slide's own, not the old slide's: the
    // extra track really does come out of the entrant's.
    expect(track).toBeLessThan(nameTrackPx(board(oneName(LONG43)), 1920));
  });
});

// ---- W2d follow-up (final review m8): IIHF's split on the board --------------------------------------------------------
//
// RBG §3.4 (lines 343-344): "OT and GWS decisions both land in OTW/OTL". The slide is the BUILDER's own output for an
// IIHF league (`buildPublicDivisionSlides` over the engine-produced rows of `iihfLeague`), so the board renders exactly
// what production hands it. Two more count tracks cost the entrant 2 × (4rem + the gap): this suite prices that from the
// rendered classes at the widths a board is seen at, and shows why the split folds below `lg` (where a phone sees the
// board only when it asks for it) to the public table's phone set — P, then Pts.
describe("W2d follow-up m8: an IIHF slide prints W · OTW · OTL · L, and folds them below lg as the public table does", () => {
  const IDS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
  const NAMES: Record<string, string> = { h1: "Ash", h2: "Birch", h3: "Cedar", h4: "Dogwood", h5: "Elm", h6: "Fir" };
  async function iihfSlide(rename: Record<string, string> = {}): Promise<Slide> {
    const table = iihfLeague(IDS);
    const slides = await buildPublicDivisionSlides({
      division: { id: "d1", name: "Open" },
      stages: [{ id: "sl", kind: "league", name: "League", table_rules: table.doc }],
      pools: [],
      fixtures: [],
      standings: [{ stage_id: "sl", pool_id: null, rows: table.rows }],
      entrants: table.rows.map((r) => ({ id: r.entrantId, display_name: rename[r.entrantId] ?? NAMES[r.entrantId]! })),
    });
    const slide = slides.find((s) => s.kind === "standings");
    if (slide === undefined) throw new Error("premise: the builder made a standings slide");
    return slide;
  }
  const plainSlide: Slide = {
    kind: "standings", key: "table:s1:-:1",
    division: "Cup",
    caption: "Table",
    columns: PLAIN_COLUMNS,
    rows: [{ rank: "1", name: "North Harbour Rovers", results: ["3", "3", "0", "0"], points: "9" }],
    level: false,
  };

  it("a column shape no grid template declares is refused by name, not drawn on a template with the wrong track count", async () => {
    // The shapes the builder makes (a table holding a draw: 4 shown; one holding none: 3; IIHF: 5, or 6 with a booked
    // draw, with only P compact — export review I2: D is the public table's, a row holding a draw) each have a template; any other — here the split with nothing folding, 5/5 —
    // has none, and a board of mismatched tracks would misalign every count under the wrong header. The refusal is the
    // guard; render it through the board itself.
    const iihf = await iihfSlide();
    if (iihf.kind !== "standings") throw new Error("premise");
    const unfolded: Slide = { ...iihf, columns: iihf.columns.map((c) => ({ ...c, compact: true })) };
    const draw = (slide: Slide) =>
      renderToStaticMarkup(createElement(Slideshow, { competitionId: "c1", title: "Cup", slides: [slide], backHref: "/", liveHref: "/x", labels: slideshowLabels("en") }));
    expect(() => draw(unfolded)).toThrow("standings slide: no grid template for 5/5 result columns");
    // The positive pair: the builder's own shapes draw.
    expect(draw(iihf)).toContain("OTW");
    expect(draw(plainSlide)).toContain("North Harbour Rovers");
  });

  it("a split slide carrying a ratio column is refused by name: no table that splits can rank on point_ratio", async () => {
    // standings-view-w2d.test.ts proves the premise for every sport, cfg and kind (the cascade refuses point_ratio
    // wherever OT pays apart), so the split has no ratio template; a slide that arrives with one anyway is refused.
    const iihf = await iihfSlide();
    if (iihf.kind !== "standings") throw new Error("premise");
    const withRatio: Slide = { ...iihf, rows: iihf.rows.map((r) => ({ ...r, pointRatio: "1.000" })) };
    const draw = (slide: Slide) =>
      renderToStaticMarkup(createElement(Slideshow, { competitionId: "c1", title: "Cup", slides: [slide], backHref: "/", liveHref: "/x", labels: slideshowLabels("en") }));
    expect(() => draw(withRatio)).toThrow("standings slide: no grid template for 5/1 result columns with a ratio column");
    // The positive pair: a plain slide with the ratio draws its ratio track.
    const plainWithRatio: Slide = { ...plainSlide, rows: plainSlide.kind === "standings" ? plainSlide.rows.map((r) => ({ ...r, pointRatio: "1.250" })) : [] };
    const html = draw(plainWithRatio);
    expect(html).toContain("grid-cols-[4rem_minmax(0,1fr)_repeat(4,4rem)_7rem_6rem]");
    expect(html).toContain("1.250");
  });

  /** Every standings grid on the board (header first), as class tokens and its cells' text, hidden-from-AT ones dropped. */
  const gridsOf = (html: string) =>
    [...html.matchAll(/<div class="((?:relative )?grid [^"]*grid-cols-\[[^"]*)"[^>]*>(.*?)<\/div>(?=<div|<\/div>)/g)].map((m) => ({
      tokens: m[1]!.split(/\s+/).filter(Boolean),
      cells: [...m[2]!.matchAll(/<span(?![^>]*aria-hidden)([^>]*)>([^<]*)<\/span>/g)].map((x) => ({ cls: /class="([^"]*)"/.exec(x[1]!)?.[1] ?? "", text: x[2]! })),
    }));
  /** The `lg:` template as tracks (the board from 1024 up). */
  function lgTracksOf(tokens: string[]): Track[] {
    const template = one(tokens, /^lg:grid-cols-\[(.+)\]$/, "lg:grid-cols-[…]")[1]!;
    return template.split("_").flatMap((raw): Track[] => {
      const rep = /^repeat\((\d+),(.+)\)$/.exec(raw);
      return rep ? Array.from({ length: Number(rep[1]) }, () => trackOf(rep[2]!)) : [trackOf(raw)];
    });
  }
  /** The entrant's track at a viewport under `tracks`: the slide, less the row's padding, the fixed tracks and the gaps. */
  function nameTrack(html: string, tokens: string[], tracks: Track[], vw: number): number {
    expect(tracks.flatMap((tr, i) => (grows(tr) ? [i] : [])), "the entrant is the only growing track").toEqual([1]);
    const pad = spacingPx(one(tokens, /^px-(\d+(?:\.\d+)?)$/, "row px")[1]!);
    const gap = spacingPx(one(tokens, /^gap-x-(\d+)$/, "row gap-x")[1]!);
    const fixed = tracks.reduce((sum, tr) => sum + (tr.kind === "fixed" ? tr.px : 0), 0);
    return slideWidth(html, vw) - 2 * pad - fixed - (tracks.length - 1) * gap;
  }
  const rowTokens = (html: string) => gridsOf(html).find((g) => g.tokens.includes("relative"))!.tokens;

  it("heads #, the entrant, P · W · OTW · OTL · L and Pts in the board's own words (RBG §3.4: no D), and each row prints the builder's cells in that order", async () => {
    const slide = await iihfSlide();
    const labels = slideshowLabels("en");
    const [header, ...rows] = gridsOf(board(slide));
    expect(header!.cells.map((c) => c.text)).toEqual(["#", labels.entrant, labels.played, labels.won, labels.otw, labels.otl, labels.lost, labels.points]);
    expect(rows).toHaveLength(6);
    // RBG §3.4: Ash 5 played, 1 regulation win, 2 OT/GWS wins, 2 OT/GWS losses, no regulation loss — 9 points.
    const ash = rows.find((r) => r.cells[1]?.text === "Ash")!;
    expect(ash.cells.map((c) => c.text)).toEqual(["1", "Ash", "5", "1", "2", "2", "0", "9"]);
    if (slide.kind !== "standings") throw new Error("premise");
    for (const row of rows) {
      const r = slide.rows.find((x) => x.name === row.cells[1]!.text)!;
      expect(row.cells.slice(2).map((c) => c.text), r.name).toEqual([...r.results, r.points]);
    }
  });

  it("below lg the board keeps only #, the entrant, P and Pts (the public table's split phone set); from lg every count — and a plain slide folds nothing", async () => {
    const html = board(await iihfSlide());
    const labels = slideshowLabels("en");
    const [header, ...rows] = gridsOf(html);
    const folded = (cells: { cls: string; text: string }[]) => cells.filter((c) => /(^|\s)max-lg:hidden(\s|$)/.test(c.cls)).map((c) => c.text);
    expect(folded(header!.cells)).toEqual([labels.won, labels.otw, labels.otl, labels.lost]);
    for (const row of rows) expect(folded(row.cells), row.cells[1]!.text).toHaveLength(4);
    // Below lg the template has a track for each cell still shown; from lg, one for every cell.
    for (const g of [header!, ...rows]) {
      expect(tracksOf(g.tokens), "below lg: #, entrant, P, Pts").toHaveLength(header!.cells.length - 4);
      expect(lgTracksOf(g.tokens), "from lg: every cell").toHaveLength(header!.cells.length);
    }
    // The plain board is as it always was: no fold, no second template.
    const plain = board(plainSlide);
    expect(gridsOf(plain).length, "premise: the plain board's header and row").toBe(2);
    expect(gridsOf(plain).every((g) => !g.tokens.some((t) => t.startsWith("lg:grid-cols-")))).toBe(true);
    expect(gridsOf(plain).every((g) => folded(g.cells).length === 0)).toBe(true);
  });

  it("the width budget, priced from the rendered classes: at 768 the six counts would leave the entrant less than nothing, the folded board leaves it room, and a plain board fits unfolded", async () => {
    const html = board(await iihfSlide());
    const tokens = rowTokens(html);
    const md = themePx("breakpoint-md");
    expect(nameTrack(html, tokens, lgTracksOf(tokens), md), "unfolded at 768: the reason it folds").toBeLessThan(0);
    expect(nameTrack(html, tokens, tracksOf(tokens), md), "folded at 768").toBeGreaterThan(0);
    const plain = board(plainSlide);
    expect(nameTrack(plain, rowTokens(plain), tracksOf(rowTokens(plain)), md), "a plain board at 768, unfolded").toBeGreaterThan(0);
  });

  it("from lg every count fits with the entrant keeping a track; at 1920 the 43-character name fits on one line", async () => {
    const html = board(await iihfSlide({ h1: LONG43 }));
    const tokens = rowTokens(html);
    for (const vw of [themePx("breakpoint-lg"), 1280]) {
      expect(nameTrack(html, tokens, lgTracksOf(tokens), vw), `the entrant's track at ${vw}`).toBeGreaterThan(0);
    }
    const cell = classesAround(html, LONG43);
    expect(cell, "the entrant is cut, not wrapped").toContain("truncate");
    const need = textWidth(DISPLAY[weightOf(cell)]!, LONG43, themePx(`text-${one(cell, /^text-(\d?xl|lg|base|sm)$/, "name size")[1]}`));
    const at1920 = nameTrack(html, tokens, lgTracksOf(tokens), 1920);
    expect(at1920, `${LONG43} needs ${need.toFixed(0)}px`).toBeGreaterThanOrEqual(need);
    // The probe can see a cut: the same name twice does not fit the same track.
    expect(textWidth(DISPLAY[weightOf(cell)]!, `${LONG43} ${LONG43}`, themePx(`text-${one(cell, /^text-(\d?xl|lg|base|sm)$/, "name size")[1]}`))).toBeGreaterThan(at1920);
  });

  it("the OTW and OTL header letters fit their count track on one line in every locale", async () => {
    const html = board(await iihfSlide());
    const header = gridsOf(html)[0]!.tokens;
    expect(header, "the header is set in capitals").toContain("uppercase");
    const size = themePx(`text-${one(header, /^text-(\d?xl|lg|base|sm)$/, "header size")[1]}`);
    const tracking = Number(one(header, /^tracking-\[([0-9.]+)em\]$/, "header tracking")[1]);
    const track = lgTracksOf(header)[4]!;
    if (track.kind !== "fixed") throw new Error("the OTW track is no longer fixed: re-derive this model");
    const wider: string[] = [];
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const labels = slideshowLabels(locale);
      for (const label of [labels.otw, labels.otl]) {
        const width = textWidth(DISPLAY[weightOf(header)]!, label.toUpperCase(), size, tracking);
        if (width > track.px) wider.push(`${locale} "${label}" is ${width.toFixed(1)}px in a ${track.px}px track`);
        checked++;
      }
    }
    expect(checked, "8 labels").toBe(8);
    expect(wider).toEqual([]);
  });
});

// ---- Export review I2 (2026-10-28, round 2): the board prints D exactly as the public table decides --------------------
//
// D exactly when a row of the table holds a draw — the public table's rule (`tableHasDraw`), no second one. A stage that
// can never draw (every set sport: a set match always has a winner; IIHF: RBG §3.4 line 343, "GP · W · OTW · OTL · L")
// therefore never prints it, and football's board prints it once a draw is on the table — not before, as the public table.
// Each slide is the BUILDER's own (`buildPublicDivisionSlides` over the stage's real rules doc), drawn by the board itself,
// so a shape with no grid template would throw here.
describe("export review I2: the kiosk board prints D exactly as the public table — never for IIHF and set sports, for football once a draw is on the table", () => {
  const NAMES = ["Ash", "Birch", "Cedar"];
  const decided = NAMES.map((n, i) => ({ entrantId: n, played: 2, won: 2 - i, drawn: 0, lost: i, points: 6 - 3 * i, rank: i + 1, metrics: {} }));
  /** Birch drew Cedar: the state a football league stores once a match ends level. */
  const withDraw = [
    { entrantId: "Ash", played: 2, won: 2, drawn: 0, lost: 0, points: 6, rank: 1, metrics: {} },
    { entrantId: "Birch", played: 2, won: 0, drawn: 1, lost: 1, points: 1, rank: 2, metrics: {} },
    { entrantId: "Cedar", played: 2, won: 0, drawn: 1, lost: 1, points: 1, rank: 3, metrics: {} },
  ];
  async function slideFor(sport: string, variant: string, rows: readonly (typeof decided)[number][] = decided): Promise<Slide> {
    const m = builtinModules.find((x) => x.key === sport);
    if (m === undefined) throw new Error(`premise: ${sport} ships`);
    const doc = unpinnedRulesDoc({ module: m, divisionConfig: m.variants[variant] });
    const slides = await buildPublicDivisionSlides({
      division: { id: "d1", name: "Open", sport_key: m.key, module_version: m.version },
      stages: [{ id: "sl", kind: "league", name: "League", table_rules: doc }],
      pools: [],
      fixtures: [],
      standings: [{ stage_id: "sl", pool_id: null, rows: [...rows] }],
      entrants: NAMES.map((n) => ({ id: n, display_name: n })),
    });
    const slide = slides.find((x) => x.kind === "standings");
    if (slide === undefined) throw new Error(`premise: ${sport}: the builder made a standings slide`);
    return slide;
  }
  /** The board's header cells (hidden-from-AT dropped) and its row grid's class tokens. */
  const drawn = (html: string) => {
    const grids = [...html.matchAll(/<div class="((?:relative )?grid [^"]*grid-cols-\[[^"]*)"[^>]*>(.*?)<\/div>(?=<div|<\/div>)/g)].map((g) => ({
      tokens: g[1]!.split(/\s+/).filter(Boolean),
      cells: [...g[2]!.matchAll(/<span(?![^>]*aria-hidden)[^>]*>([^<]*)<\/span>/g)].map((x) => x[1]!),
    }));
    if (grids.length < 2) throw new Error("premise: the board drew a header and rows");
    return { header: grids[0]!.cells, rows: grids.slice(1) };
  };

  it("badminton and volleyball (set sports), IIHF ice hockey, football before a draw: no D on the board; football with a draw on the table: D; every row a cell under every header, one track each (volleyball's Pts ratio too)", async () => {
    const labels = slideshowLabels("en");
    const cases = [
      { sport: "badminton", variant: "bwf", rows: decided, want: [labels.played, labels.won, labels.lost] },
      { sport: "volleyball", variant: Object.keys(builtinModules.find((m) => m.key === "volleyball")!.variants)[0]!, rows: decided, want: [labels.played, labels.won, labels.lost] },
      { sport: "icehockey", variant: "iihf", rows: decided, want: [labels.played, labels.won, labels.otw, labels.otl, labels.lost] },
      { sport: "football", variant: "11-a-side", rows: decided, want: [labels.played, labels.won, labels.lost] },
      { sport: "football", variant: "11-a-side", rows: withDraw, want: [labels.played, labels.won, labels.drawn, labels.lost] },
    ];
    let checked = 0;
    for (const c of cases) {
      const slide = await slideFor(c.sport, c.variant, c.rows);
      const html = board(slide);
      const { header, rows } = drawn(html);
      // A division whose order ranks on point_ratio (FIVB's volleyball) carries the ratio track after Pts: the no-draw
      // shape's ratio template.
      const ratio = slide.kind === "standings" && slide.rows.some((r) => r.pointRatio !== undefined);
      if (c.sport === "volleyball") expect(ratio, "premise: volleyball's board carries its Pts ratio").toBe(true);
      expect(header, `${c.sport}: the board's header`).toEqual(["#", labels.entrant, ...c.want, labels.points, ...(ratio ? [labels.pointRatio] : [])]);
      expect(rows, `${c.sport}: a row per entrant`).toHaveLength(NAMES.length);
      for (const r of rows) {
        expect(r.cells, `${c.sport}: a cell under every header`).toHaveLength(header.length);
        // one template track per cell (from lg, where every count shows): nothing drawn under the wrong header
        const lg = r.tokens.find((t) => t.startsWith("lg:grid-cols-["));
        const tracks = (lg === undefined ? r.tokens.find((t) => t.startsWith("grid-cols-["))! : lg).replace(/^(lg:)?grid-cols-\[|\]$/g, "").split("_")
          .reduce((n, raw) => n + (/^repeat\((\d+),/.exec(raw) ? Number(/^repeat\((\d+),/.exec(raw)![1]) : 1), 0);
        expect(tracks, `${c.sport}: one track per cell`).toBe(header.length);
      }
      expect(header.includes(labels.drawn), `${c.sport}: D on the board exactly when a row holds a draw`).toBe(c.rows.some((r) => r.drawn > 0));
      checked++;
    }
    expect(checked).toBe(5);
  });
});

// ---- W3 app-B T9 (ST-G21): a Swiss slide's tie-break columns, the BOARD half ----------------------------------------------
//
// The builder (`server/__tests__/slideshow-tiebreak-columns.test.ts`) decides WHICH columns and WHAT each cell says - the public
// table's own. What this pins is what the board does with them: one fixed track each after Pts (and after the ratio, the
// normal table's order), a template for every (result shape x 0/1/2 tie-break) combination, the entrant still the only growing
// track, and the board BELOW `2xl` exactly as it was - the two ladders (9rem each: the widest header any locale prints on one line)
// cost the entrant 288px, which cut names to 140-224px at 1280 on every Swiss shape (T9 review I1; owner ruling 2026-11-03: the
// board is a TV surface and a 1920 TV has the room), so they fold (`max-2xl:hidden`) as the IIHF split's counts fold below `lg`.
// Priced from the rendered classes, like everything above: nothing about a track is typed here but the case's own strings;
// widths, sizes and tracking are read off the markup, Tailwind's theme and the committed face.
describe("ST-G21 the standings slide's tie-break columns (layout half)", () => {
  /** The result shapes the builder makes, from the public table's own declarations: `resultColumns(apart, draws)` columns, folded
   *  to the table's phone set (`compactKeysOf`) exactly when the stage's layout splits its results. */
  const iihf = builtinModules.find((m) => m.key === "icehockey")!;
  const splitLayout = tableLayoutFor(unpinnedRulesDoc({ module: iihf, divisionConfig: iihf.variants.iihf }));
  const SHAPES = ([false, true] as const).flatMap((apart) =>
    ([true, false] as const).map((draws) => {
      const layout = apart ? splitLayout : tableLayoutFor(null);
      const keep = compactKeysOf(layout);
      const columns: StandingsSlideColumn[] = resultColumns(apart, draws).map((c) => ({
        key: c.key as StandingsSlideColumn["key"],
        compact: !apart || keep.has(c.key),
      }));
      return { apart, draws, columns, name: `${columns.length}/${columns.filter((c) => c.compact).length}` };
    }),
  );
  const TB = [
    { key: "buchholz_cut1", header: "Buchholz Cut-1" },
    { key: "buchholz", header: "Buchholz" },
  ] as const;
  const TB_CELLS = ["7.5", "6"] as const;

  function slide(shape: (typeof SHAPES)[number], opts: { ratio: boolean; tb: number; name?: string }): Slide {
    const rows = [opts.name ?? "North Harbour Rovers", "West"].map((name, i) => ({
      rank: `${i + 1}`,
      name,
      results: shape.columns.map(() => "3"),
      points: "9",
      ...(opts.ratio ? { pointRatio: "1.50" } : {}),
      ...(opts.tb > 0 ? { tiebreaks: TB_CELLS.slice(0, opts.tb) as unknown as string[] } : {}),
    }));
    return {
      kind: "standings", key: "table:s1:-:1",
      division: "Cup",
      caption: "Swiss",
      columns: shape.columns,
      level: false,
      rows,
      ...(opts.tb > 0 ? { tiebreakColumns: TB.slice(0, opts.tb).map((c) => ({ ...c })) } : {}),
    };
  }
  /** Every combination the board must have a template for: split tables never carry a ratio (the cascade refuses it, see above). */
  const COMBOS = SHAPES.flatMap((shape) =>
    [0, 1, 2].flatMap((tb) => (shape.apart ? [false] : [false, true]).map((ratio) => ({ shape, tb, ratio, label: `${shape.name}${ratio ? "+ratio" : ""} x ${tb} tie-break` }))),
  );

  const gridsOf = (html: string) =>
    [...html.matchAll(/<div class="((?:relative )?grid [^"]*grid-cols-\[[^"]*)"[^>]*>(.*?)<\/div>(?=<div|<\/div>)/g)].map((g) => ({
      tokens: g[1]!.split(/\s+/).filter(Boolean),
      cells: [...g[2]!.matchAll(/<span(?![^>]*aria-hidden)([^>]*)>([^<]*)<\/span>/g)].map((x) => ({ cls: /class="([^"]*)"/.exec(x[1]!)?.[1] ?? "", text: x[2]! })),
    }));
  /** The tracks of the template that applies at `vw`: the largest breakpoint's `grid-cols-[…]` at or below it (Tailwind's own rule). */
  function tracksAt(tokens: string[], vw: number): Track[] {
    let best: { from: number; tracks: Track[] } | undefined;
    for (const token of tokens) {
      const m = /^(?:([a-z0-9]+):)?grid-cols-\[(.+)\]$/.exec(token);
      if (!m) continue;
      const from = m[1] ? themePx(`breakpoint-${m[1]}`) : 0;
      if (vw < from || (best !== undefined && best.from > from)) continue;
      best = { from, tracks: m[2]!.split("_").flatMap((raw): Track[] => {
        const rep = /^repeat\((\d+),(.+)\)$/.exec(raw);
        return rep ? Array.from({ length: Number(rep[1]) }, () => trackOf(rep[2]!)) : [trackOf(raw)];
      }) };
    }
    if (best === undefined) throw new Error("no grid template applies");
    return best.tracks;
  }
  /** Is the cell shown at `vw`? A `max-lg:hidden` cell shows from lg, a `max-2xl:hidden` from 2xl. */
  function shownAt(cls: string, vw: number): boolean {
    for (const m of cls.matchAll(/(?:^|\s)max-([a-z0-9]+):hidden(?=\s|$)/g)) if (vw < themePx(`breakpoint-${m[1]}`)) return false;
    return true;
  }
  /** Where the ladders start (owner ruling 2026-11-03), and the widths either side of it. */
  const XXL = themePx("breakpoint-2xl");
  const XL = themePx("breakpoint-xl");
  const LG = themePx("breakpoint-lg");
  const MD = themePx("breakpoint-md");

  it("slideshow templates: every (result shape x 0/1/2 tie-break) combination has a template (counted)", () => {
    expect(SHAPES.map((s) => s.name).sort(), "the four result shapes the builder makes").toEqual(["3/3", "4/4", "5/1", "6/1"]);
    const seen = new Set<string>();
    let count = 0;
    for (const { shape, tb, ratio, label } of COMBOS) {
      const template = standingsTemplate(shape.columns, ratio, tb);
      expect(typeof template, label).toBe("string");
      expect(seen.has(template), `${label}: a template of its own`).toBe(false);
      seen.add(template);
      count++;
    }
    expect(count, "4 shapes x 3 tie-break counts, plus the ratio on the two shapes that can carry one").toBe(18);
    // refused by name, never drawn on a template with the wrong track count
    for (const shape of SHAPES) {
      expect(() => standingsTemplate(shape.columns, false, 3), `${shape.name}`).toThrow(`standings slide: no grid template for ${shape.name} result columns with 3 tie-break columns`);
    }
    expect(() => standingsTemplate(SHAPES.find((s) => s.apart)!.columns, true, 1)).toThrow("with a ratio column");
  });

  it("every combination draws one track per cell at every width (768, lg, 1280, one below 2xl, 2xl, 1920), the entrant the only growing track, tie-breaks after Pts and the ratio", () => {
    let checked = 0;
    for (const { shape, tb, ratio, label } of COMBOS) {
      const html = board(slide(shape, { ratio, tb }));
      const [header, ...rows] = gridsOf(html);
      expect(rows, label).toHaveLength(2);
      const labels = slideshowLabels("en");
      // header order: #, entrant, results..., Pts, [ratio], tie-breaks
      expect(header!.cells.map((c) => c.text), label).toEqual([
        "#", labels.entrant, ...shape.columns.map((c) => labels[c.key]), labels.points, ...(ratio ? [labels.pointRatio] : []), ...TB.slice(0, tb).map((c) => c.header),
      ]);
      for (const g of [header!, ...rows]) {
        for (const vw of [MD, LG, 1280, XXL - 1, XXL, 1920]) {
          const tracks = tracksAt(g.tokens, vw);
          const visible = g.cells.filter((c) => shownAt(c.cls, vw));
          expect(tracks, `${label} @${vw}: one track per visible cell`).toHaveLength(visible.length);
          expect(tracks.flatMap((tr, i) => (grows(tr) ? [i] : [])), `${label} @${vw}: the entrant alone grows`).toEqual([1]);
          checked++;
        }
      }
      // the cells: each row prints its own, in order, after Pts and the ratio
      const after = 2 + shape.columns.length + 1 + (ratio ? 1 : 0);
      for (const r of rows) {
        expect(r.cells.slice(after).map((c) => c.text), label).toEqual(TB_CELLS.slice(0, tb));
        for (const c of r.cells.slice(after)) expect(c.cls, `${label}: a tie-break cell folds below 2xl`).toMatch(/(^|\s)max-2xl:hidden(\s|$)/);
      }
      for (const c of header!.cells.slice(after)) expect(c.cls, `${label}: a tie-break header folds below 2xl`).toMatch(/(^|\s)max-2xl:hidden(\s|$)/);
    }
    expect(COMBOS.length, "combinations").toBe(18);
    expect(checked, "(grid x width) checks: 3 grids x 6 widths x 18").toBe(18 * 3 * 6);
  });

  it("below 2xl the board is exactly the slide it was: the same template and the same cells shown, so the entrant's 768, 1024 and 1280 tracks are unchanged (they neither gain nor lose by the columns)", () => {
    let compared = 0;
    for (const shape of SHAPES) {
      for (const ratio of shape.apart ? [false] : [false, true]) {
        const without = gridsOf(board(slide(shape, { ratio, tb: 0 })));
        const withTb = gridsOf(board(slide(shape, { ratio, tb: 2 })));
        for (let i = 0; i < without.length; i++) {
          for (const vw of [MD, LG, XL, XXL - 1]) {
            expect(tracksAt(withTb[i]!.tokens, vw), `${shape.name}${ratio ? "+ratio" : ""} @${vw}`).toEqual(tracksAt(without[i]!.tokens, vw));
            expect(withTb[i]!.cells.filter((c) => shownAt(c.cls, vw)).map((c) => c.text.length > 0), `${shape.name} @${vw}: the cells shown`).toHaveLength(without[i]!.cells.filter((c) => shownAt(c.cls, vw)).length);
            compared++;
          }
        }
      }
    }
    expect(compared, "grids x widths compared").toBe(6 * 3 * 4);
  });

  it("in EVERY combination the tie-break tracks are fixed, equal, one per column and come after the old tracks unchanged (2xl)", () => {
    let checked = 0;
    for (const { shape, tb, ratio, label } of COMBOS) {
      if (tb === 0) continue;
      const base = tracksAt(gridsOf(board(slide(shape, { ratio, tb: 0 })))[0]!.tokens, XXL);
      const tracks = tracksAt(gridsOf(board(slide(shape, { ratio, tb })))[0]!.tokens, XXL);
      expect(tracks.slice(0, base.length), `${label}: the old tracks come first, unchanged`).toEqual(base);
      const added = tracks.slice(base.length);
      expect(added, `${label}: one track per tie-break column`).toHaveLength(tb);
      for (const tr of added) expect(tr.kind, `${label}: fixed - the header and the rows share one px`).toBe("fixed");
      expect(new Set(added.map((tr) => (tr.kind === "fixed" ? tr.px : -1))).size, `${label}: all the same width`).toBe(1);
      checked++;
    }
    expect(checked, "combinations with tie-breaks").toBe(12);
  });

  // The seam, through its real producer and consumer: the BUILDER's own slide for every sport's Swiss stage is drawn by the board.
  // The hand-built slides above prove the board; the builder tests prove the slide; this proves they meet (a column the builder makes
  // that the board has no template for would throw here, and a board that dropped the cells would print none).
  it("through the real builder: every sport's and declared cfg's Swiss slide is drawn by the board with its tie-break headers and its cells, in order (registry sweep, counted)", async () => {
    let drawn = 0;
    let withTiebreaks = 0;
    const shapes = new Set<string>();
    const sports = forEachSport(() => {});
    for (const m of builtinModules) {
      for (const { cfg } of declaredCfgs(m)) {
        const doc = unpinnedRulesDoc({ module: m, kind: "swiss", divisionConfig: cfg });
        const rows = ["a", "b", "c"].map((id, i) => ({
          entrantId: id,
          played: 3,
          won: 3 - i,
          drawn: 0,
          lost: i,
          points: 9 - 3 * i,
          rank: i + 1,
          metrics: { points_won: 63 - 7 * i, points_lost: 42, sets_won: 6 - i, sets_lost: 1 + i, buchholz: 7.5 - 1.5 * i, buchholz_cut1: 6 - i, opp_diff: 3 - 2 * i },
        }));
        const slides = await buildPublicDivisionSlides({
          division: { id: "d1", name: "Open", sport_key: m.key, module_version: m.version },
          stages: [{ id: "sw", kind: "swiss", name: "Swiss", table_rules: doc }],
          pools: [],
          fixtures: [],
          standings: [{ stage_id: "sw", pool_id: null, rows }],
          entrants: rows.map((r) => ({ id: r.entrantId, display_name: `Team ${r.entrantId}` })),
        });
        const built = slides.find((x) => x.kind === "standings");
        if (built === undefined || built.kind !== "standings") throw new Error(`premise: ${m.key}: the builder made a standings slide`);
        const [header, ...bodies] = gridsOf(board(built));
        const columns = built.tiebreakColumns ?? [];
        expect(columns.length, `${m.key}: a Swiss slide carries its two`).toBe(2);
        expect(header!.cells.slice(-columns.length).map((c) => c.text), `${m.key}: the header`).toEqual(columns.map((c) => c.header));
        bodies.forEach((g, i) => expect(g.cells.slice(-columns.length).map((c) => c.text), `${m.key}: row ${i}`).toEqual(built.rows[i]!.tiebreaks));
        expect(bodies, `${m.key}: a row per entrant`).toHaveLength(rows.length);
        shapes.add(`${built.columns.length}/${built.columns.filter((c) => c.compact).length}${built.rows.some((r) => r.pointRatio !== undefined) ? "+ratio" : ""}`);
        drawn++;
        withTiebreaks += columns.length;
      }
    }
    expect(sports, "sports in the registry").toBe(11);
    expect(drawn, "(sport, cfg) Swiss slides drawn").toBeGreaterThan(sports);
    expect(withTiebreaks, "tie-break columns drawn").toBe(drawn * 2);
    expect(shapes.size, `anti-vacuity: the registry makes more than one board shape (${[...shapes].sort().join(", ")})`).toBeGreaterThan(2);
  });

  // ---- what a tie-break track can hold, priced from the rendered classes ---------------------------------------------
  /** The widths of the tie-break tracks (the last `tb` of the 2xl template). */
  const tbTracksPx = (html: string, tb: number): number[] =>
    tracksAt(gridsOf(html)[0]!.tokens, XXL)
      .slice(-tb)
      .map((tr) => {
        if (tr.kind !== "fixed") throw new Error("a tie-break track is no longer fixed: re-derive this model");
        return tr.px;
      });
  const headerType = (html: string) => {
    const header = gridsOf(html)[0]!.tokens;
    expect(header, "the header is set in capitals").toContain("uppercase");
    return {
      size: themePx(`text-${one(header, /^text-(\d?xl|lg|base|sm)$/, "header size")[1]}`),
      tracking: Number(one(header, /^tracking-\[([0-9.]+)em\]$/, "header tracking")[1]),
      face: DISPLAY[weightOf(header)]!,
    };
  };

  it("the header of each tie-break column fits its track on ONE line in every locale, in EVERY combination (the engine's keys, the public dictionary's words); the probe can see a wrap", async () => {
    const wider: string[] = [];
    let checked = 0;
    let widest = { px: 0, what: "" };
    const words: { locale: string; key: string; abbr: string }[] = [];
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const dict = await getDictionary(locale, "public");
      for (const d of DERIVED_METRICS.filter((x) => ["buchholz_cut1", "buchholz", "opp_diff"].includes(x.key))) {
        const { abbr } = columnHeader({ key: d.key, label: d.label }, (k) => t(dict, k));
        expect(abbr.startsWith("table."), `${locale} ${d.key} resolves`).toBe(false);
        words.push({ locale, key: d.key, abbr });
      }
    }
    expect(words, "3 keys x 4 locales").toHaveLength(12);
    for (const { shape, tb, ratio, label } of COMBOS) {
      if (tb === 0) continue;
      const html = board(slide(shape, { ratio, tb }));
      const type = headerType(html);
      for (const px of tbTracksPx(html, tb)) {
        for (const w of words) {
          const need = textWidth(type.face, w.abbr.toUpperCase(), type.size, type.tracking);
          if (need > widest.px) widest = { px: need, what: `${w.locale} "${w.abbr}"` };
          if (need > px) wider.push(`${label}: ${w.locale} ${w.key} "${w.abbr}" is ${need.toFixed(1)}px in a ${px}px track`);
          checked++;
        }
      }
    }
    expect(checked, "(track x word) checks: 6 shapes x (1 + 2 tie-break tracks) = 18 tracks, 12 words").toBe(18 * 12);
    expect(wider, "a label wider than its track wraps to a second line").toEqual([]);
    // the probe can say no: the widest label overflows a 7rem track, so 9rem is not slack for nothing
    expect(widest.px, `the widest header (${widest.what})`).toBeGreaterThan(themePx("spacing") * 28);
  });

  it("the track holds the widest realistic cell with air to spare, in every combination: 1000.5 (a thousand-point Buchholz), a four-digit negative Opp diff, and the half spelling", () => {
    const air = spacingPx("2");
    let checked = 0;
    for (const { shape, tb, ratio, label } of COMBOS) {
      if (tb === 0) continue;
      const html = board(slide(shape, { ratio, tb }));
      const row = gridsOf(html)[1]!;
      const cell = row.cells.at(-1)!;
      const size = themePx(`text-${one(cell.cls.split(/\s+/), /^text-(\d?xl|lg|base|sm)$/, "tie-break cell size")[1]}`);
      for (const value of [pointsText(1000.5, "whole"), pointsText(-1000, "whole"), pointsText(1000.5, "half")]) {
        for (const px of tbTracksPx(html, tb)) {
          // semibold is the wider face and the cell sets no weight: the safe direction
          expect(px, `${label}: ${value}`).toBeGreaterThanOrEqual(textWidth(DISPLAY[600]!, value, size) + air);
          checked++;
        }
      }
    }
    expect(checked, "(track x value) checks: 18 tracks x 3 values").toBe(18 * 3);
  });

  // ---- what the extra tracks cost the entrant ------------------------------------------------------------------------
  const nameTrackAt = (html: string, vw: number): number => {
    const row = gridsOf(html).find((g) => g.tokens.includes("relative"))!;
    const tracks = tracksAt(row.tokens, vw);
    const pad = spacingPx(one(row.tokens, /^px-(\d+(?:\.\d+)?)$/, "row px")[1]!);
    const gap = spacingPx(one(row.tokens, /^gap-x-(\d+)$/, "row gap-x")[1]!);
    return slideWidth(html, vw) - 2 * pad - tracks.reduce((s, tr) => s + (tr.kind === "fixed" ? tr.px : 0), 0) - (tracks.length - 1) * gap;
  };

  // The entrant's track per board shape, from the CSS declarations ALONE - the pre-T9 tracks and the 2xl ones, never read back from
  // `standingsTemplate`. The slide is `min(vw - 96, 72rem)` wide below 2xl and `min(vw - 96, 100rem)` from it (K-2); the row pads
  // `px-6` each side (48) and puts `gap-x-5` (20) between tracks. The fixed tracks: `#` 4rem, each count 4rem, Pts 7rem, a ratio
  // 6rem, each ladder 9rem (the rem is 16px).
  //   1280 (the slide is 1152; 1152 - 48 = 1104; no ladders, they are folded below 2xl):
  //     4/4        7 tracks: 4+16+7 = 27rem = 432, 6 gaps = 120      -> 1104 - 432 - 120 = 552
  //     4/4+ratio  8 tracks: 27+6 = 33rem = 528, 7 gaps = 140        -> 1104 - 528 - 140 = 436
  //     3/3        6 tracks: 4+12+7 = 23rem = 368, 5 gaps = 100      -> 1104 - 368 - 100 = 636
  //     3/3+ratio  7 tracks: 23+6 = 29rem = 464, 6 gaps = 120        -> 1104 - 464 - 120 = 520
  //     6/1        9 tracks: 4+24+7 = 35rem = 560, 8 gaps = 160      -> 1104 - 560 - 160 = 384
  //     5/1        8 tracks: 4+20+7 = 31rem = 496, 7 gaps = 140      -> 1104 - 496 - 140 = 468
  //   1536 (the slide is min(1440, 1600) = 1440; 1440 - 48 = 1392), with the two ladders (+288, +2 tracks, +40 gaps):
  //     4/4 1392 - 720 - 160 = 512 | 4/4+ratio 1392 - 816 - 180 = 396 | 3/3 1392 - 656 - 140 = 596
  //     3/3+ratio 1392 - 752 - 160 = 480 | 6/1 1392 - 848 - 200 = 344 | 5/1 1392 - 784 - 180 = 428
  const NAME_TRACK_1280 = { "4/4": 552, "4/4+ratio": 436, "3/3": 636, "3/3+ratio": 520, "6/1": 384, "5/1": 468 } as const;
  const NAME_TRACK_2XL = { "4/4": 512, "4/4+ratio": 396, "3/3": 596, "3/3+ratio": 480, "6/1": 344, "5/1": 428 } as const;
  const shapeKey = (shape: (typeof SHAPES)[number], ratio: boolean) => `${shape.name}${ratio ? "+ratio" : ""}` as keyof typeof NAME_TRACK_1280;

  it("at 1280 the entrant keeps exactly the track it had before the ladders, in every combination (the owner's ruling: they start at 2xl), and it is never below the floor of its board shape", () => {
    let checked = 0;
    for (const { shape, tb, ratio, label } of COMBOS) {
      const html = board(slide(shape, { ratio, tb, name: LONG43 }));
      const pinned = NAME_TRACK_1280[shapeKey(shape, ratio)];
      expect(pinned, `${label}: a pinned track for the shape`).toBeGreaterThan(0);
      // the pin is the floor (a track that shrank below it is a cut the owner did not accept), and the ladders add nothing at 1280
      expect(nameTrackAt(html, 1280), `${label}: the entrant's track at 1280`).toBe(pinned);
      expect(nameTrackAt(html, XXL - 1), `${label}: and one px below the ladders`).toBe(nameTrackAt(board(slide(shape, { ratio, tb: 0, name: LONG43 })), XXL - 1));
      checked++;
    }
    expect(checked, "combinations pinned at 1280: 4 shapes x 3 tie-break counts + the ratio on two").toBe(18);
    expect(new Set(Object.values(NAME_TRACK_1280)).size, "the pins are six different tracks (the probe can tell the shapes apart)").toBe(6);
  });

  it("at 2xl, the first width that draws the ladders, the entrant keeps the pinned track of its shape, and the ladders cost it exactly their tracks and gaps", () => {
    let checked = 0;
    for (const { shape, tb, ratio, label } of COMBOS) {
      if (tb !== 2) continue;
      const html = board(slide(shape, { ratio, tb, name: LONG43 }));
      const before = nameTrackAt(board(slide(shape, { ratio, tb: 0, name: LONG43 })), XXL);
      const after = nameTrackAt(html, XXL);
      expect(after, `${label}: the entrant's track at ${XXL}`).toBe(NAME_TRACK_2XL[shapeKey(shape, ratio)]);
      // two 9rem tracks and the two gaps beside them, measured on the rendered classes
      expect(before - after, `${label}: what two ladders cost`).toBe(2 * spacingPx("36") + 2 * spacingPx("5"));
      checked++;
    }
    expect(checked, "priced shapes with two tie-breaks at 2xl").toBe(6);
  });

  it("at 1920, the TV the ladders are for, the 43-character name fits one line on every realistic Swiss shape", () => {
    let checked = 0;
    for (const { shape, tb, ratio, label } of COMBOS) {
      if (tb !== 2) continue;
      if (shape.apart) continue; // IIHF + Swiss: six counts and two ladders; a name is cut at 1920 too, which the owner sees in the shot
      const html = board(slide(shape, { ratio, tb, name: LONG43 }));
      const cellTokens = classesAround(html, LONG43);
      expect(cellTokens, "the entrant is cut, not wrapped").toContain("truncate");
      const need = textWidth(DISPLAY[weightOf(cellTokens)]!, LONG43, themePx(`text-${one(cellTokens, /^text-(\d?xl|lg|base|sm)$/, "name size")[1]}`));
      expect(nameTrackAt(html, 1920), `${label}: ${LONG43} needs ${need.toFixed(0)}px at 1920`).toBeGreaterThanOrEqual(need);
      checked++;
    }
    expect(checked, "non-split shapes with two tie-breaks at 1920 (4/4, 3/3, each with the ratio)").toBe(4);
  });
});
