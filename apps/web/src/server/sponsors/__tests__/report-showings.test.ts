// Sponsor airtime, web plan T7 - the organiser's showings in the hub (`sponsorShowings`, server/sponsors/report.ts; owner
// pick R69 A: an in-hub panel behind a Showings link on each Overview row, reusing the report's showing card).
//
// THE RULEBOOK these expectations come from (stated here, never read back from the module under test):
//   - the figures are T3's rule table over the credited view (V566), worked by hand from the rows this file seeds:
//       a compositor showing credits its whole span and always counts;
//       a phone showing credits its span INSIDE its broadcast's live window [live_at, ended_at), at most its proof's time in
//         the video; a proof with 0 in the video reads not_in_video and credits 0; a stored picture with time in the video
//         reads proven; no picture (or no proof) reads unproven; a phone showing counts only when it credits time;
//   - the period is S13's (lib/sponsor-report.ts): This year is [1 Jan, 1 Jan next) in UTC; Last 30 days is 30 whole UTC
//     days ending with `now`'s day; One competition is every row whose competition SNAPSHOT is it, with no time bound;
//   - a showing's frame is handed out only as a signed url, never its path (S14); the list is newest first;
//   - every member may read (R19); another org's auth is the 404 the other readers give (`assertOrg`);
//   - OWNER RULING R71 (2026-12-02): proof pictures in the hub go ONLY to members who can MANAGE sponsors. The app's existing
//     permission for that is the sponsor write routes' door, `requireOrgAuth(…, "write")` = the house's EDITOR_ROLES (owner,
//     admin; lib/types.ts), the same predicate the hub reads as `canEdit` (`isEditorRole`, page-auth.ts). Any other reader -
//     a viewer, an API key - is handed the showings with label, time and verdict, NO frame signed and no path, and the word
//     `pictures: "managers"`. The hand table below (`MANAGES_SPONSORS`) is typed from the ruling;
//   - the sponsor is named by the Overview row's key: a live sponsor's id, a deleted one's `gone-<name its airings kept>`
//     (R16). A key that names nothing of THIS org's - another org's sponsor, a made-up id, a malformed key - is null, the
//     same answer for each (no leak);
//   - OWNER RULING R66 (privacy pick (b)): a DELETED sponsor's showings carry label and time only - no frame is signed.
// Storage is stubbed at the `signedReadUrls` boundary only (no Supabase locally); the database is real.
//
// The transitions (TEST-STRATEGY rule 1) and where each is pinned:
//   the seeded sponsor, per sport and together ......... "reads the seeded sponsor's showings"
//   the same window as a report link (parity) ......... "equals the token report"
//   a period change; an empty period ................... "a period change"
//   another org's auth; a foreign / unknown key ......... "tenancy"
//   a viewer, an admin, an API key (R19, R71) .......... "R71: who is handed pictures"
//   a member demoted manager -> viewer, then back (R71) . "R71 sequence"
//   a sponsor deleted mid-period (R16, R66) ............ "a sponsor deleted mid-period"
//   an archived sponsor, then unarchived (D15) ......... "an archived sponsor's panel opens like a live one's" (T7 review m1)
//   a sponsor that never aired ......................... "empty"
//   a second call ...................................... "reads the seeded sponsor's showings"
// ANOTHER SPORT: generic and cricket, each with its own fixture and broadcast, in one org, in the one shape each airs a
// sponsor in (report-phone-seam.test.ts's two): generic on the carousel (a scene id, source scene, no break kind), cricket on
// a declared break (the engine's `naturalBreaks`). The report reads no sport, so two shapes witness the read is sport-blind.
//
// Killers (one at a time, each restored from a cp backup; see T7-report.md):
//   K1 assertOrg dropped from sponsorShowings          -> "tenancy: another org's auth is a 404"
//   K2 a deleted sponsor's frames signed (R66)          -> "a sponsor deleted mid-period ... no picture"
//   K3 the deleted sponsor read without `sponsor_id is null` -> "a sponsor deleted mid-period ... a live sponsor's rows
//                                                          under the same name are not its"
//   K9 the live head check also requires `archived_at is null` (T7 review M9) -> "an archived sponsor's panel ..."
//   R1 the role check dropped (a live sponsor's frames signed for every reader)   -> both R71 tests
//   R2 the role check reads "not a viewer" (an API key's null role signs)         -> "R71: who is handed pictures"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";

// The R71 sequence drives the REAL page auth (`requireOrgPage`: the membership list, `isEditorRole`) and the REAL role route;
// only the two cookie reads are stood in for: who is signed in (`getCurrentUser`), and the acting owner (`requireOrgRole`).
const session = vi.hoisted(() => ({ user: null as null | User }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getCurrentUser: vi.fn(async () => session.user),
    requireOrgRole: vi.fn(async () => ({ user: session.user, role: "owner" as const })),
  };
});

