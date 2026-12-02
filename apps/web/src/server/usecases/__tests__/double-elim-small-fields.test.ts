// W6 double elimination, app PR A, Task 11 (RB6-E1, RB6-E2; design §5.5): a double elimination with 0 or 1 entrants is refused BY NAME.
//
// Before this the app already refused (generate-tx.ts `entrants.length < 2`, for every stage kind) but with the generic STAGE_NOT_READY, so the
// organiser read "This stage isn't ready yet." The refusal now carries `DE_TOO_FEW_ENTRANTS` (422) and is thrown before any generator call, so
// the organiser reads the app's own sentence whatever the engine does below 2 (10.x returned the winners' fixtures and no grand final; 11.0.0 on
// throws CONFIG_INVALID `double_elim_needs_two`, which has no sentence in the reader's language).
//
// Every refusal test asserts the CODE, never "refused": the generic STAGE_NOT_READY check still refuses, so a test that only awaited a rejection
// would stay green with the new throw deleted. Expected values are the rulebook's (the code, its status, "at least 2"); the lines a field of 2 and
// of 3 draws are the engine's own generator output. Both sports are driven (badminton: the individual; football: the team).
//
// Real Postgres; skipped without DATABASE_URL.
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-small-fields.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { generateDoubleElim } from "@seazn/engine/scheduling";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures, rebuildStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** The two sports: badminton is the individual entrant, football the team (the registry's own default kinds differ). */
const SPORTS = ["badminton", "football"] as const;
type Sport = (typeof SPORTS)[number];

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  entrants: string[];
}

/** A pro org, a division of `n` seeded entrants of `sport`, and ONE stage of `kind` (never generated here). */
async function rig(sport: Sport, n: number, kind: "double_elim" | "knockout" = "double_elim", config: Record<string, unknown> = {}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 small " + suffix, visibility: "private", branding: {} });
  const m = builtinModules.find((x) => x.key === sport);
  if (m === undefined) throw new Error(`premise: the engine registry has no ${sport}`);
  const variant = Object.keys(m.variants)[0]!;
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: sport,
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  const kindOf = m.entrantModel?.defaultKind ?? "individual";
  const created =
    n === 0
      ? []
      : await createEntrants(
          auth,
          division.id,
          Array.from({ length: n }, (_, i) => ({ kind: kindOf, display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
        );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind, name: "Bracket", config, progression: null });
  return { auth, divisionId: division.id, stageId: stage!.id, entrants: created.map((e) => e.id) };
}

const fixtureCount = async (stageId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${stageId}`)[0]!.n;

const extKeys = async (stageId: string) =>
  (await sql<{ ext_key: string }[]>`select ext_key from fixtures where stage_id = ${stageId} order by ext_key`).map((r) => r.ext_key);

/** The error an action ends in; a call that does not throw is a test failure naming the premise. */
async function thrown(run: Promise<unknown>): Promise<{ code?: string; status?: number; message: string; extra?: Record<string, unknown> }> {
  try {
    await run;
  } catch (err) {
    return err as { code?: string; status?: number; message: string; extra?: Record<string, unknown> };
  }
  throw new Error("premise: the call was expected to be refused and was not");
}

const NAME = { code: "DE_TOO_FEW_ENTRANTS", status: 422, message: "A double elimination needs at least 2 entrants." } as const;

describe.skipIf(!HAS_DB)("W6 a double elimination below 2 entrants is refused by name", () => {
  for (const sport of SPORTS) {
    for (const n of [0, 1]) {
      // differential: today STAGE_NOT_READY with the generic sentence ("need at least 2 active entrants to generate")
      it(`X-DE-16 W6 ${n} entrant${n === 1 ? "" : "s"} (${sport}): Generate refuses by name, never "up to date", and writes nothing`, async () => {
        const r = await rig(sport, n);
        expect(r.entrants.length, "premise: the field the case names").toBe(n);
        const err = await thrown(generateStageFixtures(r.auth, r.stageId));
        expect(err.code, "the named code, not the generic STAGE_NOT_READY").toBe(NAME.code);
        expect(err.status).toBe(NAME.status);
        expect(err.message).toBe(NAME.message);
        expect(err.extra, "the count rides beside the code").toMatchObject({ entrants: n, stage_id: r.stageId });
        expect(await fixtureCount(r.stageId), "nothing written").toBe(0);
      }, 120_000);
    }
  }

  // W6 app PR B Task 0 (X-DE-16; RB6-E1, E2): engine 11 throws CONFIG_INVALID `double_elim_needs_two` below 2 entrants. The app's own refusal is
  // thrown BEFORE any generator call, so the organiser reads the app's named sentence and the engine's reason never reaches the wire. An
  // expected-green pin: it goes red the day the Generate gate moves behind the generator call.
  it("X-DE-16 Generate at 0 and at 1 entrants still answers the app's named refusal, never the engine's", async () => {
    let checked = 0;
    for (const n of [0, 1]) {
      const r = await rig("badminton", n);
      const err = await thrown(generateStageFixtures(r.auth, r.stageId));
      expect(err.code, `n=${n}: the app's named code`).toBe(NAME.code);
      expect(err.status, `n=${n}`).toBe(NAME.status);
      // the response body is the code, the sentence and the envelope's fields: none of them is the engine's reason
      expect(JSON.stringify({ code: err.code, message: err.message, extra: err.extra }), `n=${n}: no engine reason in the body`).not.toContain("double_elim_needs_two");
      expect(await fixtureCount(r.stageId), `n=${n}: nothing written`).toBe(0);
      checked++;
    }
    expect(checked, "anti-vacuity: 0 and 1 entrants").toBe(2);
  }, 120_000);

  it("X-DE-16 W6 a second Generate on the same empty stage is refused the same way (the stage stays refused)", async () => {
    const r = await rig("badminton", 1);
    const first = await thrown(generateStageFixtures(r.auth, r.stageId));
    const second = await thrown(generateStageFixtures(r.auth, r.stageId));
    expect(first.code).toBe(NAME.code);
    expect(second.code, "a repeat is not 'up to date'").toBe(NAME.code);
    expect(await fixtureCount(r.stageId)).toBe(0);
  }, 120_000);

  it("X-DE-16 W6 Rebuild on a stage that was never drawn, with 1 entrant, is refused by the same name", async () => {
    const r = await rig("badminton", 1);
    const err = await thrown(rebuildStageFixtures(r.auth, r.stageId));
    expect(err.code).toBe(NAME.code);
    expect(await fixtureCount(r.stageId)).toBe(0);
  }, 120_000);

  for (const n of [0, 1]) {
    it(`X-DE-16 W6 Start with ${n} entrant${n === 1 ? "" : "s"} is refused by the same name`, async () => {
      const r = await rig("badminton", n);
      expect(r.entrants.length, "premise: the field the case names").toBe(n);
      const err = await thrown(startDivision(r.auth, r.divisionId));
      expect(err.code, "Start draws the first stage through Generate: same refusal").toBe(NAME.code);
      expect(err.extra, "the count rides beside the code").toMatchObject({ entrants: n, stage_id: r.stageId });
      expect(await fixtureCount(r.stageId)).toBe(0);
      const [d] = await sql<{ status: string }[]>`select status from divisions where id = ${r.divisionId}`;
      expect(d!.status, "the division did not start").not.toBe("active");
    }, 120_000);
  }

  for (const sport of SPORTS) {
    it(`X-DE-16 W6 a bracket whose roster fell to 1 before Start refuses by name, never patches to empty (${sport})`, async () => {
      const r = await rig(sport, 2);
      await generateStageFixtures(r.auth, r.stageId);
      const before = await extKeys(r.stageId);
      expect(before.length, "premise: a field of 2 drew lines").toBeGreaterThan(0);
      await withdrawEntrantCascade(r.auth, r.entrants[1]!);
      const err = await thrown(generateStageFixtures(r.auth, r.stageId));
      expect(err.code, `${sport}: the withdrawn entrant no longer counts`).toBe(NAME.code);
      expect(err.extra).toMatchObject({ entrants: 1 });
      expect(await extKeys(r.stageId), "never patched to empty").toEqual(before);
    }, 120_000);
  }
});

