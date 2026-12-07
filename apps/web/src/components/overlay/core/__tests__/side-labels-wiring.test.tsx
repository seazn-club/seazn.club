// Group 3 (H5, C7 / R44) — the core hands each side's NAME, entrant kind and masking decision to the stage's incoming list, so a carrom or
// generic slab names a side the way every design does (AGENTS.md failure class 1: the inert seam). `momentsFor` and `stageIncoming` are
// proven on their own (`overlay-moments-group3.test.ts`); the join - `overlay-core.tsx` reading `model.sides` and passing it down - is only
// visible through the REAL core, so this drives `OverlayStage` over a wire a real carrom ledger produced (`wireOf`) and reads the slab the
// carrom design DRAWS (the "other" design since H6: the side's name is the slab's `overlay-moment-side` text; the legacy bug drew it as `overlay-moment-line`).
//
// The expected line is `sideName` (the shared helper) over the side the page was handed, and it is checked to DIFFER from the side's short
// code - the line an un-wired core would draw - so the row cannot pass by the two being the same string.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import en from "@/dictionaries/en/public.json";
import { bankBoard, carromRig } from "@/server/overlay/__tests__/_carrom-rig";
import { AWAY, HOME } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { sideName } from "../../designs/shared/names";
import { OverlayStage, type OverlayStageProps } from "../../overlay-stage";
import { designMarkupOf, expandDesigns } from "../../__tests__/_design-tree";

const T0 = Date.parse("2026-12-01T19:00:00.000Z");
beforeEach(() => vi.useFakeTimers({ now: T0 }));
afterEach(() => vi.useRealTimers());

const DICT = en as Record<string, string>;
const PERSONS = [
  { id: "H", name: "Ines Varga", kind: "person", masked: false },
  { id: "A", name: "Kofi Mensah", kind: "person", masked: false },
] as const satisfies OverlayStageProps["sides"];
const TEAMS = [
  { id: "H", name: "Harbour Rovers", kind: "team", masked: false },
  { id: "A", name: "Ridge United", kind: "team", masked: false },
] as const satisfies OverlayStageProps["sides"];
const MASKED = [
  { id: "H", name: "Ines V.", kind: "person", masked: true },
  { id: "A", name: "Kofi M.", kind: "person", masked: true },
] as const satisfies OverlayStageProps["sides"];

/** The slab LINE the page draws for a carrom board HOME won, under `sides`. */
async function boardLine(sides: OverlayStageProps["sides"]): Promise<{ line: string | undefined; markup: string }> {
  const rig = carromRig();
  bankBoard(rig, HOME, 4);
  // The page mounted BEFORE the board: the wire's tip is lowered to 0 so the board is newer than the mount's baseline and airs.
  const initial = { ...wireOf(rig), lastSeq: 0 };
  const props: OverlayStageProps = {
    fixtureId: "f1",
    initial,
    realtime: false,
    sportKey: "carrom",
    sides: [sides[0], sides[1]],
    startLabel: null,
    dict: DICT,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    overlayKey: "OBS-K",
  };
  const island = renderIsland<OverlayStageProps>(OverlayStage, props, expandDesigns);
  await vi.advanceTimersByTimeAsync(1_000);
  const markup = designMarkupOf(island.tree());
  island.unmount();
  return { line: /data-testid="overlay-moment-side"[^>]*>([^<]*)</.exec(markup)?.[1], markup };
}

describe("the core names a slab's side through the side's own kind and masking (C7 / R44)", () => {
  it("a carrom BOARD slab: a person reads initial + surname, a team in full, a masked name whole - each differing from the short code (counted)", async () => {
    let checked = 0;
    const lines = new Set<string>();
    for (const [why, sides] of [["person", PERSONS], ["team", TEAMS], ["masked", MASKED]] as const) {
      const { line, markup } = await boardLine(sides);
      expect(markup, `${why}: the BOARD slab is drawn`).toContain('data-kind="board"');
      expect(line, `${why}: the slab names the winner`).toBe(sideName(sides[0]));
      lines.add(line!);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(3);
    expect(lines.size, "the three kinds read three different ways (the helper is not answering alike)").toBe(3);
    // The differential: with no labels the line would be the producer's short code - never what is drawn.
    const { line } = await boardLine(PERSONS);
    expect(line).toBe("I. Varga");
    expect(line, "an un-wired core would draw the short code").not.toBe("IV");
    void AWAY;
  });
});
