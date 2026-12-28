import "server-only";
// /admin/quick-matches (owner 2026-11-12: "do we have admin panel to match created, used or not?" / "yes build the admin
// page"): the staff view of Quick Match usage, and staff's Delete. Two reads and the delete, each asking for staff ITSELF: a Next
// layout does not gate the segments under it (node_modules/next/dist/docs/01-app/02-guides/authentication.md; review fix 3 of PR
// #943), so the admin layout's requireStaff is not a door they may lean on.
//
// What the page may show, and what it never shows. A guest's home link IS the key to their match, so neither read selects
// the home token (its hash or its sealed envelope), the watch code (staff paste one in, and are shown none), a device link, the visitor key's hash, the address typed on the setup
// form, or who saved a match: only whether one did. Side names are guest-typed text and are returned as text; the page
// renders them through React, which escapes them.
//
// The states, one definition each:
//   - played: at least one STANDING point or result on any of the match's fixtures (controller ruling 2026-11-12, review I1):
//     an event of a sport's own type (`<sport>.*`: a rally, a goal, a chess result) that no `core.void` has taken back. The
//     kernel's types are never play, by the engine's own declaration (`CORE_EVENT_SCHEMAS`, the list `playRecorded` reads):
//     a Start alone is a guest who opened the pad and left, and a point taken back leaves nothing played. Two departures
//     from `playRecorded`, both the ruling's: no chess exception (its `startIsPlay`: a chess Start alone is not played here
//     either), and a sport event counts on any fixture, whatever its status: a match marked
//     Not played (plan 4) keeps its ledger (Put back restores it exactly as it was), so a point standing on it was played.
//     A bye's award is written onto its fixture with no event at all (bracket-seats.ts), so a knockout's day-one bye never
//     reads as played. With `playRecorded`, a sport event is play only AFTER a standing `core.start` on its own fixture
//     (ruling 112): a toss is a sport event written BEFORE the Start (tennis's "Who serves first?", S2-7; quick match
//     cricket's "Who won the toss?", decision log 2026-11-13), so a guest who answered the Start question and left did not
//     play either. A result is a sport event too (the deciding rally, a chess result), and nothing else decides a quick
//     match's real match: it has no organizer to settle or withdraw a side, and the one kernel result a scorer's pad sends
//     (a disqualifying sanction's forfeit) follows its sanction, a sport event. That premise is a guard: a row whose matches
//     are decided with no standing sport event is logged by id (`brokenPremise`).
//   - decided "x of y": the guest's own "{played} of {count}" (`playedOf`, quick-match-home.ts: non-bye fixtures, and the
//     settled ones among them), so staff and the guest never read two numbers for one match; with "· K not played" beside
//     it when matches were marked Not played (plan 4), the total staying the full count.
//   - finished: the guest's own (`isQuickMatchFinished`, plan 4 D4): it has at least one match, and every one is decided or
//     marked Not played. A league finished by skips is finished here too.
//   - saved: `saved_by_user_id` is set.
//   - expired, awaiting the sweep: unsaved and past `expires_at`. The hourly sweep (quick-match-sweep.ts) then HARD-deletes it
//     with its competition and its outbox rows, as the saver's Delete and staff's do, and none leaves a row: the only record of
//     every deletion is PostHog's `quick_match_deleted` (via "expiry", "saver" or "staff"), as `quick_match_created` is of a
//     create (staff's own is in the audit log too). So a deleted match is in no count here: every count is of the matches still
//     on record, and the page says so, pointing its Deleted row at that event instead of a number.
//
// The counts are a cohort: of the matches CREATED in the window (`created_at >= now - window`, inclusive), how many are in
// each state now. Set-based: one read of the cohort (30 days, the widest window) and one of all its fixtures; the state of a
// match is computed in memory from those rows, never with a query per match. The list is the same shape: one read of the
// newest rows under the filter, one of their sides, one of their fixtures, one of their streams (`trialUses`: the count the
// limit of three a quick match counts, so staff and the guest never read two numbers here either).
//
// PRIVILEGED: the pooled role (quick_matches is FORCE RLS, and staff read across the one system org), as the sweep reads it.
// Every read of `quick_matches` names the system org, found as the quick match code finds it (QUICK_MATCH_SYSTEM_ORG_ID); the
// reads of its fixtures and sides take their competition ids from those rows alone.
import { CORE_EVENT_SCHEMAS } from "@seazn/engine/core";
import { logStaffAction, requireStaff } from "@/lib/admin";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { watchCodeIn } from "@/lib/quick-match-watch";
import type { MatchLineRow } from "@/lib/run-sheet-groups";
import { isUuid } from "@/server/api-v1/auth";
import { log } from "@/server/logger";
import { hardDeleteQuickMatchCompetition } from "./quick-match-delete";
import { announceQuickMatchDeleted, deletedFactsSql, type QuickMatchDeletedFacts } from "./quick-match-deleted-event";
import { isQuickMatchFinished, playedOf } from "./quick-match-home";
import { stopQuickMatchStreams } from "./quick-match-stream";
import type { SessionDeps } from "./stream-sessions";
import { trialUse, trialUses } from "./stream-sessions/trial";

