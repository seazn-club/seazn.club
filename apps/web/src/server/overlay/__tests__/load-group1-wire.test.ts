// Per-sport overlay groups 1-2 G2 (R18, R38, R59 a): the group 1 data on the wire, through the REAL loader
// (`loadOverlayLiveData`) on BOTH doors, against a real DB, at every step of a sequence, each read twice (a cache hit).
//
//   L1  football: `intermission` at the half-time whistle (and withheld on a ledger that ran no clock, C10), `footballCards`
//       from the folded state, `periodPlan`, and the keys a football fixture must NOT carry;
//   L2  hockey in a shoot-out: `shootout` (taker / keeper named through consent, masked youth names whole, a person the
//       line-up never named ABSENT), `scorers` (named, with the minute being played), `penaltyMinutes` equal to the engine's own
//       number off the DB ledger, `clockAsOf`, and NO person id anywhere in the live data (R38);
//   L3  `decidedSeq` / `decidedType` over a real forfeit: undo, redo, and an atomic Correct (the ROOT's seq, R56);
//   L4  cricket: no group 1-only key, but `decidedSeq` / `decidedType` and `derived.breaksOpened` (it declares breaks).
//
// THE CACHE IS EXERCISED, not bypassed: `unstable_cache` is a map memoised on its key array that serialises its value like
// the real one. Every write goes through `scoreEvent` (`_db-fixture.ts`), the console's own door.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const CACHE = vi.hoisted(() => new Map<string, unknown>());
vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => Promise<unknown>, keyParts: readonly string[]) =>
    async (...args: unknown[]) => {
      const key = JSON.stringify(keyParts);
      if (!CACHE.has(key)) CACHE.set(key, JSON.stringify(await fn(...args)));
      return JSON.parse(CACHE.get(key) as string) as unknown;
    },
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { foldMatch } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { foldFixture, loadFoldInputs } from "@/server/engine-db/fold";
import { cacheFolds, DOORS, readAt, seedFixture, write, type Rig, type Written } from "./_db-fixture";

const HAS_DB = !!process.env.DATABASE_URL;

