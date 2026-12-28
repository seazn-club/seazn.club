// Groups 1-2 G4a — the clock-and-goal MOMENT SLABS: goal, own goal, penalty goal, cards, ice hockey penalties, open-play
// penalties, set pieces and shoot-out kicks, for football, hockey and ice hockey.
//
// Every slab is the one the REAL moment rules raise on a REAL ledger (`_group1-frames.ts`: fold → replay → recent window →
// `momentsFor` → the core's own `onAirOf`), drawn by the design and read back through its testids. Expected values come from the
// engine's declarations (the sheet's classes and minutes, `AttemptOutcome`, the declared suspension reasons, the summary's own
// score lines), the dictionaries and the rulings' forms — never from the design. Every sweep reports how many items it checked,
// and zero checked is a failure.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AttemptOutcome } from "@seazn/engine/core";
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import { hockeyPadRules, icehockeyPadRules } from "@seazn/engine/pad";
import type { OverlayMsg } from "@/lib/overlay-model";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { AWAY, HOME, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { periodPlanOf } from "@/server/overlay/clock-sport";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { REASON_KEYS, eventOfMoment, slabOf } from "../moments";
import { sponsorFrameFor } from "../../__tests__/_samples";
import { englishRunsIn, forbiddenIn } from "./_english-runs";
import { NAMES, SIDES, dictOf, group1Frame, momentsAt, msgOf, uiMsgOf, withMoment, type Group1FrameOpts } from "./_group1-frames";
import type { OverlayFrame } from "../../types";

const en = msgOf("en");
const dict = dictOf("en");
const LOCALES = ["en", "es", "fr", "nl"] as const;

const draw = (sport: ClockGoalSport, frame: OverlayFrame): string => renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame }));
const decode = (s: string): string => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => decode(m[2]!.replace(/<[^>]*>/g, "")));
const classOfSlab = (html: string): string => /data-testid="overlay-moment"[^>]*class="([^"]*)"/.exec(html)?.[1] ?? "";
const colourOf = (html: string): string | undefined => /cg-slab--(lime|orange|yellow|green|red)\b/.exec(classOfSlab(html))?.[1];

/** A started match with its clock running in the engine's own first period. */
function started(key: ClockGoalSport, cfg?: unknown): LedgerRig {
  const variant = key === "hockey" ? "fih-shootout" : key === "icehockey" ? "iihf" : undefined;
  const rig = newLedger(key, cfg === undefined ? { variant } : { cfg });
  rig.add("core.start", {});
  rig.add(`${key}.clock`, { running: true, at: { period: periodPlanOf(rig.module, rig.cfg)![0]!, elapsed: 0 } });
  return rig;
}
const lineOf = (rig: LedgerRig): string[] => (rig.summary().perSide as { line: string }[]).map((x) => x.line);

/** The slab for the event at `seq`: the first beat the real rules raise, on air in `hold`. */
function slabAt(rig: LedgerRig, seq: number, opts: Group1FrameOpts = {}) {
  const frame = group1Frame(rig, opts);
  const moment = momentsAt(frame, seq)[0];
  if (moment === undefined) throw new Error(`premise: the rules raise a moment for seq ${seq}`);
  const onAir = withMoment(frame, moment);
  const html = draw(rig.key as ClockGoalSport, onAir);
  return {
    frame,
    onAir,
    moment,
    html,
    word: textsOf(html, "overlay-moment-word")[0],
    side: textsOf(html, "overlay-moment-side")[0],
    line: textsOf(html, "overlay-moment-line")[0],
    time: textsOf(html, "overlay-moment-time")[0],
    colour: colourOf(html),
  };
}

let drawnSlabs = 0;
const seenWords = new Set<string>();
const count = (s: { word: string | undefined }): void => {
  drawnSlabs++;
  if (s.word !== undefined) seenWords.add(s.word);
};

