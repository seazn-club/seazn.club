// Groups 1-2 G4b review — a ledger DECIDED BY ITS SHOOT-OUT, per sport, through the engine's own route and the engine's own
// "who kicks next" reader (the wire's `live.shootout.next`). The script is this file's: the home side scores every kick, the away side
// misses every kick, so the TALLY a test expects is the number of kicks the script wrote for each side - never read back from the
// summary under test. Leading underscore = helper, not a suite.
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import { AWAY, HOME, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import type { ClockGoalSport } from "../clock-goal-design";
import { group1Frame } from "./_group1-frames";
import { started } from "./_break-frames";

/** A ledger in its shoot-out (the engine's own route there): football level after full time, the period kernels by `nextAdvance`. */
export function inShootout(sport: ClockGoalSport): LedgerRig {
  if (sport === "football") {
    const rig = started("football", { ...((SIM_CONFIGS.football ?? {}) as object), shootout: true, extraTime: { enabled: false, halfMinutes: 15 } });
    rig.add("football.period", { phase: "HT" });
    rig.add("football.period", { phase: "FT" });
    return rig;
  }
  const rig = started(sport);
  for (let i = 0; i < 12; i++) {
    const d = rig.summary().detail as { phase: string; nextAdvance?: string };
    if (d.phase === "SHOOTOUT" || d.nextAdvance === undefined) break;
    rig.add(`${sport}.period.advance`, { to: d.nextAdvance });
  }
  return rig;
}

/** One kick by `by`: football's `shootout.kick`, the period kernels' `shootout.attempt` (goalkeeper = the other side's first person). */
export function kick(rig: LedgerRig, by: string, scored: boolean): void {
  rig.add(
    rig.key === "football" ? "football.shootout.kick" : `${rig.key}.shootout.attempt`,
    rig.key === "football" ? { by, person: `${by}-p9`, scored } : { by, person: `${by}-p9`, goalkeeper: `${by === HOME ? AWAY : HOME}-p1`, scored },
  );
}

/** The shoot-out played to its decision: whoever the ENGINE says is next kicks; home scores, away misses. `scored` is the SCRIPT's tally. */
export function decidedByShootout(sport: ClockGoalSport): { rig: LedgerRig; scored: { home: number; away: number } } {
  const rig = inShootout(sport);
  const scored = { home: 0, away: 0 };
  for (let n = 0; n < 40; n++) {
    const so = group1Frame(rig).live.shootout!;
    if (so.kicks.length > 0 && so.next === null) return { rig, scored };
    // Nobody has kicked first before the first kick (the reader answers null), so the first is the home side's; after it, the engine's.
    const next = so.kicks.length === 0 ? "home" : so.next!;
    kick(rig, next === "home" ? HOME : AWAY, next === "home");
    if (next === "home") scored.home++;
  }
  throw new Error(`premise: ${sport}'s shoot-out was not decided within 40 kicks`);
}
