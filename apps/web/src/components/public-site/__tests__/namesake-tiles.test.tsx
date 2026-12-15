// P1 g5 — NAMESAKES on the public pages: the consumers. `namesake-colours.test.tsx` proves the rule and the palette
// arithmetic; the producers' own tests (`competition-hub.test.ts`, `match-centre-sides-namesakes.test.ts`) prove the document
// carries `colourStep`. This file proves the LAST hop — that each public surface which draws an entrant's tile reads that step
// and hands it to the real `EntityLogo` — by rendering the real components over two entrants called "Ana Silva" and reading
// the tile colours out of the markup. Without it the seam is inert: a document full of steps that no component reads.
//
// `apps/web` vitest is `environment: "node"`: markup only. What a spectator SEES (two clearly different tiles, at 320 / 768 /
// 1280) is a browser question this file does not claim.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { autoColour } from "@/components/ui/entity-logo";
import { colourSteps } from "@/components/ui/namesake-colours";
import type { StandingsRow } from "@seazn/engine/competition";
import { StandingsTable } from "../standings-table";
import { ResultsGrid } from "../results-grid";
import { resultsGridData } from "../results-matrix";
import { MatchCard } from "../matches-hub/match-card";
import { KnockoutTab } from "../matches-hub/knockout-tab";
import { TeamsTab } from "../matches-hub/teams-tab";
import { StandingsTableView } from "../standings-table-view";
import { hubMatch } from "./_match-card-scenes";
import { hubDoc, knockoutView, koRound, koSide, m, tableRow, tableView, team } from "./hub-fixtures";

const dict = en as Dict;

