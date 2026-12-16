// P1 g5 — NAMESAKES on the match page: the three components that draw a side's tile from the document's header (`Side`). The
// producer (`buildSides`, match-centre-sides-namesakes.test.ts) puts `colourStep` on the side; this file proves each reader
// passes it to the real `EntityLogo` / `autoColour`, by rendering "Ana Silva" against "Ana Silva" and reading the tile colours.
// Markup only (`environment: "node"`): what a spectator sees at 320 / 768 / 1280 is a browser question.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { autoColour } from "@/components/ui/entity-logo";
import { MatchCentreHeader, type SideT } from "@/server/public-site/match-centre-schema";
import type { LiveFixtureData } from "../../live-score-data";
import { CourtCard } from "../court-card";
import { ScorecardTab } from "../scorecard-tab";
import { SetsTab } from "../sets-tab";
import { makeDoc, over } from "./fixtures";

const dict = en as Dict;
const data = {} as LiveFixtureData;

const ana = (entrantId: string, colourStep?: number): SideT => ({
  masked: false,
  entrantId,
  name: "Ana Silva",
  short: "ANA",
  colour: null,
  badgeUrl: null,
  ...(colourStep === undefined ? {} : { colourStep }),
});
/** The stepped namesake (n9, step 1) in the home seat, the first namesake (n1) away. */
const PAIR: [SideT, SideT] = [ana("n9", 1), ana("n1")];

const tilesWith = (markup: string, property: "background" | "background-color"): string[] =>
  [...markup.matchAll(new RegExp(`${property}:(#[0-9a-f]{6})`, "gi"))].map((m) => m[1]!.toLowerCase());

function expectNamesakePair(pair: string[], what: string) {
  expect(pair, `${what}: both tiles painted`).toHaveLength(2);
  expect(pair[0], `${what}: the stepped namesake`).toBe(autoColour("Ana Silva", 1));
  expect(pair[1], `${what}: the first namesake keeps today's colour`).toBe(autoColour("Ana Silva"));
  expect(pair[0]).not.toBe(pair[1]);
}

describe("CourtCard — the match page's header", () => {
  it("'Ana Silva' against 'Ana Silva' draws two different crest tiles", () => {
    const header = MatchCentreHeader.parse({ ...makeDoc().header, sides: PAIR });
    const markup = renderToStaticMarkup(<CourtCard header={header} dict={dict} />);
    // The schema kept the step (zod strips what it does not know): the header is the real parsed one.
    expect(header.sides[0].colourStep).toBe(1);
    expectNamesakePair(tilesWith(markup, "background"), "court card");
  });
});

describe("SetsTab — the chip beside each row", () => {
  it("the two rows' chips follow the same step as the card above them", () => {
    const base = makeDoc({
      sets: { kind: "sets", unit: "set", columns: ["1"], rows: [["6"], ["4"]], closedMask: [true] },
    });
    const doc = { ...base, header: { ...base.header, sides: PAIR } };
    expect(doc.header.sides[0].colourStep).toBe(1);
    const markup = renderToStaticMarkup(<SetsTab doc={doc} dict={dict} data={data} />);
    expectNamesakePair(tilesWith(markup, "background-color"), "sets chips");
  });
});

describe("ScorecardTab — each innings' crest", () => {
  it("two innings by namesake sides wear different crests", () => {
    const base = makeDoc({ overs: [over(1, ["1"], null)], secondInningsOvers: [over(1, ["1"], null)] });
    const cricket = base.cricket!;
    const doc = {
      ...base,
      header: { ...base.header, sides: PAIR },
      cricket: { ...cricket, innings: cricket.innings.map((i, k) => ({ ...i, side: PAIR[k]! })) },
    };
    expect(doc.cricket.innings.length).toBe(2); // premise: both innings exist
    const markup = renderToStaticMarkup(<ScorecardTab doc={doc} dict={dict} data={data} />);
    expectNamesakePair(tilesWith(markup, "background"), "scorecard");
  });
});
