// W7b PR 2 T2: what the players of a ladder do themselves (rulebook-W7-americano-mexicano-ladder.md §10, RB7-D7 to D13, D17).
//
// Through the real routes over Postgres, signed in as each player; only the session is stubbed. A player is named by their seed, which is the rung
// they start on. Every expected order is written by hand from the rulebook. Happy paths, and the refusals the plan names.
//
// Generic for the ladder's own steps (who may do what, and when, reads no sport); badminton where the sport matters, the score that is typed, and
// cricket for the one event that may stand before a report, the toss.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ current: null as { user: { id: string }; impersonated: boolean } | null, organiser: null as unknown }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getCurrentSession: async () => session.current,
  requireUser: async () => session.current!.user,
}));
vi.mock("@/server/api-v1/auth", async (orig) => ({
  ...(await orig<typeof import("@/server/api-v1/auth")>()),
  requireResourceAuth: async () => session.organiser,
}));

import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { LadderQueue, MyLadders } from "@/server/api-v1/schemas";
import { GET as listRoute } from "@/app/api/v1/me/ladder/route";
import { POST as challengeRoute } from "@/app/api/v1/me/ladder/challenges/route";
import { POST as acceptRoute } from "@/app/api/v1/me/ladder/challenges/[fixtureId]/accept/route";
import { POST as reportRoute } from "@/app/api/v1/me/ladder/challenges/[fixtureId]/report/route";
import { POST as confirmRoute } from "@/app/api/v1/me/ladder/challenges/[fixtureId]/confirm/route";
import { POST as disputeRoute } from "@/app/api/v1/me/ladder/challenges/[fixtureId]/dispute/route";
import { GET as queueRoute } from "@/app/api/v1/stages/[id]/ladder/queue/route";
import { POST as organiserAcceptRoute } from "@/app/api/v1/stages/[id]/ladder/challenges/[fixtureId]/accept/route";
import { POST as organiserConfirmRoute } from "@/app/api/v1/stages/[id]/ladder/challenges/[fixtureId]/confirm/route";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { writeFixtureRulesOverride } from "../fixture-rules";
import { organiserLadder } from "../ladder";
import { confirmUnansweredResult, ladderSeatsOf } from "../ladder-selfserve";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { createStages, issueChallenge } from "../stages";
import { GENERIC_CONFIG, makeUser, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
/** Ahead of UTC by 12 or 13 hours, so a deadline worked out on any other clock is another day or another hour. */
const TZ = "Pacific/Auckland";

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});
beforeEach(() => {
  session.current = null;
});

afterEach(() => __setRateLimitCounterForTests(null));

type Kind = "individual" | "pair" | "team";
interface Rig {
  auth: AuthCtx;
  stageId: string;
  /** Entrant ids by seed: `ids[0]` is player 1. */
  ids: string[];
  /** The accounts of each entrant's people, in the same order. */
  users: string[][];
}

const VARIANT = { generic: "score", badminton: "bwf", cricket: "t20" } as const;

/** A running ladder of four in a club in Auckland. Every person has an account; in a team the second is the captain. */
async function ladder({ sport = "generic" as keyof typeof VARIANT, kind = "individual" as Kind, start = true } = {}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  await sql`update organizations set timezone = ${TZ} where id = ${auth.orgId}`;
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Self-serve " + randomUUID().slice(0, 6), visibility: "public", branding: {} });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open",
    sport_key: sport,
    variant_key: VARIANT[sport],
    config: sport === "generic" ? GENERIC_CONFIG : {},
  });
  const users: string[][] = [];
  const entries: Parameters<typeof createEntrants>[2] = [];
  for (let seed = 1; seed <= 4; seed++) {
    const people = await Promise.all(
      Array.from({ length: kind === "individual" ? 1 : 2 }, async (_, i) => {
        const user = (await makeUser(`ladder${seed}${i}`)).id;
        const [person] = await sql<{ id: string }[]>`
          insert into persons (org_id, full_name, user_id) values (${auth.orgId}, ${`Player ${seed}${"ab"[i]}`}, ${user}) returning id`;
        return { user, person_id: person!.id };
      }),
    );
    users.push(people.map((p) => p.user));
    entries.push({
      kind,
      display_name: `P${seed}`,
      seed,
      members: people.map(({ person_id }, i) => ({ person_id, is_captain: kind === "team" && i === 1 })),
    } as (typeof entries)[number]);
  }
  const rows = await createEntrants(auth, division.id, entries);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "ladder" as never, name: "Club ladder", config: {} });
  if (start) await startDivision(auth, division.id);
  return { auth, stageId: stage!.id, ids: rows.map((r) => r.id), users };
}

