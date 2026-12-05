// Per-sport overlay groups 1-2 G3 — the new `MOMENT_RULES`: a football penalty (the kick that was not scored), a shoot-out
// kick / attempt, and a hockey / ice hockey set piece. Each is run through the REAL chain (AGENTS.md class 1): a ledger the
// engine's own schemas accept (`newLedger`) → the loader's own pure body (`wireOf`: fold → `replayDerived` → the window the
// G2 projectors build) → `momentsFor`. Every expected option is the ENGINE's — the penalty outcomes off
// `football.eventSchemas["football.penalty"]`, the set-piece kinds off the resolved cfg's `setPieceKinds`, the outcomes off
// `AttemptOutcome.options` — never a table typed here. Empty case first; every sweep reports how many rows it ran, and zero
// is a failure.
import { describe, expect, it } from "vitest";
import { AttemptOutcome } from "@seazn/engine/core";
import type { OverlayMsg } from "@/lib/overlay-model";
import type { RecentEvent } from "@/lib/overlay-recent-types";
import { MOMENT_KEYS, MOMENT_RULES, momentsFor, type OverlayMoment } from "../overlay-moments";
import { momentIdOf } from "@/components/overlay/moment-queue";
import { buildOverlayRecent } from "@/server/overlay/recent";
import { AWAY, HOME, moduleOf, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { namedPersonOf, wireOf } from "@/server/overlay/__tests__/_wire";
import enDict from "@/dictionaries/en/public.json";
import esDict from "@/dictionaries/es/public.json";
import frDict from "@/dictionaries/fr/public.json";
import nlDict from "@/dictionaries/nl/public.json";

/** Every key the rules ask for is recorded, so a key a rule emits that `MOMENT_KEYS` lacks is a red test (the dict gate's input). */
const emitted = new Set<string>();
const msg: OverlayMsg = (key, vars) => {
  emitted.add(key);
  return vars === undefined ? key : `${key}|${Object.entries(vars).map(([k, v]) => `${k}=${String(v)}`).join(",")}`;
};
const SIDES: readonly [string, string] = ["HOM", "AWY"];
const FIRST: Record<string, string> = { football: "H1", hockey: "Q1", icehockey: "P1" };
const VARIANT: Record<string, string | undefined> = { football: undefined, hockey: "fih-shootout", icehockey: "iihf" };
/** The name a producer's line carries for an id: the consent stand-in names it `Player <id>`, unmasked (`_wire.ts`), and R22 draws a person
 *  as initial + surname - "Player H-p9" reads "P. H-p9" (whole-branch review M1: the line was the raw name before). */
const who = (id: string) => `P. ${id}`;

function started(key: string, cfg?: unknown): LedgerRig {
  const rig = cfg === undefined ? newLedger(key, { variant: VARIANT[key] }) : newLedger(key, { cfg });
  rig.add("core.start", {});
  rig.add(`${key}.clock`, { running: true, at: { period: FIRST[key], elapsed: 0 } });
  return rig;
}
/** Drives a period sport to its shoot-out by its own `nextAdvance`. */
function toShootout(rig: LedgerRig): void {
  for (let i = 0; i < 8; i++) {
    const d = rig.summary().detail as { phase: string; nextAdvance: string };
    if (d.phase === "SHOOTOUT") return;
    rig.add(`${rig.key}.period.advance`, { to: d.nextAdvance });
  }
  throw new Error(`premise: ${rig.key} never reached its shoot-out`);
}
function footballShootout(): LedgerRig {
  const rig = started("football", { shootout: true, extraTime: { enabled: false, halfMinutes: 15 } });
  rig.add("football.period", { phase: "HT" });
  rig.add("football.period", { phase: "FT" });
  return rig;
}
/** The window a page would receive, run through the rules from a mount at `since`. */
const momentsOf = (rig: LedgerRig, since = 0, lastSeq?: number): OverlayMoment[] =>
  momentsFor(rig.key, wireOf(rig, lastSeq === undefined ? {} : { lastSeq }).recent ?? [], since, msg, SIDES);
const ofKind = (list: readonly OverlayMoment[], kind: string) => list.filter((m) => m.kind === kind);
/** A correction as the console writes it (R55): the void of the replaced event, then its replacement naming it. */
function correct(rig: LedgerRig, replaced: ReturnType<LedgerRig["add"]>, type: string, payload: unknown) {
  rig.voidOf(replaced);
  return rig.add(type, payload, { replaces: replaced.id });
}
const outcomeLine = (name: string | undefined, outcome: string | undefined) =>
  name !== undefined && outcome !== undefined
    ? `overlay.moment.outcomeLine|name=${name},outcome=${outcome}`
    : (name ?? outcome);

describe("the empty cases first", () => {
  it("a window with no such event → no moment of these kinds: nothing, a goal only, and an event of the OTHER sport's type", () => {
    expect(momentsFor("football", [], 0, msg, SIDES)).toEqual([]);
    const rig = started("football");
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    const kinds = momentsOf(rig).map((m) => m.kind);
    expect(kinds.sort(), "a goal alone airs only the goal's two beats").toEqual(["goal", "goal.bis"]);
    expect(ofKind(momentsOf(rig), "penaltyKick")).toEqual([]);
    expect(ofKind(momentsOf(rig), "shootoutKick")).toEqual([]);
    expect(ofKind(momentsOf(rig), "setPiece")).toEqual([]);
  });

  it("every new rule is registered on its OWN sport's event type, and only there (counted)", () => {
    const expected: Record<string, string[]> = {
      football: ["football.penalty", "football.shootout.kick"],
      hockey: ["hockey.shootout.attempt", "hockey.set_piece"],
      icehockey: ["icehockey.shootout.attempt", "icehockey.set_piece"],
    };
    let checked = 0;
    for (const [sport, types] of Object.entries(expected)) {
      for (const type of types) {
        expect(MOMENT_RULES[sport]![type], `${sport} carries a rule for ${type}`).toBeDefined();
        checked++;
      }
    }
    // No rule is keyed on another sport's event (it could never fire), and no other sport carries these.
    let dead = 0;
    let swept = 0;
    for (const [sport, rules] of Object.entries(MOMENT_RULES)) {
      for (const type of Object.keys(rules)) {
        if (type.startsWith("derived.")) continue;
        swept++;
        if (!type.startsWith(`${sport}.`)) dead++;
      }
    }
    expect(dead, "a rule keyed on another sport's event type").toBe(0);
    expect(swept, "anti-vacuity: the rule table was swept").toBeGreaterThan(checked);
    expect(checked).toBe(6);
  });
});

describe("football.penalty — an open-play penalty that was NOT scored (a scored one is a goal and airs the GOAL slab, C8)", () => {
  const schemas = moduleOf("football").eventSchemas as unknown as Record<string, { shape: { outcome: { options: string[] } } }>;
  const OUTCOMES = schemas["football.penalty"]!.shape.outcome.options;

  it("every outcome the engine declares → ONE moment: PENALTY, the taker and the outcome's own word (counted); never `scored`", () => {
    expect(OUTCOMES, "premise: the engine's penalty vocabulary is the shared attempt one minus a goal").toEqual(AttemptOutcome.options.filter((o) => o !== "scored"));
    let checked = 0;
    for (const outcome of OUTCOMES) {
      const rig = started("football");
      const pen = rig.add("football.penalty", { by: AWAY, taker: "A-p9", goalkeeper: "H-p1", outcome, at: { period: "H1", elapsed: 120 } });
      const list = momentsOf(rig);
      expect(list, outcome).toHaveLength(1);
      expect(list[0], outcome).toMatchObject({
        seq: pen.seq,
        kind: "penaltyKick",
        slot: "penaltyKick",
        tone: "led",
        headline: "overlay.moment.penalty",
        line: outcomeLine(who("A-p9"), `overlay.outcome.${outcome}`),
      });
      checked++;
    }
    expect(checked, "anti-vacuity: every declared outcome checked").toBe(OUTCOMES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("no taker named (coarse scoring, or withheld) → the line is the outcome's word alone; nobody and the line is the outcome", () => {
    const rig = started("football");
    rig.add("football.penalty", { by: HOME, outcome: "saved", at: { period: "H1", elapsed: 120 } });
    const [m] = momentsOf(rig);
    expect(m!.line).toBe("overlay.outcome.saved");
    expect(m!.headline).toBe("overlay.moment.penalty");
  });

  it("a SCORED penalty is a goal: it airs the goal's two beats and NO penalty slab", () => {
    const rig = started("football");
    rig.add("football.goal", { by: HOME, scorer: "H-p4", penalty: true, at: { period: "H1", elapsed: 120 } });
    const list = momentsOf(rig);
    expect(list.map((m) => m.kind)).toEqual(["goal", "goal.bis"]);
    expect(ofKind(list, "penaltyKick")).toEqual([]);
  });

  it("mounted AT the kick → none (the baseline is exclusive); the kick voided → none; re-recorded → one, on the new seq", () => {
    const rig = started("football");
    const pen = rig.add("football.penalty", { by: HOME, taker: "H-p4", outcome: "missed", at: { period: "H1", elapsed: 120 } });
    expect(momentsOf(rig, pen.seq)).toEqual([]);
    expect(momentsOf(rig, pen.seq - 1)).toHaveLength(1);
    rig.voidOf(pen);
    expect(momentsOf(rig), "voided: gone from the window").toEqual([]);
    const again = rig.add("football.penalty", { by: HOME, taker: "H-p4", outcome: "missed", at: { period: "H1", elapsed: 130 } });
    expect(momentsOf(rig).map((m) => m.seq)).toEqual([again.seq]);
  });

  it("a CORRECTED penalty is the SAME moment (R56/R58): the root's seq and slot, the new outcome's face, and nothing for a page mounted past the original", () => {
    const rig = started("football");
    const pen = rig.add("football.penalty", { by: HOME, taker: "H-p4", outcome: "saved", at: { period: "H1", elapsed: 120 } });
    const before = momentsOf(rig)[0]!;
    const fixed = correct(rig, pen, "football.penalty", { by: HOME, taker: "H-p4", outcome: "post", at: { period: "H1", elapsed: 120 } });
    const after = momentsOf(rig);
    expect(fixed.seq).toBeGreaterThan(pen.seq);
    expect(after).toHaveLength(1);
    expect(momentIdOf(after[0]!), "one id across the Correct").toBe(momentIdOf(before));
    expect(after[0]!.seq).toBe(pen.seq);
    expect(after[0]!.line, "the face is the corrected outcome's").toBe(outcomeLine(who("H-p4"), "overlay.outcome.post"));
    expect(momentsOf(rig, pen.seq), "mounted past the original").toEqual([]);
  });
});

describe("the shoot-out — football's kick, hockey's and ice hockey's attempt: SCORED or NO GOAL, naming the taker", () => {
  it("football: a scored kick → SCORED, a missed one → NO GOAL; the taker on the line (counted)", () => {
    let checked = 0;
    for (const scored of [true, false]) {
      const rig = footballShootout();
      const kick = rig.add("football.shootout.kick", { by: HOME, person: "H-p9", scored });
      const list = momentsOf(rig);
      const mine = ofKind(list, "shootoutKick");
      expect(mine, `scored ${scored}`).toHaveLength(1);
      expect(mine[0], `scored ${scored}`).toMatchObject({
        seq: kick.seq,
        slot: "shootoutKick",
        tone: "led",
        headline: scored ? "overlay.moment.shootoutScored" : "overlay.moment.noGoal",
        line: who("H-p9"),
      });
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("hockey and ice hockey: the same two words for the attempt, and a VOID attempt (a defender's foul sends it to a retake) → NONE", () => {
    let checked = 0;
    let voids = 0;
    for (const key of ["hockey", "icehockey"] as const) {
      for (const scored of [true, false]) {
        const rig = started(key);
        toShootout(rig);
        const attempt = rig.add(`${key}.shootout.attempt`, { by: HOME, person: "H-p9", goalkeeper: "A-p1", scored });
        const mine = ofKind(momentsOf(rig), "shootoutKick");
        expect(mine, `${key} scored ${scored}`).toHaveLength(1);
        expect(mine[0], `${key} scored ${scored}`).toMatchObject({
          seq: attempt.seq,
          headline: scored ? "overlay.moment.shootoutScored" : "overlay.moment.noGoal",
          line: who("H-p9"),
        });
        checked++;
        // The void pair: the SAME attempt recorded as a retake — no result stands, so none airs (a void `scored: true` is no goal).
        const retake = started(key);
        toShootout(retake);
        retake.add(`${key}.shootout.attempt`, { by: HOME, person: "H-p9", goalkeeper: "A-p1", scored, void: true });
        expect(ofKind(momentsOf(retake), "shootoutKick"), `${key} scored ${scored}: a void attempt airs nothing`).toEqual([]);
        voids++;
      }
    }
    expect(checked, "anti-vacuity: both sports x both results").toBe(4);
    expect(voids, "anti-vacuity: and each void pair").toBe(4);
  });

  it("the projector carries the void flag, ONLY when true (a plain attempt carries none): the wire field the rule reads", () => {
    const sides: readonly [string, string] = [HOME, AWAY];
    const plain = started("hockey");
    toShootout(plain);
    plain.add("hockey.shootout.attempt", { by: HOME, person: "H-p9", scored: true });
    plain.add("hockey.shootout.attempt", { by: AWAY, person: "A-p9", scored: false, void: false });
    const retake = started("hockey");
    toShootout(retake);
    retake.add("hockey.shootout.attempt", { by: HOME, person: "H-p9", scored: true, void: true });
    const project = (rig: LedgerRig) =>
      buildOverlayRecent({ active: rig.fold().active, sides, personOf: namedPersonOf, window: 100 }).filter((e) => e.type === "hockey.shootout.attempt");
    expect(project(plain).map((e) => e.payload.void), "no flag unless it is true").toEqual([undefined, undefined]);
    expect(project(retake).map((e) => e.payload.void)).toEqual([true]);
  });

  it("a kick that names no result (`scored` absent from the wire) airs nothing rather than a guess", () => {
    const ev: RecentEvent = { seq: 5, type: "football.shootout.kick", at: "2026-12-01T12:00:00.000Z", payload: { side: 0 } };
    expect(momentsFor("football", [ev], 0, msg, SIDES)).toEqual([]);
  });

  it("mounted at the kick → none; a CORRECTED kick keeps the original's id and swaps its face (R56)", () => {
    const rig = footballShootout();
    const kick = rig.add("football.shootout.kick", { by: HOME, person: "H-p9", scored: true });
    const first = ofKind(momentsOf(rig), "shootoutKick")[0]!;
    expect(momentsOf(rig, kick.seq)).toEqual([]);
    correct(rig, kick, "football.shootout.kick", { by: HOME, person: "H-p9", scored: false });
    const after = ofKind(momentsOf(rig), "shootoutKick");
    expect(after).toHaveLength(1);
    expect(momentIdOf(after[0]!)).toBe(momentIdOf(first));
    expect(after[0]!.headline, "the corrected kick missed").toBe("overlay.moment.noGoal");
  });
});

describe("<key>.set_piece — hockey's penalty corner and stroke, ice hockey's penalty shot", () => {
  it("every kind the cfg declares x every attempt outcome the engine declares x none recorded → ONE moment each, the kind's headline and the outcome's word (counted)", () => {
    const HEADLINE: Record<string, string> = { pc: "overlay.moment.setPiece.pc", stroke: "overlay.moment.setPiece.stroke", ps: "overlay.moment.setPiece.ps" };
    let checked = 0;
    let expected = 0;
    const kindsSeen = new Set<string>();
    for (const key of ["hockey", "icehockey"] as const) {
      const kinds = (started(key).fold().state as { cfg: { setPieceKinds: string[] } }).cfg.setPieceKinds;
      expect(kinds.length, `${key}: premise, the preset declares set pieces`).toBeGreaterThan(0);
      for (const kind of kinds) {
        kindsSeen.add(kind);
        for (const outcome of [...AttemptOutcome.options, undefined]) {
          expected++;
          const rig = started(key);
          const sp = rig.add(`${key}.set_piece`, { by: HOME, person: "H-p7", goalkeeper: "A-p1", kind, ...(outcome === undefined ? {} : { outcome }), at: { period: FIRST[key], elapsed: 60 } });
          const mine = ofKind(momentsOf(rig), "setPiece");
          expect(mine, `${key} ${kind} ${outcome}`).toHaveLength(1);
          expect(mine[0], `${key} ${kind} ${outcome ?? "(none)"}`).toMatchObject({
            seq: sp.seq,
            slot: "setPiece",
            tone: "led",
            headline: HEADLINE[kind],
            line: outcomeLine(who("H-p7"), outcome === undefined ? undefined : `overlay.outcome.${outcome}`),
          });
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity: the whole sport x kind x outcome grid ran").toBe(expected);
    expect([...kindsSeen].sort(), "the three kinds the plan words were all reached").toEqual(["pc", "ps", "stroke"]);
    expect(checked).toBeGreaterThan(AttemptOutcome.options.length);
  });

  it("`scored` is the mock's SCORED word, and a set piece naming no taker reads as the outcome alone", () => {
    const rig = started("hockey");
    rig.add("hockey.set_piece", { by: AWAY, kind: "stroke", outcome: "scored", at: { period: "Q1", elapsed: 60 } });
    const [m] = ofKind(momentsOf(rig), "setPiece");
    expect(m!.headline).toBe("overlay.moment.setPiece.stroke");
    expect(m!.line).toBe("overlay.outcome.scored");
  });

  it("a kind outside the three (a federation grows one) → none, by name; a hand-built window event is the only way to reach it", () => {
    const ev = (kind: string): RecentEvent => ({ seq: 5, type: "hockey.set_piece", at: "2026-12-01T12:00:00.000Z", payload: { side: 0, setPiece: kind } });
    expect(momentsFor("hockey", [ev("zz")], 0, msg, SIDES)).toEqual([]);
    expect(momentsFor("hockey", [{ ...ev("zz"), payload: {} }], 0, msg, SIDES), "no kind at all").toEqual([]);
    expect(momentsFor("hockey", [ev("pc")], 0, msg, SIDES), "pair: a declared kind airs").toHaveLength(1);
  });

  it("mounted at it → none; undone → none; a CORRECTED set piece keeps the original's id (R56)", () => {
    const rig = started("hockey");
    const sp = rig.add("hockey.set_piece", { by: HOME, person: "H-p7", kind: "pc", outcome: "saved", at: { period: "Q1", elapsed: 60 } });
    const first = ofKind(momentsOf(rig), "setPiece")[0]!;
    expect(momentsOf(rig, sp.seq)).toEqual([]);
    correct(rig, sp, "hockey.set_piece", { by: HOME, person: "H-p7", kind: "pc", outcome: "scored", at: { period: "Q1", elapsed: 60 } });
    const after = ofKind(momentsOf(rig), "setPiece");
    expect(after).toHaveLength(1);
    expect(momentIdOf(after[0]!)).toBe(momentIdOf(first));
    expect(after[0]!.line).toBe(outcomeLine(who("H-p7"), "overlay.outcome.scored"));
    const undone = started("hockey");
    undone.voidOf(undone.add("hockey.set_piece", { by: HOME, kind: "pc", at: { period: "Q1", elapsed: 60 } }));
    expect(momentsOf(undone)).toEqual([]);
  });
});

describe("the dictionary: every key a new rule emits is in MOMENT_KEYS, and MOMENT_KEYS holds each new key (the coverage gate's input)", () => {
  it("the keys the sweeps above made the rules ask for are all declared (counted, non-empty)", () => {
    const fresh = [...emitted].filter((k) => k.startsWith("overlay.moment.") || k.startsWith("overlay.outcome."));
    expect(fresh.length, "anti-vacuity: the rules asked for keys").toBeGreaterThan(0);
    for (const k of fresh) expect(MOMENT_KEYS, `${k} is emitted and undeclared`).toContain(k);
    const NEW = [
      "overlay.moment.penalty", "overlay.moment.shootoutScored", "overlay.moment.noGoal",
      "overlay.moment.setPiece.pc", "overlay.moment.setPiece.stroke", "overlay.moment.setPiece.ps",
      "overlay.moment.outcomeLine",
      ...AttemptOutcome.options.map((o) => `overlay.outcome.${o}`),
    ];
    for (const k of NEW) expect(MOMENT_KEYS, `${k} is new and undeclared`).toContain(k);
    expect(NEW.length).toBe(7 + AttemptOutcome.options.length);
  });
});

describe("the words, per locale (review m5): a hockey stroke is not a football penalty, and the shoot-out break says it is NEXT", () => {
  const LOCALES: [string, Record<string, string>][] = [["en", enDict], ["es", esDict], ["fr", frDict], ["nl", nlDict]];
  it("overlay.moment.setPiece.stroke differs from overlay.moment.penalty in every locale (es once read PENALTI for both); overlay.break.shootout_break is more than the bare shoot-out term", () => {
    let checked = 0;
    for (const [locale, dict] of LOCALES) {
      const stroke = dict["overlay.moment.setPiece.stroke"];
      const penalty = dict["overlay.moment.penalty"];
      const bare = dict["term.SHOOTOUT"];
      const brk = dict["overlay.break.shootout_break"];
      for (const [name, v] of [["stroke", stroke], ["penalty", penalty], ["term.SHOOTOUT", bare], ["shootout_break", brk]] as const) expect(v, `${locale}: ${name} present`).toBeTruthy();
      expect(stroke!.toLowerCase(), `${locale}: stroke vs football penalty`).not.toBe(penalty!.toLowerCase());
      expect(brk!.toLowerCase(), `${locale}: the break headline is not just the bare shoot-out noun (NEXT is lost)`).not.toBe(bare!.toLowerCase());
      checked++;
    }
    expect(checked, "all four locales checked").toBe(4);
  });
});
