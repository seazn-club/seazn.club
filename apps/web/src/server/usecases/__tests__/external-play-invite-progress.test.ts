// The progress of a round's invites (Match Day's Open round pop-up), against a real database and through the product's own producers: the real
// `openRound`, resend and check-in extension write and send the emails, the real outbox worker finishes them, and only the provider's answer
// is ours. Every count below is worked out from the round the test seeds (two players a board), never read back from the read under test.
//
// Single-sport by construction: online play exists only for `boardgame` (guard.ts).
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeliverMessage } from "@/server/email-outbox/transport";
import { stubOutboxEnv, type InviteMail } from "@/server/usecases/__tests__/_invite-mail";

/** `daily`: the provider answers every send 429 `daily_quota_exceeded`. */
const mail = vi.hoisted(() => ({
  sent: [], fail: new Set<string>(), rateLimit: new Set<string>(), holdFirst: null, daily: false,
}) as InviteMail & { rateLimit: Set<string>; daily: boolean });
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  const h = await import("@/server/usecases/__tests__/_invite-mail");
  return { ...actual, externalPlayInviteEmail: h.renderInviteForTest };
});
vi.mock("@/server/email-outbox/transport", async () => {
  const h = await import("@/server/usecases/__tests__/_invite-mail");
  return {
    deliver: (msg: DeliverMessage) =>
      mail.daily
        ? Promise.resolve({ ok: false as const, reason: "http" as const, status: 429, errorName: "daily_quota_exceeded", detail: "limit" })
        : h.deliverForTest(mail, msg),
  };
});
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));

import { sql } from "@/lib/db";
import { DELAYED_AFTER_MS } from "@/lib/invite-progress";
import { CHECKIN_BATCH_GAP_MS, CHECKIN_BATCH_SIZE, CHECKIN_EXTEND_STEP_MS } from "@/server/external-play/window";
import { applyProviderEvent } from "@/server/email-outbox/provider-events";
import { runOutboxTick } from "@/server/email-outbox/worker";
import { extendRoundCheckin } from "../external-play/checkin-extend";
import { inviteProgress } from "../external-play/invite-progress";
import { resendExternalPlayNotice } from "../external-play/invite";
import { openRound } from "../external-play/open-round";
import { stampFixtureCheckIn } from "../me";
import { seedOnlineChessRound, seedOnlineChessRoundWithRankedBoard, type SeedOnlineChessRoundResult } from "./_external-play-seed";

const HAS_DB = !!process.env.DATABASE_URL;
const ORIGIN = "https://seazn.test";

beforeEach(() => {
  stubOutboxEnv();
  mail.sent.length = 0;
  mail.fail.clear();
  mail.rateLimit.clear();
  mail.holdFirst = null;
  mail.daily = false;
});
afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

type Round = Pick<SeedOnlineChessRoundResult, "stageId" | "roundNo" | "owner" | "ownerUserId">;
const press = (r: Round, now: Date = new Date()) => openRound({ stageId: r.stageId, roundNo: r.roundNo, actorUserId: r.ownerUserId }, { now });
const read = (r: Round, now: Date = new Date()) => inviteProgress(r.owner, { stageId: r.stageId, roundNo: r.roundNo }, { now });
const counts = (p: Awaited<ReturnType<typeof read>>) => ({ total: p.total, sent: p.sent, failed: p.failed, left: p.left });
const addresses = (r: Pick<SeedOnlineChessRoundResult, "boards">) => r.boards.flatMap((b) => [b.home.email, b.away.email]);

type Row = { id: string; status: string };
const rowsOf = (fixtureIds: string[]) =>
  sql<Row[]>`select id, status from email_outbox where kind = 'chess_invite' and split_part(ref_id, ':', 1) = any(${fixtureIds}) order by created_at, id`;
/** The real worker over this round's waiting emails, once they are old enough for it (it leaves a fresh row to the request that wrote it). */
async function worker(fixtureIds: string[]): Promise<void> {
  const ids = (await rowsOf(fixtureIds)).filter((x) => x.status === "queued").map((x) => x.id);
  await sql`update email_outbox set created_at = created_at - interval '1 minute', next_attempt_at = now() - interval '1 second' where id = any(${ids}::uuid[])`;
  await runOutboxTick({ onlyIds: ids, sleep: async () => undefined });
}

/** The provider's own bounce event for the last email it took to this address. */
async function bounce(address: string): Promise<void> {
  const [row] = await sql<{ provider_id: string }[]>`
    select provider_id from email_outbox where kind = 'chess_invite' and recipient = ${address.toLowerCase()} and provider_id is not null order by created_at desc, id desc limit 1`;
  expect(await applyProviderEvent("email.bounced", { email_id: row!.provider_id }), `${address} bounced`).toBe("moved");
}

