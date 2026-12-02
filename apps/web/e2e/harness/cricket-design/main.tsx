// The harness page's entry (per-sport overlay T6b; every row is a review-T6a ask): renders the REAL `CRICKET_DESIGN`
// component with the real `cricket.css` on a bare 1920 x 1080 box, so Chromium lays the strip out with real fonts.
//
// `window.__render(frameJson, dict, opts)` draws one frame. The frame arrives as JSON (the spec builds it node-side with
// the loader's own steps), so `msg` is rebuilt here exactly as the page's core does (`overlay-core.tsx`: `t(dict, key,
// vars)` over the locale's public dictionary). One root is kept between calls so a second render re-renders the SAME
// tree — what FIT's re-measure row needs; `opts.fresh` drops it and mounts afresh.
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { CRICKET_DESIGN } from "@/components/overlay/designs/cricket/cricket-design";
import { SponsorCardView } from "@/components/overlay/sponsor-card";
import { sponsorSlotVars } from "@/components/overlay/sponsor-slot-vars";
import type { SponsorCard } from "@/lib/sponsor-plan";
import type { OverlayFrame } from "@/components/overlay/designs/types";
import type { OverlayMsg } from "@/lib/overlay-model";
import { t } from "@/lib/i18n-runtime";
// The design's sheet: the app inlines it through `app/globals.css`; the harness has no globals, so it imports it here.
import "@/components/overlay/designs/cricket/cricket.css";
import "./harness.css";

export type FrameJson = Omit<OverlayFrame, "msg">;
export interface RenderOpts {
  /** Unmount the previous root and mount a new one (a page load, rather than a poll's re-render). */
  fresh?: boolean;
  /** The card region the core hands a scene card (`--ovl-card-x/y/w/h`, canvas px — what `overlay-core.tsx` writes on
   *  `.ovl-canvas`). Set or cleared on EVERY render, so a row never inherits the last one's region. */
  region?: { x: number; y: number; width: number; height: number } | null;
  /** The core's scene carousel, one showing: the card the core draws (`SponsorCardView`, style `banner`, phase `in` — the
   *  carousel's own call) in the slot the core places from this design's declared banner box, AFTER the design's root, where
   *  `overlay-core.tsx` mounts it. Each render mounts the card afresh, so its fold-in runs from the start. Absent: no slot. */
  carousel?: SponsorCard;
}
export interface HarnessApi {
  __render: (frame: FrameJson, dict: Record<string, string>, opts?: RenderOpts) => Promise<void>;
  __ready: boolean;
}

const stage = document.getElementById("stage")!;
let root: Root | null = null;
/** A new key per render, so the card mounts afresh and its entry plays again. */
let mounts = 0;

// Both faces the design draws are loaded before the first render, so the first measure is on the real face (the app
// preloads its next/font faces the same way); `Fit` re-measures on `document.fonts.ready` regardless.
async function loadFaces(): Promise<void> {
  await Promise.all(["600", "700"].map((w) => document.fonts.load(`${w} 40px "Barlow Condensed"`)));
  await document.fonts.ready;
}

const raf = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

async function render(frame: FrameJson, dict: Record<string, string>, opts: RenderOpts = {}): Promise<void> {
  if (opts.fresh === true && root !== null) {
    root.unmount();
    root = null;
    stage.replaceChildren();
  }
  root ??= createRoot(stage);
  for (const [name, key] of [["--ovl-card-x", "x"], ["--ovl-card-y", "y"], ["--ovl-card-w", "width"], ["--ovl-card-h", "height"]] as const) {
    if (opts.region === undefined || opts.region === null) stage.style.removeProperty(name);
    else stage.style.setProperty(name, `${opts.region[key]}px`);
  }
  const msg: OverlayMsg = (key, vars) => t(dict, key, vars);
  const Design = CRICKET_DESIGN.Component;
  const tree = (
    <>
      <Design frame={{ ...frame, msg }} />
      {opts.carousel === undefined ? null : (
        <div data-testid="ovl-sponsor-slot" data-slot="banner" data-carousel="" className="ovl-sponsor-slot" style={sponsorSlotVars(CRICKET_DESIGN.sponsorSlots.banner)}>
          <SponsorCardView key={mounts++} card={opts.carousel} style="banner" phase="in" />
        </div>
      )}
    </>
  );
  flushSync(() => root!.render(tree));
  // Two frames let the promise-driven re-measure (`document.fonts.ready`) and any animation start land.
  await raf();
  await raf();
  await document.fonts.ready;
  await raf();
}

void loadFaces().then(() => {
  const api = window as unknown as HarnessApi;
  api.__render = render;
  api.__ready = true;
});
