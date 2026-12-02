// W6 follow-up to app PR B, review m1 (RB4-D6, RB6-D2): `config.slotOrder` and `config.byes` are the knockout's API-only draw override (RB4-D6: "An
// API-supplied `slotOrder` overrides the draw. `config.byes` and `config.slotOrder` stay API-only"). A double elimination's winners' bracket takes
// neither: the DE generator never reads them. Accepted anyway, `slotOrder` still switched the draw OFF (`knockoutDraws`) while changing nothing about
// the bracket, so the field was laid out in sign-up order with no seed recorded - the defect this follow-up closes - and `byes` was dropped
// without a word. Both stage writers (create, and the Format dialog's replace with its preview; the shared gate `assertStageBatchGates`) now refuse
// a double elimination that carries either key, BY NAME (DE_DRAW_OVERRIDE_NOT_OFFERED, 422), writing nothing. A knockout still takes both.
//
// It is a domain refusal, not a schema one: the body is well formed (the schema's key set is shared by every kind), and the ZodError branch answers
// 400 only, so the schema keeps accepting the keys. Expected values: the code, status and sentence are the table's rulebook row typed in
// `lib/__tests__/double-elim-refusals.test.ts`; the keys are the two RB4-D6 names.
//
// single-sport: the refusal is decided from the stage's kind and config before any sport work; badminton carries the cases.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { CreateStages } from "@/server/api-v1/schemas/stages";
import { v1 } from "@/server/api-v1/http";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createStages, previewReplaceStages, replaceStages } from "../stages";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const CODE = "DE_DRAW_OVERRIDE_NOT_OFFERED";
/** RB4-D6's two API-only keys, with a value the knockout's own schema accepts for each. */
const OVERRIDES = {
  slotOrder: [1, null, 2, null],
  byes: ["00000000-0000-4000-8000-000000000001"],
} as const;

const stage = (kind: "double_elim" | "knockout", config: Record<string, unknown>, seq = 1) => ({ seq, kind, name: kind, config, progression: null });

describe("the schema takes the keys for every kind: the refusal is the gate's, never a 400", () => {
  it("a double elimination carrying either key parses, so no ZodError can carry this refusal", () => {
    let checked = 0;
    for (const config of [{ slotOrder: OVERRIDES.slotOrder }, { byes: OVERRIDES.byes }, { slotOrder: [], byes: [] }]) {
      expect(CreateStages.safeParse(stage("double_elim", config)).success, JSON.stringify(config)).toBe(true);
      checked++;
    }
    expect(checked, "configs checked").toBe(3);
  });
});

type Refusal = { status: number; code: string; message: string; seq?: number; kind?: string; keys?: string[] };
/** A writer's answer over the wire (`v1`, the routes' own wrapper). */
async function answer(write: () => Promise<unknown>): Promise<Refusal> {
  const res = await v1(write);
  const json = (await res.json()) as { error?: Omit<Refusal, "status"> };
  return { status: res.status, ...(json.error ?? { code: "", message: "" }) };
}
const refused = (r: Refusal, keys: string[], seq: number) => {
  expect([r.status, r.code]).toEqual([422, CODE]);
  expect({ seq: r.seq, kind: r.kind, keys: r.keys }).toEqual({ seq, kind: "double_elim", keys });
  expect(r.message, "no unfilled placeholder").not.toMatch(/\{\w+\}/);
};
async function emptyDivision() {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 m1 " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  const d = await createDivision(auth, comp.id, { name: "Open", slug: "m1-" + randomUUID().slice(0, 6), sport_key: "badminton", variant_key: "bwf", config: {} } as never);
  return { auth, divisionId: d.id };
}
const storedConfigs = async (divisionId: string) =>
  (await sql<{ kind: string; config: Record<string, unknown> }[]>`select kind, config from stages where division_id = ${divisionId} order by seq`).map((r) => ({
    kind: r.kind,
    slotOrder: r.config.slotOrder,
    byes: r.config.byes,
  }));

