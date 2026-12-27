// W7b T7 (RB7-D27, option A "the climb"): where the public ladder draws each open challenge's line. Expected pieces are drawn by hand on
// a ladder of rungs. No sport takes part.
import { describe, expect, it } from "vitest";
import { climbLines } from "../climb-lines";

const challenge = (challenger: number, opponent: number) => ({ challenger: { rung: challenger }, opponent: { rung: opponent } });
/** Rung by rung, as "at lane head": the whole drawing in one comparison. */
const drawn = (challenges: ReturnType<typeof challenge>[]) => {
  const lines = climbLines(challenges);
  return lines && Object.fromEntries([...lines].sort(([a], [b]) => a - b).map(([rung, pieces]) => [rung, pieces.map((p) => [p.at, p.lane, p.head].filter((x) => x !== null).join(" "))]));
};

describe("RB7-D27: the public ladder's lines", () => {
  it("runs from the challenger up to the rung they want, past the ones between", () => {
    expect(drawn([challenge(5, 3)])).toEqual({ 3: ["top 0 arrow"], 4: ["past 0"], 5: ["bottom 0 dot"] });
  });

  it("puts two overlapping challenges in two lanes, and two that only meet on a rung in one", () => {
    expect(drawn([challenge(3, 1), challenge(4, 2)])).toEqual({
      1: ["top 0 arrow"],
      2: ["past 0", "top 1 arrow"],
      3: ["bottom 0 dot", "past 1"],
      4: ["bottom 1 dot"],
    });
    expect(drawn([challenge(3, 1), challenge(5, 3)])).toEqual({ 1: ["top 0 arrow"], 2: ["past 0"], 3: ["bottom 0 dot", "top 0 arrow"], 4: ["past 0"], 5: ["bottom 0 dot"] });
  });

  it("still points at the player challenged when the challenger has climbed past them", () => {
    expect(drawn([challenge(2, 4)])).toEqual({ 2: ["top 0 dot"], 3: ["past 0"], 4: ["bottom 0 arrow"] });
  });

  it("draws three side by side and nothing at all when a fourth would be needed, nor with no challenge", () => {
    const three = [challenge(5, 1), challenge(6, 2), challenge(7, 3)];
    expect(Object.keys(drawn(three)!)).toHaveLength(7);
    expect(drawn([...three, challenge(8, 4)])).toBeNull();
    expect(drawn([])).toBeNull();
  });
});
