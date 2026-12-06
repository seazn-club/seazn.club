// Per-sport overlay group 3 H5u (R40, R52, R55, R56, R58) — undo, void, re-record and Correct of the overlay effects group 3's DESIGN-FREE
// rows own, THROUGH THE REAL CHAIN (the G3u driver, `undo-path.ts`): a ledger written through the engine's own schemas and the write
// path's strict gate → the loader's own pure body (`wireOf`) → the REAL stage (`OverlayStage` / `PhoneOverlayStage`) →
// `stageRead` / `nextBaselines` / `stageIncoming` → `useMomentQueue` → the core's `data-onair`. Every row runs on BOTH page paths,
// `host=phone` FIRST (R53), counted rows x 2.
//
// SCOPE. Sections 1-3 (H5u) are DESIGN-FREE: each row first asserts its premise - the sport's mapped design DRAWS a moment slab. The
// rows that need a group 3 design are section 4 (H8u, after the switches H6 carrom, H7 generic, H8 chess): the outcome slabs (MATCH WON /
// DRAW) of carrom and generic, a deciding event's Correct (R55, R56, R58), chess's ONE end slab (P18), the real-path share-abandon
// and forfeit rows (P20) and the carrom toss. Each opens by asserting its sport's mapped design lists the producer it exercises.
//
// A Correct is the atomic pair the console writes (R55): the void of the replaced event, then its replacement carrying
// `replaces_event_id` (`rig.voidOf` + `rig.add(..., { replaces })`), served in ONE read. Each Correct row first asserts the pad OFFERS
// it - `isPartialDockAnswer` and `canAmendRow`, over the skin's own `PadHostView` - and applies ONE chip of `skin.dock(...)`; a row whose
// dock offers no chip is named and counted as skipped, never forced. The server half (one request, the original voided and the
// replacement active in `score_events`) is `server/overlay/__tests__/correct-never-both-group3.test.ts`.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initSquads, type EventEnvelope, type Lineup, type LineupPair } from "@seazn/engine/core";
import type { ModuleEvent } from "@seazn/engine/sport";
import { makeEnvelope } from "@seazn/engine/testkit";
import { DECISIVE_METHODS, DRAWN_METHODS } from "@seazn/engine/sports/boardgame";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { OVERLAY_RECENT_WINDOW } from "@/lib/overlay-recent-types";
import en from "@/dictionaries/en/public.json";
import { t as dictT } from "@/lib/i18n-runtime";
import { CARROM_BOARD_KEY_STRIDE, MOMENT_RULES, carromBoardKey, momentsFor, type OverlayMoment } from "@/lib/overlay-moments";
import { AWAY, HOME, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { adjust, bankBoard, carromRig, detailThrough, type CarromSide } from "@/server/overlay/__tests__/_carrom-rig";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import { isPartialDockAnswer } from "@/components/v2/scorepad/v3/pad-host";
import { canAmendRow, type ActivityEvent } from "@/components/v2/scorepad/v3/activity";
import { resolvePad } from "@/components/v2/scorepad/v3/registry";
import { foldClient } from "@/components/v2/scorepad/module-client";
import type { PadHostView } from "@/components/v2/scorepad/v3/types";
import { designFor } from "../designs";
import { TOSS_ABSENT, tossPositionOf, tossSourceOf } from "@/lib/overlay-toss";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { STALE_AFTER_MS } from "../live/overlay-health";
import { momentIdOf } from "../moment-queue";
import { OVERLAY_MOMENT_HOLD_MS } from "../moment-timing";
import { designMarkupOf, frameOf, sceneIs } from "./_design-tree";
import { fellBackSnapshot } from "./_reads";
import { FOLD_MS, HOSTS, QUIET_MS, TOLERANCE_MS, SIDE_SHORTS, canon, idsAt, momentsAt, mountPage, neverAnswering, route, type Host, type LiveBag, type Page } from "./undo-path";
import { COINS_MAX, ONE_BOARD_GAMES, rows3 } from "./undo-rows-group3";

const live = vi.hoisted(() => ({ snapshot: null as unknown as OverlayLiveData | null }));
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

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
let pages: Page[] = [];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  live.snapshot = null;
  neverAnswering();
});
afterEach(() => {
  for (const p of pages) {
    try {
      p.unmount();
    } catch {
      /* a row that failed before its own unmount */
    }
  }
  pages = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bag = live as LiveBag;
async function mount(rig: LedgerRig, host: Host, wire = route(rig)): Promise<Page> {
  const p = await mountPage({ rig, host, wire, live: bag });
  pages.push(p);
  return p;
}
const seqOfId = (id: string): number => Number(id.slice(0, id.indexOf(":")));
const beatsOf = (sport: string, wire: OverlayLiveData, seq: number): number => momentsAt(sport, wire, seq).length;
const firstId = (sport: string, wire: OverlayLiveData, seq: number): string => {
  const ids = idsAt(sport, wire, seq);
  if (ids.length === 0) throw new Error(`premise: ${sport} raises no moment at seq ${seq}`);
  return ids[0]!;
};
/** H9: carrom's break cards ride their opener's seq (`<seq>:breakCard`). The H5u / H8u carrom rows below are about the SLAB ids (BOARD n, GAME n WON), so their counts read the slabs;
 *  the cards' own rows (ids, timing, the sponsor behind them) are H9u's, section 5, and assert the card ids explicitly. */
const isCardId = (id: string): boolean => id.endsWith(":breakCard");
const slabHeld = (page: Page): string[] => page.heldIds().filter((id) => !isCardId(id));
const slabHoldsOfSeq = (page: Page, seq: number): number => page.log.filter((e) => e.phase === "hold" && seqOfId(e.id) === seq && !isCardId(e.id)).length;

const onHold = (page: Page, id: string): boolean => page.onAir()?.id === id && page.onAir()?.phase === "hold";

/** Every row driven (host | row | name): the counts the anti-vacuity guards read. */
const DRIVEN = new Map<string, number>();
const drove = (host: Host, row: string, name: string): void => {
  const k = `${host} | ${row} | ${name}`;
  DRIVEN.set(k, (DRIVEN.get(k) ?? 0) + 1);
};
/** A Correct row the pad does not offer (named, counted, never forced): `row | why`. And how many Corrects the pad DID offer. */
const SKIPPED = new Map<string, string>();
const OFFERED = { count: 0 };

/** The premise EVERY row opens with: until H6-H8 the sport's mapped design is the legacy bug and DRAWS a moment slab. */
const PREMISES = new Map<string, number>();
function drawsMoment(sport: string): void {
  expect(designFor(sport).draws, `${sport}: the mapped design draws a moment slab (else the row is H8u's)`).toContain("moment");
  PREMISES.set(sport, (PREMISES.get(sport) ?? 0) + 1);
}

/** What the page draws for the item on air: the moment's kind, headline, line and queen mark, as the core handed its design. */
function faceOf(page: Page): { kind: string; headline: string; line: string; queen: boolean } | null {
  const onAir = frameOf(page.tree())?.onAir ?? null;
  if (onAir === null || onAir.kind === "sponsor" || !("moment" in onAir)) return null;
  const m = onAir.moment;
  return { kind: m.kind, headline: m.headline, line: m.line ?? "", queen: m.queen === true };
}
/** The face the RULES raise for the event at `seq` over `wire` (the expected value is the rules' own answer, never typed). */
function ruleFace(sport: string, wire: OverlayLiveData, seq: number) {
  const m = momentsAt(sport, wire, seq)[0];
  if (m === undefined) throw new Error(`premise: ${sport} raises no moment at seq ${seq}`);
  return { kind: m.kind, headline: m.headline, line: m.line ?? "", queen: m.queen === true };
}

// ── the pad's own offer ────────────────────────────────────────────────────────────────────────────────────────────────────────
const t = (key: string, vars?: Record<string, unknown>): string => (vars ? `${key}(${JSON.stringify(vars)})` : key);
/** The ledger's lineups with THREE players a side: generic's catalog seats one, and the dock asks "who scored" only of a side with more
 *  than one on the field (a sole player is answered at tap time), so a one-player roster would make the press never partial. */
function rosterOf(rig: LedgerRig): LineupPair {
  const grow = (lineup: Lineup, tag: string): Lineup => {
    const base = lineup.slots[0]!;
    return { ...lineup, slots: [1, 2, 3].map((n) => ({ ...base, personId: `${tag}-p${n}`, orderNo: n })) };
  };
  return rig.key === "generic" ? { home: grow(rig.lineups.home, "H"), away: grow(rig.lineups.away, "A") } : rig.lineups;
}
/** The skin's own `PadHostView` over the ledger's active events: the REAL fold, the real summary (class 1 - a hand-built state proves the build). */
function viewFor(rig: LedgerRig): PadHostView {
  const lineups = rosterOf(rig);
  const events: EventEnvelope[] = (rig.fold().active as readonly FoldEnvelope[]).map((e, i) => makeEnvelope(i + 1, { type: e.type, payload: e.payload } as ModuleEvent));
  const state = foldClient(rig.module, rig.cfg as never, lineups, events);
  return {
    cfg: rig.cfg as never,
    state,
    summary: rig.module.summary(state as never),
    phase: "live",
    band: 3,
    entitlements: {},
    personNames: {},
    squads: initSquads(lineups),
    events,
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: {},
  };
}
interface Offer {
  /** The replacement payload: the original's with ONE chip applied. */
  payload: Record<string, unknown>;
  chipId: string;
}
/**
 * Does the pad OFFER a Correct of `target` that adds `key`? `isPartialDockAnswer` and `canAmendRow` both true over the skin's own view
 * of the CURRENT ledger (voided events dropped), and one chip of `skin.dock(type, view, payload)` that adds `key` (or, with `pick`, the
 * chip the caller names). Null when the dock offers no such chip: the row is named and counted as skipped, never forced.
 */
function padOffer(rig: LedgerRig, target: FoldEnvelope, key: string, pick?: (id: string, mutated: Record<string, unknown>) => boolean): Offer | null {
  const view = viewFor(rig);
  const skin = resolvePad(rig.key, t as never);
  const payload = { ...(target.payload as Record<string, unknown>) };
  const spec = skin.dock(target.type, view, payload);
  if (spec === null) return null;
  const chip = spec.chips.find((c) => {
    if (c.kind === "flag") return false;
    const mutated = c.mutate(payload) as Record<string, unknown>;
    return pick !== undefined ? pick(c.id, mutated) : mutated[key] !== undefined && payload[key] === undefined;
  });
  if (chip === undefined) return null;
  const rows: ActivityEvent[] = view.events.map((e) => ({ id: e.id, seq: e.seq, type: e.type, payload: e.payload, voids: e.voids ?? null }));
  const row = rows.at(-1)!;
  expect(row.type, "premise: the target is the ledger's newest active event (the only amendable row)").toBe(target.type);
  const partial = isPartialDockAnswer(skin, target.type, payload, view);
  if (!partial) return null;
  expect(canAmendRow(row, rows, new Set(), null, null, true, true), `${target.type}: the row is the newest folding event, so the pad offers its amendment`).toBe(true);
  OFFERED.count++;
  return { payload: chip.mutate(payload) as Record<string, unknown>, chipId: chip.id };
}

/** The atomic Correct, as the console writes it (R55): the void of `old`, then its replacement carrying `replaces_event_id`. */
function correct(rig: LedgerRig, old: FoldEnvelope, payload: Record<string, unknown>): FoldEnvelope {
  rig.voidOf(old);
  return rig.add(old.type, payload, { replaces: old.id });
}

// ── 1. the ledger-keyed rows, through the generic bodies (the four timings, out of order, the fallbacks, the twins) ──────────────
const ROWS3 = rows3();
const MOMENT_ROW_NAMES = [
  "T1 queued", "T2 on air", "T3 after", "T4 re-recorded", "T5 undo+redo in one read", "B mounted after", "T6 out of order",
  "F1 fold fallback", "F2 window fallback keeps", "F3 window fallback then known read pulls", "F4 known read pulls (pair)", "F5 stale read",
  "F6 staleRead verb", "S1 state: the twin", "S2 state: the re-record",
] as const;

describe.each(HOSTS)("R40 H5u through the real chain — host=%s", (host) => {
  describe.each(ROWS3)("$matrix", (row) => {
    const sport = row.sport;
    it("T1: undone while QUEUED → dropped; the moment ahead still finishes", async () => {
      drawsMoment(sport);
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const nbBeats = beatsOf(sport, wireA, nb.seq);
      expect(nbBeats, "premise: the neighbour raises a moment").toBeGreaterThan(0);
      expect(beatsOf(sport, wireA, sub.seq), "premise: the subject raises a moment").toBeGreaterThan(0);
      await page.read(wireA);
      await page.until("the neighbour is on air", () => page.onAir() !== null && seqOfId(page.onAir()!.id) === nb.seq);
      expect(page.holdsOfSeq(sub.seq), "the subject is queued behind it").toBe(0);
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub.seq), "the undone queued moment never airs").toBe(0);
      expect(page.holdsOfSeq(nb.seq), "the moment ahead of it still finishes, every beat once").toBe(nbBeats);
      drove(host, row.matrix, "T1 queued");
    });

    it("T2: undone ON AIR → out within a fold, then the next queued moment airs", async () => {
      drawsMoment(sport);
      const rig = row.make();
      const page = await mount(rig, host);
      const sub = row.rec(rig);
      const aft = row.after?.(rig);
      const wireA = route(rig);
      const id = firstId(sport, wireA, sub.seq);
      await page.read(wireA);
      await page.until("the subject is on hold", () => onHold(page, id));
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "the pulled slab is out within a fold").not.toBe(id);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "it held once, and its later beat never aired").toBe(1);
      if (aft !== undefined) expect(page.holdsOfSeq(aft.seq), "the next queued moment airs, every beat once").toBe(beatsOf(sport, wireA, aft.seq));
      drove(host, row.matrix, "T2 on air");
    });

    it("T3: undone AFTER it rode out → never replayed, and the finished neighbour stays at its count", async () => {
      drawsMoment(sport);
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const nbBeats = beatsOf(sport, wireA, nb.seq);
      const subBeats = beatsOf(sport, wireA, sub.seq);
      await page.read(wireA);
      await page.watch(QUIET_MS);
      await page.idle();
      expect([page.holdsOfSeq(nb.seq), page.holdsOfSeq(sub.seq)], "premise: both rode out").toEqual([nbBeats, subBeats]);
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub.seq), "the undone moment never replays").toBe(subBeats);
      expect(page.holdsOfSeq(nb.seq), "the earlier finished moment is not replayed either").toBe(nbBeats);
      drove(host, row.matrix, "T3 after");
    });

    it("T4: undone then RE-RECORDED → the new seq airs once, and still once after the window is re-sent", async () => {
      drawsMoment(sport);
      const rig = row.make();
      const page = await mount(rig, host);
      const sub1 = row.rec(rig);
      const wireA = route(rig);
      const beats1 = beatsOf(sport, wireA, sub1.seq);
      await page.read(wireA);
      await page.idle();
      rig.voidOf(sub1);
      await page.read(route(rig));
      const sub2 = row.rec(rig);
      const wireC = route(rig);
      const beats2 = beatsOf(sport, wireC, sub2.seq);
      expect(beats2, "premise: the re-recorded event raises a moment").toBeGreaterThan(0);
      expect(sub2.seq, "a redo is a NEW seq (P18)").toBeGreaterThan(sub1.seq);
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub2.seq), "the redo airs once").toBe(beats2);
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub2.seq), "still once after the window is re-sent").toBe(beats2);
      expect(page.holdsOfSeq(sub1.seq), "the undone one never again").toBe(beats1);
      drove(host, row.matrix, "T4 re-recorded");
    });

    it("T5: undo and redo in ONE read → the old slab is pulled and the new seq airs once", async () => {
      drawsMoment(sport);
      const rig = row.make();
      const page = await mount(rig, host);
      const sub1 = row.rec(rig);
      const wireA = route(rig);
      const id = firstId(sport, wireA, sub1.seq);
      await page.read(wireA);
      await page.until("the subject is on hold", () => onHold(page, id));
      rig.voidOf(sub1);
      const sub2 = row.rec(rig);
      const wireB = route(rig);
      const beats2 = beatsOf(sport, wireB, sub2.seq);
      expect(beats2, "premise: the redo raises a moment").toBeGreaterThan(0);
      await page.read(wireB);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub1.seq), "the old slab held once and was pulled (its later beat never aired)").toBe(1);
      expect(page.holdsOfSeq(sub2.seq), "the new seq airs once").toBe(beats2);
      drove(host, row.matrix, "T5 undo+redo in one read");
    });

    it("B: a page MOUNTED after the event airs nothing for it; its undo and re-record airs the new seq once", async () => {
      drawsMoment(sport);
      const rig = row.make();
      const sub1 = row.rec(rig);
      const wireA = route(rig);
      expect(beatsOf(sport, wireA, sub1.seq), "premise: the subject raises a moment").toBeGreaterThan(0);
      const page = await mount(rig, host, wireA);
      await page.read(wireA);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub1.seq), "an event that stood at the mount baseline airs nothing").toBe(0);
      expect(page.heldIds().length, "nothing at all airs on a quiet page").toBe(0);
      rig.voidOf(sub1);
      await page.read(route(rig));
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub1.seq), "the undone one never airs").toBe(0);
      const sub2 = row.rec(rig);
      const wireC = route(rig);
      const beats2 = beatsOf(sport, wireC, sub2.seq);
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub2.seq), "the re-record airs once").toBe(beats2);
      expect(page.holdsOfSeq(sub1.seq), "the voided seq still never airs").toBe(0);
      drove(host, row.matrix, "B mounted after");
    });

    it("T6: the activity Void of a NON-newest event → the voided slab goes, the later moment airs once", async () => {
      drawsMoment(sport);
      const rig = row.make();
      const page = await mount(rig, host);
      const sub = row.rec(rig);
      const oth = row.other!(rig);
      const wireA = route(rig);
      const id = firstId(sport, wireA, sub.seq);
      await page.read(wireA);
      await page.until("the subject is on hold", () => onHold(page, id));
      rig.voidOf(sub);
      expect(oth.seq, "the void is of a non-newest event").toBeGreaterThan(sub.seq);
      const wireB = route(rig);
      const othBeats = beatsOf(sport, wireB, oth.seq);
      expect(othBeats, "the later event raises its moment").toBeGreaterThan(0);
      await page.read(wireB);
      await page.idle();
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub.seq), "the voided slab was pulled").toBe(1);
      expect(page.holdsOfSeq(oth.seq), "the later moment airs once, every beat").toBe(othBeats);
      drove(host, row.matrix, "T6 out of order");
    });

    // The window re-entry row (the plan's FOUL / SCORE re-entry rows): owed to every row that declares a filler. A row without one is a
    // row without the window proof; the registry guard below names which rows carry it.
    if (row.filler !== undefined) {
      it("W: window re-entry — the event leaves `recent`, the newest is undone, it is BACK, and it holds 0 more times (rule 1)", async () => {
        drawsMoment(sport);
        const rig = row.make();
        const page = await mount(rig, host);
        const sub = row.rec(rig);
        const wireA = route(rig);
        const beats = beatsOf(sport, wireA, sub.seq);
        await page.read(wireA);
        await page.until("idle", () => page.onAir() === null, 4 * QUIET_MS);
        expect(page.holdsOfSeq(sub.seq), "premise: it aired").toBe(beats);
        const fill: FoldEnvelope[] = [];
        for (let i = 0; i < OVERLAY_RECENT_WINDOW; i++) fill.push(row.filler!(rig));
        const wireOut = route(rig);
        expect(wireOut.recent!.map((e) => e.seq), "anti-vacuity: the event LEFT the window").not.toContain(sub.seq);
        await page.read(wireOut);
        await page.watch(2 * QUIET_MS);
        rig.voidOf(fill.at(-1)!);
        const wireBack = route(rig);
        expect(wireBack.recent!.map((e) => e.seq), "anti-vacuity: the event is BACK in the window").toContain(sub.seq);
        await page.read(wireBack);
        await page.watch(2 * QUIET_MS);
        expect(page.holdsOfSeq(sub.seq), "rule 1: its ledger id never left `seen`, so it holds 0 more times").toBe(beats);
        const fresh = (row.after ?? row.neighbour)(rig);
        const wireFresh = route(rig);
        await page.read(wireFresh);
        await page.watch(2 * QUIET_MS);
        expect(beatsOf(sport, wireFresh, fresh.seq)).toBeGreaterThan(0);
        expect(page.holdsOfSeq(fresh.seq), "a fresh event of the same kind holds once").toBe(beatsOf(sport, wireFresh, fresh.seq));
        drove(host, row.matrix, "W window re-entry");
      });
    }

    it("F1: a FOLD fallback keeps the hold and drops nothing; recovery holds nothing twice", async () => {
      drawsMoment(sport);
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const nbBeats = beatsOf(sport, wireA, nb.seq);
      const subBeats = beatsOf(sport, wireA, sub.seq);
      const idNb = firstId(sport, wireA, nb.seq);
      await page.read(wireA);
      await page.until("the neighbour is on hold", () => onHold(page, idNb));
      const fell = fellBackSnapshot(wireA, ["fold"]);
      expect(fell.fellBack, "the answer names the fold").toEqual(["fold"]);
      expect(fell.recent, "and its window is empty").toEqual([]);
      await page.read(fell);
      await page.until("the neighbour is on hold", () => onHold(page, idNb));
      await page.read(wireA); // recovery
      await page.watch(QUIET_MS);
      await page.idle();
      expect(page.holdsOfSeq(nb.seq), "the held moment kept its beats, each once").toBe(nbBeats);
      expect(page.holdsOfSeq(sub.seq), "the queued one was not dropped, and holds once after recovery").toBe(subBeats);
      drove(host, row.matrix, "F1 fold fallback");
    });

    it("F2: a WINDOW fallback on the read that carries the undo leaves the queued slab in place (nothing pulled)", async () => {
      drawsMoment(sport);
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const subBeats = beatsOf(sport, wireA, sub.seq);
      const idNb = firstId(sport, wireA, nb.seq);
      await page.read(wireA);
      await page.until("the neighbour is on hold", () => onHold(page, idNb));
      rig.voidOf(sub);
      const fell = fellBackSnapshot(route(rig), ["window"]);
      expect(fell.fellBack, "the answer names the window").toEqual(["window"]);
      expect(fell.recent, "and carries no window").toEqual([]);
      await page.read(fell);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "no evidence of the undo on that read: the queued slab airs").toBe(subBeats);
      drove(host, row.matrix, "F2 window fallback keeps");
    });

    it("F3: …and the NEXT known read pulls it (the window comes back)", async () => {
      drawsMoment(sport);
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const idNb = firstId(sport, wireA, nb.seq);
      await page.read(wireA);
      await page.until("the neighbour is on hold", () => onHold(page, idNb));
      rig.voidOf(sub);
      const known = route(rig);
      await page.read(fellBackSnapshot(known, ["window"]));
      await page.read(known);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "the known read pulled it before it aired").toBe(0);
      drove(host, row.matrix, "F3 window fallback then known read pulls");
    });

    it("F4: the pair — the same absence on a KNOWN read pulls at once", async () => {
      drawsMoment(sport);
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const idNb = firstId(sport, wireA, nb.seq);
      await page.read(wireA);
      await page.until("the neighbour is on hold", () => onHold(page, idNb));
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.idle();
      expect(page.holdsOfSeq(sub.seq)).toBe(0);
      drove(host, row.matrix, "F4 known read pulls (pair)");
    });

    it("F5: a re-served OLDER answer changes nothing", async () => {
      drawsMoment(sport);
      const rig = row.make(true);
      const mountWire = route(rig);
      const page = await mount(rig, host, mountWire);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const nbBeats = beatsOf(sport, wireA, nb.seq);
      const subBeats = beatsOf(sport, wireA, sub.seq);
      await page.read(wireA);
      await page.until("something is on air", () => page.onAir() !== null);
      expect(mountWire.lastSeq, "premise: the stale answer is older").toBeLessThan(wireA.lastSeq!);
      await page.read(mountWire);
      await page.idle();
      expect([page.holdsOfSeq(nb.seq), page.holdsOfSeq(sub.seq)], "nothing was pulled or replayed by the staler read").toEqual([nbBeats, subBeats]);
      drove(host, row.matrix, "F5 stale read");
    });

    it("F6: the driver's `staleRead()` between any two steps (an undo, then a stale read) changes nothing", async () => {
      drawsMoment(sport);
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const idNb = firstId(sport, wireA, nb.seq);
      const nbBeats = beatsOf(sport, wireA, nb.seq);
      await page.read(wireA);
      await page.until("the neighbour is on hold", () => onHold(page, idNb));
      rig.voidOf(sub);
      await page.read(route(rig)); // the undo, read
      const heldBefore = page.heldIds().length;
      await page.staleRead(); // the answer from BEFORE the undo is served once more: the voided subject is back in its window
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "the stale answer does not bring the undone slab back").toBe(0);
      expect(page.holdsOfSeq(nb.seq), "and the moment ahead is held exactly its beats").toBe(nbBeats);
      expect(page.heldIds().length, "no new hold on a stale read").toBeGreaterThanOrEqual(heldBefore);
      drove(host, row.matrix, "F6 staleRead verb");
    });

    it("S1: after the undo the route's answer EQUALS the twin's that never had the event (both known reads)", async () => {
      const rig = row.make(true);
      row.neighbour(rig);
      const sub = row.rec(rig);
      const oth = row.other!(rig);
      const withEvent = route(rig);
      rig.voidOf(sub);
      const voided = route(rig);
      const twin = row.make(true);
      row.neighbour(twin);
      row.other!(twin);
      const twinWire = route(twin);
      for (const w of [withEvent, voided, twinWire]) {
        expect(w.fellBack, "a KNOWN read").toBeUndefined();
        expect(w.lastSeq, "a folded read").toBeGreaterThan(0);
      }
      expect(voided.lastSeq, "the voided ledger is longer than its twin: the equality below is modulo positions").toBeGreaterThan(twinWire.lastSeq!);
      expect(canon(withEvent), "the event HAD an effect (so equality after the undo is not vacuous)").not.toEqual(canon(twinWire));
      expect(canon(voided), "after the undo the answer is the twin's").toEqual(canon(twinWire));
      expect(oth.seq).toBeGreaterThan(sub.seq);
      drove(host, row.matrix, "S1 state: the twin");
    });

    it("S2: after the re-record the answer equals the twin that has the event", async () => {
      const rig = row.make(true);
      row.neighbour(rig);
      const sub1 = row.rec(rig);
      const oth = row.other!(rig);
      rig.voidOf(sub1);
      const sub2 = row.rec(rig);
      const redone = route(rig);
      const twin = row.make(true);
      row.neighbour(twin);
      row.other!(twin);
      row.rec(twin);
      expect(redone.fellBack).toBeUndefined();
      expect(canon(redone)).toEqual(canon(route(twin)));
      expect(sub2.seq).toBeGreaterThan(oth.seq);
      drove(host, row.matrix, "S2 state: the re-record");
    });
  });
});

