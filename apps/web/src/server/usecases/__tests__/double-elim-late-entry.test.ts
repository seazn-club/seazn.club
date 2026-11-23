// W6 double elimination, app PR A, Task 9 (RB6-L1, L2, L3, L4, L8, B6; calls 13, 14, 25, 38): a late player joins a double elimination's
// winners'-bracket round 1 on the organiser's add, and the draw's dead seats are re-worked. Driven through the real organiser door
// (`createEntrants`) on a real database, asserting SEATS.
//
// Expected values: the rulebook's dead-seat table through `packages/reference` (`doubleElimDeadLines`) for the named n=5 -> 6 case,
// and a FRESH Generate at the size the field now has (n+1 players in a frame that now has one bye fewer) for every "the losers' bracket is
// what a fresh draw would be" claim (RB6-B6). Entrants who sit where are read from the stored rows before the add, never named by game.
//
// single-sport notes: badminton carries the bracket cases (the bracket reads no sport field); the second sport (the registry's first
// team-default one) repeats the n=5 -> 6 case, which reads seats and labels only.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-late-entry.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { isDrawMark } from "@/lib/draw-dead-seats";
import type { AuthCtx } from "@/server/api-v1/auth";
import { appendEventInTx } from "@/server/engine-db/append-event";
import { fixtureRow, playBadminton, post, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { ByeLineSurgeryError, takeBackDrawBye } from "../bracket-lines";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { undoDivision } from "../history";
import { listCrossPoolDraws, listStageDrawSeeds } from "../knockout-desk";
import { startDivision } from "../schedule";
import { createPerson } from "../persons";
import { DrawReworkBlockedError, createStages, generateStageFixtures, reworkDrawDeadSeats } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const dbIt = HAS_DB ? it : it.skip;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** M5: every `afterScheduleWrite` the late entry sends after its commit, so a test can read WHICH fixtures it told (the cache key and push). */
const told = vi.hoisted(() => ({ calls: [] as string[][] }));
vi.mock("../schedule", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../schedule")>();
  return {
    ...actual,
    afterScheduleWrite: (...args: Parameters<typeof actual.afterScheduleWrite>) => {
      told.calls.push([...args[3]]);
      return actual.afterScheduleWrite(...args);
    },
  };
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
  orgId: string;
  divisionId: string;
  entrants: string[];
  stageId: string;
  kind: string;
}

/** A pro org, a division of `n` seeded entrants and one generated `double_elim` stage; started unless `start: false`. */
async function rig(n: number, opts: { sport?: string; start?: boolean; generate?: boolean } = {}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 late " + suffix, visibility: "private", branding: {} });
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
    Array.from({ length: n }, (_, i) => ({ kind, display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null });
  if (opts.generate !== false) await generateStageFixtures(auth, stage!.id);
  if (opts.start !== false) await startDivision(auth, division.id);
  return { auth, orgId: auth.orgId, divisionId: division.id, entrants: created.map((e) => e.id), stageId: stage!.id, kind };
}

/** The organiser's "Add late player". */
async function addLate(r: Rig, name = "Late") {
  const [late] = await createEntrants(r.auth, r.divisionId, [{ kind: r.kind, display_name: name, seed: null, members: [] }] as never);
  return late!;
}

/** The line a knockout late entry placed the newcomer on (`late_entry` is a union over the formats; a bracket's carries `fixture_id`). */
const fixtureOf = (e: { late_entry?: unknown }): string => (e.late_entry as { fixture_id: string }).fixture_id;
const keyOf = async (stageId: string) => new Map((await rowsOf(stageId)).map((f) => [f.ext_key!, f]));
const marksOf = (f: FixtureRow) => (isDrawMark(f.home_slot_label) ? 1 : 0) + (isDrawMark(f.away_slot_label) ? 1 : 0);
/** The stored name of the rulebook's `LB a.b`. */
const lbKey = (round: number, game: number) => `lb-r${round - 1}-i${game - 1}`;

/** The losers' bracket as stored, in a form two stages can be compared in: line, status, outcome, who sits, and each seat's label. */
async function lbSignature(stageId: string) {
  return (await rowsOf(stageId))
    .filter((f) => f.ext_key!.startsWith("lb-"))
    .map((f) => ({
      ext_key: f.ext_key,
      status: f.status,
      outcome: f.outcome,
      home: f.home_entrant_id,
      away: f.away_entrant_id,
      home_label: f.home_slot_label,
      away_label: f.away_slot_label,
    }));
}

/** A fresh Generate over `n` players on a second rig (the oracle of "what the draw would be"), not started. */
async function freshLb(n: number, sport?: string) {
  const fresh = await rig(n, { sport, start: false });
  const sig = await lbSignature(fresh.stageId);
  expect(sig.length, `anti-vacuity: a fresh n=${n} draw has losers' lines`).toBeGreaterThan(0);
  return sig;
}

async function refusal(p: Promise<unknown>): Promise<HttpError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "the add is refused").toBeInstanceOf(HttpError);
  return err as HttpError;
}