describe("goal slabs (R37 side, R22 scorer, the event's own time)", () => {
  it("every sport: GOAL in lime, the scoring TEAM in full, the scorer as initial + surname, the time in the sport's form", () => {
    const rows: [ClockGoalSport, Record<string, unknown>, string][] = [
      ["football", { scorer: "H-p4", at: { period: "H1", elapsed: 37 * 60 } }, "38'"],
      ["hockey", { person: "H-p4", kind: "fg", at: { period: "Q2", elapsed: 13 * 60 } }, "29'"],
      ["icehockey", { person: "H-p4", at: { period: "P1", elapsed: 7 * 60 + 23 } }, "P1 07:23"],
    ];
    for (const [sport, payload, time] of rows) {
      const rig = started(sport);
      const goal = rig.add(`${sport}.goal`, { by: HOME, ...payload });
      expect(lineOf(rig), `${sport}: premise — the engine counted it for the home side`).toEqual(["1", "0"]);
      const s = slabAt(rig, goal.seq);
      expect(s.word, sport).toBe(en("overlay.moment.goal"));
      expect(s.colour, sport).toBe("lime");
      expect(s.side, `${sport}: a team reads in full (R37)`).toBe(SIDES[0].name);
      expect(s.line, `${sport}: initial + surname (R22)`).toBe("O. Pellow");
      expect(s.time, sport).toBe(time);
      if (sport !== "icehockey") expect(s.time, `${sport}: the producer's own minute`).toBe(`${eventOfMoment(s.onAir, s.moment)!.derived!.minute}'`);
      count(s);
    }
  });

  it("a football minute of added time reads 45+3'", () => {
    const rig = started("football");
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 37 * 60 } });
    const goal = rig.add("football.goal", { by: AWAY, scorer: "A-p4", at: { period: "H1", elapsed: 47 * 60 } });
    const s = slabAt(rig, goal.seq);
    expect(s.time).toBe("45+3'");
    expect(s.side, "the away goal names the away side").toBe(SIDES[1].name);
    count(s);
  });

  it("an OWN GOAL names the side it COUNTS FOR (the engine's own score line), and the striker's name stays on it", () => {
    let checked = 0;
    for (const sport of ["football", "hockey", "icehockey"] as const) {
      const rig = started(sport);
      const at = { period: periodPlanOf(rig.module, rig.cfg)![0]!, elapsed: 600 };
      const own =
        sport === "football"
          ? rig.add("football.goal", { by: AWAY, scorer: "A-p5", ownGoal: true, at })
          : rig.add(`${sport}.goal`, { by: AWAY, person: "A-p5", kind: "og", at });
      const lines = lineOf(rig);
      expect(lines, `${sport}: premise — the own goal counted for the HOME side`).toEqual(["1", "0"]);
      const credited = lines.findIndex((l) => l === "1");
      const s = slabAt(rig, own.seq);
      expect(s.word, sport).toBe(en("overlay.moment.ownGoal"));
      expect(s.side, `${sport}: the credited side, not the striker's`).toBe(SIDES[credited]!.name);
      expect(s.line, sport).toContain("A. Tusk");
      count(s);
      checked++;
    }
    expect(checked, "sports").toBe(3);
  });

  it("how it was scored rides the same line, in the dictionary's own template (penalty, stroke, corner, power play...)", () => {
    const rows: [ClockGoalSport, Record<string, unknown>, string][] = [
      ["football", { scorer: "H-p4", penalty: true }, "overlay.moment.goalKind.penalty"],
      ["hockey", { person: "H-p4", kind: "stroke" }, "overlay.moment.goalKind.stroke"],
      ["hockey", { person: "H-p4", kind: "pc" }, "overlay.moment.goalKind.penaltyCorner"],
      ["icehockey", { person: "H-p4", kind: "pp" }, "overlay.moment.goalKind.powerPlay"],
    ];
    for (const [sport, payload, key] of rows) {
      const rig = started(sport);
      const goal = rig.add(`${sport}.goal`, { by: HOME, ...payload, at: { period: periodPlanOf(rig.module, rig.cfg)![0]!, elapsed: 300 } });
      const s = slabAt(rig, goal.seq);
      expect(s.line, `${sport} ${key}`).toBe(en("overlay.moment.goalKindLine", { name: "O. Pellow", kind: en(key) }));
      count(s);
    }
  });

  it("a masked scorer stays whole; an unmasked one is initial + surname (the masking decision, never the string's shape)", () => {
    const rig = started("football");
    const goal = rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 60 } });
    const masked = slabAt(rig, goal.seq, { names: { "H-p4": "Arun K." }, masked: new Set(["H-p4"]) });
    expect(masked.line, "masked: as the consent layer made it").toBe("Arun K.");
    const open = slabAt(rig, goal.seq, { names: { "H-p4": "Arun K." } });
    expect(open.line, "the SAME string, unmasked: initial + surname").toBe("A. K.");
    const full = slabAt(rig, goal.seq, { names: { "H-p4": "Arun Kumar" } });
    expect(full.line).toBe("A. Kumar");
    count(masked);
    count(open);
    count(full);
  });

  it("an individual or pair side reads initial + surname, a masked one whole, a team in full (R37)", () => {
    const rig = started("football");
    const goal = rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 60 } });
    const side = (over: Partial<(typeof SIDES)[0]>): { sides: [(typeof SIDES)[0], (typeof SIDES)[1]] } => ({ sides: [{ ...SIDES[0], ...over }, SIDES[1]] });
    expect(slabAt(rig, goal.seq, side({ name: "Ravi Okafor", kind: "person" })).side).toBe("R. Okafor");
    expect(slabAt(rig, goal.seq, side({ name: "Ravi Okafor / Tom Ashdown", kind: "pair" })).side).toBe("R. Okafor / T. Ashdown");
    expect(slabAt(rig, goal.seq, side({ name: "Ravi O.", kind: "person", masked: true })).side).toBe("Ravi O.");
    expect(slabAt(rig, goal.seq, side({ name: "Ravi Okafor", kind: "team" })).side).toBe("Ravi Okafor");
    drawnSlabs += 4;
  });
});

