// W7b PR 2 T3 and T4: the dates of a ladder's challenges kept by the hourly pass, and the mails a challenge owes
// (rulebook-W7-americano-mexicano-ladder.md §10, RB7-D8 to D11, D16, D17). Happy paths: each date fires once and only when it is due, and each notice
// queues one mail to the right people.
//
// The real usecases over Postgres, on ladders of this file's own: the pass is scoped to them, for the database is shared. A row's dates are moved
// rather than the clock. Every mail is read from the outbox, sealed as it was queued; nothing here sends one. Generic only: a date and a mail read no
// sport.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { openBody } from "@/server/email-outbox/seal";
import { organiserLadder } from "../ladder";
import { acceptChallenge, acceptChallengeAsOrganiser, disputeResult, ladderQueue, myLadders, reportResult, sweepLadderDeadlines } from "../ladder-selfserve";
import { scoreEvent } from "../scoring";
import { stubOutboxEnv } from "./_invite-mail";
import { REPORTED, reportedChallenge, seedMailLadder, sendChallenge, type MailLadder } from "./_ladder-mail-rig";

const HAS_DB = !!process.env.DATABASE_URL;
beforeEach(() => stubOutboxEnv());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

/** The mails queued about a match, oldest first and by address. */
async function mails(fixtureId: string, kind?: string) {
  const rows = await sql<{ kind: string; recipient: string; recipient_user_id: string; subject: string; status: string; body_sealed: Buffer | null }[]>`
    select kind, recipient, recipient_user_id, subject, status, body_sealed from email_outbox
     where ref_type = 'ladder_challenge' and ref_id = ${fixtureId} ${kind === undefined ? sql`` : sql`and kind = ${kind}`} order by created_at, recipient`;
  // A newer mail to the same person about the same match replaces an unsent one, whose body goes with it.
  return rows.map(({ body_sealed, ...row }) => ({ ...row, text: body_sealed === null ? "" : openBody(body_sealed).text }));
}
const emails = (r: MailLadder, ...rungs: number[]) => rungs.flatMap((rung) => r.users[rung - 1]!.map((u) => u.email)).sort();
const order = async (r: MailLadder) => (await organiserLadder(r.auth, r.stageId)).rungs.map((e) => String(r.ids.indexOf(e.entrant_id) + 1)).join("");
const statusOf = async (fixtureId: string) => (await sql<{ status: string; closed: boolean }[]>`select status, closed_at is not null as closed from ladder_challenges where fixture_id = ${fixtureId}`)[0];
/** The reply date of these challenges passed a minute ago, and whoever was told of one was told three days before now. */
const replyDatePassed = (...fixtureIds: string[]) => sql`
  update ladder_challenges set reply_due_at = now() - interval '1 minute', told_at = told_at - interval '3 days' where fixture_id = any(${fixtureIds}::uuid[])`;
/** Nobody's account is linked to the player on `rung`; returns the way back, by which they claim their profile again. */
async function unlink(r: MailLadder, rung: number): Promise<() => Promise<void>> {
  const user = r.users[rung - 1]![0]!.id;
  const [person] = await sql<{ id: string }[]>`update persons set user_id = null where user_id = ${user} returning id`;
  return async () => void (await sql`update persons set user_id = ${user} where id = ${person!.id}`);
}
const queueOf = async (r: MailLadder) => (await ladderQueue(r.auth, r.stageId)).items;
/** The one open challenge of the player on `rung`, as their own page reads it. */
const decides = async (r: MailLadder, rung: number) => (await myLadders(r.users[rung - 1]![0]!.id)).ladders[0]!.challenges[0];
const pass = (r: MailLadder) => sweepLadderDeadlines({ onlyStages: [r.stageId] });
const QUIET = { checked: 0, confirmed: 0, walkovers: 0, reminded: 0, skipped: { not_started: 0, scored: 0, nobody_to_answer: 0, moved_on: 0 }, failed: 0, deferred: 0 };

