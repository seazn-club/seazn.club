// Groups 1-2 G4b — break-card test frames: a REAL ledger walked through its whistles (`_group1-frames.ts`'s chain), the card the
// REAL producer raises for an opening whistle (`breakCardMoment`, over the loader's own `recent` window), staged by the core's own
// `onAirOf`. INPUTS only: the kinds, sizes and phases are the engine's (`replayDerived` -> `breaksOpened`), never typed here.
//
// Leading underscore = helper, not a suite.
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import { breakCardMoment } from "@/lib/overlay-break-card";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { periodPlanOf } from "@/server/overlay/clock-sport";
import { newLedger, moduleOf, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import type { OverlayFrame } from "../../types";
import { CLOCK_GOAL_BREAK_CARDS } from "../break-cards";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { group1Frame, withMoment, type Group1FrameOpts } from "./_group1-frames";

export const SPORTS = Object.keys(CLOCK_GOAL_BREAK_CARDS) as ClockGoalSport[];
export const VARIANT: Record<ClockGoalSport, string | undefined> = { football: undefined, hockey: "fih-shootout", icehockey: "iihf" };

export const firstOf = (rig: LedgerRig): string => periodPlanOf(rig.module, rig.cfg)![0]!;

/** A started match with its clock running in its first period (the engine's own). */
export function started(key: ClockGoalSport, cfg?: unknown): LedgerRig {
  const rig = newLedger(key, cfg === undefined ? { variant: VARIANT[key] } : { cfg });
  rig.add("core.start", {});
  rig.add(`${key}.clock`, { running: true, at: { period: firstOf(rig), elapsed: 0 } });
  return rig;
}

/** Football with extra time and a shoot-out, running. */
export const footballFull = (): LedgerRig =>
  started("football", { ...((SIM_CONFIGS.football ?? {}) as object), shootout: true, extraTime: { enabled: true, halfMinutes: 15 } });

export const moduleKinds = (key: string): readonly string[] => (moduleOf(key).naturalBreaks?.kinds as readonly string[] | undefined) ?? [];

/** Every break card the real producer raises over `frame`'s window, oldest first (baseline 0: a page mounted before the match). */
export function breakCardsOf(frame: OverlayFrame): OverlayMoment[] {
  return breakCardMoment({ recent: frame.live.recent, baselineSeq: 0, breakCards: clockGoalDesign(frame.sportKey as ClockGoalSport).breakCards, msg: frame.msg });
}

/** `frame` with the LAST break card of its window on air (held), or a thrown premise when none was raised. */
export function onAirBreakCard(frame: OverlayFrame, index = -1): OverlayFrame {
  const cards = breakCardsOf(frame);
  const card = cards.at(index);
  if (card === undefined) throw new Error(`premise: the window raises no break card (${frame.live.recent?.length ?? 0} recent events)`);
  return withMoment(frame, card);
}

/** The frame for `rig` with its last break card on air. */
export function breakFrame(rig: LedgerRig, opts: Group1FrameOpts = {}): OverlayFrame {
  return onAirBreakCard(group1Frame(rig, opts));
}
