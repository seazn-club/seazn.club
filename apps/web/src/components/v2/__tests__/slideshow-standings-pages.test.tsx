// The standings slide on a TV: every row of the page drawn, only the table's real leader marked, a long name shrunk before it is
// cut, and the table held to the screen. `apps/web` vitest has no layout: the classes and styles are read here, and the
// screenshots (1280x720, 1920x1080) are what shows them hold.
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { Slideshow } from "@/components/v2/slideshow";
import { heightScale } from "@/components/v2/fit-to-width";
import type { Slide, StandingsSlideColumn } from "@/server/slideshow-data";
import { slideshowLabels } from "@/server/slideshow-labels";
import { nameEm } from "@/components/kiosk/name-width";

type Standings = Extract<Slide, { kind: "standings" }>;

const COLUMNS: StandingsSlideColumn[] = (["played", "won", "drawn", "lost"] as const).map((key) => ({ key, compact: true }));
const table = (from: number, count: number, over: Partial<Standings> = {}): Standings => ({
  kind: "standings", key: "table:s1:-:1",
  division: "Cup",
  caption: "League",
  columns: COLUMNS,
  level: false,
  rows: Array.from({ length: count }, (_, i) => ({ rank: `${from + i}`, name: `Entrant ${from + i}`, results: ["3", "2", "0", "1"], points: "6" })),
  ...over,
});
const board = (...slides: Slide[]) =>
  renderToStaticMarkup(createElement(Slideshow, { competitionId: "c1", title: "Cup", slides, backHref: "/", liveHref: "/x", labels: slideshowLabels("en") }));

const rowsIn = (html: string) => [...html.matchAll(/<div class="relative grid /g)].length;
const BAR = "absolute inset-y-0 left-0 w-1 rounded-l-lg bg-accent";
const CHIP = "rounded-md bg-accent font-display";
const classesOf = (tag: string) => (/class="([^"]*)"/.exec(tag)?.[1] ?? "").split(/\s+/).filter(Boolean);
const rootClasses = (html: string) => classesOf(/<div[^>]*class="relative flex [^"]*bg-court[^"]*"/.exec(html)![0]);

describe("the standings slide draws its whole page", () => {
  it("every row it is handed is drawn: nothing is dropped at a number", () => {
    let checked = 0;
    for (const n of [1, 4, 8, 12]) {
      expect(rowsIn(board(table(1, n))), `${n} rows`).toBe(n);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("only the table's real leader is marked: page 2's first row is ninth, not first", () => {
    const first = board(table(1, 8, { page: { n: 1, of: 2 } }));
    expect(first).toContain(BAR);
    expect(first).toContain(CHIP);
    const second = board(table(9, 2, { page: { n: 2, of: 2 } }));
    expect(second).toContain(">9<");
    expect(second).not.toContain(BAR);
    expect(second).not.toContain(CHIP);
  });

  it("says which page it is beside the title, and leaves the title itself the table's caption", () => {
    const html = board(table(9, 2, { page: { n: 2, of: 3 } }));
    expect(/data-testid="slide-page"[^>]*>([^<]*)</.exec(html)?.[1]).toBe("2/3");
    expect(/<h2[^>]*>(.*?)<\/h2>/.exec(html)![1], "readers of the board find a table by its title").toBe("League");
    expect(board(table(1, 8))).not.toContain("slide-page");
  });
});

describe("a long name shrinks to its room before it is cut", () => {
  const theme = readFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve("tailwindcss/package.json")), "theme.css"), "utf8");
  const rem = (name: string) => Number(new RegExp(`--${name}:\\s*([0-9.]+)rem`).exec(theme)![1]);

  it("from lg, between the name's own size and six tenths of it, from the name's own width", () => {
    const long = "Vandenberghe-Okonkwo / Charalambous-Whitfield";
    const html = board(table(1, 2, { rows: [long, "Ng / Wu"].map((name, i) => ({ rank: `${i + 1}`, name, results: ["1", "1", "0", "0"], points: "3" })) }));
    const emOf = (name: string) => {
      const wrap = new RegExp(`<span style="--ss-name-em:([0-9.]+)" class="([^"]*)"><span class="([^"]*)">${name.replace(/\//g, "\\/")}</span>`).exec(html);
      if (!wrap) throw new Error(`no shrinking name for "${name}"`);
      expect(wrap[2]!.split(" "), "the room the name is measured against").toContain("[container-type:inline-size]");
      const cls = wrap[3]!.split(" ");
      expect(cls).toEqual(expect.arrayContaining(["truncate", "text-3xl"]));
      const clamp = cls.map((c) => /^lg:text-\[length:clamp\(([0-9.]+)rem,calc\(100cqi\/var\(--ss-name-em\)\),([0-9.]+)rem\)\]$/.exec(c)).find((m) => m !== null);
      if (!clamp) throw new Error("no lg shrink clamp on the name");
      expect(Number(clamp[2]), "full size is the name's own").toBe(rem("text-3xl"));
      expect(Number(clamp[1])).toBeCloseTo(0.6 * rem("text-3xl"), 3);
      return Number(wrap[1]);
    };
    expect(emOf(long)).toBeGreaterThan(emOf("Ng / Wu"));
    // Archivo's measure scaled down for the condensed face: under it, never over.
    expect(emOf(long)).toBeLessThan(nameEm(long));
  });
});

describe("the table is held to the screen", () => {
  it("from lg the board takes the screen's height and the table is fitted into what the title leaves", () => {
    const html = board(table(1, 8));
    expect(rootClasses(html)).toEqual(expect.arrayContaining(["min-h-screen", "lg:h-screen", "lg:min-h-0"]));
    const host = classesOf(/<div [^>]*data-testid="fit-to-height"[^>]*>/.exec(html)![0]);
    expect(host).toEqual(expect.arrayContaining(["lg:h-full", "lg:min-h-0", "lg:overflow-hidden"]));
    expect(host, "below lg the page grows with the table").not.toContain("h-full");
  });

  it("a short TV tightens the rows rather than shrinking the type, and only from lg", () => {
    const html = board(table(1, 8));
    const row = classesOf(/<div class="relative grid [^"]*"/.exec(html)![0]);
    expect(row).toEqual(expect.arrayContaining(["py-2.5", "lg:[@media(max-height:800px)]:py-1"]));
    expect(html).toContain("lg:[@media(max-height:800px)]:space-y-1.5");
    expect(html, "every short-screen tightening is a TV's").not.toMatch(/[\s"]\[@media\(max-height:800px\)\]:/);
  });

  it("heightScale: never above one, the share of the height from lg, and untouched below it", () => {
    expect(heightScale(600, 400, true)).toBe(1);
    expect(heightScale(300, 400, true)).toBe(0.75);
    expect(heightScale(300, 400, false)).toBe(1);
    expect(heightScale(0, 400, true), "a board behind the phone card has no height").toBe(1);
  });

  it("more slides than the footer can dot keep the counter and drop the dots", () => {
    const many = (n: number) => board(...Array.from({ length: n }, (_, i) => table(1, 1, { caption: `T${i}` })));
    const dots = (html: string) => [...html.matchAll(/aria-label="Slide \d+"/g)].length;
    expect(dots(many(40))).toBe(40);
    expect(dots(many(41))).toBe(0);
    expect(many(41)).toContain("1 / 41");
  });
});
