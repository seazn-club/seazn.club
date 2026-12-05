// W7a Task 3 (RB7-R1, R2, R3/S5, R4): the server refuses americano and mexicano where they cannot be played - a division
// with no individual players (the 10 C9 cells: five team-only sports x two formats; a division narrowed to pairs), chess on
// the template path, and a generic division that records only a winner - at every door (create, the Format dialog's
// replace, the template path, Generate for a stage stored before the refusal, the division save, the stage-rules save),
// and BEFORE the paid gate, so a format the product refuses is never an upgrade prompt.
//
// Expected sports come from the engine's own entrant models (`effectiveEntrantModel` over each module's declaration), never
// a list typed here; the count of cells is the rulebook's (RB7-R1 names five sports, x americano and mexicano = 10).
// Real Postgres required; each test skips without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { CHESS_INDIVIDUAL_ONLY, CHESS_SPORT_KEY, PAIR_MINTING_STAGE_KINDS } from "@/lib/chess-individual-only";
import { PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE, PAIR_FORMAT_REFUSALS } from "@/lib/pair-format-rule";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { CompetitionTemplate } from "@/server/templates/schema";
import { createCompetition } from "../competitions";
import { createDivision, patchDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { putStageRules } from "../stage-rules";
import { createStages, generateStageFixtures, replaceStages } from "../stages";
import { instantiateTemplate } from "../templates";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

const AMERICANO = PAIR_MINTING_STAGE_KINDS[0]!;
const MODES = ["americano", "mexicano"] as const;
const WIN_LOSS = { resultMode: "win_loss", allowDraws: false, points: { w: 3, d: 1, l: 0 }, progressScore: false };

async function org(opts: { deny?: string } = {}): Promise<AuthCtx> {
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  if (opts.deny !== undefined) {
    // A DENY override beats the plan: the one lever that withholds a feature a plan grants.
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${auth.orgId}, ${opts.deny}, false, 'test')
      on conflict (org_id, feature_key) do update set bool_value = false`;
  }
  await invalidateOrgEntitlements(auth.orgId);
  return auth;
}

async function division(auth: AuthCtx, sport: string, variant: string, config: Record<string, unknown> = {}): Promise<string> {
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Pf " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  const d = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + randomUUID().slice(0, 6), sport_key: sport, variant_key: variant, config } as never);
  return d.id;
}

const americano = (mode: (typeof MODES)[number] = "americano", config: Record<string, unknown> = {}) =>
  ({ seq: 1, kind: AMERICANO as never, name: mode, config: { mode, courtCount: 2, rounds: 3, ...config }, progression: null });
const league = (seq = 1) => ({ seq, kind: "league" as const, name: `L${seq}`, config: {}, progression: null });

const stagesOf = async (divisionId: string) =>
  sql<{ id: string; kind: string }[]>`select id, kind from stages where division_id = ${divisionId} order by seq`;

async function refusal(p: Promise<unknown>): Promise<{ status?: number; code?: string; featureKey?: string; takes?: unknown; message: string }> {
  try {
    await p;
  } catch (e) {
    const err = e as { status?: number; code?: string; featureKey?: string; extra?: { takes?: unknown }; message: string };
    return { status: err.status, code: err.code, featureKey: err.featureKey, takes: err.extra?.takes, message: err.message };
  }
  throw new Error("expected a refusal, the call succeeded");
}

async function seedEntrants(auth: AuthCtx, divisionId: string, kind: "team" | "individual", n = 8): Promise<void> {
  const persons: string[] = [];
  for (let i = 0; i < n; i++) {
    const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"Pf " + (i + 1)}, ${sql.json({})}) returning id`;
    persons.push(p!.id);
  }
  await createEntrants(auth, divisionId, persons.map((person_id, i) => ({ kind, display_name: `E${i + 1}`, seed: i + 1, members: [{ person_id, is_captain: false, roles: [] }] })) as never);
}

