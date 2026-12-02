// Per-sport overlay PR 2 (defect "window roll-off cuts an on-air sponsor card", found on stg 2026-12-01): the planner side.
//
// A card whose break merely ROLLED OUT of the `recent` window is not an undone card. The planner keeps a FROZEN assignment in
// `plan.airings` after its break leaves the window — for as long as a card could still be on air — and drops it the moment its
// break is undone (the break is then absent from `breaks`, which carries no undone event).
//
// Where the expected values come from — never from the planner's own output:
//   - the sports and break kinds: every shipped module's declared `naturalBreaks.kinds` (the registry, never a typed list);
//   - the hold: `SPONSOR_HOLD_MS_BY_SIZE[size]` of that declaration;
//   - how far the window moves: `OVERLAY_RECENT_WINDOW` events after the break push it out (the window is the LAST eight);
//   - how long a frozen card may wait: `SPONSOR_STALE_MS` (spec §3.4).
import { builtinModules } from "@seazn/engine/sports";
import { describe, expect, it } from "vitest";
import { OVERLAY_RECENT_WINDOW } from "@/lib/overlay-recent-types";
import {
  SPONSOR_HOLD_MS_BY_SIZE,
  SPONSOR_STALE_MS,
  SPONSOR_STYLE_BY_TIER,
  planSponsors,
  sponsorMomentId,
  type BreakDecl,
  type BreakOpened,
  type PlanInput,
  type SponsorAssignment,
  type SponsorCard,
} from "@/lib/sponsor-plan";

const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const iso = (ms: number): string => new Date(ms).toISOString();
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, k) => from + k);

const GOLD: SponsorCard = { id: "card-gold", sponsorId: "sponsor-gold", name: "Gold sponsor", logoUrl: null, tier: "gold", onStream: true };

/** Every declared (sport, kind, size) the registry ships — the sweep's rows. */
const DECLARED = builtinModules.flatMap((m) =>
  (m.naturalBreaks?.kinds ?? []).map((k): { sport: string } & BreakDecl => ({ sport: m.key, kind: k.kind, size: k.size })),
);

const SEQ = 40;
/** The frozen row a first poll wrote for the break at SEQ. A rotation row (position 0), as a minor's is. */
const frozenRow = (d: BreakDecl): SponsorAssignment => ({
  momentId: sponsorMomentId(SEQ, d.kind),
  seq: SEQ,
  sponsorId: GOLD.sponsorId,
  sponsorName: GOLD.name,
  position: 0,
  source: "rotation",
  breakKind: d.kind,
  style: SPONSOR_STYLE_BY_TIER[GOLD.tier],
  holdMs: SPONSOR_HOLD_MS_BY_SIZE[d.size],
  operatorChoiceAt: null,
});
const breakOf = (d: BreakDecl): BreakOpened => ({ seq: SEQ, at: iso(T0), kind: d.kind, size: d.size });

/** The window after `after` more events landed past the break at SEQ: the last OVERLAY_RECENT_WINDOW of them. */
const windowAfter = (after: number): number[] => range(SEQ - OVERLAY_RECENT_WINDOW + 1 + after, SEQ + after);

function plan(d: BreakDecl, o: Partial<PlanInput> = {}) {
  return planSponsors({
    breaks: [breakOf(d)],
    windowSeqs: windowAfter(OVERLAY_RECENT_WINDOW), // rolled off: eight events landed after the break
    settings: { enabled: true, frequency: "busy" },
    cards: [GOLD],
    assignedCards: [],
    assigned: [frozenRow(d)],
    operatorLog: [],
    nextPosition: 1,
    titleCursor: 0,
    now: T0 + 1_000,
    complete: true,
    ...o,
  });
}