const signs = vi.hoisted(() => ({ calls: [] as { orgId: string; path: string; ttl: number }[] }));
vi.mock("@/lib/supabase-storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase-storage")>();
  return {
    ...actual,
    signedReadUrls: vi.fn(async (orgId: string, paths: readonly string[], ttl: number) =>
      paths.map((path) => {
        signs.calls.push({ orgId, path, ttl });
        // Opaque on purpose: a url that carries no part of the path.
        return `https://storage.test/signed/${signs.calls.length}?sig=${randomBytes(6).toString("hex")}`;
      })),
  };
});

import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";
import { EDITOR_ROLES, ORG_ROLES, type OrgRole, type User } from "@/lib/types";
import { requireOrgPage } from "@/server/page-auth";
import { POST as setMemberRole } from "@/app/api/orgs/[id]/members/[userId]/role/route";
import { makeUser, seedOrg } from "@/server/usecases/__tests__/_seed";
import { startedCricketDivisionWithFixture, startedDivisionWithFixture } from "@/server/usecases/__tests__/_rig";
import { archiveSponsor, deleteSponsor, unarchiveSponsor } from "@/server/usecases/sponsors";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { overviewRowKey, type SponsorPeriod, type SponsorReportShowing, type SponsorShowings } from "@/lib/sponsor-report";
import { sceneMomentId, sponsorMomentId } from "@/lib/sponsor-moment-id";
import { SPONSOR_CAROUSEL_SCENES } from "@/components/overlay/overlay-scenes";
import { airingFramePath } from "../airings";
import { REPORT_FRAME_TTL_SEC, createReportLink, sponsorOverview, sponsorReport, sponsorShowings } from "../report";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

beforeEach(() => {
  signs.calls = [];
});

const at = (iso: string) => new Date(iso);
const SEC = 1000;
/** Every closed row is dated in 2026; the view reads the database's clock for OPEN rows only (D13), and none is open here. */
const NOW = at("2026-07-15T12:00:00.000Z");
const THIS_YEAR: SponsorPeriod = { kind: "this_year" };
const LAST_30: SponsorPeriod = { kind: "last_30_days" };
const SPONSOR = "Harbourside Building Supplies and Timber Co";

/** How a sport airs a sponsor: generic on the carousel (no break kind), cricket on its first declared break. */
function airsOn(sport: "generic" | "cricket"): { source: "scene" | "rotation"; breakKind: string | null } {
  if (sport === "generic") return { source: "scene", breakKind: null };
  const kind = builtinModules.find((m) => m.key === sport)?.naturalBreaks?.kinds[0]?.kind;
  if (kind === undefined) throw new Error(`premise: ${sport} declares a natural break`);
  return { source: "rotation", breakKind: kind };
}

interface Match { sport: "generic" | "cricket"; fixtureId: string; competitionId: string; source: "scene" | "rotation"; breakKind: string | null }
async function matchIn(auth: AuthCtx, sport: Match["sport"]): Promise<Match> {
  const { fixtureId } = sport === "cricket" ? await startedCricketDivisionWithFixture(auth) : await startedDivisionWithFixture(auth);
  const [row] = await sql<{ competition_id: string }[]>`
    select d.competition_id from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId}`;
  return { sport, fixtureId, competitionId: row!.competition_id, ...airsOn(sport) };
}

async function sponsorRow(orgId: string, name: string): Promise<string> {
  const [s] = await sql<{ id: string }[]>`insert into sponsors (org_id, name, tier) values (${orgId}, ${name}, 'gold') returning id`;
  return s!.id;
}

/** A completed broadcast on `fixtureId` whose live window is [liveAt, endedAt) (V566's `sponsor_live_window`). */
async function broadcast(orgId: string, fixtureId: string, liveAt: Date, endedAt: Date): Promise<string> {
  const [s] = await sql<{ id: string }[]>`
    insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by,
                                         sport_key, competition_id, division_id, entitlement_via_override, live_at, ended_at)
    select f.id, ${orgId}, 'passthrough', 'completed', ${await rigTarget(orgId)}, ${await rigUser()},
           d.sport_key, d.competition_id, f.division_id, true, ${liveAt}, ${endedAt}
      from fixtures f join divisions d on d.id = f.division_id
     where f.id = ${fixtureId}
    returning id`;
  return s!.id;
}

