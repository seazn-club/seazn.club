// Per-sport overlay group 3 H3 (R18) — `OverlayLiveData.carrom`: the match's target, board cap and best-of, off the folded state's cfg
// at PROJECT time (no cache-shape change), carrom only.
//
// No DB: the wire is the loader's own assembly minus I/O (`wireOf`: `foldOverlay` -> the window -> `projectOverlayLiveData`).
// Expected values are the engine's: the variants are the module's own, the numbers the parse of the module's own cfg declaration
// (`CarromCfg`), never typed here. Anti-vacuity: every sweep counts. Empty case first.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { CarromCfg, carrom } from "@seazn/engine/sports/carrom";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { FoldedFixture } from "@/server/engine-db/fold";
import { projectOverlayLiveData } from "../project";
import { AWAY, HOME, PERSON_LEDGERS, newLedger } from "./_ledgers";
import { adjust, bankBoard, carromRig, generatorRigs } from "./_carrom-rig";
import { wireOf } from "./_wire";

const expectedBlock = (raw: unknown) => {
  const cfg = CarromCfg.parse(raw);
  return { gameTo: cfg.gameTo, maxBoards: cfg.maxBoards, bestOf: cfg.bestOf };
};

describe("`carrom` on the wire — the empty cases first", () => {
  it("EMPTY CASE: every OTHER registry sport's wire has no `carrom` key (counted over the registry)", () => {
    let checked = 0;
    for (const m of builtinModules.filter((mod) => mod.key !== "carrom")) {
      const build = PERSON_LEDGERS[m.key];
      expect(build, `premise: a ledger for ${m.key}`).toBeDefined();
      const wire = wireOf(build!().rig);
      expect(wire.status, `premise: ${m.key} projected`).toEqual(expect.any(String));
      expect("carrom" in wire, `${m.key}: no carrom key`).toBe(false);
      checked++;
    }
    expect(checked).toBe(builtinModules.length - 1);
    expect(checked).toBeGreaterThan(0);
  });

  it("a carrom fixture with NO fold (no events yet) carries no `carrom` key: the cfg lives in the folded state", () => {
    const wire = projectOverlayLiveData({
      row: { status: "scheduled", summary: null, outcome: null, last_seq: null },
      folded: null,
      venueTz: "UTC",
      sportKey: "carrom",
    });
    expect("carrom" in wire).toBe(false);
  });

  it("a carrom state under ANOTHER sport's key carries none (the gate is the loader's sport, not a guess at the state's shape)", () => {
    const folded = carromRig().fold();
    const wire = projectOverlayLiveData({
      row: { status: "in_play", summary: folded.summary as OverlayLiveData["summary"], outcome: null, last_seq: folded.lastSeq },
      folded,
      venueTz: "UTC",
      sportKey: "generic",
    });
    expect("carrom" in wire).toBe(false);
    // And the positive pair: the same state under its own key carries it.
    const own = projectOverlayLiveData({
      row: { status: "in_play", summary: folded.summary as OverlayLiveData["summary"], outcome: null, last_seq: folded.lastSeq },
      folded,
      venueTz: "UTC",
      sportKey: "carrom",
    });
    expect(own.carrom).toEqual(expectedBlock({}));
  });
});

