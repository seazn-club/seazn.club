// The widened theme-component contract, driven through its REAL producer and
// its REAL consumer (AGENTS.md failure class 1 — "a seam is proven only by
// driving it through its REAL producer and consumer"; a fixture on both ends
// proves the fixture).
//
// The producer is `OverlayStage`, which owns the dictionary and the sport key
// and is the ONLY place a theme becomes a component. The match-card layer
// (`OverlayMatchCard`) is the consumer of `msg` while warming/ended. Nothing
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
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN, designFor } from "../designs";
import { CRICKET_DESIGN } from "../designs/cricket/cricket-design";
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "../designs/clock-goal/clock-goal-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "../designs/set/set-design";
import { OTHER_CARROM, OTHER_GENERIC } from "../designs/other/other-design";
import type { SportDesign } from "../designs/types";
import { declaresToss } from "@/lib/overlay-openers";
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
    // A sport that draws the LEGACY match card (carrom: the "other" design draws `OverlayMatchCard` as an interim until H11): the slate's headline / line / pill
    // words these tests read are that card's; the clock-and-goal and set sports drew it as an interim until G6 and now draw their own
    // (`designs/shared/scene-card.tsx`, `scenes.test.tsx`).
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

const headlineOf = (html: string): string => {
  const match = html.match(/data-testid="ovl-slate-headline"[^>]*>([^<]*)</);
  if (!match) throw new Error(`no slate headline in:\n${html}`);
  return match[1]!;
};

const lineOf = (html: string): string => {
  const match = html.match(/data-testid="ovl-slate-line"[^>]*>([^<]*)</);
  if (!match) throw new Error(`no slate line in:\n${html}`);
  return match[1]!;
};

