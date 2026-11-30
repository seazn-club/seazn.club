// The overlay's phase on every host (per-sport overlay T2, spec §6.3a). The expected phases and scenes are typed from
// the spec's table, quoted here, never read back from `overlayPhaseFor`:
//
//   | Phase        | Compositor                         | Phone, OBS, YoloBox (`browser`)                        |
//   | starting     | programme phase `waiting` (today)  | fixture not yet live (scheduled / warming)             |
//   | live         | `live` / `frozen`                  | fixture live                                           |
//   | reconnecting | programme phase `reconnecting`     | live module health `stale` while the fixture is live   |
//   | final        | programme phase `final`            | fixture ended, after the Result slate's hold           |
//
// with §9's two notes: the hold is `RESULT_TO_FINAL_MS` = 60 s (R17), and Reconnecting needs a joined channel that went
// stale (C4: a page that never joined shows the score). `sceneFor` (unchanged) turns the phase into the scene; the
// expected scene per phase is the scene table of `overlay-scenes.ts`, typed below.
import { describe, expect, it } from "vitest";
import type { ProgrammePhaseWire } from "@/lib/relay-phase";
import { sceneFor } from "../../overlay-scene";
import type { SceneId } from "../../overlay-scenes";
import type { SlateState } from "../../overlay-slate";
import { RESULT_TO_FINAL_MS, endedForMsOf, nextEndedSince, overlayPhaseFor, type OverlayPhaseInput } from "../phase";

const HOLD = 60_000; // R17, the owner's "60s ok" — typed, not read from the module
const SCENE_OF: Record<string, SceneId | null> = {
  null: null,
  waiting: "starting",
  live: null,
  frozen: null,
  reconnecting: "reconnecting",
  final: "final",
};

type SlateRow = "warming" | "live" | "ended-held" | "ended-not-held";
const SLATES: SlateRow[] = ["warming", "live", "ended-held", "ended-not-held"];
const HEALTHS = ["loading", "ready", "stale"] as const;
const CHANNELS = ["none", "joined", "lost"] as const;
const PROGRAMME: (ProgrammePhaseWire | null)[] = [null, "waiting", "live", "reconnecting", "final"];

function slateOf(row: SlateRow): { slate: SlateState; endedForMs: number | null } {
  if (row === "ended-held") return { slate: "ended", endedForMs: HOLD };
  if (row === "ended-not-held") return { slate: "ended", endedForMs: HOLD - 1 };
  return { slate: row, endedForMs: null };
}

/** The spec's right-hand column, typed. */
function expectedBrowserSide(row: SlateRow, health: (typeof HEALTHS)[number], channel: (typeof CHANNELS)[number]): ProgrammePhaseWire {
  if (row === "warming") return "waiting";
  if (row === "ended-held") return "final";
  if (row === "ended-not-held") return "live";
  return health === "stale" && channel !== "none" ? "reconnecting" : "live";
}

describe("the phase table (§6.3a)", () => {
  it("every host × slate × health × channel (× programme phase on the compositor) answers the spec's phase and scene", () => {
    let count = 0;
    for (const host of ["phone", "browser"] as const) {
      for (const row of SLATES)
        for (const health of HEALTHS)
          for (const channel of CHANNELS) {
            // A non-compositor host never reads the programme phase: feed it one that would differ.
            const input: OverlayPhaseInput = { host, programmePhase: "final", health, channel, ...slateOf(row) };
            const want = expectedBrowserSide(row, health, channel);
            const got = overlayPhaseFor(input);
            expect(got, `${host} ${row} ${health} ${channel}`).toBe(want);
            expect(sceneFor(got, input.slate).scene, `${host} ${row} ${health} ${channel}: scene`).toBe(SCENE_OF[String(want)]);
            count += 1;
          }
    }
    for (const row of SLATES)
      for (const health of HEALTHS)
        for (const channel of CHANNELS)
          for (const programmePhase of PROGRAMME) {
            const input: OverlayPhaseInput = { host: "compositor", programmePhase, health, channel, ...slateOf(row) };
            const got = overlayPhaseFor(input);
            expect(got, `compositor ${row} ${health} ${channel} ${programmePhase}`).toBe(programmePhase);
            expect(sceneFor(got, input.slate).scene).toBe(SCENE_OF[String(programmePhase)]);
            count += 1;
          }
    expect(count, "2·4·3·3 + 4·3·3·5 (M9)").toBe(2 * 4 * 3 * 3 + 4 * 3 * 3 * 5);
    expect(count).toBe(252);
  });

  it("the hold is the owner's 60 s", () => {
    expect(RESULT_TO_FINAL_MS).toBe(HOLD);
  });

  it("59 999 ms into the Result is still live; 60 000 is final (phone and browser)", () => {
    for (const host of ["phone", "browser"] as const) {
      const at = (endedForMs: number) =>
        overlayPhaseFor({ host, programmePhase: null, slate: "ended", health: "ready", channel: "joined", endedForMs });
      expect(at(HOLD - 1), host).toBe("live");
      expect(at(HOLD), host).toBe("final");
    }
  });

  it("a page MOUNTED on an ended fixture is held at once; one that saw it end is not (the pair)", () => {
    const mounted = nextEndedSince(null, "ended", 5_000, true);
    const seen = nextEndedSince(null, "ended", 5_000, false);
    const phase = (since: number | null) =>
      overlayPhaseFor({ host: "phone", programmePhase: null, slate: "ended", health: "ready", channel: "joined", endedForMs: endedForMsOf(since, 5_000) });
    expect(phase(mounted)).toBe("final");
    expect(phase(seen)).toBe("live");
  });

  it("leaving ended resets the hold (M12); staying ended keeps its start", () => {
    expect(nextEndedSince(1_000, "live", 9_000, false)).toBeNull();
    expect(nextEndedSince(1_000, "warming", 9_000, false)).toBeNull();
    expect(nextEndedSince(1_000, "ended", 9_000, false), "the hold runs from the first sight").toBe(1_000);
    expect(nextEndedSince(-Infinity, "ended", 9_000, false)).toBe(-Infinity);
    expect(endedForMsOf(null, 9_000)).toBeNull();
  });

  it("a live slate is never final, whatever hold is passed in (the slate gates the hold)", () => {
    for (const host of ["phone", "browser"] as const)
      for (const endedForMs of [HOLD, 10 * HOLD, Infinity])
        expect(overlayPhaseFor({ host, programmePhase: null, slate: "live", health: "ready", channel: "joined", endedForMs }), `${host} ${endedForMs}`).toBe("live");
  });

  it("an ended slate whose hold has not started yet (null) is not held", () => {
    expect(overlayPhaseFor({ host: "browser", programmePhase: null, slate: "ended", health: "ready", channel: "joined", endedForMs: null })).toBe("live");
  });

  it("Review Focus 2: browser, live, stale, channel none → no scene (a page that never joined shows the score)", () => {
    const phase = overlayPhaseFor({ host: "browser", programmePhase: null, slate: "live", health: "stale", channel: "none", endedForMs: null });
    expect(phase).toBe("live");
    expect(sceneFor(phase, "live").scene).toBeNull();
    // The pair: the same page after a join that went stale.
    expect(overlayPhaseFor({ host: "browser", programmePhase: null, slate: "live", health: "stale", channel: "lost", endedForMs: null })).toBe("reconnecting");
  });
});

