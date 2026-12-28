// W7b PR 1 T5: who may challenge whom, and when (rulebook-W7-americano-mexicano-ladder.md §10, RB7-D14 to D18 and D21).
//
// The numbers below are the rulebook's own (3 rungs, 1 sent and 1 received, 3 days, 7 days), typed by hand and never imported from
// `lib/ladder/settings.ts`. A player is named by their seed, 1 to 6, which is also the rung they start on. Everything goes through the
// product's own doors; the database is written by hand only to move a date or to cancel a challenge, which nothing does yet.
//
// Single sport (generic): a challenge is judged by the ladder and its dates, and no sport module reads either.
//
// The two route cases run the real handlers and schemas over Postgres; only the auth door is stubbed, to the rig's own org.
import { afterAll, describe, expect, it, vi } from "vitest";

const authDoor = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/server/api-v1/auth", async (orig) => ({
  ...(await orig<typeof import("@/server/api-v1/auth")>()),
  requireResourceAuth: vi.fn(async () => authDoor.current),
}));

import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { formatStagesFor } from "@/lib/division-builder/format-choice";
import type { AuthCtx } from "@/server/api-v1/auth";
import { LadderChallengeReply, PatchLadderStageResult } from "@/server/api-v1/schemas";
import { PATCH as stagePatch } from "@/app/api/v1/stages/[id]/route";
import { POST as challengePost } from "@/app/api/v1/stages/[id]/challenges/route";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { cancelLadderChallenge, completeStage, createStages, issueChallenge, listStages, patchLadderStage, previewReplaceStages, replaceStages } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** Entrant ids by seed: `ids[0]` is player 1. */
  ids: string[];
}

/** A running ladder of six seeded players, whose settings are the ones given and the rulebook's for the rest. */
async function ladder(config: Record<string, number> = {}, kind: "ladder" | "league" = "ladder"): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Ladder rules " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  const rows = await createEntrants(
    auth,
    division.id,
    Array.from({ length: 6 }, (_, i) => ({ kind: "individual" as const, display_name: `P${i + 1}`, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: kind as never, name: "Club ladder", config });
  await startDivision(auth, division.id);
  return { auth, divisionId: division.id, stageId: stage!.id, ids: rows.map((r) => r.id) };
}

const id = (r: Rig, seed: number) => r.ids[seed - 1]!;
const issue = (r: Rig, challenger: number, defender: number) =>
  issueChallenge(r.auth, r.stageId, { challenger_id: id(r, challenger), opponent_id: id(r, defender) });

/** The refusal a call answers with, as the wire carries it; a call that goes through fails the test. */
async function refusal(call: Promise<unknown>): Promise<{ status: number; code: string; extra: Record<string, unknown> }> {
  try {
    await call;
  } catch (e) {
    const { status, code, extra } = e as { status: number; code: string; extra: Record<string, unknown> };
    return { status, code, extra };
  }
  throw new Error("expected a refusal, the call went through");
}

const nextSeq = async (fixtureId: string) =>
  (await sql<{ n: number }[]>`select coalesce(max(seq), 0)::int as n from score_events where fixture_id = ${fixtureId}`)[0]!.n;
const post = async (r: Rig, fixtureId: string, type: string, payload: unknown = {}) =>
  scoreEvent(r.auth, fixtureId, { expected_seq: await nextSeq(fixtureId), type, payload } as never);

/** The challenge's match is played to a result. */
async function play(r: Rig, fixtureId: string, won: "challenger" | "defender"): Promise<void> {
  if ((await nextSeq(fixtureId)) === 0) await post(r, fixtureId, "core.start");
  await post(r, fixtureId, "generic.result", won === "challenger" ? { p1Score: 21, p2Score: 11 } : { p1Score: 9, p2Score: 21 });
}

/** The organiser takes the match's result back. */
async function undoResult(r: Rig, fixtureId: string): Promise<void> {
  const [last] = await sql<{ id: string }[]>`
    select id from score_events where fixture_id = ${fixtureId} and type = 'generic.result' order by seq desc limit 1`;
  await post(r, fixtureId, "core.void", { event_id: last!.id });
}

