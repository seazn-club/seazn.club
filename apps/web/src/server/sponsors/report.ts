import "server-only";
// server/sponsors/report.ts — R4 sponsors on stream, S13: the Sponsors hub's Overview numbers and the shareable report
// link (spec 2026-10-27 §4, §5.1, §5.2, §7). S14 extends this file with the public report (`sponsorReport`), which reads the
// same rules.
//
// THE NUMBERS (the money-facing figures a club shows its sponsors; controller addenda 2026-11-01; sponsor airtime, web plan
// T6): every reader reads the ONE credited figure, the view `sponsor_airings_credited` (V566), and never re-derives it —
// no TypeScript copy of the verdict, the trim or the open-row rule (plan Global Constraints, "one credited figure, one
// source"). Under `withTenant`, so the view's live window resolves for the org's own sessions (C2):
//   - Times shown  = how many COUNTED showings started in the period (`counts_as_shown`): every compositor airing, scene
//                    airings and OPEN ones included, and a phone airing only when it credits time. "Skipped before start"
//                    never makes a row (S8).
//   - On screen    = Σ `credited_ms`: a compositor airing its whole span (a row whose end is before its start adds 0, never a
//                    negative); a phone airing its span inside its broadcast's live window, at most its proof's time in the
//                    video, 0 when not in the video. An OPEN airing counts its elapsed time to the DATABASE's now(), at most
//                    its hold (D13); with no hold it adds nothing. The reader's `now` places the period windows only.
//   - The showings = EVERY airing in scope, counted or not (a not-in-video one is listed with its verdict): the public report
//                    lists the newest of them and says how many there are (`showingsTotal`).
//   - Link clicks  = count(*) of `sponsor_clicks` in the period, every source. `sponsors.click_count` is NOT read: it is an
//                    all-time counter that predates the click rows and cannot be cut to a period. Clicks are not people — the
//                    /s/ route drops automated previews and repeat taps inside 30 s (S10), nothing more.
//   - Viewer impressions / peak viewers = null: viewer counts (PR B) are deferred (owner ruling 2026-11-01), and the pages
//     show "Coming soon" for them.
//   - The PERIOD (lib/sponsor-report.ts): half-open UTC windows from `now` for "This year" / "Last 30 days"; "One competition"
//     is every airing and click whose `competition_id` SNAPSHOT is it, with no time bound. The snapshot is the row's fixture's
//     competition, taken at insert (V492's trigger), so a row keeps it after its fixture goes (a format change sets the
//     fixture null: final review 2, item 4), and a click that never had a fixture is not counted there.
//   - A DELETED sponsor (R16, Review Focus 4): its airings survive with sponsor_id null and their `sponsor_name` snapshot, so it
//     keeps a row under that name with no sponsor id (no link can be made for it). Its clicks went with it (V492: sponsor_clicks
//     cascade), so its link clicks are UNKNOWN — null, shown as a dash — never a false zero.
//
// THE LINK (spec §4, §5.2): 32 random bytes, base64url, shown ONCE as `/r/sponsor/<token>`; only sha256(token) is stored. The raw
// token is returned from `createReportLink` and is in no row, no log line and no other answer. Create, revoke and the list are
// EDITOR-ONLY (R19: owner / admin); the Overview is read by every member.
//
// THE SHOWINGS (web plan T7): the sponsor's report and the organiser's Showings panel in the hub list the same cards through ONE
// read (`readShowings` in the tenant transaction, `presentShowings` after it), so the two pages cannot disagree about a showing.
//
// TENANCY: every call checks the caller's org is the path's (the routes' door checks membership of the PATH org, so this is the
// line that stops one org's credential naming another), then reads under `withTenant` (RLS) and filters org_id as well. The
// database checks no cross-org reference (V492 has no composite foreign keys), so the sponsor and competition a link names are
// checked to be this org's here.
import type postgres from "postgres";
import { sql, withTenant, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { isEditorRole, mayHoldBearerCredential } from "@/lib/types";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import { SIGNED_READ_MAX_TTL_SEC, signedReadUrls } from "@/lib/supabase-storage";
import { assertUuid, isUuid, type AuthCtx } from "@/server/api-v1/auth";
import { ENDS_BEFORE_STARTS } from "@/server/api-v1/schemas";
import { log } from "@/server/logger";
import { maskPublicEntrantNames } from "@/server/public-site/data";
import { hashReportToken, mintReportToken } from "./report-token";
import {
  DELETED_SPONSOR_KEY_PREFIX,
  REPORT_SHOWINGS_MAX,
  airingVerdictOf,
  isIsoDay,
  isoDay,
  linkWindow,
  periodWindow,
  reportLinkPath,
  timeWindow,
  windowDates,
  type ReportLinkDefaults,
  type ReportLinkSummary,
  type SponsorOverviewRow,
  type SponsorPeriod,
  type SponsorReport,
  type ShowingPictures,
  type SponsorReportShowing,
  type SponsorShowings,
} from "@/lib/sponsor-report";

export type { ReportLinkDefaults, ReportLinkSummary, SponsorOverviewRow, SponsorPeriod, SponsorReport, SponsorReportShowing, SponsorShowings };

// The token's minting and hashing live in ./report-token (no database: the scrub suites mint real tokens from it).
export { hashReportToken };

function assertOrg(auth: AuthCtx, orgId: string): void {
  if (auth.orgId !== orgId) throw new HttpError(404, "organization not found");
}

/** R19: only an editor (owner / admin) may create, revoke or list report links - a link is a bearer credential to a
 *  sponsor's numbers, so the house rule for who may hold one (`mayHoldBearerCredential`, lib/types.ts) decides. An API key
 *  resolves role null and is refused here too (the routes never admit one: NEVER_KEY_ROUTES). */
function assertEditor(auth: AuthCtx): void {
  if (!mayHoldBearerCredential(auth.role)) throw new HttpError(403, "Insufficient permissions");
}

async function assertCompetition(tx: Tx, orgId: string, competitionId: string): Promise<void> {
  assertUuid(competitionId, "competition");
  const [row] = await tx`select 1 from competitions where id = ${competitionId} and org_id = ${orgId}`;
  if (!row) throw new HttpError(404, "competition not found");
}

/**
 * One row per sponsor of the org (in a competition period: the org-wide sponsors and that competition's own), tier-ranked as
 * every sponsor list here is, an ARCHIVED one only while it has COUNTED showings or clicks in the period (archive spec D15:
 * its numbers are history and must still add up; an empty row each period is clutter), then one row per DELETED sponsor with
 * a counted showing in the period, by name. Plan D18: only `counts_as_shown` rows reach the numbers, so a sponsor whose only
 * showings were uncounted (not in the video, or outside their broadcast) is no 0/0 row; no sum moves, as an uncounted row
 * credits 0. Every member may read it
 * (R19: read-only for viewers). `now` places the time windows; nothing here reads the clock.
 */
export async function sponsorOverview(auth: AuthCtx, orgId: string, p: SponsorPeriod, now: Date): Promise<SponsorOverviewRow[]> {
  assertOrg(auth, orgId);
  const window = periodWindow(p, now);
  const competitionId = p.kind === "competition" ? p.competitionId : null;
  return withTenant(orgId, async (tx) => {
    if (competitionId !== null) await assertCompetition(tx, orgId, competitionId);
    // THE period predicate, once, for both tables: half-open [from, to) on the row's time, or the row's competition SNAPSHOT
    // (never a join through fixtures: a fixture a format change deleted would take its rows out of the period for good).
    const inPeriod = (time: postgres.Fragment, competition: postgres.Fragment) =>
      window !== null
        ? tx`${time} >= ${window.from} and ${time} < ${window.to}`
        : tx`${competition} = ${competitionId}`;
    const listed = competitionId === null ? tx`true` : tx`(s.competition_id is null or s.competition_id = ${competitionId})`;
    const rows = await tx<{ sponsor_id: string | null; name: string; archived: boolean; shown: number; on_ms: number; clicks: number | null }[]>`
      with air as (
        select a.sponsor_id,
               case when a.sponsor_id is null then a.sponsor_name end as gone_name,
               count(*)::int as shown,
               coalesce(sum(a.credited_ms), 0)::float8 as on_ms
          from sponsor_airings_credited a
         where a.org_id = ${orgId} and a.counts_as_shown and ${inPeriod(tx`a.started_at`, tx`a.competition_id`)}
         group by 1, 2
      ), clk as (
        select c.sponsor_id, count(*)::int as clicks
          from sponsor_clicks c
         where c.org_id = ${orgId} and ${inPeriod(tx`c.at`, tx`c.competition_id`)}
         group by 1
      )
      select sponsor_id, name, archived, shown, on_ms, clicks from (
        select s.id as sponsor_id, s.name, s.archived_at is not null as archived,
               coalesce(air.shown, 0)::int as shown, coalesce(air.on_ms, 0)::float8 as on_ms,
               coalesce(clk.clicks, 0)::int as clicks,
               0 as gone, array_position(${[...SPONSOR_TIERS]}::text[], s.tier) as rank, s.display_order,
               s.created_at
          from sponsors s
          left join air on air.sponsor_id = s.id
          left join clk on clk.sponsor_id = s.id
         where s.org_id = ${orgId} and ${listed}
           and (s.archived_at is null or air.sponsor_id is not null or clk.sponsor_id is not null)
        union all
        select null::uuid, air.gone_name, false, air.shown, air.on_ms, null::int, 1, null::int, null::int, null::timestamptz
          from air
         where air.sponsor_id is null
      ) t
      order by gone, rank, display_order, created_at, name, sponsor_id`;
    return rows.map((r) => ({
      sponsorId: r.sponsor_id,
      name: r.name,
      archived: r.archived,
      timesShown: r.shown,
      onScreenMs: Math.round(r.on_ms),
      viewerImpressions: null,
      peakViewers: null,
      linkClicks: r.clicks,
    }));
  });
}

/**
 * A new report link for one of the org's sponsors, over inclusive dates `from`..`to` (YYYY-MM-DD) and, when given, one of the
 * org's competitions. Editors only. Returns the url ONCE (`/r/sponsor/<token>`); the row holds only the token's hash.
 */
export async function createReportLink(
  auth: AuthCtx,
  orgId: string,
  a: { sponsorId: string; competitionId: string | null; from: string; to: string },
): Promise<{ id: string; url: string }> {
  assertOrg(auth, orgId);
  assertEditor(auth);
  if (!isIsoDay(a.from) || !isIsoDay(a.to)) throw new HttpError(400, "from and to must be dates, YYYY-MM-DD");
  // ISO dates sort as strings. The table checks it too (sponsor_report_links_period_check), but as a 500.
  if (a.to < a.from) throw new HttpError(400, ENDS_BEFORE_STARTS);
  assertUuid(a.sponsorId, "sponsor");
  const token = mintReportToken();
  const id = await withTenant(orgId, async (tx) => {
    const [sponsor] = await tx`select 1 from sponsors where id = ${a.sponsorId} and org_id = ${orgId}`;
    if (!sponsor) throw new HttpError(404, "sponsor not found");
    if (a.competitionId !== null) await assertCompetition(tx, orgId, a.competitionId);
    const [row] = await tx<{ id: string }[]>`
      insert into sponsor_report_links (org_id, sponsor_id, competition_id, from_date, to_date, token_hash, created_by)
      values (${orgId}, ${a.sponsorId}, ${a.competitionId}, ${a.from}::date, ${a.to}::date, ${hashReportToken(token)}, ${auth.userId})
      returning id`;
    return row!.id;
  });
  return { id, url: reportLinkPath(token) };
}

/**
 * Revoke one of the org's live links (sets `revoked_at`; the row and its hash stay, so S14's lookup still finds it and answers
 * its opaque 404). Editors only. A link already revoked, unknown, or another org's is a 404 that changes nothing.
 */
export async function revokeReportLink(auth: AuthCtx, orgId: string, linkId: string): Promise<void> {
  assertOrg(auth, orgId);
  assertEditor(auth);
  assertUuid(linkId, "report link");
  await withTenant(orgId, async (tx) => {
    const [row] = await tx`
      update sponsor_report_links set revoked_at = now()
       where id = ${linkId} and org_id = ${orgId} and revoked_at is null
      returning id`;
    if (!row) throw new HttpError(404, "report link not found");
  });
}

/** The org's live (unrevoked) links, newest first, for the Share report panel. Editors only. Never a token. */
export async function listReportLinks(auth: AuthCtx, orgId: string): Promise<ReportLinkSummary[]> {
  assertOrg(auth, orgId);
  assertEditor(auth);
  const rows = await withTenant(orgId, (tx) => tx<{
    id: string; sponsor_id: string; competition_id: string | null; competition_name: string | null; from_date: string; to_date: string;
    created_at: Date;
  }[]>`
    select l.id, l.sponsor_id, l.competition_id, c.name as competition_name, l.from_date::text as from_date,
           l.to_date::text as to_date, l.created_at
      from sponsor_report_links l
      left join competitions c on c.id = l.competition_id
     where l.org_id = ${orgId} and l.revoked_at is null
     order by l.created_at desc, l.id`);
  return rows.map((r) => ({
    id: r.id,
    sponsorId: r.sponsor_id,
    competitionId: r.competition_id,
    competitionName: r.competition_name,
    from: r.from_date,
    to: r.to_date,
    createdAt: r.created_at.toISOString(),
  }));
}

/**
 * What the Share report form opens at for the period on screen: a time period's own whole days (so the sponsor sees the
 * period the club saw), or, for one competition, from its start (or its creation, when that is earlier or it has no start
 * date — no airing can predate it) to its end date or today, whichever is later (late fixtures still count). Editable.
 */
export async function reportLinkDefaults(
  auth: AuthCtx,
  orgId: string,
  p: SponsorPeriod,
  now: Date,
): Promise<ReportLinkDefaults> {
  assertOrg(auth, orgId);
  if (p.kind !== "competition") return { ...windowDates(timeWindow(p, now)), competitionId: null };
  const { competitionId } = p;
  return withTenant(orgId, async (tx) => {
    await assertCompetition(tx, orgId, competitionId);
    const [row] = await tx<{ from_date: string; to_date: string }[]>`
      select least(starts_on, (created_at at time zone 'UTC')::date)::text as from_date,
             greatest(ends_on, ${isoDay(now)}::date)::text as to_date
        from competitions where id = ${competitionId} and org_id = ${orgId}`;
    return { from: row!.from_date, to: row!.to_date, competitionId };
  });
}

/** How long a report's frame urls stay readable: the most `signedReadUrls` allows (an hour). The page is rendered per visit
 *  (never cached), so a reader who keeps the tab open past it reloads to see the pictures again. */
export const REPORT_FRAME_TTL_SEC = SIGNED_READ_MAX_TTL_SEC;

interface ReportLinkRow {
  org_id: string;
  sponsor_id: string;
  competition_id: string | null;
  from_date: string;
  to_date: string;
  sponsor_name: string;
  logo_path: string | null;
  org_name: string;
  competition_name: string | null;
}

interface ShowingRow {
  id: string;
  started_at: Date;
  ended_at: Date | null;
  credited_ms: number;
  verdict: string;
  source: SponsorReportShowing["source"];
  break_kind: string | null;
  frame_path: string | null;
  fixture_id: string | null;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  division_id: string | null;
  youth: boolean | null;
  player_name_display: string | null;
}

/** Which airings a showings read covers (the sponsor's report and the organiser's Showings panel, web plan T7): one sponsor's -
 *  a live one by id, or a DELETED one by the name its airings kept (R16: its rows have no sponsor id) - in a half-open UTC
 *  window on the row's start and/or one competition SNAPSHOT (never a join through fixtures, which loses a row whose fixture a
 *  format change deleted). */
interface ShowingsScope {
  sponsor: { id: string } | { deletedName: string };
  window: { from: Date; to: Date } | null;
  competitionId: string | null;
}

/** THE scope predicate, once, for every table a showings read touches: the window on `time`, the competition on `competition`. */
function inShowingsScope(tx: Tx, s: Pick<ShowingsScope, "window" | "competitionId">, time: postgres.Fragment, competition: postgres.Fragment) {
  const when = s.window === null ? tx`true` : tx`${time} >= ${s.window.from} and ${time} < ${s.window.to}`;
  return s.competitionId === null ? when : tx`${when} and ${competition} = ${s.competitionId}`;
}

interface ShowingsRead {
  shown: number;
  onMs: number;
  total: number;
  rows: ShowingRow[];
  entrants: { id: string; kind: string; display_name: string }[];
}

/**
 * The showings read the sponsor's report and the organiser's panel share (web plan T7: one read, two pages), inside the
 * caller's `withTenant` transaction. Two statements on the credited view, both over the scope: the totals (`counts_as_shown`,
 * `credited_ms`, and every row for the total) and the newest REPORT_SHOWINGS_MAX showings, each with its `verdict` and its frame
 * path - the view's own left join on (session_id, moment_id), kind-free (a compositor still or a phone proof's picture alike).
 * Then the listed matches' entrants, for `presentShowings` to name.
 */
async function readShowings(tx: Tx, orgId: string, scope: ShowingsScope): Promise<ShowingsRead> {
  const whose = () =>
    "id" in scope.sponsor
      ? tx`a.sponsor_id = ${scope.sponsor.id}`
      : tx`a.sponsor_id is null and a.sponsor_name = ${scope.sponsor.deletedName}`;
  const [totals] = await tx<{ shown: number; on_ms: number; total: number }[]>`
    select count(*) filter (where a.counts_as_shown)::int as shown,
           coalesce(sum(a.credited_ms), 0)::float8 as on_ms,
           count(*)::int as total
      from sponsor_airings_credited a
     where a.org_id = ${orgId} and ${whose()} and ${inShowingsScope(tx, scope, tx`a.started_at`, tx`a.competition_id`)}`;
  const rows = await tx<ShowingRow[]>`
    select a.id, a.started_at, a.ended_at, a.credited_ms, a.verdict,
           a.source, a.break_kind, a.frame_path, a.fixture_id,
           f.home_entrant_id, f.away_entrant_id, f.division_id, d.youth, d.player_name_display
      from sponsor_airings_credited a
      left join fixtures f on f.id = a.fixture_id
      left join divisions d on d.id = f.division_id
     where a.org_id = ${orgId} and ${whose()} and ${inShowingsScope(tx, scope, tx`a.started_at`, tx`a.competition_id`)}
     order by a.started_at desc, a.id desc
     limit ${REPORT_SHOWINGS_MAX}`;
  const entrantIds = [...new Set(rows.flatMap((r) => [r.home_entrant_id, r.away_entrant_id]).filter((id): id is string => id !== null))];
  const entrants = entrantIds.length === 0 ? [] : await tx<{ id: string; kind: string; display_name: string }[]>`
    select e.id, e.kind, e.display_name from entrants e where e.id in ${tx(entrantIds)}`;
  return { shown: totals!.shown, onMs: totals!.on_ms, total: totals!.total, rows, entrants };
}

/**
 * A showings read as the cards draw it, AFTER the tenant transaction (the masking reads consents on the pool: withTenant's
 * nesting rule). Each side's PUBLIC name, by its division's own policy (the house authority every public surface and the stream
 * itself use). Frames: `sign` hands each out only as a signed url (TTL REPORT_FRAME_TTL_SEC), in ONE provider call (final review
 * S14 m5) - a frame that cannot be signed is the placeholder, logged once per read; `withhold` signs nothing and every frame is
 * null (owner ruling R66: a deleted sponsor's showings carry label and time only). A showing's own time is null while it is open
 * (plan D12: the card says it is still being counted), while its elapsed credit is in the total.
 */
async function presentShowings(orgId: string, read: ShowingsRead, frames: "sign" | "withhold"): Promise<SponsorReportShowing[]> {
  const names = new Map<string, string>();
  const divisions = new Map<string, { youth: boolean; player_name_display: string | null; ids: Set<string> }>();
  for (const r of read.rows) {
    if (r.division_id === null) continue;
    const div = divisions.get(r.division_id) ?? { youth: r.youth ?? false, player_name_display: r.player_name_display, ids: new Set<string>() };
    for (const id of [r.home_entrant_id, r.away_entrant_id]) if (id !== null) div.ids.add(id);
    divisions.set(r.division_id, div);
  }
  for (const div of divisions.values()) {
    const masked = await maskPublicEntrantNames(read.entrants.filter((e) => div.ids.has(e.id)), div);
    for (const e of masked) names.set(e.id, e.display_name);
  }
  const side = (id: string | null) => (id === null ? null : (names.get(id) ?? null));

  const frameUrls: (string | null)[] = read.rows.map(() => null);
  if (frames === "sign") {
    const framed = read.rows.flatMap((r, i) => (r.frame_path === null ? [] : [{ i, path: r.frame_path }]));
    const signed = await signedReadUrls(orgId, framed.map((f) => f.path), REPORT_FRAME_TTL_SEC).catch(() => framed.map(() => null));
    framed.forEach((f, k) => (frameUrls[f.i] = signed[k] ?? null));
    const unsigned = signed.filter((u) => u === null).length;
    // Never the path, the token or the provider's message (which can name the object): the org and a count.
    if (unsigned > 0) log.warn({ orgId, unsigned }, "sponsor report: frames could not be signed; shown as placeholders");
  }

  return read.rows.map((r, i) => ({
    airingId: r.id,
    startedAt: r.started_at.toISOString(),
    onScreenMs: r.ended_at === null ? null : Math.round(r.credited_ms),
    verdict: airingVerdictOf(r.verdict),
    match: r.fixture_id === null ? null : { home: side(r.home_entrant_id), away: side(r.away_entrant_id) },
    breakKind: r.break_kind,
    source: r.source,
    frameUrl: frameUrls[i] ?? null,
    viewers: null,
    watchUrl: null,
  }));
}

/**
 * S14 (spec §5.2): the public report a link's raw token opens, read at `now`; null for a token that opens nothing. Null is the
 * page's ONE opaque 404, and it is the same answer, at the same cost, for every way a token can fail: no shape check, no decode,
 * nothing read before the lookup - one statement (`token_hash = sha256(token) and revoked_at is null`) answers an unknown, a
 * revoked and a malformed token alike, so neither the answer nor the work done tells a visitor which it was. The token is in no
 * log line and no row.
 *
 * The lookup also refuses a link whose sponsor or competition is not its own org's (the database checks no cross-org reference,
 * V492). A deleted sponsor or competition takes its links with it (V492 cascades), so it is unknown here.
 *
 * The figures are S13's rules (see the top of this file) over the link's own scope: its inclusive dates as the half-open UTC
 * window `[from_date, to_date + 1 day)` (`linkWindow`), AND, when the link names a competition, S13's competition filter (the
 * row's competition snapshot is it - kept after the row's fixture goes; a row that never had a fixture has none). "Visits from the stream" are the `stream` clicks only, never S13's
 * all-sources link clicks. The totals and the showings are the shared read (`readShowings`, `presentShowings`), the frames
 * signed.
 */
export async function sponsorReport(token: string, now: Date): Promise<SponsorReport | null> {
  if (Number.isNaN(now.getTime())) throw new RangeError("sponsorReport: `now` is not a valid date");
  // Privileged: a visitor has no org yet - the link is what names one. Every later read is under that org's RLS.
  const [link] = await sql<ReportLinkRow[]>`
    select l.org_id, l.sponsor_id, l.competition_id, l.from_date::text as from_date, l.to_date::text as to_date,
           s.name as sponsor_name, s.logo_path, o.name as org_name, c.name as competition_name
      from sponsor_report_links l
      join sponsors s on s.id = l.sponsor_id and s.org_id = l.org_id
      join organizations o on o.id = l.org_id
      left join competitions c on c.id = l.competition_id and c.org_id = l.org_id
     where l.token_hash = ${hashReportToken(token)} and l.revoked_at is null
       and (l.competition_id is null or c.id is not null)`;
  if (!link) return null;

  const orgId = link.org_id;
  const scope: ShowingsScope = { sponsor: { id: link.sponsor_id }, window: linkWindow(link.from_date, link.to_date), competitionId: link.competition_id };
  const read = await withTenant(orgId, async (tx) => {
    const showings = await readShowings(tx, orgId, scope);
    const [clicks] = await tx<{ visits: number }[]>`
      select count(*)::int as visits from sponsor_clicks c
       where c.org_id = ${orgId} and c.sponsor_id = ${link.sponsor_id} and c.source = 'stream'
         and ${inShowingsScope(tx, scope, tx`c.at`, tx`c.competition_id`)}`;
    return { ...showings, visits: clicks!.visits };
  });

  return {
    sponsor: { name: link.sponsor_name, logoUrl: link.logo_path },
    orgName: link.org_name,
    period: { from: link.from_date, to: link.to_date },
    competition: link.competition_name,
    asOf: now.toISOString(),
    timesShown: read.shown,
    onScreenMs: Math.round(read.onMs),
    showingsTotal: read.total,
    viewerImpressions: null,
    streamVisits: read.visits,
    showings: await presentShowings(orgId, read, "sign"),
  };
}

/** R71: may this reader see proof pictures in the hub - can they MANAGE sponsors? The app's existing permission for that, not
 *  a new one: the sponsor write routes admit `requireOrgAuth(…, "write")` (api-v1/auth.ts), whose session roles are the
 *  house's editor roles, and the hub offers its sponsor-managing tabs and controls to the same set (`canEdit` =
 *  `isEditorRole`, page-auth.ts). An API key resolves `role: null` and is not one. */
function managesSponsors(auth: AuthCtx): boolean {
  return isEditorRole(auth.role);
}

/** The sponsor an Overview row's key names (`overviewRowKey`): a live one by its id, a deleted one by the name its airings
 *  kept; null for a key that is neither (no statement is spent on it). A deleted name - even an empty one - is answered by the
 *  head check in `sponsorShowings` (some airing of the org still carries it), the one guard for every name. */
function showingsSponsorOf(key: string): ShowingsScope["sponsor"] | null {
  if (key.startsWith(DELETED_SPONSOR_KEY_PREFIX)) return { deletedName: key.slice(DELETED_SPONSOR_KEY_PREFIX.length) };
  return isUuid(key) ? { id: key } : null;
}

/**
 * Web plan T7 (owner pick R69 A): one sponsor's showings for the organiser's Showings panel in the hub's Overview tab, over the
 * period on screen (S13's period rules: `periodWindow` from `now`, or one competition's snapshot), by the report's own read - so
 * the panel lists the same cards, verdicts and credit the sponsor's report shows, and its two figures are the Overview row's.
 *
 * `sponsorKey` is the Overview row's key (`overviewRowKey`): a live sponsor's id, or a DELETED one's `gone-<name its airings
 * kept>` (R16). Null when the key names nothing of THIS org's - another org's sponsor or deleted name, a made-up id, a
 * malformed key - one answer for each, so the panel cannot tell a foreign sponsor from no sponsor. A live sponsor that never
 * aired reads zeros (it is this org's); a deleted name reads only while some airing of the org still carries it.
 *
 * Every member may read it (R19, as the Overview). OWNER RULING R66 (privacy pick (b)): a DELETED sponsor's showings carry
 * label and time only - no frame of it is signed, so "deleting the sponsor ... its stills are no longer shown to anyone"
 * stays true. OWNER RULING R71 (2026-12-02): a live sponsor's frames are signed, as the report signs them, ONLY for a reader
 * who can manage sponsors (`managesSponsors`); anyone else - a viewer, an API key - reads the same showings and figures with
 * no frame signed, and `pictures: "managers"` tells the panel why. Decided here, from the caller's own auth, so no page or
 * component can hand a picture to a reader the loader did not sign it for.
 */
export async function sponsorShowings(
  auth: AuthCtx,
  orgId: string,
  sponsorKey: string,
  p: SponsorPeriod,
  now: Date,
): Promise<SponsorShowings | null> {
  assertOrg(auth, orgId);
  const window = periodWindow(p, now);
  const competitionId = p.kind === "competition" ? p.competitionId : null;
  const sponsor = showingsSponsorOf(sponsorKey);
  if (sponsor === null) return null;
  const read = await withTenant(orgId, async (tx) => {
    if (competitionId !== null) await assertCompetition(tx, orgId, competitionId);
    let name: string;
    if ("id" in sponsor) {
      const [row] = await tx<{ name: string }[]>`select name from sponsors where id = ${sponsor.id} and org_id = ${orgId}`;
      if (!row) return null;
      name = row.name;
    } else {
      const [row] = await tx`
        select 1 from sponsor_airings where org_id = ${orgId} and sponsor_id is null and sponsor_name = ${sponsor.deletedName} limit 1`;
      if (!row) return null;
      name = sponsor.deletedName;
    }
    return { name, showings: await readShowings(tx, orgId, { sponsor, window, competitionId }) };
  });
  if (read === null) return null;
  const deleted = !("id" in sponsor);
  const pictures: ShowingPictures = deleted ? "withheld" : managesSponsors(auth) ? "shown" : "managers";
  return {
    name: read.name,
    deleted,
    pictures,
    timesShown: read.showings.shown,
    onScreenMs: Math.round(read.showings.onMs),
    showingsTotal: read.showings.total,
    // Signed ONLY for a manager's read of a live sponsor: for anyone else nothing is signed, so no url and no path leaves.
    showings: await presentShowings(orgId, read.showings, pictures === "shown" ? "sign" : "withhold"),
  };
}
