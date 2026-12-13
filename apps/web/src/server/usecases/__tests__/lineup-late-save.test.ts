// P0 (staging match #1): a cricket match was started with NO lineup saved for either side and could not be scored.
// The editor's "11/11 starting" was an unsaved draft; Start match locked the lineup ("lineup is locked once a fixture is
// in_play"); the pad reads saved rows only and said "No roster available yet." Rule under test (lib/lineup-late-save.ts):
// a side with NO saved rows may save its lineup while the fixture is in play, provided only the start and a toss are on
// the ledger. Everything here drives the REAL usecases (`scoreEvent` to start and score, `putLineup` to save) against a
// real DB, then reads back through the same loaders the server fold and the pad use.
import { afterAll, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { foldFixture } from "@/server/engine-db/fold";
import { loadLineupPair } from "@/server/engine-db/lineups";
import { publicFixtureCacheKey } from "@/server/public-site/fixture-doc-cache-key";
import { playerMatchesGenKey } from "@/server/public-site/player-matches-cache-keys";
import { getFixtureState, getLineup, putLineup } from "../fixtures";
import { scoreEvent } from "../scoring";
import { makeCommunityRig } from "./_rig";
import { holdingAdvisoryLock } from "./_hold-division-lock";

const HAS_DB = !!process.env.DATABASE_URL;

/** Every realtime send, as `broadcast` is handed it (nothing is sent: no Supabase in this run). */
const sends = vi.hoisted(() => ({ messages: [] as { topic: string; event: string; private?: boolean; payload: { reason?: string } }[] }));
vi.mock("@/lib/realtime", async (load) => ({
  ...(await load<typeof import("@/lib/realtime")>()),
  broadcast: async (messages: readonly { topic: string; event: string; private?: boolean; payload: { reason?: string } }[]) => {
    sends.messages.push(...messages);
  },
}));
/** Every Redis key dropped by name and every page-tag expiry a score would fire, recorded on their way to the real thing. */
const drops = vi.hoisted(() => ({ keys: [] as string[], tags: [] as [string, string][] }));
vi.mock("@/lib/cache", async (load) => {
  const real = await load<typeof import("@/lib/cache")>();
  return { ...real, cacheDel: (...keys: string[]) => (drops.keys.push(...keys), real.cacheDel(...keys)) };
});
vi.mock("@/server/public-site/revalidate", async (load) => {
  const real = await load<typeof import("@/server/public-site/revalidate")>();
  return { ...real, fireScoreRevalidate: (division: string, competition: string) => (drops.tags.push([division, competition]), real.fireScoreRevalidate(division, competition)) };
});
/** Forget what the setup dropped (entrant writes and the start both do), so only the next save is counted. */
const forgetDrops = () => void ((drops.keys.length = 0), (drops.tags.length = 0));
/** What was dropped since for this fixture: its public document, its competition's player-matches generation, its page tags. */
async function droppedFor(fixtureId: string) {
  const [row] = await sql<{ division_id: string; competition_id: string }[]>`
    select f.division_id, d.competition_id from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId}`;
  return {
    document: drops.keys.filter((k) => k === publicFixtureCacheKey(fixtureId)).length,
    matches: drops.keys.filter((k) => k === playerMatchesGenKey(row!.competition_id)).length,
    tags: drops.tags.filter(([d, c]) => d === row!.division_id && c === row!.competition_id).length,
  };
}
/** The lineup pushes sent for one fixture. */
const lineupPushes = (fixtureId: string) => sends.messages.filter((m) => m.topic === `fixture:${fixtureId}` && m.payload.reason === "lineup");

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

type Rig = Awaited<ReturnType<typeof makeCommunityRig>>;

const startingSlots = (personIds: readonly string[]) =>
  ({ slots: personIds.map((person_id) => ({ person_id, slot: "starting" as const, roles: [] as string[] })) }) as never;

/** The same people as `startingSlots`, each row different (a role the first save did not send): never a repeat of it. */
const changedSlots = (personIds: readonly string[]) =>
  ({ slots: personIds.map((person_id) => ({ person_id, slot: "starting" as const, roles: ["captain"] })) }) as never;

/** The saved rows' people, sorted (the read-back's `slots` is untyped on the wire). */
const personIdsOf = (slots: readonly unknown[]): string[] =>
  (slots as { person_id: string }[]).map((row) => row.person_id).sort();

/** The staging state: a fixture in play, nobody's lineup saved. Returns the ledger tip after `core.start`. */
async function startedWithNoLineup(sport: string): Promise<{ rig: Rig; tip: number }> {
  const rig = await makeCommunityRig(sport, { lineups: false });
  const savedBefore = await sql<{ n: number }[]>`select count(*)::int as n from lineups where fixture_id = ${rig.fixtureId}`;
  expect(savedBefore[0]!.n, `${sport}: premise — no lineup row was saved`).toBe(0);
  const start = await scoreEvent(rig.auth, rig.fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
  const [row] = await sql<{ status: string }[]>`select status from fixtures where id = ${rig.fixtureId}`;
  expect(row!.status, `${sport}: premise — the fixture is in play`).toBe("in_play");
  return { rig, tip: start.seq };
}

async function refusalOf(run: () => Promise<unknown>): Promise<HttpError> {
  try {
    await run();
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
  throw new Error("expected the save to be refused, but it succeeded");
}

describe.skipIf(!HAS_DB)("putLineup while a fixture is in play — the cricket match the organiser could not score", () => {
  it("REPRODUCTION: started with no lineup, the first ball is refused by the engine; saving both lineups in play lets it through", async () => {
    // single-sport: cricket is the sport whose pad/engine cannot score a ball without a batting order (`createInnings`).
    const { rig, tip } = await startedWithNoLineup("cricket");
    const [homeIds, awayIds] = rig.personIdsBySide;
    const ball = {
      over: 0,
      ballInOver: 1,
      striker: homeIds[0]!,
      nonStriker: homeIds[1]!,
      bowler: awayIds[0]!,
      runs: { bat: 1 },
    };
    // Before: the engine itself says nobody can bat. This is what the organiser was stuck behind.
    await expect(
      scoreEvent(rig.auth, rig.fixtureId, { expected_seq: tip, type: "cricket.ball", payload: ball }),
    ).rejects.toThrow(/lineup|batting order/i);

    // The save the old code refused ("lineup is locked once a fixture is in_play").
    const home = await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(homeIds));
    const away = await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[1], startingSlots(awayIds));
    expect(personIdsOf(home.slots)).toEqual([...homeIds].sort());
    expect(personIdsOf(away.slots)).toEqual([...awayIds].sort());

    // The REAL consumer: the same ball now scores through the strict server fold, off the saved rows.
    const scored = await scoreEvent(rig.auth, rig.fixtureId, { expected_seq: tip, type: "cricket.ball", payload: ball });
    expect(scored.seq).toBe(tip + 1);
  });

  it("the saved rows reach both consumers: the server fold's lineup loader AND the cached /state the console and pad read", async () => {
    const { rig } = await startedWithNoLineup("cricket");
    const [homeIds, awayIds] = rig.personIdsBySide;
    // /state is cached in match_states and was written at core.start, under an EMPTY batting order.
    const before = await getFixtureState(rig.auth, rig.fixtureId);
    expect((before.state as { orders: Record<string, string[]> }).orders).toEqual({ home: [], away: [] });

    await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(homeIds));
    await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[1], startingSlots(awayIds));

    // The loader every server fold uses (append-event.ts, fold.ts).
    const pair = await withTenant(rig.auth.orgId, (tx) => loadLineupPair(tx, rig.fixtureId, rig.entrantIds[0], rig.entrantIds[1]));
    expect(pair.home.slots.map((s) => s.personId).sort()).toEqual([...homeIds].sort());
    expect(pair.away.slots.map((s) => s.personId).sort()).toEqual([...awayIds].sort());

    // The cache a read serves: refolded at save time, so the batting order is there before the first ball.
    const after = await getFixtureState(rig.auth, rig.fixtureId);
    const orders = (after.state as { orders: Record<string, string[]> }).orders;
    expect([...(orders.home ?? [])].sort()).toEqual([...homeIds].sort());
    expect([...(orders.away ?? [])].sort()).toEqual([...awayIds].sort());
    // ...and it is exactly what a fresh fold of the ledger gives (no drift between the cache and its source).
    const folded = await withTenant(rig.auth.orgId, (tx) => foldFixture(tx, rig.fixtureId));
    expect(after.state).toEqual(JSON.parse(JSON.stringify(folded!.state)));
    expect(after.last_seq).toBe(folded!.lastSeq);
  });

  it("a toss on the ledger does not lock the lineup (cricket.toss precedes core.start, so both are pre-play)", async () => {
    // single-sport: cricket is the sport whose toss is recorded before the start; carrom/tennis tosses are swept in the unit test.
    const rig = await makeCommunityRig("cricket", { lineups: false });
    const toss = await scoreEvent(rig.auth, rig.fixtureId, {
      expected_seq: 0,
      type: "cricket.toss",
      payload: { wonBy: rig.entrantIds[0], elected: "bat" },
    });
    await scoreEvent(rig.auth, rig.fixtureId, { expected_seq: toss.seq, type: "core.start", payload: {} });
    const saved = await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(rig.personIdsBySide[0]));
    expect(saved.slots.length).toBe(rig.personIdsBySide[0].length);
  });

  it("SECOND SIDE ONLY: after home saved, home is locked (positive/negative pair) while away, with no rows, still saves", async () => {
    const { rig } = await startedWithNoLineup("cricket");
    const [homeIds, awayIds] = rig.personIdsBySide;
    await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(homeIds));

    // Negative: home now HAS rows, in play: replaced rows could change who a recorded event names.
    const refused = await refusalOf(() => putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], changedSlots(homeIds)));
    expect(refused.status).toBe(422);
    expect(refused.code).toBe("LINEUP_LOCKED");
    expect(refused.extra).toMatchObject({ reason: "has_saved_rows" });
    expect((await getLineup(rig.auth, rig.fixtureId, rig.entrantIds[0])).slots.length, "the lineup on file is untouched").toBe(homeIds.length);

    // Positive: away has none, nothing is scored: allowed.
    const away = await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[1], startingSlots(awayIds));
    expect(away.slots.length).toBe(awayIds.length);
    // ...and now both are locked against a change.
    const again = await refusalOf(() => putLineup(rig.auth, rig.fixtureId, rig.entrantIds[1], changedSlots(awayIds)));
    expect(again.extra).toMatchObject({ reason: "has_saved_rows" });
  });

  it("a side whose lineup was saved BEFORE the start stays locked in play (the unchanged rule)", async () => {
    const rig = await makeCommunityRig("cricket"); // lineups saved for both sides while scheduled
    await scoreEvent(rig.auth, rig.fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
    const refused = await refusalOf(() => putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], changedSlots(rig.personIdsBySide[0])));
    expect(refused).toMatchObject({ status: 422, code: "LINEUP_LOCKED", extra: { reason: "has_saved_rows" } });
  });

  it("BALLS ALREADY RECORDED: a side with no rows is refused once anything beyond the start and a toss is on the ledger", async () => {
    // single-sport: cricket's coarse `innings.summary` is the one scored event that needs no batting order, so it is the
    // only way a ledger can hold play and still have a side with no rows.
    const { rig, tip } = await startedWithNoLineup("cricket");
    const scored = await scoreEvent(rig.auth, rig.fixtureId, {
      expected_seq: tip,
      type: "cricket.innings.summary",
      payload: { runs: 8, wickets: 0, legalBalls: 6, partial: true },
    });
    const [orderedBefore] = await sql<{ n: number }[]>`select count(*)::int as n from lineups where fixture_id = ${rig.fixtureId}`;
    const refused = await refusalOf(() => putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(rig.personIdsBySide[0])));
    expect(refused).toMatchObject({ status: 422, code: "LINEUP_LOCKED", extra: { reason: "play_recorded" } });
    // An empty list matches "no rows on file", but nothing was ever saved for it to repeat.
    const empty = await refusalOf(() => putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], { slots: [] } as never));
    expect(empty.extra).toMatchObject({ reason: "play_recorded" });
    const [orderedAfter] = await sql<{ n: number }[]>`select count(*)::int as n from lineups where fixture_id = ${rig.fixtureId}`;
    expect(orderedAfter!.n, "a refusal writes nothing").toBe(orderedBefore!.n);
    // The ledger is as scoring left it.
    expect((await getFixtureState(rig.auth, rig.fixtureId)).last_seq).toBe(scored.seq);
  });

  it("the check is made UNDER the fixture's lock: a ball committed while the save is queued refuses it", async () => {
    const { rig, tip } = await startedWithNoLineup("cricket");
    const door = () => putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(rig.personIdsBySide[0]));
    const { waited, outcome } = await holdingAdvisoryLock("fixture:" + rig.fixtureId, door, async () => {
      // What a ball append that held the lock first would have committed by the time the save gets it.
      await sql`insert into score_events (id, fixture_id, seq, type, payload, recorded_at)
                values (gen_random_uuid(), ${rig.fixtureId}, ${tip + 1}, 'cricket.innings.summary',
                        ${sql.json({ runs: 8, wickets: 0, legalBalls: 6, partial: true })}, now())`;
    });
    expect(waited, "putLineup queued on the fixture lock the append path takes").toBe(true);
    expect(outcome.status).toBe("rejected");
    const reason = (outcome as PromiseRejectedResult).reason as HttpError;
    expect(reason.extra).toMatchObject({ reason: "play_recorded" });
  });

  it("never after the match is decided or abandoned, even for a side with no rows (finalised refused)", async () => {
    // single-sport: generic is the shortest path to a finalised match; the status rule itself is sport-free (unit-swept).
    const rig = await makeCommunityRig("generic", { lineups: false });
    const start = await scoreEvent(rig.auth, rig.fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
    await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[1], startingSlots(rig.personIdsBySide[1]));
    const result = await scoreEvent(rig.auth, rig.fixtureId, { expected_seq: start.seq, type: "generic.result", payload: { winnerId: rig.entrantIds[0] } });
    await scoreEvent(rig.auth, rig.fixtureId, { expected_seq: result.seq, type: "core.finalize", payload: {} });
    const [done] = await sql<{ status: string }[]>`select status from fixtures where id = ${rig.fixtureId}`;
    expect(done!.status, "premise: the match is decided").not.toBe("in_play");
    const refused = await refusalOf(() => putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(rig.personIdsBySide[0])));
    expect(refused).toMatchObject({ status: 422, code: "LINEUP_LOCKED", extra: { reason: "status" } });
    expect(refused.message).toMatch(/lineup is locked once a fixture is/);
    // The side that did save in play: once the match is over, the same rows again are no longer a save to answer.
    const late = await refusalOf(() => putLineup(rig.auth, rig.fixtureId, rig.entrantIds[1], startingSlots(rig.personIdsBySide[1])));
    expect(late.extra).toMatchObject({ reason: "status" });

    const aborted = await makeCommunityRig("generic", { lineups: false });
    const s2 = await scoreEvent(aborted.auth, aborted.fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(aborted.auth, aborted.fixtureId, { expected_seq: s2.seq, type: "core.abandon", payload: { reason: "rain" } });
    const [gone] = await sql<{ status: string }[]>`select status from fixtures where id = ${aborted.fixtureId}`;
    expect(gone!.status, "premise: the match is abandoned").toBe("abandoned");
    const refusedToo = await refusalOf(() => putLineup(aborted.auth, aborted.fixtureId, aborted.entrantIds[0], startingSlots(aborted.personIdsBySide[0])));
    expect(refusedToo.extra).toMatchObject({ reason: "status" });
  });

  it("a scheduled fixture still replaces its saved lineup as many times as asked (the rule it had before)", async () => {
    const rig = await makeCommunityRig("cricket");
    const [homeIds] = rig.personIdsBySide;
    const first = await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(homeIds));
    const second = await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(homeIds.slice(0, 2)));
    expect(first.slots.length).toBe(homeIds.length);
    expect(second.slots.length).toBe(2);
  });

  it("LOST ANSWER: the same save again, in play, is answered with what is stored - it writes nothing and pushes nothing - even after scoring began", async () => {
    // single-sport: cricket is the sport whose engine holds a scored event without any batting order (`innings.summary`).
    const { rig, tip } = await startedWithNoLineup("cricket");
    const [homeIds] = rig.personIdsBySide;
    const rowsOnDisk = () => sql<{ person_id: string; at: string }[]>`
      select person_id, xmin::text as at from lineups where fixture_id = ${rig.fixtureId} order by person_id`;
    const first = await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(homeIds));
    await vi.waitFor(() => expect(lineupPushes(rig.fixtureId), "premise: the save itself pushed").toHaveLength(1));
    const written = await rowsOnDisk();
    expect(written.length, "premise: rows are on disk").toBe(homeIds.length);

    const repeat = await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(homeIds));
    expect(repeat).toEqual(first);
    expect(await rowsOnDisk(), "the rows were not rewritten").toEqual(written);

    await scoreEvent(rig.auth, rig.fixtureId, { expected_seq: tip, type: "cricket.innings.summary", payload: { runs: 8, wickets: 0, legalBalls: 6, partial: true } });
    const later = await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(homeIds));
    expect(later.slots, "scoring has started since: still the save on file").toEqual(first.slots);
    const refused = await refusalOf(() => putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], changedSlots(homeIds)));
    expect(refused.extra, "a change is still refused").toMatchObject({ reason: "has_saved_rows" });
    await new Promise((done) => setTimeout(done, 100));
    expect(lineupPushes(rig.fixtureId), "neither repeat nor the refusal pushed").toHaveLength(1);
  });

  it("LOST ANSWER is exactly the same save: any one column or person different is refused and the stored rows stand", async () => {
    // single-sport: the comparison reads only the lineup's columns, which every sport shares; cricket's rig fields two a side or more.
    const { rig } = await startedWithNoLineup("cricket");
    const [homeIds, awayIds] = rig.personIdsBySide;
    expect(homeIds.length, "premise: at least two people to reorder").toBeGreaterThanOrEqual(2);
    type Slot = Record<string, unknown>;
    const base: Slot[] = homeIds.map((person_id, i) => ({ person_id, slot: "starting", order_no: i + 1, roles: ["captain"], position_key: "batter", role: "player", pair_order: 1 }));
    const put = (slots: Slot[]) => putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], { slots } as never);
    const first = await put(base);
    const change = (patch: Slot): Slot[] => base.map((row, i) => (i === 0 ? { ...row, ...patch } : row));
    const different: Record<string, Slot[]> = {
      "another person": change({ person_id: awayIds[0] }),
      "one person fewer": base.slice(1),
      "nobody": [],
      "one person twice": [...base.slice(1), base[1]!],
      slot: change({ slot: "bench" }),
      order_no: change({ order_no: 9 }),
      position_key: change({ position_key: "bowler" }),
      "no position_key": change({ position_key: undefined }),
      roles: change({ roles: ["wicketkeeper"] }),
      role: change({ role: "coach" }),
      pair_order: change({ pair_order: 2 }),
    };
    let checked = 0;
    for (const [what, slots] of Object.entries(different)) {
      const refused = await refusalOf(() => put(slots));
      expect(refused.extra, what).toMatchObject({ reason: "has_saved_rows" });
      checked++;
    }
    expect(checked, "differences checked").toBe(11);
    expect((await getLineup(rig.auth, rig.fixtureId, rig.entrantIds[0])).slots, "the stored rows stand").toEqual(first.slots);
    expect((await put(base)).slots, "and the save itself still repeats").toEqual(first.slots);
    expect((await put([...base].reverse())).slots, "array order is not the lineup's order: order_no is").toEqual(first.slots);
  });

  it("an in-play save drops the public copies that hold a lineup and pushes the fixture once, privately, with reason lineup; a scheduled save does neither", async () => {
    // single-sport: the push depends on the fixture's status alone, never on the sport.
    const scheduled = await makeCommunityRig("cricket", { lineups: false });
    forgetDrops();
    await putLineup(scheduled.auth, scheduled.fixtureId, scheduled.entrantIds[0], startingSlots(scheduled.personIdsBySide[0]));
    expect(await droppedFor(scheduled.fixtureId)).toEqual({ document: 0, matches: 0, tags: 0 });
    // The in-play save below is the control: once its push has arrived, the scheduled one has had its chance.
    const { rig } = await startedWithNoLineup("cricket");
    forgetDrops();
    await putLineup(rig.auth, rig.fixtureId, rig.entrantIds[0], startingSlots(rig.personIdsBySide[0]));
    await vi.waitFor(() => expect(lineupPushes(rig.fixtureId)).toHaveLength(1));
    expect(lineupPushes(rig.fixtureId)[0]).toMatchObject({ event: "state_changed", private: true });
    expect(lineupPushes(scheduled.fixtureId)).toEqual([]);
    expect(await droppedFor(rig.fixtureId)).toEqual({ document: 1, matches: 1, tags: 1 });
  });

  it("EVERY registered sport: started with no lineup, both sides save in play, the rows are read back, and the cache is the fold", async () => {
    let checked = 0;
    let rowsSaved = 0;
    for (const sportModule of builtinModules) {
      const { rig } = await startedWithNoLineup(sportModule.key);
      for (const [i, entrantId] of rig.entrantIds.entries()) {
        const ids = rig.personIdsBySide[i]!;
        const saved = await putLineup(rig.auth, rig.fixtureId, entrantId, startingSlots(ids));
        expect(personIdsOf(saved.slots), `${sportModule.key} side ${i}`).toEqual([...ids].sort());
        rowsSaved += saved.slots.length;
        // Locked the moment it has rows: a change is refused, while the same save again is that same save.
        const locked = await refusalOf(() => putLineup(rig.auth, rig.fixtureId, entrantId, changedSlots(ids)));
        expect(locked.extra, `${sportModule.key} side ${i} locked`).toMatchObject({ reason: "has_saved_rows" });
        const repeated = await putLineup(rig.auth, rig.fixtureId, entrantId, startingSlots(ids));
        expect(repeated.slots, `${sportModule.key} side ${i} repeated`).toEqual(saved.slots);
      }
      const state = await getFixtureState(rig.auth, rig.fixtureId);
      const folded = await withTenant(rig.auth.orgId, (tx) => foldFixture(tx, rig.fixtureId));
      expect(state.state, `${sportModule.key}: /state is the fold of the ledger over the saved rows`).toEqual(JSON.parse(JSON.stringify(folded!.state)));
      checked++;
    }
    expect(checked, "sports swept").toBe(builtinModules.length);
    expect(rowsSaved, "rows saved across the sweep").toBeGreaterThan(builtinModules.length);
  });
});
