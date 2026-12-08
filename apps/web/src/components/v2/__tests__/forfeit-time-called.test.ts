// W7a app PR B Task 2 fix round 1 (review I-1): the forfeit dialog reads an active Time off the console's ledger rows
// (`forfeitTimeCalled`, voids resolved by the engine's own rule), and a time-called match offers no side to forfeit (design §10 call 26:
// Time is final). The Time is the engine's: the same ledger folded by `foldMatchWithStoppage` holds it, and the voided one does not.
import { describe, expect, it } from "vitest";
import { foldMatchWithStoppage, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { forfeitDialogModel, forfeitPlayRecorded, forfeitTimeCalled, type ForfeitLedgerRow } from "../forfeit-dialog";

const badminton = builtinModules.find((m) => m.key === "badminton")!;
const cfg = { ...(badminton.configSchema.parse(badminton.variants.bwf) as object), timed: true };
const lineups = defaultLineupPair(badminton.positions);

const start = makeEnvelope(1, { type: "core.start", payload: {} });
const rallies = ["H", "A", "H"].map((wonBy, i) => makeEnvelope(2 + i, { type: "badminton.rally", payload: { wonBy } }));
const time = makeEnvelope(5, { type: "core.time_called", payload: {} });
const voidTime = makeEnvelope(6, { type: "core.void", payload: {} }, time.id);

const rowsOf = (events: readonly EventEnvelope[]): ForfeitLedgerRow[] =>
  events.map((e) => ({ id: e.id, seq: e.seq, type: e.type, voids_event_id: e.voids ?? null }));
const foldOf = (events: readonly EventEnvelope[]) => foldMatchWithStoppage(badminton, cfg, lineups, events, {});

const LEDGERS = {
  timeStands: [start, ...rallies, time],
  timeVoided: [start, ...rallies, time, voidTime],
  noTime: [start, ...rallies],
} as const;

describe("X-AM-11 forfeitTimeCalled reads the engine's active Time off the ledger rows", () => {
  it("X-AM-11 a standing Time is active; a voided Time and a ledger without one are not (the fold agrees on each)", () => {
    expect(foldOf(LEDGERS.timeStands).timeCall).not.toBeNull();
    expect(forfeitTimeCalled(rowsOf(LEDGERS.timeStands))).toBe(true);
    // Rows arrive in any order; the reader sorts them by seq.
    expect(forfeitTimeCalled(rowsOf([...LEDGERS.timeStands].reverse()))).toBe(true);

    expect(foldOf(LEDGERS.timeVoided).timeCall).toBeNull();
    expect(forfeitTimeCalled(rowsOf(LEDGERS.timeVoided))).toBe(false);

    expect(foldOf(LEDGERS.noTime).timeCall).toBeNull();
    expect(forfeitTimeCalled(rowsOf(LEDGERS.noTime))).toBe(false);
  });
});

describe("X-AM-11 forfeitDialogModel offers no side once Time is called", () => {
  const modelOf = (events: readonly EventEnvelope[]) => {
    const rows = rowsOf(events);
    return forfeitDialogModel(badminton, cfg, foldOf(events).state, {
      noNextMatch: false,
      playRecorded: forfeitPlayRecorded(rows, badminton),
      timeCalled: forfeitTimeCalled(rows),
    });
  };

  it("X-AM-11 a standing Time: no side, no reason", () => {
    const d = modelOf(LEDGERS.timeStands);
    expect(d.who).toEqual([]);
    expect(d.why("home")).toEqual([]);
    expect(d.why("away")).toEqual([]);
  });

  it("X-AM-11 the same ledger with the Time voided offers both sides again (anti-vacuity: the Time is what closed it)", () => {
    const d = modelOf(LEDGERS.timeVoided);
    expect(d.who).toEqual(expect.arrayContaining(["home", "away"]));
    expect(d.why("home").length).toBeGreaterThan(0);
  });
});
