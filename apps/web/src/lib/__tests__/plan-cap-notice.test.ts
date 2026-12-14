// The organiser's plan-limit notice (plan limits PR 2, task B4): what a desk says when a division is close to, or at, the limit that
// judges it. Pure: every input is a plain number, so every figure below is either WORKED BY HAND from the rule it is named for or
// labelled as a stand-in (nothing here asks any plan for its figure; the DB-backed test reads the catalogue).
//
// The rule, as the brief and its addendum set it:
//   * near = held x 5 >= limit x 4 and held < limit; at = held >= limit; no limit = no plan line;
//   * the saving is the card fee's drop on the places STILL TO BE PAID: fee x max(0, cap - paid) x (from - to) / 10 000, rounded;
//   * a staff limit is the division's limit, never the plan's; Pro is offered only where it raises the limit that binds;
//   * an online chess division is judged by the doors' own three lines (plan, bought size, 256): the size prompt stays where it is;
//   * the format's maximum is stated with no upgrade (no plan raises it) and Start's refusal is said when the field is over it.
import { describe, expect, it } from "vitest";
import { ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION as ONLINE_MAX } from "@/lib/online-chess-cap";
import { isNear, planCapNotice, type PlanCapNoticeInput } from "@/lib/plan-cap-notice";

// Stand-ins (not plan figures): a limit of 32, a format that starts far more than it, a card fee of 12.50 in minor units, and two rates
// 200 bps apart (the arithmetic below is worked from these, not from any plan row).
const CAP = 32;
const BIG_FORMAT = 4096;
const FEE = 1250;
const FROM = 500;
const TO = 300;

/** A Community division with room, a format far above the limit, an offline-free fee, nobody waiting. Each case overrides what it is about. */
function input(over: Partial<PlanCapNoticeInput> = {}): PlanCapNoticeInput {
  const base: PlanCapNoticeInput = {
    planCap: CAP, capOwner: "plan", formatMax: BIG_FORMAT, proFigure: null, doorCap: CAP, onlineBinder: null, size: null, promotionOk: true, startField: 0, started: false,
    held: 0, waiting: 0, paid: 0, feeMinor: null, takesCard: false, feeLocked: false, fromBps: null, toBps: null, currency: "usd",
  };
  return { ...base, ...over };
}
/** The same, with a card fee that exists and a rate that drops. */
const withFee = (over: Partial<PlanCapNoticeInput> = {}): PlanCapNoticeInput =>
  input({ feeMinor: FEE, takesCard: true, fromBps: FROM, toBps: TO, ...over });

describe("the empty case, first: no limit and no format maximum says nothing", () => {
  it("no plan limit, no format maximum, nobody waiting: no line at any held count", () => {
    let checked = 0;
    for (const held of [0, 1, 25, 31, 32, 33, 255, 256, 10_000]) {
      const n = planCapNotice(input({ planCap: null, doorCap: null, formatMax: null, held }));
      expect(n, `held ${held}`).toEqual({ limit: { kind: "none" }, waiting: { kind: "none" } });
      checked++;
    }
    expect(checked, "anti-vacuity: every held count read").toBe(9);
  });

  it("an empty division (nobody held) under a limit: no line", () => {
    expect(planCapNotice(input({ held: 0 }))).toEqual({ limit: { kind: "none" }, waiting: { kind: "none" } });
  });
});

describe("the near band on its own (the callers return for held >= limit first, so only a direct call can see the upper edge)", () => {
  it("is held x 5 >= limit x 4 and held < limit: 25 no, 26 yes, 31 yes, 32 no, 33 no; and it is relative to the limit it is given", () => {
    const rows: [number, number, boolean][] = [
      [25, 32, false], [26, 32, true], [31, 32, true], [32, 32, false], [33, 32, false],
      [79, 100, false], [80, 100, true], [99, 100, true], [100, 100, false],
    ];
    for (const [held, limit, want] of rows) expect(isNear(held, limit), `${held} of ${limit}`).toBe(want);
    expect(rows.length, "anti-vacuity: nine boundary rows").toBe(9);
  });
});