const id = (r: Rig, seed: number) => r.ids[seed - 1]!;
const account = (r: Rig, seed: number, member = 0) => r.users[seed - 1]![member]!;

interface Answer {
  status: number;
  data: Record<string, unknown>;
  code: string | undefined;
  details: unknown;
}
async function answered(res: Promise<Response>): Promise<Answer> {
  const r = await res;
  const body = (await r.json()) as { ok: boolean; data?: Record<string, unknown>; error?: { code?: string } };
  return { status: r.status, data: body.data ?? {}, code: body.error?.code, details: body.error };
}
const post = (body?: unknown) => new Request("http://test.local/", { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/** The routes as one signed-in person reaches them. */
function as(userId: string, impersonated = false) {
  const sign = () => {
    session.current = { user: { id: userId }, impersonated };
  };
  type Step = (req: Request, ctx: { params: Promise<{ fixtureId: string }> }) => Promise<Response>;
  const step = (route: Step) => (fixtureId: string, body?: unknown) => {
    sign();
    return answered(route(post(body), { params: Promise.resolve({ fixtureId }) }));
  };
  return {
    list: async () => {
      sign();
      const { status, data } = await answered(listRoute());
      expect(status).toBe(200);
      const seen = MyLadders.parse(data);
      expect(seen, "the API's own shape").toEqual(data);
      return seen;
    },
    challenge: (r: Rig, challenger: number, opponent: number) => {
      sign();
      return answered(challengeRoute(post({ stage_id: r.stageId, challenger_id: id(r, challenger), opponent_id: id(r, opponent) })));
    },
    accept: step(acceptRoute),
    report: step(reportRoute),
    /** `seen`: the score on their screen. */
    confirm: (fixtureId: string, seen: unknown = WON_BY_CHALLENGER) => step(confirmRoute)(fixtureId, seen),
    dispute: step(disputeRoute),
  };
}

const queueOf = async (r: Rig) => {
  session.organiser = r.auth;
  const { data } = await answered(queueRoute(new Request("http://test.local/"), { params: Promise.resolve({ id: r.stageId }) }));
  const queue = LadderQueue.parse(data);
  expect(queue, "the API's own shape").toEqual(data);
  return queue.items;
};
const asOrganiser = (route: typeof organiserConfirmRoute, r: Rig, stageId: string, fixtureId: string, body?: unknown) => {
  session.organiser = r.auth;
  return answered(route(post(body), { params: Promise.resolve({ id: stageId, fixtureId }) }));
};
const organiserConfirms = (r: Rig, fixtureId: string, seen: unknown = WON_BY_CHALLENGER) => asOrganiser(organiserConfirmRoute, r, r.stageId, fixtureId, seen);
const organiserAccepts = (r: Rig, fixtureId: string, stageId = r.stageId) => asOrganiser(organiserAcceptRoute, r, stageId, fixtureId);

const order = async (r: Rig) => (await organiserLadder(r.auth, r.stageId)).rungs.map((e) => String(r.ids.indexOf(e.entrant_id) + 1)).join("");
const ledger = (fixtureId: string) => sql<{ type: string; recorded_by: string | null }[]>`select type, recorded_by from score_events where fixture_id = ${fixtureId} order by seq`;

/** The date and the time of day in Auckland, by the platform's own calendar. */
const inAuckland = (at: Date | string) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, dateStyle: "short", timeStyle: "medium", hourCycle: "h23" }).format(new Date(at)).split(", ");
  return { day: parts[0]!, time: parts[1]! };
};
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

/** Player 4 challenges player 2, who accepts; `member` acts for each side. */
async function accepted(r: Rig, member = 0): Promise<string> {
  const { data } = await as(account(r, 4, member)).challenge(r, 4, 2);
  const fixtureId = data.fixture_id as string;
  expect((await as(account(r, 2, member)).accept(fixtureId)).status).toBe(200);
  return fixtureId;
}
/** This entrant's people are on the roster, and nobody's account is linked to them. */
const unlink = (r: Rig, seed: number) => sql`update persons set user_id = null where user_id = any(${r.users[seed - 1]!}::uuid[])`;
const WON_BY_CHALLENGER = { score: { kind: "totals", home: 21, away: 11 } };
const WON_BY_DEFENDER = { score: { kind: "totals", home: 11, away: 21 } };

