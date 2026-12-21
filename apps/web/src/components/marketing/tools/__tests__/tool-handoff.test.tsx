// "Run it live" on the free tools (PR #1428 review).
//
// 1. Every tool's link lands on a page that exists: read off the app's own route tree, never a list typed here.
// 2. What the link saves is the visitor's OWN list — the textarea's current text, and only once they have typed in it.
//    The sample teams a tool opens with (or a preset writes) are never carried into anyone's event.
import fs from "node:fs";
import path from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/dictionaries/en/marketing.json";
import type { Dict } from "@/lib/i18n-constants";
import type {
  AmericanoDrawResult,
  BracketDrawResult,
  RoundRobinDrawResult,
  SwissDrawResult,
} from "@/lib/marketing/tool-draw-types";
import { TOOL_HANDOFF_KEY } from "@/lib/marketing/tool-handoff";
import { initialToolDraw } from "@/server/tools-draw";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { AmericanoTool } from "../americano-tool";
import { BracketTool } from "../bracket-tool";
import { RoundRobinTool } from "../round-robin-tool";
import { SwissTool } from "../swiss-tool";
import { americanoToolLabels, bracketToolLabels, roundRobinToolLabels, swissToolLabels } from "../tool-labels";
import { ToolShell } from "../tool-shell";

const D = en as unknown as Dict;
const APP = path.resolve(__dirname, "../../../../app");

/** The page file that serves `pathname`: `/en/x` is the marketing tree's `[lang]` page, anything else a root page. */
const pageFor = (pathname: string): string | undefined => {
  const segs = pathname.split("/").filter(Boolean);
  const file =
    segs[0] === "en"
      ? path.join(APP, "[lang]", "(marketing)", ...segs.slice(1), "page.tsx")
      : path.join(APP, ...segs, "page.tsx");
  return fs.existsSync(file) ? file : undefined;
};

describe("every free tool's Run it live link", () => {
  it("lands on a page that exists", () => {
    expect(pageFor("/en/login"), "the resolver can say no").toBeUndefined();
    const tools = [
      <BracketTool key="b" lang="en" initialDraw={initialToolDraw("bracket-generator") as BracketDrawResult} labels={bracketToolLabels(D, "x")} />,
      <RoundRobinTool key="r" lang="en" initialDraw={initialToolDraw("round-robin-generator") as RoundRobinDrawResult} labels={roundRobinToolLabels(D, "x")} />,
      <SwissTool key="s" lang="en" initialDraw={initialToolDraw("swiss-pairing") as SwissDrawResult} labels={swissToolLabels(D, "x")} />,
      <AmericanoTool key="a" lang="en" initialDraw={initialToolDraw("americano-generator") as AmericanoDrawResult} labels={americanoToolLabels(D, "x")} />,
    ];
    let checked = 0;
    for (const tool of tools) {
      const html = renderToStaticMarkup(tool);
      const anchor = html.match(/<a [^>]*data-testid="[a-z]+-tool-handoff"[^>]*>/)?.[0];
      const href = anchor?.match(/href="([^"]+)"/)?.[1];
      expect(href, "a handoff link with an href").toBeTruthy();
      const pathname = new URL(href!.replaceAll("&amp;", "&"), "http://x").pathname;
      expect(pageFor(pathname), `${pathname} has a page`).toBeTruthy();
      checked++;
    }
    expect(checked, "anti-vacuity: all four tools").toBe(4);
  });
});

const SAMPLE = ["Southend Swifts", "Rayleigh Rovers", "Thorpe Bay Tigers", "Hadleigh Hawks"];

describe("what Run it live saves", () => {
  const stored = new Map<string, string>();
  beforeEach(() => {
    stored.clear();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => void stored.set(k, v),
      removeItem: (k: string) => void stored.delete(k),
    });
    vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, location: { hash: "" } });
  });
  afterEach(() => void vi.unstubAllGlobals());

  const props = (entrantsText: string) => ({
    testId: "t",
    labels: bracketToolLabels(D, "x"),
    entrantsText,
    onEntrantsChange: () => {},
    onApplyPreset: () => {},
    extraControls: null,
    onGenerate: () => {},
    onShuffle: () => {},
    busy: false,
    error: null,
    sheetTitle: "Draw",
    sheetMeta: "4 entrants",
    handoffHref: "/en/start",
    handoffFormat: "knockout",
    // The last DRAWN list: what the old code saved, whatever the textarea held.
    formatCopyText: () => "",
    children: null,
  });

  const savedEntrants = (): unknown => {
    const raw = stored.get(TOOL_HANDOFF_KEY);
    expect(raw, "Run it live saved a handoff").toBeTruthy();
    return (JSON.parse(raw!) as { entrants: unknown }).entrants;
  };
  const find = (tree: ReactElement[], testId: string) => tree.find((e) => propsOf(e)["data-testid"] === testId)!;
  const press = (el: ReactElement) => (propsOf(el).onClick as () => void)();
  const type = (el: ReactElement, value: string) =>
    (propsOf(el).onChange as (e: { target: { value: string } }) => void)({ target: { value } });

  it("nothing from an untouched sample list, the typed text from an edited one, nothing again after a preset", () => {
    const island = renderIsland(ToolShell, props(SAMPLE.join("\n")));
    press(find(island.tree(), "t-handoff"));
    expect(savedEntrants()).toEqual([]);

    const typed = "Ann Lee\n  Ben Ortiz , Cat Wu\n\n";
    type(find(island.tree(), "t-entrants"), typed);
    island.rerender(props(typed));
    press(find(island.tree(), "t-handoff"));
    expect(savedEntrants()).toEqual(["Ann Lee", "Ben Ortiz", "Cat Wu"]);

    island.rerender({ ...props(typed), handoffFormat: "americano" });
    press(find(island.tree(), "t-handoff"));
    expect(savedEntrants(), "americano goes to /login, which reads no names").toEqual([]);

    press(find(island.tree(), "t-preset-4"));
    island.rerender(props(SAMPLE.join("\n")));
    press(find(island.tree(), "t-handoff"));
    expect(savedEntrants()).toEqual([]);
  });
});
