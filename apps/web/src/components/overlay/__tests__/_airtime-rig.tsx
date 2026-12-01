// The airtime emitter's stage rig (sponsor airtime plan T4b). NOT a test file.
//
// ONE rig for the two test files that prove the emitter, so neither can drive a different page than the other:
//   - `airtime-emitter-phone.test.tsx` (no database): what the page writes — its card words, its airing requests;
//   - `core/__tests__/airtime-emitter.test.tsx` (database-gated): the SAME requests, replayed through the real airing route
//     into `sponsor_airings` and the credited view. No fixture stands on both ends: the requests are the page's own `fetch`
//     output (class 1, the inert seam).
//
// It renders the REAL `PhoneOverlayStage` (or the compositor's `OverlayStage`) under the hook harness on fake timers.
// Only the I/O edges are scripted, each at its narrowest seam: the live module's channel and read (`liveDeps`, the stage's
// own test door), and `fetch` (the network hop the report queue's transport calls). The title writer records, as the
// phone's WebView would see `document.title`. The break's plan is the REAL planner's (`planSponsors`).
import { vi } from "vitest";
import type { ReactElement } from "react";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { planSponsors, type BreakDecl, type SponsorCard, type SponsorPlan } from "@/lib/sponsor-plan";
import en from "@/dictionaries/en/public.json";
import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../overlay-stage";
import { SponsorCarousel, carouselMemoryStore } from "../sponsor-card";
import { phoneSink } from "../sponsor-airing-sink";
import { OVERLAY_TITLE_HOLD_MS } from "@/lib/overlay-title";
import { initialHealth, nextHealth } from "../live/overlay-health";
import { createTitleChannel } from "../live/overlay-title-queue";
import { createAiringReporter, fetchAiringTransport } from "../live/overlay-airing-report";
import type { ChannelEvents, OverlayLiveTarget } from "../live/overlay-live-transport";
import { expandDesigns } from "./_design-tree";

export const dict = en as Record<string, string>;

/** A ledger event that raises no score moment in any sport (no `MOMENT_RULES` entry). */
export const quiet = (seq: number, at: number) => ({ seq, type: "core.start", at: new Date(at).toISOString(), payload: {} });

export const snap = (over: Partial<OverlayLiveData> = {}): OverlayLiveData => ({
  status: "in_play",
  summary: { perSide: [{ entrantId: "home", line: "1" }, { entrantId: "away", line: "0" }] },
  outcome: null,
  lastSeq: 1,
  venueTz: "UTC",
  recent: [],
  ...over,
});

/** The real planner's plan for one break opened at `seq`: the break's card airs once. `at` is the page's clock now. */
export function planAt(seq: number, d: BreakDecl, cards: readonly SponsorCard[], now: number): SponsorPlan {
  const { plan } = planSponsors({
    breaks: [{ seq, at: new Date(now).toISOString(), ...d }],
    windowSeqs: [seq],
    settings: { enabled: true, frequency: "busy" },
    cards,
    assignedCards: [],
    assigned: [],
    operatorLog: [],
    nextPosition: 0,
    titleCursor: 0,
    now: now + 500,
    complete: true,
  });
  if (plan === null || plan.airings.length !== 1) throw new Error("rig premise: the planner gave the break one card");
  return plan;
}

/** A plan with the carousel's cards and no airing (no break in the window). */
export function cardsOnly(cards: readonly SponsorCard[], now: number): SponsorPlan {
  const { plan } = planSponsors({
    breaks: [],
    windowSeqs: [],
    settings: { enabled: true, frequency: "busy" },
    cards,
    assignedCards: [],
    assigned: [],
    operatorLog: [],
    nextPosition: 0,
    titleCursor: 0,
    now,
    complete: true,
  });
  if (plan === null) throw new Error("rig premise: the planner made a plan");
  return plan;
}

export interface Request {
  url: string;
  headers: Record<string, string>;
  keepalive: boolean;
  /** The body, as the page serialised it. */
  text: string;
  body: { items: Record<string, unknown>[] };
  /** The page's clock when it was made. */
  at: number;
}

