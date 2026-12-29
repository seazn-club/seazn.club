// Hall TV task 10 re-review (owner 2026-12-07): a pad opened from a court screen's scan offers nothing the server now refuses it.
//
// The server withholds the W2e D13 exception from a screen's link (scoring.ts, `deviceLinkFromScreen`): it may record a
// sanction, but never the forfeit that ends the match after one (`core.forfeit{disqualified}` after an END level, the
// disqualification cascade; `core.forfeit{retired}` after a PROMPT level answered "no"). So its pad must not offer either:
//   * the SHEET (`screenScanSkin`): no way through any sanction sheet yields an ending (`endingPlanOf`, the host's own reader of
//     a completion), while every level that does not end the match is still offered, a volleyball expulsion included;
//   * the PROMPT (`endingPromptOf`, and the REAL `PadHostV3` server-rendered with `screenScan`): a pending ending someone else
//     recorded is shown, never with "Record the ending".
// Expected values come from the engine's declarations (`module.sanctionEnding`) and the skins' own sheets through the real
// registry, never from the adapter. Each sweep counts what it checked and fails on zero. Every sport is swept; a sport that
// declares no ending is the adapter's identity case.
//
// apps/web vitest is `environment: "node"`: a sheet cannot be opened by a tap here. The host's use of the adapted sheets and its
// preview gate are pinned in its source below, and were driven in a real browser on a TV scan (task-10-fix2-report.md).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EventEnvelope } from "@seazn/engine/core";
import type { AnySportModule, ModuleEvent } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { DictProvider } from "@/components/i18n/dict-provider";
import type { Dict } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { foldClientFacts } from "../../module-client";
import type { PadTransport } from "../../transport";
import { answerStep, currentStep, initialSheetState, type GuidedSheetState } from "../guided-sheet";
import { PadHostV3, endingPlanOf, endingPromptOf, screenScanSkin } from "../pad-host";
import { endingBodyKey } from "../ending-prompt";
import { resolvePad } from "../registry";
import type { GuidedSheetSpec, SheetCompletion } from "../types";
import { liveView } from "./_views";

const t = (key: string, vars?: Record<string, string | number>): string => (vars ? `${key}(${JSON.stringify(vars)})` : key);
type Side = "home" | "away";
const SIDES: readonly Side[] = ["home", "away"];
const ENTRANT: Record<Side, string> = { home: "H", away: "A" }; // `defaultLineupPair`'s own entrant ids
const NAMES = { home: "Asha Rao", away: "Bo Lindqvist" } as const;
const modules = builtinModules as readonly AnySportModule[];
/** The sports whose engine declares a sanction ending, END or PROMPT levels: the engine's own list, never a typed one. */
const SANCTIONING = modules.filter((m) => m.sanctionEnding !== undefined);
/** Of those, the ones with an END level (a pending ending, the prompt). */
const DECLARING = SANCTIONING.filter((m) => m.sanctionEnding!.endLevels.length > 0);

/** The module's sanction sheet for `side`, through the real registry's skin, adapted for a screen's scan or not. */
function sanctionSheetOf(m: AnySportModule, side: Side, scan: boolean): GuidedSheetSpec {
  const view = liveView(m.key, { entrantNames: NAMES });
  const skin = resolvePad(m.key, t);
  const sheets = (scan ? screenScanSkin(skin, m.sanctionEnding) : skin).sheets!(view);
  const found = Object.values(sheets).filter((s) => s.event === m.sanctionEnding!.eventType);
  const spec = found.find((s) => (s.buildPayload({ level: "x" }) as { by: string }).by === ENTRANT[side]);
  if (spec === undefined) throw new Error(`${m.key}: no sanction sheet for ${side}`);
  return spec;
}

/** Every way through a sheet: each option of every choice step, the side's first player at a person step, a confirm
 *  confirmed. A step kind a sanction sheet does not have is a broken premise, not a path to skip. */
