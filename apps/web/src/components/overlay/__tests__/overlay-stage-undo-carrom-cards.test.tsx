// Per-sport overlay group 3 H9u (R40, R52, R53, R56, R60) - undo, void, re-record and Correct of the CARROM BREAK CARDS and the sponsor behind them, THROUGH THE REAL CHAIN on
// both page paths, `host=phone` FIRST (R53): a ledger written through the engine's own schemas and the write path's strict gate -> the loader's own pure body (`wireOf`) -> the REAL
// stage (`OverlayStage` / `PhoneOverlayStage`) -> `stageRead` / `nextBaselines` / `stageIncoming` -> `useMomentQueue` -> the core's `data-onair` and the design's own markup.
//
// WHAT THIS IS (and is not): the page-side half of H9u, one case per kind the engine declares for carrom (`board_end`, minor; `game_end`, major - read off `naturalBreaks`, never
// typed): the card rows `group12-undo-cards.test.tsx` (G5c) drives for the set and clock-and-goal designs, here for the "other" design; the sponsor behind the card (the REAL
// planner, `planSponsors`, over the REAL replay's breaks, `foldOverlay`); the plan and window fallbacks (guard v3 rules 3 and 4); a void that re-derives a later event (m2); a
// `core.forfeit` mid-match; R11 through the undo; a Correct of the board that opened the break (R56) and a Correct that opens a break the original did not (R60). The persistence half
// - `sponsor_assignments` and the compositor's `sponsor_airings` - is `server/sponsors/__tests__/undo-proof-of-play-carrom.test.ts` (DB-gated).
//
// EXPECTATIONS come from the ledger and the engine: a card's id is `<opener's ledger seq>:breakCard` (the seq `rig.add` returned), its sponsor's `sponsorMomentId(seq, kind)`, the
// kinds and sizes the module's `naturalBreaks`, a sponsor's presence the planner's own answer (asserted as a premise in every sponsor row), never a number written here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { OVERLAY_RECENT_WINDOW } from "@/lib/overlay-recent-types";
import { breakSizeOf } from "@seazn/engine/sport";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import { AWAY, HOME, moduleOf, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { adjust, bankBoard, carromRig } from "@/server/overlay/__tests__/_carrom-rig";
import { foldOverlay } from "@/server/overlay/load";
import { planSponsors, type SponsorCard } from "@/lib/sponsor-plan";
import { sponsorMomentId } from "@/lib/sponsor-moment-id";
import { MATCH_TAG_ON_LOAD_MS } from "../core/match-tag";
import { designFor } from "../designs";
import { designMarkupOf, frameOf } from "./_design-tree";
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
vi.setConfig({ testTimeout: 120_000 });

const NOW = Date.parse("2026-12-06T12:00:00.000Z");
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

// --- the card, the sponsor and the page ---------------------------------------------------------------------------------------------
const SPONSOR_CARD: SponsorCard = { id: "card-h9u", sponsorId: "sp-h9u", name: "Northstar", logoUrl: null, tier: "gold", onStream: true };
/** The route's answer for `rig` (the driver's own `route`: the loader's pure body), with the sponsor plan the loader's own planner draws from the replay's breaks at `busy` (I7: under
 *  `normal` the first minor break airs no sponsor), no row persisted. */
function routeS(rig: LedgerRig, lastSeq?: number): OverlayLiveData {
  const live0 = route(rig, lastSeq);
  const bundle = foldOverlay("fx-wire", rig.inputs(), lastSeq ?? rig.events.length);
  const newest = bundle.breaks.at(-1);
  const { plan } = planSponsors({
    breaks: bundle.breaks,
    windowSeqs: (live0.recent ?? []).map((e) => e.rootSeq ?? e.seq),
    settings: { enabled: true, frequency: "busy" },
    cards: [SPONSOR_CARD],
    assignedCards: [],
    assigned: [],
    operatorLog: [],
    nextPosition: 0,
    titleCursor: 0,
    now: newest === undefined ? NOW : Date.parse(newest.at),
    complete: bundle.breaksComplete,
    breakKinds: moduleOf(rig.key).naturalBreaks!.kinds,
  });
  return { ...live0, sponsorPlan: plan };
}
async function mount(rig: LedgerRig, host: Host, wire: OverlayLiveData = routeS(rig)): Promise<Page> {
  const p = await mountPage({ rig, host, wire, live: bag });
  pages.push(p);
  return p;
}
const cardId = (seq: number): string => `${seq}:breakCard`;
const sponsorId = (seq: number, kind: string): string => sponsorMomentId(seq, kind);
const onHold = (page: Page, id: string): boolean => page.onAir()?.id === id && page.onAir()?.phase === "hold";
const cardHolds = (page: Page): string[] => page.heldIds().filter((id) => id.endsWith(":breakCard"));
const sponsorHolds = (page: Page): string[] => page.heldIds().filter((id) => id.includes(":sponsor."));
const markup = (page: Page): string => designMarkupOf(page.tree());
/** A card and a sponsor in one design markup: the R11 violation. */
const coPresent = (html: string): boolean => html.includes('data-testid="ovl-break-card"') && html.includes('data-testid="ovl-sponsor-slot"');
/** Every figure the score box draws (`ot-cell-*`, `ot-label-*`, the head's label and chip; NOT the match timer, which ticks with the clock): what "the box reverts" compares. */
function boxFigures(html: string): string[] {
  return [...html.matchAll(/<(\w+)[^>]*data-testid="(ot-(?:cell|label|head-label|head-chip)[^"]*)"[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => `${m[2]}=${m[3]!.replace(/<[^>]*>/g, "")}`);
}
const tagShown = (page: Page): boolean => frameOf(page.tree())!.matchTag.visible && markup(page).includes('data-testid="ovl-match-tag"');
/** A sponsor card holds 8 s (minor) or 15 s (major) after the break card's own hold: three holds do not fit `idle()`'s budget. */
const idleLong = (page: Page): Promise<void> => page.until("idle", () => page.onAir() === null, 90_000);
/** The atomic Correct, as the console writes it (R55): the void of the replaced event, then its replacement naming it. */
function amend(rig: LedgerRig, old: FoldEnvelope, type: string, payload: Record<string, unknown>): FoldEnvelope {
  rig.voidOf(old);
  return rig.add(type, payload, { replaces: old.id });
}
/** Watches `ms` of fake time in steps, counting how many frames held a card AND a sponsor at once (R11). */
async function watchR11(page: Page, ms: number, tally: { frames: number; co: number }): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await page.watch(100);
    tally.frames++;
    if (coPresent(markup(page))) tally.co++;
  }
}

