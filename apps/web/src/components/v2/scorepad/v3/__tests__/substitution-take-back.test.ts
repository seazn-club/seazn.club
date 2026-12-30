// A wrong substitution can be taken back, but only while it is the newest entry that stands (ruled for the hockey phone pad, 2026-12). So can a
// wrong "Injured, no sub": a tap on the wrong name had taken that player out of the match for good. And a wrong libero exchange: the engine lets
// her on for one position only, so after a tap on the wrong name she could not come on for the right one.
//
// Why only then: all three are the kernel's own events, and a later entry may name the player who came on. With nothing standing
// after it, a void leaves the engine exactly where it was before: that is what the first block proves, sport by sport, with the real
// engine and a strict fold (the write path's own). The second block asks the pad's one rule, which the activity list, the ribbon on a
// device link and the phone's Undo all read.
import { describe, expect, it } from "vitest";
import { foldMatch, onFieldPersons, type EventEnvelope } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { makeEnvelope } from "@seazn/engine/testkit";
import { activityRowState, type ActivityEvent } from "../activity";
import { ribbonUndoTarget, squadStateOf } from "../pad-host";
import { phoneUndoTarget } from "../phone/undo-target";
import { resolvePad } from "../registry";
import type { PadHostView, SkinDefV3, SwapSlot } from "../types";
import { lineupsFor, periodCfg } from "./_period-fold";

const SUB = "core.lineup.substitution";
const INJURED = "core.lineup.retirement";
const EXCHANGE = "core.lineup.replacement";
const SIDES = ["home", "away"] as const;
type Entry = { type: string; payload?: unknown; voids?: string };

/** `generic` has no config of its own to start from: its organiser says how a match is scored. */
const cfgOf = (sport: AnySportModule) => periodCfg(sport, sport.key === "generic" ? { resultMode: "score", allowDraws: true } : {});

/** Envelope ids are `e-<seq>`, the first entry being `e-1`. Strict: what the engine refuses throws. */
function folded(sport: AnySportModule, entries: readonly Entry[]) {
  const cfg = cfgOf(sport);
  const lineups = lineupsFor(sport, cfg);
  const events: EventEnvelope[] = entries.map((e, i) => makeEnvelope(i + 1, { type: e.type, payload: e.payload ?? {} } as never, e.voids));
  const state = foldMatch(sport as never, cfg as never, lineups, events, { strictFromSeq: 0 }) as Record<string, unknown>;
  return { cfg, lineups, events, state };
}

function viewOf(sport: AnySportModule, entries: readonly Entry[]): PadHostView {
  const { cfg, lineups, events, state } = folded(sport, entries);
  return {
    cfg, state, events, summary: sport.summary(state as never), phase: "live", band: 3, entitlements: {}, personNames: {}, entrantNames: {},
    squads: squadStateOf(state, lineups), contextOverrides: {}, stageKind: null, canOrganise: true,
  };
}

/** The pad's own slots of that sport for this event, through its own skin. */
function slotsFor(sport: AnySportModule, view: PadHostView, type: typeof SUB | typeof INJURED): SwapSlot[] {
  const skin = resolvePad(sport.key, (k) => k) as SkinDefV3<PadHostView> | null;
  return (skin?.swap?.(view) ?? []).filter((slot) => slot.eventType === type);
}

const START: Entry = { type: "core.start" };
const MODULES = builtinModules as readonly AnySportModule[];
/** The sports whose engine module takes a substitution at all: it states a line-up policy, and allows more than none of them (cricket, 0). */
const TAKING_ONE = MODULES.filter((m) => typeof m.lineupPolicy === "function" && m.lineupPolicy(cfgOf(m) as never).maxSubs !== 0);

