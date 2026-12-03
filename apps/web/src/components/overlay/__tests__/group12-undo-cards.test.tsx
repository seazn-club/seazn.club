// Per-sport overlay groups 1-2 G5c (R40, R56, R58, R60 + the owner's 2026-12-02 MATCH WON ruling) — undo, void, re-record and Correct of the
// set design's BREAK CARDS, MATCH WON and the match tag, THROUGH THE REAL CHAIN on both page paths (`host=phone` first): a ledger written
// through the engine's own schemas -> the loader's own pure body (`wireOf`) -> the REAL stage (`OverlayStage` / `PhoneOverlayStage`) ->
// `stageRead` / `nextBaselines` / `stageIncoming` -> `useMomentQueue` -> the core's `data-onair` and the design's own markup.
//
// WHAT THIS EXTENDS (and does not repeat): `group12-undo.test.tsx` already drives every set-winning point's SET/GAME slab AND the card it
// opens (its `momentsAt` counts the design's own cards since the G5b switch), through the four timings, the fallbacks, the twin. What it
// cannot reach is the break kinds a point does not close (a changeover, a timeout, an interval), a card-specific face (who called a
// timeout), the match tag, MATCH WON, a Correct that OPENS a break (R60) and the winner-flip re-air. Those are here, per sport x break KIND
// (the walks `setWalks()` plays - one per kind `SET_BREAK_CARDS` lists) x host.
//
// EXPECTATIONS come from the ledger and the engine, never from the producer under test: a card's id is `<opener's ledger seq>:breakCard`
// (the seq `rig.add` returned), its kind is the walk's (the engine's `naturalBreaks` declaration, held by `break-mapping.test.ts`), MATCH
// WON's winner is `rig.fold().outcome.winner`, a break's unit and size are the module's.
//
// WHAT IS NOT HERE: the break's SPONSOR (no plan is on this wire; `undo-sponsor-assignments.test.ts` and `load-corrected-root.test.ts` are the
// DB-gated half) and the compositor host (G8). The stopped-replay row simulates the loader's own fallback answer (`fellBack` names the
// window and the plan, `decidedSeq` nulled) instead of a one-shot throw inside `replayDerived`; the production catch is `load-fell-back.test.ts`'s.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { OVERLAY_RECENT_WINDOW } from "@/lib/overlay-recent-types";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import { AWAY, HOME, moduleOf, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { MATCH_TAG_ON_LOAD_MS } from "../core/match-tag";
import { setWalks } from "../designs/set/__tests__/_set-card-frames";
import { game, point, points, setScript, startedLedger, winSet } from "../designs/set/__tests__/_set-frames";
import type { SetSport } from "../designs/set/box";
import { SET_BREAK_CARDS } from "../designs/set/break-cards";
import { designMarkupOf, frameOf } from "./_design-tree";
import { OPENS, rallyType } from "./undo-opens";
import { fellBackSnapshot } from "./_reads";
import { FOLD_MS, HOSTS, QUIET_MS, TOLERANCE_MS, momentsAt, mountPage, neverAnswering, route, type Host, type LiveBag, type Page } from "./undo-path";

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
vi.setConfig({ testTimeout: 90_000 });

const NOW = Date.parse("2026-12-03T12:00:00.000Z");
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
const NAMES: Readonly<Record<string, string>> = { [HOME]: "Home XI", [AWAY]: "Away XI" };

