#!/usr/bin/env node
// The three guards behind e2e.yml's `specs` dispatch input (the e2e-specs job). Each is a step there; each fails
// the run loudly rather than letting a typo read as a green run of nothing (AGENTS.md: anti-vacuity).
//
//   files                     SPECS (env) names real files: `e2e/...spec.ts`, relative to apps/web, one per word.
//   list   <list.json>        `playwright test --list --reporter=json` selects a test from EVERY named file, and
//                             from no file that was not named (a positional arg is a regex, so a loose name over-selects).
//   report <results.json>     the run's JSON report has a test that RAN (not skipped) from every named file.
//
// The auth `setup` project's tests are a dependency of every project and never count either way.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..", "apps", "web");
// Characters a path needs; nothing a shell, a regex or a flag (`-g`, `--grep`) could ride on. `.spec.ts` only: it is what
// every project's testMatch selects.
const SHAPE = /^e2e\/[A-Za-z0-9_./-]+\.spec\.ts$/;

/** The words of the input, or throws a message naming the first thing wrong with them. */
export function namedFiles(raw, webDir = WEB) {
  const words = (raw ?? "").split(/\s+/).filter(Boolean);
  if (words.length === 0) throw new Error("`specs` names no file");
  for (const w of words) {
    if (!SHAPE.test(w) || w.includes("..") || w.includes("//")) {
      throw new Error(`"${w}" is not a spec path: write it relative to apps/web, e.g. e2e/overlay-gallery.spec.ts (no flags, no globs)`);
    }
    if (!existsSync(resolve(webDir, w))) throw new Error(`"${w}" does not exist under apps/web at this checkout`);
  }
  return [...new Set(words)];
}

/** Playwright reports a file relative to its testDir (`e2e/`). */
const inReport = (named) => named.replace(/^e2e\//, "");

/** Every test of the report, as {file, status, project}. `suites` nest; a test carries its project and, once run, its status. */
export function testsOf(report) {
  const out = [];
  const walk = (s) => {
    for (const spec of s.specs ?? []) {
      for (const t of spec.tests ?? []) out.push({ file: spec.file, status: t.status, project: t.projectName });
    }
    for (const c of s.suites ?? []) walk(c);
  };
  for (const s of report.suites ?? []) walk(s);
  return out.filter((t) => t.project !== "setup");
}

/**
 * Judge a report against the named files. `ran` demands a non-skipped test per file (the run), otherwise a test per
 * file is enough (the list, where every status reads "skipped"). Returns {problems, rows}; no problems is the pass.
 */
export function judge(named, report, { ran }) {
  const tests = testsOf(report);
  const problems = [];
  if (tests.length === 0) problems.push("the report holds no test at all (setup tests excluded): nothing was selected");
  const want = new Map(named.map((n) => [inReport(n), n]));
  for (const t of tests) {
    if (!want.has(t.file)) problems.push(`Playwright selected "${t.file}", which was not named: a name is a regex, so make it exact`);
  }
  const rows = [...want].map(([file, n]) => {
    const mine = tests.filter((t) => t.file === file);
    const count = (...s) => mine.filter((t) => s.includes(t.status)).length;
    const row = { file: n, tests: mine.length, passed: count("expected"), failed: count("unexpected"), flaky: count("flaky"), skipped: count("skipped") };
    if (mine.length === 0) problems.push(`${n}: no test selected from it (is it in the chosen project? e2e/mobile/ belongs to the width projects only)`);
    else if (ran && mine.length === row.skipped) problems.push(`${n}: all ${mine.length} test(s) skipped, none ran`);
    return row;
  });
  return { problems: [...new Set(problems)], rows };
}

function summary(rows) {
  const head = "| file | tests | passed | failed | flaky | skipped |\n| --- | --- | --- | --- | --- | --- |";
  return [head, ...rows.map((r) => `| ${r.file} | ${r.tests} | ${r.passed} | ${r.failed} | ${r.flaky} | ${r.skipped} |`)].join("\n");
}

function main(argv) {
  const [mode, path] = argv;
  try {
    const named = namedFiles(process.env.SPECS);
    if (mode === "files") {
      console.log(`specs: ${named.length} file(s) named, all exist:\n  ${named.join("\n  ")}`);
      return 0;
    }
    if ((mode !== "list" && mode !== "report") || !path) throw new Error("usage: e2e-specs-check.mjs files | list <list.json> | report <results.json>");
    // Playwright prints nothing (and exits 1: "No tests found") when the project selects none of the files: an empty report.
    const text = existsSync(path) ? readFileSync(path, "utf8").trim() : "";
    const { problems, rows } = judge(named, text === "" ? {} : JSON.parse(text), { ran: mode === "report" });
    const table = summary(rows);
    console.log(table);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### specs ${mode}\n\n${table}\n\n`);
    for (const p of problems) console.log(`::error::specs ${mode}: ${p}`);
    return problems.length === 0 ? 0 : 1;
  } catch (e) {
    console.log(`::error::specs: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
