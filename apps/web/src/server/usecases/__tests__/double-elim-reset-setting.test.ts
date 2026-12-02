// W6 app PR B, Task 9 (X-DE-9 <- RB6-G1, G2, G3; owner rulings 293, 305(a), 306(a); R24 pick: "Reset if needed | Single match", opens at "Reset if needed"):
// the grand-final reset is a STAGE SETTING (`stages.config.bracketReset`). Three things are under test:
//
//   1. the default is written when a stage is CREATED, never applied when it is read: a `double_elim` stage that arrives with no `bracketReset`
//      key is stored `true` at every create door (createStages, replaceStages, instantiateTemplate, the builder's draft), an explicit `false`
//      is kept, no other kind gains the key, and a stage already stored with `config: {}` still draws a single match (RB6-G2);
//   2. the change usecase (`patchDoubleElimStage`, PATCH /stages/{id} `{ bracketReset }`): before Generate only the config changes; after it the
//      unplayed `gf-reset` row is added (and GF1's two edges wired) or removed (its slot released), in one transaction, with NO ledger row and no
//      Undo of its own - flipping back is the undo; once GF1 has a result the setting is refused by name and nothing is written;
//   3. history: `applyResetSetting` runs after EVERY history step (Undo, Redo, save-point restore), so an Undo of a Generate cannot leave an
//      orphan reset behind and an Undo that puts back a snapshot cannot resurrect a reset the setting has since removed.
//
// EXPECTED VALUES come from the engine's own declarations (`generateDoubleElim`'s fixture list for the row the generator itself would write), the
// reference oracle (`resetOwedRB6`) and rows read BEFORE the step under test - never from the code under test.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-reset-setting.test.ts
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

// The route half runs the REAL handler, the real schema and the real usecase over Postgres; only the auth door is stubbed, to the scene's own org.
const authDoor = vi.hoisted(() => ({ current: null as null | { orgId: string; via: "session"; userId: null; role: "owner"; keyId: null } }));
vi.mock("@/server/api-v1/auth", async (orig) => ({
  ...(await orig<typeof import("@/server/api-v1/auth")>()),
  requireResourceAuth: vi.fn(async () => authDoor.current),
}));

import { generateDoubleElim } from "@seazn/engine/scheduling";
import { builtinModules } from "@seazn/engine/sports";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql, withTenant } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { CreateStages } from "@/server/api-v1/schemas";
import { RESET_EXT_KEY, resetRowForm } from "@/lib/reset-row";
import { DOUBLE_ELIM_REFUSALS } from "@/lib/double-elim-refusals";
import { STAGE_TEMPLATES, buildTemplateStages, type StageDraft } from "@/lib/format-templates";
import { TEMPLATE_CATALOG } from "@/server/templates/catalog";
import type { CompetitionTemplate } from "@/server/templates/schema";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { applyResetSetting, completeStage, createStages, generateStageFixtures, patchDoubleElimStage, rebuildStageFixtures, replaceStages } from "../stages";
import { instantiateTemplate } from "../templates";
import { createCheckpoint, divisionHistory, redoDivision, restoreCheckpoint, undoDivision } from "../history";
import { listResetLockedStageIds } from "../knockout-desk";
import { grandFinalHasResult } from "@/server/engine-db/competition/reset-row";
import { log } from "@/server/logger";
import { moveFixture, startDivision } from "../schedule";
import { declareJointWinners, undoJointWinners } from "../joint-winners";
import { withdrawEntrantCascade } from "../withdrawal";
import { PATCH as stagePatch } from "@/app/api/v1/stages/[id]/route";
import { declaredVariant, seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { playBadminton, post, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// ─── the rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Scene {
  auth: AuthCtx;
  competitionId: string;
  divisionId: string;
}

/** An organisation, a competition and a division of `sport` with `n` entrants: no stage yet, nothing started. */
async function scene(n: number, sport = "badminton", variant = "bwf"): Promise<Scene> {
  const sportModule = builtinModules.find((m) => m.key === sport);
  if (sportModule === undefined) throw new Error(`rig: no sport ${sport}`);
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Rs " + suffix}, ${"rs-" + suffix}) returning id`;
  await setOrgPlan(orgId);
  await invalidateOrgEntitlements(orgId);
  const auth: AuthCtx = { orgId, via: "session", userId: null, role: "owner", keyId: null };
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Rs Cup " + suffix, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: sport,
    variant_key: variant,
    config: sportModule.variants[variant] as Record<string, unknown>,
  });
  const kind = sportModule.entrantModel?.defaultKind ?? "individual";
  if (n > 0) {
    await createEntrants(
      auth,
      division.id,
      Array.from({ length: n }, (_, i) => ({ kind, display_name: `R${i + 1}`, seed: i + 1, members: [] })),
    );
  }
  return { auth, competitionId: comp.id, divisionId: division.id };
}

const configOf = async (stageId: string): Promise<Record<string, unknown>> =>
  (await sql<{ config: Record<string, unknown> }[]>`select config from stages where id = ${stageId}`)[0]!.config;
const resetRows = (stageId: string) =>
  sql<{ id: string }[]>`select id from fixtures where stage_id = ${stageId} and ext_key = ${RESET_EXT_KEY}`;

const DE_DRAFT = (config: Record<string, unknown> = {}) => ({ seq: 1, kind: "double_elim" as const, name: "Double elimination", config });
const KNOBS = { qualified: 4, poolCount: 2, legs: 1, swissRounds: 3 };

/** A synthetic catalog-shaped template holding ONE stage of `kind` (the shipped catalog holds no double elimination: pinned below). */
const templateWith = (kind: "double_elim" | "knockout", config: Record<string, unknown> | undefined): CompetitionTemplate => ({
  key: "test-synthetic-de",
  version: 1,
  i18n: { nameKey: "templates.slam128.name", descriptionKey: "templates.slam128.desc" },
  divisions: [
    {
      i18nNameKey: "templates.slam128.div.main",
      sportKey: "badminton",
      variantKey: "bwf",
      entrantKind: "individual",
      entrantCount: 8,
      stages: [{ i18nNameKey: "templates.stage.mainDraw", kind, ...(config === undefined ? {} : { config }) }],
    },
  ],
});