/** A scorer's transaction held INSIDE `fixture:<id>`'s append lock while `place` runs; released once Postgres reports `place` blocked on it
 *  (`pg_blocking_pids`), never a sleep race (the knockout-late-arrival.test.ts precedent, B3 fix round 1). */
async function againstAScorerInFlight<T>(orgId: string, fixtureId: string, place: () => Promise<T>, append: (tx: never) => Promise<unknown>) {
  let release!: () => void;
  const gate = new Promise<void>((res) => (release = res));
  let holding!: (pid: number) => void;
  const held = new Promise<number>((res) => (holding = res));
  const scorer = withTenant(orgId, async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"fixture:" + fixtureId}))`;
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    holding(pid);
    await gate;
    await append(tx as never);
  }).then(
    () => "committed" as const,
    (e: unknown) => e,
  );
  const pid = await held;
  let settled = false;
  const placed = place().then(
    (v) => ({ ok: v }),
    (e: unknown) => ({ err: e }),
  );
  void placed.then(() => (settled = true));
  let blocked = false;
  for (let i = 0; i < 400 && !settled && !blocked; i++) {
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`;
    blocked = n > 0;
    if (!blocked) await new Promise((res) => setTimeout(res, 25));
  }
  release();
  return { blocked, scorer: await scorer, placed: await placed };
}

