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
import { expandDesigns } from "../../__tests__/_design-tree";
import { manualChannel } from "../../__tests__/_live-harness";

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

/** The backdrop the core rendered, by its element type, drawn to markup (its own `data-backdrop`). */
function backdropOf(props: OverlayStageProps): string {
  // The harness hands back every element of the tree, flat (`overlay-stage-compositor.test.tsx` finds it the same way).
  const tree = renderIsland<OverlayStageProps>(OverlayStage, props, expandDesigns).tree();
  const found = tree.filter((el) => (el as ReactElement).type === OverlaySceneBackdrop) as ReactElement[];
  expect(found, "exactly one backdrop").toHaveLength(1);
  return renderToStaticMarkup(found[0]!);
}

describe("the scene backdrop is the host's (R20)", () => {
  it("every sport's design × {starting, reconnecting, final} × {phone, browser, compositor} draws the host's backdrop", () => {
    let checked = 0;
    const sports = forEachSport(({ key }) => {
      for (const scene of SCENES) {
        for (const [host, want] of HOSTS) {
          const html = backdropOf(stageProps(key, host, scene));
          expect(html, `${key}/${scene}/${host}`).toContain(`data-backdrop="${want}"`);
          expect(html, `${key}/${scene}/${host}: its scene`).toContain(`data-scene="${scene}"`);
          checked++;
        }
      }
    });
    expect(sports, "the registry's sports were visited").toBeGreaterThan(0);
    expect(checked, "sports × 3 scenes × 3 hosts").toBe(sports * SCENES.length * HOSTS.length);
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