describe("`carrom` on the wire — the match's numbers are the cfg's", () => {
  it("every variant the module declares reads its own target, board cap and best-of (counted against `carrom.variants`)", () => {
    const variants = Object.entries(carrom.variants as Record<string, unknown>);
    let checked = 0;
    const targets = new Set<number>();
    for (const [variant, raw] of variants) {
      const wire = wireOf(variantRig(variant));
      expect(wire.carrom, variant).toEqual(expectedBlock(raw));
      targets.add(wire.carrom!.gameTo);
      checked++;
    }
    expect(checked, "anti-vacuity: the module declares variants").toBe(variants.length);
    expect(checked).toBeGreaterThan(1);
    expect(targets.size, "the variants differ in the target, so a stuck default would be seen").toBeGreaterThan(1);
  });

  it("each number is its own: gameTo, maxBoards and bestOf are all different, so no field is read from another's key", () => {
    const raw = { gameTo: 21, maxBoards: 6, bestOf: 5, queenCapAt: 18 };
    const wire = wireOf(carromRig(raw));
    expect(wire.carrom).toEqual({ gameTo: 21, maxBoards: 6, bestOf: 5 });
    expect(wire.carrom).toEqual(expectedBlock(raw));
    expect(new Set(Object.values(wire.carrom!)).size, "premise: three different numbers").toBe(3);
  });

  it("the block is the cfg's at EVERY point of a played ledger (a board, an adjustment, a closed game, a decided match) and survives the cache's JSON round trip", () => {
    let points = 0;
    for (const rig of generatorRigs(6)) {
      for (let lastSeq = 1; lastSeq <= rig.events.length; lastSeq++) {
        const wire = wireOf(rig, { lastSeq });
        expect(wire.carrom, `seq ${lastSeq}`).toEqual(expectedBlock({}));
        expect(JSON.parse(JSON.stringify(wire.carrom))).toEqual(wire.carrom);
        points++;
      }
    }
    expect(points, "anti-vacuity: wire reads checked").toBeGreaterThan(0);
  });

  it("a cfg the engine's schema would refuse states no carrom block at all: a missing cfg, a zero or fractional or string number", () => {
    const state = (cfg: unknown) => ({ summary: null, outcome: null, state: { cfg }, active: [], lastSeq: 1 }) as unknown as FoldedFixture;
    const project = (cfg: unknown) =>
      projectOverlayLiveData({ row: { status: "in_play", summary: null, outcome: null, last_seq: 1 }, folded: state(cfg), venueTz: "UTC", sportKey: "carrom" });
    const good = { gameTo: 25, maxBoards: 8, bestOf: 3 };
    expect(project(good).carrom, "premise: the good cfg is carried").toEqual(good);
    let refused = 0;
    for (const bad of [null, undefined, 7, "cfg", {}, { ...good, gameTo: 0 }, { ...good, maxBoards: 2.5 }, { ...good, bestOf: "3" }, { ...good, gameTo: -1 }]) {
      expect("carrom" in project(bad), JSON.stringify(bad)).toBe(false);
      refused++;
    }
    expect(refused).toBe(9);
  });
});

describe("`carrom` on the wire — through a played ledger, the person ids stay off the whole wire (R38)", () => {
  it("a board with a breaker and a queen coverer, and a penalised person: no seeded id anywhere in the wire; the queen coverer's NAME is on the board's event", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 4, { queenTo: HOME, breaker: "H-p1", queenBy: "H-p2" });
    adjust(rig, AWAY, 1, { reason: "foul", person: "A-p1", offendingEntrantId: HOME });
    // Consent stand-in that names WITHOUT quoting the id (the default stand-in writes `Player <id>`, which would hide a leak).
    const personOf = (id: unknown) => (typeof id === "string" ? { name: id.startsWith("H") ? "Hana Okafor" : "Abe Mensah", masked: false } : undefined);
    const wire = wireOf(rig, { personOf });
    const text = JSON.stringify(wire);
    for (const id of ["H-p1", "H-p2", "A-p1"]) {
      expect(JSON.stringify(rig.summary()), `premise: ${id} is in the engine's summary`).toContain(id);
      expect(text, `${id} on the carrom wire`).not.toContain(id);
    }
    expect(wire.recent?.find((e) => e.type === "carrom.board.summary")?.payload.person?.name).toBe("Hana Okafor");
    expect(wire.recent?.find((e) => e.type === "carrom.game.adjust")?.payload).toMatchObject({ side: 1, delta: 1, offender: 0, person: { name: "Abe Mensah" } });
    const detail = wire.summary?.detail as { games: { boards: Record<string, unknown>[] }[]; penalties?: Record<string, unknown>[] };
    expect(detail.games[0]!.boards, "the board entry survives").toHaveLength(1);
    expect(detail.penalties).toEqual([{ side: "away", delta: 1 }]);
  });
});

/** A started carrom ledger under the named variant. */
function variantRig(variant: string) {
  const rig = newLedger("carrom", { variant });
  rig.add("core.start", {});
  return rig;
}
