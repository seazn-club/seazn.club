// W7a app PR B Task 2 (engine 12.0.0, X-AM-11; RB7-T2): the pad's own fold keeps the Time beside the state.
//
// The module never sees a `core.time_called` - the kernel decides the match at the score played - so a pad fold that dropped the fold's
// `timeCall` (a hand-built facts object, the defect engine 12 made a type error) would show the match still in play after Time. Driven
// through `foldClientFacts`, the pad's real fold, on the badminton cfg the engine reads as timed (`timed: true`, the flag `timedFlag`
// reads), with a scripted ledger. Expected values are the rulebook's: Time decides at the points played (15-12), a win to the side ahead,
// method `time_called` (the engine's `TIME_CALLED_METHOD`); a voided Time leaves the match in play.
import { describe, expect, it } from "vitest";
import { TIME_CALLED_METHOD, outcomeOf, timeCallAdmitted, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { makeEnvelope } from "@seazn/engine/testkit";
import { foldClientFacts } from "../module-client";

const LINEUPS: LineupPair = { home: { entrantId: "H", slots: [] }, away: { entrantId: "A", slots: [] } };
const badminton = builtinModules.find((m) => m.key === "badminton")!;
const timedCfg = { ...(badminton.configSchema.parse(badminton.variants.bwf) as Record<string, unknown>), timed: true };

/** start, then rallies alternating until 15-12, then the Time: the ledger the brief scripts. */
function ledger(): EventEnvelope[] {
  const events: { type: string; payload: unknown }[] = [{ type: "core.start", payload: {} }];
  for (let h = 0, a = 0; h < 15 || a < 12; ) {
    if (h < 15) {
      events.push({ type: "badminton.rally", payload: { wonBy: "H" } });
      h++;
    }
    if (a < 12) {
      events.push({ type: "badminton.rally", payload: { wonBy: "A" } });
      a++;
    }
  }
  events.push({ type: "core.time_called", payload: {} });
  return events.map((e, i) => makeEnvelope(i + 1, e as never));
}

describe("RB7-T2 the pad's own fold keeps the Time", () => {
  it("RB7-T2 the pad's own fold shows a time-called badminton match decided at the recorded score", () => {
    expect(timeCallAdmitted(badminton as never, timedCfg), "premise: the cfg is a timed americano match").toBe(true);
    const events = ledger();
    const time = events[events.length - 1]!;
    const facts = foldClientFacts(badminton as never, timedCfg as never, LINEUPS, events);
    expect(facts.timeCall, "the fold's Time, kept beside the state").toEqual({ eventId: time.id, home: 15, away: 12, entrants: { home: "H", away: "A" } });
    expect(outcomeOf(badminton as never, facts), "decided at the score played").toEqual({ kind: "win", winner: "H", loser: "A", method: TIME_CALLED_METHOD });
    // The module alone still reads the game in play: the decision is the Time's, carried by the facts.
    expect(badminton.outcome(facts.state as never), "premise: the module never saw the Time").toBeNull();

    // The same ledger with the Time voided: in play again.
    const voided = [...events, makeEnvelope(events.length + 1, { type: "core.void", payload: {} } as never, time.id)];
    const after = foldClientFacts(badminton as never, timedCfg as never, LINEUPS, voided);
    expect(after.timeCall).toBeNull();
    expect(outcomeOf(badminton as never, after), "a voided Time leaves the match in play").toBeNull();
  });
});
