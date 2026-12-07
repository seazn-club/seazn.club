// Hall TV court screens, plan Task 3 (docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md; spec
// docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.4, §6c ruling 2): the match-scoped scoring
// QR. `getScoringQrUrl(link, fixtureId)` turns a screen link whose scoring QR is on into a `/score/{token}` link for the court's
// CURRENT match. That token is a live scoring credential, handed to anyone who can see the screen, so every rule below is a
// credential rule.
//
// The rules under test, from the spec, the owner's ruling and the controller's dispatch (never from the code):
//  (a) for the court's current match only: a fixture the screen does not offer is refused, whatever the caller passes;
//  (b) it stops working when that match ends, read LIVE by the token resolver, so no completion hook has to run;
//  (c) it dies with the screen link: Revoke and Regenerate stamp it in their own transaction;
//  (d) it dies when the switch is turned off (stamped in the same transaction), and
//  (e) nothing is minted while the switch is off: no row, not even a statement;
//  (f) never for a fixture outside the link's own competition and court: checked against the court read model AND again inside
//      the minting transaction;
//  (g) the secret, the URL and the screen code never reach a log line;
//  (h) never for a wall.
// And the next match (review focus 4): the ended match's link is already dead, and the next one is minted only while the switch is
// still on. The match's OTHER scoring links (the console's hand-over, a printed sheet, a capture phone, a quick match guest's) live
// in their own lane: they never re-show the screen's link, the screen never re-shows theirs, and the organiser's Revoke & reissue
// still reaches every link of the match.
//
// Expected values come from the court read model (Task 2, the authority on what a screen offers), the database's own status check
// constraint, and the rows written; never from `scoring-qr.ts` or `device-links.ts`.
// Sport: a scoring link is fixture-scoped and sport-agnostic; the organiser rig is generic doubles and the quick match is badminton.
//
// Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, statementCount, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { systemAuth } from "@/lib/quick-match-auth";
import { QUICK_MATCH_SYSTEM_ORG_ID, QUICK_MATCH_SYSTEM_USER_ID } from "@/lib/quick-match-constants";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { CreateQuickMatch } from "@/server/api-v1/schemas";
import {
  createDeviceLink,
  ensureDeviceLink,
  ensureGuestDeviceLink,
  getActiveDeviceLink,
  provideSealedLink,
  provideTvScoringLink,
  resolveDeviceLinkToken,
  tvScoringLinkState,
} from "@/server/usecases/device-links";
import { buildScorerSheet } from "@/server/usecases/scorer-sheets";
import { createQuickMatchAnyFormat } from "@/server/usecases/__tests__/_quick-match-knockout";
import { at, between, place, seedCompetition, seedDay, setStatus, type Day, type Fx } from "@/server/usecases/__tests__/_match-day-seed";
import { makeUser } from "@/server/usecases/__tests__/_seed";
import { hardDeleteQuickMatchCompetition } from "@/server/usecases/quick-match-delete";
import { resolveQuickMatchToken, type QuickMatchRow } from "@/server/usecases/quick-match-home";
import { hashVisitorKey, mintVisitorKey } from "@/server/usecases/quick-match-tokens";
import { getCourtView } from "../court-view";
import { createQuickMatchTvLink, createTvLink, regenerateTvLink, revokeTvLink, setScoringQr, type TvLink } from "../links";
import { getScoringQrUrl } from "../scoring-qr";

const KEK = randomBytes(32).toString("hex");
vi.stubEnv("DEVICE_LINK_KEK", KEK); // every mint seals (scorer sheets §4.1); a throwaway key, never the developer's
// Every log call is RECORDED, so (g) can read what reached the logger.
const logged = vi.hoisted(() => ({ calls: [] as { level: string; args: unknown[] }[] }));
vi.mock("@/server/logger", () => {
  const rec = (level: string) => (...args: unknown[]) => {
    logged.calls.push({ level, args });
  };
  const log: Record<string, unknown> = { info: rec("info"), warn: rec("warn"), error: rec("error"), debug: rec("debug"), trace: rec("trace"), fatal: rec("fatal") };
  log.child = () => log;
  return { log };
});
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));

const HAS_DB = !!process.env.DATABASE_URL;
const ORIGIN = "http://localhost:3000";
/** The shape of what the screen gets: the pad's path and a `dl_` secret (32 random bytes, base64url). */
const SCORE_PATH = /^\/score\/dl_[A-Za-z0-9_-]{43}$/;
/** The clock every screen read here runs at: 11:05 on the rig's day in the org's zone (T0 + 5 min; the rig's matches sit at -10..60).
 *  An organiser's court offers only a match in play or planned for TODAY (court-view.ts's day gate, owner ruling G1), so the
 *  screen's clock is pinned, never the wall clock; the day gate's own tests move it across a local midnight. */
const NOW = at(5);

// ── rig ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A court board is a schedule, and a division in `setup` has published none (court-view.ts's publish gate). */
const publish = async (competitionId: string): Promise<void> => {
  await sql`update divisions set status = 'scheduled' where competition_id = ${competitionId} and status = 'setup'`;
};

interface Rig {
  day: Day;
  /** Court 1 at minute 0: the match the court shows (in play unless `live: false`, then the next one up). */
  f1: Fx;
  /** Court 1 at minute 30: queued behind f1, both seats held. */
  f2: Fx;
  /** Court 2 at minute 0. */
  f3: Fx;
  /** Court 1's screen link, its scoring QR on unless `scoringQr: false`. */
  link: TvLink;
}

async function rig(opts: { live?: boolean; scoringQr?: boolean } = {}): Promise<Rig> {
  const day = await seedDay();
  await publish(day.comp.id);
  const [p1, p2, p3, p4] = day.comp.pairs;
  const f1 = between(day.comp, p1!, p2!);
  const f2 = between(day.comp, p3!, p4!);
  const f3 = between(day.comp, p1!, p3!);
  await place(day, f1.id, 0, day.courts.c1);
  await place(day, f2.id, 30, day.courts.c1);
  await place(day, f3.id, 0, day.courts.c2);
  if (opts.live ?? true) await setStatus(f1.id, "in_play");
  const link = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c1, scoringQr: opts.scoringQr ?? true });
  return { day, f1, f2, f3, link };
}

/** The token out of a screen's path, after checking the path is the pad's and nothing else. */
function tokenOf(path: string | null): string {
  expect(path, "premise: the screen got a link").not.toBeNull();
  expect(path).toMatch(SCORE_PATH);
  return path!.slice("/score/".length);
}
const mint = async (link: TvLink, fixtureId: string): Promise<string> => tokenOf(await getScoringQrUrl(link, fixtureId, NOW));

