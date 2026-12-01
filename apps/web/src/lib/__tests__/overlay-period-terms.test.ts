// T1 re-review N3 (R62): the bug header's period line drew the engine's RAW phase token ("H2", "Q4", "ET_H2") in every
// locale. A phase token is "a raw token, never copy: callers resolve it through `term.<phase>`" (`lib/public-site.ts`).
// The expected token set comes from the engine's own declarations — every registry sport's `playPhases(cfg)` over its
// declared cfgs, less "pre" (no period row is written before the opening whistle) — never from the model under test.
//
// T2 (orchestrator recommendation, owner may overrule): the bug header is a narrow strip, so the line resolves the
// locale's SHORT term first (`term.short.<phase>`, "2nd" / "2.ª" / "ET2"), then the full term (`term.<phase>`), then the
// raw token. The short set is checked against the same engine-derived tokens, in every locale, counted.
import { describe, expect, it } from "vitest";
import { declaredCfgs, forEachSport } from "@seazn/engine/testkit";
import en from "@/dictionaries/en/public.json";
import es from "@/dictionaries/es/public.json";
import fr from "@/dictionaries/fr/public.json";
import nl from "@/dictionaries/nl/public.json";
import { t } from "@/lib/i18n-runtime";
import { overlayModel, type OverlayMsg } from "@/lib/overlay-model";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";

const LOCALES = { en, es, fr, nl } as Record<string, Record<string, string>>;

type PlayPhases = (cfg: unknown) => readonly string[];

/** Sports that declare `playPhases` but whose overlay line is the SET line (`overlay.header.set`), never a period row:
 *  tennis's S1–S5 are its stamping sets. Named, so a new sport outside the period line is a decision, not a skip. */
const SET_LINE_SPORTS = ["tennis"] as const;

/** Every phase token a registry sport can write as a PERIOD ROW, by sport: each module's own `playPhases(cfg)` over its
 *  declared cfgs (the engine's declaration), less "pre" — no period row is written before the opening whistle. */
function enginePhaseTokens(): { tokens: Map<string, Set<string>>; sports: number; family: string[]; outside: string[] } {
  const family: string[] = [];
  const outside: string[] = [];
  const tokens = new Map<string, Set<string>>();
  const sports = forEachSport(({ key, module }) => {
    const phasesOf = (module as { playPhases?: PlayPhases }).playPhases;
    if (phasesOf === undefined) return;
    if ((SET_LINE_SPORTS as readonly string[]).includes(key)) return void outside.push(key);
    family.push(key);
    for (const { cfg } of declaredCfgs<unknown>(module as never)) {
      for (const phase of phasesOf(cfg)) {
        if (phase === "pre") continue;
        if (!tokens.has(phase)) tokens.set(phase, new Set());
        tokens.get(phase)!.add(key);
      }
    }
  });
  return { tokens, sports, family, outside };
}

function periodLine(sportKey: string, phase: string, dict: Record<string, string>): string | undefined {
  const msg: OverlayMsg = (key, vars) => t(dict, key, vars);
  const data: OverlayLiveData = {
    status: "in_play",
    summary: {
      headline: "1 — 0",
      perSide: [{ entrantId: "H", line: "1" }, { entrantId: "A", line: "0" }],
      detail: { periods: [{ phase, home: 1, away: 0 }] },
    },
    outcome: null,
    lastSeq: 3,
    venueTz: "UTC",
  } as unknown as OverlayLiveData;
  return overlayModel({
    sportKey,
    data,
    sides: [
      { id: "H", name: "Ines Varga" },
      { id: "A", name: "Kofi Mensah" },
    ],
    startLabel: null,
    clockLabel: null,
    msg,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
  }).header.period;
}

