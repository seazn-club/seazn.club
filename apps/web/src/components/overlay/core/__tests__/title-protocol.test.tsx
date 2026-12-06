// Stage A's title protocol on every host (per-sport overlay T2, root's condition (a)). The phone's Kotlin parser reads
// `document.title`, and T2 moved every host onto the one live module — so every host must write Stage A's titles at
// Stage A's times, and nothing else may write one.
//
// The expected titles AND the clock time of each come from feeding ONE event script to Stage A's own
// `initialHealth`/`nextHealth` (`live/overlay-health.ts`, imported, with `ALIVE_EVERY_MS` and `STALE_AFTER_MS`) — never
// a typed string (the strings are module-private) and never read back from the hook. The script is the adapter's spec
// in health terms: a join's read draws (`drawn`); a heard frame is a `message`; a channel left arms the silence, which
// fires `STALE_AFTER_MS` later; a REJOIN's read is not proof of life (Task 4b review fix 1) and draws nothing until the
// next heard frame, whose read does. Channel events land on the half second and the health clock ticks on the whole
// one (`TICK_MS`, this test's resolution), so no two share an instant.
//
// This file is the WIRING guard: every host writes what `nextHealth` says, when it says it, and nothing else writes a
// title. It cannot see a change to the four strings or the 20 s / 10 s timings themselves, by construction: those VALUES
// are the phone's contract and are pinned as typed literals in ONE place, `live/__tests__/overlay-health.test.ts`
// (T2 review m1: mutating a string or `STALE_AFTER_MS` is killed there and survives here).
//
// The real host entries render it: `PhoneOverlayStage` (phone key), `OverlayStage` with `?key=` (browser), and with
// `sid`+`st` (compositor, dormant path). Only the socket and the read are faked (`liveDeps`), and the title writer
// records. The same render also proves T1's seam per host (T1 review m8): `data-design` on the root, exactly ONE
// `ovl-watermark`, and the match timer in the bug header for a sport outside `CLOCK_SPORT_KEYS`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { KEEPALIVE_MS } from "@/lib/realtime-events";
import { ALIVE_EVERY_MS, STALE_AFTER_MS, initialHealth, nextHealth, type HealthEvent } from "../../live/overlay-health";
import type { ChannelEvents, OverlayLiveTarget } from "../../live/overlay-live-transport";
import type { OverlayLiveDeps } from "../../live/use-overlay-live";
import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../../overlay-stage";
import { CLOCK_SPORT_KEYS } from "../../use-match-elapsed";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "../../../..");
const T0 = Date.parse("2026-11-30T12:00:00.000Z");
const TICK_MS = 1_000;
const SPORT = "boardgame"; // a sport still on the legacy bug (carrom left it at group 3's H6) and outside CLOCK_SPORT_KEYS (the sports that left it draw their own header)

type Act = { at: number; channel?: keyof ChannelEvents; health: HealthEvent["kind"][] };
const HALF = 500;
const cutAt = HALF + 3 * KEEPALIVE_MS + 5_000;
const rejoinAt = cutAt + STALE_AFTER_MS + 5_000;
/** One script for all three hosts. */
const SCRIPT: Act[] = [
  { at: HALF, channel: "joined", health: ["drawn"] }, // the join's read draws the first score
  // Idle for 3 × the alive period, proved alive by the keepalive's heard frames.
  ...[1, 2, 3].map((i): Act => ({ at: HALF + i * KEEPALIVE_MS, channel: "heard", health: ["message"] })),
  { at: cutAt, channel: "left", health: [] }, // the channel cut: nothing heard from here
  { at: cutAt + STALE_AFTER_MS, health: ["silence"] }, // the silence armed by the leave
  { at: rejoinAt, channel: "joined", health: [] }, // a rejoin's read: shown, proves nothing
  { at: rejoinAt + 1_000, channel: "heard", health: ["message", "drawn"] }, // the next heard frame's read: recovery
];
const END = rejoinAt + 1_500;

/** Stage A's own rules, fed the script: every title, and when. */
function expectedTitles(): { at: number; title: string }[] {
  let state = initialHealth(0);
  const out: { at: number; title: string }[] = [];
  const feed = (at: number, e: HealthEvent) => {
    const r = nextHealth(state, e);
    state = r.state;
    if (r.title !== null) out.push({ at, title: r.title });
  };
  const instants = new Set<number>(SCRIPT.map((a) => a.at));
  for (let t = TICK_MS; t <= END; t += TICK_MS) instants.add(t);
  for (const at of [...instants].sort((a, b) => a - b)) {
    if (at % TICK_MS === 0) feed(at, { kind: "tick", nowMs: at });
    for (const a of SCRIPT.filter((x) => x.at === at)) for (const kind of a.health) feed(at, { kind } as HealthEvent);
  }
  return out;
}

const live = (seq: number): OverlayLiveData => ({
  status: "in_play",
  summary: null,
  outcome: null,
  lastSeq: seq,
  venueTz: "Europe/London",
  matchStartedAtMs: T0 - 5 * 60_000,
});

