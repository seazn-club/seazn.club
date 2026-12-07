// A template's `scheduleDefaults` reach the division it makes (W7a app PR B defect: the field was declared by eight catalog
// templates, accepted by `templates/schema.ts`, and read by nothing, so a division made from `americano-night` read the
// schema's 30-minute slot instead of its declared 25: AGENTS.md class 1, the inert seam).
//
// The product's ONE home for a slot length is the division's `schedule_settings.config` (`matchMinutes`, `gapMinutes`): the
// board, Auto-schedule, the run sheet and the competition desk all read it, and no stage-scoped slot length exists. So a
// template stage's declared defaults land on its division's settings row, and every stage of one division must declare the
// same pair (the catalog refuses a division whose stages disagree).
//
// Expected values come from the catalog JSON files themselves, read from disk here, never from a table typed into this test
// and never from the code under test. Every sweep counts what it checked, and zero checked fails.
//
// Real Postgres required.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { pickVariant } from "@/lib/preferred-variant";
import type { AuthCtx } from "@/server/api-v1/auth";
import { ScheduleConfig } from "@/server/api-v1/schemas";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { TEMPLATE_CATALOG } from "@/server/templates/catalog";
import { CompetitionTemplate } from "@/server/templates/schema";
import { createFromTemplate } from "../templates";
import { getScheduleSettings, putScheduleSettings } from "../schedule";

vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn().mockResolvedValue(undefined) }));

const HAS_DB = !!process.env.DATABASE_URL;

type RawStage = { kind: string; scheduleDefaults?: { matchMinutes: number; gapMinutes: number; sessionWindows?: unknown[] } };
type RawDivision = { sportKey: string; variantKey: string; entrantKind: string; entrantCount: number; stages: RawStage[] };
type RawTemplate = { key: string; divisions: RawDivision[] };

const CATALOG_DIR = join(__dirname, "../../templates/catalog");
/** Every catalog JSON as written on disk: the source of truth for every expected value below. */
const RAW: RawTemplate[] = readdirSync(CATALOG_DIR)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(CATALOG_DIR, f), "utf8")) as RawTemplate);

/** The schema's own default slot, the value a division with no settings row reads. */
const SCHEMA_DEFAULT = ScheduleConfig.parse({});

async function seedOrg(): Promise<AuthCtx> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"SchedDef " + suffix}, ${"sched-def-" + suffix}) returning id`;
  await setOrgPlan(orgId, "pro");
  await invalidateOrgEntitlements(orgId);
  return { orgId, via: "session", userId: null, role: "owner", keyId: null };
}

/** The engine's whole registry in the catalogue rows a create reads (`on conflict do nothing`: safe beside sync:sports). */
async function seedEverySport(): Promise<void> {
  for (const mod of builtinModules) {
    await sql`
      insert into sports (key, name, module_version, position_catalog)
      values (${mod.key}, ${mod.key}, ${mod.version}, ${sql.json(mod.positions as never)})
      on conflict (key) do nothing`;
    for (const [variantKey, config] of Object.entries(mod.variants)) {
      await sql`
        insert into sport_variants (sport_key, key, name, config, is_system)
        values (${mod.key}, ${variantKey}, ${variantKey}, ${sql.json((config ?? {}) as never)}, true)
        on conflict do nothing`;
    }
  }
}

/** A sport-agnostic template ("any") needs a choice; badminton is one every such template offers (pools of 4, singles). */
function choiceFor(t: RawTemplate): Record<string, unknown> {
  if (!t.divisions.some((d) => d.sportKey === "any")) return {};
  const mod = builtinModules.find((m) => m.key === "badminton")!;
  const kind = effectiveEntrantModel((mod as { entrantModel?: never }).entrantModel ?? null, null).defaultKind;
  return {
    sport_key: mod.key,
    variant_key: pickVariant(mod.key, Object.keys(mod.variants).map((key) => ({ key }))),
    entrant_kind: kind,
  };
}

const apply = (auth: AuthCtx, t: RawTemplate) =>
  createFromTemplate(auth, {
    template_key: t.key,
    name: `SchedDef ${t.key} ${randomUUID().slice(0, 6)}`,
    ends_on: "2030-12-31",
    visibility: "private",
    ...choiceFor(t),
  } as never);

const settingsRows = async (divisionId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from schedule_settings where division_id = ${divisionId}`)[0]!.n;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  globalForDb._sql = undefined;
});