describe.skipIf(!HAS_DB)("W7b PR 2: the mails a challenge owes", () => {
  it("challenged and reported go to both players of the other pair, a dispute to the organiser, each once and in its reader's words", async () => {
    const r = await seedMailLadder({ people: 2, youth: true });
    await sql`update users set locale = 'es' where id = ${r.users[1]![0]!.id}`;
    const fixtureId = await reportedChallenge(r);

    const challenged = await mails(fixtureId, "ladder_challenged");
    expect(challenged.map((m) => [m.recipient, m.status]).sort()).toEqual(emails(r, 2).map((to) => [to, "queued"]));
    // A youth division: the other side is named as the public page names them, the reader's own as entered.
    const [spanish, english] = [0, 1].map((n) => challenged.find((m) => m.recipient_user_id === r.users[1]![n]!.id)!);
    expect(spanish!.subject).toBe("Dee F. te ha retado");
    expect(english!.subject).toBe("Dee F. has challenged you");
    expect(english!.text).toContain("Dee F. against Ben Two");
    expect(english!.text).toMatch(/https?:\/\/\S+\/me\?tab=ladders$/);

    const reported = await mails(fixtureId, "ladder_result_reported");
    expect(reported.map((m) => m.recipient).sort()).toEqual(emails(r, 2));
    const asked = reported.find((m) => m.recipient_user_id === r.users[1]![1]!.id)!;
    expect(asked.text).toContain("it counts by itself after 48 hours");
    expect(asked.text).toContain("21 — 11\nWinner: Dee F.");
    expect(await mails(fixtureId, "ladder_result_disputed")).toEqual([]);

    await disputeResult(r.users[1]![1]!.id, fixtureId, REPORTED, "It was 21-19 to us");
    const disputed = await mails(fixtureId, "ladder_result_disputed");
    expect(disputed.map((m) => m.recipient_user_id)).toEqual([r.auth.userId]);
    expect(disputed[0]!.subject).toBe("A result needs your decision: Dee Four against Ben Two");
    expect(disputed[0]!.text).toContain("Dee Four entered a result in " + r.divisionName + ", and Ben Two says it is wrong.");
    expect(disputed[0]!.text).toContain("Their note: It was 21-19 to us");
    expect(disputed[0]!.text).toMatch(/\/o\/\S+\/c\/\S+\/d\/open\?tab=fixtures$/);
    expect((await mails(fixtureId)).length, "two, two and one").toBe(5);
  }, 60_000);

  it("a changed score is told to the other side in a mail of its own", async () => {
    const r = await seedMailLadder();
    const fixtureId = await reportedChallenge(r);
    const four = r.users[3]![0]!.id;
    await reportResult(four, fixtureId, { kind: "totals", home: 11, away: 21 }, { kind: "totals", home: 21, away: 11 });
    const told = await mails(fixtureId, "ladder_result_reported");
    expect(told.map((m) => [m.recipient, m.status]), "the first had not left yet").toEqual([
      [r.users[1]![0]!.email, "replaced"],
      [r.users[1]![0]!.email, "queued"],
    ]);
    expect(told[1]!.subject).toBe("The result has changed: Dee Four against Ben Two");
    expect(told[1]!.text).toContain(`Dee Four has changed the result of your match in ${r.divisionName}.`);
    expect(told[1]!.text).toContain("11 — 21\nWinner: Ben Two");

    await reportResult(four, fixtureId, { kind: "totals", home: 11, away: 21 }, { kind: "totals", home: 11, away: 21 });
    expect((await mails(fixtureId, "ladder_result_reported")).length, "the same score again is no change").toBe(2);
  }, 60_000);
});