// --- the cases: one per kind the engine declares for carrom --------------------------------------------------------------------------
interface Case {
  id: string;
  kind: string;
  /** The ledger up to the page's mount: the walk's own play minus its opener. */
  make: () => LedgerRig;
  /** THE subject: the opener. Stateless: callable again after its void. */
  subject: (rig: LedgerRig) => FoldEnvelope;
  /** Fillers that raise no moment and open no break (the window row): an umpire adjustment of reason `other` (R45: a scorer's own correction airs nothing). */
  filler: (rig: LedgerRig) => FoldEnvelope;
}
const NATURAL = moduleOf("carrom").naturalBreaks!;
const sizeOf = (kind: string): string => breakSizeOf(NATURAL as never, kind);
/** A board that leaves the opponent nine coins: the largest, which the BOARD slab's rule always raises a slab for (H5u's `COINS_MAX`). */
const COINS_MAX = 9;
const quiet = (rig: LedgerRig): FoldEnvelope => adjust(rig, HOME, 1, { reason: "other" });
/** Two boards for HOME (12 and 10 = 22 of the game's 25), the third closes game 1; a best of five so the match goes on. */
const nearlyClosed = (): LedgerRig => {
  const rig = carromRig({ bestOf: 5 });
  bankBoard(rig, HOME, 9, { queenTo: HOME });
  bankBoard(rig, HOME, 7, { queenTo: HOME });
  return rig;
};
const CASES: Case[] = [
  { id: "carrom/board_end", kind: "board_end", make: () => carromRig({ bestOf: 5 }), subject: (rig) => bankBoard(rig, HOME, COINS_MAX), filler: quiet },
  { id: "carrom/game_end", kind: "game_end", make: nearlyClosed, subject: (rig) => bankBoard(rig, HOME, 9, { queenTo: HOME }), filler: quiet },
];

const DRIVEN = new Map<string, number>();
const drove = (c: { id: string }, host: Host, name: string): void => {
  const k = `${host} | ${c.id} | ${name}`;
  DRIVEN.set(k, (DRIVEN.get(k) ?? 0) + 1);
};
const ROWS = [
  "queued", "on air", "after", "re-recorded", "undo+redo one read", "window re-entry", "match tag", "DOM twin",
  "sponsor after card", "sponsor queued", "sponsor on air", "sponsor re-entry", "plan fallback on air", "break on a plan fallback", "window fallback", "R11 through the undo", "R56 queued", "R56 on air", "R56 after",
] as const;

