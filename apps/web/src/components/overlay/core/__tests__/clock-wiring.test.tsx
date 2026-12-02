// Groups 1-2, G1 — the core hands the design's clock DIRECTION to the one timer and the timer's two spellings to the right
// places (AGENTS.md failure class 1: the inert seam). `clock-direction.test.ts` proves `useOverlayClockReading` on its own;
// no shipped design declares `clock: "down"` yet (G4a turns ice hockey's on), so THIS test drives the REAL core
// (`OverlayStage` → `OverlayCore` → `buildFrame`) through a throwaway design registered for one sport, exactly as
// `design-extensibility.test.ts` does, and reads what the design is handed (`frame.clock`) and what the legacy header is
// handed (`frame.model.header.clock`).
//
//   down design: frame.clock.label counts DOWN (the remainder), frame.clock.reading is the seconds INTO the period, and the
//                pure model's header keeps the UP spelling (the legacy bug's header is unchanged whichever way a design counts);
//   up design:   all three agree on the up spelling;
//   no clock:    the empty case — a null label and a null reading, never an invented zero.
//
// `renderToStaticMarkup` runs the hooks' initialisers (the timer's first tick is the mount time, a fake clock here), so
// the reading is exactly `anchorSeconds` at the anchor's own wall time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import type * as DesignsModule from "../../designs";
import type { OverlayFrame, SportDesign } from "../../designs/types";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { OverlayStage, type OverlayStageProps } from "../../overlay-stage";

const H = vi.hoisted(() => ({ frames: [] as unknown[] }));

vi.mock("../../designs", async (importOriginal) => {
  const orig = await importOriginal<typeof DesignsModule>();
  const capture = (p: { frame: OverlayFrame }) => {
    H.frames.push(p.frame);
    return null;
  };
  // Two throwaway designs, the legacy bug's boxes with a capturing component: ice hockey counts down, hockey up.
  const down: SportDesign = { ...orig.LEGACY_BUG_DESIGN, sports: ["icehockey"], clock: "down", Component: capture };
  const up: SportDesign = { ...orig.LEGACY_BUG_DESIGN, sports: ["hockey"], clock: "up", Component: capture };
  const table: Readonly<Record<string, SportDesign>> = { ...orig.DESIGN_BY_SPORT, icehockey: down, hockey: up };
  return {
    ...orig,
    DESIGN_BY_SPORT: table,
    designFor: (sportKey: string): SportDesign => (Object.hasOwn(table, sportKey) ? table[sportKey]! : orig.LEGACY_BUG_DESIGN),
  };
});

const T0 = Date.parse("2026-11-30T19:00:00.000Z");
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  H.frames.length = 0;
});
afterEach(() => vi.useRealTimers());

/** `mm:ss`, spelled by hand (zero-padded minutes). */
const spell = (s: number): string => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

const LENGTH = 20 * 60;
const ELAPSED = 761; // 12:41 into the period; 439 s (07:19) remain

const live = (over: Partial<OverlayLiveData>): OverlayLiveData => ({ status: "in_play", summary: null, outcome: null, lastSeq: 2, venueTz: "UTC", ...over });
const RUNNING = { phase: "P1", anchorSeconds: ELAPSED, anchorAtWallMs: T0, nominalSeconds: LENGTH } as const;

function frameFor(sportKey: string, initial: OverlayLiveData): OverlayFrame {
  const props: OverlayStageProps = {
    fixtureId: "f1",
    initial,
    realtime: false,
    sportKey,
    sides: [
      { id: "home", name: "Home" },
      { id: "away", name: "Away" },
    ],
    startLabel: null,
    dict: {},
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    snapshotOnly: true,
  };
  renderToStaticMarkup(createElement(OverlayStage, props));
  const frame = H.frames.at(-1) as OverlayFrame | undefined;
  if (!frame) throw new Error("premise: the stub design was drawn (the core rendered its Component)");
  return frame;
}

describe("the core wires the design's clock direction and both spellings", () => {
  it("a DOWN design is handed the remainder and the reading; the legacy model header keeps the up spelling", () => {
    const f = frameFor("icehockey", live({ clock: RUNNING }));
    expect(f.clock.label, "the design's cell counts down: 20:00 - 12:41 = 07:19").toBe(spell(LENGTH - ELAPSED));
    expect(f.clock.reading, "the reading is the seconds into the period, whichever way the design counts").toEqual({ period: "P1", elapsed: ELAPSED });
    expect(f.model.header.clock, "the pure model's header is the UP spelling").toBe(spell(ELAPSED));
    expect(f.clock.label, "premise: the two spellings differ").not.toBe(f.model.header.clock);
  });

  it("an UP design: the design's label, the reading and the model header agree on the up spelling", () => {
    const f = frameFor("hockey", live({ clock: RUNNING }));
    expect(f.clock.label).toBe(spell(ELAPSED));
    expect(f.model.header.clock).toBe(spell(ELAPSED));
    expect(f.clock.reading).toEqual({ period: "P1", elapsed: ELAPSED });
  });

  it("no clock on the wire: a null label and a null reading on both directions (the empty case)", () => {
    let checked = 0;
    for (const sportKey of ["icehockey", "hockey"]) {
      const f = frameFor(sportKey, live({}));
      expect(f.clock, sportKey).toEqual({ label: null, reading: null });
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a paused clock holds on both: the same label a minute of wall time later, and the reading does not advance", () => {
    const paused = { ...RUNNING, running: false } as const;
    const f = frameFor("icehockey", live({ clock: paused }));
    vi.setSystemTime(T0 + 60_000);
    const later = frameFor("icehockey", live({ clock: paused }));
    expect(later.clock).toEqual(f.clock);
    expect(f.clock.label).toBe(spell(LENGTH - ELAPSED));
  });
});
