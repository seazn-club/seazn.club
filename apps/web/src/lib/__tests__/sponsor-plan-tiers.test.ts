// Per-sport overlay T4 (spec 2026-11-29 §6.5, R10, R17, R21; plan Calls I7, m13) — sponsors by TIER, every sport.
//
// The look comes from the card's tier alone and the hold from the break's size; a major break goes to a ticked TITLE
// card (source "title", no rotation position, title cards in their own round robin whose cursor the loader reads as the
// org's count of title rows), unless a live Play-next choice takes it first (R21: operator → title claim → rotation).
//
// Where the expected values come from — never from the planner:
//   - the looks and holds: the spec's own table (§6.5: title → banner, gold → banner, silver → lower third, partner →
//     chip; minor 8 s, major 15 s), stated once below and held equal to the planner's two declarations, which the sweep
//     then reads;
//   - the breaks: each sport's ENGINE declaration (`naturalBreaks.kinds`), swept with `forEachSport` (TEST-STRATEGY 6);
//   - the rotation's order: P7 (smooth weighted round robin over `SPONSOR_TIER_WEIGHTS`), restated as an oracle here.
import { describe, expect, it } from "vitest";
import { forEachSport } from "@seazn/engine/testkit";
import {
  SPONSOR_HOLD_MS_BY_SIZE,
  SPONSOR_STYLE_BY_TIER,
  SponsorPlanInputError,
  planSponsors,
  sponsorMomentId,
  titleSponsorOf,
  type BreakDecl,
  type BreakOpened,
  type OperatorLogEntry,
  type PlanInput,
  type SponsorAssignment,
  type SponsorCard,
  type SponsorPlan,
} from "@/lib/sponsor-plan";
import { SPONSOR_TIERS, SPONSOR_TIER_WEIGHTS, type SponsorTier } from "@/lib/sponsor-tiers";

const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const SEC = 1_000;
const iso = (ms: number): string => new Date(ms).toISOString();

/** Spec §6.5 / R10, verbatim: the look each tier airs in, for every design and every sport. */
const SPEC_LOOK: Record<SponsorTier, string> = { title: "banner", gold: "banner", silver: "lower_third", partner: "chip" };
/** Spec §6.5: holds stay by break size — minor 8 s, major 15 s. */
const SPEC_HOLD_MS = { minor: 8_000, major: 15_000 } as const;

const card = (key: string, tier: SponsorTier): SponsorCard => ({
  id: `card-${key}`,
  sponsorId: `sponsor-${key}`,
  name: `${key} sponsor`,
  logoUrl: null,
  tier,
  onStream: true,
});
const TITLE = card("title", "title");
const TITLE_B = card("title-b", "title");
const GOLD = card("gold", "gold");
const SILVER = card("silver", "silver");
const PARTNER = card("partner", "partner");
const PARTNER_B = card("partner-b", "partner");
const ONE_PER_TIER: Record<SponsorTier, SponsorCard> = { title: TITLE, gold: GOLD, silver: SILVER, partner: PARTNER };

const MINOR: BreakDecl = { kind: "over_end", size: "minor" };
const MAJOR: BreakDecl = { kind: "innings_break", size: "major" };
const brk = (seq: number, atMs: number, d: BreakDecl): BreakOpened => ({ seq, at: iso(atMs), kind: d.kind, size: d.size });
const entry = (atMs: number, value: string | null): OperatorLogEntry => ({ at: iso(atMs), field: "next_sponsor_id", value });

function input(over: Partial<PlanInput> = {}): PlanInput {
  return {
    breaks: [],
    windowSeqs: [],
    settings: { enabled: true, frequency: "busy" },
    cards: [TITLE, GOLD, SILVER],
    assignedCards: [],
    assigned: [],
    operatorLog: [],
    nextPosition: 0,
    titleCursor: 0,
    now: T0,
    complete: true,
    ...over,
  };
}
/** One fresh break, alone in its window, planned at once. */
const one = (d: BreakDecl, over: Partial<PlanInput> = {}) =>
  planSponsors(input({ breaks: [brk(1, T0, d)], windowSeqs: [1], now: T0 + SEC, ...over }));

/** P7, restated from its text apart from the planner: each step adds every card's weight to its score, picks the highest
 *  (a tie to the earlier card) and subtracts the total from the pick. One full cycle of card ids. */
