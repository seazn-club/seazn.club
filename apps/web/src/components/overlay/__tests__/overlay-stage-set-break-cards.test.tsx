// Per-sport overlay groups 1-2 G5b - the set design's BREAK CARD through the REAL stage, on both hosts (phone first), for tennis, badminton,
// table tennis and volleyball (AGENTS.md class 1: a producer proven only by its own unit test is declared, typed and green while nothing in
// production feeds it). `designFor` is the REAL registry's answer since G5b's switch (no routing mock), so this is the page a viewer gets.
//
// The wire is the REAL one: a ledger built through the engine's own schemas (`setWalks`: one walk per (sport, carded break kind), each played
// to the whistle that opens it) -> the loader's own pure body (`wireOf`) -> the stage's `fetchOverlayFixture` (the network hop, stubbed - the
// channel is `_live-harness.ts`'s manual one). The page is MOUNTED before the break opens (the producer airs what arrives after the mount,
// R40 rule 7), then reads the wire that holds it. EXPECTED values are the engine's: the break's size is the module's own `naturalBreaks`
// declaration, the sets are the engine's summary, the words are the locale's own dictionary with the number filled in by hand.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { BREAK_CARD_HOLD_MS } from "@/lib/overlay-break-card";
import { HOME, AWAY, moduleOf } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import en from "@/dictionaries/en/public.json";
import es from "@/dictionaries/es/public.json";
import fr from "@/dictionaries/fr/public.json";
import nl from "@/dictionaries/nl/public.json";
import { expandDesigns } from "./_design-tree";
import { manualChannel, type ManualChannel } from "./_live-harness";
import { englishRunsIn, forbiddenIn } from "../designs/clock-goal/__tests__/_english-runs";
import { setWalks, type SetWalk } from "../designs/set/__tests__/_set-card-frames";
import { SET_SPORTS, engineOf } from "../designs/set/__tests__/_set-frames";
import { designFor } from "../designs";
import { setDesign } from "../designs/set/set-design";
import type { OverlayFrame } from "../designs/types";

const live = vi.hoisted(() => ({ snapshot: null as unknown }));
vi.mock("@/components/public-site/live-score-data", async () => {
  const actual = await vi.importActual<typeof import("@/components/public-site/live-score-data")>("@/components/public-site/live-score-data");
  return {
    ...actual,
    fetchOverlayFixture: vi.fn(async () => {
      if (live.snapshot === null) throw new Error("test: no snapshot scripted");
      return live.snapshot;
    }),
  };
});

import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../overlay-stage";

