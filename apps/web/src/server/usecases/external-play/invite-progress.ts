import "server-only";
// How far the newest press of a round's invites has got: what Match Day's Open round pop-up and the round panel's "Sending invites" line show. It
// reads only what the open and the mail worker have stored: the press's emails, the boards' check-in windows and who has checked in.
//
//  - A PRESS is what `openRound` wrote on the emails it queued (`meta.pressedAt`): an open, a re-open or "Invite n players". A resend of one
//    board is not one. The newest press of the round's current opening is the one read, together with any earlier one that still had emails to
//    send when it was made (`latestPressEmails`): the players of both, once each, or a second press would hide the emails still going out.
//  - Counts are PLAYERS: a seat of the press, told by its newest emails (`latestPressEmails`). An extension replaces the emails still
//    waiting and a resend writes another, and neither adds a player. `seatOutcome` says what a seat with several mailboxes comes to.
//  - An email past its own expiry will never go, so it counts as not delivered without waiting for the worker to say so: one still queued, and one
//    an attempt took and never finished (`sending`, its lease lapsed). So the last deadline ends every count.
//  - A player the round owes an invite and has none on file for is in no count, and is named (`not_invited`).
//
// `stage_round_opens` and `email_outbox` are SEALED, so both are read on the privileged client, with the caller's organisation in the
// statements (the route has proven the stage is that organisation's).
import { sql } from "@/lib/db";
import { DELAYED_AFTER_MS, inviteGroupState, sendingTimeLeftMs, type InviteProgress, type InviteProgressGroup, type InviteProgressProblem } from "@/lib/invite-progress";
import type { AuthCtx } from "@/server/api-v1/auth";
import { latestPressEmails, type PressEmailRow } from "@/server/email-outbox";
import type { OutboxStatus } from "@/server/email-outbox/constants";
import { whiteSideOfFold } from "@/server/external-play/colours";
import { boardExtraSql, boardRankSql, roundOpenAt, type RoundOpenRow } from "@/server/external-play/round-open";
import { isLinkHold } from "@/server/external-play/types";
import { batchOfRank, boardAnchor, checkInCounts, windowFor } from "@/server/external-play/window";
import { checkedInAtOfBoards } from "./check-ins";
import { loadSidesOfBoards, type Side, type SidePlayer } from "./guard";
import { seatOutcome } from "./invite";
import { isPlayableFixtureStatus } from "./preflight";
import { bridgeTakesInvites, CHESS_SEAT_REF_TYPE, chessSeatRef, seatStampBound, type Colour } from "./seat-stamp";

/** `last_error` of an email the provider refused for the day's quota (attempt.ts writes `http <status> <Resend's error name>`). */
const DAILY_QUOTA_ERROR = "http 429 daily_quota_exceeded";

const COLOURS: readonly Colour[] = ["white", "black"];

type BoardRow = {
  fixtureId: string;
  seq: number;
  rank: number;
  status: string;
  homeEntrantId: string | null;
  awayEntrantId: string | null;
  bridgeStatus: string | null;
  needsReason: string | null;
  challengeId: string | null;
  /** Which game of the match the row holds; null with no row. */
  gameNo: number | null;
  createSentAt: Date | null;
  roundOpenId: string | null;
  whiteEmailedAt: Date | null;
  blackEmailedAt: Date | null;
  whiteSide: Side | null;
  colorOfHome: string | null;
  extraMs: number;
};

const NO_PRESS: InviteProgress = {
  pressedAt: null, ageMs: 0, opening: false, total: 0, sent: 0, failed: 0, left: 0, msLeft: null, dailyLimit: false, delayed: false, groups: [], problems: [],
};

type SeatMail = { outcome: ReturnType<typeof seatOutcome>; bounced: boolean; started: boolean; sentAt: number | null; overQuota: boolean };

function seatMail(rows: readonly PressEmailRow[], now: Date): SeatMail {
  const past = (at: Date | null) => at !== null && at.getTime() <= now.getTime();
  const statuses = rows.map((r): OutboxStatus => (past(r.expiresAt) && (r.status === "queued" || (r.status === "sending" && past(r.leaseUntil))) ? "expired" : r.status));
  const sentAts = rows.flatMap((r) => (r.sentAt === null ? [] : [r.sentAt.getTime()]));
  const outcome = seatOutcome(statuses);
  return {
    outcome,
    bounced: statuses.includes("bounced"),
    started: rows.some((r) => r.attempts > 0),
    sentAt: sentAts.length === 0 ? null : Math.max(...sentAts),
    overQuota: outcome === "retrying" && rows.some((r) => r.lastError === DAILY_QUOTA_ERROR),
  };
}

