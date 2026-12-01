// Per-sport overlay T3 (R58, R60, R60a; Calls, R40 rule 9) — the freeze in `planSponsors`: a break opened by an atomic
// Correct's replacement (`corrected: true`, its seq the ROOT's) keeps the stored row at its seq when the kind changed but
// the size did not shrink; a genuinely new break, or a minor that became a MAJOR, is planned as new and airs once.
//
// Inputs are break lists and stored rows. Expected ids come from `sponsorMomentId` over the STORED row (or the new
// break), never from the planner. Kinds and sizes are the ENGINE's declarations (`naturalBreaks.kinds`), never typed:
// the same-size pair is searched for across the registry.
//
// Premise found false (recorded in the T3 report): the plan's CP1 names "minor → another minor", but no registry sport
// declares two minor kinds; the search below takes the first sport that declares two kinds of ONE size (both majors).
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import {
  planSponsors,
  SPONSOR_HOLD_MS_BY_SIZE,
  SPONSOR_STYLE_BY_TIER,
  sponsorMomentId,
  type BreakDecl,
  type BreakOpened,
  type BreakSize,
  type PlanInput,
  type SponsorAssignment,
  type SponsorCard,
} from "../sponsor-plan";

const T0 = Date.parse("2026-11-30T10:00:00.000Z");
const TITLE: SponsorCard = { id: "card-title", sponsorId: "s-title", name: "Title", logoUrl: null, tier: "title", onStream: true };
const S = 40;

const declared = builtinModules.flatMap((m) => (m.naturalBreaks?.kinds ?? []).map((k) => ({ sport: m.key, decl: { kind: k.kind, size: k.size } as BreakDecl })));
/** The first sport (registry order) declaring two kinds of one size, and that sport's minor and major. */
function fixtureSport(): { sport: string; a: BreakDecl; b: BreakDecl; minor: BreakDecl; major: BreakDecl; kinds: BreakDecl[] } {
  for (const m of builtinModules) {
    const kinds = (m.naturalBreaks?.kinds ?? []).map((k) => ({ kind: k.kind, size: k.size as BreakSize }));
    for (const size of ["minor", "major"] as const) {
      const same = kinds.filter((k) => k.size === size);
      const minor = kinds.find((k) => k.size === "minor");
      const major = kinds.find((k) => k.size === "major");
      if (same.length >= 2 && minor && major) return { sport: m.key, a: same[0]!, b: same[1]!, minor, major, kinds };
    }
  }
  throw new Error("no registry sport declares two break kinds of one size with a minor and a major beside them");
}
const F = fixtureSport();

const brk = (d: BreakDecl, corrected = false): BreakOpened => ({ seq: S, at: new Date(T0).toISOString(), ...d, ...(corrected ? { corrected: true as const } : {}) });
/** A stored assignment for (S, d): what the first poll of the ORIGINAL break wrote. T4 (R10): with the title card ticked, a
 *  MAJOR break is the title card's claim (source "title", no position); a minor is the rotation's. The look is the title
 *  card's tier's, the hold the break's size's. */
const stored = (d: BreakDecl, position = 0): SponsorAssignment => ({
  momentId: sponsorMomentId(S, d.kind),
  seq: S,
  sponsorId: TITLE.sponsorId,
  sponsorName: TITLE.name,
  position: d.size === "major" ? null : position,
  source: d.size === "major" ? "title" : "rotation",
  breakKind: d.kind,
  style: SPONSOR_STYLE_BY_TIER[TITLE.tier],
  holdMs: SPONSOR_HOLD_MS_BY_SIZE[d.size],
  operatorChoiceAt: null,
});
const input = (breaks: BreakOpened[], assigned: SponsorAssignment[]): PlanInput => ({
  breaks,
  windowSeqs: [S],
  settings: { enabled: true, frequency: "busy" },
  cards: [TITLE],
  assignedCards: [TITLE],
  assigned,
  operatorLog: [],
  // The match's own rows (as lib/sponsor-preview.ts counts them): the rotation's positions so far, the title claims so far.
  nextPosition: assigned.filter((a) => a.position !== null).length,
  titleCursor: assigned.filter((a) => a.source === "title").length,
  now: T0 + 2_000,
  complete: true,
  breakKinds: F.kinds,
});
const ids = (list: readonly { momentId: string }[]) => list.map((a) => a.momentId);