const NOW = Date.parse("2026-12-02T12:00:00.000Z");
const DICTS: Readonly<Record<string, Record<string, string>>> = { en, es, fr, nl };
let channel: ManualChannel;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  live.snapshot = null;
  channel = manualChannel();
  vi.stubGlobal("fetch", (_url: string, init: { signal: AbortSignal }) =>
    new Promise<Response>((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SET_COMPONENTS: ReadonlySet<unknown> = new Set(SET_SPORTS.map((s) => setDesign(s).Component));
const designElement = (tree: readonly ReactElement[]): ReactElement | undefined => tree.find((e) => SET_COMPONENTS.has(e.type));
const frameOf = (tree: readonly ReactElement[]): OverlayFrame | undefined => (designElement(tree)?.props as { frame: OverlayFrame } | undefined)?.frame;
const markupOf = (tree: readonly ReactElement[]): string => {
  const el = designElement(tree);
  return el === undefined ? "" : renderToStaticMarkup(el);
};
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => m[2]!.replace(/<[^>]*>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&"));

function props(initial: OverlayLiveData, sportKey: string, host: "phone" | "browser", dict: Record<string, string>): OverlayStageProps {
  return {
    fixtureId: "f1",
    initial,
    realtime: false,
    sportKey,
    overlayKey: "g5b-key",
    ...(host === "phone" ? { host: "phone" as const } : {}),
    sides: [
      { id: HOME, name: "Harbour Hawks", kind: "team", masked: false },
      { id: AWAY, name: "Riverside Royals", kind: "team", masked: false },
    ],
    startLabel: null,
    dict,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    liveDeps: channel.deps,
  };
}

async function mount(host: "phone" | "browser", sportKey: string, mounted: OverlayLiveData, dict: Record<string, string>) {
  live.snapshot = mounted;
  const island = renderIsland<OverlayStageProps>(host === "phone" ? PhoneOverlayStage : OverlayStage, props(mounted, sportKey, host, dict), expandDesigns);
  await vi.advanceTimersByTimeAsync(0);
  return island;
}
async function readThen(next: OverlayLiveData, ms: number) {
  live.snapshot = next;
  channel.changed();
  await vi.advanceTimersByTimeAsync(ms);
}
/** Step page time until `pick` finds what it is looking for in the design's frame (or `limit` ms pass). */
async function until(island: { tree: () => ReactElement[] }, pick: (frame: OverlayFrame) => boolean, limit = 20_000) {
  for (let t = 0; t <= limit; t += 250) {
    const tree = island.tree();
    const frame = frameOf(tree);
    if (frame !== undefined && pick(frame)) return { frame, html: markupOf(tree) };
    await vi.advanceTimersByTimeAsync(250);
  }
  return null;
}

/** The card's number and words from the ENGINE (never from the design): the sets the summary has closed, the unit the sport's major break
 *  names (`naturalBreaks`: `set_end` -> Set, `game_end` -> Game), the kind's own size. */
function expectedOf(walk: SetWalk, dict: Record<string, string>) {
  const sets = engineOf(walk.rig).detail.sets;
  const closed = sets.filter((s) => s.closed);
  const kinds = moduleOf(walk.sport).naturalBreaks!.kinds;
  const unit = kinds.find((k) => k.size === "major")!.kind === "game_end" ? "Game" : "Set";
  const size = kinds.find((k) => k.kind === walk.kind)!.size;
  const fill = (key: string, n: number) => {
    const template = dict[key];
    if (template === undefined) throw new Error(`premise: the dictionary has no ${key}`);
    return template.replace("{n}", String(n));
  };
  const title =
    walk.kind === "set_end"
      ? fill("overlay.break.endOfSetN", closed.length)
      : walk.kind === "game_end"
        ? fill("overlay.break.endOfGameN", closed.length)
        : walk.kind === "changeover"
          ? fill("overlay.break.changeoverN", closed.length + 1)
          : walk.kind === "interval"
            ? fill("overlay.break.intervalN", closed.length + 1)
            : fill(unit === "Game" ? "overlay.break.timeoutGameN" : "overlay.break.timeoutSetN", closed.length + 1);
  return { closed, size, title };
}

const HOSTS = ["phone", "browser"] as const;
const seen = { cards: 0, locales: 0 };

describe.each(HOSTS)("the set design's break card through the real stage - host=%s", (host) => {
  it("premise: the registry's design for every set sport carries the card kinds the engine declares (no routing mock any more)", () => {
    for (const sport of SET_SPORTS) {
      expect(designFor(sport), `${sport}: the registry maps the set design`).toBe(setDesign(sport));
      expect(designFor(sport).breakCards.length, `${sport}: the design cards its breaks`).toBeGreaterThan(0);
    }
  });

  for (const walk of setWalks()) {
    it(`${walk.name}: the break the engine opens after the mount airs its card through the real queue, in the engine's own words and figures`, async () => {
      const last = walk.rig.events.at(-1)!.seq;
      const island = await mount(host, walk.sport, wireOf(walk.rig, { lastSeq: last - 1 }), en);
      expect(markupOf(island.tree()), `${host}/${walk.name}: the page drew the SET design`).toContain('data-testid="ovl-design-set"');
      expect(markupOf(island.tree()), "empty case first: nothing is on air before the break").not.toContain('data-testid="ovl-break-card"');
      await readThen(wireOf(walk.rig), 0);
      const got = await until(island, (f) => f.onAir?.kind === "break-card");
      expect(got, `${host}/${walk.name}: the break card reached frame.onAir`).not.toBeNull();
      const want = expectedOf(walk, en);
      const html = got!.html;
      expect(html).toContain(`data-kind="${walk.kind}"`);
      expect(html, `${walk.kind}: the size the engine declares`).toContain(`data-size="${want.size}"`);
      expect(textsOf(html, "ovl-break-title"), "the break's name and its set or game").toEqual([want.title]);
      expect(textsOf(html, "ovl-break-side-0")).toEqual(["Harbour Hawks"]);
      expect(textsOf(html, "ovl-break-side-1")).toEqual(["Riverside Royals"]);
      // Every closed set is a cell, in the engine's own figures, and the cards after a set or game end name the set to play.
      const cells = [...html.matchAll(/data-testid="ovl-break-cell" data-cell="([^"]+)"/g)].map((m) => m[1]!);
      expect(cells.filter((c) => c.startsWith("set:")), `${walk.name}: one cell per closed set`).toEqual(want.closed.map((_, i) => `set:${i + 1}`));
      for (const [i, s] of want.closed.entries()) {
        expect(html, `${walk.name}: set ${i + 1}'s figure is the engine's`).toContain(`${s.home} – ${s.away}</b>`);
      }
      if (walk.kind === "set_end" || walk.kind === "game_end") expect(cells, "the next set").toContain("toPlay");
      else expect(cells, "the live cell").toContain("live");
      seen.cards++;
    });
  }

  it("the card is held, then gone: it leaves after its own hold and a second read raises nothing new (the same break is never carded twice)", async () => {
    let checked = 0;
    for (const walk of setWalks()) {
      const last = walk.rig.events.at(-1)!.seq;
      const island = await mount(host, walk.sport, wireOf(walk.rig, { lastSeq: last - 1 }), en);
      await readThen(wireOf(walk.rig), 0);
      const up = await until(island, (f) => f.onAir?.kind === "break-card");
      expect(up, `${host}/${walk.name}: the card aired`).not.toBeNull();
      // Past its hold and both folds, the card is off air; the SAME window read again airs no second card.
      await vi.advanceTimersByTimeAsync(BREAK_CARD_HOLD_MS + 4_000);
      await readThen(wireOf(walk.rig), 0);
      const again = await until(island, (f) => f.onAir?.kind === "break-card", 5_000);
      expect(again, `${host}/${walk.name}: the same window airs no second card`).toBeNull();
      expect(markupOf(island.tree()), `${host}/${walk.name}: nothing on air once the card has left`).not.toContain('data-testid="ovl-break-card"');
      checked++;
    }
    expect(checked, "anti-vacuity: every (sport, break kind) walk").toBe(setWalks().length);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("the card's words through the real stage in es / fr / nl (R62): the locale's own, no English run", () => {
  it("every walk on the phone and the browser, in each locale: the title is the locale's template and no visible word is English (counted)", async () => {
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const forbidden = forbiddenIn(locale);
      expect(forbidden.size, `${locale}: premise - the forbidden set is not empty`).toBeGreaterThan(100);
      const dict = DICTS[locale]!;
      const texts: string[] = [];
      for (const host of HOSTS) {
        for (const walk of setWalks()) {
          const last = walk.rig.events.at(-1)!.seq;
          const island = await mount(host, walk.sport, wireOf(walk.rig, { lastSeq: last - 1 }), dict);
          await readThen(wireOf(walk.rig), 0);
          const got = await until(island, (f) => f.onAir?.kind === "break-card");
          expect(got, `${locale}/${host}/${walk.name}: the card aired`).not.toBeNull();
          const want = expectedOf(walk, dict);
          expect(textsOf(got!.html, "ovl-break-title"), `${locale}/${host}/${walk.name}: the locale's own title`).toEqual([want.title]);
          texts.push(...textsOf(got!.html, "ovl-break-title"));
          texts.push(...[...got!.html.matchAll(/class="st-bc-cell-label">([^<]*)</g)].map((m) => m[1]!));
          texts.push(...[...got!.html.matchAll(/class="(?:cx-fit )?st-bc-cell-value"[^>]*>([^<]*)</g)].map((m) => m[1]!));
          island.unmount();
          seen.locales++;
        }
      }
      const { hits, scanned: n } = englishRunsIn(texts, forbidden, ["Harbour Hawks", "Riverside Royals"]);
      expect(hits, `${locale}: English words on the card`).toEqual([]);
      scanned += n;
    }
    expect(scanned, "anti-vacuity: words scanned across es/fr/nl").toBeGreaterThan(50);
  });
});

describe("the sweep's own count", () => {
  it("drew every (sport, kind) walk on both hosts, and every locale on both hosts", () => {
    const walks = setWalks().length;
    expect(walks, "premise: eight carded (sport, kind) walks").toBe(8);
    expect(seen.cards, "English cards drawn through the stage").toBe(2 * walks);
    expect(seen.locales, "locale cards drawn through the stage").toBe(3 * 2 * walks);
  });
});
