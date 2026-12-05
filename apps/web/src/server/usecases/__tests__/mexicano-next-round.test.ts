// W7a app PR A Task 10 (RB7-M5, M6, M7, M8, E1, E2, E3, E5, E6, O3/E15; pre-flight F10): the mexicano "Draw next round" door, server side.
//
// `POST /stages/{id}/next-round` (`drawNextMexicanoRound` = Generate with `requireNextRound`) draws round N + 1 once every court of round N is
// terminal and refuses by name otherwise (MEXICANO_ROUND_OPEN, naming the open courts); a second press for the same round is that refusal, never
// a duplicate round; `auto_progress` never ends a mexicano (only the organiser's Finish does), while an americano still auto-completes after its
// last round; every americano/mexicano Generate under 4 players, or with no court, is refused by name (STAGE_NOT_READY with its reason) and
// writes nothing; Add match names the door that exists.
//
// EXPECTED VALUES are the rulebook's (rulebook-W7-americano-mexicano-ladder.md): two courts of two pairs seat 8 distinct persons (M5); M6's own
// example ("court 2 still playing"); E1/E2's player counts are the field the test built; who sits where is read from the stored rows. The open
// courts are the stored `seq_in_round` of the fixtures the test left open, never the code under test's answer.
import { afterAll, describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { mexicanoDoor } from "@/lib/americano-door";
import { stageActions, stageCounts } from "@/lib/stage-card/summaries";
import { stageOpenCount } from "@/server/engine-db/stage-open-count";
import { POST as nextRoundRoute } from "@/app/api/v1/stages/[id]/next-round/route";
import { POST as generateRoute } from "@/app/api/v1/stages/[id]/generate/route";
import { createApiKey } from "../api-keys";
import { recordAmericanoNoShow } from "../americano-off-script";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { addFixture, completeStage, createStages, drawNextMexicanoRound, generateStageFixtures } from "../stages";
import { withCascadeLock, withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

/** The refusal a call threw (or null when it went through). */
async function refusal(p: Promise<unknown>): Promise<{ status?: number; code?: string; extra?: Record<string, unknown>; data?: Record<string, unknown>; message: string } | null> {
  try {
    await p;
    return null;
  } catch (err) {
    const e = err as { status?: number; code?: string; extra?: Record<string, unknown>; data?: Record<string, unknown>; message: string };
    return { status: e.status, code: e.code, extra: e.extra, data: e.data, message: e.message };
  }
}
/** Backends waiting on a lock `pid` holds. */
async function waitersOn(pid: number): Promise<number[]> {
  const rows = await sql<{ pid: number }[]>`select pid from pg_locks where not granted and ${pid} = any(pg_blocking_pids(pid))`;
  return [...new Set(rows.map((x) => x.pid))];
}
/** A bounded poll on state - it proves a wait, it never stands in for one. */
async function until(what: string, done: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((res) => setTimeout(res, 25));
  }
}
async function roundCount(r: TruthRig, round: number): Promise<number> {
  return (await fixturesOf(r.stageId)).filter((f) => f.round_no === round).length;
}
async function fixtureCount(stageId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${stageId}`;
  return n;
}
async function stageStatus(stageId: string): Promise<string> {
  const [s] = await sql<{ status: string }[]>`select status from stages where id = ${stageId}`;
  return s!.status;
}
/** The stage's rows as the door and the card read them. */
async function doorRows(stageId: string) {
  return sql<{ id: string; round_no: number | null; seq_in_round: number | null; status: string }[]>`
    select id, round_no, seq_in_round, status from fixtures where stage_id = ${stageId}`;
}
/** The stage card's buttons, built the way a caller builds them: `stageCounts` and `mexicanoDoor` over the stored rows. */
async function cardOf(stageId: string) {
  const rows = await doorRows(stageId);
  return stageActions({
    status: await stageStatus(stageId), ...stageCounts(rows), hasFixtures: rows.length > 0, adhoc: false, pairNext: false, canUnpair: false,
    updateDraw: false, mexicano: mexicanoDoor(rows),
  });
}
/** The organiser's Abandon (game-out): a started match, abandoned. */
async function abandon(r: TruthRig, fixtureId: string): Promise<void> {
  await scoreEvent(r.auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
  await scoreEvent(r.auth, fixtureId, { expected_seq: 1, type: "core.abandon", payload: { reason: "rain" } });
}
async function playRound(r: TruthRig, round: number): Promise<number> {
  const cs = (await fixturesOf(r.stageId)).filter((f) => f.round_no === round);
  for (const c of cs) await playGeneric(r.auth, c.id, 21, 15);
  return cs.length;
}
/** A `manage` API key for the rig's org (the organiser's door the route asks for). */
async function manageKey(r: TruthRig): Promise<string> {
  for (const feature of ["api.access", "api.write"]) {
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${r.auth.orgId}, ${feature}, true, 'W7a T10 test')
      on conflict (org_id, feature_key) do update set bool_value = true`;
  }
  await invalidateOrgEntitlements(r.auth.orgId);
  return (await createApiKey(r.auth, { name: "manager", scopes: ["manage"] })).secret;
}
async function post(route: typeof nextRoundRoute, path: string, stageId: string, secret: string): Promise<Response> {
  return route(
    new Request(`http://test.local/api/v1/stages/${stageId}/${path}`, { method: "POST", headers: { authorization: `Bearer ${secret}` } }),
    { params: Promise.resolve({ id: stageId }) },
  );
}