describe("cards", () => {
  it("football: every colour the engine declares draws its own colour; a dismissal is red; the chip rides every card", () => {
    const options = (started("football").module.eventSchemas as unknown as Record<string, { shape: { color: { options: string[] } } }>)["football.card"]!.shape.color.options;
    let checked = 0;
    for (const color of options) {
      const rig = started("football");
      // The engine refuses a second yellow with no yellow before it (the Laws): a prior caution comes first.
      if (color === "second_yellow") rig.add("football.card", { by: AWAY, person: "A-p5", color: "yellow", at: { period: "H1", elapsed: 300 } });
      const card = rig.add("football.card", { by: AWAY, person: "A-p5", color, at: { period: "H1", elapsed: 600 } });
      const s = slabAt(rig, card.seq);
      expect(s.word, color).toBeTruthy();
      expect(s.html, `${color}: the chip`).toContain('class="cg-card-chip"');
      // The slab is the colour of the card in the referee's hand; a dismissal (red, second yellow) is red whatever its tone says.
      expect(s.colour, color).toBe(s.moment.tone === "dismissal" ? "red" : color);
      expect(s.side, color).toBe(SIDES[1].name);
      expect(s.line, color).toBe("A. Tusk");
      expect(s.time, color).toBe("11'");
      count(s);
      checked++;
    }
    expect(options, "premise: the engine declares a yellow and a red").toEqual(expect.arrayContaining(["yellow", "red"]));
    expect(checked, "anti-vacuity").toBe(options.length);
  });

  it("hockey: every class the sheet declares draws green / yellow / red with its own timer — OFF FOR THE MATCH for a permanent one", () => {
    const rig0 = started("hockey");
    const classes = (rig0.cfg as { suspensions: { classes: Record<string, { minutes: number | null; permanent?: boolean }> } }).suspensions.classes;
    expect(Object.keys(classes).length, "premise: the sheet declares classes").toBeGreaterThanOrEqual(3);
    let permanent = 0;
    let timed = 0;
    for (const [cls, decl] of Object.entries(classes)) {
      const rig = started("hockey");
      const card = rig.add("hockey.suspension.start", { by: HOME, person: "H-p5", class: cls, at: { period: "Q1", elapsed: 300 } });
      const s = slabAt(rig, card.seq);
      expect(s.colour, cls).toBe(cls === "red" ? "red" : cls);
      expect(s.html, `${cls}: the chip`).toContain("cg-card-chip");
      const timer = decl.minutes === null ? en("overlay.timer.offForMatch") : en("overlay.timer.outFor", { time: `${decl.minutes}:00` });
      expect(s.line, `${cls}: the engine's own minutes (${decl.minutes})`).toContain(timer);
      expect(s.line, cls).toContain("D. Ranade");
      if (decl.minutes === null) {
        expect(decl.permanent, `${cls}: premise — null minutes is the rest of the match`).toBe(true);
        permanent++;
      } else timed++;
      count(s);
    }
    expect(permanent, "a permanent class reached").toBeGreaterThan(0);
    expect(timed, "a timed class reached").toBeGreaterThan(0);
  });

  it("ice hockey: every class x every declared reason reads the reason, M:SS and the class word — a game misconduct OFF FOR THE MATCH", () => {
    const rig0 = started("icehockey");
    const classes = (rig0.cfg as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions.classes;
    const reasons = icehockeyPadRules.suspensionReasons as readonly string[];
    const ui = uiMsgOf("en");
    expect(reasons.length, "premise: the sheet declares reasons").toBeGreaterThan(5);
    let checked = 0;
    for (const [cls, decl] of Object.entries(classes)) {
      for (const reason of reasons) {
        const rig = started("icehockey");
        const pen = rig.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: cls, reason, at: { period: "P1", elapsed: 443 } });
        const s = slabAt(rig, pen.seq);
        expect(s.word, `${cls}/${reason}`).toBe(en("overlay.moment.penaltyHeadline"));
        const classWord = s.moment.line!.split(" · ")[0]!; // the producer's own class word (`disciplineLabel`)
        expect(s.line, `${cls}/${reason}: the reason first`).toContain(ui(`reason.${reason}`));
        expect(s.line!.startsWith(ui(`reason.${reason}`)), `${cls}/${reason}`).toBe(true);
        if (decl.minutes === null) {
          expect(s.line, `${cls}: permanent`).toContain(en("overlay.timer.offForMatch"));
          expect(s.colour, `${cls}: a game misconduct is a dismissal on air`).toBe("red");
        } else {
          expect(s.line, `${cls}/${reason}: M:SS then the class word`).toContain(`${decl.minutes}:00 ${classWord}`);
        }
        expect(s.line, `${cls}/${reason}: the penalised player`).toContain("A. Tusk");
        expect(s.time, `${cls}/${reason}`).toBe("P1 07:23");
        if (checked === 0) count(s);
        else drawnSlabs++;
        checked++;
      }
    }
    expect(checked, "anti-vacuity: classes x reasons").toBe(Object.keys(classes).length * reasons.length);
    expect(checked).toBeGreaterThan(30);
  });
});

