// W7a app PR B Task 12 fix round 1 (ruling C1): the matrix's americano twin copies two product rules it cannot import (they sit behind the app's `@/` alias, which
// tools/matrix does not resolve). This test holds each copy to the product's own function, over a table that covers every branch.
import { EngineError, timeCallAdmitted } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { describe, expect, it } from "vitest";
import { productLateJoinRound, productTimeGuard } from "../../../../../tools/matrix/lib/model/americano-product-copies";
import { lateJoinRound, redrawFromRound } from "../americano-redraw";
import { timeCallRefusalReason, timeCalledRefusal } from "../time-called-policy";

const R = (round_no: number, started: boolean) => ({ round_no, started });
const SHAPES: readonly (readonly { round_no: number; started: boolean }[])[] = [
  [],
  [R(1, false), R(1, false)],
  [R(1, true), R(1, false), R(2, false)],
  [R(1, true), R(1, true), R(2, false), R(3, false)],
  [R(1, false), R(2, true), R(3, false)],
  [R(1, true), R(2, true), R(3, true)],
];

describe("matrix americano twin: copied product rules, held to the product", () => {
  it("RB7-O5 RB7-O7 the late-join round is the product's lateJoinRound for both modes, over every shape (counted)", () => {
    let judged = 0;
    for (const rows of SHAPES) for (const mode of ["americano", "mexicano"] as const) {
      expect(productLateJoinRound(mode, rows), `${mode} ${JSON.stringify(rows)}`).toBe(lateJoinRound(mode, rows));
      judged++;
    }
    for (const rows of SHAPES) expect(productLateJoinRound("americano", rows)).toBe(redrawFromRound(rows));
    expect(judged).toBe(SHAPES.length * 2);
  });

  it("RB7-T1 RB7-T2 RB7-T5 the Time guard is the product's: timeCallRefusalReason before the fold, timeCalledRefusal for the engine's refusal after a Time (counted)", () => {
    const sports = ["badminton", "tennis"];
    let judged = 0;
    for (const sport of sports) for (const timed of [true, false]) for (const status of ["scheduled", "in_play", "decided"]) {
      const cfg = timed ? { timed: true } : {};
      const module = sportModuleOf(sport);
      const want = timeCallRefusalReason({ stageKind: "americano", module, cfg, fixtureStatus: status });
      const got = productTimeGuard({ admitted: timeCallAdmitted(module, cfg), status, eventType: "core.time_called", hasTimeCall: false });
      expect(got, `${sport} timed=${timed} ${status}`).toBe(want);
      judged++;
    }
    // After a Time: the engine refuses with ALREADY_DECIDED time_called_final, and the app answers `time_called` for ANY candidate.
    const engineRefusal = new EngineError("ALREADY_DECIDED", "decided", { reason: "time_called_final" });
    for (const candidate of ["core.score", "core.time_called", "core.forfeit"]) {
      expect(timeCalledRefusal(engineRefusal, "f1", candidate)?.extra).toMatchObject({ reason: "time_called" });
      expect(productTimeGuard({ admitted: true, status: "decided", eventType: candidate, hasTimeCall: true })).toBe("time_called");
      judged++;
    }
    expect(judged).toBe(sports.length * 2 * 3 + 3);
  });
});

function sportModuleOf(key: string): Parameters<typeof timeCallAdmitted>[0] {
  const m = builtinModules.find((x) => x.key === key);
  if (m === undefined) throw new Error(`no sport module ${key}`);
  return m as never;
}
