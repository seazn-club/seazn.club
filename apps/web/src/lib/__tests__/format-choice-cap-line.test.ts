// The picked card's entrant line (plan limits PR 2: B3, and its fix round): what it says for an online chess division, and who it may
// name Community for. Pure, no database: every input is a plain number, labelled as a stand-in where it is not a plan's figure.
//
// Expected values are written from the rule, never read back from `capLine`:
//   * an ONLINE chess division is held to the largest package size on sale on every plan (the last of `ONLINE_SIZES`, read off the ladder:
//     256 came off sale, so it is 128 and no longer the platform's 256), so no line may state more than that for it - whatever the format
//     could start;
//   * "Community" names Community's OWN figure and the viewer on Community: a staff limit, a size pack or a retired pass is a different
//     figure, and the line then says the smaller of that figure and the format's maximum without a plan's name.
import { describe, expect, it } from "vitest";
import { ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION as PLATFORM_LINE } from "@/lib/online-chess-cap";
import { ONLINE_SIZES } from "@/lib/online-chess-package";
import { capLine, entrantCapFor, formatPickerView, type CapLine } from "@/lib/division-builder/format-choice";
import { OPENING_PLAN, openingKnobs } from "@/lib/division-builder/model";
import { buildTemplateStages, templatesForSport } from "@/lib/format-templates";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import type { ViewerPlan } from "@/lib/viewer-plan";

/** The online maximum a card may state: the largest size on sale. The right answer differs from the platform line the doors judge at (256),
 *  or a card that still stated 256 would pass. */
const ONLINE_MAX = ONLINE_SIZES[ONLINE_SIZES.length - 1]!;
it("premise: the online maximum a card states is the largest size on sale, under the platform line", () => {
  expect(ONLINE_MAX, "the largest size on sale").toBeLessThan(PLATFORM_LINE);
  expect(ONLINE_MAX, "above Community-sized stand-ins").toBeGreaterThan(40);
});

// Stand-ins for a limit that applies, below and above the online maximum. Not a plan's figure: nothing here asks any plan.
const BELOW = 40;
const ABOVE = ONLINE_MAX + 44;
// A format's maximum far above the online maximum, one below it, and none.
const BIG = ONLINE_MAX * 16;

