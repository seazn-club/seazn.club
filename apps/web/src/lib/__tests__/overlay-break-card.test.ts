// Per-sport overlay groups 1-2 G3 — `breakCardMoment`: the window's `derived.breaksOpened` → the break's card.
//
// Two kinds of row, and the second is the one that proves the seam (AGENTS.md class 1):
//   - unit rows over a hand-built window (the baseline, the id, the unknown kind), stated against the consumer-facing
//     type `RecentEvent` G1 declared — fast, and they pin each guard on its own;
//   - REAL-PRODUCER rows: a ledger the engine's own schemas accept (`newLedger`) → the loader's own chain, minus I/O
//     (`wireOf`: `foldOverlay` → `buildOverlayRecent` → `projectOverlayLiveData`) → the producer. Every expected kind comes
//     from the ENGINE'S `naturalBreaks.opensAt` over its own folds either side of the event, and every size from the
//     module's declaration — never a table typed here.
// Anti-vacuity: each sweep reports how many (sport, kind) pairs it reached, and a carded kind no ledger reached is a
// FAILURE, named. Empty cases first.
import { describe, expect, it } from "vitest";
import { foldMatch, type EventEnvelope } from "@seazn/engine/core";
import { breakSizeOf } from "@seazn/engine/sport";
import type { RecentBreakOpened, RecentEvent } from "@/lib/overlay-recent-types";
import { BREAK_CARD_HOLD_MS, BREAK_CARD_KEYS, breakCardMoment } from "../overlay-break-card";
import { momentIdOf } from "@/components/overlay/moment-queue";
import { CLOCK_GOAL_BREAK_CARDS } from "@/components/overlay/designs/clock-goal/break-cards";
import { OTHER_BREAK_CARDS } from "@/components/overlay/designs/other/break-cards";
import { SET_BREAK_CARDS } from "@/components/overlay/designs/set/break-cards";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";

const msg = (key: string) => key;
const TABLES: Readonly<Record<string, readonly string[]>> = { ...CLOCK_GOAL_BREAK_CARDS, ...SET_BREAK_CARDS };
const VARIANTS: Record<string, string | undefined> = { volleyball: "indoor", badminton: "bwf", tabletennis: "bo5", tennis: "tour", hockey: "fih-shootout", icehockey: "iihf" };

/** A window event, as the wire carries it, with the breaks it opened. */
const evt = (seq: number, opened: RecentBreakOpened[] | undefined, extra: Partial<RecentEvent> = {}): RecentEvent => ({
  seq,
  type: "football.period",
  at: "2026-12-01T12:00:00.000Z",
  payload: {},
  ...(opened === undefined ? {} : { derived: { breaksOpened: opened } }),
  ...extra,
});
const HT = { kind: "half_time", size: "major" } as const;
const AFTER_GOAL = { kind: "after_goal", size: "minor" } as const;
const FOOTBALL = CLOCK_GOAL_BREAK_CARDS.football!;

/** The kinds the ENGINE says the event at `seq` opened: its own `opensAt` over its own folds either side of the event. */
function engineKinds(rig: LedgerRig, seq: number): string[] {
  const events = rig.fold().active as EventEnvelope[];
  const i = events.findIndex((e) => e.seq === seq);
  const fold = (n: number) => foldMatch(rig.module as never, rig.cfg as never, rig.lineups, events.slice(0, n)) as never;
  return [...rig.module.naturalBreaks!.opensAt(events[i] as never, fold(i), fold(i + 1))];
}
const declaredSize = (rig: LedgerRig, kind: string) => breakSizeOf(rig.module.naturalBreaks as never, kind);
/** The period kernel's `state.phase` either side of the event at `seq`: the ENGINE's own folds, never a table typed here. */
function enginePhases(rig: LedgerRig, seq: number): { closed: unknown; next: unknown } {
  const events = rig.fold().active as EventEnvelope[];
  const i = events.findIndex((e) => e.seq === seq);
  const fold = (n: number) => foldMatch(rig.module as never, rig.cfg as never, rig.lineups, events.slice(0, n)) as unknown as { phase?: unknown };
  return { closed: fold(i).phase, next: fold(i + 1).phase };
}