describe("a void of the newest substitution leaves the match as it was", () => {
  it("in every sport that takes the event, for both teams, whoever wrote it", () => {
    const checked: string[] = [];
    for (const sport of TAKING_ONE) {
      const before = folded(sport, [START]);
      for (const side of SIDES) {
        const slots = before.lineups[side].slots;
        const off = slots.filter((s) => s.slot === "starting").at(-1)!;
        const on = slots.find((s) => s.slot === "bench")!;
        const payload = {
          side: before.lineups[side].entrantId, off: off.personId,
          on: { personId: on.personId, slot: "starting", orderNo: off.orderNo, ...(off.positionKey === undefined ? {} : { positionKey: off.positionKey }) },
        };
        const subbed = folded(sport, [START, { type: SUB, payload }]);
        expect(JSON.stringify(subbed.state), `${sport.key}: the substitution changed something`).not.toBe(JSON.stringify(before.state));
        const taken = folded(sport, [START, { type: SUB, payload }, { type: "core.void", payload: { event_id: "e-2" }, voids: "e-2" }]);
        expect(taken.state, `${sport.key} ${side}`).toEqual(before.state);
        checked.push(`${sport.key} ${side}`);
      }
    }
    expect(checked.length).toBe(TAKING_ONE.length * 2);
    expect(TAKING_ONE.map((m) => m.key).sort()).toEqual(["badminton", "football", "hockey", "icehockey", "tabletennis", "tennis", "volleyball"]);
  });

  it("and so for the one the pad's own Substitution writes: the two hockeys, the only pads that write this event", () => {
    const writes: string[] = [];
    let checked = 0;
    for (const sport of MODULES) {
      const slots = slotsFor(sport, viewOf(sport, [START]), SUB);
      if (slots.length > 0) writes.push(sport.key);
      for (const slot of slots) {
        const [off, on] = [slot.offCandidates![0]!, slot.candidates![0]!];
        const sub = slot.buildEvent(off, on) as Entry;
        const [before, after, taken] = [[START], [START, sub], [START, sub, { type: "core.void", voids: "e-2" }]].map((e) => folded(sport, e as Entry[]));
        expect(onFieldPersons(squadStateOf(after!.state, after!.lineups)[slot.side]), `${sport.key}: he is on`).toContain(on);
        expect(taken!.state, `${sport.key} ${slot.side}`).toEqual(before!.state);
        checked += 1;
      }
    }
    expect(writes).toEqual(expect.arrayContaining(["hockey", "icehockey"]));
    expect(writes).toHaveLength(2);
    expect(checked).toBe(4);
  });

  it("an injury with no substitute goes back the same way, in every sport whose pad has it: the first one, and one after another", () => {
    const writes = new Set<string>();
    let checked = 0;
    for (const sport of MODULES) {
      for (const slot of slotsFor(sport, viewOf(sport, [START]), INJURED)) {
        const [first, second] = slot.offCandidates!;
        const [hurt, another] = [first, second].map((id) => slot.buildEvent(id!, "") as Entry);
        const playing = (at: ReturnType<typeof folded>) => slotsFor(sport, viewOf(sport, at.events.map(({ type, payload, voids }) => ({ type, payload, voids: voids ?? undefined }))), INJURED).find(({ id }) => id === slot.id)!.offCandidates;
        for (const [so, entry, gone] of [[[START], hurt!, first!], [[START, hurt!], another!, second!]] as const) {
          const before = folded(sport, so);
          const after = folded(sport, [...so, entry]);
          expect(playing(before), `${sport.key} ${slot.id}: playing`).toContain(gone);
          expect(playing(after), `${sport.key} ${slot.id}: off`).not.toContain(gone);
          const taken = folded(sport, [...so, entry, { type: "core.void", payload: { event_id: `e-${so.length + 1}` }, voids: `e-${so.length + 1}` }]);
          expect(taken.state, `${sport.key} ${slot.id}`).toEqual(before.state);
          expect(playing(taken), `${sport.key} ${slot.id}: he is on again`).toEqual(playing(before));
          checked += 1;
        }
        writes.add(sport.key);
      }
    }
    // The sports the owner gave it to (retirement-slot.ts).
    expect([...writes].sort()).toEqual(["football", "hockey", "icehockey", "volleyball"]);
    expect(checked).toBe(4 * 2 * 2);
  });

  it("a libero exchange goes back the same way, on and off again; volleyball is the only sport that has one", () => {
    const sport = MODULES.find((m) => m.key === "volleyball")!;
    const cfg = cfgOf(sport);
    const base = lineupsFor(sport, cfg);
    const withLibero = (side: "home" | "away") => ({ ...base[side], slots: base[side].slots.map((slot) => (slot.personId.endsWith("-b1") ? { ...slot, roles: ["libero"] } : { ...slot, roles: [] })) });
    const lineups = { home: withLibero("home"), away: withLibero("away") } as typeof base;
    const fold = (entries: readonly Entry[]) =>
      foldMatch(sport as never, cfg as never, lineups, entries.map((e, i) => makeEnvelope(i + 1, { type: e.type, payload: e.payload ?? {} } as never, e.voids)), { strictFromSeq: 0 }) as Record<string, unknown>;
    let checked = 0;
    for (const side of SIDES) {
      const [six, libero] = [base[side].slots.filter((s) => s.slot === "starting"), base[side].slots.find((s) => s.personId.endsWith("-b1"))!];
      const swap = (off: string, on: string): Entry => ({
        type: EXCHANGE,
        payload: { side: base[side].entrantId, off, on: { personId: on, slot: "starting", orderNo: libero.orderNo, positionKey: six[0]!.positionKey }, exemption: "libero" },
      });
      const comesOn = swap(six[0]!.personId, libero.personId);
      const goesOff = swap(libero.personId, six[0]!.personId);
      for (const [so, entry, on] of [[[START], comesOn, libero.personId], [[START, comesOn], goesOff, six[0]!.personId]] as const) {
        const [before, after] = [fold(so), fold([...so, entry])];
        expect(onFieldPersons(squadStateOf(before, lineups)[side]), side).not.toContain(on);
        expect(onFieldPersons(squadStateOf(after, lineups)[side]), side).toContain(on);
        expect(fold([...so, entry, { type: "core.void", payload: { event_id: `e-${so.length + 1}` }, voids: `e-${so.length + 1}` }]), side).toEqual(before);
        checked += 1;
      }
      // Why it needs this at all: exchanged back, she cannot come on for a player of another position.
      const other = six.find((s) => s.positionKey !== six[0]!.positionKey)!;
      const forAnother: Entry = { type: EXCHANGE, payload: { side: base[side].entrantId, off: other.personId, on: { personId: libero.personId, slot: "starting", orderNo: libero.orderNo, positionKey: other.positionKey }, exemption: "libero" } };
      expect(() => fold([START, comesOn, goesOff, forAnother]), side).toThrow();
      expect(() => fold([START, comesOn, { type: "core.void", payload: { event_id: "e-2" }, voids: "e-2" }, forAnother]), side).not.toThrow();
    }
    expect(checked).toBe(4);
  });
});

