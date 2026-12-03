// Loader parity guard for `_wire.ts` (G3u review I-1): `wireOf` re-implements the loader's pure assembly with no database, and a
// hand-copied assembly drifts the day the loader gains a field (`serve` was dropped exactly that way: volleyball, badminton and table
// tennis all read a serve, yet the wire the tests drove never carried one, so no row could fail on it).
//
// This reads BOTH sources with the TypeScript parser and compares what each hands `projectOverlayLiveData`, plus what the loader adds
// after it. It compares KEYS only, never values: a `serve: null` mutant (the key passed, the value dropped) survives here, and the
// serve VALUE is pinned in `components/overlay/__tests__/group12-undo-state.test.tsx` (its `serve` row, against the engine's own
// serve context). A key the loader passes that `wireOf` omits fails here unless it is named in `LEFT_OUT` with its reason; and an entry of
// `LEFT_OUT` the loader no longer passes (or `wireOf` now passes) fails too, so the allow-list cannot go stale.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const source = (file: string): ts.SourceFile => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);

/** The wire keys the loader assembles and `wireOf` cannot (each needs the database), with the reason. */
export const LEFT_OUT: Readonly<Record<string, string>> = {
  cricketLive: "the cricket bundle: a scorecard fold plus the line-up (DB) - cricket's own task proves it",
  cricketToss: "the cricket bundle (DB)",
  lastClosedOver: "the cricket bundle (DB)",
  highlights: "the cricket bundle (DB)",
  cricketInningsBreak: "the cricket bundle (DB)",
  sponsorPlan: "the sponsor plan: `sponsor_assignments` rows planned per poll (DB) - the G3u DB half (undo-sponsor-assignments) proves it",
  fellBack: "the loader's fallback marks (a catch in a DB-touching read) - tests set it through `fellBackSnapshot`",
};

function keysOf(node: ts.Node): string[] {
  if (!ts.isObjectLiteralExpression(node)) return [];
  const out: string[] = [];
  for (const p of node.properties) {
    if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) out.push(p.name.getText());
    else if (ts.isSpreadAssignment(p)) out.push(...spreadKeys(p.expression));
  }
  return out;
}
/** `...(cond ? { a } : {})` contributes `a`; `...x` (an opaque value) contributes nothing it can name. */
function spreadKeys(e: ts.Expression): string[] {
  if (ts.isParenthesizedExpression(e)) return spreadKeys(e.expression);
  if (ts.isConditionalExpression(e)) return [...keysOf(e.whenTrue), ...keysOf(e.whenFalse), ...spreadKeys(e.whenTrue), ...spreadKeys(e.whenFalse)];
  return keysOf(e);
}
function callsOf(sf: ts.SourceFile, name: string, within?: string): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const visit = (n: ts.Node, inside: boolean): void => {
    const nowInside = inside || (within !== undefined && ts.isFunctionDeclaration(n) && n.name?.text === within);
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name && (within === undefined || nowInside)) out.push(n);
    ts.forEachChild(n, (c) => visit(c, nowInside));
  };
  visit(sf, false);
  return out;
}
/** The arguments the call with the MOST keys hands `projectOverlayLiveData` (the full assembly, not an early return). */
function projectKeys(sf: ts.SourceFile, within?: string): Set<string> {
  const calls = callsOf(sf, "projectOverlayLiveData", within);
  const all = calls.map((c) => keysOf(c.arguments[0]!));
  expect(all.length, `${sf.fileName}: a projectOverlayLiveData call was found`).toBeGreaterThan(0);
  return new Set(all.sort((a, b) => b.length - a.length)[0]);
}
/** What `loadOverlayLiveData` adds AFTER the projection: the keys of its final `return { ...live, ... }`. */
function afterKeys(sf: ts.SourceFile): Set<string> {
  let found: string[] | null = null;
  const visit = (n: ts.Node, inLoad: boolean): void => {
    const here = inLoad || (ts.isFunctionDeclaration(n) && n.name?.text === "loadOverlayLiveData");
    if (here && ts.isReturnStatement(n) && n.expression && ts.isObjectLiteralExpression(n.expression)) {
      const ks = keysOf(n.expression);
      const spreadsLive = n.expression.properties.some((p) => ts.isSpreadAssignment(p) && p.expression.getText() === "live");
      if (spreadsLive) found = ks;
    }
    ts.forEachChild(n, (c) => visit(c, here));
  };
  visit(sf, false);
  expect(found, "the loader's final `return { ...live, ... }` was found").not.toBeNull();
  return new Set(found!);
}

describe("wireOf matches the loader's assembly (G3u review I-1)", () => {
  const load = source(join(HERE, "..", "load.ts"));
  const wire = source(join(HERE, "_wire.ts"));
  const loaderKeys = new Set([...projectKeys(load, "loadOverlayLiveData"), ...afterKeys(load)]);
  const wireKeys = projectKeys(wire, "wireOf");

  it("anti-vacuity: both sides were read and the keys that matter are among them", () => {
    expect(loaderKeys.size, "the loader's keys").toBeGreaterThan(8);
    for (const k of ["row", "folded", "sportKey", "recent", "serve", "group1", "scoringStarted", "sponsorPlan"]) expect(loaderKeys.has(k), `loader passes ${k}`).toBe(true);
    for (const k of ["row", "folded", "sportKey", "recent", "serve", "group1", "scoringStarted"]) expect(wireKeys.has(k), `wireOf passes ${k}`).toBe(true);
  });

  it("every key the loader assembles is passed by wireOf, or named in LEFT_OUT with its reason", () => {
    const missing = [...loaderKeys].filter((k) => !wireKeys.has(k) && !Object.hasOwn(LEFT_OUT, k));
    expect(missing, "a loader key wireOf drops silently (add it to wireOf, or name it in LEFT_OUT)").toEqual([]);
  });

  it("LEFT_OUT lists only what the loader still passes and wireOf really leaves out", () => {
    for (const [k, why] of Object.entries(LEFT_OUT)) {
      expect(why.length, `${k}: a reason`).toBeGreaterThan(10);
      expect(loaderKeys.has(k), `${k} is still a loader key`).toBe(true);
      expect(wireKeys.has(k), `${k} is not passed by wireOf (else it is not left out)`).toBe(false);
    }
  });
});