describe("open-play penalty, set piece, shoot-out kick", () => {
  it("football.penalty: every outcome the engine declares reads PENALTY with the taker and the outcome word", () => {
    const options = (started("football").module.eventSchemas as unknown as Record<string, { shape: { outcome: { options: string[] } } }>)["football.penalty"]!.shape.outcome.options;
    let checked = 0;
    for (const outcome of options) {
      const rig = started("football");
      const kick = rig.add("football.penalty", { by: AWAY, taker: "A-p9", goalkeeper: "H-p1", outcome, at: { period: "H1", elapsed: 120 } });
      const s = slabAt(rig, kick.seq);
      expect(s.word, outcome).toBe(en("overlay.moment.penalty"));
      expect(s.line, outcome).toBe(en("overlay.moment.outcomeLine", { name: "L. Okoro", outcome: dict[`overlay.outcome.${outcome}`]! }));
      expect(s.line, `${outcome}: the goalkeeper is not on air`).not.toContain("Okafor");
      expect(s.side, outcome).toBe(SIDES[1].name);
      count(s);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(options.length);
  });

  it("hockey and ice hockey set pieces: every kind x every attempt outcome (and none) — a SCORED one is lime", () => {
    let checked = 0;
    for (const [sport, kind] of [["hockey", "pc"], ["hockey", "stroke"], ["icehockey", "ps"]] as const) {
      for (const outcome of [...AttemptOutcome.options, undefined]) {
        const rig = started(sport);
        const at = { period: periodPlanOf(rig.module, rig.cfg)![0]!, elapsed: 180 };
        const sp = rig.add(`${sport}.set_piece`, { by: HOME, kind, person: "H-p6", ...(outcome === undefined ? {} : { outcome }), at });
        const s = slabAt(rig, sp.seq);
        const word = outcome === undefined ? undefined : dict[`overlay.outcome.${outcome}`];
        expect(s.line, `${sport}/${kind}/${outcome}`).toBe(word === undefined ? "S. Quill" : en("overlay.moment.outcomeLine", { name: "S. Quill", outcome: word }));
        if (outcome === "scored") expect(s.colour, `${sport}/${kind}: a converted set piece is lime`).toBe("lime");
        count(s);
        checked++;
      }
    }
    expect(checked).toBe(3 * (AttemptOutcome.options.length + 1));
  });

  it("a shoot-out kick: SCORED in lime, NO GOAL in red, the taker named; the retake (void) airs nothing", () => {
    const rig = newLedger("football", { cfg: { ...((SIM_CONFIGS.football ?? {}) as object), shootout: true, extraTime: { enabled: false, halfMinutes: 15 } } });
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.period", { phase: "HT" });
    rig.add("football.period", { phase: "FT" });
    const scored = rig.add("football.shootout.kick", { by: HOME, person: "H-p9", scored: true });
    const missed = rig.add("football.shootout.kick", { by: AWAY, person: "A-p9", scored: false });
    const a = slabAt(rig, scored.seq);
    const b = slabAt(rig, missed.seq);
    expect(a.word).toBe(en("overlay.moment.shootoutScored"));
    expect(a.colour).toBe("lime");
    expect(a.line).toBe("F. Tarrant");
    expect(b.word).toBe(en("overlay.moment.noGoal"));
    expect(b.colour).toBe("red");
    expect(b.line).toBe("L. Okoro");
    count(a);
    count(b);
  });
});

describe("the slab as a whole", () => {
  it("reduced motion is the SAME DOM (one class), and the queue's phase is on the slab", () => {
    const rig = started("football");
    const goal = rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 600 } });
    const s = slabAt(rig, goal.seq);
    const still = draw("football", { ...s.onAir, reducedMotion: true });
    expect(still).toContain("cg-frozen");
    expect(still.replace(" cg-frozen", "")).toBe(s.html);
    for (const phase of ["in", "hold", "out"] as const) {
      const html = draw("football", withMoment(s.frame, s.moment, phase));
      expect(html, phase).toContain(`cg-slab--${phase}`);
      expect(html, phase).toContain(`data-phase="${phase}"`);
    }
  });

  it("an event the recent window no longer holds still airs, on the producer's own headline and line (no side, no time) — and so does an undone one", () => {
    const rig = started("football");
    const goal = rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 600 } });
    const moment = momentsAt(group1Frame(rig), goal.seq)[0] as OverlayMoment;
    // Pushed out of the eight-event window by later events.
    for (let i = 1; i <= 9; i++) rig.add("football.card", { by: AWAY, person: `A-p${i}`, color: "yellow", at: { period: "H1", elapsed: 700 + i } });
    const later = group1Frame(rig);
    expect(later.live.recent!.some((e) => (e.rootSeq ?? e.seq) === goal.seq), "premise: the goal left the window").toBe(false);
    const out = slabOf(withMoment(later, moment), moment);
    expect(out).toMatchObject({ fallback: true, side: null, time: null, word: moment.headline, detail: moment.line });
    expect(textsOf(draw("football", withMoment(later, moment)), "overlay-moment-line")).toEqual([moment.line]);
    // Undone: the void removes the event from the active stream.
    const undone = started("football");
    const g2 = undone.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 600 } });
    const m2 = momentsAt(group1Frame(undone), g2.seq)[0] as OverlayMoment;
    undone.voidOf(g2);
    const after = group1Frame(undone);
    expect(momentsAt(after, g2.seq), "premise: the rules raise nothing for an undone goal").toEqual([]);
    expect(slabOf(withMoment(after, m2), m2).fallback).toBe(true);
    drawnSlabs += 2;
  });

  // Whole-branch review M1 (R22): the fallback airs the PRODUCER's line, which was built from the raw person name - an unmasked scorer aired as
  // a full name when the event had left the window, and as initial + surname when it had not. Both read the one rule now.
  it("the fallback line is in R22 form: an unmasked scorer reads initial + surname, a masked one as it came - the same words the in-window slab draws", () => {
    let checked = 0;
    for (const [what, scorer, masked, want] of [
      ["unmasked", "Ollie Pellow", false, "O. Pellow"],
      ["masked", "Ollie P.", true, "Ollie P."],
    ] as const) {
      const opts: Group1FrameOpts = { names: { ...NAMES, "H-p4": scorer }, masked: masked ? new Set(["H-p4"]) : new Set<string>() };
      const rig = started("football");
      const goal = rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 600 } });
      const moment = momentsAt(group1Frame(rig, opts), goal.seq)[0] as OverlayMoment;
      const live = slabOf(withMoment(group1Frame(rig, opts), moment), moment);
      expect(live, `${what}: premise - in the window the slab names the scorer`).toMatchObject({ fallback: false, detail: want });
      for (let i = 1; i <= 9; i++) rig.add("football.card", { by: AWAY, person: `A-p${i}`, color: "yellow", at: { period: "H1", elapsed: 700 + i } });
      const later = group1Frame(rig, opts);
      expect(later.live.recent!.some((e) => (e.rootSeq ?? e.seq) === goal.seq), `${what}: premise - the goal left the window`).toBe(false);
      const out = slabOf(withMoment(later, moment), moment);
      expect(out.fallback, `${what}: the producer's line stands in`).toBe(true);
      expect(out.detail, `${what}: the fallback names the scorer in R22 form`).toBe(want);
      expect(textsOf(draw("football", withMoment(later, moment)), "overlay-moment-line"), `${what}: and that is what is drawn`).toEqual([want]);
      drawnSlabs += 2;
      checked++;
    }
    expect(checked, "anti-vacuity: both cases read").toBe(2);
  });

  it("the slot draws nothing with no moment on air, and no slab for a sponsor that IS on air (the slot stays, empty)", () => {
    const rig = started("football");
    const idle = draw("football", group1Frame(rig));
    expect(idle).toContain('data-testid="ovl-moment-slot"');
    expect(idle).not.toContain('data-testid="overlay-moment"');
    // A sponsor's card on air: the premise is that an item IS on air, and it is not a moment.
    const sponsor = sponsorFrameFor("banner");
    expect(sponsor.onAir?.kind, "premise: a sponsor is on air").toBe("sponsor");
    const html = draw("football", { ...group1Frame(rig), onAir: sponsor.onAir, faces: sponsor.faces });
    expect(html, "the card airs in its own slot").toContain('data-testid="ovl-sponsor-slot"');
    expect(html, "the moment slot stays, empty").toContain('data-testid="ovl-moment-slot"');
    expect(html, "no slab for a sponsor").not.toContain('data-testid="overlay-moment"');
  });
});

