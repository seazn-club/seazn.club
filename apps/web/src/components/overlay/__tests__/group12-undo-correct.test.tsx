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
// the corrected break's one `sponsor_assignments` row; R60 (a Correct that OPENS a break) is `group12-undo-cards.test.tsx` (the card) and
// `server/overlay/__tests__/undo-sponsor-assignments-r60.test.ts` (the assignment), G5c.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import { newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { frameOf } from "./_design-tree";
import { FOLD_MS, HOSTS, QUIET_MS, TOLERANCE_MS, idsAt, momentsAt, mountPage, neverAnswering, route, type Host, type LiveBag, type Page } from "./undo-path";
import { SET_SPORTS, at, homePoint, rows, setWinPoints, type Row } from "./undo-rows";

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
  /** The event the Correct replaces, when it is NOT the subject (default: the subject). A set slab's face moves when an EARLIER
   *  point of the set changes; the moment stays the subject's, the corrected event is the target's. */
  target?(rig: LedgerRig, sub: FoldEnvelope): FoldEnvelope;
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
  // G3u review I-3: the Step 1b rows the first cut left out.
  { row: "tennis|ace", name: "the scorer named on the ACE (face)", effect: "face", needle: "H-p5", replace: swap({ scorer: "H-p5" }) },
  { row: "football|goal.penalty", name: "penalty goal → open-play goal (R58, the goal keeps its id)", effect: "face", needle: "A-p4", replace: (old) => ({ type: old.type as string, payload: Object.fromEntries(Object.entries(payloadOf(old)).filter(([k]) => k !== "penalty")) }) },
  { row: "tennis|pointState.match", name: "MATCH POINT → BREAK POINT (R58, a point-state slab, the point's winner)", effect: "kind", replace: (old, rig) => ({ type: old.type as string, payload: { by: rig.away } }) },
  ...(["volleyball", "badminton", "tabletennis"] as const).map(
    (sport): Correction => ({
      row: `${sport}|setWon.face`,
      name: "an EARLIER point of the set corrected: the same SET slab, a new score line (same id)",
      effect: "face",
      target: (rig) => rig.events.find((e) => e.type === SET_BY_KEY[sport].type && (e.payload as { wonBy?: string }).wonBy === rig.away)!,
      replace: (old, rig) => ({ type: old.type as string, payload: { wonBy: rig.home } }),
    }),
  ),
];

/** The atomic Correct, as the console writes it. */
function correct(rig: LedgerRig, sub: FoldEnvelope, c: Correction): { old: FoldEnvelope; repl: FoldEnvelope } {
  const old = c.target?.(rig, sub) ?? sub;
  const { type, payload } = c.replace(old, rig);
  rig.voidOf(old);
  return { old, repl: rig.add(type, payload, { replaces: old.id }) };
}

const SET_BY_KEY = Object.fromEntries(SET_SPORTS.map((s) => [s.key, s])) as Record<(typeof SET_SPORTS)[number]["key"], (typeof SET_SPORTS)[number]>;
const setStarted = (key: (typeof SET_SPORTS)[number]["key"]): LedgerRig => {
  const rig = newLedger(key, { variant: SET_BY_KEY[key].variant });
  rig.add("core.start", {});
  return rig;
};

// Custom rows: the same shape as `rows()`, with the ledger a correction needs.
const base = new Map(rows().map((r) => [`${r.sport}|${r.kind}`, r]));
/** A football goal recorded AS a penalty (`football.goal.penalty: true`), so a Correct can make it an open-play goal. */
const penaltyGoal: Row = {
  ...base.get("football|goal")!,
  kind: "goal.penalty",
  rec: (rig) => rig.add("football.goal", { by: rig.away, scorer: "A-p4", penalty: true, at: at(rig, "H1") }),
};
/** Tennis, set 2, the home side one game from the match (5-3) and the game at 30-30 with the server's last point to come: that
 *  point to home is MATCH POINT, to away is BREAK POINT (searched over the engine's own wire: `probe` in the report). The neighbour is an
 *  ACE at 30-30 (a moment ahead of the subject); with no `lead` the neighbour is a plain home point. */
const tennisMatchPoint: Row = (() => {
  const t = SET_BY_KEY.tennis;
  const build = (lead: boolean): LedgerRig => {
    const rig = setStarted("tennis");
    for (let i = 0; i < setWinPoints(t); i++) homePoint(t)(rig); // set 1, 6-0 to home
    for (const g of "HHHHHAAA") for (let i = 0; i < 4; i++) rig.add("tennis.point", { by: g === "H" ? rig.home : rig.away }); // set 2, 5-3
    rig.add("tennis.point", { by: rig.away });
    rig.add("tennis.point", { by: rig.home });
    rig.add("tennis.point", { by: rig.away }); // 15-30
    if (!lead) homePoint(t)(rig); // 30-30 (the neighbour, plain)
    return rig;
  };
  return {
    group: 2,
    matrix: "Group 2 tennis | point state: MATCH POINT (derived.pointState)",
    sport: "tennis",
    kind: "pointState.match",
    rule: "derived.pointState",
    make: (lead) => build(lead === true),
    neighbour: (rig) => rig.add("tennis.point", { by: rig.home, meta: { kind: "ace" } }),
    rec: homePoint(t),
  };
})();
/** Volleyball / badminton / table tennis: ONE early away point, then the home side wins the set: the set slab's line carries the away
 *  point. The neighbour is the set point (a point-state slab ahead of the subject), the subject the point that wins the set. */
