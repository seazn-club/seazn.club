// W7a T15 round 2 (re-review N2 + the TEAM header): the public americano/mexicano Standings table explains a credited total the way the
// panel does - the credit mark ("incl. 22.5 avg"), a Byes column before Pts, a shared place printed "1=", the ranking line under the
// table - and heads its names "Player". Both public tables: the division page's / embed's `StandingsTable` and the hub's
// `buildTableView`. A league table (another kind) is unchanged: "Team", no Byes, no mark, no line.
//
// EXPECTED VALUES: the copy is the PANEL's (ui.json `americano.*`), read per locale from that dictionary - never typed here; the row
// facts are the stored row's (`americanoStoredTable`'s metrics), set by hand below.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { StandingsRow } from "@seazn/engine/competition";
import { builtinModules } from "@seazn/engine/sports";
import { defaultOrderOf } from "@seazn/engine/testkit";
import en from "@/dictionaries/en/public.json";
import es from "@/dictionaries/es/public.json";
import fr from "@/dictionaries/fr/public.json";
import nl from "@/dictionaries/nl/public.json";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { AMERICANO_BYES_METRIC, AMERICANO_CREDIT_METRIC } from "@/lib/americano-standings";
import { StandingsTable } from "@/components/public-site/standings-table";
import { buildTableView } from "../standings-view";
import { TableView } from "../competition-hub-schema";

const PUBLIC = { en, es, fr, nl } as unknown as Record<string, Dict>;
const UI = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as unknown as Record<string, Record<string, string>>;
const GENERIC = builtinModules.find((m) => m.key === "generic")!;

/** Two players sharing first (rank 1, 1), one credited (22.5 of her 112.5), one with two byes; a third alone in 3rd. */
const row = (entrantId: string, rank: number, points: number, byes: number, credit: number): StandingsRow => ({
  entrantId,
  rank,
  played: 4,
  won: 2,
  drawn: 0,
  lost: 2,
  points,
  metrics: { for: 90, against: 65, diff: 25, [AMERICANO_BYES_METRIC]: byes, [AMERICANO_CREDIT_METRIC]: credit },
});
const ROWS = [row("a", 1, 112.5, 1, 22.5), row("b", 1, 112.5, 2, 0), row("c", 3, 80, 0, 0)];
const NAMES = { a: "Ann", b: "Bob", c: "Cat" };

const divisionHtml = (dict: Dict, stageKind: string) =>
  renderToStaticMarkup(
    <StandingsTable rows={ROWS} metricSpecs={GENERIC.metrics} cascade={defaultOrderOf(GENERIC)} entrantNames={NAMES} dict={dict} stageKind={stageKind} />,
  );
const hubView = (dict: Dict, stageKind: string) =>
  buildTableView({
    id: "t",
    division: { id: "d1", slug: "div", name: "Div" },
    caption: "Americano",
    rules: null,
    dateOf: () => null,
    fullHref: "/x",
    metricSpecs: GENERIC.metrics,
    cascade: defaultOrderOf(GENERIC),
    rows: ROWS,
    entrantNames: NAMES,
    entrantLogos: {},
    entrantColours: {},
    championIds: [],
    updatedAt: "2026-12-05T10:00:00Z",
    msg: (k, v) => t(dict, k, v),
    stageKind,
  });

