// A match idle for 24 hours (#240) on the hall TV channel's own scenes: the Results turn files it and the bracket tile stops
// outlining it as live, both reading "Not finished" in the screen's language. Every slide comes out of the real public builder
// over the engine's own recorded streams (`inPlaySummary`), never a row typed in; the word is the PUBLIC dictionary's
// `matchCentre.status.not_finished`, read back from the dictionary and never typed here.
// 1920x1080 only (owner, 2026-12-12). What Chrome draws is the screenshots'.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "font-tv-sentinel", className: "" }) }));

import { getDictionary } from "@/lib/i18n";
import { t } from "@/lib/i18n-runtime";
import { LOCALES } from "@/lib/i18n-constants";
import { NOT_FINISHED_KEY } from "@/lib/live-staleness";
import { SPORTS, inPlaySummary } from "@/lib/score/__tests__/_golden";
import { buildPublicDivisionSlides, type PublicSlideInput } from "@/server/slideshow-data";
import { channelWords } from "@/server/slideshow-labels";
import { BracketScene } from "../bracket-scene";
import { bracketTurns } from "../bracket-turns";
import { ResultsScene } from "../results-scene";
import type { FixturesSlide } from "../types";
import { slideFrom, storedRows } from "./_bracket";
import { attr, elements, text, tileOf, tilesOf } from "./_markup";

const EN = channelWords("en");
const results = (slide: FixturesSlide, words = EN) => renderToStaticMarkup(createElement(ResultsScene, { slide, words }));

/** One in-play match in `sport`, stale or not, plus one decided match, through the real public builder. */
async function resultsOf(sport: string, stale: boolean, orgLocale = "en"): Promise<FixturesSlide | null> {
  const summary = inPlaySummary(sport, (s) => (s.perSide?.length ?? 0) === 2);
  if (summary === null) return null;
  const [home, away] = summary.perSide!.map((p) => p.entrantId) as [string, string];
  const fixtures: PublicSlideInput["fixtures"] = [
    { id: "x", stage_id: "s1", round_no: 1, seq_in_round: 1, home_entrant_id: home, away_entrant_id: away, status: "in_play", live_stale: stale, summary },
    { id: "d", stage_id: "s1", round_no: 1, seq_in_round: 2, home_entrant_id: home, away_entrant_id: away, status: "decided", summary: null },
  ];
  const slides = await buildPublicDivisionSlides({
    orgLocale,
    division: { id: "d1", name: "Open", sport_key: sport },
    stages: [{ id: "s1", kind: "league", name: "League" }],
    pools: [],
    fixtures,
    standings: [],
    entrants: [home, away].map((id, i) => ({ id, display_name: i === 0 ? "Rao Iyer" : "De Vries Smit", kind: "team" })),
  });
  return slides.find((s): s is FixturesSlide => s.kind === "fixtures" && s.scene === "results") ?? null;
}

describe("the Results scene reads a stale match as Not finished", () => {
  it("in every registered sport: the word on the stale row, never the raw status, and none on a result or a live match", async () => {
    const word = t(await getDictionary("en", "public"), NOT_FINISHED_KEY);
    expect(word, "premise: the key resolves to a sentence, not the dotted key").not.toBe(NOT_FINISHED_KEY);
    let sports = 0;
    const withoutSummary: string[] = [];
    for (const sport of SPORTS) {
      const stale = await resultsOf(sport, true);
      if (stale === null) {
        withoutSummary.push(sport);
        continue;
      }
      expect(stale.items.map((i) => [i.status, i.notFinished ?? false]).sort(), `${sport}: the result and the stale row`).toEqual([["decided", false], ["in_play", true]]);
      const out = results(stale);
      const marks = elements(out, "tvc-not-finished");
      expect(marks.map(text), `${sport}: the word, once, from the dictionary`).toEqual([word]);
      expect(out, `${sport}: the raw status never reaches the screen`).not.toContain("in_play");
      // The pair: the same match scored recently is on no Results row (the live scene draws it), and a result carries no word.
      const live = await resultsOf(sport, false);
      expect(elements(results(live!), "tvc-not-finished"), `${sport}: live carries no word`).toEqual([]);
      expect(live!.items.map((i) => i.status), `${sport}: live is on no Results row`).toEqual(["decided"]);
      sports++;
    }
    expect(sports + withoutSummary.length).toBe(SPORTS.length);
    expect(sports, "anti-vacuity: sports read").toBeGreaterThan(0);
  }, 120_000);

  it("a stale match with no structured score says it where the score would stand, in the screen's own words", async () => {
    const slide = (await resultsOf("badminton", true))!;
    const bare: FixturesSlide = { ...slide, items: slide.items.map((i) => (i.notFinished ? { ...i, score: null } : i)) };
    expect(bare.items.some((i) => i.notFinished && i.score === null), "premise: the stale row has no score").toBe(true);
    const out = results(bare);
    expect(elements(out, "tvc-score-words").map(text), "where the score would stand").toContain(EN.notFinished);
    expect(elements(out, "tvc-not-finished"), "said once: not again on the meta line").toEqual([]);
    expect(text(out)).not.toContain("in_play");
  });

  it("is the screen's language: every locale reads the public dictionary's word, and the locales differ", async () => {
    const seen = new Set<string>();
    for (const locale of LOCALES) {
      const expected = t(await getDictionary(locale, "public"), NOT_FINISHED_KEY);
      expect(expected, `${locale}: resolves`).not.toBe(NOT_FINISHED_KEY);
      expect(channelWords(locale).notFinished, `${locale}: the channel's word`).toBe(expected);
      seen.add(expected);
      const slide = (await resultsOf("badminton", true, locale))!;
      expect(elements(results(slide, channelWords(locale)), "tvc-not-finished").map(text), `${locale}: drawn`).toEqual([expected]);
    }
    expect(seen.size, "anti-vacuity: the four locales do not share one word").toBeGreaterThan(1);
  }, 60_000);
});

describe("the bracket scene stops outlining a stale match", () => {
  it("a stale tile is not live and says Not finished; its live neighbour is outlined and says nothing", async () => {
    const summary = { perSide: [{ line: "1" }, { line: "0" }] };
    const rows = storedRows("knockout", 8).map((r) => {
      if (r.round_no !== 1) return r;
      if (r.seq_in_round === 1) return { ...r, status: "in_play", live_stale: true, summary };
      return r.seq_in_round === 2 ? { ...r, status: "in_play", live_stale: false, summary } : r;
    });
    const first = rows.filter((r) => r.round_no === 1).sort((a, b) => a.seq_in_round - b.seq_in_round);
    const html = renderToStaticMarkup(createElement(BracketScene, { turn: bracketTurns(await slideFrom("knockout", rows, 8))[0]!, words: EN }));
    const [stale, live] = [tileOf(html, first[0]!.id)!, tileOf(html, first[1]!.id)!];
    expect(stale, "premise: both are tiles").toBeDefined();
    expect(attr(stale, "data-live"), "stale: not outlined").toBeUndefined();
    expect(attr(live, "data-live"), "the pair: a recent match in play is").toBe("true");
    expect(elements(stale, "slide-not-finished").map(text)).toEqual([EN.notFinished]);
    expect(elements(live, "slide-not-finished")).toEqual([]);
    expect(tilesOf(html).filter((tile) => attr(tile, "data-live") === "true").map((tile) => attr(tile, "data-fixture"))).toEqual([first[1]!.id]);
  });
});
