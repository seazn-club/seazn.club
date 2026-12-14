// The kit's client islands, judged from their SOURCE (apps/web vitest is `environment: "node"`: no DOM, so what a click does is the e2e
// spec's: e2e/mobile/public-pages.spec.ts). What a source scan CAN hold, and what matters most here: the affiliate's pasted link lives in
// the browser and nowhere else. Nothing in this folder may send anything anywhere.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const DIR = path.resolve(__dirname, "..");
const sources = readdirSync(DIR)
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => ({ file: f, text: readFileSync(path.join(DIR, f), "utf8") }));
/** The code of a file with comments and string literals blanked, so a word in a comment or a copy string is not mistaken for a call. */
const code = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
const ISLANDS = ["kit-context", "link-box", "audience-picker", "posts-section", "share-cards", "earnings-calculator", "clip-player"];

describe("the kit's client islands never send the link (or anything) anywhere", () => {
  it("scans every source file in the folder (anti-vacuity)", () => {
    expect(sources.length).toBeGreaterThanOrEqual(9);
    for (const island of ISLANDS) expect(sources.some((s) => s.file === `${island}.tsx`), island).toBe(true);
  });

  const FORBIDDEN: [string, RegExp][] = [
    ["fetch()", /\bfetch\s*\(/],
    ["XMLHttpRequest", /\bXMLHttpRequest\b/],
    ["sendBeacon", /\bsendBeacon\b/],
    ["WebSocket", /\bWebSocket\b/],
    ["EventSource", /\bEventSource\b/],
    ["an Image() ping", /\bnew\s+Image\s*\(/],
    ["a server action", /["']use server["']/],
    ["next/server", /from\s+["']next\/server["']/],
    ["a form action", /\baction\s*=/],
    ["a form method", /\bmethod\s*=/],
    ["document.cookie", /\bdocument\.cookie\b/],
    ["sessionStorage", /\bsessionStorage\b/],
  ];
  it.each(FORBIDDEN)("no %s in any island or helper", (_name, pattern) => {
    for (const s of sources) {
      expect(code(s.text), `${s.file}`).not.toMatch(pattern);
    }
  });

  it("the link is written to localStorage in ONE place, under one key, and only after it has been checked", () => {
    const ctx = sources.find((s) => s.file === "kit-context.tsx")!.text;
    expect(ctx.match(/localStorage\.setItem\(/g)).toHaveLength(1);
    // the save path validates before it stores
    const save = ctx.slice(ctx.indexOf("const saveLink"));
    expect(save.indexOf("normaliseLink(")).toBeGreaterThan(-1);
    expect(save.indexOf("normaliseLink(")).toBeLessThan(save.indexOf("store.set("));
    // ...and a refused link returns before anything is stored
    const refusal = save.indexOf("if (!result.ok) return null");
    expect(refusal, "a refused link returns null").toBeGreaterThan(-1);
    expect(refusal).toBeLessThan(save.indexOf("store.set("));
    for (const s of sources.filter((x) => x.file !== "kit-context.tsx")) {
      expect(code(s.text), s.file).not.toMatch(/localStorage/);
    }
  });

  it("the link form has no action: it is handled in the browser and the browser's own submit is cancelled", () => {
    const box = sources.find((s) => s.file === "link-box.tsx")!.text;
    expect(box).toMatch(/<form\b/);
    expect(box).toMatch(/e\.preventDefault\(\)/);
  });

  it("a saved link becomes an href only after normaliseLink has refused every non-web scheme", () => {
    const box = sources.find((s) => s.file === "link-box.tsx")!.text;
    // the only place the link is an href: the 'Test your link' anchor, fed from the context's checked value
    expect(box.match(/href=\{link\}/g)).toHaveLength(1);
    expect(box).toMatch(/rel="noopener noreferrer"/);
  });
});

describe("what is an island and what is not", () => {
  it("every island opens with \"use client\"; the static helpers do not (so the server page can call them)", () => {
    for (const island of ISLANDS) {
      expect(sources.find((s) => s.file === `${island}.tsx`)!.text.trimStart().startsWith('"use client"'), island).toBe(true);
    }
    for (const helper of ["kit-static.tsx", "kit-icons.tsx"]) {
      // a directive is the first statement; the leading comment block may MENTION it ("this file has no use client")
      const body = sources.find((s) => s.file === helper)!.text.replace(/^(\s*\/\/.*\n)+/, "").trimStart();
      expect(body.startsWith('"use client"') || body.startsWith("'use client'"), helper).toBe(false);
    }
  });
});