describe("W7a T15 round 2 the public americano table explains its totals", () => {
  it("W7a T15 N2 the public copy IS the panel's, in every locale (table.americano.* = ui americano.*; Player = americano.player)", () => {
    let checked = 0;
    for (const locale of Object.keys(PUBLIC)) {
      const pub = PUBLIC[locale] as unknown as Record<string, string>;
      const ui = UI[locale]!;
      for (const k of ["byes", "credit", "creditTitle", "tieLine"]) {
        expect(pub[`table.americano.${k}`], `${locale} ${k}`).toBe(ui[`americano.${k}`]);
        checked++;
      }
      expect(pub["table.player"], `${locale} Player`).toBe(ui["americano.player"]);
      checked++;
    }
    expect(checked).toBe(20);
  });

  for (const locale of Object.keys(PUBLIC)) {
    it(`W7a T15 N2 the division page's table (${locale}): Player, the credit mark, Byes before Pts, 1=, the ranking line`, () => {
      const dict = PUBLIC[locale]!;
      const ui = UI[locale]!;
      const html = divisionHtml(dict, "americano");
      expect(html).toContain(`>${ui["americano.player"]}</th>`);
      expect(html).not.toContain(`>${t(dict, "table.team")}</th>`);
      expect(html).toContain(ui["americano.credit"]!.replace("{points}", "22.5"));
      expect(html).toContain(ui["americano.creditTitle"]!.replace("{points}", "22.5"));
      // Only the credited row is marked.
      expect(html.match(/data-marker="credit"/g)?.length, "one credit mark").toBe(1);
      // Byes: the header, then each row's count, in the column just before Pts.
      expect(html).toContain(`data-col="byes"`);
      // Each row's count, in the cell immediately before the Pts cell (the one cell styled as the points).
      for (const [id, n] of [["a", 1], ["b", 2], ["c", 0]] as const) {
        expect(html).toContain(`data-testid="standings-byes-${id}" class="px-2.5 py-2.5 text-right tabular-nums text-zinc-600">${n}</td><td class="px-2.5 py-2.5 text-right tabular-nums last:pr-4 font-display`);
      }
      // The shared first place: "1=" twice; the lone third: "3".
      expect(html.match(/>1=</g)?.length, "1= on both co-leaders").toBe(2);
      expect(html).toContain(">3</span>");
      expect(html).toContain(`data-testid="standings-americano-tie-line"`);
      expect(html).toContain(ui["americano.tieLine"]!.replace(/'/g, "&#x27;"));
    });
  }

  it("W7a T15 N2 the hub's view: Player, the credit marker, Byes before Pts with its cells, sharedPlace, the ranking line; it parses", () => {
    const view = hubView(en as unknown as Dict, "americano");
    expect(TableView.parse(view)).toBeTruthy();
    expect(view.nameHeader).toBe(enUi["americano.player"]);
    expect(view.tieLine).toBe(enUi["americano.tieLine"]);
    const keys = view.columns.map((c) => c.key);
    expect(keys.indexOf("byes"), "Byes just before Pts").toBe(keys.indexOf("points") - 1);
    const at = keys.indexOf("byes");
    expect(view.rows.map((r) => [r.entrantId, r.cells[at], r.cells.length, r.cellNotes?.length])).toEqual([
      ["a", "1", keys.length, keys.length],
      ["b", "2", keys.length, keys.length],
      ["c", "0", keys.length, keys.length],
    ]);
    expect(view.rows.map((r) => [r.entrantId, r.sharedPlace ?? false, (r.markers ?? []).map((m) => m.kind)])).toEqual([
      ["a", true, ["credit"]],
      ["b", true, []],
      ["c", false, []],
    ]);
    expect(view.rows[0]!.markers![0]!.text).toBe(enUi["americano.credit"].replace("{points}", "22.5"));
  });

  it("W7a T15 N2 a league table is unchanged: Team, no Byes, no mark, no 1=, no line (both tables)", () => {
    const dict = en as unknown as Dict;
    const html = divisionHtml(dict, "league");
    expect(html).toContain(`>${t(dict, "table.team")}</th>`);
    expect(html).not.toContain(`data-col="byes"`);
    expect(html).not.toContain(`data-marker="credit"`);
    expect(html).not.toMatch(/>1=</);
    expect(html).not.toContain("standings-americano-tie-line");
    const view = hubView(dict, "league");
    expect([view.nameHeader, view.tieLine, view.columns.some((c) => c.key === "byes"), view.rows.some((r) => r.sharedPlace || r.markers)]).toEqual([
      undefined,
      undefined,
      false,
      false,
    ]);
  });
});
