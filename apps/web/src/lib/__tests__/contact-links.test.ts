// Every "Contact us" in the product goes to the contact page with its topic chosen (owner
// 2026-11-22). Two sweeps, each reporting what it read:
//  1. the retired address is gone from the web app's source, the help tree and the repo's scripts (the inbox is support@,
//     never hello@; the address is built at runtime here so this file is not its own match);
//  2. the five places that used to open a mail client now link to /contact with the right topic and carry no `mailto:`
//     at all. The contact page's own "Prefer email?" line is the one mailto that stays (contact-form.test.tsx pins it).
// A third sweep: no source file spells `mailto:support@seazn.club` literally. The two that stay are built from a constant: the
// contact page's "Prefer email?" (CONTACT_EMAIL) and the stream panel's in-context support@ fallback (siteSupportEmail), kept by the brief.
// The upgrade gate's per-key topic is behaviour-tested in upgrade-gate.test.tsx; this sweep only pins that no mailto is left.
// Sport: not applicable.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = resolve(import.meta.dirname, "../../..");
const REPO = resolve(WEB, "../..");
const RETIRED = ["hello", "seazn.club"].join("@");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

describe("the retired contact address", () => {
  it("appears in no file under apps/web/src, apps/web/content or scripts", () => {
    const roots = [join(WEB, "src"), join(WEB, "content"), join(REPO, "scripts")];
    let checked = 0;
    const hits: string[] = [];
    for (const root of roots) {
      let inRoot = 0;
      for (const file of walk(root)) {
        if (readFileSync(file, "latin1").includes(RETIRED)) hits.push(relative(REPO, file));
        inRoot++;
      }
      expect(inRoot, `anti-vacuity: ${relative(REPO, root)} has files`).toBeGreaterThan(0);
      checked += inRoot;
    }
    expect(checked, "anti-vacuity: files read").toBeGreaterThan(1000);
    expect(hits).toEqual([]);
  });
});

describe("the one mailto left", () => {
  it("no source file under apps/web/src or apps/web/content links mailto:support@ (the contact page builds its one from CONTACT_EMAIL)", () => {
    const needle = `mailto:${["support", "seazn.club"].join("@")}`;
    let checked = 0;
    const hits: string[] = [];
    for (const root of [join(WEB, "src"), join(WEB, "content")]) {
      for (const file of walk(root)) {
        if (/__tests__|\.test\.tsx?$/.test(file)) continue;
        if (readFileSync(file, "latin1").includes(needle)) hits.push(relative(REPO, file));
        checked++;
      }
    }
    expect(checked, "anti-vacuity: source files read").toBeGreaterThan(1000);
    expect(hits).toEqual([]);
  });
});

describe("the re-pointed contact links", () => {
  const SITES: { file: string; link: string }[] = [
    { file: "src/app/[lang]/(marketing)/pricing/page.tsx", link: 'contactHref("other")' },
    { file: "src/app/help/page.tsx", link: 'contactHref("help")' },
    { file: "src/components/help-menu.tsx", link: 'contactHref("help")' },
    { file: "content/help/billing/groups.md", link: "](/contact?topic=more-orgs)" },
    { file: "src/components/upgrade-gate.tsx", link: 'contactHref(feature === "orgs.max_owned" ? "more-orgs" : "other")' },
  ];

  it("each links to the contact page with its topic and carries no mailto: (five sites)", () => {
    let checked = 0;
    for (const { file, link } of SITES) {
      const src = readFileSync(join(WEB, file), "utf8");
      expect(src, file).toContain(link);
      expect(src, file).not.toContain("mailto:");
      checked++;
    }
    expect(checked).toBe(5);
  });
});