describe("a Correct, and a reason the table does not name", () => {
  it("a corrected goal's slab reads the REPLACEMENT's facts: the moment keys on the ROOT seq, the event it finds is the replacement (review m3)", () => {
    const rig = started("football");
    const goal = rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 600 } });
    // An atomic Correct as the console writes it (R55): the void of the replaced event, then its replacement naming it.
    rig.voidOf(goal);
    const fixed = rig.add("football.goal", { by: AWAY, scorer: "A-p4", at: { period: "H1", elapsed: 900 } }, { replaces: goal.id });
    expect(lineOf(rig), "premise: the engine now counts it for the AWAY side").toEqual(["0", "1"]);
    const frame = group1Frame(rig);
    const recent = frame.live.recent!;
    expect(fixed.seq, "premise: the replacement has its own seq").not.toBe(goal.seq);
    expect(recent.some((e) => e.seq === goal.seq), "premise: the corrected event is not in the window under its own seq").toBe(false);
    expect(recent.find((e) => e.seq === fixed.seq)?.rootSeq, "premise: the replacement carries the ROOT").toBe(goal.seq);
    const s = slabAt(rig, goal.seq);
    expect(s.moment.seq, "the moment is keyed by the root").toBe(goal.seq);
    expect(eventOfMoment(s.onAir, s.moment)?.seq, "the event is the replacement").toBe(fixed.seq);
    expect(slabOf(s.onAir, s.moment).fallback, "not the window-miss fallback").toBe(false);
    expect(s.side, "the replacement's side").toBe(SIDES[1].name);
    expect(s.line, "the replacement's scorer (A-p4), not the corrected one's (H-p4: O. Pellow)").toBe("J. Fenn");
    expect(s.time).toBe("16'");
    drawnSlabs++;
  });

  // Whole-branch review M2 (R37): the scorer's own free text is a person's words, not the overlay's - it went on air as typed. A reason the
  // table (the engine's declared `PeriodSuspensionReason`s) does not name now draws the generic "Suspension" label, in the locale's words.
  it("a reason the table does not name (the scorer's free text) never airs: the generic label stands in, in each locale - and a named reason draws its own label", () => {
    const rig = started("icehockey");
    const free = rig.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: "minor", reason: "tripping the keeper", at: { period: "P1", elapsed: 443 } });
    const named = rig.add("icehockey.suspension.start", { by: AWAY, person: "A-p6", class: "minor", reason: "tripping", at: { period: "P1", elapsed: 500 } });
    expect(Object.hasOwn(REASON_KEYS, "tripping the keeper"), "premise: the table does not name it").toBe(false);
    let checked = 0;
    for (const locale of LOCALES) {
      const label = dictOf(locale)["overlay.reason.suspension"];
      expect(label, `${locale}: the generic label is in the dictionary`).toBeDefined();
      const line = slabAt(rig, free.seq, { msg: msgOf(locale) }).line!;
      expect(line.startsWith(label!), `${locale}: "${line}" opens with the generic label`).toBe(true);
      expect(line, `${locale}: the recorded text never airs`).not.toContain("keeper");
      // The positive pair: a NAMED reason is still its own label, never the generic one.
      const namedLine = slabAt(rig, named.seq, { msg: msgOf(locale) }).line!;
      expect(namedLine.startsWith(dictOf(locale)["overlay.reason.tripping"]!), `${locale}: a named reason: its label`).toBe(true);
      expect(namedLine.startsWith(label!), `${locale}: and not the generic one`).toBe(false);
      checked++;
    }
    expect(checked, "anti-vacuity: every locale read").toBe(LOCALES.length);
    drawnSlabs += 2 * LOCALES.length;
  });
});

