// W7a app PR B, fix round 4 (item 7): a scoring screen left open while its court is drawn again still shows the old players, and what it sends is recorded
// for the new ones. Every sender now says which two entrants it shows, and the scoring door refuses a match that no longer has them.
// Driven through the scoring route with a scorer's own device link, as the phone sends it; the ledger is read back from the database.
// Expected values: the ruling of 2026-12-07 (item 7), never the code under test.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { GET as readState } from "@/app/api/v1/fixtures/[id]/state/route";
import { GET as readEvents, POST } from "@/app/api/v1/fixtures/[id]/events/route";
import { FixtureState } from "@/server/api-v1/schemas";
import { markAmericanoLeave } from "../americano-roster";
import { ensureDeviceLink } from "../device-links";
import { scoreEvent } from "../scoring";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playRoundGeneric, truthRig, type TruthFx, type TruthRig, type TruthRigOpts } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const CODE = "FIXTURE_PLAYERS_CHANGED";
const BADMINTON: TruthRigOpts = { sport: "badminton", variant: Object.keys(builtinModules.find((m) => m.key === "badminton")!.variants)[0]! };
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

type Sides = { home: string; away: string };
const sidesOf = (f: Pick<TruthFx, "home" | "away">): Sides => ({ home: f.home, away: f.away });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const as = (secret: string) => ({ authorization: `Bearer ${secret}`, "content-type": "application/json" });
async function answerOf(res: Response) {
  const body = (await res.json()) as { data?: Record<string, unknown>; error?: { code?: string } };
  return { status: res.status, code: body.error?.code, data: body.data };
}
const tap = async (secret: string, fixtureId: string, body: Record<string, unknown>) =>
  answerOf(await POST(new Request(`https://test.local/api/v1/fixtures/${fixtureId}/events`, { method: "POST", headers: as(secret), body: JSON.stringify(body) }), ctx(fixtureId)));
const ledger = async (fixtureId: string) => (await sql<{ type: string }[]>`select type from score_events where fixture_id = ${fixtureId} order by seq`).map((e) => e.type);
const find = async (r: TruthRig, f: TruthFx) => (await fixturesOf(r.stageId)).find((x) => x.round_no === f.round_no && x.seq_in_round === f.seq_in_round)!;
const leaverOn = (r: TruthRig, f: TruthFx) => r.ids[r.persons.indexOf(f.people[0]!)]!;

/** A started session of nine on two courts, and a scorer's phone open on a court that has not begun: round 2, court 1. */
async function openPad(opts: TruthRigOpts = {}) {
  const r = await truthRig({ players: 9, rounds: 9, ...opts });
  if (opts.mode === "mexicano") {
    await playRoundGeneric(r, 1);
    await generateStageFixtures(r.auth, r.stageId);
  }
  const shown = (await fixturesOf(r.stageId)).find((f) => f.round_no === 2 && f.seq_in_round === 1)!;
  return { r, shown, secret: (await ensureDeviceLink(r.auth, shown.id, null)).secret };
}

/** What each sport's screen sends after Start, by the sides it shows: with and without an entrant in the event itself. */
const SENT = {
  generic: [{ type: "generic.result", payload: () => ({ p1Score: 21, p2Score: 15 }) }],
  badminton: [
    { type: "badminton.rally", payload: (s: Sides) => ({ wonBy: s.home }) },
    { type: "badminton.game.summary", payload: () => ({ home: 21, away: 15 }) },
  ],
} as const;

