// W7a app PR A, Task 6 (RB7-B4, RB7-T1; owner rulings 309, 312): an americano or mexicano session's settings — the bye credit and the round
// format (stored `matchLength`, pre-flight F1) — opened at their defaults by every create door, carried across a Format re-apply, changed by
// `PATCH /stages/{id}` until a fixture of the stage starts and locked from then on. App PR B Task 9: `timed` is accepted with its round
// minutes at every door and refused AMERICANO_ROUND_MINUTES_REQUIRED without them; the lock reads a fixture's first event (a note too).
//
// EXPECTED VALUES. The defaults are quoted from the rulebook (B4 "Own average (default)"; T1 "Play the game out" — the only round format PR A
// plays), never imported from `lib/americano-settings.ts`. The codes are the brief's literals. "Started" is the product's own predicate
// (`fixtureStartedSql`), reached through the real scorer (`scoreEvent` core.start), never a status written by hand.
//
// SPORTS. Every DB case that writes runs on generic `score` and badminton (R27: "another sport"). The settings are sport-blind (the
// generator and the PATCH read persons and stage config, never a sport module), so the pair is a sample, not a sweep; each loop counts
// what it checked and a zero is a failure.
//
// The route half runs the REAL handler, the real schema and the real usecase over Postgres; only the auth door is stubbed, to the rig's own
// org (the pattern of double-elim-reset-setting.test.ts).
//
// Real Postgres; skipped without DATABASE_URL.
import { afterAll, describe, expect, it, vi } from "vitest";

const authDoor = vi.hoisted(() => ({ current: null as null | { orgId: string; via: "session"; userId: null; role: "owner"; keyId: null } }));
vi.mock("@/server/api-v1/auth", async (orig) => ({
  ...(await orig<typeof import("@/server/api-v1/auth")>()),
  requireResourceAuth: vi.fn(async () => authDoor.current),
}));

import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { z } from "zod";
import { sql, withTenant, type Tx } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { CompetitionTemplate } from "@/server/templates/schema";
import { appendEventInTx } from "@/server/engine-db/append-event";
import { POST as stagesPost, PUT as stagesPut } from "@/app/api/v1/divisions/[id]/stages/route";
import { PATCH as stagePatch } from "@/app/api/v1/stages/[id]/route";
import { AmericanoViewReply } from "@/server/api-v1/schemas";
import { createFromTemplate, instantiateTemplate } from "../templates";
import { createStages, generateStageFixtures, patchAmericanoStage, replaceStages } from "../stages";
import { americanoView } from "../americano";
import { scoreEvent } from "../scoring";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;
/** `schema` with every object in it refusing an unknown key, so a field the view gained and the API does not document is a red. */
function deepStrict(schema: z.ZodType): z.ZodType {
  if (schema instanceof z.ZodObject) return z.strictObject(Object.fromEntries(Object.entries(schema.shape).map(([k, v]) => [k, deepStrict(v as z.ZodType)])));
  if (schema instanceof z.ZodArray) return z.array(deepStrict(schema.element as z.ZodType));
  if (schema instanceof z.ZodNullable) return deepStrict(schema.unwrap() as z.ZodType).nullable();
  return schema;
}

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// RB7-B4 "Own average (default)"; RB7-T1 "Play the game out". Typed from the rulebook, not imported.
const OPENS_AT = { byeCredit: "average", matchLength: "game_out" };

const BADMINTON = builtinModules.find((m) => m.key === "badminton")!;
/** The two sports each writing case runs on: generic `score` (the rig's default) and badminton narrowed to individuals. */
const SPORTS: { label: string; sport: string; variant?: string; config?: Record<string, unknown> }[] = [
  { label: "generic", sport: "generic" },
  { label: "badminton", sport: "badminton", variant: Object.keys(BADMINTON.variants)[0]!, config: { entrants: { kinds: ["individual"], defaultKind: "individual" } } },
];

function rigOf(s: (typeof SPORTS)[number], opts: { mode?: "americano" | "mexicano"; generate?: boolean; start?: boolean } = {}): Promise<TruthRig> {
  return truthRig({ sport: s.sport, variant: s.variant, config: s.config, players: 8, rounds: 3, ...opts });
}

const configOf = async (stageId: string) =>
  (await sql<{ config: Record<string, unknown> }[]>`select config from stages where id = ${stageId}`)[0]!.config;
const stagesOf = async (divisionId: string) =>
  sql<{ id: string; seq: number; kind: string; config: Record<string, unknown> }[]>`
    select id, seq, kind, config from stages where division_id = ${divisionId} order by seq`;

/** The settings keys a config holds, exactly (an absent key is absent, never undefined-valued). */
const settingsKeys = (config: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(config).filter(([k]) => k === "byeCredit" || k === "matchLength" || k === "roundMinutes"));

const AMERICANO_BODY = (mode: "americano" | "mexicano" = "americano", extra: Record<string, unknown> = {}) => ({
  seq: 1,
  kind: "americano" as never,
  name: "Rotation",
  config: { mode, courtCount: 2, rounds: 3, ...extra },
});

async function refusal(p: Promise<unknown>): Promise<{ status?: number; code?: string }> {
  try {
    await p;
  } catch (e) {
    return e as { status?: number; code?: string };
  }
  throw new Error("expected a refusal, the call succeeded");
}

/** The first fixture of round 1, started through the real scorer (core.start): the start the lock is about. */
async function startRoundOne(r: TruthRig): Promise<string> {
  const first = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1)!;
  await scoreEvent(r.auth, first.id, { expected_seq: 0, type: "core.start", payload: {} });
  return first.id;
}