describe("the line for an online chess division is held to the online maximum", () => {
  const cases: [string, Parameters<typeof capLine>, CapLine][] = [
    ["no plan limit, a format that starts far more: the online maximum", [null, BIG, false, true], { kind: "format", max: ONLINE_MAX }],
    ["no plan limit, a format below the online maximum: its own maximum (the right answer differs from 256)", [null, ONLINE_MAX - 1, false, true], { kind: "format", max: ONLINE_MAX - 1 }],
    ["no plan limit, a format with no maximum: the online maximum", [null, null, false, true], { kind: "format", max: ONLINE_MAX }],
    ["a plan limit below it, Community's own: Pro reaches the online maximum, not the format's", [BELOW, BIG, true, true], { kind: "plan", cap: BELOW, max: ONLINE_MAX }],
    ["a plan limit below it, a format with no maximum: Pro reaches the online maximum", [BELOW, null, true, true], { kind: "plan", cap: BELOW, max: ONLINE_MAX }],
    ["a plan limit below it, a format below the online maximum: Pro reaches the format's", [BELOW, ONLINE_MAX - 1, true, true], { kind: "plan", cap: BELOW, max: ONLINE_MAX - 1 }],
    ["a special limit above the online maximum: the online maximum, no plan named", [ABOVE, BIG, false, true], { kind: "format", max: ONLINE_MAX }],
    ["a special limit below it: that limit", [BELOW, BIG, false, true], { kind: "format", max: BELOW }],
    ["a Community plan limit at or above the online maximum: Pro adds nothing, so the online maximum alone", [ONLINE_MAX, BIG, true, true], { kind: "format", max: ONLINE_MAX }],
  ];
  it.each(cases)("%s", (_name, args, want) => {
    expect(capLine(...args)).toEqual(want);
  });

  it("the same inputs for a division that is not online are untouched (the format's own maximum stands)", () => {
    expect(capLine(null, BIG, false, false)).toEqual({ kind: "format", max: BIG });
    expect(capLine(BELOW, BIG, true, false)).toEqual({ kind: "plan", cap: BELOW, max: BIG });
    expect(capLine(BELOW, null, true, false)).toEqual({ kind: "plan", cap: BELOW, max: null });
  });

  it("sweep: no line for an online division ever states a figure above the online maximum, nor names a plan it was not asked to", () => {
    const planCaps = [null, 1, BELOW, ONLINE_MAX - 1, ONLINE_MAX, ONLINE_MAX + 1, ABOVE];
    const maxes = [null, 1, BELOW, ONLINE_MAX - 1, ONLINE_MAX, ONLINE_MAX + 1, BIG];
    let checked = 0;
    let stated = 0;
    for (const planCap of planCaps) {
      for (const pickedMax of maxes) {
        for (const community of [true, false]) {
          for (const online of [true, false]) {
            const line = capLine(planCap, pickedMax, community, online);
            const figures = line.kind === "format" ? [line.max] : line.kind === "plan" ? [line.cap, ...(line.max === null ? [] : [line.max])] : [];
            if (online && line.kind !== "none") {
              for (const f of figures.slice(line.kind === "plan" ? 1 : 0)) {
                expect(f, `online: ${JSON.stringify({ planCap, pickedMax, community })} states ${f}`).toBeLessThanOrEqual(ONLINE_MAX);
                stated++;
              }
              if (line.kind === "plan") expect(line.max, "online: Pro's reach is a number, never 'the format's maximum'").not.toBeNull();
            }
            if (!community) expect(line.kind, `a special limit never names Community: ${JSON.stringify({ planCap, pickedMax, online })}`).not.toBe("plan");
            if (pickedMax !== null && line.kind === "format") expect(line.max, "never above the format's own maximum").toBeLessThanOrEqual(pickedMax);
            checked++;
          }
        }
      }
    }
    expect(checked, "anti-vacuity: every combination read").toBe(planCaps.length * maxes.length * 4);
    expect(stated, "anti-vacuity: online lines that state a figure were checked").toBeGreaterThan(20);
  });

  it("through the picker's own view: an online Swiss and an online knockout (formats the online refusal lets through) state 256, on a Pro viewer", () => {
    const offer = templatesForSport("badminton", ["individual"]).map((t) => t.key);
    const online = ["swiss", "knockout"].filter((k) => offer.includes(k));
    expect(online.length, "premise: both formats are offered").toBe(2);
    let checked = 0;
    for (const template of online) {
      const stages = buildTemplateStages(template, openingKnobs(OPENING_PLAN.entrants));
      const own = formatMaxEntrants(stages[0]!);
      expect(own, `premise: ${template} can start more than the online maximum`).toBeGreaterThan(ONLINE_MAX);
      const input = { offer, plan: { ...OPENING_PLAN, matchMinutes: 20 }, template, stages, showAll: false, templateLocks: {}, carryAllowed: true, standingsCarry: "none" as const };
      expect(formatPickerView({ ...input, entrantCap: { cap: null, community: false, proFigure: null }, onlineChess: true }).capLine, `${template}, online`).toEqual({ kind: "format", max: ONLINE_MAX });
      expect(formatPickerView({ ...input, entrantCap: { cap: null, community: false, proFigure: null } }).capLine, `${template}, not online: its own maximum`).toEqual({ kind: "format", max: own });
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe("Community is named only for Community's own figure, on a Community viewer", () => {
  // Community's figure here is a stand-in the function is handed; the page reads the real one from the catalogue.
  const FIGURE = 32;
  const viewers: ViewerPlan[] = ["community", "pro", "enterprise", "unknown"];

  it("a Community viewer whose limit IS Community's figure: named", () => {
    expect(entrantCapFor(FIGURE, "community", FIGURE)).toEqual({ cap: FIGURE, community: true, proFigure: null });
  });

  it("a Community viewer with any other finite limit (a staff limit, a size pack, a retired pass): not named, and the limit is kept as it is", () => {
    for (const other of [FIGURE - 1, FIGURE + 1, FIGURE * 16]) {
      expect(entrantCapFor(other, "community", FIGURE), `limit ${other}`).toEqual({ cap: other, community: false, proFigure: null });
    }
  });

  it("no plan limit (Pro, or an Event Pass on this competition): never named", () => {
    for (const viewer of viewers) expect(entrantCapFor(null, viewer, FIGURE), viewer).toEqual({ cap: null, community: false, proFigure: null });
  });

  it("a viewer who is not on Community is never named, even when the limit equals Community's figure", () => {
    let checked = 0;
    for (const viewer of viewers.filter((v) => v !== "community")) {
      expect(entrantCapFor(FIGURE, viewer, FIGURE), viewer).toEqual({ cap: FIGURE, community: false, proFigure: null });
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a Community viewer whose limit is a staff limit that EQUALS Community's figure: not named (the number alone cannot tell the owners apart)", () => {
    expect(entrantCapFor(FIGURE, "community", FIGURE, true)).toEqual({ cap: FIGURE, community: false, proFigure: null });
    // The pair: the same figures with no staff limit name Community.
    expect(entrantCapFor(FIGURE, "community", FIGURE, false)).toEqual({ cap: FIGURE, community: true, proFigure: null });
  });

  it("Community's figure unread (the catalogue read failed): the limit is stated without a plan's name, never with a guessed one", () => {
    expect(entrantCapFor(FIGURE, "community", null)).toEqual({ cap: FIGURE, community: false, proFigure: null });
  });
});

describe("what Pro reaches is Pro's own figure, held to the format's maximum (owner decision 2026-12-13: Pro holds 64)", () => {
  // Stand-ins for the three figures: Community's limit, Pro's and a format that starts more than either. The rule is the lower of Pro's figure
  // and the format's maximum, as at every door; none of these is a plan's figure, and nothing asks a plan.
  const COMMUNITY = 16;
  const PRO = 64;
  const cases: [string, Parameters<typeof capLine>, CapLine][] = [
    ["a format that starts more than Pro holds: Pro's figure, not the format's", [COMMUNITY, PRO * 2, true, false, false, PRO], { kind: "plan", cap: COMMUNITY, max: PRO }],
    ["a format that starts fewer than Pro holds: the format's (the right answer differs from Pro's figure)", [COMMUNITY, 32, true, false, false, PRO], { kind: "plan", cap: COMMUNITY, max: 32 }],
    ["a format with no maximum: Pro's figure, not 'no limit'", [COMMUNITY, null, true, false, false, PRO], { kind: "plan", cap: COMMUNITY, max: PRO }],
    ["Pro states none and the format none: the old 'no limit' answer still stands for a catalogue that says so", [COMMUNITY, null, true, false, false, null], { kind: "plan", cap: COMMUNITY, max: null }],
    ["a format that starts no more than Community's limit: Pro adds nothing, so the format's maximum alone", [COMMUNITY, 12, true, false, false, PRO], { kind: "format", max: 12 }],
    ["online chess: held to the online maximum and Pro's figure, the lower", [COMMUNITY, null, true, true, false, PRO], { kind: "plan", cap: COMMUNITY, max: PRO }],
    ["a Pro viewer (not Community): the lower of its own limit and the format's, no plan named", [PRO, PRO * 2, false, false, false, PRO], { kind: "format", max: PRO }],
    ["a card the plan does not include: the format's maximum alone, Pro's figure unread", [COMMUNITY, 40, true, false, true, PRO], { kind: "format", max: 40 }],
  ];
  it.each(cases)("%s", (_name, args, want) => {
    expect(capLine(...args)).toEqual(want);
  });

  it("the page's `entrantCapFor` carries Pro's figure to the line, and the picker's view states it", () => {
    expect(entrantCapFor(COMMUNITY, "community", COMMUNITY, false, PRO)).toEqual({ cap: COMMUNITY, community: true, proFigure: PRO });
    const offer = templatesForSport("badminton", ["individual"]).map((t) => t.key);
    const template = "knockout";
    expect(offer, "premise: the format is offered").toContain(template);
    const stages = buildTemplateStages(template, openingKnobs(OPENING_PLAN.entrants));
    expect(formatMaxEntrants(stages[0]!), "premise: a knockout starts more than Pro's figure").toBeGreaterThan(PRO);
    const input = { offer, plan: { ...OPENING_PLAN, matchMinutes: 20 }, template, stages, showAll: false, templateLocks: {}, carryAllowed: true, standingsCarry: "none" as const };
    expect(formatPickerView({ ...input, entrantCap: entrantCapFor(COMMUNITY, "community", COMMUNITY, false, PRO) }).capLine).toEqual({ kind: "plan", cap: COMMUNITY, max: PRO });
  });
});
