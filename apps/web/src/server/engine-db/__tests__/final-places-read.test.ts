// Final places: the READER's failure policy (`readDivisionFinalPlaces`). A page must never 500 over a card - but a lost transaction must not be
// swallowed into "no card" either. The line is drawn by the error's kind:
//   - an EngineError (the engine refusing a stage's stored rows; it ALSO carries a string `code`, which is exactly what `isDriverError` keys on, so
//     the policy has to test for the class FIRST), or any plain Error, leaves that stage's card off, logs once, and the other stages still read;
//   - a driver error (a PostgresError, or anything with a string `code`) is rethrown: the transaction is already lost.
// Both directions are tested, over a division of two bracket stages so that "the other stage still reads" is witnessed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EngineError } from "@seazn/engine/core";
import postgres from "postgres";

const warn = vi.fn();
vi.mock("@/server/logger", () => ({ log: { warn: (...a: unknown[]) => warn(...a), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

/** What each stage's stored-rows read does, by stage id; set per test. */
const behaviour = new Map<string, () => unknown>();
vi.mock("@/server/engine-db/competition/stage-inputs", () => ({
  loadStageInputs: async (_tx: unknown, stageId: string) => {
    const act = behaviour.get(stageId);
    if (act === undefined) throw new Error(`test: no behaviour for ${stageId}`);
    return act();
  },
}));
vi.mock("@/server/engine-db/competition/bracket-stage", () => ({
  readBracketStage: async (_tx: unknown, _inputs: unknown, stageId: string) => ({ bracketStage: { id: stageId, kind: "knockout", entrants: [] }, bracketFixtures: [] }),
}));
// The pure reader is not under test here: a stand-in that says "one place is final" (or, for the stage named "empty", none yet) lets a good stage
// be told from an unreadable one and from one with nothing to show.
vi.mock("@/server/engine-db/competition/final-places", () => ({
  finalPlacesOf: (stage: { id: string }) => ({
    kind: "knockout",
    plate: false,
    complete: false,
    entrants: 2,
    vacantTitle: false,
    groups: stage.id === "empty" ? [] : [{ rank: 1, shared: false, holders: [{ entrantId: "e1" }] }],
  }),
}));

import { readDivisionFinalPlaces } from "@/server/engine-db/competition/final-places-read";

/** A `tx` whose one query (the division's stages, with the progression graph the card's "feeds a later stage" rule reads) answers `ids`: knockouts that feed nothing. */
const txOf = (ids: string[]) => (async () => ids.map((id, i) => ({ id, seq: i + 1, kind: "knockout", progression: null }))) as unknown as Parameters<typeof readDivisionFinalPlaces>[0];
const GOOD = () => ({ kind: "knockout", fixtures: [{ status: "decided" }] });

beforeEach(() => {
  behaviour.clear();
  warn.mockReset();
});

describe("readDivisionFinalPlaces: which failures leave a card off and which are rethrown", () => {
  it("a good stage reads (the premise every case below leans on)", async () => {
    behaviour.set("good", GOOD);
    const out = await readDivisionFinalPlaces(txOf(["good"]), "div");
    expect([...out.keys()]).toEqual(["good"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a stage with nothing final yet is absent from the answer (no empty card), and is not a failure", async () => {
    behaviour.set("empty", GOOD);
    behaviour.set("good", GOOD);
    const out = await readDivisionFinalPlaces(txOf(["empty", "good"]), "div");
    expect([...out.keys()]).toEqual(["good"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a fresh stage (every line still scheduled) is answered without a rebuild: no places, nothing read from the rows", async () => {
    behaviour.set("fresh", () => ({ kind: "double_elim", fixtures: [{ status: "scheduled" }, { status: "scheduled" }] }));
    const out = await readDivisionFinalPlaces(txOf(["fresh"]), "div");
    expect([...out.keys()], "nothing to show").toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("an EngineError whose code is a string is NOT a driver error: the stage's card is left off, one warning, the other stage still reads", async () => {
    // `isDriverError` is true for it (any string `code`): only the instanceof test ahead of it keeps this from being rethrown.
    const refusal = new EngineError("CONFIG_INVALID", "a stage whose rows cannot be rebuilt");
    expect(typeof (refusal as { code?: unknown }).code, "premise: it carries a string code").toBe("string");
    behaviour.set("bad", () => {
      throw refusal;
    });
    behaviour.set("good", GOOD);
    const out = await readDivisionFinalPlaces(txOf(["bad", "good"]), "div");
    expect([...out.keys()], "the unreadable stage is absent, the good one is there").toEqual(["good"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatchObject({ divisionId: "div", stageIds: ["bad"] });
  });

  it("a plain Error (no code) is swallowed the same way", async () => {
    behaviour.set("bad", () => {
      throw new Error("an outcome kind the engine does not know");
    });
    behaviour.set("good", GOOD);
    const out = await readDivisionFinalPlaces(txOf(["bad", "good"]), "div");
    expect([...out.keys()]).toEqual(["good"]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("a driver error with a string code is RETHROWN (the transaction is lost), and nothing is logged as an unreadable card", async () => {
    const lost = Object.assign(new Error("connection terminated"), { code: "ECONNRESET" });
    behaviour.set("bad", () => {
      throw lost;
    });
    behaviour.set("good", GOOD);
    await expect(readDivisionFinalPlaces(txOf(["bad", "good"]), "div")).rejects.toBe(lost);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a PostgresError is RETHROWN too", async () => {
    const lost = new postgres.PostgresError({ message: "terminating connection due to administrator command", code: "57P01" } as never);
    behaviour.set("bad", () => {
      throw lost;
    });
    await expect(readDivisionFinalPlaces(txOf(["bad"]), "div")).rejects.toBe(lost);
  });
});