// ── 2. chess: boardgame.result — the match-deciding event, so no moment queues ahead of it or behind it ─────────────────────────
const chessRig = (): LedgerRig => {
  const rig = newLedger("boardgame", { cfg: { variant: "classical" } });
  rig.add("core.start", {});
  return rig;
};
/** A decisive and a drawn result, the methods read off the ENGINE's own lists (never typed): `first`, and a `redo` with the next method. */
const RESULTS = [
  { name: "decisive", first: { winner: HOME, method: DECISIVE_METHODS[0] }, redo: { winner: HOME, method: DECISIVE_METHODS[1] } },
  { name: "drawn", first: { winner: null, method: DRAWN_METHODS[0] }, redo: { winner: null, method: DRAWN_METHODS[1] } },
] as const;

describe.each(HOSTS)("chess H5u — host=%s", (host) => {
  describe.each(RESULTS)("$name result", (res) => {
    const row = `chess | ${res.name} result`;
    it("CH1: undone ON AIR → out within a fold, then re-recorded → the new seq airs once; the answer equals the twin's in both states", async () => {
      drawsMoment("boardgame");
      const rig = chessRig();
      const page = await mount(rig, host);
      const sub = rig.add("boardgame.result", res.first);
      const wireA = route(rig);
      const id = firstId("boardgame", wireA, sub.seq);
      await page.read(wireA);
      await page.until("the result is on hold", () => onHold(page, id));
      rig.voidOf(sub);
      const voided = route(rig);
      await page.read(voided);
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "the pulled slab is out within a fold").not.toBe(id);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "it held once, and never again").toBe(1);
      expect(canon(voided), "the undo restores the live match: the answer is the twin's that never had a result").toEqual(canon(route(chessRig())));
      const sub2 = rig.add("boardgame.result", res.redo);
      const redone = route(rig);
      expect(sub2.seq, "a redo is a NEW seq (P18)").toBeGreaterThan(sub.seq);
      await page.read(redone);
      await page.idle();
      expect(page.holdsOfSeq(sub2.seq), "the redo airs once").toBe(beatsOf("boardgame", redone, sub2.seq));
      const twin = chessRig();
      twin.add("boardgame.result", res.redo);
      expect(canon(redone), "after the re-record the answer is the twin that has the result").toEqual(canon(route(twin)));
      drove(host, row, "CH1 on air + redo + twins");
    });

    it("CH2: undone AFTER it rode out → never replayed; the re-record airs once", async () => {
      drawsMoment("boardgame");
      const rig = chessRig();
      const page = await mount(rig, host);
      const sub = rig.add("boardgame.result", res.first);
      const wireA = route(rig);
      const beats = beatsOf("boardgame", wireA, sub.seq);
      await page.read(wireA);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "premise: it rode out").toBe(beats);
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub.seq), "the undone moment never replays").toBe(beats);
      const sub2 = rig.add("boardgame.result", res.redo);
      const wireC = route(rig);
      await page.read(wireC);
      await page.idle();
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub2.seq), "the re-record airs once, and still once after the window is re-sent").toBe(beatsOf("boardgame", wireC, sub2.seq));
      expect(page.holdsOfSeq(sub.seq), "the undone one never again").toBe(beats);
      drove(host, row, "CH2 finished");
    });

    it("CH3: undo and redo in ONE read → the old slab is pulled and the new seq airs once", async () => {
      drawsMoment("boardgame");
      const rig = chessRig();
      const page = await mount(rig, host);
      const sub1 = rig.add("boardgame.result", res.first);
      const wireA = route(rig);
      const id = firstId("boardgame", wireA, sub1.seq);
      await page.read(wireA);
      await page.until("the result is on hold", () => onHold(page, id));
      rig.voidOf(sub1);
      const sub2 = rig.add("boardgame.result", res.redo);
      const wireB = route(rig);
      await page.read(wireB);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub1.seq), "the old slab held once and was pulled").toBe(1);
      expect(page.holdsOfSeq(sub2.seq), "the new seq airs once").toBe(beatsOf("boardgame", wireB, sub2.seq));
      drove(host, row, "CH3 undo+redo in one read");
    });

    it("CH4: a page MOUNTED after the result airs nothing; its undo and re-record airs the new seq once", async () => {
      drawsMoment("boardgame");
      const rig = chessRig();
      const sub1 = rig.add("boardgame.result", res.first);
      const wireA = route(rig);
      const page = await mount(rig, host, wireA);
      await page.read(wireA);
      await page.watch(QUIET_MS);
      expect(page.heldIds().length, "a result at the mount baseline airs nothing").toBe(0);
      rig.voidOf(sub1);
      await page.read(route(rig));
      await page.watch(QUIET_MS);
      expect(page.heldIds().length, "the undone one never airs").toBe(0);
      const sub2 = rig.add("boardgame.result", res.redo);
      const wireC = route(rig);
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub2.seq), "the re-record airs once").toBe(beatsOf("boardgame", wireC, sub2.seq));
      drove(host, row, "CH4 mounted after");
    });

    it("CH5: a WINDOW fallback on the read that carries the undo leaves the held result on air; the NEXT known read pulls it (the pair)", async () => {
      drawsMoment("boardgame");
      const rig = chessRig();
      const page = await mount(rig, host);
      const sub = rig.add("boardgame.result", res.first);
      const wireA = route(rig);
      const id = firstId("boardgame", wireA, sub.seq);
      await page.read(wireA);
      await page.until("the result is on hold", () => onHold(page, id));
      rig.voidOf(sub);
      const known = route(rig);
      const fell = fellBackSnapshot(known, ["window"]);
      expect(fell.recent, "the window fell back").toEqual([]);
      await page.read(fell);
      expect(onHold(page, id), "no evidence of the undo on that read: the slab stays on air").toBe(true);
      await page.read(known);
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "the next known read pulls it").not.toBe(id);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq)).toBe(1);
      drove(host, row, "CH5 window fallback then known read");
    });
  });

  it("CH6: QUEUED is unreachable for chess — the result is the registry's ONLY chess rule and a decided match refuses a second one", () => {
    drawsMoment("boardgame");
    expect(Object.keys(MOMENT_RULES.boardgame!), "the only moment rule chess has").toEqual(["boardgame.result"]);
    const rig = chessRig();
    rig.add("boardgame.result", RESULTS[0].first);
    let refused = false;
    try {
      rig.add("boardgame.result", RESULTS[0].redo);
    } catch {
      refused = true;
      rig.events.pop(); // a refused add is pushed before its strict fold (the rig's own order): drop it so the rig stays honest
    }
    expect(refused, "a second result against a decided match is refused by the strict fold: nothing can queue behind a result").toBe(true);
    drove(host, "chess | result", "CH6 queued unreachable");
  });

  describe("a Correct of the result (R56, R58)", () => {
    const NO_METHOD = { winner: HOME } as const;
    it("CH7: a Correct ADDING the method keeps the id: on air → the face updates, holds its full hold, never pulled; finished → nothing airs; the tally never doubles", async () => {
      drawsMoment("boardgame");
      for (const timing of ["on air", "finished"] as const) {
        const rig = chessRig();
        const page = await mount(rig, host);
        const sub = rig.add("boardgame.result", NO_METHOD);
        const offer = padOffer(rig, sub, "method");
        if (offer === null) {
          SKIPPED.set("chess | result Correct adds the method", "the boardgame dock offers no method chip on a result without one");
          return;
        }
        const wireA = route(rig);
        const id = firstId("boardgame", wireA, sub.seq);
        const before = ruleFace("boardgame", wireA, sub.seq);
        await page.read(wireA);
        if (timing === "on air") await page.until("the result is on hold", () => onHold(page, id));
        else await page.idle();
        const heldBefore = page.holds(id);
        expect(heldBefore, `${timing}: premise`).toBe(1);
        const faceBefore = faceOf(page);
        const repl = correct(rig, sub, offer.payload);
        const wireB = route(rig);
        expect(wireB.recent!.filter((e) => e.type === "boardgame.result").map((e) => [e.seq, e.rootSeq]), `${timing}: ONE result in the window, rooted at the original's seq (R56)`).toEqual([[repl.seq, sub.seq]]);
        const after = ruleFace("boardgame", wireB, sub.seq);
        expect(after, `${timing}: the Correct changed the face (the row is not vacuous)`).not.toEqual(before);
        expect(firstId("boardgame", wireB, sub.seq), `${timing}: the same moment id`).toBe(id);
        await page.read(wireB);
        if (timing === "on air") {
          await page.watch(2 * 100);
          expect(onHold(page, id), "on air: never pulled, still holding (no out then in)").toBe(true);
          const faceAfter = faceOf(page);
          expect(faceAfter, "on air: the face is drawn").not.toBeNull();
          expect(`${faceAfter!.headline}|${faceAfter!.line}`, "on air: the face updated in place").not.toBe(`${faceBefore!.headline}|${faceBefore!.line}`);
          expect(faceAfter!.kind, "on air: the rules' own kind").toBe(after.kind);
          expect(page.log.filter((e) => e.id === id).map((e) => e.phase), "one in, one hold so far: the id was never re-entered").toEqual(["in", "hold"]);
          const heldAt = page.log.filter((e) => e.id === id && e.phase === "hold").at(-1)!.at;
          await page.idle();
          const out = page.log.find((e) => e.id === id && e.phase !== "hold" && e.phase !== "in" && e.at > heldAt)?.at ?? Date.now();
          expect(out - heldAt, "on air: its FULL hold").toBeGreaterThanOrEqual(OVERLAY_MOMENT_HOLD_MS - TOLERANCE_MS);
        } else {
          await page.watch(QUIET_MS);
          expect(page.heldIds().length, "finished: nothing airs").toBe(heldBefore);
        }
        expect(page.holds(id), `${timing}: it held once, never again`).toBe(1);
        expect(page.holdsOfSeq(repl.seq), `${timing}: the replacement's own seq never airs`).toBe(0);
        const twin = chessRig();
        twin.add("boardgame.result", offer.payload);
        expect(canon(wireB), `${timing}: the answer is the replacement-only twin's (one result, never two)`).toEqual(canon(route(twin)));
        pages.pop()!.unmount();
      }
      drove(host, "chess | result", "CH7 Correct adds the method");
    });

    it("CH8: a Correct that turns the win into a DRAW (R58) — offered by the pad or named unreachable", () => {
      drawsMoment("boardgame");
      const rig = chessRig();
      const sub = rig.add("boardgame.result", { winner: HOME, method: DECISIVE_METHODS[0] });
      const offer = padOffer(rig, sub, "winner", (_id, mutated) => mutated.winner === null);
      if (offer === null) {
        SKIPPED.set("chess | result Correct win → draw", "a COMPLETE result is not a partial dock answer: the pad's Correct path offers only a missing detail, never a changed winner");
      }
      expect(offer === null, "the pad's own answer, recorded (a change here is a finding, not a failure to force)").toBe(true);
      drove(host, "chess | result", "CH8 win → draw named");
    });
  });
});