const setFaceRow = (key: "volleyball" | "badminton" | "tabletennis"): Row => {
  const s = SET_BY_KEY[key];
  const n = setWinPoints(s);
  return {
    group: 2,
    matrix: `Group 2 ${key} | point that wins a set, one early away point (derived.setWon)`,
    sport: key,
    kind: "setWon.face",
    rule: "derived.setWon",
    make: (lead) => {
      const rig = setStarted(key);
      rig.add(s.type, { wonBy: rig.away });
      for (let i = 0; i < n - (lead === true ? 2 : 1); i++) homePoint(s)(rig);
      return rig;
    },
    neighbour: homePoint(s),
    rec: homePoint(s),
  };
};

const ROWS = new Map<string, Row>([
  ...base,
  [`football|goal.penalty`, penaltyGoal],
  [`tennis|pointState.match`, tennisMatchPoint],
  ...(["volleyball", "badminton", "tabletennis"] as const).map((k): [string, Row] => [`${k}|setWon.face`, setFaceRow(k)]),
]);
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
      const { old, repl } = correct(rig, sub, c);
      const wireB = route(rig);
      expect(wireB.recent!.find((e) => e.seq === repl.seq)!.rootSeq, "the loader maps the replacement to its ROOT (R56)").toBe(old.seq);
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
      const { repl } = correct(rig, sub, c);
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
      const { repl } = correct(rig, sub, c);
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

describe("tennis set line: a Correct of an earlier point cannot change the line and keep the closing event (named unreachable)", () => {
  const setLine = (w: OverlayLiveData, closingSeq: number): string | undefined => {
    const e = w.recent!.find((x) => (x.rootSeq ?? x.seq) === closingSeq && x.derived?.setWon !== undefined);
    return e === undefined ? undefined : `${e.derived!.setWon!.home}-${e.derived!.setWon!.away}`;
  };
  /** Every correction of an AWAY point to a HOME point (appended at the tip): what the set slab's closing event then says. */
  function sweep(key: "tennis" | "volleyball", early: number): { checked: number; changedKeepingId: number; goneOrMoved: number } {
    const s = SET_BY_KEY[key];
    const build = (): LedgerRig => {
      const rig = setStarted(key);
      for (let i = 0; i < early; i++) rig.add(s.type, key === "tennis" ? { by: rig.away } : { wonBy: rig.away });
      for (let i = 0; i < setWinPoints(s); i++) homePoint(s)(rig);
      return rig;
    };
    const probe = build();
    const closing = probe.events.at(-1)!.seq;
    const lineBefore = setLine(route(probe), closing);
    expect(lineBefore, `${key}: premise: the last point closes a set`).toBeDefined();
    const aways = probe.events.filter((e) => e.type === s.type && ((e.payload as { by?: string; wonBy?: string }).by === probe.away || (e.payload as { wonBy?: string }).wonBy === probe.away));
    expect(aways.length, `${key}: premise: ${early} away points stand`).toBe(early);
    let changedKeepingId = 0;
    let goneOrMoved = 0;
    for (const target of aways) {
      const rig = build();
      const old = rig.events.find((e) => e.seq === target.seq)!;
      rig.voidOf(old);
      rig.add(s.type, key === "tennis" ? { by: rig.home } : { wonBy: rig.home }, { replaces: old.id });
      const after = setLine(route(rig), closing);
      if (after === undefined) goneOrMoved++;
      else if (after !== lineBefore) changedKeepingId++;
    }
    return { checked: aways.length, changedKeepingId, goneOrMoved };
  }
  it("tennis: no single corrected point keeps the closing seq with a different set line, while volleyball's control does", () => {
    // tennis: the set was 6-1 (the away side won game 1, four points); correcting any of its points re-derives every later game
    const t = sweep("tennis", 4);
    expect(t.checked, "anti-vacuity: corrections tried").toBe(4);
    expect(t.changedKeepingId, "tennis: no correction changes the line and keeps the closing event").toBe(0);
    // the control: the SAME probe finds the case where the sport allows it (a rally sport: points are independent), so the zero above is a finding
    const v = sweep("volleyball", 1);
    expect(v.checked).toBe(1);
    expect(v.changedKeepingId, "volleyball: the same Correct DOES keep the id and change the line").toBe(1);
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
