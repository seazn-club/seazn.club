// Per-sport overlay group 3 H11 (R40 scene rows) - the match screens' undo behaviour, THROUGH THE REAL CHAIN (the G3u driver, `undo-path.ts`): a ledger written through the engine's
// own schemas and the write path's strict gate -> the loader's own pure body (`wireOf`) -> the REAL stage (`OverlayStage` / `PhoneOverlayStage`) -> the core's phase and scene
// decision -> the design's own markup (`designMarkupOf`). Each row runs on BOTH non-compositor hosts, `host=phone` FIRST (R53). The compositor draws its own phase from the
// programme (R13) and has no page-side hold to take back: its Result is held by the relay, so a take-back there is the relay's row (`overlay-compositor.spec.ts`), not a page's.
//
// WHAT A ROW PROVES (per sport, counted): the deciding event taken back while the Result is up -> the card is down, the match is live again and the BOX shows the undone state - the
// state of a page that never saw the deciding event (the oracle is that page, not a typed value); taken back after the Result's hold (Stream ended up) -> back to live too, and a
// re-decide holds a FULL `RESULT_TO_FINAL_MS` again; re-decide -> ONE Result card; no take-back -> the card holds. Chess's tie-break is the one sport whose deciding event is not the
// result: taken back, the Result goes and the TIE-BREAK chip is back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import en from "@/dictionaries/en/public.json";
import { CHESS_TIEBREAK_KEY } from "@/lib/overlay-board-facts";
import type { LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { RESULT_TO_FINAL_MS } from "../core/phase";
import { chessHeadOf } from "../designs/other/chess/header";
import { carromWon, chessTiebreakWon, chessWon, genericWon } from "../designs/other/__tests__/_scene-rigs";
import { designMarkupOf, frameOf, sceneCardDrawn } from "./_design-tree";
import { HOSTS, QUIET_MS, neverAnswering, mountPage, type Host, type LiveBag, type Page } from "./undo-path";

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
async function mount(rig: LedgerRig, host: Host, wire: OverlayLiveData): Promise<Page> {
  const p = await mountPage({ rig, host, wire, live: bag });
  pages.push(p);
  return p;
}
const dict = en as Record<string, string>;

interface Row {
  name: string;
  sport: string;
  /** The decided ledger; its LAST event is the one that decides the match. */
  build: () => LedgerRig;
}
const ROWS: readonly Row[] = [
  { name: "chess: a won game (checkmate)", sport: "boardgame", build: () => chessWon() },
  { name: "chess: a drawn game the tie-break decided (the deciding event is the tie-break)", sport: "boardgame", build: () => chessTiebreakWon() },
  { name: "carrom: a best of three taken 2-0 (the deciding event is the last board)", sport: "carrom", build: () => carromWon() },
  { name: "generic: a score fixture", sport: "generic", build: () => genericWon("score") },
  { name: "generic: a win-loss fixture", sport: "generic", build: () => genericWon("win_loss") },
];

/** The wire a page would be served for `rig` as the route answers it: the row's status the write path would have stored for the ledger. */
const liveWire = (rig: LedgerRig, lastSeq?: number): OverlayLiveData => wireOf(rig, lastSeq === undefined ? { status: "in_play" } : { status: "in_play", lastSeq });
const endedWire = (rig: LedgerRig): OverlayLiveData => wireOf(rig, { status: "finalized" });

const sceneOf = (page: Page) => frameOf(page.tree())!.scene;
const resultUp = (page: Page): boolean => sceneOf(page).card === "result" && sceneCardDrawn(page.tree()) && /data-scene-card="result"/.test(designMarkupOf(page.tree()));
const cardCount = (page: Page): number => (designMarkupOf(page.tree()).match(/data-testid="ot-sc"/g) ?? []).length;
/** What the box shows: each side's engine line and whether the model reads the match decided (from the frame the stage handed the design). */
const boxOf = (page: Page) => {
  const f = frameOf(page.tree())!;
  return { bigs: f.model.sides.map((s) => s.big), decided: f.model.decided, led: f.model.sides.map((s) => s.led) };
};

/** Every row driven (host | row | test): the counts the anti-vacuity guards read. */
const DRIVEN = new Map<string, number>();
const drove = (host: Host, row: string, name: string): void => {
  const k = `${host} | ${row} | ${name}`;
  DRIVEN.set(k, (DRIVEN.get(k) ?? 0) + 1);
};

for (const host of HOSTS) {
  describe(`R40 scene rows on host=${host}`, () => {
    for (const row of ROWS) {
      it(`${row.name}: the deciding event taken back while the Result is up -> live again with the box on the undone state; re-decided -> ONE Result card`, async () => {
        const rig = row.build();
        const deciding = rig.events.at(-1)!;
        const before = rig.events.length - 1;
        // The oracle: a page that never saw the deciding event (the ledger bounded one event short of it).
        const never = await mount(rig, host, liveWire(rig, before));
        expect(resultUp(never), "premise: the undecided ledger draws no Result").toBe(false);
        expect(boxOf(never).decided, "premise: the undecided ledger is not decided").toBe(false);
        const undone = boxOf(never);

        const page = await mount(rig, host, liveWire(rig, before));
        await page.read(endedWire(rig));
        await page.watch(QUIET_MS);
        expect(resultUp(page), "premise: the deciding event raises the Result card").toBe(true);
        expect(boxOf(page).decided, "premise: the box reads the match decided").toBe(true);
        expect(boxOf(page), "premise: the decided box differs from the undone one (the row can tell them apart)").not.toEqual(undone);
        expect(cardCount(page), "premise: one Result card").toBe(1);

        // Taken back: the page's next read is the route's answer for the voided ledger, the row back in play.
        rig.voidOf(deciding);
        await page.read(liveWire(rig));
        await page.watch(QUIET_MS);
        expect(resultUp(page), "the take-back takes the Result down").toBe(false);
        expect(sceneCardDrawn(page.tree()), "no match card is drawn at all").toBe(false);
        expect(sceneOf(page).scene, "no scene is up: the match is live again").toBeNull();
        expect(boxOf(page), "the box shows the undone state - the one of a page that never saw the deciding event").toEqual(undone);

        // Re-decided: the same event written again.
        rig.add(deciding.type, (deciding as { payload: unknown }).payload);
        await page.read(endedWire(rig));
        await page.watch(QUIET_MS);
        expect(resultUp(page), "re-decided: the Result card is back").toBe(true);
        expect(cardCount(page), "re-decided: ONE Result card, never two").toBe(1);
        expect(boxOf(page).decided).toBe(true);
        drove(host, row.name, "result up");
      });

      it(`${row.name}: taken back AFTER the Result's hold (Stream ended up) -> live again too, and a re-decide holds a full ${RESULT_TO_FINAL_MS} ms again`, async () => {
        const rig = row.build();
        const deciding = rig.events.at(-1)!;
        const before = rig.events.length - 1;
        const page = await mount(rig, host, liveWire(rig, before));
        await page.read(endedWire(rig));
        await page.watch(RESULT_TO_FINAL_MS + 2_000);
        expect(sceneOf(page).scene, "premise: Stream ended is up after the hold").toBe("final");
        expect(sceneCardDrawn(page.tree()), "premise: its card is drawn").toBe(true);

        rig.voidOf(deciding);
        await page.read(liveWire(rig));
        await page.watch(QUIET_MS);
        expect(sceneOf(page).scene, "taken back: Stream ended is down").not.toBe("final");
        expect(sceneOf(page).scene, "taken back: no scene is up").toBeNull();
        expect(sceneCardDrawn(page.tree()), "taken back: no card is drawn").toBe(false);
        expect(boxOf(page).decided).toBe(false);

        rig.add(deciding.type, (deciding as { payload: unknown }).payload);
        await page.read(endedWire(rig));
        await page.watch(RESULT_TO_FINAL_MS - 5_000);
        expect(resultUp(page), "re-decided: the Result holds again - not straight to Stream ended").toBe(true);
        expect(sceneOf(page).scene, "re-decided: a full hold again, not what was left of the first").not.toBe("final");
        await page.watch(10_000);
        expect(sceneOf(page).scene, "re-decided: after the full hold, Stream ended").toBe("final");
        drove(host, row.name, "final then taken back");
      });

      it(`${row.name}: positive pair - no take-back, the card holds (a second identical read changes nothing, a page mounted late draws it at once)`, async () => {
        const rig = row.build();
        const before = rig.events.length - 1;
        const page = await mount(rig, host, liveWire(rig, before));
        await page.read(endedWire(rig));
        await page.watch(QUIET_MS);
        const markup = designMarkupOf(page.tree());
        expect(resultUp(page), "premise: the Result is up").toBe(true);
        await page.read(endedWire(rig));
        await page.watch(QUIET_MS);
        expect(resultUp(page), "an identical read keeps it").toBe(true);
        expect(designMarkupOf(page.tree()), "and changes nothing it draws").toBe(markup);
        const late = await mount(rig, host, endedWire(rig));
        expect(resultUp(late), "a page mounted on the decided fixture draws the Result at once (held: the Result was decided before this page existed)").toBe(true);
        drove(host, row.name, "positive pair");
      });
    }

    it("chess: the tie-break taken back -> the Result scene off and the TIE-BREAK chip back; re-recorded -> the Result once", async () => {
      const rig = chessTiebreakWon();
      const tiebreak = rig.events.at(-1)!;
      expect(tiebreak.type, "premise: the deciding event is the tie-break").toBe("boardgame.tiebreak");
      const before = rig.events.length - 1;
      const pending = dict[CHESS_TIEBREAK_KEY]!;
      const page = await mount(rig, host, liveWire(rig, before));
      expect(chessHeadOf(frameOf(page.tree())!)?.chip, "premise: the drawn game waits on its tie-break: the chip is pending").toBe(pending);
      await page.read(endedWire(rig));
      await page.watch(QUIET_MS);
      expect(resultUp(page), "premise: the tie-break decides it: the Result is up").toBe(true);
      expect(chessHeadOf(frameOf(page.tree())!)?.chip ?? null, "premise: a decided game draws no chip (FINAL)").toBeNull();

      rig.voidOf(tiebreak);
      await page.read(liveWire(rig));
      await page.watch(QUIET_MS);
      expect(resultUp(page), "the Result scene is off").toBe(false);
      expect(chessHeadOf(frameOf(page.tree())!)?.chip, "the tie-break chip is back, pending").toBe(pending);
      expect(designMarkupOf(page.tree()), "and the box draws it").toContain(pending);

      rig.add(tiebreak.type, (tiebreak as { payload: unknown }).payload);
      await page.read(endedWire(rig));
      await page.watch(QUIET_MS);
      expect(resultUp(page), "re-recorded: the Result once").toBe(true);
      expect(cardCount(page)).toBe(1);
      drove(host, "chess tie-break", "chip back");
    });
  });
}

describe("the rows' own anti-vacuity", () => {
  it("every row ran on both hosts, phone first, and nothing was skipped", () => {
    expect(HOSTS[0], "host=phone first (R53)").toBe("phone");
    // 3 tests per row + the tie-break's own, on each host: counted from the tables, never typed
    const perHost = ROWS.length * 3 + 1;
    expect(DRIVEN.size, "every (host, row, test) combination was driven").toBe(HOSTS.length * perHost);
    for (const host of HOSTS) expect([...DRIVEN.keys()].filter((k) => k.startsWith(`${host} |`)).length, `${host}: rows driven`).toBe(perHost);
    for (const [k, n] of DRIVEN) expect(n, k).toBe(1);
  });
});
