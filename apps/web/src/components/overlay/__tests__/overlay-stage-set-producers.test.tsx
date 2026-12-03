// Per-sport overlay groups 1-2 G5a - the SET design through the REAL stage (AGENTS.md class 1: a design proven only by its own render
// test is declared, typed and green while nothing in production feeds it). The core hands the design ONE frame; the design's box, slabs
// and toss card are read back from the markup of the frame the stage handed it, for tennis, badminton, table tennis and volleyball, on
// BOTH hosts (phone first: it is the view a scorer's own camera shows).
//
// The wire is the REAL one: a ledger built through the engine's own schemas -> the loader's own pure body (`wireOf`) -> the stage's
// `fetchOverlayFixture` (the network hop, stubbed - the channel is `_live-harness.ts`'s manual one). Expected values are the engine's.
// G5b maps the designs into `designs/index.ts`; until then `designFor` is routed to them HERE (a test-only seam, mocked below), and the
// legacy design keeps every other sport.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import en from "@/dictionaries/en/public.json";
import { HOME, AWAY } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { momentIdOf } from "../moment-queue";
import { expandDesigns } from "./_design-tree";
import { manualChannel, type ManualChannel } from "./_live-harness";
import { SET_SPORTS, engineOf, point, pointMomentsOf, points, setScript, startedLedger, winSet } from "../designs/set/__tests__/_set-frames";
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
vi.mock("../designs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../designs")>();
  const { setDesign: design } = await vi.importActual<typeof import("../designs/set/set-design")>("../designs/set/set-design");
  const SET = new Set(["tennis", "badminton", "tabletennis", "volleyball"]);
  return { ...actual, designFor: (sportKey: string) => (SET.has(sportKey) ? design(sportKey as never) : actual.designFor(sportKey)) };
});

