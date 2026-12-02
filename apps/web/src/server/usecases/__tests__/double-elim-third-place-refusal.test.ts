// W6 follow-up to app PR B (RB6-M4, RB6-R2): `config.thirdPlace` is the knockout's third-place setting. A double elimination plays no third-place
// match - 3rd is always the losers-bracket final's loser, unique - and the console never offers the setting on one (`formatKnobsShown("double_elim")`
// hides it, the stage card mounts it for a knockout only). The API took the key on a double elimination anyway, stored it and read it nowhere. Both stage
// writers (create, and the Format dialog's replace with its preview; the shared gate `assertStageBatchGates`) now refuse a double elimination that
// carries it, BY NAME (DE_THIRD_PLACE_NOT_OFFERED, 422), whatever the value, writing nothing. A knockout still takes it. `PATCH /stages/{id}`
// `{ thirdPlace }` already answered a double elimination STAGE_NOT_KNOCKOUT and is not this file's.
//
// It is a domain refusal, not a schema one: the body is well formed (the schema's key set is shared by every kind), and the ZodError branch answers
// 400 only, so the schema keeps accepting the key. Expected values: the code, status and sentence are the table's rulebook row typed in
// `lib/__tests__/double-elim-refusals.test.ts`; the sports are the engine's own registry; the console's bodies come from the REAL producer.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { FORMAT_BOUNDS } from "@/lib/format-bounds";
import { STAGE_TEMPLATES, type StandingsCarry } from "@/lib/format-templates";
import { formatStagesFor } from "@/lib/division-builder/format-choice";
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

const CODE = "DE_THIRD_PLACE_NOT_OFFERED";
const DRAW_CODE = "DE_DRAW_OVERRIDE_NOT_OFFERED";

const stage = (kind: "double_elim" | "knockout", config: Record<string, unknown>, seq = 1) => ({ seq, kind, name: kind, config, progression: null });

describe("the schema takes the key for every kind, and the console never builds it onto a double elimination", () => {
  it("a double elimination carrying thirdPlace, either value, parses, so no ZodError can carry this refusal", () => {
    let checked = 0;
    for (const thirdPlace of [true, false]) {
      expect(CreateStages.safeParse(stage("double_elim", { thirdPlace })).success, `thirdPlace ${thirdPlace}`).toBe(true);
      checked++;
    }
    expect(checked, "values checked").toBe(2);
  });

  it("no stage body the format picker builds puts thirdPlace on a double elimination, for any template, knob or field size (the Format dialog is never refused)", () => {
    // Both of the picker's writers send `formatStagesFor`'s output. Every template x the third-place choice x the grand-final choice x the other
    // knobs at their bounds, with no field size and with a field too small for a play-off (3) and a large one (16): the third-place offer is
    // decided by the size, so the sweep reaches both of its answers.
    const CARRIES: StandingsCarry[] = ["none", "points", "full"];
    let bodies = 0;
    let doubleElims = 0;
    let knockoutsWithTheKey = 0;
    const leaks: string[] = [];
    for (const t of STAGE_TEMPLATES) {
      for (const thirdPlace of ["shared", "playoff"] as const) {
        for (const bracketReset of [true, false]) {
          for (const standingsCarry of CARRIES) {
            for (const entrants of [undefined, 3, 16]) {
              const knobs = {
                qualified: FORMAT_BOUNDS.qualify.min,
                swissRounds: FORMAT_BOUNDS.swissRounds.min,
                poolCount: FORMAT_BOUNDS.pools.min,
                legs: FORMAT_BOUNDS.legs.min,
                standingsCarry,
                thirdPlace,
                bracketReset,
              };
              bodies++;
              for (const d of formatStagesFor(t.key, knobs, entrants)) {
                const cfg = d.config as Record<string, unknown>;
                if (d.kind === "double_elim") {
                  doubleElims++;
                  if ("thirdPlace" in cfg) leaks.push(`${t.key} ${JSON.stringify(knobs)} entrants ${entrants}`);
                }
                if (d.kind === "knockout" && "thirdPlace" in cfg) knockoutsWithTheKey++;
              }
            }
          }
        }
      }
    }
    expect(leaks, "a picker-built double elimination carries thirdPlace").toEqual([]);
    // Anti-vacuity: the sweep reached double eliminations, and the producer does write the key where it belongs, so "absent on a double elimination" is not "never written".
    expect(bodies, "bodies built").toBe(STAGE_TEMPLATES.length * 2 * 2 * 3 * 3);
    expect(doubleElims, "double-elimination stage configs checked").toBeGreaterThan(0);
    expect(knockoutsWithTheKey, "knockout configs carrying thirdPlace (the positive control)").toBeGreaterThan(0);
  });
});