describe("W7a Task 10: Draw next round (RB7-M5..M7)", () => {
  it.skipIf(!HAS_DB)("RB7-M5 after every court of round 1 is terminal, next-round draws round 2", async () => {
    // differential: today no route (404) - the mexicano had no door at all.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    expect(await playRound(r, 1), "premise: round 1 holds two courts").toBe(2);
    const secret = await manageKey(r);
    const res = await post(nextRoundRoute, "next-round", r.stageId, secret);
    const body = (await res.clone().json()) as { data?: { created?: number } };
    expect(res.status, await res.clone().text()).toBe(200);
    expect(body.data?.created).toBe(2);
    const round2 = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2);
    expect(round2.map((f) => f.seq_in_round).sort(), "two courts").toEqual([1, 2]);
    const seated = round2.flatMap((f) => f.people);
    expect(seated.length).toBe(8);
    expect(new Set(seated), "eight distinct persons, every one of the field").toEqual(new Set(r.persons));
  });

  it.skipIf(!HAS_DB)("RB7-M6 next-round while court 2 is live is refused MEXICANO_ROUND_OPEN with courts [2]", async () => {
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [c1, c2] = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
    await playGeneric(r.auth, c1!.id, 21, 15);
    await scoreEvent(r.auth, c2!.id, { expected_seq: 0, type: "core.start", payload: {} });
    expect(c2!.seq_in_round, "premise: the live match is court 2").toBe(2);
    const before = await fixtureCount(r.stageId);
    const got = await refusal(drawNextMexicanoRound(r.auth, r.stageId));
    expect(got && [got.status, got.code, got.extra]).toEqual([409, "MEXICANO_ROUND_OPEN", { stage_id: r.stageId, round: 1, courts: [2] }]);
    expect(await fixtureCount(r.stageId), "nothing written").toBe(before);
    // The card agrees: disabled, naming court 2.
    expect((await cardOf(r.stageId)).primary).toEqual({ action: "draw_next", enabled: false });
    expect(mexicanoDoor(await doorRows(r.stageId)).openCourts).toEqual([2]);
  });

  it.skipIf(!HAS_DB)("RB7-M7 a second next-round for the same round is refused by name; the fixture count is unchanged", async () => {
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    await playRound(r, 1);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created, "premise: round 2 drawn").toBe(2);
    const after = await fixtureCount(r.stageId);
    const got = await refusal(drawNextMexicanoRound(r.auth, r.stageId));
    expect(got && [got.status, got.code, got.extra]).toEqual([409, "MEXICANO_ROUND_OPEN", { stage_id: r.stageId, round: 2, courts: [1, 2] }]);
    expect(await fixtureCount(r.stageId)).toBe(after);
    expect(await roundCount(r, 3), "no third round").toBe(0);
  });

  it.skipIf(!HAS_DB)("RB7-M7 two concurrent next-round presses draw one round", async () => {
    // T15 fix wave (review m7): the two presses are PROVEN to overlap - a holder takes the division lock the door takes, both presses
    // are launched and seen parked behind it at once (pg_blocking_pids), then it lets go. A serialised run cannot pass the witness.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    await playRound(r, 1);
    let both!: PromiseSettledResult<{ created: number }>[];
    await withTenant(r.auth.orgId, async (holder) => {
      await holder`select pg_advisory_xact_lock(hashtext(${"division:" + r.divisionId}))`;
      const [{ pid }] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
      const presses = [drawNextMexicanoRound(r.auth, r.stageId), drawNextMexicanoRound(r.auth, r.stageId)];
      const settled = Promise.allSettled(presses);
      await until("both presses park behind the division lock", async () => (await waitersOn(pid)).length === 2);
      expect((await waitersOn(pid)).length, "overlap witness: both presses wait on the one lock at once").toBe(2);
      expect(await roundCount(r, 2), "nothing drawn while they wait").toBe(0);
      // Release by committing the holder; the settle is awaited after it.
      void settled.then((x) => (both = x));
    });
    await until("both presses answer", async () => both !== undefined);
    const ok = both.filter((x) => x.status === "fulfilled");
    const refused = both.filter((x): x is PromiseRejectedResult => x.status === "rejected");
    expect(ok.length, JSON.stringify(refused.map((x) => String(x.reason)))).toBe(1);
    expect((ok[0] as PromiseFulfilledResult<{ created: number }>).value.created).toBe(2);
    expect(refused.length).toBe(1);
    expect((refused[0]!.reason as { code?: string }).code).toBe("MEXICANO_ROUND_OPEN");
    expect(await roundCount(r, 2), "one round 2").toBe(2);
    expect(await roundCount(r, 3)).toBe(0);
  });

  it.skipIf(!HAS_DB)("W7a T15 m2 Draw next round is refused MEXICANO_WITHDRAWAL_RUNNING while a withdrawal cascade runs in the division; Generate waits quietly", async () => {
    // The cascade writes the leaver's entrant status LAST (withdrawal.ts), after expunging her open court - which is what makes the round
    // terminal. A draw in that window read her as active and seated her in a round the cascade never planned to expunge. The cascade holds
    // its per-entrant row (`withCascadeLock`) for its whole run; the press below runs INSIDE that hold (the overlap witness: the row stands
    // when the door reads it), as the no-show and the Format change are refused (NO_SHOW_ / FORMAT_WITHDRAWAL_RUNNING).
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    await playRound(r, 1);
    const before = await fixtureCount(r.stageId);
    const during = await withCascadeLock(r.auth.orgId, r.divisionId, r.ids[0]!, async () => {
      const [{ rows }] = await sql<{ rows: number }[]>`
        select count(*)::int as rows from import_locks where division_id = ${r.divisionId} and import_id like 'withdrawal-cascade:%' and expires_at > now()`;
      expect(rows, "overlap witness: the cascade's row stands during the press").toBe(1);
      return { door: await refusal(drawNextMexicanoRound(r.auth, r.stageId)), generate: (await generateStageFixtures(r.auth, r.stageId)).created };
    });
    // differential: before the fix the door drew round 2 here (created 2).
    expect(during.door && [during.door.status, during.door.code]).toEqual([409, "MEXICANO_WITHDRAWAL_RUNNING"]);
    expect(during.door?.extra, "names the division").toEqual({ division_id: r.divisionId, stage_id: r.stageId });
    expect(during.generate, "Generate (Start, the route) waits quietly").toBe(0);
    expect(await fixtureCount(r.stageId), "nothing written").toBe(before);
    // Once the run lets go, the door draws as before.
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
  });

  it.skipIf(!HAS_DB)("RB7-M5 Generate without the option on an open round still answers created 0", async () => {
    // pin: Start and every other caller keep today's answer - the wait is quiet unless the door asked.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const before = await fixtureCount(r.stageId);
    expect((await generateStageFixtures(r.auth, r.stageId)).created).toBe(0);
    expect(await fixtureCount(r.stageId)).toBe(before);
  });

  it.skipIf(!HAS_DB)("RB7-M5 next-round on a stage that is not a mexicano is refused STAGE_NOT_MEXICANO and writes nothing", async () => {
    const am = await truthRig({ mode: "americano", rounds: 2 });
    const before = await fixtureCount(am.stageId);
    const got = await refusal(drawNextMexicanoRound(am.auth, am.stageId));
    expect(got && [got.status, got.code]).toEqual([422, "STAGE_NOT_MEXICANO"]);
    expect(await fixtureCount(am.stageId)).toBe(before);
    // A league (another kind) too.
    const [league] = await createStages(am.auth, am.divisionId, { seq: 2, kind: "league" as never, name: "League", config: {} });
    const lg = await refusal(drawNextMexicanoRound(am.auth, league!.id));
    expect(lg && [lg.status, lg.code]).toEqual([422, "STAGE_NOT_MEXICANO"]);
    expect(await fixtureCount(league!.id)).toBe(0);
  });

  it.skipIf(!HAS_DB)("RB7-M5 a badminton mexicano decided by walkovers draws its next round (another sport)", async () => {
    // R27 another sport: a round settled entirely by forfeit is terminal; the door opens on it.
    const badminton = builtinModules.find((m) => m.key === "badminton")!;
    const r = await truthRig({
      mode: "mexicano", rounds: 7, sport: badminton.key, variant: Object.keys(badminton.variants)[0]!,
      config: { entrants: { kinds: ["individual"], defaultKind: "individual" } },
    });
    const round1 = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
    expect(round1.length, "premise").toBe(2);
    for (const c of round1) {
      const [p] = await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${c.home} limit 1`;
      await recordAmericanoNoShow(r.auth, c.id, [p!.person_id]);
    }
    expect((await fixturesOf(r.stageId)).filter((f) => f.round_no === 1).map((f) => f.status)).toEqual(["forfeited", "forfeited"]);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
    expect(await roundCount(r, 2)).toBe(2);
  });
});

describe("W7a Task 10: only Finish ends a mexicano - auto_progress never does (RB7-M5; O3, E15)", () => {
  it.skipIf(!HAS_DB)("RB7-M5 with auto_progress on, a mexicano stays open after a round ends; Draw next round is offered", async () => {
    // differential: today complete - auto-advance completed the session after round 1 (observation 13).
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    await sql`update divisions set auto_progress = true where id = ${r.divisionId}`;
    await playRound(r, 1);
    expect(await stageStatus(r.stageId)).toBe("active");
    expect(await cardOf(r.stageId)).toEqual({ primary: { action: "draw_next", enabled: true }, secondary: [{ action: "complete", enabled: true }] });
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
  });

  it.skipIf(!HAS_DB)("RB7-M5 with auto_progress on, a round holding an abandoned court leaves a mexicano open (Task 9 m7)", async () => {
    // differential: today complete - with G1 the abandon is terminal, so the open count reached 0 on the last result and auto-advance completed.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    await sql`update divisions set auto_progress = true where id = ${r.divisionId}`;
    const [c1, c2] = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
    await abandon(r, c2!.id);
    await playGeneric(r.auth, c1!.id, 21, 15); // the last open court: this result asks auto-advance
    expect(await withTenant(r.auth.orgId, (tx) => stageOpenCount(tx, r.stageId, "americano")), "premise: nothing open").toBe(0);
    expect(await stageStatus(r.stageId)).toBe("active");
  });

  it.skipIf(!HAS_DB)("RB7-M5 with auto_progress on, an americano still completes after its last round", async () => {
    // pin: the exemption is the mexicano's; an americano's fixed rotation still ends itself.
    const r = await truthRig({ mode: "americano", rounds: 1 });
    await sql`update divisions set auto_progress = true where id = ${r.divisionId}`;
    expect(await playRound(r, 1)).toBe(2);
    expect(await stageStatus(r.stageId)).toBe("complete");
  });

  it.skipIf(!HAS_DB)("RB7-O3 after a game-out abandon both Draw next round and Finish are offered", async () => {
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [c1, c2] = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
    await playGeneric(r.auth, c1!.id, 21, 15);
    await abandon(r, c2!.id);
    expect(await cardOf(r.stageId)).toEqual({ primary: { action: "draw_next", enabled: true }, secondary: [{ action: "complete", enabled: true }] });
    // Both doors agree with the card: Finish's own open count is 0, and the door draws.
    expect(await withTenant(r.auth.orgId, (tx) => stageOpenCount(tx, r.stageId, "americano"))).toBe(0);
    expect((await drawNextMexicanoRound(r.auth, r.stageId)).created).toBe(2);
  });

  it.skipIf(!HAS_DB)("RB7-E15 after a cancelled court both Draw next round and Finish are offered", async () => {
    // No organiser door cancels an americano court today (OWNER 327 states the reading); the stored state is written directly.
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    const [c1, c2] = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
    await playGeneric(r.auth, c1!.id, 21, 15);
    await sql`update fixtures set status = 'cancelled' where id = ${c2!.id}`;
    expect(await cardOf(r.stageId)).toEqual({ primary: { action: "draw_next", enabled: true }, secondary: [{ action: "complete", enabled: true }] });
    expect(await withTenant(r.auth.orgId, (tx) => stageOpenCount(tx, r.stageId, "americano"))).toBe(0);
    const done = await completeStage(r.auth, r.stageId);
    expect(done.completed === true, JSON.stringify(done)).toBe(true);
  });
});

describe("W7a Task 10: too few players, no courts (RB7-E1, E2, E3, E5, E6; F10)", () => {
  const notReady = (got: Awaited<ReturnType<typeof refusal>>) => got && [got.code, (got.data ?? got.extra)?.reason, (got.data ?? got.extra)?.players];

  it.skipIf(!HAS_DB)("RB7-E1 Generate with no players is refused STAGE_NOT_READY americano_too_few_players, players 0, nothing written", async () => {
    // differential: today refused with no reason (the generic "need at least 2 active entrants", `entrants: 0`) - nothing the organiser's
    // copy could name; the brief's "today created 0" premise was false (recorded in the report).
    for (const mode of ["americano", "mexicano"] as const) {
      const r = await truthRig({ mode, players: 0, generate: false, start: false });
      const got = await refusal(generateStageFixtures(r.auth, r.stageId));
      expect(notReady(got), mode).toEqual(["STAGE_NOT_READY", "americano_too_few_players", 0]);
      expect(await fixtureCount(r.stageId)).toBe(0);
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${r.divisionId}`;
      expect(n, "no pair minted").toBe(0);
    }
  });

  it.skipIf(!HAS_DB)("RB7-E2 Generate with 3 players is refused STAGE_NOT_READY americano_too_few_players, players 3", async () => {
    const r = await truthRig({ mode: "americano", players: 3, generate: false, start: false });
    const got = await refusal(generateStageFixtures(r.auth, r.stageId));
    expect(notReady(got)).toEqual(["STAGE_NOT_READY", "americano_too_few_players", 3]);
    expect(await fixtureCount(r.stageId)).toBe(0);
    // On the wire: 422, the reason and the count ride the envelope (the organiser's copy reads them, lib/americano-error.ts).
    const secret = await manageKey(r);
    const res = await post(generateRoute, "generate", r.stageId, secret);
    const body = (await res.json()) as { error?: { code?: string; reason?: string; players?: number } };
    expect([res.status, body.error?.code, body.error?.reason, body.error?.players]).toEqual([422, "STAGE_NOT_READY", "americano_too_few_players", 3]);
  });

  it.skipIf(!HAS_DB)("RB7-E2 Start of a division with a 3-player americano is refused by name and starts nothing (F10)", async () => {
    // F10: Start's quick-start Generate is the one caller that draws a never-drawn first stage; it answers the refusal (422), never a 500,
    // and the division stays in setup with no fixture.
    const r = await truthRig({ mode: "mexicano", players: 3, generate: false, start: false });
    const got = await refusal(startDivision(r.auth, r.divisionId));
    expect(notReady(got)).toEqual(["STAGE_NOT_READY", "americano_too_few_players", 3]);
    const [d] = await sql<{ status: string }[]>`select status from divisions where id = ${r.divisionId}`;
    expect(d!.status).toBe("setup");
    expect(await fixtureCount(r.stageId)).toBe(0);
  });

  it.skipIf(!HAS_DB)("RB7-E3 Generate with courtCount 0 is refused americano_no_courts", async () => {
    // The create door refuses courtCount 0 (schema min 1); a stage stored before that, or written another way, is refused at Generate.
    const r = await truthRig({ mode: "mexicano", generate: false, start: false });
    await sql`update stages set config = config || '{"courtCount": 0}'::jsonb where id = ${r.stageId}`;
    const got = await refusal(generateStageFixtures(r.auth, r.stageId));
    expect(got && [got.code, (got.data ?? got.extra)?.reason]).toEqual(["STAGE_NOT_READY", "americano_no_courts"]);
    expect(await fixtureCount(r.stageId)).toBe(0);
    // Fix round 1 (m2): on the wire too - the reason rides the envelope (api-v1/http.ts forwards it), as E2's does.
    const res = await post(generateRoute, "generate", r.stageId, await manageKey(r));
    const body = (await res.json()) as { error?: { code?: string; reason?: string } };
    expect([res.status, body.error?.code, body.error?.reason]).toEqual([422, "STAGE_NOT_READY", "americano_no_courts"]);
    expect(await fixtureCount(r.stageId)).toBe(0);
  });

  it.skipIf(!HAS_DB)("RB7-M5 next-round on a mexicano with no round drawn is refused STAGE_NOT_READY mexicano_not_drawn; Generate then draws round 1", async () => {
    // Fix round 1 (m1): the door used to draw round 1 here while the card (`mexicanoDoor([])`) said the door was shut.
    const r = await truthRig({ mode: "mexicano", generate: false, start: false });
    const secret = await manageKey(r);
    const res = await post(nextRoundRoute, "next-round", r.stageId, secret);
    const body = (await res.json()) as { error?: { code?: string; reason?: string } };
    expect([res.status, body.error?.code, body.error?.reason]).toEqual([422, "STAGE_NOT_READY", "mexicano_not_drawn"]);
    expect(await fixtureCount(r.stageId), "nothing written").toBe(0);
    // The first round is Generate's: it still draws it.
    const gen = await post(generateRoute, "generate", r.stageId, secret);
    expect(gen.status, await gen.clone().text()).toBe(200);
    expect(await roundCount(r, 1)).toBeGreaterThan(0);
  });

  it.skipIf(!HAS_DB)("RB7-E5 every player withdrawn: next-round is refused americano_too_few_players, players 0", async () => {
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    await playRound(r, 1);
    for (const id of r.ids) await withdrawEntrantCascade(r.auth, id);
    const before = await fixtureCount(r.stageId);
    const got = await refusal(drawNextMexicanoRound(r.auth, r.stageId));
    expect(notReady(got)).toEqual(["STAGE_NOT_READY", "americano_too_few_players", 0]);
    expect(await fixtureCount(r.stageId)).toBe(before);
    // The table freezes and Finish stays offered.
    const done = await completeStage(r.auth, r.stageId);
    expect(done.completed === true, JSON.stringify(done)).toBe(true);
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-E6 three active players remain: refused, players 3; Complete still succeeds", async () => {
    const r = await truthRig({ mode: "mexicano", rounds: 7 });
    await playRound(r, 1);
    for (const id of r.ids.slice(3)) await withdrawEntrantCascade(r.auth, id);
    const got = await refusal(drawNextMexicanoRound(r.auth, r.stageId));
    expect(notReady(got)).toEqual(["STAGE_NOT_READY", "americano_too_few_players", 3]);
    expect(await roundCount(r, 2)).toBe(0);
    const done = await completeStage(r.auth, r.stageId);
    expect(done.completed === true, JSON.stringify(done)).toBe(true);
    expect(await stageStatus(r.stageId)).toBe("complete");
  }, 120_000);
});

describe("W7a Task 10: Add match names the door (RB7-M8)", () => {
  it.skipIf(!HAS_DB)("RB7-M8 Add match names the door on a mexicano and Generate on an americano", async () => {
    // differential: today no code - one English sentence for both modes ("generate another round").
    for (const [mode, door] of [["mexicano", /Draw next round/], ["americano", /generate/]] as const) {
      const r = await truthRig({ mode, rounds: 3 });
      const before = await fixtureCount(r.stageId);
      const got = await refusal(addFixture(r.auth, r.stageId, { home_entrant_id: r.ids[0]!, away_entrant_id: r.ids[1]! }));
      expect(got && [got.status, got.code, got.extra], mode).toEqual([422, "AMERICANO_ADHOC_REFUSED", { mode }]);
      expect(got!.message, mode).toMatch(door);
      expect(await fixtureCount(r.stageId)).toBe(before);
    }
  });
});
