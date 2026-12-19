import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/marketing.json";
import type { Dict } from "@/lib/i18n-constants";
import { isFunnelFormat } from "@/lib/funnel-formats";
import { initialToolDraw } from "@/server/tools-draw";
import type {
  AmericanoDrawResult,
  BracketDrawResult,
  RoundRobinDrawResult,
  SwissDrawResult,
} from "@/lib/marketing/tool-draw-types";
import { AmericanoTool } from "../americano-tool";
import { BracketTool } from "../bracket-tool";
import { RoundRobinTool } from "../round-robin-tool";
import { SwissTool } from "../swiss-tool";
import { americanoToolLabels, bracketToolLabels, roundRobinToolLabels, swissToolLabels } from "../tool-labels";

const D = en as unknown as Dict;

describe("Free tool islands SSR opening state", () => {
  it("BracketTool renders a complete 8-entrant single-elim draw without client JS", () => {
    const draw = initialToolDraw("bracket-generator") as BracketDrawResult;
    const html = renderToStaticMarkup(
      <BracketTool lang="en" initialDraw={draw} labels={bracketToolLabels(D, "seaznsports.com")} />,
    );
    expect(html).toContain('data-testid="bracket-tool"');
    expect(html).toContain('data-testid="bracket-tree-single"');
    expect(html).toContain("Southend Swifts");
    expect(html).toContain('href="/en/start?format=knockout&amp;entrants=8"');
    expect(isFunnelFormat("knockout")).toBe(true);
    expect(isFunnelFormat("double_elim")).toBe(true);
  });

  it("RoundRobinTool renders all rounds of the opening league without client JS", () => {
    const draw = initialToolDraw("round-robin-generator") as RoundRobinDrawResult;
    const html = renderToStaticMarkup(
      <RoundRobinTool lang="en" initialDraw={draw} labels={roundRobinToolLabels(D, "seaznsports.com")} />,
    );
    expect(html).toContain('data-testid="rr-tool"');
    expect(html).toContain("Southend Swifts");
    expect(html).toContain('href="/en/start?format=league&amp;entrants=6"');
    expect(isFunnelFormat("league")).toBe(true);
    expect(isFunnelFormat("groups-knockout")).toBe(true);
  });

  it("SwissTool renders Round 1 boards without client JS", () => {
    const draw = initialToolDraw("swiss-pairing") as SwissDrawResult;
    const html = renderToStaticMarkup(
      <SwissTool lang="en" initialDraw={draw} labels={swissToolLabels(D, "seaznsports.com")} />,
    );
    expect(html).toContain('data-testid="swiss-tool"');
    expect(html).toContain('data-testid="swiss-pairings-table"');
    expect(html).toContain("Meena A.");
    expect(html).toContain('href="/en/start?format=swiss&amp;entrants=8"');
    expect(isFunnelFormat("swiss")).toBe(true);
  });

  it("AmericanoTool renders 7 rotating rounds on 2 courts without client JS", () => {
    const draw = initialToolDraw("americano-generator") as AmericanoDrawResult;
    const html = renderToStaticMarkup(
      <AmericanoTool lang="en" initialDraw={draw} labels={americanoToolLabels(D, "seaznsports.com")} />,
    );
    expect(html).toContain('data-testid="americano-tool"');
    expect(html).toContain('data-testid="americano-rounds"');
    expect(html).toContain("Priya Nair");
    expect(html).toContain('href="/en/login?tab=signup"');
  });
});

describe("Tool client islands do not pull @seazn/engine/scheduling barrel into browser bundles", () => {
  it("walks every local value import from all 4 islands and permits only @seazn/engine/scheduling/bracket-layout", () => {
    const src = path.resolve(__dirname, "../../../..");
    const seen = new Set<string>();
    const externalSpecs: string[] = [];
    const resolveLocal = (from: string, spec: string) => {
      const base = spec.startsWith("@/") ? path.join(src, spec.slice(2)) : path.resolve(path.dirname(from), spec);
      return [".ts", ".tsx", "/index.ts"].map((ext) => base + ext).find((f) => fs.existsSync(f));
    };
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = fs.readFileSync(file, "utf8");
      for (const m of text.matchAll(/^import\s+(type\s+)?[^;]*?from\s+["']([^"']+)["'];/gms)) {
        const [, typeOnly, spec] = m;
        if (typeOnly || !spec) continue;
        if (spec.startsWith("@seazn/")) {
          externalSpecs.push(`${path.basename(file)} -> ${spec}`);
          expect(spec).toBe("@seazn/engine/scheduling/bracket-layout");
        }
        if (spec.startsWith(".") || spec.startsWith("@/")) {
          const next = resolveLocal(file, spec);
          if (next) walk(next);
        }
      }
    };
    for (const island of ["bracket-tool.tsx", "round-robin-tool.tsx", "swiss-tool.tsx", "americano-tool.tsx"]) {
      walk(path.resolve(__dirname, "..", island));
    }
    expect(seen.size, "anti-vacuity: walked tool client files").toBeGreaterThanOrEqual(5);
    expect(externalSpecs.length, "bracket-layout leaf was checked").toBe(1);
  });
});