/** The tile backgrounds in a piece of markup, in document order — the painted tiles only (`style="background:#…;color:#…"`). */
const tiles = (markup: string): string[] => [...markup.matchAll(/background:(#[0-9a-f]{6})/gi)].map((m) => m[1]!.toLowerCase());

const ANA = (entrantId: string, colourStep?: number) => ({
  masked: false,
  entrantId,
  name: "Ana Silva",
  short: "ANA",
  colour: null,
  badgeUrl: null,
  ...(colourStep === undefined ? {} : { colourStep }),
});

describe("MatchCard — the fixtures list row", () => {
  it("'Ana Silva vs Ana Silva' draws two different tiles when the document carries a step, and the old identical pair without one", () => {
    const render = (home: ReturnType<typeof ANA>, away: ReturnType<typeof ANA>) =>
      renderToStaticMarkup(
        createElement(MatchCard, {
          match: hubMatch({ header: { sides: [home, away] } }),
          dict,
          locale: "en",
          now: Date.parse("2026-09-05T12:00:00Z"),
        }),
      );

    const stepped = tiles(render(ANA("n9", 1), ANA("n1")));
    expect(stepped).toHaveLength(2);
    expect(stepped[1]).toBe(autoColour("Ana Silva")); // the first namesake: today's colour
    expect(stepped[0]).toBe(autoColour("Ana Silva", 1));
    expect(stepped[0]).not.toBe(stepped[1]);

    // Anti-vacuity: with no step on the wire (a cached document, or no namesakes) the two ARE the same colour — so the pair
    // above differs because of the step, not because the row paints two colours anyway.
    const plain = tiles(render(ANA("n9"), ANA("n1")));
    expect(plain).toHaveLength(2);
    expect(plain[0]).toBe(plain[1]);
  });
});

/** Assert a pair of tiles is the namesake pair: the stepped one first, the first-namesake (today's colour) second. */
function expectNamesakePair(pair: string[], what: string) {
  expect(pair, `${what}: both tiles painted`).toHaveLength(2);
  expect(pair[1], `${what}: the first namesake keeps today's colour`).toBe(autoColour("Ana Silva"));
  expect(pair[0], `${what}: the stepped namesake`).toBe(autoColour("Ana Silva", 1));
  expect(pair[0], `${what}: and the two differ`).not.toBe(pair[1]);
}

describe("TeamsTab — the entrants' cards", () => {
  // TWO crest sites: a team or pair opens a squad (the summary row), an INDIVIDUAL is a flat row with no squad — and
  // individuals are exactly who shares a name.
  for (const kind of ["team", "pair", "individual"] as const) {
    it(`two '${kind}' cards named 'Ana Silva' wear different tiles`, () => {
      const doc = hubDoc({
        teams: [team("n9", "Ana Silva", null, null, { kind, colourStep: 1 }), team("n1", "Ana Silva", null, null, { kind })],
      });
      expectNamesakePair(tiles(renderToStaticMarkup(<TeamsTab doc={doc} dict={dict} locale="en" />)), `teams (${kind})`);
    });
  }
});

describe("StandingsTableView — the hub's table rows", () => {
  it("two 'Ana Silva' rows wear different tiles", () => {
    const view = tableView("t1", "premier", {
      rows: [tableRow("n9", 1, { name: "Ana Silva", colourStep: 1 }), tableRow("n1", 2, { name: "Ana Silva" })],
    });
    expectNamesakePair(tiles(renderToStaticMarkup(<StandingsTableView view={view} dict={dict} testid="mh-table-t1" />)), "table");
  });
});

describe("KnockoutTab — a bracket card", () => {
  it("'Ana Silva v Ana Silva' wears two different tiles", () => {
    const side = (entrantId: string, colourStep?: number) => ({ ...koSide("Ana Silva", entrantId), ...(colourStep ? { colourStep } : {}) });
    const doc = hubDoc({
      matches: [
        m("k1", "upcoming", "2026-09-05T10:00:00.000Z", "premier", {
          stageName: "Cup",
          roundLabel: "Final",
          header: { sides: [side("n9", 1), side("n1")] },
        }),
      ],
      knockouts: [knockoutView("cup", "premier", [koRound("main-1", "Final", ["k1"])])],
    });
    const markup = renderToStaticMarkup(
      <KnockoutTab doc={doc} dict={dict} locale="en" now={Date.parse("2026-09-05T12:00:00.000Z")} />,
    );
    expectNamesakePair(tiles(markup), "knockout");
  });

  // The three crests in the banners over the bracket are not `MatchCard`s: the joint banner draws the final's two sides side by
  // side (two namesakes sharing a title is exactly where they sit together), the champion banner draws one winner.
  const final = (winnerIndex: 0 | 1 | null) => {
    const side = (entrantId: string, colourStep?: number) => ({ ...koSide("Ana Silva", entrantId), ...(colourStep ? { colourStep } : {}) });
    return m("fin", "completed", "2026-09-05T10:00:00.000Z", "premier", {
      stageName: "Cup",
      roundLabel: "Final",
      winnerIndex,
      header: { sides: [side("n9", 1), side("n1")], scoreLines: winnerIndex === null ? ["1", "1"] : ["2", "1"] },
    });
  };
  const banner = (markup: string, kind: "joint" | "champion") => {
    const at = markup.indexOf(`data-testid="mh-knockout-${kind}-premier-cup"`);
    expect(at, `the ${kind} banner is in the markup`).toBeGreaterThan(-1);
    return markup.slice(at, markup.indexOf("</div>", markup.indexOf("</div>", at) + 1) + 6);
  };

  // The stepped namesake in EITHER seat: the banner has one crest line per side, and a test with the step in one seat only
  // cannot tell the other seat's line from a missing one.
  for (const stepSeat of [0, 1] as const) {
    it(`the JOINT-winners banner draws its two crests as the namesake pair (stepped namesake in seat ${stepSeat})`, () => {
      const side = (entrantId: string, colourStep?: number) => ({ ...koSide("Ana Silva", entrantId), ...(colourStep ? { colourStep } : {}) });
      const sides = stepSeat === 0 ? [side("n9", 1), side("n1")] : [side("n1"), side("n9", 1)];
      const joint = m("fin", "completed", "2026-09-05T10:00:00.000Z", "premier", {
        stageName: "Cup",
        roundLabel: "Final",
        winnerIndex: null,
        header: { sides: sides as never, scoreLines: ["1", "1"] },
      });
      const doc = hubDoc({
        matches: [joint],
        knockouts: [
          knockoutView("cup", "premier", [koRound("main-1", "Final", ["fin"])], {
            championFixtureId: "fin",
            title: { kind: "joint", winners: ["n9", "n1"] },
          }),
        ],
      });
      const markup = renderToStaticMarkup(<KnockoutTab doc={doc} dict={dict} locale="en" now={Date.parse("2026-09-05T12:00:00.000Z")} />);
      const painted = tiles(banner(markup, "joint"));
      // In seat order: the stepped one is wherever the step was put.
      expectNamesakePair(stepSeat === 0 ? painted : [painted[1]!, painted[0]!], `joint banner (seat ${stepSeat})`);
    });
  }

  it("the champion banner carries the winner's step, so she wears the colour her card does", () => {
    const doc = hubDoc({
      matches: [final(0)], // n9 (step 1) won
      knockouts: [knockoutView("cup", "premier", [koRound("main-1", "Final", ["fin"])], { championFixtureId: "fin" })],
    });
    const markup = renderToStaticMarkup(<KnockoutTab doc={doc} dict={dict} locale="en" now={Date.parse("2026-09-05T12:00:00.000Z")} />);
    expect(tiles(banner(markup, "champion"))).toEqual([autoColour("Ana Silva", 1)]);
  });
});

// The division page of the PUBLIC site (`app/(public)/live/.../[divisionSlug]/page.tsx`) holds the division's whole entrant list
// and draws two namesake-bearing surfaces from it: the standings table and the results grid. Its one line is
// `Object.fromEntries(colourSteps(entrants.map(...)))`; the same expression builds the steps here.
const NAMESAKE_ENTRANTS = [
  { id: "n9", display_name: "Ana Silva" },
  { id: "n1", display_name: "Ana Silva" },
  { id: "b5", display_name: "Ben Jones" },
];
const pageSteps = Object.fromEntries(colourSteps(NAMESAKE_ENTRANTS.map((e) => ({ id: e.id, name: e.display_name }))));
const NAMES = Object.fromEntries(NAMESAKE_ENTRANTS.map((e) => [e.id, e.display_name]));

describe("ResultsGrid — the round-robin crosstable", () => {
  const FX = (id: string, home: string, away: string) => ({
    id, division_id: "d", stage_id: "s", pool_id: null, round_no: 1, seq_in_round: 1,
    home_entrant_id: home, away_entrant_id: away, scheduled_at: null, venue: null,
    court_label: null, status: "decided", outcome: null, summary: { headline: "3–1" },
  });
  const grid = (steps?: Record<string, number>) => {
    const data = resultsGridData({
      entrantIds: ["n9", "n1"],
      entrantNames: NAMES,
      entrantLogos: { n9: null, n1: null },
      ...(steps === undefined ? {} : { entrantColourSteps: steps }),
      fixtures: [FX("f1", "n9", "n1")] as never,
      fixtureHref: (id: string) => `/f/${id}`,
      dict,
    })!;
    return { data, markup: renderToStaticMarkup(<ResultsGrid data={data} />) };
  };

  it("the column header and the row header both carry the namesake pair's tiles", () => {
    expect(pageSteps).toEqual({ n9: 1 }); // premise: the page's expression found the pair, and only n9 steps
    const { markup } = grid(pageSteps);
    const painted = tiles(markup);
    // Two column crests (n9, n1) then two row crests (n9, n1): the same two colours, in the same order, twice.
    expect(painted).toHaveLength(4);
    expect(painted.slice(0, 2)).toEqual(painted.slice(2));
    expectNamesakePair(painted.slice(0, 2), "results grid");
  });

  it("with no steps handed in (the organiser's page, or a division without namesakes) the data and the tiles are what they were", () => {
    const { data, markup } = grid();
    expect("colourSteps" in data).toBe(false);
    const painted = tiles(markup);
    expect(painted).toHaveLength(4);
    expect(new Set(painted).size).toBe(1);
  });
});

describe("StandingsTable — the division page's table", () => {
  const row = (entrantId: string, rank: number): StandingsRow => ({
    entrantId, rank, played: 2, won: 1, drawn: 1, lost: 0, points: 4, metrics: { gf: 3, ga: 1, gd: 2 },
  });
  const render = (extra: Record<string, unknown>) =>
    renderToStaticMarkup(
      <StandingsTable
        rows={[row("n9", 1), row("n1", 2)]}
        metricSpecs={[{ key: "gf", label: "GF" }]}
        cascade={["points"]}
        entrantNames={NAMES}
        entrantLogos={{ n9: null, n1: null }}
        dict={dict}
        {...extra}
      />,
    );

  it("two 'Ana Silva' rows wear different tiles once the page hands the steps in", () => {
    expectNamesakePair(tiles(render({ entrantColourSteps: pageSteps })), "standings table");
  });

  it("without steps the two rows are the identical pair they always were", () => {
    const painted = tiles(render({}));
    expect(painted).toHaveLength(2);
    expect(painted[0]).toBe(painted[1]);
  });
});