const call = async (stageId: string, auth: AuthCtx, body: unknown) => {
  authDoor.current = auth as never;
  const res = await stagePatch(
    new Request(`http://localhost/api/v1/stages/${stageId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: stageId }) },
  );
  return { status: res.status, json: (await res.json()) as { ok: boolean; data?: Record<string, unknown>; error?: { code?: string } } };
};

describe("RB7-B4 the settings open at their defaults", () => {
  it.skipIf(!HAS_DB)("RB7-B4 a new americano stage is stored with byeCredit average and matchLength game_out (create door, template door)", async () => {
    // differential: today a new americano stage stores neither key (the defaults lived nowhere)
    let checked = 0;
    for (const s of SPORTS) {
      for (const mode of ["americano", "mexicano"] as const) {
        const r = await rigOf(s, { mode, generate: false, start: false });
        expect(settingsKeys(await configOf(r.stageId)), `${s.label} ${mode}: the create door`).toEqual(OPENS_AT);
        checked++;
      }
    }
    expect(checked, "create-door cases checked").toBe(SPORTS.length * 2);

    // A body that names its own bye credit keeps it; the round format still opens at game out.
    const own = await rigOf(SPORTS[0]!, { generate: false, start: false });
    const [second] = await createStages(own.auth, own.divisionId, { ...AMERICANO_BODY("mexicano", { byeCredit: "none" }), seq: 2 });
    expect(settingsKeys(second!.config as Record<string, unknown>)).toEqual({ byeCredit: "none", matchLength: "game_out" });

    // The negative pair: no other kind gains a key.
    const [league] = await createStages(own.auth, own.divisionId, { seq: 3, kind: "league", name: "League", config: {} });
    expect(settingsKeys(league!.config as Record<string, unknown>), "a league stores no session setting").toEqual({});

    // The template door, through the real catalog's americano template (the producer an organiser's gallery pick runs).
    const made = await createFromTemplate(own.auth, { template_key: "americano-night", name: "Night " + randomUUID().slice(0, 6), ends_on: "2030-12-31" } as never);
    const [tmplStage] = await sql<{ kind: string; config: Record<string, unknown> }[]>`
      select s.kind, s.config from stages s join divisions d on d.id = s.division_id where d.competition_id = ${made.competitionId}`;
    expect(tmplStage!.kind, "premise: the catalog template holds an americano stage").toBe("americano");
    expect(settingsKeys(tmplStage!.config), "the template door").toEqual(OPENS_AT);
  });
});

describe("RB7-B4 the organiser changes the settings until round 1 starts", () => {
  it.skipIf(!HAS_DB)("RB7-B4 the organiser changes the bye credit before round 1", async () => {
    let checked = 0;
    for (const s of SPORTS) {
      // The division is started (Start is not a match start) and the fixtures are drawn; no match has begun.
      const r = await rigOf(s);
      const before = await configOf(r.stageId);
      const out = await patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none" });
      expect(out, s.label).toEqual({ stage_id: r.stageId, settings: { byeCredit: "none", matchLength: "game_out", roundMinutes: null } });
      const after = await configOf(r.stageId);
      expect(after, `${s.label}: only the bye credit moved`).toEqual({ ...before, byeCredit: "none" });
      // R27: a second call with the same value is the same answer and writes nothing new.
      expect(await patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none" }), `${s.label}: idempotent`).toEqual(out);
      expect(await configOf(r.stageId)).toEqual(after);
      // ...and back again.
      expect((await patchAmericanoStage(r.auth, r.stageId, { byeCredit: "average" })).settings.byeCredit, s.label).toBe("average");
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it.skipIf(!HAS_DB)("RB7-B4 the setting is locked once round 1 starts: 409 AMERICANO_SETTINGS_LOCKED, config unchanged", async () => {
    let checked = 0;
    for (const s of SPORTS) {
      for (const mode of ["americano", "mexicano"] as const) {
        const r = await rigOf(s, { mode });
        await startRoundOne(r);
        const before = await configOf(r.stageId);
        for (const body of [{ byeCredit: "none" as const }, { matchLength: "game_out" as const }, { roundMinutes: 15 }]) {
          const e = await refusal(patchAmericanoStage(r.auth, r.stageId, body));
          expect([e.status, e.code], `${s.label} ${mode} ${JSON.stringify(body)}`).toEqual([409, "AMERICANO_SETTINGS_LOCKED"]);
          checked++;
        }
        expect(await configOf(r.stageId), `${s.label} ${mode}: config unchanged`).toEqual(before);
      }
    }
    expect(checked).toBe(SPORTS.length * 2 * 3);
  });

  it.skipIf(!HAS_DB)("RB7-B4 a withdrawal before round 1 leaves the settings open (only a start locks them)", async () => {
    let checked = 0;
    for (const s of SPORTS) {
      for (const mode of ["americano", "mexicano"] as const) {
        const r = await rigOf(s, { mode });
        await withdrawEntrantCascade(r.auth, r.ids[0]!);
        // Premise: the cascade DID write to the stage. App PR B Task 8 (RB7-O8): an americano redraws its unstarted rounds without the
        // player (rows moved, no ledger event); fix round 1 (I3): a mexicano's open round 1 is drawn again without her, the same way - no
        // score event at all, so nothing the started predicate could read as a start.
        const [{ n, seated }] = await sql<{ n: number; seated: number }[]>`
          select (select count(*)::int from fixtures f where f.stage_id = ${r.stageId} and f.status = 'abandoned'
                    and exists (select 1 from score_events e where e.fixture_id = f.id and e.type = 'core.abandon')) as n,
                 (select count(*)::int from fixtures f join entrant_members em on em.entrant_id in (f.home_entrant_id, f.away_entrant_id)
                   where f.stage_id = ${r.stageId} and f.status = 'scheduled' and em.person_id = ${r.persons[0]!}) as seated`;
        expect([n, seated], `${s.label} ${mode}: premise, the withdrawal redrew her out, nothing expunged`).toEqual([0, 0]);
        expect((await patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none" })).settings.byeCredit, `${s.label} ${mode}`).toBe("none");
        expect((await americanoView(r.auth, r.stageId)).settings_locked, `${s.label} ${mode}: the view agrees`).toBe(false);
        checked++;
      }
    }
    expect(checked).toBe(SPORTS.length * 2);

    // The other direction (class 13): a withdrawal AFTER a match of round 1 started does not reopen them. The started match is the
    // withdrawn player's own, so the cascade abandons it (game-out) - it keeps its core.start, and that is still a start.
    const r = await rigOf(SPORTS[0]!);
    const first = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1)!;
    await scoreEvent(r.auth, first.id, { expected_seq: 0, type: "core.start", payload: {} });
    const [{ entrant }] = await sql<{ entrant: string }[]>`
      select e.id as entrant from entrants e join entrant_members em on em.entrant_id = e.id
       where e.division_id = ${r.divisionId} and e.kind = 'individual' and em.person_id = ${first.people[0]!}`;
    await withdrawEntrantCascade(r.auth, entrant);
    const [{ status }] = await sql<{ status: string }[]>`select status from fixtures where id = ${first.id}`;
    expect(status, "premise: the started match was abandoned by the withdrawal (game-out since Task 8)").toBe("abandoned");
    expect((await refusal(patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none" }))).code).toBe("AMERICANO_SETTINGS_LOCKED");
  });

  it.skipIf(!HAS_DB)("RB7-B4 a PATCH on a league stage is refused STAGE_NOT_AMERICANO", async () => {
    const r = await rigOf(SPORTS[0]!, { generate: false, start: false });
    const [league] = await createStages(r.auth, r.divisionId, { seq: 2, kind: "league", name: "League", config: {} });
    const before = await configOf(league!.id);
    const e = await refusal(patchAmericanoStage(r.auth, league!.id, { byeCredit: "none" }));
    expect([e.status, e.code]).toEqual([422, "STAGE_NOT_AMERICANO"]);
    expect(await configOf(league!.id), "nothing written").toEqual(before);
    // ...and the same through the route, whose dispatch picks this usecase by the body's keys.
    const res = await call(league!.id, r.auth, { byeCredit: "none" });
    expect([res.status, res.json.error?.code]).toEqual([422, "STAGE_NOT_AMERICANO"]);
  });
});

describe("RB7-B4 the route", () => {
  it.skipIf(!HAS_DB)("RB7-B4 a PATCH of roundMinutes alone reaches the americano usecase; an empty body is 400", async () => {
    const r = await rigOf(SPORTS[0]!);
    // differential: today `{ roundMinutes }` fails every arm of the union (400) — the minutes are read by no door
    const minutes = await call(r.stageId, r.auth, { roundMinutes: 15 });
    expect([minutes.status, minutes.json.ok], JSON.stringify(minutes.json.error)).toEqual([200, true]);
    expect(minutes.json.data).toEqual({ stage_id: r.stageId, settings: { byeCredit: "average", matchLength: "game_out", roundMinutes: 15 } });
    expect((await configOf(r.stageId)).roundMinutes).toBe(15);
    // each of the other two keys ALONE through the route as well: the dispatcher picks the americano arm by any one of them
    const length = await call(r.stageId, r.auth, { matchLength: "game_out" });
    expect([length.status, length.json.ok], JSON.stringify(length.json.error)).toEqual([200, true]);
    expect(length.json.data).toEqual({ stage_id: r.stageId, settings: { byeCredit: "average", matchLength: "game_out", roundMinutes: 15 } });
    const bye = await call(r.stageId, r.auth, { byeCredit: "none" });
    expect([bye.status, (bye.json.data?.settings as { byeCredit?: string })?.byeCredit]).toEqual([200, "none"]);

    const before = await configOf(r.stageId);
    const empty = await call(r.stageId, r.auth, {});
    expect(empty.status, "an empty body").toBe(400);
    // T15 F9: a whole number of minutes out of range is refused by name (422, the describe at the end); no whole number is a malformed body.
    for (const bad of [{ roundMinutes: 7.5 }, { byeCredit: "half" }, { byeCredit: "none", thirdPlace: "shared" }]) {
      expect((await call(r.stageId, r.auth, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await configOf(r.stageId), "the refused bodies wrote nothing").toEqual(before);
  });
});

describe("RB7-T1 timed rounds need their minutes at every door (app PR B Task 9)", () => {
  // R24 pick 3: a timed round's length, 5-120 minutes; the chips open at 12. Typed from the pick, never imported.
  const TIMED = { matchLength: "timed" as const, roundMinutes: 12 };
  const REFUSED = [422, "AMERICANO_ROUND_MINUTES_REQUIRED"];

  it.skipIf(!HAS_DB)("RB7-T1 timed with minutes is accepted and without minutes is refused at each of the four doors", async () => {
    // differential: on the base every timed body was refused AMERICANO_TIMED_NOT_YET at all four doors, minutes or none.
    const s = SPORTS[0]!;
    let checked = 0;

    // 1. PATCH (the route, so the 422 is the wire's).
    {
      const without = await rigOf(s);
      const before = await configOf(without.stageId);
      const no = await call(without.stageId, without.auth, { matchLength: "timed" });
      expect([no.status, no.json.error?.code], "PATCH without minutes").toEqual(REFUSED);
      expect(await configOf(without.stageId), "PATCH: nothing written").toEqual(before);
      checked++;
      const withMin = await rigOf(s);
      const yes = await call(withMin.stageId, withMin.auth, TIMED);
      expect([yes.status, yes.json.data], JSON.stringify(yes.json.error)).toEqual([200, { stage_id: withMin.stageId, settings: { byeCredit: "average", ...TIMED } }]);
      expect(settingsKeys(await configOf(withMin.stageId)), "PATCH with minutes: stored").toEqual({ byeCredit: "average", ...TIMED });
      checked++;
      // The minutes may already be stored: the door reads the config the PATCH leaves, not the body alone.
      const stored = await rigOf(s);
      await patchAmericanoStage(stored.auth, stored.stageId, { roundMinutes: 20 });
      expect((await patchAmericanoStage(stored.auth, stored.stageId, { matchLength: "timed" })).settings).toEqual({ byeCredit: "average", matchLength: "timed", roundMinutes: 20 });
    }

    // 2. createStages.
    {
      const r = await rigOf(s, { generate: false, start: false });
      const e = await refusal(createStages(r.auth, r.divisionId, { ...AMERICANO_BODY("mexicano", { matchLength: "timed" }), seq: 2 }));
      expect([e.status, e.code], "createStages without minutes").toEqual(REFUSED);
      expect((await stagesOf(r.divisionId)).map((x) => x.seq), "createStages: nothing written").toEqual([1]);
      checked++;
      const [made] = await createStages(r.auth, r.divisionId, { ...AMERICANO_BODY("mexicano", TIMED), seq: 2 });
      expect(settingsKeys(made!.config as Record<string, unknown>), "createStages with minutes").toEqual({ byeCredit: "average", ...TIMED });
      checked++;
    }

    // 3. replaceStages (the Format dialog's Apply).
    {
      const r = await rigOf(s, { generate: false, start: false });
      const before = await stagesOf(r.divisionId);
      const e = await refusal(replaceStages(r.auth, r.divisionId, [AMERICANO_BODY("mexicano", { matchLength: "timed" })]));
      expect([e.status, e.code], "replaceStages without minutes").toEqual(REFUSED);
      expect(await stagesOf(r.divisionId), "replaceStages: the stage stands").toEqual(before);
      checked++;
      await replaceStages(r.auth, r.divisionId, [AMERICANO_BODY("mexicano", TIMED)]);
      const [after] = await stagesOf(r.divisionId);
      expect(settingsKeys(after!.config), "replaceStages with minutes").toEqual({ byeCredit: "average", ...TIMED });
      checked++;
    }

    // 4. createFromTemplate: no catalog template asks for timed rounds, so its instantiation (createFromTemplate's body after the catalog
    //    lookup) is driven with the catalog's americano template, its stage asking for timed rounds with and without minutes.
    {
      const r = await rigOf(s, { generate: false, start: false });
      const night = (await import("@/server/templates/catalog")).getTemplate("americano-night")!;
      expect(night, "premise: the catalog holds americano-night").toBeDefined();
      const asking = (extra: Record<string, unknown>): CompetitionTemplate =>
        ({
          ...night,
          divisions: night.divisions.map((d) => ({ ...d, stages: d.stages.map((st) => ({ ...st, config: { ...(st.config ?? {}), ...extra } })) })),
        }) as CompetitionTemplate;
      const count = async () => (await sql<{ n: number }[]>`select count(*)::int as n from competitions where org_id = ${r.auth.orgId}`)[0]!.n;
      const before = await count();
      const e = await refusal(instantiateTemplate(r.auth, asking({ matchLength: "timed" }), { name: "Timed " + randomUUID().slice(0, 6), ends_on: "2030-12-31" }));
      expect([e.status, e.code], "createFromTemplate without minutes").toEqual(REFUSED);
      expect(await count(), "createFromTemplate: no competition created").toBe(before);
      checked++;
      const made = await instantiateTemplate(r.auth, asking(TIMED), { name: "Timed " + randomUUID().slice(0, 6), ends_on: "2030-12-31" });
      const [st] = await sql<{ config: Record<string, unknown> }[]>`
        select s.config from stages s join divisions d on d.id = s.division_id where d.competition_id = ${made.competitionId}`;
      expect(settingsKeys(st!.config), "createFromTemplate with minutes").toEqual({ byeCredit: "average", ...TIMED });
      checked++;
    }
    expect(checked, "four doors, with and without minutes").toBe(8);
  });

  it.skipIf(!HAS_DB)("RB7-T1 a note on a scheduled fixture locks the settings", async () => {
    // M11: the lock is the fixture's first event of ANY kind (its config_snapshot is frozen then), not only a core.start - a cfg the
    // match already folds under must not move under it. The note is written through the real scorer; the fixture stays scheduled.
    let checked = 0;
    for (const s of SPORTS) {
      const r = await rigOf(s);
      const first = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1)!;
      // Premise (the other direction): before the note the settings are open.
      expect((await patchAmericanoStage(r.auth, r.stageId, { roundMinutes: 15 })).settings.roundMinutes, s.label).toBe(15);
      // T15 F10 (review m-6): the view carries the PATCH's own answer, so the card is locked exactly when a Save would be refused.
      expect((await americanoView(r.auth, r.stageId)).settings_locked, `${s.label}: open before the note`).toBe(false);
      await scoreEvent(r.auth, first.id, { expected_seq: 0, type: "core.note", payload: { text: "court 1 delayed" } });
      expect((await americanoView(r.auth, r.stageId)).settings_locked, `${s.label}: locked by the note, every court still scheduled`).toBe(true);
      const [f] = await sql<{ status: string; frozen: boolean }[]>`select status, config_snapshot is not null as frozen from fixtures where id = ${first.id}`;
      expect([f!.status, f!.frozen], `${s.label}: premise, a scheduled fixture with its cfg frozen`).toEqual(["scheduled", true]);
      const before = await configOf(r.stageId);
      const e = await refusal(patchAmericanoStage(r.auth, r.stageId, TIMED));
      expect([e.status, e.code], s.label).toEqual([409, "AMERICANO_SETTINGS_LOCKED"]);
      expect(await configOf(r.stageId), `${s.label}: config unchanged`).toEqual(before);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});

describe("RB7-B4 the settings ride a Format re-apply", () => {
  it.skipIf(!HAS_DB)("RB7-B4 a Format re-apply keeps the organiser's bye credit", async () => {
    let checked = 0;
    for (const s of SPORTS) {
      const r = await rigOf(s, { mode: "mexicano", generate: false, start: false });
      await patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none", roundMinutes: 20 });
      // The Format dialog's Apply: the same graph, a body that names no setting.
      await replaceStages(r.auth, r.divisionId, [AMERICANO_BODY("mexicano")]);
      const [after] = await stagesOf(r.divisionId);
      expect(after!.id, "a new row (a carry, not an untouched one)").not.toBe(r.stageId);
      expect(settingsKeys(after!.config), s.label).toEqual({ byeCredit: "none", matchLength: "game_out", roundMinutes: 20 });
      // A body that names its own value replaces the carry, key by key.
      await replaceStages(r.auth, r.divisionId, [AMERICANO_BODY("mexicano", { byeCredit: "average" })]);
      expect(settingsKeys((await stagesOf(r.divisionId))[0]!.config), s.label).toEqual({ byeCredit: "average", matchLength: "game_out", roundMinutes: 20 });
      // T15 F13b (Task 9 m2): the minutes question is asked of what the slot WILL store - a body naming timed alone keeps the slot's 20, and
      // a timed slot re-applied with no setting stays timed. A body naming its own minutes replaces them.
      await replaceStages(r.auth, r.divisionId, [AMERICANO_BODY("mexicano", { matchLength: "timed" })]);
      expect(settingsKeys((await stagesOf(r.divisionId))[0]!.config), `${s.label}: timed over the slot's minutes`).toEqual({ byeCredit: "average", matchLength: "timed", roundMinutes: 20 });
      await replaceStages(r.auth, r.divisionId, [AMERICANO_BODY("mexicano")]);
      expect(settingsKeys((await stagesOf(r.divisionId))[0]!.config), `${s.label}: a timed slot stays timed`).toEqual({ byeCredit: "average", matchLength: "timed", roundMinutes: 20 });
      await replaceStages(r.auth, r.divisionId, [AMERICANO_BODY("mexicano", { roundMinutes: 35 })]);
      expect(settingsKeys((await stagesOf(r.divisionId))[0]!.config), `${s.label}: the body's own minutes`).toEqual({ byeCredit: "average", matchLength: "timed", roundMinutes: 35 });
      // A slot whose kind changed carries nothing.
      await replaceStages(r.auth, r.divisionId, [{ seq: 1, kind: "league", name: "League", config: {} }]);
      expect(settingsKeys((await stagesOf(r.divisionId))[0]!.config), `${s.label}: a league takes none`).toEqual({});
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});

// ─── the lock: two real connections ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Backends waiting on a lock `pid` holds. */
async function waitersOn(pid: number): Promise<number[]> {
  const rows = await sql<{ pid: number }[]>`select pid from pg_locks where not granted and ${pid} = any(pg_blocking_pids(pid))`;
  return [...new Set(rows.map((x) => x.pid))];
}
/** A bounded poll on database state — it proves a wait, it never stands in for one. */
async function until(what: string, done: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((res) => setTimeout(res, 25));
  }
}
/** Launch `run` while the holder `tx` is open; resolve once it is parked behind the holder, or once it finished without waiting. */
async function launchBehind<T>(holder: Tx, what: string, run: () => Promise<T>) {
  const [held] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
  let settled = false;
  const p = run();
  p.then(
    () => (settled = true),
    () => (settled = true),
  );
  await until(what, async () => settled || (await waitersOn(held!.pid)).length === 1);
  return { p, settled, waiters: (await waitersOn(held!.pid)).length };
}