describe("W6 late entry into a double elimination", () => {
  dbIt("W6 late entry n=7: the organiser's add takes the bye", async () => {
    // differential: today 422 "the entrant list is locked" (a double elimination is no late-entry kind)
    const r = await rig(7);
    const before = await keyOf(r.stageId);
    const bye = before.get("wb-r0-i0")!;
    const holder = bye.home_entrant_id ?? bye.away_entrant_id;
    expect(holder, "premise: seed 1's bye has a holder").not.toBeNull();
    const next = before.get("wb-r1-i0")!;
    expect([next.home_entrant_id, next.away_entrant_id], "premise: the holder already sits in WB round 2").toContain(holder);
    const late = await addLate(r);
    expect(late.late_entry).toMatchObject({ format: "knockout", case: "bye", fixture_id: bye.id, opponent_id: holder, stage_id: r.stageId });
    const after = await keyOf(r.stageId);
    const line = after.get("wb-r0-i0")!;
    expect(line.ext_key!.startsWith("wb-"), "the new match is a winners'-bracket line").toBe(true);
    expect(new Set([line.home_entrant_id, line.away_entrant_id]), "the newcomer plays the holder").toEqual(new Set([holder, late.id]));
    expect({ status: line.status, outcome: line.outcome }).toEqual({ status: "scheduled", outcome: null });
    const n2 = after.get("wb-r1-i0")!;
    expect([n2.home_entrant_id, n2.away_entrant_id], "the holder is out of WB round 2's seat").not.toContain(holder);
    expect(n2.home_slot_label?.key === "slot.winner_match" || n2.away_slot_label?.key === "slot.winner_match", "the seat waits on the line's winner").toBe(true);
  }, 240_000);

  dbIt("W6 late entry n=7: the mark on LB 1.1 is gone and its seat waits on a real loser", async () => {
    const r = await rig(7);
    const pre = await keyOf(r.stageId);
    expect(marksOf(pre.get(lbKey(1, 1))!), "premise: LB 1.1 carries the draw mark").toBe(1);
    await addLate(r);
    const after = await keyOf(r.stageId);
    const lb = after.get(lbKey(1, 1))!;
    expect(marksOf(lb), "no draw mark on LB 1.1").toBe(0);
    const reopened = after.get("wb-r0-i0")!;
    expect(reopened.loser_to_fixture, "the reopened line's loser edge leads to LB 1.1").toBe(lb.id);
    const wbSeat = reopened.loser_to_slot === 1 ? lb.home_slot_label : lb.away_slot_label;
    expect(wbSeat, "the seat waits on the reopened line's loser").toMatchObject({ key: "slot.loser_match", params: { round: reopened.round_no, seq: reopened.seq_in_round } });
    const fresh = await freshLb(8);
    const sig = await lbSignature(r.stageId);
    expect(sig, "RB6-B6: the losers' bracket is what a fresh draw of 8 would be").toEqual(fresh);
    expect(sig.length).toBeGreaterThan(0);
  }, 240_000);

  for (const sport of ["badminton", SECOND_SPORT]) {
    dbIt(`W6 late entry n=5: LB 1.2 is a bye line again, scheduled, and LB 2.2 is a match again (${sport})`, async () => {
      const r = await rig(5, { sport });
      const pre = await keyOf(r.stageId);
      expect(pre.get(lbKey(1, 2))!.status, "premise: LB 1.2 is void").toBe("abandoned");
      expect(marksOf(pre.get(lbKey(2, 2))!), "premise: LB 2.2 holds a mark").toBe(1);
      await addLate(r);
      const after = await keyOf(r.stageId);
      expect(after.get(lbKey(1, 2))!.status, "LB 1.2 is a bye line again, scheduled").toBe("scheduled");
      expect(marksOf(after.get(lbKey(1, 2))!), "with one dead seat").toBe(1);
      expect(marksOf(after.get(lbKey(2, 2))!), "LB 2.2 is a match again").toBe(0);
      // RB6-L4's own example: the marks that remain are the reference's for n=6.
      const ref = new Map(doubleElimDeadLines(6).map((d) => [lbKey(d.round, d.game), d.dead]));
      const stored = new Map<string, number>();
      for (const [k, f] of after) if (k.startsWith("lb-") && marksOf(f) > 0) stored.set(k, marksOf(f));
      expect(ref.size, "the reference lists dead lines for n=6").toBeGreaterThan(0);
      expect(stored).toEqual(ref);
      expect(await lbSignature(r.stageId), "and the losers' bracket is a fresh draw of 6's").toEqual(await freshLb(6, sport));
    }, 240_000);
  }

  dbIt("W6 late entry: a settled LB bye is taken back", async () => {
    const r = await rig(7);
    const pre = await keyOf(r.stageId);
    const feeder = pre.get("wb-r0-i1")!;
    await playBadminton(r.auth, feeder.id, true);
    const settled = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(settled.status, "premise: LB 1.1 was awarded").toBe("forfeited");
    const holder = settled.outcome?.winner;
    expect(holder, "premise: the loser holds LB 1.1 (read from the stored award)").toBeTruthy();
    const nextId = settled.winner_to_fixture!;
    const nextSlot = settled.winner_to_slot;
    const nextBefore = await fixtureRow(nextId);
    expect([nextBefore.home_entrant_id, nextBefore.away_entrant_id], "premise: the loser advanced into the next losers' line").toContain(holder);
    await addLate(r);
    const lb = await fixtureRow(settled.id);
    expect({ status: lb.status, outcome: lb.outcome }, "nothing is settled on LB 1.1").toEqual({ status: "scheduled", outcome: null });
    expect([lb.home_entrant_id, lb.away_entrant_id], "the loser is back on LB 1.1").toContain(holder);
    const next = await fixtureRow(nextId);
    expect([next.home_entrant_id, next.away_entrant_id], "and out of the next line").not.toContain(holder);
    const seatLabel = nextSlot === 1 ? next.home_slot_label : next.away_slot_label;
    expect(seatLabel, "that seat waits on LB 1.1's winner").toMatchObject({ key: "slot.winner_match", params: { round: lb.round_no, seq: lb.seq_in_round } });
    expect(marksOf(lb), "LB 1.1 is a match: no draw mark").toBe(0);
    const reopened = (await keyOf(r.stageId)).get("wb-r0-i0")!;
    const openSeat = reopened.loser_to_slot === 1 ? lb.home_slot_label : lb.away_slot_label;
    expect(openSeat, "the formerly dead seat waits on the reopened line's loser").toMatchObject({ key: "slot.loser_match", params: { round: reopened.round_no, seq: reopened.seq_in_round } });
  }, 240_000);

  dbIt("W6 late entry n=6: a bye that settled for another bye holder is left alone, and the one that must be taken back is", async () => {
    // AGENTS.md class 13: an idempotency guard can skip a legitimate new arrival - check both directions. Seeds 1 and 2 hold the byes; RB6-L3
    // names seed 2's, whose LB line is the one fed by the other game (both settle), while seed 1's LB line stays a settled draw bye.
    const r = await rig(6);
    const pre = await keyOf(r.stageId);
    const real = [...pre.values()].filter((f) => f.round_no === 1 && f.ext_key!.startsWith("wb-") && f.home_entrant_id && f.away_entrant_id);
    expect(real.length, "premise: two real round-1 games beside the two byes").toBe(2);
    for (const f of real) await playBadminton(r.auth, f.id, true);
    const settled = (await keyOf(r.stageId));
    const lbBye = [lbKey(1, 1), lbKey(1, 2)].map((k) => settled.get(k)!);
    for (const l of lbBye) expect(l.status, `premise: ${l.ext_key} is a settled draw bye`).toBe("forfeited");
    await addLate(r);
    const after = await keyOf(r.stageId);
    // The seed-2 bye is on the game that feeds LB 1.2 (WB 1.4): LB 1.2 is a match again, LB 1.1 (seed 1's) is not touched.
    const fedBy = (lbId: string) => [...after.values()].filter((f) => f.loser_to_fixture === lbId && f.round_no === 1).map((f) => f.ext_key);
    const reopenedLb = lbBye.find((l) => after.get(l.ext_key!)!.status === "scheduled");
    const leftAlone = lbBye.find((l) => after.get(l.ext_key!)!.status === "forfeited");
    expect(reopenedLb, "exactly one of the two settled byes was taken back").toBeDefined();
    expect(leftAlone, "and the other was left alone").toBeDefined();
    expect(fedBy(reopenedLb!.id).length, "the taken-back line is fed by the reopened game").toBeGreaterThan(0);
    const same = await fixtureRow(leftAlone!.id);
    expect({ s: same.status, o: same.outcome, h: same.home_entrant_id, a: same.away_entrant_id, hl: same.home_slot_label, al: same.away_slot_label }).toEqual({
      s: leftAlone!.status, o: leftAlone!.outcome, h: leftAlone!.home_entrant_id, a: leftAlone!.away_entrant_id, hl: leftAlone!.home_slot_label, al: leftAlone!.away_slot_label,
    });
    const nextOfLeft = await fixtureRow(leftAlone!.winner_to_fixture!);
    expect([nextOfLeft.home_entrant_id, nextOfLeft.away_entrant_id], "its holder is still carried on").toContain(leftAlone!.outcome?.winner);
  }, 240_000);

  dbIt("W6 takeBackDrawBye refuses a line that is no settled bye, and a bye whose next line is itself a settled bye", async () => {
    // Assumptions made guards: the surgery is asked of a settled draw bye only, and the line the holder advanced into is no settled bye.
    const r = await rig(7);
    const k0 = await keyOf(r.stageId);
    const takeBack = (id: string) => sql.begin((tx) => takeBackDrawBye(tx as never, id));
    await expect(takeBack(k0.get("wb-r0-i1")!.id), "a match line").rejects.toBeInstanceOf(ByeLineSurgeryError);
    await expect(takeBack(k0.get(lbKey(1, 1))!.id), "a waiting bye line is not settled").rejects.toThrow("not a settled bye");
    await playBadminton(r.auth, k0.get("wb-r0-i1")!.id, true);
    const settled = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(settled.status, "premise: LB 1.1 is settled").toBe("forfeited");
    const holder = settled.outcome!.winner!;
    // Make the line the holder advanced into a settled bye too (raw SQL: no product path reaches it, which is the point of the guard).
    await sql`update fixtures set status = 'forfeited', outcome = ${sql.json({ kind: "award", winner: holder, loser: null, reason: "bye" } as never)}
              where id = ${settled.winner_to_fixture!}`;
    await expect(takeBack(settled.id)).rejects.toThrow("itself a settled bye");
    expect((await fixtureRow(settled.id)).status, "nothing was written by the refused surgery").toBe("forfeited");
  }, 240_000);

  dbIt("W6 late entry n=3 after 2 v 3 is decided takes the LB final's seat back", async () => {
    const r = await rig(3);
    const pre = await keyOf(r.stageId);
    await playBadminton(r.auth, pre.get("wb-r0-i1")!.id, true);
    const lb0 = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(lb0.status, "premise: LB 1.1 is a settled draw bye").toBe("forfeited");
    const holder = lb0.outcome?.winner;
    const late = await addLate(r);
    expect(late.late_entry, "case (1) is still open: the holder's WB final has not started").toMatchObject({ case: "bye" });
    const after = await keyOf(r.stageId);
    const lb = after.get(lbKey(1, 1))!;
    expect({ status: lb.status, outcome: lb.outcome }).toEqual({ status: "scheduled", outcome: null });
    const fin = after.get("lb-r1-i0")!;
    expect([fin.home_entrant_id, fin.away_entrant_id], "the loser left LB 2.1").not.toContain(holder);
    expect(marksOf(lb)).toBe(0);
  }, 240_000);

  dbIt("W6 late entry: two late players at n=6 take both byes", async () => {
    const r = await rig(6);
    const first = await addLate(r, "Late 1");
    const second = await addLate(r, "Late 2");
    expect(first.late_entry, "the first takes a bye").toMatchObject({ case: "bye" });
    expect(second.late_entry, "the second takes the other bye").toMatchObject({ case: "bye" });
    expect(fixtureOf(second), "never a line the first already reshaped").not.toBe(fixtureOf(first));
    expect(await lbSignature(r.stageId), "the losers' bracket is a fresh draw of 8's").toEqual(await freshLb(8));
  }, 240_000);

  dbIt("W6 late entry n=7: a second add finds no bye and is refused or offered by name", async () => {
    const r = await rig(7);
    const a = await addLate(r, "Late 1");
    expect(a.late_entry).toMatchObject({ case: "bye" });
    const b = await addLate(r, "Late 2");
    // Nothing has started and the schedule is not frozen: no slot, so Rebuild is offered (RB6-L8 / RB4-L6); the player waits.
    expect(b.late_entry).toMatchObject({ case: "rebuild_offered", reason: "KO_LATE_ENTRY_NO_SLOT" });
    expect(await lbSignature(r.stageId), "the second call moved nothing").toEqual(await freshLb(8));
  }, 240_000);

  dbIt("W6 late entry on a stage nobody has generated or started places nothing", async () => {
    const r = await rig(4, { generate: false, start: false });
    const late = await addLate(r);
    expect(late.late_entry ?? null, "before Start the ordinary add: no late entry").toBeNull();
    expect((await rowsOf(r.stageId)).length, "empty stage: no fixtures to place into").toBe(0);
  }, 240_000);

  dbIt("W6 late entry reads winners'-bracket round 1 only", async () => {
    const r = await rig(5);
    const rows = await sql<{ ext_key: string }[]>`select ext_key from fixtures where stage_id = ${r.stageId} and round_no = 1`;
    expect(rows.length, "round_no = 1 holds the four winners'-bracket lines").toBe(4);
    for (const x of rows) expect(x.ext_key.startsWith("wb-r0-"), `${x.ext_key} is a winners'-bracket round-1 line`).toBe(true);
    const late = await addLate(r);
    const placed = (await rowsOf(r.stageId)).find((f) => f.id === fixtureOf(late))!;
    expect(placed.round_no).toBe(1);
    expect(placed.ext_key!.startsWith("wb-r0-")).toBe(true);
  }, 240_000);

  dbIt("W6 a double elimination shows no draw seed and no cross-pool draw", async () => {
    const r = await rig(7);
    expect(await listStageDrawSeeds(r.auth, r.divisionId), "no seed recorded for a double elimination").toEqual({});
    expect(await listCrossPoolDraws(r.auth, r.divisionId), "no cross-pool draw").toEqual({});
  }, 240_000);

  dbIt("W6 late entry after a withdrawal, and after a Reinstate: the add still takes the bye and drops the mark", async () => {
    const r = await rig(7);
    const feeder = (await keyOf(r.stageId)).get("wb-r0-i1")!;
    const leaver = feeder.home_entrant_id!;
    await withdrawEntrantCascade(r.auth, leaver, {});
    const between = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(between.status, "premise: the withdrawal left LB 1.1 void").toBe("abandoned");
    expect(marksOf(between), "premise: the mark is still there").toBe(1);
    const late = await addLate(r);
    expect(late.late_entry).toMatchObject({ case: "bye" });
    const lb = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(marksOf(lb), "the mark is gone").toBe(0);
    expect(lb.outcome?.kind ?? null, "never a double walkover").not.toBe("double_walkover");
    expect(lb.status, "LB 1.1 waits on the reopened line's loser: it is no longer void").toBe("scheduled");
    // Reinstate: marks unchanged by it (the plan's sequence), and a further add is a named answer, not a crash.
    await patchEntrant(r.auth, leaver, { status: "registered" });
    expect(marksOf((await keyOf(r.stageId)).get(lbKey(1, 1))!), "Reinstate moves no mark").toBe(0);
  }, 240_000);

  dbIt("W6 late entry after a void: the take-back of the result that settled a bye, then the add", async () => {
    const r = await rig(7);
    const feeder = (await keyOf(r.stageId)).get("wb-r0-i1")!;
    await playBadminton(r.auth, feeder.id, true);
    const [last] = await sql<{ id: string }[]>`
      select e.id from score_events e where e.fixture_id = ${feeder.id} and e.type = 'badminton.game.summary'
         and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
       order by e.seq desc limit 1`;
    await post(r.auth, feeder.id, "core.void", { event_id: last!.id });
    const waiting = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(waiting.status, "premise: LB 1.1 waits again after the void").toBe("scheduled");
    expect(marksOf(waiting), "premise: with its mark").toBe(1);
    await addLate(r);
    const lb = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(marksOf(lb), "the mark is gone").toBe(0);
    expect({ status: lb.status, outcome: lb.outcome }).toEqual({ status: "scheduled", outcome: null });
    expect(await lbSignature(r.stageId)).toEqual(await freshLb(8));
  }, 240_000);

  dbIt("W6 late entry: Undo across the add is refused by name", async () => {
    const r = await rig(7);
    await addLate(r);
    const err = await refusal(undoDivision(r.auth, r.divisionId));
    expect(err).toMatchObject({ status: 409, code: "KO_LATE_ENTRY_NOT_UNDOABLE" });
  }, 240_000);

  dbIt("W6 late entry: a WB next match that starts while the placer waits closes case (1)", async () => {
    // Review Focus 3. n=7: seed 1's bye holder's WB round-2 line is seated once the other game is decided; a scorer starts it, holding its
    // append lock, while the add waits on it.
    const r = await rig(7);
    const pre = await keyOf(r.stageId);
    await playBadminton(r.auth, pre.get("wb-r0-i1")!.id, true);
    const wb2 = (await keyOf(r.stageId)).get("wb-r1-i0")!;
    expect(wb2.home_entrant_id && wb2.away_entrant_id, "premise: the holder's WB round-2 line is seated").toBeTruthy();
    const snapshot = new Map((await rowsOf(r.stageId)).map((f) => [f.id, JSON.stringify(f)]));
    const out = await againstAScorerInFlight(
      r.orgId,
      wb2.id,
      () => createEntrants(r.auth, r.divisionId, [{ kind: r.kind, display_name: "Late", seed: null, members: [] }] as never),
      (tx) => appendEventInTx(tx, r.orgId, wb2.id, 0, { type: "core.start", payload: {} }),
    );
    expect(out.blocked, "the add waited on WB round 2's append lock").toBe(true);
    expect(out.scorer, "the scorer's start committed").toBe("committed");
    expect("err" in out.placed, "the add is refused").toBe(true);
    expect("err" in out.placed ? out.placed.err : null).toMatchObject({ code: "KO_LATE_ENTRY_NO_SLOT" });
    let compared = 0;
    for (const f of await rowsOf(r.stageId)) {
      if (f.id === wb2.id) continue;
      expect(JSON.stringify(f), `${f.ext_key} is unchanged`).toBe(snapshot.get(f.id));
      compared++;
    }
    expect(compared, "anti-vacuity: rows compared").toBeGreaterThan(0);
  }, 240_000);

  dbIt("W6 late entry n=6: two taps at once place both on the two byes, and never deadlock", async () => {
    // Review Focus 3. They serialise on the `division:` lock, so this proves the outcome, not the lock order. Fix round 1 (M7): the exact outcome.
    let runs = 0;
    for (let i = 0; i < 10; i++) {
      const r = await rig(6);
      const mk = (name: string) => createEntrants(r.auth, r.divisionId, [{ kind: r.kind, display_name: name, seed: null, members: [] }] as never);
      const settled = await Promise.allSettled([mk("A"), mk("B")]);
      const cases: string[] = [];
      for (const s of settled) {
        if (s.status === "fulfilled") cases.push(s.value[0]!.late_entry?.case ?? "none");
        else {
          expect((s.reason as { code?: string }).code, "a refusal is a named code, never a deadlock").not.toBe("40P01");
          expect(s.reason, "a refusal is by name").toBeInstanceOf(HttpError);
          cases.push("refused");
        }
      }
      // n=6 has two byes (8-frame minus 6) and the adds serialise on `division:`: the second decides after the first applied, so BOTH place,
      // whichever order they ran in. A refusal here is a second-tap regression, not a legitimate outcome.
      expect(cases, `run ${i}: both adds are placed on a bye`).toEqual(["bye", "bye"]);
      expect(await lbSignature(r.stageId), `run ${i}: both placed: a fresh draw of 8`).toEqual(await freshLb(8));
      runs++;
    }
    expect(runs, "runs counted").toBe(10);
  }, 600_000);

  dbIt("W6 late entry n=7 after a departure: the mark-and-departure line settles by an award to the player who arrives", async () => {
    // M4. LB 1.1 holds one draw mark AND a departed seat (the withdrawn WB 1.2 player). The add drops the mark and reopens it to `scheduled`;
    // played to its end, the reopened WB line's loser takes the line by an award for the departed seat, never a double walkover.
    const r = await rig(7);
    const feeder = (await keyOf(r.stageId)).get("wb-r0-i1")!;
    await withdrawEntrantCascade(r.auth, feeder.home_entrant_id!, {});
    const late = await addLate(r);
    const placedId = fixtureOf(late);
    const lbBefore = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect({ status: lbBefore.status, outcome: lbBefore.outcome }, "premise: LB 1.1 waits, nothing settled").toEqual({ status: "scheduled", outcome: null });
    const played = await playBadminton(r.auth, placedId, true);
    const loser = played.outcome?.winner === played.home_entrant_id ? played.away_entrant_id : played.home_entrant_id;
    expect(loser, "premise: the reopened line has a loser (read from the stored result)").toBeTruthy();
    const lb = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(lb.status, "LB 1.1 is settled").toBe("forfeited");
    // The reason is the engine's own, not a walkover label: a departed LOSER's dead loser-edge seat "stays a bye" (X-WD-5, the `awardSeededByes`
    // doc in stages/bracket-seats.ts) - only a departed WINNER-edge seat words "withdrew". Pre-existing behaviour, unchanged by the re-work.
    expect(lb.outcome, "the arriving loser takes the line by an award (never a double walkover)").toMatchObject({ kind: "award", winner: loser, reason: "bye" });
    expect(lb.outcome?.loser ?? null, "nobody is named the loser of the award").toBeNull();
  }, 240_000);

  dbIt("W6 late entry n=7: withdraw, Reinstate, then the add (the plan's order) takes the bye and drops the mark", async () => {
    // M4: the sequence in the order the plan names it; the earlier test reinstates AFTER the add.
    const r = await rig(7);
    const feeder = (await keyOf(r.stageId)).get("wb-r0-i1")!;
    const leaver = feeder.home_entrant_id!;
    await withdrawEntrantCascade(r.auth, leaver, {});
    await patchEntrant(r.auth, leaver, { status: "registered" });
    const between = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(marksOf(between), "premise: Reinstate moved no mark").toBe(1);
    const late = await addLate(r);
    expect(late.late_entry, "the add still takes the bye").toMatchObject({ case: "bye" });
    const lb = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(marksOf(lb), "the mark is gone").toBe(0);
    expect(lb.outcome?.kind ?? null, "never a double walkover").not.toBe("double_walkover");
  }, 240_000);

  dbIt("W6 late entry n=7: the same person added twice is refused by name before the late admission and moves nothing", async () => {
    // M2. For a PERSON-linked add the existing duplicate refusal (409 PERSON_ON_OTHER_TEAM, heldMemberships) runs before the admission, so
    // the same person added twice is refused and the bracket is exactly what the first add left. (A name-only add has no refusal: see the n=7 test.)
    const r = await rig(7);
    const ada = (await createPerson(r.auth, { full_name: "Ada Late", consent: {}, dob: null, gender: null, external_ref: null })).id;
    const member = { person_id: ada, is_captain: false, roles: [] as string[] };
    const [first] = await createEntrants(r.auth, r.divisionId, [{ kind: r.kind, display_name: "Ada", seed: null, members: [member] }] as never);
    expect(first!.late_entry, "premise: the first add takes the bye").toMatchObject({ case: "bye" });
    const after = await lbSignature(r.stageId);
    await expect(
      createEntrants(r.auth, r.divisionId, [{ kind: r.kind, display_name: "Ada again", seed: null, members: [member] }] as never),
    ).rejects.toMatchObject({ status: 409, code: "PERSON_ON_OTHER_TEAM" });
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${r.divisionId} and display_name = 'Ada again'`;
    expect(n, "the refused entrant was not written").toBe(0);
    expect(await lbSignature(r.stageId), "nothing moved").toEqual(after);
  }, 240_000);

  dbIt("W6 reworkDrawDeadSeats refuses a take-back whose next line has started, and writes nothing (the blocked arm)", async () => {
    // M3. The decision's own guard (`lbMovedOn`) closes this before the re-work runs; this reaches the re-work's second guard by raw SQL
    // (no product path starts LB 2.1 while the holder's WB line is unplayed on 10.0.x - that is why both guards exist).
    const r = await rig(7);
    const k0 = await keyOf(r.stageId);
    await playBadminton(r.auth, k0.get("wb-r0-i1")!.id, true);
    const settled = (await keyOf(r.stageId)).get(lbKey(1, 1))!;
    expect(settled.status, "premise: LB 1.1 is a settled draw bye").toBe("forfeited");
    await sql`update fixtures set status = 'in_play' where id = ${settled.winner_to_fixture!}`;
    const before = JSON.stringify(await rowsOf(r.stageId));
    const err = await sql.begin((tx) => reworkDrawDeadSeats(tx as never, r.stageId, k0.get("wb-r0-i0")!.id)).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err, "the re-work refuses by name").toBeInstanceOf(DrawReworkBlockedError);
    expect((err as DrawReworkBlockedError).lineId, "it names the started line the take-back would have emptied (read from the stored edge)").toBe(settled.winner_to_fixture);
    expect(JSON.stringify(await rowsOf(r.stageId)), "nothing was written").toBe(before);
  }, 240_000);

  for (const [n, setup] of [
    [5, "LB 1.2 reopened and LB 2.2 unmarked"],
    [6, "a settled bye taken back"],
  ] as const) {
    dbIt(`W6 late entry n=${n}: the losers' lines the re-work changed are told, with the placed line (${setup})`, async () => {
      // M5. The after-commit hook sends `pub:v1:fixture:{id}` and a push per fixture it names; the re-worked losers' lines must be named.
      const r = await rig(n);
      if (n === 6) {
        const real = [...(await keyOf(r.stageId)).values()].filter((f) => f.round_no === 1 && f.ext_key!.startsWith("wb-") && f.home_entrant_id && f.away_entrant_id);
        for (const f of real) await playBadminton(r.auth, f.id, true);
      }
      const snap = async () => new Map((await rowsOf(r.stageId)).map((f) => [f.id, JSON.stringify(f)]));
      const before = await snap();
      told.calls.length = 0;
      const late = await addLate(r);
      const after = await snap();
      const changed = [...after].filter(([id, json]) => before.get(id) !== json).map(([id]) => id);
      const lbChanged = (await rowsOf(r.stageId)).filter((f) => f.ext_key!.startsWith("lb-") && changed.includes(f.id)).map((f) => f.id);
      expect(lbChanged.length, "anti-vacuity: the re-work changed losers' lines").toBeGreaterThan(0);
      expect(told.calls.length, "one after-commit write").toBe(1);
      const sent = new Set(told.calls[0]);
      expect(sent.has(fixtureOf(late)), "the placed line is told").toBe(true);
      for (const id of lbChanged) expect(sent.has(id), `re-worked losers' line ${id} is told`).toBe(true);
    }, 240_000);
  }

  dbIt("W6 late entry n=7: an add against a scorer on a played losers' line takes no deadlock", async () => {
    // The lock-order case the per-round passes exist for: `lb-r0-i1` (LB 1.2) is a played match at n=7 (L of WB 1.3 vs L of WB 1.4).
    let runs = 0;
    for (let i = 0; i < 10; i++) {
      const r = await rig(7);
      const k = await keyOf(r.stageId);
      await playBadminton(r.auth, k.get("wb-r0-i2")!.id, true);
      await playBadminton(r.auth, k.get("wb-r0-i3")!.id, true);
      const lb = (await keyOf(r.stageId)).get(lbKey(1, 2))!;
      expect(lb.home_entrant_id && lb.away_entrant_id, "premise: LB 1.2 is a seated match").toBeTruthy();
      const out = await againstAScorerInFlight(
        r.orgId,
        lb.id,
        () => createEntrants(r.auth, r.divisionId, [{ kind: r.kind, display_name: "Late", seed: null, members: [] }] as never),
        (tx) => appendEventInTx(tx, r.orgId, lb.id, 0, { type: "core.start", payload: {} }),
      );
      expect(out.scorer, `run ${i}: the scorer committed`).toBe("committed");
      expect("err" in out.placed ? (out.placed.err as { code?: string }).code : "ok", `run ${i}: no deadlock`).not.toBe("40P01");
      expect("ok" in out.placed ? out.placed.ok[0]?.late_entry : out.placed.err, `run ${i}: the add is placed`).toMatchObject({ case: "bye" });
      runs++;
    }
    expect(runs, "runs counted").toBe(10);
  }, 600_000);
});