export interface PhoneRig {
  /** Every title the page wrote, with the page's clock. */
  titles: { at: number; title: string }[];
  /** Every request the page's `fetch` made, in order. */
  requests: Request[];
  /** The newest read the server answers with. */
  serve: (data: OverlayLiveData) => void;
  /** The channel joined (a join reads once, and proves nothing alive). */
  join: () => Promise<void>;
  /** A heartbeat while joined: the page is alive. */
  heard: () => Promise<void>;
  /** The channel was cut. */
  left: () => void;
  /** A change message: the page makes one read. */
  changed: (ms?: number) => Promise<void>;
  advance: (ms: number) => Promise<void>;
  island: ReturnType<typeof renderIsland<OverlayStageProps>>;
  /** Every `console.info` line the page printed (the compositor's console channel). */
  consoleLines: string[];
  /** Every item of every request, flattened. */
  items: () => Record<string, unknown>[];
}

export interface RigOptions {
  /** `browser` is an OBS / YoloBox source: no `host` prop, but the organiser's key rides its url all the same. */
  host: "phone" | "compositor" | "browser";
  key?: string;
  fixtureId?: string;
  sportKey?: string;
  initial?: OverlayLiveData;
  /** `answer` is the route's reply; default 200 with every item written. */
  answer?: (req: Request) => { status: number; body?: unknown };
}

/** The page's `fetch`, recorded: every request it makes lands in `requests`, answered as the route would (default: all written). */
function stubAiringFetch(requests: Request[], answer?: (req: Request) => { status: number; body?: unknown }): void {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const text = String(init.body ?? "");
    const req: Request = {
      url: String(url),
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      keepalive: init.keepalive === true,
      text,
      body: JSON.parse(text || "{}") as Request["body"],
      at: Date.now(),
    };
    requests.push(req);
    const a = answer?.(req);
    if (a !== undefined) return new Response(JSON.stringify(a.body ?? {}), { status: a.status });
    return new Response(JSON.stringify({ written: req.body.items?.length ?? 0, refused: 0, why: [] }), { status: 200 });
  });
}

/** Stage A's first word, as `nextHealth` writes it for the first draw — never typed (the page's `ready`). */
export const READY_WORD = nextHealth(initialHealth(0), { kind: "drawn" }).title!;

export interface CarouselRig {
  titles: { at: number; title: string }[];
  requests: Request[];
  items: () => Record<string, unknown>[];
  advance: (ms: number) => Promise<void>;
  /** The page's first draw: `ready` goes to the title queue, as the live module's `nextHealth` word would (a no-op to call
   *  twice is NOT promised; call it once, on a rig made with `ready: "later"`). */
  ready: () => void;
  /** The scene leaves (the carousel unmounts) while the page stays: a showing on air ran short. */
  leave: () => void;
  /** The WHOLE PAGE unmounts, in React's order: a deleted tree runs a parent's passive cleanups BEFORE its children's
   *  (`commitPassiveUnmountEffectsInsideOfDeletedTree_begin`), so the stage's own `reporter.stop()` and `titles.stop()` run
   *  first and the carousel's cut-short `end` arrives at a reporter that is already stopped. */
  unmountPage: () => void;
}

/**
 * The scene carousel on the phone's page, mounted ON ITS OWN: the stage mounts it as a CHILD element, which the hook
 * harness does not expand, so its effects never run under a stage render. Everything around it is the page's own — the
 * reporter and the title channel are built as `core/overlay-core.tsx` builds them (same factories, same transport) and the
 * sink is the REAL `phoneSink` over them.
 *
 * `ready` (default "before"): the page is already ready — `ready` written and its hold run out — when the scene comes up,
 * so the first showing's card word is written at once, as on a page that joined before its carousel. "later" is the page as
 * it loads: the Starting-soon carousel renders from the server, so its first showing starts BEFORE the first read, and its
 * card word waits behind `ready` (T4b review I1); the test calls `rig.ready()` when the first read lands.
 */