/** What the scoring door says to a token: LIVE, or the refusal code the pad's dead-link screen keys on. */
async function doorSays(token: string): Promise<string> {
  try {
    await resolveDeviceLinkToken(token);
    return "LIVE";
  } catch (e) {
    if (e instanceof HttpError) return e.code ?? `HTTP ${e.status}`;
    throw e;
  }
}

type ScreenRow = { id: string; fixture_id: string; revoked_at: Date | null; issued_by: string; label: string | null; expires_at: Date | null };
/** Every scoring link one screen link has minted, oldest first. */
const screenRows = (tvLinkId: string): Promise<ScreenRow[]> =>
  sql<ScreenRow[]>`
    select id, fixture_id, revoked_at, issued_by, label, expires_at from device_links where tv_link_id = ${tvLinkId} order by created_at, id`;
/** Every scoring link of a fixture, any lane. */
const fixtureLinkCount = async (fixtureId: string): Promise<number> => {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from device_links where fixture_id = ${fixtureId}`;
  return r!.n;
};
const hashOf = (token: string): Promise<{ id: string; revoked_at: Date | null }[]> =>
  sql`select id, revoked_at from device_links where token_hash = encode(sha256(convert_to(${token}, 'UTF8')), 'hex')`;

/** The statuses the database declares for `fixtures.status`, read from its own check constraint (never a list typed here). */
async function declaredStatuses(): Promise<string[]> {
  const rows = await sql<{ def: string }[]>`
    select pg_get_constraintdef(oid) as def from pg_constraint
     where conrelid = 'fixtures'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%needs_decision%'
       and pg_get_constraintdef(oid) like '%status = ANY%'`;
  if (rows.length !== 1) throw new Error(`precondition: one fixtures status check constraint, found ${rows.length}`);
  return [...rows[0]!.def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]!);
}

/** A second editor of the org (admin), so "who turned the switch on" can be told from the owner. */
async function adminOf(day: Day): Promise<AuthCtx> {
  const user = await makeUser("admin");
  await sql`insert into org_members (org_id, user_id, role) values (${day.orgId}, ${user.id}, 'admin')`;
  return { orgId: day.orgId, via: "session", userId: user.id, role: "admin", keyId: null };
}

/** Wait until `count` sessions are parked on a row lock of `tv_links` (links.test.ts's recipe). */
async function waitForParked(count: number): Promise<void> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const [r] = await sql<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock' and pid <> pg_backend_pid() and query ilike '%tv_links%'`;
    if (r!.n >= count) return;
    if (Date.now() > deadline) throw new Error(`precondition: ${count} call(s) never parked on the tv_links row lock (saw ${r!.n})`);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
}

/** Race `calls` for one screen link's row, in a fixed order: the test holds the row's lock, starts each call and waits until it is
 *  parked behind that lock, then lets go. The first call queued is the first to run. */
async function raceOnLockedRow(linkId: string, calls: readonly (() => Promise<unknown>)[]): Promise<PromiseSettledResult<unknown>[]> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked!: () => void;
  const hasLock = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const holder = sql.begin(async (tx) => {
    await tx`select id from tv_links where id = ${linkId} for update`;
    locked();
    await gate;
  });
  await hasLock;
  const running: Promise<PromiseSettledResult<unknown>>[] = [];
  try {
    for (const call of calls) {
      running.push(call().then((value) => ({ status: "fulfilled", value }) as const, (reason: unknown) => ({ status: "rejected", reason }) as const));
      await waitForParked(running.length);
    }
  } finally {
    release();
    await holder;
  }
  return Promise.all(running);
}

/** Hold a user's row (`for update`) from a third session until `release()`. Every scoring link's insert checks its `issued_by`
 *  foreign key with `for key share` on that row, so a mint parks there AFTER it has taken its own locks and made its own reads:
 *  the one point where two racing transactions are both in flight. `pid` is the holding session, the root of the chain. */
async function holdUserRow(userId: string): Promise<{ pid: number; release: () => Promise<void> }> {
  let letGo!: () => void;
  const gate = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  let ready!: (pid: number) => void;
  const holding = new Promise<number>((resolve) => {
    ready = resolve;
  });
  const holder = sql.begin(async (tx) => {
    const [me] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await tx`select id from users where id = ${userId} for update`;
    ready(me!.pid);
    await gate;
  });
  const pid = await holding;
  return {
    pid,
    release: async () => {
      letGo();
      await holder;
    },
  };
}

/** Wait until `count` sessions wait on session `pid`, directly or behind another waiter (`pg_blocking_pids`), or until `unless`
 *  settles (a call that never waits). Says which happened. */