describe("the slab composes its lines through the dictionary's templates (R62)", () => {
  it("a locale that reorders the pieces reorders the slab: goal kind, outcome and period time follow the template, never a fixed order (counted)", () => {
    const base = msgOf("en");
    // A made-up locale that puts the second piece first and marks the join, so a fixed order (or a literal " · ") cannot pass:
    // every real locale today writes these templates in the same order as English, which hides a hard-coded join.
    const flipped: OverlayMsg = (key, vars) => {
      switch (key) {
        case "overlay.moment.goalKindLine":
          return `${String(vars?.kind)} // ${String(vars?.name)}`;
        case "overlay.moment.outcomeLine":
          return `${String(vars?.outcome)} // ${String(vars?.name)}`;
        case "overlay.time.periodElapsed":
          return `${String(vars?.clock)} @ ${String(vars?.period)}`;
        default:
          return base(key, vars);
      }
    };
    // PREMISE: the made-up locale really differs from English for each template (else the rows below prove nothing).
    for (const [key, vars] of [
      ["overlay.moment.goalKindLine", { name: "N", kind: "K" }],
      ["overlay.moment.outcomeLine", { name: "N", outcome: "O" }],
      ["overlay.time.periodElapsed", { period: "P1", clock: "07:23" }],
    ] as const) {
      expect(flipped(key, vars), `premise: ${key} is reordered`).not.toBe(base(key, vars));
    }
    let checked = 0;
    const goal = started("football");
    const pen = goal.add("football.goal", { by: HOME, scorer: "H-p4", penalty: true, at: { period: "H1", elapsed: 300 } });
    expect(slabAt(goal, pen.seq, { msg: flipped }).line, "goal kind").toBe(`${base("overlay.moment.goalKind.penalty")} // O. Pellow`);
    checked++;
    const kick = started("football");
    const saved = kick.add("football.penalty", { by: AWAY, taker: "A-p9", goalkeeper: "H-p1", outcome: "saved", at: { period: "H1", elapsed: 120 } });
    expect(slabAt(kick, saved.seq, { msg: flipped }).line, "outcome").toBe(`${base("overlay.outcome.saved")} // L. Okoro`);
    checked++;
    const ice = started("icehockey");
    const minor = ice.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: "minor", reason: "tripping", at: { period: "P1", elapsed: 443 } });
    expect(slabAt(ice, minor.seq, { msg: flipped }).time, "period time").toBe("07:23 @ P1");
    checked++;
    expect(checked, "anti-vacuity").toBe(3);
    drawnSlabs += 3;
  });
});

