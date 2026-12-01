// Seazn-hosted video, Task 42: the start rung is hls.js's own cap (seazn-player-config.ts). The cap rule is hls.js's, so the oracle is
// hls.js's: the REAL `CapLevelController.getMaxLevelByMediaSize` (exported by the library, no DOM needed) is run on a rung table for each
// box the match page really has x each pixel ratio, and the start rung taken from that cap must be the rung it names. The sweep reports
// how many cells it checked: zero is a failure.
import { describe, expect, it } from "vitest";
import Hls, { CapLevelController, Events, M3U8Parser } from "hls.js";
import {
  DESKTOP_BOX_MIN_WIDTH_PX,
  SEAZN_HLS_DESKTOP_PLAYER_CONFIG,
  SEAZN_HLS_PLAYER_CONFIG,
  desktopCapLevel,
  isDesktopBox,
  startLevelFromCap,
} from "../seazn-player-config";

/** A Cloudflare live ladder in hls.js's order (ascending bandwidth; seazn-hosted-probes.md C4), 16:9 rungs. */
const LADDER = [240, 360, 480, 720, 1080].map((height, i) => ({ height, width: Math.round((height * 16) / 9 / 2) * 2, bitrate: (i + 1) * 500_000 }));
/** The player frame is 16:9 with a 200 px floor (SEAZN_PLAYER_FRAME); representative card widths at 320, 768 and 1280 viewports. */
const BOXES = [288, 704, 800].map((width) => ({ width, height: Math.max(200, Math.round((width * 9) / 16)) }));
const RATIOS = [1, 2, 3];

describe("startLevelFromCap", () => {
  it("EMPTY CASE FIRST: no cap yet (-1), no rungs, a cap that is no rung -> -1, never rung 0", () => {
    expect(startLevelFromCap(-1, 5)).toBe(-1);
    expect(startLevelFromCap(0, 0)).toBe(-1);
    expect(startLevelFromCap(5, 5)).toBe(-1);
    expect(startLevelFromCap(Number.POSITIVE_INFINITY, 5)).toBe(-1);
    expect(startLevelFromCap(Number.NaN, 5)).toBe(-1);
    expect(startLevelFromCap(1.5, 5)).toBe(-1);
  });

  it("every box x pixel ratio starts on the rung hls.js's own cap names for it (the real library's rule); the sweep is not vacuous", () => {
    let checked = 0;
    const picked = new Set<number>();
    for (const box of BOXES) {
      for (const dpr of RATIOS) {
        const cap = CapLevelController.getMaxLevelByMediaSize(LADDER as never, box.width * dpr, box.height * dpr);
        const start = startLevelFromCap(cap, LADDER.length);
        expect(start, `${box.width}x${box.height} at dpr ${dpr}`).toBe(cap);
        expect(start).toBeGreaterThanOrEqual(0);
        picked.add(start);
        checked++;
      }
    }
    expect(checked, "cells checked").toBe(BOXES.length * RATIOS.length);
    expect(picked.size, "the cap (so the start) moves with the box").toBeGreaterThan(2);
    expect(Math.max(...picked), "a big, dense box reaches the top rung").toBe(LADDER.length - 1);
  });
});

describe("SEAZN_HLS_PLAYER_CONFIG (a box narrower than the desktop threshold)", () => {
  it("caps the rung to the player box (a phone never pulls 1080p into a 360 px box)", () => {
    expect(SEAZN_HLS_PLAYER_CONFIG.capLevelToPlayerSize).toBe(true);
  });
});

/** Rungs of a ladder with the given heights, in the order given (hls.js's own order is ascending bandwidth). 16:9. */
const rungs = (heights: number[]) => heights.map((height) => ({ height, width: Math.round((height * 16) / 9) }));