export async function inviteProgress(
  auth: AuthCtx,
  a: { stageId: string; roundNo: number },
  deps: { now?: Date } = {},
): Promise<InviteProgress> {
  const open = await roundOpenAt(sql, a.stageId, a.roundNo);
  if (open === null) return NO_PRESS;
  const boards = await sql<BoardRow[]>`
    select f.id as "fixtureId", f.seq_in_round as "seq", ${boardRankSql(sql)} as "rank", f.status,
           f.home_entrant_id as "homeEntrantId", f.away_entrant_id as "awayEntrantId",
           ep.status as "bridgeStatus", ep.needs_reason as "needsReason", ep.challenge_id as "challengeId", ep.game_no as "gameNo", ep.create_sent_at as "createSentAt",
           ep.round_open_id as "roundOpenId", ep.white_emailed_at as "whiteEmailedAt", ep.black_emailed_at as "blackEmailedAt",
           ep.white_side as "whiteSide", ms.state->>'colorOfHome' as "colorOfHome", ${boardExtraSql(sql)} as "extraMs"
      from fixtures f
      left join fixture_external_play ep on ep.fixture_id = f.id
      left join match_states ms on ms.fixture_id = f.id
     where f.stage_id = ${a.stageId} and f.round_no = ${a.roundNo} and f.org_id = ${auth.orgId}
     order by f.seq_in_round, f.id`;
  const refs = boards.flatMap((b) => COLOURS.map((c) => chessSeatRef(b.fixtureId, c)));
  // Since the round's opening: an older press belongs to an opening that has been started again since, by a press that emailed nobody.
  const { pressedAt, firstPressedAt, rows } = await latestPressEmails(auth.orgId, "chess_invite", CHESS_SEAT_REF_TYPE, refs, open.roundOpenedAt);
  if (pressedAt === null || firstPressedAt === null) return NO_PRESS;

  const now = deps.now ?? new Date();
  const byRef = new Map<string, PressEmailRow[]>();
  for (const r of rows) byRef.set(r.refId, [...(byRef.get(r.refId) ?? []), r]);
  const mail = new Map([...byRef].map(([ref, list]) => [ref, seatMail(list, now)]));
  const seated = await seatedBoards(boards, open);

  const seats = [...mail.values()];
  const total = seats.length;
  const sent = seats.filter((s) => s.outcome === "invited").length;
  const failed = seats.filter((s) => s.outcome === "failed").length;
  const left = total - sent - failed;
  const accepted = seats.flatMap((s) => (s.sentAt === null ? [] : [s.sentAt]));
  const dailyLimit = seats.some((s) => s.overQuota);
  const lastMs = accepted.length === 0 ? null : Math.max(...accepted);
  const since = (iso: string) => Math.max(0, now.getTime() - Date.parse(iso));
  return {
    pressedAt,
    ageMs: since(pressedAt),
    opening: Date.parse(firstPressedAt) === open.roundOpenedAt.getTime(),
    total,
    sent,
    failed,
    left,
    msLeft: dailyLimit
      ? null
      : sendingTimeLeftMs({ ageMs: since(firstPressedAt), accepted: accepted.length, left, sinceLastMs: lastMs === null ? null : now.getTime() - lastMs }),
    dailyLimit,
    delayed: left > 0 && !dailyLimit && now.getTime() - (lastMs ?? Date.parse(firstPressedAt)) >= DELAYED_AFTER_MS,
    groups: groupsOf(seated, mail, dailyLimit),
    problems: seated.flatMap((b) => problemsOf(b, mail, open)),
  };
}

type Seated = { row: BoardRow; opensAt: Date; deadline: Date; players: Record<Colour, SidePlayer> | null; here: Record<Colour, boolean> };

/** Each board with its own window, its two players by colour and who of them has checked in. `players` is null for a row nobody plays (a bye, a
 *  withdrawn or decided board, a side still empty). */
