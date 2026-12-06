// Per-sport overlay group 3 H2 (R18, R41, R47) — `OverlayLiveData.chess`: the family and the time control, off the folded
// state's cfg at PROJECT time (no cache-shape change), with the control's catalogue key computed on the SERVER (C8).
//
// No DB: the wire is the loader's own assembly minus I/O (`wireOf`: `foldOverlay` -> the window -> `projectOverlayLiveData`).
// Expected values are the engine's and the catalogue's: the variant keys are the module's own `variants`, a clock is the
// catalogue entry's own numbers, the key is `SHIP1_TIME_CONTROLS`'. Anti-vacuity: every sweep counts. Empty case first.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { boardgame } from "@seazn/engine/sports/boardgame";
import { SHIP1_TIME_CONTROLS, findTimeControl } from "@/server/external-play/time-controls";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { FoldedFixture } from "@/server/engine-db/fold";
import { projectOverlayLiveData } from "../project";
import { PERSON_LEDGERS, newLedger } from "./_ledgers";
import { wireOf } from "./_wire";

const chessRig = (cfg: Record<string, unknown>) => {
  const rig = newLedger("boardgame", { cfg });
  rig.add("core.start", {});
  return rig;
};

describe("`chess` on the wire — the empty cases first", () => {
  it("EMPTY CASE: every OTHER registry sport's wire has no `chess` key (counted over the registry)", () => {
    let checked = 0;
    for (const m of builtinModules.filter((mod) => mod.key !== "boardgame")) {
      const build = PERSON_LEDGERS[m.key];
      expect(build, `premise: a ledger for ${m.key}`).toBeDefined();
      const wire = wireOf(build!().rig);
      expect(wire.status, `premise: ${m.key} projected`).toEqual(expect.any(String));
      expect("chess" in wire, `${m.key}: no chess key`).toBe(false);
      checked++;
    }
    expect(checked).toBe(builtinModules.length - 1);
    expect(checked).toBeGreaterThan(0);
  });

  it("a chess fixture with NO fold (no events yet) carries no `chess` key: the cfg lives in the folded state", () => {
    const folded = projectOverlayLiveData({
      row: { status: "scheduled", summary: null, outcome: null, last_seq: null },
      folded: null,
      venueTz: "UTC",
      sportKey: "boardgame",
    });
    expect("chess" in folded).toBe(false);
  });

  it("a chess state under ANOTHER sport's key carries none (the gate is the loader's sport, not a guess at the state's shape)", () => {
    const rig = chessRig({ variant: "rapid", clock: { base: 600, increment: 5 } });
    const folded = rig.fold();
    const wire = projectOverlayLiveData({
      row: { status: "in_play", summary: folded.summary as OverlayLiveData["summary"], outcome: null, last_seq: folded.lastSeq },
      folded,
      venueTz: "UTC",
      sportKey: "generic",
    });
    expect("chess" in wire).toBe(false);
  });
});

describe("`chess` on the wire — the family and the control", () => {
  it("every variant the module declares reads as its own family (counted against `boardgame.variants`)", () => {
    const variants = Object.keys(boardgame.variants as object);
    let checked = 0;
    for (const variant of variants) {
      const wire = wireOf(chessRig({ variant }));
      expect(wire.chess?.variant, variant).toBe(variant);
      expect(wire.chess?.control, `${variant}: no clock configured`).toBeNull();
      expect(wire.chess?.controlKey, `${variant}: no clock configured`).toBeNull();
      checked++;
    }
    expect(checked, "anti-vacuity: the module declares variants").toBe(variants.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("every catalogue control reads as its own key, with the clock the division stores (counted against SHIP1_TIME_CONTROLS)", () => {
    let checked = 0;
    for (const tc of SHIP1_TIME_CONTROLS) {
      const wire = wireOf(chessRig({ variant: "rapid", clock: { base: tc.limitSeconds, increment: tc.incrementSeconds } }));
      expect(wire.chess, tc.key).toEqual({
        variant: "rapid",
        control: { base: tc.limitSeconds, increment: tc.incrementSeconds },
        controlKey: tc.key,
      });
      // The key is the catalogue's own answer for the stored clock (one authority), not a string built here.
      expect(wire.chess?.controlKey).toBe(findTimeControl({ base: tc.limitSeconds, increment: tc.incrementSeconds })?.key);
      checked++;
    }
    expect(checked).toBe(SHIP1_TIME_CONTROLS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("a clock the catalogue does not hold keeps its numbers and has NO key; a delay clock keeps its delay and has no key", () => {
    const longGame = wireOf(chessRig({ clock: { base: 5400, increment: 30 } })).chess;
    expect(longGame).toEqual({ variant: "classical", control: { base: 5400, increment: 30 }, controlKey: null });
    const delay = wireOf(chessRig({ clock: { base: 5400, delay: 30 } })).chess;
    expect(delay).toEqual({ variant: "classical", control: { base: 5400, delay: 30 }, controlKey: null });
  });

  it("the block survives the cache's JSON round trip unchanged (nothing in it is a Map, a Date or an undefined that the cache drops)", () => {
    const chess = wireOf(chessRig({ variant: "blitz", clock: { base: 180, increment: 2 } })).chess;
    expect(JSON.parse(JSON.stringify(chess))).toEqual(chess);
    expect(chess?.controlKey).toBe("3+2");
  });

  it("a cfg the engine's schema would refuse (an unknown family) states no chess at all; a refused CLOCK is no control", () => {
    const state = (cfg: unknown) =>
      ({ summary: null, outcome: null, state: { cfg }, active: [], lastSeq: 1 }) as unknown as FoldedFixture;
    const project = (cfg: unknown) =>
      projectOverlayLiveData({
        row: { status: "in_play", summary: null, outcome: null, last_seq: 1 },
        folded: state(cfg),
        venueTz: "UTC",
        sportKey: "boardgame",
      });
    expect("chess" in project({ variant: "bullet", clock: { base: 600 } }), "an unknown family").toBe(false);
    expect("chess" in project(null), "no cfg").toBe(false);
    expect(project({ variant: "rapid", clock: { base: "ten minutes" } }).chess, "a refused clock").toEqual({ variant: "rapid", control: null, controlKey: null });
    expect(project({ variant: "rapid", clock: { base: 600, increment: -1 } }).chess, "a negative increment").toEqual({ variant: "rapid", control: null, controlKey: null });
  });
});

describe("`chess` on the wire — through a played ledger, the person ids stay off the whole wire (R38)", () => {
  it("a result with a winner's person and a pairing card with both players: no seeded id anywhere in the wire, the colour and board still in `summary.detail`", () => {
    const rig = chessRig({ variant: "classical", clock: { base: 900, increment: 10 } });
    rig.add("boardgame.pairing", { white: "A", homePerson: "H-p1", awayPerson: "A-p1", board: 5 });
    rig.add("boardgame.result", { winner: "A", method: "resign", winnerPerson: "A-p1" });
    const wire = wireOf(rig);
    const text = JSON.stringify(wire);
    for (const id of ["H-p1", "A-p1"]) {
      expect(JSON.stringify(rig.summary()), `premise: ${id} is in the engine's summary`).toContain(id);
      expect(text, `${id} on the chess wire`).not.toContain(id);
    }
    const detail = wire.summary?.detail as Record<string, unknown>;
    expect(detail.board).toBe(5);
    expect(detail.colorOfHome, "White was the AWAY side").toBe("B");
    expect(detail.method).toBe("resign");
    expect(wire.chess?.controlKey).toBe("15+10");
  });
});
