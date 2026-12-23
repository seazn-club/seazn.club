// The state of the invites pop-up and of the round panel's "Sending invites" line (use-invite-progress.ts puts it on the network; the
// drawing is invite-progress.tsx). Pure: the clock is handed in. Rules:
//   P1 what is drawn is the newest READ of the server's stored rows; nothing here counts, guesses or moves a number by itself;
//   P2 a press stands the pop-up up by itself, once a read shows THAT press: the open answers only after its first seconds of sending, while its
//      emails are on file, and readable, from the moment it commits. The press is known by its age (`ageMs`, the server's own clock), never by
//      comparing two clocks, and it is never the one read before the press. The first read asked for after the open answered ends the search:
//      what it finds, if not the press, is an older one, and the press put nothing on file;
//   P3 a press that wrote no email (refused, unpaid, already open, no board to invite) stands nothing up: the round's own notice is its answer. One
//      whose every email failed does stand up, to name who needs help;
//   P4 Close hides the pop-up and stops nothing. "Show progress" brings it back;
//   P5 reads go on only while a press is being looked for, an email is still to go, or the pop-up is up and a check-in still open
//      (`progressPollMs`). A pop-up over a press that is no longer on file closes;
//   P6 reads that fail (offline, a deploy) are asked for less often after a few in a row, and what is drawn is then called out of date
//      (`isStale`). They stop at the last check-in deadline, or for a press never seen, `PRESS_GIVE_UP_MS` after it, but never before what is
//      drawn is called out of date: one read cut off by a laptop's sleep must not leave old numbers looking live.
import type { InviteProgress } from "@/lib/invite-progress";

export type InviteProgressUi = {
  /** The newest read, or null before the first. */
  progress: InviteProgress | null;
  /** The open this screen has sent and no read has shown yet. */
  press: { sentAt: number; answeredAt: number | null; before: string | null } | null;
  /** The pop-up is up. */
  open: boolean;
  /** When the newest read came back, on this screen's clock. */
  readAt: number | null;
  /** Reads that have failed since then. */
  failures: number;
  /** They have failed until nothing was left to wait for: no more are asked for (P6). */
  over: boolean;
};

export type InviteProgressAction =
  /** The round on screen changed. */
  | { type: "reset" }
  | { type: "pressed"; at: number }
  /** The open answered. `emailed`: it put at least one email on file, whatever became of it. */
  | { type: "settled"; at: number; emailed: boolean }
  | { type: "read"; askedAt: number; at: number; progress: InviteProgress }
  /** The read did not come back (offline, a deploy). */
  | { type: "failed"; at: number }
  /** The read was refused (signed out, no longer an organiser): there is nothing more to ask. */
  | { type: "refused" }
  | { type: "show" }
  | { type: "close" };

/** While the open is out and its emails are not on file yet. */
export const PRESS_POLL_MS = 1_000;
/** While the pop-up is up. */
export const OPEN_POLL_MS = 3_000;
/** While only the round panel's line is up, or every email is out and only the check-ins still move. */
export const LINE_POLL_MS = 10_000;
/** Once this many reads in a row have failed: what is on screen is out of date, and the server is asked at the slower pace. */
export const STALE_AFTER_FAILURES = 3;
export const FAILING_POLL_MS = 30_000;
/** How long a press nobody has seen is looked for while every read fails. Its own request has long answered or been given up by then. */
export const PRESS_GIVE_UP_MS = 10 * 60_000;
/** The press is stamped here a moment after its request leaves, so its age may read a little longer than this screen's own wait. */
const PRESS_SLACK_MS = 1_000;

export function initialInviteProgress(): InviteProgressUi {
  return { progress: null, press: null, open: false, readAt: null, failures: 0, over: false };
}

/** The last check-in deadline of these groups, or null when there is none. */
function lastDeadline(p: InviteProgress): number | null {
  return p.groups.length === 0 ? null : Math.max(...p.groups.map((g) => Date.parse(g.closesAt)));
}

/** The server's clock when it answered. */
const serverNow = (p: InviteProgress): number => (p.pressedAt === null ? 0 : Date.parse(p.pressedAt) + p.ageMs);

/** Every check-in had closed when this was read, by the server's own clock: nothing in it will move again. */
function isFinal(p: InviteProgress): boolean {
  const last = lastDeadline(p);
  return last === null || serverNow(p) >= last;
}

/** Whether a press sent at `sentAt` (this screen's clock) is the one a read back at `at` found. `before`: the press on file before it. */
export function isPressOf(p: InviteProgress, a: { sentAt: number; at: number; before: string | null }): boolean {
  return p.pressedAt !== null && p.pressedAt !== a.before && p.ageMs <= a.at - a.sentAt + PRESS_SLACK_MS;
}

/** When failing reads are given up (P6), or null when none is being asked for. */
function giveUpAt(s: InviteProgressUi): number | null {
  if (s.press !== null) return s.press.sentAt + PRESS_GIVE_UP_MS;
  if (s.progress === null || s.readAt === null) return null;
  return s.readAt + ((lastDeadline(s.progress) ?? 0) - serverNow(s.progress));
}

export function inviteProgressUi(s: InviteProgressUi, a: InviteProgressAction): InviteProgressUi {
  switch (a.type) {
    case "reset":
    case "refused":
      return initialInviteProgress();
    case "pressed":
      return { ...s, press: { sentAt: a.at, answeredAt: null, before: s.progress?.pressedAt ?? null }, open: false, failures: 0, over: false };
    case "settled":
      if (s.press === null) return s;
      return { ...s, press: a.emailed ? { ...s.press, answeredAt: a.at } : null }; // P3
    case "read": {
      const read = { ...s, progress: a.progress, readAt: a.at, failures: 0, over: false };
      if (s.press === null) return { ...read, open: s.open && a.progress.total > 0 }; // P5
      const { sentAt, answeredAt, before } = s.press;
      const found = isPressOf(a.progress, { sentAt, at: a.at, before }); // P2
      return { ...read, press: found || (answeredAt !== null && a.askedAt >= answeredAt) ? null : s.press, open: found };
    }
    case "failed": {
      const until = giveUpAt(s);
      const failures = s.failures + 1;
      const over = failures >= STALE_AFTER_FAILURES && until !== null && a.at >= until;
      return { ...s, failures, over, press: over ? null : s.press };
    }
    case "show":
      return s.progress === null || s.open ? s : { ...s, open: true };
    case "close":
      return s.open ? { ...s, open: false } : s;
  }
}

/** What is on screen may be out of date (P6). */
export const isStale = (s: InviteProgressUi): boolean => s.failures >= STALE_AFTER_FAILURES;

/** How often to read, or null for not at all (P5, P6). */
export function progressPollMs(s: InviteProgressUi): number | null {
  if (s.over) return null;
  const pace = steadyPollMs(s);
  return pace === null || !isStale(s) ? pace : Math.max(pace, FAILING_POLL_MS);
}

function steadyPollMs(s: InviteProgressUi): number | null {
  if (s.press !== null) return s.press.answeredAt === null ? PRESS_POLL_MS : OPEN_POLL_MS;
  if (s.progress === null) return null;
  if (s.progress.left > 0) return s.open ? OPEN_POLL_MS : LINE_POLL_MS;
  return s.open && !isFinal(s.progress) ? LINE_POLL_MS : null;
}