async function waitParkedBehind(pid: number, count: number, unless?: Promise<unknown>): Promise<"parked" | "settled"> {
  let settled = false;
  unless?.then(
    () => (settled = true),
    () => (settled = true),
  );
  const deadline = Date.now() + 15_000;
  for (;;) {
    if (settled) return "settled";
    const [r] = await sql<{ n: number }[]>`
      with recursive chain(pid) as (
        select a.pid from pg_stat_activity a where ${pid}::int = any(pg_blocking_pids(a.pid))
        union
        select a.pid from pg_stat_activity a join chain c on c.pid = any(pg_blocking_pids(a.pid))
      )
      select count(*)::int as n from chain`;
    if (r!.n >= count) return "parked";
    if (Date.now() > deadline) throw new Error(`precondition: ${count} call(s) never parked behind session ${pid} (saw ${r!.n})`);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
}

let BADMINTON_V: string;
const quickMatchCompetitions: string[] = [];
async function makeQuickMatch(): Promise<QuickMatchRow> {
  const input: CreateQuickMatch = {
    name: `TV qr ${randomUUID().slice(0, 8)}`,
    sport_key: "badminton",
    variant_key: BADMINTON_V,
    kind: "pair",
    format: "league",
    qualifiers: null,
    sides: ["Ravi & Sam", "Priya & Tom", "Lee & Ana"],
    plays: 1,
    email: null,
    locale: "en",
  };
  const out = await createQuickMatchAnyFormat(input, { visitorHash: hashVisitorKey(mintVisitorKey()) });
  quickMatchCompetitions.push(out.competitionId);
  const row = await resolveQuickMatchToken(out.token);
  if (!row) throw new Error(`precondition: quick match ${out.id} does not resolve`);
  return row;
}

beforeAll(async () => {
  if (!HAS_DB) return;
  const [row] = await sql<{ key: string }[]>`
    select key from sport_variants where sport_key = 'badminton' and is_system and org_id is null order by key limit 1`;
  if (!row) throw new Error("no system badminton variant: run `npm run sync:sports` against this database");
  BADMINTON_V = row.key;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  for (const id of quickMatchCompetitions) await hardDeleteQuickMatchCompetition(id).catch(() => undefined);
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// ── (e)(h) off, a wall, a revoked link: nothing ────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("(e)(h) nothing is minted while the switch is off, for a wall, or for a revoked link", () => {
  it("switch off: null, not one statement, no row; the same screen switched on gets a link (positive pair)", async () => {
    const r = await rig({ scoringQr: false });
    expect(r.link.scoringQr, "premise: an organiser court is off by default").toBe(false);
    const before = statementCount();
    expect(await getScoringQrUrl(r.link, r.f1.id, NOW)).toBeNull();
    expect(statementCount() - before, "the switch is read off the link: no query at all").toBe(0);
    expect(await fixtureLinkCount(r.f1.id)).toBe(0);

    const on = await setScoringQr(r.day.auth, r.link.id, true);
    const before2 = statementCount();
    tokenOf(await getScoringQrUrl(on, r.f1.id, NOW));
    expect(statementCount() - before2, "the positive pair: switched on, the database IS asked").toBeGreaterThan(0);
    expect(await screenRows(r.link.id)).toHaveLength(1);
  });

  it("a stale link object that still says on, after the switch went off: null and no row (the database decides, not the caller)", async () => {
    const r = await rig();
    await setScoringQr(r.day.auth, r.link.id, false);
    expect(r.link.scoringQr, "premise: the object the caller holds is stale").toBe(true);
    expect(await getScoringQrUrl(r.link, r.f1.id, NOW)).toBeNull();
    expect(await fixtureLinkCount(r.f1.id)).toBe(0);
  });

  it("(h) a wall, even with its switch on: null, not one statement, no row; a court of the same competition gets one (positive pair)", async () => {
    const r = await rig();
    const wall = await createTvLink(r.day.auth, { kind: "wall", competitionId: r.day.comp.id, scoringQr: true });
    expect(wall.scoringQr, "premise: the API lets a wall carry the flag").toBe(true);
    const before = statementCount();
    expect(await getScoringQrUrl(wall, r.f1.id, NOW)).toBeNull();
    expect(await getScoringQrUrl(wall, r.f3.id, NOW)).toBeNull();
    expect(statementCount() - before).toBe(0);
    expect(await fixtureLinkCount(r.f1.id)).toBe(0);
    expect(await fixtureLinkCount(r.f3.id)).toBe(0);
    tokenOf(await getScoringQrUrl(r.link, r.f1.id, NOW));
  });

  it("a link object that says revoked: null, not one statement", async () => {
    const r = await rig();
    const before = statementCount();
    expect(await getScoringQrUrl({ ...r.link, revokedAt: new Date() }, r.f1.id, NOW)).toBeNull();
    expect(statementCount() - before).toBe(0);
    tokenOf(await getScoringQrUrl(r.link, r.f1.id, NOW));
  });
});

// ── on: the current match's link ────────────────────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("on: the current match's link", () => {
  it("a /score/ link that the scoring door resolves to the current match, in the link's org, vouched for by the organiser who turned the switch on; a second call re-shows it", async () => {
    const r = await rig();
    const path = await getScoringQrUrl(r.link, r.f1.id, NOW);
    const token = tokenOf(path);
    const resolved = await resolveDeviceLinkToken(token);
    expect(resolved).toMatchObject({ fixture_id: r.f1.id, org_id: r.day.orgId, issued_by: r.day.auth.userId });
    const rows = await screenRows(r.link.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ fixture_id: r.f1.id, revoked_at: null, expires_at: null, issued_by: r.day.auth.userId });

    expect(await getScoringQrUrl(r.link, r.f1.id, NOW), "the same match twice: the same link").toBe(path);
    expect(await screenRows(r.link.id)).toHaveLength(1);
    expect(await fixtureLinkCount(r.f1.id)).toBe(1);
  });

  it("the link is vouched for by whoever turned the switch on, not by whoever created the screen", async () => {
    const r = await rig({ scoringQr: false });
    const admin = await adminOf(r.day);
    expect(admin.userId).not.toBe(r.day.auth.userId);
    const on = await setScoringQr(admin, r.link.id, true);
    const token = await mint(on, r.f1.id);
    expect((await resolveDeviceLinkToken(token)).issued_by).toBe(admin.userId);
  });

  it("a match queued with both seats held is offered too (the screen shows it up next), and it is the same link once it starts", async () => {
    const r = await rig({ live: false });
    expect((await getCourtView(r.link.code, NOW)).scoringQr.fixtureId, "premise: the screen offers the next match").toBe(r.f1.id);
    const path = await getScoringQrUrl(r.link, r.f1.id, NOW);
    tokenOf(path);
    await setStatus(r.f1.id, "in_play");
    expect(await getScoringQrUrl(r.link, r.f1.id, NOW)).toBe(path);
    expect(await screenRows(r.link.id)).toHaveLength(1);
  });

  it("Regenerate with the switch on: the editor who regenerates vouches for the new screen; with it off the voucher is carried; a quick match's stays the system user", async () => {
    const voucherOf = async (tvLinkId: string): Promise<string | null> =>
      (await sql<{ by: string | null }[]>`select scoring_qr_by as by from tv_links where id = ${tvLinkId}`)[0]!.by;
    // On: the owner turned it on, an admin regenerates.
    const on = await rig();
    const admin = await adminOf(on.day);
    expect(await voucherOf(on.link.id), "premise: the owner vouches for the screen").toBe(on.day.auth.userId);
    const fresh = await regenerateTvLink(admin, on.link.id);
    expect(await voucherOf(fresh.id)).toBe(admin.userId);
    expect((await resolveDeviceLinkToken(await mint(fresh, on.f1.id))).issued_by, "the new screen's link names the admin").toBe(admin.userId);

    // Off: the owner turned it on, then off; an admin regenerates. The voucher is carried (the switch alone says off), and the
    // screen mints nothing until somebody turns it on, who then vouches.
    const off = await rig();
    await setScoringQr(off.day.auth, off.link.id, false);
    const admin2 = await adminOf(off.day);
    const freshOff = await regenerateTvLink(admin2, off.link.id);
    expect(freshOff.scoringQr).toBe(false);
    expect(await voucherOf(freshOff.id)).toBe(off.day.auth.userId);
    expect(await getScoringQrUrl(freshOff, off.f1.id, NOW)).toBeNull();

    // A quick match: its only actor is the quick match system user (`systemAuth`), and its screen stays vouched for by that user.
    const qm = await makeQuickMatch();
    const qmLink = await createQuickMatchTvLink(qm);
    const qmFresh = await regenerateTvLink(systemAuth(), qmLink.id);
    expect(await voucherOf(qmFresh.id)).toBe(QUICK_MATCH_SYSTEM_USER_ID);
    const fixtureId = (await getCourtView(qmFresh.code, NOW)).scoringQr.fixtureId;
    expect(fixtureId, "premise: the quick match's screen offers its first match").not.toBeNull();
    expect((await resolveDeviceLinkToken(await mint(qmFresh, fixtureId!))).issued_by).toBe(QUICK_MATCH_SYSTEM_USER_ID);
  });
});

