// Per-sport overlay groups 1-2 G3u (R40) — undo, void and re-record of every group 1/2 overlay effect, THROUGH THE REAL CHAIN:
// a ledger written through the engine's own schemas and the write path's strict gate → the loader's own pure body (`wireOf`)
// → the REAL stage (`OverlayStage` / `PhoneOverlayStage`) → `stageRead` / `nextBaselines` / `stageIncoming` → `useMomentQueue`
// → the core's `data-onair`. Every row runs on BOTH page paths, `host=phone` FIRST (R53), counted rows x 2.
//
// The driver is `undo-path.ts`, the rows are `undo-rows.ts` (data), and nothing is hand-typed on the wire: a row's expected
// moments are the MOMENT RULES' own answer over the route's own `recent`, the window length is `OVERLAY_RECENT_WINDOW`, the
// hold lengths are `moment-timing.ts`'s. An undo is `core.void` appended to the ledger (`rig.voidOf`), a re-record a NEW event.
//
// What this file does NOT drive is the exported `OWED` in `undo-rows.ts` (each entry with its reason and owner, asserted below), plus
// the DB-gated half in `server/overlay/__tests__/undo-*.test.ts` and `correct-never-both.test.ts`.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { OVERLAY_RECENT_WINDOW } from "@/lib/overlay-recent-types";
import { MOMENT_RULES } from "@/lib/overlay-moments";
import type { LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { fellBackSnapshot } from "./_reads";
import { FOLD_MS, HOSTS, QUIET_MS, TOLERANCE_MS, canon, idsAt, momentsAt, mountPage, neverAnswering, route, type Host, type LiveBag, type Page } from "./undo-path";
import { OWED, RULES_ELSEWHERE, rows, type Row } from "./undo-rows";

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
const beatsOf = (row: Row, wire: OverlayLiveData, seq: number): number => momentsAt(row.sport, wire, seq).length;
/** The first id the rules raise for `seq`: what the page puts on air first for that event. */
const firstId = (row: Row, wire: OverlayLiveData, seq: number): string => {
  const ids = idsAt(row.sport, wire, seq);
  if (ids.length === 0) throw new Error(`premise: ${row.matrix} raises no moment at seq ${seq}`);
  return ids[0]!;
};
const onHold = (page: Page, id: string): boolean => page.onAir()?.id === id && page.onAir()?.phase === "hold";

/** Every row driven, per matrix row and host: the count a kind must reach (a kind with zero rows FAILS). */
const DRIVEN = new Map<string, number>();
const drove = (row: Row, host: Host, name: string): void => {
  const k = `${host} | ${row.matrix} | ${name}`;
  DRIVEN.set(k, (DRIVEN.get(k) ?? 0) + 1);
};

/** The generic moment rows: the four timings, out of order, undo+redo in one read, window re-entry, the fallbacks. */
const ROWS = rows();
const MOMENT_ROW_NAMES = [
  "T1 queued", "T2 on air", "T3 after", "T4 re-recorded", "T5 undo+redo in one read", "B mounted after", "T6 out of order",
  "F1 fold fallback", "F2 window fallback keeps", "F3 window fallback then known read pulls", "F4 known read pulls (pair)", "F5 stale read",
  "S1 state: the twin", "S2 state: the re-record",
] as const;

describe.each(HOSTS)("R40 G3u through the real chain — host=%s", (host) => {
  describe.each(ROWS)("$matrix", (row) => {
    it("T1: undone while QUEUED → dropped; the moment ahead still finishes", async () => {
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const nbBeats = beatsOf(row, wireA, nb.seq);
      expect(nbBeats, "premise: the neighbour raises a moment").toBeGreaterThan(0);
      expect(beatsOf(row, wireA, sub.seq), "premise: the subject raises a moment").toBeGreaterThan(0);
      await page.read(wireA);
      await page.until("the neighbour is on air", () => page.onAir() !== null && seqOfId(page.onAir()!.id) === nb.seq);
      expect(page.holdsOfSeq(sub.seq), "the subject is queued behind it").toBe(0);
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub.seq), "the undone queued moment never airs").toBe(0);
      expect(page.holdsOfSeq(nb.seq), "the moment ahead of it still finishes, every beat once").toBe(nbBeats);
      drove(row, host, "T1 queued");
    });

    it("T2: undone ON AIR → out within a fold, then the next queued moment airs", async () => {
      const rig = row.make();
      const page = await mount(rig, host);
      const sub = row.rec(rig);
      const aft = row.after?.(rig);
      const wireA = route(rig);
      const id = firstId(row, wireA, sub.seq);
      await page.read(wireA);
      await page.until("the subject is on hold", () => onHold(page, id));
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(FOLD_MS + TOLERANCE_MS);
      expect(page.onAir()?.id, "the pulled slab is out within a fold").not.toBe(id);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "it held once, and its later beat never aired").toBe(1);
      if (aft !== undefined) expect(page.holdsOfSeq(aft.seq), "the next queued moment airs, every beat once").toBe(beatsOf(row, wireA, aft.seq));
      drove(row, host, "T2 on air");
    });

    it("T3: undone AFTER it rode out → never replayed, and the finished neighbour stays at its count", async () => {
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const nbBeats = beatsOf(row, wireA, nb.seq);
      const subBeats = beatsOf(row, wireA, sub.seq);
      await page.read(wireA);
      await page.watch(QUIET_MS);
      await page.idle();
      expect([page.holdsOfSeq(nb.seq), page.holdsOfSeq(sub.seq)], "premise: both rode out").toEqual([nbBeats, subBeats]);
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub.seq), "the undone moment never replays").toBe(subBeats);
      expect(page.holdsOfSeq(nb.seq), "the earlier finished moment is not replayed either").toBe(nbBeats);
      drove(row, host, "T3 after");
    });

    it("T4: undone then RE-RECORDED → the new seq airs once, and still once after the window is re-sent", async () => {
      const rig = row.make();
      const page = await mount(rig, host);
      const sub1 = row.rec(rig);
      const wireA = route(rig);
      const beats1 = beatsOf(row, wireA, sub1.seq);
      await page.read(wireA);
      await page.idle();
      rig.voidOf(sub1);
      await page.read(route(rig));
      const sub2 = row.rec(rig);
      const wireC = route(rig);
      const beats2 = beatsOf(row, wireC, sub2.seq);
      expect(beats2, "premise: the re-recorded event raises a moment").toBeGreaterThan(0);
      expect(sub2.seq, "a redo is a NEW seq (P18)").toBeGreaterThan(sub1.seq);
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub2.seq), "the redo airs once").toBe(beats2);
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub2.seq), "still once after the window is re-sent").toBe(beats2);
      expect(page.holdsOfSeq(sub1.seq), "the undone one never again").toBe(beats1);
      drove(row, host, "T4 re-recorded");
    });

    it("T5: undo and redo in ONE read → the old slab is pulled and the new seq airs once", async () => {
      const rig = row.make();
      const page = await mount(rig, host);
      const sub1 = row.rec(rig);
      const wireA = route(rig);
      const id = firstId(row, wireA, sub1.seq);
      await page.read(wireA);
      await page.until("the subject is on hold", () => onHold(page, id));
      rig.voidOf(sub1);
      const sub2 = row.rec(rig);
      const wireB = route(rig);
      const beats2 = beatsOf(row, wireB, sub2.seq);
      expect(beats2, "premise: the redo raises a moment").toBeGreaterThan(0);
      await page.read(wireB);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub1.seq), "the old slab held once and was pulled (its later beat never aired)").toBe(1);
      expect(page.holdsOfSeq(sub2.seq), "the new seq airs once").toBe(beats2);
      drove(row, host, "T5 undo+redo in one read");
    });

    it("B: a page MOUNTED after the event airs nothing for it; its undo and re-record airs the new seq once", async () => {
      // The mount baseline is the server render's `lastSeq` (inclusive): the G3-pinned limit, kept as it is. The sequence after it
      // is the row: the voided seq never airs, and a re-record (a NEW seq) airs once.
      const rig = row.make();
      const sub1 = row.rec(rig);
      const wireA = route(rig);
      const beats1 = beatsOf(row, wireA, sub1.seq);
      expect(beats1, "premise: the subject raises a moment").toBeGreaterThan(0);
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
      const beats2 = beatsOf(row, wireC, sub2.seq);
      await page.read(wireC);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub2.seq), "the re-record airs once").toBe(beats2);
      expect(page.holdsOfSeq(sub1.seq), "the voided seq still never airs").toBe(0);
      drove(row, host, "B mounted after");
    });

    it("T6: the activity Void of a NON-newest event → the voided slab goes, the later moment airs once", async () => {
      const rig = row.make();
      const page = await mount(rig, host);
      const sub = row.rec(rig);
      if (row.other === undefined) {
        // A shoot-out attempt alternates the sides: the void of a non-newest one leaves a later attempt out of turn. The engine
        // takes it (both families); the row drives it rather than skipping it.
        const later = row.after!(rig);
        expect(later.seq, "premise: a later attempt stands after the subject").toBeGreaterThan(sub.seq);
        expect(row.outOfOrderVoid, "premise: the row declares what the engine does").toBe("accepted");
        expect(() => rig.voidOf(sub), "the engine takes the void of a non-newest attempt").not.toThrow();
        const wire = route(rig);
        expect(beatsOf(row, wire, later.seq), "premise: the later attempt still raises its moment").toBeGreaterThan(0);
        await page.read(wire);
        await page.idle();
        expect(page.holdsOfSeq(later.seq), "the later attempt airs once, every beat").toBe(beatsOf(row, wire, later.seq));
        drove(row, host, "T6 out of order");
        return;
      }
      const oth = row.other(rig);
      const wireA = route(rig);
      const id = firstId(row, wireA, sub.seq);
      if (row.otherRaisesAfterVoid === true) expect(beatsOf(row, wireA, oth.seq), "premise: the later point wins nothing yet").toBe(0);
      await page.read(wireA);
      await page.until("the subject is on hold", () => onHold(page, id));
      rig.voidOf(sub);
      expect(oth.seq, "the void is of a non-newest event").toBeGreaterThan(sub.seq);
      const wireB = route(rig);
      const othBeats = beatsOf(row, wireB, oth.seq);
      expect(othBeats, "the later event raises its moment (the fold may make it the winner)").toBeGreaterThan(0);
      await page.read(wireB);
      await page.idle();
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub.seq), "the voided slab was pulled").toBe(1);
      expect(page.holdsOfSeq(oth.seq), "the later moment airs once, every beat").toBe(othBeats);
      drove(row, host, "T6 out of order");
    });

    // The window re-entry row is owed for EVERY group 1 producer (the plan: one row per new producer; goal and card ride along): a
    // group 1 row with no `filler` is a FAILURE here, never a silent skip (G3u review I-2). Group 2's slabs are derived from points
    // and have no window row in the plan.
    if (row.group === 1) {
      it("W: window re-entry — the event leaves `recent`, the newest is undone, it is BACK, and it holds 0 more times", async () => {
        expect(row.filler, `${row.matrix}: a group 1 row declares a window filler (a W row is owed)`).toBeDefined();
        const rig = row.make();
        const page = await mount(rig, host);
        const sub = row.rec(rig);
        const wireA = route(rig);
        const beats = beatsOf(row, wireA, sub.seq);
        await page.read(wireA);
        await page.until("idle", () => page.onAir() === null, 4 * QUIET_MS);
        expect(page.holdsOfSeq(sub.seq), "premise: it aired").toBe(beats);
        const fill: ReturnType<NonNullable<Row["filler"]>>[] = [];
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
        // the pair: a fresh event of the same kind holds once.
        const fresh = (row.after ?? row.neighbour)(rig);
        const wireFresh = route(rig);
        await page.read(wireFresh);
        await page.watch(2 * QUIET_MS);
        expect(page.holdsOfSeq(fresh.seq), "a fresh event of the same kind holds once").toBe(beatsOf(row, wireFresh, fresh.seq));
        expect(beatsOf(row, wireFresh, fresh.seq)).toBeGreaterThan(0);
        drove(row, host, "W window re-entry");
      });
    }

    it("F1: a FOLD fallback keeps the hold and drops nothing; recovery holds nothing twice", async () => {
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const nbBeats = beatsOf(row, wireA, nb.seq);
      const subBeats = beatsOf(row, wireA, sub.seq);
      const idNb = firstId(row, wireA, nb.seq);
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
      drove(row, host, "F1 fold fallback");
    });

    it("F2: a WINDOW fallback on the read that carries the undo leaves the queued slab in place (nothing pulled)", async () => {
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const subBeats = beatsOf(row, wireA, sub.seq);
      const idNb = firstId(row, wireA, nb.seq);
      await page.read(wireA);
      await page.until("the neighbour is on hold", () => onHold(page, idNb));
      rig.voidOf(sub);
      const fell = fellBackSnapshot(route(rig), ["window"]);
      expect(fell.fellBack, "the answer names the window").toEqual(["window"]);
      expect(fell.recent, "and carries no window").toEqual([]);
      expect(fell.summary, "with the fold's fields intact").not.toBeNull();
      await page.read(fell);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "no evidence of the undo on that read: the queued slab airs").toBe(subBeats);
      drove(row, host, "F2 window fallback keeps");
    });

    it("F3: …and the NEXT known read pulls it (the window comes back)", async () => {
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const idNb = firstId(row, wireA, nb.seq);
      await page.read(wireA);
      await page.until("the neighbour is on hold", () => onHold(page, idNb));
      rig.voidOf(sub);
      const known = route(rig);
      await page.read(fellBackSnapshot(known, ["window"]));
      await page.read(known);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "the known read pulled it before it aired").toBe(0);
      drove(row, host, "F3 window fallback then known read pulls");
    });

    it("F4: the pair — the same absence on a KNOWN read pulls at once", async () => {
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const idNb = firstId(row, wireA, nb.seq);
      await page.read(wireA);
      await page.until("the neighbour is on hold", () => onHold(page, idNb));
      rig.voidOf(sub);
      await page.read(route(rig));
      await page.idle();
      expect(page.holdsOfSeq(sub.seq)).toBe(0);
      drove(row, host, "F4 known read pulls (pair)");
    });

    it("F5: a re-served OLDER answer changes nothing", async () => {
      const rig = row.make(true);
      const mountWire = route(rig);
      const page = await mount(rig, host, mountWire);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const nbBeats = beatsOf(row, wireA, nb.seq);
      const subBeats = beatsOf(row, wireA, sub.seq);
      await page.read(wireA);
      await page.until("something is on air", () => page.onAir() !== null);
      expect(mountWire.lastSeq, "premise: the stale answer is older").toBeLessThan(wireA.lastSeq!);
      await page.read(mountWire);
      await page.idle();
      expect([page.holdsOfSeq(nb.seq), page.holdsOfSeq(sub.seq)], "nothing was pulled or replayed by the staler read").toEqual([nbBeats, subBeats]);
      drove(row, host, "F5 stale read");
    });

    it("S1: after the undo the route's answer EQUALS the twin's that never had the event (both known reads)", async () => {
      const rig = row.make(true);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const oth = row.other?.(rig);
      const withEvent = route(rig);
      rig.voidOf(sub);
      const voided = route(rig);
      const twin = row.make(true);
      row.neighbour(twin);
      row.other?.(twin);
      const twinWire = route(twin);
      for (const w of [withEvent, voided, twinWire]) {
        expect(w.fellBack, "a KNOWN read").toBeUndefined();
        expect(w.lastSeq, "a folded read").toBeGreaterThan(0);
      }
      expect(voided.lastSeq, "the voided ledger is longer than its twin: the equality below is modulo positions").toBeGreaterThan(twinWire.lastSeq!);
      expect(canon(withEvent), "the event HAD an effect (so equality after the undo is not vacuous)").not.toEqual(canon(twinWire));
      expect(canon(voided), "after the undo the answer is the twin's").toEqual(canon(twinWire));
      // the engine's own summary is the oracle for the score cells: the voided ledger's wire summary is the twin's engine summary.
      // The score cells: the engine's own `summary()` of the twin (its person ids are R38's to strip, so only the cells compare).
      const cells = (v: { headline: string; perSide: unknown }) => ({ headline: v.headline, perSide: v.perSide });
      expect(cells(voided.summary as never)).toEqual(cells(JSON.parse(JSON.stringify(twin.summary()))));
      expect(nb.seq).toBeLessThan(sub.seq);
      if (oth !== undefined) expect(oth.seq).toBeGreaterThan(sub.seq);
      drove(row, host, "S1 state: the twin");
    });

    it("S2: after the re-record the answer equals the twin that has the event", async () => {
      const rig = row.make(true);
      row.neighbour(rig);
      const sub1 = row.rec(rig);
      const oth = row.other?.(rig);
      rig.voidOf(sub1);
      const sub2 = row.rec(rig);
      const redone = route(rig);
      const twin = row.make(true);
      row.neighbour(twin);
      row.other?.(twin);
      row.rec(twin);
      expect(redone.fellBack).toBeUndefined();
      expect(canon(redone)).toEqual(canon(route(twin)));
      if (oth !== undefined) expect(sub2.seq).toBeGreaterThan(oth.seq);
      drove(row, host, "S2 state: the re-record");
    });
  });
});

