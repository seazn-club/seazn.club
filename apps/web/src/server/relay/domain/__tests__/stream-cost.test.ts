// What one stream costs in Seazn credits, by its path (design 2026-12-06 §6, as amended by Q4 and the PR 4 D1 rulings). PURE.
//
// Where the expected values come from, never from the module under test:
//   - the cost of each path is the design's table, typed here: a stream to the organiser's own channel costs one credit per match,
//     and nothing while the competition holds an Event Pass (Q4 widened "YouTube" to every own-channel kind); a Seazn-hosted stream
//     costs one credit on every plan, pass included; a composed stream (the overlay drawn on Seazn's servers) costs one credit on
//     every plan, pass included (D1 ruling 5, owner to confirm);
//   - the destination kinds are the API's declaration (`StreamTargetKind`, the same six V541's kind check holds), and which of them
//     is the organiser's own channel is the design's: every kind but `seazn` (V577 §2's comment names the same five).
// There is no OBS path: Seazn starts no session for OBS (design §6), so nothing would ever ask its cost (D1 ruling 4).
import { describe, expect, expectTypeOf, it } from "vitest";
import { StreamTargetKind } from "@/server/api-v1/schemas/streaming";
import { streamCost, streamCostTable, streamPathOf, type DestinationKind, type StreamPath } from "../stream-cost";

/** The design's answer for each destination kind on a passthrough (camera) stream. Typed over the API's kinds, so a seventh kind
 *  fails to compile here until someone decides what it costs. */
const DESIGN_PATH: Record<StreamTargetKind, StreamPath> = {
  youtube: "own_channel", facebook: "own_channel", twitch: "own_channel", kick: "own_channel", custom_rtmp: "own_channel", seazn: "seazn",
};

/** Design §6 as amended: [path, ownChannelFree, credits, reason]. */
const DESIGN_COST: ReadonlyArray<readonly [StreamPath, boolean, 0 | 1, "event_pass" | "per_match"]> = [
  ["own_channel", false, 1, "per_match"],
  ["own_channel", true, 0, "event_pass"],
  ["seazn", false, 1, "per_match"],
  ["seazn", true, 1, "per_match"],
  ["composed", false, 1, "per_match"],
  ["composed", true, 1, "per_match"],
];

describe("stream cost — the design §6 table", () => {
  it("every path × ownChannelFree costs what the design says (checked=6)", () => {
    let checked = 0;
    for (const [path, ownChannelFree, credits, reason] of DESIGN_COST) {
      expect(streamCost(path, { ownChannelFree }), `${path}, ownChannelFree ${ownChannelFree}`).toEqual({ credits, reason });
      checked++;
    }
    console.log(`stream cost: path x ownChannelFree checked=${checked}`);
    expect(checked).toBe(6);
  });

  it("only the own channel is ever free, and only with own_channel_free: the waiver moves nothing else", () => {
    const free = DESIGN_COST.filter(([, , credits]) => credits === 0);
    expect(free, "anti-vacuity: the design has exactly one free cell").toHaveLength(1);
    for (const path of ["seazn", "composed"] as const) {
      expect(streamCost(path, { ownChannelFree: true }), path).toEqual(streamCost(path, { ownChannelFree: false }));
    }
  });

  // Quick match streaming (spec 2026-12-27 §7): a guest's trial is free on Seazn's own hosting and nowhere else.
  it("a trial is free on seazn alone; on every other path, and for anyone who is not a trial, the table answers (checked=12)", () => {
    let checked = 0;
    for (const [path, ownChannelFree, credits, reason] of DESIGN_COST) {
      const want = path === "seazn" ? { credits: 0, reason: "trial" } : { credits, reason };
      expect(streamCost(path, { ownChannelFree, trial: true }), `trial on ${path}, ownChannelFree ${ownChannelFree}`).toEqual(want);
      expect(streamCost(path, { ownChannelFree, trial: false }), `no trial on ${path}`).toEqual({ credits, reason });
      checked += 2;
    }
    expect(checked).toBe(12);
  });

  it("a path outside the table is refused by name, never priced", () => {
    expect(() => streamCost("obs" as never, { ownChannelFree: true })).toThrow(/streamCost: no cost for path "obs"/);
    expect(() => streamCost(undefined as never, { ownChannelFree: false })).toThrow(/streamCost: no cost for path/);
    expect(() => streamCost("obs" as never, { ownChannelFree: false, trial: true }), "a trial prices no unknown path either").toThrow(/streamCost: no cost for path "obs"/);
  });
});