const SYSTEM_ORG = QUICK_MATCH_SYSTEM_ORG_ID;
const HOUR_MS = 3600 * 1000;

/** The count windows, newest first: exact durations (never calendar days, which a DST change would stretch). */
export const QUICK_MATCH_ADMIN_WINDOWS = [
  { key: "24h", ms: 24 * HOUR_MS },
  { key: "7d", ms: 7 * 24 * HOUR_MS },
  { key: "30d", ms: 30 * 24 * HOUR_MS },
] as const;
export type QuickMatchAdminWindow = (typeof QUICK_MATCH_ADMIN_WINDOWS)[number]["key"];

/** The recent table's filters. `never`: never played. */
export const QUICK_MATCH_ADMIN_FILTERS = ["all", "played", "never", "saved"] as const;
export type QuickMatchAdminFilter = (typeof QUICK_MATCH_ADMIN_FILTERS)[number];

/** The recent table's cap: the newest this many rows under the filter. */
export const QUICK_MATCH_ADMIN_LIST_LIMIT = 100;

/** A query value as a filter; anything else (absent, unknown, repeated) is `all`. */
export function parseQuickMatchAdminFilter(raw: unknown): QuickMatchAdminFilter {
  return (QUICK_MATCH_ADMIN_FILTERS as readonly unknown[]).includes(raw) ? (raw as QuickMatchAdminFilter) : "all";
}

export interface QuickMatchAdminCounts {
  created: number;
  played: number;
  finished: number;
  saved: number;
  /** Unsaved and past its expiry, not yet deleted by the sweep. */
  expiredPending: number;
}

export interface QuickMatchAdminRow {
  /** The `quick_matches` row's id: what Delete names. Not a credential. */
  id: string;
  createdAt: Date;
  sportKey: string | null;
  format: string;
  /** The entrants' kinds (one, D2), in name order. */
  kinds: string[];
  /** Guest-typed, in the order typed (seed order). */
  sides: string[];
  decided: number;
  /** Matches marked Not played (plan 4): beside "decided of total", never out of the total. */
  notPlayed: number;
  total: number;
  lastActivityAt: Date;
  saved: boolean;
  /** null: saved, so it never expires. */
  expiresAt: Date | null;
  locale: string;
  /** Its streams, as the limit of three counts them: one that is starting included. */
  streams: number;
  /** One of them is running now. */
  live: boolean;
}

export interface QuickMatchAdminList {
  rows: QuickMatchAdminRow[];
  /** More rows matched the filter than the limit: the table shows the newest `limit`. */
  capped: boolean;
}

interface ScopeOptions {
  /** TEST ONLY (never read from a request): restrict the read to these `quick_matches` ids. The system org is shared by every
   *  suite running against one database; an empty list scopes the read to nothing. */
  onlyIds?: readonly string[];
}

/** The scope fragment over `quick_matches q`: the system org, and a test's ids. */
function scopeSql(onlyIds: readonly string[] | undefined) {
  return onlyIds === undefined
    ? sql`q.org_id = ${SYSTEM_ORG}`
    : sql`q.org_id = ${SYSTEM_ORG} and q.id = any(${[...onlyIds]}::uuid[])`;
}

/** The kernel's event types, the engine's own list (start, void, forfeit, abandon, finalize, note, award, suspend, resume,
 *  settle and the lineup family): none of them is play (`playRecorded`). Every other type is a sport's own. */
const KERNEL_EVENT_TYPES: readonly string[] = Object.keys(CORE_EVENT_SCHEMAS);

/** played (see the header): a standing sport event on any fixture of the match `q`: not a kernel type, not voided, and after
 *  a STANDING Start on its own fixture (a toss before the Start is not play). A Start taken back is no Start (whole review
 *  m2): a toss re-asked after one follows it by seq, and the match is back before its Start, nothing played. */
function playedSql() {
  return sql`exists (
    select 1 from score_events se
      join fixtures f on f.id = se.fixture_id
      join divisions d on d.id = f.division_id
     where d.competition_id = q.competition_id
       and se.type <> all(${[...KERNEL_EVENT_TYPES]}::text[])
       and not exists (select 1 from score_events v where v.voids_event_id = se.id)
       and exists (
         select 1 from score_events st
          where st.fixture_id = se.fixture_id and st.type = 'core.start' and st.seq < se.seq
            and not exists (select 1 from score_events vs where vs.voids_event_id = st.id)))`;
}