// ── the day gate: an organiser's screen offers today's matches only (owner ruling G1, 2026-12-07) ──────────────────────────
/** The local midnight the day gate tests stand either side of: 2026-11-08 00:00 in Asia/Kolkata, which is UTC+05:30 all year (no
 *  daylight saving), so 2026-11-07 18:30 UTC. In the org's zone (Europe/Amsterdam, UTC+01:00 in November) and in UTC, both
 *  instants are the evening of the 7th: a gate read in either of those zones answers differently from the venue's. */
const KOLKATA_MIDNIGHT = Date.parse("2026-11-07T18:30:00.000Z");
const TONIGHT = new Date(KOLKATA_MIDNIGHT - 1); // 23:59:59.999 on the 7th, Kolkata
const MORNING = new Date(KOLKATA_MIDNIGHT); // 00:00:00.000 on the 8th, Kolkata

/** Put a fixture on `court` at the instant `isoUtc`, bypassing every gate (as `place` does, with an absolute time). */
async function placeAtInstant(day: Day, fixtureId: string, isoUtc: string, court: string): Promise<void> {
  await sql`update fixtures set scheduled_at = ${isoUtc}, court_id = ${court}, venue_id = ${day.venueOf[court]!} where id = ${fixtureId}`;
}

describe.skipIf(!HAS_DB)("the day gate: an organiser's screen mints for a match in play or planned for today, in the venue's zone", () => {
  it("tomorrow's first match mints NO link tonight, and mints the moment the venue's day rolls; a live match across midnight keeps its link", async () => {
    const day = await seedDay();
    await publish(day.comp.id);
    await sql`update schedule_settings set tz = 'Asia/Kolkata' where division_id = ${day.comp.divisionId}`;
    const [p1, p2, p3, p4] = day.comp.pairs;
    const tomorrow = between(day.comp, p1!, p2!);
    const acrossMidnight = between(day.comp, p3!, p4!);
    await placeAtInstant(day, tomorrow.id, "2026-11-08T03:30:00.000Z", day.courts.c1); // 09:00 on the 8th, Kolkata
    await placeAtInstant(day, acrossMidnight.id, "2026-11-07T18:00:00.000Z", day.courts.c2); // 23:30 on the 7th, Kolkata
    const c1 = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c1, scoringQr: true });
    const c2 = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c2, scoringQr: true });

    expect(await getScoringQrUrl(c1, tomorrow.id, TONIGHT), "tonight").toBeNull();
    expect(await fixtureLinkCount(tomorrow.id), "nothing written tonight").toBe(0);
    const rolled = tokenOf(await getScoringQrUrl(c1, tomorrow.id, MORNING));
    expect(await resolveDeviceLinkToken(rolled)).toMatchObject({ fixture_id: tomorrow.id, issued_by: day.auth.userId });

    // A match planned for 23:30: offered on its own day; still unplayed when the day rolls, it is not up next any more; in play, it
    // shows (and is scored) whatever its planned day, through the same link.
    const before = tokenOf(await getScoringQrUrl(c2, acrossMidnight.id, TONIGHT));
    expect(await getScoringQrUrl(c2, acrossMidnight.id, MORNING), "an unplayed match of the day before").toBeNull();
    await setStatus(acrossMidnight.id, "in_play");
    expect(await getScoringQrUrl(c2, acrossMidnight.id, MORNING), "in play across midnight: the same link").toBe(`/score/${before}`);
    expect(await doorSays(before)).toBe("LIVE");
  });

  it("a quick match has no schedule and no day gate: its screen mints whatever the clock says", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    let checked = 0;
    for (const clock of [new Date("2020-01-01T00:00:00.000Z"), NOW, new Date("2031-06-30T23:59:59.999Z")]) {
      const fixtureId = (await getCourtView(link.code, clock)).scoringQr.fixtureId;
      expect(fixtureId, `the screen offers its first match at ${clock.toISOString()}`).not.toBeNull();
      expect(await doorSays(tokenOf(await getScoringQrUrl(link, fixtureId!, clock)))).toBe("LIVE");
      checked++;
    }
    expect(checked).toBe(3);
  });
});

// ── (a)(f) only the match the screen shows ─────────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("(a)(f) only the match the screen shows, whatever the caller passes", () => {
  it("the queued match behind a live one, another court's, another competition's on the SAME court, another org's, junk: null and no row; the live one mints (positive pair)", async () => {
    const r = await rig();
    const stranger = await rig(); // another org; its court 1 has a live match too
    // Another competition of the SAME org on the SAME court (courts are org-level), its match in play and started earlier.
    const comp2 = await seedCompetition(r.day.auth, "Other Cup", [[r.day.people[0]!, r.day.people[1]!], [r.day.people[2]!, r.day.people[3]!]], { courts: [r.day.courts.c1] });
    await publish(comp2.id);
    const g = comp2.fixtures[0]!;
    await place(r.day, g.id, -10, r.day.courts.c1);
    await setStatus(g.id, "in_play");
    expect((await getCourtView(r.link.code, NOW)).scoringQr.fixtureId, "premise: the screen shows f1").toBe(r.f1.id);

    const refused: { why: string; id: string }[] = [
      { why: "queued behind the live match", id: r.f2.id },
      { why: "another court", id: r.f3.id },
      { why: "another competition on the same court", id: g.id },
      { why: "another org", id: stranger.f1.id },
      { why: "an unknown uuid", id: randomUUID() },
      { why: "not a uuid", id: "x'; drop table device_links; --" },
      { why: "empty", id: "" },
    ];
    for (const c of refused) {
      expect(await getScoringQrUrl(r.link, c.id, NOW), c.why).toBeNull();
    }
    expect(refused).toHaveLength(7);
    for (const id of [r.f2.id, r.f3.id, g.id, stranger.f1.id]) expect(await fixtureLinkCount(id)).toBe(0);
    expect(await screenRows(r.link.id)).toHaveLength(0);

    const token = await mint(r.link, r.f1.id);
    expect((await resolveDeviceLinkToken(token)).fixture_id).toBe(r.f1.id);
  });
});