describe("every slab, in es / fr / nl (R62, review I3): the locale's own words for the headline, the timer, the outcome, the reason and the time - no English run", () => {
  const LOCALE_ROWS: {
    what: string;
    make: () => { rig: LedgerRig; seq: number };
    word: string;
    /** The expected detail line, written from the locale's own dictionary: `equals` the whole line, or pieces it `starts` with / `has`. */
    line: (msg: ReturnType<typeof msgOf>, ui: ReturnType<typeof msgOf>, rig: LedgerRig) => { equals?: string; starts?: string; has?: string[] };
    time: (msg: ReturnType<typeof msgOf>) => string;
  }[] = [
    {
      what: "football goal",
      make: () => { const rig = started("football"); return { rig, seq: rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 37 * 60 } }).seq }; },
      word: "overlay.moment.goal", line: () => ({ equals: "O. Pellow" }), time: () => "38'",
    },
    {
      what: "football own goal",
      make: () => { const rig = started("football"); return { rig, seq: rig.add("football.goal", { by: AWAY, scorer: "A-p5", ownGoal: true, at: { period: "H1", elapsed: 600 } }).seq }; },
      word: "overlay.moment.ownGoal", line: () => ({ has: ["A. Tusk"] }), time: () => "11'",
    },
    {
      what: "football penalty goal",
      make: () => { const rig = started("football"); return { rig, seq: rig.add("football.goal", { by: HOME, scorer: "H-p4", penalty: true, at: { period: "H1", elapsed: 300 } }).seq }; },
      word: "overlay.moment.goal", line: (m) => ({ equals: m("overlay.moment.goalKindLine", { name: "O. Pellow", kind: m("overlay.moment.goalKind.penalty") }) }), time: () => "6'",
    },
    {
      what: "hockey stroke goal",
      make: () => { const rig = started("hockey"); return { rig, seq: rig.add("hockey.goal", { by: HOME, person: "H-p4", kind: "stroke", at: { period: "Q1", elapsed: 300 } }).seq }; },
      word: "overlay.moment.goal", line: (m) => ({ equals: m("overlay.moment.goalKindLine", { name: "O. Pellow", kind: m("overlay.moment.goalKind.stroke") }) }), time: () => "6'",
    },
    {
      what: "football yellow card",
      make: () => { const rig = started("football"); return { rig, seq: rig.add("football.card", { by: AWAY, person: "A-p5", color: "yellow", at: { period: "H1", elapsed: 600 } }).seq }; },
      word: "overlay.moment.card.yellow", line: () => ({ equals: "A. Tusk" }), time: () => "11'",
    },
    {
      what: "football second yellow",
      make: () => {
        const rig = started("football");
        rig.add("football.card", { by: AWAY, person: "A-p5", color: "yellow", at: { period: "H1", elapsed: 300 } });
        return { rig, seq: rig.add("football.card", { by: AWAY, person: "A-p5", color: "second_yellow", at: { period: "H1", elapsed: 600 } }).seq };
      },
      word: "overlay.moment.card.secondYellow", line: () => ({ equals: "A. Tusk" }), time: () => "11'",
    },
    {
      what: "football red card",
      make: () => { const rig = started("football"); return { rig, seq: rig.add("football.card", { by: AWAY, person: "A-p5", color: "red", at: { period: "H1", elapsed: 600 } }).seq }; },
      word: "overlay.moment.card.red", line: () => ({ equals: "A. Tusk" }), time: () => "11'",
    },
    {
      what: "football penalty saved",
      make: () => { const rig = started("football"); return { rig, seq: rig.add("football.penalty", { by: AWAY, taker: "A-p9", goalkeeper: "H-p1", outcome: "saved", at: { period: "H1", elapsed: 120 } }).seq }; },
      word: "overlay.moment.penalty", line: (m) => ({ equals: m("overlay.moment.outcomeLine", { name: "L. Okoro", outcome: m("overlay.outcome.saved") }) }), time: () => "3'",
    },
    {
      what: "football shoot-out kick scored",
      make: () => { const rig = shootoutRig(); return { rig, seq: rig.add("football.shootout.kick", { by: HOME, person: "H-p9", scored: true }).seq }; },
      word: "overlay.moment.shootoutScored", line: () => ({ equals: "F. Tarrant" }), time: () => "",
    },
    {
      what: "football shoot-out kick missed",
      make: () => { const rig = shootoutRig(); return { rig, seq: rig.add("football.shootout.kick", { by: AWAY, person: "A-p9", scored: false }).seq }; },
      word: "overlay.moment.noGoal", line: () => ({ equals: "L. Okoro" }), time: () => "",
    },
    {
      what: "hockey green card (timed)",
      make: () => { const rig = started("hockey"); return { rig, seq: rig.add("hockey.suspension.start", { by: HOME, person: "H-p5", class: "green", at: { period: "Q1", elapsed: 300 } }).seq }; },
      word: "overlay.moment.card.green",
      line: (m, _ui, rig) => ({ has: ["D. Ranade", m("overlay.timer.outFor", { time: `${(rig.cfg as { suspensions: { classes: { green: { minutes: number } } } }).suspensions.classes.green.minutes}:00` })] }),
      time: () => "6'",
    },
    {
      what: "hockey red card (permanent)",
      make: () => { const rig = started("hockey"); return { rig, seq: rig.add("hockey.suspension.start", { by: HOME, person: "H-p5", class: "red", at: { period: "Q1", elapsed: 300 } }).seq }; },
      word: "overlay.moment.card.red", line: (m) => ({ has: ["D. Ranade", m("overlay.timer.offForMatch")] }), time: () => "6'",
    },
    {
      what: "hockey penalty corner, saved",
      make: () => { const rig = started("hockey"); return { rig, seq: rig.add("hockey.set_piece", { by: HOME, kind: "pc", person: "H-p6", outcome: "saved", at: { period: "Q1", elapsed: 180 } }).seq }; },
      word: "overlay.moment.setPiece.pc", line: (m) => ({ equals: m("overlay.moment.outcomeLine", { name: "S. Quill", outcome: m("overlay.outcome.saved") }) }), time: () => "4'",
    },
    {
      what: "ice hockey minor penalty (tripping)",
      make: () => { const rig = started("icehockey"); return { rig, seq: rig.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: "minor", reason: "tripping", at: { period: "P1", elapsed: 443 } }).seq }; },
      word: "overlay.moment.penaltyHeadline", line: (_m, ui) => ({ starts: ui("reason.tripping"), has: ["A. Tusk"] }),
      time: (m) => m("overlay.time.periodElapsed", { period: "P1", clock: "07:23" }),
    },
    {
      what: "ice hockey game misconduct (permanent)",
      make: () => { const rig = started("icehockey"); return { rig, seq: rig.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: "game_misconduct", reason: "fighting", at: { period: "P1", elapsed: 443 } }).seq }; },
      word: "overlay.moment.penaltyHeadline", line: (m, ui) => ({ starts: ui("reason.fighting"), has: [m("overlay.timer.offForMatch")] }),
      time: (m) => m("overlay.time.periodElapsed", { period: "P1", clock: "07:23" }),
    },
  ];
  function shootoutRig(): LedgerRig {
    const rig = newLedger("football", { cfg: { ...((SIM_CONFIGS.football ?? {}) as object), shootout: true, extraTime: { enabled: false, halfMinutes: 15 } } });
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.period", { phase: "HT" });
    rig.add("football.period", { phase: "FT" });
    return rig;
  }
  /** The fixture's made-up names, lifted as the sweep lifts its own: the full name and its initial + surname form. */
  const MADE_UP = [...SIDES.map((x) => x.name), ...Object.values(NAMES), ...Object.values(NAMES).map((n) => `${n[0]}. ${n.split(" ").slice(1).join(" ")}`)];

  it.each(["es", "fr", "nl"] as const)("%s: every slab family draws the locale's own words and no English run (counted per locale)", (locale) => {
    const msg = msgOf(locale);
    const ui = uiMsgOf(locale);
    const en = msgOf("en");
    const forbidden = forbiddenIn(locale);
    expect(forbidden.size, `${locale}: anti-vacuity — English runs this locale translates`).toBeGreaterThan(0);
    const texts: string[] = [];
    let drawn = 0;
    let differs = 0;
    for (const row of LOCALE_ROWS) {
      const { rig, seq } = row.make();
      const s = slabAt(rig, seq, { msg });
      expect(s.word, `${locale} ${row.what}: the headline is the locale's`).toBe(msg(row.word));
      const want = row.line(msg, ui, rig);
      if (want.equals !== undefined) expect(s.line, `${locale} ${row.what}`).toBe(want.equals);
      if (want.starts !== undefined) expect(s.line!.startsWith(want.starts), `${locale} ${row.what}: starts with ${want.starts} (got ${s.line})`).toBe(true);
      for (const piece of want.has ?? []) expect(s.line, `${locale} ${row.what}`).toContain(piece);
      const time = row.time(msg);
      if (time !== "") expect(s.time, `${locale} ${row.what}: the time in the locale's form`).toBe(time);
      for (const t of [s.word, s.side, s.line, s.time]) if (t !== undefined && t !== "") texts.push(t);
      if (msg(row.word) !== en(row.word)) differs++;
      drawn++;
    }
    const { hits, scanned } = englishRunsIn(texts, forbidden, MADE_UP);
    console.log(`[slabs ${locale}] drawn ${drawn}, texts ${scanned}, English runs watched ${forbidden.size}, headlines in the locale's words ${differs}, hits ${hits.length}`);
    expect(drawn, `${locale}: slabs drawn`).toBe(LOCALE_ROWS.length);
    expect(scanned, `${locale}: anti-vacuity — texts scanned`).toBeGreaterThan(LOCALE_ROWS.length * 3);
    expect(differs, `${locale}: anti-vacuity — most headlines are words the locale translates`).toBeGreaterThan(LOCALE_ROWS.length / 2);
    expect(hits, `${locale}: English runs on the slabs`).toEqual([]);
  });
});

