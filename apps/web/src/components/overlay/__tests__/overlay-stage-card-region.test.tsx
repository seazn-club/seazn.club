// R2007 step 9b (coordinator decision G2) — the stage lays the match card out from the design's `sceneCardSafeArea`
// (per-sport overlay T1: the design table replaced the template registry here), and when `cardRegionFor` finds no strip
// big enough it renders NO card. That `null` branch is unreachable through the shipped designs (every design's box
// leaves a strip), so an injected design whose box fills the canvas reaches it — and the shipped design, on the same
// warming fixture and sport, is the positive pair that proves the card is otherwise there.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import type * as DesignsModule from "../designs";

const probe = vi.hoisted(() => ({ full: false }));
vi.mock("../designs", async (importOriginal) => {
  const orig = await importOriginal<typeof DesignsModule>();
  const FULL = { ...orig.designFor("generic"), sceneCardSafeArea: { x: 0, y: 0, width: 1920, height: 1080 } };
  return { ...orig, designFor: (k: string) => (probe.full ? FULL : orig.designFor(k)) };
});

const { OverlayStage } = await import("../overlay-stage");
const { cardRegionFor } = await import("../canvas-geometry");
const { decidedOutcomeTemplates } = await import("@/lib/scoring-vocab");

const HERE = dirname(fileURLToPath(import.meta.url));
const DICT: Record<string, string> = JSON.parse(readFileSync(join(HERE, "../../../dictionaries/en/public.json"), "utf8"));

const render = (design: "shipped" | "full") => {
  probe.full = design === "full";
  return renderToStaticMarkup(
    <OverlayStage
      fixtureId="f1"
      initial={{ status: "scheduled", summary: null, outcome: null, lastSeq: null, venueTz: "UTC" }}
      realtime={false}
      sportKey="carrom"
      sides={[
        { id: "home", name: "Milton Keynes Rovers" },
        { id: "away", name: "Northbridge Athletic" },
      ]}
      startLabel={null}
      dict={DICT}
      decidedTemplates={decidedOutcomeTemplates((k) => k)}
      snapshotOnly
    />,
  );
};

describe("no card region ⇒ no match card", () => {
  it("premise: the injected box leaves no strip", () => {
    expect(cardRegionFor({ x: 0, y: 0, width: 1920, height: 1080 })).toBeNull();
  });

  it("a warming fixture on the shipped design renders the card (the positive pair)", () => {
    expect(render("shipped")).toContain('data-testid="ot-sc-card"'); // the other design's own plate (group 3 H11; the legacy slate card is gone)
  });

  it("the same fixture on a design whose box fills the canvas renders NO card, and the scorebug still draws", () => {
    const html = render("full");
    expect(html).not.toContain('data-testid="ot-sc-card"');
    expect(html).toContain('data-testid="ovl-design-other"');
  });
});
