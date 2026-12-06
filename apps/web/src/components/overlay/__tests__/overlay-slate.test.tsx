// The card layer's state machine: `slateStateOf` is the one reader of "warming, ended or live" for an `OverlayModel` (the shared card the file once also covered is gone, H11).
import { describe, expect, it } from "vitest";
import { slateStateOf } from "../overlay-slate";
import { nameLadder, type OverlayModel } from "@/lib/overlay-model";

const BASE_MODEL: OverlayModel = {
  live: true,
  decided: false,
  voided: false,
  header: { context: "overlay.header.live" },
  sides: [
    { short: "MIL", name: "Milton Keynes Rovers", ladder: nameLadder({ id: "x", name: "Milton Keynes Rovers" }, "MIL"), big: "2", led: false, serving: false },
    { short: "NOR", name: "Northbridge Athletic", ladder: nameLadder({ id: "x", name: "Northbridge Athletic" }, "NOR"), big: "1", led: true, serving: false },
  ],
  cellsKind: "none",
  cells: [],
  detail: [],
};

describe("slateStateOf — the three states OverlayModel alone can drive (gap 3: 'signal lost' is not one of them)", () => {
  it("decided ⇒ ended", () => {
    expect(slateStateOf({ ...BASE_MODEL, live: false, decided: true, voided: false })).toBe("ended");
  });

  it("voided ⇒ ended — the OTHER ended path, not the same branch as decided", () => {
    expect(slateStateOf({ ...BASE_MODEL, live: false, decided: false, voided: true })).toBe("ended");
  });

  it("not decided, not voided, not live ⇒ warming", () => {
    expect(slateStateOf({ ...BASE_MODEL, live: false, decided: false, voided: false })).toBe("warming");
  });

  it("live, and neither decided nor voided ⇒ live", () => {
    expect(slateStateOf({ ...BASE_MODEL, live: true, decided: false, voided: false })).toBe("live");
  });

  it("ended is checked BEFORE live — a mutant swapping the branch order changes this", () => {
    expect(slateStateOf({ ...BASE_MODEL, live: true, decided: true, voided: false })).toBe("ended");
  });
});