describe("ice hockey's shoot-out has no match clock", () => {
  it("a penalty given in it airs its reason and its player and no time, in every locale; the one of the third period has its time", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const rig = started("icehockey");
      const penalty = (at: { period: string; elapsed: number }) => rig.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: "minor", reason: "tripping", at }).seq;
      let third = 0;
      for (;;) {
        const { phase, nextAdvance } = rig.summary().detail as { phase: string; nextAdvance: string };
        if (phase === "SHOOTOUT") break;
        if (phase === "P3") third = penalty({ period: "P3", elapsed: 443 });
        rig.add("icehockey.period.advance", { to: nextAdvance });
      }
      const inPlay = slabAt(rig, third, { msg });
      expect(inPlay.time, locale).toBe(msg("overlay.time.periodElapsed", { period: "P3", clock: "07:23" }));
      const s = slabAt(rig, penalty({ period: "SHOOTOUT", elapsed: 0 }), { msg });
      expect([s.word, s.side, s.line, s.time], locale).toEqual([inPlay.word, inPlay.side, inPlay.line, undefined]);
      expect(s.line, `${locale}: premise, it airs the player`).toContain("A. Tusk");
      expect(s.html, locale).not.toMatch(/SHOOTOUT|00:00/);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });
});

describe("the words the slabs reach for (dictionary truth)", () => {
  it("REASON_KEYS names exactly the reasons the two period sports declare, and each key carries the UI dictionary's own words in every locale", () => {
    const declared = new Set<string>([...(icehockeyPadRules.suspensionReasons as readonly string[]), ...(hockeyPadRules.suspensionReasons as readonly string[])]);
    expect(declared.size, "anti-vacuity").toBeGreaterThan(15);
    expect(new Set(Object.keys(REASON_KEYS)), "every declared reason has a label, and no other").toEqual(declared);
    let checked = 0;
    for (const locale of LOCALES) {
      const pub = dictOf(locale);
      const ui = uiMsgOf(locale);
      for (const reason of declared) {
        expect(pub[REASON_KEYS[reason]!], `${locale}/${reason}`).toBe(ui(`reason.${reason}`));
        checked++;
      }
    }
    expect(checked).toBe(declared.size * LOCALES.length);
  });

  it("every outcome token the engine declares has its word in every locale", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const pub = dictOf(locale);
      for (const outcome of AttemptOutcome.options) {
        expect(pub[`overlay.outcome.${outcome}`], `${locale}/${outcome}`).toBeTruthy();
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * AttemptOutcome.options.length);
  });

  it("the sweep drew slabs (anti-vacuity): every headline family appeared at least once", () => {
    console.log(`slabs drawn: ${drawnSlabs}, distinct headline words: ${seenWords.size} (${[...seenWords].join(" | ")})`);
    expect(drawnSlabs, "slabs").toBeGreaterThan(40);
    for (const key of ["overlay.moment.goal", "overlay.moment.ownGoal", "overlay.moment.penalty", "overlay.moment.penaltyHeadline", "overlay.moment.shootoutScored", "overlay.moment.noGoal", "overlay.moment.setPiece.pc", "overlay.moment.setPiece.ps"]) {
      expect(seenWords.has(en(key)), `${key} never drawn`).toBe(true);
    }
  });
});
