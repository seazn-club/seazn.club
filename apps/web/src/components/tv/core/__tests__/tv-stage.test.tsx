// Hall TV Task 4: the stage core. It owns what a design must not: the 16:9 frame the design is drawn into, the sheets, the choice
// of design by sport (`designFor`) and the feed's health marker (the overlay's stale marker lives in its core, never in a design).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { forEachSport } from "@seazn/engine/testkit";
import { GENERIC_DESIGN, designFor } from "../../designs";
import { TV_LABEL_KEYS, TV_STATES, type TvFrame } from "../../designs/types";
import { SCORING_URL, STANDINGS, countOf, frameOf, keyLabels, matchOf, partOf, standingsFrame, textOf } from "../../designs/__tests__/_frame";
import { TvStage } from "../tv-stage";

const stage = (frame: TvFrame): string => renderToStaticMarkup(createElement(TvStage, { frame }));

describe("TvStage", () => {
  it("draws the design the sport's row names, inside one 16:9 frame", () => {
    const s = stage(frameOf());
    expect(partOf(s, "tv-stage")).not.toBeNull();
    expect(partOf(partOf(s, "tv-stage")!, "tv-board")).not.toBeNull();
    expect(designFor("badminton").Board).toBeDefined();
  });

  it("draws every engine sport's board, counted (never a blank stage)", () => {
    const n = forEachSport(({ key }) => {
      const s = stage(frameOf({ sportKey: key }));
      expect(partOf(s, "tv-board"), key).toContain(`data-sport="${key}"`);
    });
    expect(n).toBeGreaterThan(0);
  });

  it("draws the generic design for a sport with no row", () => {
    expect(designFor("no-such-sport")).toBe(GENERIC_DESIGN);
    expect(partOf(stage(frameOf({ sportKey: "no-such-sport" })), "tv-board")).toContain('data-sport="no-such-sport"');
  });

  it("a feed that is not live shows its marker in the caller's words; a live feed shows none (positive pair)", () => {
    expect(countOf(stage(frameOf({ health: "live" })), "tv-health"), "live").toBe(0);
    const stale = partOf(stage(frameOf({ health: "stale" })), "tv-health")!;
    expect(textOf(stale)).toBe(keyLabels.reconnecting);
    expect(stale).toContain('role="status"');
    expect(textOf(partOf(stage(frameOf({ health: "offline" })), "tv-health")!)).toBe(keyLabels.offline);
  });

  it("the marker is the stage's, never the design's: a design drawn alone has none", () => {
    for (const health of ["stale", "offline"] as const) {
      expect(countOf(renderToStaticMarkup(createElement(GENERIC_DESIGN.Board, { frame: frameOf({ health }) })), "tv-health"), health).toBe(0);
    }
  });

  it("every label the frame can carry is drawn somewhere across the states: no dead word waits in the caller's dictionary", () => {
    const used = new Set<string>();
    const frames: TvFrame[] = [];
    for (const state of TV_STATES) {
      for (const health of ["live", "stale", "offline"] as const) {
        for (const hasMatch of [true, false]) {
          for (const qr of [null, SCORING_URL]) {
            frames.push(
              frameOf({
                state,
                health,
                qr: { scoring: qr },
                match: hasMatch ? matchOf({ serving: 0, status: state === "live" ? "in_play" : "scheduled" }) : null,
                sponsor: { name: "Northfield Sports", logoUrl: null, colour: null },
              }),
            );
          }
        }
      }
    }
    // Tennis, for the middle level; the advantage word is drawn only when the game is at advantage.
    const ad = matchOf({ levels: { won: [1, 0], mid: [5, 4], live: { sides: ["Ad", "40"], kind: "game" }, closed: [] } });
    frames.push(frameOf({ sportKey: "tennis", match: ad }));
    // Task 6b: the words that need data the plain sweep does not carry: the time up next (board and wall cell), the table and its pool.
    frames.push(frameOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }), nextAt: "14:50" }));
    frames.push(standingsFrame({ ...STANDINGS, pool: "A" }));
    for (const f of frames) {
      const markup = stage(f) + renderToStaticMarkup(createElement(designFor(f.sportKey).WallCell, { frame: f }));
      for (const m of markup.matchAll(/⟦([A-Za-z]+)⟧/g)) used.add(m[1]!);
    }
    expect([...used].sort()).toEqual([...TV_LABEL_KEYS].sort());
    expect(frames.length).toBeGreaterThan(0);
  });
});

describe("the stage's own stylesheet", () => {
  const CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../tv-stage.css"), "utf8");

  it("fits the 16:9 frame inside the viewport whatever its shape, and never scrolls", () => {
    expect(CSS).toMatch(/\.tv-stage-frame\s*\{[^}]*aspect-ratio:\s*16\s*\/\s*9/);
    expect(CSS).toMatch(/\.tv-stage\s*\{[^}]*overflow:\s*hidden/);
    expect(CSS).toMatch(/100vw/);
    expect(CSS).toMatch(/100dvh|100vh/);
  });

  it("the stage imports its own sheet and the design sheets for their effect", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../tv-stage.tsx"), "utf8");
    expect(src).toMatch(/^import\s+["']\.\/tv-stage\.css["']\s*;/m);
    expect(src).toMatch(/^import\s+["']\.\/design-sheets["']\s*;/m);
  });
});
