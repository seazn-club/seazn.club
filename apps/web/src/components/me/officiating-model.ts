// What /me's Officiating tab shows and where (option B, owner 2026-12-23): one entry for each match with every role the reader holds
// on it, the next one first, then what needs an answer, what was accepted and what was declined, day by day. Pure and client-safe.
// Every day here is the VENUE's: the organiser's own blocked-day check (`schedule/conflicts.ts`) reads the match's day on that clock.
import { zonedDateInput } from "@/lib/zoned-datetime";
import type { MyOfficiatingAssignment, OfficiatingResponse } from "@/server/usecases/me-officiating";

/** One role on a match: its own answer, and after the match its own report. */
export type OfficiatingRole = Pick<
  MyOfficiatingAssignment,
  "fixture_official_id" | "role_key" | "response" | "report_status"
>;

export interface OfficiatingMatch
  extends Omit<MyOfficiatingAssignment, keyof OfficiatingRole | "official_id" | "decline_reason" | "responded_at"> {
  /** The match's day at its venue, YYYY-MM-DD; null while it has no date. */
  day: string | null;
  roles: OfficiatingRole[];
}

export interface DayGroup {
  day: string | null;
  matches: OfficiatingMatch[];
}

/** The day it is at a venue. */
const dayAt = (instant: string | number, tz: string | null): string => zonedDateInput(instant, tz ?? "UTC");

/** The rows, one for each role, as matches: in the order given, each match with its roles. */
export function matchesOf(rows: readonly MyOfficiatingAssignment[]): OfficiatingMatch[] {
  const matches = new Map<string, OfficiatingMatch>();
  for (const row of rows) {
    const { fixture_official_id, role_key, response, report_status, ...match } = row;
    const role = { fixture_official_id, role_key, response, report_status };
    const known = matches.get(row.fixture_id);
    if (known) known.roles.push(role);
    else {
      const day = row.scheduled_at === null ? null : dayAt(row.scheduled_at, row.venue_tz);
      matches.set(row.fixture_id, { ...match, day, roles: [role] });
    }
  }
  return [...matches.values()];
}

export const rolesThat = (m: OfficiatingMatch, response: OfficiatingResponse): string[] =>
  m.roles.filter((r) => r.response === response).map((r) => r.role_key);

const has = (m: OfficiatingMatch, response: OfficiatingResponse) => m.roles.some((r) => r.response === response);
const startOf = (m: OfficiatingMatch) => (m.scheduled_at === null ? null : new Date(m.scheduled_at).getTime());

/** One role still waiting makes the whole match need an answer; otherwise one accepted role makes it theirs. */
export function standingOf(m: OfficiatingMatch): OfficiatingResponse {
  if (has(m, "pending")) return "pending";
  return has(m, "accepted") ? "accepted" : "declined";
}

/** How long a match whose start has passed is still taken to be about to begin. After that it is one nobody closed, and must not
 *  stand in the way of the next. */
const LATE_MS = 2 * 60 * 60_000;

/** Its start is ahead, or passed less than two hours ago. */
const isStillToCome = (m: OfficiatingMatch, now: number) => (startOf(m) ?? -Infinity) > now - LATE_MS;
const isLate = (m: OfficiatingMatch, now: number) => isStillToCome(m, now) && startOf(m)! <= now;

/** Its day, at its venue. */
export const isToday = (m: OfficiatingMatch, now: number): boolean => m.day === dayAt(now, m.venue_tz);

/** The match to put first: an accepted one being played, then one of today's held for a decision, then the earliest still to come,
 *  which is one running late before any whose start is ahead. A match in play that nobody has scored for a day (`live_stale`) and
 *  one held since an earlier day are no longer what comes next: they stay under Accepted. */
function nextOf(accepted: readonly OfficiatingMatch[], now: number): OfficiatingMatch | null {
  const open =
    accepted.find((m) => m.fixture_status === "in_play" && !m.live_stale) ??
    accepted.find((m) => m.fixture_status === "needs_decision" && isToday(m, now));
  if (open) return open;
  const toCome = accepted.filter((m) => m.fixture_status === "scheduled" && isStillToCome(m, now));
  return toCome.reduce<OfficiatingMatch | null>((first, m) => (first && startOf(first)! <= startOf(m)! ? first : m), null);
}

/** Day by day, the ones with no date last. */
function byDay(matches: readonly OfficiatingMatch[]): DayGroup[] {
  const days = new Map<string | null, OfficiatingMatch[]>();
  for (const m of matches) days.set(m.day, [...(days.get(m.day) ?? []), m]);
  return [...days]
    .map(([day, of]) => ({ day, matches: of }))
    .sort((a, b) => (a.day === null ? 1 : b.day === null ? -1 : a.day.localeCompare(b.day)));
}

export function officiatingSections(matches: readonly OfficiatingMatch[], now: number) {
  const that = (standing: OfficiatingResponse) => matches.filter((m) => standingOf(m) === standing);
  const next = nextOf(that("accepted"), now);
  return {
    next,
    waiting: byDay(that("pending")),
    waitingCount: that("pending").length,
    accepted: byDay(that("accepted").filter((m) => m !== next)),
    declined: byDay(that("declined")),
  };
}

/** Scoring is offered on the match's own day at its venue, while it runs late (past midnight too), and while it is being played. */
export const isScoringTime = (m: OfficiatingMatch, now: number): boolean =>
  m.fixture_status === "in_play" || (m.fixture_status === "scheduled" && (isToday(m, now) || isLate(m, now)));

/** A declined role can be accepted again until the start, and only once no other role waits: an answer goes to the waiting ones. */
export const canTakeBack = (m: OfficiatingMatch, now: number): boolean =>
  !has(m, "pending") && has(m, "declined") && (startOf(m) ?? Infinity) > now;

/** The rows after an answer the server gave, by its own rule (`setMyOfficiatingResponse`): it goes to the roles still waiting, and with
 *  none waiting an accept takes the declined ones back. */
export function withAnswer(
  rows: readonly MyOfficiatingAssignment[],
  fixtureId: string,
  answer: OfficiatingResponse,
): MyOfficiatingAssignment[] {
  const from = rows.some((r) => r.fixture_id === fixtureId && r.response === "pending") ? "pending" : "declined";
  return rows.map((r) => (r.fixture_id === fixtureId && r.response === from ? { ...r, response: answer } : r));
}
