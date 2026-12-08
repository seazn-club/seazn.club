// W7a app PR B Task 2 (engine 12.0.0; RB7-T5): ONE engine copy in the workspace.
//
// Every engine guard the app leans on is an `instanceof EngineError` (http.ts's envelope, the Time translation, the americano draw's
// refusals). Two installed copies - one manifest left on ^11 while the rest move to ^12 - would give the scheduler's copy its own
// EngineError class, and an engine refusal thrown through it would fall past every guard to a 500. So: every workspace manifest that
// names the engine admits the ONE version installed, every package's link resolves to the same directory, and an EngineError built by
// the copy @seazn/scheduler resolves IS apps/web's EngineError. The manifests are read from the workspace globs, never listed here.
import { readdirSync, readFileSync, realpathSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { EngineError } from "@seazn/engine/core";

const ROOT = resolve(__dirname, "../../../../..");
const ENGINE_DEP = "@seazn/engine";

/** The workspace's package directories: the root and each `apps/*`, `packages/*`, `tools/*` entry with a package.json. */
function workspaceDirs(): string[] {
  const yaml = readFileSync(join(ROOT, "pnpm-workspace.yaml"), "utf8");
  const globs = [...yaml.matchAll(/^\s*-\s*"([^"]+)\/\*"\s*$/gm)].map((m) => m[1]!);
  expect(globs.length, "premise: the workspace names its package globs").toBeGreaterThan(0);
  const dirs = [ROOT];
  for (const g of globs) {
    for (const name of readdirSync(join(ROOT, g))) {
      const dir = join(ROOT, g, name);
      if (existsSync(join(dir, "package.json"))) dirs.push(dir);
    }
  }
  return dirs;
}

const engineSpecOf = (dir: string): string | undefined => {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
  return pkg.dependencies?.[ENGINE_DEP] ?? pkg.devDependencies?.[ENGINE_DEP] ?? pkg.peerDependencies?.[ENGINE_DEP];
};

/** `npm:@seazn-club/seazn-engine@^X.Y.Z` admits `version` (a caret range: the same major, at or above X.Y.Z). */
function caretAdmits(spec: string, version: string): boolean {
  const m = /@\^(\d+)\.(\d+)\.(\d+)$/.exec(spec);
  if (m === null) return false;
  const [maj, min, pat] = m.slice(1).map(Number) as [number, number, number];
  const [vMaj, vMin, vPat] = version.split(".").map(Number) as [number, number, number];
  if (vMaj !== maj) return false;
  return vMin > min || (vMin === min && vPat >= pat);
}

describe("RB7-T5 one engine copy", () => {
  it("RB7-T5 one engine copy: an EngineError thrown through @seazn/scheduler is instanceof apps/web's EngineError", async () => {
    const webEngine = realpathSync(join(ROOT, "apps/web/node_modules", ENGINE_DEP));
    const installed = (JSON.parse(readFileSync(join(webEngine, "package.json"), "utf8")) as { version: string }).version;
    expect(installed.split(".")[0], "premise: the bump installed engine 12").toBe("12");

    // Every manifest that names the engine admits the installed version, and links to the one copy.
    const pinned = workspaceDirs().filter((d) => engineSpecOf(d) !== undefined);
    for (const dir of pinned) {
      const spec = engineSpecOf(dir)!;
      expect(caretAdmits(spec, installed), `${dir}: ${spec} does not admit the installed ${installed}`).toBe(true);
      const link = join(dir, "node_modules", ENGINE_DEP);
      expect(existsSync(link), `${dir}: no engine link`).toBe(true);
      expect(realpathSync(link), `${dir}: a second engine copy`).toBe(webEngine);
    }
    // The six manifests Task 0 counted (root, apps/web, packages/reference, packages/scheduler, tools/bench, tools/matrix).
    expect(pinned.length, "anti-vacuity: manifests checked").toBe(6);

    // The class itself: built by the copy @seazn/scheduler resolves, caught by apps/web's guard.
    const schedulerEngine = realpathSync(join(ROOT, "packages/scheduler/node_modules", ENGINE_DEP));
    const core = (await import(/* @vite-ignore */ pathToFileURL(join(schedulerEngine, "dist/core/index.js")).href)) as typeof import("@seazn/engine/core");
    const thrown = new core.EngineError("CONFIG_INVALID", "probe", { reason: "probe" });
    expect(thrown instanceof EngineError, "the scheduler's EngineError is apps/web's").toBe(true);
    expect(EngineError.is(thrown, "CONFIG_INVALID")).toBe(true);
  });
});