describe(`planSponsors — a corrected break keeps its root's frozen kind (R58; fixture sport: ${F.sport})`, () => {
  let checked = 0;

  it("CP0 (the empty case first): a corrected break with no stored row at its seq is planned as a new row", () => {
    const r = planSponsors(input([brk(F.a, true)], []));
    expect(ids(r.newAssignments)).toEqual([sponsorMomentId(S, F.a.kind)]);
    expect(r.undone).toEqual([]);
    checked++;
  });

  it("CP1: the kind changed, same size, the stored row aired → no new row, nothing undone, the plan airs the STORED id", () => {
    const row = stored(F.a);
    const r = planSponsors(input([brk(F.b, true)], [row]));
    expect(r.newAssignments).toEqual([]);
    expect(r.undone).toEqual([]);
    expect(ids(r.plan!.airings)).toEqual([row.momentId]);
    // Pair: the same without `corrected` → the stored row is undone and B is a new row.
    const plain = planSponsors(input([brk(F.b)], [row]));
    expect(ids(plain.undone)).toEqual([row.momentId]);
    expect(ids(plain.newAssignments)).toEqual([sponsorMomentId(S, F.b.kind)]);
    checked++;
  });

  it("CP2: the kind changed, same size, not aired → the row is kept (not undone, not re-written) and airs once under its own id", () => {
    const row = stored(F.a);
    const r = planSponsors(input([brk(F.b, true)], [row]));
    expect(ids(r.undone), "not deleted").toEqual([]);
    expect(ids(r.newAssignments), "not re-written").toEqual([]);
    expect(ids(r.plan!.airings).filter((id) => id === row.momentId), "airs once").toHaveLength(1);
    checked++;
  });

  it("CP3: an EXTRA break (R60) → A is itself, B is ONE new row (a new break, never A's id)", () => {
    const row = stored(F.a);
    const r = planSponsors(input([brk(F.a, true), brk(F.b, true)], [row]));
    expect(ids(r.newAssignments)).toEqual([sponsorMomentId(S, F.b.kind)]);
    expect(r.undone).toEqual([]);
    expect(ids(r.plan!.airings).sort()).toEqual([row.momentId, sponsorMomentId(S, F.b.kind)].sort());
    checked++;
  });

  it("CP4: minor → MAJOR (R60a) → ONE new row for the major, and the minor undone (kept, aired)", () => {
    const row = stored(F.minor);
    const r = planSponsors(input([brk(F.major, true)], [row]));
    expect(ids(r.newAssignments)).toEqual([sponsorMomentId(S, F.major.kind)]);
    expect(ids(r.undone)).toEqual([row.momentId]);
    // Pair: CP1's same-size change froze instead — the two answers differ, so the row witnesses the size test.
    expect(planSponsors(input([brk(F.b, true)], [stored(F.a)])).newAssignments).toEqual([]);
    checked++;
  });

  it("CP5: major → minor stays frozen (round 17) → no new row, nothing undone, the plan airs the MAJOR's id", () => {
    const row = stored(F.major);
    const r = planSponsors(input([brk(F.minor, true)], [row]));
    expect(r.newAssignments).toEqual([]);
    expect(r.undone).toEqual([]);
    expect(ids(r.plan!.airings)).toEqual([row.momentId]);
    // Pair: CP4, the reverse direction, makes a new row — the two answers differ, so the row witnesses the direction.
    expect(ids(planSponsors(input([brk(F.major, true)], [stored(F.minor)])).newAssignments)).toEqual([sponsorMomentId(S, F.major.kind)]);
    checked++;
  });

  it("checked every row (CP0–CP5), over the registry's declarations", () => {
    expect(declared.length, "the registry declares break kinds").toBeGreaterThan(0);
    expect(checked).toBe(6);
  });
});
