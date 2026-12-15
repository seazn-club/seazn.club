// /pricing's "Add a pass" must agree with Plan & Billing about WHICH competitions a pass could be bought for (final review m3): the pass section
// draws only with one, so a hand-off that disagrees lands a Pro owner on a page with no pass on it, or sends one with a candidate to "create a
// competition". The page's query and `hasPassCandidate` are two spellings of one predicate; this pins that they cannot drift apart. The rendered
// behaviour is pinned in app/[lang]/(marketing)/pricing/__tests__/pricing-pass-viewer.test.tsx. Sport: not applicable (billing has none).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dirname, "..", "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8").replace(/\s+/g, " ");

/** The clauses that make a competition a candidate, as both queries spell them (whitespace collapsed). */
const CLAUSES = [
  "c.org_id = ${orgId}",
  "c.status in ('draft','published','live')",
  "not exists ( select 1 from competition_passes cp where cp.competition_id = c.id)",
];

describe("a pass candidate is one predicate in two queries", () => {
  it("Plan & Billing's list and /pricing's hand-off carry the same three clauses", () => {
    const files = ["app/o/[orgSlug]/settings/billing/page.tsx", "lib/pass-offerable.ts"];
    let checked = 0;
    for (const file of files) {
      const src = read(file);
      for (const clause of CLAUSES) {
        expect(src.includes(clause), `${file} carries: ${clause}`).toBe(true);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every clause of every query was looked for").toBe(files.length * CLAUSES.length);
  });
});