/** Every fixture row of these competitions, by competition: ONE read, the columns `playedOf` reads. No org predicate here
 *  or on the sides' read (review m2): every id comes from a row `scopeSql` pinned to the system org, and the one writer of a
 *  quick match (quick-match-create.ts) makes the row and its competition in that org, together. */
async function fixturesByCompetition(competitionIds: readonly string[]): Promise<Map<string, MatchLineRow[]>> {
  const out = new Map<string, MatchLineRow[]>();
  if (competitionIds.length === 0) return out;
  const rows = await sql<(MatchLineRow & { competition_id: string })[]>`
    select d.competition_id, f.status, f.outcome, f.home_entrant_id, f.away_entrant_id, f.home_slot_label, f.away_slot_label,
           f.ext_key
      from fixtures f
      join divisions d on d.id = f.division_id
     where d.competition_id = any(${[...competitionIds]}::uuid[])`;
  for (const { competition_id, ...f } of rows) out.set(competition_id, [...(out.get(competition_id) ?? []), f]);
  return out;
}

/** The guard on the played premise (see the header): rows whose matches are decided with no standing sport event, logged by
 *  id. */
function brokenPremise(rows: readonly { id: string; played: boolean; decided: number }[]): void {
  const ids = rows.filter((r) => !r.played && r.decided > 0).map((r) => r.id);
  if (ids.length > 0) {
    log.error(
      { quickMatchIds: ids },
      "quick match admin: a match is decided with no standing point or result; the played count's premise (every result is a sport event) is broken",
    );
  }
}

/** The counts per window (see the header), of the matches created in it and still on record. */
export async function quickMatchAdminCounts(
  opts: ScopeOptions & { now?: Date } = {},
): Promise<Record<QuickMatchAdminWindow, QuickMatchAdminCounts>> {
  await requireStaff();
  const now = opts.now ?? new Date();
  const widest = Math.max(...QUICK_MATCH_ADMIN_WINDOWS.map((w) => w.ms));
  const cohort = await sql<{ id: string; competition_id: string; created_at: Date; saved: boolean; expired: boolean; played: boolean }[]>`
    select q.id, q.competition_id, q.created_at,
           q.saved_by_user_id is not null as saved,
           (q.saved_by_user_id is null and q.expires_at < ${now}) as expired,
           ${playedSql()} as played
      from quick_matches q
     where ${scopeSql(opts.onlyIds)} and q.created_at >= ${new Date(now.getTime() - widest)}`;
  const fixtures = await fixturesByCompetition(cohort.map((c) => c.competition_id));
  const judged = cohort.map((c) => {
    const counts = playedOf(fixtures.get(c.competition_id) ?? []);
    return { ...c, decided: counts.played, finished: isQuickMatchFinished(counts) };
  });
  brokenPremise(judged);

  const counts = {} as Record<QuickMatchAdminWindow, QuickMatchAdminCounts>;
  for (const w of QUICK_MATCH_ADMIN_WINDOWS) {
    const since = now.getTime() - w.ms;
    const inside = judged.filter((m) => m.created_at.getTime() >= since);
    counts[w.key] = {
      created: inside.length,
      played: inside.filter((m) => m.played).length,
      finished: inside.filter((m) => m.finished).length,
      saved: inside.filter((m) => m.saved).length,
      expiredPending: inside.filter((m) => m.expired).length,
    };
  }
  return counts;
}

/** Which quick match staff named: its video link as a "Report this video" mail carries it (the whole link, or its code alone), or its id.
 *  Null: neither. A home link is neither: staff never need the one that scores. */
function namedSql(named: string) {
  if (isUuid(named)) return sql`and q.id = ${named}`;
  const code = watchCodeIn(named);
  return code === null ? null : sql`and q.watch_code = ${code}`;
}