/** The core's pipeline on a timeline: each `[t, slate]` is a render the core sees (the first is the mount), then the
 *  phase at `at`. The hold runs through `nextEndedSince` + `overlayPhaseFor`, the two pieces the core composes. */
function phaseAt(host: "phone" | "browser", script: [number, SlateState][], at: number): ProgrammePhaseWire | null {
  let since: number | null = null;
  let slate: SlateState = "warming";
  script.forEach(([t, s], i) => {
    if (t > at) return;
    since = nextEndedSince(since, s, t, i === 0);
    slate = s;
  });
  return overlayPhaseFor({ host, programmePhase: null, slate, health: "ready", channel: "joined", endedForMs: endedForMsOf(since, at) });
}

describe("R40, Result → Final under undo (phone first, then browser)", () => {
  const T0 = 10_000; // the first decide
  let rows = 0;
  for (const host of ["phone", "browser"] as const) {
    it(`${host}: an undo 30 s into the hold → live, and still live at the first decide + 60 s (pair: no undo → final)`, () => {
      const undone: [number, SlateState][] = [[0, "live"], [T0, "ended"], [T0 + 30_000, "live"]];
      const kept: [number, SlateState][] = [[0, "live"], [T0, "ended"]];
      expect(phaseAt(host, undone, T0 + 30_000)).toBe("live");
      expect(phaseAt(host, undone, T0 + HOLD), "the hold is cancelled").toBe("live");
      expect(phaseAt(host, kept, T0 + HOLD), "the pair").toBe("final");
      rows += 1;
    });

    it(`${host}: an undo after Final → live (pair: no undo → stays final)`, () => {
      const undone: [number, SlateState][] = [[0, "live"], [T0, "ended"], [T0 + HOLD + 10_000, "live"]];
      const kept: [number, SlateState][] = [[0, "live"], [T0, "ended"]];
      expect(phaseAt(host, undone, T0 + HOLD + 5_000)).toBe("final");
      expect(phaseAt(host, undone, T0 + HOLD + 10_000)).toBe("live");
      expect(phaseAt(host, kept, T0 + HOLD + 10_000)).toBe("final");
      rows += 1;
    });

    it(`${host}: a re-decide after an undo → final at the RE-DECIDE + 60 s, not at the first decide + 60 s (differential)`, () => {
      const redecide = T0 + 40_000;
      const script: [number, SlateState][] = [[0, "live"], [T0, "ended"], [T0 + 30_000, "live"], [redecide, "ended"]];
      expect(phaseAt(host, script, T0 + HOLD), "the first decide's hold is gone").toBe("live");
      expect(phaseAt(host, script, redecide + HOLD - 1)).toBe("live");
      expect(phaseAt(host, script, redecide + HOLD), "the re-decide holds its own 60 s").toBe("final");
      rows += 1;
    });
  }

  it("every row ran on both hosts", () => {
    expect(rows, "3 rows × phone, browser").toBe(6);
  });
});
