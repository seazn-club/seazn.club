// Groups 1-2 G4b review (Minor): the visual manifest's `overlay-bug-*` rows wait for `[data-testid=ovl-timer]` before they photograph the
// bug (`e2e/visual/manifest.json`), against the fixture `e2e/visual/seeds.ts` -> `e2e/overlay-kit.ts` seeds: a hockey fixture
// (`fih-outdoor`), started, one suspension per card class (green, yellow, red - `HOCKEY_CARD_TONES`), then a PAUSED clock one minute into
// the first quarter. A row that waits for a pill the design never draws for that state times out in CI, so this drives the SAME state
// through the real loader chain and the real design, and holds every awaited selector to the markup. Playwright is not run here: this is
// the unit that stands in for "the seed draws what the manifest waits for".
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AWAY, newLedger } from "@/server/overlay/__tests__/_ledgers";
import { clockGoalDesign } from "../clock-goal-design";
import { group1Frame } from "./_group1-frames";

const MANIFEST = join(dirname(fileURLToPath(import.meta.url)), "../../../../../../e2e/visual/manifest.json");
interface Row {
  id: string;
  route: string;
  awaitSelector: string | null;
}
const rowsOf = (): Row[] => {
  const doc = JSON.parse(readFileSync(MANIFEST, "utf8")) as { screens?: { rows?: Row[] }[]; groups?: { rows?: Row[] }[] } & Record<string, unknown>;
  const found: Row[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.id === "string" && typeof o.route === "string") found.push(o as unknown as Row);
      Object.values(o).forEach(walk);
    }
  };
  walk(doc);
  return found;
};

describe("the visual manifest's overlay rows wait for something the seeded fixture really draws", () => {
  it("the seed's state (hockey fih-outdoor, a suspension per class, a paused clock at Q1 1:00) draws a timer pill each, and every overlay row's awaited testid is in the markup", () => {
    const rig = newLedger("hockey", { variant: "fih-outdoor" });
    rig.add("core.start", {});
    for (const [i, classKey] of (["green", "yellow", "red"] as const).entries()) {
      rig.add("hockey.suspension.start", { by: AWAY, person: `A-p${5 + i}`, class: classKey });
    }
    rig.add("hockey.clock", { running: false, at: { period: "Q1", elapsed: 60 } });
    const frame = group1Frame(rig);
    const html = renderToStaticMarkup(createElement(clockGoalDesign("hockey").Component, { frame }));
    expect((html.match(/data-testid="ovl-timer"/g) ?? []).length, "a pill per seeded suspension").toBe(3);

    const rows = rowsOf().filter((r) => r.route === "/overlay/fixtures/{fixtureId}");
    expect(rows.length, "anti-vacuity: the manifest's overlay rows").toBeGreaterThanOrEqual(3);
    let checked = 0;
    for (const row of rows) {
      const wanted = /^\[data-testid=([\w-]+)\]$/.exec(row.awaitSelector ?? "")?.[1];
      expect(wanted, `${row.id}: awaits a testid`).toBeDefined();
      expect(html, `${row.id}: the seeded state draws ${wanted}`).toContain(`data-testid="${wanted}"`);
      checked++;
    }
    expect(checked).toBe(rows.length);
  });
});