let momentSeq = 0;
interface Seeded {
  sponsorId: string | null;
  name: string;
  fixtureId: string;
  sessionId: string | null;
  source: "scene" | "rotation";
  breakKind: string | null;
  start: Date;
  end: Date;
  writer: "compositor" | "phone";
}
/** An airing written the way its writer writes it (privileged: app_user may only read the table). */
async function airing(orgId: string, a: Seeded): Promise<{ id: string; momentId: string }> {
  momentSeq++;
  const momentId = a.breakKind === null ? sceneMomentId(SPONSOR_CAROUSEL_SCENES[0]!, 7_000 + momentSeq) : sponsorMomentId(momentSeq, a.breakKind);
  const [row] = await sql<{ id: string }[]>`
    insert into sponsor_airings (org_id, sponsor_id, sponsor_name, fixture_id, session_id, moment_id, source, break_kind, style,
                                 started_at, ended_at, writer, hold_ms)
    values (${orgId}, ${a.sponsorId}, ${a.name}, ${a.fixtureId}, ${a.sessionId}, ${momentId}, ${a.source}, ${a.breakKind},
            ${a.breakKind === null ? "banner" : "lower_third"}, ${a.start}, ${a.end}, ${a.writer}, ${8 * SEC})
    returning id`;
  return { id: row!.id, momentId };
}
async function compositorFrame(orgId: string, sessionId: string, momentId: string): Promise<string> {
  const path = airingFramePath(orgId, sessionId, momentId);
  await sql`insert into sponsor_airing_frames (session_id, moment_id, org_id, path) values (${sessionId}, ${momentId}, ${orgId}, ${path})`;
  return path;
}
async function phoneProof(orgId: string, sessionId: string, momentId: string, p: { inVideoMs: number; image: boolean }): Promise<string | null> {
  const path = p.image ? airingFramePath(orgId, sessionId, momentId) : null;
  await sql`
    insert into sponsor_airing_frames (session_id, moment_id, org_id, path, kind, captured_at, in_video_at_capture, on_air_ms, in_video_ms)
    values (${sessionId}, ${momentId}, ${orgId}, ${path}, 'phone', now(), ${p.inVideoMs > 0}, ${8 * SEC}, ${p.inVideoMs})`;
  return path;
}

/** What a showing should read, from T3's rule table by hand. */
interface Want { id: string; startedAt: Date; onScreenMs: number; verdict: SponsorReportShowing["verdict"]; counted: boolean; path: string | null; breakKind: string | null; source: "scene" | "rotation" }

/**
 * One sport's five showings of `sponsorId`, on one broadcast live [09:00, 11:00) on `day`:
 *   A compositor, 10:00:00 + 8 s, its still stored  -> 8 s, counted, signed
 *   B phone, 10:05:00 + 8 s, a picture, 5 s in the video -> min(8, 5) = 5 s, proven, counted, signed
 *   C phone, 10:10:00 + 8 s, 0 in the video          -> 0, not_in_video, listed and NOT counted, no frame
 *   D phone, 10:15:00 + 8 s, no proof at all         -> 8 s, unproven, counted, no frame
 *   E phone, 10:59:56 + 8 s, no proof (the broadcast ends at 11:00) -> trimmed to 4 s, unproven, counted
 */
async function fiveShowings(orgId: string, sponsorId: string, m: Match, day: string): Promise<Want[]> {
  const t = (hms: string) => at(`${day}T${hms}.000Z`);
  const session = await broadcast(orgId, m.fixtureId, t("09:00:00"), t("11:00:00"));
  const row = (writer: Seeded["writer"], start: Date) =>
    airing(orgId, { sponsorId, name: SPONSOR, fixtureId: m.fixtureId, sessionId: session, source: m.source, breakKind: m.breakKind, start, end: new Date(start.getTime() + 8 * SEC), writer });
  const a = await row("compositor", t("10:00:00"));
  const aPath = await compositorFrame(orgId, session, a.momentId);
  const b = await row("phone", t("10:05:00"));
  const bPath = await phoneProof(orgId, session, b.momentId, { inVideoMs: 5 * SEC, image: true });
  const c = await row("phone", t("10:10:00"));
  await phoneProof(orgId, session, c.momentId, { inVideoMs: 0, image: false });
  const d = await row("phone", t("10:15:00"));
  const e = await row("phone", t("10:59:56"));
  const w = (x: { id: string }, hms: string, onScreenMs: number, verdict: Want["verdict"], counted: boolean, path: string | null): Want =>
    ({ id: x.id, startedAt: t(hms), onScreenMs, verdict, counted, path, breakKind: m.breakKind, source: m.source });
  // Newest first, as the list reads.
  return [
    w(e, "10:59:56", 4 * SEC, "unproven", true, null),
    w(d, "10:15:00", 8 * SEC, "unproven", true, null),
    w(c, "10:10:00", 0, "not_in_video", false, null),
    w(b, "10:05:00", 5 * SEC, "proven", true, bPath),
    w(a, "10:00:00", 8 * SEC, "compositor", true, aPath),
  ];
}

const totalsOf = (want: Want[]) => ({
  timesShown: want.filter((x) => x.counted).length,
  onScreenMs: want.reduce((s, x) => s + x.onScreenMs, 0),
  showingsTotal: want.length,
});
/** A showing as this file compares it: the signed url is a fresh string per read, so only whether it is there. */
const shape = (s: SponsorReportShowing) => ({
  airingId: s.airingId, startedAt: s.startedAt, onScreenMs: s.onScreenMs, verdict: s.verdict, breakKind: s.breakKind, source: s.source, framed: s.frameUrl !== null,
});
const wantShape = (x: Want) => ({
  airingId: x.id, startedAt: x.startedAt.toISOString(), onScreenMs: x.onScreenMs, verdict: x.verdict, breakKind: x.breakKind, source: x.source, framed: x.path !== null,
});
const must = (r: SponsorShowings | null): SponsorShowings => {
  expect(r, "premise: the key names this org's sponsor").not.toBeNull();
  return r!;
};