describe("a screen that shows players who no longer play the match", () => {
  it.skipIf(!HAS_DB)("records no start and no score for the new players; the same screen with the new names goes on", async () => {
    // differential: the start is taken under the old names, and a generic result goes to whoever has the court now.
    let checked = 0;
    for (const sport of ["generic", "badminton"] as const) {
      for (const sent of SENT[sport]) {
        const at = `${sport}, ${sent.type}`;
        const { r, shown, secret } = await openPad(sport === "badminton" ? BADMINTON : {});
        await withdrawEntrantCascade(r.auth, leaverOn(r, shown));
        const now = await find(r, shown);
        expect([now.id === shown.id, sidesOf(now)], `${at}: premise - the same match, other pairs`).toEqual([true, expect.not.objectContaining(sidesOf(shown))]);
        const start = await tap(secret, shown.id, { expected_seq: 0, type: "core.start", payload: {}, sides: sidesOf(shown) });
        expect([start.status, start.code, await ledger(shown.id)], `${at}: Start`).toEqual([409, CODE, []]);
        expect((await tap(secret, shown.id, { expected_seq: 0, type: "core.start", payload: {}, sides: sidesOf(now) })).status, at).toBe(201);
        const score = await tap(secret, shown.id, { expected_seq: 1, type: sent.type, payload: sent.payload(sidesOf(shown)), sides: sidesOf(shown) });
        expect([score.status, score.code, await ledger(shown.id)], `${at}: the score`).toEqual([409, CODE, ["core.start"]]);
        const again = await tap(secret, shown.id, { expected_seq: 1, type: sent.type, payload: sent.payload(sidesOf(now)), sides: sidesOf(now) });
        expect([again.status, await ledger(shown.id)], `${at}: retaken`).toEqual([201, ["core.start", sent.type]]);
        checked++;
      }
    }
    expect(checked).toBe(3);
  }, 120_000);

  it.skipIf(!HAS_DB)("one pair changed is enough, and so are the two pairs the other way round", async () => {
    const { r, shown, secret } = await openPad();
    const other = (await fixturesOf(r.stageId)).find((f) => f.home !== shown.home && f.away !== shown.away)!;
    const answers = [];
    for (const sides of [{ home: shown.home, away: other.away }, { home: other.home, away: shown.away }, { home: shown.away, away: shown.home }]) {
      answers.push((await tap(secret, shown.id, { expected_seq: 0, type: "core.start", payload: {}, sides })).code);
    }
    expect([answers, await ledger(shown.id)]).toEqual([[CODE, CODE, CODE], []]);
  }, 60_000);

  it.skipIf(!HAS_DB)("is said before a stale seq, so the phone never sends the tap again for the new players", async () => {
    const { r, shown, secret } = await openPad();
    await withdrawEntrantCascade(r.auth, leaverOn(r, shown));
    expect((await tap(secret, shown.id, { expected_seq: 7, type: "core.start", payload: {}, sides: sidesOf(shown) })).code).toBe(CODE);
  }, 60_000);

  it.skipIf(!HAS_DB)("a Start that waits for the redraw is judged by the players the redraw put there", async () => {
    const { r, shown, secret } = await openPad();
    let starting: ReturnType<typeof tap> | undefined;
    await withTenant(r.auth.orgId, async (tx) => {
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      await markAmericanoLeave(tx, null, r.divisionId, leaverOn(r, shown));
      starting = tap(secret, shown.id, { expected_seq: 0, type: "core.start", payload: {}, sides: sidesOf(shown) });
      starting.catch(() => undefined);
      await vi.waitFor(async () => {
        const [w] = await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`;
        expect(w!.n, "premise: the Start is waiting").toBeGreaterThan(0);
      }, { timeout: 15_000, interval: 50 });
    });
    expect([(await starting!).code, await ledger(shown.id)]).toEqual([CODE, []]);
  }, 60_000);

  it.skipIf(!HAS_DB)("a retry of a tap that already landed still gets its first answer", async () => {
    const { shown, secret } = await openPad();
    const body = { expected_seq: 0, type: "core.start", payload: {}, sides: sidesOf(shown), idempotency_key: randomUUID() };
    const first = await tap(secret, shown.id, body);
    await sql`update fixtures set home_entrant_id = away_entrant_id, away_entrant_id = home_entrant_id where id = ${shown.id}`;
    const second = await tap(secret, shown.id, body);
    expect([first.status, second.status, second.data?.event_id, await ledger(shown.id)]).toEqual([201, 201, first.data?.event_id, ["core.start"]]);
  }, 60_000);

  it.skipIf(!HAS_DB)("a sender that says nothing about the players is answered as before", async () => {
    const { r, shown, secret } = await openPad();
    await withdrawEntrantCascade(r.auth, leaverOn(r, shown));
    expect((await tap(secret, shown.id, { expected_seq: 0, type: "core.start", payload: {} })).status, "a device link").toBe(201);
    expect((await scoreEvent(r.auth, shown.id, { expected_seq: 1, type: "generic.result", payload: { p1Score: 21, p2Score: 15 } })).seq, "an API caller").toBe(2);
  }, 60_000);

  it.skipIf(!HAS_DB)("the re-read names the two entrants, so an open screen can see they moved", async () => {
    const { r, shown, secret } = await openPad();
    const read = async () => {
      const a = await answerOf(await readState(new Request(`https://test.local/api/v1/fixtures/${shown.id}/state`, { headers: as(secret) }), ctx(shown.id)));
      const s = FixtureState.parse(a.data);
      return { home: s.home_entrant_id, away: s.away_entrant_id };
    };
    expect(await read()).toEqual(sidesOf(shown));
    await withdrawEntrantCascade(r.auth, leaverOn(r, shown));
    expect(await read()).toEqual(sidesOf(await find(r, shown)));
  }, 60_000);
});

describe("a mexicano, whose redraw makes a new match", () => {
  it.skipIf(!HAS_DB)("the phone on the old one is told the players changed, at a tap and at a re-read; a link to another match stays refused", async () => {
    // differential: "for a different fixture" (403), which the phone can only show as a link that may not write.
    const { r, shown, secret } = await openPad({ mode: "mexicano" });
    const other = (await fixturesOf(r.stageId)).find((f) => f.round_no === 2 && f.seq_in_round === 2)!;
    const body = { expected_seq: 0, type: "core.start", payload: {}, sides: sidesOf(shown) };
    expect((await tap(secret, other.id, body)).status, "another match's door").toBe(403);
    await withdrawEntrantCascade(r.auth, leaverOn(r, shown));
    const now = await find(r, shown);
    expect(now.id, "premise: a new match").not.toBe(shown.id);
    const events = async (id: string) => answerOf(await readEvents(new Request(`https://test.local/api/v1/fixtures/${id}/events?since_seq=0`, { headers: as(secret) }), ctx(id)));
    for (const a of [await tap(secret, shown.id, body), await events(shown.id)]) expect([a.status, a.code]).toEqual([409, CODE]);
    expect((await tap(secret, other.id, body)).status, "the other court's old match, which this link was never on").toBe(403);
    expect([(await tap(secret, (await fixturesOf(r.stageId)).find((f) => f.round_no === 2 && f.seq_in_round === 2)!.id, body)).status, (await tap(secret, randomUUID(), body)).status]).toEqual([403, 403]);
    expect([(await tap(secret, now.id, { ...body, sides: sidesOf(now) })).status, await ledger(now.id)], "the new match").toEqual([201, ["core.start"]]);
  }, 60_000);

  it.skipIf(!HAS_DB)("a link that is revoked, run out or unknown is answered as before", async () => {
    const { r, shown, secret } = await openPad({ mode: "mexicano" });
    const body = { expected_seq: 0, type: "core.start", payload: {}, sides: sidesOf(shown) };
    await withdrawEntrantCascade(r.auth, leaverOn(r, shown));
    const answers = [(await tap("dl_" + "x".repeat(40), shown.id, body)).code];
    const now = await find(r, shown);
    await sql`update device_links set expires_at = now() - interval '1 minute' where fixture_id = ${now.id}`;
    answers.push((await tap(secret, shown.id, body)).code);
    await sql`update device_links set expires_at = null, revoked_at = now() where fixture_id = ${now.id}`;
    answers.push((await tap(secret, shown.id, body)).code);
    expect(answers).toEqual(["LINK_INVALID", "LINK_EXPIRED", "LINK_REVOKED"]);
  }, 60_000);
});

describe("other formats", () => {
  /** A knockout of four: both semi-finals, and the final they feed. */
  async function knockout() {
    const r = await truthRig({ players: 4, generate: false, start: false });
    await sql`delete from stages where id = ${r.stageId}`;
    const [stage] = await createStages(r.auth, r.divisionId, { seq: 1, kind: "knockout" as never, name: "Cup", config: {} });
    await generateStageFixtures(r.auth, stage!.id);
    await startDivision(r.auth, r.divisionId);
    const rows = async () => sql<(TruthFx & { is_final: boolean })[]>`
      select id, round_no, seq_in_round, status, home_entrant_id as home, away_entrant_id as away, is_final, '{}'::uuid[] as people
        from fixtures where stage_id = ${stage!.id} order by round_no, seq_in_round`;
    const all = await rows();
    expect(all.map((f) => f.is_final), "premise: two semi-finals and a final").toEqual([false, false, true]);
    return { r, semis: all.slice(0, 2), final: async () => (await rows())[2]! };
  }
  const result = (home: number, away: number) => ({ type: "generic.result", payload: { p1Score: home, p2Score: away } });

  it.skipIf(!HAS_DB)("a final whose finalist was corrected refuses the screen with the old one, and takes the new", async () => {
    const { r, semis, final } = await knockout();
    const shownEarly = await final();
    expect([shownEarly.home, shownEarly.away], "premise: opened before either side was known").toEqual([null, null]);
    for (const f of semis) {
      await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {}, sides: sidesOf(f) });
      await scoreEvent(r.auth, f.id, { expected_seq: 1, ...result(21, 15), sides: sidesOf(f) });
    }
    const shown = await final();
    // Undo and play the first semi-final again, the other way: its sides never moved, so the same screen corrects it.
    await scoreEvent(r.auth, semis[0]!.id, { expected_seq: 2, type: "core.void", payload: { event_id: (await sql<{ id: string }[]>`select id from score_events where fixture_id = ${semis[0]!.id} and seq = 2`)[0]!.id }, sides: sidesOf(semis[0]!) });
    await scoreEvent(r.auth, semis[0]!.id, { expected_seq: 3, ...result(15, 21), sides: sidesOf(semis[0]!) });
    const now = await final();
    expect(sidesOf(now), "premise: another finalist").not.toEqual(sidesOf(shown));
    await expect(scoreEvent(r.auth, now.id, { expected_seq: 0, type: "core.start", payload: {}, sides: sidesOf(shown) })).rejects.toMatchObject({ status: 409, code: CODE });
    expect(await ledger(now.id)).toEqual([]);
    expect((await scoreEvent(r.auth, now.id, { expected_seq: 0, type: "core.start", payload: {}, sides: sidesOf(now) })).seq).toBe(1);
  }, 60_000);

  it.skipIf(!HAS_DB)("a final whose finalist was taken out again says the same to the screen that still shows them (M-5)", async () => {
    // differential: "unassigned entrant" (WRONG_PHASE), which the pad drops with a line that is gone at its next tap.
    const { r, semis, final } = await knockout();
    for (const f of semis) {
      await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {} });
      await scoreEvent(r.auth, f.id, { expected_seq: 1, ...result(21, 15) });
    }
    const shown = await final();
    const secret = (await ensureDeviceLink(r.auth, shown.id, null)).secret;
    await scoreEvent(r.auth, semis[0]!.id, { expected_seq: 2, type: "core.void", payload: { event_id: (await sql<{ id: string }[]>`select id from score_events where fixture_id = ${semis[0]!.id} and seq = 2`)[0]!.id } });
    const now = await final();
    expect([now.id === shown.id, now.home, now.away], "premise: the same final, one seat empty").toEqual([true, null, shown.away]);
    for (const event of [{ type: "core.start", payload: {} }, result(21, 15)]) {
      const told = await tap(secret, shown.id, { expected_seq: 0, ...event, sides: sidesOf(shown) });
      const silent = await tap(secret, shown.id, { expected_seq: 0, ...event });
      expect([told.status, told.code, silent.status, silent.code], event.type).toEqual([409, CODE, 422, "WRONG_PHASE"]);
    }
    expect(await ledger(shown.id)).toEqual([]);
  }, 60_000);

  it.skipIf(!HAS_DB)("a finished match whose sides stand is corrected in one step and undone as before", async () => {
    const { r, semis } = await knockout();
    const f = semis[0]!;
    const sides = sidesOf(f);
    await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {}, sides });
    const first = await scoreEvent(r.auth, f.id, { expected_seq: 1, ...result(21, 15), sides });
    expect(first.outcome, "premise: finished").not.toBeNull();
    const corrected = await scoreEvent(r.auth, f.id, { expected_seq: 2, ...result(21, 10), sides, replaces_event_id: first.event_id });
    expect([corrected.seq, corrected.outcome === null]).toEqual([4, false]);
    const undone = await scoreEvent(r.auth, f.id, { expected_seq: 4, type: "core.void", payload: { event_id: corrected.event_id }, sides });
    expect([undone.seq, undone.outcome]).toEqual([5, null]);
  }, 60_000);
});
