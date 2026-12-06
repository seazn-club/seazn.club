// Step 8 (per-sport overlay T2; R20, owner 2026-11-29; P4): the scene backdrop is the host's. The compositor lost its
// camera, so its scenes keep the opaque night plate (`solid`); the phone and a browser host (OBS, YoloBox) keep their
// video, so their scenes paint no fill (`see-through`) and the camera shows — any dimming is the design's card. Driven
// through the REAL core (the stage renders the backdrop for every design), for every sport in the engine's registry,
// every scene that draws a backdrop and every host. Phone rows lead (R53).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { forEachSport } from "@seazn/engine/testkit";
import en from "@/dictionaries/en/public.json";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { OverlayStage, type OverlayStageProps } from "../../overlay-stage";
import { OverlaySceneBackdrop } from "../../overlay-scene";
import type { SceneId } from "../../overlay-scenes";
import { designMarkupOf, expandDesigns } from "../../__tests__/_design-tree";
import { designFor } from "../../designs";
import { CRICKET_DESIGN } from "../../designs/cricket/cricket-design";
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "../../designs/clock-goal/clock-goal-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "../../designs/set/set-design";
import { OTHER_CARROM, OTHER_GENERIC } from "../../designs/other/other-design";
import { manualChannel } from "../../__tests__/_live-harness";

/** The three sports the clock-and-goal design draws (groups 1-2 G4b's switch). */
const CLOCK_GOAL_DESIGNS: readonly unknown[] = [CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY];
/** The four sports the set design draws (groups 1-2 G5b's switch). */
const SET_DESIGNS: readonly unknown[] = [SET_TENNIS, SET_BADMINTON, SET_TABLETENNIS, SET_VOLLEYBALL];
/** Group 3 H6-H7: the "other" design (carrom, generic; H8 chess joins it). */
const OTHER_DESIGNS: readonly unknown[] = [OTHER_CARROM, OTHER_GENERIC];

/** The scenes that draw a backdrop (`sceneFor` names them; the core renders `OverlaySceneBackdrop` for each). */
const SCENES: readonly SceneId[] = ["starting", "reconnecting", "final"];
/** Which backdrop each host owes, from the ruling (R20): phone first (R53). */
const HOSTS: readonly ["phone" | "browser" | "compositor", "solid" | "see-through"][] = [
  ["phone", "see-through"],
  ["browser", "see-through"],
  ["compositor", "solid"],
];

function stageProps(sportKey: string, host: (typeof HOSTS)[number][0], scene: SceneId): OverlayStageProps {
  return {
    fixtureId: "f1",
    initial: { status: "in_play", summary: null, outcome: null, lastSeq: 1, venueTz: "UTC" },
    realtime: false,
    sportKey,
    sides: [
      { id: "home", name: "Ines Varga" },
      { id: "away", name: "Kofi Mensah" },
    ],
    startLabel: null,
    dict: en as Record<string, string>,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    liveDeps: manualChannel().deps,
    snapshotOnly: true,
    sceneOverride: scene,
    ...(host === "phone" ? { host: "phone" as const } : host === "compositor" ? { host: "compositor" as const } : { overlayKey: "OBS-K" }),
  };
}

/** The backdrop the core rendered, by its element type, drawn to markup (its own `data-backdrop`) — and the design's own
 *  markup on the same canvas. */
function backdropOf(props: OverlayStageProps): { html: string; design: string } {
  // The harness hands back every element of the tree, flat (`overlay-stage-compositor.test.tsx` finds it the same way).
  const tree = renderIsland<OverlayStageProps>(OverlayStage, props, expandDesigns).tree();
  const found = tree.filter((el) => (el as ReactElement).type === OverlaySceneBackdrop) as ReactElement[];
  expect(found, "exactly one backdrop").toHaveLength(1);
  return { html: renderToStaticMarkup(found[0]!), design: designMarkupOf(tree) };
}