describe("N3 — the period line speaks the locale's term, never the engine's raw token", () => {
  it("every phase token a registry sport emits has a term.short.<phase> key in all 4 locales", () => {
    const { tokens } = enginePhaseTokens();
    expect(tokens.size, "anti-vacuity: the period sports declare phases").toBeGreaterThan(0);
    let mapped = 0;
    const missing: string[] = [];
    for (const phase of tokens.keys()) {
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const word = dict[`term.short.${phase}`];
        if (typeof word === "string" && word !== "") mapped++;
        else missing.push(`${locale}: term.short.${phase} (${[...tokens.get(phase)!].join(", ")})`);
      }
    }
    console.log(`short terms mapped: ${mapped} of ${tokens.size * 4} (${[...tokens.keys()].join(", ")})`);
    expect(missing.length, `short terms mapped ${mapped} of ${tokens.size * 4}; missing: ${missing.join("; ")}`).toBe(0);
    expect(mapped).toBe(tokens.size * 4);
  });

  it("the drawn period line is the locale's SHORT term for every engine token, through the real model", () => {
    const { tokens } = enginePhaseTokens();
    let checked = 0;
    let differs = 0;
    for (const [phase, bySport] of tokens) {
      const sportKey = [...bySport][0]!;
      for (const [locale, dict] of Object.entries(LOCALES)) {
        expect(periodLine(sportKey, phase, dict), `${sportKey}/${locale}/${phase}`).toBe(dict[`term.short.${phase}`]);
        if (dict[`term.short.${phase}`] !== dict[`term.${phase}`]) differs++;
        checked++;
      }
    }
    expect(checked, "tokens × locales").toBe(tokens.size * 4);
    // Not vacuous: for most cells the short term is NOT the full one, so a model drawing the full term reds here.
    expect(differs, "cells whose short term differs from the full term").toBeGreaterThan(0);
  });

  it("a token with a full term but no short one draws the full term (never the key, never the raw token)", () => {
    const { tokens } = enginePhaseTokens();
    let checked = 0;
    for (const [phase, bySport] of tokens) {
      const sportKey = [...bySport][0]!;
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const noShort = { ...dict };
        delete noShort[`term.short.${phase}`];
        expect(periodLine(sportKey, phase, noShort), `${sportKey}/${locale}/${phase} without its short term`).toBe(dict[`term.${phase}`]);
        checked++;
      }
    }
    expect(checked, "tokens × locales").toBe(tokens.size * 4);
  });

  it("every phase token a registry sport emits has a term.<phase> key in all 4 locales", () => {
    const { tokens, sports, family, outside } = enginePhaseTokens();
    expect(sports, "the registry was visited").toBeGreaterThan(0);
    expect(family.length, `the period sports: ${family.join(", ")}`).toBeGreaterThanOrEqual(3);
    expect(outside, "the named set-line sports are in the registry (the exclusion is not vacuous)").toEqual([...SET_LINE_SPORTS]);
    expect(tokens.size, "anti-vacuity: the period sports declare phases").toBeGreaterThan(0);
    let mapped = 0;
    const missing: string[] = [];
    for (const phase of tokens.keys()) {
      for (const [locale, dict] of Object.entries(LOCALES)) {
        if (typeof dict[`term.${phase}`] === "string" && dict[`term.${phase}`] !== "") mapped++;
        else missing.push(`${locale}: term.${phase} (${[...tokens.get(phase)!].join(", ")})`);
      }
    }
    expect(missing.length, `tokens mapped ${mapped} of ${tokens.size * 4}; missing: ${missing.join("; ")}`).toBe(0);
    expect(mapped).toBe(tokens.size * 4);
  });

  it("the full term is there behind every short one: the line's fallback is never the raw token for an engine phase", () => {
    const { tokens } = enginePhaseTokens();
    let checked = 0;
    for (const [phase, bySport] of tokens) {
      const sportKey = [...bySport][0]!;
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const fullOnly = Object.fromEntries(Object.entries(dict).filter(([k]) => !k.startsWith("term.short.")));
        expect(periodLine(sportKey, phase, fullOnly), `${sportKey}/${locale}/${phase}`).not.toBe(phase);
        checked++;
      }
    }
    expect(checked, "tokens × locales").toBe(tokens.size * 4);
    expect(checked).toBeGreaterThan(0);
  });

  it("a token with no term key falls back to the raw token (never the key)", () => {
    expect(en["term.ZZ9" as keyof typeof en], "premise: no such key").toBeUndefined();
    expect(periodLine("football", "ZZ9", en)).toBe("ZZ9");
  });

  it("es draws its own short word for football's second half, not H2 and not the full phrase", () => {
    // The re-review's own case: es drew "H2" in 12 gallery cells.
    const short = es["term.short.H2" as keyof typeof es];
    expect(short, "premise").toBeTruthy();
    expect(short, "premise: the short word is not the full one").not.toBe(es["term.H2" as keyof typeof es]);
    expect(periodLine("football", "H2", es)).toBe(short);
    expect(periodLine("football", "H2", es)).not.toBe("H2");
  });
});