async function seedBadmintonCatalog(): Promise<void> {
  const mod = builtinModules.find((m) => m.key === "badminton")!;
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

// ─── 1. the default is written on create, never on read ─────────────────────────────────────────────────────────────────

describe("X-DE-9 default on create, never on read", () => {
  // differential: today the template writes `config: {}`, so a stage created from it draws no gf-reset row.
  it.skipIf(!HAS_DB)("every create door stores a double elimination with no bracketReset key as `true`, and Generate then draws the reset (5 doors)", async () => {
    await seedBadmintonCatalog();
    const doors: string[] = [];
    // The generator's own line for the reset (the engine's declaration), read once: what a drawn stage of 4 must hold.
    const engineHasReset = generateDoubleElim({ entrants: ["a", "b", "c", "d"], bracketReset: true }).fixtures.some((f) => f.id === RESET_EXT_KEY);
    expect(engineHasReset, "premise: the engine draws a gf-reset with the option on").toBe(true);

    // (a) the builder's template, through the real create usecase, then Generate at n = 4.
    {
      const s = await scene(4);
      const body = CreateStages.parse(buildTemplateStages("double_elim", KNOBS).map((d, i) => ({ seq: i + 1, ...d })));
      const [stage] = await createStages(s.auth, s.divisionId, body);
      expect(stage!.config.bracketReset, "(a) the template's stage reads true").toBe(true);
      await generateStageFixtures(s.auth, stage!.id);
      expect((await resetRows(stage!.id)).length, "(a) Generate drew the reset").toBe(1);
      doors.push("template -> createStages");
    }
    // (b) the builder's draft itself carries true (the picker reads this when it opens).
    {
      const drafts = buildTemplateStages("double_elim", KNOBS);
      expect(drafts.map((d) => [d.kind, d.config.bracketReset])).toEqual([["double_elim", true]]);
      doors.push("builder draft");
    }
    // (c) createStages over the API schema, a double elimination with NO key.
    {
      const s = await scene(4);
      const [stage] = await createStages(s.auth, s.divisionId, CreateStages.parse([DE_DRAFT()]));
      expect(await configOf(stage!.id), "(c)").toMatchObject({ bracketReset: true });
      await generateStageFixtures(s.auth, stage!.id);
      expect((await resetRows(stage!.id)).length, "(c) Generate drew the reset").toBe(1);
      doors.push("createStages");
    }
    // (d) replaceStages, the same (the Format dialog's write).
    {
      const s = await scene(4);
      const [stage] = await replaceStages(s.auth, s.divisionId, CreateStages.parse([DE_DRAFT()]), {});
      expect(await configOf(stage!.id), "(d)").toMatchObject({ bracketReset: true });
      doors.push("replaceStages");
    }
    // (e) instantiateTemplate over a catalog-shaped template holding a double elimination with no key.
    {
      const { auth } = await scene(0);
      const out = await instantiateTemplate(auth, templateWith("double_elim", undefined), { name: `T9 tpl ${randomUUID().slice(0, 6)}`, ends_on: "2030-12-31" });
      const stageId = out.divisions[0]!.stages[0]!.id;
      expect(await configOf(stageId), "(e)").toMatchObject({ bracketReset: true });
      doors.push("instantiateTemplate");
    }
    expect(doors.length, "create doors asserted").toBe(5);
  });

  it("the builder's draft for the double_elim template carries `true`, and the setting is its only key (no DB)", () => {
    const drafts = buildTemplateStages("double_elim", KNOBS);
    expect(drafts.length, "drafts read").toBeGreaterThan(0);
    expect(drafts.map((d) => [d.kind, d.config])).toEqual([["double_elim", { bracketReset: true }]]);
  });

  it("the shipped catalog holds no double elimination, counted over every template (so the instantiateTemplate door is proven on a synthetic one)", () => {
    expect(TEMPLATE_CATALOG.length, "catalog templates read").toBeGreaterThan(0);
    const kinds = TEMPLATE_CATALOG.flatMap((t) => t.divisions.flatMap((d) => d.stages.map((s) => s.kind)));
    expect(kinds.length, "catalog stages read").toBeGreaterThan(0);
    expect(kinds.filter((k) => k === "double_elim").length).toBe(0);
  });

  it.skipIf(!HAS_DB)("a stage stored with config {} draws NO reset: the default is on create, not on read (RB6-G2)", async () => {
    const s = await scene(4);
    const [row] = await sql<{ id: string }[]>`
      insert into stages (division_id, seq, kind, name, config) values (${s.divisionId}, 1, 'double_elim', 'Stored', '{}') returning id`;
    await generateStageFixtures(s.auth, row!.id);
    const fixtures = await sql<{ ext_key: string }[]>`select ext_key from fixtures where stage_id = ${row!.id}`;
    expect(fixtures.length, "premise: the stage was drawn").toBeGreaterThan(0);
    expect((await resetRows(row!.id)).length).toBe(0);
    expect(await configOf(row!.id), "and Generate wrote no key into it").toEqual(expect.not.objectContaining({ bracketReset: expect.anything() }));
  });

  // Review M2: a PUT that names no setting keeps the stored one (the carry), the body's own value replaces it, a stage stored with no key takes the create default.
  it.skipIf(!HAS_DB)("replaceStages over a stored setting: a PUT with no key keeps `false` and `true`; the body's own value wins; a stage stored with no key takes the default; another kind gains none", async () => {
    const cases: { name: string; stored: boolean | undefined; sent: Record<string, unknown>; expected: boolean }[] = [
      { name: "stored false, body names none", stored: false, sent: {}, expected: false },
      { name: "stored true, body names none", stored: true, sent: {}, expected: true },
      { name: "stored false, body says true", stored: false, sent: { bracketReset: true }, expected: true },
      { name: "stored true, body says false", stored: true, sent: { bracketReset: false }, expected: false },
      { name: "stored with no key (a stage from before the setting), body names none", stored: undefined, sent: {}, expected: true },
    ];
    let checked = 0;
    for (const c of cases) {
      const s = await scene(4);
      const [made] = await createStages(s.auth, s.divisionId, CreateStages.parse([DE_DRAFT({ bracketReset: c.stored ?? true })]));
      if (c.stored === undefined) await sql`update stages set config = config - 'bracketReset' where id = ${made!.id}`;
      expect((await configOf(made!.id)).bracketReset, `${c.name}: premise, the stored value`).toBe(c.stored);
      const [kept] = await replaceStages(s.auth, s.divisionId, CreateStages.parse([DE_DRAFT(c.sent)]), {});
      expect((await configOf(kept!.id)).bracketReset, c.name).toBe(c.expected);
      checked++;
    }
    expect(checked, "cases checked").toBe(cases.length);
    // and the carry is the slot's own: a knockout put over a stored double elimination takes no reset key, and nothing else carries it
    const t = await scene(4);
    await createStages(t.auth, t.divisionId, CreateStages.parse([DE_DRAFT({ bracketReset: false })]));
    const [ko] = await replaceStages(t.auth, t.divisionId, CreateStages.parse([{ seq: 1, kind: "knockout", name: "K", config: {} }]), {});
    expect(await configOf(ko!.id), "a knockout over a double elimination slot gains no reset key").not.toHaveProperty("bracketReset");
  });

  it.skipIf(!HAS_DB)("an explicit `false` on create is kept, at the doors that take a body", async () => {
    const s = await scene(4);
    const [stage] = await createStages(s.auth, s.divisionId, CreateStages.parse([DE_DRAFT({ bracketReset: false })]));
    expect(stage!.config.bracketReset).toBe(false);
    await generateStageFixtures(s.auth, stage!.id);
    expect((await resetRows(stage!.id)).length).toBe(0);
    const t = await scene(4);
    const [replaced] = await replaceStages(t.auth, t.divisionId, CreateStages.parse([DE_DRAFT({ bracketReset: false })]), {});
    expect(replaced!.config.bracketReset, "replaceStages keeps it too").toBe(false);
  });

  it("no other stage kind gains the key: only a double_elim draft holds bracketReset, over every template (counted)", () => {
    let templates = 0;
    let stages = 0;
    let withKey = 0;
    for (const t of STAGE_TEMPLATES) {
      templates++;
      for (const d of buildTemplateStages(t.key, KNOBS) as StageDraft[]) {
        stages++;
        if (Object.hasOwn(d.config, "bracketReset")) {
          withKey++;
          expect(d.kind, `${t.key}: only a double elimination holds the key`).toBe("double_elim");
        }
      }
    }
    expect(templates, "templates checked").toBeGreaterThan(0);
    expect(stages, "stages checked").toBeGreaterThan(templates - 1);
    expect(withKey, "the double_elim template's stage was seen").toBe(1);
  });

  it.skipIf(!HAS_DB)("no other kind gains the key through the door either (a knockout, a league and a Swiss created with no key store none)", async () => {
    const s = await scene(4);
    const stages = await createStages(s.auth, s.divisionId, CreateStages.parse([
      { seq: 1, kind: "knockout", name: "K", config: {} },
      { seq: 2, kind: "league", name: "L", config: {} },
      { seq: 3, kind: "swiss", name: "S", config: { rounds: 3 } },
    ]));
    expect(stages.length).toBe(3);
    for (const st of stages) expect(Object.hasOwn(st.config, "bracketReset"), `${st.kind}`).toBe(false);
  });
});

// ─── 2. the change usecase ──────────────────────────────────────────────────────────────────────────────────────────────

/** The engine's own line for the reset (its declaration): which of GF1's edges feeds which seat of the reset. */
const ENGINE_RESET = generateDoubleElim({ entrants: ["a", "b", "c", "d"], bracketReset: true }).fixtures.find((f) => f.id === RESET_EXT_KEY)!;
/** GF1's winner edge lands on the reset's seat 1 (home) or 2, as the generator declares (`homeFrom` / `awayFrom`). */
const slotFor = (side: "winner" | "loser"): 1 | 2 => {
  if (ENGINE_RESET.homeFrom?.side === side) return 1;
  if (ENGINE_RESET.awayFrom?.side === side) return 2;
  throw new Error(`engine: the reset is fed by no ${side} of GF1`);
};

interface Seeded extends Scene {
  stageId: string;
}

/** A division of `n` entrants with ONE double elimination created through the real door (a body with the asked config), optionally drawn and started. */
async function deStage(n: number, opts: { config?: Record<string, unknown>; generate?: boolean; start?: boolean; sport?: string; variant?: string } = {}): Promise<Seeded> {
  const s = await scene(n, opts.sport, opts.variant);
  const [stage] = await createStages(s.auth, s.divisionId, CreateStages.parse([DE_DRAFT(opts.config ?? {})]));
  if (opts.generate !== false) await generateStageFixtures(s.auth, stage!.id);
  if (opts.start === true) await startDivision(s.auth, s.divisionId);
  return { ...s, stageId: stage!.id };
}

const flip = (s: { auth: AuthCtx; stageId: string }, bracketReset: boolean) => patchDoubleElimStage(s.auth, s.stageId, { bracketReset });

/** Everything the lock must leave alone: every row of the stage with its version (`xmin` moves on ANY update), the stage's config, the division's ledger. */
async function stored(divisionId: string, stageId: string) {
  return {
    rows: await sql`
      select id, ext_key, status, outcome, home_entrant_id, away_entrant_id, home_slot_label, away_slot_label,
             winner_to_fixture, winner_to_slot, loser_to_fixture, loser_to_slot,
             scheduled_at, court_id, venue_id, schedule_locked, xmin::text as xmin
        from fixtures where stage_id = ${stageId} order by id`,
    config: await configOf(stageId),
    ledger: await sql`select seq, type from division_events where division_id = ${divisionId} order by seq`,
    meta: (await sql`select seq, edit_watermark from divisions where id = ${divisionId}`)[0],
  };
}

interface Wiring {
  gf: string;
  reset: string | null;
  wf: string | null;
  ws: number | null;
  lf: string | null;
  ls: number | null;
}
/** The reset row's id (or null) and where GF1's two edges point. */
async function wiringOf(stageId: string): Promise<Wiring> {
  const [gf] = await sql<{ id: string; wf: string | null; ws: number | null; lf: string | null; ls: number | null }[]>`
    select id, winner_to_fixture as wf, winner_to_slot as ws, loser_to_fixture as lf, loser_to_slot as ls
      from fixtures where stage_id = ${stageId} and ext_key = 'gf'`;
  const reset = (await resetRows(stageId))[0]?.id ?? null;
  if (gf === undefined) throw new Error("rig: the stage has no GF1");
  return { gf: gf.id, reset, wf: gf.wf, ws: gf.ws, lf: gf.lf, ls: gf.ls };
}
/** The two states a stage can be in after a flip, read off the rows: wired to a reset row, or holding none and wired to nothing. */
async function expectSetting(stageId: string, on: boolean, label: string): Promise<void> {
  const w = await wiringOf(stageId);
  const cfg = await configOf(stageId);
  expect(cfg.bracketReset, `${label}: the stored setting`).toBe(on);
  if (on) {
    expect(w.reset, `${label}: a gf-reset row exists`).not.toBeNull();
    expect([w.wf, w.ws, w.lf, w.ls], `${label}: GF1's two edges feed the reset (the generator's own seats)`).toEqual([w.reset, slotFor("winner"), w.reset, slotFor("loser")]);
    const [r] = await sql<{ status: string; outcome: unknown; home_entrant_id: string | null; away_entrant_id: string | null }[]>`
      select status, outcome, home_entrant_id, away_entrant_id from fixtures where id = ${w.reset!}`;
    expect(resetRowForm(r!), `${label}: the row is "if needed"`).toBe("if_needed");
  } else {
    expect(w.reset, `${label}: no gf-reset row`).toBeNull();
    expect([w.wf, w.ws, w.lf, w.ls], `${label}: GF1's edges are null`).toEqual([null, null, null, null]);
  }
}

/** Give the reset a time, a venue and a court, pinned: the slot RB6-G8 lets an "if needed" row hold. */
async function giveSlot(s: Seeded): Promise<{ resetId: string; courtId: string; venueId: string }> {
  const [v] = await sql<{ id: string }[]>`insert into venues (org_id, name, address) values (${s.auth.orgId}, 'Main Arena', '12 Court Road') returning id`;
  const [c] = await sql<{ id: string }[]>`insert into courts (venue_id, org_id, name) values (${v!.id}, ${s.auth.orgId}, 'Court 1') returning id`;
  const resetId = (await resetRows(s.stageId))[0]!.id;
  await sql`update fixtures set scheduled_at = '2031-01-15T10:00:00Z', court_id = ${c!.id}, venue_id = ${v!.id}, schedule_locked = true where id = ${resetId}`;
  return { resetId, courtId: c!.id, venueId: v!.id };
}

describe("X-DE-9 the setting's sequence", () => {
  it.skipIf(!HAS_DB)("after Generate at n = 4: on -> off -> on -> same value -> Rebuild both ways -> GF1 decided: refused (6 steps)", async () => {
    const s = await deStage(4);
    const steps: string[] = [];
    // differential: today no flip exists, and a stage drawn with the setting on can never lose its reset.

    // 1. as drawn: the setting is on, the row is "if needed", GF1's edges feed it.
    await expectSetting(s.stageId, true, "step 1 (as drawn)");
    steps.push("as drawn");

    // 2. on -> off: the unplayed row goes, GF1's edges are cleared, and nothing else of the stage moves.
    const linesBefore = (await rowsOf(s.stageId)).length;
    const off = await flip(s, false);
    expect(off).toMatchObject({ changed: true, reset_fixture_id: null, released_slot: null });
    expect(off.stage.config.bracketReset).toBe(false);
    await expectSetting(s.stageId, false, "step 2 (on -> off)");
    expect((await rowsOf(s.stageId)).length, "step 2: exactly the reset is gone").toBe(linesBefore - 1);
    steps.push("on -> off");

    // 3. off -> on: the row is back, "if needed", wired.
    const on = await flip(s, true);
    expect(on).toMatchObject({ changed: true, released_slot: null });
    expect(on.reset_fixture_id).toBe((await resetRows(s.stageId))[0]!.id);
    await expectSetting(s.stageId, true, "step 3 (off -> on)");
    expect((await rowsOf(s.stageId)).length, "step 3: exactly the reset is back").toBe(linesBefore);
    steps.push("off -> on");

    // 4. the value already stored: nothing is written.
    const before = await stored(s.divisionId, s.stageId);
    expect(await flip(s, true)).toMatchObject({ changed: false, reset_fixture_id: null, released_slot: null });
    expect(await stored(s.divisionId, s.stageId), "step 4: the same value wrote nothing").toEqual(before);
    steps.push("same value");

    // 5. a Rebuild after a flip draws what the setting says, in both directions.
    await flip(s, false);
    await rebuildStageFixtures(s.auth, s.stageId);
    await expectSetting(s.stageId, false, "step 5a (off, then Rebuild)");
    await flip(s, true);
    await rebuildStageFixtures(s.auth, s.stageId);
    await expectSetting(s.stageId, true, "step 5b (on, then Rebuild)");
    steps.push("rebuild both ways");

    // 6. GF1 decided: the next flip is refused by name, and nothing is written.
    await startDivision(s.auth, s.divisionId);
    await playToGf1(s);
    await decideGf1(s, "wb");
    const locked = await stored(s.divisionId, s.stageId);
    await expect(flip(s, false)).rejects.toMatchObject({ status: 422, code: "RESET_SETTING_LOCKED" });
    expect(await stored(s.divisionId, s.stageId), "step 6: a refused flip wrote nothing").toEqual(locked);
    steps.push("locked");

    expect(steps.length, "steps asserted").toBe(6);
  });

  it.skipIf(!HAS_DB)("the row a flip writes is the row Generate writes: a stage flipped on equals a stage drawn on, line for line, at every field size 2..9, 12 and 16 (differential against the generator)", async () => {
    // An outcome names its entrants by id (a bye's award does), and the two divisions' ids differ: compare them by display name.
    const shapeOf = async (stage: Seeded) => {
      const names = new Map((await sql<{ id: string; display_name: string }[]>`select id, display_name from entrants where division_id = ${stage.divisionId}`).map((e) => [e.id, e.display_name]));
      const nameIds = (v: unknown) => JSON.parse(JSON.stringify(v).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => names.get(id) ?? id)) as unknown;
      const rows = await sql<Record<string, unknown>[]>`
        select f.ext_key, f.round_no, f.seq_in_round, f.lane, f.is_final, f.third_place, f.conditional, f.status, f.outcome,
               (select display_name from entrants e where e.id = f.home_entrant_id) as home,
               (select display_name from entrants e where e.id = f.away_entrant_id) as away,
               f.home_slot_label, f.away_slot_label, f.pool_id, f.scheduled_at, f.court_id, f.venue_id, f.schedule_locked,
               (select t.ext_key from fixtures t where t.id = f.winner_to_fixture) as winner_to, f.winner_to_slot,
               (select t.ext_key from fixtures t where t.id = f.loser_to_fixture) as loser_to, f.loser_to_slot
          from fixtures f where f.stage_id = ${stage.stageId} order by f.ext_key`;
      return rows.map((r): Record<string, unknown> => ({ ...r, outcome: nameIds(r.outcome) }));
    };
    let linesCompared = 0;
    const sizes = [2, 3, 4, 5, 6, 7, 8, 9, 12, 16];
    for (const n of sizes) {
      // The same draw lots on both stages (`rngSeed`), so the two brackets are the same bracket and only the reset's route differs.
      const rngSeed = 424242;
      const drawn = await deStage(n, { config: { rngSeed } });
      const flipped = await deStage(n, { config: { rngSeed, bracketReset: false } });
      await flip(flipped, true);
      const a = await shapeOf(drawn);
      const b = await shapeOf(flipped);
      expect(a.some((r) => r.ext_key === RESET_EXT_KEY), `n=${n}: the drawn stage holds its reset`).toBe(true);
      expect(b.length, `n=${n}: the same number of lines`).toBe(a.length);
      const byKeyA = new Map(a.map((r) => [r.ext_key as string, r]));
      for (const line of b) {
        const want = byKeyA.get(line.ext_key as string)!;
        const differing = Object.keys(want).filter((c) => JSON.stringify(line[c]) !== JSON.stringify(want[c])).map((c) => `${c}: ${JSON.stringify(line[c])} vs drawn ${JSON.stringify(want[c])}`);
        expect(differing.join(" | "), `n=${n} line ${String(line.ext_key)}: the columns that differ from the drawn one`).toBe("");
        linesCompared++;
      }
    }
    expect(linesCompared, "lines compared over every size").toBeGreaterThan(sizes.length * 3);
  });

  it.skipIf(!HAS_DB)("on -> off releases the reset's slot (reported once, by name) and off -> on puts the row back unscheduled and unseated", async () => {
    const s = await deStage(4);
    const given = await giveSlot(s);
    const off = await flip(s, false);
    expect(off.released_slot, "the answer names the row that held the slot").toEqual({ fixture_id: given.resetId });
    expect(await sql`select 1 from fixtures where stage_id = ${s.stageId} and (court_id = ${given.courtId} or venue_id = ${given.venueId})`, "no line of the stage holds the court or venue now").toHaveLength(0);
    const on = await flip(s, true);
    expect(on.released_slot, "nothing was held, nothing is released").toBeNull();
    const [row] = await sql<{ id: string; scheduled_at: unknown; court_id: unknown; venue_id: unknown; schedule_locked: boolean; home: unknown; away: unknown }[]>`
      select id, scheduled_at, court_id, venue_id, schedule_locked, home_entrant_id as home, away_entrant_id as away from fixtures where id = ${on.reset_fixture_id!}`;
    expect([row!.scheduled_at, row!.court_id, row!.venue_id, row!.schedule_locked, row!.home, row!.away], "the slot is NOT restored: the organiser places it again").toEqual([null, null, null, false, null, null]);
    expect(row!.id, "a new row, not the old one").not.toBe(given.resetId);
    // the empty case: a reset that held nothing releases nothing
    await flip(s, false);
    expect((await flip(s, true)).released_slot).toBeNull();
  });

  it.skipIf(!HAS_DB)("before Generate only the config changes (the empty case: no fixtures, so no row is written and no id is named)", async () => {
    const s = await deStage(4, { generate: false });
    expect(await rowsOf(s.stageId), "premise: nothing is drawn").toHaveLength(0);
    const ledger = (await stored(s.divisionId, s.stageId)).ledger;
    expect(await flip(s, false)).toMatchObject({ changed: true, reset_fixture_id: null, released_slot: null });
    expect(await rowsOf(s.stageId)).toHaveLength(0);
    expect(await configOf(s.stageId)).toMatchObject({ bracketReset: false });
    expect(await flip(s, true)).toMatchObject({ changed: true, reset_fixture_id: null, released_slot: null });
    expect(await rowsOf(s.stageId)).toHaveLength(0);
    expect((await stored(s.divisionId, s.stageId)).ledger, "no ledger row").toEqual(ledger);
    // and the Generate that follows draws what the stored setting says
    await generateStageFixtures(s.auth, s.stageId);
    await expectSetting(s.stageId, true, "Generate after a flip before it");
  });

  it.skipIf(!HAS_DB)("a flip while GF1 is begun but undecided is allowed, both ways (the lock is a RESULT, not a start)", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: {} });
    await playToGf1(s);
    const gf = byKey(await rowsOf(s.stageId), "gf");
    await post(s.auth, gf.id, "core.start");
    await post(s.auth, gf.id, "badminton.game.summary", { home: 21, away: 10 });
    expect((await fixtureStatus(gf.id)), "premise: GF1 is under way, not decided").toBe("in_play");
    await expect(flip(s, false)).resolves.toMatchObject({ changed: true });
    await expectSetting(s.stageId, false, "off while GF1 is begun");
    await expect(flip(s, true)).resolves.toMatchObject({ changed: true });
    await expectSetting(s.stageId, true, "on while GF1 is begun");
  });

  it.skipIf(!HAS_DB)("a flip after a withdrawal that left GF1 open still works, and the reset it adds is wired to GF1 as the generator wires it", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 6, stageConfig: { bracketReset: false } });
    // an early-round entrant leaves: a walkover feeds the bracket, GF1 stays open
    const first = (await rowsOf(s.stageId)).find((r) => r.ext_key?.startsWith("wb-") && r.home_entrant_id !== null && r.away_entrant_id !== null && r.status === "scheduled")!;
    await withdrawEntrantCascade(s.auth, first.away_entrant_id!, {});
    expect(byKey(await rowsOf(s.stageId), "gf").status, "premise: GF1 is open").toBe("scheduled");
    await flip(s, true);
    await expectSetting(s.stageId, true, "after a withdrawal");
    await flip(s, false);
    await expectSetting(s.stageId, false, "and back");
  });

  it.skipIf(!HAS_DB)("the flip writes no slot label of its own: every other line's labels are unchanged, on n = 5 where draw marks exist (marks counted)", async () => {
    const s = await deStage(5);
    const labelsOf = async () =>
      (await sql<{ ext_key: string; h: unknown; a: unknown }[]>`
        select ext_key, home_slot_label as h, away_slot_label as a from fixtures where stage_id = ${s.stageId} and ext_key <> ${RESET_EXT_KEY} order by ext_key`);
    const before = await labelsOf();
    const marks = before.filter((r) => [r.h, r.a].some((l) => l !== null && JSON.stringify(l).includes("draw")));
    expect(marks.length, "premise: the draw wrote marks at n = 5").toBeGreaterThan(0);
    await flip(s, false);
    expect(await labelsOf(), "off").toEqual(before);
    await flip(s, true);
    expect(await labelsOf(), "on").toEqual(before);
  });

  it.skipIf(!HAS_DB)("a frozen timetable refuses a flip that would write a line, by the house's code, and nothing is written; before Generate the same flip is allowed", async () => {
    const s = await deStage(4);
    await sql`update divisions set schedule_locked = true where id = ${s.divisionId}`;
    const before = await stored(s.divisionId, s.stageId);
    await expect(flip(s, false)).rejects.toMatchObject({ status: 422, code: "SCHEDULE_LOCKED" });
    expect(await stored(s.divisionId, s.stageId)).toEqual(before);
    const empty = await deStage(4, { generate: false });
    await sql`update divisions set schedule_locked = true where id = ${empty.divisionId}`;
    await expect(flip(empty, false), "nothing to write, nothing frozen").resolves.toMatchObject({ changed: true });
  });
});