describe.each([["a substitution", SUB], ["an injury with no substitute", INJURED], ["a libero exchange", EXCHANGE]] as const)("the pad's one rule offers %s, only while nothing newer stands", (_what, TYPE) => {
  const row = (id: string, type: string, voids: string | null = null): ActivityEvent => ({ id, seq: Number(id.slice(1)), type, payload: {}, voids });
  const [START_ROW, ROW, GOAL] = [row("e1", "core.start"), row("e2", TYPE), row("e3", "hockey.goal")];
  const own = new Set(["e1", "e2", "e3", "e4", "e5"]);
  const NOT_MINE: ReadonlySet<string> = new Set();
  const canVoid = (event: ActivityEvent, all: readonly ActivityEvent[], ids: ReadonlySet<string> = own) =>
    [null, "link-1"].map((link) => activityRowState(event, all, ids, link, true).canVoid);

  it("the newest entry: Void in the list and Undo on the phone, on the organiser's page and on a device link", () => {
    const all = [START_ROW, ROW];
    expect(canVoid(ROW, all)).toEqual([true, true]);
    expect([null, "link-1"].map((link) => phoneUndoTarget(all, null, own, link))).toEqual(["e2", "e2"]);
    expect(ribbonUndoTarget(all, null, own, "link-1")).toBe("e2");
  });

  it("an older one has no Void, and Undo takes the newer entry; once that is taken back, it is the newest again", () => {
    const all = [START_ROW, ROW, GOAL];
    expect(canVoid(ROW, all)).toEqual([false, false]);
    expect(phoneUndoTarget(all, null, own, null)).toBe("e3");
    const taken = [...all, row("e4", "core.void", "e3")];
    expect(canVoid(ROW, taken)).toEqual([true, true]);
    expect(phoneUndoTarget(taken, null, own, null)).toBe("e2");
    // Taken back as well, it has no Void of its own any more, and Undo stops at the start.
    const both = [...taken, row("e5", "core.void", "e2")];
    expect(canVoid(ROW, both)).toEqual([false, false]);
    expect(phoneUndoTarget(both, null, own, null)).toBeNull();
  });

  it("two in a row go back one at a time, the newer first", () => {
    const second = row("e3", TYPE);
    const all = [START_ROW, ROW, second];
    expect([canVoid(ROW, all), canVoid(second, all)]).toEqual([[false, false], [true, true]]);
  });

  it("a device link takes back its own only", () => {
    const all = [START_ROW, ROW];
    expect(canVoid(ROW, all, NOT_MINE)).toEqual([true, false]);
    expect(phoneUndoTarget(all, null, NOT_MINE, "link-1")).toBeNull();
    expect(ribbonUndoTarget(all, null, NOT_MINE, "link-1")).toBeNull();
  });

  it("the other line-up events and the match's own stay as they are, newest or not", () => {
    const others = ["core.start", "core.suspend", "core.resume", "core.forfeit", "core.abandon", "core.finalize",
      "core.lineup.position", "core.lineup.entry"];
    for (const type of others) {
      const event = row("e2", type);
      expect(canVoid(event, [START_ROW, event]), type).toEqual([false, false]);
    }
    expect(others.length).toBe(8);
  });
});