// ---------------------------------------------------------------------------
// `msg` — the dictionary channel, threaded from the stage's own `dict`.
// ---------------------------------------------------------------------------
describe("OverlayStage threads its dictionary to the theme (`msg`)", () => {
  it.each(LOCALES)(
    "%s: the slate's warming headline served by the stage IS that locale's vs template",
    (locale) => {
      const html = renderToStaticMarkup(<OverlayStage {...props({ dict: dictOf(locale) })} />);
      expect(headlineOf(html)).toBe(
        t(dictOf(locale), "overlay.slate.warmingHeadlineVs", {
          home: "Milton Keynes Rovers",
          away: "Northbridge Athletic",
        }),
      );
    },
  );

  it("the same fixture in en and in fr serves DIFFERENT words — a hardcoded English literal fails this", () => {
    const en = renderToStaticMarkup(<OverlayStage {...props({ dict: dictOf("en") })} />);
    const fr = renderToStaticMarkup(<OverlayStage {...props({ dict: dictOf("fr") })} />);
    expect(dictOf("en")["overlay.slate.warmingHeadlineVs"], "premise").not.toBe(
      dictOf("fr")["overlay.slate.warmingHeadlineVs"],
    );
    expect(headlineOf(en)).not.toBe(headlineOf(fr));
  });

  it("the warming LINE is toss-pending + start — names live on the headline (A1)", () => {
    const html = renderToStaticMarkup(<OverlayStage {...props({})} />);
    const line = lineOf(html);
    expect(line).toContain("Sat 14:30 BST");
    expect(line, "an unsupplied var renders as `{name}`").not.toMatch(/\{[a-z]+\}/i);
    expect(headlineOf(html)).toContain("Milton Keynes Rovers");
    expect(headlineOf(html)).toContain("Northbridge Athletic");
  });

  it("no raw `overlay.slate.*` key reaches the served HTML — `t()` returns the key on a miss", () => {
    for (const locale of LOCALES) {
      const html = renderToStaticMarkup(<OverlayStage {...props({ dict: dictOf(locale) })} />);
      expect(html, locale).not.toMatch(/overlay\.slate\./);
    }
  });

  it("the dictionary the theme reads is the SAME one the model reads — one channel, not two", () => {
    // A dict that carries the slate keys but NOT the header key the model
    // needs: if the theme had its own second dictionary source, the slate
    // headline would resolve while the model's header did not (or vice
    // versa). Both must come out of `props.dict`.
    const en = dictOf("en");
    const partial: Record<string, string> = {
      "overlay.slate.warmingHeadlineVs": "ZZTOP {home} {away}",
      "overlay.slate.warmingLineTossPending": "TOSS|{start}",
    };
    // A sport WITH a toss (review d, PR #974): its toss line is the only line here a dictionary writes. The match card read
    // here is the legacy card's (`ovl-slate-*`, drawn by the legacy bug and, as an interim until H11, by the other design); since T6b's switch cricket draws its
    // own scene card, so the sport is the first the engine declares a toss for among those - derived, never typed.
    const TOSS_SPORT = Object.keys(DESIGN_BY_SPORT).find((k) => [LEGACY_BUG_DESIGN, OTHER_CARROM, OTHER_GENERIC].includes(designFor(k)) && declaresToss(k));
    expect(TOSS_SPORT, "PREMISE: a sport on the legacy match card declares a toss").toBeDefined();
    const html = renderToStaticMarkup(<OverlayStage {...props({ dict: partial, sportKey: TOSS_SPORT! })} />);
    expect(headlineOf(html), "the theme reads props.dict").toBe("ZZTOP Milton Keynes Rovers Northbridge Athletic");
    expect(lineOf(html)).toBe("TOSS|Sat 14:30 BST");
    expect(headlineOf(html), "not some other en dictionary").not.toBe(
      t(en, "overlay.slate.warmingHeadlineVs", {
        home: "Milton Keynes Rovers",
        away: "Northbridge Athletic",
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Scorebug under the match card — every sport draws its design's scorebug, never slate. Per-sport overlay T1: the
// stage takes no style any more; `designFor(sportKey)` is the one choice. Since T6b's switch cricket draws its own
// design — its strip under its own scene card — and every other sport the legacy bug.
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
    [LEGACY_BUG_DESIGN, { scorebug: '<div class="ovl-bug"', card: 'data-testid="ovl-slate-card"' }],
    // Group 3 H6: the other design's box (`ot-box`); its match card is the legacy `OverlayMatchCard` as an interim until H11 (`designs/other/scenes.tsx`).
    [OTHER_CARROM, { scorebug: 'data-testid="ot-box"', card: 'data-testid="ovl-slate-card"' }],
    [OTHER_GENERIC, { scorebug: 'data-testid="ot-box"', card: 'data-testid="ovl-slate-card"' }],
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
// Live: no match card, so the bug ignores overlay.slate.* dictionary keys.
// ---------------------------------------------------------------------------
describe("the bug ignores slate copy while LIVE (no match card)", () => {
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
      Object.entries(withSlate).filter(([k]) => !k.startsWith("overlay.slate.")),
    );
    // A sport on the legacy bug (the `.ovl-bug` markup this test is about; boardgame, the last one: carrom left it at H6, the clock-and-goal and set sports at G4b and G5b).
    expect(designFor("boardgame"), "premise: boardgame is still on the legacy bug").toBe(LEGACY_BUG_DESIGN);
    const a = renderToStaticMarkup(<OverlayStage {...props({ dict: withSlate, initial: LIVE, sportKey: "boardgame" })} />);
    const b = renderToStaticMarkup(<OverlayStage {...props({ dict: withoutSlate, initial: LIVE, sportKey: "boardgame" })} />);
    expect(a).toBe(b);
    expect(a).toContain('class="ovl-bug"');
    expect(a).not.toContain('data-testid="ovl-slate-card"');
  });

  it("the match card, on the SAME pair of dictionaries while scheduled, does move", () => {
    const withSlate = dictOf("en");
    const withoutSlate = Object.fromEntries(
      Object.entries(withSlate).filter(([k]) => !k.startsWith("overlay.slate.")),
    );
    const a = renderToStaticMarkup(<OverlayStage {...props({ dict: withSlate })} />);
    const b = renderToStaticMarkup(<OverlayStage {...props({ dict: withoutSlate })} />);
    expect(a).not.toBe(b);
    expect(a).toContain("UPCOMING");
    expect(b).toContain("overlay.slate.pillUpcoming");
  });

  // Since T6b's switch the legacy bug is every sport's but cricket's: the sweep is every sport it draws, each against the
  // first (it was cricket against football while both drew the bug).
  it("the scorebug subtree is BYTE-IDENTICAL for every sport the legacy bug draws, when live (counted)", () => {
    const subtree = (html: string) => {
      const at = html.indexOf('<div class="ovl-bug"');
      expect(at, "the bug is drawn").toBeGreaterThan(-1);
      return html.slice(at);
    };
    const bugSports = Object.keys(DESIGN_BY_SPORT).filter((k) => designFor(k) === LEGACY_BUG_DESIGN);
    expect(bugSports.length, "anti-vacuity: a sport still draws the legacy bug").toBeGreaterThan(0);
    const [first, ...rest] = bugSports;
    const reference = subtree(renderToStaticMarkup(<OverlayStage {...props({ sportKey: first!, initial: LIVE })} />));
    // Every sport read counts: the first draws the reference (its bug is drawn, `subtree` asserts it), each other is held against it. Group 3's H6-H7 took carrom
    // and generic off the bug, so ONE sport (boardgame) is left until H8 deletes the bug and this row: the pairwise half is empty today and the row still reads that sport.
    let compared = 0;
    for (const sportKey of rest) {
      expect(subtree(renderToStaticMarkup(<OverlayStage {...props({ sportKey, initial: LIVE })} />)), `${sportKey} vs ${first}`).toBe(reference);
      compared++;
    }
    console.log(`legacy-bug sports read: ${1 + compared} (${compared} compared against ${first})`);
    expect(1 + compared, "every sport on the bug was read").toBe(bugSports.length);
  });
});