// ── 3. carrom BOARD n (R52, C14): the one POSITION-keyed id, `<game*1000+board>:board` ────────────────────────────────────────
const bid = (game: number, board: number): string => {
  const key = carromBoardKey(game, board);
  if (key === null) throw new Error(`premise: no BOARD key for game ${game} board ${board}`);
  return `${key}:board`;
};
type BoardSpec = readonly [side: CarromSide, coins: number, opts?: { queenTo?: CarromSide | null; breaker?: string; queenBy?: string }];
const bank = (rig: LedgerRig, [side, coins, opts]: BoardSpec): FoldEnvelope => bankBoard(rig, side, coins, opts);
const bankAll = (rig: LedgerRig, specs: BoardSpec[]): FoldEnvelope[] => specs.map((spec) => bank(rig, spec));
/** Game 1 in five boards, the fifth closing it for HOME (27 v 13): no board before it closes anything. */
const G1_FIVE: BoardSpec[] = [[HOME, COINS_MAX], [AWAY, COINS_MAX], [AWAY, 4], [HOME, COINS_MAX], [HOME, COINS_MAX]];
/** Game 1 in five boards where board 3 is the WINNER's: take it away and game 1 no longer closes (27 → 18 v 18). */
const G1_FIVE_W: BoardSpec[] = [[AWAY, COINS_MAX], [HOME, COINS_MAX], [HOME, COINS_MAX], [AWAY, COINS_MAX], [HOME, COINS_MAX]];
const boardIdsOf = (wire: OverlayLiveData): string[] => momentsFor("carrom", wire.recent ?? [], 0, (k) => k, SIDE_SHORTS).filter((m) => m.kind === "board").map(momentIdOf);
const closesGame = (wire: OverlayLiveData, seq: number): boolean => wire.recent!.find((e) => e.seq === seq)?.derived?.carromGame !== undefined;
async function play(page: Page, rig: LedgerRig): Promise<OverlayLiveData> {
  const w = route(rig);
  await page.read(w);
  await page.idle();
  return w;
}
/** A started carrom page with `n` boards of `script` banked BEFORE the mount (the baseline), or mounted first (n = 0). */
async function carromPage(host: Host, cfg: Record<string, unknown> = {}): Promise<{ rig: LedgerRig; page: Page }> {
  drawsMoment("carrom");
  const rig = carromRig(cfg);
  return { rig, page: await mount(rig, host) };
}
/** The time a held slab stayed on its hold, from the page's own log: the entry into `hold` to the next change. */
function heldFor(page: Page, id: string): number {
  const i = page.log.map((e, n) => (e.id === id && e.phase === "hold" ? n : -1)).filter((n) => n >= 0).at(-1);
  if (i === undefined) throw new Error(`premise: ${id} never held`);
  const next = page.log[i + 1];
  return (next?.at ?? Date.now()) - page.log[i]!.at;
}