/** A stage stored the way one could be before this refusal existed: a raw insert, past every door. */
async function rawAmericano(divisionId: string, config: Record<string, unknown> = {}): Promise<string> {
  const [s] = await sql<{ id: string }[]>`
    insert into stages (division_id, seq, kind, name, config)
    values (${divisionId}, 9, ${AMERICANO}, 'Legacy', ${sql.json({ mode: "americano", courtCount: 2, rounds: 3, ...config })}) returning id`;
  return s!.id;
}

function template(sportKey: string, variantKey: string, entrantKind: "team" | "individual", cfgOverrides?: Record<string, unknown>): CompetitionTemplate {
  return {
    key: "test-synthetic",
    version: 1,
    i18n: { nameKey: "templates.slam128.name", descriptionKey: "templates.slam128.desc" },
    divisions: [{
      i18nNameKey: "templates.slam128.div.main",
      sportKey,
      variantKey,
      entrantKind,
      entrantCount: 8,
      ...(cfgOverrides ? { cfgOverrides } : {}),
      stages: [{ i18nNameKey: "templates.stage.mainDraw", kind: AMERICANO, config: { mode: "americano", courtCount: 2, rounds: 3 } }],
    }],
  } as CompetitionTemplate;
}

const competitionsOf = async (orgId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from competitions where org_id = ${orgId}`)[0]!.n;

/** The sports whose engine entrant model holds no individual (the C9 sports), with a variant each: read off the registry. */
async function teamOnlySports(): Promise<{ key: string; variant: string }[]> {
  const out: { key: string; variant: string }[] = [];
  await forEachSportAsync(({ key, module }) => {
    if (key === CHESS_SPORT_KEY) return;
    if (!effectiveEntrantModel(module.entrantModel ?? null, null).kinds.includes("individual")) out.push({ key, variant: Object.keys(module.variants)[0]! });
  });
  return out;
}

/** The generic variant whose result mode is win_loss, and the one that scores: read off the registry. */
async function genericVariants(): Promise<{ winLoss: string; score: string }> {
  let winLoss: string | undefined;
  let score: string | undefined;
  await forEachSportAsync(({ key, module }) => {
    for (const [vk, v] of Object.entries(module.variants)) {
      const mode = (v as { resultMode?: unknown }).resultMode;
      if (mode === "win_loss") winLoss = `${key}/${vk}`;
      if (mode === "score") score = `${key}/${vk}`;
    }
  });
  expect(winLoss, "premise: a module declares a win_loss variant").toBeDefined();
  expect(score, "premise: the same module declares a score variant").toBeDefined();
  expect(winLoss!.split("/")[0]).toBe(score!.split("/")[0]);
  return { winLoss: winLoss!.split("/")[1]!, score: score!.split("/")[1]! };
}

describe("RB7 pair-format refusals (W7a Task 3)", () => {
  it.skipIf(!HAS_DB)("RB7-R1 createStages refuses americano and mexicano on each team-only sport, by name", async () => {
    // differential: today 201 (task-1 obs 4: football americano accepted, 6 fixtures).
    const auth = await org();
    const sports = await teamOnlySports();
    let checked = 0;
    for (const { key, variant } of sports) {
      for (const mode of MODES) {
        const divisionId = await division(auth, key, variant);
        const r = await refusal(createStages(auth, divisionId, americano(mode)));
        expect(r, `${key} ${mode}`).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
        expect(await stagesOf(divisionId), `${key} ${mode}: no stage row`).toEqual([]);
        // R27: a second call answers the same refusal.
        if (checked === 0) expect(await refusal(createStages(auth, divisionId, americano(mode)))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
        checked++;
      }
    }
    expect(checked).toBe(sports.length * MODES.length);
    // RB7-R1 names five sports (football, cricket, volleyball, icehockey, hockey) x two formats.
    expect(checked).toBe(10);
  });

  it.skipIf(!HAS_DB)("RB7-R1 the refusal answers before the paid gate: an org denied formats.advanced is told 422, never 402", async () => {
    // differential: today 402 "Plan upgrade required: formats.advanced" (task-1 obs 5b, on the template path).
    const auth = await org({ deny: "formats.advanced" });
    const [{ key, variant }] = await teamOnlySports();
    const divisionId = await division(auth, key!, variant!);
    expect(await refusal(createStages(auth, divisionId, americano()))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
    // The positive pair: a sport that plays americano is still told 402 here (the gate stands).
    const { score } = await genericVariants();
    const playable = await division(auth, "generic", score, GENERIC_CONFIG);
    expect(await refusal(createStages(auth, playable, americano()))).toMatchObject({ status: 402, featureKey: "formats.advanced" });
  });

  it.skipIf(!HAS_DB)("RB7-R1 replaceStages refuses the same before its delete: the original stages stand", async () => {
    const auth = await org({ deny: "formats.advanced" });
    const [{ key, variant }] = await teamOnlySports();
    const divisionId = await division(auth, key!, variant!);
    await createStages(auth, divisionId, [league(1)]);
    const before = await stagesOf(divisionId);
    expect(before.length, "premise: a stage graph to lose").toBe(1);
    expect(await refusal(replaceStages(auth, divisionId, [americano("mexicano")]))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
    expect(await stagesOf(divisionId)).toEqual(before);
  });

  it.skipIf(!HAS_DB)("RB7-R1 a template carrying americano on football is refused; no competition row exists after", async () => {
    // differential: today the template creates the competition with an americano stage (task-1 obs 4b).
    const [{ key, variant }] = await teamOnlySports();
    for (const deny of [undefined, "formats.advanced"]) {
      const auth = await org({ deny });
      const r = await refusal(instantiateTemplate(auth, template(key!, variant!, "team"), { name: "Pf tpl " + randomUUID().slice(0, 6), ends_on: "2030-12-31" }));
      expect(r, `deny=${deny}`).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
      expect(await competitionsOf(auth.orgId), `deny=${deny}: nothing written`).toBe(0);
    }
  });

  it.skipIf(!HAS_DB)("RB7-R1 Generate refuses a team americano stored before the refusal", async () => {
    // differential: today Generate writes 6 fixtures over 8 teams (task-1 obs 4a).
    const auth = await org();
    const [{ key, variant }] = await teamOnlySports();
    const divisionId = await division(auth, key!, variant!);
    await seedEntrants(auth, divisionId, "team");
    const stageId = await rawAmericano(divisionId);
    expect(await refusal(generateStageFixtures(auth, stageId))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
    const [{ n: fixtures }] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${stageId}`;
    const [{ n: pairs }] = await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${divisionId} and kind = 'pair'`;
    expect({ fixtures, pairs }, "nothing written: no fixture, no minted pair").toEqual({ fixtures: 0, pairs: 0 });
  });

  it.skipIf(!HAS_DB)("RB7-R1 a Pairs division of badminton is refused; an Individuals one is created", async () => {
    // differential: today 201 for the Pairs division (the builder refuses it; the server did not).
    const auth = await org();
    const pairs = await division(auth, "badminton", "short", { entrants: { kinds: ["pair"], defaultKind: "pair" } });
    expect(await refusal(createStages(auth, pairs, americano()))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
    const individuals = await division(auth, "badminton", "short", { entrants: { kinds: ["individual"], defaultKind: "individual" } });
    const [created] = await createStages(auth, individuals, americano("mexicano"));
    expect(created?.kind).toBe(AMERICANO);
  });

  it.skipIf(!HAS_DB)("RB7-R2 a template carrying americano on boardgame is refused CHESS_INDIVIDUAL_ONLY before any insert", async () => {
    // differential: today refused only at Generate (allowed org), and 402 in a denied org (task-1 obs 5a, 5b).
    for (const deny of [undefined, "formats.advanced"]) {
      const auth = await org({ deny });
      const r = await refusal(instantiateTemplate(auth, template(CHESS_SPORT_KEY, "classical", "individual"), { name: "Pf chess " + randomUUID().slice(0, 6), ends_on: "2030-12-31" }));
      expect(r, `deny=${deny}`).toMatchObject({ status: 422, code: CHESS_INDIVIDUAL_ONLY });
      expect(await competitionsOf(auth.orgId), `deny=${deny}: nothing written`).toBe(0);
    }
  });

  it.skipIf(!HAS_DB)("RB7-S5 americano on a generic win_loss division is refused PAIR_FORMAT_NEEDS_SCORE at create, replace, template and Generate; the score variant is created", async () => {
    // differential: today createStages and Generate accept it, and the first score is refused INVALID_EVENT (task-1 obs 6).
    const { winLoss, score } = await genericVariants();
    const auth = await org();
    // create
    const created = await division(auth, "generic", winLoss, WIN_LOSS);
    expect(await refusal(createStages(auth, created, americano()))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
    expect(await stagesOf(created)).toEqual([]);
    // replace
    const replaced = await division(auth, "generic", winLoss, WIN_LOSS);
    await createStages(auth, replaced, [league(1)]);
    const before = await stagesOf(replaced);
    expect(await refusal(replaceStages(auth, replaced, [americano("mexicano")]))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
    expect(await stagesOf(replaced)).toEqual(before);
    // template
    const tplOrg = await org({ deny: "formats.advanced" });
    const t = await refusal(instantiateTemplate(tplOrg, template("generic", winLoss, "individual"), { name: "Pf wl " + randomUUID().slice(0, 6), ends_on: "2030-12-31" }));
    expect(t).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
    expect(await competitionsOf(tplOrg.orgId)).toBe(0);
    // Generate, over a stage stored before the refusal
    const legacy = await division(auth, "generic", winLoss, WIN_LOSS);
    await seedEntrants(auth, legacy, "individual");
    const stageId = await rawAmericano(legacy);
    expect(await refusal(generateStageFixtures(auth, stageId))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
    // the positive pair: the score variant takes it
    const scoring = await division(auth, "generic", score, GENERIC_CONFIG);
    const [ok] = await createStages(auth, scoring, americano());
    expect(ok?.kind).toBe(AMERICANO);
  });

  it.skipIf(!HAS_DB)("RB7-S5 a stage's own Score rules make a win_loss division's americano playable; a stage-rules save to win_loss is refused", async () => {
    // generic declares resultMode stage-scoped: the stage's own rule is what its matches record under (no over-refusal).
    const { winLoss, score } = await genericVariants();
    const auth = await org();
    const wl = await division(auth, "generic", winLoss, WIN_LOSS);
    const [own] = await createStages(auth, wl, americano("americano", { rules: { resultMode: "score" } }));
    expect(own?.kind).toBe(AMERICANO);
    const sc = await division(auth, "generic", score, GENERIC_CONFIG);
    const [st] = await createStages(auth, sc, americano());
    expect(await refusal(putStageRules(auth, st!.id, { rules: { resultMode: "win_loss" } }))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
    const [{ rules }] = await sql<{ rules: unknown }[]>`select config -> 'rules' as rules from stages where id = ${st!.id}`;
    expect((rules as { resultMode?: unknown } | null)?.resultMode, "nothing written").toBeUndefined();
  });

  it.skipIf(!HAS_DB)("RB7-S5 the Format dialog's replace asks the rule the slot will CARRY, not only the body's: no wrong refusal, no wrong pass (fix wave item 2)", async () => {
    // The replace keeps a matched slot's stored rules under a body that names none (R-T12-4), so what the new stage records under is
    // the carried `resultMode`. The pair-format question was asked of the body alone.
    const { winLoss, score } = await genericVariants();
    const auth = await org();
    // (a) a win_loss division whose americano slot plays Score by its own rule: a re-Apply with a body that names no rules keeps it - not refused.
    const wl = await division(auth, "generic", winLoss, WIN_LOSS);
    await createStages(auth, wl, americano("americano", { rules: { resultMode: "score" } }));
    const [kept] = await replaceStages(auth, wl, [americano("mexicano")]);
    expect(kept?.kind).toBe(AMERICANO);
    const [{ rules }] = await sql<{ rules: { resultMode?: string } }[]>`select config -> 'rules' as rules from stages where id = ${kept!.id}`;
    expect(rules?.resultMode, "the carry rode").toBe("score");
    // (b) the other way: a score division whose slot (stored before any refusal) records win_loss: the re-Apply is refused, and the stages stand.
    const sc = await division(auth, "generic", score, GENERIC_CONFIG);
    const [legacy] = await createStages(auth, sc, americano());
    await sql`update stages set config = jsonb_set(config, '{rules}', ${sql.json({ resultMode: "win_loss" })}) where id = ${legacy!.id}`;
    expect(await refusal(replaceStages(auth, sc, [americano("mexicano")]))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
    expect((await stagesOf(sc)).map((s) => s.id)).toEqual([legacy!.id]);
    // (c) the body's own rule still wins over the carry.
    const [own] = await replaceStages(auth, sc, [americano("mexicano", { rules: { resultMode: "score" } })]);
    expect(own?.kind).toBe(AMERICANO);
  });

  it.skipIf(!HAS_DB)("RB7-S5 a division PATCH to win_loss with an americano stage is refused PAIR_FORMAT_NEEDS_SCORE", async () => {
    const { winLoss, score } = await genericVariants();
    const auth = await org();
    const divisionId = await division(auth, "generic", score, GENERIC_CONFIG);
    await createStages(auth, divisionId, americano());
    // by variant, and by the config key alone
    expect(await refusal(patchDivision(auth, divisionId, { variant_key: winLoss } as never))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
    expect(await refusal(patchDivision(auth, divisionId, { config: { ...GENERIC_CONFIG, resultMode: "win_loss" } } as never))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
    const [d] = await sql<{ variant_key: string; config: { resultMode?: string } }[]>`select variant_key, config from divisions where id = ${divisionId}`;
    expect({ variant: d!.variant_key, mode: d!.config.resultMode }).toEqual({ variant: score, mode: "score" });
    // The positive pair: the same save on a division with no americano stage lands.
    const plain = await division(auth, "generic", score, GENERIC_CONFIG);
    await createStages(auth, plain, [league(1)]);
    await patchDivision(auth, plain, { variant_key: winLoss } as never);
    const [p] = await sql<{ config: { resultMode?: string } }[]>`select config from divisions where id = ${plain}`;
    expect(p!.config.resultMode).toBe("win_loss");
  });

  it.skipIf(!HAS_DB)("RB7-S5 a stored refused stage does not hide a stage the division PATCH newly breaks (first-refusal masking; fix wave item 4)", async () => {
    const { winLoss, score } = await genericVariants();
    const auth = await org();
    const divisionId = await division(auth, "generic", score, GENERIC_CONFIG);
    // Stage 1 was stored before the refusal: its own Win/Loss rule on a Score division (refused today, already). Stage 2 is playable.
    const [one] = await createStages(auth, divisionId, americano());
    await sql`update stages set config = jsonb_set(config, '{rules}', ${sql.json({ resultMode: "win_loss" })}) where id = ${one!.id}`;
    await createStages(auth, divisionId, { ...americano("mexicano"), seq: 2 });
    // The save turns stage 2 to winner-only too: refused, though stage 1's refusal is unchanged and comes first.
    expect(await refusal(patchDivision(auth, divisionId, { variant_key: winLoss } as never))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
    const [d] = await sql<{ variant_key: string }[]>`select variant_key from divisions where id = ${divisionId}`;
    expect(d!.variant_key, "nothing written").toBe(score);
    // The positive pair: with ONLY the already-refused stage standing, the same save changes nothing for it and lands.
    const only = await division(auth, "generic", score, GENERIC_CONFIG);
    const [legacy] = await createStages(auth, only, americano());
    await sql`update stages set config = jsonb_set(config, '{rules}', ${sql.json({ resultMode: "win_loss" })}) where id = ${legacy!.id}`;
    await patchDivision(auth, only, { variant_key: winLoss } as never);
    const [o] = await sql<{ variant_key: string }[]>`select variant_key from divisions where id = ${only}`;
    expect(o!.variant_key).toBe(winLoss);
  });

  it.skipIf(!HAS_DB)("RB7-R1 a division PATCH narrowing Who plays to Pairs with an americano stage is refused PAIR_FORMAT_NEEDS_INDIVIDUALS", async () => {
    const auth = await org();
    const divisionId = await division(auth, "badminton", "short");
    await createStages(auth, divisionId, americano());
    const r = await refusal(patchDivision(auth, divisionId, { config: { entrants: { kinds: ["pair"], defaultKind: "pair" } } } as never));
    expect(r).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
    const [d] = await sql<{ entrants: unknown }[]>`select config -> 'entrants' as entrants from divisions where id = ${divisionId}`;
    expect(d!.entrants, "the override is not written").toBeNull();
  });

  it.skipIf(!HAS_DB)("RB7-R1 a division already holding a refused americano stage still saves: a rename with its config re-sent lands; narrowing a playable one is refused", async () => {
    // Class 13: Settings re-sends the whole config on every save, so a division stored before the refusal (task-1 obs 4: team
    // americano stages could be created) must not be refused for what it already is - only a save that CHANGES the answer is.
    const auth = await org();
    const [{ key, variant }] = await teamOnlySports();
    const legacy: { label: string; divisionId: string }[] = [
      { label: `${key} (team-only)`, divisionId: await division(auth, key!, variant!) },
      { label: "badminton Pairs", divisionId: await division(auth, "badminton", "short", { entrants: { kinds: ["pair"], defaultKind: "pair" } }) },
    ];
    for (const { label, divisionId } of legacy) {
      await rawAmericano(divisionId);
      const [before] = await sql<{ config: Record<string, unknown> }[]>`select config from divisions where id = ${divisionId}`;
      await patchDivision(auth, divisionId, { name: "Renamed " + label, config: before!.config } as never);
      const [after] = await sql<{ name: string; config: Record<string, unknown> }[]>`select name, config from divisions where id = ${divisionId}`;
      expect(after!.name, `${label}: the save landed`).toBe("Renamed " + label);
      expect(after!.config.entrants ?? null, `${label}: Who plays as stored`).toEqual(before!.config.entrants ?? null);
    }
    // The positive pair: the same kind of save that NARROWS a playable division to pairs is refused.
    const playable = await division(auth, "badminton", "short");
    await createStages(auth, playable, americano());
    expect(await refusal(patchDivision(auth, playable, { name: "Narrowed", config: { entrants: { kinds: ["pair"], defaultKind: "pair" } } } as never))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
  });

  it.skipIf(!HAS_DB)("RB7-S5 a winner-only americano stage stored before the refusal still saves its other rules; a switch to win_loss is refused", async () => {
    const { winLoss, score } = await genericVariants();
    const auth = await org();
    const legacy = await division(auth, "generic", winLoss, WIN_LOSS);
    const stageId = await rawAmericano(legacy);
    await putStageRules(auth, stageId, { rules: { allowDraws: true } });
    const [{ rules }] = await sql<{ rules: { allowDraws?: unknown } | null }[]>`select config -> 'rules' as rules from stages where id = ${stageId}`;
    expect(rules?.allowDraws, "the save landed").toBe(true);
    // The positive pair: a playable stage switched to win_loss by its own rules is refused.
    const playable = await division(auth, "generic", score, GENERIC_CONFIG);
    const [st] = await createStages(auth, playable, americano());
    expect(await refusal(putStageRules(auth, st!.id, { rules: { resultMode: "win_loss" } }))).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
  });

  it.skipIf(!HAS_DB)("RB7-R4 the individuals refusal names what the division takes: teams, or pairs", async () => {
    // Controller ruling (fix round 1): a Pairs division is never told it "takes teams".
    const auth = await org();
    const [{ key, variant }] = await teamOnlySports();
    const team = await refusal(createStages(auth, await division(auth, key!, variant!), americano()));
    const pairs = await refusal(createStages(auth, await division(auth, "badminton", "short", { entrants: { kinds: ["pair"], defaultKind: "pair" } }), americano()));
    expect(team).toMatchObject({ code: PAIR_FORMAT_NEEDS_INDIVIDUALS, takes: "teams" });
    expect(team.message).toMatch(/takes teams/);
    expect(pairs).toMatchObject({ code: PAIR_FORMAT_NEEDS_INDIVIDUALS, takes: "pairs" });
    expect(pairs.message).toMatch(/takes pairs/);
    expect(pairs.message).not.toMatch(/takes teams/);
  });

  it.skipIf(!HAS_DB)("RB7-S5 a PATCH to win_loss racing an americano create: one wins, never both", async () => {
    // Both doors are made to pass their unlocked reads and queue on the division lock, each order in turn; whichever takes
    // the lock second must see what the first committed.
    const { winLoss, score } = await genericVariants();
    const auth = await org();
    // Counted on THIS division's lock only (a one-key advisory lock keys on objid = the low 32 bits of hashtext, objsubid 1): every
    // other test file's waiters on the shared database would otherwise satisfy, or starve, the premise.
    let lockKey = "";
    const waiters = async () =>
      (await sql<{ n: number }[]>`
        select count(*)::int as n from pg_locks
         where locktype = 'advisory' and not granted and objsubid = 1
           and objid::text::bigint = (hashtext(${lockKey})::bigint & 4294967295)`)[0]!.n;
    const until = async (n: number) => {
      for (let i = 0; i < 200 && (await waiters()) < n; i++) await new Promise((r) => setTimeout(r, 25));
      expect(await waiters(), `premise: ${n} writers queued on the division lock`).toBeGreaterThanOrEqual(n);
    };
    for (const first of ["patch", "create"] as const) {
      const divisionId = await division(auth, "generic", score, GENERIC_CONFIG);
      lockKey = "division:" + divisionId;
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      let locked!: () => void;
      const lockTaken = new Promise<void>((r) => (locked = r));
      const holder = sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${"division:" + divisionId}))`;
        locked();
        await held;
      });
      await lockTaken;
      const base = await waiters();
      const patch = () => patchDivision(auth, divisionId, { variant_key: winLoss } as never);
      const create = () => createStages(auth, divisionId, americano());
      const a = (first === "patch" ? patch : create)();
      await until(base + 1);
      const b = (first === "patch" ? create : patch)();
      await until(base + 2);
      release();
      await holder;
      const out = await Promise.allSettled([a, b]);
      const [d] = await sql<{ config: { resultMode?: string } }[]>`select config from divisions where id = ${divisionId}`;
      const stages = await stagesOf(divisionId);
      const both = d!.config.resultMode === "win_loss" && stages.some((s) => s.kind === AMERICANO);
      expect(both, `${first} first: never both`).toBe(false);
      expect(out.filter((o) => o.status === "fulfilled").length, `${first} first: exactly one wins`).toBe(1);
      const lost = out.find((o) => o.status === "rejected") as PromiseRejectedResult;
      expect(lost.reason).toMatchObject({ status: 422, code: PAIR_FORMAT_NEEDS_SCORE });
    }
  });

  it.skipIf(!HAS_DB)("RB7-R4 every refusal carries a code and a sentence naming what to do instead", async () => {
    const auth = await org();
    const { winLoss } = await genericVariants();
    const [{ key, variant }] = await teamOnlySports();
    const got = [
      await refusal(createStages(auth, await division(auth, key!, variant!), americano())),
      await refusal(createStages(auth, await division(auth, "generic", winLoss, WIN_LOSS), americano())),
      await refusal(createStages(auth, await division(auth, CHESS_SPORT_KEY, "classical"), americano())),
    ];
    expect(got.map((g) => g.code).sort()).toEqual([...PAIR_FORMAT_REFUSALS].sort());
    for (const g of got) {
      expect(g.status, g.message).toBe(422);
      expect(PAIR_FORMAT_REFUSALS as readonly (string | undefined)[]).toContain(g.code);
      expect(g.code).not.toBe("INVALID_EVENT");
      expect(g.message, g.code).toMatch(/Choose/);
    }
  });
});
