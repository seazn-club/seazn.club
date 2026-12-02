// Per-sport overlay groups 1-2 G3u Step 1b (R55, R56, R58) — a Correct of every group 1/2 slab, through the real chain.
//
// A Correct is the atomic pair the console writes (`scoring.ts`, R55): the void of the replaced event, then its replacement
// carrying `replaces_event_id` (`rig.voidOf` + `rig.add(..., { replaces })`, as `recent-group1.test.ts` does). The loader's own
// `correctionRootOf` maps the replacement to its root, so the window carries ONE event under the ROOT's seq (R56), and the
// page's moment id (`${rootSeq}:${slot}`) never moves with the event's KIND (R58). What each row proves on both page paths:
//   - corrected ON AIR: ONE hold (the id's log reads in, hold, out — never in, hold, out, in), the face updates before it ends;
//   - corrected AFTER it finished: it never re-airs, and the replacement's own seq never airs either (the zero-airings count);
//   - corrected while QUEUED: it airs once, with the corrected face;
//   - a Correct after which the event raises NO moment there (a game-winning point handed to the other side; an ACE made plain):
//     on air it leaves, finished nothing airs, queued it is dropped.
// NOT here (DB-gated, named in the task report): the never-both-events reads between the two server writes (one transaction),
// the corrected break's one `sponsor_assignments` row, and R60 (G5c's).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import type { LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { frameOf } from "./_design-tree";
import { FOLD_MS, HOSTS, QUIET_MS, TOLERANCE_MS, idsAt, momentsAt, mountPage, neverAnswering, route, type Host, type LiveBag, type Page } from "./undo-path";
import { rows, type Row } from "./undo-rows";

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
const onHold = (page: Page, id: string): boolean => page.onAir()?.id === id && page.onAir()?.phase === "hold";

/** What the page draws for the item on air: the moment's kind, headline and line, as the core handed its design. */
function faceOf(page: Page): { kind: string; headline: string; line: string } | null {
  const onAir = frameOf(page.tree())?.onAir ?? null;
  if (onAir === null || onAir.kind === "sponsor" || !("moment" in onAir)) return null;
  const m = onAir.moment;
  return { kind: m.kind, headline: m.headline, line: m.line ?? "" };
}

/** One correction: the replacement's type and payload from the replaced event's own, and what the rules then say. */
interface Correction {
  /** `sport|kind` of the `Row` it corrects. */
  row: string;
  name: string;
  /** "face": same moment, same kind, a different face. "kind": the KIND changes (R58). "gone": no moment is raised any more. */
  effect: "face" | "kind" | "gone";
  replace(old: FoldEnvelope, rig: LedgerRig): { type: string; payload: Record<string, unknown> };
  /** A string the corrected face's line must carry (a corrected person), when the face is the person. */
  needle?: string;
}
const payloadOf = (e: FoldEnvelope): Record<string, unknown> => ({ ...(e.payload as Record<string, unknown>) });
const swap = (patch: Record<string, unknown>) => (old: FoldEnvelope) => ({ type: old.type as string, payload: { ...payloadOf(old), ...patch } });