describe("the boundaries of near and at, for a limit of 32", () => {
  // near: held x 5 >= 32 x 4 = 128, so 26 is the first (25 x 5 = 125 < 128); at: 32 and past.
  const rows: [number, "none" | "near" | "at"][] = [
    [0, "none"], [24, "none"], [25, "none"], [26, "near"], [27, "near"], [31, "near"], [32, "at"], [33, "at"], [40, "at"],
  ];
  it.each(rows)("held %i: %s", (held, want) => {
    expect(planCapNotice(input({ held })).limit.kind).toBe(want);
  });

  it("every boundary row was read (anti-vacuity)", () => {
    expect(rows.length).toBe(9);
    expect(rows.filter(([, k]) => k === "near").length, "the near band is more than a single held count").toBeGreaterThan(1);
  });

  it("the near line carries the held count, the limit and what Pro raises it to; the at line carries the limit", () => {
    expect(planCapNotice(input({ held: 26 })).limit).toEqual({ kind: "near", held: 26, cap: CAP, max: BIG_FORMAT, saving: null });
    expect(planCapNotice(input({ held: 32 })).limit).toEqual({ kind: "at", cap: CAP, waiting: 0, offer: "upgrade" });
  });

  it("the limit is read, not typed: a limit of 8 and of 100 move the bands with it (the differential)", () => {
    // 8: near from held 7 (7 x 5 = 35 >= 32), at 8. 100: near from 80, at 100.
    expect(planCapNotice(input({ planCap: 8, doorCap: 8, held: 6 })).limit.kind).toBe("none");
    expect(planCapNotice(input({ planCap: 8, doorCap: 8, held: 7 })).limit.kind).toBe("near");
    expect(planCapNotice(input({ planCap: 8, doorCap: 8, held: 8 })).limit.kind).toBe("at");
    expect(planCapNotice(input({ planCap: 100, doorCap: 100, held: 79 })).limit.kind).toBe("none");
    expect(planCapNotice(input({ planCap: 100, doorCap: 100, held: 80 })).limit.kind).toBe("near");
    expect(planCapNotice(input({ planCap: 100, doorCap: 100, held: 100 })).limit.kind).toBe("at");
  });
});

describe("a format that starts no more than the limit: Pro raises nothing, so no plan prompt", () => {
  it("a format maximum below the limit is the limit that binds: the format's line, no plan line, no offer", () => {
    // limit 32, format 20: Start refuses past 20 whatever the plan.
    expect(planCapNotice(input({ formatMax: 20, held: 15 })).limit).toEqual({ kind: "none" });
    expect(planCapNotice(input({ formatMax: 20, held: 16 })).limit).toEqual({ kind: "formatNear", held: 16, max: 20 });
    expect(planCapNotice(input({ formatMax: 20, held: 20 })).limit).toEqual({ kind: "formatAt", max: 20, waiting: 0 });
    expect(planCapNotice(input({ formatMax: 20, held: 21, startField: 21 })).limit).toEqual({ kind: "formatOver", held: 21, max: 20 });
  });

  it("Start counts entrants, not places held: sign-ups let in take the places to the maximum, but only the entrants over it are to be removed", () => {
    // 24 places held under a 20-entrant format, 18 of them entrants (6 are sign-ups let in, not entrants yet): at the maximum, nothing to remove.
    expect(planCapNotice(input({ formatMax: 20, held: 24, startField: 18 })).limit).toEqual({ kind: "formatAt", max: 20, waiting: 0 });
    // 23 entrants against 20: three to remove, whatever else is held. The count in the line is Start's, so 23 and not the 26 held.
    expect(planCapNotice(input({ formatMax: 20, held: 26, startField: 23 })).limit).toEqual({ kind: "formatOver", held: 23, max: 20 });
    // Exactly at the maximum on both counts: at, not over.
    expect(planCapNotice(input({ formatMax: 20, held: 20, startField: 20 })).limit.kind).toBe("formatAt");
  });

  it("a format maximum equal to the limit: the tie goes to the format (Pro adds nothing)", () => {
    expect(planCapNotice(input({ formatMax: CAP, held: 26 })).limit.kind).toBe("formatNear");
    expect(planCapNotice(input({ formatMax: CAP, held: 32 })).limit.kind).toBe("formatAt");
  });

  it("a format maximum above the limit: the plan's line, and the format's maximum is what Pro raises it to", () => {
    expect(planCapNotice(input({ formatMax: CAP + 1, held: 26 })).limit).toEqual({ kind: "near", held: 26, cap: CAP, max: CAP + 1, saving: null });
  });
});

