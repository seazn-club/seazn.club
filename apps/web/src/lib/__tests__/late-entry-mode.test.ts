// P0 (2026-12-12): an organiser could open paid sign-ups on a league that had already started and nothing said so. This
// file pins the ONE predicate the settings save, the public register panel, the submit gate and the UI warning all read:
// what happens to a person who signs up NOW. Expected values are the rulebook's late-entry rows typed here (X-SW-13:
// a running Swiss takes a newcomer by itself; X-LE-10: a knockout's arrival waits for the organiser and needs a free
// place; X-CU-8: a league or group arrival waits for "Add to the table"; americano and ladder seat them by themselves),
// never read back from the function under test. The status and stage-kind sets are the API's own enums.
import { describe, expect, it } from "vitest";
import { DivisionStatus, StageKind } from "@/server/api-v1/schemas/common";
import { entrantListLocked, lateEntryMode, type EntryStage, type LateEntryMode } from "@/lib/open-entry-stages";
import { signUpsStayOpen } from "@/lib/sign-ups-open";

type Row = EntryStage & { status: string };
const stage = (kind: string, extra: Partial<Row> = {}): Row => ({ kind, progression: null, config: {}, status: "active", seq: 1, ...extra });

/** What a running root stage of each kind does with a late arrival: the rulebook, typed. */
const RUNNING_ROOT: Record<string, LateEntryMode> = {
  league: "table",
  group: "table",
  swiss: "swiss",
  knockout: "knockout",
  double_elim: "knockout",
  stepladder: "knockout",
  page_playoff: "knockout",
  americano: "open",
  ladder: "open",
};
/** A finished root stage takes nobody, except the two open formats (the Start lock exempts them at any stage status). */
const COMPLETE_ROOT: Record<string, LateEntryMode> = {
  league: "closed",
  group: "closed",
  swiss: "closed",
  knockout: "closed",
  double_elim: "closed",
  stepladder: "closed",
  page_playoff: "closed",
  americano: "open",
  ladder: "open",
};

const STARTED = ["active", "completed"];
const NOT_STARTED = ["setup", "scheduled"];

describe("lateEntryMode — what a sign-up gets on a division", () => {
  it("the tables cover every stage kind and every division status the API declares", () => {
    expect(Object.keys(RUNNING_ROOT).sort()).toEqual([...StageKind.options].sort());
    expect(Object.keys(COMPLETE_ROOT).sort()).toEqual([...StageKind.options].sort());
    expect([...STARTED, ...NOT_STARTED].sort()).toEqual([...DivisionStatus.options].sort());
  });

  it("says nothing before the division has started, for every kind and both not-started statuses", () => {
    let checked = 0;
    for (const status of NOT_STARTED) {
      for (const kind of StageKind.options) {
        expect(lateEntryMode(status, [stage(kind)]), `${status}/${kind}`).toBeNull();
        checked++;
      }
      // The empty case: no stages at all, still nothing to say before Start.
      expect(lateEntryMode(status, []), `${status}/no stages`).toBeNull();
      checked++;
    }
    expect(checked).toBe(NOT_STARTED.length * (StageKind.options.length + 1));
  });

  it("an active division: each kind's running root stage, then the same stage finished", () => {
    let checked = 0;
    for (const kind of StageKind.options) {
      expect(lateEntryMode("active", [stage(kind)]), `running ${kind}`).toBe(RUNNING_ROOT[kind]);
      expect(lateEntryMode("active", [stage(kind, { status: "complete" })]), `complete ${kind}`).toBe(COMPLETE_ROOT[kind]);
      checked++;
    }
    expect(checked).toBe(StageKind.options.length);
  });

  it("a completed division takes nobody, whatever its stages are", () => {
    let checked = 0;
    for (const kind of StageKind.options) {
      expect(lateEntryMode("completed", [stage(kind)]), `completed/${kind}`).toBe("closed");
      checked++;
    }
    expect(lateEntryMode("completed", [])).toBe("closed");
    expect(checked).toBe(StageKind.options.length);
  });

  it("a started division with no stage that can take anyone is closed (the empty set, and a fed bracket behind a finished table)", () => {
    expect(lateEntryMode("active", [])).toBe("closed");
    const groupsThenKnockout: Row[] = [
      stage("group", { seq: 1, status: "complete" }),
      stage("knockout", { seq: 2, progression: { from: "s1", top: 4 }, config: { qualified: ["a"] } }),
    ];
    expect(lateEntryMode("active", groupsThenKnockout)).toBe("closed");
    // Its positive pair: while the table still runs, the arrival joins the table.
    expect(lateEntryMode("active", [{ ...groupsThenKnockout[0]!, status: "active" }, groupsThenKnockout[1]!])).toBe("table");
  });

  it("closed exactly when the Start lock is shut or the division is finished (one authority with createEntrants)", () => {
    let closed = 0;
    let open = 0;
    for (const status of STARTED) {
      for (const kind of StageKind.options) {
        for (const stageStatus of ["active", "complete"]) {
          const stages = [stage(kind, { status: stageStatus })];
          const mode = lateEntryMode(status, stages);
          const expectClosed = status === "completed" || entrantListLocked(status, stages);
          expect(mode === "closed", `${status}/${kind}/${stageStatus}`).toBe(expectClosed);
          if (expectClosed) closed++;
          else open++;
        }
      }
    }
    expect(closed).toBeGreaterThan(0);
    expect(open).toBeGreaterThan(0);
  });
});

describe("signUpsStayOpen — whether a save leaves people able to sign up, now or later", () => {
  const now = new Date("2026-12-12T12:00:00Z");
  it("is off when disabled, or once the closing date has passed", () => {
    expect(signUpsStayOpen({ enabled: false, closes_at: null }, now)).toBe(false);
    expect(signUpsStayOpen({ enabled: true, closes_at: "2026-12-12T11:59:59Z" }, now)).toBe(false);
    expect(signUpsStayOpen({ enabled: true, closes_at: "2026-12-12T12:00:00Z" }, now)).toBe(false);
  });
  it("is on with no closing date, or one still ahead", () => {
    expect(signUpsStayOpen({ enabled: true, closes_at: null }, now)).toBe(true);
    expect(signUpsStayOpen({ enabled: true, closes_at: "2026-12-12T12:00:01Z" }, now)).toBe(true);
    // A window that has not opened yet still lets people in later: the organiser hears about it now.
    expect(signUpsStayOpen({ enabled: true, opens_at: "2027-01-01T00:00:00Z", closes_at: null }, now)).toBe(true);
  });
});