describe.skipIf(!HAS_DB)("inviteProgress - one press, from the first waiting email to the last sent", () => {
  it("reads waiting while the open is still sending, part sent after it, and finished once the worker is done", async () => {
    const r = await seedOnlineChessRound({ fixtures: 2 });
    const ids = r.boards.map((b) => b.fixtureId);
    expect(await read(r), "nothing pressed yet").toMatchObject({ pressedAt: null, total: 0, left: 0, groups: [] });

    // The first email waits at the provider, and the third is refused: the request's own sending stops there.
    let release = () => {};
    let atProvider = () => {};
    const reached = new Promise<void>((ok) => (atProvider = ok));
    mail.holdFirst = { to: r.boards[0]!.home.email, gate: new Promise<void>((ok) => (release = ok)), reached: () => atProvider() };
    mail.rateLimit.add(r.boards[1]!.home.email);
    const now = new Date();
    const answer = press(r, now);
    await reached;

    const waiting = await read(r);
    expect(counts(waiting), "two boards, four players, none sent").toEqual({ total: 4, sent: 0, failed: 0, left: 4 });
    expect(waiting).toMatchObject({ pressedAt: now.toISOString(), opening: true, dailyLimit: false, problems: [] });
    expect(waiting.groups.map((g) => [g.fromBoard, g.toBoard, g.total, g.sent, g.state])).toEqual([[1, 2, 4, 0, "sending"]]);

    release();
    expect(await answer).toMatchObject({ opened: true, invited: 2, retrying: 2 });
    const part = await read(r);
    expect(counts(part), "the first board's two are out").toEqual({ total: 4, sent: 2, failed: 0, left: 2 });
    expect(part).toMatchObject({ pressedAt: now.toISOString(), delayed: false, dailyLimit: false });
    expect((await read(r, new Date(Date.now() + DELAYED_AFTER_MS))).delayed, "nothing has gone for that long").toBe(true);
    expect(part.groups.map((g) => [g.total, g.sent, g.state])).toEqual([[4, 2, "sending"]]);

    mail.rateLimit.clear();
    await worker(ids);
    const done = await read(r);
    expect(counts(done)).toEqual({ total: 4, sent: 4, failed: 0, left: 0 });
    expect(done).toMatchObject({ msLeft: null, delayed: false, problems: [] });
    expect(done.groups.map((g) => g.state)).toEqual(["sent"]);
    expect(mail.sent.map((m) => m.to).sort(), "one email a player").toEqual(addresses(r).sort());
  });

  it("[extend-reader:invite-progress] a check-in extension replaces the emails still waiting: the same players are counted, on the later deadline", async () => {
    const r = await seedOnlineChessRound({ fixtures: 2 });
    for (const to of addresses(r)) mail.rateLimit.add(to);
    await press(r);
    const before = await read(r);
    expect(counts(before)).toEqual({ total: 4, sent: 0, failed: 0, left: 4 });

    await extendRoundCheckin(r.owner, { stageId: r.stageId, roundNo: r.roundNo }, { publish: async () => {} });
    const rows = await rowsOf(r.boards.map((b) => b.fixtureId));
    expect(rows.filter((x) => x.status === "replaced").length, "premise: every waiting email was replaced by a fresh one").toBe(4);
    const after = await read(r);
    expect(counts(after), "players, not rows").toEqual({ total: 4, sent: 0, failed: 0, left: 4 });
    expect(after.pressedAt, "and it is still the same press").toBe(before.pressedAt);
    expect(Date.parse(after.groups[0]!.closesAt) - Date.parse(before.groups[0]!.closesAt)).toBe(CHECKIN_EXTEND_STEP_MS);
  });

  it("the provider's daily limit is named as that, and only that", async () => {
    const r = await seedOnlineChessRound({ fixtures: 1 });
    mail.daily = true;
    await press(r);
    const p = await read(r);
    expect(counts(p)).toEqual({ total: 2, sent: 0, failed: 0, left: 2 });
    expect(p).toMatchObject({ dailyLimit: true, delayed: false, msLeft: null });
    expect(p.groups.map((g) => g.state)).toEqual(["problem"]);
  });
});

