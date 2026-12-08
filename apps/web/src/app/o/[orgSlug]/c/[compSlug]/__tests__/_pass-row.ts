// The pass row a page reads on a visit (`readPassRowOnce`'s shape), for the page tests that stand the row in for the database. Not a test.
//
// A page now takes the pass's state and dates from ITS OWN read of this row (fix round 2), not from the provider the layout mounts, so a page
// test that wants "an ended pass" or "a closed competition" says so by the row. One builder, so the tests agree on what each state is.
import { PASS_WINDOW_DAYS } from "@/lib/event-pass-window";

export type PassRowKind = "none" | "closed" | "waiting" | "running" | "ended";

const DAY = 24 * 3_600_000;

/**
 * - `none`: a live competition that holds no pass.
 * - `closed`: a completed competition that never held one.
 * - `waiting` / `running` / `ended`: a pass whose clock has not started, began its first match 2 days ago, or stopped applying 4 days ago.
 */
export function passRowOf(kind: PassRowKind): Record<string, unknown> {
  const base = { pass_key: "event_pass", status: "live", org_tz: "UTC" };
  switch (kind) {
    case "waiting":
      return { ...base, pass_live: true, pass_started: false, pass_at: new Date(Date.now() + 87 * DAY) };
    case "running":
      return { ...base, pass_live: true, pass_started: true, pass_at: new Date(Date.now() - 2 * DAY + PASS_WINDOW_DAYS * DAY) };
    case "ended":
      return { ...base, pass_live: false, pass_started: true, pass_at: new Date(Date.now() - 4 * DAY) };
    case "none":
      return { ...base, pass_key: null, pass_live: null, pass_started: null, pass_at: null };
    case "closed":
      return { ...base, pass_key: null, status: "completed", pass_live: null, pass_started: null, pass_at: null };
  }
}