const CORRECTIONS: Correction[] = [
  { row: "football|goal", name: "scorer corrected", effect: "face", needle: "A-p5", replace: swap({ scorer: "A-p5" }) },
  { row: "football|goal", name: "goal → own goal (R58)", effect: "kind", replace: swap({ ownGoal: true }) },
  { row: "football|card", name: "person corrected", effect: "face", needle: "H-p7", replace: swap({ person: "H-p7" }) },
  { row: "football|card", name: "yellow → red (R58)", effect: "kind", replace: swap({ color: "red" }) },
  { row: "football|second_yellow", name: "second yellow → red (R58)", effect: "kind", replace: swap({ color: "red" }) },
  { row: "football|penalty", name: "outcome saved → missed", effect: "face", replace: swap({ outcome: "missed" }) },
  { row: "football|shootout.kick", name: "scored → no goal", effect: "face", replace: swap({ scored: false }) },
  { row: "hockey|goal", name: "scorer corrected", effect: "face", needle: "A-p5", replace: swap({ person: "A-p5" }) },
  { row: "hockey|goal", name: "field goal → own goal (R58)", effect: "kind", replace: swap({ kind: "og" }) },
  { row: "hockey|suspension.start", name: "green → yellow (R58)", effect: "kind", replace: swap({ class: "yellow" }) },
  { row: "hockey|set_piece", name: "outcome scored → saved", effect: "face", replace: swap({ outcome: "saved" }) },
  { row: "hockey|set_piece", name: "penalty corner → stroke (R58)", effect: "kind", replace: swap({ kind: "stroke" }) },
  { row: "hockey|shootout.attempt", name: "scored → missed", effect: "face", replace: swap({ scored: false }) },
  { row: "icehockey|goal", name: "scorer corrected", effect: "face", needle: "A-p5", replace: swap({ person: "A-p5" }) },
  { row: "icehockey|suspension.start", name: "minor → major (R58)", effect: "kind", replace: swap({ class: "major" }) },
  { row: "icehockey|set_piece", name: "outcome saved → scored", effect: "face", replace: swap({ outcome: "scored" }) },
  { row: "icehockey|shootout.attempt", name: "scored → missed", effect: "face", replace: swap({ scored: false }) },
  ...(["tennis", "volleyball", "badminton", "tabletennis"] as const).map(
    (sport): Correction => ({
      row: `${sport}|setWon`,
      name: "the set-winning point handed to the other side: no game won (leaves)",
      effect: "gone",
      replace: (old, rig) => ({ type: old.type as string, payload: sport === "tennis" ? { by: rig.away } : { wonBy: rig.away } }),
    }),
  ),
  { row: "tennis|ace", name: "ACE corrected to a plain point: no moment there (P31)", effect: "gone", replace: (old, rig) => ({ type: old.type as string, payload: { by: rig.home } }) },
];

/** The atomic Correct, as the console writes it. */
function correct(rig: LedgerRig, old: FoldEnvelope, c: Correction): FoldEnvelope {
  const { type, payload } = c.replace(old, rig);
  rig.voidOf(old);
  return rig.add(type, payload, { replaces: old.id });
}

const ROWS = new Map(rows().map((r) => [`${r.sport}|${r.kind}`, r]));
const DRIVEN = new Map<string, number>();
const key = (host: Host, c: Correction, timing: string) => `${host} | ${c.row} | ${c.name} | ${timing}`;
const beats = (row: Row, w: OverlayLiveData, seq: number): number => momentsAt(row.sport, w, seq).length;