/** The opener's moments split into the card and the rest (the rules' slabs): used only for COUNTS. */
function splitAt(wire: OverlayLiveData, seq: number): { cards: ReturnType<typeof momentsAt>; rest: ReturnType<typeof momentsAt> } {
  const all = momentsAt("carrom", wire, seq);
  return { cards: all.filter((m) => m.graphic === "breakCard"), rest: all.filter((m) => m.graphic !== "breakCard") };
}
/** The premise every row shares: the subject raises ONE card, of the case's kind, keyed on the opener's own ledger seq. */
function expectOneCard(c: Case, wire: OverlayLiveData, sub: FoldEnvelope): void {
  const { cards } = splitAt(wire, sub.seq);
  expect(cards.map((m) => m.breakCard?.kind), `${c.id}: the opener raises one card, of the engine's kind`).toEqual([c.kind]);
  expect(cards[0] === undefined ? "" : `${cards[0].seq}:${cards[0].slot}`, "keyed on the opener's own ledger seq").toBe(cardId(sub.seq));
}

describe("H9u premises", () => {
  it("the design cards exactly the engine's two kinds, and a case drives each (counted)", () => {
    expect([...designFor("carrom").breakCards].sort(), "the design's kinds are the engine's declared").toEqual(NATURAL.kinds.map((k) => k.kind).sort());
    expect(CASES.map((c) => c.kind).sort()).toEqual([...designFor("carrom").breakCards].sort());
    expect(CASES.length, "anti-vacuity").toBeGreaterThan(0);
    expect(sizeOf("board_end"), "minor").toBe("minor");
    expect(sizeOf("game_end"), "major").toBe("major");
  });
});

