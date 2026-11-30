// The shared preview render (R2007 step 4.3; spec 2026-10-15 §4.8): the ONE path a non-broadcast surface draws an
// overlay through — the staff gallery now, R2006's picker next. Rendered for real (`renderToStaticMarkup`, node), so
// what is asserted is the markup a browser receives.
//
// The no-network half is a seam with two ends: the preview must ASK for a snapshot-only stage, and the stage must
// HONOUR it by handing the live module (`useOverlayLive`, every host's since the per-sport overlay T2) I/O that never
// leaves the page: no channel, and a read that hands back the snapshot. `useOverlayLive` is wrapped (never replaced —
// the real hook still runs) so the I/O the stage hands it can be called here: under `environment: "node"` no effect
// runs, so the hook itself never would. The browser end — zero fixture requests across every gallery cell — is
// `e2e/overlay-gallery.spec.ts` check 6.
import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { OverlayPreview, type OverlayPreviewProps } from "../overlay-preview";
import { OverlayStage, type OverlayStageProps } from "../overlay-stage";
import { DESIGN_BY_SPORT, designFor } from "../designs";
import { readOverlay, type ChannelEvents, type OverlayLiveTarget } from "../live/overlay-live-transport";

/** Per-sport overlay T1: the preview takes no template — the sport picks the design. Swept over every sport the design
 *  table declares, so a sport added there is previewed here with no edit. */
const SPORTS = Object.keys(DESIGN_BY_SPORT);

type LiveOverrides = Partial<import("../live/use-overlay-live").OverlayLiveDeps> | undefined;
const hookCalls = vi.hoisted(() => [] as { target: OverlayLiveTarget; overrides: unknown }[]);
vi.mock("../live/use-overlay-live", async (importOriginal) => {
  const real = await importOriginal<typeof import("../live/use-overlay-live")>();
  return {
    ...real,
    useOverlayLive: (...args: Parameters<typeof real.useOverlayLive>) => {
      const { seedLastSeq: _seed, ...target } = args[0];
      void _seed;
      hookCalls.push({ target, overrides: args[1] });
      return real.useOverlayLive(...args);
    },
  };
});

afterEach(() => {
  hookCalls.length = 0;
  vi.unstubAllGlobals();
});

/** The one `OverlayStage` element in a rendered tree (the preview has no hooks, so it can be called as a function). */
function stageElementOf(node: ReactNode): ReactElement<OverlayStageProps> {
  const found: ReactElement<OverlayStageProps>[] = [];
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement(n)) return;
    if (n.type === OverlayStage) found.push(n as ReactElement<OverlayStageProps>);
    walk((n.props as { children?: ReactNode }).children);
  };
  walk(node);
  expect(found.length, "the preview draws exactly one stage").toBe(1);
  return found[0]!;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const DICT: Record<string, string> = JSON.parse(readFileSync(join(HERE, "../../../dictionaries/en/public.json"), "utf8"));

const LIVE: OverlayLiveData = {
  status: "in_play",
  summary: {
    perSide: [
      { entrantId: "home", line: "2" },
      { entrantId: "away", line: "1" },
    ],
  },
  outcome: null,
  lastSeq: 6,
  venueTz: "UTC",
} as OverlayLiveData;

const MOMENT: OverlayMoment = { kind: "goal", headline: "GOAL", line: "Ada Okafor", tone: "led", seq: 7 };

const props = (over: Partial<OverlayPreviewProps>): OverlayPreviewProps => ({
  sportKey: "football",
  scene: "live",
  snapshot: LIVE,
  sides: [
    { id: "home", name: "Milton Keynes Rovers" },
    { id: "away", name: "Northbridge Athletic Football & Social Club" },
  ],
  startLabel: null,
  dict: DICT,
  decidedTemplates: decidedOutcomeTemplates((k) => k),
  frameWidth: 390,
  ...over,
});