function p7(cards: readonly SponsorCard[]): string[] {
  const w = cards.map((c) => SPONSOR_TIER_WEIGHTS[c.tier]);
  const total = w.reduce((s, x) => s + x, 0);
  const score = w.map(() => 0);
  const out: string[] = [];
  for (let step = 0; step < total; step++) {
    for (let k = 0; k < w.length; k++) score[k]! += w[k]!;
    let pick = 0;
    for (let k = 1; k < w.length; k++) if (score[k]! > score[pick]!) pick = k;
    score[pick]! -= total;
    out.push(cards[pick]!.id);
  }
  return out;
}

/** A live match, one writing poll per break (what S5 does), the persisted rows frozen into the next poll; the title
 *  cursor is the persisted title rows' count and the next position the persisted max + 1 (the loader's two reads). */
function liveMatch(breaks: readonly BreakOpened[], over: Partial<PlanInput> = {}): SponsorAssignment[] {
  const assigned: SponsorAssignment[] = [];
  for (const b of breaks) {
    const r = planSponsors(
      input({
        breaks: breaks.filter((x) => x.seq <= b.seq),
        windowSeqs: [b.seq],
        assigned: [...assigned],
        assignedCards: [],
        nextPosition: Math.max(0, ...assigned.map((a) => (a.position === null ? 0 : a.position + 1))),
        titleCursor: assigned.filter((a) => a.source === "title").length,
        now: Date.parse(b.at) + SEC,
        ...over,
      }),
    );
    assigned.push(...r.newAssignments);
  }
  return assigned;
}

describe("T4 — the empty cases first", () => {
  it("no breaks ⇒ no airing on any tier; no title card ⇒ a major goes to the rotation; titleSponsorOf(null) ⇒ null", () => {
    for (const tier of SPONSOR_TIERS) {
      const r = planSponsors(input({ cards: [ONE_PER_TIER[tier]] }));
      expect(r.plan?.airings, tier).toEqual([]);
      expect(r.newAssignments, tier).toEqual([]);
    }
    const noTitle = one(MAJOR, { cards: [GOLD, SILVER] });
    expect(noTitle.newAssignments.map((a) => a.source)).toEqual(["rotation"]);
    expect(titleSponsorOf(null)).toBeNull();
  });
});

describe("T4 — the spec's tables", () => {
  it("SPONSOR_STYLE_BY_TIER and SPONSOR_HOLD_MS_BY_SIZE are the spec's (§6.5), one entry per tier and per size", () => {
    expect(Object.keys(SPONSOR_STYLE_BY_TIER).sort()).toEqual([...SPONSOR_TIERS].sort());
    expect({ ...SPONSOR_STYLE_BY_TIER }).toEqual(SPEC_LOOK);
    expect({ ...SPONSOR_HOLD_MS_BY_SIZE }).toEqual(SPEC_HOLD_MS);
  });
});

