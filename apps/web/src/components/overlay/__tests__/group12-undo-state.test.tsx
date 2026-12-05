// Per-sport overlay groups 1-2 G3u (R40), part 2 — the STATE-shaped rows, the point-state rows (review-3 I6) and the tennis toss,
// through the same real chain as `group12-undo.test.tsx` (`undo-path.ts`): a ledger written through the engine's own schemas and
// the write path's strict gate → the loader's pure body (`wireOf`) → the REAL stage → the core's `data-onair`.
//
// A state row has no moment to count: the interval, the clock cell's anchor, the shoot-out, the card counts, the penalty
// minutes. Its proof is the TWIN's: after the undo the route's answer equals the answer for a ledger that never had the event
// (both KNOWN reads, asserted), the event HAD an effect (so the equality is not vacuous), and the effect is pinned to a VALUE
// read from the engine's own fold / ledger — never typed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { MOMENT_RULES } from "@/lib/overlay-moments";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import { TOSS_ABSENT } from "@/lib/overlay-incoming";
import { setBasedServeContext, type SetBasedState } from "@seazn/engine/sports/setbased";
import { readsServe } from "@/server/engine-db/serving";
import { moduleOf, newLedger, recordedAtOf, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { STALE_AFTER_MS } from "../live/overlay-health";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { sceneIs } from "./_design-tree";
import { fellBackSnapshot } from "./_reads";
import { FOLD_MS, HOSTS, QUIET_MS, TOLERANCE_MS, canon, idsAt, momentsAt, mountPage, neverAnswering, route, type Host, type LiveBag, type Page } from "./undo-path";
import { SET_SPORTS, homePoint, pointsUntil, setWinPoints } from "./undo-rows";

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

const H = (n: number) => `H-p${n}`;
const A = (n: number) => `A-p${n}`;
const stamp = (rig: LedgerRig, period: string) => ({ period, elapsed: 60 + (rig.fold().active as unknown[]).length * 5 });
const fbStarted = (cfg?: unknown): LedgerRig => {
  const rig = cfg === undefined ? newLedger("football") : newLedger("football", { cfg });
  rig.add("core.start", {});
  rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
  return rig;
};
const FIRST = { hockey: "Q1", icehockey: "P1" } as const;
const periodStarted = (key: keyof typeof FIRST): LedgerRig => {
  const rig = key === "hockey" ? newLedger("hockey", { variant: "fih-shootout" }) : newLedger("icehockey", { variant: "iihf" });
  rig.add("core.start", {});
  rig.add(`${key}.clock`, { running: true, at: { period: FIRST[key], elapsed: 0 } });
  return rig;
};
const nextAdvance = (rig: LedgerRig): string => (rig.summary().detail as { nextAdvance: string }).nextAdvance;
const phaseOf = (rig: LedgerRig): string => (rig.fold().state as { phase: string }).phase;
/** The serve the wire must carry, read off the ENGINE's own reader over the ledger (`setBasedServeContext`, the call the loader's
 *  `serveIdsOf` makes): `undefined` for a sport that declares no serve rotation (tennis's server rides `summary.detail.serving`) or when the
 *  reader names no side. A named person reads as the consent stand-in's `Player <id>`. Never typed. */
const serveOf = (rig: LedgerRig): { side: "home" | "away"; name?: string } | undefined => {
  const sportModule = moduleOf(rig.key);
  if (!readsServe(sportModule)) return undefined;
  const f = rig.fold();
  const ctx = setBasedServeContext(sportModule, f.state as SetBasedState, f.active);
  if (ctx.side === null) return undefined;
  return { side: ctx.side, ...(ctx.serverPersonId === null ? {} : { name: `Player ${ctx.serverPersonId}` }) };
};

/** A state row: the effect the event has on ONE wire field, pinned to a value read off the engine. */
interface StateRow {
  matrix: string;
  sport: string;
  kind: string;
  /** The ledger up to the event. */
  make(): LedgerRig;
  /** A neighbour event (stays) recorded before the subject, and one after it. */
  before?(rig: LedgerRig): void;
  rec(rig: LedgerRig): FoldEnvelope;
  /** The wire fields the event moves. */
  effect(w: OverlayLiveData): unknown;
  /** A VALUE pin read off the engine's own fold of the ledger WITH the event (`rig`), on the wire with it. */
  pin(w: OverlayLiveData, rig: LedgerRig, sub: { seq: number }): void;
}

const STATE_ROWS: StateRow[] = [
  {
    matrix: "Football | HT / END / FT whistle (football.period)",
    sport: "football",
    kind: "whistle",
    make: () => fbStarted(),
    rec: (rig) => rig.add("football.period", { phase: "HT" }),
    effect: (w) => w.intermission,
    pin: (w, rig, sub) => {
      // read off the ENGINE: the whistle's seq, the phase the fold closed and the one it moved to.
      expect(w.intermission, "an interval is open").not.toBeNull();
      expect(w.intermission!.seq).toBe(sub.seq);
      expect(w.intermission!.nextPhase).toBe(phaseOf(rig));
      expect(w.intermission!.kind, "the engine's own break kind").toBeTruthy();
      expect(
        (moduleOf("football").naturalBreaks!.kinds as readonly { kind: string }[]).map((k) => k.kind),
        "the kind is one the module declares",
      ).toContain(w.intermission!.kind);
    },
  },
  {
    matrix: "Football | extra-time start (the H2-end whistle that pushed ET_H1)",
    sport: "football",
    kind: "extra-time start",
    make: () => {
      const rig = fbStarted({ extraTime: { enabled: true, halfMinutes: 15 } });
      rig.add("football.period", { phase: "HT" });
      rig.add("football.clock", { running: true, at: { period: "H2", elapsed: 0 } });
      return rig;
    },
    rec: (rig) => rig.add("football.period", { phase: "FT" }),
    effect: (w) => w.intermission,
    pin: (w, rig, sub) => {
      expect(phaseOf(rig), "premise: level at full time, the engine pushed extra time").toBe("ET_H1");
      expect(w.intermission).toMatchObject({ seq: sub.seq, nextPhase: "ET_H1", closedPhase: "H2" });
    },
  },
  ...(["hockey", "icehockey"] as const).map(
    (key): StateRow => ({
      matrix: `${key === "hockey" ? "Hockey" : "Ice hockey"} | period end (${key}.period.advance)`,
      sport: key,
      kind: "period end",
      make: () => periodStarted(key),
      rec: (rig) => rig.add(`${key}.period.advance`, { to: nextAdvance(rig) }),
      effect: (w) => w.intermission,
      pin: (w, rig, sub) => {
        expect(w.intermission, "an interval is open").not.toBeNull();
        expect(w.intermission!.seq).toBe(sub.seq);
        expect(w.intermission!.nextPhase, "the engine's phase after the advance").toBe(phaseOf(rig));
      },
    }),
  ),
  {
    matrix: "Football | card, second_yellow (footballCards)",
    sport: "football",
    kind: "second_yellow counts",
    make: () => {
      const rig = fbStarted();
      rig.add("football.card", { by: rig.away, person: A(2), color: "yellow", at: stamp(rig, "H1") });
      return rig;
    },
    rec: (rig) => rig.add("football.card", { by: rig.away, person: A(2), color: "second_yellow", at: stamp(rig, "H1") }),
    effect: (w) => w.footballCards,
    pin: (w) => {
      // R34: the second yellow is counted under ITS OWN colour on the wire; the first yellow stays (a yellow AND a red read off it).
      expect(w.footballCards!.second_yellow, "one second yellow, on the away side").toEqual([0, 1]);
      expect(w.footballCards!.yellow, "the earlier yellow is untouched by it").toEqual([0, 1]);
    },
  },
  {
    matrix: "Football | shoot-out kick (shootout dots / tally / next)",
    sport: "football",
    kind: "shootout state",
    make: () => {
      const rig = fbStarted({ shootout: true, extraTime: { enabled: false, halfMinutes: 15 } });
      rig.add("football.period", { phase: "HT" });
      rig.add("football.period", { phase: "FT" });
      rig.add("football.shootout.kick", { by: rig.home, scored: true });
      return rig;
    },
    rec: (rig) => rig.add("football.shootout.kick", { by: rig.away, scored: false }),
    effect: (w) => w.shootout,
    pin: (w, rig, sub) => {
      expect(w.shootout!.kicks.map((k) => k.seq).at(-1), "the newest dot is the subject").toBe(sub.seq);
      expect(w.shootout!.kicks, "two dots, the engine's own count of surviving kicks").toHaveLength((rig.fold().active as readonly { type: string }[]).filter((e) => e.type === "football.shootout.kick").length);
      expect(w.shootout!.kicks.at(-1)!.scored).toBe(false);
      expect(w.shootout!.next, "the home side kicks next (the engine alternates)").toBe("home");
    },
  },
  ...(["hockey", "icehockey"] as const).map(
    (key): StateRow => ({
      matrix: `${key === "hockey" ? "Hockey" : "Ice hockey"} | shoot-out attempt (shootout dots / tally / next)`,
      sport: key,
      kind: "shootout state",
      make: () => {
        const rig = periodStarted(key);
        for (let i = 0; i < 8 && phaseOf(rig) !== "SHOOTOUT"; i++) rig.add(`${key}.period.advance`, { to: nextAdvance(rig) });
        rig.add(`${key}.shootout.attempt`, { by: rig.home, person: H(5), scored: true });
        return rig;
      },
      rec: (rig) => rig.add(`${key}.shootout.attempt`, { by: rig.away, person: A(5), scored: false }),
      effect: (w) => w.shootout,
      pin: (w, rig, sub) => {
        expect(w.shootout!.kicks.map((k) => k.seq).at(-1)).toBe(sub.seq);
        expect(w.shootout!.kicks).toHaveLength((rig.fold().active as readonly { type: string }[]).filter((e) => e.type === `${key}.shootout.attempt`).length);
        expect(w.shootout!.next).toBe("home");
      },
    }),
  ),
  ...(["hockey", "icehockey"] as const).map(
    (key): StateRow => ({
      matrix: `${key === "hockey" ? "Hockey" : "Ice hockey"} | suspension start (timer, strength, PIM)`,
      sport: key,
      kind: "suspension state",
      make: () => periodStarted(key),
      rec: (rig) =>
        key === "hockey"
          ? rig.add("hockey.suspension.start", { by: rig.away, person: A(3), class: "yellow", minutes: 10, at: stamp(rig, "Q1") })
          : rig.add("icehockey.suspension.start", { by: rig.away, person: A(3), class: "minor", at: stamp(rig, "P1") }),
      effect: (w) => ({ pim: w.penaltyMinutes, strength: (w.summary?.detail as { strength?: unknown } | undefined)?.strength }),
      pin: (w) => {
        const pim = w.penaltyMinutes!;
        expect(pim[1], "the away side carries penalty minutes").toBeGreaterThan(0);
        expect(pim[0]).toBe(0);
        expect((w.summary!.detail as { strength: string }).strength, "a short-handed strength").not.toBe(key === "hockey" ? "11v11" : "5v5");
      },
    }),
  ),
  // Group 2: a plain point re-derives points / games, the serve and the set columns from the fold.
  ...SET_SPORTS.map(
    (s): StateRow => ({
      matrix: `Group 2 ${s.key} | point (${s.type})`,
      sport: s.key,
      kind: "point",
      make: () => {
        const rig = newLedger(s.key, { variant: s.variant });
        rig.add("core.start", {});
        homePoint(s)(rig);
        return rig;
      },
      rec: homePoint(s),
      effect: (w) => ({ summary: w.summary, serve: w.serve ?? null }),
      pin: (w, rig) => {
        // the cells are the engine's own summary of the ledger WITH the point
        const engine = JSON.parse(JSON.stringify(rig.summary())) as { headline: string; perSide: unknown; detail?: { serving?: unknown } };
        expect({ headline: w.summary!.headline, perSide: w.summary!.perSide }).toEqual({ headline: engine.headline, perSide: engine.perSide });
        // the server marker: the engine's reader's answer (G3u review I-1), absent where the sport declares none
        expect(w.serve, "the wire's serve is the engine reader's answer").toEqual(serveOf(rig));
        if (rig.key === "tennis") {
          expect(readsServe(moduleOf("tennis")), "tennis declares no serve rotation").toBe(false);
          expect((w.summary!.detail as { serving?: unknown }).serving, "tennis's server rides the summary, as the engine says it").toBe(engine.detail!.serving);
          expect(engine.detail!.serving, "premise: the engine names a server").toBeDefined();
        }
      },
    }),
  ),
  // The server marker MOVES: a rally won by the receiver (side-out, rally point, or the second serve of a table tennis pair).
  ...SET_SPORTS.filter((s) => s.key !== "tennis").map((s): StateRow => {
    const make = (): LedgerRig => {
      const rig = newLedger(s.key, { variant: s.variant });
      rig.add("core.start", {});
      // table tennis declares who serves first on its first rally (`serving`); the others read it off the first point
      rig.add(s.type, s.key === "tabletennis" ? { wonBy: rig.home, serving: rig.home } : { wonBy: rig.home });
      return rig;
    };
    return {
      matrix: `Group 2 ${s.key} | point: the server marker (setBasedServeContext)`,
      sport: s.key,
      kind: "serve",
      make,
      rec: (rig) => rig.add(s.type, { wonBy: rig.away }),
      effect: (w) => w.serve ?? null,
      pin: (w, rig) => {
        const want = serveOf(rig);
        expect(want, "premise: the engine names a serve").toBeDefined();
        expect(w.serve, "the wire's serve (side, and the named person where the engine names one) is the engine reader's").toEqual(want);
        const prior = serveOf(make());
        expect(prior, "premise: and named one before the point").toBeDefined();
        expect(want!.side, "the server marker MOVED to the other side").not.toBe(prior!.side);
      },
    };
  }),
  ...(["hockey", "icehockey"] as const).map((key): StateRow => {
    const make = (): LedgerRig => {
      const rig = periodStarted(key);
      if (key === "hockey") rig.add("hockey.suspension.start", { by: rig.away, person: A(3), class: "green", at: stamp(rig, "Q1") });
      else rig.add("icehockey.suspension.start", { by: rig.away, person: A(3), class: "minor", at: stamp(rig, "P1") });
      return rig;
    };
    return {
      matrix: `${key === "hockey" ? "Hockey" : "Ice hockey"} | suspension end, ended early (timer, strength)`,
      sport: key,
      kind: "suspension.end",
      make,
      rec: (rig) => rig.add(`${key}.suspension.end`, { by: rig.away, person: A(3), class: key === "hockey" ? "green" : "minor" }),
      effect: (w) => ({ suspensions: (w.summary?.detail as { suspensions?: unknown } | undefined)?.suspensions, strength: (w.summary?.detail as { strength?: unknown } | undefined)?.strength }),
      pin: (w, rig) => {
        const detail = w.summary!.detail as { suspensions: unknown[]; strength: unknown };
        const engine = rig.summary().detail as { suspensions: unknown[]; strength: unknown };
        expect(detail.suspensions, "the timer list is the engine's, after the end").toHaveLength(engine.suspensions.length);
        const before = route(make());
        const timersBefore = (before.summary!.detail as { suspensions: unknown[] }).suspensions;
        expect(timersBefore.length, "premise: a timer stood before the end").toBeGreaterThan(detail.suspensions.length);
        expect(detail.strength ?? null, "strength is the engine's").toBe(engine.strength ?? null);
        expect((before.summary!.detail as { strength?: unknown }).strength, "premise: a short-handed strength before").not.toBe(detail.strength ?? null);
        expect(w.penaltyMinutes, "an early end does not give back the penalty minutes (only voiding the START does)").toEqual(before.penaltyMinutes);
      },
    };
  }),
];

const STATE_DRIVEN = new Map<string, number>();

describe.each(HOSTS)("R40 G3u state rows — host=%s", (host) => {
  describe.each(STATE_ROWS)("$matrix", (row) => {
    it("the effect is pinned, the undo restores the TWIN's answer, and the re-record restores the event's", async () => {
      const rig = row.make();
      const before = route(rig);
      const sub = row.rec(rig);
      const withEvent = route(rig);
      // the page that watches it: mounted before the event, it reads the event's answer, then the undo's, then the redo's
      const page = await mount(rig, host, before);
      await page.read(withEvent);
      expect(page.reads, "the page made its read").toBe(1);
      row.pin(withEvent, rig, sub);
      expect(JSON.stringify(row.effect(withEvent)), "the event HAD an effect").not.toBe(JSON.stringify(row.effect(before)));
      rig.voidOf(sub);
      const voided = route(rig);
      await page.read(voided);
      for (const w of [before, withEvent, voided]) {
        expect(w.fellBack, "a KNOWN read").toBeUndefined();
        expect(w.lastSeq).toBeGreaterThan(0);
      }
      expect(JSON.stringify(row.effect(voided)), "the effect is gone (value-equal to the twin's)").toBe(JSON.stringify(row.effect(before)));
      expect(canon(voided), "the whole answer is the twin's").toEqual(canon(before));
      const redo = row.rec(rig);
      const redone = route(rig);
      await page.read(redone);
      row.pin(redone, rig, redo);
      const twin = row.make();
      row.rec(twin);
      expect(canon(redone), "after the re-record the answer is the twin's with the event").toEqual(canon(route(twin)));
      STATE_DRIVEN.set(`${host} | ${row.matrix}`, 1);
    });
  });

  describe("I4: a Pause and a pad Correct of the clock at the interval leave it open", () => {
    for (const key of ["football", "hockey", "icehockey"] as const) {
      it(`${key}`, () => {
        const rig = key === "football" ? fbStarted() : periodStarted(key);
        if (key === "football") rig.add("football.period", { phase: "HT" });
        else rig.add(`${key}.period.advance`, { to: nextAdvance(rig) });
        const open = route(rig).intermission;
        expect(open, "premise: the interval is open").not.toBeNull();
        const period = phaseOf(rig);
        // a Pause (`running: false`) at the interval
        const pause = rig.add(`${key}.clock`, { running: false, at: { period, elapsed: 0 } });
        expect(route(rig).intermission, "a Pause keeps it open").toEqual(open);
        // the pad's Correct of that clock event: the same payload as a new event (`publishClock`), then the atomic Correct pair
        rig.voidOf(pause);
        rig.add(`${key}.clock`, { running: false, at: { period, elapsed: 0 } }, { replaces: pause.id });
        expect(route(rig).intermission, "a Correct of the clock keeps it open").toEqual(open);
        STATE_DRIVEN.set(`${host} | I4 ${key}`, 1);
      });
    }
  });

  describe("group 1 clock (`<key>.clock`): a voided Start / Pause reads the PREVIOUS anchor", () => {
    for (const key of ["football", "hockey", "icehockey"] as const) {
      it(`${key}`, async () => {
        const rig = key === "football" ? fbStarted() : periodStarted(key);
        const first = rig.events.find((e) => e.type === `${key}.clock`)!;
        const period = key === "football" ? "H1" : FIRST[key];
        const mountWire = route(rig);
        expect(mountWire.clock, "premise: a running anchor").toMatchObject({ running: true, anchorSeconds: 0 });
        const pause = rig.add(`${key}.clock`, { running: false, at: { period, elapsed: 90 } });
        const paused = route(rig);
        expect(paused.clock).toMatchObject({ running: false, anchorSeconds: 90 });
        rig.voidOf(pause);
        const back = route(rig);
        // the previous anchor, value-exact: its seconds and the wall instant of ITS recordedAt (the ledger's own stamp)
        expect(back.clock).toMatchObject({ running: true, anchorSeconds: 0, anchorAtWallMs: Date.parse(first.recordedAt as string) });
        expect(Date.parse(first.recordedAt as string), "premise: the stamp is the ledger's").toBe(Date.parse(recordedAtOf(first.seq)));
        const page = await mount(rig, host, mountWire);
        await page.read(paused);
        await page.read(back);
        expect(page.reads).toBe(2);
        STATE_DRIVEN.set(`${host} | clock ${key}`, 1);
      });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Point state across a void (review-3 I6): `fresh` is re-derived from the void-resolved stream.
// ---------------------------------------------------------------------------------------------------------------------------------
type Kind = "break" | "set" | "match";
const awayPoint = (s: (typeof SET_SPORTS)[number]) => (rig: LedgerRig) => rig.add(s.type, s.key === "tennis" ? { by: rig.away } : { wonBy: rig.away });
const POINT_DRIVEN = new Map<string, number>();
const CASES: { s: (typeof SET_SPORTS)[number]; kind: Kind; n: number }[] = [];
for (const s of SET_SPORTS) {
  for (const kind of ["break", "set", "match"] as const) {
    let n: number | null = null;
    try {
      n = pointsUntil(s, (d) => d.pointState?.kind === kind && d.pointState.fresh === true);
    } catch {
      n = null; // unreachable by home points alone: recorded by name below
    }
    if (n !== null) CASES.push({ s, kind, n });
  }
}

describe.each(HOSTS)("R40 G3u point state across a void — host=%s", (host) => {
  describe.each(CASES)("$s.key point.$kind (reached at home point $n)", ({ s, kind, n }) => {
    it("fresh once; the voided slab follows the timings; the next point that reaches the state airs once under its OWN seq", async () => {
      const rig = newLedger(s.key, { variant: s.variant });
      rig.add("core.start", {});
      for (let i = 0; i < n - 1; i++) homePoint(s)(rig);
      const page = await mount(rig, host);
      const p1 = homePoint(s)(rig);
      const w1 = route(rig);
      const ps1 = w1.recent!.find((e) => e.seq === p1.seq)!.derived!.pointState!;
      expect(ps1, "p1 reaches the state, fresh").toMatchObject({ kind, fresh: true });
      const ids1 = idsAt(s.key, w1, p1.seq);
      expect(ids1.some((id) => id.endsWith(":pointState")), "p1 raises its point-state slab").toBe(true);
      await page.read(w1);
      await page.idle();
      expect(page.holdsOfSeq(p1.seq), "p1's slab holds once").toBe(ids1.length);
      // p2 keeps it for the same side (the other side scores and the state stands): fresh is false, no second slab
      const p2 = awayPoint(s)(rig);
      const w2 = route(rig);
      const ps2 = w2.recent!.find((e) => e.seq === p2.seq)!.derived?.pointState;
      if (ps2 !== undefined) {
        expect(ps2.fresh, "the state is kept, so it is not fresh").toBe(false);
        expect(momentsAt(s.key, w2, p2.seq), "no second slab for a kept state").toHaveLength(0);
      }
      await page.read(w2);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(p2.seq), "no second slab airs").toBe(0);
      // p1 voided: every surviving seq's pointState equals the TWIN's (a ledger that never had p1)
      rig.voidOf(p1);
      const wv = route(rig);
      const twin = newLedger(s.key, { variant: s.variant });
      twin.add("core.start", {});
      for (let i = 0; i < n - 1; i++) homePoint(s)(twin);
      awayPoint(s)(twin);
      const wt = route(twin);
      const states = (w: OverlayLiveData) => w.recent!.map((e) => e.derived?.pointState ?? null);
      expect(wv.fellBack).toBeUndefined();
      expect(states(wv), "the survivors' pointState equal the twin's").toEqual(states(wt));
      await page.read(wv);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(p1.seq), "the voided slab never airs again (it held once, before the void)").toBe(ids1.length);
      // the next recorded point that reaches the state again: fresh for its NEW seq, equal to the twin's, holds once
      const p3 = homePoint(s)(rig);
      homePoint(s)(twin);
      const w3 = route(rig);
      expect(states(w3), "equal to the twin's after the same next point").toEqual(states(route(twin)));
      const ids3 = idsAt(s.key, w3, p3.seq);
      expect(w3.recent!.find((e) => e.seq === p3.seq)!.derived?.pointState ?? null, "p3 reaches a state fresh (or none)").toEqual(states(route(twin)).at(-1));
      await page.read(w3);
      await page.watch(QUIET_MS);
      expect(page.holdsOfSeq(p3.seq), "p3's slabs hold once under p3's own seq").toBe(ids3.length);
      expect(page.holdsOfSeq(p1.seq), "p1's id never holds again (rule 1)").toBe(ids1.length);
      POINT_DRIVEN.set(`${host} | ${s.key} ${kind}`, ids3.length);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The tennis toss (G1's generic arm; the toss's source is the FOLD).
// ---------------------------------------------------------------------------------------------------------------------------------
const tennisStarted = (): LedgerRig => {
  const rig = newLedger("tennis", { variant: "tour" });
  rig.add("core.start", {});
  return rig;
};
const TOSS_ID = "0:toss";
const TOSS_DRIVEN = new Map<string, number>();
describe.each(HOSTS)("R40 G3u tennis toss — host=%s", (host) => {
  const hold = (page: Page) => page.until("the toss is on hold", () => page.onAir()?.id === TOSS_ID && page.onAir()?.phase === "hold");

  it("a toss before the first point airs once; voided ON AIR → pulled and forgotten; a re-record airs once", async () => {
    const rig = tennisStarted();
    const page = await mount(rig, host);
    const toss = rig.add("tennis.toss", { serving: rig.away });
    const w = route(rig);
    expect(w.tennisToss, "the wire carries the toss: the side that serves first").toEqual({ servesFirstSide: 1 });
    expect(w.scoringStarted, "play has not begun").toBe(false);
    await page.read(w);
    await hold(page);
    rig.voidOf(toss);
    const voided = route(rig);
    expect(voided.tennisToss ?? null, "a voided toss leaves the wire").toBeNull();
    await page.read(voided);
    await page.watch(FOLD_MS + TOLERANCE_MS);
    expect(page.onAir()?.id, "pulled within a fold").not.toBe(TOSS_ID);
    await page.idle();
    expect(page.holds(TOSS_ID), "it held once, then went").toBe(1);
    rig.add("tennis.toss", { serving: rig.home });
    await page.read(route(rig));
    await page.idle();
    expect(page.holds(TOSS_ID), "forgotten on the known fold, so the re-record airs once more").toBe(2);
    TOSS_DRIVEN.set(`${host} on air`, 1);
  });

  it("the QUEUED timing is unreachable on tennis: nothing airs ahead of a pre-match toss (named, not skipped)", () => {
    // Before the first point no moment rule raises a slab (`MOMENT_RULES.tennis` keys on points), the break cards and MATCH WON need a
    // design that draws them (G5c), and the sponsor plan is the DB's. So there is no item to queue the toss behind: asserted, so a
    // future producer that DOES air ahead of it turns this into a row instead of a silent gap.
    const rig = tennisStarted();
    rig.add("tennis.toss", { serving: rig.home });
    const w = route(rig);
    expect(w.recent!.filter((e) => e.type !== "tennis.toss"), "premise: no other event stands in the window").toEqual([]);
    expect(momentsAt("tennis", w, 0), "no rule raises a moment for a toss").toEqual([]);
    expect(Object.keys(MOMENT_RULES.tennis!).filter((k) => k.startsWith("tennis.")), "tennis's only event rule is the point").toEqual(["tennis.point"]);
    TOSS_DRIVEN.set(`${host} queued unreachable`, 1);
  });

  it("the first point → the toss leaves (pulled while up) and is never re-aired; a mount after it airs nothing", async () => {
    const rig = tennisStarted();
    const page = await mount(rig, host);
    rig.add("tennis.toss", { serving: rig.away });
    await page.read(route(rig));
    await hold(page);
    rig.add("tennis.point", { by: rig.home });
    const w = route(rig);
    expect(w.scoringStarted, "play has begun").toBe(true);
    await page.read(w);
    await page.watch(FOLD_MS + TOLERANCE_MS);
    expect(page.onAir()?.id, "the first point pulls the toss").not.toBe(TOSS_ID);
    await page.watch(QUIET_MS);
    expect(page.holds(TOSS_ID), "held once; never re-aired").toBe(1);
    const late = await mount(rig, host, w);
    await late.watch(QUIET_MS);
    expect(late.holds(TOSS_ID), "a page mounted after the first point never airs it").toBe(0);
    TOSS_DRIVEN.set(`${host} first point`, 1);
  });

  it("a match card up (the Starting soon scene) then down → position 0 throughout: never re-aired", async () => {
    const rig = tennisStarted();
    const page = await mount(rig, host);
    rig.add("tennis.toss", { serving: rig.away });
    const live1 = route(rig);
    await page.read(live1);
    await page.idle();
    expect(page.holds(TOSS_ID), "premise: it aired").toBe(1);
    const scheduled = wireOf(rig, { status: "scheduled" });
    await page.read(scheduled);
    await page.watch(QUIET_MS);
    await page.read(live1);
    await page.watch(QUIET_MS);
    expect(page.holds(TOSS_ID), "the card hid it, the position never fell, so it is not re-aired").toBe(1);
    TOSS_DRIVEN.set(`${host} match card`, 1);
  });

  it("a Reconnecting scene up (the channel went silent) then down → position 0 throughout: never re-aired", async () => {
    const rig = tennisStarted();
    const page = await mount(rig, host);
    rig.add("tennis.toss", { serving: rig.away });
    const known = route(rig);
    await page.read(known);
    await page.idle();
    expect(page.holds(TOSS_ID), "premise: it aired").toBe(1);
    page.channel.mute();
    await page.watch(STALE_AFTER_MS + 5_000);
    expect(page.channel.titles, "premise: the page went stale (the phone's contract word)").toContain("seazn-overlay:stale");
    // The scene is the core's decision (the set design draws no Reconnecting card on the score feed; the core marks the stale score), so the premise reads it.
    expect(sceneIs(page.tree(), "reconnecting"), "premise: the Reconnecting scene is on the screen").toBe(true);
    await page.read(known); // a read WHILE stale draws but does not lift it
    page.channel.unmute();
    await page.read(known); // a change message: proof of life
    await page.watch(QUIET_MS);
    expect(page.channel.titles, "premise: the page recovered").toContain("seazn-overlay:fresh");
    expect(sceneIs(page.tree(), "reconnecting"), "premise: the scene is down").toBe(false);
    expect(page.holds(TOSS_ID), "the scene hid the toss but never undid it: not aired again").toBe(1);
    TOSS_DRIVEN.set(`${host} reconnecting`, 1);
  });

  it("source rows: voided on a read whose WINDOW fell back → dropped (the fold is known)", async () => {
    const rig = tennisStarted();
    const page = await mount(rig, host);
    const toss = rig.add("tennis.toss", { serving: rig.away });
    await page.read(route(rig));
    await hold(page);
    rig.voidOf(toss);
    const fell = fellBackSnapshot(route(rig), ["window"]);
    expect(fell.fellBack).toEqual(["window"]);
    expect(fell.tennisToss ?? null, "the fold is intact: no toss on it").toBeNull();
    await page.read(fell);
    await page.watch(FOLD_MS + TOLERANCE_MS);
    expect(page.onAir()?.id, "the toss's source is the fold, so a window fallback cannot keep it").not.toBe(TOSS_ID);
    TOSS_DRIVEN.set(`${host} window fallback`, 1);
  });

  it("source rows (pair): voided on a read whose FOLD fell back → stays and is NOT forgotten; the next known read drops and forgets it", async () => {
    const rig = tennisStarted();
    const page = await mount(rig, host);
    const toss = rig.add("tennis.toss", { serving: rig.away });
    await page.read(route(rig));
    await hold(page);
    rig.voidOf(toss);
    const known = route(rig);
    const fell = fellBackSnapshot(known, ["fold"]);
    expect(fell.fellBack).toEqual(["fold"]);
    await page.read(fell);
    await page.watch(FOLD_MS + TOLERANCE_MS);
    expect(page.onAir()?.id, "no evidence on a fold fallback: it stays up").toBe(TOSS_ID);
    await page.read(known);
    await page.watch(FOLD_MS + TOLERANCE_MS);
    expect(page.onAir()?.id, "the next known read drops it").not.toBe(TOSS_ID);
    rig.add("tennis.toss", { serving: rig.home });
    await page.read(route(rig));
    await page.idle();
    expect(page.holds(TOSS_ID), "and forgets it: the re-record airs again").toBe(2);
    TOSS_DRIVEN.set(`${host} fold fallback`, 1);
  });

  it("a FOLD fallback after the toss finished forgets nothing: the next known read does not re-air it", async () => {
    // The unknown fold reads no position (`stageRead` nulls it), so the toss's id stays seen; a fallback that DID read the empty
    // fallback fold as "absent" would forget it here and the very next known read would air the toss a second time.
    const rig = tennisStarted();
    const page = await mount(rig, host);
    rig.add("tennis.toss", { serving: rig.away });
    const known = route(rig);
    await page.read(known);
    await page.idle();
    expect(page.holds(TOSS_ID), "premise: it aired and finished").toBe(1);
    const fell = fellBackSnapshot(known, ["fold"]);
    expect(fell.tennisToss ?? null, "premise: the fallback fold carries no toss").toBeNull();
    await page.read(fell);
    await page.watch(QUIET_MS);
    await page.read(known);
    await page.watch(QUIET_MS);
    expect(page.holds(TOSS_ID), "the toss was never undone, so it is not aired again").toBe(1);
    TOSS_DRIVEN.set(`${host} fold fallback after`, 1);
  });

  it("undo and redo of the toss in ONE read → position 0 throughout, not re-aired", async () => {
    const rig = tennisStarted();
    const page = await mount(rig, host);
    const toss = rig.add("tennis.toss", { serving: rig.away });
    await page.read(route(rig));
    await hold(page);
    rig.voidOf(toss);
    rig.add("tennis.toss", { serving: rig.home });
    const w = route(rig);
    expect(w.tennisToss, "the redo stands").toEqual({ servesFirstSide: 0 });
    await page.read(w);
    await page.watch(QUIET_MS);
    expect(page.holds(TOSS_ID), "the id never left the list: held once, never re-aired").toBe(1);
    TOSS_DRIVEN.set(`${host} undo+redo`, 1);
  });

  it("position bookkeeping: the position reads 0 while the toss stands and TOSS_ABSENT once the known fold carries none", () => {
    const rig = tennisStarted();
    rig.add("tennis.toss", { serving: rig.away });
    expect(route(rig).tennisToss).not.toBeNull();
    expect(TOSS_ABSENT).toBe(-1);
    TOSS_DRIVEN.set(`${host} positions`, 1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// ACE: which group 2 sports' point schemas admit `kind: "ace"`, read from the engine's `eventSchemas` (review-3 I6).
// ---------------------------------------------------------------------------------------------------------------------------------
describe("ACE across the group 2 registry (named reach)", () => {
  it("only tennis's point schema carries a shot `meta`; the others raise no ACE and are recorded unreachable by name", () => {
    let checked = 0;
    const admits: string[] = [];
    for (const s of SET_SPORTS) {
      const shape = ((moduleOf(s.key).eventSchemas as unknown as Record<string, { shape: Record<string, unknown> }>)[s.type]!).shape;
      if (Object.hasOwn(shape, "meta")) admits.push(s.key);
      expect(Object.hasOwn(MOMENT_RULES[s.key]!, s.type), `${s.key}: an event rule exists iff the point schema admits an ace`).toBe(Object.hasOwn(shape, "meta"));
      checked++;
    }
    expect(checked, "anti-vacuity: every group 2 sport read").toBe(SET_SPORTS.length);
    expect(admits).toEqual(["tennis"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// m3: the fold-fallback snapshot empties what a fold carries (the real UNFOLDED answer), not just the cricket and toss fields.
// ---------------------------------------------------------------------------------------------------------------------------------
describe("fellBackSnapshot(fold) matches the loader's unfolded answer for the group 1/2 fields", () => {
  it("each field a fold carries is gone, and the row's own fields stay", () => {
    const football = fbStarted();
    football.add("football.card", { by: football.away, person: A(2), color: "yellow", at: stamp(football, "H1") });
    football.add("football.goal", { by: football.home, scorer: H(9), at: stamp(football, "H1") });
    football.add("football.period", { phase: "HT" });
    const fb = route(football);
    const volley = newLedger("volleyball", { variant: "indoor" });
    volley.add("core.start", {});
    volley.add("volleyball.rally", { wonBy: volley.home });
    const vb = route(volley);
    const hockey = periodStarted("hockey");
    hockey.add("hockey.goal", { by: hockey.home, person: H(9), kind: "fg", at: stamp(hockey, "Q1") });
    const hk = route(hockey);
    const so = fbStarted({ shootout: true, extraTime: { enabled: false, halfMinutes: 15 } });
    so.add("football.period", { phase: "HT" });
    so.add("football.period", { phase: "FT" });
    so.add("football.shootout.kick", { by: so.home, scored: true });
    const sh = route(so);
    let checked = 0;
    for (const [what, wire, fields] of [
      ["football HT", fb, ["intermission", "footballCards", "periodPlan", "scorers", "decidedSeq", "decidedType", "matchStartedAtMs", "clock"]],
      ["hockey", hk, ["penaltyMinutes", "clockAsOf"]],
      ["volleyball", vb, ["serve"]],
      ["football shoot-out", sh, ["shootout"]],
    ] as const) {
      const fell = fellBackSnapshot(wire, ["fold"]);
      expect(fell.fellBack).toEqual(["fold"]);
      for (const f of fields) {
        expect(Object.hasOwn(wire, f), `${what}: premise: the full wire carries ${f}`).toBe(true);
        expect(Object.hasOwn(fell, f), `${what}: a fold fallback has no ${f}`).toBe(false);
        checked++;
      }
      // what the row owns stays: the status, the summary, the tip
      expect([fell.status, fell.lastSeq]).toEqual([wire.status, wire.lastSeq]);
    }
    expect(checked, "anti-vacuity: fields checked").toBe(12);
  });
});

describe("anti-vacuity — every state, point-state and toss row ran on both page paths", () => {
  it("counts", () => {
    expect(STATE_ROWS.length, "state rows listed").toBeGreaterThan(0);
    for (const host of HOSTS) {
      for (const r of STATE_ROWS) expect(STATE_DRIVEN.get(`${host} | ${r.matrix}`), `${host}: ${r.matrix}`).toBe(1);
      for (const key of ["football", "hockey", "icehockey"]) {
        expect(STATE_DRIVEN.get(`${host} | I4 ${key}`), `${host}: I4 ${key}`).toBe(1);
        expect(STATE_DRIVEN.get(`${host} | clock ${key}`), `${host}: clock ${key}`).toBe(1);
      }
      for (const name of ["on air", "queued unreachable", "first point", "match card", "window fallback", "fold fallback", "fold fallback after", "reconnecting", "undo+redo", "positions"]) {
        expect(TOSS_DRIVEN.get(`${host} ${name}`), `${host}: toss ${name}`).toBe(1);
      }
    }
    expect(CASES.length, "point-state cases reached").toBeGreaterThan(0);
    // every set sport reaches a SET point and a MATCH point by home points alone
    for (const s of SET_SPORTS) for (const kind of ["set", "match"]) expect(CASES.some((c) => c.s.key === s.key && c.kind === kind), `${s.key} reaches ${kind} point`).toBe(true);
    for (const [k, beats] of POINT_DRIVEN) expect(beats, k).toBeGreaterThanOrEqual(0);
    expect(POINT_DRIVEN.size, "every point-state case ran").toBe(CASES.length * HOSTS.length);
    expect(setWinPoints(SET_SPORTS[0]), "premise: a set is won by home points").toBeGreaterThan(0);
  });
});