// ── (b) the match ends; review focus 4 ─────────────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("(b) the match ends, and the next match (review focus 4)", () => {
  it("the match ends: its link stops at once (no hook of ours runs), the screen offers nothing for it, and the next match's link is a NEW one; the old row is stamped", async () => {
    const r = await rig();
    const t1 = await mint(r.link, r.f1.id);
    await setStatus(r.f1.id, "decided"); // straight into the table: no completion hook exists, and none is needed
    expect(await doorSays(t1)).toBe("LINK_EXPIRED");
    expect(await getScoringQrUrl(r.link, r.f1.id, NOW)).toBeNull();
    expect(await screenRows(r.link.id)).toHaveLength(1);

    expect((await getCourtView(r.link.code, NOW)).scoringQr.fixtureId, "premise: the screen moved on to f2").toBe(r.f2.id);
    const t2 = await mint(r.link, r.f2.id);
    expect(t2).not.toBe(t1);
    expect((await resolveDeviceLinkToken(t2)).fixture_id).toBe(r.f2.id);
    const rows = await screenRows(r.link.id);
    expect(rows.map((x) => [x.fixture_id, x.revoked_at === null])).toEqual([
      [r.f1.id, false],
      [r.f2.id, true],
    ]);
    expect(await doorSays(t1)).not.toBe("LIVE");
  });

  it("the match ends and the switch goes off: the next match gets nothing; switched on again, it does", async () => {
    const r = await rig();
    await mint(r.link, r.f1.id);
    await setStatus(r.f1.id, "decided");
    await setScoringQr(r.day.auth, r.link.id, false);
    expect(await getScoringQrUrl(r.link, r.f2.id, NOW), "the stale object still says on").toBeNull();
    expect(await fixtureLinkCount(r.f2.id)).toBe(0);
    const on = await setScoringQr(r.day.auth, r.link.id, true);
    expect((await resolveDeviceLinkToken(await mint(on, r.f2.id))).fixture_id).toBe(r.f2.id);
  });

  it("a finished match reopened after the screen moved on does not bring its old link back: the screen mints it a new one", async () => {
    const r = await rig();
    const t1 = await mint(r.link, r.f1.id);
    await setStatus(r.f1.id, "decided");
    const t2 = await mint(r.link, r.f2.id);
    await setStatus(r.f1.id, "in_play"); // an organiser's correction reopens it
    expect((await getCourtView(r.link.code, NOW)).scoringQr.fixtureId, "premise: the screen shows f1 again").toBe(r.f1.id);
    expect(await doorSays(t1), "stamped when the screen moved on").toBe("LINK_REVOKED");
    const t3 = await mint(r.link, r.f1.id);
    expect(new Set([t1, t2, t3]).size).toBe(3);
    expect(await doorSays(t2), "f2 is still queued: only the stamp stops it").toBe("LINK_REVOKED");
    expect((await screenRows(r.link.id)).filter((x) => x.revoked_at === null).map((x) => x.fixture_id)).toEqual([r.f1.id]);
  });

  it("every status the database declares: the link resolves exactly while the screen still offers its match", async () => {
    const r = await rig({ live: false });
    const token = await mint(r.link, r.f1.id);
    const statuses = await declaredStatuses();
    expect(statuses).toEqual(expect.arrayContaining(["scheduled", "in_play", "decided", "finalized", "cancelled"]));
    let alive = 0;
    let dead = 0;
    for (const s of statuses) {
      await setStatus(r.f1.id, s);
      const offered = (await getCourtView(r.link.code, NOW)).scoringQr.fixtureId === r.f1.id;
      const says = await doorSays(token);
      expect(says, `${s}: the screen ${offered ? "offers" : "no longer offers"} the match`).toBe(offered ? "LIVE" : "LINK_EXPIRED");
      if (offered) alive++;
      else dead++;
    }
    expect(alive + dead).toBe(statuses.length);
    expect(statuses.length).toBeGreaterThanOrEqual(8);
    expect(alive, "some status keeps it").toBeGreaterThan(0);
    expect(dead, "some status ends it").toBeGreaterThan(0);
  });

  it("the match moves to another court: its link stops at once", async () => {
    const r = await rig();
    const token = await mint(r.link, r.f1.id);
    expect(await doorSays(token)).toBe("LIVE");
    await place(r.day, r.f1.id, 0, r.day.courts.c2);
    expect(await doorSays(token)).toBe("LINK_EXPIRED");
  });
});

