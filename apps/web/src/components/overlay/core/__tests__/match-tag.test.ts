// Per-sport overlay T3 — the match tag (spec R9, §6.2): "T20 SEMI-FINAL · HAWKS v ROYALS", shown WITH the over and innings
// cards and for the page's first `MATCH_TAG_ON_LOAD_MS`. Expected words and separators are R9's; the boundary is the
// exported constant. The R40 rows (r7-m4) drive the tag from the REDUCER's state through `onAirOf`, never from a
// hand-built `OnAirItem`.
import { describe, expect, it } from "vitest";
import { CLOSED_OVER_BASELINE_NONE, OVER_CARD_HOLD_MS, endOfOverMoment } from "@/lib/overlay-end-of-over";
import type { OverlayClosedOver } from "@/lib/overlay-cricket";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { INITIAL, momentQueueReducer as reduce } from "../../moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../../moment-timing";
import type { OnAirItem } from "../../designs/types";
import { readOf } from "../../__tests__/_reads";
import { MATCH_TAG_ON_LOAD_MS, matchTagText, matchTagVisible } from "../match-tag";
import { onAirOf } from "../on-air";

const F = OVERLAY_MOMENT_FOLD_MS;
const H = OVERLAY_MOMENT_HOLD_MS;
const m: OverlayMoment = { seq: 4, kind: "four", headline: "FOUR", tone: "led" };
const item = (kind: OnAirItem["kind"]): OnAirItem =>
  kind === "sponsor"
    ? { kind, momentId: "9:sponsor.over_end", card: { id: "c", sponsorId: "s", name: "S", logoUrl: null, tier: "gold", onStream: true }, style: "lowerThird" as never }
    : ({ kind, moment: m } as OnAirItem);

describe("matchTagText (R9)", () => {
  it("the stage label, else the competition's, upper-cased; then the side codes with ` · ` and ` v `", () => {
    expect(matchTagText({ competition: "Summer Cup", stage: "T20 Semi-final" }, ["Hawks", "Royals"])).toBe("T20 SEMI-FINAL · HAWKS v ROYALS");
    expect(matchTagText({ competition: "Summer Cup" }, ["haw", "roy"])).toBe("SUMMER CUP · HAW v ROY");
    expect(matchTagText({ competition: "Summer Cup", stage: "  " }, ["HAW", "ROY"]), "a blank stage falls to the competition").toBe("SUMMER CUP · HAW v ROY");
    expect(matchTagText(null, ["HAW", "ROY"]), "no label at all: the codes alone").toBe("HAW v ROY");
  });
});

describe("matchTagVisible (R9)", () => {
  it("with the over card, the innings card and (groups 1-2, G1) a break card, whatever the page's age", () => {
    let checked = 0;
    for (const kind of ["over-card", "innings-card", "break-card"] as const) {
      expect(matchTagVisible({ onAir: item(kind), sinceMountMs: MATCH_TAG_ON_LOAD_MS * 10 }), kind).toBe(true);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it(`on load: ${MATCH_TAG_ON_LOAD_MS - 1} ms true, ${MATCH_TAG_ON_LOAD_MS} ms false`, () => {
    expect(matchTagVisible({ onAir: null, sinceMountMs: MATCH_TAG_ON_LOAD_MS - 1 })).toBe(true);
    expect(matchTagVisible({ onAir: null, sinceMountMs: MATCH_TAG_ON_LOAD_MS })).toBe(false);
  });

  it("a moment, a sponsor or a batter card on air does not raise it", () => {
    let checked = 0;
    for (const kind of ["moment", "sponsor", "batter-card", "toss"] as const) {
      expect(matchTagVisible({ onAir: item(kind), sinceMountMs: MATCH_TAG_ON_LOAD_MS }), kind).toBe(false);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("R40 (r7-m4) — the tag follows the over card through an undo, from the reducer's own state", () => {
  const closed = (over: number): OverlayClosedOver => ({ inningsIndex: 0, over, runs: 4, wickets: 0, score: "12/0", glyphs: [], batters: [] });
  const card = endOfOverMoment({ closed: closed(3), since: CLOSED_OVER_BASELINE_NONE, msg: (k) => k, holdMs: OVER_CARD_HOLD_MS, beats: 1 })!;
  const visibleOf = (s: typeof INITIAL) => matchTagVisible({ onAir: onAirOf(s.current, null), sinceMountMs: MATCH_TAG_ON_LOAD_MS });
  const holding = () => {
    let s = reduce(INITIAL, { type: "enqueue", moments: card, now: 0, foldMs: F, holdMs: H, breakOrder: ["over-card", "innings-card", "sponsor"] });
    s = reduce(s, { type: "tick", now: F, foldMs: F, holdMs: H });
    return s;
  };

  it("a known sync that pulls the card (its position fell) → nothing on air once the fold ends → the tag is hidden", () => {
    let s = holding();
    s = reduce(s, { type: "sync", live: [], read: readOf({ lastClosedOver: closed(2) }), now: 1_000, foldMs: F, holdMs: H });
    expect(s.phase, "premise: pulled").toBe("out");
    s = reduce(s, { type: "tick", now: 1_000 + F, foldMs: F, holdMs: H });
    expect(s.current).toBeNull();
    expect(visibleOf(s)).toBe(false);
  });

  it("pair: the same card holding with no undo → the tag is shown", () => {
    const s = holding();
    expect(s.phase).toBe("hold");
    expect(visibleOf(s)).toBe(true);
  });
});
