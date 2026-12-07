// The widened design-component contract (`msg` threaded from the stage's own dictionary), driven through its REAL producer and
// its REAL consumer (AGENTS.md failure class 1 — "a seam is proven only by
// driving it through its REAL producer and consumer"; a fixture on both ends
// proves the fixture).
//
// The producer is `OverlayStage`, which owns the dictionary and the sport key
// and is the ONLY place a theme becomes a component. The match-card layer
// (the "other" design's cards, `designs/other/scenes.tsx`, group 3 H11) is the consumer of `msg` while warming/ended. Nothing
// here calls a theme with hand-written props: the stage builds `msg` from a
// REAL on-disk dictionary and the assertions read the HTML a viewer would be
// served.
//
// `environment: "node"`, no jsdom — `renderToStaticMarkup` is this directory's
// existing precedent for a real, non-mocked render of a hook-using client
// component (see overlay-stage-delay.test.tsx's own header).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { OverlayStage, type OverlayStageProps } from "../overlay-stage";
import { DESIGN_BY_SPORT, designFor } from "../designs";
import { CRICKET_DESIGN } from "../designs/cricket/cricket-design";
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "../designs/clock-goal/clock-goal-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "../designs/set/set-design";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC } from "../designs/other/other-design";
import type { SportDesign } from "../designs/types";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { t } from "@/lib/i18n-runtime";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";

const HERE = dirname(fileURLToPath(import.meta.url));
const DICT = join(HERE, "../../../dictionaries");
const LOCALES = ["en", "fr", "es", "nl"] as const;

const dictOf = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(join(DICT, locale, "public.json"), "utf8"));

const SCHEDULED: OverlayLiveData = {
  status: "scheduled",
  summary: null,
  outcome: null,
  lastSeq: 0,
  venueTz: "Europe/London",
};

function props(over: Partial<OverlayStageProps>): OverlayStageProps {
  return {
    fixtureId: "f1",
    initial: SCHEDULED,
    realtime: false,
    // A sport on the "other" design's cards (group 3 H11: Starting soon / Result / Stream ended); every sport draws its own card now, the legacy slate's is gone.
    sportKey: "carrom",
    sides: [
      { id: "home", name: "Milton Keynes Rovers" },
      { id: "away", name: "Northbridge Athletic" },
    ],
    startLabel: "Sat 14:30 BST",
    dict: dictOf("en"),
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    ...over,
  };
}

/** The Starting soon card's headline word (the card carries no start time here, so it is the plain STARTING SOON line) as the stage served it. */
const headlineOf = (html: string): string => {
  const match = html.match(/data-testid="ot-sc-plain"[^>]*>([^<]*)</);
  if (!match) throw new Error(`no card headline in:\n${html}`);
  return match[1]!;
};

/** The card's schedule line (the page's own start label inside the dictionary's template). */
const schedOf = (html: string): string => {
  const match = html.match(/data-testid="ot-sc-sched"[^>]*>([^<]*)</);
  if (!match) throw new Error(`no schedule line in:\n${html}`);
  return match[1]!;
};