describe.each(HOSTS)("carrom BOARD n H5u (R52, R55, R56, R58) — host=%s", (host) => {
  const row = "carrom | BOARD n (derived.carromBoard)";

  it("BN1: a new board airs once — game 1's boards, game 2's BOARD 1 (2001 ≠ 1001) and game 3's BOARD 1 (3001)", async () => {
    const { rig, page } = await carromPage(host);
    const g1 = [0, 1, 2].map(() => bank(rig, [HOME, COINS_MAX]));
    const w1 = await play(page, rig);
    expect([g1[0], g1[1], g1[2]].map((b) => closesGame(w1, b!.seq)), "premise: boards 1-2 close nothing, board 3 closes game 1").toEqual([false, false, true]);
    expect([page.holds(bid(1, 1)), page.holds(bid(1, 2)), page.holds(bid(1, 3))], "game 1: BOARD 1 and 2 once; the closer stages GAME 1 WON, never BOARD 3").toEqual([1, 1, 0]);
    expect(slabHoldsOfSeq(page, g1[2]!.seq), "GAME 1 WON holds once").toBe(1);
    const g2 = bank(rig, [AWAY, 4]);
    const w2 = await play(page, rig);
    expect(closesGame(w2, g2.seq), "premise: game 2's board 1 closes nothing").toBe(false);
    expect(bid(2, 1), "the key carries the GAME").not.toBe(bid(1, 1));
    expect([page.holds(bid(2, 1)), page.holds(bid(1, 1))], "game 2's BOARD 1 airs once although game 1 had a BOARD 1").toEqual([1, 1]);
    bankAll(rig, [[AWAY, COINS_MAX], [AWAY, COINS_MAX], [AWAY, COINS_MAX]]); // game 2 → AWAY (31 v 0), games 1-1
    const w3 = await play(page, rig);
    expect(w3.summary?.headline, "premise: the match is open (a third game is to be played)").toBeDefined();
    const g3 = bank(rig, [HOME, 4]);
    const w4 = await play(page, rig);
    expect(closesGame(w4, g3.seq), "premise: game 3's board 1 closes nothing").toBe(false);
    expect([page.holds(bid(3, 1)), page.holds(bid(1, 1)), page.holds(bid(2, 1))], "game 3's BOARD 1 airs once").toEqual([1, 1, 1]);
    expect(slabHeld(page).filter((id) => id.endsWith(":board")), "every BOARD slab held exactly once (no id twice)").toEqual([bid(1, 1), bid(1, 2), bid(2, 1), bid(2, 2), bid(2, 3), bid(3, 1)]);
    drove(host, row, "BN1 a new board airs once");
  });

  it("BN2: a Correct after the slab FINISHED is silent — breaker, then queenBy; the wire carries the coverer after; a NEW board holds once (the re-air row)", async () => {
    const { rig, page } = await carromPage(host);
    const b1 = bank(rig, [HOME, 4, { queenTo: HOME }]);
    const w1 = await play(page, rig);
    expect(closesGame(w1, b1.seq), "premise: the board closes nothing").toBe(false);
    expect(page.holds(bid(1, 1)), "premise: it aired once").toBe(1);
    const entry = (w: OverlayLiveData) => w.recent!.find((e) => e.type === "carrom.board.summary")!;
    expect(entry(w1).payload.person, "before the queenBy Correct the wire names no coverer").toBeUndefined();
    const o1 = padOffer(rig, b1, "breaker");
    if (o1 === null) {
      SKIPPED.set("carrom | BN2 breaker Correct", "the carrom dock offers no breaker chip on this board");
      return;
    }
    const c1 = correct(rig, b1, o1.payload);
    await play(page, rig);
    expect(page.holds(bid(1, 1)), "a Correct adding the breaker is silent").toBe(1);
    const o2 = padOffer(rig, c1, "queenBy");
    if (o2 === null) {
      SKIPPED.set("carrom | BN2 queenBy Correct", "the carrom dock offers no queenBy chip on a board with a queen");
      return;
    }
    const c2 = correct(rig, c1, o2.payload);
    const w3 = await play(page, rig);
    expect(page.holds(bid(1, 1)), "…and so is the queenBy Correct: holds = 1 across both").toBe(1);
    expect(entry(w3).payload.person, "the served wire carries the coverer's name after the queenBy Correct").toBeDefined();
    expect(entry(w3).rootSeq, "the replacement is rooted at the original (R56)").toBe(b1.seq);
    expect(c2.seq).toBeGreaterThan(c1.seq);
    bank(rig, [AWAY, 4]);
    await play(page, rig);
    expect([page.holds(bid(1, 2)), page.holds(bid(1, 1))], "pair: a NEW board after it holds once; the corrected one still once").toEqual([1, 1]);
    drove(host, row, "BN2 Correct after finished is silent");
  });

  it("BN3: a Correct while QUEUED → the id stays listed, holds once; ON AIR → never pulled, holds its FULL hold (pair: BN4's take back is dropped / pulled)", async () => {
    // queued
    const q = await carromPage(host);
    const q1 = bank(q.rig, [HOME, 4]);
    const q2 = bank(q.rig, [AWAY, 4]);
    const wq = route(q.rig);
    await q.page.read(wq);
    await q.page.until("board 1 is on hold", () => onHold(q.page, bid(1, 1)));
    expect(q.page.holds(bid(1, 2)), "premise: board 2 is queued behind it").toBe(0);
    const oq = padOffer(q.rig, q2, "breaker");
    if (oq === null) {
      SKIPPED.set("carrom | BN3 Correct while queued", "the carrom dock offers no breaker chip");
      return;
    }
    correct(q.rig, q2, oq.payload);
    const wq2 = route(q.rig);
    await q.page.read(wq2);
    await q.page.idle();
    expect([q.page.holds(bid(1, 1)), q.page.holds(bid(1, 2))], "queued: the Correct leaves the id listed — board 2 holds once").toEqual([1, 1]);
    expect(wq2.recent!.filter((e) => e.type === "carrom.board.summary").map((e) => e.rootSeq ?? e.seq), "one board 2, rooted at the original").toEqual([q1.seq, q2.seq]);
    // on air
    const a = await carromPage(host);
    const a1 = bank(a.rig, [HOME, 4]);
    await a.page.read(route(a.rig));
    await a.page.until("board 1 is on hold", () => onHold(a.page, bid(1, 1)));
    const oa = padOffer(a.rig, a1, "breaker");
    correct(a.rig, a1, oa!.payload);
    await a.page.read(route(a.rig));
    expect(a.page.onAir()?.id, "on air: a Correct never pulls it").toBe(bid(1, 1));
    await a.page.idle();
    expect(a.page.holds(bid(1, 1)), "on air: it held once").toBe(1);
    expect(heldFor(a.page, bid(1, 1)), "on air: its FULL hold").toBeGreaterThanOrEqual(OVERLAY_MOMENT_HOLD_MS - TOLERANCE_MS);
    // the pair: a take back at the same timing is pulled
    const p = await carromPage(host);
    const p1 = bank(p.rig, [HOME, 4]);
    await p.page.read(route(p.rig));
    await p.page.until("board 1 is on hold", () => onHold(p.page, bid(1, 1)));
    p.rig.voidOf(p1);
    await p.page.read(route(p.rig));
    await p.page.watch(FOLD_MS + TOLERANCE_MS);
    expect(p.page.onAir()?.id, "pair: a take back at the same timing pulls it").not.toBe(bid(1, 1));
    drove(host, row, "BN3 Correct queued / on air");
  });

  it("BN4: take back then re-record — queued dropped; on air pulled; finished + a read + re-record holds once; ONE read does not re-air; take back alone airs nothing", async () => {
    // queued → dropped
    const q = await carromPage(host);
    bank(q.rig, [HOME, 4]);
    const q2 = bank(q.rig, [AWAY, 4]);
    await q.page.read(route(q.rig));
    await q.page.until("board 1 is on hold", () => onHold(q.page, bid(1, 1)));
    q.rig.voidOf(q2);
    await q.page.read(route(q.rig));
    await q.page.idle();
    expect([q.page.holds(bid(1, 1)), q.page.holds(bid(1, 2))], "queued: dropped, the one ahead finishes").toEqual([1, 0]);
    // finished → a read → re-record holds once
    const f = await carromPage(host);
    const f1 = bank(f.rig, [HOME, 4]);
    await play(f.page, f.rig);
    f.rig.voidOf(f1);
    const wv = await play(f.page, f.rig);
    expect(boardIdsOf(wv), "premise: the take back left no board in the window").toEqual([]);
    expect(slabHeld(f.page).length, "take back alone: nothing new airs").toBe(1);
    bank(f.rig, [HOME, 4]);
    await play(f.page, f.rig);
    expect(f.page.holds(bid(1, 1)), "finished, a read, then the re-record: the position fell below the key, so it holds once more (the cricket redo ruling)").toBe(2);
    // ONE read (bus held): not re-aired
    const o = await carromPage(host);
    const o1 = bank(o.rig, [HOME, 4]);
    await play(o.page, o.rig);
    o.rig.voidOf(o1);
    bank(o.rig, [HOME, 4]);
    await play(o.page, o.rig);
    expect(o.page.holds(bid(1, 1)), "take back + re-record inside ONE read: no known read saw the position fall → not re-aired (cricket's row 3), pinned").toBe(1);
    drove(host, row, "BN4 take back then re-record");
  });

  it("BN5: the activity Void of an EARLIER board (not the newest) — its key is forgotten, the survivors stay silent, the next board airs once; mid-match mount pinned", async () => {
    const { rig, page } = await carromPage(host);
    const bs = bankAll(rig, [[HOME, 4], [AWAY, 4], [HOME, 4], [AWAY, 4]]);
    await play(page, rig);
    expect([1, 2, 3, 4].map((n) => page.holds(bid(1, n))), "premise: boards 1-4 each aired once").toEqual([1, 1, 1, 1]);
    rig.voidOf(bs[1]!);
    const wv = await play(page, rig);
    expect(boardIdsOf(wv), "the survivors renumber 1-3").toEqual([bid(1, 1), bid(1, 2), bid(1, 3)]);
    expect([1, 2, 3, 4].map((n) => page.holds(bid(1, n))), "nothing re-airs: the survivors' ids were all seen").toEqual([1, 1, 1, 1]);
    bank(rig, [HOME, 4]);
    await play(page, rig);
    expect(page.holds(bid(1, 4)), "`1004:board` was forgotten (the position fell to 1003), so the next new board airs it once more").toBe(2);
    // mid-match mount: a page that never saw boards 1-4
    const m = drove; void m;
    const rig2 = carromRig();
    const old = bankAll(rig2, [[HOME, 4], [AWAY, 4], [HOME, 4], [AWAY, 4]]);
    const page2 = await mount(rig2, host);
    bank(rig2, [HOME, 4]);
    await play(page2, rig2);
    expect(page2.holds(bid(1, 5)), "premise: the post-mount board aired as board 5").toBe(1);
    rig2.voidOf(old[1]!);
    await play(page2, rig2);
    expect(page2.holds(bid(1, 4)), "a void of a board OLDER than the mount re-airs the post-mount board under its new number (skip-rare), pinned at 1").toBe(1);
    drove(host, row, "BN5 earlier board voided");
  });

  it("BN5b: the same void across a game boundary — a loser's board 3 voided: game 2's ids unchanged, nothing airs (0); the winner's board 3: GAME 1 WON never re-aired, game 2's boards air late as 1005/1006 once each (2)", async () => {
    // (i) board 3 won by game 1's LOSER: game 1 still closes, at its new board 4
    const i = await carromPage(host);
    const gi = G1_FIVE.map((s) => bank(i.rig, s));
    const g2a = bank(i.rig, [AWAY, 4]);
    const g2b = bank(i.rig, [HOME, 4]);
    await play(i.page, i.rig);
    const idsBefore = slabHeld(i.page);
    expect([i.page.holds(bid(2, 1)), i.page.holds(bid(2, 2))], "premise: game 2's boards 1 and 2 aired").toEqual([1, 1]);
    i.rig.voidOf(gi[2]!);
    const wi = route(i.rig);
    expect(closesGame(wi, gi[4]!.seq), "premise (from the fold): game 1 STILL closes, at its new board 4").toBe(true);
    expect(detailThrough(i.rig, i.rig.events.at(-1)!.seq).map((g) => g.boards.length), "premise: game 1 now has four boards").toEqual([4, 2]);
    await i.page.read(wi);
    await i.page.idle();
    expect(slabHeld(i.page), "(i) nothing airs (pinned at 0): game 2's 2001/2002 keep their ids, GAME 1 WON is the same ledger id").toEqual(idsBefore);
    expect([g2a.seq, g2b.seq].length).toBe(2);
    // (ii) board 3 won by game 1's WINNER: game 1 no longer closes
    const ii = await carromPage(host);
    const gii = G1_FIVE_W.map((s) => bank(ii.rig, s));
    bank(ii.rig, [AWAY, 4]);
    bank(ii.rig, [HOME, 4]);
    await play(ii.page, ii.rig);
    const gameWon = firstId("carrom", route(ii.rig), gii[4]!.seq);
    expect(ii.page.holds(gameWon), "premise: GAME 1 WON aired once").toBe(1);
    const before = slabHeld(ii.page).length;
    ii.rig.voidOf(gii[2]!);
    const wii = route(ii.rig);
    expect(wii.recent!.some((e) => e.derived?.carromGame !== undefined), "premise (from the fold): no game closes any more").toBe(false);
    expect(detailThrough(ii.rig, ii.rig.events.at(-1)!.seq).map((g) => g.boards.length), "premise: game 1 holds all six surviving boards (its 4 + game 2's 2)").toEqual([6]);
    await ii.page.read(wii);
    await ii.page.idle();
    expect(ii.page.holds(gameWon), "(ii) GAME 1 WON is never re-aired").toBe(1);
    const late = slabHeld(ii.page).slice(before);
    expect(late, "(ii) game 2's boards move into game 1 as boards 5-6 and air late, once each (skip-rare, pinned at 2)").toEqual([bid(1, 5), bid(1, 6)]);
    drove(host, row, "BN5b void across a game boundary");
  });

  it("BN6: never both boards (R55, no-DB half) — an atomic Correct served in ONE read never doubles the tally or stages a next-key BOARD; the pre-R55 split order does (the pair)", async () => {
    // atomic
    const { rig, page } = await carromPage(host);
    bank(rig, [HOME, 4]);
    const b2 = bank(rig, [AWAY, 4]);
    await play(page, rig);
    const offer = padOffer(rig, b2, "breaker");
    if (offer === null) {
      SKIPPED.set("carrom | BN6 Correct of a board", "the carrom dock offers no breaker chip");
      return;
    }
    const heldBefore = slabHeld(page).length;
    const readsBefore = page.reads;
    const w0 = route(rig);
    correct(rig, b2, offer.payload);
    const w1 = route(rig);
    await page.read(w1);
    await page.watch(QUIET_MS);
    expect(page.reads - readsBefore, "reads counted (anti-vacuity)").toBeGreaterThan(0);
    expect(boardIdsOf(w1).length, "the served board count never rises").toBe(boardIdsOf(w0).length);
    expect(page.log.filter((e) => e.id === bid(1, 3)), "no read stages a next-key BOARD slab (in ANY phase: a slab pulled before its hold still showed the doubled board)").toEqual([]);
    expect(slabHeld(page).length, "nothing new enters hold").toBe(heldBefore);
    expect(JSON.stringify(w1.summary?.perSide), "the tally is the replacement's alone").toBe(JSON.stringify(w0.summary?.perSide));
    // the pair: the pre-R55 order (a plain re-append, a read, then the void)
    const p = await carromPage(host);
    bank(p.rig, [HOME, 4]);
    const p2 = bank(p.rig, [AWAY, 4]);
    await play(p.page, p.rig);
    const heldP = slabHeld(p.page).length;
    p.rig.add(p2.type, p2.payload); // the replacement, WITHOUT its void: the read between sees both
    const between = await play(p.page, p.rig);
    expect(boardIdsOf(between).length, "PAIR: the split order shows a third board").toBe(3);
    expect(p.page.log.some((e) => e.id === bid(1, 3)), "PAIR: …which stages a next-key BOARD slab (the doubled score the Correct must never show)").toBe(true);
    expect(p.page.holds(bid(1, 3)), "PAIR: …and it holds once").toBe(1);
    expect(slabHeld(p.page).length, "PAIR: …and a new hold enters").toBe(heldP + 1);
    drove(host, row, "BN6 never both boards");
  });

  it("BN7: fallback reads — window fallback after the slab finished then recovery → not re-aired; on air → it holds; a fold fallback between take back and re-record → not re-aired; with a known read between → holds once", async () => {
    // after finished
    const a = await carromPage(host);
    bank(a.rig, [HOME, 4]);
    const wa = await play(a.page, a.rig);
    const fell = fellBackSnapshot(wa, ["window"]);
    expect(fell.recent, "premise: the window fell back, the route's `recent` is empty").toEqual([]);
    await a.page.read(fell);
    await a.page.watch(QUIET_MS);
    await a.page.read(wa);
    await a.page.watch(QUIET_MS);
    expect(a.page.holds(bid(1, 1)), "after finished: the fallback's position was null, not below → recovery does not re-air").toBe(1);
    // while on air
    const o = await carromPage(host);
    bank(o.rig, [HOME, 4]);
    const wo = route(o.rig);
    await o.page.read(wo);
    await o.page.until("board 1 is on hold", () => onHold(o.page, bid(1, 1)));
    await o.page.read(fellBackSnapshot(wo, ["window"]));
    expect(onHold(o.page, bid(1, 1)), "on air: a window fallback does not pull it").toBe(true);
    await o.page.idle();
    expect(o.page.holds(bid(1, 1))).toBe(1);
    // a finished board taken back, a FOLD fallback read, then the re-record
    const f = await carromPage(host);
    const f1 = bank(f.rig, [HOME, 4]);
    await play(f.page, f.rig);
    f.rig.voidOf(f1);
    const wf = route(f.rig);
    const fold = fellBackSnapshot(wf, ["fold"]);
    expect(fold.fellBack).toEqual(["fold"]);
    await f.page.read(fold);
    bank(f.rig, [HOME, 4]);
    await play(f.page, f.rig);
    expect(f.page.holds(bid(1, 1)), "no KNOWN read saw the count fall → the id was never forgotten → the re-record does not air").toBe(1);
    // pair: with a known read between
    const k = await carromPage(host);
    const k1 = bank(k.rig, [HOME, 4]);
    await play(k.page, k.rig);
    k.rig.voidOf(k1);
    await k.page.read(fellBackSnapshot(route(k.rig), ["fold"]));
    await play(k.page, k.rig); // a KNOWN read between: the position fell
    bank(k.rig, [HOME, 4]);
    await play(k.page, k.rig);
    expect(k.page.holds(bid(1, 1)), "pair: with a known read between, the re-record holds once more").toBe(2);
    drove(host, row, "BN7 fallback reads");
  });

  it("BN8: undo and redo across the game boundary — (i) game 2's BOARD 1; (ii) game 1's closer re-recorded NOT closing; (iii) re-recorded closing again; (iv) the pair", async () => {
    // (i) game 2's BOARD 1 taken back, a read, re-recorded
    const i = await carromPage(host);
    G1_FIVE.forEach((s) => bank(i.rig, s));
    const i1 = bank(i.rig, [AWAY, 4]);
    await play(i.page, i.rig);
    expect(i.page.holds(bid(2, 1)), "premise: game 2's BOARD 1 aired").toBe(1);
    i.rig.voidOf(i1);
    await play(i.page, i.rig);
    bank(i.rig, [AWAY, 4]);
    await play(i.page, i.rig);
    expect(i.page.holds(bid(2, 1)), "(i) taken back, a read, re-recorded: the position fell to 2000 → 2001 holds once more").toBe(2);
    const i2 = carromPage;
    void i2;
    const one = await carromPage(host);
    G1_FIVE.forEach((s) => bank(one.rig, s));
    const o1 = bank(one.rig, [AWAY, 4]);
    await play(one.page, one.rig);
    one.rig.voidOf(o1);
    bank(one.rig, [AWAY, 4]);
    await play(one.page, one.rig);
    expect(one.page.holds(bid(2, 1)), "(i) in ONE read → not re-aired (row 3)").toBe(1);
    // (ii)/(iii) game 1's closer taken back (game 2 empty), then re-recorded
    for (const again of ["no longer closing", "closing again"] as const) {
      const c = await carromPage(host);
      const g = G1_FIVE.map((s) => bank(c.rig, s));
      const wc = await play(c.page, c.rig);
      const gameWon = firstId("carrom", wc, g[4]!.seq);
      expect(c.page.holds(gameWon), `${again}: premise: GAME 1 WON aired`).toBe(1);
      c.rig.voidOf(g[4]!);
      const wt = await play(c.page, c.rig);
      expect(detailThrough(c.rig, c.rig.events.at(-1)!.seq).map((x) => x.boards.length), `${again}: premise (fold): game 1 is open again with four boards`).toEqual([4]);
      expect(wt.recent!.some((e) => e.derived?.carromGame !== undefined)).toBe(false);
      const redo = bank(c.rig, again === "closing again" ? [HOME, COINS_MAX] : [HOME, 4]);
      const wr = await play(c.page, c.rig);
      if (again === "no longer closing") {
        expect(closesGame(wr, redo.seq), "(ii) premise: it no longer closes").toBe(false);
        expect(c.page.holds(bid(1, 5)), "(ii) `1005:board` holds once, its first airing").toBe(1);
        expect(c.page.holds(gameWon), "(ii) GAME 1 WON never back").toBe(1);
      } else {
        expect(closesGame(wr, redo.seq), "(iii) premise: it closes again").toBe(true);
        expect(slabHoldsOfSeq(c.page, redo.seq), "(iii) GAME 1 WON holds once under the new seq (a new ledger id)").toBe(1);
        expect(c.page.holds(bid(1, 5)), "(iii) and no BOARD slab airs for it").toBe(0);
      }
    }
    // (iv) the pair: no take back
    const p = await carromPage(host);
    G1_FIVE.forEach((s) => bank(p.rig, s));
    await play(p.page, p.rig);
    const heldP = slabHeld(p.page).length;
    bank(p.rig, [AWAY, 4]);
    await play(p.page, p.rig);
    expect(slabHeld(p.page).slice(heldP), "(iv) pair: no take back → game 2's BOARD 1 holds once, nothing else").toEqual([bid(2, 1)]);
    drove(host, row, "BN8 across the game boundary");
  });

  it("BN9: a Correct of a GAME-CLOSING board (R56) — GAME n WON is the same moment: finished never re-enters hold, on air holds full, queued once; no BOARD slab; the tally never doubles", async () => {
    for (const timing of ["finished", "on air", "queued"] as const) {
      const { rig, page } = await carromPage(host);
      const bs = [0, 1, 2].map(() => bank(rig, [HOME, COINS_MAX]));
      const closer = bs[2]!;
      const wA = route(rig);
      const id = firstId("carrom", wA, closer.seq);
      const offer = padOffer(rig, closer, "breaker");
      if (offer === null) {
        SKIPPED.set(`carrom | BN9 Correct of a closing board (${timing})`, "the carrom dock offers no breaker chip on the closing board");
        pages.pop()!.unmount();
        continue;
      }
      await page.read(wA);
      if (timing === "finished") await page.idle();
      else if (timing === "on air") await page.until("GAME 1 WON is on hold", () => onHold(page, id));
      else await page.until("board 1 is on hold", () => onHold(page, bid(1, 1)));
      const repl = correct(rig, closer, offer.payload);
      const wB = route(rig);
      expect(closesGame(wB, repl.seq), `${timing}: premise: the replacement still closes the game`).toBe(true);
      expect(firstId("carrom", wB, closer.seq), `${timing}: the same moment id (its original seq)`).toBe(id);
      await page.read(wB);
      await page.idle();
      expect(page.holds(id), `${timing}: GAME 1 WON holds exactly once`).toBe(1);
      expect(page.holds(bid(1, 3)), `${timing}: no BOARD slab for the closer`).toBe(0);
      if (timing === "on air") expect(heldFor(page, id), "on air: its FULL hold").toBeGreaterThanOrEqual(OVERLAY_MOMENT_HOLD_MS - TOLERANCE_MS);
      const twin = carromRig();
      for (let n = 0; n < 2; n++) bank(twin, [HOME, COINS_MAX]);
      twin.add(closer.type, offer.payload);
      expect(canon(wB), `${timing}: the served tally is the replacement-only twin's (R55: never doubled)`).toEqual(canon(route(twin)));
      pages.pop()!.unmount();
    }
    drove(host, row, "BN9 Correct of a closing board");
  });

  it("BN10: the two mechanisms agree (R52 x R56) — a Correct of a non-closing board keeps `1004:board`; take back + re-record of a FOUL moves its ledger id (the pair)", async () => {
    const { rig, page } = await carromPage(host);
    const bs = bankAll(rig, [[HOME, 4], [AWAY, 4], [HOME, 4], [AWAY, 4]]);
    const w0 = await play(page, rig);
    const offer = padOffer(rig, bs[3]!, "breaker");
    if (offer === null) {
      SKIPPED.set("carrom | BN10 Correct of a non-closing board", "the carrom dock offers no breaker chip");
      return;
    }
    expect(boardIdsOf(w0), "before: the board ids are the position keys").toEqual([bid(1, 1), bid(1, 2), bid(1, 3), bid(1, 4)]);
    correct(rig, bs[3]!, offer.payload);
    const w1 = await play(page, rig);
    expect(boardIdsOf(w1), "after: the same keys — never the original's ledger seq (T3's mapping leaves a position id as it is)").toEqual([bid(1, 1), bid(1, 2), bid(1, 3), bid(1, 4)]);
    expect(slabHeld(page).filter((id) => id.endsWith(":board")), "and nothing re-aired").toEqual([bid(1, 1), bid(1, 2), bid(1, 3), bid(1, 4)]);
    // the pair: a take back + re-record is NOT a replacement, so a LEDGER id moves
    const f = await carromPage(host);
    const foul = adjust(f.rig, HOME, 2, { reason: "foul", offendingEntrantId: AWAY });
    await play(f.page, f.rig);
    f.rig.voidOf(foul);
    await play(f.page, f.rig);
    const foul2 = adjust(f.rig, HOME, 2, { reason: "foul", offendingEntrantId: AWAY });
    await play(f.page, f.rig);
    expect([slabHoldsOfSeq(f.page, foul.seq), slabHoldsOfSeq(f.page, foul2.seq)], "pair: the FOUL re-recorded after a read holds once under its new seq").toEqual([1, 1]);
    drove(host, row, "BN10 the two mechanisms agree");
  });

  describe("BN11: a kind-changing Correct across the two keyings (R58) — GAME n WON (a ledger id) and BOARD n (a position id) are ONE moment", () => {
    /** What the page DRAWS for a dictionary key (the stage's own `en` dictionary): the rules' `msg` here is the echo the driver uses, so a
     *  face is compared in the words the page shows. The headline's key comes from the rules' own answer, never typed. */
    const drawn = (key: string, vars?: Record<string, string | number>): string => dictT(en as Record<string, string>, key, vars);
    const ruleMsgOf = (wire: OverlayLiveData, pick: (m: OverlayMoment) => boolean) => {
      const m = momentsFor("carrom", wire.recent ?? [], 0, drawn, SIDE_SHORTS).find(pick);
      if (m === undefined) throw new Error("premise: the rules raise no such moment");
      return m;
    };
    /** The BOARD moment the rules raise for the id `id` over `wire`, worded as the page draws it. */
    const boardMomentOf = (wire: OverlayLiveData, id: string) => ruleMsgOf(wire, (x) => momentIdOf(x) === id);
    /** Four boards (HOME 18 after them): board 5 closes game 1 only with the queen's 3 (18 + 4 + 3 = 25 = gameTo) - the queen answer is the knob. */
    const FOUR: BoardSpec[] = [[HOME, COINS_MAX], [AWAY, COINS_MAX], [HOME, COINS_MAX], [AWAY, 4]];

    // direction A: a closing board whose queen answer is taken back no longer closes: GAME 1 WON becomes BOARD 5
    for (const timing of ["finished", "on air", "queued"] as const) {
      it(`A (${timing}): a closer Corrected into a non-closer — ${timing === "finished" ? "nothing airs; GAME 1 WON is not re-aired and no unannounced BOARD 5 slab follows" : timing === "on air" ? "GAME 1 WON's face swaps to BOARD 5 inside the SAME hold (no out, no second hold)" : "it airs once, as BOARD 5, in the slot GAME 1 WON had"}`, async () => {
        const probe = carromRig();
        const offered = padOffer(probe, bank(probe, [HOME, 4, { queenTo: HOME }]), "queenTo", (_id, mutated) => mutated.queenTo === null);
        if (offered === null) SKIPPED.set("carrom | BN11 queen answer Correct", "the carrom dock offers no chip that changes WHO covered the queen: the pad cannot produce this Correct; driven through the ledger below");
        const { rig, page } = await carromPage(host);
        bankAll(rig, FOUR);
        const closer = bank(rig, [HOME, 4, { queenTo: HOME }]);
        const wA = route(rig);
        expect(closesGame(wA, closer.seq), "premise: the queen carries board 5 over gameTo").toBe(true);
        const id = firstId("carrom", wA, closer.seq);
        await page.read(wA);
        if (timing === "finished") await page.idle();
        else if (timing === "on air") await page.until("GAME 1 WON is on hold", () => onHold(page, id));
        else await page.until("board 1 is on hold (GAME 1 WON waits behind)", () => onHold(page, bid(1, 1)));
        const heldBefore = slabHeld(page).length;
        const repl = correct(rig, closer, { ...(closer.payload as Record<string, unknown>), queenTo: null });
        const wB = route(rig);
        expect(wB.recent!.find((e) => e.seq === repl.seq)?.rootSeq, "premise: the replacement is in the window, rooted at the original's seq").toBe(closer.seq);
        expect(closesGame(wB, repl.seq), "premise (from the fold): the corrected board no longer closes the game").toBe(false);
        expect(wB.recent!.find((e) => e.seq === repl.seq)?.derived?.carromBoard?.board, "…and it is board 5 of game 1 (not a vacuous false)").toBe(5);
        const board5 = boardMomentOf(wB, bid(1, 5));
        await page.read(wB);
        if (timing === "finished") {
          await page.idle();
          expect(slabHeld(page).length, "nothing new airs").toBe(heldBefore);
          expect(page.holds(bid(1, 5)), "no unannounced BOARD 5 slab, late").toBe(0);
        } else if (timing === "on air") {
          await page.watch(2 * 100);
          expect(onHold(page, id), "never pulled: the same id, still in hold").toBe(true);
          expect(faceOf(page), "the face swapped in place to the corrected board's").toMatchObject({ kind: "board", headline: board5.headline });
          expect(page.log.filter((e) => e.id === id).map((e) => e.phase), "one in, one hold: never re-entered").toEqual(["in", "hold"]);
          await page.idle();
          expect(heldFor(page, id), "its FULL hold, from the one entry").toBeGreaterThanOrEqual(OVERLAY_MOMENT_HOLD_MS - TOLERANCE_MS);
          expect(page.holds(bid(1, 5)), "no second slab under the position key").toBe(0);
        } else {
          await page.until("the queued item reaches its hold", () => onHold(page, id));
          expect(faceOf(page), "it airs as the corrected board").toMatchObject({ kind: "board", headline: board5.headline });
          await page.idle();
          expect(page.holds(id), "once").toBe(1);
          expect(page.holds(bid(1, 5)), "never ALSO as a position-keyed slab").toBe(0);
        }
        expect(page.holds(id), `${timing}: the one moment held exactly once`).toBe(1);
        drove(host, row, `BN11 A ${timing}`);
      });
    }

    // direction B: a non-closing board corrected into a closer: BOARD 5 becomes GAME 1 WON
    for (const timing of ["finished", "on air", "queued"] as const) {
      it(`B (${timing}): a non-closer Corrected into a closer — ${timing === "finished" ? "nothing airs; BOARD 5 is not re-aired and no unannounced GAME 1 WON follows" : timing === "on air" ? "BOARD 5's face swaps to GAME 1 WON inside the SAME hold" : "it airs once, as GAME 1 WON"}`, async () => {
        const { rig, page } = await carromPage(host);
        bankAll(rig, FOUR);
        const plain = bank(rig, [HOME, 4]);
        const wA = route(rig);
        expect(closesGame(wA, plain.seq), "premise: without the queen board 5 leaves the game open").toBe(false);
        expect(boardIdsOf(wA).at(-1), "premise: it raises BOARD 5").toBe(bid(1, 5));
        await page.read(wA);
        if (timing === "finished") await page.idle();
        else if (timing === "on air") await page.until("BOARD 5 is on hold", () => onHold(page, bid(1, 5)));
        else await page.until("board 1 is on hold (BOARD 5 waits behind)", () => onHold(page, bid(1, 1)));
        const heldBefore = slabHeld(page).length;
        const repl = correct(rig, plain, { ...(plain.payload as Record<string, unknown>), queenTo: HOME });
        const wB = route(rig);
        expect(wB.recent!.find((e) => e.seq === repl.seq)?.rootSeq, "premise: the replacement is in the window, rooted at the original's seq").toBe(plain.seq);
        expect(closesGame(wB, repl.seq), "premise (from the fold): the corrected board closes the game").toBe(true);
        const gameId = firstId("carrom", wB, plain.seq);
        const game = ruleMsgOf(wB, (x) => x.kind === "gameWon");
        await page.read(wB);
        if (timing === "finished") {
          await page.idle();
          expect(slabHeld(page).length, "nothing new airs").toBe(heldBefore);
          expect(page.holds(gameId), "no unannounced GAME 1 WON, late").toBe(0);
        } else if (timing === "on air") {
          await page.watch(2 * 100);
          expect(onHold(page, bid(1, 5)), "never pulled: the same id, still in hold").toBe(true);
          expect(faceOf(page), "the face swapped in place to GAME 1 WON").toMatchObject({ kind: "gameWon", headline: game.headline });
          expect(page.log.filter((e) => e.id === bid(1, 5)).map((e) => e.phase), "one in, one hold").toEqual(["in", "hold"]);
          await page.idle();
          expect(page.holds(gameId), "no second slab under the ledger key").toBe(0);
        } else {
          await page.until("the queued item reaches its hold", () => onHold(page, bid(1, 5)));
          expect(faceOf(page), "it airs as GAME 1 WON").toMatchObject({ kind: "gameWon", headline: game.headline });
          await page.idle();
          expect(page.holds(gameId), "never ALSO as a ledger-keyed slab").toBe(0);
        }
        expect(page.holds(bid(1, 5)), `${timing}: the one moment held exactly once`).toBe(1);
        drove(host, row, `BN11 B ${timing}`);
      });
    }
  });
});