describe("W7b PR 2: a ladder its players run", () => {
  it.skipIf(!HAS_DB)("RB7-D7 to D10: 4 challenges 2, 2 accepts, 4 reports, 2 confirms, and 4 stands on rung 2", async () => {
    const r = await ladder();
    const [four, two] = [as(account(r, 4)), as(account(r, 2))];

    const before = (await four.list()).ladders[0]!;
    expect(before).toMatchObject({ state: "running", venue_tz: TZ, mine: [{ entrant_id: id(r, 4), rung: 4, last: null }], challenges: [] });
    expect(before.rungs.map((e) => [e.name, e.mine])).toEqual([["P1", false], ["P2", false], ["P3", false], ["P4", true]]);
    expect(before.mine[0]!.reach, "three places up, nearest first").toEqual([3, 2, 1].map((seed) => ({ entrant_id: id(r, seed), blocked: null })));

    const sent = await four.challenge(r, 4, 2);
    expect(sent.status).toBe(201);
    const fixtureId = sent.data.fixture_id as string;
    const today = inAuckland(new Date()).day;
    const reply = inAuckland(sent.data.reply_due_at as string);
    expect(reply.time, "to the end of the day in the club's zone").toBe("23:59:59");
    expect(daysBetween(today, reply.day), "3 days to reply").toBe(3);

    const waits = await two.list();
    expect(waits.waiting, "it waits on player 2").toBe(1);
    expect(waits.ladders[0]!.challenges).toMatchObject([
      { fixture_id: fixtureId, sent: false, status: "open", challenger: { name: "P4", rung: 4 }, can: { accept: true, report: false, answer: false }, report: null },
    ]);
    const after = (await four.list()).ladders[0]!;
    expect(after.rungs[1]).toMatchObject({ name: "P2", challenged_by: ["P4"] });
    expect(after.mine[0]!.reach[0]!.blocked, "one challenge at a time").toMatchObject({ code: "LADDER_CHALLENGE_SENT_LIMIT" });

    const yes = await two.accept(fixtureId);
    expect(yes).toMatchObject({ status: 200, data: { status: "accepted" } });
    const play = inAuckland(yes.data.play_due_at as string);
    expect(play.time).toBe("23:59:59");
    expect(daysBetween(today, play.day), "14 days to play").toBe(14);

    const reported = await four.report(fixtureId, WON_BY_CHALLENGER);
    expect(reported).toMatchObject({ status: 200, data: { status: "reported", winner_entrant_id: id(r, 4) } });
    expect(await ledger(fixtureId), "a report scores nothing").toEqual([]);
    expect(await order(r)).toBe("1234");

    const [toAnswer] = (await two.list()).ladders[0]!.challenges;
    expect(toAnswer).toMatchObject({ can: { accept: false, report: false, answer: true }, report: { by_entrant_id: id(r, 4), score: WON_BY_CHALLENGER.score, disputed_at: null } });
    expect(Date.parse(toAnswer!.report!.counts_at!) - Date.parse(toAnswer!.report!.at), "48 hours to answer").toBe(48 * 3_600_000);

    expect(await two.confirm(fixtureId)).toMatchObject({ status: 200, data: { status: "played" } });
    expect(await order(r), "RB7-D1: the winner takes rung 2, and 2 and 3 move down one").toBe("1423");
    const written = await ledger(fixtureId);
    expect(written.length).toBeGreaterThan(0);
    expect(new Set(written.map((e) => e.recorded_by)), "the ledger names who confirmed it").toEqual(new Set([account(r, 2)]));
    expect((await four.list()).ladders[0]!).toMatchObject({ challenges: [], mine: [{ rung: 2, last: { result: "won", opponent: { name: "P2" }, moved: 2 } }] });
  });

  it.skipIf(!HAS_DB)("RB7-D11: a dispute goes to the organiser's queue, and the organiser confirms the result as reported", async () => {
    const r = await ladder();
    const fixtureId = await accepted(r);
    expect(await queueOf(r)).toEqual([]);
    await as(account(r, 4)).report(fixtureId, WON_BY_CHALLENGER);
    expect(await as(account(r, 2)).dispute(fixtureId, { ...WON_BY_CHALLENGER, note: "It was 21-19 to me" })).toMatchObject({ status: 200, data: { status: "disputed" } });

    expect(await queueOf(r)).toMatchObject([
      { fixture_id: fixtureId, reason: "disputed", challenger: { name: "P4" }, opponent: { name: "P2" }, report: { dispute_note: "It was 21-19 to me", counts_at: null, score: WON_BY_CHALLENGER.score } },
    ]);
    expect(await as(account(r, 2)).confirm(fixtureId), "it is the organiser's now").toMatchObject({ status: 409, code: "LADDER_REPORT_DISPUTED" });

    expect(await organiserConfirms(r, fixtureId)).toMatchObject({ status: 200, data: { status: "played" } });
    expect(await order(r)).toBe("1423");
    expect(await queueOf(r)).toEqual([]);
  });

  it.skipIf(!HAS_DB)("RB7-D17: an accepted match nobody played in time goes to the queue", async () => {
    const r = await ladder();
    const fixtureId = await accepted(r);
    await sql`update ladder_challenges set play_due_at = now() - interval '1 minute' where fixture_id = ${fixtureId}`;
    expect(await queueOf(r)).toMatchObject([{ fixture_id: fixtureId, reason: "overdue", report: null }]);
  });

  it.skipIf(!HAS_DB)("the reporter changes the score while it waits: the 48 hours start again, and nobody confirms the score it replaced", async () => {
    const r = await ladder();
    const fixtureId = await accepted(r);
    const [four, two] = [as(account(r, 4)), as(account(r, 2))];
    await four.report(fixtureId, WON_BY_CHALLENGER);
    await sql`update ladder_challenges set reported_at = now() - interval '49 hours' where fixture_id = ${fixtureId}`;
    expect((await four.list()).ladders[0]!.challenges[0]!.can).toEqual({ accept: false, report: false, answer: false, change: true });
    expect((await two.list()).ladders[0]!.challenges[0]!.can).toEqual({ accept: false, report: false, answer: true, change: false });

    const correction = { ...WON_BY_DEFENDER, replaces: WON_BY_CHALLENGER.score };
    expect(await two.report(fixtureId, correction), "only the side that reported it").toMatchObject({ status: 409, code: "LADDER_ALREADY_REPORTED" });
    expect(await four.report(fixtureId, WON_BY_DEFENDER), "a first report replaces nothing").toMatchObject({ status: 409, code: "LADDER_ALREADY_REPORTED" });
    expect(await four.report(fixtureId, correction)).toMatchObject({ status: 200, data: { status: "reported", winner_entrant_id: id(r, 2) } });
    const { report } = (await two.list()).ladders[0]!.challenges[0]!;
    expect(report).toMatchObject({ by_entrant_id: id(r, 4), score: WON_BY_DEFENDER.score, winner_entrant_id: id(r, 2) });
    expect(Math.round((Date.parse(report!.counts_at!) - Date.now()) / 3_600_000), "48 hours from the change").toBe(48);
    await expect(confirmUnansweredResult(fixtureId)).rejects.toMatchObject({ code: "LADDER_REPORT_TOO_NEW" });

    expect(await two.confirm(fixtureId, WON_BY_CHALLENGER), "a screen from before the change").toMatchObject({ status: 409, code: "LADDER_REPORT_CHANGED" });
    expect(await organiserConfirms(r, fixtureId, WON_BY_CHALLENGER)).toMatchObject({ status: 409, code: "LADDER_REPORT_CHANGED" });
    expect(await two.dispute(fixtureId, WON_BY_CHALLENGER), "nor is the new score called wrong from there").toMatchObject({ status: 409, code: "LADDER_REPORT_CHANGED" });
    expect((await two.list()).ladders[0]!.challenges[0]!.report).toMatchObject({ disputed_at: null });
    expect(await ledger(fixtureId)).toEqual([]);
    expect((await two.confirm(fixtureId, WON_BY_DEFENDER)).status).toBe(200);
    expect(await order(r), "the player challenged won, so nobody moves").toBe("1234");
  });

  it.skipIf(!HAS_DB)("a reported score may be changed three times: the fourth is refused, writes nothing, mails nobody and leaves the 48 hours alone", async () => {
    const r = await ladder();
    const fixtureId = await accepted(r);
    const [four, two] = [as(account(r, 4)), as(account(r, 2))];
    const wins = (home: number) => ({ kind: "totals", home, away: 11 });
    const change = (from: number, to: number) => four.report(fixtureId, { score: wins(to), replaces: wins(from) });
    const shown = async (who: typeof four) => (await who.list()).ladders[0]!.challenges[0]!;
    const stored = async () => ({
      challenge: await sql`select * from ladder_challenges where fixture_id = ${fixtureId}`,
      mails: await sql`select id, kind, status from email_outbox where ref_type = 'ladder_challenge' and ref_id = ${fixtureId} order by id`,
      ledger: await ledger(fixtureId),
    });

    expect((await four.report(fixtureId, { score: wins(21) })).status, "the first report is no change").toBe(200);
    expect((await change(21, 21)).status, "nor is the same score again").toBe(200);
    expect((await four.report(fixtureId, { score: { kind: "winner", winner: "home" }, replaces: wins(21) })).status, "nor one that is refused").toBe(422);
    let changed = 0;
    for (const [from, to] of [[21, 22], [22, 23], [23, 24]] as const) {
      expect(await shown(four), `before change ${changed + 1}`).toMatchObject({ can: { change: true }, change_limit_reached: false });
      expect((await change(from, to)).status).toBe(200);
      changed++;
    }
    expect(changed).toBe(3);

    expect(await shown(four)).toMatchObject({ can: { change: false }, change_limit_reached: true, report: { score: wins(24) } });
    expect(await shown(two), "it is said to the side that reported").toMatchObject({ can: { answer: true, change: false }, change_limit_reached: false });
    const before = await stored();
    expect(before.mails.filter((m) => m.kind === "ladder_result_reported").length, "premise: every report was mailed").toBe(4);
    expect(await change(24, 25)).toMatchObject({ status: 409, code: "LADDER_REPORT_CHANGE_LIMIT" });
    expect(await stored()).toEqual(before);
    expect((await two.confirm(fixtureId, { score: wins(24) })).status, "the third change still counts").toBe(200);
    expect(await order(r)).toBe("1423");
  });

  it.skipIf(!HAS_DB)("two last changes at once are one, and a report made again on the same challenge has none left", async () => {
    const r = await ladder();
    const fixtureId = await accepted(r);
    const four = as(account(r, 4));
    const [a, b] = [WON_BY_CHALLENGER.score, WON_BY_DEFENDER.score];
    await four.report(fixtureId, { score: a });
    await four.report(fixtureId, { score: b, replaces: a });
    await four.report(fixtureId, { score: a, replaces: b });
    // The second is good on top of the first: only the count stops it.
    const both = await Promise.all([four.report(fixtureId, { score: b, replaces: a }), four.report(fixtureId, { score: a, replaces: b })]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    // Read from the row: whichever call took the lock first, the count stops at three.
    const [counted] = await sql<{ report_changes: number }[]>`select report_changes from ladder_challenges where fixture_id = ${fixtureId}`;
    expect(counted!.report_changes).toBe(3);

    // The organiser starts the match and takes it back, so the report is dead and the match is reported from the beginning.
    await scoreEvent(r.auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} } as never);
    const [start] = await sql<{ id: string }[]>`select id from score_events where fixture_id = ${fixtureId}`;
    await scoreEvent(r.auth, fixtureId, { expected_seq: 1, type: "core.void", payload: { event_id: start!.id } } as never);
    expect((await four.report(fixtureId, { score: a })).status).toBe(200);
    expect((await four.list()).ladders[0]!.challenges[0]!).toMatchObject({ can: { change: false }, change_limit_reached: true });
    expect(await four.report(fixtureId, { score: b, replaces: a })).toMatchObject({ status: 409, code: "LADDER_REPORT_CHANGE_LIMIT" });
  });

  it.skipIf(!HAS_DB)("a disputed score is the organiser's, so its reporter cannot change it", async () => {
    const r = await ladder();
    const fixtureId = await accepted(r);
    await as(account(r, 4)).report(fixtureId, WON_BY_CHALLENGER);
    expect((await as(account(r, 2)).dispute(fixtureId, WON_BY_CHALLENGER)).status, "a note is not needed").toBe(200);
    expect((await as(account(r, 4)).list()).ladders[0]!.challenges[0]!.can).toMatchObject({ change: false });
    expect(await as(account(r, 4)).report(fixtureId, { ...WON_BY_DEFENDER, replaces: WON_BY_CHALLENGER.score })).toMatchObject({ status: 409, code: "LADDER_REPORT_DISPUTED" });
  });

  it.skipIf(!HAS_DB)("an outsider and the side that reported are refused, and nothing moves", async () => {
    const r = await ladder();
    const other = await ladder();
    const outsider = as(account(other, 1));
    expect(await outsider.challenge(r, 4, 2)).toMatchObject({ status: 403, code: "LADDER_NOT_YOURS" });
    expect(await as(account(r, 3)).challenge(r, 4, 2), "a player for another player").toMatchObject({ status: 403, code: "LADDER_NOT_YOURS" });

    const { data } = await as(account(r, 4)).challenge(r, 4, 2);
    const fixtureId = data.fixture_id as string;
    expect(await as(account(r, 4)).accept(fixtureId), "the challenger cannot accept for the other").toMatchObject({ status: 403, code: "LADDER_NOT_YOURS" });
    expect(await as(account(r, 4)).report(fixtureId, WON_BY_CHALLENGER)).toMatchObject({ status: 409, code: "LADDER_CHALLENGE_NOT_ACCEPTED" });
    await as(account(r, 2)).accept(fixtureId);
    expect(await outsider.report(fixtureId, WON_BY_CHALLENGER)).toMatchObject({ status: 403, code: "LADDER_NOT_YOURS" });
    expect(await as(account(r, 2)).confirm(fixtureId), "nothing is reported yet").toMatchObject({ status: 409, code: "LADDER_NO_REPORT" });

    await as(account(r, 4)).report(fixtureId, WON_BY_CHALLENGER);
    expect(await as(account(r, 4)).confirm(fixtureId), "RB7-D10: the other side confirms").toMatchObject({ status: 403, code: "LADDER_OWN_REPORT" });
    expect(await outsider.confirm(fixtureId)).toMatchObject({ status: 403, code: "LADDER_NOT_YOURS" });
    expect((await as(account(r, 2), true).confirm(fixtureId)).status, "nor may staff looking through player 2").toBe(403);
    expect(await ledger(fixtureId)).toEqual([]);
    expect(await order(r)).toBe("1234");
  });

  it.skipIf(!HAS_DB)("nobody may challenge before the division has started, and the page says so", async () => {
    const r = await ladder({ start: false });
    const four = as(account(r, 4));
    const seen = (await four.list()).ladders[0]!;
    expect(seen.state).toBe("not_started");
    expect(seen.mine[0]!.reach.map((e) => e.blocked?.code)).toEqual(Array(3).fill("LADDER_NOT_STARTED"));
    expect(await four.challenge(r, 4, 2)).toMatchObject({ status: 409, code: "LADDER_NOT_STARTED" });
  });

  it.skipIf(!HAS_DB)("RB7-D13: either player of a pair acts for it, and only the captain for a team", async () => {
    let checked = 0;
    for (const [kind, acting] of [["pair", [0, 1]], ["team", [1]]] as const) {
      const r = await ladder({ kind });
      for (const member of [0, 1]) {
        const held = (await ladderSeatsOf(sql, account(r, 4, member))).map((s) => s.entrantId);
        expect(held, `${kind}, member ${member}`).toEqual((acting as readonly number[]).includes(member) ? [id(r, 4)] : []);
        checked++;
      }
      // The partner of whoever reported is on the same side.
      if (kind === "pair") {
        const fixtureId = await accepted(r);
        await as(account(r, 4, 0)).report(fixtureId, WON_BY_CHALLENGER);
        expect(await as(account(r, 4, 1)).confirm(fixtureId)).toMatchObject({ status: 403, code: "LADDER_OWN_REPORT" });
        expect((await as(account(r, 2, 1)).confirm(fixtureId)).status).toBe(200);
        expect(await order(r)).toBe("1423");
      }
    }
    expect(checked).toBe(4);
  });

  it.skipIf(!HAS_DB)("RB7-D10: a result nobody answered counts after 48 hours, by nobody", async () => {
    const r = await ladder();
    const fixtureId = await accepted(r);
    await as(account(r, 4)).report(fixtureId, WON_BY_CHALLENGER);
    expect(await queueOf(r), "player 2 has it, not the organiser").toEqual([]);
    await expect(confirmUnansweredResult(fixtureId), "player 2 still has time").rejects.toMatchObject({ code: "LADDER_REPORT_TOO_NEW" });
    await sql`update ladder_challenges set reported_at = now() - interval '48 hours' where fixture_id = ${fixtureId}`;
    expect(await confirmUnansweredResult(fixtureId)).toEqual({ fixture_id: fixtureId, status: "played" });
    expect(await order(r)).toBe("1423");
    expect(new Set((await ledger(fixtureId)).map((e) => e.recorded_by))).toEqual(new Set([null]));
  });

  it.skipIf(!HAS_DB)("a score the organiser enters first ends the report for good, even once it is undone", async () => {
    const r = await ladder();
    const fixtureId = await accepted(r);
    await as(account(r, 4)).report(fixtureId, WON_BY_CHALLENGER);
    await scoreEvent(r.auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} } as never);
    expect(await as(account(r, 2)).confirm(fixtureId)).toMatchObject({ status: 409, code: "LADDER_MATCH_UNDER_WAY" });
    const [start] = await sql<{ id: string }[]>`select id from score_events where fixture_id = ${fixtureId}`;
    await scoreEvent(r.auth, fixtureId, { expected_seq: 1, type: "core.void", payload: { event_id: start!.id } } as never);
    expect((await as(account(r, 2)).list()).ladders[0]!.challenges, "the match is unplayed again, and the old report is gone").toMatchObject([
      { match_status: "scheduled", report: null, can: { report: true, answer: false } },
    ]);
    expect(await as(account(r, 2)).confirm(fixtureId)).toMatchObject({ status: 409, code: "LADDER_NO_REPORT" });
  });

  it.skipIf(!HAS_DB)("badminton: the games are asked for, a score the rules cannot end at is refused, and three games are played", async () => {
    const r = await ladder({ sport: "badminton" });
    const fixtureId = await accepted(r);
    const [open] = (await as(account(r, 4)).list()).ladders[0]!.challenges;
    // BWF Laws 7.1, 7.2: best of three, to 21.
    expect(open!.score_form).toMatchObject({ kind: "sets", bestOf: 3, sets: [{ target: 21 }, { target: 21 }, { target: 21 }] });

    const sets = [{ home: 21, away: 19 }, { home: 18, away: 21 }, { home: 21, away: 19 }];
    expect(await as(account(r, 4)).report(fixtureId, { score: { kind: "sets", sets: sets.slice(0, 2) } })).toMatchObject({
      status: 422,
      code: "LADDER_SCORE_INVALID",
      details: { reason: "unfinished" },
    });
    expect((await as(account(r, 4)).report(fixtureId, { score: { kind: "sets", sets } })).status).toBe(200);
    expect(await ledger(fixtureId), "the check was taken back").toEqual([]);
    expect((await as(account(r, 2)).confirm(fixtureId, { score: { kind: "sets", sets } })).status).toBe(200);
    expect(await order(r)).toBe("1423");
    const [match] = await sql<{ outcome: { winner: string }; summary: { headline: string } }[]>`
      select f.outcome, m.summary from fixtures f join match_states m on m.fixture_id = f.id where f.id = ${fixtureId}`;
    expect(match!.outcome.winner).toBe(id(r, 4));
  });

  it.skipIf(!HAS_DB)("a result nobody on the other side can answer never counts by itself: the organiser has it at once", async () => {
    let checked = 0;
    for (const answerer of ["nobody", "the reporter alone"] as const) {
      const r = await ladder();
      await unlink(r, 4);
      if (answerer === "the reporter alone") {
        await sql`
          insert into entrant_members (entrant_id, person_id) select ${id(r, 4)}, p.id from persons p where p.user_id = ${account(r, 2)}`;
        expect((await ladderSeatsOf(sql, account(r, 2))).map((s) => s.entrantId).sort(), "premise: player 2 is in both entries").toEqual([id(r, 2), id(r, 4)].sort());
      }
      // Player 4 has no account, so the organiser sends the challenge for them.
      const { fixture_id: fixtureId } = await issueChallenge(r.auth, r.stageId, { challenger_id: id(r, 4), opponent_id: id(r, 2) });
      const two = as(account(r, 2));
      await two.accept(fixtureId);
      const nineNil = { score: { kind: "totals", home: 0, away: 9 } };
      expect(await two.report(fixtureId, nineNil)).toMatchObject({ status: 200 });

      expect(await queueOf(r), answerer).toMatchObject([
        { fixture_id: fixtureId, reason: "nobody_to_answer", report: { by_entrant_id: expect.any(String), counts_at: null, disputed_at: null, score: { away: 9 } } },
      ]);
      expect((await two.list()).ladders[0]!.challenges[0]!.report, "nor is a time promised to player 2").toMatchObject({ counts_at: null, disputed_at: null });

      await sql`update ladder_challenges set reported_at = now() - interval '48 hours' where fixture_id = ${fixtureId}`;
      await expect(confirmUnansweredResult(fixtureId), answerer).rejects.toMatchObject({ code: "LADDER_NOBODY_TO_ANSWER" });
      expect(await ledger(fixtureId)).toEqual([]);

      expect(await organiserConfirms(r, fixtureId, nineNil)).toMatchObject({ status: 200, data: { status: "played" } });
      expect(await queueOf(r)).toEqual([]);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it.skipIf(!HAS_DB)("badminton: new rules for the match end its report, so it is reported again under them, and an overdue one reaches the queue", async () => {
    const r = await ladder({ sport: "badminton" });
    const fixtureId = await accepted(r);
    const [four, two] = [as(account(r, 4)), as(account(r, 2))];
    const won = (games: number) => ({ score: { kind: "sets", sets: Array.from({ length: games }, () => ({ home: 21, away: 10 })) } });
    expect((await four.report(fixtureId, won(2))).status).toBe(200);
    await writeFixtureRulesOverride(r.auth, [fixtureId], { bestOf: 5 });

    expect((await two.list()).ladders[0]!.challenges).toMatchObject([{ report: null, can: { report: true, answer: false }, score_form: { bestOf: 5 } }]);
    expect(await two.confirm(fixtureId)).toMatchObject({ status: 409, code: "LADDER_NO_REPORT" });
    await sql`update ladder_challenges set play_due_at = now() - interval '1 minute' where fixture_id = ${fixtureId}`;
    expect(await queueOf(r)).toMatchObject([{ fixture_id: fixtureId, reason: "overdue", report: null }]);

    expect((await four.report(fixtureId, won(3))).status, "best of five is won by three").toBe(200);
    expect(await queueOf(r), "it has been played").toEqual([]);
    expect((await two.confirm(fixtureId, won(3))).status).toBe(200);
    expect(await order(r)).toBe("1423");
  });

  it.skipIf(!HAS_DB)("cricket: a report stands on the toss the organiser recorded, and one that contradicts it is refused in its own words", async () => {
    const r = await ladder({ sport: "cricket", kind: "team" });
    const fixtureId = await accepted(r, 1);
    const captain = as(account(r, 4, 1));
    // Law 13.5: the side that wins the toss elects. Team 4 wins it and bowls, so team 2 bats first.
    await scoreEvent(r.auth, fixtureId, { expected_seq: 0, type: "cricket.toss", payload: { wonBy: id(r, 4), elected: "bowl" } } as never);
    const innings = [{ runs: 150, wickets: 6, balls: 120 }, { runs: 151, wickets: 4, balls: 110 }];
    expect(await captain.report(fixtureId, { score: { kind: "innings", battedFirst: "home", innings } })).toMatchObject({
      status: 422,
      code: "LADDER_TOSS_DIFFERS",
      details: { reason: "toss_differs", at: null },
    });
    expect(await captain.report(fixtureId, { score: { kind: "innings", battedFirst: "away", innings } })).toMatchObject({
      status: 200,
      data: { winner_entrant_id: id(r, 4) },
    });
    expect((await as(account(r, 2, 1)).confirm(fixtureId, { score: { kind: "innings", battedFirst: "away", innings } })).status).toBe(200);
    expect((await ledger(fixtureId)).filter((e) => e.type === "cricket.toss").length, "the toss is not sent again").toBe(1);
    expect(await order(r)).toBe("1423");
  });

  it.skipIf(!HAS_DB)("one account sends ten reports a minute and no more, and another's are not counted with them", async () => {
    const r = await ladder();
    const fixtureId = await accepted(r);
    const sent = new Map<string, number>();
    __setRateLimitCounterForTests(async (key) => {
      sent.set(key, (sent.get(key) ?? 0) + 1);
      return { count: sent.get(key)!, ttlMs: 60_000 };
    });
    const notItsKind = { score: { kind: "winner", winner: "home" } };
    const statuses: number[] = [];
    for (let n = 0; n < 11; n++) statuses.push((await as(account(r, 4)).report(fixtureId, notItsKind)).status);
    expect(statuses).toEqual([...Array(10).fill(422), 429]);
    expect((await as(account(r, 2)).report(fixtureId, WON_BY_CHALLENGER)).status).toBe(200);
  });

  it.skipIf(!HAS_DB)("RB7-D13: a team of two from the club directory is its captain's once it has one, and until then either player's", async () => {
    const r = await ladder({ kind: "team" });
    const [team] = await sql<{ id: string }[]>`insert into teams (org_id, name) values (${r.auth.orgId}, 'Smashers') returning id`;
    await sql`update entrants set team_id = ${team!.id} where id = ${id(r, 4)}`;
    const acting = async () => {
      const held = await Promise.all([0, 1].map((member) => ladderSeatsOf(sql, account(r, 4, member))));
      return held.map((seats) => seats.length);
    };
    expect(await acting(), "the second is the captain").toEqual([0, 1]);
    await sql`update entrant_members set is_captain = false where entrant_id = ${id(r, 4)}`;
    expect(await acting(), "a pair read from a spreadsheet is stored like this").toEqual([1, 1]);
  });

  it.skipIf(!HAS_DB)("RB7-D12: the organiser accepts for a player with no account, and the match has its date", async () => {
    const r = await ladder();
    await unlink(r, 2);
    const { data } = await as(account(r, 4)).challenge(r, 4, 2);
    const fixtureId = data.fixture_id as string;
    expect(await organiserAccepts(r, fixtureId, randomUUID()), "by another ladder's address").toMatchObject({ status: 404 });
    const yes = await organiserAccepts(r, fixtureId);
    expect(yes).toMatchObject({ status: 200, data: { fixture_id: fixtureId, status: "accepted" } });
    const play = inAuckland(yes.data.play_due_at as string);
    expect([daysBetween(inAuckland(new Date()).day, play.day), play.time], "14 days to play, to the end of the last").toEqual([14, "23:59:59"]);
    expect(await organiserAccepts(r, fixtureId)).toMatchObject({ status: 409, code: "LADDER_CHALLENGE_ALREADY_ACCEPTED" });
    expect((await as(account(r, 4)).list()).ladders[0]!.challenges).toMatchObject([{ status: "accepted", can: { report: true } }]);
  });
});