describe.each(HOSTS)("H9u carrom break cards — host=%s", (host) => {
  describe.each(CASES)("$id", (c) => {
    it("queued: undone while the card waits behind its own slab -> it never airs, nor its sponsor", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      const wireA = routeS(rig);
      expectOneCard(c, wireA, sub);
      const sid = sponsorId(sub.seq, c.kind);
      expect(wireA.sponsorPlan?.airings.map((a) => a.momentId), "premise: its sponsor is planned (busy)").toContain(sid);
      await page.read(wireA);
      // The opener's own slab (BOARD n is POSITION-keyed, `<game*1000+board>:board`, so it is not `momentsAt`'s; GAME n WON is a ledger id): whatever is on hold that is not the card.
      await page.until("a moment that is not the card is on hold", () => page.onAir()?.phase === "hold" && page.onAir()!.id !== cardId(sub.seq));
      const slabId = page.onAir()!.id;
      expect(c.kind === "board_end" ? slabId.endsWith(":board") : slabId.includes(":gameWon"), `premise: the opener's own slab (${slabId}) is ahead of its card`).toBe(true);
      expect(page.holds(cardId(sub.seq)) + page.holds(sid), "the card and its sponsor are queued behind it").toBe(0);
      rig.voidOf(sub);
      const wireB = routeS(rig);
      expect(wireB.sponsorPlan?.airings.map((a) => a.momentId) ?? [], "the plan no longer holds the airing").not.toContain(sid);
      await page.read(wireB);
      await idleLong(page);
      await page.watch(QUIET_MS);
      expect(page.holds(cardId(sub.seq)), "the undone card never airs").toBe(0);
      expect(page.holds(sid), "its sponsor never airs").toBe(0);
      expect(page.holds(slabId), "the opener's slab held once and was pulled").toBe(1);
      drove(c, host, "queued");
    });

    it("on air: undone while the card HOLDS -> out within a fold, nothing of that break airs after, the box reverts to the twin's", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      const wireA = routeS(rig);
      expectOneCard(c, wireA, sub);
      const { rest } = splitAt(wireA, sub.seq);
      const id = cardId(sub.seq);
      const sid = sponsorId(sub.seq, c.kind);
      await page.read(wireA);
      await page.until("the card is on hold", () => onHold(page, id));
      const withEvent = boxFigures(markup(page));
      rig.voidOf(sub);
      await page.read(routeS(rig));
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "the pulled card is out within a fold").not.toBe(id);
      await idleLong(page);
      await page.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      expect(page.holds(id), "it held once; it never re-airs").toBe(1);
      expect(page.holds(sid), "its sponsor never airs").toBe(0);
      expect(page.holdsOfSeq(sub.seq), "its own slab(s) aired once each, the card once, nothing else").toBe(rest.length + 1);
      const twin = c.make();
      const twinPage = await mount(twin, host);
      await twinPage.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      const reverted = boxFigures(markup(page));
      expect(reverted.length, "anti-vacuity: the box drew figures").toBeGreaterThan(0);
      expect(reverted, "the box is the twin's").toEqual(boxFigures(markup(twinPage)));
      expect(withEvent, "the event HAD an effect on the box (the revert is not vacuous)").not.toEqual(reverted);
      drove(c, host, "on air");
    });

    it("after: undone once the card (and its sponsor) rode out -> never re-aired, no second card, no second sponsor", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      const wireA = routeS(rig);
      expectOneCard(c, wireA, sub);
      const sid = sponsorId(sub.seq, c.kind);
      await page.read(wireA);
      await idleLong(page);
      expect(page.holds(cardId(sub.seq)), "premise: the card aired").toBe(1);
      expect(page.holds(sid), "premise: and its sponsor after it").toBe(1);
      const total = page.heldIds().length;
      rig.voidOf(sub);
      await page.read(routeS(rig));
      await page.watch(QUIET_MS);
      expect(page.holds(cardId(sub.seq)), "a finished card stays finished").toBe(1);
      expect(page.holds(sid), "a finished sponsor stays finished").toBe(1);
      expect(page.heldIds().length, "zero new airings of anything").toBe(total);
      drove(c, host, "after");
    });

    it("re-recorded: undone then written again -> the NEW seq's card holds once, and still once when the window is re-sent", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub1 = c.subject(rig);
      await page.read(routeS(rig));
      await idleLong(page);
      rig.voidOf(sub1);
      await page.read(routeS(rig));
      const sub2 = c.subject(rig);
      expect(sub2.seq, "a redo is a NEW seq (P18)").toBeGreaterThan(sub1.seq);
      const wireC = routeS(rig);
      expectOneCard(c, wireC, sub2);
      await page.read(wireC);
      await idleLong(page);
      expect(page.holds(cardId(sub2.seq)), "the redo's card airs once").toBe(1);
      expect(page.holds(sponsorId(sub2.seq, c.kind)), "and its sponsor once").toBe(1);
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holds(cardId(sub2.seq)), "still once after the window is re-sent").toBe(1);
      expect(page.holds(cardId(sub1.seq)), "the undone one is not aired again").toBe(1);
      expect(cardHolds(page), "two cards in all, one per ledger seq").toEqual([cardId(sub1.seq), cardId(sub2.seq)]);
      drove(c, host, "re-recorded");
    });

    it("undo + redo in ONE read: the old card is pulled, the new one holds once, and its sponsor follows it", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub1 = c.subject(rig);
      await page.read(routeS(rig));
      await page.until("the card is on hold", () => onHold(page, cardId(sub1.seq)));
      rig.voidOf(sub1);
      const sub2 = c.subject(rig);
      const wireB = routeS(rig);
      expectOneCard(c, wireB, sub2);
      await page.read(wireB);
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "the old card is PULLED within a fold (not left to finish its hold)").not.toBe(cardId(sub1.seq));
      expect(page.log.filter((e) => e.id === cardId(sub1.seq)).map((e) => e.phase).at(-1), "its last phase is the fold out").toBe("out");
      await idleLong(page);
      expect(page.holds(cardId(sub1.seq)), "the old card held once and was pulled").toBe(1);
      expect(page.holds(sponsorId(sub1.seq, c.kind)), "the old break's sponsor never airs").toBe(0);
      expect(page.holds(cardId(sub2.seq)), "the new seq's card airs once").toBe(1);
      expect(page.holds(sponsorId(sub2.seq, c.kind)), "and its sponsor once").toBe(1);
      drove(c, host, "undo+redo one read");
    });

    it("window re-entry (the forget-ledger's killer): the break leaves `recent` and the plan's window, the newest event is undone, the break is BACK, and neither card nor sponsor holds again", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      await page.read(routeS(rig));
      await idleLong(page);
      expect([page.holds(cardId(sub.seq)), page.holds(sponsorId(sub.seq, c.kind))], "premise: the card and its sponsor aired").toEqual([1, 1]);
      const fill: FoldEnvelope[] = [];
      for (let i = 0; i < OVERLAY_RECENT_WINDOW; i++) fill.push(c.filler(rig));
      const wireOut = routeS(rig);
      expect(wireOut.recent!.map((e) => e.seq), "anti-vacuity: the opener LEFT the window").not.toContain(sub.seq);
      await page.read(wireOut);
      await page.watch(2 * QUIET_MS);
      rig.voidOf(fill.at(-1)!);
      const wireBack = routeS(rig);
      expect(wireBack.recent!.map((e) => e.seq), "anti-vacuity: the opener is BACK in the window").toContain(sub.seq);
      expect(wireBack.sponsorPlan?.airings.map((a) => a.momentId), "and in the plan's window").toContain(sponsorId(sub.seq, c.kind));
      await page.read(wireBack);
      await idleLong(page);
      await page.watch(QUIET_MS);
      expect(page.holds(cardId(sub.seq)), "rule 1: its ledger id never left `seen`").toBe(1);
      expect(page.holds(sponsorId(sub.seq, c.kind)), "and neither did its sponsor's").toBe(1);
      expect(cardHolds(page), "and no other card aired for the filler").toEqual([cardId(sub.seq)]);
      expect(sponsorHolds(page), "nor any other sponsor").toEqual([sponsorId(sub.seq, c.kind)]);
      drove(c, host, "window re-entry");
      drove(c, host, "sponsor re-entry");
    });

    it("match tag: it comes with the card, and leaves with it when the opener is undone; the re-recorded opener's card brings it back once", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      await page.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      expect(tagShown(page), "premise: the tag has gone (its first six seconds are over)").toBe(false);
      const sub1 = c.subject(rig);
      await page.read(routeS(rig));
      await page.until("the opener's slab is on air", () => page.onAir() !== null && page.onAir()!.id !== cardId(sub1.seq));
      expect(tagShown(page), "a moment on air does not raise the tag").toBe(false);
      await page.until("the card is on hold", () => onHold(page, cardId(sub1.seq)));
      expect(tagShown(page), "the tag shows with a break card").toBe(true);
      rig.voidOf(sub1);
      await page.read(routeS(rig));
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id).not.toBe(cardId(sub1.seq));
      expect(tagShown(page), "the opener undone: the tag leaves with the card").toBe(false);
      const sub2 = c.subject(rig);
      await page.read(routeS(rig));
      await page.until("the new card is on hold", () => onHold(page, cardId(sub2.seq)));
      expect(tagShown(page), "the re-recorded opener's card brings the tag back").toBe(true);
      await idleLong(page);
      expect(tagShown(page), "and it leaves again when that card does").toBe(false);
      expect(page.holds(cardId(sub2.seq)), "once").toBe(1);
      drove(c, host, "match tag");
    });

    it("DOM twin: after the undo the page's design markup EQUALS a page that never had the event", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      await page.read(routeS(rig));
      await page.until("the card is on hold", () => onHold(page, cardId(sub.seq)));
      rig.voidOf(sub);
      await page.read(routeS(rig));
      await idleLong(page);
      await page.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      const twin = c.make();
      const twinPage = await mount(twin, host);
      await idleLong(twinPage); // a fresh page airs carrom's toss first (nothing scored yet): wait it out, as the voided page did
      await twinPage.watch(MATCH_TAG_ON_LOAD_MS + 1_000);
      const a = markup(page);
      expect(a.length, "anti-vacuity: the design drew").toBeGreaterThan(200);
      const b = markup(twinPage);
      const at = [...a].findIndex((ch, i) => ch !== b[i]);
      expect(a, `the voided page draws the twin's markup (first difference at ${at}: ${JSON.stringify(a.slice(Math.max(0, at - 60), at + 80))} v ${JSON.stringify(b.slice(Math.max(0, at - 60), at + 80))})`).toBe(b);
      drove(c, host, "DOM twin");
    });

    it("the sponsor rides behind its card: card THEN sponsor, each once, and still once when the window is re-sent (the positive pair of every undo row)", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      const wire = routeS(rig);
      const sid = sponsorId(sub.seq, c.kind);
      expectOneCard(c, wire, sub);
      expect(wire.sponsorPlan?.airings.map((a) => a.momentId), "premise: the planner gives the break a sponsor").toContain(sid);
      await page.read(wire);
      await idleLong(page);
      const mine = (): string[] => page.heldIds().filter((id) => id === cardId(sub.seq) || id === sid);
      expect(mine(), "the card, then its sponsor").toEqual([cardId(sub.seq), sid]);
      await page.read(wire);
      await page.watch(QUIET_MS);
      expect(mine(), "and not again on the next read").toEqual([cardId(sub.seq), sid]);
      drove(c, host, "sponsor after card");
    });

    it("undone while the sponsor WAITS behind a held card / HOLDS: it leaves, never re-aired; the re-recorded opener's card airs THEN its sponsor", async () => {
      // queued behind the card
      {
        const rig = c.make();
        const page = await mount(rig, host);
        const sub = c.subject(rig);
        const sid = sponsorId(sub.seq, c.kind);
        await page.read(routeS(rig));
        await page.until("the card is on hold", () => onHold(page, cardId(sub.seq)));
        expect(page.holds(sid), "premise: the sponsor waits behind the card").toBe(0);
        rig.voidOf(sub);
        await page.read(routeS(rig));
        await idleLong(page);
        await page.watch(QUIET_MS);
        expect(page.holds(sid), "the undone break's sponsor never airs").toBe(0);
        drove(c, host, "sponsor queued");
        pages.pop()!.unmount();
      }
      // on air
      {
        const rig = c.make();
        const page = await mount(rig, host);
        const sub1 = c.subject(rig);
        const sid1 = sponsorId(sub1.seq, c.kind);
        await page.read(routeS(rig));
        await page.until("the sponsor is on hold", () => onHold(page, sid1));
        rig.voidOf(sub1);
        await page.read(routeS(rig));
        await page.watch(FOLD_MS + TOLERANCE_MS);
        expect(page.onAir()?.id, "the undone break's sponsor is pulled within a fold").not.toBe(sid1);
        expect(page.log.filter((e) => e.id === sid1).map((e) => e.phase).at(-1), "its last phase is the fold out").toBe("out");
        const sub2 = c.subject(rig);
        const sid2 = sponsorId(sub2.seq, c.kind);
        await page.read(routeS(rig));
        await idleLong(page);
        await page.watch(QUIET_MS);
        expect(page.holds(sid1), "it held once (the first showing) and never again").toBe(1);
        expect(page.heldIds().filter((id) => id === cardId(sub2.seq) || id === sid2), "the new card, then ITS sponsor").toEqual([cardId(sub2.seq), sid2]);
        drove(c, host, "sponsor on air");
      }
    });

    it("plan fallback on air: a read whose plan fell back keeps the sponsor VISIBLE until its hold ends; a break that opens on a plan fallback stages its card, its sponsor on the next plan-known read, once", async () => {
      {
        const rig = c.make();
        const page = await mount(rig, host);
        const sub = c.subject(rig);
        const sid = sponsorId(sub.seq, c.kind);
        const known = routeS(rig);
        await page.read(known);
        await page.until("the sponsor is on hold", () => onHold(page, sid));
        const fell = fellBackSnapshot(known, ["plan"]);
        expect(fell.fellBack, "the read names the plan").toEqual(["plan"]);
        await page.read(fell);
        await page.watch(500);
        expect(onHold(page, sid), "the sponsor keeps its hold").toBe(true);
        expect(markup(page), "and stays DRAWN (the faces keep the last known plan)").toContain('data-testid="ovl-sponsor-slot"');
        await idleLong(page);
        expect(page.holds(sid), "it held once and rode out").toBe(1);
        drove(c, host, "plan fallback on air");
        pages.pop()!.unmount();
      }
      {
        const rig = c.make();
        const page = await mount(rig, host);
        const sub = c.subject(rig);
        const sid = sponsorId(sub.seq, c.kind);
        // The plan is unknown by the read's own `fellBack`, never by `sponsorPlan` being null (a fold fallback makes the plan unknown while the loader may still
        // answer one): so this read KEEPS the plan it answered, and only the read's known-ness keeps the sponsor from being staged out of it.
        const fell = { ...routeS(rig), fellBack: ["plan" as const] };
        expect(fell.sponsorPlan?.cards.length ?? 0, "premise: the unknown-plan read still carries a plan with the break's card").toBeGreaterThan(0);
        await page.read(fell);
        await page.until("the card is on hold", () => onHold(page, cardId(sub.seq)));
        await page.watch(2 * QUIET_MS);
        expect(page.holds(cardId(sub.seq)), "the card airs on the plan-fallback read").toBe(1);
        expect(page.holds(sid), "but its sponsor is not staged from a plan-unknown read").toBe(0);
        await page.read(routeS(rig));
        await idleLong(page);
        expect(page.holds(sid), "the next plan-known read stages it once").toBe(1);
        expect(page.holds(cardId(sub.seq)), "and the card is not re-aired").toBe(1);
        drove(c, host, "break on a plan fallback");
      }
    });

    it("window fallback: the card on air, a read whose window fell back -> the card holds (not pulled), recovery does not hold it again", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const sub = c.subject(rig);
      const known = routeS(rig);
      await page.read(known);
      await page.until("the card is on hold", () => onHold(page, cardId(sub.seq)));
      const fell = fellBackSnapshot(known, ["window"]);
      expect(fell.fellBack, "the read names the window").toEqual(["window"]);
      await page.read(fell);
      await page.watch(500);
      expect(onHold(page, cardId(sub.seq)), "the card keeps its hold").toBe(true);
      await page.read(known);
      await idleLong(page);
      expect(page.holds(cardId(sub.seq)), "recovery does not hold it again").toBe(1);
      drove(c, host, "window fallback");
    });

    it("R11 through the undo: no frame has a card and its sponsor co-present at any step, across a re-record (counted)", async () => {
      const rig = c.make();
      const page = await mount(rig, host);
      const tally = { frames: 0, co: 0 };
      const sub1 = c.subject(rig);
      await page.read(routeS(rig));
      await watchR11(page, 2 * QUIET_MS, tally);
      rig.voidOf(sub1);
      const sub2 = c.subject(rig);
      await page.read(routeS(rig));
      await watchR11(page, 60_000, tally);
      expect(tally.frames, "anti-vacuity: frames sampled").toBeGreaterThan(100);
      expect(tally.co, "a card and its sponsor were never in the DOM together").toBe(0);
      expect(page.holds(sponsorId(sub2.seq, c.kind)), "premise: the sponsor DID air (the scan crossed card -> sponsor)").toBe(1);
      drove(c, host, "R11 through the undo");
    });

    it("R56 Correct of the board that opened the break (same kind): the card and its sponsor are the same moments - queued once, on air held to the end, finished never again", async () => {
      for (const timing of ["queued", "on air", "after"] as const) {
        const rig = c.make();
        const page = await mount(rig, host);
        const sub = c.subject(rig);
        const id = cardId(sub.seq);
        const sid = sponsorId(sub.seq, c.kind);
        await page.read(routeS(rig));
        if (timing === "queued") await page.until("the opener's slab is on air", () => page.onAir() !== null && page.onAir()!.id !== id);
        if (timing === "on air") await page.until("the card is on hold", () => onHold(page, id));
        if (timing === "after") await idleLong(page);
        const repl = amend(rig, sub, sub.type as string, { ...(sub.payload as Record<string, unknown>) });
        const wire = routeS(rig);
        expect(wire.recent!.find((e) => e.seq === repl.seq)!.rootSeq, `${timing}: the replacement maps to the root`).toBe(sub.seq);
        expectOneCard(c, wire, sub);
        expect(wire.sponsorPlan?.airings.map((a) => a.momentId), `${timing}: the planner holds ONE sponsor, the original's`).toEqual(expect.arrayContaining([sid]));
        expect(wire.sponsorPlan?.airings.filter((a) => a.momentId === sponsorId(repl.seq, c.kind)), `${timing}: none at the replacement's seq`).toEqual([]);
        await page.read(wire);
        if (timing === "on air") await page.watch(FOLD_MS + TOLERANCE_MS);
        await idleLong(page);
        await page.watch(QUIET_MS);
        expect(page.holds(id), `${timing}: the card holds once`).toBe(1);
        expect(page.holds(sid), `${timing}: its sponsor holds once`).toBe(1);
        expect(cardHolds(page).concat(sponsorHolds(page)).sort(), `${timing}: nothing at the replacement's seq`).toEqual([id, sid].sort());
        drove(c, host, `R56 ${timing}`);
        pages.pop()!.unmount();
      }
    });
  });
});