describe("stream path — what a session streams through", () => {
  it("the domain's destination kinds are exactly the API's StreamTargetKind (the six V541 holds)", () => {
    expectTypeOf<DestinationKind>().toEqualTypeOf<StreamTargetKind>();
    expect(StreamTargetKind.options, "anti-vacuity: the API declares six kinds").toHaveLength(6);
    expect(Object.keys(DESIGN_PATH).sort()).toEqual([...StreamTargetKind.options].sort());
  });

  it("a passthrough (camera) stream's path is its destination's: five own-channel kinds and Seazn (checked=6)", () => {
    let checked = 0;
    for (const kind of StreamTargetKind.options) {
      expect(streamPathOf({ mode: "passthrough", targetKind: kind }), kind).toBe(DESIGN_PATH[kind]);
      checked++;
    }
    console.log(`stream path: passthrough x kind checked=${checked}`);
    expect(checked).toBe(6);
    expect(StreamTargetKind.options.filter((k) => DESIGN_PATH[k] === "own_channel"), "the design's own channels").toEqual([
      "youtube", "facebook", "twitch", "kick", "custom_rtmp",
    ]);
  });

  // A composed stream draws its overlay on Seazn's servers, whatever its destination: to an own channel it is `composed`. To Seazn it is
  // `seazn`, the destination's own cost: a Seazn-hosted match costs a credit on every plan, so a composed one there must too, even
  // if the composed row is ever made free.
  it("a composed stream is `composed` on every own channel and `seazn` on Seazn (checked=6)", () => {
    let checked = 0;
    for (const kind of StreamTargetKind.options) {
      expect(streamPathOf({ mode: "composed", targetKind: kind }), kind).toBe(kind === "seazn" ? "seazn" : "composed");
      checked++;
    }
    console.log(`stream path: composed x kind checked=${checked}`);
    expect(checked).toBe(6);
  });

  it("a kind outside the six is refused by name, never treated as an own channel", () => {
    expect(() => streamPathOf({ mode: "passthrough", targetKind: "linkedin" as never })).toThrow(/streamPathOf: no path for destination kind "linkedin"/);
    expect(() => streamPathOf({ mode: "composed", targetKind: "linkedin" as never })).toThrow(/streamPathOf: no path for destination kind "linkedin"/);
  });
});

// PR 4 D3: the panel and the court sheet are TOLD what each destination costs; they never decide it. The table they are handed is
// the one `streamCost` above, asked once for every (mode, kind). The expected cells are the design's own (`DESIGN_PATH`, `DESIGN_COST`
// above), looked up here, so a path moved to a different row in stream-cost.ts moves the answer and this test reds.
describe("stream cost table — what the UI is told", () => {
  const MODES = ["passthrough", "composed"] as const;
  const designPath = (mode: (typeof MODES)[number], kind: StreamTargetKind): StreamPath =>
    kind === "seazn" ? "seazn" : mode === "composed" ? "composed" : DESIGN_PATH[kind];

  it("every mode x kind x ownChannelFree cell is the design's answer (checked=24)", () => {
    let checked = 0;
    for (const ownChannelFree of [false, true]) {
      const table = streamCostTable({ ownChannelFree });
      for (const mode of MODES) {
        for (const kind of StreamTargetKind.options) {
          const row = DESIGN_COST.find(([path, free]) => path === designPath(mode, kind) && free === ownChannelFree);
          expect(row, `premise: the design prices ${designPath(mode, kind)} with ownChannelFree ${ownChannelFree}`).toBeDefined();
          expect(table[mode][kind], `${mode} ${kind}, ownChannelFree ${ownChannelFree}`).toEqual({ credits: row![2], reason: row![3] });
          checked++;
        }
      }
    }
    console.log(`stream cost table: mode x kind x ownChannelFree checked=${checked}`);
    expect(checked).toBe(24);
  });

  it("holds exactly the two modes and the six kinds - no kind is left unpriced", () => {
    const table = streamCostTable({ ownChannelFree: true });
    expect(Object.keys(table).sort()).toEqual([...MODES].sort());
    for (const mode of MODES) expect(Object.keys(table[mode]).sort(), mode).toEqual([...StreamTargetKind.options].sort());
  });

  it("with a pass only the camera's own-channel kinds are free: the five of them, in the one mode (the differential case)", () => {
    const table = streamCostTable({ ownChannelFree: true });
    const free = MODES.flatMap((mode) => StreamTargetKind.options.filter((k) => table[mode][k].credits === 0).map((k) => `${mode}:${k}`));
    expect(free.sort()).toEqual(["passthrough:custom_rtmp", "passthrough:facebook", "passthrough:kick", "passthrough:twitch", "passthrough:youtube"]);
    expect(StreamTargetKind.options.filter((k) => streamCostTable({ ownChannelFree: false }).passthrough[k].credits === 0), "no pass: nothing is free").toEqual([]);
  });
});