describe.each(HOSTS)("carrom out-of-order voids H5u (m2) — host=%s", (host) => {
  const row = "carrom | out-of-order voids";
  it("(a) a FOUL voided while a later board survives, then re-recorded → its slab holds once under the new seq", async () => {
    const { rig, page } = await carromPage(host);
    const foul = adjust(rig, HOME, 1, { reason: "foul", offendingEntrantId: AWAY });
    bank(rig, [HOME, 4]);
    await play(page, rig);
    expect([slabHoldsOfSeq(page, foul.seq), page.holds(bid(1, 1))], "premise: both aired").toEqual([1, 1]);
    rig.voidOf(foul);
    await play(page, rig);
    const foul2 = adjust(rig, HOME, 1, { reason: "foul", offendingEntrantId: AWAY });
    await play(page, rig);
    expect([slabHoldsOfSeq(page, foul.seq), slabHoldsOfSeq(page, foul2.seq), page.holds(bid(1, 1))], "the new FOUL airs once; the board is not re-aired").toEqual([1, 1, 1]);
    drove(host, row, "(a) foul voided out of order");
  });

  it("(b) an earlier FOUL voided so a LATER surviving board now closes the game → GAME 1 WON holds once for that board's seq; its BOARD slab is not re-aired; the board after it moves into game 2 and airs once", async () => {
    const { rig, page } = await carromPage(host);
    bank(rig, [HOME, COINS_MAX]);
    bank(rig, [HOME, COINS_MAX]);
    const foul = adjust(rig, HOME, -3, { reason: "foul", offendingEntrantId: HOME });
    const b3 = bank(rig, [HOME, COINS_MAX]);
    const b4 = bank(rig, [AWAY, 4]);
    const w0 = await play(page, rig);
    expect([closesGame(w0, b3.seq), boardIdsOf(w0)], "premise: nothing closes; four boards aired").toEqual([false, [bid(1, 1), bid(1, 2), bid(1, 3), bid(1, 4)]]);
    const before = slabHeld(page).length;
    rig.voidOf(foul);
    const wv = route(rig);
    expect(closesGame(wv, b3.seq), "premise (from the fold): board 3 now closes game 1").toBe(true);
    await page.read(wv);
    await page.idle();
    const late = slabHeld(page).slice(before);
    expect(late, "GAME 1 WON for board 3's seq (a new ledger id) once, then board 4 as game 2's BOARD 1 once; board 3's BOARD slab is not re-aired").toEqual([firstId("carrom", wv, b3.seq), bid(2, 1)]);
    expect(b4.seq).toBeGreaterThan(b3.seq);
    drove(host, row, "(b) later board now closes");
  });

  it("(c1) a FOUL void that makes a later board L stop closing the game → GAME 1 WON is never re-aired and L airs its own BOARD key once, late (pinned at 1)", async () => {
    const { rig, page } = await carromPage(host);
    bank(rig, [HOME, COINS_MAX]);
    bank(rig, [HOME, COINS_MAX]);
    const credit = adjust(rig, HOME, 3, { reason: "foul", offendingEntrantId: AWAY });
    const L = bank(rig, [HOME, 4]);
    const w0 = await play(page, rig);
    expect(closesGame(w0, L.seq), "premise: L closes game 1 (18 + 3 + 4 = 25)").toBe(true);
    const gameWon = firstId("carrom", w0, L.seq);
    expect(page.holds(gameWon), "premise: GAME 1 WON aired").toBe(1);
    const before = slabHeld(page).length;
    rig.voidOf(credit);
    const wv = route(rig);
    expect(closesGame(wv, L.seq), "premise (from the fold): L no longer closes").toBe(false);
    await page.read(wv);
    await page.idle();
    expect(page.holds(gameWon), "GAME 1 WON is never re-aired").toBe(1);
    expect(slabHeld(page).slice(before), "L stages its own key (never seen: it closed the game) and airs once, late — the cricket plan's row 39 class").toEqual([bid(1, 3)]);
    drove(host, row, "(c1) a foul void");
  });

  it("(c2) a BOARD void earlier in L's game → L shifts onto a key already seen and stays silent (pinned at 0)", async () => {
    const { rig, page } = await carromPage(host);
    const b1 = bank(rig, [HOME, COINS_MAX]);
    bank(rig, [HOME, COINS_MAX]);
    bank(rig, [AWAY, 4]);
    const L = bank(rig, [HOME, COINS_MAX]);
    const w0 = await play(page, rig);
    expect(closesGame(w0, L.seq), "premise: L closes game 1 (27 v 4)").toBe(true);
    const before = slabHeld(page).length;
    rig.voidOf(b1);
    const wv = route(rig);
    expect(closesGame(wv, L.seq), "premise (from the fold): L no longer closes").toBe(false);
    expect(boardIdsOf(wv).at(-1), "L is now board 3").toBe(bid(1, 3));
    await page.read(wv);
    await page.idle();
    expect(slabHeld(page).length - before, "L's new key 1003 was already seen (board 3 aired as BOARD 3): nothing airs (pinned at 0)").toBe(0);
    drove(host, row, "(c2) a board void");
  });
});

// ── 4. a Correct of a LEDGER-keyed slab (R55, R56, R58): the same moment, whatever the face does ───────────────────────────────
interface Correction3 {
  /** The `Row3.matrix` it corrects, and what it does. */
  matrix: string;
  name: string;
  /** "face": same moment, a new face. "gone": the replacement raises no moment there (R58: the slab leaves / nothing airs). */
  effect: "face" | "gone";
  /** The chip key the pad must offer (a "face" correction applies the pad's own chip); a "gone" one is driven through the ledger and
   *  records whether the pad offers it at all. */
  key: string;
  replace?(old: FoldEnvelope): Record<string, unknown>;
}
const CORRECTIONS3: Correction3[] = [
  { matrix: "generic | SCORE (generic.score)", name: "the scorer named on the press (R56: the same moment)", effect: "face", key: "person" },
  { matrix: "generic | SCORE (generic.score)", name: "+3 re-recorded as -3 (nothing new airs)", effect: "gone", key: "points", replace: (old) => ({ ...(old.payload as Record<string, unknown>), points: -3 }) },
  { matrix: "carrom | FOUL (carrom.game.adjust)", name: "the person named on the foul (the adjust dock asks `person`)", effect: "face", key: "person" },
  { matrix: "carrom | FOUL (carrom.game.adjust)", name: "a foul re-recorded as `other` (R45: a scorer's correction airs nothing)", effect: "gone", key: "reason", replace: (old) => ({ ...(old.payload as Record<string, unknown>), reason: "other" }) },
];

describe.each(HOSTS)("a Correct of a ledger-keyed slab H5u (R55, R56, R58) — host=%s", (host) => {
  for (const c of CORRECTIONS3) {
    const row = ROWS3.find((r) => r.matrix === c.matrix)!;
    it(`CR: ${c.matrix} — ${c.name}: on air, finished, queued`, async () => {
      expect(row, "the correction names a row").toBeDefined();
      drawsMoment(row.sport);
      for (const timing of ["on air", "finished", "queued"] as const) {
        const rig = row.make(true);
        const page = await mount(rig, host);
        const nb = timing === "queued" ? row.neighbour(rig) : null;
        const sub = row.rec(rig);
        const wanted = c.effect === "gone" ? c.replace!(sub) : null;
        const offer = padOffer(rig, sub, c.key, wanted === null ? undefined : (_id, mutated) => JSON.stringify(mutated) === JSON.stringify(wanted));
        if (c.effect === "face" && offer === null) {
          SKIPPED.set(`${c.matrix} | ${c.name}`, "the dock offers no chip for this answer");
          pages.pop()!.unmount();
          continue;
        }
        if (c.effect === "gone" && offer === null) SKIPPED.set(`${c.matrix} | ${c.name}`, "the pad does not offer this Correct (a complete event is not a partial dock answer): driven through the ledger, the pad's own answer recorded");
        const payload = c.effect === "face" ? offer!.payload : wanted!;
        const wireA = route(rig);
        const idSub = firstId(row.sport, wireA, sub.seq);
        const before = ruleFace(row.sport, wireA, sub.seq);
        const idNb = nb === null ? null : firstId(row.sport, wireA, nb.seq);
        await page.read(wireA);
        if (timing === "on air") await page.until("the subject is on hold", () => onHold(page, idSub));
        else if (timing === "finished") await page.idle();
        else await page.until("the neighbour is on hold", () => onHold(page, idNb!));
        const heldBefore = slabHeld(page).length;
        const faceBefore = faceOf(page);
        const repl = correct(rig, sub, payload);
        const wireB = route(rig);
        expect(wireB.recent!.filter((e) => e.type === sub.type && e.seq === repl.seq).map((e) => e.rootSeq), `${timing}: the replacement is rooted at the original (R56)`).toEqual([sub.seq]);
        const twin = row.make(true);
        if (nb !== null) row.neighbour(twin);
        twin.add(sub.type, payload);
        expect(canon(wireB), `${timing}: the served wire is the replacement-only twin's (the tally never doubles, R55)`).toEqual(canon(route(twin)));
        await page.read(wireB);
        if (c.effect === "face") {
          const after = ruleFace(row.sport, wireB, sub.seq);
          expect(after, `${timing}: the Correct changed the face (not vacuous)`).not.toEqual(before);
          expect(firstId(row.sport, wireB, sub.seq), `${timing}: the same moment id`).toBe(idSub);
          if (timing === "on air") {
            await page.watch(2 * 100);
            expect(onHold(page, idSub), "on air: never pulled, still holding (no out then in)").toBe(true);
            const faceAfter = faceOf(page);
            expect(faceAfter, "on air: the face is drawn").not.toBeNull();
            expect(`${faceAfter!.headline}|${faceAfter!.line}`, "on air: the face updated in place").not.toBe(`${faceBefore!.headline}|${faceBefore!.line}`);
            expect(faceAfter!.kind, "on air: the rules' own kind").toBe(after.kind);
            await page.idle();
            expect(heldFor(page, idSub), "on air: its FULL hold").toBeGreaterThanOrEqual(OVERLAY_MOMENT_HOLD_MS - TOLERANCE_MS);
            expect(page.holds(idSub)).toBe(1);
          } else if (timing === "finished") {
            await page.watch(QUIET_MS);
            expect(slabHeld(page).length, "finished: nothing airs").toBe(heldBefore);
          } else {
            await page.idle();
            expect(page.holds(idSub), "queued: it airs once").toBe(1);
          }
        } else {
          expect(momentsAt(row.sport, wireB, sub.seq), `${timing}: the corrected event raises no moment there`).toEqual([]);
          await page.idle();
          if (timing === "on air") expect(page.holds(idSub), "on air: it held once, then left").toBe(1);
          else if (timing === "finished") expect(slabHeld(page).length, "finished: nothing airs").toBe(heldBefore);
          else expect(page.holds(idSub), "queued: dropped").toBe(0);
        }
        expect(slabHoldsOfSeq(page, repl.seq), `${timing}: the replacement's own seq never airs`).toBe(0);
        pages.pop()!.unmount();
      }
      drove(host, c.matrix, `CR ${c.name}`);
    });
  }
});


