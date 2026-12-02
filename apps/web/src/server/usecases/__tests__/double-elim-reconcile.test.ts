// W6 double elimination, app PR A, Task 12 (MB-007, MB-010; design §6.2, call 18): a Generate over a double elimination that already has its
// lines is a RECONCILE, never an insert by ext_key. Before this, an entrant added before Start and a Generate pressed again 500'd whenever the new
// field drew more byes than the stored one ("bye-award bulk UPDATE would strand home_slot_label"), and where it did not 500 it seated nobody.
//
// Driven through the real doors (`createEntrants`, `patchEntrant`, `startDivision`, `generateStageFixtures`) on a real database, asserting SEATS.
// Expected values: a FRESH Generate over the field the stage now has (a second rig at the new size) is the oracle of "what the draw is" for every
// size - the generator is the one authority for a double elimination's lines, byes, draw marks and void lines (RB6-B6) - never a stored count
// typed into the test. Role keys come from the shared stored-key oracle (`expectedDeRoles`), never `doubleElimRoleKey`.
//
// single-sport notes: badminton carries the sweeps (a bracket reads no sport field); the registry's first team-default sport repeats the 5 -> 6 add.
//
// Task 12b (review M2): the draw marks are ALSO checked against the reference's dead-seat table (`doubleElimDeadLines`, from the rulebook RB6-B1..B3),
// so a reconcile and a fresh Generate that were both wrong the same way cannot agree their way to green.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-reconcile.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { generateDoubleElim } from "@seazn/engine/scheduling";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";
import { rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { expectedDeRoles } from "@/lib/__tests__/double-elim-roles";
import { isDrawMark } from "@/lib/draw-dead-seats";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** The second sport: the first engine sport (registry order) whose entrants are teams. */
function secondSport(): string {
  const m = builtinModules.find((x) => x.entrantModel?.defaultKind === "team");
  if (m === undefined) throw new Error("premise: the engine declares no team sport");
  return m.key;
}
const SECOND_SPORT = secondSport();

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  entrants: string[];
  stageId: string;
  kind: string;
}