describe("T4 — style comes from tier alone, all four tiers, cricket AND non-cricket", () => {
  it("every sport's declared break × every tier: the airing's style is the tier's look and its hold the break's size's (airings counted; 0 ⇒ fail)", () => {
    let airings = 0;
    let silverAtMajor = 0;
    const sportsWithBreaks: string[] = [];
    const visited = forEachSport(({ key, module }) => {
      const kinds = (module.naturalBreaks?.kinds ?? []).map((k): BreakDecl => ({ kind: k.kind, size: k.size }));
      if (kinds.length > 0) sportsWithBreaks.push(key);
      for (const decl of kinds) {
        for (const tier of SPONSOR_TIERS) {
          const r = one(decl, { cards: [ONE_PER_TIER[tier]] });
          expect(r.plan?.airings, `${key} ${decl.kind} ${tier}`).toHaveLength(1);
          const a = r.plan!.airings[0]!;
          expect(a.cardId, `${key} ${decl.kind} ${tier}: the only ticked card airs`).toBe(ONE_PER_TIER[tier].id);
          expect(a.style, `${key} ${decl.kind} ${tier}: style`).toBe(SPEC_LOOK[tier]);
          expect(a.holdMs, `${key} ${decl.kind} ${tier}: hold`).toBe(SPEC_HOLD_MS[decl.size]);
          expect(r.newAssignments[0]!.style, `${key} ${decl.kind} ${tier}: the stored row's style`).toBe(SPEC_LOOK[tier]);
          expect(r.newAssignments[0]!.holdMs).toBe(SPEC_HOLD_MS[decl.size]);
          airings++;
          if (tier === "silver" && decl.size === "major") silverAtMajor++;
        }
      }
    });
    expect(visited, "anti-vacuity: the registry was swept").toBeGreaterThan(0);
    expect(airings, "anti-vacuity: airings checked").toBeGreaterThan(0);
    // The row the old size table gets wrong: silver at a MAJOR break is a lower third held 15 s (the size table: banner).
    expect(silverAtMajor, "silver at a major break was checked").toBeGreaterThan(0);
    // Cricket AND a non-cricket sport were both in the sweep.
    expect(sportsWithBreaks).toContain("cricket");
    expect(sportsWithBreaks.filter((k) => k !== "cricket").length).toBeGreaterThan(0);
  });

  it("one partner per break: every sport at Busy, every tier ticked (two partners) — each break airs exactly one card (partners aired counted)", () => {
    let breaksChecked = 0;
    let partnersAired = 0;
    forEachSport(({ key, module }) => {
      const kinds = (module.naturalBreaks?.kinds ?? []).map((k): BreakDecl => ({ kind: k.kind, size: k.size }));
      if (kinds.length === 0) return;
      // Twelve breaks 100 s apart (past the cooldown), cycling the sport's kinds.
      const breaks = Array.from({ length: 12 }, (_, i) => brk(i + 1, T0 + i * 100 * SEC, kinds[i % kinds.length]!));
      const rows = liveMatch(breaks, { cards: [TITLE, GOLD, SILVER, PARTNER, PARTNER_B] });
      const perBreak = new Map<string, number>();
      for (const a of rows) perBreak.set(a.momentId, (perBreak.get(a.momentId) ?? 0) + 1);
      for (const b of breaks) {
        expect(perBreak.get(sponsorMomentId(b.seq, b.kind)), `${key} seq ${b.seq}`).toBe(1);
        breaksChecked++;
      }
      partnersAired += rows.filter((a) => a.sponsorId === PARTNER.sponsorId || a.sponsorId === PARTNER_B.sponsorId).length;
      for (const a of rows.filter((x) => x.sponsorId === PARTNER.sponsorId || x.sponsorId === PARTNER_B.sponsorId)) {
        expect(a.style, `${key}: a partner airs as the chip`).toBe("chip");
      }
    });
    expect(breaksChecked).toBeGreaterThan(0);
    expect(partnersAired, "anti-vacuity: a partner aired somewhere").toBeGreaterThan(0);
  });
});