async function seatedBoards(boards: readonly BoardRow[], open: RoundOpenRow): Promise<Seated[]> {
  const live = boards.filter(
    (b): b is BoardRow & { homeEntrantId: string; awayEntrantId: string } => isPlayableFixtureStatus(b.status) && b.homeEntrantId !== null && b.awayEntrantId !== null,
  );
  const [sides, checkedIn] = await Promise.all([loadSidesOfBoards(live), checkedInAtOfBoards(live.map((b) => b.fixtureId))]);
  const sidesOf = new Map(live.map((b, i) => [b.fixtureId, sides[i]!]));
  return boards.map((row) => {
    const anchor = boardAnchor(open.roundOpenedAt, row.rank, open.staggered, row.extraMs);
    const w = windowFor(anchor);
    const both = sidesOf.get(row.fixtureId);
    if (both === undefined) return { row, opensAt: w.opensAt, deadline: w.deadline, players: null, here: { white: false, black: false } };
    const whiteSide = row.whiteSide ?? whiteSideOfFold({ colorOfHome: row.colorOfHome });
    const players = whiteSide === "home" ? { white: both.home, black: both.away } : { white: both.away, black: both.home };
    const isHere = (p: SidePlayer) => p.personId !== null && checkInCounts(checkedIn.get(row.fixtureId)?.get(p.personId) ?? null, anchor);
    return { row, opensAt: w.opensAt, deadline: w.deadline, players, here: { white: isHere(players.white), black: isHere(players.black) } };
  });
}

/** The lines: `CHECKIN_BATCH_SIZE` boards each, by rank, which are the check-in groups of a round with cameras. A line the press emailed nobody
 *  of is left out ("Invite 2 players" shows the boards of those two). */
function groupsOf(boards: readonly Seated[], mail: ReadonlyMap<string, SeatMail>, stopped: boolean): InviteProgressGroup[] {
  const byLine = new Map<number, Seated[]>();
  for (const b of boards) byLine.set(batchOfRank(b.row.rank), [...(byLine.get(batchOfRank(b.row.rank)) ?? []), b]);
  return [...byLine.values()].flatMap((line) => {
    const seats = line.flatMap((b) => COLOURS.flatMap((c) => mail.get(chessSeatRef(b.row.fixtureId, c)) ?? []));
    if (seats.length === 0) return [];
    const total = seats.length;
    const sent = seats.filter((s) => s.outcome === "invited").length;
    const left = seats.filter((s) => s.outcome === "retrying").length;
    // A board held for the organiser is waiting for a decision, not for its players.
    const expected = line.filter((b) => b.players !== null && b.row.bridgeStatus !== "needs_organiser");
    return [
      {
        fromBoard: line[0]!.row.seq,
        toBoard: line[line.length - 1]!.row.seq,
        total,
        sent,
        state: inviteGroupState({ total, sent, left, started: seats.some((s) => s.started), stopped }),
        opensAt: new Date(Math.min(...line.map((b) => b.opensAt.getTime()))).toISOString(),
        closesAt: new Date(Math.max(...line.map((b) => b.deadline.getTime()))).toISOString(),
        here: expected.reduce((n, b) => n + COLOURS.filter((c) => b.here[c]).length, 0),
        players: expected.length * 2,
      },
    ];
  });
}

/** What the organiser has to put right on one board. A player who has already checked in needs no email, so a lost one is not named. */
function problemsOf(b: Seated, mail: ReadonlyMap<string, SeatMail>, open: RoundOpenRow): InviteProgressProblem[] {
  const { row, players } = b;
  if (players === null) return [];
  const at = { fixtureId: row.fixtureId, boardNo: row.seq, closesAt: b.deadline.toISOString() };
  // The board still takes an invite: no game is, or may be, behind it.
  const invitable = bridgeTakesInvites(
    row.bridgeStatus === null
      ? null
      : { status: row.bridgeStatus, challenge_id: row.challengeId, create_sent_at: row.createSentAt, game_no: row.gameNo ?? 1 },
  );
  if (row.bridgeStatus === "needs_organiser") return isLinkHold(row.needsReason) ? [{ kind: row.needsReason, ...at, player: null }] : [];
  return COLOURS.flatMap((c): InviteProgressProblem[] => {
    if (b.here[c]) return [];
    const seat = mail.get(chessSeatRef(row.fixtureId, c));
    const player = players[c].displayName;
    if (seat === undefined) return invitable && !seatStampBound(row, open.id, c) ? [{ kind: "not_invited", ...at, player }] : [];
    return seat.outcome === "failed" ? [{ kind: seat.bounced ? "bounced" : "not_delivered", ...at, player }] : [];
  });
}