describe.each(HOSTS)("R40 G3u Correct (R55/R56/R58) — host=%s", (host) => {
  describe.each(CORRECTIONS)("$row — $name", (c) => {
    const row = ROWS.get(c.row)!;

    it("on air", async () => {
      const rig = row.make();
      const page = await mount(rig, host);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const ids = idsAt(row.sport, wireA, sub.seq);
      expect(ids.length, "premise: the subject raises a moment").toBeGreaterThan(0);
      const id = ids[0]!;
      await page.read(wireA);
      await page.until("the subject is on hold", () => onHold(page, id));
      const before = faceOf(page);
      expect(before, "premise: a slab is drawn").not.toBeNull();
      const repl = correct(rig, sub, c);
      const wireB = route(rig);
      expect(wireB.recent!.find((e) => e.seq === repl.seq)!.rootSeq, "the loader maps the replacement to its ROOT (R56)").toBe(sub.seq);
      await page.read(wireB);
      if (c.effect === "gone") {
        expect(momentsAt(row.sport, wireB, sub.seq), "premise: the corrected event raises no moment").toHaveLength(0);
        await page.watch(FOLD_MS + TOLERANCE_MS);
        expect(page.onAir()?.id, "no face to swap to: it leaves").not.toBe(id);
        expect(page.holds(id)).toBe(1);
      } else {
        expect(idsAt(row.sport, wireB, sub.seq), "the id survives the correction (R56/R58: never keyed by kind)").toEqual(ids);
        await page.watch(2 * 100);
        expect(onHold(page, id), "still on air, still holding: no out then in").toBe(true);
        const after = faceOf(page);
        expect(after, "the face is drawn").not.toBeNull();
        expect(`${after!.headline}|${after!.line}`, "the face was refreshed").not.toBe(`${before!.headline}|${before!.line}`);
        if (c.needle !== undefined) expect(after!.line, "the corrected person is on the slab").toContain(c.needle);
        if (c.effect === "kind") expect(after!.kind, "the corrected KIND, in the SAME hold").toBe(momentsAt(row.sport, wireB, sub.seq)[0]!.kind);
        expect(page.log.filter((e) => e.id === id).map((e) => e.phase), "one in, one hold so far: the id was never re-entered").toEqual(["in", "hold"]);
        await page.idle();
        expect(page.holds(id), "ONE hold by id").toBe(1);
        expect(page.log.filter((e) => e.id === id).map((e) => e.phase), "in, hold, out: one airing").toEqual(["in", "hold", "out"]);
      }
      expect(page.holdsOfSeq(repl.seq), "the replacement's own seq never airs").toBe(0);
      DRIVEN.set(key(host, c, "on air"), 1);
    });

    it("after it finished", async () => {
      const rig = row.make();
      const page = await mount(rig, host);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const n = beats(row, wireA, sub.seq);
      expect(n, "premise: the subject raises a moment").toBeGreaterThan(0);
      await page.read(wireA);
      await page.idle();
      expect(page.holdsOfSeq(sub.seq), "premise: it aired").toBe(n);
      const total = page.heldIds().length;
      const repl = correct(rig, sub, c);
      const wireB = route(rig);
      await page.read(wireB);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(sub.seq), "a finished moment stays finished (rule 1)").toBe(n);
      expect(page.holdsOfSeq(repl.seq), "the replacement's own seq airs nothing").toBe(0);
      expect(page.heldIds().length, "the hold count over EVERY id is unchanged: zero new airings").toBe(total);
      DRIVEN.set(key(host, c, "after"), 1);
    });

    it("while queued", async () => {
      const rig = row.make(true);
      const page = await mount(rig, host);
      const nb = row.neighbour(rig);
      const sub = row.rec(rig);
      const wireA = route(rig);
      const nbId = idsAt(row.sport, wireA, nb.seq)[0]!;
      await page.read(wireA);
      await page.until("the neighbour is on hold", () => onHold(page, nbId));
      const repl = correct(rig, sub, c);
      const wireB = route(rig);
      await page.read(wireB);
      if (c.effect === "gone") {
        await page.idle();
        expect(page.holdsOfSeq(sub.seq), "a correction that raises no moment drops the queued one").toBe(0);
      } else {
        const ids = idsAt(row.sport, wireB, sub.seq);
        await page.until("the corrected subject is on hold", () => onHold(page, ids[0]!));
        const face = faceOf(page)!;
        if (c.needle !== undefined) expect(face.line, "it airs with the corrected face").toContain(c.needle);
        if (c.effect === "kind") expect(face.kind).toBe(momentsAt(row.sport, wireB, sub.seq)[0]!.kind);
        await page.idle();
        expect(page.holdsOfSeq(sub.seq), "it airs once, as the corrected moment").toBe(ids.length);
      }
      expect(page.holdsOfSeq(repl.seq), "the replacement's own seq never airs").toBe(0);
      expect(seqOfId(nbId)).toBe(nb.seq);
      DRIVEN.set(key(host, c, "queued"), 1);
    });
  });
});

describe("anti-vacuity — every correction ran at all three timings on both page paths", () => {
  it("counts", () => {
    expect(CORRECTIONS.length, "corrections listed").toBeGreaterThan(0);
    for (const c of CORRECTIONS) expect(ROWS.has(c.row), `${c.row} names a row`).toBe(true);
    let n = 0;
    for (const host of HOSTS) for (const c of CORRECTIONS) for (const t of ["on air", "after", "queued"]) {
      expect(DRIVEN.get(key(host, c, t)), key(host, c, t)).toBe(1);
      n++;
    }
    expect(n).toBe(HOSTS.length * CORRECTIONS.length * 3);
    // every kind of effect is represented
    for (const e of ["face", "kind", "gone"] as const) expect(CORRECTIONS.some((c) => c.effect === e), e).toBe(true);
  });
});