describe("desktopCapLevel: the highest rung at or under 720 lines", () => {
  it("EMPTY CASE FIRST: no rungs -> -1 (hls.js keeps the choice), never rung 0", () => {
    expect(desktopCapLevel([])).toBe(-1);
  });

  it("every ladder shape names the rung the rulebook (<= 720, else the lowest) names; the sweep is not vacuous", () => {
    // Expected values are indices into the ARRAY GIVEN, read off the heights by hand (the owner's rule: 720p is the desktop ceiling).
    const cases: { name: string; heights: number[]; index: number }[] = [
      { name: "360/480/720/1080 -> the 720 rung", heights: [360, 480, 720, 1080], index: 2 },
      { name: "240/360/480/720/1080 -> the 720 rung", heights: [240, 360, 480, 720, 1080], index: 3 },
      { name: "360/480/1080 (no 720) -> the 480 rung, not the one above", heights: [360, 480, 1080], index: 1 },
      { name: "a ladder that stops at 720 -> its top rung", heights: [360, 720], index: 1 },
      { name: "a ladder under 720 -> its top rung", heights: [240, 360, 480], index: 2 },
      { name: "only 1080 -> the lowest rung, the only one", heights: [1080], index: 0 },
      { name: "1080/1440 (nothing at or under 720) -> the lowest of them", heights: [1080, 1440], index: 0 },
      { name: "a single 720 rung", heights: [720], index: 0 },
      { name: "721 is over the line: 360/721 -> the 360 rung", heights: [360, 721], index: 0 },
      { name: "UNORDERED 1080/360/720/480 -> index of 720 in the order given", heights: [1080, 360, 720, 480], index: 2 },
      { name: "UNORDERED 1440/1080 (nothing <= 720) -> the lowest height, which is the second entry", heights: [1440, 1080], index: 1 },
      { name: "TIE on the winning height (two 720s, ascending bandwidth) -> the later, higher-bandwidth one (hls.js's own tie rule)", heights: [360, 720, 720, 1080], index: 2 },
    ];
    let checked = 0;
    const answers = new Set<number>();
    for (const c of cases) {
      const got = desktopCapLevel(rungs(c.heights));
      expect(got, c.name).toBe(c.index);
      // the answer is a rung that exists, and (the rulebook) no taller rung at or under 720 was passed over
      expect(got).toBeGreaterThanOrEqual(0);
      expect(got).toBeLessThan(c.heights.length);
      const under = c.heights.filter((h) => h <= 720);
      if (under.length > 0) expect(c.heights[got], `${c.name}: the tallest at or under 720`).toBe(Math.max(...under));
      else expect(c.heights[got], `${c.name}: nothing under 720, so the lowest`).toBe(Math.min(...c.heights));
      answers.add(got);
      checked++;
    }
    expect(checked, "cases checked").toBe(cases.length);
    expect(answers.size, "the answer moves with the ladder (a constant cannot pass)").toBeGreaterThan(2);
  });

  it("a rung with no usable height (hls.js reads a missing RESOLUTION as 0) is never the cap, and a ladder of such rungs is left to hls.js", () => {
    expect(desktopCapLevel(rungs([0, 480, 1080])), "an unknown rung is not 'the tallest under 720'").toBe(1);
    expect(desktopCapLevel(rungs([0, 0])), "no known heights: no cap").toBe(-1);
    expect(desktopCapLevel(rungs([Number.NaN, 720, 1080]))).toBe(1);
    expect(desktopCapLevel(rungs([Number.NaN]))).toBe(-1);
  });

  it("an unknown-height rung (it may be an audio-only rendition) is NEVER the cap while any rung has a height: nothing known at or under 720 -> the lowest KNOWN rung", () => {
    // [heights, index], read off by hand: skip the unknowns (0), then the tallest known <= 720, else the lowest known
    const cases: [number[], number][] = [
      [[0, 1080], 1],
      [[1080, 0], 0],
      [[0, 1080, 1440], 1],
      [[1440, 0, 1080], 2],
      [[0, 720, 1080], 1],
      [[360, 0, 1080], 0],
      [[0, 0, 1080], 2],
    ];
    let checked = 0;
    for (const [heights, index] of cases) {
      const got = desktopCapLevel(rungs(heights));
      expect(got, heights.join("/")).toBe(index);
      expect(heights[got], `${heights.join("/")}: a rung with a known height`).toBeGreaterThan(0);
      checked++;
    }
    expect(checked, "cases checked").toBe(cases.length);
  });
});