describe("RB7-B4 the lock and a first start serialise", () => {
  it.skipIf(!HAS_DB)("RB7-B4 a patch racing a first start lands before it or is refused, never after", async () => {
    // AFTER: the first start of round 1 in flight on one connection (the append's own transaction body, not yet committed); the PATCH on
    // another. It must wait for the start and then refuse; were it to read "nothing started" and commit, round 1 would play a setting that
    // changed after it began.
    const r = await rigOf(SPORTS[0]!);
    const [f1] = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
    const before = await configOf(r.stageId);
    let parked!: Awaited<ReturnType<typeof launchBehind>>;
    await withTenant(r.auth.orgId, async (holder) => {
      await appendEventInTx(holder, r.auth.orgId, f1!.id, 0, { type: "core.start", payload: {} });
      parked = await launchBehind(holder, "the PATCH parks behind the first start", () => patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none" }));
    });
    expect(parked.settled, "the PATCH waited for the start in flight (it did not decide on a read the start had not committed)").toBe(false);
    expect(parked.waiters).toBe(1);
    await expect(parked.p).rejects.toMatchObject({ status: 409, code: "AMERICANO_SETTINGS_LOCKED" });
    expect(await configOf(r.stageId), "config unchanged").toEqual(before);

    // BEFORE, as a real race: the PATCH in flight on one connection (it holds `division-config:` exclusive and is parked on its UPDATE, behind a
    // row lock a holder keeps on the stage), the first start launched on another. The start must WAIT for the PATCH to commit and then play the
    // setting that landed - never read the old one; the next PATCH is then locked. (The order is made by the locks, not by sequencing the calls.)
    const b = await rigOf(SPORTS[0]!);
    const [bf1] = (await fixturesOf(b.stageId)).filter((f) => f.round_no === 1);
    let patchPid!: number;
    let start!: Promise<unknown>;
    let startParked = false;
    let patch!: Promise<{ settings: { byeCredit: string } }>;
    await withTenant(b.auth.orgId, async (holder) => {
      const [h] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
      await holder`select 1 from stages where id = ${b.stageId} for no key update`;
      patch = patchAmericanoStage(b.auth, b.stageId, { byeCredit: "none" });
      await until("the PATCH parks on its UPDATE behind the holder, holding the division-config lock", async () => (await waitersOn(h!.pid)).length === 1);
      [patchPid] = await waitersOn(h!.pid) as [number];
      start = scoreEvent(b.auth, bf1!.id, { expected_seq: 0, type: "core.start", payload: {} });
      let startSettled = false;
      start.then(() => (startSettled = true), () => (startSettled = true));
      await until("the start parks behind the PATCH in flight", async () => startSettled || (await waitersOn(patchPid)).length === 1);
      startParked = !startSettled;
      // T15 fix wave (review m6): the ORDER witness. byeCredit is a stage setting the start does not freeze (the fixture's
      // config_snapshot is division ⊕ stage.rules, never stage.config's americano keys), so the config read after both calls says
      // "none" whichever committed first - it cannot fail. What a start that skipped the wait changes is this: its event lands while
      // the PATCH is still uncommitted. Read on another connection (committed rows only), before the holder lets the PATCH go.
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from score_events where fixture_id = ${bf1!.id}`;
      expect(n, "no start landed while the PATCH was in flight - round 1 starts after the setting lands").toBe(0);
    });
    expect(startParked, "the first start waited for the PATCH in flight (division-config shared vs exclusive)").toBe(true);
    expect((await patch).settings.byeCredit).toBe("none");
    await start;
    expect((await configOf(b.stageId)).byeCredit, "the setting landed (the order is witnessed above, not here)").toBe("none");
    const [{ n: started }] = await sql<{ n: number }[]>`select count(*)::int as n from score_events where fixture_id = ${bf1!.id}`;
    expect(started, "then the start landed").toBe(1);
    expect((await refusal(patchAmericanoStage(b.auth, b.stageId, { byeCredit: "average" }))).code).toBe("AMERICANO_SETTINGS_LOCKED");
  });
});

describe("RB7-A6 E8 the americano's round count, set on the settings card (app PR B Task 10; R24 pick 4)", () => {
  it.skipIf(!HAS_DB)("RB7-A6 the rounds ride the americano arm until the rounds are drawn; the view reads them back with the courts and the field", async () => {
    const r = await rigOf(SPORTS[0]!, { generate: false, start: false });
    // beside a session key, through the route: the americano arm, not the Swiss one (a lone `{ rounds }` is Swiss's body)
    const set = await call(r.stageId, r.auth, { byeCredit: "average", rounds: 7 });
    expect([set.status, set.json.ok], JSON.stringify(set.json.error)).toEqual([200, true]);
    expect((await configOf(r.stageId)).rounds).toBe(7);
    const { americanoView } = await import("../americano");
    const view = await americanoView(r.auth, r.stageId);
    expect([view.planned_rounds, view.court_count, view.field_size], "the stepper's inputs").toEqual([7, 2, 8]);
    // Fix round 1 (m9): under one round beside a session key is refused BY NAME, 422 AMERICANO_ROUNDS_INVALID, as at the create door; a
    // count that is no whole number is a malformed body (400); a lone `{ rounds: 0 }` is the Swiss arm's body and keeps its 400.
    const refusals: [body: Record<string, unknown>, status: number, code: string][] = [
      [{ byeCredit: "average", rounds: 0 }, 422, "AMERICANO_ROUNDS_INVALID"],
      [{ matchLength: "game_out", rounds: -2 }, 422, "AMERICANO_ROUNDS_INVALID"],
      [{ byeCredit: "average", rounds: 2.5 }, 400, "VALIDATION"],
      [{ rounds: 0 }, 400, "VALIDATION"],
    ];
    for (const [bad, status, code] of refusals) {
      const res = await call(r.stageId, r.auth, bad);
      expect([res.status, res.json.error?.code], JSON.stringify(bad)).toEqual([status, code]);
    }
    expect((await configOf(r.stageId)).rounds, "the refused bodies wrote nothing").toBe(7);
  });

  it.skipIf(!HAS_DB)("RB7-A6 once Generate has drawn the rounds their number is refused AMERICANO_ROUNDS_DRAWN, config unchanged", async () => {
    const r = await rigOf(SPORTS[0]!, { start: false });
    const before = await configOf(r.stageId);
    const e = await refusal(patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none", rounds: 9 }));
    expect([e.status, e.code]).toEqual([409, "AMERICANO_ROUNDS_DRAWN"]);
    expect(await configOf(r.stageId), "nothing written, the bye credit beside it included").toEqual(before);
    // the other settings still move while round 1 has not started
    await patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none" });
    expect((await configOf(r.stageId)).byeCredit).toBe("none");
  });

  it.skipIf(!HAS_DB)("RB7-E8 a mexicano has no round count: MEXICANO_NO_ROUND_COUNT, and its view says none", async () => {
    const r = await rigOf(SPORTS[0]!, { mode: "mexicano", generate: false, start: false });
    const before = await configOf(r.stageId);
    const e = await refusal(patchAmericanoStage(r.auth, r.stageId, { byeCredit: "average", rounds: 5 }));
    expect([e.status, e.code]).toEqual([422, "MEXICANO_NO_ROUND_COUNT"]);
    expect(await configOf(r.stageId)).toEqual(before);
    const { americanoView } = await import("../americano");
    expect((await americanoView(r.auth, r.stageId)).planned_rounds).toBeNull();
  });
});

// App PR B Task 10 fix round 1 (I-3; T7's C1): the session's courts, set on the settings card beside Rounds until the draw. Every door that
// takes `courtCount` holds the same bound: 1 to AMERICANO_MAX_COURTS (⌊32 ÷ 4⌋ = 8) - the PATCH here, the create and replace doors' schema.
describe("RB7-A6 I-3 the session's courts, set until the draw", () => {
  it.skipIf(!HAS_DB)("I-3 PATCH { courtCount } alone picks the americano arm and writes it; the view reads it back; 0 and 9 are refused", async () => {
    const r = await rigOf(SPORTS[0]!, { generate: false, start: false });
    const set = await call(r.stageId, r.auth, { courtCount: 1 });
    expect([set.status, set.json.ok], JSON.stringify(set.json.error)).toEqual([200, true]);
    expect((await configOf(r.stageId)).courtCount).toBe(1);
    const { americanoView } = await import("../americano");
    expect((await americanoView(r.auth, r.stageId)).court_count, "the stepper opens at what was saved").toBe(1);
    const refusals: [body: Record<string, unknown>, status: number, code: string][] = [
      [{ courtCount: 0 }, 422, "AMERICANO_NEEDS_COURT"],
      [{ byeCredit: "average", courtCount: 0 }, 422, "AMERICANO_NEEDS_COURT"],
      // Fix round 2 (N2): above the top is refused by name too, as under one is.
      [{ courtCount: 9 }, 422, "AMERICANO_COURTS_INVALID"],
      [{ byeCredit: "average", courtCount: 40 }, 422, "AMERICANO_COURTS_INVALID"],
      [{ courtCount: 1.5 }, 400, "VALIDATION"],
    ];
    for (const [bad, status, code] of refusals) {
      const res = await call(r.stageId, r.auth, bad);
      expect([res.status, res.json.error?.code], JSON.stringify(bad)).toEqual([status, code]);
    }
    expect((await configOf(r.stageId)).courtCount, "the refused bodies wrote nothing").toBe(1);
    // The create and replace doors (`CreateStages`, both `/divisions/{id}/stages` verbs) hold the same top.
    const { CreateStages } = await import("@/server/api-v1/schemas");
    const draft = (courtCount: number) => ({ seq: 1, kind: "americano", name: "A", config: { mode: "americano", courtCount, rounds: 3 } });
    expect([CreateStages.safeParse(draft(8)).success, CreateStages.safeParse(draft(9)).success], "8 is the top, 9 refused").toEqual([true, false]);
    // ...and by name at the create door's route envelope (http.ts reads the schema's sentence back as the code).
    const { americanoSetupOf } = await import("@/server/api-v1/http");
    const nine = CreateStages.safeParse(draft(9));
    expect(nine.success ? null : americanoSetupOf(nine.error.issues)?.code, "create door: 9 courts by name").toBe("AMERICANO_COURTS_INVALID");
  });

  it.skipIf(!HAS_DB)("I-3 once anything is drawn the courts are refused AMERICANO_COURTS_DRAWN, config unchanged; the same value is no change", async () => {
    const r = await rigOf(SPORTS[0]!, { start: false });
    const before = await configOf(r.stageId);
    expect(before.courtCount, "premise: drawn on 2").toBe(2);
    const e = await refusal(patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none", courtCount: 1 }));
    expect([e.status, e.code]).toEqual([409, "AMERICANO_COURTS_DRAWN"]);
    expect(await configOf(r.stageId), "nothing written, the bye credit beside it included").toEqual(before);
    // A Save that sends the stored courts (the card sends only moved values, but an API client may) is not refused.
    await patchAmericanoStage(r.auth, r.stageId, { byeCredit: "none", courtCount: 2 });
    expect((await configOf(r.stageId)).byeCredit).toBe("none");
    // A mexicano's round 1 is drawn on its courts too.
    const m = await rigOf(SPORTS[0]!, { mode: "mexicano", start: false });
    expect((await refusal(patchAmericanoStage(m.auth, m.stageId, { courtCount: 1 }))).code).toBe("AMERICANO_COURTS_DRAWN");
  });
});

// T15 F9 (W7a review I9, m-8, m-9): an out-of-range number is refused by NAME with its range at every door that takes it, and the courts
// chosen outlive a short sign-up list. The ranges are typed from the rulings (R24 pick 3: 5-120 minutes; ruling F9: 1-60 rounds).
describe("T15 F9 the settings doors name the range", () => {
  const MINUTES = { min: 5, max: 120 };
  const ROUNDS = { min: 1, max: 60 };
  type Wire = { status: number; error?: { code?: string; min?: number; max?: number; field?: string } };
  const graph = async (verb: "POST" | "PUT", r: TruthRig, body: unknown): Promise<Wire> => {
    authDoor.current = r.auth as never;
    const req = new Request(`http://localhost/api/v1/divisions/${r.divisionId}/stages`, { method: verb, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const res = await (verb === "POST" ? stagesPost : stagesPut)(req, { params: Promise.resolve({ id: r.divisionId }) });
    return { status: res.status, error: ((await res.json()) as { error?: Wire["error"] }).error };
  };
  const patch = async (r: TruthRig, body: unknown): Promise<Wire> => {
    const { status, json } = await call(r.stageId, r.auth, body);
    return { status, error: json.error as Wire["error"] };
  };
  const named = (w: Wire) => [w.status, w.error?.code, w.error?.min, w.error?.max];

  it.skipIf(!HAS_DB)("RB7-T1 I9 minutes out of range: 422 AMERICANO_ROUND_MINUTES_REQUIRED { min, max } at POST, PUT, PATCH and a template; the ends are taken", async () => {
    // differential: today POST, PUT and PATCH answer a generic 400 VALIDATION that names no range.
    const r = await rigOf(SPORTS[0]!, { generate: false, start: false });
    const before = await stagesOf(r.divisionId);
    const WANT = [422, "AMERICANO_ROUND_MINUTES_REQUIRED", MINUTES.min, MINUTES.max];
    let checked = 0;
    for (const roundMinutes of [MINUTES.min - 1, MINUTES.max + 1, 0, -12]) {
      const timed = { matchLength: "timed", roundMinutes };
      expect(named(await patch(r, timed)), `PATCH ${roundMinutes}`).toEqual(WANT);
      expect(named(await patch(r, { roundMinutes })), `PATCH ${roundMinutes} alone`).toEqual(WANT);
      expect(named(await graph("POST", r, { ...AMERICANO_BODY("americano", timed), seq: 2 })), `POST ${roundMinutes}`).toEqual(WANT);
      expect(named(await graph("PUT", r, [AMERICANO_BODY("mexicano", timed)])), `PUT ${roundMinutes}`).toEqual(WANT);
      const night = (await import("@/server/templates/catalog")).getTemplate("americano-night")!;
      const asking = { ...night, divisions: night.divisions.map((d) => ({ ...d, stages: d.stages.map((st) => ({ ...st, config: { ...(st.config ?? {}), ...timed } })) })) } as CompetitionTemplate;
      const e = (await refusal(instantiateTemplate(r.auth, asking, { name: "F9 " + randomUUID().slice(0, 6), ends_on: "2030-12-31" }))) as { status?: number; code?: string; extra?: unknown };
      expect([e.status, e.code, e.extra], `template ${roundMinutes}`).toEqual([422, "AMERICANO_ROUND_MINUTES_REQUIRED", MINUTES]);
      checked += 5;
    }
    expect(checked).toBe(20);
    expect(await stagesOf(r.divisionId), "nothing written").toEqual(before);
    for (const roundMinutes of [MINUTES.min, MINUTES.max]) expect((await patch(r, { matchLength: "timed", roundMinutes })).status, `${roundMinutes} is in range`).toBe(200);
  });

  it.skipIf(!HAS_DB)("RB7-E8 m-8 rounds past the cap: 422 AMERICANO_ROUNDS_INVALID { min, max } at POST, PUT and PATCH; 60 is taken; a Swiss has no such cap", async () => {
    // differential: today 61 (and 10,000) rounds are stored at every door.
    const r = await rigOf(SPORTS[0]!, { generate: false, start: false });
    const before = await stagesOf(r.divisionId);
    const WANT = [422, "AMERICANO_ROUNDS_INVALID", ROUNDS.min, ROUNDS.max];
    for (const rounds of [ROUNDS.max + 1, 10_000, 0]) {
      expect(named(await patch(r, { byeCredit: "average", rounds })), `PATCH ${rounds}`).toEqual(WANT);
      expect(named(await graph("POST", r, { ...AMERICANO_BODY("americano", { rounds }), seq: 2 })), `POST ${rounds}`).toEqual(WANT);
      expect(named(await graph("PUT", r, [AMERICANO_BODY("americano", { rounds })])), `PUT ${rounds}`).toEqual(WANT);
    }
    expect(await stagesOf(r.divisionId), "nothing written").toEqual(before);
    expect((await patch(r, { byeCredit: "average", rounds: ROUNDS.max })).status).toBe(200);
    expect((await configOf(r.stageId)).rounds).toBe(ROUNDS.max);
    const swiss = await graph("POST", r, { seq: 2, kind: "swiss", name: "S", config: { rounds: ROUNDS.max + 1 } });
    expect(swiss.status, JSON.stringify(swiss.error)).toBe(201);
  });

  it.skipIf(!HAS_DB)("B-5 RB7-E8 a stage stored past the cap is taken back unchanged by PUT; any other number past it, and the same number at another slot, is refused", async () => {
    // T15 fix round 2. differential: today the Format dialog's Save of a division stored at 70 rounds (before the cap) is refused its own rounds.
    const r = await rigOf(SPORTS[0]!, { generate: false, start: false });
    await sql`update stages set config = jsonb_set(config, '{rounds}', '70'::jsonb) where id = ${r.stageId}`;
    const WANT = [422, "AMERICANO_ROUNDS_INVALID", ROUNDS.min, ROUNDS.max];
    const body = (rounds: number, seq = 1) => ({ ...AMERICANO_BODY("americano", { rounds }), seq });
    expect(named(await graph("PUT", r, [body(71)])), "one more").toEqual(WANT);
    expect(named(await graph("PUT", r, [body(69)])), "one fewer, still past the cap").toEqual(WANT);
    expect(named(await graph("PUT", r, [body(5), body(70, 2)])), "another slot").toEqual(WANT);
    expect(named(await graph("POST", r, body(70, 2))), "a new stage").toEqual(WANT);
    const taken = await graph("PUT", r, [body(70)]);
    expect(taken.status, JSON.stringify(taken.error)).toBe(200);
    const [stage] = await sql<{ config: { rounds?: number } }[]>`select config from stages where division_id = ${r.divisionId}`;
    expect(stage?.config.rounds).toBe(70);
  });

  it.skipIf(!HAS_DB)("m-9 the courts chosen for a bigger field are drawn on once the players arrive: Generate fits them to the field, the choice stays stored", async () => {
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      for (const [players, courts] of [[8, 2], [16, 4]] as const) {
        const r = await truthRig({ sport: "generic", players, rounds: 3, mode, generate: false, start: false });
        expect((await patch(r, { courtCount: 8 })).status, "premise: 8 courts chosen").toBe(200);
        await generateStageFixtures(r.auth, r.stageId);
        const roundOne = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
        expect(roundOne.length, `${mode}: ${players} players fill ${courts} courts`).toBe(courts);
        expect((await configOf(r.stageId)).courtCount, "the choice is not rewritten").toBe(8);
        checked++;
      }
    }
    expect(checked).toBe(4);
  });
});

describe("T15 F12 the view is what the API says it is", () => {
  it.skipIf(!HAS_DB)("I10 a drawn, a played and an undrawn view of each mode parse under the documented schema with no key left over", async () => {
    const strict = deepStrict(AmericanoViewReply);
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      const undrawn = await truthRig({ mode, players: 8, rounds: 3, generate: false, start: false });
      const r = await truthRig({ mode, players: 9, rounds: 3 });
      const views = [await americanoView(undrawn.auth, undrawn.stageId), await americanoView(r.auth, r.stageId)];
      const first = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1)!;
      await scoreEvent(r.auth, first.id, { expected_seq: 0, type: "core.start", payload: {} });
      await scoreEvent(r.auth, first.id, { expected_seq: 1, type: "generic.result", payload: { p1Score: 11, p2Score: 7 } } as never);
      await withdrawEntrantCascade(r.auth, r.ids[8]!);
      views.push(await americanoView(r.auth, r.stageId));
      expect([views[0]!.rounds.length, views[1]!.rounds.length > 0, views[2]!.field_changes.length > 0], `${mode}: premise`).toEqual([0, true, true]);
      for (const v of views) {
        const parsed = strict.safeParse(JSON.parse(JSON.stringify(v)));
        expect(parsed.success ? null : parsed.error.issues, mode).toBeNull();
        checked++;
      }
    }
    expect(checked).toBe(6);
  });
});