interface Rig { auth: AuthCtx; sponsorId: string; matches: Match[]; want: Map<Match["sport"], Want[]>; lastYear: Want }
/** One org, one sponsor, a generic and a cricket fixture, five showings on each (2 sports); a second sponsor's showing (never
 *  in scope), and last year's showing of the same sponsor on the generic fixture: outside This year, but INSIDE the generic
 *  competition, which has no time bound (the rulebook's One competition). */
async function rig(): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const sponsorId = await sponsorRow(auth.orgId, SPONSOR);
  const matches = [await matchIn(auth, "generic"), await matchIn(auth, "cricket")];
  const want = new Map<Match["sport"], Want[]>();
  for (const [i, m] of matches.entries()) want.set(m.sport, await fiveShowings(auth.orgId, sponsorId, m, `2026-07-0${2 + i}`));
  // Out of scope: another sponsor of the org, in the period; and this sponsor LAST year.
  const other = await sponsorRow(auth.orgId, "Ridge Cycles");
  await airing(auth.orgId, { sponsorId: other, name: "Ridge Cycles", fixtureId: matches[0]!.fixtureId, sessionId: null, source: matches[0]!.source, breakKind: matches[0]!.breakKind,
    start: at("2026-07-02T10:30:00.000Z"), end: at("2026-07-02T10:30:08.000Z"), writer: "compositor" });
  const old = await airing(auth.orgId, { sponsorId, name: SPONSOR, fixtureId: matches[0]!.fixtureId, sessionId: null, source: matches[0]!.source, breakKind: matches[0]!.breakKind,
    start: at("2025-12-31T23:59:52.000Z"), end: at("2025-12-31T23:59:59.999Z"), writer: "compositor" });
  // A compositor showing with no broadcast and no still: its whole span, 7 999 ms, counted, no frame.
  const lastYear: Want = { id: old.id, startedAt: at("2025-12-31T23:59:52.000Z"), onScreenMs: 7_999, verdict: "compositor", counted: true, path: null,
    breakKind: matches[0]!.breakKind, source: matches[0]!.source };
  return { auth, sponsorId, matches, want, lastYear };
}

describe.skipIf(!HAS_DB)("T7: sponsorShowings reads the seeded sponsor's showings", () => {
  it("per sport (its competition) and together (This year): every showing listed newest first with its credit and verdict; totals count the credited ones; frames signed, never their path (2 sports, counted)", async () => {
    const r = await rig();
    let checked = 0;
    for (const m of r.matches) {
      // The competition has no time bound: generic's holds last year's showing too, the oldest.
      const want = [...r.want.get(m.sport)!, ...(m.sport === "generic" ? [r.lastYear] : [])];
      signs.calls = [];
      const read = must(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, { kind: "competition", competitionId: m.competitionId }, NOW));
      expect(read.name, m.sport).toBe(SPONSOR);
      expect(read.deleted, m.sport).toBe(false);
      const hand = m.sport === "generic" ? { timesShown: 5, onScreenMs: 25 * SEC + 7_999, showingsTotal: 6 } : { timesShown: 4, onScreenMs: 25 * SEC, showingsTotal: 5 };
      expect({ timesShown: read.timesShown, onScreenMs: read.onScreenMs, showingsTotal: read.showingsTotal }, m.sport).toEqual(hand);
      expect(totalsOf(want), `${m.sport}: the hand table agrees with itself`).toEqual(hand);
      expect(read.showings.map(shape), m.sport).toEqual(want.map(wantShape));
      // Each showing sits on its sport's own shape (carousel or declared break), under its match; the frames were signed for
      // THIS org, at the report TTL.
      for (const s of read.showings) expect(s.match, m.sport).not.toBeNull();
      expect(signs.calls.map((c) => c.path).sort(), m.sport).toEqual(want.flatMap((x) => (x.path === null ? [] : [x.path])).sort());
      for (const c of signs.calls) expect(c, m.sport).toMatchObject({ orgId: r.auth.orgId, ttl: REPORT_FRAME_TTL_SEC });
      const json = JSON.stringify(read);
      for (const x of want) if (x.path !== null) expect(json, `${m.sport}: the storage path is nowhere in the answer`).not.toContain(x.path);
      checked++;
    }
    expect(checked, "anti-vacuity: both sports read").toBe(2);

    // Together: This year holds both sports' ten, newest first (cricket's day is the later one); last year's and the other
    // sponsor's rows are not in it.
    const all = must(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, THIS_YEAR, NOW));
    const both = [...r.want.get("cricket")!, ...r.want.get("generic")!];
    expect(all.showings.map(shape)).toEqual(both.map(wantShape));
    expect({ timesShown: all.timesShown, onScreenMs: all.onScreenMs, showingsTotal: all.showingsTotal }).toEqual(totalsOf(both));
    expect(totalsOf(both)).toEqual({ timesShown: 8, onScreenMs: 50 * SEC, showingsTotal: 10 });

    // A second call reads the same.
    const again = must(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, THIS_YEAR, NOW));
    expect(again.showings.map(shape)).toEqual(all.showings.map(shape));
    expect({ ...again, showings: [] }).toEqual({ ...all, showings: [] });
  });

  it("equals the token report for the same window, and the Overview row's figures (the parity second check)", async () => {
    const r = await rig();
    const made = await createReportLink(r.auth, r.auth.orgId, { sponsorId: r.sponsorId, competitionId: null, from: "2026-01-01", to: "2026-12-31" });
    const token = made.url.split("/").at(-1)!;
    const report = await sponsorReport(token, NOW);
    expect(report, "premise: the link opens").not.toBeNull();
    const panel = must(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, THIS_YEAR, NOW));
    expect(report!.showings.length, "anti-vacuity: the report lists showings").toBe(10);
    expect(panel.showings.map((s) => ({ ...s, frameUrl: s.frameUrl !== null }))).toEqual(report!.showings.map((s) => ({ ...s, frameUrl: s.frameUrl !== null })));
    expect([panel.timesShown, panel.onScreenMs, panel.showingsTotal]).toEqual([report!.timesShown, report!.onScreenMs, report!.showingsTotal]);
    const row = (await sponsorOverview(r.auth, r.auth.orgId, THIS_YEAR, NOW)).find((x) => x.sponsorId === r.sponsorId);
    expect(row, "the Overview lists the sponsor").toBeDefined();
    expect([panel.timesShown, panel.onScreenMs]).toEqual([row!.timesShown, row!.onScreenMs]);
  });
});

