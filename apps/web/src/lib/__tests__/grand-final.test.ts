// W6 app PR B, Task 10 (X-DE-9; R24 picks 1 and 2: "Reset if needed | Single match"): the two small pure readers behind the grand-final control.
//
//   `bracketResetOf`  what the stored stage config says. NEVER defaulted on read (RB6-G2): a stage stored with no key is a Single match, and only a
//                     stage CREATED from now on is stored `true` (the default is written once, at create, by the server's door and the builder's draft).
//   `resetSlotOf`     the slot the stage's unplayed reset row holds, read off the stage's own fixtures BEFORE a flip removes the row, so the notice a
//                     flip to Single match shows can name the time and the court (the PATCH answer carries only the removed row's id).
import { describe, expect, it } from "vitest";
import { bracketResetOf, resetSlotOf } from "../grand-final";

describe("bracketResetOf: the stored setting, never a default", () => {
  it("the empty cases first: no config, an empty config and a config without the key are a Single match", () => {
    let checked = 0;
    for (const config of [null, undefined, {}, { thirdPlace: true }] as const) {
      expect(bracketResetOf(config), JSON.stringify(config)).toBe(false);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the stored boolean is read as it is; anything that is not the boolean true is not a reset", () => {
    expect(bracketResetOf({ bracketReset: true })).toBe(true);
    expect(bracketResetOf({ bracketReset: false })).toBe(false);
    let checked = 0;
    for (const odd of ["true", 1, null, "reset"]) {
      expect(bracketResetOf({ bracketReset: odd }), String(odd)).toBe(false);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

const row = (over: Record<string, unknown>) => ({ id: "f", ext_key: null, scheduled_at: null, court_name: null, venue_name: null, ...over });
const when = (iso: string) => `WHEN(${iso})`;

describe("resetSlotOf: the slot an unplayed reset holds, for the notice", () => {
  it("the empty cases first: no fixtures, no reset row, and another line's slot name no slot", () => {
    expect(resetSlotOf([], when)).toBeNull();
    expect(resetSlotOf([row({ id: "gf", ext_key: "gf", scheduled_at: "2030-01-01T10:00:00Z", court_name: "Court 1" })], when), "GF1 is not the reset").toBeNull();
  });

  it("a reset with a time and a court names both, in that order, under its own id", () => {
    const slot = resetSlotOf(
      [row({ id: "gf", ext_key: "gf", scheduled_at: "2030-01-01T09:00:00Z" }), row({ id: "r1", ext_key: "gf-reset", scheduled_at: "2030-01-01T10:00:00Z", court_name: "Court 1" })],
      when,
    );
    expect(slot).toEqual({ fixtureId: "r1", label: "WHEN(2030-01-01T10:00:00Z), Court 1" });
  });

  it("a reset with only a time, or only a court, names what it holds; one with neither has a slot with no name", () => {
    expect(resetSlotOf([row({ id: "r1", ext_key: "gf-reset", scheduled_at: "2030-01-01T10:00:00Z" })], when)).toEqual({ fixtureId: "r1", label: "WHEN(2030-01-01T10:00:00Z)" });
    expect(resetSlotOf([row({ id: "r1", ext_key: "gf-reset", court_name: "Court 2" })], when)).toEqual({ fixtureId: "r1", label: "Court 2" });
    expect(resetSlotOf([row({ id: "r1", ext_key: "gf-reset", venue_name: "Main hall" })], when), "the venue stands in for an unnamed court").toEqual({ fixtureId: "r1", label: "Main hall" });
    expect(resetSlotOf([row({ id: "r1", ext_key: "gf-reset" })], when), "a pinned or unscheduled reset: the id, no words").toEqual({ fixtureId: "r1", label: null });
  });
});
