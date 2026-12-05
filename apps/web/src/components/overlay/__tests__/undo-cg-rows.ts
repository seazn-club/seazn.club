// Per-sport overlay groups 1-2 G5c (review I-1) - the CLOCK-GOAL half of the break-card, MATCH WON and design-DOM rows, as DATA (a non-test
// module, the `_ledgers.ts` convention): football, hockey and ice hockey, every carded kind `CLOCK_GOAL_BREAK_CARDS` lists, written through the
// engine's own schemas and the write path's strict gate (`newLedger.add`), so a row no scorer could have written fails by name here.
//
// WHAT IS TYPED HERE and what is not: a whistle is the engine's OWN next one (`summary().detail.nextAdvance`, never a typed `to`), football's
// phase markers are the module's own; the kind a whistle opens is NOT typed - `group12-undo-cards.test.tsx` reads it back off the real
// producer (`breakCardMoment` over the loader's `recent` window) and holds it to the case's `kind` (the engine's `naturalBreaks`), and
// the card rows count what the producers raise, never a number written here. A failed `rig.add` at the fold gate leaves its event in the
// rig (`newLedger` pushes before it judges), so every refusal probe below works on a FRESH rig and discards it.
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import { periodPlanOf } from "@/server/overlay/clock-sport";
import { AWAY, HOME, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { footballFull, started } from "../designs/clock-goal/__tests__/_break-frames";
import { activeCount, at, fbKick, periodAttempt, periodGoal, periodSuspension, type Period } from "./undo-rows";

export type Make = () => LedgerRig;
export type CgSport = Period | "football";
export const CG_SPORTS: readonly CgSport[] = ["football", "hockey", "icehockey"];

/** One (sport, carded kind) walk: the page's mount, the opener (a whistle), what queues ahead of it, and what pushes it out of the window. */
export interface CardCase {
  id: string;
  sport: string;
  kind: string;
  /** The ledger up to the page's mount: the walk's own play minus its opener. */
  make: Make;
  /** THE subject: the opener. Stateless: callable again after its void. */
  subject(rig: LedgerRig): FoldEnvelope;
  /** The QUEUED variant: the card behind something else the same read raises. `ahead` null = behind the opener's own slab. */
  queued: {
    make: Make;
    ahead: ((rig: LedgerRig) => FoldEnvelope) | null;
    /** set where NO moment can stand ahead of the card inside the window: the row then PROVES that, by name */
    unreachable?: string;
    /** events between the two that raise nothing (read APART from `ahead`: the window holds eight) */
    between?: (rig: LedgerRig) => void;
    subject(rig: LedgerRig): FoldEnvelope;
  };
  /** Fillers that raise no break (the window row). */
  filler(rig: LedgerRig): FoldEnvelope;
  /** Set where the ONLY events that can follow the whistle are the shoot-out's own kicks or attempts: the engine then refuses to void the whistle
   *  from under them (the out-of-order Void row proves the refusal instead of driving a page). The value says what follows it. */
  laterNeedsWhistle?: string;
  /** True when the subject changes the figures the design's box draws (`figures`), false where it does not. */
  scoresPoint: boolean;
  /** The figures the design's box draws (what "the box reverts" compares). */
  figures(html: string): string[];
}

// --- the ledgers -------------------------------------------------------------------------------------------------------------
const footballShootoutCfg = { ...((SIM_CONFIGS.football ?? {}) as object), shootout: true, extraTime: { enabled: false, halfMinutes: 15 } };
const footballWhistle = (phase: string) => (rig: LedgerRig) => rig.add("football.period", { phase });
/** The next whistle the engine OFFERS for a period sport: its own `nextAdvance`, never a typed `to`. */
export const advance = (rig: LedgerRig): FoldEnvelope => {
  const next = (rig.summary().detail as { nextAdvance?: string | null }).nextAdvance;
  if (typeof next !== "string") throw new Error(`premise: ${rig.key} offers no whistle`);
  return rig.add(`${rig.key}.period.advance`, { to: next });
};
const phaseOf = (rig: LedgerRig): string => (rig.summary().detail as { phase: string }).phase;
/** The clock's Start/Pause in `period`: a module event that raises no moment and opens no break. */
const clockTap =
  (period: (rig: LedgerRig) => string) =>
  (rig: LedgerRig): FoldEnvelope => {
    const n = activeCount(rig, `${rig.key}.clock`);
    return rig.add(`${rig.key}.clock`, { running: n % 2 === 0, at: { period: period(rig), elapsed: 100 + n * 5 } });
  };
const through = (rig: LedgerRig, ...steps: ((r: LedgerRig) => unknown)[]): LedgerRig => {
  for (const s of steps) s(rig);
  return rig;
};
const FB_FULL: (...steps: ((r: LedgerRig) => unknown)[]) => LedgerRig = (...steps) => through(footballFull(), ...steps);
const HK: (n: number) => LedgerRig = (n) => through(started("hockey"), ...Array.from({ length: n }, () => advance));
const IH: (n: number) => LedgerRig = (n) => through(started("icehockey"), ...Array.from({ length: n }, () => advance));
const HT = footballWhistle("HT");
const FT = footballWhistle("FT");
const ET_HT = footballWhistle("ET_HT");
const ET_FT = footballWhistle("ET_FT");

export function cgCases(): CardCase[] {
  const base = { scoresPoint: true, figures: cgFigures } as const;
  const own = (make: Make, subject: CardCase["subject"], ahead: CardCase["queued"]["ahead"], queuedMake: Make = make) => ({ make, queued: { make: queuedMake, ahead, subject }, subject });
  const fbTap = (period: string) => clockTap(() => period);
  const periodTap = clockTap(phaseOf);
  return [
    // Football: the half-time whistle; the full-time whistle with extra time on (a level match plays on); the whistle that ends extra time.
    { id: "football/half_time", sport: "football", kind: "half_time", filler: fbTap("H2"), ...base, ...own(() => started("football"), HT, fbGoal) },
    { id: "football/period_end", sport: "football", kind: "period_end", filler: fbTap("ET_H1"), ...base, ...own(() => FB_FULL(HT), FT, HT, () => FB_FULL()) },
    { id: "football/shootout_break", sport: "football", kind: "shootout_break", filler: fbKick, laterNeedsWhistle: "a shoot-out kick", ...base, ...own(() => FB_FULL(HT, FT, ET_HT), ET_FT, ET_HT, () => FB_FULL(HT, FT)) },
    // Hockey (FIH, with a shoot-out): the whistle the engine offers, one more each time.
    { id: "hockey/quarter_end", sport: "hockey", kind: "quarter_end", filler: periodTap, ...base, ...own(() => HK(0), advance, periodGoal("hockey")) },
    { id: "hockey/half_time", sport: "hockey", kind: "half_time", filler: periodTap, ...base, ...own(() => HK(1), advance, advance, () => HK(0)) },
    { id: "hockey/shootout_break", sport: "hockey", kind: "shootout_break", filler: periodAttempt("hockey"), laterNeedsWhistle: "a shoot-out attempt", ...base, ...own(() => HK(3), advance, advance, () => HK(2)) },
    // Ice hockey (IIHF): a break after each period, then the shoot-out.
    { id: "icehockey/period_end", sport: "icehockey", kind: "period_end", filler: periodTap, ...base, ...own(() => IH(0), advance, periodGoal("icehockey")) },
    { id: "icehockey/shootout_break", sport: "icehockey", kind: "shootout_break", filler: periodAttempt("icehockey"), laterNeedsWhistle: "a shoot-out attempt", ...base, ...own(() => IH(3), advance, advance, () => IH(2)) },
  ];
}
const fbGoalAt = (period: string, by: string) => (rig: LedgerRig) => rig.add("football.goal", { by, scorer: `${by}-p4`, at: at(rig, period) });
const fbGoal = fbGoalAt("H1", AWAY);

/** Every figure the clock-and-goal box draws (the code, the score, the clock reading, its period word): what "the box reverts" compares. */
export function cgFigures(html: string): string[] {
  return [...html.matchAll(/<(\w+)[^>]*data-testid="(cg-(?:code|score|clock)[^"]*)"[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => `${m[2]}=${m[3]!.replace(/<[^>]*>/g, "")}`);
}

// --- MATCH WON ---------------------------------------------------------------------------------------------------------------
export interface Decided {
  /** The row id (`<sport>/matchWon` for the set sports; the clock-goal sports have several ways to be decided). */
  id: string;
  sport: string;
  /** The ledger up to the page's mount. */
  make: Make;
  /** An event the SAME read carries ahead of the deciding one (a slab the deciding event itself raises none of), written once per row. */
  ahead?: (rig: LedgerRig) => FoldEnvelope;
  /** The deciding event, won by HOME. Stateless: callable again after its void. */
  subject(rig: LedgerRig): FoldEnvelope;
  /** The Correct (a replacement written for the subject) that leaves the match UNDECIDED, or why none exists and the proof of it. */
  undecide: { type: string; payload(rig: LedgerRig, sub: FoldEnvelope): Record<string, unknown> } | { unreachable: string; proof(): number };
  /** An event the engine takes BEFORE the decision and refuses AFTER it: the proof that no module event can follow the deciding one. */
  afterDecision(rig: LedgerRig): FoldEnvelope;
  /** The Correct that hands the win to the OTHER side, where one exists (the replaced event is the subject). */
  flip?: { type: string; payload(winner: string, replaced: FoldEnvelope): Record<string, unknown> };
}

const person = (side: string): string => `${side}-p4`;
/** A shot that raises no moment, in `period` (every period sport and football declare `.shot`). */
const shotIn = (key: string, period: string) => (rig: LedgerRig): FoldEnvelope =>
  key === "football"
    ? rig.add("football.shot", { by: HOME, taker: "H-p9", goalkeeper: "A-p1", outcome: "saved", at: at(rig, period) })
    : rig.add(`${key}.shot`, { by: HOME, person: "H-p4", goalkeeper: "A-p1", outcome: "saved", at: at(rig, period) });
const otherSide = (s: string): string => (s === HOME ? AWAY : HOME);
const isWin = (rig: LedgerRig): { winner?: string } | null => rig.fold().outcome as { winner?: string } | null;
/** Runs `attempt` on a FRESH ledger and says whether the engine took it and, if so, who the match then belongs to. */
function tryCorrect(make: () => LedgerRig, attempt: (rig: LedgerRig) => void): { refused: string } | { winner: string | null } {
  const rig = make();
  try {
    attempt(rig);
  } catch (e) {
    return { refused: (e as Error).message };
  }
  return { winner: isWin(rig)?.winner ?? null };
}
const refusedOrDecided = (r: ReturnType<typeof tryCorrect>): boolean => "refused" in r || r.winner !== null;

export function cgDecided(): Decided[] {
  const goalH = (key: Period, period: string) => (rig: LedgerRig) =>
    key === "hockey"
      ? rig.add("hockey.goal", { by: HOME, person: person(HOME), kind: "fg", at: at(rig, period) })
      : rig.add("icehockey.goal", { by: HOME, person: person(HOME), at: at(rig, period) });
  const whistleOnly = (id: string, sport: CgSport, make: Make, ahead: Decided["ahead"], subject: Decided["subject"], others: (rig: LedgerRig) => { type: string; payload: Record<string, unknown> }[], period: string): Decided => ({
    id,
    sport,
    make,
    ahead,
    subject,
    afterDecision: shotIn(sport, period),
    undecide: {
      unreachable:
        "the deciding event is a whistle: a Correct of the lead goal is refused or re-decides the match (never undecided), and a whistle replaced by a different whistle is refused or leaves the match decided",
      proof() {
        let tried = 0;
        // (a) the lead goal: the replacement lands AFTER the whistle - the engine refuses it, or (ice hockey: the level match plays on into overtime
        // and the replacement decides it there) the match is decided again; never undecided.
        const lead = tryCorrect(make, (rig) => {
          const g = ahead!(rig);
          subject(rig);
          rig.voidOf(g);
          rig.add(g.type as string, { ...(g.payload as object), by: AWAY, ...(rig.key === "football" ? { scorer: person(AWAY) } : { person: person(AWAY) }) }, { replaces: g.id });
        });
        if (!refusedOrDecided(lead)) throw new Error(`${id}: a Correct of the lead goal left the match undecided: ${JSON.stringify(lead)}`);
        tried++;
        // (b) the whistle replaced by every OTHER whistle: refused, or the match stays decided.
        const probe = make();
        ahead!(probe);
        for (const w of others(probe)) {
          const r = tryCorrect(make, (rig) => {
            ahead!(rig);
            const sub = subject(rig);
            rig.voidOf(sub);
            rig.add(w.type, w.payload, { replaces: sub.id });
          });
          if (!refusedOrDecided(r)) throw new Error(`${id}: replacing the whistle with ${JSON.stringify(w)} left the match undecided`);
          tried++;
        }
        return tried;
      },
    },
  });
  const advanceTos = (rig: LedgerRig): { type: string; payload: Record<string, unknown> }[] =>
    [...(periodPlanOf(rig.module, rig.cfg) ?? []), "FT"].map((to) => ({ type: `${rig.key}.period.advance`, payload: { to } }));
  const overtime = (key: Period, make: Make): Decided => ({
    id: `${key}/matchWon (overtime goal)`,
    sport: key,
    make,
    subject: (rig) =>
      key === "hockey"
        ? rig.add("hockey.goal", { by: HOME, person: person(HOME), kind: "fg", at: at(rig, "OT") })
        : rig.add("icehockey.goal", { by: HOME, person: person(HOME), at: at(rig, "OT") }),
    afterDecision: shotIn(key, "OT"),
    flip: { type: `${key}.goal`, payload: (winner, old) => ({ ...(old.payload as object), by: winner, person: person(winner) }) },
    undecide: {
      unreachable: "a sudden-death goal decides the match whichever side scored it: no replacement goal leaves it undecided",
      proof() {
        let tried = 0;
        for (const winner of [HOME, AWAY]) {
          const r = tryCorrect(make, (rig) => {
            const sub = overtimeGoal(key, rig);
            rig.voidOf(sub);
            rig.add(`${key}.goal`, { ...(sub.payload as object), by: winner, person: person(winner) }, { replaces: sub.id });
          });
          if ("refused" in r || r.winner !== winner) throw new Error(`${key}: a sudden-death goal by ${winner} did not decide the match for ${winner}: ${JSON.stringify(r)}`);
          tried++;
        }
        return tried;
      },
    },
  });
  const overtimeGoal = (key: Period, rig: LedgerRig): FoldEnvelope =>
    key === "hockey" ? rig.add("hockey.goal", { by: HOME, person: person(HOME), kind: "fg", at: at(rig, "OT") }) : rig.add("icehockey.goal", { by: HOME, person: person(HOME), at: at(rig, "OT") });
  const hockeyOt = () => through(started("hockey", { ...(SIM_CONFIGS.hockey as object), overtime: { kind: "sudden_death", minutes: 5 } }), advance, advance, advance, advance);
  const shootoutKicks = (): LedgerRig => {
    const rig = started("football", footballShootoutCfg);
    HT(rig);
    FT(rig);
    // HOME scores every kick, AWAY misses: after AWAY's third miss (kick 6) HOME leads 3-0 with two kicks left each - decided.
    for (let i = 0; i < 5; i++) rig.add("football.shootout.kick", { by: i % 2 === 0 ? HOME : AWAY, scored: i % 2 === 0 });
    return rig;
  };
  const decidingKick = (rig: LedgerRig): FoldEnvelope => rig.add("football.shootout.kick", { by: AWAY, scored: false });
  return [
    whistleOnly("football/matchWon (full time)", "football", () => through(started("football"), HT), fbGoalAt("H2", HOME), FT, () => ["HT", "FT", "ET_HT", "ET_FT"].map((phase) => ({ type: "football.period", payload: { phase } })), "H2"),
    whistleOnly("hockey/matchWon (full time)", "hockey", () => HK(3), goalH("hockey", "Q4"), advance, advanceTos, "Q4"),
    whistleOnly("icehockey/matchWon (full time)", "icehockey", () => IH(2), goalH("icehockey", "P3"), advance, advanceTos, "P3"),
    overtime("hockey", hockeyOt),
    overtime("icehockey", () => IH(3)),
    {
      id: "football/matchWon (shoot-out)",
      sport: "football",
      make: shootoutKicks,
      subject: decidingKick,
      afterDecision: fbKick,
      // the last kick scored instead: 3-3, the shoot-out goes on
      undecide: { type: "football.shootout.kick", payload: (_rig, sub) => ({ ...(sub.payload as object), scored: true }) },
    },
  ];
}

/** football/matchWon (shoot-out): no single replacement of the deciding kick hands the match to AWAY (the one flip the shoot-out lacks). Returns the cases tried. */
export function shootoutFlipProof(): number {
  const d = cgDecided().find((x) => x.id === "football/matchWon (shoot-out)")!;
  let tried = 0;
  for (const by of [HOME, AWAY]) {
    for (const scored of [true, false]) {
      const r = tryCorrect(d.make, (rig) => {
        const sub = d.subject(rig);
        rig.voidOf(sub);
        rig.add("football.shootout.kick", { by, scored }, { replaces: sub.id });
      });
      if (!("refused" in r) && r.winner === AWAY) throw new Error(`a replacement kick (${by}, scored ${scored}) handed the shoot-out to AWAY`);
      tried++;
    }
  }
  return tried;
}
export const otherSideOf = otherSide;

// --- the design DOM twins ----------------------------------------------------------------------------------------------------
export interface Twin {
  id: string;
  sport: string;
  make: Make;
  subject(rig: LedgerRig): FoldEnvelope;
}
export function cgTwins(): Twin[] {
  const yellow = (rig: LedgerRig): FoldEnvelope => rig.add("football.card", { by: HOME, person: "H-p2", color: "yellow", at: at(rig, "H1") });
  const secondYellow = (rig: LedgerRig): FoldEnvelope => rig.add("football.card", { by: HOME, person: "H-p2", color: "second_yellow", at: at(rig, "H1") });
  return [
    { id: "football/goal", sport: "football", make: () => started("football"), subject: fbGoalAt("H1", HOME) },
    // a second yellow: YELLOW -1 and RED -1 (the first yellow stays in both twins)
    { id: "football/second yellow", sport: "football", make: () => through(started("football"), yellow), subject: secondYellow },
    { id: "football/kick", sport: "football", make: () => through(started("football", footballShootoutCfg), HT, FT), subject: fbKick },
    { id: "hockey/goal", sport: "hockey", make: () => started("hockey"), subject: periodGoal("hockey") },
    { id: "icehockey/goal", sport: "icehockey", make: () => started("icehockey"), subject: periodGoal("icehockey") },
    { id: "hockey/suspension start", sport: "hockey", make: () => started("hockey"), subject: periodSuspension("hockey") },
    { id: "icehockey/suspension start", sport: "icehockey", make: () => started("icehockey"), subject: periodSuspension("icehockey") },
    { id: "hockey/attempt", sport: "hockey", make: () => HK(4), subject: periodAttempt("hockey") },
    { id: "icehockey/attempt", sport: "icehockey", make: () => IH(4), subject: periodAttempt("icehockey") },
  ];
}