describe.skipIf(!HAS_DB)("T7: a period change, and an empty period", () => {
  it("Last 30 days holds the July showings at mid-July and none at September; the totals follow the list", async () => {
    const r = await rig();
    const july = must(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, LAST_30, NOW));
    expect(july.showingsTotal, "the July rows are in the last 30 days of 15 July").toBe(10);
    signs.calls = [];
    const september = must(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, LAST_30, at("2026-09-01T12:00:00.000Z")));
    expect(september).toEqual({ name: SPONSOR, deleted: false, pictures: "shown", timesShown: 0, onScreenMs: 0, showingsTotal: 0, showings: [] });
    expect(signs.calls, "nothing to sign").toEqual([]);
    // The same sponsor, This year at September: the July rows again (the period, not the sponsor, emptied the list).
    expect(must(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, THIS_YEAR, at("2026-09-01T12:00:00.000Z"))).showingsTotal).toBe(10);
  });
});

describe.skipIf(!HAS_DB)("T7: tenancy - another org's auth, and keys that name nothing of this org's", () => {
  it("another org's auth is a 404, the same as every other reader", async () => {
    const r = await rig();
    const { auth: stranger } = await seedOrg("pro");
    await expect(sponsorShowings(stranger, r.auth.orgId, r.sponsorId, THIS_YEAR, NOW)).rejects.toMatchObject({ status: 404 });
    await expect(sponsorShowings(stranger, r.auth.orgId, r.sponsorId, THIS_YEAR, NOW)).rejects.toBeInstanceOf(HttpError);
    expect(signs.calls).toEqual([]);
  });

  it("another org's sponsor, its deleted sponsor's name, a made-up id and a malformed key all read null - one answer, nothing signed (counted)", async () => {
    const r = await rig();
    const theirs = await rig();
    await deleteSponsor(theirs.auth, (await sql<{ id: string }[]>`select id from sponsors where org_id = ${theirs.auth.orgId} and name = 'Ridge Cycles'`)[0]!.id);
    const keys: [string, string][] = [
      ["another org's live sponsor", theirs.sponsorId],
      ["another org's deleted sponsor", overviewRowKey({ sponsorId: null, name: "Ridge Cycles" })],
      ["a made-up id", randomUUID()],
      ["not an id", "not-a-uuid"],
      ["empty", ""],
      ["a deleted key with no name", "gone-"],
      ["an id with a path", `${r.sponsorId}/../x`],
    ];
    let checked = 0;
    for (const [name, key] of keys) {
      expect(await sponsorShowings(r.auth, r.auth.orgId, key, THIS_YEAR, NOW), name).toBeNull();
      checked++;
    }
    expect(checked).toBe(keys.length);
    expect(signs.calls, "nothing was signed for a key that names nothing").toEqual([]);
    // The positive pair: their own sponsor, under their own auth, reads.
    expect(must(await sponsorShowings(theirs.auth, theirs.auth.orgId, theirs.sponsorId, THIS_YEAR, NOW)).showingsTotal).toBe(10);
  });
});

/** R71, typed from the ruling: who can MANAGE sponsors - and so is handed proof pictures in the hub. */
const MANAGES_SPONSORS: Record<OrgRole, boolean> = { owner: true, admin: true, viewer: false };

/** A read's picture traffic, searched in the WHOLE payload: every stored path of the sponsor, and every mark of a signed url
 *  (counted, so a search over nothing is a red). */