// ─── helpers the locked cases share (the same shapes the sibling suites drive) ─────────────────────────────────────────

const byKey = (rows: readonly FixtureRow[], key: string): FixtureRow => {
  const r = rows.find((x) => x.ext_key === key);
  if (r === undefined) throw new Error(`rig: no line ${key}`);
  return r;
};
const fixtureStatus = async (id: string) => (await sql<{ status: string }[]>`select status from fixtures where id = ${id}`)[0]!.status;
const laneFinal = (rows: readonly FixtureRow[], prefix: "wb-" | "lb-"): FixtureRow => {
  const lane = rows.filter((r) => r.ext_key?.startsWith(prefix));
  if (lane.length === 0) throw new Error(`rig: no ${prefix} lane`);
  return [...lane].sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0]!;
};
const notGfOrReset = (r: FixtureRow) => r.ext_key !== "gf" && r.ext_key !== RESET_EXT_KEY;

/** Play every seated, scheduled line `pick` accepts until none is left (home wins). */
async function playRows(auth: AuthCtx, stageId: string, pick: (r: FixtureRow) => boolean): Promise<number> {
  let played = 0;
  for (let guard = 0; guard < 80; guard++) {
    const next = (await rowsOf(stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && pick(r));
    if (next === undefined) return played;
    await playBadminton(auth, next.id, true);
    played++;
  }
  throw new Error("rig: the bracket did not finish in 80 lines");
}
async function playToGf1(s: { auth: AuthCtx; stageId: string }): Promise<void> {
  expect(await playRows(s.auth, s.stageId, notGfOrReset), "rig: lines played before GF1").toBeGreaterThan(0);
}
/** The two grand finalists as the rulebook names them: the WB champion won the WB final, the LB champion the LB final. */
async function champions(stageId: string): Promise<{ wb: string; lb: string }> {
  const rows = await rowsOf(stageId);
  const wb = laneFinal(rows, "wb-").outcome?.winner;
  const lb = laneFinal(rows, "lb-").outcome?.winner;
  if (wb === undefined || lb === undefined) throw new Error("rig: the lanes' last lines are not decided");
  return { wb, lb };
}
/** Decide GF1 by play for the WB champion or the LB champion - found by identity, never by which seat is home. */
async function decideGf1(s: { auth: AuthCtx; stageId: string }, who: "wb" | "lb"): Promise<void> {
  const gf = byKey(await rowsOf(s.stageId), "gf");
  const target = (await champions(s.stageId))[who];
  await playBadminton(s.auth, gf.id, gf.home_entrant_id === target);
}

// ─── the lock ───────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("X-DE-9 locked once GF1 has a result (RB6-G3, owner 305(a)): any settled state", () => {
  const SHAPES: readonly { name: string; setup: (s: Seeded) => Promise<void> }[] = [
    { name: "GF1 won by the winners' champion (no reset is needed)", setup: async (s) => { await playToGf1(s); await decideGf1(s, "wb"); } },
    { name: "GF1 won from the losers' lane (the reset is earned and seated)", setup: async (s) => { await playToGf1(s); await decideGf1(s, "lb"); } },
    {
      name: "a joint ruling on GF1",
      setup: async (s) => {
        await playToGf1(s);
        await declareJointWinners(s.auth, byKey(await rowsOf(s.stageId), "gf").id);
      },
    },
    {
      name: "a vacant title: both finalists withdrew before GF1",
      setup: async (s) => {
        await playToGf1(s);
        const ch = await champions(s.stageId);
        await withdrawEntrantCascade(s.auth, ch.wb, {});
        await withdrawEntrantCascade(s.auth, ch.lb, {});
      },
    },
    {
      name: "GF1 settled by a walkover after one finalist withdrew",
      setup: async (s) => {
        await playToGf1(s);
        await withdrawEntrantCascade(s.auth, (await champions(s.stageId)).wb, {});
      },
    },
    { name: "the stage is complete", setup: async (s) => { await playToGf1(s); await decideGf1(s, "wb"); expect((await completeStage(s.auth, s.stageId)).completed, "rig: the stage completed").toBe(true); } },
  ];

  for (const reset of [true, false] as const) {
    it.skipIf(!HAS_DB)(`with the setting ${reset ? "on" : "off"}: every settled shape refuses a flip to the other value and the same value, writing nothing (${SHAPES.length} shapes)`, async () => {
      let refused = 0;
      for (const shape of SHAPES) {
        const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: reset } });
        await shape.setup(s);
        const before = await stored(s.divisionId, s.stageId);
        for (const value of [!reset, reset]) {
          await expect(flip(s, value), `${shape.name} -> ${value}`).rejects.toMatchObject({ status: 422, code: "RESET_SETTING_LOCKED" });
          expect(await stored(s.divisionId, s.stageId), `${shape.name} -> ${value}: nothing written`).toEqual(before);
          refused++;
        }
      }
      expect(refused, "refusals asserted").toBe(SHAPES.length * 2);
    });
  }

  // Task 10 (X-DE-9): the stage card's Grand final control is read-only on exactly the stages the PATCH refuses. The page asks `listResetLockedStageIds`, which
  // reads the SAME predicate (`grandFinalHasResult`), so the control and the refusal cannot disagree; a client-side guess from the lines on screen would miss a
  // vacant title or a joint ruling. Every shape the PATCH refuses must be listed, and every shape it allows must not be.
  it.skipIf(!HAS_DB)(`the page's lock read agrees with the PATCH: listed once GF1 is settled in all ${SHAPES.length} shapes, not before (the empty case and a begun GF1)`, async () => {
    const begun = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    expect(await listResetLockedStageIds(begun.auth, begun.divisionId), "nothing played yet").toEqual([]);
    await playToGf1(begun);
    expect(await listResetLockedStageIds(begun.auth, begun.divisionId), "every line before GF1 is played; GF1 is not").toEqual([]);
    expect((await flip(begun, false)).changed, "premise: the PATCH still allows the flip here").toBe(true);
    let listed = 0;
    for (const shape of SHAPES) {
      const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
      await shape.setup(s);
      expect(await listResetLockedStageIds(s.auth, s.divisionId), shape.name).toEqual([s.stageId]);
      await expect(flip(s, false), `${shape.name}: the PATCH refuses the same stage`).rejects.toMatchObject({ code: "RESET_SETTING_LOCKED" });
      listed++;
    }
    expect(listed, "shapes checked").toBe(SHAPES.length);
  });

  it.skipIf(!HAS_DB)("the lock read is per stage and per kind: another division's stage, and a stage of another kind, are never listed", async () => {
    const locked = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    await playToGf1(locked);
    await decideGf1(locked, "wb");
    const other = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    expect(await listResetLockedStageIds(locked.auth, locked.divisionId), "this division's own").toEqual([locked.stageId]);
    expect(await listResetLockedStageIds(other.auth, other.divisionId), "the other division has none settled").toEqual([]);
    const s = await scene(4);
    const [ko] = await createStages(s.auth, s.divisionId, CreateStages.parse([{ seq: 1, kind: "knockout", name: "K", config: {} }]));
    await generateStageFixtures(s.auth, ko!.id);
    expect(await listResetLockedStageIds(s.auth, s.divisionId), "a knockout is no double elimination").toEqual([]);
  });

  // Fix round 1 (M2): the page reads this list on the organiser's fixtures tab, so a stage whose stored rows cannot be rebuilt into a bracket must not turn that tab
  // into a 500. It is left UNLOCKED (the PATCH reads the same rows and refuses on its own account), the others are still listed, and the fault is logged once.
  it.skipIf(!HAS_DB)("a stage whose rows cannot be read is left out and logged once; the list still returns and the others are present", async () => {
    const good = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    await playToGf1(good);
    await decideGf1(good, "wb");
    const [bad] = await createStages(good.auth, good.divisionId, CreateStages.parse([{ seq: 2, kind: "double_elim", name: "Broken", config: { bracketReset: true } }]));
    await generateStageFixtures(good.auth, bad!.id);
    expect(await listResetLockedStageIds(good.auth, good.divisionId), "premise: the second stage is drawn and, with its grand final open, not locked").toEqual([good.stageId]);
    // a stored outcome kind the engine does not know: the bracket rebuild of THIS stage throws
    const hit = await sql`update fixtures set outcome = ${sql.json({ kind: "not_an_outcome_kind" })}, status = 'decided' where stage_id = ${bad!.id} and ext_key = 'gf'`;
    expect(hit.count, "premise: the corruption reached the grand final row").toBe(1);
    await expect(withTenant(good.auth.orgId, (tx) => grandFinalHasResult(tx, bad!.id)), "premise: the rebuild really throws for it").rejects.toThrow();
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    try {
      expect(await listResetLockedStageIds(good.auth, good.divisionId), "the broken stage is absent and the good one is still listed").toEqual([good.stageId]);
      expect(warn, "logged once, naming the stage").toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls[0])).toContain(bad!.id);
    } finally {
      warn.mockRestore();
    }
    // a well-read division logs nothing
    const clean = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    try {
      const fine = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
      expect(await listResetLockedStageIds(fine.auth, fine.divisionId)).toEqual([]);
      expect(clean, "nothing to report").not.toHaveBeenCalled();
    } finally {
      clean.mockRestore();
    }
  });

  it.skipIf(!HAS_DB)("the refusal is the table's row: 422, its English and its dictionary key", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: {} });
    await playToGf1(s);
    await decideGf1(s, "wb");
    const err = await flip(s, false).then(
      () => {
        throw new Error("premise: a flip over a decided grand final must be refused");
      },
      (e: unknown) => e as { status?: number; code?: string; message?: string },
    );
    expect([err.status, err.code, err.message]).toEqual([422, "RESET_SETTING_LOCKED", DOUBLE_ELIM_REFUSALS.RESET_SETTING_LOCKED.en]);
  });

  // The lock follows the RESULT, not the history of the stage (review M3): a result taken back or a ruling undone lifts it. Each case is a pair - refused
  // while the result stands, allowed the moment it is gone - so a lock that never lifts, and one that never held, each fail it.
  /** Every live event of a fixture, newest first (the pad's own take-back order), as `core.void` posts. */
  const voidAll = async (auth: AuthCtx, fixtureId: string): Promise<number> => {
    const live = await sql<{ id: string }[]>`
      select e.id from score_events e
       where e.fixture_id = ${fixtureId} and e.type <> 'core.void'
         and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
       order by e.seq desc`;
    for (const e of live) await post(auth, fixtureId, "core.void", { event_id: e.id });
    return live.length;
  };

  for (const who of ["wb", "lb"] as const) {
    it.skipIf(!HAS_DB)(`the lock lifts when GF1's result is voided (${who === "wb" ? "no reset was needed" : "the reset had been earned and seated"})`, async () => {
      const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
      await playToGf1(s);
      await decideGf1(s, who);
      await expect(flip(s, false), "while GF1's result stands").rejects.toMatchObject({ status: 422, code: "RESET_SETTING_LOCKED" });
      expect(await listResetLockedStageIds(s.auth, s.divisionId), "the page's read says locked while it stands").toEqual([s.stageId]);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      expect(await voidAll(s.auth, gf.id), "anti-vacuity: GF1 held live events to take back").toBeGreaterThan(0);
      expect(byKey(await rowsOf(s.stageId), "gf").status, "premise: GF1 is no longer decided").not.toBe("decided");
      expect(await listResetLockedStageIds(s.auth, s.divisionId), "and the lock lifts in the page's read the moment the result is gone").toEqual([]);
      const off = await flip(s, false);
      expect(off.changed, "the flip is allowed once the result is gone").toBe(true);
      await expectSetting(s.stageId, false, "after the lift");
      expect((await flip(s, true)).changed, "and back").toBe(true);
      await expectSetting(s.stageId, true, "and on again");
    });
  }

  it.skipIf(!HAS_DB)("the lock lifts when a joint ruling on GF1 is undone; an undone ruling on the RESET does not lift it while GF1 holds its result", async () => {
    const a = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    await playToGf1(a);
    const gf = byKey(await rowsOf(a.stageId), "gf");
    await declareJointWinners(a.auth, gf.id);
    await expect(flip(a, false), "(a) while the joint ruling stands").rejects.toMatchObject({ status: 422, code: "RESET_SETTING_LOCKED" });
    await undoJointWinners(a.auth, gf.id);
    expect((await flip(a, false)).changed, "(a) allowed once the ruling is undone").toBe(true);
    await expectSetting(a.stageId, false, "(a) after the lift");

    // the negative pair: the losers' champion won GF1, the reset is owed and ruled joint, then the ruling is undone - GF1 still has its result
    const b = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    await playToGf1(b);
    await decideGf1(b, "lb");
    const reset = byKey(await rowsOf(b.stageId), RESET_EXT_KEY);
    await declareJointWinners(b.auth, reset.id);
    await undoJointWinners(b.auth, reset.id);
    await expect(flip(b, false), "(b) GF1 still holds its result").rejects.toMatchObject({ status: 422, code: "RESET_SETTING_LOCKED" });
  });

  it.skipIf(!HAS_DB)("a stage of another kind is refused by name and nothing is written", async () => {
    const s = await scene(4);
    const [ko] = await createStages(s.auth, s.divisionId, CreateStages.parse([{ seq: 1, kind: "knockout", name: "K", config: {} }]));
    await generateStageFixtures(s.auth, ko!.id);
    const before = await stored(s.divisionId, ko!.id);
    await expect(patchDoubleElimStage(s.auth, ko!.id, { bracketReset: true })).rejects.toMatchObject({ status: 422, code: "STAGE_NOT_DOUBLE_ELIM" });
    expect(await stored(s.divisionId, ko!.id)).toEqual(before);
    await expect(patchDoubleElimStage(s.auth, randomUUID(), { bracketReset: true })).rejects.toMatchObject({ status: 404 });
  });
});