describe("template scheduleDefaults reach the division (inert seam, W7a app PR B)", () => {
  it("RB7-S4 ruling 329 the catalog on disk is the catalog the product loads, and at least one declared slot differs from the schema's default", () => {
    // The sweep below is only as good as its source: the files on disk must be exactly the parsed catalog.
    expect(RAW.map((t) => t.key).sort()).toEqual(TEMPLATE_CATALOG.map((t) => t.key).sort());
    expect(RAW.length).toBeGreaterThan(0);
    // The witness: a template whose right answer differs from the wrong one's constant (americano-night: 25, not 30).
    const declared = RAW.flatMap((t) => t.divisions.flatMap((d) => d.stages.flatMap((s) => (s.scheduleDefaults ? [s.scheduleDefaults] : []))));
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.some((sd) => sd.matchMinutes !== SCHEMA_DEFAULT.matchMinutes)).toBe(true);
    expect(declared.some((sd) => sd.gapMinutes !== SCHEMA_DEFAULT.gapMinutes)).toBe(true);
  });

  it("RB7-S4 ScheduleDefaults.sessionWindows has no reader: no template may rely on it (finding, not wired)", () => {
    // sessionWindows: a catalog template has no dates, while the division's windows are instants (ScheduleConfig.sessionWindows,
    // IsoDateTime) - there is nothing to write them to. (suggestedCourtTags was deleted 2026-12-07, owner ruling.)
    // Recorded as a finding; this pins that no template declares windows, so a future one fails here rather than vanishing.
    let stages = 0;
    expect(JSON.stringify(RAW), "the deleted court-tag hint stays out of the catalog").not.toContain("suggestedCourtTags");
    for (const t of RAW) for (const d of t.divisions) for (const s of d.stages) {
      stages++;
      expect(s.scheduleDefaults?.sessionWindows, `${t.key} ${s.kind}`).toBeUndefined();
    }
    expect(stages).toBeGreaterThan(0);
  });

  it("RB7-S4 a division whose stages declare different slot lengths is refused when the catalog parses (one settings row per division)", () => {
    const base = TEMPLATE_CATALOG.find((t) => t.divisions[0]!.stages.filter((s) => s.scheduleDefaults).length >= 2)!;
    expect(base, "a catalog template with two declaring stages").toBeDefined();
    const d = base.divisions[0]!;
    const sd = d.stages.find((s) => s.scheduleDefaults)!.scheduleDefaults!;
    const split = (patch: Partial<typeof sd>) => ({
      ...base,
      divisions: [{ ...d, stages: d.stages.map((s, i) => (i === d.stages.length - 1 ? { ...s, scheduleDefaults: { ...sd, ...patch } } : s)) }],
    });
    expect(CompetitionTemplate.safeParse(base).success, "the shipped shape parses").toBe(true);
    for (const patch of [{ matchMinutes: sd.matchMinutes + 5 }, { gapMinutes: sd.gapMinutes + 5 }]) {
      const r = CompetitionTemplate.safeParse(split(patch));
      expect(r.success, JSON.stringify(patch)).toBe(false);
      expect(JSON.stringify(r.error?.issues), JSON.stringify(patch)).toContain("scheduleDefaults");
    }
  });

  it.skipIf(!HAS_DB)("RB7-S4 ruling 329 every catalog template, applied, gives each division the matchMinutes and gapMinutes its stages declare", async () => {
    // differential: today every division reads the schema's 30/0, whatever its template declares
    await seedEverySport();
    let templates = 0;
    let stagesChecked = 0;
    let bareDivisions = 0;
    for (const t of RAW) {
      const auth = await seedOrg();
      const out = await apply(auth, t);
      expect(out.divisions, t.key).toHaveLength(t.divisions.length);
      for (const [di, d] of t.divisions.entries()) {
        const divisionId = out.divisions[di]!.id;
        // The real reader: the use-case behind GET /api/v1/divisions/{id}/schedule-settings.
        const read = (await getScheduleSettings(auth, divisionId)).config;
        const declaring = d.stages.filter((s) => s.scheduleDefaults !== undefined);
        if (declaring.length === 0) {
          // The empty case: nothing declared, nothing written; the division reads the schema's default as before.
          expect(await settingsRows(divisionId), `${t.key} d${di}`).toBe(0);
          expect([read.matchMinutes, read.gapMinutes], `${t.key} d${di}`).toEqual([SCHEMA_DEFAULT.matchMinutes, SCHEMA_DEFAULT.gapMinutes]);
          bareDivisions++;
          continue;
        }
        expect(await settingsRows(divisionId), `${t.key} d${di}`).toBe(1);
        for (const [si, s] of d.stages.entries()) {
          if (!s.scheduleDefaults) continue;
          expect(read.matchMinutes, `${t.key} d${di} s${si} matchMinutes`).toBe(s.scheduleDefaults.matchMinutes);
          expect(read.gapMinutes, `${t.key} d${di} s${si} gapMinutes`).toBe(s.scheduleDefaults.gapMinutes);
          stagesChecked++;
        }
        // Only the two slot fields are a template's to set: everything else opens exactly as a division with no row.
        expect({ ...read, matchMinutes: SCHEMA_DEFAULT.matchMinutes, gapMinutes: SCHEMA_DEFAULT.gapMinutes }, t.key).toEqual(SCHEMA_DEFAULT);
      }
      templates++;
    }
    const declaredStages = RAW.reduce((n, t) => n + t.divisions.reduce((m, d) => m + d.stages.filter((s) => s.scheduleDefaults).length, 0), 0);
    const declaringTemplates = RAW.filter((t) => t.divisions.some((d) => d.stages.some((s) => s.scheduleDefaults))).length;
    console.log(`[scheduleDefaults] templates=${templates} declaringTemplates=${declaringTemplates} stagesChecked=${stagesChecked} bareDivisions=${bareDivisions}`);
    expect(templates).toBe(RAW.length);
    expect(stagesChecked).toBe(declaredStages);
    expect(stagesChecked).toBeGreaterThan(0);
    // T15 F13b: the empty case is counted too - every division whose stages declare nothing was read, and there is at least one.
    expect(bareDivisions, "divisions that declare no slot").toBe(RAW.reduce((n, t) => n + t.divisions.filter((d) => d.stages.every((s) => s.scheduleDefaults === undefined)).length, 0));
    expect(bareDivisions, "anti-vacuity").toBeGreaterThan(0);
    expect(declaringTemplates).toBeGreaterThan(0);
  });

  it.skipIf(!HAS_DB)("RB7-S4 ruling 329 americano-night's division reads its 25-minute slot, a second apply makes a second such division, and an organiser's later save still wins", async () => {
    await seedEverySport();
    const raw = RAW.find((t) => t.key === "americano-night")!;
    const declared = raw.divisions[0]!.stages[0]!.scheduleDefaults!;
    const auth = await seedOrg();
    // Second call: a second competition from the same template gets its own row and leaves the first one alone.
    const first = await apply(auth, raw);
    const firstId = first.divisions[0]!.id;
    await putScheduleSettings(auth, firstId, { config: ScheduleConfig.parse({ matchMinutes: declared.matchMinutes + 15, gapMinutes: 0 }) });
    const second = await apply(auth, raw);
    const secondId = second.divisions[0]!.id;
    expect(secondId).not.toBe(firstId);
    const a = (await getScheduleSettings(auth, firstId)).config;
    const b = (await getScheduleSettings(auth, secondId)).config;
    // A default, never a lock: the organiser's save on the first division stands, and the new division is untouched by it.
    expect([a.matchMinutes, a.gapMinutes]).toEqual([declared.matchMinutes + 15, 0]);
    expect([b.matchMinutes, b.gapMinutes]).toEqual([declared.matchMinutes, declared.gapMinutes]);
  });
});