function pictureTraffic(read: SponsorShowings, storedPaths: readonly string[]): { paths: number; signedMarks: number; framed: number; searched: number } {
  const payload = JSON.stringify(read);
  let paths = 0;
  let signedMarks = 0;
  let searched = 0;
  for (const p of storedPaths) {
    paths += payload.split(p).length - 1;
    searched++;
  }
  for (const needle of ["storage.test/signed", "sig=", "https://"]) {
    signedMarks += payload.split(needle).length - 1;
    searched++;
  }
  expect(searched, "anti-vacuity: every path and mark searched").toBe(storedPaths.length + 3);
  return { paths, signedMarks, framed: read.showings.filter((s) => s.frameUrl !== null).length, searched };
}

/** The sponsor's stored pictures, as the credited view carries them (premise: the read has something to withhold). */
async function storedPathsOf(orgId: string, sponsorId: string): Promise<string[]> {
  const rows = await sql<{ frame_path: string }[]>`
    select frame_path from sponsor_airings_credited where org_id = ${orgId} and sponsor_id = ${sponsorId} and frame_path is not null`;
  return rows.map((x) => x.frame_path);
}

// Owner ruling R71 (2026-12-02), enforced by the LOADER: a reader who cannot manage sponsors is handed every showing with its
// label, time and verdict, and NO picture - nothing signed for them, no path, no url - and the word `managers` for the panel.
// R19 still holds: every member reads the panel (never refused), the figures included.
describe.skipIf(!HAS_DB)("R71: who is handed pictures - only a member who can manage sponsors", () => {
  it("the hand table is every org role, and it is the house's write role set (what the sponsor write routes admit)", () => {
    expect(Object.keys(MANAGES_SPONSORS).sort(), "a new role owes a decision here").toEqual([...ORG_ROLES].sort());
    let checked = 0;
    for (const role of ORG_ROLES) {
      expect(MANAGES_SPONSORS[role], role).toBe((EDITOR_ROLES as readonly string[]).includes(role));
      checked++;
    }
    expect(checked).toBe(ORG_ROLES.length);
  });

  it("owner and admin: signed pictures; a viewer and an API key: the same showings and figures, 0 signed urls, 0 paths, nothing signed (every org role + a key, counted)", async () => {
    const r = await rig();
    const stored = await storedPathsOf(r.auth.orgId, r.sponsorId);
    expect(stored.length, "premise: the view carries the sponsor's stored pictures (A and B on each sport)").toBe(4);
    const owner = must(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, THIS_YEAR, NOW));
    const readers: [string, AuthCtx, boolean][] = [
      ...ORG_ROLES.map((role): [string, AuthCtx, boolean] => [role, { ...r.auth, role }, MANAGES_SPONSORS[role]]),
      ["an API key", { orgId: r.auth.orgId, via: "api_key", userId: null, role: null, keyId: randomUUID(), keyScopes: ["read", "write"] }, false],
    ];
    let checked = 0;
    for (const [who, auth, manages] of readers) {
      signs.calls = [];
      const read = must(await sponsorShowings(auth, r.auth.orgId, r.sponsorId, THIS_YEAR, NOW));
      // R19: every reader gets every showing, its label, time and verdict, and the figures.
      expect(read.showings.length, `${who}: anti-vacuity`).toBe(10);
      expect(read.showings.map((s) => ({ ...shape(s), framed: undefined })), who).toEqual(owner.showings.map((s) => ({ ...shape(s), framed: undefined })));
      expect([read.name, read.deleted, read.timesShown, read.onScreenMs, read.showingsTotal], who)
        .toEqual([owner.name, owner.deleted, owner.timesShown, owner.onScreenMs, owner.showingsTotal]);
      const traffic = pictureTraffic(read, stored);
      if (manages) {
        expect(read.pictures, who).toBe("shown");
        expect(traffic.framed, `${who}: the stored pictures, signed`).toBe(4);
        expect(signs.calls.length, `${who}: four frames signed`).toBe(4);
        expect(traffic.paths, `${who}: never the path itself`).toBe(0);
      } else {
        expect(read.pictures, who).toBe("managers");
        expect(traffic, `${who}: no picture in the payload`).toEqual({ paths: 0, signedMarks: 0, framed: 0, searched: stored.length + 3 });
        expect(signs.calls, `${who}: nothing signed for them`).toEqual([]);
      }
      checked++;
    }
    expect(checked, "anti-vacuity: every org role and a key").toBe(ORG_ROLES.length + 1);
    expect(readers.filter(([, , m]) => m).length, "both sides were read").toBe(2);
  });
});

