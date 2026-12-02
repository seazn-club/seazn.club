// The cricket design's one overs rule (`overs.ts`, WBR I3): a WHOLE over reads N.0 wherever a side's overs are drawn out of
// `OverlaySide.sub`; a part over, a line `oversOf` cannot read and no line at all are left as they came.
//
// Every expected value is the ENGINE's scorecard of the same ledger (`total.overs`), the way the strip's and the scenes' suites take
// theirs - the module's summary line (`OverlaySide.sub`) is the INPUT here, and is asserted to differ from the answer where it should
// (a whole over is written bare there), so a rule that did nothing could not pass.
import { describe, expect, it } from "vitest";
import { oversOf, pillOversOf, wholeOversSub } from "../overs";
import { cricketFrame } from "./_cricket-frame";
import { chaseWon } from "./_scene-frames";
import { firstOver } from "./_card-frames";

describe("the cricket overs rule", () => {
  it("a whole over: the engine writes N.0, the model's line writes it bare, and both helpers write the engine's", () => {
    const l = chaseWon();
    const frame = cricketFrame(l);
    const home = frame.model.sides[0]!;
    const engine = l.scorecard().innings[0]!.total.overs;
    expect(engine, "premise: the first innings ran its whole quota").toMatch(/^\d+\.0$/);
    expect(home.sub, "premise: the module's line writes the whole over bare").toBe(`(${engine.replace(/\.0$/, "")})`);
    expect(pillOversOf(home.sub)).toBe(engine);
    expect(wholeOversSub(home.sub)).toBe(`(${engine})`);
  });

  it("a part over is left as the engine wrote it (the positive pair: nothing gets a .0 it does not have)", () => {
    const l = firstOver();
    l.ball({ bat: 0 });
    const frame = cricketFrame(l);
    const side = frame.model.sides[0]!;
    const engine = l.scorecard().innings.at(-1)!.total.overs;
    expect(engine, "premise: a ball into the next over leaves a remainder").toMatch(/^\d+\.[1-9]$/);
    expect(oversOf(side.sub)).toBe(engine);
    expect(pillOversOf(side.sub)).toBe(engine);
    expect(wholeOversSub(side.sub)).toBe(`(${engine})`);
  });

  it("a line that is not one innings' overs, and no line at all, are not guessed at", () => {
    // A line that is not "(overs)" (the strip's own doc names the two-innings "& 80/2" form): the pill draws none, and it stays as it came.
    expect(oversOf("& 80/2")).toBeNull();
    expect(wholeOversSub("& 80/2")).toBe("& 80/2");
    expect(pillOversOf(undefined)).toBeNull();
    expect(wholeOversSub(undefined)).toBeUndefined();
  });
});