beforeAll(() => {
  vi.stubEnv("REALTIME_PUBLISH", "off");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** The fold read straight off the ledger (no overlay cache): what the engine says NOW, so a test can steer a ledger by the
 *  engine's own `nextAdvance` / `outcome` without warming the overlay cache at a position it is about to assert on. */
const foldNow = async (r: Rig) => (await sql.begin((tx) => foldFixture(tx, r.fixtureId)))!;

/** Advance a period sport to its shoot-out by the ENGINE's own `nextAdvance`, one `hockey.period.advance` at a time. */
async function advanceToShootout(r: Rig): Promise<void> {
  for (let i = 0; i < 8; i++) {
    const detail = (await foldNow(r)).summary.detail as { phase: string; nextAdvance: string | null };
    if (detail.phase === "SHOOTOUT") return;
    expect(detail.nextAdvance, `premise: a way forward from ${detail.phase}`).not.toBeNull();
    await write(r, "hockey.period.advance", { to: detail.nextAdvance });
  }
  throw new Error("premise: the shoot-out is reached within eight advances");
}

const GROUP1_ONLY = ["intermission", "shootout", "scorers", "footballCards", "penaltyMinutes", "periodPlan", "clockAsOf"] as const;

/** Both doors, each read twice at this ledger position; the second read is a cache hit and must answer the same. `folds` is
 *  how many NEW folds the pair of reads may cost per door: 1 at a new ledger position, 0 when only a person's consent moved
 *  (names are resolved outside the cache, per read). */
async function readBoth(r: Rig, why: string, folds = 1) {
  const out = {} as Record<(typeof DOORS)[number], Awaited<ReturnType<typeof readAt>>>;
  for (const door of DOORS) {
    const before = cacheFolds(CACHE, r);
    const first = await readAt(r, door);
    const again = await readAt(r, door);
    expect(cacheFolds(CACHE, r), `${why} (${door}): ${folds} fold(s) per door and ledger position, the second read a hit`).toBe(before + folds);
    expect(JSON.stringify(again), `${why} (${door}): a cache hit answers the same`).toBe(JSON.stringify(first));
    out[door] = first;
  }
  return out;
}

describe.skipIf(!HAS_DB)("group 1 data through the real loader", () => {
  it("L1: football — the half-time interval, cards, the plan; withheld on a ledger that ran no clock; no hockey-only key", async () => {
    const r = await seedFixture("football");
    await write(r, "core.start", {});
    await write(r, "football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    let rows = 0;
    const pre = await readBoth(r, "kick-off");
    for (const door of DOORS) {
      expect(pre[door].intermission, `${door}: none open`).toBeNull();
      expect(pre[door].footballCards, `${door}: zeros before any card, never absent`).toEqual({ yellow: [0, 0], second_yellow: [0, 0], red: [0, 0] });
      expect(pre[door].periodPlan, door).toEqual(["H1", "H2"]);
      expect(pre[door].decidedSeq, door).toBeNull();
      expect(pre[door].shootout, `${door}: not in a shoot-out`).toBeNull();
      for (const key of ["penaltyMinutes", "clockAsOf"] as const) expect(key in pre[door], `${door}: football carries no ${key}`).toBe(false);
      rows++;
    }
    await write(r, "football.card", { by: r.away, person: r.awayPeople[0]!.id, color: "yellow", at: { period: "H1", elapsed: 600 } });
    await write(r, "football.card", { by: r.away, person: r.awayPeople[0]!.id, color: "second_yellow", at: { period: "H1", elapsed: 900 } });
    await write(r, "football.card", { by: r.home, person: r.homePeople[1]!.id, color: "red", at: { period: "H1", elapsed: 1200 } });
    const whistle = await write(r, "football.period", { phase: "HT" });
    const ht = await readBoth(r, "half time");
    for (const door of DOORS) {
      expect(ht[door].intermission, `${door}: the interval is open, keyed at the whistle`).toEqual({ seq: whistle.seq, kind: "half_time", closedPhase: "H1", nextPhase: "H2" });
      expect(ht[door].footballCards, door).toEqual({ yellow: [0, 1], second_yellow: [0, 1], red: [1, 0] });
      rows++;
    }
    // The next half's clock closes it — for the next read, with a new fold.
    await write(r, "football.clock", { running: true, at: { period: "H2", elapsed: 0 } });
    const h2 = await readBoth(r, "second half");
    for (const door of DOORS) {
      expect(h2[door].intermission, `${door}: the running clock closed it`).toBeNull();
      rows++;
    }
    expect(rows).toBe(3 * DOORS.length);

    // C10: a ledger that never ran a clock cannot say when the next period started, so the interval is withheld.
    const quiet = await seedFixture("football");
    await write(quiet, "core.start", {});
    await write(quiet, "football.goal", { by: quiet.home, scorer: quiet.homePeople[0]!.id });
    await write(quiet, "football.period", { phase: "HT" });
    const q = await readBoth(quiet, "no clock");
    for (const door of DOORS) expect(q[door].intermission, `${door}: withheld, C10`).toBeNull();
  }, 240_000);

  it("L2: hockey in a shoot-out — takers, keepers and scorers named through consent, PIM, no person id anywhere", async () => {
    const r = await seedFixture("hockey", { variant: "fih-shootout" });
    const [h0, , h2] = r.homePeople;
    const [a0, a1, a2] = r.awayPeople;
    await write(r, "core.start", {});
    await write(r, "hockey.clock", { running: true, at: { period: "Q1", elapsed: 0 } });
    await write(r, "hockey.goal", { by: r.home, person: h0!.id, kind: "fg", at: { period: "Q1", elapsed: 300 } });
    // The awarded 10 minutes differ from the yellow class's own (5): the differential for `penaltyMinutes`' PIM.
    await write(r, "hockey.suspension.start", { by: r.away, person: a0!.id, class: "yellow", servedBy: a1!.id, reason: "dissent", minutes: 10, at: { period: "Q1", elapsed: 400 } });
    await write(r, "hockey.goal", { by: r.away, person: a2!.id, kind: "fg", at: { period: "Q2", elapsed: 60 } });
    await advanceToShootout(r);
    const entering = await readBoth(r, "entering the shoot-out");
    const inputs = await sql.begin((tx) => loadFoldInputs(tx, r.fixtureId));
    const cfg = inputs!.module.configSchema.parse((builtinModules.find((m) => m.key === "hockey")!.variants as Record<string, unknown>)["fih-shootout"]) as { shootout: { attempts: number } };
    for (const door of DOORS) {
      expect(entering[door].shootout, `${door}: present, empty, from the event that enters it`).toEqual({ attempts: cfg.shootout.attempts, next: null, kicks: [] });
      expect(entering[door].intermission?.nextPhase, door).toBe("SHOOTOUT");
    }
    await write(r, "hockey.shootout.attempt", { by: r.home, person: h0!.id, goalkeeper: a2!.id, scored: true });
    await write(r, "hockey.shootout.attempt", { by: r.away, person: a0!.id, goalkeeper: h2!.id, scored: false });
    const live = await readBoth(r, "two attempts in");
    const kickSeqs = (await sql<{ seq: number }[]>`select seq from score_events where fixture_id = ${r.fixtureId} and type = 'hockey.shootout.attempt' order by seq`).map((x) => x.seq);
    let rows = 0;
    for (const door of DOORS) {
      const d = live[door];
      expect(d.shootout!.kicks, `${door}: kicks in ledger order, named through consent`).toEqual([
        { seq: kickSeqs[0], side: "home", scored: true, taker: { name: h0!.fullName, masked: false }, keeper: { name: a2!.fullName, masked: false } },
        { seq: kickSeqs[1], side: "away", scored: false, taker: { name: a0!.fullName, masked: false }, keeper: { name: h2!.fullName, masked: false } },
      ]);
      expect(d.shootout!.next, `${door}: the engine's own next side`).toBe((d.summary!.detail as { shootoutNext: string }).shootoutNext);
      expect(d.intermission, `${door}: the first attempt closed the interval`).toBeNull();
      expect(d.scorers, `${door}: the whole match's named goals, in play order, with the minute being played (FIH quarters of 15)`).toEqual([
        { side: "home", person: { name: h0!.fullName, masked: false }, minute: "6" },
        { side: "away", person: { name: a2!.fullName, masked: false }, minute: "17" },
      ]);
      expect(d.periodPlan, door).toEqual(["Q1", "Q2", "Q3", "Q4"]);
      expect(d.clockAsOf, `${door}: the kernel's newest stamp`).toEqual({ period: "Q2", elapsed: 60 });
      // PIM: the ENGINE's number (`standingsDelta`), not a sum typed here — and the awarded 10 is not it (the class says 5).
      const state = foldMatch(inputs!.module, inputs!.cfg, inputs!.lineups, inputs!.envelopes) as { cfg: unknown };
      const [home, away] = inputs!.module.standingsDelta({ kind: "draw" } as never, state.cfg as never, { kind: "league" } as never, state as never);
      expect(d.penaltyMinutes, `${door}: PIM per side`).toEqual([home!.metrics!.pim, away!.metrics!.pim]);
      expect(d.penaltyMinutes![1]).toBe(5);
      // R38: not one person id in the whole live data.
      const text = JSON.stringify(d);
      for (const id of [...r.homePeople, ...r.awayPeople].map((p) => p.id)) expect(text, `${door}: ${id} is on the wire`).not.toContain(id);
      rows++;
    }
    expect(rows).toBe(DOORS.length);

    // Consent changes with no event to invalidate on: the next read masks a person who opted out, whole, and says so.
    await sql`update persons set consent = ${sql.json({ public_name: false })} where id = ${h0!.id}`;
    const masked = await readBoth(r, "home taker opted out", 0);
    for (const door of DOORS) {
      const first = masked[door].shootout!.kicks[0]!;
      expect(first.taker, `${door}: masked, the form is first name + initial`).toEqual({ name: `${h0!.fullName.split(" ")[0]} ${h0!.fullName.split(" ")[1]![0]}.`, masked: true });
      expect(masked[door].scorers![0]!.person.masked, `${door}: the scorer too`).toBe(true);
      expect(JSON.stringify(masked[door]), `${door}: the full name is gone`).not.toContain(h0!.fullName);
    }
  }, 300_000);

  it("L2b: a shoot-out attempt by a person the line-up never named has no name on the wire — absent, never an id", async () => {
    const r = await seedFixture("hockey", { variant: "fih-shootout" });
    const stranger = await sql<{ id: string }[]>`
      insert into persons (org_id, full_name) values (${r.auth.orgId}, ${`Nobody Lined ${r.suffix}`}) returning id`;
    await write(r, "core.start", {});
    await write(r, "hockey.clock", { running: true, at: { period: "Q1", elapsed: 0 } });
    await write(r, "hockey.goal", { by: r.home, person: r.homePeople[0]!.id, kind: "fg", at: { period: "Q1", elapsed: 100 } });
    await write(r, "hockey.goal", { by: r.away, person: r.awayPeople[0]!.id, kind: "fg", at: { period: "Q1", elapsed: 200 } });
    await advanceToShootout(r);
    await write(r, "hockey.shootout.attempt", { by: r.home, person: stranger[0]!.id, scored: true });
    const live = await readBoth(r, "an unnamed taker");
    for (const door of DOORS) {
      expect(live[door].shootout!.kicks, door).toEqual([{ seq: expect.any(Number), side: "home", scored: true }]);
      expect("taker" in live[door].shootout!.kicks[0]!, `${door}: no taker key`).toBe(false);
      expect(JSON.stringify(live[door]), `${door}: the stranger's id is not on the wire`).not.toContain(stranger[0]!.id);
    }
  }, 240_000);

  it("L2c: a YOUTH division's shoot-out takers and scorers are masked on the wire, and say so", async () => {
    const r = await seedFixture("hockey", { variant: "fih-shootout", youth: true });
    await write(r, "core.start", {});
    await write(r, "hockey.clock", { running: true, at: { period: "Q1", elapsed: 0 } });
    await write(r, "hockey.goal", { by: r.home, person: r.homePeople[0]!.id, kind: "fg", at: { period: "Q1", elapsed: 100 } });
    await write(r, "hockey.goal", { by: r.away, person: r.awayPeople[0]!.id, kind: "fg", at: { period: "Q1", elapsed: 200 } });
    await advanceToShootout(r);
    await write(r, "hockey.shootout.attempt", { by: r.home, person: r.homePeople[1]!.id, goalkeeper: r.awayPeople[1]!.id, scored: true });
    const both = await readBoth(r, "youth shoot-out");
    for (const door of DOORS) {
      const kick = both[door].shootout!.kicks[0]!;
      expect(kick.taker, `${door}: first name + initial, masked`).toEqual({ name: "Ines B.", masked: true });
      expect(kick.keeper, door).toEqual({ name: "Freya L.", masked: true });
      expect(both[door].scorers!.map((x) => x.person), `${door}: the scorers too`).toEqual([
        { name: "Hana O.", masked: true },
        { name: "Abe M.", masked: true },
      ]);
      const text = JSON.stringify(both[door]);
      for (const whole of ["Ines Berg", "Freya Lind", "Hana Okafor", "Abe Mensah"]) expect(text, `${door}: ${whole}`).not.toContain(whole);
    }
  }, 240_000);

  it("L5a: names only the whole-match scorers list carries still resolve — the window holds eight anonymous goals", async () => {
    const r = await seedFixture("football");
    await write(r, "core.start", {});
    await write(r, "football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    await write(r, "football.goal", { by: r.home, scorer: r.homePeople[0]!.id, at: { period: "H1", elapsed: 60 } });
    // Eight goals that name nobody: the last-eight window (OVERLAY_RECENT_WINDOW) now holds NO person id, so the ONLY
    // source of the first goal's scorer id is the scorers list itself.
    for (let n = 1; n <= 8; n++) await write(r, "football.goal", { by: n % 2 === 0 ? r.home : r.away, at: { period: "H1", elapsed: 60 + n * 60 } });
    const both = await readBoth(r, "a scorer beyond the window");
    let rows = 0;
    for (const door of DOORS) {
      const named = (both[door].recent ?? []).flatMap((e) => (e.payload.person === undefined ? [] : [e.payload.person]));
      expect(named, `${door}: premise: the window names nobody`).toEqual([]);
      expect(both[door].scorers, `${door}: the one named goal, from the whole ledger, named through consent`).toEqual([
        { side: "home", person: { name: r.homePeople[0]!.fullName, masked: false }, minute: "2" },
      ]);
      rows++;
    }
    expect(rows).toBe(DOORS.length);
  }, 240_000);

  it("L5b: names only the shoot-out carries still resolve — the window holds eight anonymous attempts", async () => {
    const r = await seedFixture("hockey", { variant: "fih-shootout" });
    await write(r, "core.start", {});
    await write(r, "hockey.clock", { running: true, at: { period: "Q1", elapsed: 0 } });
    await advanceToShootout(r);
    // Two named attempts, then eight that name nobody (a level shoot-out of ten attempts decides nothing).
    await write(r, "hockey.shootout.attempt", { by: r.home, person: r.homePeople[0]!.id, goalkeeper: r.awayPeople[0]!.id, scored: false });
    await write(r, "hockey.shootout.attempt", { by: r.away, person: r.awayPeople[1]!.id, goalkeeper: r.homePeople[1]!.id, scored: false });
    for (let n = 0; n < 8; n++) await write(r, "hockey.shootout.attempt", { by: n % 2 === 0 ? r.home : r.away, scored: false });
    const both = await readBoth(r, "a shoot-out beyond the window");
    let rows = 0;
    for (const door of DOORS) {
      const d = both[door];
      expect(d.shootout!.kicks.length, `${door}: premise: ten attempts`).toBe(10);
      const windowNamed = (d.recent ?? []).filter((e) => e.payload.person !== undefined);
      expect(windowNamed, `${door}: premise: the last eight attempts name nobody`).toEqual([]);
      expect(d.scorers, `${door}: premise: nobody scored, so no scorer names the lineup either`).toEqual([]);
      expect(d.shootout!.kicks[0], door).toMatchObject({
        side: "home",
        taker: { name: r.homePeople[0]!.fullName, masked: false },
        keeper: { name: r.awayPeople[0]!.fullName, masked: false },
      });
      expect(d.shootout!.kicks[1], door).toMatchObject({ taker: { name: r.awayPeople[1]!.fullName }, keeper: { name: r.homePeople[1]!.fullName } });
      rows++;
    }
    expect(rows).toBe(DOORS.length);
  }, 300_000);

  it("L3: `decidedSeq` / `decidedType` — a forfeit, its undo, its redo and an atomic Correct (the ROOT's seq)", async () => {
    const r = await seedFixture("football");
    await write(r, "core.start", {});
    await write(r, "football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    let rows = 0;
    const expectStep = async (why: string, expected: { seq: number; type: string } | null) => {
      const both = await readBoth(r, why);
      for (const door of DOORS) {
        expect(both[door].decidedSeq, `${why} (${door}): seq`).toBe(expected?.seq ?? null);
        expect(both[door].decidedType, `${why} (${door}): type`).toBe(expected?.type ?? null);
        rows++;
      }
    };
    await expectStep("undecided", null);
    const forfeit = await write(r, "core.forfeit", { by: r.away, reason: "retired" });
    await expectStep("a retirement decides it, typed core.forfeit (no sport decision, C9)", { seq: forfeit.seq, type: "core.forfeit" });
    const undo = await write(r, "core.void", { event_id: forfeit.event_id });
    expect(undo.seq).toBeGreaterThan(forfeit.seq);
    await expectStep("the decision undone", null);
    const redo = await write(r, "core.forfeit", { by: r.home, reason: "retired" });
    await expectStep("decided again — a later seq", { seq: redo.seq, type: "core.forfeit" });
    // A Correct of a `core.*` event is refused (it has no detail to correct, `correctionVoidOf`): the Correct of a DECIDING
    // event is a module event's — the shoot-out attempt that settles it. That is the R55 path under test next.
    expect(rows).toBe(4 * DOORS.length);

    const h = await seedFixture("hockey", { variant: "fih-shootout" });
    await write(h, "core.start", {});
    await write(h, "hockey.clock", { running: true, at: { period: "Q1", elapsed: 0 } });
    await write(h, "hockey.goal", { by: h.home, person: h.homePeople[0]!.id, kind: "fg", at: { period: "Q1", elapsed: 100 } });
    await write(h, "hockey.goal", { by: h.away, person: h.awayPeople[0]!.id, kind: "fg", at: { period: "Q1", elapsed: 200 } });
    await advanceToShootout(h);
    const attempt = (by: string, scored: boolean, person: string) => ({ by, person, scored });
    let deciding: Written | undefined;
    for (const [by, scored, who] of [[h.home, true, 0], [h.away, false, 0], [h.home, true, 1], [h.away, false, 1], [h.home, true, 2], [h.away, false, 2]] as const) {
      const ev = await write(h, "hockey.shootout.attempt", attempt(by, scored, (by === h.home ? h.homePeople : h.awayPeople)[who]!.id));
      if ((await foldNow(h)).outcome !== null) {
        deciding = ev;
        break;
      }
    }
    expect(deciding, "premise: a lead the trailing side cannot catch decides the shoot-out").toBeDefined();
    const decided = async (why: string, seq: number) => {
      const both = await readBoth(h, why);
      for (const door of DOORS) {
        expect(both[door].decidedSeq, `${why} (${door}): seq`).toBe(seq);
        expect(both[door].decidedType, `${why} (${door}): type`).toBe("hockey.shootout.attempt");
        rows++;
      }
    };
    await decided("the settling attempt", deciding!.seq);
    const corrected = await write(h, "hockey.shootout.attempt", attempt(h.away, false, h.awayPeople[1]!.id), deciding);
    expect(corrected.seq, "premise: the replacement is a later row").toBeGreaterThan(deciding!.seq);
    await decided("the deciding attempt CORRECTED: the root's seq, never the replacement's", deciding!.seq);
    expect(rows).toBe(6 * DOORS.length);
  }, 300_000);

  it("L4: cricket carries none of the group 1-only keys, and DOES carry decidedSeq/decidedType and derived.breaksOpened", async () => {
    const r = await seedFixture("cricket", { config: {} });
    const [h0, h1] = r.homePeople;
    const [a0] = r.awayPeople;
    await write(r, "cricket.toss", { wonBy: r.home, elected: "bat" });
    await write(r, "core.start", {});
    for (let b = 1; b <= 6; b++) {
      await write(r, "cricket.ball", { over: 0, ballInOver: b, striker: h0!.id, nonStriker: h1!.id, bowler: a0!.id, runs: { bat: 0 } });
    }
    const both = await readBoth(r, "an over bowled");
    let rows = 0;
    for (const door of DOORS) {
      const d = both[door];
      for (const key of GROUP1_ONLY) expect(key in d, `${door}: cricket has no ${key}`).toBe(false);
      expect(d.decidedSeq, `${door}: every sport answers decided`).toBeNull();
      expect(d.decidedType).toBeNull();
      const opened = (d.recent ?? []).map((e) => e.derived?.breaksOpened).filter((b) => b !== undefined);
      expect(opened.length, `${door}: the over's end opened a break, carried on its event`).toBeGreaterThan(0);
      for (const kinds of opened) expect(kinds!.length, "never an empty list").toBeGreaterThan(0);
      rows++;
    }
    expect(rows).toBe(DOORS.length);
  }, 240_000);
});
