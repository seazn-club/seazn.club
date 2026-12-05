// Groups 1-2, G1 (review I-1) — the core hands the wire's toss to the stage's incoming list THROUGH `overlayTossOf`, so a
// tennis or carrom toss reaches the air, not only a cricket one (AGENTS.md failure class 1: the inert seam). The pure
// builders (`tossMoment`, `stageIncoming`) are proven on their own; the join — `overlay-core.tsx` reading the toss off the
// live data and the legacy bug drawing it — is only visible through the REAL core, so this drives `OverlayStage` with the
// real designs (tennis draws the set design since G5b's switch; carrom still draws the legacy bug until group 3) and reads what is DRAWN.
//
// Driven through `renderIsland` + the fake clock (the toss joins the queue in an effect, so a frozen SSR instant cannot see
// it) with `expandDesigns`, then `designMarkupOf`: the toss card's own testid and its headline. Every expected headline is the
// DICTIONARY's template with the side's name filled in — never the producer's output:
//   - on air iff the toss stands AND play has not begun AND the fixture is live: the pair (`scoringStarted` true => no card);
//   - the headline names the side the wire's field names (tennis `servesFirstSide`, carrom `firstBreakSide`), both sides;
//   - cricket's own design still draws its own toss card (the positive pair for the generic arm).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import en from "@/dictionaries/en/public.json";
import { OverlayStage, type OverlayStageProps } from "../../overlay-stage";
import { designMarkupOf, expandDesigns } from "../../__tests__/_design-tree";

const T0 = Date.parse("2026-11-30T19:00:00.000Z");
beforeEach(() => vi.useFakeTimers({ now: T0 }));
afterEach(() => vi.useRealTimers());

const DICT = en as Record<string, string>;
const SIDES = [
  { id: "home", name: "Ines Varga" },
  { id: "away", name: "Kofi Mensah" },
] as const;
/** The dictionary's template with its one `{team}` filled in by hand (the expected headline, not the producer's). */
const headlineOf = (key: string, team: string): string => {
  const template = DICT[key];
  if (template === undefined || !template.includes("{team}")) throw new Error(`premise: ${key} is a {team} template`);
  return template.replace("{team}", team);
};

const live = (over: Partial<OverlayLiveData>): OverlayLiveData => ({ status: "in_play", summary: null, outcome: null, lastSeq: 1, venueTz: "UTC", ...over });

async function markupFor(sportKey: string, initial: OverlayLiveData): Promise<string> {
  const props: OverlayStageProps = {
    fixtureId: "f1",
    initial,
    realtime: false,
    sportKey,
    sides: [SIDES[0], SIDES[1]],
    startLabel: null,
    dict: DICT,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    overlayKey: "OBS-K",
  };
  const island = renderIsland<OverlayStageProps>(OverlayStage, props, expandDesigns);
  await vi.advanceTimersByTimeAsync(1_000);
  const markup = designMarkupOf(island.tree());
  island.unmount();
  return markup;
}

const TOSS_CARD = 'data-testid="ovl-toss-card"';

describe("the core airs a tennis or carrom toss through overlayTossOf", () => {
  it("tennis: the toss stands, the match is live, no point yet => the set design's card, naming the side that serves first (both sides) with the dictionary's line", async () => {
    let checked = 0;
    for (const side of [0, 1] as const) {
      const html = await markupFor("tennis", live({ tennisToss: { servesFirstSide: side }, scoringStarted: false }));
      expect(html, `side ${side}: the toss card is drawn`).toContain(TOSS_CARD);
      // The set design (G5b's switch) draws the toss as a card raised from the box: the coin, the kicker, the serving side's name and the
      // "SERVES FIRST" line - never the legacy bug's one-sentence headline. The name is the side's own (R37: a person reads initial + surname).
      const name = /data-testid="st-toss-name"[^>]*>([^<]*)</.exec(html)?.[1];
      expect(name, `side ${side}: the card names a side`).toBeDefined();
      expect(name, `side ${side}: the serving side's surname`).toContain(SIDES[side].name.split(" ")[1]);
      expect(name, `side ${side}: not the other side`).not.toContain(SIDES[side === 0 ? 1 : 0].name.split(" ")[1]);
      expect(html, `side ${side}: the kicker`).toContain(`>${DICT["overlay.toss.kicker"]}<`);
      expect(html, `side ${side}: the line`).toContain(`>${DICT["overlay.toss.servesFirstLine"]}<`);
      expect(html, `side ${side}: no one-sentence headline`).not.toContain(headlineOf("overlay.toss.servesFirst", SIDES[side].name));
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the pair: the same snapshot once play has begun (scoringStarted true) draws NO toss card", async () => {
    const html = await markupFor("tennis", live({ tennisToss: { servesFirstSide: 1 }, scoringStarted: true }));
    expect(html).not.toContain(TOSS_CARD);
  });

  it("the empty case: a live tennis snapshot with no toss on the wire draws no toss card", async () => {
    const html = await markupFor("tennis", live({ scoringStarted: false }));
    expect(html).not.toContain(TOSS_CARD);
  });

  it("carrom: the toss stands, no play yet => the card, headlined with the side that breaks first (both sides); started => none", async () => {
    let checked = 0;
    for (const side of [0, 1] as const) {
      const html = await markupFor("carrom", live({ carromToss: { firstBreakSide: side }, scoringStarted: false }));
      expect(html, `side ${side}: the toss card is drawn`).toContain(TOSS_CARD);
      expect(html, `side ${side}: the headline names the breaking side`).toContain(headlineOf("overlay.toss.breaksFirst", SIDES[side].name));
      checked++;
    }
    expect(checked).toBe(2);
    const started = await markupFor("carrom", live({ carromToss: { firstBreakSide: 0 }, scoringStarted: true }));
    expect(started, "carrom, play begun").not.toContain(TOSS_CARD);
  });

  it("cricket is unchanged: its own design draws its own toss card (positive pair for the generic arm above)", async () => {
    const html = await markupFor("cricket", live({ cricketToss: { wonBySide: 0, elected: "bat" }, scoringStarted: false }));
    expect(html).toContain('data-testid="cricket-toss-card"');
  });
});
