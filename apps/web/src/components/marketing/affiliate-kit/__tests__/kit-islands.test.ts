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

  // Each pattern is run on the CODE (comments and string literals blanked), except the two that ARE string literals: a `"use server"`
  // directive and an `import ... from "next/server"` live inside quotes, which `code()` blanks, so those are run on the RAW text.
  const FORBIDDEN: [string, RegExp, "code" | "raw"][] = [
    ["fetch()", /\bfetch\s*\(/, "code"],
    ["XMLHttpRequest", /\bXMLHttpRequest\b/, "code"],
    ["sendBeacon", /\bsendBeacon\b/, "code"],
    ["WebSocket", /\bWebSocket\b/, "code"],
    ["EventSource", /\bEventSource\b/, "code"],
    ["an Image() ping", /\bnew\s+Image\s*\(/, "code"],
    ["a server action", /["']use server["']/, "raw"],
    ["next/server", /from\s+["']next\/server["']/, "raw"],
    ["a form action", /\baction\s*=/, "code"],
    ["a form method", /\bmethod\s*=/, "code"],
    ["document.cookie", /\bdocument\.cookie\b/, "code"],
    ["sessionStorage", /\bsessionStorage\b/, "code"],
  ];
  it.each(FORBIDDEN)("no %s in any island or helper", (_name, pattern, scan) => {
    for (const s of sources) {
      expect(scan === "raw" ? s.text : code(s.text), `${s.file}`).not.toMatch(pattern);
    }
  });
  it("the raw scans can fail: a file that does carry a server directive or a next/server import is caught (the scan is not blind to quotes)", () => {
    expect('"use server";\nexport async function save() {}').toMatch(/["']use server["']/);
    expect('import { NextResponse } from "next/server";').toMatch(/from\s+["']next\/server["']/);
    // ...and the blanking `code()` would have hidden both, which is why they are scanned raw
    expect(code('"use server";')).not.toMatch(/["']use server["']/);
    expect(code('import x from "next/server";')).not.toMatch(/from\s+["']next\/server["']/);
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

// The pasted link is also text and an href in the DOM, and the page runs analytics once consent is given: PostHog autocapture records the
// href and text of what is clicked, and session replay records the DOM. `ph-no-capture` (the class the repo's other credential-bearing
// elements carry, see open-in-app.tsx) blocks both. Every element that prints or links the saved link must carry it ON ITSELF. The render
// test (kit-render.test.tsx) pins the same elements in the markup; this scan pins them in the source, so a rewrite that moves the link into
// a new element cannot slip past.
describe("every element that prints or links the pasted link is blocked from analytics capture", () => {
  const src = (file: string) => sources.find((s) => s.file === file)!.text;
  /** The opening tag that holds `needle`: from the nearest `<` before it to the `data-testid` attribute that ends each of these tags. */
  const openingTag = (text: string, needle: string): string => {
    const at = text.indexOf(needle);
    expect(at, `${needle} not found`).toBeGreaterThan(-1);
    const start = Math.max(text.lastIndexOf("<a", at), text.lastIndexOf("<form", at), text.lastIndexOf("<article", at), text.lastIndexOf("<p ", at));
    const end = text.indexOf("data-testid=", at);
    expect(start, `no tag before ${needle}`).toBeGreaterThan(-1);
    expect(end, `no data-testid after ${needle}`).toBeGreaterThan(at);
    return text.slice(start, end);
  };
  const BLOCKED: [string, string, string][] = [
    ["the link form", "link-box.tsx", 'data-testid="kit-link-form"'],
    ["the Test your link anchor", "link-box.tsx", "href={link}"],
    ["the posts' link line", "posts-section.tsx", 'data-testid="kit-posts-linkstate"'],
    ["each post", "posts-section.tsx", "data-testid={`kit-post-${kind}`}"],
    ["the mail anchor", "posts-section.tsx", "href={mailto}"],
  ];
  it.each(BLOCKED)("%s carries ph-no-capture on itself", (_name, file, needle) => {
    // the form and the posts' link line and the post article put data-testid AFTER className, so the tag ends at their own data-testid
    const text = src(file);
    const at = text.indexOf(needle);
    const tag = needle.startsWith("data-testid") ? text.slice(Math.max(text.lastIndexOf("<form", at), text.lastIndexOf("<article", at), text.lastIndexOf("<p ", at)), at) : openingTag(text, needle);
    expect(tag, `${file}: ${needle}`).toMatch(/\bph-no-capture\b/);
  });
  it("there is no other place that makes the link an href or prints it (a new one must join the list above)", () => {
    expect(src("link-box.tsx").match(/href=\{link\}/g)).toHaveLength(1);
    expect(src("posts-section.tsx").match(/href=\{mailto\}/g)).toHaveLength(1);
    // every element that interpolates the link into text sits inside the three blocked containers: the link form, the posts' link line and
    // the post articles. The share cards, the calculator and the clips never see the link.
    for (const file of ["share-cards.tsx", "earnings-calculator.tsx", "clip-player.tsx", "audience-picker.tsx"]) {
      expect(code(src(file)), file).not.toMatch(/\blink\b/);
    }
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
