// W7a app PR B Task 2 fix round 1 (review I-1): the two replay loops that step the module themselves - the overlay's `replayDerived`
// (recent.ts) and the public timeline's `buildTimeline` (timeline.ts) - track an active Time the way the fold does: the Time decides the
// match at its own seq, and the `core.finalize` after it is the kernel's (`kernelFactsOf` hands `timeCalled` to `kernelOwnsEvent`),
// never the module's. Each ledger is first folded by the engine (`foldMatchWithStoppage`), which supplies every expected value.
import { describe, expect, it } from "vitest";
import { foldMatchWithStoppage, outcomeOf, TIME_CALLED_METHOD, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { foldedFactsOf } from "@/lib/folded-facts";
import { buildTimeline } from "@/server/public-site/timeline";
import type { PersonT, SideT } from "@/server/public-site/match-centre-schema";
import { replayDerived } from "../recent";

const badminton = builtinModules.find((m) => m.key === "badminton")! as AnySportModule;
const cfg = { ...(badminton.configSchema.parse(badminton.variants.bwf) as object), timed: true };
const lineups: LineupPair = defaultLineupPair(badminton.positions);

/** Start, rallies to 15–12 (home leads), then the Time; `finalize` adds the console's Finalize after it. */
function ledger(finalize: boolean): EventEnvelope[] {
  const events: EventEnvelope[] = [makeEnvelope(1, { type: "core.start", payload: {} })];
  const winners = [...Array.from({ length: 12 }, () => ["H", "A"]).flat(), "H", "H", "H"];
  for (const wonBy of winners) events.push(makeEnvelope(events.length + 1, { type: "badminton.rally", payload: { wonBy } }));
  events.push(makeEnvelope(events.length + 1, { type: "core.time_called", payload: {} }));
  if (finalize) events.push(makeEnvelope(events.length + 1, { type: "core.finalize", payload: {} }));
  return events;
}
const TIME_SEQ = 1 + 27 + 1;

const SIDES: [SideT, SideT] = [
  { masked: false, entrantId: "H", name: "Harbour", short: "HAR", colour: null, badgeUrl: null },
  { masked: false, entrantId: "A", name: "Avenue", short: "AVE", colour: null, badgeUrl: null },
];
const personOf = (personId: string): PersonT => ({ personId, name: `Player ${personId}`, masked: false });

describe("X-AM-11 the engine's verdict on these ledgers (the expected values)", () => {
  it("X-AM-11 the Time stands at 15–12 and decides the match for home; the Finalize after it is admitted", () => {
    for (const finalize of [false, true]) {
      const events = ledger(finalize);
      const fold = foldMatchWithStoppage(badminton, cfg, lineups, events, { strictFromSeq: events.length });
      expect(fold.timeCall).toMatchObject({ eventId: `e-${TIME_SEQ}`, home: 15, away: 12 });
      expect(outcomeOf(badminton, foldedFactsOf(fold))).toEqual({ kind: "win", winner: "H", loser: "A", method: TIME_CALLED_METHOD });
    }
  });
});

describe("X-AM-11 replayDerived (overlay) tracks the Time", () => {
  for (const finalize of [false, true]) {
    it(`X-AM-11 ${finalize ? "Time then Finalize" : "Time"}: the replay runs to the end and the match is decided at the Time`, () => {
      const active = ledger(finalize);
      const r = replayDerived({ sportKey: "badminton", module: badminton, cfg, lineups, active });
      expect(r.complete).toBe(true);
      expect(r.decidedSeq).toBe(TIME_SEQ);
      expect(r.decidedType).toBe("core.time_called");
      expect(r.bySeq.size).toBeGreaterThan(0); // anti-vacuity: the rallies were replayed
    });
  }
});

describe("X-AM-11 buildTimeline (public match centre) tracks the Time", () => {
  for (const finalize of [false, true]) {
    it(`X-AM-11 ${finalize ? "Time then Finalize" : "Time"}: every line is derived, the Time's line stands, the Finalize reads last`, () => {
      const events = ledger(finalize);
      const r = buildTimeline({ sportKey: "badminton", events, module: badminton, cfg, lineups, sides: SIDES, personOf });
      expect(r.derivedComplete).toBe(true);
      expect(r.lines).toHaveLength(events.length); // anti-vacuity: one line per event, newest first
      expect(r.lines.find((line) => line.seq === TIME_SEQ)?.text.key).toBe("timeline.core.time_called");
      expect(r.lines[0]!.text.key).toBe(finalize ? "timeline.core.finalize" : "timeline.core.time_called");
    });
  }
});
