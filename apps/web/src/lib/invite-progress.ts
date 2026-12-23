// The progress of the newest press of a round's invites, with any earlier one it overtook: how many players' emails the provider has taken, how
// many are still waiting, and what went wrong. Counts are PLAYERS (the newest email of each seat), never outbox rows. The server read (usecases/external-play/invite-progress.ts)
// answers in these shapes, and Match Day's pop-up and round panel draw them; nothing here is a timer.
//
// Relative with `.ts`, not "@/…": api-v1/schemas/ imports this file (tsconfig.scripts.json, nodenext).

/** The state of a check-in group's emails. `problem`: every email that will go has gone and some did not arrive, or sending has stopped. */
export const INVITE_GROUP_STATES = ["waiting", "sending", "sent", "problem"] as const;
export type InviteGroupState = (typeof INVITE_GROUP_STATES)[number];

/** What stands between a board and its invite. `not_invited`: no email is on file for the player (it could not be written, they have no address, or
 *  the round has let the seat go since). The last two are the open's own link holds (`OPEN_ROUND_SKIP_REASONS`). */
export const INVITE_PROBLEM_KINDS = ["bounced", "not_delivered", "not_invited", "lichess_unlinked", "lichess_reconnect"] as const;
export type InviteProblemKind = (typeof INVITE_PROBLEM_KINDS)[number];

export type InviteProgressGroup = {
  /** Board numbers. A round without cameras has one check-in for every board; its lines are still this many boards each. */
  fromBoard: number;
  toBoard: number;
  /** Players of these boards the press emailed, and how many of those emails the provider took. */
  total: number;
  sent: number;
  state: InviteGroupState;
  /** The check-in window of these boards: the first opening and the last (extended) deadline. */
  opensAt: string;
  closesAt: string;
  /** Players who have checked in, of the players of these boards who can. */
  here: number;
  players: number;
};

export type InviteProgressProblem = {
  kind: InviteProblemKind;
  fixtureId: string;
  boardNo: number;
  /** Who the email was for; null for a link hold, which is the board's. */
  player: string | null;
  /** The board's own check-in deadline: after it, inviting the player again helps nobody. */
  closesAt: string;
};

export type InviteProgress = {
  /** The newest press, which these counts belong to, or null when the round has none on file. An earlier press that still had emails to send when
   *  this one was made is counted with it, each player once. */
  pressedAt: string | null;
  /** How long ago that press was, on the server's clock: a screen that has just pressed knows its own press by it without comparing clocks. */
  ageMs: number;
  /** The emails that opened the round (or opened it again) are among these, rather than only more players invited into a round already open. */
  opening: boolean;
  /** Players: `sent + failed + left = total`. */
  total: number;
  sent: number;
  failed: number;
  left: number;
  /** Time left at the pace so far, or null when there is no honest answer (`sendingTimeLeftMs`). */
  msLeft: number | null;
  /** The provider refused an email of this press for the day's limit, and players are still waiting. */
  dailyLimit: boolean;
  /** Emails are left and none has gone for a while, for any other reason (`DELAYED_AFTER_MS`). */
  delayed: boolean;
  groups: InviteProgressGroup[];
  problems: InviteProgressProblem[];
};

/** The state of one group. An empty group (`total` 0) has nothing to send and is never drawn; it reads `sent`. */
export function inviteGroupState(g: { total: number; sent: number; left: number; started: boolean; stopped: boolean }): InviteGroupState {
  if (g.left === 0) return g.sent === g.total ? "sent" : "problem";
  if (g.stopped) return "problem";
  return g.started ? "sending" : "waiting";
}

/** The first seconds of a press go at the request's own pace, far quicker than the mail worker's that follows: read too early, the time left is
 *  short and then goes up. */
export const PACE_SETTLES_MS = 30_000;
/** Nothing has moved for this long: the pace so far says nothing about what is left. */
export const PACE_STALE_MS = 60_000;
/** Nothing has moved for this long: say that some emails are delayed. Longer than the pause between two passes of the mail worker (one a
 *  minute), which is no delay, and a refusal the next pass puts right is none either. */
export const DELAYED_AFTER_MS = 90_000;

/** Time left = emails left at the average pace since the first press counted. Null while there is no pace to read: nothing sent yet, the press is too fresh,
 *  nothing has moved for a minute, or nothing is left. */
export function sendingTimeLeftMs(p: { ageMs: number; accepted: number; left: number; sinceLastMs: number | null }): number | null {
  if (p.left <= 0 || p.accepted <= 0 || p.sinceLastMs === null) return null;
  if (p.ageMs < PACE_SETTLES_MS || p.sinceLastMs >= PACE_STALE_MS) return null;
  return Math.round((p.left * p.ageMs) / p.accepted);
}