describe.skipIf(!HAS_DB)("R71 sequence: a member's role changes between two reads", () => {
  it("manager -> viewer: the next read signs nothing; viewer -> manager: the read after signs again (the real page auth, the real role route)", async () => {
    const r = await rig();
    const stored = await storedPathsOf(r.auth.orgId, r.sponsorId);
    expect(stored.length, "premise").toBe(4);
    const member = await makeUser("member");
    await sql`insert into org_members (org_id, user_id, role) values (${r.auth.orgId}, ${member.id}, 'admin')`;
    const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${r.auth.orgId}`;
    session.user = { id: member.id, display_name: "member", email: member.email, avatar_url: null, timezone: null, locale: null } satisfies User;
    try {
      /** One page visit: the hub page's own auth, then its one read. */
      const visit = async () => {
        const page = await requireOrgPage(org!.slug);
        signs.calls = [];
        const read = must(await sponsorShowings(page.auth, page.auth.orgId, r.sponsorId, THIS_YEAR, NOW));
        return { role: page.auth.role, canEdit: page.canEdit, read, signed: signs.calls.length, traffic: pictureTraffic(read, stored) };
      };
      const setRole = async (role: "admin" | "viewer") => {
        const res = await setMemberRole(
          new Request(`http://localhost/api/orgs/${r.auth.orgId}/members/${member.id}/role`, {
            method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role }),
          }),
          { params: Promise.resolve({ id: r.auth.orgId, userId: member.id }) },
        );
        expect(res.status, `the role route set ${role}`).toBe(200);
      };

      const steps: [string, "admin" | "viewer" | null, boolean][] = [["an admin", null, true], ["demoted to viewer", "viewer", false], ["promoted back to admin", "admin", true]];
      let checked = 0;
      for (const [step, change, manages] of steps) {
        if (change !== null) await setRole(change);
        const v = await visit();
        expect([v.role, v.canEdit], `${step}: the page's own auth`).toEqual([manages ? "admin" : "viewer", manages]);
        expect(v.read.showings.length, `${step}: every showing listed`).toBe(10);
        if (manages) {
          expect([v.read.pictures, v.traffic.framed, v.signed, v.traffic.paths], step).toEqual(["shown", 4, 4, 0]);
        } else {
          expect([v.read.pictures, v.traffic.framed, v.signed, v.traffic.paths, v.traffic.signedMarks], step).toEqual(["managers", 0, 0, 0, 0]);
        }
        checked++;
      }
      expect(checked).toBe(3);
    } finally {
      session.user = null;
    }
  });
});

describe.skipIf(!HAS_DB)("T7: a sponsor deleted mid-period (R16) - its showings read under its name, and (R66) carry no picture", () => {
  it("before the delete its frames are signed; after it the id names nothing, the name reads every showing with no picture, and a live sponsor's rows under the same name are not its", async () => {
    const r = await rig();
    const before = must(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, THIS_YEAR, NOW));
    // The positive pair: a live sponsor's frames are signed (A and B on each sport).
    expect(before.showings.filter((s) => s.frameUrl !== null).length, "a live sponsor's showings are signed").toBe(4);

    // A live sponsor whose own showing carries the SAME name snapshot (it aired under that name before a rename).
    const namesake = await sponsorRow(r.auth.orgId, "Namesake Ltd");
    await airing(r.auth.orgId, { sponsorId: namesake, name: SPONSOR, fixtureId: r.matches[0]!.fixtureId, sessionId: null, source: r.matches[0]!.source, breakKind: r.matches[0]!.breakKind,
      start: at("2026-07-04T10:00:00.000Z"), end: at("2026-07-04T10:00:08.000Z"), writer: "compositor" });

    await deleteSponsor(r.auth, r.sponsorId);
    expect(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, THIS_YEAR, NOW), "its id names nothing now").toBeNull();

    signs.calls = [];
    const key = overviewRowKey({ sponsorId: null, name: SPONSOR });
    const after = must(await sponsorShowings(r.auth, r.auth.orgId, key, THIS_YEAR, NOW));
    expect(after.name).toBe(SPONSOR);
    expect(after.deleted).toBe(true);
    expect(after.pictures, "R66: the loader's word for the panel").toBe("withheld");
    // The same showings and figures as before the delete: label and time kept, verdicts kept.
    expect(after.showings.map((s) => ({ ...shape(s), framed: undefined }))).toEqual(before.showings.map((s) => ({ ...shape(s), framed: undefined })));
    expect([after.timesShown, after.onScreenMs, after.showingsTotal]).toEqual([before.timesShown, before.onScreenMs, before.showingsTotal]);
    // R66: no picture, and no frame was even signed.
    expect(after.showings.map((s) => s.frameUrl), "no picture on any showing").toEqual(after.showings.map(() => null));
    expect(signs.calls, "no frame of a deleted sponsor is signed").toEqual([]);
    // T6 review: the VIEW keeps a deleted sponsor's frame paths (premise, counted) - so the withholding is the panel loader's,
    // and the whole payload is searched: no stored path, no signed url, no signature anywhere in it.
    const kept = await sql<{ frame_path: string }[]>`
      select frame_path from sponsor_airings_credited
       where org_id = ${r.auth.orgId} and sponsor_id is null and sponsor_name = ${SPONSOR} and frame_path is not null`;
    expect(kept.length, "premise: the view still carries the deleted sponsor's stored pictures").toBe(4);
    const payload = JSON.stringify(after);
    let searched = 0;
    for (const { frame_path } of kept) {
      expect(payload.split(frame_path).length - 1, "a stored path in the payload").toBe(0);
      searched++;
    }
    for (const needle of ["storage.test/signed", "sig=", "https://"]) {
      expect(payload.split(needle).length - 1, `"${needle}" in the payload`).toBe(0);
      searched++;
    }
    expect(searched).toBe(kept.length + 3);
    // The Overview's row for it carries the same figures (the panel opens from that row).
    const row = (await sponsorOverview(r.auth, r.auth.orgId, THIS_YEAR, NOW)).find((x) => x.sponsorId === null && x.name === SPONSOR);
    expect(row, "the Overview lists the deleted sponsor").toBeDefined();
    expect(overviewRowKey(row!)).toBe(key);
    expect([row!.timesShown, row!.onScreenMs]).toEqual([after.timesShown, after.onScreenMs]);
    // The namesake is its own sponsor: its row reads under its id, never under the deleted name.
    expect(after.showings.some((s) => s.startedAt === "2026-07-04T10:00:00.000Z"), "the namesake's showing is not the deleted sponsor's").toBe(false);
    expect(must(await sponsorShowings(r.auth, r.auth.orgId, namesake, THIS_YEAR, NOW)).showings.map((s) => s.startedAt)).toEqual(["2026-07-04T10:00:00.000Z"]);
  });
});

