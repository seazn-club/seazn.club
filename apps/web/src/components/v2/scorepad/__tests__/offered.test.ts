// Whether an entry that was offered after another one has been recorded by somebody else since (`offered.ts`): the rule by itself, on plain ledgers. On the
// real pad, with the real engine and server: v3/phone/__tests__/icehockey-added-goal.test.tsx.
import { describe, expect, it } from "vitest";
import type { EventEnvelope } from "@seazn/engine/core";
import { HOLD_MS } from "../queue";
import { recordedSince, type AddsTo, type OfferedAfter } from "../offered";

const NOON = Date.parse("2026-12-28T12:00:00.000Z");
const S = 1_000;
const addsTo: AddsTo = ({ type, payload }) => (type === "goal" ? (payload as { for: string }).for : null);
const GOAL = { type: "goal", payload: { for: "H" } };
type Given = { type?: string; for?: string; at?: [period: string, elapsed: number]; recorded?: number; voids?: string };
const entry = (id: string, { type = "goal", for: team = "H", at, recorded = 0, voids }: Given = {}): EventEnvelope => ({
  id, fixtureId: "fx-1", seq: 0, type, recordedAt: new Date(NOON + recorded).toISOString(), recordedBy: null,
  payload: { ...(type === "goal" ? { for: team } : {}), ...(at === undefined ? {} : { at: { period: at[0], elapsed: at[1] } }) },
  ...(voids === undefined ? {} : { voids }),
});
const shot = (at?: Given["at"]) => entry("shot", { type: "shot", at });
/** Recorded so long before the shot, or after it, that its time of day says nothing. */
const LONG = 3_600 * S;
const isIn = (events: EventEnvelope[], over: Partial<OfferedAfter> = {}) =>
  recordedSince({ id: "shot", at: null, tappedAt: NOON, known: [], ...over }, GOAL, { events, is: (event, id) => event.id === id, phases: ["P1", "P2", "P10"] }, addsTo);

describe("a goal offered after a shot", () => {
  const P1 = { period: "P1", elapsed: 300 };
  const ROWS: { name: string; events: EventEnvelope[]; over?: Partial<OfferedAfter>; there: boolean }[] = [
    { name: "nothing is recorded at all", events: [], there: false },
    { name: "only the shot", events: [shot()], there: false },
    { name: "one after it", events: [shot(), entry("g", { recorded: LONG })], there: true },
    { name: "one before it", events: [entry("g", { recorded: -LONG }), shot()], there: false },
    { name: "one after it for the other team", events: [shot(), entry("g", { for: "A" })], there: false },
    { name: "another entry after it", events: [shot(), entry("g", { type: "card" })], there: false },
    { name: "one after it that is taken back", events: [shot(), entry("g"), entry("v", { type: "core.void", voids: "g" })], there: false },
    { name: "one after it that is taken back, and another", events: [shot(), entry("g"), entry("v", { type: "core.void", voids: "g" }), entry("g2")], there: true },
    // By the time in the match, wherever they stand and whenever they came.
    { name: "a later time, before it in the ledger", events: [entry("g", { at: ["P1", 301], recorded: -LONG }), shot(["P1", 300])], over: { at: P1 }, there: true },
    { name: "an earlier time, after it in the ledger", events: [shot(["P1", 300]), entry("g", { at: ["P1", 299] })], over: { at: P1 }, there: false },
    { name: "the next period, with a smaller time", events: [entry("g", { at: ["P2", 5], recorded: -LONG }), shot(["P1", 300])], over: { at: P1 }, there: true },
    { name: "a period that sorts first by name and is a later one", events: [entry("g", { at: ["P10", 5], recorded: -LONG }), shot(["P2", 300])], over: { at: { period: "P2", elapsed: 300 } }, there: true },
    // The same second, a time that is missing, or a period nobody knows: by the place in the ledger.
    { name: "the same second, after it", events: [shot(["P1", 300]), entry("g", { at: ["P1", 300], recorded: LONG })], over: { at: P1 }, there: true },
    { name: "the same second, before it", events: [entry("g", { at: ["P1", 300], recorded: -LONG }), shot(["P1", 300])], over: { at: P1 }, there: false },
    { name: "no time, after a shot with one", events: [shot(["P1", 300]), entry("g", { recorded: LONG })], over: { at: P1 }, there: true },
    { name: "a period that is not in the match, before it", events: [entry("g", { at: ["X", 900], recorded: -LONG }), shot(["P1", 300])], over: { at: P1 }, there: false },
    // Or by the time of day, while the shot waited on the phone.
    { name: "before it in the ledger, recorded at its tap", events: [entry("g"), shot()], there: true },
    { name: "... and just before its tap", events: [entry("g", { recorded: -1 }), shot()], there: false },
    { name: "... as long after it as a phone with a connection waits", events: [entry("g", { recorded: 2 * HOLD_MS }), shot()], there: true },
    { name: "... and later than that", events: [entry("g", { recorded: 2 * HOLD_MS + 1 }), shot()], there: false },
    { name: "the shot itself was refused: a later time still counts", events: [entry("g", { at: ["P1", 301], recorded: LONG })], over: { at: P1 }, there: true },
    { name: "the shot itself was refused, and there is no time", events: [entry("g", { recorded: LONG })], there: false },
    // Those the pad knew are none of them.
    { name: "one the pad knew", events: [shot(), entry("g")], over: { known: ["g"] }, there: false },
    { name: "one the pad knew, and a new one", events: [entry("g", { recorded: -LONG }), shot(), entry("g2")], over: { known: ["g"] }, there: true },
    { name: "one the pad knew was recorded once more", events: [entry("g", { recorded: -LONG }), shot(), entry("v", { type: "core.void", voids: "g" }), entry("g2")], over: { known: ["g"] }, there: false },
    { name: "... and a new one beside it", events: [entry("g", { recorded: -LONG }), shot(), entry("v", { type: "core.void", voids: "g" }), entry("g2"), entry("g3")], over: { known: ["g"] }, there: true },
    { name: "one that nobody told the pad of was recorded once more", events: [entry("g", { recorded: -LONG }), shot(), entry("v", { type: "core.void", voids: "g" }), entry("g2")], there: true },
    { name: "one of the other team that the pad knew was taken back", events: [entry("g", { for: "A", recorded: -LONG }), shot(), entry("v", { type: "core.void", voids: "g" }), entry("g2")], over: { known: ["g"] }, there: true },
  ];
  it.each(ROWS)("$name: recorded already is $there", ({ events, over, there }) => {
    expect(isIn(events, over)).toBe(there);
  });
  it("both answers are in the list", () => {
    expect(ROWS.filter(({ there }) => there).length).toBeGreaterThan(8);
    expect(ROWS.filter(({ there }) => !there).length).toBeGreaterThan(8);
  });

  it("an entry that adds to nothing is never there already", () => {
    const card = { type: "card", payload: {} };
    expect(recordedSince({ id: "shot", at: null, tappedAt: NOON, known: [] }, card, { events: [shot(), entry("c", { type: "card" })], is: (event, id) => event.id === id, phases: [] }, addsTo)).toBe(false);
  });
});