describe("anti-vacuity — every matrix row was driven on both page paths, every generic row ran", () => {
  it("each (host x row x generic test) ran, and no kind is empty", () => {
    const expected = HOSTS.length * ROWS.length * MOMENT_ROW_NAMES.length;
    // The window row is counted separately (group 1 only), so it is not in MOMENT_ROW_NAMES.
    const generic = [...DRIVEN.entries()].filter(([k]) => !k.includes("| W window re-entry")).length;
    expect(ROWS.length, "rows listed").toBeGreaterThan(0);
    expect(generic, "generic rows run (hosts x rows x names)").toBe(expected);
    const kinds = new Set(ROWS.map((r) => `${r.sport}|${r.kind}`));
    for (const k of kinds) {
      const [sport, kind] = k.split("|");
      for (const host of HOSTS) {
        const n = [...DRIVEN.keys()].filter((key) => key.startsWith(`${host} | `) && ROWS.some((r) => r.sport === sport && r.kind === kind && key.includes(`| ${r.matrix} |`))).length;
        expect(n, `${host}: ${k} has rows`).toBeGreaterThan(0);
      }
    }
  });

  it("the window re-entry row ran for EVERY group 1 row on both paths (a missing filler fails, never skips)", () => {
    const group1 = ROWS.filter((r) => r.group === 1);
    expect(group1.length, "group 1 rows").toBeGreaterThan(0);
    for (const r of group1) expect(r.filler, `${r.matrix}: a filler`).toBeDefined();
    const w = [...DRIVEN.keys()].filter((k) => k.includes("| W window re-entry"));
    expect(w.length, "W rows run = hosts x group 1 rows").toBe(HOSTS.length * group1.length);
  });

  // Required kinds are DERIVED from the registry's own declaration (`MOMENT_RULES`), never from the rows: a rule no row (and no
  // `RULES_ELSEWHERE` entry) names fails here, and so does a sport the registry gains that this suite has no row for.
  const GROUP1_SPORTS = ["football", "hockey", "icehockey"];
  const GROUP2_SPORTS = ["tennis", "volleyball", "badminton", "tabletennis"];
  it("every moment rule the registry declares for a group 1/2 sport is driven by a row or named elsewhere", () => {
    let required = 0;
    for (const sport of [...GROUP1_SPORTS, ...GROUP2_SPORTS]) {
      const rules = Object.keys(MOMENT_RULES[sport] ?? {});
      expect(rules.length, `${sport} declares rules`).toBeGreaterThan(0);
      for (const rule of rules) {
        required++;
        const driven = ROWS.some((r) => r.sport === sport && r.rule === rule);
        expect(driven || Object.hasOwn(RULES_ELSEWHERE, `${sport}|${rule}`), `${sport} | ${rule}: no row drives it and RULES_ELSEWHERE does not name it`).toBe(true);
      }
    }
    expect(required, "rules required (anti-vacuity)").toBeGreaterThanOrEqual(21);
    // the other direction: no row or elsewhere-entry names a rule the registry does not declare (a typo or a stale row)
    for (const r of ROWS) expect(Object.hasOwn(MOMENT_RULES[r.sport] ?? {}, r.rule), `${r.matrix}: rule ${r.rule} is in the registry`).toBe(true);
    for (const k of Object.keys(RULES_ELSEWHERE)) {
      const [sport, rule] = k.split("|");
      expect(Object.hasOwn(MOMENT_RULES[sport!] ?? {}, rule!), `${k} is in the registry`).toBe(true);
    }
    // a sport with rules that this suite does not list (cricket's are its own task's; group 3's - boardgame, carrom, generic, which
    // gained rules in group 3 H5 - are named here BY NAME and held by their own sibling, `overlay-stage-undo-group3.test.tsx`, whose
    // registry guard is the same shape over `GROUP3_SPORTS`)
    const GROUP3_SPORTS = ["boardgame", "carrom", "generic"];
    const withRules = Object.entries(MOMENT_RULES)
      .filter(([sport, r]) => sport !== "cricket" && !GROUP3_SPORTS.includes(sport) && Object.keys(r).length > 0)
      .map(([sport]) => sport)
      .sort();
    expect(withRules, "the registry's rule-bearing sports are exactly the group 1/2 lists").toEqual([...GROUP1_SPORTS, ...GROUP2_SPORTS].sort());
    for (const sport of GROUP3_SPORTS) expect(Object.keys(MOMENT_RULES[sport] ?? {}).length, `${sport} (group 3) bears rules, held by the group 3 suite`).toBeGreaterThan(0);
  });

  it("every OWED entry names its reason and owner, and each 'unreachable' one is proven by a test that exists", () => {
    expect(OWED.length, "owed entries").toBeGreaterThan(0);
    const here = dirname(fileURLToPath(import.meta.url));
    const sources = ["group12-undo.test.tsx", "group12-undo-state.test.tsx", "group12-undo-correct.test.tsx"].map((f) => readFileSync(join(here, f), "utf8"));
    const ids = new Set<string>();
    for (const o of OWED) {
      expect(ids.has(o.id), `${o.id}: unique`).toBe(false);
      ids.add(o.id);
      expect(o.why.length, `${o.id}: a reason`).toBeGreaterThan(20);
      expect(["G5c", "G5c follow-up", "G8 (c)", "unreachable"], `${o.id}: a known owner`).toContain(o.owner);
      if (o.owner === "unreachable") {
        expect(o.check, `${o.id}: an unreachable entry names its proof`).toBeDefined();
        expect(sources.some((src) => src.includes(`"${o.check}`) || src.includes(`${o.check}"`) || src.includes(o.check!)), `${o.id}: the test "${o.check}" exists`).toBe(true);
      }
    }
  });
});