describe("the scene backdrop is the host's (R20)", () => {
  it("every sport's design × {starting, reconnecting, final} × {phone, browser, compositor} draws the host's backdrop", () => {
    let checked = 0;
    let cricketRows = 0;
    let clockGoalRows = 0;
    let setRows = 0;
    let otherRows = 0;
    let bugRows = 0;
    const sports = forEachSport(({ key }) => {
      for (const scene of SCENES) {
        for (const [host, want] of HOSTS) {
          const { html, design } = backdropOf(stageProps(key, host, scene));
          expect(html, `${key}/${scene}/${host}`).toContain(`data-backdrop="${want}"`);
          expect(html, `${key}/${scene}/${host}: its scene`).toContain(`data-scene="${scene}"`);
          // T6b Step 5 (r4-m5): the count does not grow at the switch — cricket was counted on the bug — so the rows say
          // WHICH design drew them: cricket's its own root, the clock-and-goal design's (G4b: football, hockey, ice hockey) its own,
          // every other sport the bug.
          if (designFor(key) === CRICKET_DESIGN) {
            expect(design, `${key}/${scene}/${host}: the cricket design's root`).toContain('data-testid="cricket-design"');
            cricketRows++;
          } else if (CLOCK_GOAL_DESIGNS.includes(designFor(key))) {
            expect(design, `${key}/${scene}/${host}: the clock-and-goal design's root`).toContain('data-testid="ovl-design-clock-goal"');
            clockGoalRows++;
          } else if (SET_DESIGNS.includes(designFor(key))) {
            expect(design, `${key}/${scene}/${host}: the set design's root`).toContain('data-testid="ovl-design-set"');
            setRows++;
          } else if (OTHER_DESIGNS.includes(designFor(key))) {
            expect(design, `${key}/${scene}/${host}: the other design's root`).toContain('data-testid="ovl-design-other"');
            otherRows++;
          } else {
            expect(design, `${key}/${scene}/${host}: the bug`).toContain('<div class="ovl-bug"');
            bugRows++;
          }
          checked++;
        }
      }
    });
    console.log(`backdrop rows: ${checked} (cricket design ${cricketRows}, clock-and-goal ${clockGoalRows}, set ${setRows}, other ${otherRows}, legacy bug ${bugRows})`);
    expect(sports, "the registry's sports were visited").toBeGreaterThan(0);
    expect(checked, "sports × 3 scenes × 3 hosts").toBe(sports * SCENES.length * HOSTS.length);
    expect(cricketRows, "cricket × 3 scenes × 3 hosts").toBe(SCENES.length * HOSTS.length);
    expect(clockGoalRows, "football, hockey, ice hockey × 3 scenes × 3 hosts").toBe(3 * SCENES.length * HOSTS.length);
    expect(setRows, "tennis, badminton, table tennis, volleyball × 3 scenes × 3 hosts").toBe(4 * SCENES.length * HOSTS.length);
    expect(otherRows, "carrom, generic × 3 scenes × 3 hosts").toBe(2 * SCENES.length * HOSTS.length);
    expect(bugRows, "boardgame: the sport left on the bug").toBe(1 * SCENES.length * HOSTS.length);
    expect(bugRows).toBe(checked - cricketRows - clockGoalRows - setRows - otherRows);
  });

  it("the see-through rule declares no background fill; the solid rule keeps var(--sport-board)", () => {
    const css = readFileSync(resolve(__dirname, "../../../../app/globals.css"), "utf8");
    const rule = (selector: string) => {
      const at = css.indexOf(`${selector} {`);
      expect(at, `${selector} is declared`).toBeGreaterThanOrEqual(0);
      return css.slice(at, css.indexOf("}", at) + 1);
    };
    const solid = rule('.ovl-scene[data-backdrop="solid"]');
    expect(solid, "the night plate").toContain("var(--sport-board)");
    const seeThrough = rule('.ovl-scene[data-backdrop="see-through"]');
    expect(seeThrough, "no fill: the camera shows").toMatch(/background:\s*none/);
    expect(seeThrough).not.toContain("var(--sport-board)");
    // The base rule paints nothing itself, or the see-through rule would have to fight it.
    const base = rule(".ovl-scene");
    expect(base).not.toMatch(/background/);
  });
});