// ---------------------------------------------------------------------------
// `msg` — the dictionary channel, threaded from the stage's own `dict`.
// ---------------------------------------------------------------------------
describe("OverlayStage threads its dictionary to the design (`msg`)", () => {
  it.each(LOCALES)(
    "%s: the warming card's headline served by the stage IS that locale's STARTING SOON",
    (locale) => {
      const html = renderToStaticMarkup(<OverlayStage {...props({ dict: dictOf(locale) })} />);
      expect(headlineOf(html)).toBe(t(dictOf(locale), "overlay.scene.startingSoon"));
    },
  );

  it("the same fixture in en and in fr serves DIFFERENT words — a hardcoded English literal fails this", () => {
    const en = renderToStaticMarkup(<OverlayStage {...props({ dict: dictOf("en") })} />);
    const fr = renderToStaticMarkup(<OverlayStage {...props({ dict: dictOf("fr") })} />);
    expect(dictOf("en")["overlay.scene.startingSoon"], "premise").not.toBe(dictOf("fr")["overlay.scene.startingSoon"]);
    expect(headlineOf(en)).not.toBe(headlineOf(fr));
  });

  it("the schedule line is the page's own start label in the dictionary's template - the names live on the tiles (A1)", () => {
    const html = renderToStaticMarkup(<OverlayStage {...props({ initial: { ...SCHEDULED, scheduledAtMs: Date.UTC(2026, 11, 6, 18, 30) } })} />);
    const line = schedOf(html);
    expect(line).toBe(t(dictOf("en"), "overlay.scene.scheduled", { time: "Sat 14:30 BST" }));
    expect(line, "an unsupplied var renders as `{name}`").not.toMatch(/\{[a-z]+\}/i);
    expect(html).toContain("Milton Keynes Rovers");
    expect(html).toContain("Northbridge Athletic");
  });

  it("no raw `overlay.slate.*` / `overlay.scene.*` key reaches the served HTML — `t()` returns the key on a miss", () => {
    for (const locale of LOCALES) {
      const html = renderToStaticMarkup(<OverlayStage {...props({ dict: dictOf(locale), initial: { ...SCHEDULED, scheduledAtMs: Date.UTC(2026, 11, 6, 18, 30) } })} />);
      expect(html, locale).not.toMatch(/overlay\.(slate|scene)\./);
    }
  });

  it("the dictionary the design reads is the SAME one the model reads — one channel, not two", () => {
    // A dict that carries the card's key but NOT the header key the model needs: if the design had its own second dictionary source, the card's
    // headline would resolve while the model's header did not (or vice versa). Both must come out of `props.dict`.
    const en = dictOf("en");
    const partial: Record<string, string> = { "overlay.scene.startingSoon": "ZZTOP SOON" };
    const html = renderToStaticMarkup(<OverlayStage {...props({ dict: partial })} />);
    expect(headlineOf(html), "the design reads props.dict").toBe("ZZTOP SOON");
    expect(headlineOf(html), "not some other en dictionary").not.toBe(t(en, "overlay.scene.startingSoon"));
  });
});