// T7 review m1: an ARCHIVED sponsor is not a deleted one. The archive spec's D15 keeps its report links opening ("a record,
// like an invoice") and lists it on the Overview while it has numbers in the period (with its Archived chip and so its
// Showings link); R66 withholds pictures for a DELETED sponsor only, and the privacy page names only deletion. So its panel is
// a live sponsor's panel: the same showings and figures, its frames signed, `deleted` false - and equal to its report link,
// which still opens. Killer: K9 (the review's M9) the live head check also requires `archived_at is null` -> this test.
describe.skipIf(!HAS_DB)("T7 review m1: an archived sponsor's panel opens like a live one's (archive spec D15; R66 is deletion only)", () => {
  it("after Archive the panel reads the same showings and figures with its frames signed, equal to its still-open report link; after Unarchive the same again (counted)", async () => {
    const r = await rig();
    const made = await createReportLink(r.auth, r.auth.orgId, { sponsorId: r.sponsorId, competitionId: null, from: "2026-01-01", to: "2026-12-31" });
    const token = made.url.split("/").at(-1)!;
    const live = must(await sponsorShowings(r.auth, r.auth.orgId, r.sponsorId, THIS_YEAR, NOW));
    expect(live.showings.filter((s) => s.frameUrl !== null).length, "premise: a live sponsor's showings are signed").toBe(4);

    await archiveSponsor(r.auth, r.sponsorId);
    const [s] = await sql<{ archived: boolean }[]>`select archived_at is not null as archived from sponsors where id = ${r.sponsorId}`;
    expect(s!.archived, "premise: the sponsor is archived").toBe(true);
    // The Overview still lists it (it has counted showings in the period), archived, under its id - so its Showings link opens
    // `showings=<its id>`.
    const row = (await sponsorOverview(r.auth, r.auth.orgId, THIS_YEAR, NOW)).find((x) => x.sponsorId === r.sponsorId);
    expect(row, "the Overview lists the archived sponsor").toBeDefined();
    expect(row!.archived).toBe(true);
    expect(overviewRowKey(row!)).toBe(r.sponsorId);

    let checked = 0;
    for (const [state, act] of [["archived", async () => {}], ["unarchived", () => unarchiveSponsor(r.auth, r.sponsorId)]] as const) {
      await act();
      signs.calls = [];
      const read = must(await sponsorShowings(r.auth, r.auth.orgId, overviewRowKey(row!), THIS_YEAR, NOW));
      expect(read.name, state).toBe(SPONSOR);
      expect(read.deleted, `${state}: an archived sponsor is not a deleted one`).toBe(false);
      expect(read.showings.map(shape), state).toEqual(live.showings.map(shape));
      expect([read.timesShown, read.onScreenMs, read.showingsTotal], state).toEqual([live.timesShown, live.onScreenMs, live.showingsTotal]);
      expect(read.showings.filter((x) => x.frameUrl !== null).length, `${state}: its pictures are signed`).toBe(4);
      expect(signs.calls.length, `${state}: four frames signed`).toBe(4);
      // Its report link still opens (D15), and the panel shows what the sponsor sees.
      const report = await sponsorReport(token, NOW);
      expect(report, `${state}: the report link still opens`).not.toBeNull();
      expect(read.showings.map(shape), state).toEqual(report!.showings.map(shape));
      checked++;
    }
    expect(checked, "anti-vacuity: archived and unarchived both read").toBe(2);
  });
});

describe.skipIf(!HAS_DB)("T7: empty - a sponsor that never aired", () => {
  it("reads its name, zero totals and no showings - never null (it is this org's sponsor), nothing signed", async () => {
    const { auth } = await seedOrg("pro");
    const quiet = await sponsorRow(auth.orgId, "Quayside Print Shop");
    for (const p of [THIS_YEAR, LAST_30]) {
      expect(await sponsorShowings(auth, auth.orgId, quiet, p, NOW), p.kind)
        .toEqual({ name: "Quayside Print Shop", deleted: false, pictures: "shown", timesShown: 0, onScreenMs: 0, showingsTotal: 0, showings: [] });
    }
    expect(signs.calls).toEqual([]);
  });
});