function props(over: Partial<OverlayStageProps>): OverlayStageProps {
  return {
    fixtureId: "f1",
    initial: live(1),
    realtime: false,
    sportKey: SPORT,
    sides: [
      { id: "home", name: "Mira Okafor" },
      { id: "away", name: "Tomas Lindqvist" },
    ],
    startLabel: null,
    dict: {},
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    ...over,
  };
}

/** The socket plays the script; the read answers the score. */
function scripted(titles: { at: number; title: string }[]): Partial<OverlayLiveDeps> {
  return {
    connect: async (_t: OverlayLiveTarget, on: ChannelEvents) => {
      const timers = SCRIPT.filter((a) => a.channel).map((a) => setTimeout(() => on[a.channel!](), a.at));
      return () => timers.forEach(clearTimeout);
    },
    read: async () => live(1),
    setTitle: (title: string) => void titles.push({ at: Date.now() - T0, title }),
  };
}

const HOSTS: [string, (deps: Partial<OverlayLiveDeps>) => ReturnType<typeof renderIsland<OverlayStageProps>>][] = [
  ["phone (door key)", (deps) => renderIsland<OverlayStageProps>(PhoneOverlayStage, props({ host: "phone", overlayKey: "PHONE-K", liveDeps: deps }))],
  ["browser (?key=)", (deps) => renderIsland<OverlayStageProps>(OverlayStage, props({ overlayKey: "OBS-K", liveDeps: deps }))],
  [
    "compositor (dormant path; sid + st)",
    (deps) => renderIsland<OverlayStageProps>(OverlayStage, props({ host: "compositor", relay: { sid: "s1", st: "t1" }, liveDeps: deps })),
  ],
];

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  // The compositor's loopback (programme phase) is not under test: refused, so it falls back to the page's own.
  vi.stubGlobal("fetch", vi.fn(async () => new Response("no loopback here", { status: 404 })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("every host writes Stage A's titles at Stage A's times", () => {
  const want = expectedTitles();
  let hosts = 0;

  it("the script reaches all four kinds of title (a script that skips one proves nothing about it)", () => {
    const kinds = new Set(want.map((w) => w.title.replace(/:\d+$/, ":<n>")));
    expect(kinds.size, [...kinds].join(", ")).toBe(4);
    expect(SPORT_HAS_NO_CLOCK, `premise: ${SPORT} is outside CLOCK_SPORT_KEYS`).toBe(true);
  });

  for (const [name, mount] of HOSTS) {
    it(name, async () => {
      const titles: { at: number; title: string }[] = [];
      const island = mount(scripted(titles));
      await vi.advanceTimersByTimeAsync(END);
      expect(titles).toEqual(want);
      // T1's seam, on this host's own render.
      const html = renderToStaticMarkup(island.tree()[0] as ReactElement);
      expect(html, "data-design on the root (ovl-root)").toMatch(/<div data-testid="ovl-root" data-design="[^"]+"/);
      expect(html.split('data-testid="ovl-watermark"').length - 1, "exactly one watermark").toBe(1);
      expect(html, "the match timer in the bug header").toContain('data-testid="ovl-bug-timer"');
      island.unmount();
      hosts++;
    });
  }

  it("every host was driven", () => {
    expect(hosts, "phone, browser, compositor").toBe(3);
  });
});
const SPORT_HAS_NO_CLOCK = !CLOCK_SPORT_KEYS.has(SPORT);

describe("one module names a title, and one function writes it", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "__tests__" || e.name === "node_modules") continue;
        walk(p);
      } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) files.push(p);
    }
  };
  walk(SRC);

  // Since the airtime PR (#1339) the title channel is one contract, capture-overlay-title.v1, whose module
  // (lib/overlay-title.ts) DESCRIBES the words for the phone that reads them; it writes none. The writer is still
  // overlay-health.ts alone, and `document.title` has one assignment (the next test).
  it("`seazn-overlay:` appears in exactly two non-test source files: the writer, overlay-health.ts, and the contract's module, lib/overlay-title.ts", () => {
    expect(files.length, "files scanned").toBeGreaterThan(100);
    const naming = files.filter((p) => readFileSync(p, "utf8").includes("seazn-overlay:")).map((p) => relative(SRC, p)).sort();
    expect(naming).toEqual(["components/overlay/live/overlay-health.ts", "lib/overlay-title.ts"]);
  });

  it("`document.title` is assigned in exactly one place: the live module's setTitle", () => {
    const writers = files
      .flatMap((p) =>
        readFileSync(p, "utf8")
          .split("\n")
          .map((l, i) => ({ p, i, l }))
          .filter(({ l }) => /document\.title\s*=[^=]/.test(l)),
      )
      .map(({ p }) => relative(SRC, p));
    expect(files.length, "files scanned").toBeGreaterThan(100);
    expect(writers).toEqual(["components/overlay/live/use-overlay-live.ts"]);
  });

  it("the liveness T2 adds beats Stage A's stale rule", () => {
    expect(KEEPALIVE_MS).toBeLessThan(STALE_AFTER_MS);
    expect(ALIVE_EVERY_MS).toBeLessThan(STALE_AFTER_MS);
  });
});