export function carouselRig(opts: {
  key: string;
  fixtureId: string;
  cards: readonly SponsorCard[];
  scene: string;
  ready?: "before" | "later";
}): CarouselRig {
  const titles: CarouselRig["titles"] = [];
  const requests: Request[] = [];
  stubAiringFetch(requests);
  const channel = createTitleChannel({ write: (title) => void titles.push({ at: Date.now(), title }), now: () => Date.now(), queued: true });
  const reporter = createAiringReporter({ transport: fetchAiringTransport({ fixtureId: opts.fixtureId, key: opts.key }), now: () => Date.now() });
  reporter.start();
  const sink = phoneSink({ report: reporter.report, titles: channel });
  const ready = () => channel.health(READY_WORD, false);
  if ((opts.ready ?? "before") === "before") {
    ready();
    vi.advanceTimersByTime(OVERLAY_TITLE_HOLD_MS); // ready's hold is over: the queue is idle when the scene mounts
  }
  const island = renderIsland<Parameters<typeof SponsorCarousel>[0]>(SponsorCarousel, {
    cards: opts.cards,
    scene: opts.scene,
    sink,
    yielding: false,
    memory: carouselMemoryStore(),
  });
  return {
    titles,
    requests,
    items: () => requests.flatMap((r) => r.body.items ?? []),
    advance: async (ms) => {
      await vi.advanceTimersByTimeAsync(ms);
    },
    ready,
    leave: () => {
      island.unmount();
      channel.stop();
    },
    unmountPage: () => {
      reporter.stop();
      channel.stop();
      island.unmount();
    },
  };
}

/** Call inside a test that has already installed fake timers (`vi.useFakeTimers({ now })`). */
export function phoneRig(opts: RigOptions): PhoneRig {
  const titles: PhoneRig["titles"] = [];
  const requests: Request[] = [];
  const consoleLines: string[] = [];
  let server: OverlayLiveData = opts.initial ?? snap();
  const handlers: ChannelEvents[] = [];
  vi.spyOn(console, "info").mockImplementation((...a: unknown[]) => void consoleLines.push(String(a[0])));
  stubAiringFetch(requests, opts.answer);
  const props: OverlayStageProps = {
    fixtureId: opts.fixtureId ?? "f1",
    initial: opts.initial ?? snap(),
    realtime: false,
    sportKey: opts.sportKey ?? "cricket",
    sides: [
      { id: "home", name: "Kings" },
      { id: "away", name: "Royals" },
    ],
    startLabel: null,
    dict,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    ...(opts.host === "browser" ? {} : { host: opts.host }),
    ...(opts.host === "phone" || opts.host === "browser" ? { overlayKey: opts.key ?? "PHONE-KEY" } : {}),
    liveDeps: {
      // The channel does nothing by itself: it joins, hears and leaves when the test says, so a page can go stale.
      connect: async (_t: OverlayLiveTarget, on: ChannelEvents) => {
        handlers.push(on);
        return () => void handlers.splice(handlers.indexOf(on), 1);
      },
      read: async () => server,
      setTitle: (title: string) => void titles.push({ at: Date.now(), title }),
    },
  };
  const island = renderIsland<OverlayStageProps>(opts.host === "phone" ? PhoneOverlayStage : OverlayStage, props, expandDesigns);
  const each = (f: (on: ChannelEvents) => void) => {
    if (handlers.length === 0) throw new Error("rig: no open channel");
    for (const on of [...handlers]) f(on);
  };
  return {
    titles,
    requests,
    consoleLines,
    island,
    serve: (data) => void (server = data),
    join: async () => {
      each((on) => on.joined());
      await vi.advanceTimersByTimeAsync(0);
    },
    heard: async () => {
      each((on) => on.heard());
      await vi.advanceTimersByTimeAsync(0);
    },
    left: () => each((on) => on.left()),
    changed: async (ms = 0) => {
      each((on) => on.changed());
      await vi.advanceTimersByTimeAsync(ms);
    },
    advance: async (ms) => {
      await vi.advanceTimersByTimeAsync(ms);
    },
    items: () => requests.flatMap((r) => r.body.items ?? []),
  };
}

export const treeOf = (rig: PhoneRig): ReactElement[] => rig.island.tree();