// ── (c)(d) the kill switches ───────────────────────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("(c)(d) Revoke, Regenerate and the switch kill the screen's link, stamped in their own transaction", () => {
  it("Revoke: stamped and refused at once; the screen gets nothing more", async () => {
    const r = await rig();
    const token = await mint(r.link, r.f1.id);
    await revokeTvLink(r.day.auth, r.link.id);
    expect((await screenRows(r.link.id)).map((x) => x.revoked_at !== null)).toEqual([true]);
    expect(await doorSays(token)).toBe("LINK_REVOKED");
    expect(await getScoringQrUrl(r.link, r.f1.id, NOW)).toBeNull();
    expect(await screenRows(r.link.id)).toHaveLength(1);
  });

  it("Regenerate: the old screen's link is stamped and refused; the new screen mints its own, vouched for by the same organiser", async () => {
    const r = await rig();
    const token = await mint(r.link, r.f1.id);
    const fresh = await regenerateTvLink(r.day.auth, r.link.id);
    expect((await screenRows(r.link.id)).map((x) => x.revoked_at !== null)).toEqual([true]);
    expect(await doorSays(token)).toBe("LINK_REVOKED");
    expect(await getScoringQrUrl(r.link, r.f1.id, NOW)).toBeNull();
    const next = await mint(fresh, r.f1.id);
    expect(next).not.toBe(token);
    expect(await resolveDeviceLinkToken(next)).toMatchObject({ fixture_id: r.f1.id, issued_by: r.day.auth.userId });
  });

  it("the switch off: stamped and refused at once; on again, a NEW link, and the old one stays dead", async () => {
    const r = await rig();
    const token = await mint(r.link, r.f1.id);
    await setScoringQr(r.day.auth, r.link.id, false);
    expect((await screenRows(r.link.id)).map((x) => x.revoked_at !== null)).toEqual([true]);
    expect(await doorSays(token)).toBe("LINK_REVOKED");
    const on = await setScoringQr(r.day.auth, r.link.id, true);
    const next = await mint(on, r.f1.id);
    expect(next).not.toBe(token);
    expect(await doorSays(token)).toBe("LINK_REVOKED");
    expect(await doorSays(next)).toBe("LIVE");
  });

  it("switching it ON again does not touch a live link; switching another screen off does not touch this one", async () => {
    const r = await rig();
    const token = await mint(r.link, r.f1.id);
    await setScoringQr(r.day.auth, r.link.id, true);
    const other = await createTvLink(r.day.auth, { kind: "court", competitionId: r.day.comp.id, courtId: r.day.courts.c2, scoringQr: true });
    await mint(other, r.f3.id);
    await setScoringQr(r.day.auth, other.id, false);
    await revokeTvLink(r.day.auth, other.id);
    expect(await doorSays(token)).toBe("LIVE");
    expect((await screenRows(r.link.id)).map((x) => x.revoked_at)).toEqual([null]);
  });

  it("a hook that never ran (the switch, or the revoke, written straight into the table): the link is refused all the same", async () => {
    const off = await rig();
    const t1 = await mint(off.link, off.f1.id);
    expect(await doorSays(t1)).toBe("LIVE");
    await sql`update tv_links set scoring_qr = false where id = ${off.link.id}`;
    expect((await hashOf(t1))[0]!.revoked_at, "premise: nothing stamped the row").toBeNull();
    expect(await doorSays(t1)).toBe("LINK_REVOKED");

    const gone = await rig();
    const t2 = await mint(gone.link, gone.f1.id);
    expect(await doorSays(t2)).toBe("LIVE");
    await sql`update tv_links set revoked_at = now() where id = ${gone.link.id}`;
    expect((await hashOf(t2))[0]!.revoked_at).toBeNull();
    expect(await doorSays(t2)).toBe("LINK_REVOKED");
  });

  it("the switch going off while the screen is minting: whichever runs first, no live link is left behind", async () => {
    // The switch first, the mint second: the mint must see the switch off.
    const a = await rig();
    const [off, minted] = await raceOnLockedRow(a.link.id, [() => setScoringQr(a.day.auth, a.link.id, false), () => getScoringQrUrl(a.link, a.f1.id, NOW)]);
    expect(off!.status).toBe("fulfilled");
    expect(minted).toEqual({ status: "fulfilled", value: null });
    expect(await screenRows(a.link.id)).toHaveLength(0);

    // The mint first, the switch second: the switch must stamp what was just minted.
    const b = await rig();
    const [got, off2] = await raceOnLockedRow(b.link.id, [() => getScoringQrUrl(b.link, b.f1.id, NOW), () => setScoringQr(b.day.auth, b.link.id, false)]);
    expect(off2!.status).toBe("fulfilled");
    expect(got!.status).toBe("fulfilled");
    const token = tokenOf((got as PromiseFulfilledResult<string | null>).value);
    expect((await screenRows(b.link.id)).map((x) => x.revoked_at !== null)).toEqual([true]);
    expect(await doorSays(token)).toBe("LINK_REVOKED");
  });

  it("Revoke or Regenerate landing while the screen is minting: if they run first, nothing is minted for the dead screen; if the mint runs first, they stamp it", async () => {
    const doors: { name: string; run: (r: Rig) => Promise<unknown> }[] = [
      { name: "Revoke", run: (r) => revokeTvLink(r.day.auth, r.link.id) },
      { name: "Regenerate", run: (r) => regenerateTvLink(r.day.auth, r.link.id) },
    ];
    let checked = 0;
    for (const door of doors) {
      const first = await rig();
      const [done, minted] = await raceOnLockedRow(first.link.id, [() => door.run(first), () => getScoringQrUrl(first.link, first.f1.id, NOW)]);
      expect(done!.status, door.name).toBe("fulfilled");
      expect(minted, `${door.name} first: the mint sees the screen gone`).toEqual({ status: "fulfilled", value: null });
      expect(await screenRows(first.link.id), door.name).toHaveLength(0);

      const second = await rig();
      const [got, done2] = await raceOnLockedRow(second.link.id, [() => getScoringQrUrl(second.link, second.f1.id, NOW), () => door.run(second)]);
      expect(done2!.status, door.name).toBe("fulfilled");
      const token = tokenOf((got as PromiseFulfilledResult<string | null>).value);
      expect((await screenRows(second.link.id)).map((x) => x.revoked_at !== null), `${door.name} second: it stamps the mint`).toEqual([true]);
      expect(await doorSays(token)).toBe("LINK_REVOKED");
      checked++;
    }
    expect(checked).toBe(2);
  });
});

// ── two at once: the locks a mint takes (the screen link's row, then the fixture's link lock) ─────────────────────────────
describe.skipIf(!HAS_DB)("two calls at once on one match: one live link, never a dead one on the screen", () => {
  it("two polls of the same screen on the same match, both in flight: ONE link, and both are shown it", async () => {
    const r = await rig();
    const held = await holdUserRow(r.day.auth.userId!); // the voucher: the first poll's insert parks on it
    let a!: Promise<string | null>;
    let b!: Promise<string | null>;
    try {
      a = getScoringQrUrl(r.link, r.f1.id, NOW);
      expect(await waitParkedBehind(held.pid, 1), "premise: the first poll is at its insert").toBe("parked");
      b = getScoringQrUrl(r.link, r.f1.id, NOW);
      expect(await waitParkedBehind(held.pid, 2), "premise: the second poll is in flight behind it").toBe("parked");
    } finally {
      await held.release();
    }
    const [pa, pb] = await Promise.all([a, b]);
    expect(pb).toBe(pa);
    const rows = await screenRows(r.link.id);
    expect(rows.map((x) => x.revoked_at)).toEqual([null]);
    expect(await doorSays(tokenOf(pa))).toBe("LIVE");
  });

  it("the console's Revoke & reissue in flight while the screen polls: the screen is shown a link that outlives the reissue, never the one it kills", async () => {
    const r = await rig();
    const old = await mint(r.link, r.f1.id);
    const held = await holdUserRow(r.day.auth.userId!); // the reissue's insert parks on it, its revoke already written
    let reissue!: Promise<Awaited<ReturnType<typeof createDeviceLink>>>;
    let poll!: Promise<string | null>;
    try {
      reissue = createDeviceLink(r.day.auth, r.f1.id, null);
      expect(await waitParkedBehind(held.pid, 1), "premise: the reissue has revoked and is at its insert").toBe("parked");
      poll = getScoringQrUrl(r.link, r.f1.id, NOW);
      // The poll either waits for the reissue (the fixture's link lock) or, if nothing makes it wait, answers at once.
      await waitParkedBehind(held.pid, 2, poll);
    } finally {
      await held.release();
    }
    const reissued = await reissue;
    const shown = tokenOf(await poll);
    expect(await doorSays(old), "the reissue killed the screen's old link").toBe("LINK_REVOKED");
    expect(shown, "the screen is not shown the link the reissue killed").not.toBe(old);
    expect(await doorSays(shown)).toBe("LIVE");
    expect(await doorSays(reissued.secret)).toBe("LIVE");
  });
});

