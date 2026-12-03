// Groups 1-2 G4b review I-D and I-E: the state stack (`.cg-under`: the hockey timers, the shoot-out tracker) steps aside for every item that
// fills the band it starts in - a break card, a break's sponsor (every look), a scene's match card (Starting soon, Result, Reconnecting,
// Stream ended) - and is back the moment none is on air; a slab (whose slot ends above it) never hides it. Frames are REAL ledgers
// (`group1Frame`) with the core's own on-air shape; the hockey and ice hockey ledgers carry a real suspension, so "present" means timer pills
// were drawn, not an empty wrapper.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sponsorMomentId } from "@/lib/sponsor-moment-id";
import { SPONSOR_STYLE_BY_TIER } from "@/lib/sponsor-plan";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import { AWAY, HOME } from "@/server/overlay/__tests__/_ledgers";
import { GALLERY_SPONSOR_CARDS } from "../../../gallery-matrix";
import type { SceneCard } from "../../../overlay-scene";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { group1Frame, momentsAt, withMoment } from "./_group1-frames";
import { SPORTS, onAirBreakCard, started } from "./_break-frames";

const draw = (sport: ClockGoalSport, frame: ReturnType<typeof group1Frame>): string =>
  renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame }));
const STACK = 'class="cg-under"';
/** The scene decisions `sceneFor` really makes (overlay-scene.tsx): each card with the scene that carries it. */
const SCENES: readonly { scene: "starting" | "reconnecting" | "final"; card: SceneCard }[] = [
  { scene: "starting", card: "upcoming" },
  { scene: "reconnecting", card: "reconnecting" },
  { scene: "reconnecting", card: "result" },
  { scene: "final", card: "ended" },
  { scene: "final", card: "result" },
];
const timersIn = (html: string): number => (html.match(/data-testid="ovl-timer"/g) ?? []).length;

/** The sport's base frame. Hockey and ice hockey carry a live suspension (the stack has pills to draw); football has no timers. */
function baseFrame(sport: ClockGoalSport) {
  const rig = started(sport);
  if (sport === "hockey") rig.add("hockey.suspension.start", { by: AWAY, person: "A-p5", class: "yellow", at: { period: "Q1", elapsed: 100 } });
  if (sport === "icehockey") rig.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: "minor", reason: "tripping", at: { period: "P1", elapsed: 443 } });
  return { rig, frame: group1Frame(rig, { clockAfterS: sport === "hockey" ? 150 : sport === "icehockey" ? 450 : 0 }) };
}

describe("the state stack steps aside for the item on air, and only for it (I-D, I-E)", () => {
  it("premise: with nothing on air every sport's stack is drawn, and hockey and ice hockey's holds a timer pill", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const html = draw(sport, baseFrame(sport).frame);
      expect(html, `${sport}: the stack`).toContain(STACK);
      if (sport !== "football") expect(timersIn(html), `${sport}: timer pills in the stack`).toBeGreaterThanOrEqual(1);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("a sponsor on air hides the stack - every tier's look x every sport (counted)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const { frame: base } = baseFrame(sport);
      for (const tier of SPONSOR_TIERS) {
        const card = { ...GALLERY_SPONSOR_CARDS[0]!, id: `c-${tier}`, tier };
        const frame = {
          ...base,
          onAir: { kind: "sponsor" as const, momentId: sponsorMomentId(7, "half_time"), card, style: SPONSOR_STYLE_BY_TIER[tier] },
          faces: { ...base.faces, plan: { cards: [card], airings: [] } },
        };
        const html = draw(sport, frame);
        expect(html, `${sport}/${tier}: the sponsor is drawn`).toContain('data-testid="ovl-sponsor-');
        expect(html, `${sport}/${tier}: a sponsor on air hides the state stack`).not.toContain(STACK);
        expect(timersIn(html), `${sport}/${tier}: and its pills`).toBe(0);
        checked++;
      }
    }
    expect(checked).toBe(SPORTS.length * SPONSOR_TIERS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("a scene's match card hides the stack - every card x every sport (counted); the card is drawn, the stack is back without it", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const { frame: base } = baseFrame(sport);
      for (const decision of SCENES) {
        const html = draw(sport, { ...base, scene: decision });
        expect(html, `${sport}/${decision.card}: the match card is drawn`).toContain('data-testid="ovl-slate"');
        expect(html, `${sport}/${decision.scene}/${decision.card}: a scene card hides the state stack`).not.toContain(STACK);
        checked++;
      }
      expect(draw(sport, { ...base, scene: { scene: null, card: null } }), `${sport}: no card - the stack is back`).toContain(STACK);
    }
    expect(checked).toBe(SPORTS.length * SCENES.length);
  });

  it("a break card hides it; the frame without the card has it back (the pair)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const rig = started(sport);
      if (sport === "football") rig.add("football.period", { phase: "HT" });
      else rig.add(`${sport}.period.advance`, { to: (rig.summary().detail as { nextAdvance: string }).nextAdvance });
      const card = onAirBreakCard(group1Frame(rig), 0);
      expect(draw(sport, card), `${sport}: a card on air`).toContain('data-testid="ovl-break-card"');
      expect(draw(sport, card), `${sport}: hides the stack`).not.toContain(STACK);
      expect(draw(sport, { ...card, onAir: null }), `${sport}: the stack is back`).toContain(STACK);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("a SLAB on air leaves the stack (its slot ends above it): the guard is not 'anything on air'", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const { rig } = baseFrame(sport);
      const goal = rig.add(`${sport}.goal`, {
        by: HOME,
        ...(sport === "football" ? { scorer: "H-p4" } : { person: "H-p4" }),
        ...(sport === "hockey" ? { kind: "fg" } : {}),
        at: { period: sport === "football" ? "H1" : sport === "hockey" ? "Q1" : "P1", elapsed: 500 },
      });
      const live = group1Frame(rig, { clockAfterS: sport === "hockey" ? 150 : sport === "icehockey" ? 450 : 0 });
      const moment = momentsAt(live, goal.seq)[0];
      expect(moment, `${sport}: premise - the rules raise a slab`).toBeDefined();
      const html = draw(sport, withMoment(live, moment!));
      expect(html, `${sport}: the slab is on air`).toContain("overlay-moment-word");
      expect(html, `${sport}: the stack stays under a slab`).toContain(STACK);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});