// ─── another sport: the whole registry ────────────────────────────────────────────────────────────────────────────────────

describe("X-DE-9 every sport", () => {
  it.skipIf(!HAS_DB)("the sequence on -> off -> on -> locked runs over the whole registry (the flip reads no sport field)", async () => {
    let steps = 0;
    const sports = await forEachSportAsync(async ({ key, module: sportModule }) => {
      const variant = Object.keys(sportModule.variants)[0];
      if (variant === undefined) throw new Error(`${key} declares no variant`);
      const s = await seedBracket({ sport: key, variant: declaredVariant(key, variant), stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
      await expectSetting(s.stageId, true, `${key}: as drawn`);
      await flip(s, false);
      await expectSetting(s.stageId, false, `${key}: off`);
      await flip(s, true);
      await expectSetting(s.stageId, true, `${key}: on again`);
      steps += 3;
      // GF1 settled by a walkover over the away side's finalists (sport-blind): the lock holds in every sport
      for (let guard = 0; guard < 40; guard++) {
        const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && notGfOrReset(r));
        if (next === undefined) break;
        await post(s.auth, next.id, "core.forfeit", { by: next.away_entrant_id!, reason: "walkover" });
      }
      const ch = await champions(s.stageId);
      await post(s.auth, byKey(await rowsOf(s.stageId), "gf").id, "core.forfeit", { by: ch.lb, reason: "walkover" });
      await expect(flip(s, false), `${key}: GF1 settled`).rejects.toMatchObject({ status: 422, code: "RESET_SETTING_LOCKED" });
      steps++;
    });
    expect(sports, "the registry's whole size").toBe(builtinModules.length);
    expect(steps, "steps checked: 4 per sport").toBe(builtinModules.length * 4);
  }, 900_000);
});

// ─── 3. history: no ledger row, Undo never claims a flip, and every step keeps the rows in agreement with the setting ──────

/** Every row of the division that holds an edge pointing at a row that does not exist: must always be none. */
async function danglingEdges(divisionId: string): Promise<number> {
  const [r] = await sql<{ n: number }[]>`
    select count(*)::int as n from fixtures f
     where f.division_id = ${divisionId}
       and ((f.winner_to_fixture is not null and not exists (select 1 from fixtures t where t.id = f.winner_to_fixture))
         or (f.loser_to_fixture is not null and not exists (select 1 from fixtures t where t.id = f.loser_to_fixture)))`;
  return r!.n;
}
const countOf = async (stageId: string) => (await rowsOf(stageId)).length;
const scheduledAt = async (id: string) =>
  (await sql<{ at: string | null }[]>`select to_char(scheduled_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at from fixtures where id = ${id}`)[0]!.at;
const ledgerOf = (divisionId: string) => sql<{ seq: number; type: string }[]>`select seq, type from division_events where division_id = ${divisionId} order by seq`;
/** What the Undo control targets: the newest undoable, not-yet-undone row of the history read (`undoable && !undone`). */
const undoTarget = async (auth: AuthCtx, divisionId: string) => {
  const h = await divisionHistory(auth, divisionId);
  return { watermark: h.watermark, head: h.events.find((e) => e.undoable && !e.undone)?.type ?? null, listed: h.events.map((e) => [e.seq, e.type, e.undoable, e.undone]) };
};

describe("X-DE-9 a flip writes no ledger row, and Undo never claims it", () => {
  it.skipIf(!HAS_DB)("after Generate and one ordinary edit E: the flip leaves the history read as it was; Undo reverses E and leaves the flip standing; Redo re-applies E (4 assertions)", async () => {
    const s = await deStage(4);
    const target = (await rowsOf(s.stageId)).find((r) => r.ext_key === "wb-r1-i0" || (r.ext_key?.startsWith("wb-") && r.status === "scheduled"))!;
    expect(await scheduledAt(target.id), "premise: E's line starts unscheduled").toBeNull();
    const at = "2031-02-03T10:00:00.000Z";
    await moveFixture(s.auth, target.id, { scheduled_at: at });
    const before = await undoTarget(s.auth, s.divisionId);
    expect(before.head, "premise: Undo is aimed at E, a schedule edit").toBe("schedule_edited");
    const ledgerBefore = await ledgerOf(s.divisionId);

    await flip(s, false);

    // (a) no ledger row, none that names the reset
    const ledgerAfter = await ledgerOf(s.divisionId);
    expect(ledgerAfter, "(a) the ledger is exactly as it was").toEqual(ledgerBefore);
    expect(ledgerAfter.filter((r) => /reset/i.test(r.type)).length, "(a) no row's type names the reset").toBe(0);
    // (b) the Undo control shows exactly what it showed before the flip
    expect(await undoTarget(s.auth, s.divisionId), "(b)").toEqual(before);
    // (c) Undo reverses E and leaves the flip standing
    expect((await undoDivision(s.auth, s.divisionId)).applied.type, "(c) Undo inverted E").toBe("schedule_edited");
    expect(await scheduledAt(target.id), "(c) E is reversed").toBeNull();
    await expectSetting(s.stageId, false, "(c) the flip stands after the Undo");
    // (d) Redo re-applies E
    expect((await redoDivision(s.auth, s.divisionId)).applied.type, "(d)").toBe("schedule_edited");
    expect(await scheduledAt(target.id), "(d) E is back").toBe(at);
    await expectSetting(s.stageId, false, "(d) the flip stands after the Redo");
  });

  it.skipIf(!HAS_DB)("Undo of an edit made to the reset row a flip deleted: offered, a no-op for the missing row, no error, and no reset reappears (R8; accepted)", async () => {
    const s = await deStage(4);
    const reset = (await resetRows(s.stageId))[0]!.id;
    await moveFixture(s.auth, reset, { scheduled_at: "2031-02-03T10:00:00.000Z" });
    const before = await undoTarget(s.auth, s.divisionId);
    expect(before.head, "premise: the edit on the reset is the Undo target").toBe("schedule_edited");
    await flip(s, false);
    expect(await resetRows(s.stageId), "premise: the flip deleted the row E was about").toHaveLength(0);
    expect(await undoTarget(s.auth, s.divisionId), "the control still offers E").toEqual(before);
    const stepped = await undoDivision(s.auth, s.divisionId);
    expect(stepped.applied.type).toBe("schedule_edited");
    expect(stepped.watermark, "the watermark moved as any step moves it").not.toBe(before.watermark);
    expect(await resetRows(s.stageId), "no reset row reappears over the setting").toHaveLength(0);
    await expectSetting(s.stageId, false, "after the Undo");
    await redoDivision(s.auth, s.divisionId);
    expect(await resetRows(s.stageId), "nor after the Redo").toHaveLength(0);
    expect(await danglingEdges(s.divisionId), "no edge points at a deleted row").toBe(0);
  });
});

describe("X-DE-9 history steps keep the rows in agreement with the setting", () => {
  it.skipIf(!HAS_DB)("Generate with the setting off, flip on, Undo the Generate: no orphan reset; Redo draws the bracket WITH a wired reset", async () => {
    const s = await deStage(4, { config: { bracketReset: false } });
    const generated = await countOf(s.stageId);
    expect(generated, "premise: the bracket is drawn").toBeGreaterThan(0);
    expect((await resetRows(s.stageId)).length, "premise: drawn with the setting off").toBe(0);
    const on = await flip(s, true);
    const insertedId = on.reset_fixture_id!;
    expect(await resetRows(s.stageId), "the reset is present before the Undo (a NEW id, outside the Generate's own)").toEqual([{ id: insertedId }]);
    expect(await countOf(s.stageId), "premise: the stage holds the bracket and the reset").toBe(generated + 1);

    expect((await undoDivision(s.auth, s.divisionId)).applied.type).toBe("fixtures_cleared");
    expect(await countOf(s.stageId), "the stage is empty: the reset went with the bracket").toBe(0);
    expect(await danglingEdges(s.divisionId), "no edge points at a deleted row").toBe(0);

    await redoDivision(s.auth, s.divisionId);
    expect(await countOf(s.stageId), "Redo drew the bracket again").toBe(generated + 1);
    await expectSetting(s.stageId, true, "after the Redo (the stored setting is on)");
  });

  for (const route of ["Generate", "Rebuild then Generate's Undo"] as const) {
    it.skipIf(!HAS_DB)(`Clear (${route}), flip off, Undo the Clear: the snapshot's reset does not come back over the setting`, async () => {
      const s = await scene(4);
      const [main] = await createStages(s.auth, s.divisionId, CreateStages.parse([DE_DRAFT({ bracketReset: true })]));
      const [later] = await createStages(s.auth, s.divisionId, CreateStages.parse([{ seq: 2, kind: "league", name: "Later", config: {} }]));
      await generateStageFixtures(s.auth, main!.id);
      if (route !== "Generate") await rebuildStageFixtures(s.auth, main!.id);
      const generated = await countOf(main!.id);
      expect((await resetRows(main!.id)).length, "premise: the snapshot will hold the reset").toBe(1);
      // the recipe of history-restore-fidelity: a save point, the Undo of the generation, a later edit, then the restore
      const checkpoint = await createCheckpoint(s.auth, s.divisionId, "generated");
      expect((await undoDivision(s.auth, s.divisionId)).applied.type).toBe("fixtures_cleared");
      expect(await countOf(main!.id), "premise: the Undo cleared the stage").toBe(0);
      await generateStageFixtures(s.auth, later!.id);
      // the flip, before Generate (no lines): only the config changes
      expect(await flip({ auth: s.auth, stageId: main!.id }, false)).toMatchObject({ changed: true, reset_fixture_id: null });
      expect(await restoreCheckpoint(s.auth, s.divisionId, checkpoint.id, true)).toMatchObject({ steps: 2 });
      const [last] = await sql<{ type: string; has_snapshot: boolean }[]>`select type, payload ? 'fixtures' as has_snapshot from division_events where division_id = ${s.divisionId} order by seq desc limit 1`;
      expect(last, "premise: the restore went through the snapshot's raw re-insert").toEqual({ type: "fixtures_generated", has_snapshot: true });

      expect(await countOf(main!.id), "the bracket is back, minus the reset the setting turned off").toBe(generated - 1);
      expect(await resetRows(main!.id), "no gf-reset row").toHaveLength(0);
      const w = await wiringOf(main!.id);
      expect([w.wf, w.ws, w.lf, w.ls], "GF1's edges are null").toEqual([null, null, null, null]);
      expect(await danglingEdges(s.divisionId)).toBe(0);
    });
  }

  it.skipIf(!HAS_DB)("the mirror: Generate with the setting off, Clear, flip on, Undo the Clear: a wired reset exists", async () => {
    const s = await scene(4);
    const [main] = await createStages(s.auth, s.divisionId, CreateStages.parse([DE_DRAFT({ bracketReset: false })]));
    const [later] = await createStages(s.auth, s.divisionId, CreateStages.parse([{ seq: 2, kind: "league", name: "Later", config: {} }]));
    await generateStageFixtures(s.auth, main!.id);
    const generated = await countOf(main!.id);
    expect((await resetRows(main!.id)).length, "premise: the snapshot holds no reset").toBe(0);
    const checkpoint = await createCheckpoint(s.auth, s.divisionId, "generated");
    await undoDivision(s.auth, s.divisionId);
    await generateStageFixtures(s.auth, later!.id);
    await flip({ auth: s.auth, stageId: main!.id }, true);
    expect(await restoreCheckpoint(s.auth, s.divisionId, checkpoint.id, true)).toMatchObject({ steps: 2 });
    expect(await countOf(main!.id), "the bracket is back plus the reset the setting turned on").toBe(generated + 1);
    await expectSetting(main!.id, true, "after the restore");
  });

  // The removal's two guards, each ALONE (a form guard and a result guard that cover for each other are each untested): the row each one spares is the one the
  // OTHER lets through, so each case is rigged to pass one guard and trip only the other. The stored setting is turned off by hand: a flip cannot reach either shape
  // (the lock refuses it), a history step over a stale setting can.
  it.skipIf(!HAS_DB)("with the setting off, an OWED reset (seated, no result yet) is never deleted by a step: the form guard, alone", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    await playToGf1(s);
    await decideGf1(s, "lb");
    const [owed] = await resetRows(s.stageId);
    expect(owed, "premise: the losers' champion won GF1, so the reset stands").toBeDefined();
    const [row] = await sql<{ status: string; home_entrant_id: string | null; away_entrant_id: string | null }[]>`select status, home_entrant_id, away_entrant_id from fixtures where id = ${owed!.id}`;
    expect([row!.status, row!.home_entrant_id !== null, row!.away_entrant_id !== null], "premise: owed = scheduled, both finalists seated, nothing played").toEqual(["scheduled", true, true]);
    await sql`update stages set config = config || ${sql.json({ bracketReset: false } as never)} where id = ${s.stageId}`;
    await withTenant(s.auth.orgId, (tx) => applyResetSetting(tx, s.stageId));
    expect(await resetRows(s.stageId), "the owed reset stands").toEqual([owed]);
  });

  it.skipIf(!HAS_DB)("with the setting off, an 'if needed' reset that already holds EVIDENCE of play is never deleted by a step: the result guard, alone", async () => {
    const s = await deStage(4);
    const [reset] = await resetRows(s.stageId);
    await sql`update stages set config = config || ${sql.json({ bracketReset: false } as never)} where id = ${s.stageId}`;
    // an unseated, scheduled, outcome-less row (the form guard passes it) that nevertheless carries a frozen config snapshot (the result guard's evidence)
    await sql`update fixtures set config_snapshot = ${sql.json({} as never)} where id = ${reset!.id}`;
    await withTenant(s.auth.orgId, (tx) => applyResetSetting(tx, s.stageId));
    expect(await resetRows(s.stageId), "the row with evidence stands").toEqual([reset]);
    // and the control: the same row without the evidence is the unplayed reset a step DOES remove
    await sql`update fixtures set config_snapshot = null where id = ${reset!.id}`;
    await withTenant(s.auth.orgId, (tx) => applyResetSetting(tx, s.stageId));
    expect(await resetRows(s.stageId), "without the evidence it goes").toHaveLength(0);
    expect(await danglingEdges(s.divisionId), "and GF1's edges went with it").toBe(0);
  });

  it.skipIf(!HAS_DB)("with the setting on, a reset GF1 does not feed is wired when GF1's edges are bare, and a GF1 wired by one edge only is refused by name", async () => {
    const s = await deStage(4);
    const w = await wiringOf(s.stageId);
    await sql`update fixtures set winner_to_fixture = null, winner_to_slot = null, loser_to_fixture = null, loser_to_slot = null where id = ${w.gf}`;
    const wired = await withTenant(s.auth.orgId, (tx) => applyResetSetting(tx, s.stageId));
    expect(wired.changed, "the bare edges were written").toBe(true);
    await expectSetting(s.stageId, true, "after the rewire");
    await sql`update fixtures set loser_to_fixture = null, loser_to_slot = null where id = ${w.gf}`;
    await expect(withTenant(s.auth.orgId, (tx) => applyResetSetting(tx, s.stageId))).rejects.toMatchObject({ code: "CONFIG_INVALID" });
    const [gf] = await sql<{ wf: string | null; lf: string | null }[]>`select winner_to_fixture as wf, loser_to_fixture as lf from fixtures where id = ${w.gf}`;
    expect([gf!.wf, gf!.lf], "the refusal wrote nothing: the half-wiring is as it was").toEqual([w.reset, null]);
  });

  it.skipIf(!HAS_DB)("a stage STORED with no bracketReset key stays a single match through Generate, Undo and Redo: a step never applies the setting on read", async () => {
    // the stage a build before this one created: no key. `createStages` now writes `true`, so the legacy shape is made by hand.
    const s = await deStage(4, { generate: false });
    await sql`update stages set config = config - 'bracketReset' where id = ${s.stageId}`;
    expect(await configOf(s.stageId), "premise: no key stored").not.toHaveProperty("bracketReset");
    await generateStageFixtures(s.auth, s.stageId);
    const generated = await countOf(s.stageId);
    expect(generated, "premise: the bracket is drawn").toBeGreaterThan(0);
    expect(await resetRows(s.stageId), "drawn with no reset").toHaveLength(0);
    expect((await undoDivision(s.auth, s.divisionId)).applied.type).toBe("fixtures_cleared");
    expect(await resetRows(s.stageId), "after the Undo").toHaveLength(0);
    await redoDivision(s.auth, s.divisionId);
    expect(await countOf(s.stageId), "Redo drew the same bracket again").toBe(generated);
    expect(await resetRows(s.stageId), "after the Redo (a step ran applyResetSetting over the regenerated rows)").toHaveLength(0);
    expect(await configOf(s.stageId), "and the step wrote no key").not.toHaveProperty("bracketReset");
    // a step over the rows that STAND (a schedule edit, undone and redone): the one place `applyResetSetting` meets a drawn stage with no key
    // (Redo of a Generate regenerates after the step's transaction, so the cases above never reach it with rows in place)
    const target = (await rowsOf(s.stageId)).find((r) => r.ext_key?.startsWith("wb-") && r.status === "scheduled")!;
    await moveFixture(s.auth, target.id, { scheduled_at: "2031-02-03T10:00:00.000Z" });
    expect((await undoDivision(s.auth, s.divisionId)).applied.type, "premise: the Undo reversed the schedule edit").toBe("schedule_edited");
    expect(await resetRows(s.stageId), "after an Undo over standing rows").toHaveLength(0);
    expect((await redoDivision(s.auth, s.divisionId)).applied.type, "premise: the Redo re-applied it").toBe("schedule_edited");
    expect(await resetRows(s.stageId), "after a Redo over standing rows").toHaveLength(0);
    expect(await configOf(s.stageId), "still no key").not.toHaveProperty("bracketReset");
  });

  it.skipIf(!HAS_DB)("an orphan reset that holds a result is never destroyed by a step (a guard, reached): only the unplayed one goes", async () => {
    const s = await deStage(4);
    const w = await wiringOf(s.stageId);
    // a played reset whose grand final is gone: the shape no product path writes, written by hand to reach the guard
    await sql`update fixtures set status = 'decided', outcome = ${sql.json({ kind: "win", winner: null } as never)} where id = ${w.reset!}`;
    await sql`update fixtures set winner_to_fixture = null, loser_to_fixture = null where id = ${w.gf}`;
    await sql`delete from fixtures where id = ${w.gf}`;
    const result = await withTenant(s.auth.orgId, (tx) => applyResetSetting(tx, s.stageId));
    expect(result.changed, "nothing written over a result").toBe(false);
    expect(await resetRows(s.stageId), "the played reset stands").toHaveLength(1);
  });

  it.skipIf(!HAS_DB)("applyResetSetting is idempotent and writes nothing on a stage in agreement, a stage with no lines or another kind (the empty cases)", async () => {
    const s = await deStage(4);
    const run = (stageId: string) => withTenant(s.auth.orgId, (tx) => applyResetSetting(tx, stageId));
    const before = await stored(s.divisionId, s.stageId);
    expect(await run(s.stageId)).toMatchObject({ changed: false, releasedSlot: null, insertedId: null, touchedIds: [] });
    expect(await stored(s.divisionId, s.stageId), "a stage in agreement is left as it is (every xmin)").toEqual(before);
    const empty = await deStage(4, { generate: false });
    expect(await run(empty.stageId)).toMatchObject({ changed: false, touchedIds: [] });
    const t = await scene(4);
    const [ko] = await createStages(t.auth, t.divisionId, CreateStages.parse([{ seq: 1, kind: "knockout", name: "K", config: {} }]));
    await generateStageFixtures(t.auth, ko!.id);
    const koBefore = await stored(t.divisionId, ko!.id);
    expect(await withTenant(t.auth.orgId, (tx) => applyResetSetting(tx, ko!.id))).toMatchObject({ changed: false });
    expect(await stored(t.divisionId, ko!.id)).toEqual(koBefore);
  });
});

