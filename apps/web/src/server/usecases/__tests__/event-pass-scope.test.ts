// What a pass row says to the client (`passScopeOf`, plan 2026-12-06 Task C2b fix round 2): the rung, why the pass stopped applying and the
// dates as a line come out of ONE row, in one function, for the layout and for every page that draws the pass's state.
//
// Pure: no database. Each state is a hand-built row of the shape `readPassRow` returns, and the expected answers are the states' own names
// (`waiting`, `running`, `ended` are `PassStatus` kinds; `expired` and `terminal` are `passLockReason`'s two arms).
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import { passScopeOf, type PassRow } from "../event-pass";

const DICT = en as unknown as Dict;
const I18N = { dict: DICT, locale: "en" as const };
const DAY = 24 * 3_600_000;

const row = (over: Partial<PassRow>): PassRow => ({
  pass_key: "event_pass",
  status: "live",
  org_tz: "UTC",
  pass_live: true,
  pass_started: false,
  pass_at: new Date(Date.now() + 87 * DAY),
  ...over,
});

const STATES: Array<[string, PassRow | undefined, { passKey: string | null; lockReason: string | null; phase: string | null }]> = [
  ["no such competition", undefined, { passKey: null, lockReason: null, phase: null }],
  ["a live competition with no pass", row({ pass_key: null, pass_live: null, pass_started: null, pass_at: null }), { passKey: null, lockReason: null, phase: null }],
  ["a completed competition that never held one", row({ pass_key: null, status: "completed", pass_live: null, pass_started: null, pass_at: null }), { passKey: null, lockReason: "terminal", phase: null }],
  ["a pass nothing has been played under", row({}), { passKey: "event_pass", lockReason: null, phase: "waiting" }],
  ["a pass whose first match began", row({ pass_started: true, pass_at: new Date(Date.now() + (PASS_WINDOW_DAYS - 2) * DAY) }), { passKey: "event_pass", lockReason: null, phase: "running" }],
  ["a pass that has stopped applying", row({ pass_live: false, pass_started: true, pass_at: new Date(Date.now() - 4 * DAY) }), { passKey: "event_pass", lockReason: "expired", phase: "ended" }],
  ["a pass on a completed competition, still inside its days", row({ status: "completed", pass_started: true, pass_at: new Date(Date.now() + 10 * DAY) }), { passKey: "event_pass", lockReason: null, phase: "running" }],
];

describe("passScopeOf: one row, three facts", () => {
  it("answers the rung, the lock reason and the line's phase for every state of the row", () => {
    let checked = 0;
    for (const [name, r, want] of STATES) {
      const got = passScopeOf(r, I18N);
      expect(got.passKey, name).toBe(want.passKey);
      expect(got.lockReason, name).toBe(want.lockReason);
      expect(got.passLine?.phase ?? null, name).toBe(want.phase);
      checked++;
    }
    expect(checked, "anti-vacuity: every state asked").toBe(STATES.length);
  });

  it("the state and the line agree for every state: a held pass never carries an ended line, an ended one never a waiting line", () => {
    let checked = 0;
    for (const [name, r] of STATES) {
      const got = passScopeOf(r, I18N);
      if (got.passKey === null) {
        expect(got.passLine, `${name}: no pass, no line`).toBeNull();
      } else if (got.lockReason === null) {
        expect(["waiting", "running"], `${name}: held`).toContain(got.passLine?.phase);
      } else {
        expect(got.passLine?.phase, `${name}: ended`).toBe("ended");
      }
      checked++;
    }
    expect(checked).toBe(STATES.length);
  });

  it("makes no line without a language to write it in, and leaves the other two facts alone (a viewer the dates are not sent to)", () => {
    let checked = 0;
    for (const [name, r, want] of STATES) {
      const got = passScopeOf(r);
      expect(got.passLine, name).toBeNull();
      expect(got.passKey, name).toBe(want.passKey);
      expect(got.lockReason, name).toBe(want.lockReason);
      checked++;
    }
    expect(checked).toBe(STATES.length);
  });

  it("a row for a rung this build does not sell degrades to a real rung, never to a missing label", () => {
    expect(passScopeOf(row({ pass_key: "event_pass_xl" }), I18N).passKey).toBe("event_pass");
  });
});