describe("the empty cases first", () => {
  it("no window, an empty window, a window that opened nothing, and a minor break the design draws no card for → none", () => {
    const base = { baselineSeq: 0, breakCards: FOOTBALL, msg };
    expect(breakCardMoment({ ...base, recent: undefined })).toEqual([]);
    expect(breakCardMoment({ ...base, recent: [] })).toEqual([]);
    expect(breakCardMoment({ ...base, recent: [evt(5, undefined), evt(6, undefined)] })).toEqual([]);
    // `after_goal` is declared by football and carded by no design (NO_CARD_BREAKS): a goal is a slab, not a break card.
    expect(FOOTBALL).not.toContain(AFTER_GOAL.kind);
    expect(breakCardMoment({ ...base, recent: [evt(5, [AFTER_GOAL])] })).toEqual([]);
    // A design that carries no card at all (the legacy bug, cricket: `breakCards: []`).
    expect(breakCardMoment({ ...base, breakCards: [], recent: [evt(5, [HT])] })).toEqual([]);
  });
});

describe("one moment per carded break, behind the baseline, stable", () => {
  it("the half-time whistle → ONE card: graphic breakCard, the event's own seq, the engine's kind and size, the declared hold, no retractBy and no source", () => {
    const [m, ...rest] = breakCardMoment({ recent: [evt(10, [HT])], baselineSeq: 9, breakCards: FOOTBALL, msg });
    expect(rest).toEqual([]);
    expect(m).toMatchObject({
      seq: 10,
      kind: "breakCard",
      graphic: "breakCard",
      holdMs: BREAK_CARD_HOLD_MS,
      tone: "led",
      headline: "overlay.break.half_time",
      breakCard: { kind: "half_time", size: "major" },
    });
    // Ledger-keyed (guard v3 rule 1) and read from the window: neither is stamped, so the queue never forgets the id on a
    // position and pulls it only on a read whose window is known.
    expect(m).not.toHaveProperty("retractBy");
    expect(m).not.toHaveProperty("source");
    expect(momentIdOf(m!)).toBe("10:breakCard");
    expect(BREAK_CARD_HOLD_MS).toBe(6_000);
  });

  it("the baseline is EXCLUSIVE: mounted at the whistle's own seq → none; one before → one (a page opened at half-time replays nothing)", () => {
    const recent = [evt(10, [HT])];
    expect(breakCardMoment({ recent, baselineSeq: 10, breakCards: FOOTBALL, msg }), "mounted AFTER the whistle").toEqual([]);
    expect(breakCardMoment({ recent, baselineSeq: 11, breakCards: FOOTBALL, msg }), "mounted later still").toEqual([]);
    expect(breakCardMoment({ recent, baselineSeq: 9, breakCards: FOOTBALL, msg }), "mounted before it").toHaveLength(1);
  });

  it("the same window sent again → the same id (never re-queued); a later poll adding events keeps the earlier card's id", () => {
    const recent = [evt(10, [HT])];
    const a = breakCardMoment({ recent, baselineSeq: 0, breakCards: FOOTBALL, msg }).map(momentIdOf);
    const b = breakCardMoment({ recent: [...recent], baselineSeq: 0, breakCards: FOOTBALL, msg }).map(momentIdOf);
    const later = breakCardMoment({ recent: [...recent, evt(11, undefined), evt(12, undefined)], baselineSeq: 0, breakCards: FOOTBALL, msg }).map(momentIdOf);
    expect(a).toEqual(["10:breakCard"]);
    expect(b).toEqual(a);
    expect(later).toEqual(a);
  });

  it("two breaks in one window → two cards, oldest first, whatever order the window arrives in", () => {
    const recent = [evt(30, [{ kind: "period_end", size: "major" }]), evt(10, [HT])];
    expect(breakCardMoment({ recent, baselineSeq: 0, breakCards: FOOTBALL, msg }).map((m) => [m.seq, m.breakCard?.kind])).toEqual([
      [10, "half_time"],
      [30, "period_end"],
    ]);
  });

  it("one event that opens two carded breaks gives two DISTINCT ids (the second takes the next slot), and a kind outside breakCards is skipped", () => {
    const both = [HT, { kind: "period_end", size: "major" as const }];
    const two = breakCardMoment({ recent: [evt(10, both)], baselineSeq: 0, breakCards: FOOTBALL, msg });
    expect(two.map((m) => m.breakCard?.kind)).toEqual(["half_time", "period_end"]);
    expect(new Set(two.map(momentIdOf)).size, "two ids").toBe(2);
    expect(breakCardMoment({ recent: [evt(10, both)], baselineSeq: 0, breakCards: ["period_end"], msg }).map((m) => m.breakCard?.kind), "a kind outside breakCards").toEqual(["period_end"]);
  });

  it("the opener's phases ride the card (batch A review I-1): carried when the window names them, absent keys (never `undefined`) when it does not", () => {
    const named = { ...HT, closedPhase: "H1", nextPhase: "H2" };
    const [withPhases] = breakCardMoment({ recent: [evt(10, [named])], baselineSeq: 0, breakCards: FOOTBALL, msg });
    expect(withPhases!.breakCard).toEqual({ kind: "half_time", size: "major", closedPhase: "H1", nextPhase: "H2" });
    const [without] = breakCardMoment({ recent: [evt(10, [HT])], baselineSeq: 0, breakCards: FOOTBALL, msg });
    expect(without!.breakCard, "a sport whose state names no phase").toEqual({ kind: "half_time", size: "major" });
    expect(Object.keys(without!.breakCard!), "no `closedPhase: undefined` key").toEqual(["kind", "size"]);
    // One authority, both halves: a lone phase is no pair, so neither rides.
    const [lone] = breakCardMoment({ recent: [evt(10, [{ ...HT, closedPhase: "H1" }])], baselineSeq: 0, breakCards: FOOTBALL, msg });
    expect(lone!.breakCard).toEqual({ kind: "half_time", size: "major" });
  });

  it("a break kind with no headline word is skipped rather than aired blank (the tables below hold every carded kind to a key)", () => {
    expect(breakCardMoment({ recent: [evt(10, [{ kind: "mystery", size: "major" }])], baselineSeq: 0, breakCards: ["mystery"], msg })).toEqual([]);
  });
});