describe("isDesktopBox: the 480 css px rule", () => {
  it("a box narrower than 480 is a phone's (portrait phones are 430 css px or less), 480 and up is a desktop's; an unmeasured box (0, NaN, undefined) is NOT a desktop's", () => {
    const table: [number, boolean][] = [
      [0, false], [320, false], [360, false], [375, false], [390, false], [430, false], [479, false], [479.9, false],
      [480, true], [481, true], [600, true], [640, true], [768, true], [900, true], [1280, true],
      [Number.NaN, false], [Number.POSITIVE_INFINITY, false], [-1, false],
    ];
    let checked = 0;
    for (const [w, want] of table) {
      expect(isDesktopBox(w), `${w}px`).toBe(want);
      checked++;
    }
    expect(checked).toBe(table.length);
    expect(isDesktopBox(undefined as unknown as number), "a stand-in element with no clientWidth").toBe(false);
    expect(DESKTOP_BOX_MIN_WIDTH_PX, "the owner's number (2026-12-01)").toBe(480);
  });
});

describe("the hls.js config the player is built with", () => {
  // The names are hls.js 1.7.4's own: a mistyped key is silently ignored by `new Hls`, so they are checked against the REAL library.
  it("raises ABR's start and climb above hls.js's defaults, on a box of either size, under the library's own names", () => {
    const defaults = Hls.DefaultConfig;
    expect(defaults.abrEwmaDefaultEstimate, "premise: hls.js 1.7.4 starts its estimate at 500 kbps").toBe(500_000);
    expect(defaults.abrBandWidthUpFactor, "premise: hls.js 1.7.4 climbs only when the estimate x 0.7 covers the next rung").toBe(0.7);
    let checked = 0;
    for (const cfg of [SEAZN_HLS_PLAYER_CONFIG, SEAZN_HLS_DESKTOP_PLAYER_CONFIG]) {
      expect(cfg.abrEwmaDefaultEstimate, "bits/s").toBe(2_500_000);
      expect(cfg.abrBandWidthUpFactor).toBe(0.9);
      expect(cfg.abrEwmaDefaultEstimate).toBeGreaterThan(defaults.abrEwmaDefaultEstimate);
      expect(cfg.abrBandWidthUpFactor).toBeGreaterThan(defaults.abrBandWidthUpFactor);
      expect(cfg.abrBandWidthUpFactor, "a factor above 1 would make ABR climb past what the link carries").toBeLessThan(1);
      // The real library takes them under those names: they land in `hls.config`.
      const h = new Hls({ ...cfg, enableWorker: false, autoStartLoad: false });
      expect(h.config.abrEwmaDefaultEstimate).toBe(2_500_000);
      expect(h.config.abrBandWidthUpFactor).toBe(0.9);
      expect(h.config.capLevelToPlayerSize).toBe(cfg.capLevelToPlayerSize);
      h.destroy();
      checked++;
    }
    expect(checked, "configs checked").toBe(2);
  });

  it("the desktop config does NOT cap to the box (the box would cap a ~600 px frame below 720p); the small-box config does", () => {
    expect(SEAZN_HLS_DESKTOP_PLAYER_CONFIG.capLevelToPlayerSize).toBe(false);
    expect(SEAZN_HLS_PLAYER_CONFIG.capLevelToPlayerSize).toBe(true);
  });

  it("the real library leaves a cap we set alone when it is not capping to the box (the desktop path's premise)", () => {
    const h = new Hls({ ...SEAZN_HLS_DESKTOP_PLAYER_CONFIG, enableWorker: false, autoStartLoad: false });
    expect(h.autoLevelCapping, "premise: no cap yet").toBe(-1);
    h.autoLevelCapping = 2;
    expect(h.autoLevelCapping).toBe(2);
    h.destroy();
  });

  // The REAL producer: a master playlist parsed by the library's own parser and handed to a real instance as hls.js hands it to itself,
  // so the rung table `desktopCapLevel` reads at MANIFEST_PARSED is the one hls.js builds (heights from RESOLUTION, in ascending bandwidth),
  // and the cap we write is the one its own ABR honours (`maxAutoLevel`). The playlist carries no CODECS only because a node test has no
  // MediaSource to ask about them; production's has them (seazn-player-config.ts header).
  it("a real master playlist through a real instance: the rungs at MANIFEST_PARSED are in the library's order, and the 720 cap becomes the highest rung ABR may pick", () => {
    const heights = [1080, 360, 720, 480]; // written out of order on purpose: hls.js sorts by bandwidth
    const bandwidth: Record<number, number> = { 360: 800_000, 480: 1_400_000, 720: 2_800_000, 1080: 5_000_000 };
    const playlist = [
      "#EXTM3U",
      ...heights.flatMap((h) => [`#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth[h]},RESOLUTION=${Math.round((h * 16) / 9)}x${h}`, `rung_${h}.m3u8`]),
    ].join("\n");
    const h = new Hls({ ...SEAZN_HLS_DESKTOP_PLAYER_CONFIG, enableWorker: false, autoStartLoad: false });
    let parsedHeights: number[] | null = null;
    let cap = -2;
    h.on(Events.MANIFEST_PARSED, () => {
      parsedHeights = h.levels.map((l) => l.height);
      cap = desktopCapLevel(h.levels);
      if (cap >= 0) h.autoLevelCapping = cap;
    });
    const parsed = M3U8Parser.parseMasterPlaylist(playlist, "https://playback.fake.invalid/token/manifest/video.m3u8");
    h.trigger(Events.MANIFEST_LOADED, { ...parsed, audioTracks: [], subtitleTracks: [], url: "https://playback.fake.invalid/token/manifest/video.m3u8", stats: {} as never, networkDetails: null } as never);
    expect(parsedHeights, "premise: MANIFEST_PARSED fired with the rungs").not.toBeNull();
    expect(parsedHeights, "the library's order: ascending bandwidth").toEqual([360, 480, 720, 1080]);
    expect(cap, "the 720 rung, by the rung table the library built").toBe(2);
    expect(h.levels[h.autoLevelCapping]!.height).toBe(720);
    expect(h.maxAutoLevel, "the highest rung ABR may pick").toBe(2);
    expect(h.levels[h.maxAutoLevel]!.height, "never the 1080 rung").toBeLessThanOrEqual(720);
    h.destroy();
  });

  it("a real instance that drops a rung after the parse (removeLevel) leaves a held cap index on the WRONG rung until it is worked out again from the new table", () => {
    const playlist = [
      "#EXTM3U",
      ...[360, 480, 720, 1080].flatMap((h, i) => [`#EXT-X-STREAM-INF:BANDWIDTH=${(i + 1) * 1_000_000},RESOLUTION=${Math.round((h * 16) / 9)}x${h}`, `rung_${h}.m3u8`]),
    ].join("\n");
    const url = "https://playback.fake.invalid/token/manifest/video.m3u8";
    const h = new Hls({ ...SEAZN_HLS_DESKTOP_PLAYER_CONFIG, enableWorker: false, autoStartLoad: false });
    const parsed = M3U8Parser.parseMasterPlaylist(playlist, url);
    h.trigger(Events.MANIFEST_LOADED, { ...parsed, audioTracks: [], subtitleTracks: [], url, stats: {} as never, networkDetails: null } as never);
    h.autoLevelCapping = desktopCapLevel(h.levels);
    expect(h.levels[h.autoLevelCapping]!.height, "premise: capped on the 720 rung").toBe(720);
    let updated: number[] | null = null;
    h.on(Events.LEVELS_UPDATED, (_e, data) => {
      updated = data.levels.map((l) => l.height);
    });
    h.removeLevel(0);
    expect(updated, "the library announces the table that is left").toEqual([480, 720, 1080]);
    expect(h.levels.map((l) => l.height), "and re-indexes it").toEqual([480, 720, 1080]);
    expect(h.levels[h.autoLevelCapping]!.height, "premise: the held index now names the 1080 rung").toBe(1080);
    expect(h.levels[h.maxAutoLevel]!.height, "and the library's own ceiling follows it").toBe(1080);
    h.autoLevelCapping = desktopCapLevel(h.levels);
    expect(h.levels[h.autoLevelCapping]!.height).toBe(720);
    expect(h.levels[h.maxAutoLevel]!.height, "worked out again: the ceiling is back on 720").toBe(720);
    // Writing the same cap again is a no-op: the library announces a new ceiling only when it moves.
    let ceilingChanges = 0;
    h.on(Events.MAX_AUTO_LEVEL_UPDATED, () => void ceilingChanges++);
    h.autoLevelCapping = h.autoLevelCapping;
    expect(ceilingChanges, "the same value again moves nothing").toBe(0);
    h.autoLevelCapping = 0;
    expect(ceilingChanges, "premise: a different value does").toBe(1);
    h.destroy();
  });
});