// ── 4. H8u (R40, P18, P20, R55, R56, R58): the outcome slabs, chess's ONE end slab and the carrom toss, on the group 3 designs ─────
// The switches are on the branch (H6 carrom, H7 generic, H8 chess), so these rows are no longer the legacy bug's vacuum: each opens by
// asserting its sport's mapped design lists the producer it exercises (`outcomeMoments`) and DRAWS the graphic - counted.
const OUTCOME_HOLDS = (page: Page): string[] => page.heldIds().filter((id) => id.includes(":matchWon") || id.includes(":matchDrawn"));
interface OutcomeCase {
  id: string;
  sport: "carrom" | "generic";
  kind: "win" | "draw";
  /** The ledger the page mounts over: one event short of the decision. */
  make: () => LedgerRig;
  /** The deciding event (a SPORT's own: a board, a result card). */
  decide: (rig: LedgerRig) => FoldEnvelope;
  /** The QUEUED timing's setup: the ledger BEFORE the lead moment, and the lead event (a rule slab raised after the mount, so it is on air when the deciding event
   *  arrives and the outcome slab queues behind it). Absent for generic: a result card raises no rule slab, so nothing can be on air ahead of the outcome. */
  early?: () => LedgerRig;
  lead?: (rig: LedgerRig) => FoldEnvelope;
}
/** A carrom house rule under which level boards DRAW the match, and an organiser's abandon SHARES the points (a draw): each cfg valid under its schema. */
const CARROM_DRAWS = { tieBoard: "draw", maxBoards: 2, bestOf: 1, abandonPolicy: "share" } as const;
const genericRig = (): LedgerRig => {
  const rig = newLedger("generic", { cfg: { resultMode: "score", allowDraws: true, abandonPolicy: "share" } });
  rig.add("core.start", {});
  return rig;
};
const OUTCOMES: readonly OutcomeCase[] = [
  { id: "carrom win", sport: "carrom", kind: "win", make: () => { const rig = carromRig(ONE_BOARD_GAMES); bankBoard(rig, HOME, COINS_MAX); return rig; }, decide: (rig) => bankBoard(rig, HOME, COINS_MAX), early: () => carromRig(ONE_BOARD_GAMES), lead: (rig) => bankBoard(rig, HOME, COINS_MAX) },
  { id: "carrom draw", sport: "carrom", kind: "draw", make: () => { const rig = carromRig(CARROM_DRAWS); bankBoard(rig, HOME, 4); return rig; }, decide: (rig) => bankBoard(rig, AWAY, 4), early: () => carromRig(CARROM_DRAWS), lead: (rig) => bankBoard(rig, HOME, 4) },
  { id: "generic win", sport: "generic", kind: "win", make: genericRig, decide: (rig) => rig.add("generic.result", { p1Score: 3, p2Score: 1 }) },
  { id: "generic draw", sport: "generic", kind: "draw", make: genericRig, decide: (rig) => rig.add("generic.result", { p1Score: 2, p2Score: 2 }) },
];
/** The outcome moment's id, built from the ENGINE's own outcome and the loader's own `decidedSeq` (never a seq typed here). */
function outcomeId(wire: OverlayLiveData, rig: LedgerRig, kind: "win" | "draw"): string {
  const out = rig.fold().outcome as { kind: string; winner?: string } | null;
  expect(out?.kind, "premise: the engine decides the match").toBe(kind === "draw" ? "draw" : "win");
  expect(wire.decidedSeq, "premise: the loader read the deciding seq").toBeGreaterThan(0);
  return kind === "draw" ? `${wire.decidedSeq}:matchDrawn` : `${wire.decidedSeq}:matchWon:${out!.winner}`;
}
const GRAPHIC = { win: "matchWon", draw: "matchDrawn" } as const;
/** The premise of every H8u row: the sport's mapped design lists the producer and draws the moment slab. */
function listsOutcome(c: OutcomeCase): void {
  const d = designFor(c.sport);
  expect(d.outcomeMoments, `${c.id}: the mapped design lists the producer`).toContain(GRAPHIC[c.kind]);
  expect(d.draws, `${c.id}: and draws a moment slab`).toContain("moment");
  PREMISES.set(`${c.sport}|outcome`, (PREMISES.get(`${c.sport}|outcome`) ?? 0) + 1);
}

/** The queued timing's setup: mount over the EARLY ledger, raise the lead moment after the mount and wait for its slab to hold. Null when the case has no lead (generic). */
async function mountQueued(
  c: { early?: () => LedgerRig; lead?: (rig: LedgerRig) => FoldEnvelope },
  host: Host,
): Promise<{ rig: LedgerRig; page: Page; lead: FoldEnvelope; leadId: string } | null> {
  if (c.early === undefined || c.lead === undefined) return null;
  const rig = c.early();
  const page = await mount(rig, host);
  const lead = c.lead(rig);
  await page.read(route(rig));
  await page.until("the lead slab is on hold", () => page.onAir() !== null && page.onAir()!.phase === "hold");
  const leadId = page.onAir()!.id;
  expect(OUTCOME_HOLDS(page), "premise: what is on air is a rule slab, not an outcome slab").toEqual([]);
  expect(page.holds(leadId), "premise: the lead slab is on hold").toBe(1);
  return { rig, page, lead, leadId };
}

describe.each(HOSTS)("H8u outcome slabs (MATCH WON / DRAW) of carrom and generic through the real chain — host=%s", (host) => {
  describe.each(OUTCOMES)("$id", (c) => {
    const row = `H8u | ${c.id}`;
    const known = async (rig: LedgerRig) => {
      const sub = c.decide(rig);
      const wire = route(rig);
      return { sub, wire, id: outcomeId(wire, rig, c.kind) };
    };

    it("O1: undone ON AIR → pulled within a fold and kept in `seen` (a re-served decided answer never re-holds); re-decided → once, under the NEW decidedSeq", async () => {
      listsOutcome(c);
      const rig = c.make();
      const page = await mount(rig, host);
      const { sub, wire, id } = await known(rig);
      await page.read(wire);
      await page.until("the outcome slab is on hold", () => onHold(page, id));
      expect(designMarkupOf(page.tree()), "the design draws its graphic").toContain(`data-kind="${GRAPHIC[c.kind]}"`);
      rig.voidOf(sub);
      const voided = route(rig);
      expect(voided.decidedSeq ?? null, "premise: the read no longer carries a decision").toBeNull();
      await page.read(voided);
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "pulled within a fold").not.toBe(id);
      await page.idle();
      expect(OUTCOME_HOLDS(page), "it held once").toEqual([id]);
      await page.read(wire);
      await page.watch(QUIET_MS);
      expect(OUTCOME_HOLDS(page), "a ledger id is never forgotten: the re-served decided answer does not re-air it").toEqual([id]);
      const sub2 = c.decide(rig);
      const wire2 = route(rig);
      const id2 = outcomeId(wire2, rig, c.kind);
      expect(sub2.seq, "a redo is a NEW seq").toBeGreaterThan(sub.seq);
      expect(id2, "and a new id").not.toBe(id);
      await page.read(wire2);
      await page.idle();
      await page.read(wire2);
      await page.watch(QUIET_MS);
      expect(OUTCOME_HOLDS(page), "the re-decided match airs once, and still once when the window is re-sent").toEqual([id, id2]);
      drove(host, row, "O1 on air + seen + redo");
    });

    it("O2: undone while QUEUED behind an earlier slab (carrom) → dropped, the slab ahead still finishes; undone AFTER it rode out → never replayed", async () => {
      listsOutcome(c);
      const q = await mountQueued(c, host);
      if (q === null) {
        // generic: a result card raises no rule slab, so there is nothing to queue behind - named in OWED3 as unreachable, and asserted here so a producer that
        // DOES air ahead of it turns this into a row.
        const probe = c.make();
        const sub = c.decide(probe);
        expect(momentsAt(c.sport, route(probe), sub.seq), `${c.id}: premise: the deciding event raises no rule slab of its own`).toEqual([]);
        expect(c.sport, "only generic has no lead").toBe("generic");
      } else {
        const { rig, page, leadId } = q;
        const sub = c.decide(rig);
        const wire = route(rig);
        const id = outcomeId(wire, rig, c.kind);
        await page.read(wire);
        expect(page.holds(id), "premise: the outcome slab waits behind the lead slab").toBe(0);
        expect(page.onAir()?.id, "premise: the lead slab is still on air").not.toBe(id);
        rig.voidOf(sub);
        await page.read(route(rig));
        await page.idle();
        expect(OUTCOME_HOLDS(page), "undone while queued: dropped, it never airs").toEqual([]);
        expect(page.holds(leadId), "and the slab ahead of it held once and finished").toBe(1);
        pages.pop()!.unmount();
      }
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.decide(rig);
      const wire = route(rig);
      const id = outcomeId(wire, rig, c.kind);
      await page.read(wire);
      await page.idle();
      expect(OUTCOME_HOLDS(page), "premise: it aired once").toEqual([id]);
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(QUIET_MS);
      expect(OUTCOME_HOLDS(page), "undone after it finished: a finished outcome slab stays finished").toEqual([id]);
      drove(host, row, "O2 queued + after");
    });

    it("O3: a `core.*` append AFTER the decision (a note) → the same id, no second hold (C1), on air and finished", async () => {
      listsOutcome(c);
      for (const timing of ["on air", "finished"] as const) {
        const rig = c.make();
        const page = await mount(rig, host);
        const { wire, id } = await known(rig);
        await page.read(wire);
        if (timing === "on air") await page.until("the outcome slab is on hold", () => onHold(page, id));
        else await page.idle();
        rig.add("core.note", { text: "after the whistle" });
        const noted = route(rig);
        expect(outcomeId(noted, rig, c.kind), `${timing}: the same decision, the same id`).toBe(id);
        await page.read(noted);
        await page.watch(timing === "on air" ? 2 * 100 : QUIET_MS);
        if (timing === "on air") expect(onHold(page, id), "still holding: no out then in").toBe(true);
        await page.idle();
        expect(OUTCOME_HOLDS(page), `${timing}: held once, never again`).toEqual([id]);
        pages.pop()!.unmount();
      }
      drove(host, row, "O3 core append");
    });

    it("O4: the fallbacks (m1) — a WINDOW fallback while it is on air keeps its hold (rule 3); a fallback between taking the decision back and re-deciding re-holds nothing, and the new decision airs once", async () => {
      listsOutcome(c);
      const rig = c.make();
      const page = await mount(rig, host);
      const { sub, wire, id } = await known(rig);
      await page.read(wire);
      await page.until("the outcome slab is on hold", () => onHold(page, id));
      const fell: OverlayLiveData = { ...fellBackSnapshot(wire, ["window"]), decidedSeq: null };
      expect(fell.fellBack, "the answer names the window").toEqual(["window"]);
      await page.read(fell);
      await page.watch(500);
      expect(onHold(page, id), "a window fallback proves nothing: it keeps its hold").toBe(true);
      await page.read(wire);
      await page.idle();
      expect(OUTCOME_HOLDS(page), "and recovery does not hold it again").toEqual([id]);
      rig.voidOf(sub);
      const voided = route(rig);
      await page.read({ ...fellBackSnapshot(voided, ["window"]), decidedSeq: null });
      await page.watch(QUIET_MS);
      expect(OUTCOME_HOLDS(page), "a fallback between the take back and the re-decision re-holds nothing").toEqual([id]);
      c.decide(rig);
      const wire2 = route(rig);
      const id2 = outcomeId(wire2, rig, c.kind);
      await page.read(wire2);
      await page.idle();
      expect(OUTCOME_HOLDS(page), "the re-decision (a new decidedSeq) airs once").toEqual([id, id2]);
      drove(host, row, "O4 fallbacks");
    });
  });

  // The two outcomes a sport's own decision does NOT air: a forfeit (an award) and an organiser's shared abandon (P20), each with its pair.
  describe.each(OUTCOMES)("$id", (c) => {
    const row = `H8u | ${c.id}`;
    if (c.kind === "win") {
      it("O5: a `core.forfeit` mid-match → no outcome slab (an award, never MATCH WON); the same ledger decided by play → MATCH WON once (the pair)", async () => {
        listsOutcome(c);
        const forfeited = c.make();
        const page = await mount(forfeited, host);
        forfeited.add("core.forfeit", { by: AWAY, reason: "disqualified" });
        const wire = route(forfeited);
        expect(wire.decidedType, "premise: the deciding event is the forfeit").toBe("core.forfeit");
        expect((forfeited.fold().outcome as { kind: string } | null)?.kind, "premise: the engine reads an award, not a win").toBe("award");
        await page.read(wire);
        await page.watch(QUIET_MS);
        expect(OUTCOME_HOLDS(page), "no outcome slab for a forfeit").toEqual([]);
        pages.pop()!.unmount();
        const played = c.make();
        const page2 = await mount(played, host);
        c.decide(played);
        const w2 = route(played);
        await page2.read(w2);
        await page2.idle();
        expect(OUTCOME_HOLDS(page2), "the pair: decided by play, MATCH WON airs once").toEqual([outcomeId(w2, played, "win")]);
        drove(host, row, "O5 forfeit + pair");
      });
      it("O5b: a STORED shape that reads a win beside a `core.forfeit` airs nothing (C9: the type refusal guards alone, the engine's `award` kind being the other guard); the same wire with the sport's own deciding type airs MATCH WON", async () => {
        listsOutcome(c);
        const stored = async (decidedType: string): Promise<string[]> => {
          const rig = c.make();
          const page = await mount(rig, host);
          c.decide(rig);
          const wire = route(rig);
          expect(wire.outcome?.kind, "premise: the wire reads a win").toBe("win");
          await page.read({ ...wire, decidedType });
          await page.watch(QUIET_MS);
          await page.idle();
          const held = OUTCOME_HOLDS(page);
          pages.pop()!.unmount();
          return held;
        };
        expect(await stored("core.forfeit"), "a win beside a forfeit: nothing").toEqual([]);
        expect((await stored(c.sport === "carrom" ? "carrom.board.summary" : "generic.result")).length, "the pair: the sport's own deciding type airs it").toBe(1);
        drove(host, row, "O5b stored forfeit shape");
      });
    } else {
      it("O5: an organiser's SHARED abandon (the engine reads a draw) → DRAW never holds (P20); the same ledger drawn by play → DRAW once (the pair)", async () => {
        listsOutcome(c);
        const abandoned = c.make();
        const page = await mount(abandoned, host);
        abandoned.add("core.abandon", { reason: "rain" });
        const wire = route(abandoned);
        expect(wire.decidedType, "premise: the deciding event is the abandon").toBe("core.abandon");
        expect((abandoned.fold().outcome as { kind: string } | null)?.kind, "premise: the engine shares the points as a draw").toBe("draw");
        await page.read(wire);
        await page.watch(QUIET_MS);
        expect(OUTCOME_HOLDS(page), "no DRAW for a shared abandon").toEqual([]);
        pages.pop()!.unmount();
        const played = c.make();
        const page2 = await mount(played, host);
        c.decide(played);
        const w2 = route(played);
        await page2.read(w2);
        await page2.idle();
        expect(OUTCOME_HOLDS(page2), "the pair: drawn by play, DRAW airs once").toEqual([outcomeId(w2, played, "draw")]);
        drove(host, row, "O5 share abandon + pair");
      });
    }
  });
});


// ── 4b. H8u: a Correct of the DECIDING event (R55, R56, R58) ───────────────────────────────────────────────────────────────────
// A Correct is the atomic pair the console writes (`correct`), served in ONE read. The same-winner Correct keeps the decision's id (R56: the
// root's seq), so a finished slab never re-enters `hold`, an on-air one keeps its full hold and a queued one airs once. A Correct that CHANGES
// THE KIND (a win into a draw, or the reverse) is two different ids on the one root: SHIPPED (`overlay-match-drawn.ts` header), the old card is
// pulled and the corrected verdict airs, as the owner's 2026-12-02 winner-flip ruling does; EXTENDING that ruling to DRAW is the orchestrator's
// recommendation and pending the owner's word (the plan's R58 text, "finished: nothing airs", says the opposite) - so these rows pin only what
// holds under either reading (never both verdicts, the stale one never airs after its Correct, the corrected one airs at most once) and RECORD the
// shipped sequence in `KIND_SEQUENCES`.
const KIND_SEQUENCES = new Map<string, string>();
interface KindChange {
  id: string;
  sport: "carrom" | "generic";
  from: "win" | "draw";
  make: () => LedgerRig;
  decide: (rig: LedgerRig) => FoldEnvelope;
  replace: Record<string, unknown>;
  early?: () => LedgerRig;
  lead?: (rig: LedgerRig) => FoldEnvelope;
}
const KIND_CHANGES: readonly KindChange[] = [
  { id: "generic win → draw", sport: "generic", from: "win", make: genericRig, decide: (rig) => rig.add("generic.result", { p1Score: 3, p2Score: 1 }), replace: { p1Score: 2, p2Score: 2 } },
  { id: "generic draw → win", sport: "generic", from: "draw", make: genericRig, decide: (rig) => rig.add("generic.result", { p1Score: 2, p2Score: 2 }), replace: { p1Score: 3, p2Score: 1 } },
  // carrom: the level boards DRAW the match under `tieBoard: "draw"`; the deciding board's coins decide whether the last board levels it
  { id: "carrom win → draw", sport: "carrom", from: "win", make: () => { const rig = carromRig(CARROM_DRAWS); bankBoard(rig, HOME, 4); return rig; }, decide: (rig) => bankBoard(rig, AWAY, 5), replace: { winner: AWAY, opponentCoinsLeft: 4, queenTo: null }, early: () => carromRig(CARROM_DRAWS), lead: (rig) => bankBoard(rig, HOME, 4) },
  { id: "carrom draw → win", sport: "carrom", from: "draw", make: () => { const rig = carromRig(CARROM_DRAWS); bankBoard(rig, HOME, 4); return rig; }, decide: (rig) => bankBoard(rig, AWAY, 4), replace: { winner: AWAY, opponentCoinsLeft: 5, queenTo: null }, early: () => carromRig(CARROM_DRAWS), lead: (rig) => bankBoard(rig, HOME, 4) },
];
const kindOf = (rig: LedgerRig): "win" | "draw" => ((rig.fold().outcome as { kind: string } | null)?.kind === "draw" ? "draw" : "win");

