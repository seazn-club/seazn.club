// R2006 (owner ruling 2026-10-19, "Option C"): the stored stream preferences as rules — lib/stream-settings.ts.
//
// Expected values come from the RULING and the registry's own declarations, never from the code under test:
//  - "Score is the DEFAULT … 'Camera only' is a small secondary link … When composed is unavailable, Go live streams
//    camera only … the organiser is never blocked." So only an explicit `passthrough` turns the score off, and an
//    unavailable compositor turns it off too.
//  - (Per-sport overlay T7 retired the template rules that stood here — the pick, its refusal and the club's style: a sport has
//    one design, so there is nothing to pick or refuse. T7b retired the delay's: the delay is the server's alone, and what a
//    session copies per kind is stream-start-delay.test.ts's.)
import { describe, expect, it } from "vitest";
import { StreamMode } from "@/server/api-v1/schemas";
import { STAGE_A_START_MODE, effectiveStreamMode, scoreSourceOf } from "@/lib/stream-settings";
import { CaptureScoreSource } from "@/server/api-v1/capture-schemas";

describe("scoreSourceOf — who draws the score, as the capture contracts name it (Stage A, plan Task 2)", () => {
  it("each StreamMode option: the compositor's session is the server's, the camera's is the phone's; every answer is a contract word", () => {
    // Typed from the plan's Global Constraints, never read from the module under test.
    const want: Record<StreamMode, string> = { composed: "server", passthrough: "phone" };
    let checked = 0;
    for (const mode of StreamMode.options) {
      const got = scoreSourceOf(mode);
      expect(got, mode).toBe(want[mode]);
      expect(CaptureScoreSource.options, `${mode}: a contract word`).toContain(got);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("Stage A's start mode is the camera, so a start with no session yet says phone (decision 21)", () => {
    expect(STAGE_A_START_MODE).toBe("passthrough");
    expect(scoreSourceOf(STAGE_A_START_MODE)).toBe("phone");
  });
});

describe("effectiveStreamMode — the score is the default; only Camera only or an unavailable compositor turns it off", () => {
  it("every stored value (each StreamMode option and never-chosen null) × composed available or not", () => {
    // The ruling, as a table keyed on the stored choice: what the organiser chose, and what the deployment can run.
    const ruling = (stored: string | null, available: boolean): string =>
      stored === "passthrough" ? "passthrough" : available ? "composed" : "passthrough";
    const storedValues: (StreamMode | null)[] = [null, ...StreamMode.options];
    let checked = 0;
    for (const stored of storedValues) {
      for (const available of [true, false]) {
        expect(effectiveStreamMode(stored, available), `stored ${stored} × available ${available}`).toBe(ruling(stored, available));
        checked++;
      }
    }
    console.log(`stream mode cells checked: ${checked}`);
    expect(checked).toBe(storedValues.length * 2);
    expect(checked).toBeGreaterThan(0);
  });

  it("the default differs from both constants: never-chosen streams the score when available and the camera when not", () => {
    // A case where the right answer differs from either wrong constant (AGENTS.md class 19).
    expect(effectiveStreamMode(null, true)).toBe("composed");
    expect(effectiveStreamMode(null, false)).toBe("passthrough");
  });
});