type Refusal = { status: number; code: string; message: string; seq?: number; kind?: string; keys?: string[] };
/** A writer's answer over the wire (`v1`, the routes' own wrapper). */
async function answer(write: () => Promise<unknown>): Promise<Refusal> {
  const res = await v1(write);
  const json = (await res.json()) as { error?: Omit<Refusal, "status"> };
  return { status: res.status, ...(json.error ?? { code: "", message: "" }) };
}
const refused = (r: Refusal, seq: number) => {
  expect([r.status, r.code]).toEqual([422, CODE]);
  expect({ seq: r.seq, kind: r.kind }).toEqual({ seq, kind: "double_elim" });
  expect(r.message, "no unfilled placeholder").not.toMatch(/\{\w+\}/);
};
async function emptyDivision(sport = "badminton") {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 tp " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  const m = builtinModules.find((x) => x.key === sport);
  if (m === undefined) throw new Error(`premise: the engine registry has no ${sport}`);
  const variant = Object.keys(m.variants)[0]!;
  const d = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "tp-" + randomUUID().slice(0, 6),
    sport_key: sport,
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  return { auth, divisionId: d.id };
}
const storedConfigs = async (divisionId: string) =>
  (await sql<{ kind: string; config: Record<string, unknown> }[]>`select kind, config from stages where division_id = ${divisionId} order by seq`).map((r) => ({
    kind: r.kind,
    hasThirdPlace: "thirdPlace" in r.config,
    thirdPlace: r.config.thirdPlace,
  }));

describe.skipIf(!HAS_DB)("create: a double elimination with thirdPlace is refused by name, and a knockout still takes it", () => {
  it("the empty division first; either value is refused, twice running, writing nothing", async () => {
    const { auth, divisionId } = await emptyDivision();
    expect(await storedConfigs(divisionId), "the empty case: no stage").toEqual([]);
    let refusedCount = 0;
    for (const thirdPlace of [true, false]) {
      // a second call is the same refusal again: nothing was written the first time, so there is nothing to collide with
      for (const call of [1, 2]) {
        refused(await answer(() => createStages(auth, divisionId, stage("double_elim", { thirdPlace }) as never)), 1);
        expect(await storedConfigs(divisionId), `thirdPlace ${thirdPlace}, call ${call}: nothing written`).toEqual([]);
        refusedCount++;
      }
    }
    expect(refusedCount, "refusals checked").toBe(4);
  });

  it("in a batch the refused stage refuses the whole batch (the knockout beside it is not written either), and names its own seq", async () => {
    const { auth, divisionId } = await emptyDivision();
    refused(await answer(() => createStages(auth, divisionId, [stage("knockout", { thirdPlace: true }, 1), stage("double_elim", { thirdPlace: true }, 2)] as never)), 2);
    expect(await storedConfigs(divisionId)).toEqual([]);
  });

  it("a stage that carries a draw override too answers that refusal first, one at a time", async () => {
    const { auth, divisionId } = await emptyDivision();
    const r = await answer(() => createStages(auth, divisionId, stage("double_elim", { slotOrder: [1, null, 2, null], thirdPlace: true }) as never));
    expect([r.status, r.code]).toEqual([422, DRAW_CODE]);
    expect(await storedConfigs(divisionId)).toEqual([]);
  });

  it("every sport in the engine's registry: a double elimination with thirdPlace is refused, a knockout with it is stored, a double elimination without it is written", async () => {
    let sports = 0;
    for (const m of builtinModules) {
      const { auth, divisionId } = await emptyDivision(m.key);
      refused(await answer(() => createStages(auth, divisionId, stage("double_elim", { thirdPlace: true }) as never)), 1);
      expect(await storedConfigs(divisionId), `${m.key}: nothing written`).toEqual([]);
      await createStages(auth, divisionId, stage("knockout", { thirdPlace: true }) as never);
      expect(await storedConfigs(divisionId), `${m.key}: the knockout keeps its third-place setting`).toEqual([{ kind: "knockout", hasThirdPlace: true, thirdPlace: true }]);
      const second = await emptyDivision(m.key);
      await createStages(second.auth, second.divisionId, stage("double_elim", { bracketReset: false }) as never);
      expect(await storedConfigs(second.divisionId), `${m.key}: a double elimination without the key is a stage that stores none`).toEqual([
        { kind: "double_elim", hasThirdPlace: false, thirdPlace: undefined },
      ]);
      sports++;
    }
    expect(sports, "sports checked = the registry's").toBe(builtinModules.length);
    expect(sports, "the registry is not empty").toBeGreaterThan(1);
  });
});

describe.skipIf(!HAS_DB)("replace (the Format dialog's write) and its preview: the same refusal, the stored stage untouched", () => {
  it("a stored stage stands after a refused replace and a refused preview; a replace without the key goes through; a knockout replace keeps it", async () => {
    const { auth, divisionId } = await emptyDivision();
    await createStages(auth, divisionId, stage("knockout", {}) as never);
    for (const thirdPlace of [true, false]) {
      refused(await answer(() => replaceStages(auth, divisionId, stage("double_elim", { thirdPlace }) as never)), 1);
      refused(await answer(() => previewReplaceStages(auth, divisionId, stage("double_elim", { thirdPlace }) as never)), 1);
    }
    expect(await storedConfigs(divisionId), "the stage stands as it was").toEqual([{ kind: "knockout", hasThirdPlace: false, thirdPlace: undefined }]);
    await replaceStages(auth, divisionId, stage("double_elim", { bracketReset: false }) as never);
    expect(await storedConfigs(divisionId), "a replace without the key goes through").toEqual([{ kind: "double_elim", hasThirdPlace: false, thirdPlace: undefined }]);
    await replaceStages(auth, divisionId, stage("knockout", { thirdPlace: true }) as never);
    expect(await storedConfigs(divisionId), "a knockout replace keeps the key").toEqual([{ kind: "knockout", hasThirdPlace: true, thirdPlace: true }]);
  });
});