// ─── 4. the route ──────────────────────────────────────────────────────────────────────────────────────────────────────

describe("X-DE-9 the route accepts { bracketReset }", () => {
  const call = async (stageId: string, auth: AuthCtx, body: unknown) => {
    authDoor.current = auth as never;
    const res = await stagePatch(
      new Request(`http://localhost/api/v1/stages/${stageId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: Promise.resolve({ id: stageId }) },
    );
    return { status: res.status, json: (await res.json()) as { ok: boolean; data?: Record<string, unknown>; error?: { code: string } } };
  };

  it.skipIf(!HAS_DB)("5 body shapes: 200 on a double elimination (differential: today 400, the body fails both strict arms); STAGE_NOT_DOUBLE_ELIM on a knockout; { thirdPlace } on a double elimination is STAGE_NOT_KNOCKOUT; a mixed body and a string are 400", async () => {
    const s = await deStage(4);
    const ok = await call(s.stageId, s.auth, { bracketReset: false });
    expect([ok.status, ok.json.ok], "1. { bracketReset } on a double elimination").toEqual([200, true]);
    expect(ok.json.data).toMatchObject({ changed: true, reset_fixture_id: null, released_slot: null });
    expect((ok.json.data!.stage as { config: { bracketReset: boolean } }).config.bracketReset).toBe(false);
    await expectSetting(s.stageId, false, "the route flipped the setting");

    const t = await scene(4);
    const [ko] = await createStages(t.auth, t.divisionId, CreateStages.parse([{ seq: 1, kind: "knockout", name: "K", config: {} }]));
    const onKnockout = await call(ko!.id, t.auth, { bracketReset: true });
    expect([onKnockout.status, onKnockout.json.error?.code], "2. a knockout").toEqual([422, "STAGE_NOT_DOUBLE_ELIM"]);

    const third = await call(s.stageId, s.auth, { thirdPlace: "shared" });
    expect([third.status, third.json.error?.code], "3. { thirdPlace } on a double elimination").toEqual([422, "STAGE_NOT_KNOCKOUT"]);

    const mixed = await call(s.stageId, s.auth, { bracketReset: true, thirdPlace: "shared" });
    expect(mixed.status, "4. mixed keys").toBe(400);
    const text = await call(s.stageId, s.auth, { bracketReset: "yes" });
    expect(text.status, "5. a string").toBe(400);
    await expectSetting(s.stageId, false, "the refused bodies wrote nothing");
  });

  it.skipIf(!HAS_DB)("a locked flip answers 422 RESET_SETTING_LOCKED through the envelope, with the table's sentence", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    await playToGf1(s);
    await decideGf1(s, "wb");
    const res = await call(s.stageId, s.auth, { bracketReset: false });
    expect([res.status, res.json.error?.code]).toEqual([422, "RESET_SETTING_LOCKED"]);
    expect((res.json.error as { message?: string }).message).toBe(DOUBLE_ELIM_REFUSALS.RESET_SETTING_LOCKED.en);
  });
});
