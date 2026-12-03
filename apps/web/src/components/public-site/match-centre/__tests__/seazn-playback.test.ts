// Seazn-hosted video, Phase 1 Task 15: the player's playback controller (`createPlayback`), the part of `<SeaznPlayer>` that decides
// HOW a signed HLS address reaches the one `<video>`. `apps/web` vitest has no DOM, so the element is a scripted stand-in and
// hls.js is a recording fake (`vi.mock("hls.js")`, reached through the controller's own dynamic import, so the real wiring runs);
// the DOM facts (one element across a refresh, a real swap in a real browser) are the e2e's (public-fixture.spec.ts).
//
// What must hold (the plan's Interfaces, and the lifecycle the owner set 2026-11-21: a token lapses, so the source is swapped):
//   - one Hls instance, one `attachMedia` and ONE `loadSource` per element, ever: a refreshed address is only a new token, swapped
//     into every later request by `xhrSetup`. The real library's `loadSource` of a different address detaches the media and leaves
//     the element paused (hls.ts 551-560, buffer-controller.ts 604-609), and the fake below does the same, so a controller that
//     reloaded on a refresh stops the picture here as it would in a browser;
//   - hls.js is a worker-less instance (`enableWorker: false`) that fetches no media until the viewer presses play;
//   - a browser that plays HLS itself (`canPlayType`) never loads hls.js at all and swaps through `video.src`;
//   - a fatal error, an unsupported browser, or a bundle that will not load reaches `onFatal`, once, and nothing throws.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

interface Rung {
  width: number;
  height: number;
  bitrate: number;
}
type XhrSetup = (xhr: { open: (method: string, url: string, async: boolean) => void }, url: string) => void;
interface FakeHlsInstance {
  config: {
    enableWorker?: boolean;
    autoStartLoad?: boolean;
    capLevelToPlayerSize?: boolean;
    abrEwmaDefaultEstimate?: number;
    abrBandWidthUpFactor?: number;
    maxLiveSyncPlaybackRate?: number;
    liveMaxLatencyDurationCount?: number;
    startPosition: number;
    xhrSetup?: XhrSetup;
  };
  startLevel: number;
  levels: Rung[];
  autoLevelCapping: number;
  /** hls.js's own cap-level-controller moving the cap with the box: recorded nowhere (only the CONTROLLER's writes are in `calls`). */
  boxCap: (n: number) => void;
  calls: string[];
  loadedAt: { src: string; autoStartLoad: boolean | undefined }[];
  handlers: Map<string, (event: string, data: unknown) => void>;
  loadSource: (src: string) => void;
}
const hls = vi.hoisted(() => ({
  instances: [] as FakeHlsInstance[],
  supported: true,
  isSupportedCalls: 0,
  /** hls.js's own cap rule (`CapLevelController.getMaxLevelByMediaSize`), the REAL library's, filled in by the mock factory. */
  capRule: null as unknown as (levels: unknown[], width: number, height: number) => number,
}));
vi.mock("hls.js", async () => {
  hls.capRule = (await vi.importActual<typeof import("hls.js")>("hls.js")).CapLevelController.getMaxLevelByMediaSize as never;
  class FakeHls implements FakeHlsInstance {
    static Events = { ERROR: "hlsError", MANIFEST_PARSED: "hlsManifestParsed", LEVELS_UPDATED: "hlsLevelsUpdated", FRAG_LOADED: "hlsFragLoaded" };
    static isSupported() {
      hls.isSupportedCalls++;
      return hls.supported;
    }
    config: FakeHlsInstance["config"];
    calls: string[] = [];
    loadedAt: FakeHlsInstance["loadedAt"] = [];
    handlers = new Map<string, (event: string, data: unknown) => void>();
    loadedSrc: string | null = null;
    // hls.js: -1 until set (config.startLevel unset); a set is recorded in `calls` so its order against `startLoad` is visible.
    levels: Rung[] = [];
    // hls.js: -1 until its cap-level-controller computes a cap from the box (`boxCap`) or the controller sets one (the setter, recorded).
    private _cap = -1;
    get autoLevelCapping() {
      return this._cap;
    }
    set autoLevelCapping(n: number) {
      this.calls.push(`autoLevelCapping:${n}`);
      this._cap = n;
    }
    boxCap(n: number) {
      this._cap = n;
    }
    private _startLevel = -1;
    get startLevel() {
      return this._startLevel;
    }
    set startLevel(n: number) {
      this.calls.push(`startLevel:${n}`);
      this._startLevel = n;
    }
    constructor(config: Omit<FakeHlsInstance["config"], "startPosition">) {
      this.config = { startPosition: -1, ...config };
      hls.instances.push(this);
    }
    attachMedia(el: unknown) {
      this.calls.push(`attachMedia:${el === currentVideo ? "video" : "other"}`);
    }
    loadSource(src: string) {
      this.calls.push(`loadSource:${src}`);
      this.loadedAt.push({ src, autoStartLoad: this.config.autoStartLoad });
      // hls.ts 551-560: a DIFFERENT address detaches and re-attaches the media; buffer-controller.ts 604-609 removes the element's src
      // and calls load(), which by the HTML load algorithm resets the time and pauses the element. Nothing plays it again.
      if (this.loadedSrc !== null && this.loadedSrc !== src) {
        currentVideo.paused = true;
        currentVideo.currentTime = 0;
      }
      this.loadedSrc = src;
    }
    startLoad(position?: number) {
      this.calls.push(`startLoad:${position ?? ""}`);
    }
    recoverMediaError() {
      this.calls.push("recoverMediaError");
    }
    destroy() {
      this.calls.push("destroy");
    }
    on(event: string, handler: (event: string, data: unknown) => void) {
      this.handlers.set(event, handler);
    }
  }
  return { default: FakeHls };
});

import { createPlayback } from "../seazn-playback";

const HLS_MIME = "application/vnd.apple.mpegurl";
const A = "https://playback.fake.invalid/tokenA/manifest/video.m3u8";
const B = "https://playback.fake.invalid/tokenB/manifest/video.m3u8";
const C = "https://playback.fake.invalid/tokenC/manifest/video.m3u8";
/** What hls.js asks for under the loaded manifest's token: a rendition's playlist and a segment (resolved against the manifest). */
const underToken = (token: string, path: string) => `https://playback.fake.invalid/${token}/${path}`;
/** The element hls.js opens a request on, as far as the hook touches it. */
const xhr = () => {
  const opened: [string, string, boolean][] = [];
  return { opened, open: (method: string, url: string, async: boolean) => void opened.push([method, url, async]) };
};