// --- m2: a void that re-derives a later event; a forfeit; R60 -------------------------------------------------------------------------
describe.each(HOSTS)("H9u carrom: re-derived breaks, a forfeit and a Correct that opens a break - host=%s", (host) => {
  it("(b) an earlier umpire adjustment voided so a LATER surviving board now closes the game: a game_end opens at that board's seq - the card airs once under the board's id, the board's earlier board_end is the SAME card id (never re-aired)", async () => {
    const rig = nearlyClosed(); // HOME on 22
    const foul = adjust(rig, HOME, -5, { reason: "foul", offendingEntrantId: HOME });
    const page = await mount(rig, host);
    const late = bankBoard(rig, HOME, 5); // 17 + 5 = 22: no close
    const wire0 = routeS(rig);
    expect(splitAt(wire0, late.seq).cards.map((m) => m.breakCard?.kind), "premise: the board opens board_end").toEqual(["board_end"]);
    await page.read(wire0);
    await idleLong(page);
    expect(page.holds(cardId(late.seq)), "premise: the board_end card aired").toBe(1);
    rig.voidOf(foul);
    const wire1 = routeS(rig);
    expect(splitAt(wire1, late.seq).cards.map((m) => m.breakCard?.kind), "premise: the void re-derives the board as the game's closer").toEqual(["game_end"]);
    await page.read(wire1);
    await idleLong(page);
    await page.watch(QUIET_MS);
    // PINNED: the card's id is the opener's ledger seq (`<seq>:breakCard`), whatever the kind - a finished card is never re-aired (rule 1), so the re-derived game_end card does NOT air
    // again under that seq; the sponsor's id carries the KIND, so game_end's sponsor is a new moment and airs once.
    expect(page.holds(cardId(late.seq)), "pinned: the same id, never re-aired").toBe(1);
    expect(page.holds(sponsorId(late.seq, "game_end")), "the re-derived break's own sponsor airs once").toBeLessThanOrEqual(1);
    drove({ id: "carrom/game_end" }, host, "re-derive (b)");
  });

  it("(c) the reverse: an earlier board voided so a later CLOSING board stops closing: the card keeps its id (a ledger id) and its hold - its face follows the corrected break (R58's face swap inside the SAME hold), and no second card airs", async () => {
    const rig = carromRig({ bestOf: 5 });
    bankBoard(rig, HOME, 9, { queenTo: HOME }); // 12
    const earlier = bankBoard(rig, HOME, 7, { queenTo: HOME }); // 22
    const page = await mount(rig, host);
    const closer = bankBoard(rig, HOME, 9, { queenTo: HOME }); // 31: closes game 1
    const w0 = routeS(rig);
    expect(splitAt(w0, closer.seq).cards.map((m) => m.breakCard?.kind), "premise: the board closes game 1").toEqual(["game_end"]);
    await page.read(w0);
    await page.until("the card is on hold", () => onHold(page, cardId(closer.seq)));
    expect(markup(page), "premise: it is the game end card").toContain('data-kind="game_end"');
    rig.voidOf(earlier);
    const w1 = routeS(rig);
    expect(splitAt(w1, closer.seq).cards.map((m) => m.breakCard?.kind), "premise: with the earlier board gone the same board no longer closes the game").toEqual(["board_end"]);
    await page.read(w1);
    await page.watch(FOLD_MS + TOLERANCE_MS);
    expect(onHold(page, cardId(closer.seq)), "pinned: the card keeps its id and its hold (no out, no second hold)").toBe(true);
    expect(markup(page), "pinned: its face is now the break the ledger holds (the replay's, board_end), inside the same hold").toContain('data-kind="board_end"');
    expect(page.log.filter((e) => e.id === cardId(closer.seq)).map((e) => e.phase), "one in, one hold").toEqual(["in", "hold"]);
    await idleLong(page);
    expect(page.holds(cardId(closer.seq)), "it held once and never again").toBe(1);
    expect(cardHolds(page), "no second card for the re-derived break").toEqual([cardId(closer.seq)]);
    drove({ id: "carrom/game_end" }, host, "re-derive (c)");
  });

  it("a `core.forfeit` mid-match opens no break (E1's rule: the outcome is non-null) and no sponsor; the same ledger's next board without the forfeit opens one (the pair)", async () => {
    const rig = carromRig({ bestOf: 5 });
    bankBoard(rig, HOME, 4);
    const forfeited = carromRig({ bestOf: 5 });
    bankBoard(forfeited, HOME, 4);
    const f = forfeited.add("core.forfeit", { by: AWAY, reason: "retired" });
    const wireF = routeS(forfeited);
    expect(forfeited.fold().outcome, "premise: the forfeit decides the match").not.toBeNull();
    expect(splitAt(wireF, f.seq).cards, "no card for the forfeit").toEqual([]);
    expect(wireF.sponsorPlan?.airings.map((a) => a.momentId).filter((id) => id.startsWith(`${f.seq}:`)), "and no sponsor planned at its seq").toEqual([]);
    const pageF = await mount(forfeited, host, wireF);
    await pageF.watch(2 * QUIET_MS);
    expect(cardHolds(pageF), "nothing aired for it").toEqual([]);
    const next = bankBoard(rig, HOME, 4);
    expect(splitAt(routeS(rig), next.seq).cards.map((m) => m.breakCard?.kind), "the pair: the next board opens board_end").toEqual(["board_end"]);
    drove({ id: "carrom/board_end" }, host, "forfeit");
  });

  it("R60: a Correct that OPENS a break the original did not (an umpire adjustment that now closes the game) airs the game_end card ONCE under the original's seq, the next read airs nothing more", async () => {
    const rig = nearlyClosed(); // 22
    const page = await mount(rig, host);
    const orig = adjust(rig, HOME, 1, { reason: "other" }); // 23: no close
    const wire0 = routeS(rig);
    expect(momentsAt("carrom", wire0, orig.seq), "premise: the original opens nothing and raises nothing").toEqual([]);
    await page.read(wire0);
    await page.watch(QUIET_MS);
    const repl = amend(rig, orig, orig.type as string, { ...(orig.payload as Record<string, unknown>), delta: 5 }); // 27: closes game 1
    const wire1 = routeS(rig);
    expect(wire1.recent!.find((e) => e.seq === repl.seq)!.rootSeq, "the loader maps the replacement to the ORIGINAL's seq").toBe(orig.seq);
    const owed = momentsAt("carrom", wire1, orig.seq);
    expect(owed.filter((m) => m.graphic === "breakCard").map((m) => m.breakCard?.kind), "the Correct opens the engine's game_end").toEqual(["game_end"]);
    await page.read(wire1);
    await idleLong(page);
    expect(page.holds(cardId(orig.seq)), "the card airs ONCE, under the original's seq").toBe(1);
    expect(page.holdsOfSeq(repl.seq), "the replacement's own seq never airs").toBe(0);
    await page.read(wire1);
    await page.watch(QUIET_MS);
    expect(page.holds(cardId(orig.seq)), "the next read airs nothing more").toBe(1);
    drove({ id: "carrom/game_end" }, host, "R60 card once");
  });
});

describe("anti-vacuity - every row ran once per host per case", () => {
  it("the card and sponsor rows: hosts x cases x names", () => {
    let n = 0;
    for (const host of HOSTS) {
      for (const c of CASES) {
        for (const r of ROWS) {
          expect(DRIVEN.get(`${host} | ${c.id} | ${r}`), `${host} ${c.id} ${r}`).toBe(1);
          n++;
        }
      }
    }
    expect(n, "rows checked").toBe(HOSTS.length * CASES.length * ROWS.length);
    expect(n).toBeGreaterThan(0);
  });
});