import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../overlay-stage";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const dict = en as Record<string, string>;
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
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => m[2]!.replace(/<[^>]*>/g, "").replace(/&#x27;/g, "'"));

function props(initial: OverlayLiveData, sportKey: string, host: "phone" | "browser"): OverlayStageProps {
  return {
    fixtureId: "f1",
    initial,
    realtime: false,
    sportKey,
    overlayKey: "g5a-key",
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

async function mount(host: "phone" | "browser", sportKey: string, mounted: OverlayLiveData) {
  live.snapshot = mounted;
  const island = renderIsland<OverlayStageProps>(host === "phone" ? PhoneOverlayStage : OverlayStage, props(mounted, sportKey, host), expandDesigns);
  await vi.advanceTimersByTimeAsync(0);
  return island;
}
async function readThen(next: OverlayLiveData, ms: number) {
  live.snapshot = next;
  channel.changed();
  await vi.advanceTimersByTimeAsync(ms);
}
/** Step page time until `pick` finds what it is looking for in the design's markup (or `limit` ms pass); returns the markup and the frame then. */
async function until(island: { tree: () => ReactElement[] }, pick: (frame: OverlayFrame, html: string) => boolean, limit = 20_000) {
  for (let t = 0; t <= limit; t += 250) {
    const tree = island.tree();
    const frame = frameOf(tree);
    const html = markupOf(tree);
    if (frame !== undefined && pick(frame, html)) return { frame, html };
    await vi.advanceTimersByTimeAsync(250);
  }
  return null;
}

const HOSTS = ["phone", "browser"] as const;
const seen = { drawn: 0 };

describe.each(HOSTS)("the set design through the real stage - host=%s", (host) => {
  for (const sport of SET_SPORTS) {
    it(`${sport}: the box the stage's frame is drawn into carries the engine's score (the seam's far end)`, async () => {
      const rig = startedLedger(sport);
      points(rig, "HAH");
      const island = await mount(host, sport, wireOf(rig));
      const tree = island.tree();
      expect(designElement(tree), `${host}/${sport}: the stage drew the SET design (the mock's seam, until G5b maps it)`).toBeDefined();
      const html = markupOf(tree);
      expect(html).toContain('data-testid="ovl-design-set"');
      expect(textsOf(html, "st-label-0")).toEqual(["HAR"]);
      const eng = engineOf(rig);
      const open = eng.detail.sets.find((s) => !s.closed);
      // The live points are the ENGINE's: tennis's game line halves, a set sport's open set.
      const expected = sport === "tennis" ? eng.detail.game!.split("–") : [String(open!.home), String(open!.away)];
      expect([textsOf(html, "st-cell-0-points")[0], textsOf(html, "st-cell-1-points")[0]]).toEqual(expected);
      seen.drawn++;
    });

    it(`${sport}: a set won after the mount airs ONE slab through the real queue, drawn with the engine's score`, async () => {
      const rig = startedLedger(sport);
      const script = setScript(rig, 0);
      points(rig, script.slice(0, -1));
      const before = wireOf(rig);
      const last = point(rig, 0);
      const island = await mount(host, sport, before);
      await readThen(wireOf(rig), 0);
      const got = await until(island, (f) => f.onAir?.kind === "moment" && f.onAir.moment.kind === "setWon");
      expect(got, `${host}/${sport}: the set-won slab reached frame.onAir`).not.toBeNull();
      const onAir = got!.frame.onAir as { moment: { seq: number } };
      expect(momentIdOf(onAir.moment as never), "keyed by the deciding seq").toContain(String(last.seq));
      const eng = engineOf(rig).detail.sets[0]!;
      expect(textsOf(got!.html, "overlay-moment-score"), `${host}/${sport}: the engine's own set score`).toEqual([`${eng.home}–${eng.away}`]);
      expect(textsOf(got!.html, "overlay-moment-side")).toEqual(["Harbour Hawks"]);
      seen.drawn++;
    });

    it(`${sport}: a match decided after the mount airs MATCH WON, drawn by the design over the winner`, async () => {
      const rig = startedLedger(sport);
      winSet(rig, 0);
      // One set short of the engine's own win (`bestOf`), then the deciding one.
      const needs = Math.ceil((rig.cfg as { bestOf: number }).bestOf / 2);
      for (let i = 1; i < needs - 1; i++) winSet(rig, 0);
      const deciding = setScript(rig, 0);
      points(rig, deciding.slice(0, -1));
      const before = wireOf(rig);
      point(rig, 0);
      const after = wireOf(rig, { status: "finalized" });
      expect(after.outcome, "premise: the wire's outcome is the engine's win").toMatchObject({ kind: "win" });
      const island = await mount(host, sport, before);
      await readThen(after, 0);
      const got = await until(island, (f) => f.onAir?.kind === "moment" && f.onAir.moment.kind === "matchWon");
      expect(got, `${host}/${sport}: MATCH WON reached frame.onAir`).not.toBeNull();
      expect(got!.html).toContain('data-kind="matchWon"');
      expect(textsOf(got!.html, "overlay-moment-side"), "the engine's winner").toEqual(["Harbour Hawks"]);
      expect(textsOf(got!.html, "overlay-moment-word")).toEqual([dict["overlay.moment.matchWon"]]);
      seen.drawn++;
    });
  }

  it("tennis: an ACE after the mount airs ONE lime slab through the real queue, naming the SIDE that won the point, never the scorer", async () => {
    let checked = 0;
    for (const winner of [0, 1] as const) {
      const rig = startedLedger("tennis");
      points(rig, "HA");
      const before = wireOf(rig);
      const by = winner === 0 ? HOME : AWAY;
      const ace = rig.add("tennis.point", { by, scorer: winner === 0 ? "H-p1" : "A-p1", server: winner === 0 ? "H-p1" : "A-p1", meta: { kind: "ace" } });
      const island = await mount(host, "tennis", before);
      await readThen(wireOf(rig), 0);
      const got = await until(island, (f) => f.onAir?.kind === "moment" && f.onAir.moment.kind === "ace");
      expect(got, `${host}/${winner}: the ace reached frame.onAir`).not.toBeNull();
      const onAir = got!.frame.onAir as { moment: { seq: number } };
      expect(momentIdOf(onAir.moment as never), "keyed by the ace's seq").toContain(String(ace.seq));
      expect(textsOf(got!.html, "overlay-moment-word"), "the dictionary's word").toEqual([dict["overlay.moment.ace"]]);
      expect(textsOf(got!.html, "overlay-moment-side"), `${host}/${winner}: the side that won the point`).toEqual([winner === 0 ? "Harbour Hawks" : "Riverside Royals"]);
      expect(got!.html, "lime").toContain("st-slab--lime");
      expect(got!.html, "R36: the recorded scorer's id is nowhere on the slab").not.toContain("-p1");
      checked++;
      seen.drawn++;
    }
    expect(checked).toBe(2);
  });

  it("every set sport: each BREAK / SET / GAME / MATCH POINT the engine raises airs ONE orange slab through the real queue, the sport's own word, no side", async () => {
    let checked = 0;
    const kinds = new Set<string>();
    for (const sport of SET_SPORTS) {
      const raised = pointMomentsOf(sport);
      expect(raised.length, `${sport}: the real rules raise point states on a played match`).toBeGreaterThan(0);
      for (const pm of raised) {
        // The page's mount holds the match as it stood BEFORE the event; the next read adds it: the queue airs what arrives after the mount.
        const island = await mount(host, sport, wireOf(pm.rig, { lastSeq: pm.seq - 1 }));
        await readThen(wireOf(pm.rig, { lastSeq: pm.seq }), 0);
        const got = await until(island, (f) => f.onAir?.kind === "moment" && f.onAir.moment.kind === pm.kind);
        expect(got, `${host}/${sport}: ${pm.kind} at seq ${pm.seq} reached frame.onAir`).not.toBeNull();
        const word = textsOf(got!.html, "overlay-moment-word");
        // The word is the dictionary's, for the kind: match -> MATCH POINT, break -> BREAK POINT, set -> the sport's unit (SET or GAME POINT).
        const allowed =
          pm.kind === "point.match"
            ? [dict["overlay.moment.matchPoint"]]
            : pm.kind === "point.break"
              ? [dict["overlay.moment.breakPoint"]]
              : [dict["overlay.moment.setPoint"], dict["overlay.moment.gamePoint"]];
        expect(allowed, `${host}/${sport}/${pm.kind}: the word`).toContain(word[0]);
        expect(word, "the design drew the rule's own word").toEqual([pm.moment.headline]);
        expect(got!.html, `${host}/${sport}/${pm.kind}: orange`).toContain("st-slab--orange");
        expect(got!.html, `${host}/${sport}/${pm.kind}: alone`).toContain("st-slab--solo");
        expect(textsOf(got!.html, "overlay-moment-side"), `${host}/${sport}/${pm.kind}: no side`).toEqual([]);
        kinds.add(`${sport}:${pm.kind}`);
        checked++;
        seen.drawn++;
      }
    }
    for (const sport of SET_SPORTS) expect(kinds, `${sport}: match point`).toContain(`${sport}:point.match`);
    expect(kinds, "tennis: break point").toContain("tennis:point.break");
    expect(checked, `${host}: point-state rows`).toBeGreaterThanOrEqual(9);
  });

  it("tennis: the toss recorded before the first point airs the toss card, naming the side the engine seated; no other set sport draws one", async () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      if (sport === "tennis") rig.add("tennis.toss", { serving: AWAY });
      const island = await mount(host, sport, wireOf(rig));
      const got = await until(island, (f) => f.onAir?.kind === "toss", 3_000);
      if (sport === "tennis") {
        expect(got, `${host}: the toss reached frame.onAir`).not.toBeNull();
        expect(textsOf(got!.html, "st-toss-name"), "the engine's opener").toEqual(["Riverside Royals"]);
        expect(got!.html).toContain('data-testid="ovl-toss-card"');
      } else {
        expect(got, `${host}/${sport}: no toss`).toBeNull();
        expect(markupOf(island.tree())).not.toContain("ovl-toss-card");
      }
      checked++;
      seen.drawn++;
    }
    expect(checked).toBe(4);
  });
});

describe("the sweep's own count", () => {
  it("drew a real number of frames through the stage (4 sports x 3 tests + the toss + the ace + the point states, on both hosts)", () => {
    expect(seen.drawn).toBeGreaterThanOrEqual(2 * (4 * 3 + 4 + 2 + 9));
  });
});