describe.each(HOSTS)("H8u a Correct of the deciding event (R55, R56, R58) — host=%s", (host) => {
  // R55 / R56: the SAME winner (or the same draw) re-recorded with a detail added keeps the moment. Carrom's deciding board through the pad's own
  // offer (a breaker chip); generic's result card through the ledger, the pad's answer recorded (a complete result is no partial dock answer).
  it("R: carrom's match-deciding board Corrected (the pad offers a breaker) → MATCH WON keeps its id: finished never re-enters hold, on air holds its full hold, queued once; the tally never doubles", async () => {
    const c = OUTCOMES[0]!;
    listsOutcome(c);
    let ran = 0;
    for (const timing of ["finished", "on air", "queued"] as const) {
      let rig: LedgerRig;
      let page: Page;
      if (timing === "queued") {
        const q = await mountQueued(c, host);
        expect(q, "carrom has a lead slab").not.toBeNull();
        ({ rig, page } = q!);
      } else {
        rig = c.make();
        page = await mount(rig, host);
      }
      const sub = c.decide(rig);
      const wireA = route(rig);
      const id = outcomeId(wireA, rig, "win");
      const offer = padOffer(rig, sub, "breaker");
      if (offer === null) {
        SKIPPED.set(`carrom | the deciding board Correct (${timing})`, "the carrom dock offers no breaker chip on the deciding board");
        pages.pop()!.unmount();
        continue;
      }
      await page.read(wireA);
      if (timing === "finished") await page.idle();
      else if (timing === "on air") await page.until("MATCH WON is on hold", () => onHold(page, id));
      else expect(page.holds(id), "premise: it waits behind the lead slab").toBe(0);
      const repl = correct(rig, sub, offer.payload);
      const wireB = route(rig);
      expect(wireB.decidedSeq, `${timing}: the decision stays the ROOT's seq (R56)`).toBe(sub.seq);
      expect(outcomeId(wireB, rig, "win"), `${timing}: the same moment id`).toBe(id);
      await page.read(wireB);
      if (timing === "on air") {
        await page.watch(2 * 100);
        expect(onHold(page, id), "on air: never pulled, still holding (no out then in)").toBe(true);
      }
      await page.idle();
      expect(OUTCOME_HOLDS(page), `${timing}: ONE MATCH WON under the same id`).toEqual([id]);
      if (timing === "on air") expect(heldFor(page, id), "on air: its FULL hold").toBeGreaterThanOrEqual(OVERLAY_MOMENT_HOLD_MS - TOLERANCE_MS);
      expect(page.holdsOfSeq(repl.seq), `${timing}: the replacement's own seq never airs`).toBe(0);
      const twin = timing === "queued" ? c.early!() : c.make();
      if (timing === "queued") c.lead!(twin);
      twin.add(sub.type, offer.payload);
      expect(canon(wireB), `${timing}: the served answer is the replacement-only twin's (R55: the match is never decided twice)`).toEqual(canon(route(twin)));
      pages.pop()!.unmount();
      ran++;
    }
    expect(ran, "every timing ran (the pad offers the breaker on the deciding board; a skip is named in SKIPPED and fails the pin)").toBe(3);
    drove(host, "H8u | carrom win", "R carrom deciding board Correct");
  });

  it("R: generic's result card Corrected to the SAME winner (driven through the ledger: every field of the result is already set, so no dock chip adds one) → MATCH WON keeps its id on air and finished", async () => {
    const c = OUTCOMES[2]!;
    listsOutcome(c);
    for (const timing of ["finished", "on air"] as const) {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.decide(rig);
      const wireA = route(rig);
      const id = outcomeId(wireA, rig, "win");
      await page.read(wireA);
      if (timing === "finished") await page.idle();
      else await page.until("MATCH WON is on hold", () => onHold(page, id));
      const repl = correct(rig, sub, { p1Score: 4, p2Score: 1 });
      const wireB = route(rig);
      expect(wireB.decidedSeq, `${timing}: the decision stays the ROOT's seq (R56)`).toBe(sub.seq);
      expect(outcomeId(wireB, rig, "win"), `${timing}: the same moment id`).toBe(id);
      await page.read(wireB);
      if (timing === "on air") {
        await page.watch(2 * 100);
        expect(onHold(page, id), "on air: never pulled").toBe(true);
      }
      await page.idle();
      expect(OUTCOME_HOLDS(page), `${timing}: ONE MATCH WON`).toEqual([id]);
      expect(page.holdsOfSeq(repl.seq), `${timing}: the replacement's own seq never airs`).toBe(0);
      pages.pop()!.unmount();
    }
    drove(host, "H8u | generic win", "R generic result Correct");
  });

  describe.each(KIND_CHANGES)("R58 $id (the shipped sequence, recorded)", (k) => {
    it("on air, finished and queued: the old verdict is not left on air after its Correct, each verdict holds at most once, the replacement's own seq never airs; the shipped sequence is recorded", async () => {
      expect(designFor(k.sport).outcomeMoments, `${k.id}: the design lists both producers`).toEqual(expect.arrayContaining(["matchWon", "matchDrawn"]));
      PREMISES.set(`${k.sport}|outcome`, (PREMISES.get(`${k.sport}|outcome`) ?? 0) + 1);
      const to = k.from === "win" ? "draw" : "win";
      for (const timing of ["on air", "finished", "queued"] as const) {
        let rig: LedgerRig;
        let page: Page;
        if (timing === "queued") {
          const q = await mountQueued(k, host);
          if (q === null) {
            KIND_SEQUENCES.set(`${host} | ${k.id} | queued`, "unreachable: a result card raises no rule slab, so nothing queues ahead of the outcome slab");
            continue;
          }
          ({ rig, page } = q);
        } else {
          rig = k.make();
          page = await mount(rig, host);
        }
        const sub = k.decide(rig);
        const wireA = route(rig);
        const oldId = outcomeId(wireA, rig, k.from);
        await page.read(wireA);
        if (timing === "on air") await page.until("the old verdict is on hold", () => onHold(page, oldId));
        else if (timing === "finished") await page.idle();
        else expect(page.holds(oldId), "premise: the old verdict waits behind the lead slab").toBe(0);
        const repl = correct(rig, sub, { ...(sub.payload as Record<string, unknown>), ...k.replace });
        const wireB = route(rig);
        expect(kindOf(rig), `${timing}: premise: the engine now reads a ${to}`).toBe(to);
        const newId = outcomeId(wireB, rig, to);
        expect(wireB.decidedSeq, `${timing}: rooted at the original decision`).toBe(sub.seq);
        expect(newId, `${timing}: a different id (the kind is part of it)`).not.toBe(oldId);
        await page.read(wireB);
        await page.watch(FOLD_MS + TOLERANCE_MS);
        expect(page.onAir()?.id, `${timing}: the old verdict is not left on air after its Correct`).not.toBe(oldId);
        await page.idle();
        const held = OUTCOME_HOLDS(page);
        expect(held.filter((id) => id === newId).length, `${timing}: the corrected verdict airs at most once`).toBeLessThanOrEqual(1);
        expect(held.filter((id) => id === oldId).length, `${timing}: the old verdict aired at most once`).toBeLessThanOrEqual(1);
        expect(page.holdsOfSeq(repl.seq), `${timing}: the replacement's own seq never airs`).toBe(0);
        KIND_SEQUENCES.set(`${host} | ${k.id} | ${timing}`, held.join(" , ") || "(nothing)");
        pages.pop()!.unmount();
      }
      drove(host, `H8u | ${k.id}`, "R58 kind change");
    });
  });
});

// ── 4c. H8u chess (P18): ONE end slab - the result's - and never MATCH WON; the tie-break decision and a forfeit air none ──────────
const CHESS_ROWS = { checked: 0 };
describe.each(HOSTS)("H8u chess P18 through the real chain — host=%s", (host) => {
  const tiebreakRig = (): LedgerRig => {
    const rig = newLedger("boardgame", { cfg: { variant: "rapid", tiebreak: true } });
    rig.add("core.start", {});
    return rig;
  };
  const ENDS = [
    { name: "a win", decided: true, make: chessRig, play: (rig: LedgerRig) => rig.add("boardgame.result", { winner: HOME, method: DECISIVE_METHODS[0] }) },
    { name: "a draw", decided: true, make: chessRig, play: (rig: LedgerRig) => rig.add("boardgame.result", { winner: null, method: DRAWN_METHODS[0] }) },
    { name: "a draw sent to the tie-break", decided: false, make: tiebreakRig, play: (rig: LedgerRig) => rig.add("boardgame.result", { winner: null, method: DRAWN_METHODS[0] }) },
  ] as const;

  it("P18: across a win, a draw and a draw sent to the tie-break the page holds ONE slab - the result's - and MATCH WON / DRAW never enter hold (counted over the rows)", async () => {
    expect(designFor("boardgame").outcomeMoments, "the chess design lists no outcome producer").toEqual([]);
    for (const e of ENDS) {
      drawsMoment("boardgame");
      const rig = e.make();
      const page = await mount(rig, host);
      const sub = e.play(rig);
      const wire = route(rig);
      // Decided: the loader reads the deciding seq. A draw sent to the tie-break is NOT decided yet (the engine's outcome is still pending).
      if (e.decided) expect(wire.decidedSeq, `${e.name}: the loader read the decision`).toBe(sub.seq);
      else expect(wire.decidedSeq ?? null, `${e.name}: nothing is decided yet - the tie-break decides it`).toBeNull();
      await page.read(wire);
      await page.idle();
      expect(OUTCOME_HOLDS(page), `${e.name}: MATCH WON / DRAW never enter hold`).toEqual([]);
      expect(page.heldIds(), `${e.name}: the one end slab is the result's`).toEqual(idsAt("boardgame", wire, sub.seq));
      expect(page.heldIds().length, `${e.name}: and there is exactly one`).toBe(1);
      CHESS_ROWS.checked++;
      pages.pop()!.unmount();
    }
    drove(host, "H8u | chess", "P18 one end slab");
  });

  it("P18: a draw sent to the tie-break and DECIDED there airs no second slab; taking the tie-break back re-airs nothing; re-recording it airs nothing", async () => {
    drawsMoment("boardgame");
    const rig = tiebreakRig();
    const page = await mount(rig, host);
    const draw = rig.add("boardgame.result", { winner: null, method: DRAWN_METHODS[0] });
    await page.read(route(rig));
    await page.idle();
    const held = page.heldIds();
    expect(held, "premise: the draw's own slab aired").toEqual(idsAt("boardgame", route(rig), draw.seq));
    const tb = rig.add("boardgame.tiebreak", { rung: "rapid", winner: HOME });
    await page.read(route(rig));
    await page.watch(QUIET_MS);
    expect(page.heldIds(), "the tie-break's decision airs no slab").toEqual(held);
    rig.voidOf(tb);
    await page.read(route(rig));
    await page.watch(QUIET_MS);
    expect(page.heldIds(), "taking the tie-break back re-airs nothing").toEqual(held);
    rig.add("boardgame.tiebreak", { rung: "rapid", winner: AWAY });
    await page.read(route(rig));
    await page.watch(QUIET_MS);
    expect(page.heldIds(), "re-recording it airs nothing").toEqual(held);
    expect(OUTCOME_HOLDS(page)).toEqual([]);
    CHESS_ROWS.checked++;
    drove(host, "H8u | chess", "P18 tie-break");
  });

  it("P18: a `core.forfeit` is an award - no chess slab - and the same ledger decided by play airs the result slab once (the pair)", async () => {
    drawsMoment("boardgame");
    const forfeited = chessRig();
    const page = await mount(forfeited, host);
    forfeited.add("core.forfeit", { by: AWAY, reason: "disqualified" });
    const wire = route(forfeited);
    expect(wire.decidedType, "premise: the deciding event is the forfeit").toBe("core.forfeit");
    await page.read(wire);
    await page.watch(QUIET_MS);
    expect(page.heldIds(), "no chess slab for an award").toEqual([]);
    pages.pop()!.unmount();
    const played = chessRig();
    const page2 = await mount(played, host);
    const sub = played.add("boardgame.result", { winner: HOME, method: DECISIVE_METHODS[0] });
    const w2 = route(played);
    await page2.read(w2);
    await page2.idle();
    expect(page2.heldIds(), "the pair: decided by play, the result slab airs once").toEqual(idsAt("boardgame", w2, sub.seq));
    CHESS_ROWS.checked++;
    drove(host, "H8u | chess", "P18 forfeit + pair");
  });
});