describe.skipIf(!HAS_DB)("inviteProgress - which press", () => {
  it("a resend of one board repairs the press it belongs to; Invite again is a press of its own", async () => {
    const r = await seedOnlineChessRound({ fixtures: 2 });
    const refused = r.boards[1]!.home;
    mail.fail.add(refused.email);
    await press(r);
    const first = await read(r);
    expect(counts(first)).toEqual({ total: 4, sent: 3, failed: 1, left: 0 });
    expect(first.groups.map((g) => g.state)).toEqual(["problem"]);
    expect(first.problems).toEqual([{ kind: "not_delivered", fixtureId: r.boards[1]!.fixtureId, boardNo: 2, player: "P2W" }]);

    // Invite again: only the seat that was let go is owed one.
    await press(r);
    const again = await read(r);
    expect(counts(again), "the second press emailed one player, and he is refused again").toEqual({ total: 1, sent: 0, failed: 1, left: 0 });
    expect(again.opening, "the round was already open").toBe(false);
    expect(Date.parse(again.pressedAt!)).toBeGreaterThan(Date.parse(first.pressedAt!));

    // A player of the first press bounces only now, and their board is sent its invites again: they are no part of the second press.
    await bounce(r.boards[0]!.home.email);
    await resendExternalPlayNotice(r.owner, r.boards[0]!.fixtureId, ORIGIN);
    expect(counts(await read(r)), "board 1's two players are not added").toEqual(counts(again));

    // A resend of the board claims the empty seat on a stamp of its own. It is no press of the round's.
    mail.fail.clear();
    await resendExternalPlayNotice(r.owner, r.boards[1]!.fixtureId, ORIGIN);
    const repaired = await read(r);
    expect(repaired.pressedAt).toBe(again.pressedAt);
    expect(counts(repaired)).toEqual({ total: 1, sent: 1, failed: 0, left: 0 });
    expect(repaired.problems).toEqual([]);
  });
});

describe.skipIf(!HAS_DB)("inviteProgress - a corrected address", () => {
  it("is told by its own email, not by the one that bounced before it", async () => {
    const r = await seedOnlineChessRound({ fixtures: 1 });
    const player = r.boards[0]!.home;
    await press(r);
    await bounce(player.email);
    expect((await read(r)).problems.map((x) => [x.kind, x.player])).toEqual([["bounced", "P1W"]]);

    // The organiser corrects the address and invites again; this email is refused, and "check the address" would be the wrong advice.
    const corrected = `corrected-${randomUUID()}@test.local`;
    await sql`update users set email = ${corrected} where id = ${player.userId}`;
    mail.fail.add(corrected);
    await press(r);
    const p = await read(r);
    expect(counts(p)).toEqual({ total: 1, sent: 0, failed: 1, left: 0 });
    expect(p.problems.map((x) => [x.kind, x.player])).toEqual([["not_delivered", "P1W"]]);
  });
});

describe.skipIf(!HAS_DB)("inviteProgress - the check-in groups", () => {
  it("[reader:invite-progress] with cameras each group has its own opening, and a check-in counts only inside its own board's window", async () => {
    const r = await seedOnlineChessRoundWithRankedBoard({ cameraPolicy: "required" }, CHECKIN_BATCH_SIZE);
    const opened = new Date();
    await press(r, opened);
    // The same instant for both: the first group has opened, the second opens a minute after the press.
    const early = new Date(opened.getTime() + CHECKIN_BATCH_GAP_MS / 2);
    await stampFixtureCheckIn(r.boards[0]!.home.personId, r.boards[0]!.fixtureId, r.orgId, { at: early });
    await stampFixtureCheckIn(r.ranked.home.personId, r.ranked.fixtureId, r.orgId, { at: early });
    const p = await read(r);
    expect(p.groups.map((g) => [g.fromBoard, g.toBoard, g.total, g.here, g.players])).toEqual([
      [1, CHECKIN_BATCH_SIZE, 2, 1, 2],
      [CHECKIN_BATCH_SIZE + 1, CHECKIN_BATCH_SIZE + 1, 2, 0, 2],
    ]);
    expect(Date.parse(p.groups[1]!.opensAt)).toBe(opened.getTime() + CHECKIN_BATCH_GAP_MS);
    expect(Date.parse(p.groups[0]!.opensAt)).toBeLessThanOrEqual(opened.getTime());
  });

  it("without cameras the lines are still that many boards each, and they all open together", async () => {
    const r = await seedOnlineChessRoundWithRankedBoard({}, CHECKIN_BATCH_SIZE);
    await press(r);
    const p = await read(r);
    expect(p.groups.map((g) => [g.fromBoard, g.toBoard])).toEqual([[1, CHECKIN_BATCH_SIZE], [CHECKIN_BATCH_SIZE + 1, CHECKIN_BATCH_SIZE + 1]]);
    expect(p.groups[1]!.opensAt).toBe(p.groups[0]!.opensAt);
  });

  it("names the board that waits for a Lichess link, whose players were not emailed", async () => {
    const r = await seedOnlineChessRound({ fixtures: 2 });
    await sql`delete from user_external_accounts where user_id = ${r.boards[0]!.home.userId}`;
    await press(r);
    const p = await read(r);
    expect(counts(p), "board 2's two players only").toEqual({ total: 2, sent: 2, failed: 0, left: 0 });
    expect(p.problems).toEqual([{ kind: "lichess_unlinked", fixtureId: r.boards[0]!.fixtureId, boardNo: 1, player: null }]);
    expect(p.groups.map((g) => [g.fromBoard, g.toBoard, g.players]), "a board held for the organiser is not waited for").toEqual([[1, 2, 2]]);
  });
});