describe("T4 — the title claim (R10, I7, m13)", () => {
  it("a major break goes to a ticked title card: source title, position null, banner, 15 s; without one, to the cycle's next", () => {
    const r = one(MAJOR, { nextPosition: 4 });
    expect(r.newAssignments).toHaveLength(1);
    expect(r.newAssignments[0]).toMatchObject({
      sponsorId: TITLE.sponsorId,
      source: "title",
      position: null,
      style: SPEC_LOOK.title,
      holdMs: SPEC_HOLD_MS.major,
      operatorChoiceAt: null,
    });
    // Without a ticked title card: the rotation at the org's next position, as before T4.
    const cards = [GOLD, SILVER];
    const r2 = one(MAJOR, { cards, nextPosition: 4 });
    const cycle = p7(cards);
    const want = cards.find((c) => c.id === cycle[4 % cycle.length])!;
    expect(r2.newAssignments[0]).toMatchObject({ source: "rotation", position: 4, sponsorId: want.sponsorId, style: SPEC_LOOK[want.tier] });
  });

  it("a MINOR break is never title-claimed: the rotation's next, even when the next is the title card", () => {
    const cycle = p7([TITLE, GOLD, SILVER]);
    const at = cycle.indexOf(TITLE.id);
    const r = one(MINOR, { nextPosition: at });
    expect(r.newAssignments[0]).toMatchObject({ source: "rotation", position: at, sponsorId: TITLE.sponsorId, style: SPEC_LOOK.title, holdMs: SPEC_HOLD_MS.minor });
  });

  it("title cards take turns by the persisted cursor: cursor 0 → the first, 1 → the second, 2 → the first; two majors in one poll take two turns", () => {
    const titles = [TITLE, TITLE_B];
    for (const [cursor, want] of [[0, TITLE], [1, TITLE_B], [2, TITLE], [3, TITLE_B]] as const) {
      const r = one(MAJOR, { cards: [TITLE, GOLD, TITLE_B], titleCursor: cursor });
      expect(r.newAssignments[0]!.sponsorId, `cursor ${cursor}`).toBe(want.sponsorId);
    }
    const two = planSponsors(
      input({ cards: [TITLE, GOLD, TITLE_B], breaks: [brk(1, T0, MAJOR), brk(2, T0 + 5 * SEC, MAJOR)], windowSeqs: [1, 2], now: T0 + 6 * SEC, titleCursor: 1 }),
    );
    expect(two.newAssignments.map((a) => [a.source, a.sponsorId])).toEqual([
      ["title", titles[1]!.sponsorId],
      ["title", titles[0]!.sponsorId],
    ]);
  });

  it("I7: the minors' cycle across a title-claimed major equals the cycle without it (sponsors and positions)", () => {
    const cards = [TITLE, GOLD, SILVER];
    // 200 s apart, so the major between the 4th and 5th (100 s after the 4th) leaves the 5th outside the 90 s cooldown.
    const minorsOnly = Array.from({ length: 9 }, (_, i) => brk(i + 1, T0 + i * 200 * SEC, MINOR));
    // The same nine minors, with a major opened between the 4th and 5th (its own seq; the minors keep their times).
    const withMajor = [...minorsOnly.slice(0, 4), brk(100, T0 + 700 * SEC, MAJOR), ...minorsOnly.slice(4).map((b) => ({ ...b, seq: b.seq + 100 }))]
      .sort((a, b) => a.seq - b.seq);
    const a = liveMatch(minorsOnly, { cards });
    const b = liveMatch(withMajor, { cards });
    const minorRows = (rows: SponsorAssignment[]) => rows.filter((r) => r.breakKind === MINOR.kind).map((r) => [r.sponsorId, r.position]);
    expect(b.filter((r) => r.breakKind === MAJOR.kind).map((r) => [r.source, r.position])).toEqual([["title", null]]);
    expect(minorRows(b)).toEqual(minorRows(a));
    expect(minorRows(a)).toHaveLength(9);
    // And the minors ARE the P7 cycle, position by position (the oracle, not the planner).
    const cycle = p7(cards);
    expect(a.map((r) => `card-${r.sponsorId!.slice("sponsor-".length)}`)).toEqual(a.map((r) => cycle[r.position! % cycle.length]));
  });

  it("a frozen title row is served as stored on a re-plan and claims nothing new (second call)", () => {
    const first = one(MAJOR);
    const row = first.newAssignments[0]!;
    const again = one(MAJOR, { assigned: [row], assignedCards: [TITLE], titleCursor: 1 });
    expect(again.newAssignments).toEqual([]);
    expect(again.plan?.airings.map((x) => [x.cardId, x.style, x.holdMs])).toEqual([[TITLE.id, SPEC_LOOK.title, SPEC_HOLD_MS.major]]);
  });

  it("titleCursor that is no rotation cursor is refused by name", () => {
    for (const bad of [-1, 1.5, Number.NaN]) {
      expect(() => planSponsors(input({ titleCursor: bad })), String(bad)).toThrow(SponsorPlanInputError);
    }
  });
});

