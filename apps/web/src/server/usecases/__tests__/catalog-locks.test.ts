// #319: the create-competition page says, on each template card, what the create would refuse for this plan. `catalogLocksForOrg` is the one
// question the page asks; this drives it with the two entitlement answers a Community-shaped plan gives (`formats.double_elim` on since V393,
// `formats.advanced` off) and holds the answer to the catalogue's own JSON files: which templates carry an americano or ladder stage is read
// off disk, never off the code under test. The entitlements read is doubled (its own suite owns the resolver), but it records the competition
// id each question carried: an Event Pass is competition-scoped, so a call that drops it is the bug class pass-scoping-guard.test.ts sweeps.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  features: {} as Record<string, boolean>,
  asked: [] as { key: string; competitionId: string | undefined }[],
}));
vi.mock("@/lib/entitlements", () => ({
  hasFeature: async (_orgId: string, key: string, competitionId?: string) => {
    h.asked.push({ key, competitionId });
    return h.features[key] ?? false;
  },
}));

import { TEMPLATE_CATALOG } from "@/server/templates/catalog";
import { catalogLocksForOrg } from "../format-gates";

const CATALOGUE_DIR = join(process.cwd(), "src/server/templates/catalog");
const stageKinds = new Map<string, string[]>();
for (const file of readdirSync(CATALOGUE_DIR).filter((f) => f.endsWith(".json"))) {
  const raw = JSON.parse(readFileSync(join(CATALOGUE_DIR, file), "utf8")) as { key: string; divisions: { stages: { kind: string }[] }[] };
  stageKinds.set(raw.key, raw.divisions.flatMap((d) => d.stages.map((s) => s.kind)));
}

beforeEach(() => {
  h.features = {};
  h.asked = [];
});

describe("the create page's template locks (#319)", () => {
  it("a plan without formats.advanced locks exactly the templates drawn with an americano or ladder stage, and none other", async () => {
    h.features = { "formats.double_elim": true, "formats.advanced": false };
    const expected = TEMPLATE_CATALOG.filter((t) => (stageKinds.get(t.key) ?? []).some((k) => k === "americano" || k === "ladder")).map((t) => t.key);
    expect(stageKinds.size, "premise: every catalogue file was read").toBe(TEMPLATE_CATALOG.length);
    expect(expected.length, "premise: the catalogue holds a template that needs formats.advanced").toBeGreaterThan(0);
    expect(expected.length, "and one that does not").toBeLessThan(TEMPLATE_CATALOG.length);

    const locks = await catalogLocksForOrg("org-1", TEMPLATE_CATALOG);

    expect(Object.keys(locks).sort()).toEqual([...expected].sort());
    for (const key of expected) expect(locks[key]).toBe("formats.advanced");
    const ids = new Set(h.asked.map((a) => a.competitionId));
    expect(h.asked.length, "both gates were asked").toBe(2);
    expect(ids.size, "both questions carry the same competition id").toBe(1);
    expect([...ids][0], "an id, never undefined (pass scoping)").toMatch(/^[0-9a-f-]{36}$/);
    await catalogLocksForOrg("org-1", TEMPLATE_CATALOG);
    expect(new Set(h.asked.map((a) => a.competitionId)).size, "a second render asks about the same id, not a fresh one").toBe(1);
  });

  it("a plan with both formats says nothing on any card", async () => {
    h.features = { "formats.double_elim": true, "formats.advanced": true };
    expect(await catalogLocksForOrg("org-1", TEMPLATE_CATALOG)).toEqual({});
  });

  it("a plan row that turns double elimination off locks the template with a page-playoff stage, first, as the create asks it", async () => {
    h.features = { "formats.double_elim": false, "formats.advanced": false };
    const locks = await catalogLocksForOrg("org-1", TEMPLATE_CATALOG);
    const playoff = TEMPLATE_CATALOG.filter((t) => (stageKinds.get(t.key) ?? []).some((k) => k === "page_playoff" || k === "double_elim")).map((t) => t.key);
    expect(playoff.length, "premise: a catalogue template carries a double-elimination-gated stage").toBeGreaterThan(0);
    for (const key of playoff) expect(locks[key]).toBe("formats.double_elim");
  });
});