/** The newest quick matches under `filter`, at most `limit` (see the header); or, given a `named` one, that one alone. */
export async function listQuickMatchesForAdmin(
  opts: ScopeOptions & {
    filter?: QuickMatchAdminFilter;
    /** The match a report names (`namedSql`), whatever its age or `filter`. No quick match has it, or it names none: no rows. */
    named?: string;
    /** TEST ONLY: the cap. Production passes none (QUICK_MATCH_ADMIN_LIST_LIMIT). */
    limit?: number;
  } = {},
): Promise<QuickMatchAdminList> {
  await requireStaff();
  const filter = opts.filter ?? "all";
  const limit = opts.limit ?? QUICK_MATCH_ADMIN_LIST_LIMIT;
  const oneSql = opts.named === undefined ? null : namedSql(opts.named);
  if (opts.named !== undefined && oneSql === null) return { rows: [], capped: false };
  const whichSql =
    oneSql !== null
      ? oneSql
      : filter === "played"
        ? sql`and ${playedSql()}`
        : filter === "never"
          ? sql`and not ${playedSql()}`
          : filter === "saved"
            ? sql`and q.saved_by_user_id is not null`
            : sql``;
  const found = await sql<{
    id: string; competition_id: string; created_at: Date; format: string; last_activity_at: Date; expires_at: Date | null;
    locale: string; saved: boolean; played: boolean; sport_key: string | null;
  }[]>`
    select q.id, q.competition_id, q.created_at, q.format, q.last_activity_at, q.expires_at, q.locale,
           q.saved_by_user_id is not null as saved,
           ${playedSql()} as played,
           (select d.sport_key from divisions d where d.competition_id = q.competition_id order by d.id limit 1) as sport_key
      from quick_matches q
     where ${scopeSql(opts.onlyIds)} ${whichSql}
     order by q.created_at desc, q.id desc
     limit ${limit + 1}`;
  const capped = found.length > limit;
  const page = found.slice(0, limit);
  if (page.length === 0) return { rows: [], capped };

  const competitionIds = page.map((m) => m.competition_id);
  const entrants = await sql<{ competition_id: string; display_name: string; kind: string }[]>`
    select d.competition_id, e.display_name, e.kind
      from entrants e
      join divisions d on d.id = e.division_id
     where d.competition_id = any(${competitionIds}::uuid[])
     order by d.competition_id, e.seed nulls last, e.created_at, e.id`;
  const sidesOf = new Map<string, { display_name: string; kind: string }[]>();
  for (const e of entrants) sidesOf.set(e.competition_id, [...(sidesOf.get(e.competition_id) ?? []), e]);
  const fixtures = await fixturesByCompetition(competitionIds);
  const streamsOf = await trialUses(sql, competitionIds);

  const rows = page.map((m): QuickMatchAdminRow => {
    const sides = sidesOf.get(m.competition_id) ?? [];
    const { played: decided, notPlayed, total } = playedOf(fixtures.get(m.competition_id) ?? []);
    const streams = streamsOf.get(m.competition_id)!;
    return {
      id: m.id,
      createdAt: m.created_at,
      sportKey: m.sport_key,
      format: m.format,
      kinds: [...new Set(sides.map((s) => s.kind))].sort(),
      sides: sides.map((s) => s.display_name),
      decided,
      notPlayed,
      total,
      lastActivityAt: m.last_activity_at,
      saved: m.saved,
      expiresAt: m.expires_at,
      locale: m.locale,
      streams: streams.used,
      live: streams.active !== null,
    };
  });
  brokenPremise(rows.map((r, i) => ({ id: r.id, played: page[i]!.played, decided: r.decided })));
  return { rows, capped };
}

/** Delete, for everyone, any quick match: staff's way to take a bad stream down. As the saver's Delete (quick-match-owner.ts): the
 *  running stream is stopped first (it loses its match with the delete, and nobody could stop it after), a stop that fails is logged
 *  and holds nothing back, then the hard delete. Audited, once, by the delete that removed it. 404 for an id that is no quick match, a
 *  second delete included. `streamLeftRunning`: the match is gone, and a stream of it may still be running, so staff who came for the
 *  stream must be told. */
export async function adminDeleteQuickMatch(quickMatchId: string, deps: () => SessionDeps): Promise<{ streamLeftRunning: boolean }> {
  const staff = await requireStaff();   // before any lookup: anyone else gets one answer, whatever id they send
  const gone = () => new HttpError(404, "No quick match goes by that id. It may have been deleted already.");
  if (!isUuid(quickMatchId)) throw gone();
  // Never the home token. The row's OWN id is what is recorded: the caller's spelling of it may differ in case.
  const [row] = await sql<({ id: string; competition_id: string } & QuickMatchDeletedFacts)[]>`
    select q.id, q.competition_id, ${deletedFactsSql()}
      from quick_matches q
     where q.id = ${quickMatchId} and q.org_id = ${SYSTEM_ORG}`;
  if (!row) throw gone();
  const { leftRunning } = await stopQuickMatchStreams(row.competition_id, deps);
  const { deleted } = await hardDeleteQuickMatchCompetition(row.competition_id);
  if (!deleted) throw gone();
  announceQuickMatchDeleted("staff", row.id, row, staff.id);
  // Asked after the delete, when no stream of it can start any more: one that began while another was being stopped is still active, and
  // so is one whose own match was already gone.
  const streamLeftRunning = leftRunning || (await trialUse(sql, row.competition_id)).active !== null;
  // The competition's id is what its stream sessions keep after the delete, so a report about a stream can still be traced to this.
  await logStaffAction(staff.id, "quick_match_delete", "quick_match", row.id, {
    competition_id: row.competition_id, stream_left_running: streamLeftRunning,
  });
  return { streamLeftRunning };
}