describe("R56 — a corrected whistle is the SAME card (the opener's ROOT seq), through the real chain", () => {
  it("the HT whistle corrected: the window's replacement carries rootSeq; the card's seq is the ORIGINAL's, and a page mounted past the original stages nothing", () => {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    const ht = rig.add("football.period", { phase: "HT" });
    const before = breakCardMoment({ recent: wireOf(rig).recent, baselineSeq: 0, breakCards: FOOTBALL, msg });
    expect(before.map((m) => m.seq), "premise: the original whistle's card").toEqual([ht.seq]);
    // The pad's atomic Correct (R55): the void of the old event and its replacement, the replacement naming what it replaces.
    rig.voidOf(ht);
    const replacement = rig.add("football.period", { phase: "HT" }, { replaces: ht.id });
    const wire = wireOf(rig);
    const replaced = wire.recent!.find((e) => e.seq === replacement.seq);
    expect(replaced, "premise: the replacement is in the window").toBeDefined();
    expect(replaced!.rootSeq, "premise: it names the original as its root").toBe(ht.seq);
    expect(replacement.seq, "premise: a later row").toBeGreaterThan(ht.seq);
    const after = breakCardMoment({ recent: wire.recent, baselineSeq: 0, breakCards: FOOTBALL, msg });
    expect(after.map((m) => m.seq), "the replacement answers the ORIGINAL's seq, never its own").toEqual([ht.seq]);
    expect(after.map(momentIdOf), "one id across the Correct").toEqual(before.map(momentIdOf));
    // A page that mounted after the original (baseline = its seq) and before the correction sees nothing for the corrected whistle.
    expect(breakCardMoment({ recent: wire.recent, baselineSeq: ht.seq, breakCards: FOOTBALL, msg }), "R56: the root is behind the baseline").toEqual([]);
    expect(breakCardMoment({ recent: wire.recent, baselineSeq: replacement.seq, breakCards: FOOTBALL, msg }), "and so is a page mounted after both").toEqual([]);
  });

  it("the whistle voided → it leaves the window → no card (undo, real chain); re-recorded → a NEW seq, one card", () => {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    const ht = rig.add("football.period", { phase: "HT" });
    expect(breakCardMoment({ recent: wireOf(rig).recent, baselineSeq: 0, breakCards: FOOTBALL, msg }), "premise: the whistle raises a card").toHaveLength(1);
    rig.voidOf(ht);
    expect(breakCardMoment({ recent: wireOf(rig).recent, baselineSeq: 0, breakCards: FOOTBALL, msg }), "voided: gone").toEqual([]);
    const again = rig.add("football.period", { phase: "HT" });
    const redo = breakCardMoment({ recent: wireOf(rig).recent, baselineSeq: 0, breakCards: FOOTBALL, msg });
    expect(redo.map((m) => m.seq), "a redo is a new event").toEqual([again.seq]);
    expect(again.seq).not.toBe(ht.seq);
  });
});