describe("T4 — R21: the operator's pick beats the title claim at a major break", () => {
  const choiceAt = T0 - 30 * SEC;
  const goldChoice = [entry(choiceAt, GOLD.sponsorId)];

  it("major, ticked title, a live Play-next choice for GOLD → gold airs, source operator, position null; no title row is written", () => {
    const r = one(MAJOR, { operatorLog: goldChoice });
    expect(r.newAssignments).toHaveLength(1);
    expect(r.newAssignments[0]).toMatchObject({ sponsorId: GOLD.sponsorId, source: "operator", position: null, style: SPEC_LOOK.gold, operatorChoiceAt: iso(choiceAt) });
    expect(r.newAssignments.filter((a) => a.source === "title")).toEqual([]);
    // The differential: title-first would air the title card here.
    expect(TITLE.sponsorId).not.toBe(GOLD.sponsorId);
  });

  it("the next major with no choice → the title card the title round robin would have given had the operator major not existed", () => {
    const cards = [TITLE, GOLD, TITLE_B];
    const withOp = liveMatch([brk(1, T0, MAJOR), brk(2, T0 + 100 * SEC, MAJOR)], { cards, operatorLog: goldChoice });
    const without = liveMatch([brk(2, T0 + 100 * SEC, MAJOR)], { cards });
    expect(withOp.map((a) => [a.seq, a.source])).toEqual([[1, "operator"], [2, "title"]]);
    expect(withOp[1]!.sponsorId).toBe(without[0]!.sponsorId);
    expect(withOp[1]!.sponsorId).toBe(TITLE.sponsorId);
  });

  it("major, ticked title, no choice → source title (the claim still works)", () => {
    expect(one(MAJOR).newAssignments[0]).toMatchObject({ source: "title", sponsorId: TITLE.sponsorId });
  });

  it("major, NO ticked title: a choice → operator; no choice → the rotation's next", () => {
    const cards = [GOLD, SILVER];
    expect(one(MAJOR, { cards, operatorLog: [entry(choiceAt, SILVER.sponsorId)] }).newAssignments[0]).toMatchObject({ source: "operator", sponsorId: SILVER.sponsorId, position: null });
    expect(one(MAJOR, { cards, nextPosition: 0 }).newAssignments[0]).toMatchObject({ source: "rotation", position: 0, sponsorId: `sponsor-${p7(cards)[0]!.slice("card-".length)}` });
  });

  it("a choice whose sponsor was unticked, at a major with a ticked title → the title claims, and the choice stays pending to the next break", () => {
    const partnerChoice = [entry(choiceAt, PARTNER.sponsorId)];
    const major = one(MAJOR, { operatorLog: partnerChoice });
    expect(major.newAssignments[0]).toMatchObject({ source: "title", sponsorId: TITLE.sponsorId });
    // Partner ticked again before the next break: the pending choice takes it.
    const next = planSponsors(
      input({
        cards: [TITLE, GOLD, SILVER, PARTNER],
        breaks: [brk(1, T0, MAJOR), brk(2, T0 + 100 * SEC, MINOR)],
        windowSeqs: [2],
        assigned: major.newAssignments,
        assignedCards: [TITLE],
        titleCursor: 1,
        operatorLog: partnerChoice,
        now: T0 + 101 * SEC,
      }),
    );
    expect(next.newAssignments[0]).toMatchObject({ seq: 2, source: "operator", sponsorId: PARTNER.sponsorId, style: SPEC_LOOK.partner });
  });

  it("minor break with a choice and a ticked title → operator; without a choice → the rotation (minors unchanged)", () => {
    expect(one(MINOR, { operatorLog: goldChoice }).newAssignments[0]).toMatchObject({ source: "operator", sponsorId: GOLD.sponsorId, style: SPEC_LOOK.gold, holdMs: SPEC_HOLD_MS.minor });
    expect(one(MINOR).newAssignments[0]).toMatchObject({ source: "rotation", position: 0 });
  });
});

describe("T4 — titleSponsorOf", () => {
  const plan = (cards: SponsorCard[]): SponsorPlan => ({ cards, airings: [] });
  it("null plan, no title, an unticked title → null; else the first ticked title in plan.cards order", () => {
    const rows: [string, SponsorPlan, SponsorCard | null][] = [
      ["null plan (rotation off)", null, null],
      ["no title card", plan([GOLD, SILVER, PARTNER]), null],
      ["an unticked title (it reaches plan.cards only through an airing)", plan([{ ...TITLE, onStream: false }, GOLD]), null],
      ["one ticked title", plan([GOLD, TITLE]), TITLE],
      ["two ticked titles → the first", plan([GOLD, TITLE_B, TITLE]), TITLE_B],
      ["an unticked title before a ticked one → the ticked", plan([{ ...TITLE_B, onStream: false }, TITLE]), TITLE],
    ];
    for (const [label, p, want] of rows) expect(titleSponsorOf(p), label).toEqual(want);
    expect(rows.length).toBe(6);
  });
});
