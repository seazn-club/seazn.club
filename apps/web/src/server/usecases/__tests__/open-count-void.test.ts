// W6 double elimination, app PR A, Task 6 (RB6-B3, B4, E6; call 32, ruling 306(d), narrowed): the open count auto-advance waits on reads a
// STORED VOID LINE as settled, for every stage kind - the generator's, a double elimination's draw-dead line, a cascade void, an organiser's
// online No result - and still holds on a genuinely open line and on a recorded abandon that decided nobody.
//
// What this does NOT add: a trigger. `maybeAutoAdvance` is asked only after a write with a decided result or a `core.void`; a No result folds to
// outcome null and asks nothing. So the arms below are "the NEXT decided result completes the stage over the void line", and the twin of each
// is "a No result recorded last leaves the stage running, and Complete succeeds".
//
// Expected values come from the rulebook (RB6-B3/B4/E6: a draw-dead line is never owed), the reference's dead-seat table (`doubleElimDeadLines`),
// the engine's own `settleOffered` (the one reading of "owed the organiser's settle", stated in `recorded-abandon.ts`) and the status enum the schema
// allows - never from a count typed from what the product answers. Every set reports how many items it checked; zero fails.
// single-sport notes: the per-row table reads no sport field (the count is keyed on the stage kind and the row, nothing else); the n=5 double
// elimination runs badminton (a played result) and the registry's first team sport (a walkover result); the No result arms are chess's (only an
// online chess board writes one: `external-play/resolve.ts`), and Swiss is refused by that writer, so its arm is the table plus the refusal.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/open-count-void.test.ts
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { BRACKET_KINDS as LEVEL_FORBIDDEN_KINDS, DRAW_KINDS, StageKind, settleOffered } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { PAIR_MINTING_STAGE_KINDS } from "@/lib/chess-individual-only-rule";
import { FIXTURE_STATUSES } from "@/lib/fixture-status";
import { sql, withTenant } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { BRACKET_KINDS } from "@/server/engine-db/competition";
import { stageOpenCount } from "@/server/engine-db/stage-open-count";
import { fixtureRow, playBadminton, post, rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { log } from "@/server/logger";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { createCompetition } from "../competitions";
import { createDivision, patchDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { noResultOffer } from "../external-play/no-result";
import { resolveExternalPlay } from "../external-play/resolve";
import { startDivision } from "../schedule";
import { maybeAutoAdvance } from "../scoring";
import { completeStage, createStages, generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { startedDivisionWithFixture } from "./_rig";
import { seedOrg } from "./_seed";
import { seedOnlineChessRound, type SeedOnlineChessRoundResult, type SeedRoundBoard } from "./_external-play-seed";

// A settle on a game on file ends the game at Lichess after the response; stubbed here (external-play-resolve.test.ts does the same).
vi.mock("../external-play/end-game", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../external-play/end-game")>()),
  endLichessGame: vi.fn(async () => true),
}));

const HAS_DB = !!process.env.DATABASE_URL;
const dbDescribe = describe.skipIf(!HAS_DB);

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const stageStatus = async (stageId: string) => (await sql<{ s: string }[]>`select status as s from stages where id = ${stageId}`)[0]!.s;
const autoAdvances = async (divisionId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${divisionId} and type = 'stage_auto_advanced'`)[0]!.n;


/** A four-entrant knockout with a third-place line, auto-advance on, both semi-finals played (home wins): the final and the third-place line are left. */
async function knockoutAtFinal() {
  const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4, stageConfig: { thirdPlace: true } });
  await patchDivision(s.auth, s.divisionId, { auto_progress: true });
  const seated = (await rowsOf(s.stageId)).filter((r) => r.home_entrant_id && r.away_entrant_id);
  expect(seated.length, "rig: two semi-finals are seated").toBe(2);
  for (const semi of seated) await playBadminton(s.auth, semi.id, true);
  const lines = await sql<{ id: string; third_place: boolean }[]>`select id, third_place from fixtures where stage_id = ${s.stageId}`;
  const thirdId = lines.find((l) => l.third_place)?.id;
  expect(thirdId, "rig: the third-place line").toBeDefined();
  const finalRow = (await rowsOf(s.stageId)).find((r) => r.winner_to_fixture === null && r.id !== thirdId);
  expect(finalRow, "rig: the final").toBeDefined();
  return { s, third: await fixtureRow(thirdId!), final: finalRow! };
}

// ─── 1. the per-row table: every stage kind x every stored shape ────────────────────────────────────────────────────────

const ALL_KINDS = StageKind.options as readonly string[];
/** The app's bracket-shaped kinds: the ones that hold the expunge guard (the open count never sees a withdrawal's expunge in one). */
const BRACKETS = BRACKET_KINDS as readonly string[];
/** The engine's two halves of StageKind: where a level result is forbidden (brackets AND the ladder), and the draw kinds. */
const LEVEL_FORBIDDEN = [...LEVEL_FORBIDDEN_KINDS] as string[];
const DRAWS = [...DRAW_KINDS] as string[];

/** Write a ledger by hand and set the stored row (active-abandon-reason.test.ts's own scene). */
async function scene(fixtureId: string, status: string, outcome: unknown, events: readonly { type: string; payload: unknown }[]) {
  await sql`delete from score_events where fixture_id = ${fixtureId}`;
  for (const [i, e] of events.entries()) {
    await sql`insert into score_events (id, fixture_id, seq, type, payload, recorded_at)
              values (${randomUUID()}, ${fixtureId}, ${i + 1}, ${e.type}, ${sql.json(e.payload as never)}, now())`;
  }
  await sql`update fixtures set status = ${status}, outcome = ${outcome === null ? null : sql.json(outcome as never)} where id = ${fixtureId}`;
}
const countOf = (auth: AuthCtx, stageId: string, kind: string) => withTenant(auth.orgId, (tx) => stageOpenCount(tx, stageId, kind));

/** The stored shapes of an `abandoned` row, told apart by the ledger alone (recorded-abandon.ts). */
const START = { type: "core.start", payload: {} };
const ABANDONED_SHAPES = {
  // The generator's void, a draw-dead line, a cascade void: status `abandoned`, no ledger at all.
  generator_void: { outcome: null, events: [] as { type: string; payload: unknown }[] },
  // A scorer's abandon that decided nobody.
  recorded_abandon: { outcome: null, events: [START, { type: "core.abandon", payload: { reason: "rain" } }] },
  // An abandon that left a level result.
  level_abandon: { outcome: { kind: "draw" }, events: [START, { type: "core.abandon", payload: { reason: "rain" } }] },
  // The organiser's online No result (rebase ruling D3).
  no_result: { outcome: null, events: [{ type: "core.abandon", payload: { reason: "no result", noResult: true } }] },
  // A withdrawal's expunge (ruling 105).
  expunge: { outcome: null, events: [{ type: "core.abandon", payload: { reason: "withdrew", expunge: true } }] },
} as const;
type ShapeName = keyof typeof ABANDONED_SHAPES;

/** What each abandoned shape reads as, per half of StageKind, stated from `recorded-abandon.ts`'s doc and cross-checked against the engine's
 *  `settleOffered` below. `throws`: a bracket-shaped stage holding an expunge is a broken assumption, loud. */
const EXPECT: Record<ShapeName, { draw: number; levelForbidden: number | "throws" }> = {
  generator_void: { draw: 0, levelForbidden: 0 }, // a stored void line is settled, every kind (call 32)
  recorded_abandon: { draw: 1, levelForbidden: 1 }, // decided nobody: owed the organiser's settle, every kind (W2a)
  level_abandon: { draw: 0, levelForbidden: 1 }, // a level result: fine in a table, a bracket cannot hold it
  no_result: { draw: 0, levelForbidden: 1 }, // the organiser's No result IS the table's settle; a bracket still owes a winner
  expunge: { draw: 0, levelForbidden: "throws" }, // the match left the table; a bracket never holds one
};
/** What the ENGINE answers for each kind. The ladder is level-forbidden there but not bracket-shaped (no expunge guard), and the engine's
 *  level-forbidden arm does not read `expunged`, so it reads an expunge in a ladder as owed. The product does not ask it that way (`wantOf`). */
const engineWantOf = (kind: string, name: ShapeName): number | "throws" => {
  const half = LEVEL_FORBIDDEN.includes(kind) ? "levelForbidden" : "draw";
  const want = EXPECT[name][half];
  return name === "expunge" && want === "throws" && !BRACKETS.includes(kind) ? 1 : want;
};
/** W7a Task 9 (G1, RB7-O3): a pair round (americano/mexicano, the kinds that mint pairs) owes nothing on any abandoned shape - its abandon is
 *  terminal with a credit for each of the four (`stageSettleOffered`) - though the engine's table arm offers a settle there. */
const PAIR_ROUND: readonly string[] = PAIR_MINTING_STAGE_KINDS;
/** RB7-D31: a ladder reads as a table. A level result there is a draw and owes nothing, and so do a No result and an expunge; only an
 *  abandon that decided nobody is still the organiser's to settle. */
const LADDER_WANT: Record<ShapeName, number> = { generator_void: 0, recorded_abandon: 1, level_abandon: 0, no_result: 0, expunge: 0 };
const wantOf = (kind: string, name: ShapeName): number | "throws" => {
  if (PAIR_ROUND.includes(kind)) return 0;
  return kind === "ladder" ? LADDER_WANT[name] : engineWantOf(kind, name);
};
const OPEN_STATUSES = ["scheduled", "in_play", "needs_decision"] as const;
const SETTLED_STATUSES = ["decided", "forfeited", "finalized", "cancelled"] as const;

dbDescribe("W6 open count: the per-row table over every stage kind", () => {
  it("W6 open count: the table covers every stage kind the engine declares and every status the schema allows", () => {
    expect(ALL_KINDS.length, "anti-vacuity: the engine's stage kinds").toBe(9);
    expect(BRACKETS.length, "the four bracket-shaped kinds").toBe(4);
    expect(LEVEL_FORBIDDEN.length + DRAWS.length, "the engine's two halves cover every kind").toBe(ALL_KINDS.length);
    expect([...LEVEL_FORBIDDEN, ...DRAWS].sort(), "and they are the engine's own kinds").toEqual([...ALL_KINDS].sort());
    expect([...OPEN_STATUSES, ...SETTLED_STATUSES, "abandoned"].sort(), "every stored status is classified here").toEqual([...FIXTURE_STATUSES].sort());
  });

  it("W6 open count: the engine's own settle offer agrees with each abandoned shape's expected reading", () => {
    let checked = 0;
    for (const kind of ALL_KINDS) {
      for (const [name, shape] of Object.entries(ABANDONED_SHAPES) as [ShapeName, (typeof ABANDONED_SHAPES)[ShapeName]][]) {
        // The generator's void has no ledger, so no abandon is "active": it is never asked of the engine. A bracket's expunge never reaches it.
        const want = engineWantOf(kind, name);
        if (name === "generator_void" || want === "throws") continue;
        const owed = settleOffered({}, kind as never, {
          outcome: shape.outcome as never,
          abandoned: true,
          expunged: name === "expunge",
          noResult: name === "no_result",
          state: null,
        });
        expect(owed ? 1 : 0, `${kind} / ${name}: engine settleOffered`).toBe(want);
        checked++;
      }
    }
    // 9 kinds x 4 asked shapes, less the 4 bracket-shaped kinds' expunge.
    expect(checked, "anti-vacuity: shape x kind pairs compared").toBe(ALL_KINDS.length * 4 - BRACKETS.length);
  });

  it("W6 open count: every stored status and abandoned shape, one row each, in every stage kind", async () => {
    const { auth } = await seedOrg("pro");
    const rig = await startedDivisionWithFixture(auth);
    const { stageId, fixtureIds } = rig.stages[0]!;
    const fixtureId = fixtureIds[0]!;
    let checked = 0;
    for (const kind of ALL_KINDS) {
      for (const status of OPEN_STATUSES) {
        await scene(fixtureId, status, status === "needs_decision" ? { kind: "draw" } : null, []);
        expect(await countOf(auth, stageId, kind), `${kind} / ${status} is still owed`).toBe(1);
        checked++;
      }
      for (const status of SETTLED_STATUSES) {
        await scene(fixtureId, status, null, []);
        expect(await countOf(auth, stageId, kind), `${kind} / ${status} is finished`).toBe(0);
        checked++;
      }
      for (const [name, shape] of Object.entries(ABANDONED_SHAPES) as [ShapeName, (typeof ABANDONED_SHAPES)[ShapeName]][]) {
        await scene(fixtureId, "abandoned", shape.outcome, shape.events);
        const want = wantOf(kind, name);
        if (want === "throws") {
          await expect(countOf(auth, stageId, kind), `${kind} / ${name}`).rejects.toThrow(/bracket stage holds an expunge abandon/);
        } else {
          expect(await countOf(auth, stageId, kind), `${kind} / abandoned ${name}`).toBe(want);
        }
        checked++;
      }
    }
    expect(checked, "anti-vacuity: kinds x (statuses + abandoned shapes)").toBe(
      ALL_KINDS.length * (OPEN_STATUSES.length + SETTLED_STATUSES.length + Object.keys(ABANDONED_SHAPES).length),
    );
  }, 120_000);

  it("W6 open count: a stage with no fixtures owes nothing, in every kind (the empty case)", async () => {
    const { auth } = await seedOrg("pro");
    const rig = await startedDivisionWithFixture(auth);
    const { stageId, fixtureIds } = rig.stages[0]!;
    await sql`delete from score_events where fixture_id = ${fixtureIds[0]!}`;
    await sql`delete from fixtures where stage_id = ${stageId}`;
    let checked = 0;
    for (const kind of ALL_KINDS) {
      expect(await countOf(auth, stageId, kind), kind).toBe(0);
      checked++;
    }
    expect(checked).toBe(ALL_KINDS.length);
  }, 60_000);

  it("W6 open count: a bracket stage holding an expunge abandon is refused loudly and the stage does not advance", async () => {
    // A bracket never holds a withdrawal's expunge (it answers one with a walkover), so this is planted by raw SQL: a decided semi pair and an
    // `abandoned` third line carrying the expunge ledger. The guard must throw (logged as auto_advance_check_failed) and answer "not ready".
    const { s, third, final } = await knockoutAtFinal();
    await scene(third.id, "abandoned", null, [{ type: "core.abandon", payload: { reason: "withdrew", expunge: true } }]);
    const spy = vi.spyOn(log, "error");
    try {
      await playBadminton(s.auth, final.id, true);
      const events = spy.mock.calls.map((c) => (c[0] as { event?: string }).event);
      expect(events, "the guard's throw is logged by the open count's catch").toContain("auto_advance_check_failed");
    } finally {
      spy.mockRestore();
    }
    expect(await stageStatus(s.stageId), "never advanced over the planted expunge").toBe("active");
    expect(await autoAdvances(s.divisionId)).toBe(0);
  }, 180_000);
});

// ─── 2. double elimination: the draw-dead line (the real producer: Generate's insert) ───────────────────────────────────

function secondSport(): string {
  const m = builtinModules.find((x) => x.entrantModel?.defaultKind === "team");
  if (m === undefined) throw new Error("premise: the engine declares no team sport");
  return m.key;
}

interface DeRig {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  entrants: string[];
}
async function deRig(n: number, sport: string, config: Record<string, unknown> = {}): Promise<DeRig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 open " + suffix, visibility: "private", branding: {} });
  const m = builtinModules.find((x) => x.key === sport)!;
  const variant = Object.keys(m.variants)[0]!;
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: sport,
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  const kind = m.entrantModel?.defaultKind ?? "individual";
  const created = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind, display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
  );
  await patchDivision(auth, division.id, { auto_progress: true });
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config, progression: null });
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  return { auth, divisionId: division.id, stageId: stage!.id, entrants: created.map((e) => e.id) };
}

/** The next playable line (both seats filled, scheduled), or undefined. */
async function nextLine(stageId: string, skip: (extKey: string | null) => boolean = () => false) {
  return (await rowsOf(stageId)).find((f) => f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null && !skip(f.ext_key));
}

type Writer = (r: DeRig, line: Awaited<ReturnType<typeof nextLine>> & object, homeWins: boolean) => Promise<void>;
const PLAYED: Writer = async (r, line, homeWins) => { await playBadminton(r.auth, line!.id, homeWins); };
/** Sport-blind: a walkover decides a line in every sport. The away side loses unless `homeWins` is false. */
const WALKOVER: Writer = async (r, line, homeWins) => {
  await post(r.auth, line!.id, "core.forfeit", { by: homeWins ? line!.away_entrant_id : line!.home_entrant_id, reason: "walkover" });
};

/** Play every line; after each one record the stage's status. Every line before the last must leave the stage `active`. */
async function playOut(r: DeRig, write: Writer, homeWinsFor: (extKey: string | null) => boolean = () => true, skip?: (extKey: string | null) => boolean) {
  const statuses: string[] = [];
  for (let pass = 0; pass < 40; pass++) {
    const line = await nextLine(r.stageId, skip);
    if (line === undefined) break;
    await write(r, line, homeWinsFor(line.ext_key));
    statuses.push(await stageStatus(r.stageId));
  }
  return statuses;
}

/** `ext_key`s of the lines the reference says the draw leaves with two dead seats (the void lines), `LB a.b` -> `lb-r{a-1}-i{b-1}`. */
const voidKeysFor = (n: number) => doubleElimDeadLines(n).filter((d) => d.dead === 2).map((d) => `lb-r${d.round - 1}-i${d.game - 1}`);

dbDescribe("W6 open count: a double elimination advances over its draw-dead line", () => {
  it("X-DE-8 W6 open count: an n=5 double elimination with its void line advances", async () => {
    const r = await deRig(5, "badminton");
    const voidKeys = voidKeysFor(5);
    expect(voidKeys.length, "anti-vacuity: the reference lists a void line at n=5").toBeGreaterThan(0);
    const voids = await sql<{ ext_key: string; status: string; n: number }[]>`
      select f.ext_key, f.status, (select count(*)::int from score_events e where e.fixture_id = f.id) as n
        from fixtures f where f.stage_id = ${r.stageId} and f.status = 'abandoned' order by f.ext_key`;
    expect(voids.map((v) => v.ext_key), "rows about: the stored void lines are the reference's").toEqual(voidKeys);
    expect(voids.every((v) => v.n === 0), "no event behind a void line").toBe(true);
    const statuses = await playOut(r, PLAYED);
    expect(statuses.length, "anti-vacuity: lines played").toBeGreaterThan(0);
    // A genuinely open line blocks: every write before the last leaves the stage running.
    expect(statuses.slice(0, -1).every((s) => s === "active"), `the stage held until the last line (${statuses.join(",")})`).toBe(true);
    // differential: today it waits (Task 1's observation 2: stage `active`, 0 stage_auto_advanced, open = [lb-r0-i1:abandoned])
    expect(statuses.at(-1), "the last decided result completes the stage").toBe("complete");
    expect(await autoAdvances(r.divisionId), "advanced once").toBe(1);
  }, 240_000);

  it("X-DE-8 W6 open count: an n=5 double elimination advances in another sport too", async () => {
    const r = await deRig(5, secondSport());
    const statuses = await playOut(r, WALKOVER);
    expect(statuses.length, "anti-vacuity: lines walked over").toBeGreaterThan(0);
    expect(statuses.slice(0, -1).every((s) => s === "active"), statuses.join(",")).toBe(true);
    expect(statuses.at(-1)).toBe("complete");
    expect(await autoAdvances(r.divisionId)).toBe(1);
  }, 240_000);

  it("X-DE-8 W6 open count: after a withdrawal mid-way the n=5 stage still advances over its void line", async () => {
    const r = await deRig(5, "badminton");
    const first = await nextLine(r.stageId);
    expect(first, "rig: a playable line").toBeDefined();
    const done = await playBadminton(r.auth, first!.id, true);
    await withdrawEntrantCascade(r.auth, done.away_entrant_id!);
    expect(await stageStatus(r.stageId), "premise: not finished by one result and a withdrawal").toBe("active");
    const statuses = await playOut(r, PLAYED);
    expect(await stageStatus(r.stageId), `the stage advanced after the withdrawal (${statuses.join(",")})`).toBe("complete");
    expect(await autoAdvances(r.divisionId)).toBe(1);
  }, 240_000);

  it("W6 open count: a second ask after the stage completed is a no-op", async () => {
    const r = await deRig(5, "badminton");
    await playOut(r, PLAYED);
    expect(await stageStatus(r.stageId)).toBe("complete");
    await maybeAutoAdvance(r.auth, r.stageId, r.divisionId);
    await maybeAutoAdvance(r.auth, r.stageId, r.divisionId);
    expect(await autoAdvances(r.divisionId), "advanced once, however often asked").toBe(1);
  }, 240_000);

  it("W6 open count: an unneeded reset is still not owed, and an owed one still holds the stage", async () => {
    // W6 (X-DE-11, ruling 293): the open count reads the reset's STORED row - the stored void line when the grand final did not earn it, a seated
    // scheduled line when it did - never the grand final's winner and home seat.
    const owed = await deRig(4, "badminton", { bracketReset: true });
    const resetKey = "gf-reset";
    expect((await rowsOf(owed.stageId)).some((f) => f.ext_key === resetKey), "premise: a bracketReset stage stores a gf-reset line").toBe(true);
    // The LB champion (the away side) wins the grand final: the reset is owed and holds the stage until it is played.
    const afterGf = await playOut(owed, PLAYED, (k) => k !== "gf", (k) => k === resetKey);
    expect(afterGf.every((s) => s === "active"), `the owed reset keeps the stage running (${afterGf.join(",")})`).toBe(true);
    const reset = await fixtureRow((await rowsOf(owed.stageId)).find((f) => f.ext_key === resetKey)!.id);
    expect([reset.status, reset.home_entrant_id !== null && reset.away_entrant_id !== null], "the reset is seated and owed").toEqual(["scheduled", true]);
    await playBadminton(owed.auth, reset.id, true);
    expect(await stageStatus(owed.stageId), "played, the reset completes it").toBe("complete");

    // The WB champion wins the grand final: the reset is never played, and the stage completes without it.
    const unneeded = await deRig(4, "badminton", { bracketReset: true });
    const statuses = await playOut(unneeded, PLAYED, () => true, (k) => k === resetKey);
    expect(statuses.length, "anti-vacuity").toBeGreaterThan(0);
    const unplayed = (await rowsOf(unneeded.stageId)).find((f) => f.ext_key === resetKey)!;
    expect([unplayed.status, unplayed.outcome, unplayed.home_entrant_id, unplayed.away_entrant_id], "the reset was never played: the stored void line").toEqual(["abandoned", null, null, null]);
    expect(await stageStatus(unneeded.stageId), "complete over an unplayed, unneeded reset").toBe("complete");
  }, 300_000);
});

// ─── 3. a knockout whose third-place line is a stored void ──────────────────────────────────────────────────────────────

dbDescribe("W6 open count: a knockout advances over a stored void third-place line", () => {
  it("W6 open count: a knockout whose third-place line is a cascade void advances", async () => {
    // The cascade writes this row when both seats of the third-place line are dead (S/bracket-seats.ts, the `abandoned` update): status
    // `abandoned`, no outcome, both seats empty, no event. The product cannot leave the final live while both semi losers are dead without
    // departure (a departure is a double walkover, written `forfeited`), so the stored shape is planted by raw SQL; the open count is what is under test.
    const { s, third, final } = await knockoutAtFinal();
    await sql`update fixtures set status = 'abandoned', outcome = null, home_entrant_id = null, away_entrant_id = null where id = ${third.id}`;
    expect(await fixtureRow(third.id), "rows about: a stored void, no event").toMatchObject({ status: "abandoned", outcome: null, home_entrant_id: null });
    expect((await sql<{ n: number }[]>`select count(*)::int as n from score_events where fixture_id = ${third.id}`)[0]!.n).toBe(0);
    expect(await stageStatus(s.stageId), "premise: running before the final").toBe("active");
    await playBadminton(s.auth, final.id, true);
    // differential: today the stored void is open to the count and the stage waits
    expect(await stageStatus(s.stageId)).toBe("complete");
    expect(await autoAdvances(s.divisionId)).toBe(1);
  }, 240_000);

  it("W6 open count: the same knockout with its third-place line unplayed still holds", async () => {
    const { s, final } = await knockoutAtFinal();
    await playBadminton(s.auth, final.id, true);
    expect(await stageStatus(s.stageId), "an unplayed third-place line is owed").toBe("active");
    expect(await autoAdvances(s.divisionId)).toBe(0);
  }, 240_000);

  it("W6 open count: a knockout whose third-place line is a level abandon still holds when the final is decided", async () => {
    // A bracket cannot hold a level result, so an abandon that left one is owed the organiser's settle (the engine's `settleOffered`, bracket arm);
    // the same row in a table would be settled. Planted by raw SQL (the bracket's own write refuses a level result), and driven through
    // `maybeAutoAdvance`.
    const { s, third, final } = await knockoutAtFinal();
    await scene(third.id, "abandoned", { kind: "draw" }, ABANDONED_SHAPES.level_abandon.events);
    // `completeStage`'s own guard would refuse this stage whatever the count said, so the stage status cannot tell a wrong kind handed to the
    // count; the spy can: the count must answer "owed" and `completeStage` must never be asked.
    const stages = await import("../stages");
    const spy = vi.spyOn(stages, "completeStage");
    try {
      await playBadminton(s.auth, final.id, true);
      expect(spy, "the count held the stage: completeStage was never called").not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    expect(await stageStatus(s.stageId), "the held level abandon keeps the bracket open").toBe("active");
    expect(await autoAdvances(s.divisionId)).toBe(0);
  }, 240_000);

  it("W6 open count: a bracket's recorded abandon and its level abandon still hold, and a withdrawal's expunge never reaches one", async () => {
    // Pins the kept bracket arms through the real count over a stored line (the table above covers every kind; this names the three).
    const { auth } = await seedOrg("pro");
    const rig = await startedDivisionWithFixture(auth);
    const { stageId, fixtureIds } = rig.stages[0]!;
    const fixtureId = fixtureIds[0]!;
    await scene(fixtureId, "abandoned", null, ABANDONED_SHAPES.recorded_abandon.events);
    expect(await countOf(auth, stageId, "knockout"), "a recorded abandon in a bracket holds").toBe(1);
    await scene(fixtureId, "abandoned", { kind: "draw" }, ABANDONED_SHAPES.level_abandon.events);
    expect(await countOf(auth, stageId, "double_elim"), "a level abandon in a bracket holds").toBe(1);
    expect(await countOf(auth, stageId, "league"), "the same row in a league is settled").toBe(0);
  }, 60_000);
});

// ─── 4. league and group: an organiser's online No result ───────────────────────────────────────────────────────────────

dbDescribe("W6 open count: a stage advances over an organiser's No result", () => {
  async function round(kind: "league" | "group", fixtures = 3): Promise<SeedOnlineChessRoundResult> {
    const r = await seedOnlineChessRound({ fixtures, scheduledAt: new Date(Date.now() - 5 * 60_000) });
    // The stage kind before any event: the fixture's cfg freezes at its FIRST event (external-play-resolve.test.ts does the same for a knockout).
    if (kind !== "league") await sql`update stages set kind = ${kind} where id = ${r.stageId}`;
    await sql`
      insert into stage_round_opens (stage_id, org_id, round_no, opened_by, opened_at)
      values (${r.stageId}, ${r.orgId}, 1, ${r.ownerUserId}, now() - interval '5 minutes')`;
    await patchDivision(r.owner, r.divisionId, { auto_progress: true });
    for (const b of r.boards) await gameBridge(r, b);
    return r;
  }
  async function gameBridge(r: SeedOnlineChessRoundResult, b: SeedRoundBoard) {
    await sql`
      insert into fixture_external_play
        (fixture_id, org_id, status, scheduled_at_basis, challenge_id, white_side, white_lichess_id, black_lichess_id)
      values (${b.fixtureId}, ${r.orgId}, 'live', now() - interval '5 minutes', ${`gm-${randomUUID().slice(0, 12)}`},
              'home', ${b.home.lichessId}, ${b.away.lichessId})`;
  }
  const fixtureOf = async (id: string) => (await sql<{ status: string; outcome: unknown }[]>`select status, outcome from fixtures where id = ${id}`)[0]!;

  for (const kind of ["league", "group"] as const) {
    it(`W6 open count: a ${kind} advances on its last decided result over an earlier No result`, async () => {
      const r = await round(kind);
      const [voided, a, b] = r.boards as [SeedRoundBoard, SeedRoundBoard, SeedRoundBoard];
      await resolveExternalPlay(r.owner, voided.fixtureId, "no_result");
      const stored = await fixtureOf(voided.fixtureId);
      expect([stored.status, stored.outcome], "rows about: the board is a stored void with an active No-result abandon").toEqual(["abandoned", null]);
      const [{ n }] = await sql<{ n: number }[]>`
        select count(*)::int as n from score_events where fixture_id = ${voided.fixtureId} and type = 'core.abandon' and payload ->> 'noResult' = 'true'`;
      expect(n, "rows about: exactly one No-result abandon").toBe(1);
      await resolveExternalPlay(r.owner, a.fixtureId, "home_wins");
      expect(await stageStatus(r.stageId), "a still-open board holds the stage").not.toBe("complete");
      await resolveExternalPlay(r.owner, b.fixtureId, "home_wins");
      // differential: today it waits on the No-result line
      expect(await stageStatus(r.stageId)).toBe("complete");
      expect(await autoAdvances(r.divisionId)).toBe(1);
    }, 180_000);

    it(`W6 open count: a ${kind} with a No result recorded last stays running, and Complete succeeds`, async () => {
      const r = await round(kind);
      const [voided, a, b] = r.boards as [SeedRoundBoard, SeedRoundBoard, SeedRoundBoard];
      await resolveExternalPlay(r.owner, a.fixtureId, "home_wins");
      await resolveExternalPlay(r.owner, b.fixtureId, "home_wins");
      expect(await stageStatus(r.stageId), "premise: one open board left").not.toBe("complete");
      await resolveExternalPlay(r.owner, voided.fixtureId, "no_result");
      // No trigger exists (a No result folds to outcome null and asks nothing): the stage stays, the organiser presses Complete.
      expect(await stageStatus(r.stageId), "a No result recorded last asks nothing").not.toBe("complete");
      expect(await autoAdvances(r.divisionId)).toBe(0);
      await completeStage(r.owner, r.stageId);
      expect(await stageStatus(r.stageId), "Complete is not refused over the No result").toBe("complete");
    }, 180_000);
  }

  it("W6 open count: a league whose last line is a recorded abandon that decided nobody still holds", async () => {
    const r = await round("league");
    const [held, a, b] = r.boards as [SeedRoundBoard, SeedRoundBoard, SeedRoundBoard];
    // A scorer's abandon on a started board decides nobody (it is not the organiser's No result: no `noResult` marker).
    await post(r.owner, held.fixtureId, "core.start");
    await post(r.owner, held.fixtureId, "core.abandon", { reason: "rain" });
    expect(await fixtureOf(held.fixtureId), "rows about: a recorded abandon, no outcome").toMatchObject({ status: "abandoned", outcome: null });
    await resolveExternalPlay(r.owner, a.fixtureId, "home_wins");
    await resolveExternalPlay(r.owner, b.fixtureId, "home_wins");
    expect(await stageStatus(r.stageId), "owed the organiser's settle: the stage holds").not.toBe("complete");
    expect(await autoAdvances(r.divisionId)).toBe(0);
  }, 180_000);

  it("W6 open count: a badminton league whose last line is a recorded abandon that decided nobody still holds (a second sport)", async () => {
    // The same pin on a sport that is not chess: badminton's abandon folds to no outcome, so the board stays `abandoned` (cricket's would decide).
    const { auth } = await seedOrg("pro");
    const suffix = randomUUID().slice(0, 8);
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 abandon " + suffix, visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, sport_key: "badminton", variant_key: "bwf", config: {} });
    await createEntrants(auth, division.id, ["A", "B", "C"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })));
    await patchDivision(auth, division.id, { auto_progress: true });
    const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "RR", config: {}, progression: null });
    await generateStageFixtures(auth, stage!.id);
    await startDivision(auth, division.id);
    const lines = await rowsOf(stage!.id);
    expect(lines.length, "rig: a round robin of three has three lines").toBe(3);
    await post(auth, lines[0]!.id, "core.start");
    await post(auth, lines[0]!.id, "core.abandon", { reason: "rain" });
    expect(await fixtureRow(lines[0]!.id), "rows about: a recorded abandon, no outcome").toMatchObject({ status: "abandoned", outcome: null });
    await playBadminton(auth, lines[1]!.id, true);
    await playBadminton(auth, lines[2]!.id, true);
    expect(await stageStatus(stage!.id), "owed the organiser's settle: the stage holds").not.toBe("complete");
    expect(await autoAdvances(division.id)).toBe(0);
  }, 180_000);

  it("W6 open count: a No result taken back after the stage advanced does not advance it twice (today the engine admits the void on a completed stage)", async () => {
    const r = await round("league");
    const [voided, a, b] = r.boards as [SeedRoundBoard, SeedRoundBoard, SeedRoundBoard];
    await resolveExternalPlay(r.owner, voided.fixtureId, "no_result");
    await resolveExternalPlay(r.owner, a.fixtureId, "home_wins");
    await resolveExternalPlay(r.owner, b.fixtureId, "home_wins");
    expect(await stageStatus(r.stageId), "premise: advanced over the No result").toBe("complete");
    const [abandon] = await sql<{ id: string }[]>`
      select id from score_events where fixture_id = ${voided.fixtureId} and type = 'core.abandon'`;
    // The organiser's correction is the existing trigger (`core.void` asks); the engine admits it on a completed stage (observed).
    const taken = await post(r.owner, voided.fixtureId, "core.void", { event_id: abandon!.id }).then(() => "admitted", (e: Error) => `refused: ${e.message}`);
    // TODAY's engine behaviour, observed, not a rule: if the engine ever refuses a void on a completed stage this line goes red and is the one to revisit.
    expect(taken, "observed (today): the engine admits the correction on a completed stage").toBe("admitted");
    expect((await fixtureOf(voided.fixtureId)).status, "the corrected board is open again").not.toBe("abandoned");
    expect(await stageStatus(r.stageId), "the stage stays complete (a void's ask finds it complete and does nothing)").toBe("complete");
    expect(await autoAdvances(r.divisionId), "advanced once").toBe(1);
  }, 180_000);

  it("W6 open count: a Swiss board cannot be given a No result, so no Swiss stage holds one", () => {
    // The writer (`noResultOffer`) refuses every kind but league and group. Swiss's open count is covered by the table above.
    const offer = noResultOffer({ stageKind: "swiss", reason: null, edges: { winner_to_fixture: null, loser_to_fixture: null } });
    expect(offer, "the writer refuses a Swiss board a No result").toEqual({ kind: "refused", why: "swiss" });
  });
});