describe.skipIf(!HAS_DB)("W6 the boundary and the other formats are unchanged", () => {
  // The engine's own declaration of the lines (derived from the generator, not from the stored rows); pins, no defect expected (ruling 304).
  // W6 app B Task 9: a stage created with no setting is stored with the reset ON, so both settings are drawn and each is compared to the engine's own call
  // with the SAME flag (the stage's stored value, never the generator's default).
  for (const n of [2, 3]) {
    for (const bracketReset of [false, true]) {
      it(`X-DE-16 W6 n=${n}, reset ${bracketReset ? "on" : "off"} still generates the engine's own lines`, async () => {
        const r = await rig("badminton", n, "double_elim", { bracketReset });
        await generateStageFixtures(r.auth, r.stageId);
        const expected = generateDoubleElim({ entrants: r.entrants, bracketReset }).fixtures.map((f) => f.id).sort();
        expect(expected.length, "premise: the engine draws lines for this field").toBeGreaterThan(0);
        expect(expected.includes("gf-reset"), "premise: the engine draws the reset exactly when asked").toBe(bracketReset);
        expect(await extKeys(r.stageId)).toEqual(expected);
      }, 120_000);
    }
  }

  // another format: unchanged, pin. A knockout with 1 entrant keeps the generic refusal (it is not this family's).
  it("W6 a knockout with 1 entrant keeps its own refusal, not the double elimination's", async () => {
    const r = await rig("badminton", 1, "knockout");
    const err = await thrown(generateStageFixtures(r.auth, r.stageId));
    expect(err.code).toBe("STAGE_NOT_READY");
    expect(err.code).not.toBe(NAME.code);
    expect(await fixtureCount(r.stageId)).toBe(0);
  }, 120_000);
});