function everyCompletion(spec: GuidedSheetSpec, side: Side): SheetCompletion[] {
  const out: SheetCompletion[] = [];
  const walk = (state: GuidedSheetState, depth: number): void => {
    if (depth > 12) throw new Error("a sanction sheet that never completes");
    const step = currentStep(spec, state);
    if (step === null) throw new Error("a sanction sheet with no step left and no completion");
    let answers: readonly string[];
    if (step.kind === "choice") answers = step.options.map((o) => o.id);
    else if (step.kind === "person") answers = [`${ENTRANT[side]}-p1`];
    else if (step.kind === "confirm") answers = ["confirmed"];
    else throw new Error(`a sanction sheet with a ${step.kind} step`);
    for (const answer of answers) {
      const next = answerStep(spec, state, answer);
      if (next.done) out.push(next.event);
      else walk(next.state, depth + 1);
    }
  };
  walk(initialSheetState(), 0);
  return out;
}
const endsMatch = (m: AnySportModule, c: SheetCompletion) => endingPlanOf(m, c.type, c.payload, c.sideRetires === true) !== null;
const levelsOf = (cs: readonly SheetCompletion[]) => [...new Set(cs.map((c) => (c.payload as { level: string }).level))].sort();

describe("a screen's scan: the sanction sheet never ends the match (task 10 re-review)", () => {
  it("anti-vacuity: badminton, tennis and volleyball declare an ending, each with a sanction sheet per side", () => {
    expect(SANCTIONING.map((m) => m.key)).toEqual(expect.arrayContaining(["badminton", "tennis", "volleyball"]));
    expect(SANCTIONING.some((m) => m.sanctionEnding!.promptLevels.length > 0), "a PROMPT-level sport is in the sweep").toBe(true);
    let sheets = 0;
    for (const m of SANCTIONING) for (const side of SIDES) {
      expect(sanctionSheetOf(m, side, true).steps.length, `${m.key}/${side}`).toBeGreaterThan(0);
      sheets += 1;
    }
    expect(sheets).toBe(SANCTIONING.length * 2);
  });

  it("every way through every sanction sheet: on a scan none ends the match and the non-ending levels all remain; on any other pad some do end it", () => {
    let paths = 0;
    for (const m of SANCTIONING) {
      const decl = m.sanctionEnding!;
      for (const side of SIDES) {
        const ordinary = everyCompletion(sanctionSheetOf(m, side, false), side);
        // The positive pair: the same sheet on an ordinary pad CAN end the match, so the check below can fail.
        expect(ordinary.some((c) => endsMatch(m, c)), `${m.key}/${side}: an ordinary pad's sheet ends the match`).toBe(true);
        const scan = everyCompletion(sanctionSheetOf(m, side, true), side);
        for (const c of scan) {
          expect(c.type, `${m.key}/${side}`).toBe(decl.eventType);
          expect(endsMatch(m, c), `${m.key}/${side}/${JSON.stringify(c.payload)}: no ending from a scan`).toBe(false);
          expect(c.sideRetires, `${m.key}/${side}: the scan's sheet asks nothing that retires a side`).toBeUndefined();
          paths += 1;
        }
        // Customer value: every level that does not END the match is still recorded from a scan (a volleyball expulsion is a
        // sanction like any other; only its "cannot field six" answer is the ending, and that question is not asked).
        expect(levelsOf(scan), `${m.key}/${side}`).toEqual(levelsOf(ordinary).filter((l) => !decl.endLevels.includes(l)));
        for (const level of decl.promptLevels) expect(levelsOf(scan), `${m.key}/${side}: prompt level ${level}`).toContain(level);
      }
    }
    expect(paths, "paths through the scan's sheets").toBeGreaterThan(0);
  });

  it("the scan is asked nothing whose answer is then ignored: no two ways through its sheet write the same thing", () => {
    let sheets = 0;
    for (const m of SANCTIONING) {
      for (const side of SIDES) {
        for (const scan of [false, true]) {
          const written = everyCompletion(sanctionSheetOf(m, side, scan), side).map((c) => JSON.stringify([c.type, c.payload, c.sideRetires ?? null]));
          // On an ordinary pad too (the pair): every answer there matters, volleyball's "no" included (it retires the side).
          expect(new Set(written).size, `${m.key}/${side}/scan=${scan}: ${written.length} ways`).toBe(written.length);
          sheets += 1;
        }
      }
    }
    expect(sheets).toBe(SANCTIONING.length * 4);
  });

  it("a sanction sheet's sideRetires is dropped even where no question gates it (the adapter's contract, not volleyball's shape)", () => {
    let checked = 0;
    for (const m of SANCTIONING) {
      const decl = m.sanctionEnding!;
      const sheet: GuidedSheetSpec = {
        event: decl.eventType,
        steps: [{ id: "level", kind: "choice", title: "pad.sanction.confirm.title", options: [{ id: "warning", label: "x" }] }],
        buildPayload: (answers) => ({ by: "H", level: answers.level }),
        sideRetires: () => true,
      };
      const skin = { ...resolvePad(m.key, t), sheets: () => ({ s: sheet }) };
      const view = liveView(m.key, { entrantNames: NAMES });
      expect(skin.sheets().s.sideRetires, "premise").toBeDefined();
      expect(screenScanSkin(skin, decl).sheets!(view).s!.sideRetires, m.key).toBeUndefined();
      checked += 1;
    }
    expect(checked).toBe(SANCTIONING.length);
  });

  it("the phone's own sheets too: no level that ends the match, and no question whose answer does", () => {
    let endings = 0;
    for (const m of SANCTIONING) {
      const decl = m.sanctionEnding!;
      const view = liveView(m.key, { entrantNames: NAMES });
      const skin = resolvePad(m.key, t);
      const ofPhone = (from: typeof skin) => Object.values(from.phoneBoard?.(view, t)?.sheets?.(undefined) ?? {}).filter((sheet) => sheet.event === decl.eventType);
      /** What ends a match in these sheets: an option that does by itself, or the wide pad's question about the team. */
      const endingsIn = (sheets: readonly GuidedSheetSpec[]) =>
        sheets.flatMap((sheet) => [
          ...sheet.steps.flatMap((step) => (step.kind === "choice" ? step.options.filter(({ id }) => decl.endLevels.includes(id)) : [])),
          ...(sheet.sideRetires === undefined ? [] : [sheet.sideRetires]),
        ]).length;
      const [plain, scanned] = [ofPhone(skin), ofPhone(screenScanSkin(skin, decl))];
      expect(scanned.length, m.key).toBe(plain.length);
      expect(endingsIn(scanned), m.key).toBe(0);
      endings += endingsIn(plain);
    }
    expect(endings, "premise: without a scan the phone has them").toBeGreaterThan(0);
  });

  it("every sport: a sport that declares no ending keeps its own skin; a declaring sport's other sheets are its own; no More sheet records a sanction", () => {
    let identity = 0;
    let others = 0;
    for (const m of modules) {
      const skin = resolvePad(m.key, t);
      const decl = m.sanctionEnding;
      if (decl === undefined) {
        expect(screenScanSkin(skin, decl), m.key).toBe(skin);
        identity += 1;
        continue;
      }
      const view = liveView(m.key, { entrantNames: NAMES });
      // A guard, not a comment: the adapter rewrites `sheets` only, so a sanction sheet reached through `moreSheet` would
      // escape it. None is today; one that appears fails here.
      expect(skin.moreSheet?.(decl.eventType, view) ?? null, `${m.key}: moreSheet`).toBeNull();
      const shape = (s: GuidedSheetSpec) => ({
        event: s.event,
        steps: s.steps.map((step) => ({ id: step.id, kind: step.kind, options: step.kind === "choice" ? step.options.map((o) => o.id) : [] })),
      });
      const before = skin.sheets!(view);
      const after = screenScanSkin(skin, decl).sheets!(view);
      expect(Object.keys(after), m.key).toEqual(Object.keys(before));
      for (const key of Object.keys(before)) {
        if (before[key]!.event === decl.eventType) continue;
        expect(shape(after[key]!), `${m.key}/${key}`).toEqual(shape(before[key]!));
        others += 1;
      }
    }
    expect(identity, "sports with no ending").toBeGreaterThan(0);
    expect(others, "declaring sports' other sheets").toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// The prompt: a pending ending recorded by someone else
// ---------------------------------------------------------------------------

const START = { type: "core.start", payload: {} };
const ledger = (rows: readonly { type: string; payload: unknown }[]): EventEnvelope[] =>
  rows.map((r, i) => makeEnvelope(i + 1, { type: r.type, payload: r.payload } as ModuleEvent));
const pendingLedger = (m: AnySportModule, side: Side) =>
  ledger([START, { type: m.sanctionEnding!.eventType, payload: { by: ENTRANT[side], level: m.sanctionEnding!.endLevels[0]! } }]);

const noTransport: PadTransport = {
  async appendEvent() {
    throw new Error("screen-scan-sanction.test: a server render sends nothing");
  },
  async listEventsSince() {
    return [];
  },
  async getLastSeq() {
    return 0;
  },
  async fetchState() {
    return { status: "in_play", last_seq: 0, state: null, summary: null, outcome: null };
  },
};
function enT(key: string, vars?: Record<string, string | number>): string {
  const raw = (en as Record<string, string>)[key] ?? key;
  return vars ? raw.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`)) : raw;
}
function renderHost(m: AnySportModule, events: readonly EventEnvelope[], screenScan: boolean | undefined): string {
  return renderToStaticMarkup(
    createElement(
      DictProvider,
      { dict: en as unknown as Dict, locale: "en" } as ComponentProps<typeof DictProvider>,
      createElement(PadHostV3, {
        module: m,
        cfg: m.configSchema.parse({}),
        stageKind: "league",
        canOrganise: false,
        ...(screenScan === undefined ? {} : { screenScan }),
        entrantNames: NAMES,
        sideWords: {},
        fixtureId: "fx-screen-scan",
        lineups: defaultLineupPair(m.positions),
        identity: { recordedBy: null, deviceLinkId: "dl-1" },
        transport: noTransport,
        entitlements: {},
        initialEvents: events,
        queueDbName: "screen-scan-ssr",
        skin: resolvePad(m.key, enT),
        auth: { kind: "device_link", token: "dl_test" },
      }),
    ),
  );
}

describe("a screen's scan: a pending ending is shown, never with 'Record the ending' (task 10 re-review)", () => {
  it("endingPromptOf: the scorer whose last live event is the sanction may record it, unless the pad is a screen's scan", () => {
    let checked = 0;
    for (const m of DECLARING) {
      const lineups = defaultLineupPair(m.positions);
      const cfg = m.configSchema.parse({});
      for (const side of SIDES) {
        const events = pendingLedger(m, side);
        const input = {
          module: m,
          rows: events.map((e) => ({ id: e.id, seq: e.seq, type: e.type, payload: e.payload, voids: null })),
          facts: foldClientFacts(m, cfg, lineups, events),
          canOrganise: false,
          ownEventIds: new Set([events.at(-1)!.id]),
          deviceLinkId: "dl-1",
          lineups,
        };
        expect(endingPromptOf(input)?.canRecord, `${m.key}/${side}: an ordinary link (the pair)`).toBe(true);
        expect(endingPromptOf({ ...input, screenScan: false })?.canRecord, `${m.key}/${side}`).toBe(true);
        const scan = endingPromptOf({ ...input, screenScan: true });
        expect(scan, `${m.key}/${side}: the prompt still opens`).not.toBeNull();
        expect(scan!.canRecord, `${m.key}/${side}: a scan`).toBe(false);
        checked += 1;
      }
    }
    expect(checked).toBe(DECLARING.length * 2);
  });

  it("the real host: a scan's pad opens on the prompt with no 'Record the ending'; the ordinary link's offers it", () => {
    let hosts = 0;
    for (const m of DECLARING) {
      for (const side of SIDES) {
        const events = pendingLedger(m, side);
        const ordinary = renderHost(m, events, undefined);
        expect(ordinary, `${m.key}/${side}: premise, the prompt`).toContain('data-testid="pad-ending-pending"');
        expect(ordinary, `${m.key}/${side}: the pair`).toContain('data-testid="pad-ending-record"');
        const scan = renderHost(m, events, true);
        expect(scan, `${m.key}/${side}`).toContain('data-testid="pad-ending-pending"');
        expect(scan, `${m.key}/${side}`).not.toContain('data-testid="pad-ending-record"');
        // Its words name whoever set the match up, never an organiser (security check, copy); the ordinary pad's are unchanged.
        expect(scan, `${m.key}/${side}`).toContain(enT("pad.ending.body.screen.neither"));
        expect(scan, `${m.key}/${side}`).not.toMatch(/organi[sz]er/i);
        hosts += 1;
      }
    }
    expect(hosts).toBe(DECLARING.length * 2);
  });
});

// Task 10 security check (copy): a scanner who meets a pending ending someone else recorded is told to ask whoever set the match
// up, in the words of the scan's other lines (`device.tvScan.*`), never "Ask the organiser". The ordinary pad's words are unchanged.
describe("a screen's scan: the pending ending's words name whoever set the match up (security check, copy)", () => {
  const DICTS: Record<string, Record<string, string>> = { en, es, fr, nl };
  /** The word for an organiser in each locale: the ordinary lines carry it (the pair), the scan's never do. */
  const ORGANISER: Record<string, RegExp> = { en: /organi[sz]er/i, es: /organizador/i, fr: /organisat/i, nl: /organisator/i };

  it("endingBodyKey: a scan reads its own two lines (it never records the ending); every other pad reads the four it did", () => {
    let checked = 0;
    for (const canVoid of [false, true]) {
      for (const canRecord of [false, true]) {
        expect(endingBodyKey(canRecord, canVoid), `ordinary ${canRecord}/${canVoid}`).toBe(
          canRecord ? (canVoid ? "pad.ending.body.both" : "pad.ending.body.recordOnly") : canVoid ? "pad.ending.body.voidOnly" : "pad.ending.body.neither",
        );
        expect(endingBodyKey(canRecord, canVoid, false), `screenScan=false ${canRecord}/${canVoid}`).toBe(endingBodyKey(canRecord, canVoid));
        checked += 1;
      }
      expect(endingBodyKey(false, canVoid, true), `scan canVoid=${canVoid}`).toBe(canVoid ? "pad.ending.body.screen.voidOnly" : "pad.ending.body.screen.neither");
    }
    expect(checked).toBe(4);
  });

  it.each(["en", "es", "fr", "nl"])("%s: the scan's two lines exist and name no organiser; the ordinary two do (the pair)", (locale) => {
    const d = DICTS[locale]!;
    let checked = 0;
    for (const [scan, ordinary] of [
      ["pad.ending.body.screen.neither", "pad.ending.body.neither"],
      ["pad.ending.body.screen.voidOnly", "pad.ending.body.voidOnly"],
    ] as const) {
      expect(d[scan], `${locale} ${scan}`).toBeTruthy();
      expect(d[scan], `${locale} ${scan}`).not.toMatch(ORGANISER[locale]!);
      expect(d[ordinary], `${locale} ${ordinary}`).toMatch(ORGANISER[locale]!);
      checked += 1;
    }
    expect(checked).toBe(2);
    if (locale === "en") {
      expect(d["pad.ending.body.screen.neither"]).toBe("Only whoever set up this match can record the ending or void the sanction. Ask them.");
    }
  });
});

describe("the host reads the scan's sheets and asks no withdrawal preview for a scan (the seam, read in the source)", () => {
  const src = readFileSync(resolve(import.meta.dirname, "../pad-host.tsx"), "utf8");
  it("the opened sheet comes from the adapted skin; the scan's adapter wraps whichever skin the pad draws; the preview is never asked", () => {
    expect(src).toContain("const sheets = padSkin.sheets?.(view);");
    expect(src).not.toContain("const sheets = props.skin.sheets?.(view);");
    expect(src).toMatch(/props\.screenScan === true \? screenScanSkin\(capped, props\.module\.sanctionEnding\) : capped/);
    expect(src).toMatch(/const previewsDq =\s+props\.screenScan !== true &&/);
    expect(src).toContain("screenScan: props.screenScan === true,");
  });
});