// ── the other scoring links of the match ───────────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("the match's other scoring links live in their own lane", () => {
  it("the console's hand-over never re-shows the screen's link and never kills it; the console's active link is its own", async () => {
    const r = await rig();
    const tv = await mint(r.link, r.f1.id);
    expect(await getActiveDeviceLink(r.day.auth, r.f1.id), "the screen's link is not the console's").toBeNull();
    const handed = await ensureDeviceLink(r.day.auth, r.f1.id);
    expect(handed.minted).toBe(true);
    expect(handed.secret).not.toBe(tv);
    expect(await doorSays(tv), "the hand-over did not kill the screen's link").toBe("LIVE");
    expect((await getActiveDeviceLink(r.day.auth, r.f1.id))?.id).toBe(handed.row.id);
    const again = await ensureDeviceLink(r.day.auth, r.f1.id);
    expect([again.minted, again.secret]).toEqual([false, handed.secret]);
    expect(await getScoringQrUrl(r.link, r.f1.id, NOW), "and the screen never re-shows the console's").toBe(`/score/${tv}`);
    expect(await doorSays(tv)).toBe("LIVE");
  });

  it("the console's Revoke & reissue still kills EVERY link of the match, the screen's too; the screen then mints a new one", async () => {
    const r = await rig();
    const tv = await mint(r.link, r.f1.id);
    const reissued = await createDeviceLink(r.day.auth, r.f1.id, null);
    expect(await doorSays(tv)).toBe("LINK_REVOKED");
    expect(await doorSays(reissued.secret)).toBe("LIVE");
    const next = await mint(r.link, r.f1.id);
    expect(next).not.toBe(tv);
    expect(await doorSays(reissued.secret), "and the screen's new link kills nothing of the console's").toBe("LIVE");
  });

  it("a printed scorer sheet beside a live screen link: the sheet prints its own link, and the screen's keeps working", async () => {
    const r = await rig({ live: false });
    const tv = await mint(r.link, r.f1.id);
    const sheet = await buildScorerSheet(r.day.auth, r.day.comp.id, "2026-11-07", ORIGIN, "en", { printedAt: "2026-11-07T06:00:00.000Z" });
    const card = sheet.pages.flatMap((p) => p.rows).find((row) => row.fixtureId === r.f1.id);
    expect(card, "premise: the sheet carries f1").toBeDefined();
    const printed = card!.url.split("/score/")[1]!;
    expect(printed).not.toBe(tv);
    expect(await doorSays(printed)).toBe("LIVE");
    expect(await doorSays(tv)).toBe("LIVE");
  });

  it("a capture phone or a Match Day code asks for the match's link: never the screen's", async () => {
    const r = await rig();
    const tv = await mint(r.link, r.f1.id);
    const got = await withTenant(r.day.orgId, (tx) => provideSealedLink(tx, r.f1.id, r.day.auth.userId!));
    expect(got.kind).toBe("link");
    expect(got.kind === "link" && got.secret).not.toBe(tv);
    expect(await doorSays(tv)).toBe("LIVE");
  });

  it("a quick match: the screen's link is vouched for by the quick match system user, the guest's Score link is a second one, and the guest's switch kills only the screen's", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    expect(link.scoringQr, "premise: a quick match's screen is on by default").toBe(true);
    const fixtureId = (await getCourtView(link.code, NOW)).scoringQr.fixtureId;
    expect(fixtureId, "premise: the screen offers the first match").not.toBeNull();
    const tv = await mint(link, fixtureId!);
    expect(await resolveDeviceLinkToken(tv)).toMatchObject({ fixture_id: fixtureId, org_id: QUICK_MATCH_SYSTEM_ORG_ID, issued_by: QUICK_MATCH_SYSTEM_USER_ID });
    const guest = await ensureGuestDeviceLink(qm, fixtureId!);
    expect(guest.secret).not.toBe(tv);
    expect(await doorSays(tv)).toBe("LIVE");
    await setScoringQr(systemAuth(), link.id, false);
    expect(await doorSays(tv)).toBe("LINK_REVOKED");
    expect(await doorSays(guest.secret)).toBe("LIVE");
  });
});

// ── inside the minting transaction ─────────────────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("inside the minting transaction (provideTvScoringLink), behind the court read model", () => {
  it("refuses a fixture outside the competition, off the court, with an empty seat, no longer to be played, or not visible; mints the one that is (positive pair)", async () => {
    const r = await rig();
    const stranger = await rig();
    const comp2 = await seedCompetition(r.day.auth, "Other Cup", [[r.day.people[0]!, r.day.people[1]!], [r.day.people[2]!, r.day.people[3]!]], { courts: [r.day.courts.c1] });
    const g = comp2.fixtures[0]!;
    await place(r.day, g.id, 0, r.day.courts.c1);
    // f2 on court 1 with an empty seat; f4 on court 1, decided.
    await sql`update fixtures set away_entrant_id = null where id = ${r.f2.id}`;
    const f4 = r.day.comp.fixtures.find((f) => ![r.f1.id, r.f2.id, r.f3.id].includes(f.id))!;
    await place(r.day, f4.id, 60, r.day.courts.c1);
    await setStatus(f4.id, "decided");
    const cases: { why: string; fixtureId: string }[] = [
      { why: "another competition on the same court", fixtureId: g.id },
      { why: "another court", fixtureId: r.f3.id },
      { why: "an empty seat", fixtureId: r.f2.id },
      { why: "decided", fixtureId: f4.id },
      { why: "another org's (not visible in this tenant)", fixtureId: stranger.f1.id },
      { why: "unknown", fixtureId: randomUUID() },
    ];
    for (const c of cases) {
      expect(await withTenant(r.day.orgId, (tx) => provideTvScoringLink(tx, r.link.id, c.fixtureId)), c.why).toBeNull();
    }
    expect(cases).toHaveLength(6);
    expect(await screenRows(r.link.id)).toHaveLength(0);
    const got = await withTenant(r.day.orgId, (tx) => provideTvScoringLink(tx, r.link.id, r.f1.id));
    expect(got).toMatchObject({ minted: true });
    expect((await resolveDeviceLinkToken(got!.secret)).fixture_id).toBe(r.f1.id);
  });

  it("takes two ids and nothing else: a screen switched off, without a voucher, revoked, or a wall answers null and writes nothing; the screen's own row is the scope (positive pair)", async () => {
    const r = await rig();
    const provide = (tvLinkId: string) => withTenant(r.day.orgId, (tx) => provideTvScoringLink(tx, tvLinkId, r.f1.id));
    // A wall's switch is never turned on through the doors (Task 2): written straight into its row, so only this function's own
    // reading of the row stands between a wall and a link for every match of the competition.
    const wall = await createTvLink(r.day.auth, { kind: "wall", competitionId: r.day.comp.id });
    await sql`update tv_links set scoring_qr = true, scoring_qr_by = ${r.day.auth.userId!} where id = ${wall.id}`;
    const cases: { why: string; id: string; set: () => Promise<unknown>; undo: () => Promise<unknown> }[] = [
      { why: "the switch off", id: r.link.id, set: () => sql`update tv_links set scoring_qr = false where id = ${r.link.id}`, undo: () => sql`update tv_links set scoring_qr = true where id = ${r.link.id}` },
      { why: "no voucher", id: r.link.id, set: () => sql`update tv_links set scoring_qr_by = null where id = ${r.link.id}`, undo: () => sql`update tv_links set scoring_qr_by = ${r.day.auth.userId!} where id = ${r.link.id}` },
      { why: "revoked", id: r.link.id, set: () => sql`update tv_links set revoked_at = now() where id = ${r.link.id}`, undo: () => sql`update tv_links set revoked_at = null where id = ${r.link.id}` },
      { why: "a wall", id: wall.id, set: async () => undefined, undo: async () => undefined },
      { why: "an unknown screen", id: randomUUID(), set: async () => undefined, undo: async () => undefined },
    ];
    for (const c of cases) {
      await c.set();
      expect(await provide(c.id), c.why).toBeNull();
      await c.undo();
    }
    expect(cases).toHaveLength(5);
    expect(await fixtureLinkCount(r.f1.id), "nothing written").toBe(0);
    const got = await provide(r.link.id);
    expect(got, "the screen as it is: a link").toMatchObject({ minted: true });
    expect(await resolveDeviceLinkToken(got!.secret)).toMatchObject({ fixture_id: r.f1.id, issued_by: r.day.auth.userId });
  });

  it("re-shows the screen's own link only when its sealed secret IS that row's: a swapped envelope is stamped and replaced, never shown", async () => {
    const r = await rig();
    const tv = await mint(r.link, r.f1.id);
    const handed = await ensureDeviceLink(r.day.auth, r.f1.id);
    await sql`
      update device_links set secret_enc = (select secret_enc from device_links where id = ${handed.row.id})
       where tv_link_id = ${r.link.id} and revoked_at is null`;
    logged.calls.length = 0;
    const next = await mint(r.link, r.f1.id);
    expect(next).not.toBe(handed.secret);
    expect(next).not.toBe(tv);
    expect((await screenRows(r.link.id)).map((x) => x.revoked_at !== null)).toEqual([true, false]);
    expect(logged.calls.some((c) => c.level === "warn"), "the swap is reported").toBe(true);
    const text = JSON.stringify(logged.calls.map((c) => c.args));
    for (const secret of [tv, next, handed.secret]) expect(text).not.toContain(secret);
  });

  it("a screen whose switch is on but whose voucher is gone mints nothing until somebody turns the switch on again", async () => {
    const r = await rig();
    await sql`update tv_links set scoring_qr_by = null where id = ${r.link.id}`; // what `on delete set null` leaves behind
    expect(await getScoringQrUrl(r.link, r.f1.id, NOW)).toBeNull();
    expect(await fixtureLinkCount(r.f1.id)).toBe(0);
    const on = await setScoringQr(r.day.auth, r.link.id, true);
    expect((await resolveDeviceLinkToken(await mint(on, r.f1.id))).issued_by).toBe(r.day.auth.userId);
  });

  it("a server without DEVICE_LINK_KEK refuses with the configuration error and writes nothing", async () => {
    const r = await rig();
    vi.stubEnv("DEVICE_LINK_KEK", "");
    try {
      await expect(getScoringQrUrl(r.link, r.f1.id, NOW)).rejects.toMatchObject({ status: 503, code: "DEVICE_LINK_KEK_MISSING" });
    } finally {
      vi.stubEnv("DEVICE_LINK_KEK", KEK);
    }
    expect(await fixtureLinkCount(r.f1.id)).toBe(0);
    tokenOf(await getScoringQrUrl(r.link, r.f1.id, NOW));
  });
});