describe.skipIf(!HAS_DB)("create: a double elimination with a draw override is refused by name, and a knockout still takes both", () => {
  it("the empty division first; each key alone, both, and the empty arrays are refused, writing nothing", async () => {
    const { auth, divisionId } = await emptyDivision();
    expect(await storedConfigs(divisionId), "the empty case: no stage").toEqual([]);
    let refusedCount = 0;
    for (const [config, keys] of [
      [{ slotOrder: OVERRIDES.slotOrder }, ["slotOrder"]],
      [{ byes: OVERRIDES.byes }, ["byes"]],
      [{ slotOrder: OVERRIDES.slotOrder, byes: OVERRIDES.byes }, ["slotOrder", "byes"]],
      // an empty array is still a set key: for a knockout `[]` switches the draw off too, so it is refused here as well
      [{ slotOrder: [] }, ["slotOrder"]],
    ] as [Record<string, unknown>, string[]][]) {
      refused(await answer(() => createStages(auth, divisionId, stage("double_elim", config) as never)), keys, 1);
      expect(await storedConfigs(divisionId), `${JSON.stringify(config)}: nothing written`).toEqual([]);
      refusedCount++;
    }
    expect(refusedCount, "refusals checked").toBe(4);
  });

  it("in a batch the refused stage refuses the whole batch (the knockout beside it is not written either), and names its own seq", async () => {
    const { auth, divisionId } = await emptyDivision();
    refused(
      await answer(() => createStages(auth, divisionId, [stage("knockout", { slotOrder: OVERRIDES.slotOrder }, 1), stage("double_elim", { byes: OVERRIDES.byes }, 2)] as never)),
      ["byes"],
      2,
    );
    expect(await storedConfigs(divisionId)).toEqual([]);
  });

  it("the positive pair: a knockout takes both keys and stores them, and a double elimination without either is written", async () => {
    const { auth, divisionId } = await emptyDivision();
    await createStages(auth, divisionId, stage("knockout", { ...OVERRIDES }) as never);
    expect(await storedConfigs(divisionId), "RB4-D6: the knockout keeps its API-only override").toEqual([
      { kind: "knockout", slotOrder: [...OVERRIDES.slotOrder], byes: [...OVERRIDES.byes] },
    ]);
    const second = await emptyDivision();
    await createStages(second.auth, second.divisionId, stage("double_elim", { bracketReset: false }) as never);
    expect((await storedConfigs(second.divisionId)).map((s) => s.kind), "a double elimination with neither key is a stage").toEqual(["double_elim"]);
  });
});

describe.skipIf(!HAS_DB)("replace (the Format dialog's write) and its preview: the same refusal, the stored stage untouched", () => {
  it("a stored stage stands after a refused replace and a refused preview; a replace without the keys goes through; a knockout replace keeps both", async () => {
    const { auth, divisionId } = await emptyDivision();
    await createStages(auth, divisionId, stage("knockout", {}) as never);
    refused(await answer(() => replaceStages(auth, divisionId, stage("double_elim", { slotOrder: OVERRIDES.slotOrder }) as never)), ["slotOrder"], 1);
    refused(await answer(() => previewReplaceStages(auth, divisionId, stage("double_elim", { byes: OVERRIDES.byes }) as never)), ["byes"], 1);
    expect(await storedConfigs(divisionId), "the stage stands as it was").toEqual([{ kind: "knockout", slotOrder: undefined, byes: undefined }]);
    await replaceStages(auth, divisionId, stage("double_elim", { bracketReset: false }) as never);
    expect((await storedConfigs(divisionId)).map((s) => s.kind), "a replace without the keys goes through").toEqual(["double_elim"]);
    await replaceStages(auth, divisionId, stage("knockout", { ...OVERRIDES }) as never);
    expect(await storedConfigs(divisionId), "a knockout replace keeps both keys").toEqual([{ kind: "knockout", slotOrder: [...OVERRIDES.slotOrder], byes: [...OVERRIDES.byes] }]);
  });
});