describe.skipIf(!HAS_DB)("W7b PR 2: the dates of a challenge", () => {
  it("RB7-D10: a reported result nobody answers counts after 48 hours, once, by nobody", async () => {
    const r = await seedMailLadder();
    const fixtureId = await reportedChallenge(r);
    await sql`update ladder_challenges set reported_at = now() - interval '47 hours' where fixture_id = ${fixtureId}`;
    expect(await pass(r), "an hour early").toEqual(QUIET);

    await sql`update ladder_challenges set reported_at = now() - interval '48 hours' where fixture_id = ${fixtureId}`;
    expect(await pass(r)).toEqual({ ...QUIET, checked: 1, confirmed: 1 });
    expect(await statusOf(fixtureId)).toEqual({ status: "played", closed: true });
    expect(await order(r), "RB7-D1: rung 4 won and takes rung 2").toBe("1423");
    expect(new Set((await sql<{ recorded_by: string | null }[]>`select recorded_by from score_events where fixture_id = ${fixtureId}`).map((e) => e.recorded_by))).toEqual(new Set([null]));
    expect(await pass(r), "once").toEqual(QUIET);
  }, 60_000);

  it("a reported result nobody on the other side can answer is left to the organiser, however old", async () => {
    const r = await seedMailLadder();
    const fixtureId = await reportedChallenge(r);
    await unlink(r, 2);
    await sql`update ladder_challenges set reported_at = now() - interval '49 hours' where fixture_id = ${fixtureId}`;
    expect(await pass(r)).toEqual({ ...QUIET, checked: 1, skipped: { ...QUIET.skipped, nobody_to_answer: 1 } });
    expect(await statusOf(fixtureId)).toEqual({ status: "accepted", closed: false });
    expect(await order(r)).toBe("1234");
  }, 60_000);

  it("a result reported while the other player had no account stays the organiser's, also once that player has one", async () => {
    const r = await seedMailLadder();
    const claim = await unlink(r, 2);
    const fixtureId = await sendChallenge(r, 4, 2);
    await acceptChallengeAsOrganiser(r.auth, r.stageId, fixtureId);
    await reportResult(r.users[3]![0]!.id, fixtureId, { kind: "totals", home: 21, away: 11 });
    await sql`update ladder_challenges set reported_at = now() - interval '49 hours' where fixture_id = ${fixtureId}`;
    await claim();

    expect(await pass(r)).toEqual({ ...QUIET, checked: 1, skipped: { ...QUIET.skipped, nobody_to_answer: 1 } });
    expect(await statusOf(fixtureId)).toEqual({ status: "accepted", closed: false });
    expect(await order(r)).toBe("1234");
    expect(await queueOf(r)).toMatchObject([{ fixture_id: fixtureId, reason: "nobody_to_answer", report: { counts_at: null } }]);
    const [seen] = (await myLadders(r.users[1]![0]!.id)).ladders[0]!.challenges;
    expect(seen, "player 2 is promised no time, and may still answer").toMatchObject({ report: { counts_at: null }, can: { answer: true } });

    // A changed score is a new report: player 2 can be asked about this one.
    await reportResult(r.users[3]![0]!.id, fixtureId, { kind: "totals", home: 21, away: 15 }, { kind: "totals", home: 21, away: 11 });
    expect(await decides(r, 2)).toMatchObject({ report: { counts_at: expect.any(String) }, can: { answer: true } });
    expect(await queueOf(r)).toEqual([]);
  }, 60_000);

  it("a reported result that could not be recorded reaches the organiser two hours after it should have counted", async () => {
    const r = await seedMailLadder();
    const fixtureId = await reportedChallenge(r);
    // Events that no longer end the match, as when its line-up has changed since.
    await sql`
      update ladder_challenges set reported_at = now() - interval '49 hours', reported_result = jsonb_set(reported_result, '{events}', '[{"type": "core.start", "payload": {}}]')
       where fixture_id = ${fixtureId}`;
    expect(await pass(r)).toEqual({ ...QUIET, checked: 1, failed: 1 });
    expect(await queueOf(r), "the next hour may do it").toEqual([]);
    await sql`update ladder_challenges set reported_at = now() - interval '50 hours' where fixture_id = ${fixtureId}`;
    expect(await queueOf(r)).toMatchObject([{ fixture_id: fixtureId, reason: "overdue", report: { headline: "21 — 11", disputed_at: null } }]);
  }, 60_000);

  it("a player nobody told in time loses no walkover: it waits for the organiser, and the player can still accept", async () => {
    const r = await seedMailLadder();
    const claims = [await unlink(r, 2), await unlink(r, 1)];
    const untold = await sendChallenge(r, 4, 2);
    const reminded = await sendChallenge(r, 3, 1);
    expect(await mails(untold)).toEqual([]);
    // Player 1 claims their profile the day before the last day to reply, and the reminder tells them.
    await claims[1]!();
    await sql`update ladder_challenges set issued_at = now() - interval '2 days', reply_due_at = now() + interval '38 hours' where fixture_id = ${reminded}`;
    expect(await pass(r)).toEqual({ ...QUIET, checked: 1, reminded: 1 });

    // Player 2 claims theirs once the date has passed.
    await replyDatePassed(untold, reminded);
    await claims[0]!();
    const toldBefore = (hours: number) => sql`
      update ladder_challenges set told_at = reply_due_at - make_interval(hours => ${hours}) where fixture_id = ${reminded} and told_at is not null`;
    await toldBefore(23);
    expect(await pass(r), "player 1 had less than a day").toEqual({ ...QUIET, checked: 2, skipped: { ...QUIET.skipped, nobody_to_answer: 2 } });
    await toldBefore(25);
    expect(await pass(r)).toEqual({ ...QUIET, checked: 2, walkovers: 1, skipped: { ...QUIET.skipped, nobody_to_answer: 1 } });
    expect(await statusOf(reminded)).toEqual({ status: "walkover", closed: true });
    expect(await statusOf(untold)).toEqual({ status: "open", closed: false });
    expect(await decides(r, 2), "player 2 reads that the organiser decides, and may still accept").toMatchObject({ organiser_decides: true, can: { accept: true } });
    expect(await decides(r, 4), "and so does who sent it").toMatchObject({ fixture_id: untold, organiser_decides: true });
    expect(await queueOf(r)).toMatchObject([{ fixture_id: untold, reason: "no_reply", opponent: { name: "Ben Two" }, reply_due_at: expect.any(String), play_due_at: null, report: null }]);

    await acceptChallenge(r.users[1]![0]!.id, untold);
    expect(await statusOf(untold)).toEqual({ status: "accepted", closed: false });
    expect(await queueOf(r)).toEqual([]);
  }, 60_000);

  it("RB7-D16: a challenge nobody accepts is a walkover once the reply date is past, and the organiser can take it back", async () => {
    const r = await seedMailLadder();
    const fixtureId = await sendChallenge(r, 4, 2);
    expect(await pass(r), "3 days to reply").toEqual(QUIET);

    // Nobody is linked to the player on rung 1, so nobody could have accepted for them: their challenge waits for the organiser.
    const unlinked = await sendChallenge(r, 3, 1);
    await unlink(r, 1);
    await replyDatePassed(fixtureId, unlinked);
    expect(await decides(r, 2), "past the date, and the walkover is still to come").toMatchObject({ fixture_id: fixtureId, organiser_decides: false });
    expect(await pass(r)).toEqual({ ...QUIET, checked: 2, walkovers: 1, skipped: { ...QUIET.skipped, nobody_to_answer: 1 } });
    expect(await statusOf(fixtureId)).toEqual({ status: "walkover", closed: true });
    expect(await statusOf(unlinked)).toEqual({ status: "open", closed: false });
    expect(await order(r), "the challenger wins and takes the rung").toBe("1423");
    const [match] = await sql<{ status: string; outcome: { winner: string } }[]>`select status, outcome from fixtures where id = ${fixtureId}`;
    expect(match).toMatchObject({ status: "forfeited", outcome: { winner: r.ids[3] } });

    // The organiser takes it back: the challenge is open again, and the next hour leaves it to them.
    const [forfeit] = await sql<{ id: string; seq: number }[]>`select id, seq from score_events where fixture_id = ${fixtureId}`;
    await scoreEvent(r.auth, fixtureId, { expected_seq: forfeit!.seq, type: "core.void", payload: { event_id: forfeit!.id } } as never);
    expect(await statusOf(fixtureId)).toEqual({ status: "open", closed: false });
    expect(await order(r)).toBe("1234");
    expect(await pass(r)).toEqual({ ...QUIET, checked: 2, skipped: { ...QUIET.skipped, scored: 1, nobody_to_answer: 1 } });
    expect(await statusOf(fixtureId)).toEqual({ status: "open", closed: false });
  }, 60_000);

  it("RB7-D16, D17: one reminder the day before the reply is due, to the player challenged, and one two days before the match must be played, to both", async () => {
    const r = await seedMailLadder();
    const fixtureId = await sendChallenge(r, 4, 2);
    // A deadline is the last moment of a day, so 39 hours before it is nine in the morning of the day before.
    const replyIn = (hours: number) => sql`
      update ladder_challenges set issued_at = now() - interval '2 days', reply_due_at = now() + make_interval(hours => ${hours}) where fixture_id = ${fixtureId}`;
    await replyIn(40);
    expect(await pass(r)).toEqual(QUIET);
    await replyIn(38);
    const claim = await unlink(r, 2);
    expect(await pass(r), "nobody to remind yet").toEqual({ ...QUIET, checked: 1, skipped: { ...QUIET.skipped, nobody_to_answer: 1 } });
    await claim();
    expect(await pass(r)).toEqual({ ...QUIET, checked: 1, reminded: 1 });
    expect(await pass(r), "once").toEqual(QUIET);
    expect((await mails(fixtureId, "ladder_deadline_near")).map((m) => [m.recipient, m.subject])).toEqual([[emails(r, 2)[0], "Reminder: Dee Four is waiting for your answer"]]);

    await acceptChallenge(r.users[1]![0]!.id, fixtureId);
    const playIn = (hours: number) => sql`
      update ladder_challenges set accepted_at = now() - interval '5 days', play_due_at = now() + make_interval(hours => ${hours}) where fixture_id = ${fixtureId}`;
    await playIn(64);
    expect(await pass(r)).toEqual(QUIET);
    await playIn(62);
    expect(await pass(r)).toEqual({ ...QUIET, checked: 1, reminded: 2 });
    expect(await pass(r), "once").toEqual(QUIET);
    const play = (await mails(fixtureId, "ladder_deadline_near")).slice(1);
    expect(play.map((m) => m.recipient).sort()).toEqual(emails(r, 2, 4));
    expect(play.find((m) => m.recipient === emails(r, 4)[0])!.subject).toMatch(/^Reminder: play Ben Two by \w+day \d+ \w+$/);
    expect(await statusOf(fixtureId)).toEqual({ status: "accepted", closed: false });
  }, 60_000);
});