// ── (g) logs ───────────────────────────────────────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("(g) nothing secret reaches a log", () => {
  it("a whole screen lifecycle logs ids, never a secret, a URL or the screen code", async () => {
    logged.calls.length = 0;
    const r = await rig();
    const t1 = await mint(r.link, r.f1.id);
    await mint(r.link, r.f1.id);
    await setStatus(r.f1.id, "decided");
    await getScoringQrUrl(r.link, r.f1.id, NOW);
    const t2 = await mint(r.link, r.f2.id);
    await setScoringQr(r.day.auth, r.link.id, false);
    const fresh = await regenerateTvLink(r.day.auth, r.link.id);
    await revokeTvLink(r.day.auth, fresh.id);
    const text = JSON.stringify(logged.calls.map((c) => c.args));
    for (const secret of [t1, t2, r.link.code, fresh.code, "/score/"]) expect(text, secret.slice(0, 6)).not.toContain(secret);
    // The positive pair: the lifecycle WAS logged, by ids.
    expect(text).toContain(r.link.id);
    expect(logged.calls.length).toBeGreaterThan(0);
  });

  it("a mint is logged once, by ids; a re-show (every poll of a screen) logs nothing at all", async () => {
    const r = await rig();
    logged.calls.length = 0;
    const minted = (): number =>
      logged.calls.filter((c) => c.level === "info" && c.args.some((a) => typeof a === "string" && a === "tv_scoring_link_minted")).length;
    await mint(r.link, r.f1.id);
    expect(minted(), "the mint").toBe(1);
    const afterMint = logged.calls.length;
    await mint(r.link, r.f1.id);
    await mint(r.link, r.f1.id);
    expect(logged.calls.length, "two re-shows: not one log call").toBe(afterMint);
    await setStatus(r.f1.id, "decided");
    await mint(r.link, r.f2.id);
    expect(minted(), "the next match's mint").toBe(2);
  });
});

// ── the resolver's own reading of a screen's link (pure) ───────────────────────────────────────────────────────────────
describe("tvScoringLinkState: what makes a screen's link refused, read from the screen link and the fixture", () => {
  const tv = { revoked: false, scoringQr: true, courtId: "c1" };
  const fixture = { status: "in_play", courtId: "c1" };
  it("each fact on its own", () => {
    const rows: { why: string; facts: Parameters<typeof tvScoringLinkState>[0]; want: ReturnType<typeof tvScoringLinkState> }[] = [
      { why: "everything holds", facts: { tv, fixture }, want: "live" },
      { why: "the screen link row is gone", facts: { tv: null, fixture }, want: "revoked" },
      { why: "the screen link is revoked", facts: { tv: { ...tv, revoked: true }, fixture }, want: "revoked" },
      { why: "the switch is off", facts: { tv: { ...tv, scoringQr: false }, fixture }, want: "revoked" },
      { why: "the fixture row is gone", facts: { tv, fixture: null }, want: "ended" },
      { why: "the match moved to another court", facts: { tv, fixture: { ...fixture, courtId: "c2" } }, want: "ended" },
      { why: "the match lost its court", facts: { tv, fixture: { ...fixture, courtId: null } }, want: "ended" },
      { why: "a quick match's screen has no court: any court will do", facts: { tv: { ...tv, courtId: null }, fixture: { ...fixture, courtId: "c9" } }, want: "live" },
    ];
    for (const row of rows) expect(tvScoringLinkState(row.facts), row.why).toBe(row.want);
    expect(rows).toHaveLength(8);
  });
});