interface ChallengeRow {
  status: string;
  challenger_rung_at_issue: number;
  defender_rung_at_issue: number;
  issued_at: Date;
  reply_due_at: Date;
  accepted_at: Date | null;
  play_due_at: Date | null;
  closed_at: Date | null;
}
const rowOf = async (fixtureId: string) => (await sql<ChallengeRow[]>`select * from ladder_challenges where fixture_id = ${fixtureId}`)[0];
const DAY_MS = 86_400_000;

/** The pair's last match was confirmed `hours` ago. */
const confirmedAgo = (fixtureId: string, hours: number) =>
  sql`update ladder_challenges set closed_at = now() - make_interval(hours => ${hours}) where fixture_id = ${fixtureId}`;

describe("W7b T5: who may challenge whom", () => {
  it.skipIf(!HAS_DB)("RB7-D14: a challenge reaches 3 rungs up, and the organiser can set another reach", async () => {
    const r = await ladder();
    expect(await refusal(issue(r, 6, 2))).toMatchObject({ status: 422, code: "LADDER_CHALLENGE_OUT_OF_RANGE", extra: { range: 3 } });
    expect((await issue(r, 5, 2)).fixture_id).toBeTruthy();

    const short = await ladder({ challengeRange: 1 });
    expect(await refusal(issue(short, 3, 1))).toMatchObject({ code: "LADDER_CHALLENGE_OUT_OF_RANGE", extra: { range: 1 } });
    expect((await issue(short, 3, 2)).fixture_id).toBeTruthy();
  });

  it.skipIf(!HAS_DB)("RB7-D15: a player has one open challenge sent; the next waits until it is decided", async () => {
    const r = await ladder();
    const first = await issue(r, 5, 4);
    expect(await refusal(issue(r, 5, 3))).toMatchObject({ status: 422, code: "LADDER_CHALLENGE_SENT_LIMIT", extra: { max: 1 } });
    await play(r, first.fixture_id, "defender");
    expect((await issue(r, 5, 3)).fixture_id).toBeTruthy();
  });

  it.skipIf(!HAS_DB)("RB7-D15: a player has one open challenge received; the next waits until it is decided", async () => {
    const r = await ladder();
    const first = await issue(r, 4, 2);
    expect(await refusal(issue(r, 5, 2))).toMatchObject({ status: 422, code: "LADDER_CHALLENGE_RECEIVED_LIMIT", extra: { max: 1 } });
    await play(r, first.fixture_id, "defender");
    expect((await issue(r, 5, 2)).fixture_id).toBeTruthy();
  });

  it.skipIf(!HAS_DB)("RB7-D15: one sent and one received is allowed for the same player, and the organiser can set other limits", async () => {
    const r = await ladder();
    await issue(r, 4, 3);
    expect((await issue(r, 5, 4)).fixture_id, "4 has sent one and receives one").toBeTruthy();

    const busy = await ladder({ maxOpenSent: 2, maxOpenReceived: 2 });
    await issue(busy, 5, 4);
    await issue(busy, 5, 3);
    expect(await refusal(issue(busy, 5, 2))).toMatchObject({ code: "LADDER_CHALLENGE_SENT_LIMIT", extra: { max: 2 } });
  });

  it.skipIf(!HAS_DB)("RB7-D15: two players have one open challenge between them, whatever the limits", async () => {
    const r = await ladder({ maxOpenSent: 5, maxOpenReceived: 5 });
    await issue(r, 5, 4);
    expect(await refusal(issue(r, 5, 4))).toMatchObject({ status: 422, code: "LADDER_CHALLENGE_ALREADY_OPEN" });
  });

  it.skipIf(!HAS_DB)("RB7-D15: two challenges sent by one player at the same moment leave exactly one open", async () => {
    const r = await ladder();
    await issue(r, 2, 1); // the ladder has started: only the lock is left to put the two in turn
    const both = await Promise.allSettled([issue(r, 5, 4), issue(r, 5, 3)]);
    expect(both.map((p) => p.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = both.find((p) => p.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toMatchObject({ code: "LADDER_CHALLENGE_SENT_LIMIT" });
    const [n] = await sql<{ open: number; matches: number }[]>`
      select (select count(*) from ladder_challenges where stage_id = ${r.stageId} and status = 'open')::int as open,
             (select count(*) from fixtures where stage_id = ${r.stageId})::int as matches`;
    expect(n, "the first one, and one of the two").toEqual({ open: 2, matches: 2 });
  });

  it.skipIf(!HAS_DB)("a finished ladder takes no new challenge", async () => {
    const r = await ladder();
    await play(r, (await issue(r, 5, 4)).fixture_id, "defender");
    expect((await completeStage(r.auth, r.stageId)).completed, "premise: it is finished").toBe(true);
    expect(await refusal(issue(r, 6, 5))).toMatchObject({ status: 422, code: "LADDER_FINISHED" });
    const [n] = await sql<{ matches: number }[]>`select count(*)::int as matches from fixtures where stage_id = ${r.stageId}`;
    expect(n!.matches).toBe(1);
  });
});

describe("W7b T5: the rematch cooldown", () => {
  it.skipIf(!HAS_DB)("RB7-D18: the same pair waits 7 days from the result, whoever sends", async () => {
    const r = await ladder();
    const held = await issue(r, 5, 4);
    await play(r, held.fixture_id, "defender"); // 4 stays above 5
    const until = new Date((await rowOf(held.fixture_id))!.closed_at!.getTime() + 7 * DAY_MS).toISOString();
    expect(await refusal(issue(r, 5, 4))).toMatchObject({ status: 422, code: "LADDER_REMATCH_COOLDOWN", extra: { until, days: 7 } });

    // The other direction: 3 beats 2 and stands above, so the rematch is 2's to send.
    const climbed = await issue(r, 3, 2);
    await play(r, climbed.fixture_id, "challenger");
    expect(await refusal(issue(r, 2, 3))).toMatchObject({ code: "LADDER_REMATCH_COOLDOWN" });

    await confirmedAgo(held.fixture_id, 7 * 24 - 1);
    expect(await refusal(issue(r, 5, 4)), "an hour short of 7 days").toMatchObject({ code: "LADDER_REMATCH_COOLDOWN" });
    await confirmedAgo(held.fixture_id, 7 * 24);
    expect((await issue(r, 5, 4)).fixture_id).toBeTruthy();
    await confirmedAgo(climbed.fixture_id, 7 * 24);
    expect((await issue(r, 2, 3)).fixture_id).toBeTruthy();
  });

  it.skipIf(!HAS_DB)("RB7-D18: it is for that pair only, and a cancelled challenge does not count", async () => {
    const r = await ladder();
    const played = await issue(r, 5, 4);
    await play(r, played.fixture_id, "defender");
    const cancelled = await issue(r, 5, 3);
    await cancelLadderChallenge(r.auth, r.stageId, cancelled.fixture_id);
    expect((await issue(r, 5, 3)).fixture_id).toBeTruthy();
  });

  it.skipIf(!HAS_DB)("RB7-D18: a cooldown of 0 days lets the pair play again at once", async () => {
    const r = await ladder({ rematchCooldownDays: 0 });
    await play(r, (await issue(r, 5, 4)).fixture_id, "defender");
    expect((await issue(r, 5, 4)).fixture_id).toBeTruthy();
  });
});

describe("W7b T5: the challenge of a match whose result comes late", () => {
  it.skipIf(!HAS_DB)("RB7-D18: a match abandoned 8 days ago and settled now holds the pair for 7 days from now", async () => {
    const r = await ladder();
    const sent = await issue(r, 5, 4);
    await post(r, sent.fixture_id, "core.start");
    await post(r, sent.fixture_id, "core.abandon", { reason: "rain" });
    // The ladder is moved back too: it started before that match, as it does when nobody moves a date.
    await sql`update ladder_events set confirmed_at = now() - interval '10 days' where stage_id = ${r.stageId} and kind = 'start'`;
    await sql`update fixtures set finished_at = now() - interval '8 days' where id = ${sent.fixture_id}`;

    await post(r, sent.fixture_id, "core.settle", { winner: id(r, 4), method: "organiser" });
    const { closed_at: closedAt } = (await rowOf(sent.fixture_id))!;
    expect(Date.now() - closedAt!.getTime(), "confirmed by the settle, not by the abandon").toBeLessThan(DAY_MS);
    expect(await refusal(issue(r, 5, 4))).toMatchObject({ code: "LADDER_REMATCH_COOLDOWN" });
  });

  it.skipIf(!HAS_DB)("RB7-D4: a result taken back whose ladder step failed opens its challenge at the next write", async () => {
    const r = await ladder();
    const first = await issue(r, 5, 4);
    await play(r, first.fixture_id, "challenger"); // 1 2 3 5 4 6
    await undoResult(r, first.fixture_id);
    // What a failed step leaves: the undo committed before it, so the match is open, and the log and the challenge are as they were.
    await sql`update ladder_events set payload = payload - 'voided' where fixture_id = ${first.fixture_id}`;
    await sql`update ladder_challenges set status = 'played', closed_at = now() where fixture_id = ${first.fixture_id}`;

    expect(await refusal(issue(r, 5, 3)), "it counts as open for the player who sent it").toMatchObject({ code: "LADDER_CHALLENGE_SENT_LIMIT" });
    const next = await issue(r, 3, 2);
    expect(next.ladder_order, "and nobody has moved by it").toEqual(r.ids);
    expect(await rowOf(first.fixture_id)).toMatchObject({ status: "open", closed_at: null });
  });
});

/** The whole calendar days a reply has, in UTC (the rig's club has no zone of its own), and only when the deadline is the last moment of its day. */
const replyDays = ({ issued_at, reply_due_at }: ChallengeRow): number => {
  const [from, to] = [issued_at.toISOString(), reply_due_at.toISOString()];
  expect(to.slice(11), "the end of a day").toBe("23:59:59.999Z");
  return (Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / DAY_MS;
};

describe("W7b T5: the challenge that is written", () => {
  it.skipIf(!HAS_DB)("RB7-D16, RB7-D17: a reply is due 3 days after it was sent, and no play date is set until it is accepted", async () => {
    const r = await ladder();
    const sent = await issue(r, 5, 2);
    const row = (await rowOf(sent.fixture_id))!;
    expect(replyDays(row), "to the end of the third day (owner, 2026-12-27)").toBe(3);
    expect(sent.reply_due_at, "the answer says the same date").toBe(row.reply_due_at.toISOString());
    expect(row).toMatchObject({ status: "open", accepted_at: null, play_due_at: null, closed_at: null, challenger_rung_at_issue: 5, defender_rung_at_issue: 2 });
  });

  it.skipIf(!HAS_DB)("RB7-D16: the organiser can set another reply deadline", async () => {
    const r = await ladder({ replyDays: 10 });
    const row = (await rowOf((await issue(r, 5, 2)).fixture_id))!;
    expect(replyDays(row)).toBe(10);
  });

  it.skipIf(!HAS_DB)("RB7-D14: the rungs it stores are live ones, so a player who left is not counted", async () => {
    const r = await ladder();
    await issue(r, 4, 3); // starts the ladder with all six on it
    await withdrawEntrantCascade(r.auth, id(r, 2));
    const row = (await rowOf((await issue(r, 6, 4)).fixture_id))!;
    expect([row.challenger_rung_at_issue, row.defender_rung_at_issue], "1, 3, 4, 5, 6 are left: 6 is fifth and 4 is third").toEqual([5, 3]);
  });

  it.skipIf(!HAS_DB)("RB7-D4: taking a result back opens the challenge again, even when the player has sent another since", async () => {
    const r = await ladder();
    const first = await issue(r, 5, 4);
    await play(r, first.fixture_id, "defender");
    expect(await rowOf(first.fixture_id)).toMatchObject({ status: "played", closed_at: expect.any(Date) });
    const second = await issue(r, 5, 3);

    await undoResult(r, first.fixture_id);
    expect(await rowOf(first.fixture_id)).toMatchObject({ status: "open", closed_at: null });
    expect(await rowOf(second.fixture_id), "both are open: one more than the limit, and nothing is lost").toMatchObject({ status: "open" });
    expect(await refusal(issue(r, 5, 2)), "the limit binds the next one").toMatchObject({ code: "LADDER_CHALLENGE_SENT_LIMIT" });

    await play(r, first.fixture_id, "challenger");
    expect(await rowOf(first.fixture_id)).toMatchObject({ status: "played" });
  });

  it.skipIf(!HAS_DB)("RB7-D31: a match abandoned with no result is still owed, and the organiser's settle closes its challenge", async () => {
    const r = await ladder();
    const sent = await issue(r, 5, 4);
    await post(r, sent.fixture_id, "core.start");
    await post(r, sent.fixture_id, "core.abandon", { reason: "rain" });
    expect(await rowOf(sent.fixture_id)).toMatchObject({ status: "open" });
    await post(r, sent.fixture_id, "core.settle", { winner: id(r, 4), method: "organiser" });
    expect(await rowOf(sent.fixture_id)).toMatchObject({ status: "played" });
    expect((await issue(r, 5, 3)).fixture_id).toBeTruthy();
  });
});

describe("W7b T5: the limits are the organiser's until the first challenge", () => {
  const storedConfig = async (r: Rig) => (await sql<{ config: Record<string, unknown> }[]>`select config from stages where id = ${r.stageId}`)[0]!.config;

  it.skipIf(!HAS_DB)("RB7-D21: every limit can be changed before the first challenge and none after it; the same value again is no change", async () => {
    const r = await ladder();
    const chosen = { challengeRange: 4, maxOpenSent: 2, maxOpenReceived: 3, replyDays: 5, playDays: 21, rematchCooldownDays: 0 };
    const before = await patchLadderStage(r.auth, r.stageId, chosen);
    expect(before.settings).toEqual(chosen);
    expect(await storedConfig(r)).toMatchObject(chosen);

    await issue(r, 6, 2); // 4 rungs up: the new reach is the one a challenge is judged by
    let refused = 0;
    for (const [key, value] of Object.entries(chosen)) {
      expect(await refusal(patchLadderStage(r.auth, r.stageId, { [key]: value + 1 })), key).toMatchObject({ status: 409, code: "LADDER_SETTINGS_LOCKED" });
      refused++;
    }
    expect(refused).toBe(6);
    expect((await patchLadderStage(r.auth, r.stageId, chosen)).settings).toEqual(chosen);
    expect(await storedConfig(r)).toMatchObject(chosen);
  });

  it.skipIf(!HAS_DB)("RB7-D21: a limit never set reads the rulebook's number, and sending that number is no change", async () => {
    const r = await ladder();
    await issue(r, 5, 4);
    const defaults = { challengeRange: 3, maxOpenSent: 1, maxOpenReceived: 1, replyDays: 3, playDays: 14, rematchCooldownDays: 7 };
    expect((await patchLadderStage(r.auth, r.stageId, { maxOpenSent: 1 })).settings).toEqual(defaults);
  });

  it.skipIf(!HAS_DB)("RB7-D21: a challenge older than its own row counts: any match on the ladder locks the limits", async () => {
    const r = await ladder();
    const old = await issue(r, 5, 4);
    await sql`delete from ladder_challenges where fixture_id = ${old.fixture_id}`;
    expect(await refusal(patchLadderStage(r.auth, r.stageId, { replyDays: 4 }))).toMatchObject({ code: "LADDER_SETTINGS_LOCKED" });
  });

  // What the Format dialog sends (components/v2/rules/division-format.tsx `save`): the ladder template, whatever is stored.
  const formatBody = () =>
    formatStagesFor("ladder", { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1, standingsCarry: "none", thirdPlace: "shared", bracketReset: true }, 6, 2, "so_far").map(
      (draft, i) => ({ ...draft, seq: i + 1 }) as never,
    );

  it.skipIf(!HAS_DB)("RB7-D21: saving the same format again keeps the limits, before the first challenge and after it", async () => {
    const r = await ladder();
    await patchLadderStage(r.auth, r.stageId, { maxOpenSent: 2, challengeRange: 5 });
    const [again] = await replaceStages(r.auth, r.divisionId, formatBody());
    r.stageId = again!.id;
    expect(await storedConfig(r)).toMatchObject({ maxOpenSent: 2, challengeRange: 5 });

    await issue(r, 6, 1); // 5 rungs up
    const asked = await previewReplaceStages(r.auth, r.divisionId, formatBody());
    expect(asked.fixtures, "the change clears the one match, so it is asked to be confirmed").toBe(1);
    const [cleared] = await replaceStages(r.auth, r.divisionId, formatBody(), { clear: asked.token! });
    r.stageId = cleared!.id;
    expect(await storedConfig(r)).toMatchObject({ maxOpenSent: 2, challengeRange: 5 });
    expect((await issue(r, 6, 1)).fixture_id, "the ladder starts again, by the same limits").toBeTruthy();
  });

  it.skipIf(!HAS_DB)("RB7-D21: a format that names another limit is refused once a challenge is sent", async () => {
    const r = await ladder({ challengeRange: 5 });
    const body = (config: Record<string, unknown>) => ({ seq: 1, kind: "ladder" as never, name: "Club ladder", config });
    await issue(r, 6, 1);
    expect(await refusal(previewReplaceStages(r.auth, r.divisionId, body({ challengeRange: 3 })))).toMatchObject({ status: 409, code: "LADDER_SETTINGS_LOCKED" });
    expect(await refusal(replaceStages(r.auth, r.divisionId, body({ replyDays: 4 })))).toMatchObject({ status: 409, code: "LADDER_SETTINGS_LOCKED" });
    expect((await listStages(r.auth, r.divisionId)).map((s) => s.id), "the ladder and its challenge stand").toEqual([r.stageId]);
    expect((await previewReplaceStages(r.auth, r.divisionId, body({ challengeRange: 5 }))).fixtures, "the same limits are no change").toBe(1);
  });

  it.skipIf(!HAS_DB)("RB7-D21: a limit changed at the same moment as the first challenge is the one it was sent by, or is refused", async () => {
    let checked = 0;
    for (const patchFirst of [false, true, false, true]) {
      const r = await ladder();
      const change = () => patchLadderStage(r.auth, r.stageId, { replyDays: 20 });
      const [one, two] = await Promise.allSettled(patchFirst ? [change(), issue(r, 5, 4)] : [issue(r, 5, 4), change()]);
      const [changed, sent] = patchFirst ? [one, two] : [two, one];
      expect(sent.status, "the challenge stands").toBe("fulfilled");
      if (changed.status === "rejected") expect(changed.reason).toMatchObject({ status: 409, code: "LADDER_SETTINGS_LOCKED" });

      const [row] = await sql<{ days: number }[]>`
        select (reply_due_at at time zone 'UTC')::date - (issued_at at time zone 'UTC')::date as days from ladder_challenges where stage_id = ${r.stageId}`;
      const stored = (await storedConfig(r)).replyDays ?? 3; // never set: the rulebook's 3
      expect(row!.days, `round ${checked + 1}: the deadline is the stored one`).toBe(stored);
      expect(stored, "a change that was answered is stored").toBe(changed.status === "fulfilled" ? 20 : 3);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("W7b T5: the doors", () => {
  const request = (method: string, path: string, body: unknown) =>
    new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const patch = async (r: Rig, body: unknown) => {
    authDoor.current = r.auth;
    const res = await stagePatch(request("PATCH", `/api/v1/stages/${r.stageId}`, body), { params: Promise.resolve({ id: r.stageId }) });
    return { status: res.status, body: (await res.json()) as { data?: unknown; error?: { code: string; message: string } } };
  };

  it.skipIf(!HAS_DB)("RB7-D21: PATCH /stages/{id} sets the limits, inside their bounds, on a ladder only", async () => {
    const r = await ladder();
    const set = await patch(r, { maxOpenReceived: 2 });
    expect(set.status).toBe(200);
    expect(PatchLadderStageResult.strict().parse(set.body.data).settings.maxOpenReceived).toBe(2);
    for (const wrong of [0, 11, 2.5, null, "2"]) {
      const said = await patch(r, { maxOpenReceived: wrong });
      expect([said.status, said.body.error?.code, said.body.error?.message], `${wrong}`).toEqual([400, "VALIDATION", "maxOpenReceived must be a whole number from 1 to 10"]);
    }
    expect((await patch(r, { maxOpenReceived: 2, byeCredit: "none" })).status, "an americano's setting beside a ladder's").toBe(400);

    const league = await ladder({}, "league");
    const wrong = await patch(league, { maxOpenReceived: 2 });
    expect([wrong.status, wrong.body.error?.code]).toEqual([422, "STAGE_NOT_LADDER"]);
  });

  it.skipIf(!HAS_DB)("RB7-D16: POST /stages/{id}/challenges answers the documented reply, with the date the reply is due", async () => {
    const r = await ladder();
    authDoor.current = r.auth;
    const res = await challengePost(
      request("POST", `/api/v1/stages/${r.stageId}/challenges`, { challenger_id: id(r, 5), opponent_id: id(r, 2) }),
      { params: Promise.resolve({ id: r.stageId }) },
    );
    expect(res.status).toBe(201);
    const reply = LadderChallengeReply.strict().parse(((await res.json()) as { data: unknown }).data);
    expect(reply.reply_due_at).toBe((await rowOf(reply.fixture_id))!.reply_due_at.toISOString());
  });
});