describe("a frozen card whose break rolled out of the window keeps airing (every declared break of every sport)", () => {
  it("the sweep reaches every sport's declared kinds, both sizes, and the premise window really excludes the break", () => {
    expect(DECLARED.length, "anti-vacuity: the registry declared no break").toBeGreaterThan(0);
    expect(new Set(DECLARED.map((d) => d.size))).toEqual(new Set(["minor", "major"]));
    expect(new Set(DECLARED.map((d) => d.sport)).size, "a sport with a declared break").toBeGreaterThan(1);
    expect(windowAfter(OVERLAY_RECENT_WINDOW - 1), "premise: seven events after, the break is still the window's first").toContain(SEQ);
    expect(windowAfter(OVERLAY_RECENT_WINDOW), "premise: eight events after, it has rolled off").not.toContain(SEQ);
    expect(windowAfter(OVERLAY_RECENT_WINDOW)).toHaveLength(OVERLAY_RECENT_WINDOW);
  });

  it("rolled off, in the window's last position and beyond, within the stale limit: still an airing with its size's hold, and nothing new is assigned", () => {
    let checked = 0;
    for (const d of DECLARED) {
      for (const after of [OVERLAY_RECENT_WINDOW - 1, OVERLAY_RECENT_WINDOW, OVERLAY_RECENT_WINDOW + 5]) {
        for (const age of [0, SPONSOR_HOLD_MS_BY_SIZE[d.size], SPONSOR_STALE_MS]) {
          const r = plan(d, { windowSeqs: windowAfter(after), now: T0 + age });
          const label = `${d.sport}/${d.kind} after=${after} age=${age}`;
          expect(r.plan?.airings.map((a) => a.momentId), label).toEqual([sponsorMomentId(SEQ, d.kind)]);
          expect(r.plan!.airings[0]!.holdMs, label).toBe(SPONSOR_HOLD_MS_BY_SIZE[d.size]);
          expect(r.plan!.airings[0]!.cardId, label).toBe(GOLD.id);
          // The hub's preview and the writer read these, never `airings`: a roll-off hands out and undoes nothing.
          expect(r.newAssignments, label).toEqual([]);
          expect(r.undone, label).toEqual([]);
          checked++;
        }
      }
    }
    console.log(`roll-off airings checked: ${checked}`);
    expect(checked).toBe(DECLARED.length * 3 * 3);
  });

  it("older than SPONSOR_STALE_MS and out of the window: it does not air (a late page never airs an old card); 1 ms younger still does", () => {
    let checked = 0;
    for (const d of DECLARED) {
      const young = plan(d, { now: T0 + SPONSOR_STALE_MS });
      const old = plan(d, { now: T0 + SPONSOR_STALE_MS + 1 });
      expect(young.plan?.airings, `${d.sport}/${d.kind} at the limit`).toHaveLength(1);
      expect(old.plan, `${d.sport}/${d.kind}: rotation is still on, only the card is gone`).not.toBeNull();
      expect(old.plan?.airings, `${d.sport}/${d.kind} 1 ms past the limit`).toEqual([]);
      expect(old.newAssignments, "an old frozen break is never re-assigned").toEqual([]);
      expect(old.undone, "and is not undone either: its break is live").toEqual([]);
      checked++;
    }
    expect(checked).toBe(DECLARED.length);
  });

  it("the window's own residents are unchanged: a frozen break INSIDE the window airs at any age", () => {
    let checked = 0;
    for (const d of DECLARED) {
      const r = plan(d, { windowSeqs: windowAfter(OVERLAY_RECENT_WINDOW - 1), now: T0 + SPONSOR_STALE_MS * 10 });
      expect(r.plan?.airings.map((a) => a.momentId), `${d.sport}/${d.kind}`).toEqual([sponsorMomentId(SEQ, d.kind)]);
      checked++;
    }
    expect(checked).toBe(DECLARED.length);
  });

  it("an UNDONE break leaves the airings whether or not it had rolled off: it is absent from `breaks`, and `undone` names it", () => {
    let checked = 0;
    for (const d of DECLARED) {
      for (const after of [1, OVERLAY_RECENT_WINDOW - 1, OVERLAY_RECENT_WINDOW, OVERLAY_RECENT_WINDOW + 3]) {
        const r = plan(d, { breaks: [], windowSeqs: windowAfter(after), now: T0 + 1_000 });
        expect(r.plan?.airings, `${d.sport}/${d.kind} after=${after}`).toEqual([]);
        expect(r.undone.map((u) => u.momentId), `${d.sport}/${d.kind} after=${after}`).toEqual([sponsorMomentId(SEQ, d.kind)]);
        checked++;
      }
    }
    expect(checked).toBe(DECLARED.length * 4);
  });

  it("only a FROZEN break is carried past the window: an unassigned, eligible, fresh break outside it is not assigned and does not air", () => {
    let checked = 0;
    for (const d of DECLARED) {
      const r = plan(d, { assigned: [], now: T0 + 1_000 });
      expect(r.newAssignments, `${d.sport}/${d.kind}`).toEqual([]);
      expect(r.plan?.airings, `${d.sport}/${d.kind}`).toEqual([]);
      checked++;
    }
    expect(checked).toBe(DECLARED.length);
  });

  it("a card whose sponsor was unticked after it was assigned still airs rolled off (it rides `assignedCards`, never the ticked list)", () => {
    const d = DECLARED.find((x) => x.size === "major")!;
    const other: SponsorCard = { ...GOLD, id: "card-other", sponsorId: "sponsor-other", name: "Other" };
    const r = plan(d, { cards: [other], assignedCards: [GOLD], now: T0 + 1_000 });
    expect(r.plan?.airings.map((a) => a.cardId)).toEqual([GOLD.id]);
    expect(r.plan?.cards.find((c) => c.id === GOLD.id)?.onStream, "an unticked card never reaches the carousel").toBe(false);
  });
});