describe("the card-fee saving (I9): the places still to be paid, never the places held", () => {
  it("fee 1,250, limit 32, 26 paid, 5% to 3%: 1,250 x 6 x 200 / 10,000 = 150 (the old 'held x fee' reading gives 650)", () => {
    const n = planCapNotice(withFee({ held: 26, paid: 26 }));
    expect(n.limit).toEqual({
      kind: "near", held: 26, cap: CAP, max: BIG_FORMAT,
      saving: { fromBps: FROM, toBps: TO, savingMinor: 150, currency: "usd" },
    });
    // The differential: reading the held count (26) where the unpaid places (32 - 26 = 6) belong would say 650.
    expect(1250 * 26 * 200 / 10_000, "premise: the wrong reading differs from the right one").toBe(650);
    expect(150).not.toBe(650);
  });

  it("nobody paid yet: every place up to the limit is still to be paid (1,250 x 32 x 200 / 10,000 = 800)", () => {
    const n = planCapNotice(withFee({ held: 26, paid: 0 }));
    expect(n.limit.kind === "near" && n.limit.saving?.savingMinor).toBe(800);
  });

  it("a different fee and gap move the figure (100 x 12 x 150 / 10,000 = 18): the saving is computed, not remembered", () => {
    const n = planCapNotice(withFee({ feeMinor: 100, fromBps: 450, toBps: 300, held: 26, paid: 20 }));
    expect(n.limit.kind === "near" && n.limit.saving?.savingMinor).toBe(18);
  });

  it("rounds half up: 1,250 x 1 x 100 / 10,000 = 12.5 reads 13", () => {
    const n = planCapNotice(withFee({ fromBps: 400, toBps: 300, held: 26, paid: 31 }));
    expect(n.limit.kind === "near" && n.limit.saving?.savingMinor).toBe(13);
  });

  it("every place paid (paid = the limit): no figure, the near line stays", () => {
    const n = planCapNotice(withFee({ held: 30, paid: CAP }));
    expect(n.limit).toEqual({ kind: "near", held: 30, cap: CAP, max: BIG_FORMAT, saving: null });
  });

  it("more paid than the limit (a lowered plan): still no figure, never a negative one", () => {
    const n = planCapNotice(withFee({ held: 30, paid: CAP + 5 }));
    expect(n.limit.kind === "near" && n.limit.saving).toBe(null);
  });

  it("a rate already locked on the competition (a paid entry was taken): no figure, the rate cannot change", () => {
    const n = planCapNotice(withFee({ held: 26, paid: 10, feeLocked: true }));
    expect(n.limit.kind === "near" && n.limit.saving).toBe(null);
  });

  it("an offline or free division: no card fee, no figure", () => {
    for (const over of [{ takesCard: false }, { feeMinor: 0 }, { feeMinor: null }]) {
      const n = planCapNotice(withFee({ held: 26, paid: 10, ...over }));
      expect(n.limit.kind === "near" && n.limit.saving, JSON.stringify(over)).toBe(null);
    }
  });

  it("a rate that cannot be read, or that does not drop (a pass fee already below Pro's): no figure", () => {
    // 250 (a pass's rate) to 300 (Pro's) is a RISE: Pro would not save anything, so the line says nothing about the fee.
    const cases: Partial<PlanCapNoticeInput>[] = [
      { fromBps: null }, { toBps: null }, { fromBps: 250, toBps: 300 }, { fromBps: 300, toBps: 300 },
    ];
    let checked = 0;
    for (const over of cases) {
      const n = planCapNotice(withFee({ held: 26, paid: 10, ...over }));
      expect(n.limit.kind === "near" && n.limit.saving, JSON.stringify(over)).toBe(null);
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  it("a saving that rounds to nothing is no figure (a fee of 1 unit at 200 bps over 1 place = 0.02)", () => {
    const n = planCapNotice(withFee({ feeMinor: 1, held: 26, paid: 31 }));
    expect(n.limit.kind === "near" && n.limit.saving).toBe(null);
  });

  it("the saving is said on the near line only: at the limit the line carries none", () => {
    const n = planCapNotice(withFee({ held: 32, paid: 10 }));
    expect(n.limit.kind).toBe("at");
    expect(JSON.stringify(n.limit)).not.toContain("saving");
  });
});

describe("a format with no maximum: Pro has no limit there", () => {
  it("max is null, so the copy says there is no limit instead of a number", () => {
    const n = planCapNotice(input({ formatMax: null, held: 26 }));
    expect(n.limit).toEqual({ kind: "near", held: 26, cap: CAP, max: null, saving: null });
  });
  it("and the saving still rides on it", () => {
    const n = planCapNotice(withFee({ formatMax: null, held: 26, paid: 26 }));
    expect(n.limit.kind === "near" && n.limit.max).toBe(null);
    expect(n.limit.kind === "near" && n.limit.saving?.savingMinor).toBe(150);
  });
});

describe("a limit that is not the plan's own is the division's limit: said so, and Pro is not offered", () => {
  it("a staff limit near and at: its own kinds, no max, no saving, no offer", () => {
    expect(planCapNotice(withFee({ capOwner: "special", held: 26, paid: 10 })).limit).toEqual({ kind: "specialNear", held: 26, cap: CAP });
    expect(planCapNotice(withFee({ capOwner: "special", held: 32, paid: 10 })).limit).toEqual({ kind: "specialAt", cap: CAP, waiting: 0 });
  });
  it("below its band: nothing", () => {
    expect(planCapNotice(input({ capOwner: "special", held: 25 })).limit.kind).toBe("none");
  });
});

// A limit staff set for this ORGANISATION is told as that, in its own kinds: it is not the plan's figure even when the number happens to
// be the plan's (the server decides the owner; this is what each owner says). A plan change would not move it, so nothing is offered.
describe("a limit staff set for this organisation: said so, no max, no saving, no offer", () => {
  it("near and at: its own kinds, however the card fee stands", () => {
    expect(planCapNotice(withFee({ capOwner: "staff", held: 26, paid: 10 })).limit).toEqual({ kind: "staffNear", held: 26, cap: CAP });
    expect(planCapNotice(withFee({ capOwner: "staff", held: 32, paid: 10 })).limit).toEqual({ kind: "staffAt", cap: CAP, waiting: 0 });
  });
  it("below its band: nothing; the waiting count rides on the at line", () => {
    expect(planCapNotice(input({ capOwner: "staff", held: 25 })).limit.kind).toBe("none");
    expect(planCapNotice(input({ capOwner: "staff", held: 32, waiting: 2 })).limit).toEqual({ kind: "staffAt", cap: CAP, waiting: 2 });
  });
  it("the same figures under the plan's own owner offer Pro (the pair that tells the owners apart)", () => {
    expect(planCapNotice(input({ capOwner: "plan", held: 32 })).limit).toMatchObject({ kind: "at", offer: "upgrade" });
    expect(planCapNotice(input({ capOwner: "plan", held: 26 })).limit.kind).toBe("near");
  });
  it("on an online division the plan's line binding still says whose it is", () => {
    expect(planCapNotice(input({ onlineBinder: "plan", formatMax: 1666, capOwner: "staff", held: 26 })).limit.kind).toBe("staffNear");
  });
});

describe("no plan limit (Pro, an Event Pass): the format's maximum, with no upgrade", () => {
  const FORMAT = 100; // stand-in: a league whose draw fits 100 entrants
  // Every held place is an entrant here (`startField` follows `held`); the sign-up case is its own test above.
  const pro = (over: Partial<PlanCapNoticeInput>) => input({ planCap: null, doorCap: null, formatMax: FORMAT, startField: over.held ?? 0, ...over });
  const rows: [number, string][] = [
    [0, "none"], [79, "none"], [80, "formatNear"], [99, "formatNear"], [100, "formatAt"], [101, "formatOver"], [250, "formatOver"],
  ];
  it.each(rows)("held %i: %s", (held, want) => {
    expect(planCapNotice(pro({ held })).limit.kind).toBe(want);
  });
  it("every row read (anti-vacuity)", () => {
    expect(rows.length).toBe(7);
  });
  it("over says how many are held and the maximum (Start refuses)", () => {
    expect(planCapNotice(pro({ held: 101 })).limit).toEqual({ kind: "formatOver", held: 101, max: FORMAT });
  });
  it("a ladder has no maximum: no line however many are held", () => {
    expect(planCapNotice(pro({ formatMax: null, held: 5_000 })).limit.kind).toBe("none");
  });
  it("a started division is past Start: no limit line (its field is run by the format now)", () => {
    expect(planCapNotice(pro({ held: 101, started: true })).limit.kind).toBe("none");
  });
});

describe("a started division: the plan's limit no longer applies, nothing is said about it", () => {
  it("planCap is null once running (planCapIn), so no plan line however many are held", () => {
    expect(planCapNotice(input({ planCap: null, doorCap: null, started: true, held: 40 })).limit.kind).toBe("none");
  });
});

describe("online chess: judged by the doors' three lines, the size prompt stays where it is", () => {
  const online = (over: Partial<PlanCapNoticeInput>) => input({ onlineBinder: "plan", formatMax: 1666, ...over });

  it("the plan binds (a limit below the online maximum): the plan's line, and Pro reaches the online maximum, not the format's", () => {
    expect(planCapNotice(online({ held: 26 })).limit).toEqual({ kind: "near", held: 26, cap: CAP, max: ONLINE_MAX, saving: null });
    expect(planCapNotice(online({ held: 32 })).limit.kind).toBe("at");
  });

  it("the size TIES the limit (a ladder size equal to it): Pro raises nothing, so the near line promises nothing and says nothing", () => {
    // limit 32, bought size 32 (tie: the plan is named the binder). After an upgrade the doors still stop at min(size, 256) = 32.
    expect(planCapNotice(online({ size: CAP, held: 26 })).limit).toEqual({ kind: "none" });
    expect(planCapNotice(online({ size: CAP, held: 31 })).limit).toEqual({ kind: "none" });
    // At the limit the offer stays: it is the first move the organiser has, and the size prompt is the second.
    expect(planCapNotice(online({ size: CAP, held: 32 })).limit).toEqual({ kind: "at", cap: CAP, waiting: 0, offer: "upgrade" });
  });

  it("a size above the limit is what Pro reaches (not the online maximum), and the format's maximum when that is lower", () => {
    expect(planCapNotice(online({ size: 64, held: 26 })).limit).toEqual({ kind: "near", held: 26, cap: CAP, max: 64, saving: null });
    expect(planCapNotice(online({ size: 128, formatMax: 100, held: 26 })).limit).toEqual({ kind: "near", held: 26, cap: CAP, max: 100, saving: null });
    // A size of 256 and a format with no maximum: the online maximum.
    expect(planCapNotice(online({ size: ONLINE_MAX, formatMax: null, held: 26 })).limit).toEqual({ kind: "near", held: 26, cap: CAP, max: ONLINE_MAX, saving: null });
  });

  it("no live package (no size): the plan and 256 are the lines left, so Pro reaches the online maximum", () => {
    expect(planCapNotice(online({ size: null, formatMax: null, held: 26 })).limit).toEqual({ kind: "near", held: 26, cap: CAP, max: ONLINE_MAX, saving: null });
  });

  it("the bought size binds: no plan line at all (the size prompt already exists)", () => {
    // a 24-place size under a 32 limit: held 20 is near the size, not the plan
    for (const held of [0, 19, 20, 24, 25]) {
      const n = planCapNotice(online({ onlineBinder: "size", doorCap: 24, held }));
      expect(n.limit, `held ${held}`).toEqual({ kind: "none" });
    }
  });

  it("the online maximum binds (no plan limit, or one at or above 256): the maximum is said, nothing is offered", () => {
    const o = (held: number) => planCapNotice(online({ planCap: null, doorCap: ONLINE_MAX, onlineBinder: "online", formatMax: 1666, held })).limit;
    expect(o(204).kind).toBe("none"); // 204 x 5 = 1020 < 1024
    expect(o(205)).toEqual({ kind: "onlineNear", held: 205, max: ONLINE_MAX });
    expect(o(ONLINE_MAX)).toEqual({ kind: "onlineAt", max: ONLINE_MAX, waiting: 0 });
  });

  it("a format below the online maximum binds first (the format answers first at the doors): its line, not the online one", () => {
    const n = planCapNotice(online({ planCap: null, doorCap: ONLINE_MAX, onlineBinder: "online", formatMax: 64, held: 52 }));
    expect(n.limit).toEqual({ kind: "formatNear", held: 52, max: 64 });
  });

  it("a staff limit on an online division: the division's limit, no offer", () => {
    expect(planCapNotice(online({ capOwner: "special", held: 26 })).limit.kind).toBe("specialNear");
  });

  it("a format with no maximum on an online division: Pro reaches the online maximum (a number, not 'no limit')", () => {
    const n = planCapNotice(online({ formatMax: null, held: 26 }));
    expect(n.limit).toEqual({ kind: "near", held: 26, cap: CAP, max: ONLINE_MAX, saving: null });
  });
});

describe("the waiting list: an upgrade promotes nobody, so the desk says who is waiting", () => {
  it("at the limit with people waiting: the prompt carries how many", () => {
    expect(planCapNotice(input({ held: 32, waiting: 5 })).limit).toEqual({ kind: "at", cap: CAP, waiting: 5, offer: "upgrade" });
    expect(planCapNotice(input({ held: 32, waiting: 5 })).waiting).toEqual({ kind: "none" });
  });

  it("room again and people still waiting (after an upgrade, a withdrawal): the room line, on every plan", () => {
    // Pro: no plan limit; 40 held, 3 waiting, a format that starts 100.
    const pro = planCapNotice(input({ planCap: null, doorCap: null, formatMax: 100, held: 40, waiting: 3 }));
    expect(pro.waiting).toEqual({ kind: "room", waiting: 3 });
    // Community with a place free: 31 of 32 held, 2 waiting.
    expect(planCapNotice(input({ held: 31, waiting: 2 })).waiting).toEqual({ kind: "room", waiting: 2 });
  });

  it("nobody waiting: neither line", () => {
    expect(planCapNotice(input({ planCap: null, doorCap: null, formatMax: null, held: 10, waiting: 0 })).waiting).toEqual({ kind: "none" });
    expect(planCapNotice(input({ held: 32, waiting: 0 })).limit).toEqual({ kind: "at", cap: CAP, waiting: 0, offer: "upgrade" });
  });

  it("no room, so no room line: at the doors' cap (the plan's, the bought size's), or when Promote's verdict is not ok", () => {
    expect(planCapNotice(input({ held: 32, waiting: 4 })).waiting.kind, "at the plan's limit").toBe("none");
    expect(planCapNotice(input({ onlineBinder: "size", doorCap: 24, held: 24, waiting: 4 })).waiting.kind, "at the bought size").toBe("none");
    // The format's maximum and the division's capacity are judged by Promote's own verdict, on the registrations holding a place: whatever
    // it says is what the line says, even with places held to spare.
    expect(planCapNotice(input({ planCap: null, doorCap: null, held: 3, waiting: 4, promotionOk: false })).waiting.kind, "Promote would refuse or ask").toBe("none");
  });

  it("room under the doors' cap and Promote saying ok: the room line; either half alone is not enough", () => {
    const base = { planCap: null, doorCap: 100, held: 30, waiting: 2 };
    expect(planCapNotice(input({ ...base, promotionOk: true })).waiting).toEqual({ kind: "room", waiting: 2 });
    expect(planCapNotice(input({ ...base, promotionOk: false })).waiting).toEqual({ kind: "none" });
    expect(planCapNotice(input({ ...base, held: 100, promotionOk: true })).waiting).toEqual({ kind: "none" });
  });

  it("the waiting count rides on every 'at' line (plan, a staff limit, the format, the online maximum)", () => {
    expect(planCapNotice(input({ capOwner: "special", held: 32, waiting: 2 })).limit).toEqual({ kind: "specialAt", cap: CAP, waiting: 2 });
    expect(planCapNotice(input({ formatMax: 20, held: 20, waiting: 2 })).limit).toEqual({ kind: "formatAt", max: 20, waiting: 2 });
    expect(planCapNotice(input({ planCap: null, doorCap: ONLINE_MAX, onlineBinder: "online", formatMax: null, held: ONLINE_MAX, waiting: 2 })).limit)
      .toEqual({ kind: "onlineAt", max: ONLINE_MAX, waiting: 2 });
  });

  it("a started division with room and people waiting still gets the room line (it is not about the plan)", () => {
    expect(planCapNotice(input({ planCap: null, doorCap: null, started: true, formatMax: null, held: 10, waiting: 2 })).waiting).toEqual({ kind: "room", waiting: 2 });
  });
});

describe("what Pro raises the limit to is Pro's own figure, held to the format's maximum (owner decision 2026-12-13: Pro holds 64)", () => {
  // Stand-in figures, not plan rows: a limit of 32 (CAP) and a Pro figure of 100 above it; the answers are worked from the rule "the lower
  // of Pro's figure and the format's maximum".
  const PRO = 100;
  const near = (over: Partial<PlanCapNoticeInput>) => planCapNotice(input({ held: 26, ...over })).limit;

  it("a format that starts more than Pro holds: Pro's figure, not the format's", () => {
    expect(near({ proFigure: PRO })).toEqual({ kind: "near", held: 26, cap: CAP, max: PRO, saving: null });
  });

  it("a format that starts fewer than Pro holds: the format's maximum (the right answer differs from Pro's figure)", () => {
    expect(near({ proFigure: PRO, formatMax: 50 })).toEqual({ kind: "near", held: 26, cap: CAP, max: 50, saving: null });
  });

  it("a format with no maximum: Pro's figure, so the line no longer says Pro has no limit", () => {
    expect(near({ proFigure: PRO, formatMax: null })).toEqual({ kind: "near", held: 26, cap: CAP, max: PRO, saving: null });
  });

  it("no Pro figure stated and no format maximum: the 'no limit' answer is still what a catalogue that says so gets", () => {
    expect(near({ proFigure: null, formatMax: null })).toEqual({ kind: "near", held: 26, cap: CAP, max: null, saving: null });
  });

  it("a Pro figure no higher than today's limit raises nothing: no line promises it", () => {
    expect(near({ proFigure: CAP, formatMax: null }).kind).toBe("none");
    expect(near({ proFigure: CAP - 1, formatMax: null }).kind).toBe("none");
  });

  it("an online division: the lowest of Pro's figure, the bought size and the online maximum", () => {
    const online = { onlineBinder: "plan" as const };
    expect(near({ ...online, proFigure: PRO, size: ONLINE_MAX, formatMax: null })).toMatchObject({ kind: "near", max: PRO });
    expect(near({ ...online, proFigure: PRO, size: 64, formatMax: null })).toMatchObject({ kind: "near", max: 64 });
    expect(near({ ...online, proFigure: ONLINE_MAX * 2, size: null, formatMax: null })).toMatchObject({ kind: "near", max: ONLINE_MAX });
  });
});