/** The element, as far as the controller touches it. */
class FakeVideo {
  native = false;
  currentTime = 0;
  duration = Number.NaN;
  /** The element's rendered height in CSS px (0 = not laid out). */
  clientHeight = 0;
  /** The element's rendered width in CSS px (0 = not laid out): what the controller reads, once, when it builds hls.js. */
  clientWidth = 0;
  paused = true;
  ended = false;
  src = "";
  plays = 0;
  listeners = new Map<string, Set<() => void>>();
  canPlayType = vi.fn((mime: string) => (this.native && mime === HLS_MIME ? "maybe" : ""));
  addEventListener = vi.fn((type: string, fn: () => void) => {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  });
  removeEventListener = vi.fn((type: string, fn: () => void) => this.listeners.get(type)?.delete(fn));
  play = vi.fn(async () => {
    this.plays++;
  });
  /** What the controller calls to hand a failed native element over to hls.js. */
  removeAttribute = vi.fn();
  load = vi.fn();
  error: { code: number } | null = null;
  fire(type: string) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn();
  }
  listenerCount() {
    return [...this.listeners.values()].reduce((n, s) => n + s.size, 0);
  }
}
let currentVideo: FakeVideo;
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};
/** The manifest is parsed: the rungs are known (hls.js's MANIFEST_PARSED), and its cap-level-controller has computed a cap for the box. */
function parseManifest(h: FakeHlsInstance, levels: Rung[] = LEVELS, box?: { width: number; height: number; dpr: number }): void {
  h.levels = levels;
  if (box) resizeBox(h, box);
  h.handlers.get("hlsManifestParsed")!("hlsManifestParsed", { levels });
}
/** The box changes size: hls.js re-computes its cap by its own rule (the real `getMaxLevelByMediaSize`) - but only when it was built to
 *  cap to the box (`capLevelToPlayerSize`; hls.js's cap-level-controller does nothing otherwise, however big the box gets: fullscreen). */
function resizeBox(h: FakeHlsInstance, box: { width: number; height: number; dpr: number }): void {
  if (!h.config.capLevelToPlayerSize) return;
  h.boxCap(hls.capRule(h.levels, box.width * box.dpr, box.height * box.dpr));
}
/** A Cloudflare live ladder, 16:9, ascending bandwidth. */
const LEVELS: Rung[] = [240, 360, 480, 720, 1080].map((height, i) => ({ height, width: Math.round((height * 16) / 9 / 2) * 2, bitrate: (i + 1) * 500_000 }));
function make(opts: { native?: boolean } = {}) {
  currentVideo = new FakeVideo();
  currentVideo.native = opts.native ?? false;
  const onFatal = vi.fn();
  const playback = createPlayback(currentVideo as unknown as HTMLVideoElement, { onFatal });
  return { video: currentVideo, onFatal, playback };
}