// ---------------------------------------------------------------------------
// Scorebug under the match card — every sport draws its design's scorebug, never slate. Per-sport overlay T1: the
// stage takes no style any more; `designFor(sportKey)` is the one choice. Every sport draws its own design now - its box under its own scene card.
// ---------------------------------------------------------------------------
describe("OverlayStage mounts scorebug + match card when scheduled", () => {
  const SPORTS = [
    "cricket",
    "football",
    "hockey",
    "icehockey",
    "tennis",
    "badminton",
    "tabletennis",
    "volleyball",
    "boardgame",
    "carrom",
    "generic",
  ] as const;

  /** Each design's scorebug and its warming match card, as its own markup names them. */
  const DRAWS = new Map<SportDesign, { scorebug: string; card: string }>([
    // Group 3 H6 / H11: the other design's box (`ot-box`) and its own match card (the signed scene cards, `ot-sc-card`).
    [OTHER_CARROM, { scorebug: 'data-testid="ot-box"', card: 'data-testid="ot-sc-card"' }],
    [OTHER_GENERIC, { scorebug: 'data-testid="ot-box"', card: 'data-testid="ot-sc-card"' }],
    [OTHER_CHESS, { scorebug: 'data-testid="ot-box"', card: 'data-testid="ot-sc-card"' }],
    [CRICKET_DESIGN, { scorebug: 'data-testid="cricket-strip"', card: 'data-testid="cricket-scene-card"' }],
    // Groups 1-2 G4b / G6: the clock-and-goal design's bug, and its own match card (the signed scene cards, `gs-scene-card`).
    [CLOCK_GOAL_FOOTBALL, { scorebug: 'data-testid="cg-bug"', card: 'data-testid="gs-scene-card"' }],
    [CLOCK_GOAL_HOCKEY, { scorebug: 'data-testid="cg-bug"', card: 'data-testid="gs-scene-card"' }],
    [CLOCK_GOAL_ICEHOCKEY, { scorebug: 'data-testid="cg-bug"', card: 'data-testid="gs-scene-card"' }],
    // Groups 1-2 G5b / G6: the set design's box (`st-box`), and its own match card (the signed scene cards, `gs-scene-card`).
    [SET_TENNIS, { scorebug: 'data-testid="st-box"', card: 'data-testid="gs-scene-card"' }],
    [SET_BADMINTON, { scorebug: 'data-testid="st-box"', card: 'data-testid="gs-scene-card"' }],
    [SET_TABLETENNIS, { scorebug: 'data-testid="st-box"', card: 'data-testid="gs-scene-card"' }],
    [SET_VOLLEYBALL, { scorebug: 'data-testid="st-box"', card: 'data-testid="gs-scene-card"' }],
  ]);

  it("PREMISE: the sweep is the design table's own sports — a sport added there and not here reds", () => {
    expect([...SPORTS].sort()).toEqual(Object.keys(DESIGN_BY_SPORT).sort());
  });

  it.each(SPORTS)("%s shows its design's scorebug under the match card, the root naming the design", (sportKey) => {
    const html = renderToStaticMarkup(<OverlayStage {...props({ sportKey })} />);
    const draws = DRAWS.get(designFor(sportKey));
    expect(draws, `${sportKey}: a design with no typed scorebug — add it to DRAWS`).toBeDefined();
    expect(html, `${sportKey} scorebug`).toContain(draws!.scorebug);
    expect(html, "the root names the design").toContain(`data-design="${designFor(sportKey).id}"`);
    expect(html, "warming card layer").toContain(draws!.card);
  });
});

// ---------------------------------------------------------------------------
// Live: no match card, so the scorebug ignores overlay.slate.* dictionary keys.
// ---------------------------------------------------------------------------
describe("the scorebug ignores slate copy while LIVE (no match card)", () => {
  const LIVE: OverlayLiveData = {
    status: "in_play",
    summary: null,
    outcome: null,
    lastSeq: 1,
    venueTz: "Europe/London",
  };

  it("renders BYTE-IDENTICALLY whether or not the dictionary carries the slate copy", () => {
    const withSlate = dictOf("en");
    const withoutSlate = Object.fromEntries(
      Object.entries(withSlate).filter(([k]) => !k.startsWith("overlay.slate.") && !k.startsWith("overlay.scene.")),
    );
    // Chess draws the other design's box, which reads nothing from the card copy while live.
    expect(designFor("boardgame"), "premise: boardgame draws the chess design").toBe(OTHER_CHESS);
    const a = renderToStaticMarkup(<OverlayStage {...props({ dict: withSlate, initial: LIVE, sportKey: "boardgame" })} />);
    const b = renderToStaticMarkup(<OverlayStage {...props({ dict: withoutSlate, initial: LIVE, sportKey: "boardgame" })} />);
    expect(a).toBe(b);
    expect(a).toContain('data-testid="ot-box"');
    expect(a).not.toContain('data-testid="ot-sc-card"');
  });

  it("the match card, on the SAME pair of dictionaries while scheduled, does move", () => {
    const withCopy = dictOf("en");
    const withoutCopy = Object.fromEntries(
      Object.entries(withCopy).filter(([k]) => !k.startsWith("overlay.slate.") && !k.startsWith("overlay.scene.")),
    );
    const a = renderToStaticMarkup(<OverlayStage {...props({ dict: withCopy })} />);
    const b = renderToStaticMarkup(<OverlayStage {...props({ dict: withoutCopy })} />);
    expect(a).not.toBe(b);
    expect(a).toContain(withCopy["overlay.scene.startingSoon"]);
    expect(b).toContain("overlay.scene.startingSoon");
  });
});