describe("OverlayPreview", () => {
  it("for every sport: its root names the sport's design and the scene, the stage names the design, and the frame's scale", () => {
    let checked = 0;
    for (const sportKey of SPORTS) {
      const id = designFor(sportKey).id;
      const html = renderToStaticMarkup(<OverlayPreview {...props({ sportKey })} />);
      expect(html, sportKey).toMatch(new RegExp(`data-testid="ovl-preview" data-design="${id}" data-scene="live"`));
      // The stage's own root carries the same design: the preview draws what the OBS page draws.
      expect(html, sportKey).toMatch(new RegExp(`data-testid="ovl-root"[^>]*data-design="${id}"`));
      expect(html, `${sportKey}: no template attribute survives`).not.toContain("data-template=");
      expect(html, `${sportKey}: no style attribute on the root`).not.toMatch(/data-testid="ovl-root"[^>]*data-style=/);
      // 390 / 1920, the frame's own ratio — the whole 1920×1080 canvas, scaled, never cropped.
      expect(html, sportKey).toContain(`scale(${390 / 1920})`);
      checked++;
    }
    console.log(`sports checked: ${checked}`);
    expect(checked).toBe(SPORTS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("the frame's height is width × 1080 / 1920", () => {
    const html = renderToStaticMarkup(<OverlayPreview {...props({ frameWidth: 844 })} />);
    expect(html).toMatch(/data-testid="ovl-preview"[^>]*style="[^"]*width:844px/);
    expect(html).toMatch(/data-testid="ovl-preview"[^>]*style="[^"]*height:474.75px/);
    expect(html).toContain(`scale(${844 / 1920})`);
  });

  it("asks for a snapshot-only stage: no realtime, no key", () => {
    let checked = 0;
    for (const sportKey of SPORTS) {
      const stage = stageElementOf(OverlayPreview(props({ sportKey })));
      expect(stage.props.snapshotOnly, sportKey).toBe(true);
      expect(stage.props.realtime, sportKey).toBe(false);
      expect(stage.props.overlayKey, sportKey).toBeUndefined();
      expect(stage.props.sportKey, sportKey).toBe(sportKey);
      checked++;
    }
    console.log(`sports checked: ${checked}`);
    expect(checked).toBe(SPORTS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("passes the slate's context (competition, stage) through to the stage, and omits it when absent", () => {
    const meta = { competition: "Ashgrove & District Midweek Twenty20 Championship", stage: "Quarter-finals" };
    expect(stageElementOf(OverlayPreview(props({ slateMeta: meta }))).props.slateMeta).toEqual(meta);
    expect(stageElementOf(OverlayPreview(props({}))).props.slateMeta).toBeUndefined();
  });

  it("the stage it draws hands the live module no channel and a read that returns the snapshot — fetch is never called", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchSpy);
    renderToStaticMarkup(<OverlayPreview {...props({})} />);
    expect(hookCalls.length, "anti-vacuity: the stage reached the hook").toBeGreaterThan(0);
    const events: ChannelEvents = { changed: () => {}, heard: () => {}, joined: () => {}, left: () => {} };
    for (const call of hookCalls) {
      const deps = call.overrides as LiveOverrides;
      expect(typeof deps?.read, call.target.fixtureId).toBe("function");
      expect(typeof deps?.connect, call.target.fixtureId).toBe("function");
      await expect(deps!.read!(call.target)).resolves.toBe(LIVE);
      await expect(deps!.connect!(call.target, events), "no channel for a preview").rejects.toThrow();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("…the positive pair: a stage WITHOUT snapshotOnly hands the hook no overrides, and its default read goes to the network", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: LIVE }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    const stage = stageElementOf(OverlayPreview(props({})));
    const { snapshotOnly: _omit, ...live } = stage.props;
    void _omit;
    renderToStaticMarkup(<OverlayStage {...live} />);
    expect(hookCalls.length).toBeGreaterThan(0);
    const last = hookCalls.at(-1)!;
    expect(last.overrides, "a page's live module runs on its real I/O").toBeUndefined();
    await readOverlay(last.target).catch(() => undefined);
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("with a moment, the slab and its text render; without one, no slab element at all", () => {
    const withMoment = renderToStaticMarkup(<OverlayPreview {...props({ moment: MOMENT })} />);
    expect(withMoment).toContain('data-testid="overlay-moment"');
    expect(withMoment).toContain("GOAL");
    expect(withMoment).toContain("Ada Okafor");
    const without = renderToStaticMarkup(<OverlayPreview {...props({})} />);
    expect(without).not.toContain('data-testid="overlay-moment"');
    expect(without).not.toContain("Ada Okafor");
  });
});