/** A pro org, a division of `n` seeded entrants (`E1`..`En`) and one generated `double_elim` stage; started only when asked. */
async function rig(n: number, opts: { sport?: string; start?: boolean; seeded?: boolean } = {}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 reconcile " + suffix, visibility: "private", branding: {} });
  const sport = opts.sport ?? "badminton";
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
    Array.from({ length: n }, (_, i) => ({ kind, display_name: `E${i + 1}`, seed: opts.seeded === false ? null : i + 1, members: [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null });
  await generateStageFixtures(auth, stage!.id);
  if (opts.start === true) await startDivision(auth, division.id);
  return { auth, divisionId: division.id, entrants: created.map((e) => e.id), stageId: stage!.id, kind };
}

/** What is stored, with entrants named and ids dropped, so two stages of the same field compare: per `ext_key`, the status, the outcome's kind,
 *  the two seats as an unordered pair of who sits and the seat's label (key and params, the draw mark's `from` included). */
async function shapeOf(r: Rig) {
  const names = new Map((await sql<{ id: string; display_name: string }[]>`select id, display_name from entrants where division_id = ${r.divisionId}`).map((e) => [e.id, e.display_name]));
  const who = (id: string | null) => (id === null ? null : (names.get(id) ?? `?${id}`));
  const rows = await rowsOf(r.stageId);
  return new Map(
    rows.map((f) => [
      f.ext_key!,
      {
        status: f.status,
        outcome: f.outcome?.kind ?? null,
        // The two seats as an unordered pair of (who, label): which side of a match is "home" is a drawing orientation, not a seat's meaning
        // (the late entry and the knockout reconcile seat a newcomer in the bye's empty side, a fresh draw may put them on the other).
        seats: [
          { who: who(f.home_entrant_id), label: f.home_slot_label },
          { who: who(f.away_entrant_id), label: f.away_slot_label },
        ].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      },
    ]),
  );
}

type Reconcile = { kind: string; placed?: string[]; vacated?: string[]; vacated_seats?: number; slots?: unknown } | undefined;
const reconcileOf = (w: { reconcile?: unknown }) => w.reconcile as Reconcile;

/** The draw marks a stage holds, as `<ext_key>:<side>`, sorted. */
async function marksOf(stageId: string): Promise<string[]> {
  const out: string[] = [];
  for (const f of await rowsOf(stageId)) {
    if (isDrawMark(f.home_slot_label)) out.push(`${f.ext_key}:home`);
    if (isDrawMark(f.away_slot_label)) out.push(`${f.ext_key}:away`);
  }
  return out.sort();
}

/** The rulebook's marks for an n-field, as `ext_key -> dead seats` (`LB a.b` is `lb-r{a-1}-i{b-1}`); the stored marks per line, same shape. */
const referenceMarks = (n: number): Map<string, number> => new Map(doubleElimDeadLines(n).map((d) => [`lb-r${d.round - 1}-i${d.game - 1}`, d.dead]));
async function marksPerLine(stageId: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const key of await marksOf(stageId)) {
    const line = key.slice(0, key.lastIndexOf(":"));
    out.set(line, (out.get(line) ?? 0) + 1);
  }
  return out;
}

async function addLate(r: Rig, name: string, seed: number | null) {
  const [e] = await createEntrants(r.auth, r.divisionId, [{ kind: r.kind, display_name: name, seed, members: [] }] as never);
  return e!;
}

const SIZES_ADD = [2, 3, 4, 5, 6, 7, 8, 16];
const SIZES_WITHDRAW = [3, 4, 5, 6, 7, 8, 16];

describe("W6 Generate over a double elimination that already has its lines (MB-007, MB-010)", () => {
  it.skipIf(!HAS_DB)("W6 MB-007: Generate after an entrant is added before Start places them, no 500 (5 -> 6)", async () => {
    // differential: today "bye-award bulk UPDATE would strand home_slot_label ..." is not the 5 -> 6 outcome (the newcomer is silently left out); the
    // sweep below carries the sizes that 500 today.
    const r = await rig(5);
    const late = await addLate(r, "E6", 6);
    const out = await generateStageFixtures(r.auth, r.stageId);
    expect(reconcileOf(out)?.kind, "the same frame, a newcomer: changed in place").toBe("in_place");
    expect(reconcileOf(out)?.placed, "the newcomer is the one placed").toEqual([late.id]);
    const fresh = await rig(6);
    const got = await shapeOf(r);
    const want = await shapeOf(fresh);
    expect(got.size, "anti-vacuity: lines compared").toBeGreaterThan(0);
    expect([...got.keys()].sort(), "the same lines a fresh Generate at 6 draws").toEqual([...want.keys()].sort());
    for (const [key, line] of want) expect(got.get(key), `line ${key}`).toEqual(line);
    expect(await marksOf(r.stageId), "the draw marks equal a fresh Generate's").toEqual(await marksOf(fresh.stageId));
    expect((await marksOf(fresh.stageId)).length, "anti-vacuity: a field of 6 carries draw marks").toBeGreaterThan(0);
    // RB6-B3 (M2): n=6 on a frame of 8 has dead seats on LB 1.1 (1) and LB 1.2 (1), and nowhere else.
    expect(referenceMarks(6).size, "the reference lists dead lines for n=6").toBeGreaterThan(0);
    expect(await marksPerLine(r.stageId), "the in-place result carries the rulebook's marks").toEqual(referenceMarks(6));
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 MB-007: an UNSEEDED field takes its newcomer in the draw's order (5 -> 6, nobody has a seed), marks the rulebook's", async () => {
    // differential: with every seed null the bye line chosen falls to the tie-break (the LATER draw position); the seeded cases never reach it.
    const r = await rig(5, { seeded: false });
    const late = await addLate(r, "E6", null);
    const out = await generateStageFixtures(r.auth, r.stageId);
    expect(reconcileOf(out)?.kind).toBe("in_place");
    expect(reconcileOf(out)?.placed).toEqual([late.id]);
    const seats = (await rowsOf(r.stageId)).filter((f) => f.round_no === 1).flatMap((f) => [f.home_entrant_id, f.away_entrant_id]).filter((x) => x !== null);
    expect(seats.length, "anti-vacuity: six seats in WB round 1").toBe(6);
    expect(new Set(seats).size, "every entrant holds one seat").toBe(6);
    expect(seats, "the newcomer is seated").toContain(late.id);
    expect(await marksPerLine(r.stageId)).toEqual(referenceMarks(6));
    const fresh = await rig(6, { seeded: false });
    expect(await marksOf(r.stageId), "and the same marks as a fresh draw").toEqual(await marksOf(fresh.stageId));
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 MB-007: every size, an entrant added before Start then Generate equals a fresh Generate at the new size, no 500", async () => {
    // differential: today n=2,4,8,16 throw "bye-award bulk UPDATE would strand home_slot_label", and 3, 5, 6, 7 leave the newcomer unseated
    const kinds = new Set<string>();
    let compared = 0;
    for (const n of SIZES_ADD) {
      const r = await rig(n);
      await addLate(r, `E${n + 1}`, n + 1);
      const out = await generateStageFixtures(r.auth, r.stageId);
      kinds.add(`${n}->${reconcileOf(out)?.kind}`);
      const fresh = await rig(n + 1);
      const got = await shapeOf(r);
      const want = await shapeOf(fresh);
      expect([...got.keys()].sort(), `n=${n}+1: the same lines as a fresh draw`).toEqual([...want.keys()].sort());
      for (const [key, line] of want) {
        expect(got.get(key), `n=${n}+1, line ${key}: want ${JSON.stringify(line)}`).toEqual(line);
        compared++;
      }
      expect(await marksOf(r.stageId), `n=${n}+1: draw marks`).toEqual(await marksOf(fresh.stageId));
      expect(await marksPerLine(r.stageId), `n=${n}+1: the rulebook's draw marks (RB6-B3)`).toEqual(referenceMarks(n + 1));
      // The roles survive the re-draw: no two stored lines share a role key (the planner's own precondition for the next Generate).
      const roles = [...expectedDeRoles((await rowsOf(r.stageId)).map((l) => ({ pool_id: null, ext_key: l.ext_key }))).values()];
      expect(new Set(roles).size, `n=${n}+1: role keys are unique`).toBe(roles.length);
    }
    expect(compared, "anti-vacuity: lines compared across the sweep").toBeGreaterThan(SIZES_ADD.length * 5);
    // The sweep reaches both answers: a frame that holds the newcomer (in place) and one that grows (regenerated).
    expect([...kinds].filter((k) => k.endsWith("in_place")).length, "premise: some sizes change in place").toBeGreaterThan(0);
    expect([...kinds].filter((k) => k.endsWith("regenerated")).length, "premise: some sizes are drawn again").toBeGreaterThan(0);
  }, 900_000);

  it.skipIf(!HAS_DB)("W6 MB-007: two entrants added before one Generate take both byes, in the draw's order, and re-work the losers' bracket twice", async () => {
    // 5 -> 7: the frame keeps three byes and gives two up. The second newcomer must take the second bye and the re-work must run again, never
    // land on a line the first already reshaped.
    const r = await rig(5);
    await addLate(r, "E6", 6);
    await addLate(r, "E7", 7);
    const out = await generateStageFixtures(r.auth, r.stageId);
    expect(reconcileOf(out)?.kind).toBe("in_place");
    expect(reconcileOf(out)?.placed?.length, "both newcomers are placed").toBe(2);
    const fresh = await rig(7);
    const got = await shapeOf(r);
    const want = await shapeOf(fresh);
    expect(want.size, "anti-vacuity: lines compared").toBeGreaterThan(0);
    expect([...got.keys()].sort()).toEqual([...want.keys()].sort());
    for (const [key, line] of want) expect(got.get(key), `line ${key}`).toEqual(line);
    expect(await marksOf(r.stageId)).toEqual(await marksOf(fresh.stageId));
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 MB-007: a second Generate after the add is a named no-op, and changes nothing", async () => {
    const r = await rig(5);
    await addLate(r, "E6", 6);
    await generateStageFixtures(r.auth, r.stageId);
    const once = await shapeOf(r);
    const second = await generateStageFixtures(r.auth, r.stageId);
    expect(reconcileOf(second)?.kind, "a second call is a no-op").toBe("noop");
    expect(second.created, "it creates nothing").toBe(0);
    expect([...(await shapeOf(r))], "and the stored lines are what they were").toEqual([...once]);
    expect(once.size, "anti-vacuity: lines compared").toBeGreaterThan(0);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 MB-007: a withdrawal before Start, then Generate, draws the field that is left (a fresh Generate), no 500", async () => {
    // A departure is not placed in place on a double elimination (it would add dead seats): the draw is made again, which is Rebuild's own body.
    const r = await rig(6);
    await patchEntrant(r.auth, r.entrants[5]!, { status: "withdrawn" });
    const out = await generateStageFixtures(r.auth, r.stageId);
    expect(reconcileOf(out)?.kind, "drawn again").toBe("regenerated");
    const fresh = await rig(5);
    const got = await shapeOf(r);
    const want = await shapeOf(fresh);
    expect([...got.keys()].sort(), "the same lines as a fresh draw of 5").toEqual([...want.keys()].sort());
    for (const [key, line] of want) expect(got.get(key), `line ${key}`).toEqual(line);
    expect(want.size, "anti-vacuity: lines compared").toBeGreaterThan(0);
    expect(await marksOf(r.stageId)).toEqual(await marksOf(fresh.stageId));
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 MB-007: 4 -> 5 draws the bracket again, and the lines keep their slot by lane role", async () => {
    // differential: today 500 (n=4+1: "bye-award bulk UPDATE would strand home_slot_label")
    const r = await rig(4);
    const at = new Date("2030-08-01T09:00:00.000Z");
    await sql`update fixtures set scheduled_at = ${at} where stage_id = ${r.stageId} and ext_key = 'gf'`;
    await addLate(r, "E5", 5);
    const out = await generateStageFixtures(r.auth, r.stageId);
    expect(reconcileOf(out)?.kind, "the frame grew").toBe("regenerated");
    const after = await sql<{ ext_key: string; scheduled_at: Date | null }[]>`select ext_key, scheduled_at from fixtures where stage_id = ${r.stageId}`;
    // W6 app B Task 9: the stage is created with the reset ON, so the draw is the engine's 14 lines plus the reset (15), the count taken from the generator.
    const engineLines = generateDoubleElim({ entrants: ["a", "b", "c", "d", "e"], bracketReset: true }).fixtures.length;
    expect(engineLines, "premise: 14 lines and the reset").toBe(15);
    expect(after.length, "anti-vacuity: the 5-player draw has the engine's lines").toBe(engineLines);
    expect(after.find((x) => x.ext_key === "gf")!.scheduled_at?.toISOString(), "the grand final keeps its time (a fixed role)").toBe(at.toISOString());
    expect(after.filter((x) => x.ext_key !== "gf" && x.scheduled_at !== null).length, "no other line took it").toBe(0);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 MB-007: a second sport: 5 -> 6 equals a fresh Generate", async () => {
    const r = await rig(5, { sport: SECOND_SPORT });
    await addLate(r, "E6", 6);
    const out = await generateStageFixtures(r.auth, r.stageId);
    expect(reconcileOf(out)?.kind).toBe("in_place");
    const fresh = await rig(6, { sport: SECOND_SPORT });
    const got = await shapeOf(r);
    const want = await shapeOf(fresh);
    expect(want.size, "anti-vacuity: lines compared").toBeGreaterThan(0);
    for (const [key, line] of want) expect(got.get(key), `line ${key}`).toEqual(line);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 MB-010: Generate after a withdrawal after Start is a named no-op, never a 500 and never a reshape", async () => {
    // differential: today n=4,6,7,8,16 throw "bye-award bulk UPDATE would strand home_slot_label|away_slot_label"
    let checked = 0;
    for (const n of SIZES_WITHDRAW) {
      const r = await rig(n, { start: true });
      const gone = await patchEntrant(r.auth, r.entrants[n - 1]!, { status: "withdrawn" });
      expect(gone, `premise: the withdrawal at n=${n} is accepted`).toBeDefined();
      const before = await shapeOf(r);
      const out = await generateStageFixtures(r.auth, r.stageId);
      expect(reconcileOf(out)?.kind, `n=${n}-1: a named no-op`).toBe("noop");
      expect(out.created, `n=${n}-1: creates nothing`).toBe(0);
      expect([...(await shapeOf(r))], `n=${n}-1: the bracket is never reshaped after Start`).toEqual([...before]);
      checked++;
      // A second call is the same answer (the sequence, not one call).
      expect(reconcileOf(await generateStageFixtures(r.auth, r.stageId))?.kind, `n=${n}-1: a second call`).toBe("noop");
    }
    expect(checked, "anti-vacuity: every size driven").toBe(SIZES_WITHDRAW.length);
  }, 900_000);

  it.skipIf(!HAS_DB)("W6 MB-010: a second sport, a withdrawal after Start then Generate is the same no-op", async () => {
    const r = await rig(6, { sport: SECOND_SPORT, start: true });
    await patchEntrant(r.auth, r.entrants[5]!, { status: "withdrawn" });
    const before = await shapeOf(r);
    expect(reconcileOf(await generateStageFixtures(r.auth, r.stageId))?.kind).toBe("noop");
    expect(before.size, "anti-vacuity").toBeGreaterThan(0);
    expect([...(await shapeOf(r))]).toEqual([...before]);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 after Start, an entrant no line seats is refused by name, and nothing is written", async () => {
    // The arrival door after Start is the late entry; an entrant that got past it unseated (here inserted directly - a rig, not a door) is the
    // case Generate must not paper over.
    const r = await rig(8, { start: true });
    await sql`insert into entrants (division_id, kind, display_name, seed) values (${r.divisionId}, ${r.kind}, 'Stray', 9)`;
    const before = await shapeOf(r);
    const err = await generateStageFixtures(r.auth, r.stageId).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err, "refused").toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(409);
    expect((err as HttpError).message, "named: play has started").toMatch(/Play has started/);
    expect([...(await shapeOf(r))], "nothing was written").toEqual([...before]);
    expect(before.size).toBeGreaterThan(0);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 MB-010 (M6): a started double elimination with one entrant left is refused by name, never answered as up to date", async () => {
    // Ruling (Task 12b): RB6-E1 says an empty stage "never answers 'up to date'" and RB6-E2 refuses Generate at n=1 with a named reason, neither with an
    // exception for a started bracket; the knockout's own twin (RB4-E1/E2, X-SD-1/2) refuses the same way. So the refusal stands, and the bracket is not touched.
    // The line it must NOT cross: with two left the answer is still the no-op (the sweep above starts at n=3, so 3 -> 2 is the premise here).
    const r = await rig(3, { start: true });
    await patchEntrant(r.auth, r.entrants[2]!, { status: "withdrawn" });
    const before = await shapeOf(r);
    expect(reconcileOf(await generateStageFixtures(r.auth, r.stageId))?.kind, "two left: the named no-op").toBe("noop");
    await patchEntrant(r.auth, r.entrants[1]!, { status: "withdrawn" });
    const err = await generateStageFixtures(r.auth, r.stageId).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err, "one left: refused").toBeInstanceOf(HttpError);
    expect([(err as HttpError).status, (err as HttpError).code], "by the double elimination's own name").toEqual([422, "DE_TOO_FEW_ENTRANTS"]);
    expect([...(await shapeOf(r))], "nothing was written by either call").toEqual([...before]);
    expect(before.size, "anti-vacuity").toBeGreaterThan(0);
  }, 240_000);
});