/** The wire the route would serve: a decided ledger is served FINALIZED (the write path stamps the row), an undecided one in play. */
function routeD(rig: LedgerRig, lastSeq?: number): OverlayLiveData {
  const bound = lastSeq === undefined ? {} : { lastSeq };
  const live0 = wireOf(rig, { ...bound, status: "in_play" });
  const w = live0.outcome === null || live0.outcome === undefined ? live0 : wireOf(rig, { ...bound, status: "finalized" });
  if (w.fellBack !== undefined) throw new Error("rig: the route's own answer carries fellBack");
  return w;
}
async function mount(rig: LedgerRig, host: Host, wire: OverlayLiveData = routeD(rig), sides?: Parameters<typeof mountPage>[0]["sides"]): Promise<Page> {
  const p = await mountPage({ rig, host, wire, live: bag, ...(sides === undefined ? {} : { sides }) });
  pages.push(p);
  return p;
}
const onHold = (page: Page, id: string): boolean => page.onAir()?.id === id && page.onAir()?.phase === "hold";
const cardId = (seq: number): string => `${seq}:breakCard`;
const matchWonId = (seq: number, winner: string): string => `${seq}:matchWon:${winner}`;
const matchWonHolds = (page: Page): string[] => page.heldIds().filter((id) => id.includes(":matchWon"));
const cardHolds = (page: Page): string[] => page.heldIds().filter((id) => id.includes(":breakCard"));
const markup = (page: Page): string => designMarkupOf(page.tree());
const tagShown = (page: Page): boolean => frameOf(page.tree())!.matchTag.visible && markup(page).includes('data-testid="ovl-match-tag"');
/** Every figure the score box draws (`st-cell-*`, `st-label-*`, the head, the tiebreak): what "the set box reverts" compares. */
function boxFigures(html: string): string[] {
  return [...html.matchAll(/<(\w+)[^>]*data-testid="(st-(?:cell|label|head|tiebreak)[^"]*)"[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => `${m[2]}=${m[3]!.replace(/<[^>]*>/g, "")}`);
}
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => m[2]!.replace(/<[^>]*>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&"));

/** The atomic Correct, as the console writes it (R55): the void of the replaced event, then its replacement naming it. The plan's
 *  `amend()` helper does not exist; this is the same pair `group12-undo-correct.test.tsx` writes, kept test-side. */
function amend(rig: LedgerRig, old: FoldEnvelope, type: string, payload: Record<string, unknown>): FoldEnvelope {
  rig.voidOf(old);
  return rig.add(type, payload, { replaces: old.id });
}
const payloadOf = (e: FoldEnvelope): Record<string, unknown> => ({ ...(e.payload as Record<string, unknown>) });

// ---------------------------------------------------------------------------------------------------------------------------------
// The break cases: one per (sport, carded kind) walk.
// ---------------------------------------------------------------------------------------------------------------------------------
type Make = () => LedgerRig;
interface CardCase {
  id: string;
  sport: SetSport;
  kind: string;
  /** The ledger up to the page's mount: the walk's own play minus its opener. */
  make: Make;
  /** THE subject: the opener (the walk's last event, written again). Stateless: callable again after its void. */
  subject(rig: LedgerRig): FoldEnvelope;
  /** The QUEUED variant: the card behind something else the same read raises. `ahead` null = behind the opener's own slab. */
  queued: { make: Make; ahead: ((rig: LedgerRig) => FoldEnvelope) | null; /** set where NO moment can stand ahead of the card inside the window: the row then PROVES that, by name */ unreachable?: string; /** events between the two that raise nothing (read APART from `ahead`: the window holds eight) */ between?: (rig: LedgerRig) => void; subject(rig: LedgerRig): FoldEnvelope };
  /** Fillers that raise no break and no slab (the window row). */
  filler(rig: LedgerRig): FoldEnvelope;
  /** True when the subject changes the score box (a point), false for a timeout. */
  scoresPoint: boolean;
}
const alternate = (rig: LedgerRig): FoldEnvelope => point(rig, rig.events.length % 2 === 0 ? 0 : 1);

function replayOf(id: string): { sport: SetSport; kind: string; make: Make; subject: CardCase["subject"]; opener: FoldEnvelope } {
  const walks = setWalks(id);
  expect(walks, `premise: exactly one walk is named ${id}`).toHaveLength(1);
  const walk = walks[0]!;
  const events = walk.rig.events;
  expect(events[0]!.type, "premise: a walk starts with core.start").toBe("core.start");
  const opener = events.at(-1)!;
  return {
    sport: walk.sport,
    kind: walk.kind,
    opener,
    make: () => {
      const rig = startedLedger(walk.sport);
      for (const e of events.slice(1, -1)) rig.add(e.type as string, e.payload);
      return rig;
    },
    subject: (rig) => rig.add(opener.type as string, opener.payload),
  };
}
const timeoutBy = (side: string) => (rig: LedgerRig) => rig.add(`${rig.key}.timeout`, { by: side });

function buildCases(): CardCase[] {
  const mk = (id: string, queued: (r: ReturnType<typeof replayOf>) => CardCase["queued"]): CardCase => {
    const r = replayOf(id);
    return { id, sport: r.sport, kind: r.kind, make: r.make, subject: r.subject, queued: queued(r), filler: alternate, scoresPoint: !String(r.opener.type).endsWith(".timeout") };
  };
  const own = (r: ReturnType<typeof replayOf>): CardCase["queued"] => ({ make: r.make, ahead: null, subject: r.subject });
  /** Each side has its own timeout allowance: the card queues behind the OTHER side's timeout, recorded just before it in the same read. */
  const behindTimeout = (sport: SetSport, lead: string, aheadSide: string, subjectSide: string): CardCase["queued"] => ({
    make: () => {
      const rig = startedLedger(sport);
      points(rig, lead);
      return rig;
    },
    ahead: timeoutBy(aheadSide),
    subject: timeoutBy(subjectSide),
  });
  return [
    // A changeover opens at the game that ends the third: the ace that wins it raises its own slab ahead of the card.
    mk("tennis/changeover", () => ({
      make: () => {
        const rig = startedLedger("tennis");
        game(rig, 0);
        game(rig, 1);
        points(rig, "HH");
        return rig;
      },
      ahead: (rig) => rig.add("tennis.point", { by: HOME, meta: { kind: "ace" } }),
      subject: (rig) => point(rig, 0),
    })),
    mk("tennis/set_end", own),
    // The interval at 11 is once a game: the card behind it is the PREVIOUS game's end (its slab and card), in the same read.
    mk("badminton/interval", () => ({
      make: () => {
        const rig = startedLedger("badminton");
        points(rig, setScript(rig, 0).slice(0, -1));
        return rig;
      },
      ahead: (rig) => point(rig, 0),
      between: (rig) => points(rig, "H".repeat(10)),
      subject: (rig) => point(rig, 0),
      unreachable: "the interval opens at 11 points, a game's end is 11 events back (past the eight-event window) and nothing in between raises a moment",
    })),
    mk("badminton/game_end", own),
    mk("tabletennis/timeout", () => behindTimeout("tabletennis", "HAH", HOME, AWAY)),
    mk("tabletennis/game_end", own),
    mk("volleyball/timeout", () => behindTimeout("volleyball", "AHHA", AWAY, HOME)),
    mk("volleyball/set_end", own),
  ];
}
const CASES = buildCases();

const DRIVEN = new Map<string, number>();
const drove = (c: { id: string }, host: Host, name: string): void => {
  const k = `${host} | ${c.id} | ${name}`;
  DRIVEN.set(k, (DRIVEN.get(k) ?? 0) + 1);
};
const CARD_ROWS = ["queued", "on air", "after", "re-recorded", "undo+redo one read", "window re-entry", "match tag", "DOM twin"] as const;

/** The opener's moments split into the card(s) and the rest (the rules' slabs), over a wire - the producers' answer, used only for COUNTS. */
function splitAt(c: CardCase, wire: OverlayLiveData, seq: number): { cards: ReturnType<typeof momentsAt>; rest: ReturnType<typeof momentsAt> } {
  const all = momentsAt(c.sport, wire, seq);
  return { cards: all.filter((m) => m.graphic === "breakCard"), rest: all.filter((m) => m.graphic !== "breakCard") };
}
/** Premise shared by every row: the subject raises ONE card, of the walk's kind, keyed on the opener's own ledger seq. */
function expectOneCard(c: CardCase, wire: OverlayLiveData, sub: FoldEnvelope): void {
  const { cards } = splitAt(c, wire, sub.seq);
  expect(cards.map((m) => m.breakCard?.kind), `${c.id}: the opener raises one card, of the engine's kind`).toEqual([c.kind]);
  expect(cards[0] === undefined ? "" : `${cards[0].seq}:${cards[0].slot}`, "keyed on the opener's own ledger seq").toBe(cardId(sub.seq));
}

describe.each(HOSTS)("G5c break cards on the set design — host=%s", (host) => {
  describe.each(CASES)("$id", (c) => {
    it("queued: undone while the card waits behind another moment → it never airs; what is ahead still finishes", async () => {
      if (c.queued.unreachable !== undefined) {
        // NAMED UNREACHABLE, proven: the earlier game's end leaves the window before the interval opens, and no event between raises a moment.
        const rig = c.queued.make();
        const ahead = c.queued.ahead!(rig);
        c.queued.between?.(rig);
        const sub = c.queued.subject(rig);
        expect(sub.seq - ahead.seq, `${c.id}: the earlier moment is past the window by the time the card's opener is written`).toBeGreaterThanOrEqual(OVERLAY_RECENT_WINDOW);
        let quiet = 0;
        for (let seq = ahead.seq + 1; seq < sub.seq; seq++) {
          expect(momentsAt(c.sport, route(rig, seq), seq), `${c.id}: the event at seq ${seq} raises nothing`).toEqual([]);
          quiet++;
        }
        expect(quiet, "anti-vacuity: events checked").toBe(sub.seq - ahead.seq - 1);
        expect(quiet).toBeGreaterThan(0);
        drove(c, host, "queued");
        return;
      }
      const rig = c.queued.make();
      const page = await mount(rig, host);
      const ahead = c.queued.ahead?.(rig) ?? null;
      let aheadBeats = 0;
      if (ahead !== null) {
        // the earlier event is read ALONE first (the window holds eight events, and the card's opener may be more than eight past it)
        const wireAhead = route(rig);
        aheadBeats = momentsAt(c.sport, wireAhead, ahead.seq).length;
        expect(aheadBeats, "premise: the earlier event raises a moment ahead of the card").toBeGreaterThan(0);
        await page.read(wireAhead);
        await page.until("the earlier event's moment is on hold", () => page.onAir()?.phase === "hold");
        c.queued.between?.(rig);
      }
      const sub = c.queued.subject(rig);
      const wireA = route(rig);
      expectOneCard(c, wireA, sub);
      const ownSlabs = splitAt(c, wireA, sub.seq).rest.length;
      if (ahead === null) expect(ownSlabs, "premise: the opener's own slab is ahead of its card").toBeGreaterThan(0);
      await page.read(wireA);
      await page.until("a moment that is not the card is on hold", () => page.onAir()?.phase === "hold" && page.onAir()!.id !== cardId(sub.seq));
      expect(page.holds(cardId(sub.seq)), "the card is queued behind it").toBe(0);
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(QUIET_MS);
      expect(page.holds(cardId(sub.seq)), "the undone card never airs").toBe(0);
      if (ahead !== null) expect(page.holdsOfSeq(ahead.seq), "the moment ahead of it still finishes, every beat once").toBe(aheadBeats);
      else expect(page.holdsOfSeq(sub.seq), "the opener's slab held once and was pulled; its card never aired").toBe(1);
      drove(c, host, "queued");
    });

    it("on air: undone while the card HOLDS → out within a fold, nothing of that break airs after, the box reverts", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      const wireA = route(rig);
      expectOneCard(c, wireA, sub);
      const { rest } = splitAt(c, wireA, sub.seq);
      const id = cardId(sub.seq);
      await page.read(wireA);
      await page.until("the card is on hold", () => onHold(page, id));
      const withEvent = boxFigures(markup(page));
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "the pulled card is out within a fold").not.toBe(id);
      await page.idle();
      await page.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      expect(page.holds(id), "it held once; it never re-airs").toBe(1);
      expect(page.holdsOfSeq(sub.seq), "its own slab(s) aired once each, the card once, nothing else").toBe(rest.length + 1);
      // the set box reverts to the twin's that never had the event
      const twin = c.make();
      const twinPage = await mount(twin, host);
      await twinPage.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      const reverted = boxFigures(markup(page));
      expect(reverted.length, "anti-vacuity: the box drew figures").toBeGreaterThan(0);
      expect(reverted, "the box is the twin's").toEqual(boxFigures(markup(twinPage)));
      if (c.scoresPoint) expect(withEvent, "the event HAD an effect on the box (the revert is not vacuous)").not.toEqual(reverted);
      drove(c, host, "on air");
    });

    it("after: undone once the card rode out → never re-aired, no second card", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      const wireA = route(rig);
      expectOneCard(c, wireA, sub);
      const beats = momentsAt(c.sport, wireA, sub.seq).length;
      await page.read(wireA);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "premise: it all aired").toBe(beats);
      const total = page.heldIds().length;
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(QUIET_MS);
      expect(page.holds(cardId(sub.seq)), "a finished card stays finished").toBe(1);
      expect(page.heldIds().length, "zero new airings of anything").toBe(total);
      drove(c, host, "after");
    });

    it("re-recorded: undone then written again → the NEW seq's card holds once, and still once when the window is re-sent", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub1 = c.subject(rig);
      const wireA = route(rig);
      await page.read(wireA);
      await page.idle();
      rig.voidOf(sub1);
      await page.read(route(rig));
      const sub2 = c.subject(rig);
      expect(sub2.seq, "a redo is a NEW seq (P18)").toBeGreaterThan(sub1.seq);
      const wireC = route(rig);
      expectOneCard(c, wireC, sub2);
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holds(cardId(sub2.seq)), "the redo's card airs once").toBe(1);
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holds(cardId(sub2.seq)), "still once after the window is re-sent").toBe(1);
      expect(page.holds(cardId(sub1.seq)), "the undone one is not aired again").toBe(1);
      expect(cardHolds(page), "two cards in all, one per ledger seq").toEqual([cardId(sub1.seq), cardId(sub2.seq)]);
      drove(c, host, "re-recorded");
    });

    it("undo + redo in ONE read: the old card is pulled, the new one holds once", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub1 = c.subject(rig);
      const wireA = route(rig);
      await page.read(wireA);
      await page.until("the card is on hold", () => onHold(page, cardId(sub1.seq)));
      rig.voidOf(sub1);
      const sub2 = c.subject(rig);
      const wireB = route(rig);
      expectOneCard(c, wireB, sub2);
      await page.read(wireB);
      await page.watch(QUIET_MS);
      expect(page.holds(cardId(sub1.seq)), "the old card held once and was pulled").toBe(1);
      expect(page.holds(cardId(sub2.seq)), "the new seq's card airs once").toBe(1);
      drove(c, host, "undo+redo one read");
    });

    it("window re-entry: the opener leaves `recent`, the newest event is undone, it is BACK, and its card holds 0 more times", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      const wireA = route(rig);
      await page.read(wireA);
      await page.until("idle", () => page.onAir() === null, 4 * QUIET_MS);
      expect(page.holds(cardId(sub.seq)), "premise: the card aired").toBe(1);
      const fill: FoldEnvelope[] = [];
      for (let i = 0; i < OVERLAY_RECENT_WINDOW; i++) fill.push(c.filler(rig));
      const wireOut = route(rig);
      expect(wireOut.recent!.map((e) => e.seq), "anti-vacuity: the opener LEFT the window").not.toContain(sub.seq);
      expect(OVERLAY_RECENT_WINDOW, "premise: the window is eight events").toBeGreaterThan(0);
      await page.read(wireOut);
      await page.watch(2 * QUIET_MS);
      rig.voidOf(fill.at(-1)!);
      const wireBack = route(rig);
      expect(wireBack.recent!.map((e) => e.seq), "anti-vacuity: the opener is BACK in the window").toContain(sub.seq);
      await page.read(wireBack);
      await page.watch(2 * QUIET_MS);
      expect(page.holds(cardId(sub.seq)), "rule 1: its ledger id never left `seen`").toBe(1);
      expect(cardHolds(page), "and no other card aired for the filler").toEqual([cardId(sub.seq)]);
      drove(c, host, "window re-entry");
    });

    it("match tag: it comes with the card, and leaves with it when the opener is undone; the re-recorded opener's card brings it back once", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      await page.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      expect(tagShown(page), "premise: the tag has gone (its first six seconds are over)").toBe(false);
      const sub1 = c.subject(rig);
      const wireA = route(rig);
      const { rest } = splitAt(c, wireA, sub1.seq);
      await page.read(wireA);
      if (rest.length > 0) {
        // the negative pair: a slab on air does not raise the tag
        await page.until("the opener's slab is on air", () => page.onAir() !== null && page.onAir()!.id !== cardId(sub1.seq));
        expect(tagShown(page), "a moment on air does not raise the tag").toBe(false);
      }
      await page.until("the card is on hold", () => onHold(page, cardId(sub1.seq)));
      expect(tagShown(page), "the tag shows with a break card").toBe(true);
      rig.voidOf(sub1);
      await page.read(route(rig));
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id).not.toBe(cardId(sub1.seq));
      expect(tagShown(page), "the opener undone: the tag leaves with the card").toBe(false);
      const sub2 = c.subject(rig);
      await page.read(route(rig));
      await page.until("the new card is on hold", () => onHold(page, cardId(sub2.seq)));
      expect(tagShown(page), "the re-recorded opener's card brings the tag back").toBe(true);
      await page.idle();
      expect(tagShown(page), "and it leaves again when that card does").toBe(false);
      expect(page.holds(cardId(sub2.seq)), "once").toBe(1);
      drove(c, host, "match tag");
    });

    it("DOM twin: after the undo the page's design markup EQUALS a page that never had the event (both known reads)", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      await page.read(route(rig));
      await page.until("the card is on hold", () => onHold(page, cardId(sub.seq)));
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.idle();
      await page.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      const twin = c.make();
      const twinPage = await mount(twin, host);
      await twinPage.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      const a = markup(page);
      expect(a.length, "anti-vacuity: the design drew").toBeGreaterThan(200);
      expect(a, "the voided page draws the twin's markup").toBe(markup(twinPage));
      drove(c, host, "DOM twin");
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The called-by face: who called a timeout (set design, G5b I-1), through undo, re-record and Correct.
// ---------------------------------------------------------------------------------------------------------------------------------
const TIMEOUT_CASES = CASES.filter((c) => c.kind === "timeout");
/** The side the walk's timeout names, read off the ledger the walk wrote (the engine's own event), never typed. */
const calledBy = (e: FoldEnvelope): string => (e.payload as { by: string }).by;
const other = (side: string): string => (side === HOME ? AWAY : HOME);

describe.each(HOSTS)("G5c the timeout card's called-by side — host=%s", (host) => {
  describe.each(TIMEOUT_CASES)("$id", (c) => {
    it("undone while on air → gone; the same timeout recorded by the OTHER side names that side", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub1 = c.subject(rig);
      const by1 = calledBy(sub1);
      await page.read(route(rig));
      await page.until("the card is on hold", () => onHold(page, cardId(sub1.seq)));
      expect(textsOf(markup(page), "ovl-break-by-side"), "the card names the caller").toEqual([NAMES[by1]]);
      rig.voidOf(sub1);
      await page.read(route(rig));
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id).not.toBe(cardId(sub1.seq));
      const sub2 = timeoutBy(other(by1))(rig);
      await page.read(route(rig));
      await page.until("the new card is on hold", () => onHold(page, cardId(sub2.seq)));
      expect(textsOf(markup(page), "ovl-break-by-side"), "the new card names the OTHER side").toEqual([NAMES[other(by1)]]);
      expect(textsOf(markup(page), "ovl-break-by-side")).not.toEqual([NAMES[by1]]);
      await page.idle();
      expect(cardHolds(page), "two cards, one per ledger seq").toEqual([cardId(sub1.seq), cardId(sub2.seq)]);
      drove(c, host, "called-by undo");
    });

    it("Correct (R56): the caller corrected ON AIR swaps the name within the SAME hold; after it finished nothing re-airs; while queued it airs once with the corrected side", async () => {
      // on air
      {
        const rig = c.make();
        const page = await mount(rig, host);
        const sub = c.subject(rig);
        const by = calledBy(sub);
        await page.read(route(rig));
        await page.until("the card is on hold", () => onHold(page, cardId(sub.seq)));
        expect(textsOf(markup(page), "ovl-break-by-side")).toEqual([NAMES[by]]);
        const repl = amend(rig, sub, sub.type as string, { ...payloadOf(sub), by: other(by) });
        const wire = route(rig);
        expect(wire.recent!.find((e) => e.seq === repl.seq)!.rootSeq, "the loader maps the replacement to its ROOT (R56)").toBe(sub.seq);
        await page.read(wire);
        await page.watch(2 * 100);
        expect(onHold(page, cardId(sub.seq)), "still on air, still holding: no out then in").toBe(true);
        expect(textsOf(markup(page), "ovl-break-by-side"), "the face swapped to the corrected caller").toEqual([NAMES[other(by)]]);
        expect(page.log.filter((e) => e.id === cardId(sub.seq)).map((e) => e.phase), "one in, one hold so far").toEqual(["in", "hold"]);
        await page.idle();
        expect(page.holds(cardId(sub.seq)), "ONE hold by id").toBe(1);
        expect(page.holdsOfSeq(repl.seq), "the replacement's own seq never airs").toBe(0);
      }
      // after it finished
      {
        const rig = c.make();
        const page = await mount(rig, host);
        const sub = c.subject(rig);
        await page.read(route(rig));
        await page.idle();
        const total = page.heldIds().length;
        const repl = amend(rig, sub, sub.type as string, { ...payloadOf(sub), by: other(calledBy(sub)) });
        await page.read(route(rig));
        await page.watch(QUIET_MS);
        expect(page.heldIds().length, "zero new airings").toBe(total);
        expect(page.holdsOfSeq(repl.seq)).toBe(0);
      }
      // while queued (behind the other side's timeout, in the same read)
      {
        const rig = c.queued.make();
        const page = await mount(rig, host);
        const ahead = c.queued.ahead!(rig);
        const sub = c.queued.subject(rig);
        await page.read(route(rig));
        await page.until("the first timeout's card is on hold", () => onHold(page, cardId(ahead.seq)));
        const by = calledBy(sub);
        // the corrected caller must stay inside the module's allowance: only the side that has not called yet
        expect(by, "premise: the queued timeout is the other side's").toBe(other(calledBy(ahead)));
        const repl = amend(rig, sub, sub.type as string, { ...payloadOf(sub), by });
        await page.read(route(rig));
        await page.until("the corrected card is on hold", () => onHold(page, cardId(sub.seq)));
        expect(textsOf(markup(page), "ovl-break-by-side")).toEqual([NAMES[by]]);
        await page.idle();
        expect(page.holds(cardId(sub.seq)), "it airs once").toBe(1);
        expect(page.holdsOfSeq(repl.seq)).toBe(0);
      }
      drove(c, host, "called-by Correct");
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// MATCH WON: the decided match per set sport.
// ---------------------------------------------------------------------------------------------------------------------------------
interface Decided {
  sport: SetSport;
  /** The ledger one point short of the engine's own win (`bestOf`), the deciding set's last point to come. */
  make: Make;
  /** The deciding point, won by HOME. */
  subject(rig: LedgerRig): FoldEnvelope;
}
const DECIDED: Decided[] = (["tennis", "badminton", "tabletennis", "volleyball"] as const).map((sport) => ({
  sport,
  make: () => {
    const rig = startedLedger(sport);
    const needs = Math.ceil((rig.cfg as { bestOf: number }).bestOf / 2);
    for (let i = 0; i < needs - 1; i++) winSet(rig, 0);
    points(rig, setScript(rig, 0).slice(0, -1));
    return rig;
  },
  subject: (rig) => point(rig, 0),
}));
const outcomeOf = (rig: LedgerRig): { kind: string; winner?: string } | null => rig.fold().outcome as { kind: string; winner?: string } | null;
const payloadFor = (rig: LedgerRig, sport: SetSport, winner: string): Record<string, unknown> => (sport === "tennis" ? { by: winner } : { wonBy: winner });
const MW = ["on air", "queued", "after", "re-decided", "stopped replay", "same-winner Correct", "Correct: no longer decided", "DOM twin"] as const;

describe.each(HOSTS)("G5c MATCH WON on the set design — host=%s", (host) => {
  describe.each(DECIDED)("$sport", (d) => {
    const row = () => ({ id: `${d.sport}/matchWon` });
    const decide = (rig: LedgerRig): { sub: FoldEnvelope; id: string } => {
      const sub = d.subject(rig);
      const out = outcomeOf(rig);
      expect(out, `${d.sport}: premise: the engine reads the deciding point as a win`).toMatchObject({ kind: "win", winner: HOME });
      return { sub, id: matchWonId(sub.seq, out!.winner!) };
    };

    it("on air: the deciding point undone while MATCH WON holds → out within a fold, never re-aired", async () => {
      const rig = d.make();
      const page = await mount(rig, host);
      const { sub, id } = decide(rig);
      await page.read(routeD(rig));
      await page.until("MATCH WON is on hold", () => onHold(page, id));
      expect(markup(page), "the design draws it").toContain('data-kind="matchWon"');
      rig.voidOf(sub);
      expect(outcomeOf(rig), "premise: the engine no longer reads a win").toBeNull();
      await page.read(routeD(rig));
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "pulled within a fold").not.toBe(id);
      await page.idle();
      expect(matchWonHolds(page), "it held once, nothing else of the decision airs").toEqual([id]);
      drove(row(), host, "mw on air");
    });

    it("queued: undone while it waits behind the deciding point's own slab → dropped", async () => {
      const rig = d.make();
      const page = await mount(rig, host);
      const { sub, id } = decide(rig);
      const wireA = routeD(rig);
      expect(momentsAt(d.sport, wireA, sub.seq).length, "premise: the deciding point raises a slab or card ahead of MATCH WON").toBeGreaterThan(0);
      await page.read(wireA);
      await page.until("something other than MATCH WON is on air", () => page.onAir() !== null && page.onAir()!.id !== id);
      expect(page.holds(id), "MATCH WON waits").toBe(0);
      rig.voidOf(sub);
      await page.read(routeD(rig));
      await page.watch(QUIET_MS);
      expect(matchWonHolds(page), "dropped: it never airs").toEqual([]);
      drove(row(), host, "mw queued");
    });

    it("after: undone once MATCH WON rode out → never re-aired; decided again (a NEW seq) → holds once", async () => {
      const rig = d.make();
      const page = await mount(rig, host);
      const { sub, id } = decide(rig);
      await page.read(routeD(rig));
      await page.idle();
      expect(matchWonHolds(page), "premise: it aired once").toEqual([id]);
      rig.voidOf(sub);
      await page.read(routeD(rig));
      await page.watch(QUIET_MS);
      expect(matchWonHolds(page), "a finished MATCH WON stays finished").toEqual([id]);
      const { sub: sub2, id: id2 } = decide(rig);
      expect(sub2.seq, "a redo is a NEW seq").toBeGreaterThan(sub.seq);
      const wire = routeD(rig);
      await page.read(wire);
      await page.watch(QUIET_MS);
      expect(matchWonHolds(page), "the re-decided match airs once more, under its own id").toEqual([id, id2]);
      await page.read(wire);
      await page.watch(QUIET_MS);
      expect(matchWonHolds(page), "and not again when the window is re-sent").toEqual([id, id2]);
      drove(row(), host, "mw after");
    });

    it("stopped replay while it is on air (the loader's own fallback answer: window + plan, decidedSeq nulled) → it keeps its hold and its words; recovery does not hold again", async () => {
      const rig = d.make();
      const page = await mount(rig, host);
      const { id } = decide(rig);
      const known = routeD(rig);
      await page.read(known);
      await page.until("MATCH WON is on hold", () => onHold(page, id));
      const fell: OverlayLiveData = { ...fellBackSnapshot(known, ["window", "plan"]), decidedSeq: null };
      expect(fell.fellBack, "the answer names the window and the plan").toEqual(["window", "plan"]);
      await page.read(fell);
      await page.watch(500);
      expect(onHold(page, id), "it keeps its hold").toBe(true);
      expect(markup(page), "and its MATCH WON text stays in the DOM").toContain('data-kind="matchWon"');
      await page.read(known); // recovery
      await page.idle();
      expect(matchWonHolds(page), "it does not hold again").toEqual([id]);
      drove(row(), host, "mw stopped replay");
    });

    it("same-winner Correct (R56): the id and the face are kept — one hold on air, never re-aired once finished, once when queued", async () => {
      for (const timing of ["on air", "after", "queued"] as const) {
        const rig = d.make();
        const page = await mount(rig, host);
        const { sub, id } = decide(rig);
        await page.read(routeD(rig));
        if (timing === "on air") await page.until("MATCH WON is on hold", () => onHold(page, id));
        if (timing === "after") await page.idle();
        if (timing === "queued") await page.until("something else is on air", () => page.onAir() !== null && page.onAir()!.id !== id);
        const total = page.heldIds().length;
        const repl = amend(rig, sub, rallyType(d.sport), payloadOf(sub));
        const wire = routeD(rig);
        expect(wire.recent!.find((e) => e.seq === repl.seq)!.rootSeq, `${timing}: the replacement maps to the root`).toBe(sub.seq);
        expect(outcomeOf(rig), `${timing}: still HOME's win`).toMatchObject({ kind: "win", winner: HOME });
        await page.read(wire);
        if (timing === "on air") {
          await page.watch(2 * 100);
          expect(onHold(page, id), "still on air, same id, no out then in").toBe(true);
          expect(page.log.filter((e) => e.id === id).map((e) => e.phase)).toEqual(["in", "hold"]);
        }
        await page.watch(QUIET_MS);
        await page.idle();
        expect(matchWonHolds(page), `${timing}: ONE MATCH WON, under the same id`).toEqual([id]);
        if (timing === "after") expect(page.heldIds().length, "after: zero new airings of anything").toBe(total);
        expect(page.holdsOfSeq(repl.seq), `${timing}: the replacement's own seq never airs`).toBe(0);
      }
      drove(row(), host, "mw same-winner Correct");
    });

    it("Correct that leaves the match undecided (the deciding point handed to the other side): on air it leaves, finished nothing airs, queued it is dropped", async () => {
      for (const timing of ["on air", "after", "queued"] as const) {
        const rig = d.make();
        const page = await mount(rig, host);
        const { sub, id } = decide(rig);
        await page.read(routeD(rig));
        if (timing === "on air") await page.until("MATCH WON is on hold", () => onHold(page, id));
        if (timing === "after") await page.idle();
        if (timing === "queued") await page.until("something else is on air", () => page.onAir() !== null && page.onAir()!.id !== id);
        const repl = amend(rig, sub, rallyType(d.sport), payloadFor(rig, d.sport, AWAY));
        expect(outcomeOf(rig), `${timing}: premise: the match is no longer decided`).toBeNull();
        await page.read(routeD(rig));
        if (timing === "on air") {
          await page.watch(FOLD_MS + TOLERANCE_MS);
          expect(page.onAir()?.id, "on air it leaves: no winner, no face to swap to").not.toBe(id);
        }
        await page.idle();
        await page.watch(QUIET_MS);
        expect(matchWonHolds(page), timing === "on air" ? "held once, then gone" : timing === "after" ? "nothing airs once finished" : "never aired").toEqual(timing === "queued" ? [] : [id]);
        expect(page.holdsOfSeq(repl.seq), `${timing}: the replacement's own seq never airs`).toBe(0);
      }
      drove(row(), host, "mw undecided Correct");
    });

    it("DOM twin: after the deciding point is undone the page's markup equals a page that never had it", async () => {
      const rig = d.make();
      const page = await mount(rig, host);
      const { sub, id } = decide(rig);
      await page.read(routeD(rig));
      await page.until("MATCH WON is on hold", () => onHold(page, id));
      rig.voidOf(sub);
      await page.read(routeD(rig));
      await page.idle();
      await page.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      const twin = d.make();
      const twinPage = await mount(twin, host);
      await twinPage.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      expect(markup(page).length, "anti-vacuity: the design drew").toBeGreaterThan(200);
      expect(markup(page)).toBe(markup(twinPage));
      drove(row(), host, "mw DOM twin");
    });
  });

  it("badminton: the engine's play-after-decision refusal makes the 'window re-entry' row unreachable by name, and MATCH WON stays one hold either way", () => {
    const d = DECIDED.find((x) => x.sport === "badminton")!;
    const rig = d.make();
    d.subject(rig);
    expect(outcomeOf(rig), "premise: decided").toMatchObject({ kind: "win" });
    expect(() => point(rig, 0), "the module refuses a play event once the match is decided").toThrow();
    drove({ id: "badminton/matchWon" }, host, "mw after-decision refused");
  });

  it("never on the wrong design: the same decided wire under a legacy-bug sport stages no MATCH WON", async () => {
    let checked = 0;
    for (const sportKey of ["carrom", "generic"]) {
      const d = DECIDED.find((x) => x.sport === "badminton")!;
      const rig = d.make();
      const page0 = await mount(rig, host);
      page0.unmount();
      const sub = d.subject(rig);
      const wire = routeD(rig);
      expect(wire.outcome, "premise: the wire is a decided win").toMatchObject({ kind: "win" });
      live.snapshot = wire;
      const page = await mountPage({ rig, host, wire: routeD(rig, sub.seq - 1), live: bag, sportKey });
      pages.push(page);
      await page.read(wire);
      await page.watch(QUIET_MS);
      expect(matchWonHolds(page), `${sportKey}: no MATCH WON on a design that does not list it`).toEqual([]);
      expect(markup(page), `${sportKey}: and none drawn`).not.toContain('data-kind="matchWon"');
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(2);
    drove({ id: "wrong design" }, host, "mw wrong design");
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The winner flip (OWNER RULING 2026-12-02, supersedes the plan's R58 row for MATCH WON): a Correct that flips the winner of a plain win
// airs a SECOND MATCH WON for the new winner; the old card is pulled if it is still on air. Reachable where BOTH sides' next point wins
// the match: badminton at 29-29 (the 30-point cap). The other set sports have no such score (win by two, no cap): recorded unreachable.
// ---------------------------------------------------------------------------------------------------------------------------------
function flipMake(): LedgerRig {
  const rig = startedLedger("badminton");
  winSet(rig, 0);
  winSet(rig, 1);
  points(rig, "HA".repeat(29));
  return rig;
}
describe.each(HOSTS)("G5c MATCH WON winner flip (owner ruling 2026-12-02) — host=%s", (host) => {
  const flip = (rig: LedgerRig): { sub: FoldEnvelope; oldId: string; repl: () => FoldEnvelope } => {
    const sub = point(rig, 0);
    const out = outcomeOf(rig);
    expect(out, "premise: at 29-29 the 30th point decides the deciding game for HOME").toMatchObject({ kind: "win", winner: HOME });
    return { sub, oldId: matchWonId(sub.seq, HOME), repl: () => amend(rig, sub, "badminton.rally", { wonBy: AWAY }) };
  };

  it("on air: the flip pulls the old card and airs a SECOND MATCH WON for the new winner; the id carries the winner", async () => {
    const rig = flipMake();
    const page = await mount(rig, host);
    const { sub, oldId, repl } = flip(rig);
    await page.read(routeD(rig));
    await page.until("the old MATCH WON is on hold", () => onHold(page, oldId));
    expect(textsOf(markup(page), "overlay-moment-side"), "the old card names HOME").toEqual([NAMES[HOME]]);
    const r = repl();
    expect(outcomeOf(rig), "premise: the engine now reads AWAY's win").toMatchObject({ kind: "win", winner: AWAY });
    const newId = matchWonId(sub.seq, AWAY);
    expect(newId, "premise: a different id (the winner is part of it)").not.toBe(oldId);
    await page.read(routeD(rig));
    await page.watch(FOLD_MS + TOLERANCE_MS);
    expect(page.onAir()?.id, "the old card is pulled within a fold").not.toBe(oldId);
    await page.until("the new MATCH WON is on hold", () => onHold(page, newId));
    expect(textsOf(markup(page), "overlay-moment-side"), "the new card names the NEW winner").toEqual([NAMES[AWAY]]);
    await page.idle();
    expect(matchWonHolds(page), "two cards in all: the old one held once, the new one held once").toEqual([oldId, newId]);
    expect(page.holdsOfSeq(r.seq), "the replacement's own seq never airs").toBe(0);
    drove({ id: "badminton/flip" }, host, "flip on air");
  });

  it("after: the old card finished; the flip airs a second one for the new winner, and the old one does not re-air", async () => {
    const rig = flipMake();
    const page = await mount(rig, host);
    const { sub, oldId, repl } = flip(rig);
    await page.read(routeD(rig));
    await page.idle();
    expect(matchWonHolds(page), "premise: the first aired once").toEqual([oldId]);
    repl();
    const newId = matchWonId(sub.seq, AWAY);
    const wire = routeD(rig);
    await page.read(wire);
    await page.watch(QUIET_MS);
    expect(matchWonHolds(page), "a corrected result reaches the screen: one new card, the old one not re-aired").toEqual([oldId, newId]);
    await page.read(wire);
    await page.watch(QUIET_MS);
    expect(matchWonHolds(page), "and not again on the next read").toEqual([oldId, newId]);
    drove({ id: "badminton/flip" }, host, "flip after");
  });

  it("queued: the old card never aired; the flip drops it and airs the new winner's once", async () => {
    const rig = flipMake();
    const page = await mount(rig, host);
    const { sub, oldId, repl } = flip(rig);
    await page.read(routeD(rig));
    await page.until("something other than MATCH WON is on air", () => page.onAir() !== null && page.onAir()!.id !== oldId);
    expect(page.holds(oldId), "the old card waits").toBe(0);
    repl();
    const newId = matchWonId(sub.seq, AWAY);
    await page.read(routeD(rig));
    await page.idle();
    await page.watch(QUIET_MS);
    expect(matchWonHolds(page), "the old card never aired; the new winner's airs once").toEqual([newId]);
    drove({ id: "badminton/flip" }, host, "flip queued");
  });

  // FLIP BACK (H -> A -> H, review G5c I-4): the viewer's LAST MATCH WON must name the match's CURRENT winner. A MATCH WON airs when the
  // winner it names differs from the LAST one aired for that decision; the same winner again (a same-winner Correct, a settle redone to the
  // same side) is the card already aired. The id stays `<decided seq>:matchWon:<winner>` (the ruled shape): the queue forgets the older
  // winner's id when a different winner's card is accepted.
  const flipBack = (rig: LedgerRig, replaced: FoldEnvelope): FoldEnvelope => {
    const back = amend(rig, replaced, "badminton.rally", { wonBy: HOME });
    expect(outcomeOf(rig), "premise: the second Correct hands HOME its win back").toMatchObject({ kind: "win", winner: HOME });
    return back;
  };

  it("flip back ON AIR: H aired, the flip pulls it and airs A's, the flip BACK pulls A's and airs H's again - the last card on air names HOME", async () => {
    const rig = flipMake();
    const page = await mount(rig, host);
    const { sub, oldId, repl } = flip(rig);
    const newId = matchWonId(sub.seq, AWAY);
    await page.read(routeD(rig));
    await page.until("H's MATCH WON is on hold", () => onHold(page, oldId));
    const r1 = repl();
    await page.read(routeD(rig));
    await page.until("A's MATCH WON is on hold", () => onHold(page, newId));
    expect(textsOf(markup(page), "overlay-moment-side"), "A's card names AWAY").toEqual([NAMES[AWAY]]);
    const back = flipBack(rig, r1);
    const wire = routeD(rig);
    expect(wire.recent!.find((e) => e.seq === back.seq)!.rootSeq, "the second Correct maps to the deciding event's seq (the root of the chain)").toBe(sub.seq);
    await page.read(wire);
    await page.watch(FOLD_MS + TOLERANCE_MS);
    expect(page.onAir()?.id, "A's card is pulled within a fold").not.toBe(newId);
    await page.until("H's MATCH WON is on hold AGAIN", () => onHold(page, oldId) && page.holds(oldId) === 2);
    expect(textsOf(markup(page), "overlay-moment-side"), "the card on air names the CURRENT winner").toEqual([NAMES[HOME]]);
    await page.idle();
    expect(matchWonHolds(page), "H, A, H: three cards in all, the last one the current winner's").toEqual([oldId, newId, oldId]);
    expect(page.holdsOfSeq(back.seq), "the Corrects' own seqs never air").toBe(0);
    await page.read(wire);
    await page.watch(QUIET_MS);
    expect(matchWonHolds(page), "and nothing more on the next read").toEqual([oldId, newId, oldId]);
    drove({ id: "badminton/flip" }, host, "flip back on air");
  });

  it("flip back AFTER both cards finished: the viewer's last card named AWAY, so HOME's airs again; the same winner again airs nothing", async () => {
    const rig = flipMake();
    const page = await mount(rig, host);
    const { sub, oldId, repl } = flip(rig);
    const newId = matchWonId(sub.seq, AWAY);
    await page.read(routeD(rig));
    await page.idle();
    const r1 = repl();
    await page.read(routeD(rig));
    await page.idle();
    expect(matchWonHolds(page), "premise: H, then A, each aired once").toEqual([oldId, newId]);
    const back = flipBack(rig, r1);
    const wire = routeD(rig);
    await page.read(wire);
    await page.idle();
    await page.watch(QUIET_MS);
    expect(matchWonHolds(page), "HOME's card airs a SECOND time: the last one the viewer saw named the wrong winner").toEqual([oldId, newId, oldId]);
    // Pair (negative): a same-winner Correct of the restored win keeps the id and airs nothing.
    amend(rig, back, "badminton.rally", { wonBy: HOME });
    expect(outcomeOf(rig), "premise: still HOME's win").toMatchObject({ kind: "win", winner: HOME });
    await page.read(routeD(rig));
    await page.watch(QUIET_MS);
    expect(matchWonHolds(page), "same winner again: the card already aired, no fourth").toEqual([oldId, newId, oldId]);
    drove({ id: "badminton/flip" }, host, "flip back after");
  });

  it("flip back from a page that saw only A: it mounted before the decision, its first read already named AWAY; the flip back airs HOME's once", async () => {
    const rig = flipMake();
    const page = await mount(rig, host);
    const { sub, oldId, repl } = flip(rig);
    const newId = matchWonId(sub.seq, AWAY);
    const r1 = repl();
    await page.read(routeD(rig)); // the page never saw the deciding point's first reading
    await page.idle();
    expect(matchWonHolds(page), "premise: the page aired A's card only").toEqual([newId]);
    flipBack(rig, r1);
    await page.read(routeD(rig));
    await page.idle();
    await page.watch(QUIET_MS);
    expect(matchWonHolds(page), "A, then H").toEqual([newId, oldId]);
    drove({ id: "badminton/flip" }, host, "flip back saw only A");
  });

  it("a flip back when A's card is still QUEUED: A never aired, so H's id is the card on the page; it airs once, never twice", async () => {
    const rig = flipMake();
    const page = await mount(rig, host);
    const { sub, oldId, repl } = flip(rig);
    const newId = matchWonId(sub.seq, AWAY);
    await page.read(routeD(rig));
    await page.until("something other than MATCH WON is on air", () => page.onAir() !== null && page.onAir()!.id !== oldId);
    expect(page.holds(oldId), "premise: H's card waits").toBe(0);
    const r1 = repl();
    await page.read(routeD(rig));
    expect(page.holds(newId), "premise: A's card waits too (the slab ahead is still on air)").toBe(0);
    flipBack(rig, r1);
    await page.read(routeD(rig));
    await page.idle();
    await page.watch(QUIET_MS);
    expect(matchWonHolds(page), "neither flip aired its card; the current winner's airs once").toEqual([oldId]);
    expect(page.holds(newId), "A's never aired").toBe(0);
    drove({ id: "badminton/flip" }, host, "flip back queued");
  });

  it("a departed side (withdrawn): the flip airs no MATCH WON at all, old or new", async () => {
    const rig = flipMake();
    const page = await mount(rig, host, routeD(rig), [
      { id: HOME, name: NAMES[HOME]! },
      { id: AWAY, name: NAMES[AWAY]!, departed: "withdrawn" },
    ]);
    const { repl } = flip(rig);
    await page.read(routeD(rig));
    await page.watch(QUIET_MS);
    repl();
    await page.read(routeD(rig));
    await page.watch(QUIET_MS);
    expect(matchWonHolds(page), "no MATCH WON for a match with a departed side").toEqual([]);
    drove({ id: "badminton/flip" }, host, "flip departed");
  });

  it("the other set sports have no score where either side's next point wins the match (named unreachable)", () => {
    // Win by two with no cap: tennis, volleyball, table tennis. Derived from the engine's own config: `cap` is a number only for BWF badminton.
    let checked = 0;
    for (const sport of ["tennis", "tabletennis", "volleyball", "badminton"] as const) {
      const cfg = startedLedger(sport).cfg as Record<string, unknown>;
      const capped = typeof cfg.cap === "number";
      expect(capped, `${sport}: a numeric point cap in its config is what makes the flip reachable`).toBe(sport === "badminton");
      checked++;
    }
    expect(checked).toBe(4);
    drove({ id: "badminton/flip" }, host, "flip unreachable elsewhere");
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// R60: a Correct that OPENS a break the original never did airs its card ONCE (a new fact, not a re-air), with the SET/GAME slab the same
// Correct raises (C19). Its sponsor and the ONE sponsor_assignments row are the loader's, DB-gated (`load-corrected-root.test.ts`, LC7).
// ---------------------------------------------------------------------------------------------------------------------------------
const R60 = ["card once", "second Correct on air", "second Correct after", "mounted between (known limit)"] as const;

describe.each(HOSTS)("G5c R60: a Correct that OPENS a break — host=%s", (host) => {
  describe.each(OPENS)("$sport / $kind", (o) => {
    const id = { id: `${o.sport}/${o.kind}` };
    it("the card airs ONCE (with the slab the Correct raises), the next read airs nothing more", async () => {
      const rig = o.make();
      const page = await mount(rig, host);
      const orig = o.original(rig);
      const wire0 = route(rig);
      expect(momentsAt(o.sport, wire0, orig.seq), "premise: the original opens nothing and raises nothing").toEqual([]);
      await page.read(wire0);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(orig.seq), "premise: nothing aired for the original").toBe(0);
      const repl = amend(rig, orig, o.corrected.type, o.corrected.payload(rig));
      const wire1 = route(rig);
      expect(wire1.recent!.find((e) => e.seq === repl.seq)!.rootSeq, "the loader maps the replacement to the ORIGINAL's seq").toBe(orig.seq);
      const owed = momentsAt(o.sport, wire1, orig.seq);
      const cards = owed.filter((m) => m.graphic === "breakCard");
      expect(cards.map((m) => m.breakCard?.kind), "the Correct opens the engine's break").toEqual([o.kind]);
      await page.read(wire1);
      await page.idle();
      expect(page.holds(cardId(orig.seq)), "the card airs ONCE, under the original's seq").toBe(1);
      expect(page.holdsOfSeq(orig.seq), "with the slab the same Correct raises, each beat once (C19)").toBe(owed.length);
      expect(page.holdsOfSeq(repl.seq), "the replacement's own seq never airs").toBe(0);
      await page.read(wire1);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(orig.seq), "the next read airs nothing more").toBe(owed.length);
      drove(id, host, "card once");
    });

    it("the second Correct hands the point back: on air the card leaves; once finished nothing airs; never re-aired", async () => {
      for (const timing of ["on air", "after"] as const) {
        const rig = o.make();
        const page = await mount(rig, host);
        const orig = o.original(rig);
        await page.read(route(rig));
        const repl = amend(rig, orig, o.corrected.type, o.corrected.payload(rig));
        const wire1 = route(rig);
        const owed = momentsAt(o.sport, wire1, orig.seq).length;
        await page.read(wire1);
        if (timing === "on air") await page.until("the card is on hold", () => onHold(page, cardId(orig.seq)));
        else {
          await page.idle();
          expect(page.holdsOfSeq(orig.seq), "premise: it all aired").toBe(owed);
        }
        const heldBefore = page.heldIds().length;
        const back = amend(rig, repl, o.back.type, o.back.payload(rig));
        const wire2 = route(rig);
        expect(wire2.recent!.find((e) => e.seq === back.seq)!.rootSeq, `${timing}: still the ORIGINAL's seq`).toBe(orig.seq);
        expect(momentsAt(o.sport, wire2, orig.seq), `${timing}: premise: the break is gone again`).toEqual([]);
        await page.read(wire2);
        if (timing === "on air") {
          await page.watch(FOLD_MS + TOLERANCE_MS);
          expect(page.onAir()?.id, "the card leaves").not.toBe(cardId(orig.seq));
        }
        await page.idle();
        await page.watch(QUIET_MS);
        expect(page.holds(cardId(orig.seq)), `${timing}: one hold, never re-aired`).toBe(1);
        expect(page.heldIds().length, `${timing}: nothing new airs`).toBe(heldBefore);
      }
      drove(id, host, "second Correct on air");
      drove(id, host, "second Correct after");
    });

    it("KNOWN LIMIT: a page mounted between the original and the Correct airs nothing for the break (the wire carries no opener seq for the card; recorded in overlay-break-card.ts)", async () => {
      const rig = o.make();
      const orig = o.original(rig);
      const page = await mount(rig, host); // mounted AFTER the original
      const repl = amend(rig, orig, o.corrected.type, o.corrected.payload(rig));
      const wire = route(rig);
      expect(momentsAt(o.sport, wire, orig.seq).filter((m) => m.graphic === "breakCard"), "premise: the Correct opened the break").toHaveLength(1);
      await page.read(wire);
      await page.watch(QUIET_MS);
      expect(page.holds(cardId(orig.seq)), "pinned: the root seq is at or below this page's mount tip").toBe(0);
      expect(page.holdsOfSeq(repl.seq)).toBe(0);
      drove(id, host, "mounted between (known limit)");
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// DOM twin extras: the matrix's design rows the card walks do not reach (a tiebreak's first point, an AD point, the match point).
// ---------------------------------------------------------------------------------------------------------------------------------
interface Twin {
  id: string;
  sport: SetSport;
  make: Make;
  subject(rig: LedgerRig): FoldEnvelope;
}
const TWINS: Twin[] = [
  {
    id: "tennis/tiebreak first point",
    sport: "tennis",
    make: () => {
      const rig = startedLedger("tennis");
      for (let i = 0; i < 6; i++) {
        game(rig, 0);
        game(rig, 1);
      }
      return rig;
    },
    subject: (rig) => point(rig, 0),
  },
  {
    id: "tennis/advantage point",
    sport: "tennis",
    make: () => {
      const rig = startedLedger("tennis");
      points(rig, "HAHAHA"); // 40-40
      return rig;
    },
    subject: (rig) => point(rig, 0),
  },
  ...DECIDED.map((d): Twin => ({
    id: `${d.sport}/match point`,
    sport: d.sport,
    make: () => {
      const rig = startedLedger(d.sport);
      const needs = Math.ceil((rig.cfg as { bestOf: number }).bestOf / 2);
      for (let i = 0; i < needs - 1; i++) winSet(rig, 0);
      points(rig, setScript(rig, 0).slice(0, -2));
      return rig;
    },
    subject: (rig) => point(rig, 0),
  })),
];
describe.each(HOSTS)("G5c design DOM twins — host=%s", (host) => {
  describe.each(TWINS)("$id", (t) => {
    it("after the event is undone the page's design markup equals a page that never had it", async () => {
      const rig = t.make();
      const page = await mount(rig, host);
      const sub = t.subject(rig);
      await page.read(route(rig));
      await page.watch(2 * QUIET_MS);
      const withEvent = boxFigures(markup(page));
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.idle();
      await page.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      const twin = t.make();
      const twinPage = await mount(twin, host);
      await twinPage.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      expect(markup(page).length, "anti-vacuity: the design drew").toBeGreaterThan(200);
      expect(markup(page), "the voided page draws the twin's markup").toBe(markup(twinPage));
      expect(withEvent, "the event HAD an effect on the box").not.toEqual(boxFigures(markup(twinPage)));
      drove(t, host, "twin extra");
    });
  });
});

describe("anti-vacuity — every row of every group ran on both page paths, and every carded kind has rows", () => {
  it("the break rows: hosts x cases x names; every kind SET_BREAK_CARDS lists is covered by a case", () => {
    let required = 0;
    for (const [sport, kinds] of Object.entries(SET_BREAK_CARDS)) {
      for (const kind of kinds) {
        required++;
        expect(CASES.some((c) => c.sport === sport && c.kind === kind), `${sport}/${kind}: a case drives it`).toBe(true);
      }
    }
    expect(required, "kinds required (read from SET_BREAK_CARDS)").toBe(8);
    expect(CASES.length, "cases").toBe(required);
    for (const c of CASES) expect(moduleOf(c.sport).naturalBreaks!.kinds.some((k) => k.kind === c.kind), `${c.id}: the engine declares the kind`).toBe(true);
    for (const host of HOSTS) for (const c of CASES) for (const n of CARD_ROWS) expect(DRIVEN.get(`${host} | ${c.id} | ${n}`), `${host} ${c.id} ${n}`).toBe(1);
  });

  it("the called-by, MATCH WON, flip, R60 and twin rows each ran once per host", () => {
    let n = 0;
    for (const host of HOSTS) {
      for (const c of TIMEOUT_CASES) for (const r of ["called-by undo", "called-by Correct"]) { expect(DRIVEN.get(`${host} | ${c.id} | ${r}`), `${host} ${c.id} ${r}`).toBe(1); n++; }
      for (const d of DECIDED) for (const r of ["mw on air", "mw queued", "mw after", "mw stopped replay", "mw same-winner Correct", "mw undecided Correct", "mw DOM twin"]) { expect(DRIVEN.get(`${host} | ${d.sport}/matchWon | ${r}`), `${host} ${d.sport} ${r}`).toBe(1); n++; }
      for (const r of ["flip on air", "flip after", "flip queued", "flip departed", "flip back on air", "flip back after", "flip back saw only A", "flip back queued", "flip unreachable elsewhere"]) { expect(DRIVEN.get(`${host} | badminton/flip | ${r}`), `${host} ${r}`).toBe(1); n++; }
      for (const o of OPENS) for (const r of ["card once", "second Correct on air", "second Correct after", "mounted between (known limit)"]) { expect(DRIVEN.get(`${host} | ${o.sport}/${o.kind} | ${r}`), `${host} ${o.sport} ${r}`).toBe(1); n++; }
      for (const t of TWINS) { expect(DRIVEN.get(`${host} | ${t.id} | twin extra`), `${host} ${t.id}`).toBe(1); n++; }
      expect(DRIVEN.get(`${host} | badminton/matchWon | mw after-decision refused`)).toBe(1);
      expect(DRIVEN.get(`${host} | wrong design | mw wrong design`)).toBe(1);
      n += 2;
    }
    expect(n, "rows checked (anti-vacuity: zero is a failure)").toBeGreaterThan(0);
    expect(MW.length + R60.length, "named row groups").toBeGreaterThan(0);
  });
});