describe("every group 1 and 2 sport: the real window's cards are the ENGINE's breaks, sized as the module declares (counted)", () => {
  /** A ledger that reaches the breaks a random walk does not: football's quarters and its knockout extra time and shoot-out. */
  const SCRIPTED: Record<string, () => LedgerRig> = {
    "football quarters (mini-soccer)": () => {
      const rig = newLedger("football", { variant: "mini-soccer" });
      rig.add("core.start", {});
      rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
      for (const phase of ["QT", "HT", "3QT"] as const) rig.add("football.period", { phase });
      return rig;
    },
    "football knockout (extra time, then the kicks)": () => {
      const rig = newLedger("football", { cfg: { extraTime: { enabled: true, halfMinutes: 15 }, shootout: true } });
      rig.add("core.start", {});
      rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
      rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 300 } });
      rig.add("football.goal", { by: "A", scorer: "A-p4", at: { period: "H1", elapsed: 400 } });
      for (const phase of ["HT", "FT", "ET_HT", "ET_FT"] as const) rig.add("football.period", { phase });
      return rig;
    },
  };

  /** Checks every event of `rig` that the engine says opened a carded break, on the REAL window at that tip. */
  const phaseTally = { carried: 0, changed: 0 };
  function checkRig(sportKey: string, rig: LedgerRig, reached: Map<string, number>): number {
    const carded = TABLES[sportKey]!;
    let checks = 0;
    for (const target of rig.events) {
      const kinds = engineKinds(rig, target.seq).filter((k) => carded.includes(k));
      if (kinds.length === 0) continue;
      // The wire a page would receive at THAT tip (the fold is bounded at the row's last_seq, R40 rule 6).
      const wire = wireOf(rig, { lastSeq: target.seq });
      const ofTarget = (cards: readonly string[], baselineSeq: number) =>
        breakCardMoment({ recent: wire.recent, baselineSeq, breakCards: cards, msg }).filter((m) => m.seq === target.seq);
      const moments = ofTarget(carded, target.seq - 1);
      expect(
        moments.map((m) => m.breakCard!.kind),
        `${sportKey} seq ${target.seq}: the card kinds are the engine's carded kinds`,
      ).toEqual(kinds);
      for (const m of moments) {
        expect(m.breakCard!.size, `${sportKey}/${m.breakCard!.kind}: the size is the module's declaration`).toBe(declaredSize(rig, m.breakCard!.kind));
        expect(m.headline, `${sportKey}/${m.breakCard!.kind}: a headline key of its own`).toBe(BREAK_CARD_KEYS[m.breakCard!.kind]);
        expect(m.seq).toBe(target.seq);
        // I-1: the card carries the phases the opener closed and opened — the engine's own state either side of the event.
        const { closed, next } = enginePhases(rig, target.seq);
        expect(typeof closed, `${sportKey}/${m.breakCard!.kind}: premise: the engine's state holds a phase`).toBe("string");
        expect(m.breakCard, `${sportKey}/${m.breakCard!.kind}: the card's own phases`).toEqual({
          kind: m.breakCard!.kind,
          size: declaredSize(rig, m.breakCard!.kind),
          closedPhase: closed,
          nextPhase: next,
        });
        phaseTally.carried++;
        if (closed !== next) phaseTally.changed++;
        const id = `${sportKey}/${m.breakCard!.kind}`;
        reached.set(id, (reached.get(id) ?? 0) + 1);
        checks++;
      }
      // Mounted after the whistle: nothing (Review Focus 1), on the real window.
      expect(ofTarget(carded, target.seq), `${sportKey} seq ${target.seq}: mounted after`).toEqual([]);
      // A kind the design does not card → none (the carded subset, minus this kind).
      for (const k of kinds) {
        expect(
          ofTarget(carded.filter((c) => c !== k), target.seq - 1).filter((m) => m.breakCard!.kind === k),
          `${sportKey}/${k}: outside breakCards`,
        ).toEqual([]);
      }
    }
    return checks;
  }

  it("each sport's walks and scripted ledgers reach EVERY carded kind, and each card is the engine's (zero reached is a failure)", () => {
    const reached = new Map<string, number>();
    let checks = 0;
    for (const sportKey of Object.keys(TABLES)) {
      const probe = newLedger(sportKey, { variant: VARIANTS[sportKey] });
      for (const seed of Array.from({ length: 24 }, (_, i) => i + 1)) {
        const rig = newLedger(sportKey, { variant: VARIANTS[sportKey] });
        for (const ev of walkToDecision(sportKey, probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
        checks += checkRig(sportKey, rig, reached);
      }
    }
    for (const [name, build] of Object.entries(SCRIPTED)) {
      const rig = build();
      expect(rig.events.length, `${name}: the scripted ledger was built`).toBeGreaterThan(0);
      checks += checkRig("football", rig, reached);
    }
    const expected = Object.entries(TABLES).flatMap(([sport, kinds]) => kinds.map((k) => `${sport}/${k}`));
    expect(expected.length, "the seven sports' declared card kinds").toBe(Object.values(TABLES).reduce((n, k) => n + k.length, 0));
    expect(expected.filter((k) => !reached.has(k)), "carded (sport, kind) pairs no ledger reached").toEqual([]);
    expect(checks, "cards checked").toBeGreaterThanOrEqual(expected.length);
    expect(phaseTally.carried, "every card checked carried its phases (counted, none skipped)").toBe(checks);
    expect(phaseTally.changed, "anti-vacuity: some card closed one phase and opened ANOTHER (the period sports' whistles)").toBeGreaterThan(0);
    expect(new Set(expected).size, "every pair distinct").toBe(expected.length);
  });
});

describe("the headline words: one key per carded kind, held to the design tables", () => {
  // Groups 1-2's tables (the sweeps above) and group 3's (H9: carrom's board end and game end; `game_end` is the set sports' word too).
  const carded = [...new Set([...Object.values(TABLES).flat(), ...Object.values(OTHER_BREAK_CARDS).flat()])].sort();

  it("BREAK_CARD_KEYS covers EXACTLY the kinds any design cards (counted), each a literal overlay.break.* key", () => {
    expect(carded.length, "the nine kinds the seven group 1-2 sports card, and carrom's board end").toBe(10);
    expect(Object.keys(BREAK_CARD_KEYS).sort()).toEqual(carded);
    for (const k of carded) expect(BREAK_CARD_KEYS[k], k).toBe(`overlay.break.${k}`);
  });
});
