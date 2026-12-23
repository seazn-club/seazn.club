// The state of the invites pop-up and of the round panel's "Sending invites" line (use-invite-progress.ts puts it on the network; the
// drawing is invite-progress.tsx). Pure: the clock is handed in. Rules:
//   P1 what is drawn is the newest READ of the server's stored rows; nothing here counts, guesses or moves a number by itself;
//   P2 a press stands the pop-up up by itself, once a read shows THAT press: the open answers only after its first seconds of sending, while its
//      emails are on file, and readable, from the moment it commits. The press is known by its age (`ageMs`, the server's own clock), never by
//      comparing two clocks, and at the latest by the first read asked for after the open answered;
//   P3 a press that wrote no email (refused, unpaid, already open, no board to invite) stands nothing up: the round's own notice is its answer. One
//      whose every email failed does stand up, to name who needs help;
//   P4 Close hides the pop-up and stops nothing. "Show progress" brings it back;
//   P5 reads go on only while a press is being looked for, the pop-up is up, or an email is still to go (`progressPollMs`).
import type { InviteProgress } from "@/lib/invite-progress";

export type InviteProgressUi = {
  /** The newest read, or null before the first. */
  progress: InviteProgress | null;
  /** The open this screen has sent and no read has shown yet. */
  press: { sentAt: number; answeredAt: number | null } | null;
  /** The pop-up is up. */
  open: boolean;
};

export type InviteProgressAction =
  /** The round on screen changed. */
  | { type: "reset" }
  | { type: "pressed"; at: number }
  /** The open answered. `emailed`: it put at least one email on file, whatever became of it. */
  | { type: "settled"; at: number; emailed: boolean }
  | { type: "read"; askedAt: number; at: number; progress: InviteProgress }
  /** The read was refused (signed out, no longer an organiser): there is nothing more to ask. */
  | { type: "refused" }
  | { type: "show" }
  | { type: "close" };

/** While the open is out and its emails are not on file yet. */
export const PRESS_POLL_MS = 1_000;
/** While the pop-up is up. */
export const OPEN_POLL_MS = 3_000;
/** While only the round panel's line is up. */
export const LINE_POLL_MS = 10_000;
/** The press is stamped here a moment after its request leaves, so its age may read a little longer than this screen's own wait. */
const PRESS_SLACK_MS = 1_000;

export function initialInviteProgress(): InviteProgressUi {
  return { progress: null, press: null, open: false };
}

export function inviteProgressUi(s: InviteProgressUi, a: InviteProgressAction): InviteProgressUi {
  switch (a.type) {
    case "reset":
    case "refused":
      return initialInviteProgress();
    case "pressed":
      return { ...s, press: { sentAt: a.at, answeredAt: null }, open: false };
    case "settled":
      if (s.press === null) return s;
      return { ...s, press: a.emailed ? { ...s.press, answeredAt: a.at } : null }; // P3
    case "read": {
      if (s.press === null) return { ...s, progress: a.progress };
      const { sentAt, answeredAt } = s.press;
      const afterAnswer = answeredAt !== null && a.askedAt >= answeredAt;
      const isPress = a.progress.pressedAt !== null && (afterAnswer || a.progress.ageMs <= a.at - sentAt + PRESS_SLACK_MS); // P2
      return { progress: a.progress, press: isPress || afterAnswer ? null : s.press, open: s.open || isPress };
    }
    case "show":
      return s.progress === null || s.open ? s : { ...s, open: true };
    case "close":
      return s.open ? { ...s, open: false } : s;
  }
}

/** How often to read, or null for not at all (P5). */
export function progressPollMs(s: InviteProgressUi): number | null {
  if (s.press !== null) return s.press.answeredAt === null ? PRESS_POLL_MS : OPEN_POLL_MS;
  if (s.open) return OPEN_POLL_MS;
  return s.progress !== null && s.progress.left > 0 ? LINE_POLL_MS : null;
}