// The mock factory loads the real library for its cap rule; load it once up front so no test's `flush` waits on that first import.
beforeAll(async () => {
  await import("hls.js");
});
beforeEach(() => {
  hls.instances.length = 0;
  hls.supported = true;
  hls.isSupportedCalls = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("createPlayback: hls.js (a browser that does not play HLS itself)", () => {
  it("EMPTY CASE FIRST: with no source nothing is built, and disposing is safe", async () => {
    const { playback } = make();
    await flush();
    expect(hls.instances, "no source, no hls.js instance").toHaveLength(0);
    expect(() => playback.dispose()).not.toThrow();
  });

  it("the first source builds ONE worker-less instance, attaches the element and loads the manifest, fetching no media yet", async () => {
    const { playback, video } = make();
    playback.setSource(A);
    await flush();
    expect(hls.instances).toHaveLength(1);
    const [h] = hls.instances;
    expect(h!.config.enableWorker, "no web worker").toBe(false);
    expect(h!.config.autoStartLoad, "no media is fetched before the viewer presses play").toBe(false);
    expect(h!.calls).toEqual(["attachMedia:video", `loadSource:${A}`]);
    expect(video.src, "hls.js owns the element's own src (a MediaSource); the controller never writes it").toBe("");
    playback.dispose();
  });

  it("PREMISE: the fake is as strict as the library: loading a DIFFERENT address pauses and rewinds the element, the same one does not", async () => {
    const { playback, video } = make();
    playback.setSource(A);
    await flush();
    const h = hls.instances[0]!;
    video.paused = false;
    video.currentTime = 42.5;
    h.loadSource(A);
    expect(video.paused, "the same address leaves the element alone").toBe(false);
    h.loadSource(B);
    expect(video.paused, "a different address pauses it").toBe(true);
    expect(video.currentTime, "and rewinds it").toBe(0);
    playback.dispose();
  });

  it("a refreshed address is NOT a load: one instance, one attach, ONE loadSource, no destroy, and a playing element keeps playing where it was", async () => {
    const { playback, video } = make();
    playback.setSource(A);
    await flush();
    video.fire("play");
    video.paused = false;
    video.currentTime = 42.5;
    playback.setSource(B);
    await flush();
    expect(hls.instances, "still one instance").toHaveLength(1);
    const h = hls.instances[0]!;
    expect(h.calls.filter((c) => c === "destroy"), "never destroyed by a refresh").toEqual([]);
    expect(h.calls.filter((c) => c.startsWith("attachMedia")), "attached once").toHaveLength(1);
    expect(h.calls.filter((c) => c.startsWith("loadSource")), "the manifest is loaded once, under the first token").toEqual([`loadSource:${A}`]);
    expect(video.paused, "still playing").toBe(false);
    expect(video.currentTime, "at the same place").toBe(42.5);
    playback.dispose();
  });

  it("every request after a refresh goes out under the NEWEST token: manifest, rendition playlist and segment shapes, and each refresh replaces the last", async () => {
    const { playback } = make();
    playback.setSource(A);
    await flush();
    const setup = hls.instances[0]!.config.xhrSetup;
    expect(setup, "premise: the instance is given a request hook").toBeTypeOf("function");
    const shapes = ["manifest/video.m3u8", "manifest/stream_1/video.m3u8?_HLS_msn=12", "video/stream_1/seg_12.ts", "audio/init.mp4#t=0"];
    const open = (token: string, path: string) => {
      const x = xhr();
      setup!(x, underToken(token, path));
      expect(x.opened, `${path}: opened once`).toHaveLength(1);
      return x.opened[0]!;
    };
    let checked = 0;
    for (const path of shapes) {
      // Before any refresh the first token is the token: nothing is rewritten.
      expect(open("tokenA", path), path).toEqual(["GET", underToken("tokenA", path), true]);
      checked++;
    }
    playback.setSource(B);
    for (const path of shapes) {
      expect(open("tokenA", path), `${path} after the first refresh`).toEqual(["GET", underToken("tokenB", path), true]);
      checked++;
    }
    playback.setSource(C);
    for (const path of shapes) {
      // A URL still built from the FIRST token and one built from the second both go out under the third.
      expect(open("tokenA", path), `${path} (first-token URL)`).toEqual(["GET", underToken("tokenC", path), true]);
      expect(open("tokenB", path), `${path} (second-token URL)`).toEqual(["GET", underToken("tokenC", path), true]);
      checked += 2;
    }
    expect(checked, "anti-vacuity: every shape checked at every stage").toBe(shapes.length * 4);
    expect(hls.instances[0]!.calls.filter((c) => c.startsWith("loadSource"))).toEqual([`loadSource:${A}`]);
    playback.dispose();
  });

  it("a request to any other host is passed through untouched, whatever token is held", async () => {
    const { playback } = make();
    playback.setSource(A);
    await flush();
    playback.setSource(B);
    const x = xhr();
    hls.instances[0]!.config.xhrSetup!(x, "https://elsewhere.example/tokenA/manifest/video.m3u8");
    expect(x.opened).toEqual([["GET", "https://elsewhere.example/tokenA/manifest/video.m3u8", true]]);
    playback.dispose();
  });

  it("a refresh before the bundle arrives: one load, of the newest address, and its requests go out under it", async () => {
    const { playback } = make();
    playback.setSource(A);
    playback.setSource(B);
    await flush();
    const h = hls.instances[0]!;
    expect(h.calls.filter((c) => c.startsWith("loadSource"))).toEqual([`loadSource:${B}`]);
    const x = xhr();
    h.config.xhrSetup!(x, underToken("tokenA", "video/seg_1.ts"));
    expect(x.opened[0]![1]).toBe(underToken("tokenB", "video/seg_1.ts"));
    playback.dispose();
  });

  it("an address with no token to read (the signer changed shape) is onFatal at once, with no instance and no load", async () => {
    const { playback, onFatal } = make();
    playback.setSource("https://playback.fake.invalid");
    await flush();
    expect(onFatal).toHaveBeenCalledTimes(1);
    expect(hls.instances, "nothing built for an address that cannot be refreshed").toHaveLength(0);
    playback.dispose();
  });

  it("a refresh to an address with no token to read is onFatal too, and the one load stays the one load", async () => {
    const { playback, onFatal } = make();
    playback.setSource(A);
    await flush();
    expect(onFatal).not.toHaveBeenCalled();
    playback.setSource("not an address");
    await flush();
    expect(onFatal).toHaveBeenCalledTimes(1);
    expect(hls.instances[0]!.calls.filter((c) => c.startsWith("loadSource"))).toEqual([`loadSource:${A}`]);
    playback.dispose();
  });

  it("the same address again (a re-render) loads nothing", async () => {
    const { playback } = make();
    playback.setSource(A);
    await flush();
    playback.setSource(A);
    await flush();
    expect(hls.instances[0]!.calls.filter((c) => c.startsWith("loadSource"))).toEqual([`loadSource:${A}`]);
    playback.dispose();
  });

  it("two addresses before the bundle has loaded: only the newest is loaded, on one instance", async () => {
    const { playback } = make();
    playback.setSource(A);
    playback.setSource(B);
    await flush();
    expect(hls.instances).toHaveLength(1);
    expect(hls.instances[0]!.calls.filter((c) => c.startsWith("loadSource"))).toEqual([`loadSource:${B}`]);
    playback.dispose();
  });

  it("media is fetched from the first play on: startLoad once, and every later load starts by itself", async () => {
    const { playback, video } = make();
    playback.setSource(A);
    await flush();
    const h = hls.instances[0]!;
    parseManifest(h);
    expect(h.calls.some((c) => c.startsWith("startLoad")), "premise: nothing fetched before play, even with the manifest parsed").toBe(false);
    video.fire("play");
    expect(h.calls.filter((c) => c.startsWith("startLoad")), "the first play starts the fetch").toHaveLength(1);
    expect(h.config.autoStartLoad).toBe(true);
    video.fire("play");
    expect(h.calls.filter((c) => c.startsWith("startLoad")), "a second play (resume after a pause) is not a second start").toHaveLength(1);
    playback.setSource(B);
    await flush();
    expect(h.calls.filter((c) => c.startsWith("startLoad")), "a refresh after play starts nothing either").toHaveLength(1);
    expect(h.loadedAt, "and loads nothing: the one load was the first").toHaveLength(1);
    playback.dispose();
  });

  it("a play pressed before the bundle arrived still starts the fetch, once the manifest has parsed", async () => {
    const { playback, video } = make();
    playback.setSource(A);
    video.fire("play");
    await flush();
    const h = hls.instances[0]!;
    expect(h.calls, "built, attached and loading the manifest; no media before the rungs are known").toEqual(["attachMedia:video", `loadSource:${A}`]);
    parseManifest(h);
    expect(h.calls.filter((c) => c.startsWith("startLoad")), "the parse starts the fetch, once").toHaveLength(1);
    expect(h.config.autoStartLoad).toBe(true);
    playback.dispose();
  });

  it("a FATAL hls.js error reaches onFatal; a non-fatal one does not", async () => {
    const { playback, onFatal } = make();
    playback.setSource(A);
    await flush();
    const raise = hls.instances[0]!.handlers.get("hlsError");
    expect(raise, "premise: the controller listens for hls.js errors").toBeTypeOf("function");
    raise!("hlsError", { fatal: false });
    expect(onFatal).not.toHaveBeenCalled();
    raise!("hlsError", { fatal: true });
    expect(onFatal).toHaveBeenCalledTimes(1);
    playback.dispose();
  });

  describe("a fatal error is tried again in place before the player gives up", () => {
    const net = (code?: number) => ({ fatal: true, type: "networkError", details: "fragLoadError", response: code === undefined ? undefined : { code } });
    const setup = async () => {
      const { playback, onFatal } = make();
      playback.setSource(A);
      await flush();
      const h = hls.instances[0]!;
      return { playback, onFatal, h, raise: h.handlers.get("hlsError")!, frag: h.handlers.get("hlsFragLoaded")! };
    };
    const recovered = (h: FakeHlsInstance) => h.calls.filter((c) => c === "startLoad:-1" || c === "recoverMediaError");

    it("network error: startLoad at the live edge, twice; the third in a row is fatal", async () => {
      const { playback, onFatal, h, raise } = await setup();
      raise("hlsError", net(404));
      raise("hlsError", net());
      expect(h.calls.filter((c) => c === "startLoad:-1")).toHaveLength(2);
      expect(onFatal).not.toHaveBeenCalled();
      raise("hlsError", net(404));
      expect(onFatal).toHaveBeenCalledTimes(1);
      playback.dispose();
    });

    it("media error: recoverMediaError, twice; then fatal", async () => {
      const { playback, onFatal, h, raise } = await setup();
      raise("hlsError", { fatal: true, type: "mediaError", details: "bufferStalledError" });
      raise("hlsError", { fatal: true, type: "mediaError", details: "bufferStalledError" });
      expect(h.calls.filter((c) => c === "recoverMediaError")).toHaveLength(2);
      expect(onFatal).not.toHaveBeenCalled();
      raise("hlsError", { fatal: true, type: "mediaError" });
      expect(onFatal).toHaveBeenCalledTimes(1);
      playback.dispose();
    });

    it("a refused token (401/403) and an unknown type are fatal at once, with nothing retried", async () => {
      const { playback, onFatal, h, raise } = await setup();
      raise("hlsError", net(403));
      raise("hlsError", net(401));
      raise("hlsError", { fatal: true, type: "otherError" });
      expect(onFatal).toHaveBeenCalledTimes(3);
      expect(recovered(h)).toEqual([]);
      playback.dispose();
    });

    it("a MANIFEST failure is fatal at once, whatever its status: startLoad has nothing to resume before the first playlist, so a retry would sit black and silent", async () => {
      const kinds = ["manifestLoadError", "manifestLoadTimeOut", "manifestParsingError"];
      expect(kinds.length, "anti-vacuity").toBeGreaterThan(0);
      for (const details of kinds) {
        for (const code of [undefined, 503, 404]) {
          hls.instances.length = 0;
          const { playback, onFatal, h, raise } = await setup();
          raise("hlsError", { fatal: true, type: "networkError", details, response: code === undefined ? undefined : { code } });
          expect(onFatal, `${details} ${code ?? "no status"}`).toHaveBeenCalledTimes(1);
          expect(recovered(h), `${details} ${code ?? "no status"}: nothing retried`).toEqual([]);
          playback.dispose();
        }
      }
      // The pair: the same 503 on a FRAGMENT is still retried in place.
      hls.instances.length = 0;
      const { playback, onFatal, h, raise } = await setup();
      raise("hlsError", net(503));
      expect(recovered(h)).toEqual(["startLoad:-1"]);
      expect(onFatal).not.toHaveBeenCalled();
      playback.dispose();
    });

    it("a fragment that loads refills the tries", async () => {
      const { playback, onFatal, h, raise, frag } = await setup();
      for (let i = 0; i < 3; i++) {
        raise("hlsError", net(404));
        raise("hlsError", net(404));
        frag("hlsFragLoaded", {});
      }
      expect(recovered(h)).toHaveLength(6);
      expect(onFatal).not.toHaveBeenCalled();
      playback.dispose();
    });

    it("live catch-up is configured on both box paths", async () => {
      for (const width of [320, 1280]) {
        hls.instances.length = 0;
        const { playback, video } = make();
        video.clientWidth = width;
        playback.setSource(A);
        await flush();
        const c = hls.instances[0]!.config;
        expect(c.maxLiveSyncPlaybackRate).toBe(1.1);
        expect(c.liveMaxLatencyDurationCount).toBe(8);
        playback.dispose();
      }
    });
  });

  describe("a native element that errors is handed to hls.js once (Sentry SEAZN-CLUB-STG-19: Chrome 158, MediaError 4)", () => {
    it("native error -> hls.js loads the same address, onFatal is NOT called; the viewer's earlier play press resumes it", async () => {
      const { playback, video, onFatal } = make({ native: true });
      playback.setSource(A);
      await flush();
      expect(hls.instances, "premise: a native element builds no hls.js").toHaveLength(0);
      video.fire("play");
      video.error = { code: 4 };
      video.fire("error");
      await flush();
      expect(onFatal).not.toHaveBeenCalled();
      expect(hls.instances).toHaveLength(1);
      expect(hls.instances[0]!.calls).toContain(`loadSource:${A}`);
      expect(video.removeAttribute).toHaveBeenCalledWith("src");
      expect(video.plays, "the press the viewer made is honoured").toBe(1);
      playback.dispose();
    });

    it("no play press: hls.js fetches no media until the viewer presses play", async () => {
      const { playback, video, onFatal } = make({ native: true });
      playback.setSource(A);
      video.error = { code: 4 };
      video.fire("error");
      await flush();
      expect(onFatal).not.toHaveBeenCalled();
      const h = hls.instances[0]!;
      parseManifest(h);
      expect(h.calls.filter((c) => c.startsWith("startLoad"))).toEqual([]);
      expect(video.plays).toBe(0);
      video.fire("play");
      expect(h.calls.filter((c) => c.startsWith("startLoad"))).toHaveLength(1);
      playback.dispose();
    });

    it("hls.js that cannot run either, or a fatal hls.js error after the hand-over, is onFatal", async () => {
      hls.supported = false;
      const a = make({ native: true });
      a.playback.setSource(A);
      a.video.fire("error");
      await flush();
      expect(a.onFatal).toHaveBeenCalledTimes(1);
      a.playback.dispose();
      hls.supported = true;
      const b = make({ native: true });
      b.playback.setSource(A);
      b.video.fire("error");
      await flush();
      expect(b.onFatal).not.toHaveBeenCalled();
      hls.instances[0]!.handlers.get("hlsError")!("hlsError", { fatal: true, type: "otherError" });
      expect(b.onFatal).toHaveBeenCalledTimes(1);
      b.playback.dispose();
    });

    it("no source yet: a native error is onFatal as before (nothing to hand over)", async () => {
      const { playback, video, onFatal } = make({ native: true });
      video.fire("error");
      expect(onFatal).toHaveBeenCalledTimes(1);
      expect(hls.instances).toHaveLength(0);
      playback.dispose();
    });
  });

  it("a browser hls.js cannot run in: onFatal, and no instance", async () => {
    hls.supported = false;
    const { playback, onFatal } = make();
    playback.setSource(A);
    await flush();
    expect(onFatal).toHaveBeenCalledTimes(1);
    expect(hls.instances).toHaveLength(0);
    playback.dispose();
  });

  it("dispose destroys the instance once and removes every listener; a later source does nothing", async () => {
    const { playback, video } = make();
    playback.setSource(A);
    await flush();
    expect(video.listenerCount(), "premise: the controller listens on the element").toBeGreaterThan(0);
    playback.dispose();
    expect(hls.instances[0]!.calls.filter((c) => c === "destroy")).toHaveLength(1);
    expect(video.listenerCount(), "no listener left on the element").toBe(0);
    playback.setSource(B);
    await flush();
    expect(hls.instances[0]!.calls.filter((c) => c.startsWith("loadSource"))).toEqual([`loadSource:${A}`]);
    playback.dispose();
    expect(hls.instances[0]!.calls.filter((c) => c === "destroy"), "disposing twice destroys once").toHaveLength(1);
  });

  it("dispose before the bundle arrived builds nothing", async () => {
    const { playback } = make();
    playback.setSource(A);
    playback.dispose();
    await flush();
    expect(hls.instances).toHaveLength(0);
  });
});

// Task 42: the player is told its own size. hls.js's cap-level-controller owns the rule (the first rung whose width OR height reaches
// max(box w, h) x dpr), so the fake computes its cap with the REAL library's `getMaxLevelByMediaSize` (hls.capRule) and the expectation
// is that rule's answer for the box, never this controller's own arithmetic.
describe("createPlayback: the rung the player starts on (hls.js)", () => {
  const startLevels = (h: FakeHlsInstance) => h.calls.filter((c) => c.startsWith("startLevel:"));

  it("EMPTY CASE FIRST: before play nothing is chosen, and with no cap computed yet (-1) hls.js keeps the choice", async () => {
    const { playback, video } = make();
    playback.setSource(A);
    await flush();
    const h = hls.instances[0]!;
    parseManifest(h);
    expect(startLevels(h), "a parse alone chooses nothing").toEqual([]);
    expect(h.autoLevelCapping, "premise: no cap was computed").toBe(-1);
    video.fire("play");
    expect(startLevels(h), "a first play with no cap writes no start level").toEqual([]);
    expect(h.startLevel).toBe(-1);
    expect(h.calls.filter((c) => c.startsWith("startLoad")), "and the fetch still starts").toHaveLength(1);
    playback.dispose();
  });

  it("the instance is built with its rung capped to the player's box", async () => {
    const { playback } = make();
    playback.setSource(A);
    await flush();
    expect(hls.instances[0]!.config.capLevelToPlayerSize).toBe(true);
    playback.dispose();
  });

  it("the first load starts ON hls.js's cap for the box, for every box x pixel ratio, set BEFORE the fetch", async () => {
    let checked = 0;
    const seen = new Set<number>();
    for (const [w, h, dpr] of [[288, 200, 1], [288, 200, 3], [704, 396, 1], [704, 396, 2], [800, 450, 3]] as const) {
      hls.instances.length = 0;
      const { playback, video } = make();
      playback.setSource(A);
      await flush();
      const inst = hls.instances[0]!;
      parseManifest(inst, LEVELS, { width: w, height: h, dpr });
      video.fire("play");
      const expected = hls.capRule(LEVELS, w * dpr, h * dpr);
      expect(inst.startLevel, `box ${w}x${h} at dpr ${dpr}`).toBe(expected);
      expect(inst.calls.filter((c) => c.startsWith("startLevel:") || c.startsWith("startLoad:")), "the rung is chosen, then loading starts").toEqual([`startLevel:${expected}`, "startLoad:"]);
      seen.add(inst.startLevel);
      checked++;
      playback.dispose();
    }
    expect(checked).toBe(5);
    expect(seen.size, "the start rung moves with the box (a constant 0 cannot pass)").toBeGreaterThan(2);
  });

  it("the box is read at the FIRST PLAY, not at the parse: a box that grew in between starts on the new cap", async () => {
    const { playback, video } = make();
    playback.setSource(A);
    await flush();
    const h = hls.instances[0]!;
    parseManifest(h, LEVELS, { width: 288, height: 200, dpr: 1 });
    const atParse = h.autoLevelCapping;
    resizeBox(h, { width: 1200, height: 675, dpr: 2 });
    expect(h.autoLevelCapping, "premise: the cap moved after the parse").toBeGreaterThan(atParse);
    video.fire("play");
    expect(h.startLevel).toBe(h.autoLevelCapping);
    expect(h.startLevel).toBeGreaterThan(atParse);
    playback.dispose();
  });

  it("the T15 seam survives a level switch: after the rung is chosen and a rendition playlist is asked for, a refresh still swaps the token of every later request, and nothing is reloaded", async () => {
    const { playback, video } = make();
    playback.setSource(A);
    await flush();
    const h = hls.instances[0]!;
    parseManifest(h, LEVELS, { width: 704, height: 396, dpr: 1 });
    video.fire("play");
    const setup = h.config.xhrSetup!;
    const open = (token: string, path: string) => {
      const x = xhr();
      setup(x, underToken(token, path));
      return x.opened[0]![1];
    };
    // A rendition on the start rung, then the ABR's switch to another: both before and after a refresh, under the newest token.
    expect(open("tokenA", "manifest/stream_4/video.m3u8")).toBe(underToken("tokenA", "manifest/stream_4/video.m3u8"));
    playback.setSource(B);
    let checked = 0;
    for (const path of ["manifest/stream_4/video.m3u8", "manifest/stream_5/video.m3u8", "video/stream_5/seg_1.ts"]) {
      expect(open("tokenA", path), path).toBe(underToken("tokenB", path));
      checked++;
    }
    expect(checked).toBe(3);
    expect(h.calls.filter((c) => c.startsWith("loadSource:")), "the one load").toEqual([`loadSource:${A}`]);
    expect(hls.instances, "one instance").toHaveLength(1);
    playback.dispose();
  });
});

// 2026-12-01: a box of 480 CSS px or more is a desktop's. It is NOT capped to the box; it is capped at the highest rung of 720 lines or
// under (seazn-player-config.ts `desktopCapLevel`), set as `hls.autoLevelCapping` once the manifest has parsed, and the first load starts
// on it. The ladders below are built here, so every expectation is read off the heights, never off the code under test.
describe("createPlayback: the rung a desktop-sized box starts on and is capped at (hls.js)", () => {
  /** A 16:9 ladder of the given heights, in hls.js's order (ascending bandwidth). */
  const ladder = (heights: number[]): Rung[] => heights.map((height, i) => ({ height, width: Math.round((height * 16) / 9 / 2) * 2, bitrate: (i + 1) * 700_000 }));
  const FOUR = ladder([360, 480, 720, 1080]);
  const capWrites = (h: FakeHlsInstance) => h.calls.filter((c) => c.startsWith("autoLevelCapping:"));
  /** An element `width` CSS px wide, a source, the bundle loaded, the manifest parsed, and (by default) the first play pressed. */
  async function begin(width: number, levels: Rung[], opts: { play?: boolean; box?: { width: number; height: number; dpr: number } } = {}) {
    const made = make();
    made.video.clientWidth = width;
    made.playback.setSource(A);
    await flush();
    const h = hls.instances[0]!;
    parseManifest(h, levels, opts.box);
    if (opts.play ?? true) made.video.fire("play");
    return { ...made, h };
  }

  it("EMPTY CASE FIRST: a desktop box whose manifest has no rungs writes no cap and no start level, and the fetch still starts", async () => {
    const { playback, h } = await begin(900, []);
    expect(capWrites(h), "no rung to cap at").toEqual([]);
    expect(h.calls.filter((c) => c.startsWith("startLevel:")), "no rung to start on").toEqual([]);
    expect(h.autoLevelCapping).toBe(-1);
    expect(h.calls.filter((c) => c.startsWith("startLoad")), "the choice is left to hls.js, and the fetch starts").toHaveLength(1);
    playback.dispose();
  });

  it("a 900 px box on a 360/480/720/1080 manifest: NOT capped to the box, capped at the 720 rung once the manifest parses, and the first load starts on it", async () => {
    const want = FOUR.findIndex((r) => r.height === 720);
    expect(want, "premise: the ladder has a 720 rung, and it is not the top one").toBeGreaterThan(-1);
    expect(want).toBeLessThan(FOUR.length - 1);
    const { playback, h } = await begin(900, FOUR, { play: false, box: { width: 900, height: 506, dpr: 1 } });
    expect(h.config.capLevelToPlayerSize, "not capped to the box").toBe(false);
    expect(h.autoLevelCapping, "capped at the 720 rung as soon as the manifest has parsed, before any play").toBe(want);
    expect(FOUR[h.autoLevelCapping]!.height).toBe(720);
    expect(h.calls.some((c) => c.startsWith("startLevel:") || c.startsWith("startLoad")), "premise: nothing chosen or fetched before the first play").toBe(false);
    currentVideo.fire("play");
    expect(h.startLevel, "the first load starts on the cap").toBe(want);
    expect(FOUR[h.startLevel]!.height).toBe(720);
    expect(h.calls, "built and loaded, then the cap, then the start rung, then the fetch").toEqual([
      "attachMedia:video",
      `loadSource:${A}`,
      `autoLevelCapping:${want}`,
      `startLevel:${want}`,
      "startLoad:",
    ]);
    expect(h.loadedAt, "still the one load").toHaveLength(1);
    playback.dispose();
  });

  it("every ladder shape starts and caps on the rung the rule names: the tallest at or under 720, else the lowest", async () => {
    const cases: { heights: number[]; height: number }[] = [
      { heights: [360, 480, 720, 1080], height: 720 },
      { heights: [240, 360, 480, 720, 1080], height: 720 },
      { heights: [360, 480, 1080], height: 480 },
      { heights: [240, 360, 480], height: 480 },
      { heights: [1080], height: 1080 },
      { heights: [1080, 1440], height: 1080 },
    ];
    let checked = 0;
    const started = new Set<number>();
    for (const c of cases) {
      hls.instances.length = 0;
      const levels = ladder(c.heights);
      const { playback, h } = await begin(900, levels);
      expect(levels[h.startLevel]?.height, `started on the ${c.height}p rung of ${c.heights.join("/")}`).toBe(c.height);
      expect(h.autoLevelCapping, `capped on the rung it started on (${c.heights.join("/")})`).toBe(h.startLevel);
      started.add(c.height);
      checked++;
      playback.dispose();
    }
    expect(checked, "ladders checked").toBe(cases.length);
    expect(started.size, "the start moves with the ladder").toBeGreaterThan(2);
  });

  it("NEVER above 720 on a desktop: the box growing (fullscreen) moves nothing, the cap and the start stay on the 720 rung", async () => {
    const want = FOUR.findIndex((r) => r.height === 720);
    const { playback, h } = await begin(900, FOUR);
    expect(h.startLevel).toBe(want);
    // Fullscreen on a dense screen: the box a capLevelToPlayerSize instance would follow to the 1080 rung.
    const dense = { width: 1920, height: 1080, dpr: 2 };
    expect(hls.capRule(FOUR, dense.width * dense.dpr, dense.height * dense.dpr), "premise: the box rule alone WOULD reach 1080").toBe(FOUR.length - 1);
    resizeBox(h, dense);
    expect(h.autoLevelCapping, "the cap did not follow the box").toBe(want);
    expect(FOUR[h.autoLevelCapping]!.height).toBeLessThanOrEqual(720);
    expect(capWrites(h), "and the controller wrote the cap once").toEqual([`autoLevelCapping:${want}`]);
    playback.dispose();
  });

  it("a 360 px phone keeps the cap-to-box rule: capLevelToPlayerSize on, the start is hls.js's own cap for the box, and the controller writes no cap of its own", async () => {
    let checked = 0;
    const seen = new Set<number>();
    for (const dpr of [1, 2, 3]) {
      hls.instances.length = 0;
      const box = { width: 360, height: 203, dpr };
      const { playback, h } = await begin(360, FOUR, { box });
      const expected = hls.capRule(FOUR, box.width * box.dpr, box.height * box.dpr);
      expect(h.config.capLevelToPlayerSize, `dpr ${dpr}`).toBe(true);
      expect(h.startLevel, `a 360 px box at dpr ${dpr}`).toBe(expected);
      expect(capWrites(h), "the cap is hls.js's own, not the desktop rule's").toEqual([]);
      expect(FOUR[h.startLevel]!.height, "a phone never pulls 1080p into its box").toBeLessThan(1080);
      seen.add(h.startLevel);
      checked++;
      playback.dispose();
    }
    expect(checked, "pixel ratios checked").toBe(3);
    expect(seen.size, "the start follows the box").toBeGreaterThan(1);
    // The differential: at dpr 1 the box rule picks a rung the desktop rule would not.
    expect(hls.capRule(FOUR, 360, 203), "premise: the phone rule at dpr 1 is below the desktop's 720 rung").toBeLessThan(FOUR.findIndex((r) => r.height === 720));
  });

  it("480 css px is the line: narrower (every portrait phone, 430 and under) keeps the box cap, 480 and up (a 600 px card, a tablet) takes the desktop rule; a box not laid out (0) is not a desktop's", async () => {
    const box = { width: 288, height: 200, dpr: 1 };
    const want720 = FOUR.findIndex((r) => r.height === 720);
    const phone = hls.capRule(FOUR, box.width * box.dpr, box.height * box.dpr);
    expect(phone, "premise: the two rules disagree for this box").not.toBe(want720);
    const widths = [[0, false], [320, false], [360, false], [375, false], [390, false], [430, false], [479, false], [480, true], [481, true], [600, true], [639, true], [640, true], [768, true], [900, true], [1280, true]] as const;
    let checked = 0;
    for (const [width, desktop] of widths) {
      hls.instances.length = 0;
      const { playback, h } = await begin(width, FOUR, { box });
      expect(h.config.capLevelToPlayerSize, `${width}px: capped to the box`).toBe(!desktop);
      expect(h.startLevel, `${width}px: start rung`).toBe(desktop ? want720 : phone);
      expect(capWrites(h).length, `${width}px: the controller's own cap writes`).toBe(desktop ? 1 : 0);
      checked++;
      playback.dispose();
    }
    expect(checked, "widths checked").toBe(widths.length);
    expect(widths.filter(([, d]) => d).length, "both sides of the line are exercised").toBeGreaterThan(0);
    expect(widths.filter(([, d]) => !d).length, "both sides of the line are exercised").toBeGreaterThan(0);
  });

  it("the instance is built with the raised ABR numbers on a box of either size, under hls.js's own config names", async () => {
    let checked = 0;
    for (const width of [360, 900]) {
      hls.instances.length = 0;
      const { playback, h } = await begin(width, FOUR, { play: false });
      expect(h.config.abrEwmaDefaultEstimate, `${width}px: bits/s`).toBe(2_500_000);
      expect(h.config.abrBandWidthUpFactor, `${width}px`).toBe(0.9);
      checked++;
      playback.dispose();
    }
    expect(checked).toBe(2);
  });

  it("the box is measured ONCE, when the instance is built: a box that shrinks afterwards neither rebuilds it nor moves its cap", async () => {
    const want = FOUR.findIndex((r) => r.height === 720);
    const made = make();
    made.video.clientWidth = 900;
    made.playback.setSource(A);
    await flush();
    const h = hls.instances[0]!;
    made.video.clientWidth = 300;
    parseManifest(h, FOUR);
    made.video.fire("play");
    expect(hls.instances, "one instance").toHaveLength(1);
    expect(h.config.capLevelToPlayerSize).toBe(false);
    expect(h.startLevel).toBe(want);
    made.playback.dispose();
  });

  it("PLAY BEFORE PARSE on a desktop box: the viewer pressed play first, so the parse itself sets the cap, THEN starts on it, THEN fetches", async () => {
    const want = FOUR.findIndex((r) => r.height === 720);
    const made = make();
    made.video.clientWidth = 900;
    made.playback.setSource(A);
    made.video.fire("play");
    await flush();
    const h = hls.instances[0]!;
    expect(h.calls, "premise: built, attached and loading the manifest; no cap, no start rung, no media yet").toEqual(["attachMedia:video", `loadSource:${A}`]);
    parseManifest(h, FOUR);
    expect(h.calls, "the cap first, then the start rung it names, then the fetch").toEqual([
      "attachMedia:video",
      `loadSource:${A}`,
      `autoLevelCapping:${want}`,
      `startLevel:${want}`,
      "startLoad:",
    ]);
    expect(FOUR[h.startLevel]!.height).toBe(720);
    made.playback.dispose();
  });

  // hls.js can drop a rung after the parse (`removeLevel`, from its error handling) and re-indexes the rest, so a cap held as an index
  // can come to point at a different rung: with the 360 rung gone, index 2 of 360/480/720/1080 names the 1080 rung. It announces the new
  // table as LEVELS_UPDATED, and a desktop's cap is worked out again from it (a write of the same value is a no-op in hls.js).
  it("a rung removed after the parse (LEVELS_UPDATED) re-clamps a desktop cap onto the tallest rung of 720 lines or under, for each rung removed, and the first load starts on the new cap", async () => {
    let checked = 0;
    const moved = new Set<number>();
    // [removed rung's height, the height the cap must be on afterwards]: read off the ladder by hand (the owner's 720 ceiling)
    for (const [removed, capHeight] of [[360, 720], [480, 720], [720, 480], [1080, 720]] as const) {
      hls.instances.length = 0;
      const { playback, video, h } = await begin(900, FOUR, { play: false });
      expect(FOUR[h.autoLevelCapping]!.height, "premise: capped on the 720 rung at the parse").toBe(720);
      const left = FOUR.filter((r) => r.height !== removed);
      h.levels = left; // hls.js's removeLevel re-indexes its table, then announces it
      h.handlers.get("hlsLevelsUpdated")!("hlsLevelsUpdated", { levels: left });
      expect(left[h.autoLevelCapping]?.height, `rung ${removed} removed: the cap names the ${capHeight}p rung of what is left`).toBe(capHeight);
      expect(left[h.autoLevelCapping]!.height).toBeLessThanOrEqual(720);
      video.fire("play");
      expect(h.startLevel, `rung ${removed} removed: the first load starts on the re-clamped cap`).toBe(h.autoLevelCapping);
      moved.add(h.autoLevelCapping);
      checked++;
      playback.dispose();
    }
    expect(checked, "rungs removed").toBe(4);
    expect(moved.size, "the cap follows the table (removing the 360 rung moves it, removing the 1080 rung does not)").toBeGreaterThan(1);
  });

  it("LEVELS_UPDATED where the cap does not move writes the same cap again (a no-op in hls.js); a phone box registers no such handler and writes no cap", async () => {
    const want = FOUR.findIndex((r) => r.height === 720);
    const desktop = await begin(900, FOUR, { play: false });
    const above = FOUR.filter((r) => r.height !== 1080);
    desktop.h.levels = above;
    desktop.h.handlers.get("hlsLevelsUpdated")!("hlsLevelsUpdated", { levels: above });
    expect(desktop.h.autoLevelCapping, "the 1080 rung went: the 720 rung is still index 2").toBe(want);
    desktop.playback.dispose();
    hls.instances.length = 0;
    const phone = await begin(360, FOUR, { play: false, box: { width: 360, height: 203, dpr: 1 } });
    expect(phone.h.handlers.has("hlsLevelsUpdated"), "no cap of ours to keep, so nothing listens").toBe(false);
    expect(capWrites(phone.h)).toEqual([]);
    phone.playback.dispose();
  });

  it("a browser that plays HLS itself is untouched at a desktop width: video.src, no hls.js, no cap", async () => {
    const { playback, video } = make({ native: true });
    video.clientWidth = 900;
    playback.setSource(A);
    await flush();
    expect(video.src).toBe(A);
    expect(hls.instances, "hls.js was not used").toHaveLength(0);
    expect(hls.isSupportedCalls).toBe(0);
    playback.dispose();
  });
});

describe("createPlayback: a browser that plays HLS itself", () => {
  it("never loads hls.js: the address goes to video.src, and a swap re-points it", async () => {
    const { playback, video } = make({ native: true });
    playback.setSource(A);
    await flush();
    expect(video.src).toBe(A);
    expect(hls.instances, "hls.js was not used").toHaveLength(0);
    expect(hls.isSupportedCalls).toBe(0);
    playback.setSource(B);
    await flush();
    expect(video.src).toBe(B);
    expect(video.canPlayType).toHaveBeenCalledWith(HLS_MIME);
    playback.dispose();
  });

  it("the same address again (the island re-rendered with an answer holding it) does not touch a PLAYING element: no write, no listener", async () => {
    const { playback, video } = make({ native: true });
    const writes: string[] = [];
    let current = "";
    Object.defineProperty(video, "src", { get: () => current, set: (v: string) => { current = v; writes.push(v); } });
    playback.setSource(A);
    video.currentTime = 30;
    video.paused = false;
    const listenersBefore = video.listenerCount();
    playback.setSource(A);
    playback.setSource(A);
    expect(writes, "one write: re-pointing a playing element at its own address restarts it").toEqual([A]);
    expect(video.listenerCount(), "and no resume listener is left behind").toBe(listenersBefore);
    expect(video.currentTime).toBe(30);
    playback.dispose();
  });

  it("a swap while playing resumes at the current time and keeps playing", async () => {
    const { playback, video } = make({ native: true });
    playback.setSource(A);
    video.currentTime = 30;
    video.paused = false;
    playback.setSource(B);
    expect(video.listeners.get("loadedmetadata")?.size, "waits for the new manifest before seeking").toBe(1);
    video.currentTime = 0; // the element restarts at the new source
    video.fire("loadedmetadata");
    expect(video.currentTime).toBe(30);
    expect(video.plays).toBe(1);
    expect(video.listeners.get("loadedmetadata")?.size, "the resume listener is one-shot").toBe(0);
    playback.dispose();
  });

  it("a swap of a LIVE source (duration Infinity) keeps playing at the live edge: the old time is not a place in the new load, so nothing seeks", async () => {
    const { playback, video } = make({ native: true });
    playback.setSource(A);
    video.duration = Infinity;
    video.currentTime = 3300; // 55 minutes into the old live timeline
    video.paused = false;
    playback.setSource(B);
    video.currentTime = 0; // the element restarts at the new source
    video.fire("loadedmetadata");
    expect(video.currentTime, "no seek: the new load's own live edge").toBe(0);
    expect(video.plays, "but it keeps playing").toBe(1);
    // The positive pair: a finite recording at the same time DOES go back to it.
    const vod = make({ native: true });
    vod.playback.setSource(A);
    vod.video.duration = 5400;
    vod.video.currentTime = 3300;
    vod.video.paused = false;
    vod.playback.setSource(B);
    vod.video.currentTime = 0;
    vod.video.fire("loadedmetadata");
    expect(vod.video.currentTime, "a recording resumes at the viewer's place").toBe(3300);
    playback.dispose();
    vod.playback.dispose();
  });

  it("a swap while paused (or before anything played) resumes nowhere and starts nothing", async () => {
    const { playback, video } = make({ native: true });
    playback.setSource(A);
    video.currentTime = 0;
    video.paused = true;
    playback.setSource(B);
    video.fire("loadedmetadata");
    expect(video.currentTime).toBe(0);
    expect(video.plays).toBe(0);
    video.currentTime = 20;
    playback.setSource(A);
    video.currentTime = 0;
    video.fire("loadedmetadata");
    expect(video.currentTime, "paused at 20 s: back to 20 s").toBe(20);
    expect(video.plays, "but not started").toBe(0);
    playback.dispose();
  });

  it("an element error is handed to hls.js (not onFatal); dispose, before or after the hand-over, removes every listener", async () => {
    const before = make({ native: true });
    before.playback.setSource(A);
    expect(before.video.listenerCount(), "premise: the native element is listened to").toBeGreaterThan(0);
    before.playback.dispose();
    expect(before.video.listenerCount()).toBe(0);
    const { playback, video, onFatal } = make({ native: true });
    playback.setSource(A);
    video.fire("error");
    await flush();
    expect(onFatal).not.toHaveBeenCalled();
    expect(hls.instances).toHaveLength(1);
    playback.dispose();
    expect(video.listenerCount()).toBe(0);
  });
});

describe("createPlayback: the hls.js bundle will not load", () => {
  it("onFatal once, nothing throws, and a later source does not retry a bundle that failed", async () => {
    vi.resetModules();
    vi.doMock("hls.js", () => {
      throw new Error("chunk failed to load");
    });
    const { createPlayback: freshPlayback } = await import("../seazn-playback");
    const video = new FakeVideo();
    const onFatal = vi.fn();
    const playback = freshPlayback(video as unknown as HTMLVideoElement, { onFatal });
    playback.setSource(A);
    await flush();
    expect(onFatal).toHaveBeenCalledTimes(1);
    playback.setSource(B);
    await flush();
    expect(onFatal, "the failed bundle is not retried by a later address: no second report").toHaveBeenCalledTimes(1);
    expect(() => playback.dispose()).not.toThrow();
    vi.doUnmock("hls.js");
  });
});