// ── 4d. H8u the carrom toss (I1, P24; cricket rule 8, generic since G1): the OTHER position id, `0:toss`, source = the FOLD ──────────
// Carrom's toss must PRECEDE core.start (the engine refuses it after), so the toss rows run over an UN-STARTED ledger: one pre-match note makes the
// page's first read a folded, known one; the toss is recorded, taken back and re-recorded before the start, and `core.start` + a board come last.
const carromUntossed = (): LedgerRig => {
  const rig = newLedger("carrom");
  rig.add("core.note", { text: "pre-match" });
  return rig;
};
const startAndBank = (rig: LedgerRig, coins: number): FoldEnvelope => {
  rig.add("core.start", {});
  return bankBoard(rig, HOME, coins);
};
const CARROM_TOSS_ID = "0:toss";
describe.each(HOSTS)("H8u the carrom toss through the real chain — host=%s", (host) => {
  const hold = (page: Page) => page.until("the toss is on hold", () => onHold(page, CARROM_TOSS_ID));
  const first = (rig: LedgerRig) => rig.add("carrom.toss", { firstBreak: AWAY });
  const premise = () => {
    const d = designFor("carrom");
    expect(d.draws, "carrom's mapped design draws the toss").toContain("toss");
    expect(tossPositionOf("carrom", { sport: "carrom", toss: { firstBreakSide: 1 } }), "carrom declares a toss: position 0 while it stands").toBe(0);
    expect(tossSourceOf("carrom"), "its source is the FOLD").toBe("fold");
    PREMISES.set("carrom|toss", (PREMISES.get("carrom|toss") ?? 0) + 1);
  };

  it("K1: a toss before the first board airs once (the card is drawn); taken back ON AIR → pulled and forgotten; a re-record airs once more", async () => {
    premise();
    const rig = carromUntossed();
    const page = await mount(rig, host);
    const toss = first(rig);
    const w = route(rig);
    expect(w.carromToss, "the wire carries the toss: the side that breaks first").toEqual({ firstBreakSide: 1 });
    expect(w.scoringStarted, "play has not begun").toBe(false);
    await page.read(w);
    await hold(page);
    expect(designMarkupOf(page.tree()), "the design draws the toss card").toContain('data-testid="ovl-toss-card"');
    rig.voidOf(toss);
    const voided = route(rig);
    expect(voided.carromToss ?? null, "a voided toss leaves the wire").toBeNull();
    await page.read(voided);
    await page.watch(FOLD_MS + TOLERANCE_MS);
    expect(page.onAir()?.id, "pulled within a fold").not.toBe(CARROM_TOSS_ID);
    await page.idle();
    expect(page.holds(CARROM_TOSS_ID), "it held once, then went").toBe(1);
    rig.add("carrom.toss", { firstBreak: HOME });
    await page.read(route(rig));
    await page.idle();
    expect(page.holds(CARROM_TOSS_ID), "forgotten on the known fold, so the re-record airs once more").toBe(2);
    drove(host, "H8u | carrom toss", "K1 on air + redo");
  });

  it("K2: the positive pair — no take back: the card holds its hold and goes; and QUEUED is unreachable (nothing airs ahead of a pre-match toss: named)", async () => {
    premise();
    const rig = carromUntossed();
    const page = await mount(rig, host);
    first(rig);
    const w = route(rig);
    expect(w.recent!.filter((e) => !e.type.startsWith("core.") && e.type !== "carrom.toss"), "premise: no sport event stands in the window").toEqual([]);
    expect(momentsAt("carrom", w, 0), "no rule raises a moment for a toss").toEqual([]);
    await page.read(w);
    await hold(page);
    await page.idle();
    expect(page.holds(CARROM_TOSS_ID), "it held once").toBe(1);
    drove(host, "H8u | carrom toss", "K2 positive pair + queued unreachable");
  });

  it("K3: the first board → the toss leaves (pulled while up) and is never re-aired; that board TAKEN BACK → still not re-aired (the toss event survives, its position stays 0); a mount after play airs nothing", async () => {
    premise();
    const rig = carromUntossed();
    const page = await mount(rig, host);
    first(rig);
    await page.read(route(rig));
    await hold(page);
    const board = startAndBank(rig, 3);
    const w = route(rig);
    expect(w.scoringStarted, "play has begun").toBe(true);
    await page.read(w);
    await page.watch(FOLD_MS + TOLERANCE_MS);
    expect(page.onAir()?.id, "the first board pulls the toss").not.toBe(CARROM_TOSS_ID);
    await page.watch(QUIET_MS);
    expect(page.holds(CARROM_TOSS_ID), "held once").toBe(1);
    rig.voidOf(board);
    const back = route(rig);
    expect(back.carromToss, "premise: the toss event survives the board's take back").toEqual({ firstBreakSide: 1 });
    expect(back.scoringStarted, "premise: play has not begun again").toBe(false);
    await page.read(back);
    await page.watch(QUIET_MS);
    expect(page.holds(CARROM_TOSS_ID), "the toss was never undone: not re-aired when play un-starts").toBe(1);
    const late = await mount(rig, host, w);
    await late.watch(QUIET_MS);
    expect(late.holds(CARROM_TOSS_ID), "a page mounted after the first board never airs it").toBe(0);
    drove(host, "H8u | carrom toss", "K3 first board + take back");
  });

  it("K4: a match card up (Starting soon) then down, and a Reconnecting scene up then down → position 0 throughout: never re-aired", async () => {
    premise();
    const rig = carromUntossed();
    const page = await mount(rig, host);
    first(rig);
    const live1 = route(rig);
    await page.read(live1);
    await page.idle();
    expect(page.holds(CARROM_TOSS_ID), "premise: it aired").toBe(1);
    await page.read(wireOf(rig, { status: "scheduled" }));
    await page.watch(QUIET_MS);
    await page.read(live1);
    await page.watch(QUIET_MS);
    expect(page.holds(CARROM_TOSS_ID), "the match card hid it, the position never fell: not re-aired").toBe(1);
    page.channel.mute();
    await page.watch(STALE_AFTER_MS + 5_000);
    expect(page.channel.titles, "premise: the page went stale (the phone's contract word)").toContain("seazn-overlay:stale");
    expect(sceneIs(page.tree(), "reconnecting"), "premise: the Reconnecting scene is up").toBe(true);
    await page.read(live1); // a read WHILE stale draws but does not lift it
    page.channel.unmute();
    await page.read(live1); // a change message: proof of life
    await page.watch(QUIET_MS);
    expect(page.channel.titles, "premise: the page recovered").toContain("seazn-overlay:fresh");
    expect(sceneIs(page.tree(), "reconnecting"), "premise: the scene is down").toBe(false);
    expect(page.holds(CARROM_TOSS_ID), "the scene hid it but never undid it: not re-aired").toBe(1);
    drove(host, "H8u | carrom toss", "K4 match card + reconnecting");
  });

  it("K5: the source rows — taken back on a read whose WINDOW fell back → dropped (the fold is known); on a FOLD fallback → stays and is NOT forgotten, the next known read drops and forgets it; a fold fallback after it finished forgets nothing", async () => {
    premise();
    // (a) window fallback: the fold is intact, so the absence is proven
    {
      const rig = carromUntossed();
      const page = await mount(rig, host);
      const toss = first(rig);
      await page.read(route(rig));
      await hold(page);
      rig.voidOf(toss);
      const fell = fellBackSnapshot(route(rig), ["window"]);
      expect(fell.carromToss ?? null, "premise: the intact fold carries no toss").toBeNull();
      await page.read(fell);
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "the toss's source is the fold, so a window fallback cannot keep it").not.toBe(CARROM_TOSS_ID);
      pages.pop()!.unmount();
    }
    // (b) fold fallback: nothing proven; then the known read proves it
    {
      const rig = carromUntossed();
      const page = await mount(rig, host);
      const toss = first(rig);
      await page.read(route(rig));
      await hold(page);
      rig.voidOf(toss);
      const known = route(rig);
      await page.read(fellBackSnapshot(known, ["fold"]));
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "no evidence on a fold fallback: it stays up (`fallBack(\"fold\")` while on air: it holds, nothing forgotten)").toBe(CARROM_TOSS_ID);
      await page.read(known);
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "the next known read drops it").not.toBe(CARROM_TOSS_ID);
      rig.add("carrom.toss", { firstBreak: HOME });
      await page.read(route(rig));
      await page.idle();
      expect(page.holds(CARROM_TOSS_ID), "and forgets it: the re-record airs again").toBe(2);
      pages.pop()!.unmount();
    }
    // (c) a fold fallback AFTER it finished: its position reads null, so nothing is forgotten
    {
      const rig = carromUntossed();
      const page = await mount(rig, host);
      first(rig);
      const known = route(rig);
      await page.read(known);
      await page.idle();
      expect(page.holds(CARROM_TOSS_ID), "premise: it aired and finished").toBe(1);
      const fell = fellBackSnapshot(known, ["fold"]);
      expect(fell.carromToss ?? null, "premise: the fallback fold carries no toss").toBeNull();
      await page.read(fell);
      await page.watch(QUIET_MS);
      await page.read(known);
      await page.watch(QUIET_MS);
      expect(page.holds(CARROM_TOSS_ID), "never undone, so never re-aired").toBe(1);
    }
    drove(host, "H8u | carrom toss", "K5 source rows");
  });

  it("K6: undo and redo of the toss in ONE read → position 0 throughout, not re-aired; and the positions (`TOSS_ABSENT` for an absent toss, the guard the re-toss rows rest on)", async () => {
    premise();
    const rig = carromUntossed();
    const page = await mount(rig, host);
    const toss = first(rig);
    await page.read(route(rig));
    await hold(page);
    rig.voidOf(toss);
    rig.add("carrom.toss", { firstBreak: HOME });
    const w = route(rig);
    expect(w.carromToss, "the redo stands").toEqual({ firstBreakSide: 0 });
    await page.read(w);
    await page.watch(QUIET_MS);
    expect(page.holds(CARROM_TOSS_ID), "the id never left the list: held once, never re-aired").toBe(1);
    expect(tossPositionOf("carrom", null), "an absent toss on a known source is TOSS_ABSENT").toBe(TOSS_ABSENT);
    expect(TOSS_ABSENT, "below the toss card's own seq (0)").toBeLessThan(0);
    drove(host, "H8u | carrom toss", "K6 undo+redo one read + positions");
  });
});

// ── 5. the registry, the counts, and what is named rather than driven ──────────────────────────────────────────────────────────
const GROUP3_SPORTS = ["boardgame", "carrom", "generic"] as const;
/** What drives a rule that is NOT a `Row3`: the `DRIVEN` row name its tests record under (derived at the guard, so a row that stops running fails). */
const RULE_DRIVERS: Readonly<Record<string, string>> = {
  "boardgame|boardgame.result": "chess | decisive result",
  "carrom|derived.carromBoard": "carrom | BOARD n (derived.carromBoard)",
};
interface Owed3 {
  id: string;
  why: string;
  owner: string;
  /** The title fragment in THIS file that proves an "unreachable" entry unreachable. */
  check?: string;
}
const OWED3: readonly Owed3[] = [
  { id: "chess result QUEUED", why: "the result is the registry's only chess rule and it decides the match, so nothing can queue ahead of it or behind it", owner: "unreachable", check: "CH6: QUEUED is unreachable for chess" },
  { id: "generic outcome slab QUEUED behind a rule slab", why: "a generic result card raises no rule slab (the matchOver rules raise none by design, C4), so there is no lead slab to queue behind; carrom IS driven queued (a lead slab raised after the mount, counted per host in KIND_SEQUENCES)", owner: "unreachable", check: "O2: undone while QUEUED" },
  { id: "the forget ledger (`retractBy`) for an outcome slab", why: "an outcome id is a LEDGER id (`<decidedSeq>:matchWon:<winner>`): a voided decision never returns and a re-decision is a new seq, so `seen` never forgets one - proven by the re-served decided answer not re-holding", owner: "unreachable", check: "O1: undone ON AIR" },
  { id: "the carrom toss QUEUED behind another moment", why: "before the first board no rule raises a slab for a toss, and the sponsor plan is the DB's: there is no item to queue it behind", owner: "unreachable", check: "K2: the positive pair" },
  { id: "a finished DRAW / MATCH WON re-air after a Correct that CHANGES THE KIND (R58, a finished verdict)", why: "the owner has not ruled whether the winner-flip re-air (2026-12-02) extends to DRAW; these rows pin only what holds under either reading and RECORD the shipped sequence", owner: "H13" },
  { id: "the break card and its assignment in (b)/(c)", why: "no group 3 design draws a break card yet", owner: "H9u" },
];

describe("anti-vacuity — every row driven on both hosts; every owed row named; the registry's group 3 rules all covered", () => {
  it("each (host x row x generic body) ran, and every host has chess, carrom BOARD n and the Correct rows", () => {
    const generic = [...DRIVEN.entries()].filter(([k]) => ROWS3.some((r) => k.includes(`| ${r.matrix} | `)) && !k.includes("| CR ") && !k.includes("W window re-entry"));
    expect(ROWS3.length, "rows listed").toBeGreaterThan(0);
    expect(generic.length, "generic bodies run (hosts x rows x names)").toBe(HOSTS.length * ROWS3.length * MOMENT_ROW_NAMES.length);
    for (const host of HOSTS) {
      for (const needle of ["chess | decisive result | CH1", "chess | drawn result | CH1", "chess | result | CH6", "carrom | BOARD n (derived.carromBoard) | BN1", "carrom | BOARD n (derived.carromBoard) | BN6", "carrom | BOARD n (derived.carromBoard) | BN11", "carrom | out-of-order voids | (c2)"]) {
        expect([...DRIVEN.keys()].filter((k) => k.startsWith(`${host} | `) && k.includes(needle)).length, `${host}: ${needle}`).toBeGreaterThan(0);
      }
      expect([...DRIVEN.keys()].filter((k) => k.startsWith(`${host} | `) && k.includes("| CR ")).length, `${host}: Correct rows ran`).toBe(CORRECTIONS3.length);
    }
  });

  it("the window re-entry row ran for every row that declares a filler, on both hosts (a row without one is named: the game row)", () => {
    const withFiller = ROWS3.filter((r) => r.filler !== undefined);
    expect(withFiller.length, "rows with a filler").toBeGreaterThan(0);
    expect(ROWS3.filter((r) => r.filler === undefined).map((r) => r.matrix), "the rows with no window row are named").toEqual(["carrom | GAME n WON (derived.carromGame)"]);
    const w = [...DRIVEN.keys()].filter((k) => k.includes("| W window re-entry"));
    expect(w.length, "W rows run = hosts x rows with a filler").toBe(HOSTS.length * withFiller.length);
  });

  // The group 3 half of the registry guard `group12-undo.test.tsx` names: every moment rule the registry declares for a group 3 sport is
  // driven by a `Row3`, by a named driver that actually ran, or is not a rule at all.
  it("every moment rule the registry declares for a group 3 sport is driven by a row or by a driver that ran", () => {
    let required = 0;
    for (const sport of GROUP3_SPORTS) {
      const rules = Object.keys(MOMENT_RULES[sport] ?? {});
      expect(rules.length, `${sport} declares rules`).toBeGreaterThan(0);
      for (const rule of rules) {
        required++;
        const byRow = ROWS3.some((r) => r.sport === sport && r.rule === rule);
        const driver = RULE_DRIVERS[`${sport}|${rule}`];
        const byDriver = driver !== undefined && [...DRIVEN.keys()].some((k) => k.includes(`| ${driver} |`));
        expect(byRow || byDriver, `${sport} | ${rule}: no row drives it and no named driver ran`).toBe(true);
      }
    }
    expect(required, "rules required (anti-vacuity: boardgame 1 + carrom 3 + generic 1)").toBe(5);
    for (const r of ROWS3) expect(Object.hasOwn(MOMENT_RULES[r.sport] ?? {}, r.rule), `${r.matrix}: rule ${r.rule} is in the registry`).toBe(true);
    for (const k of Object.keys(RULE_DRIVERS)) {
      const [sport, rule] = k.split("|");
      expect(Object.hasOwn(MOMENT_RULES[sport!] ?? {}, rule!), `${k} is in the registry`).toBe(true);
    }
  });

  it("every sport the rows touch had its mapped design's `draws` asserted (counted), and the pad offered Corrects (counted) — a skip is named, never silent", () => {
    for (const sport of GROUP3_SPORTS) expect(PREMISES.get(sport) ?? 0, `${sport}: the draws-a-moment premise was asserted`).toBeGreaterThan(0);
    expect(OFFERED.count, "the pad offered at least one Correct (else every Correct row skipped)").toBeGreaterThan(0);
    for (const [k, why] of SKIPPED) expect(why.length, `${k}: a named reason`).toBeGreaterThan(20);
    // The pad's own answers, recorded: the Corrects it does NOT offer (a COMPLETE event is not a partial dock answer; no chip changes the
    // winner or who covered the queen). A change in either direction - a new skip, or a skip that now offers - is a finding to read.
    expect([...SKIPPED.keys()].sort(), "the Corrects the pad does not offer, by name").toEqual([
      "carrom | BN11 queen answer Correct",
      "carrom | FOUL (carrom.game.adjust) | a foul re-recorded as `other` (R45: a scorer's correction airs nothing)",
      "chess | result Correct win → draw",
      "generic | SCORE (generic.score) | +3 re-recorded as -3 (nothing new airs)",
    ]);
  });

  it("every OWED entry names its reason and owner, and each 'unreachable' one is proven by a test in this file", () => {
    const own = readFileSync(fileURLToPath(import.meta.url), "utf8");
    expect(OWED3.length).toBeGreaterThan(0);
    const ids = new Set<string>();
    for (const o of OWED3) {
      expect(ids.has(o.id), `${o.id}: unique`).toBe(false);
      ids.add(o.id);
      expect(o.why.length, `${o.id}: a reason`).toBeGreaterThan(20);
      expect(["H9u", "H13", "unreachable"], `${o.id}: a known owner`).toContain(o.owner);
      if (o.owner === "unreachable") {
        expect(o.check, `${o.id}: names its proof`).toBeDefined();
        expect(own.split(`"${o.check}`).length, `${o.id}: the test "${o.check}" exists`).toBeGreaterThan(2);
      }
    }
  });

  it("H8u: every outcome case, kind change, chess row and toss row ran on BOTH hosts (counted), every design premise was asserted, and the shipped kind-change sequences are recorded", () => {
    const OUTCOME_ROWS = ["O1 on air + seen + redo", "O2 queued + after", "O3 core append", "O4 fallbacks"] as const;
    let outcomeRows = 0;
    for (const host of HOSTS) {
      for (const c of OUTCOMES) {
        for (const n of [...OUTCOME_ROWS, c.kind === "win" ? "O5 forfeit + pair" : "O5 share abandon + pair"]) {
          expect(DRIVEN.get(`${host} | H8u | ${c.id} | ${n}`), `${host}: ${c.id} ${n}`).toBe(1);
          outcomeRows++;
        }
        if (c.kind === "win") expect(DRIVEN.get(`${host} | H8u | ${c.id} | O5b stored forfeit shape`), `${host}: ${c.id} O5b`).toBe(1);
      }
      for (const k of KIND_CHANGES) expect(DRIVEN.get(`${host} | H8u | ${k.id} | R58 kind change`), `${host}: ${k.id}`).toBe(1);
      for (const n of ["R carrom deciding board Correct", "R generic result Correct"]) {
        expect([...DRIVEN.keys()].filter((key) => key.startsWith(`${host} | H8u | `) && key.endsWith(` | ${n}`)).length, `${host}: ${n}`).toBe(1);
      }
      for (const n of ["P18 one end slab", "P18 tie-break", "P18 forfeit + pair"]) expect(DRIVEN.get(`${host} | H8u | chess | ${n}`), `${host}: chess ${n}`).toBe(1);
      for (const n of ["K1 on air + redo", "K2 positive pair + queued unreachable", "K3 first board + take back", "K4 match card + reconnecting", "K5 source rows", "K6 undo+redo one read + positions"]) {
        expect(DRIVEN.get(`${host} | H8u | carrom toss | ${n}`), `${host}: carrom toss ${n}`).toBe(1);
      }
    }
    expect(outcomeRows, "outcome rows run = hosts x (4 cases x 5 rows)").toBe(HOSTS.length * OUTCOMES.length * 5);
    // the design premises: each outcome sport asserted per outcome row (x2 hosts) plus the kind-change and Correct rows
    expect(PREMISES.get("carrom|outcome") ?? 0, "carrom outcome premises").toBeGreaterThan(0);
    expect(PREMISES.get("generic|outcome") ?? 0, "generic outcome premises").toBeGreaterThan(0);
    expect(PREMISES.get("carrom|toss") ?? 0, "carrom toss premises").toBeGreaterThan(0);
    expect(CHESS_ROWS.checked, "chess end rows: 3 + 1 + 1 per host").toBe(HOSTS.length * 5);
    // the recorded kind-change sequences: a counted table, never empty; every case x timing x host is either a sequence or a named unreachable
    expect(KIND_SEQUENCES.size, "the sequences recorded: hosts x cases x timings (generic's queued is named unreachable)").toBeGreaterThanOrEqual(HOSTS.length * KIND_CHANGES.length * 3);
    for (const [key, seq] of KIND_SEQUENCES) expect(seq.length, `${key}: a recorded sequence or a named reason`).toBeGreaterThan(0);
    for (const host of HOSTS) {
      const reached = [...KIND_SEQUENCES].filter(([k, v]) => k.startsWith(`${host} | `) && k.endsWith(" | queued") && !v.startsWith("unreachable"));
      expect(reached.length, `${host}: the queued timing was driven for the carrom kind changes (2 cases)`).toBe(2);
    }
    console.log(`H8u shipped sequences (R58, held ids after the kind-changing Correct):\n${[...KIND_SEQUENCES].map(([k, v]) => `  ${k} => ${v}`).join("\n")}`);
  });

  it("the BN keys cannot collide: a board number stays below the stride (the plan's key scheme, from the producer's own constant)", () => {
    expect(CARROM_BOARD_KEY_STRIDE).toBeGreaterThan(0);
    expect(carromBoardKey(2, 1), "game 2's board 1 is not game 1's").not.toBe(carromBoardKey(1, 1));
    expect(carromBoardKey(1, CARROM_BOARD_KEY_STRIDE - 1)! % CARROM_BOARD_KEY_STRIDE).toBe(CARROM_BOARD_KEY_STRIDE - 1);
  });
});
