// Hall TV court screens, plan Task 1 (docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md; spec
// docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.3, §5.5): the `tv_links` table and the
// link service behind `seazn.club/tv/{code}`.
//
// Expected values come from the spec and the plan, never from the code under test:
//   - a code is 8 base32 characters (RFC 4648 alphabet A-Z 2-7), the plan's `^[A-Z2-7]{8}$`; the encoder is pinned against the
//     RFC's own test vector ("fooba" -> MZXW6YTB), not against a round trip through itself;
//   - an unknown code and a revoked one answer the same, null (plan: "no distinction on the wire");
//   - a quick match's link is ON for scoring by default (spec §5.4, owner 2026-12-06) and lives in the quick match system org.
// Every sweep reports how many items it checked and a zero is a failure (TEST-STRATEGY: anti-vacuity). Sport: a link carries
// no sport (the screen derives it from the court's fixtures, Task 2), so there is no per-sport behaviour to sweep here.
//
// Real Postgres required for the service cases; the pure cases (code shape, encoder) run without it.
import { randomBytes as kekBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, statementCount, withTenant } from "@/lib/db";
import { systemAuth } from "@/lib/quick-match-auth";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { CreateQuickMatch } from "@/server/api-v1/schemas";
import { createCompetition, deleteCompetition } from "@/server/usecases/competitions";
import { createCourt, createVenue, deleteCourt } from "@/server/usecases/venues";
import { createQuickMatchAnyFormat } from "@/server/usecases/__tests__/_quick-match-knockout";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { hardDeleteQuickMatchCompetition } from "@/server/usecases/quick-match-delete";
import { resolveQuickMatchToken, type QuickMatchRow } from "@/server/usecases/quick-match-home";
import { hashVisitorKey, mintVisitorKey } from "@/server/usecases/quick-match-tokens";
import {
  __setTvCodeSourceForTests,
  createQuickMatchTvLink,
  createTvLink,
  encodeTvCode,
  ensureTvLink,
  generateTvCode,
  regenerateTvLink,
  resolveTvCode,
  revokeTvLink,
  setScoringQr,
  type TvLink,
} from "../links";

vi.stubEnv("DEVICE_LINK_KEK", kekBytes(32).toString("hex"));   // a quick match's create seals a device-link secret
// The service and every usecase it drives log a line per write (and the seed helpers do): a green run prints none of them.
// Nothing here asserts on a log line, so the logger is a no-op for the whole file.
vi.mock("@/server/logger", () => {
  const quiet: Record<string, unknown> = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined, trace: () => undefined, fatal: () => undefined };
  quiet.child = () => quiet;
  return { log: quiet };
});
// The create's one analytics event reaches a mock, never PostHog.
vi.mock("@/lib/posthog-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/posthog-server")>()),
  captureServer: vi.fn(),
}));

const HAS_DB = !!process.env.DATABASE_URL;
/** The plan's code shape (Task 1 step 1 and 2), typed from the plan. */
const CODE_RE = /^[A-Z2-7]{8}$/;
/** RFC 4648 §6's alphabet: 32 symbols. Typed from the RFC, never read from the encoder. */
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

afterEach(() => __setTvCodeSourceForTests(null));

// ── the code ────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("tv code", () => {
  it("encodes 5 bytes as 8 RFC 4648 base32 characters (the RFC's own vectors, not a round trip)", () => {
    // RFC 4648 §10: BASE32("foobar") = "MZXW6YTBOI======", so the first five bytes "fooba" are the first eight characters.
    expect(encodeTvCode(Buffer.from("fooba", "utf8"))).toBe("MZXW6YTB");
    expect(encodeTvCode(Uint8Array.from([0, 0, 0, 0, 0]))).toBe("AAAAAAAA");
    expect(encodeTvCode(Uint8Array.from([255, 255, 255, 255, 255]))).toBe("77777777");
  });

  it("refuses anything but 5 bytes: 40 bits is exactly 8 characters, with no padding and no truncation", () => {
    expect(() => encodeTvCode(new Uint8Array(4))).toThrow();
    expect(() => encodeTvCode(new Uint8Array(6))).toThrow();
    expect(() => encodeTvCode(new Uint8Array(0))).toThrow();
  });

  it("generates 8-character base32 codes: 200 of them, each the plan's shape, distinct, and using the whole alphabet", () => {
    const codes = Array.from({ length: 200 }, () => generateTvCode());
    expect(codes).toHaveLength(200);
    for (const c of codes) expect(c, c).toMatch(CODE_RE);
    expect(new Set(codes).size, "200 random 40-bit codes collide with probability ~1e-8: a repeat is a broken source").toBe(200);
    // 1600 symbols over 32 letters: a letter missing has probability ~3e-21, so an alphabet short of a symbol is a defect.
    const seen = new Set(codes.join(""));
    expect([...seen].sort().join("")).toBe([...BASE32_ALPHABET].sort().join(""));
  });
});

/** A barrier at the one point the slot lock must separate: after a create has found no live link and before it inserts (the
 *  code source is asked exactly there). Without the lock two concurrent creates both arrive within the window, both insert, and
 *  the unique index throws at the second. With it the second is parked on the lock, never arrives, and the first goes on when
 *  the window runs out. Returns how many creates reached the insert. */
function holdBeforeInsert(): { arrivals: () => number } {
  let arrivals = 0;
  let bothArrived!: () => void;
  const both = new Promise<void>((resolve) => { bothArrived = resolve; });
  __setTvCodeSourceForTests(async () => {
    arrivals += 1;
    if (arrivals === 2) bothArrived();
    await Promise.race([both, new Promise<void>((resolve) => setTimeout(resolve, 1000))]);
    return generateTvCode();
  });
  return { arrivals: () => arrivals };
}

/** The pooled `sql` rows of a backend parked on a row lock over `tv_links`: the test's own proof that a call has reached the
 *  lock and is waiting, so no race below depends on a sleep. */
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

/**
 * Race `calls` for one link's row, deterministically: the test holds the row's lock, starts the calls one at a time, waits until
 * each is parked behind that lock, then lets go. The first call is queued first, so it is the one that runs first. `marks[i]` is
 * the database clock (microseconds, as text) taken just before call i started, so a stamp can be placed against it exactly.
 */
async function raceOnLockedRow(
  linkId: string,
  calls: readonly (() => Promise<unknown>)[],
): Promise<{ results: PromiseSettledResult<unknown>[]; marks: string[] }> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let locked!: () => void;
  const hasLock = new Promise<void>((resolve) => { locked = resolve; });
  const holder = sql.begin(async (tx) => {
    await tx`select id from tv_links where id = ${linkId} for update`;
    locked();
    await gate;
  });
  await hasLock;
  const running: Promise<PromiseSettledResult<unknown>>[] = [];
  const marks: string[] = [];
  try {
    for (const call of calls) {
      const [t] = await sql<{ t: string }[]>`select clock_timestamp()::text as t`;
      marks.push(t!.t);
      running.push(call().then((value) => ({ status: "fulfilled", value }) as const, (reason: unknown) => ({ status: "rejected", reason }) as const));
      await waitForParked(running.length);
    }
  } finally {
    release();
    await holder;
  }
  return { results: await Promise.all(running), marks };
}

// ── the service (real Postgres) ─────────────────────────────────────────────────────────────────────────────────────────
interface Rig {
  auth: AuthCtx;
  orgId: string;
  competitionId: string;
  courtId: string;
  /** A second court of the same org, for "one link per court". */
  courtId2: string;
}

async function rig(): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const competition = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: "TV Cup " + randomUUID().slice(0, 6),
    visibility: "private",
    branding: {},
  });
  const venue = await createVenue(auth, { name: "Hall " + randomUUID().slice(0, 4), sort: 0 });
  const court = await createCourt(auth, venue.id, { name: "Court 1", sort: 0, tags: [] });
  const court2 = await createCourt(auth, venue.id, { name: "Court 2", sort: 1, tags: [] });
  return { auth, orgId: auth.orgId, competitionId: competition.id, courtId: court.id, courtId2: court2.id };
}

const asRole = (auth: AuthCtx, role: "viewer" | "admin"): AuthCtx => ({ ...auth, role });
const rowsFor = async (orgId: string): Promise<number> => {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from tv_links where org_id = ${orgId}`;
  return r!.n;
};
const liveRowsFor = async (competitionId: string): Promise<number> => {
  const [r] = await sql<{ n: number }[]>`
    select count(*)::int as n from tv_links where competition_id = ${competitionId} and revoked_at is null`;
  return r!.n;
};
const revokedAtOf = async (id: string): Promise<Date | null> => {
  const [r] = await sql<{ revoked_at: Date | null }[]>`select revoked_at from tv_links where id = ${id}`;
  if (!r) throw new Error(`precondition: tv link ${id} has no row`);
  return r.revoked_at;
};
const courtLink = (r: Rig, courtId = r.courtId, scoringQr?: boolean): Promise<TvLink> =>
  createTvLink(r.auth, { kind: "court", competitionId: r.competitionId, courtId, ...(scoringQr === undefined ? {} : { scoringQr }) });

// ── a quick match, made by the real producer ─────────────────────────────────────────────────────────────────────────────
let BADMINTON_V: string;
const SIDES = ["Ravi & Sam", "Priya & Tom", "Lee & Ana", "Jo & Max"];
const createdQuickMatchCompetitions: string[] = [];
async function makeQuickMatch(): Promise<QuickMatchRow> {
  const input: CreateQuickMatch = {
    name: `TV qm ${randomUUID().slice(0, 8)}`,
    sport_key: "badminton",
    variant_key: BADMINTON_V,
    kind: "pair",
    format: "league",
    sides: SIDES,
    plays: 1,
    email: null,
    locale: "en",
  };
  const out = await createQuickMatchAnyFormat(input, { visitorHash: hashVisitorKey(mintVisitorKey()) });
  createdQuickMatchCompetitions.push(out.competitionId);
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
  for (const id of createdQuickMatchCompetitions) await hardDeleteQuickMatchCompetition(id).catch(() => undefined);
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("createTvLink / resolveTvCode", () => {
  it("a court link: the row as made, resolved by its code (scoring QR off by default, spec 5.4)", async () => {
    const r = await rig();
    const link = await courtLink(r);
    expect(link).toEqual({
      id: expect.any(String),
      code: expect.stringMatching(CODE_RE),
      kind: "court",
      orgId: r.orgId,
      competitionId: r.competitionId,
      courtId: r.courtId,
      quickMatchId: null,
      scoringQr: false,
      revokedAt: null,
    });
    expect(await resolveTvCode(link.code)).toEqual(link);
  });

  it("a wall link: competition only, no court", async () => {
    const r = await rig();
    const wall = await createTvLink(r.auth, { kind: "wall", competitionId: r.competitionId });
    expect(wall).toMatchObject({ kind: "wall", competitionId: r.competitionId, courtId: null, quickMatchId: null });
    expect(await resolveTvCode(wall.code)).toEqual(wall);
  });

  it("scoringQr: true at creation is kept", async () => {
    const r = await rig();
    expect((await courtLink(r, r.courtId, true)).scoringQr).toBe(true);
  });

  it("a court link needs a court, a wall must not carry one, and nothing else is a kind: refused 422, nothing written", async () => {
    const r = await rig();
    await expect(createTvLink(r.auth, { kind: "court", competitionId: r.competitionId })).rejects.toMatchObject({ status: 422 });
    await expect(createTvLink(r.auth, { kind: "wall", competitionId: r.competitionId, courtId: r.courtId })).rejects.toMatchObject({ status: 422 });
    await expect(createTvLink(r.auth, { kind: "tv" as never, competitionId: r.competitionId })).rejects.toMatchObject({ status: 422 });
    expect(await rowsFor(r.orgId)).toBe(0);
  });

  it("a second call for the same court returns the SAME live link (one link per court), the other court gets its own", async () => {
    const r = await rig();
    const first = await courtLink(r);
    const again = await courtLink(r);
    expect(again).toEqual(first);
    const other = await courtLink(r, r.courtId2);
    expect(other.id).not.toBe(first.id);
    expect(other.code).not.toBe(first.code);
    // Both walls and courts: still one live row each, nothing duplicated.
    const wall1 = await createTvLink(r.auth, { kind: "wall", competitionId: r.competitionId });
    const wall2 = await createTvLink(r.auth, { kind: "wall", competitionId: r.competitionId });
    expect(wall2).toEqual(wall1);
    expect(await liveRowsFor(r.competitionId)).toBe(3);
  });

  // Review m2: the route answers 201 when a code was minted and 200 when it re-shows a live link, so the service says which.
  it("ensureTvLink says whether it MINTED: true for a new link, false for the live one re-shown, true again after a revoke (a court and the wall)", async () => {
    const r = await rig();
    const input = { kind: "court" as const, competitionId: r.competitionId, courtId: r.courtId };
    const first = await ensureTvLink(r.auth, input);
    expect(first.minted).toBe(true);
    const again = await ensureTvLink(r.auth, input);
    expect(again).toEqual({ link: first.link, minted: false });
    await revokeTvLink(r.auth, first.link.id);
    const next = await ensureTvLink(r.auth, input);
    expect(next.minted, "a revoked slot is free: the next create mints").toBe(true);
    expect(next.link.code).not.toBe(first.link.code);
    const wall = await ensureTvLink(r.auth, { kind: "wall", competitionId: r.competitionId });
    expect(wall.minted).toBe(true);
    expect(await ensureTvLink(r.auth, { kind: "wall", competitionId: r.competitionId })).toEqual({ link: wall.link, minted: false });
  });

  // Review m5: an archived court is out of every picker and out of the Screens list, so a link made for it could never be shown or revoked.
  it("an archived court is refused 404 (court not found), nothing written; its sibling and the same court un-archived work (the pair)", async () => {
    const r = await rig();
    await sql`update courts set archived_at = now() where id = ${r.courtId}`;
    await expect(courtLink(r, r.courtId)).rejects.toMatchObject({ status: 404, message: "court not found" });
    expect(await liveRowsFor(r.competitionId), "nothing written").toBe(0);
    expect((await courtLink(r, r.courtId2)).courtId, "a court that is not archived is fine").toBe(r.courtId2);
    await sql`update courts set archived_at = null where id = ${r.courtId}`;
    expect((await courtLink(r, r.courtId)).courtId).toBe(r.courtId);
  });

  it("two creates at once for one court make one link: the second waits for the first, and never races it to the insert", async () => {
    const r = await rig();
    const held = holdBeforeInsert();
    const [a, b] = await Promise.all([courtLink(r), courtLink(r)]);
    expect(a.id).toBe(b.id);
    expect(held.arrivals(), "only one create reached the insert").toBe(1);
    expect(await liveRowsFor(r.competitionId)).toBe(1);
  });

  it("an unknown valid-shaped code, and every malformed one, resolve to null", async () => {
    expect(await resolveTvCode("AAAAAAAA")).toBeNull();
    const malformed = ["", "abcd2345", "ABCD234", "ABCD23456", "ABCD1234", "ABCD-234", " ABCD234", "ABCD2345 ", "ABCD2345\n"];
    for (const code of malformed) expect(await resolveTvCode(code), JSON.stringify(code)).toBeNull();
    expect(malformed.length).toBeGreaterThan(5);
  });

  it("a malformed code never reaches the database (no statement issued)", async () => {
    const before = statementCount();
    for (const code of ["", "abcd2345", "ABCD234", "ABCD1234", "x'; drop table tv_links; --"]) {
      expect(await resolveTvCode(code)).toBeNull();
    }
    expect(statementCount() - before).toBe(0);
    // The positive pair: a well-formed code IS looked up, so the counter above can see a statement.
    await resolveTvCode("AAAAAAAA");
    expect(statementCount() - before).toBeGreaterThan(0);
  });
});

describe.skipIf(!HAS_DB)("who may manage a link", () => {
  it("refuses a viewer, an API key, a device link and a user-less session: 403 from each door, and no row written", async () => {
    const r = await rig();
    const viewer = asRole(r.auth, "viewer");
    const apiKey: AuthCtx = { orgId: r.orgId, via: "api_key", userId: null, role: null, keyId: randomUUID(), keyScopes: ["write"] };
    const deviceLink: AuthCtx = { ...r.auth, via: "device_link", deviceLinkId: randomUUID() };
    const live = await courtLink(r);
    const attempts: { who: string; auth: AuthCtx }[] = [
      { who: "viewer", auth: viewer },
      { who: "api key", auth: apiKey },
      { who: "device link", auth: deviceLink },
      { who: "session with no user", auth: { ...r.auth, userId: null } },
    ];
    for (const { who, auth } of attempts) {
      const doors: Record<string, () => Promise<unknown>> = {
        create: () => createTvLink(auth, { kind: "wall", competitionId: r.competitionId }),
        setScoringQr: () => setScoringQr(auth, live.id, true),
        regenerate: () => regenerateTvLink(auth, live.id),
        revoke: () => revokeTvLink(auth, live.id),
      };
      for (const [door, call] of Object.entries(doors)) {
        await expect(call(), `${who} -> ${door}`).rejects.toMatchObject({ status: 403 });
      }
    }
    // Nothing moved: the one live court link is untouched, no wall was made.
    expect(await resolveTvCode(live.code)).toEqual(live);
    expect(await rowsFor(r.orgId)).toBe(1);
  });

  it("an admin session may manage (the editor roles are owner and admin)", async () => {
    const r = await rig();
    const link = await createTvLink(asRole(r.auth, "admin"), { kind: "wall", competitionId: r.competitionId });
    expect(link.kind).toBe("wall");
  });

  it("another org's manager reaches nothing: 404 for its competition, its court and its link, no row written", async () => {
    const a = await rig();
    const b = await rig();
    const aLink = await courtLink(a);
    await expect(createTvLink(b.auth, { kind: "wall", competitionId: a.competitionId })).rejects.toMatchObject({ status: 404 });
    await expect(createTvLink(b.auth, { kind: "court", competitionId: b.competitionId, courtId: a.courtId })).rejects.toMatchObject({ status: 404 });
    await expect(setScoringQr(b.auth, aLink.id, true)).rejects.toMatchObject({ status: 404 });
    await expect(regenerateTvLink(b.auth, aLink.id)).rejects.toMatchObject({ status: 404 });
    // Revoke is idempotent for a link that is already revoked, but a stranger's link is NOT found, never revoked.
    await expect(revokeTvLink(b.auth, aLink.id)).rejects.toMatchObject({ status: 404 });
    expect(await resolveTvCode(aLink.code)).toEqual(aLink);
    expect(await rowsFor(b.orgId)).toBe(0);
  });

  it("a malformed or unknown id is a 404 from every door, never a database error", async () => {
    const r = await rig();
    const bad = ["not-a-uuid", "", randomUUID()];
    let checked = 0;
    for (const id of bad) {
      await expect(setScoringQr(r.auth, id, true), `setScoringQr ${id}`).rejects.toMatchObject({ status: 404 });
      await expect(regenerateTvLink(r.auth, id), `regenerate ${id}`).rejects.toMatchObject({ status: 404 });
      await expect(revokeTvLink(r.auth, id), `revoke ${id}`).rejects.toMatchObject({ status: 404 });
      checked += 3;
    }
    for (const competitionId of ["not-a-uuid", randomUUID()]) {
      await expect(createTvLink(r.auth, { kind: "wall", competitionId }), `competition ${competitionId}`).rejects.toMatchObject({ status: 404 });
      checked += 1;
    }
    for (const courtId of ["not-a-uuid", randomUUID()]) {
      await expect(createTvLink(r.auth, { kind: "court", competitionId: r.competitionId, courtId }), `court ${courtId}`).rejects.toMatchObject({ status: 404 });
      checked += 1;
    }
    expect(checked).toBe(13);
    expect(await rowsFor(r.orgId)).toBe(0);
  });
});

describe.skipIf(!HAS_DB)("revoke, regenerate, scoring QR", () => {
  it("a revoked code resolves to null, the row stays as history, and a second revoke is a no-op", async () => {
    const r = await rig();
    const link = await courtLink(r);
    expect(await resolveTvCode(link.code)).toEqual(link);
    await revokeTvLink(r.auth, link.id);
    expect(await resolveTvCode(link.code)).toBeNull();
    const revokedAt = await revokedAtOf(link.id);
    expect(revokedAt).toBeInstanceOf(Date);
    await expect(revokeTvLink(r.auth, link.id)).resolves.toBeUndefined();
    expect((await revokedAtOf(link.id))?.getTime(), "a second revoke must not move the stamp").toBe(revokedAt!.getTime());
  });

  it("after a revoke the court can have a new link, with a NEW code: a revoked code is never handed out again", async () => {
    const r = await rig();
    const first = await courtLink(r);
    await revokeTvLink(r.auth, first.id);
    const second = await courtLink(r);
    expect(second.id).not.toBe(first.id);
    expect(second.code).not.toBe(first.code);
    expect(await resolveTvCode(first.code)).toBeNull();
    expect(await resolveTvCode(second.code)).toEqual(second);
    expect(await liveRowsFor(r.competitionId)).toBe(1);
  });

  it("regenerate: the old code is null, the new one resolves, one live link remains, and the settings carry over", async () => {
    const r = await rig();
    const old = await courtLink(r, r.courtId, true);
    const fresh = await regenerateTvLink(r.auth, old.id);
    expect(fresh.id).not.toBe(old.id);
    expect(fresh.code).not.toBe(old.code);
    expect(fresh).toMatchObject({
      kind: "court", orgId: r.orgId, competitionId: r.competitionId, courtId: r.courtId, quickMatchId: null, scoringQr: true, revokedAt: null,
    });
    expect(await resolveTvCode(old.code)).toBeNull();
    expect(await resolveTvCode(fresh.code)).toEqual(fresh);
    expect(await liveRowsFor(r.competitionId)).toBe(1);
    expect(await revokedAtOf(old.id)).toBeInstanceOf(Date);
  });

  it("regenerate twice in a row: each answer replaces the last, still one live link", async () => {
    const r = await rig();
    const a = await createTvLink(r.auth, { kind: "wall", competitionId: r.competitionId });
    const b = await regenerateTvLink(r.auth, a.id);
    const c = await regenerateTvLink(r.auth, b.id);
    expect(new Set([a.code, b.code, c.code]).size).toBe(3);
    expect(await resolveTvCode(a.code)).toBeNull();
    expect(await resolveTvCode(b.code)).toBeNull();
    expect(await resolveTvCode(c.code)).toEqual(c);
    expect(await liveRowsFor(r.competitionId)).toBe(1);
  });

  it("a revoked link cannot be regenerated or changed (404): the court's NEW link is the one to manage", async () => {
    const r = await rig();
    const old = await courtLink(r);
    await revokeTvLink(r.auth, old.id);
    const live = await courtLink(r);
    await expect(regenerateTvLink(r.auth, old.id)).rejects.toMatchObject({ status: 404 });
    await expect(setScoringQr(r.auth, old.id, true)).rejects.toMatchObject({ status: 404 });
    expect(await liveRowsFor(r.competitionId)).toBe(1);
    expect(await resolveTvCode(live.code)).toEqual(live);
  });

  it("two Regenerates of one link at once: one wins, the other is a 404 (never a unique-index error)", async () => {
    const r = await rig();
    const old = await courtLink(r, r.courtId, true);
    const { results } = await raceOnLockedRow(old.id, [() => regenerateTvLink(r.auth, old.id), () => regenerateTvLink(r.auth, old.id)]);
    expect(results.map((x) => x.status)).toEqual(["fulfilled", "rejected"]);
    const [won, lost] = results as [PromiseFulfilledResult<TvLink>, PromiseRejectedResult];
    expect(lost.reason, "the loser finds the link already revoked").toMatchObject({ status: 404 });
    expect(await liveRowsFor(r.competitionId)).toBe(1);
    expect(await resolveTvCode(old.code)).toBeNull();
    expect(await resolveTvCode(won.value.code)).toEqual(won.value);
  });

  it("two Revokes of one link at once: the first stamp stands, the second changes nothing", async () => {
    const r = await rig();
    const link = await courtLink(r);
    const { results, marks } = await raceOnLockedRow(link.id, [() => revokeTvLink(r.auth, link.id), () => revokeTvLink(r.auth, link.id)]);
    expect(results.map((x) => x.status)).toEqual(["fulfilled", "fulfilled"]);
    // The second revoke started after `marks[1]`, the first before it: a stamp placed before the mark is the first revoke's.
    const [placed] = await sql<{ first_stamp: boolean }[]>`
      select revoked_at < ${marks[1]!}::timestamptz as first_stamp from tv_links where id = ${link.id}`;
    expect(placed!.first_stamp, "the stamp must be the first revoke's, not moved by the second").toBe(true);
    expect(await resolveTvCode(link.code)).toBeNull();
  });

  it("setScoringQr turns it on and off, and the resolver sees the change", async () => {
    const r = await rig();
    const link = await courtLink(r);
    expect(link.scoringQr).toBe(false);
    const on = await setScoringQr(r.auth, link.id, true);
    expect(on).toEqual({ ...link, scoringQr: true });
    expect((await resolveTvCode(link.code))?.scoringQr).toBe(true);
    const off = await setScoringQr(r.auth, link.id, false);
    expect(off.scoringQr).toBe(false);
    expect((await resolveTvCode(link.code))?.scoringQr).toBe(false);
    // The code did not move: toggling the QR is not a new link.
    expect(off.code).toBe(link.code);
  });

  // Hall TV Task 9 (spec §5.4, the brief): a competition's WALL has no switch and never a scoring QR. The service is the one place that
  // knows a link's kind atomically, so a wall asked to turn ON is refused 422 and nothing moves; OFF on a wall is a no-op (it is
  // already off), and the same call on a court (the positive pair) goes through.
  it("a wall cannot turn the scoring QR ON (422, row untouched, no voucher stamped); a court can; OFF is allowed on both", async () => {
    const r = await rig();
    const wall = await createTvLink(r.auth, { kind: "wall", competitionId: r.competitionId });
    const court = await courtLink(r);
    const state = async (id: string) =>
      (await sql<{ scoring_qr: boolean; scoring_qr_by: string | null }[]>`select scoring_qr, scoring_qr_by from tv_links where id = ${id}`)[0]!;

    await expect(setScoringQr(r.auth, wall.id, true)).rejects.toMatchObject({ status: 422 });
    expect(await state(wall.id)).toEqual({ scoring_qr: false, scoring_qr_by: null });
    expect((await resolveTvCode(wall.code))?.scoringQr).toBe(false);

    expect((await setScoringQr(r.auth, wall.id, false)).scoringQr).toBe(false);
    expect((await setScoringQr(r.auth, court.id, true)).scoringQr).toBe(true);
    expect((await state(court.id)).scoring_qr_by, "the court's switch records who vouches").toBe(r.auth.userId);

    // A revoked wall asked ON is the same clean 404 as any dead link, not a 422 about a thing that no longer exists.
    await revokeTvLink(r.auth, wall.id);
    await expect(setScoringQr(r.auth, wall.id, true)).rejects.toMatchObject({ status: 404 });
  });
});

describe.skipIf(!HAS_DB)("a link dies with what it points at", () => {
  it("a deleted competition takes its court and wall links with it (resolve is null, never a 500)", async () => {
    const r = await rig();
    const court = await courtLink(r);
    const wall = await createTvLink(r.auth, { kind: "wall", competitionId: r.competitionId });
    await revokeTvLink(r.auth, (await courtLink(r, r.courtId2)).id);
    expect(await rowsFor(r.orgId)).toBe(3);
    await deleteCompetition(r.auth, r.competitionId);
    expect(await resolveTvCode(court.code)).toBeNull();
    expect(await resolveTvCode(wall.code)).toBeNull();
    expect(await rowsFor(r.orgId), "revoked history goes with the competition too").toBe(0);
  });

  it("a deleted court takes its link, and not the wall's", async () => {
    const r = await rig();
    const court = await courtLink(r);
    const wall = await createTvLink(r.auth, { kind: "wall", competitionId: r.competitionId });
    await deleteCourt(r.auth, r.courtId);
    expect(await resolveTvCode(court.code)).toBeNull();
    expect(await resolveTvCode(wall.code)).toEqual(wall);
  });
});

describe.skipIf(!HAS_DB)("quick match link", () => {
  it("is made on demand with the scoring QR ON, in the system org, bound to the quick match and no competition or court", async () => {
    const qm = await makeQuickMatch();
    expect(
      (await sql<{ n: number }[]>`select count(*)::int as n from tv_links where quick_match_id = ${qm.id}`)[0]!.n,
      "creating a quick match makes no link (spec 5.5: on tap, not automatic)",
    ).toBe(0);
    const link = await createQuickMatchTvLink(qm);
    expect(link).toEqual({
      id: expect.any(String),
      code: expect.stringMatching(CODE_RE),
      kind: "court",
      orgId: QUICK_MATCH_SYSTEM_ORG_ID,
      competitionId: null,
      courtId: null,
      quickMatchId: qm.id,
      scoringQr: true,
      revokedAt: null,
    });
    expect(await resolveTvCode(link.code)).toEqual(link);
  });

  it("a second call returns the same link; another quick match gets its own", async () => {
    const qm = await makeQuickMatch();
    const first = await createQuickMatchTvLink(qm);
    expect(await createQuickMatchTvLink(qm)).toEqual(first);
    const other = await createQuickMatchTvLink(await makeQuickMatch());
    expect(other.id).not.toBe(first.id);
    expect(other.code).not.toBe(first.code);
  });

  it("two taps at once make one link: the second waits for the first, and never races it to the insert", async () => {
    const qm = await makeQuickMatch();
    const held = holdBeforeInsert();
    const [a, b] = await Promise.all([createQuickMatchTvLink(qm), createQuickMatchTvLink(qm)]);
    expect(a.id).toBe(b.id);
    expect(held.arrivals(), "only one create reached the insert").toBe(1);
  });

  it("regenerate keeps it a quick match link; the old code dies", async () => {
    const qm = await makeQuickMatch();
    const old = await createQuickMatchTvLink(qm);
    const fresh = await regenerateTvLink(systemAuth(), old.id);
    expect(fresh).toMatchObject({ kind: "court", quickMatchId: qm.id, competitionId: null, courtId: null, scoringQr: true });
    expect(await resolveTvCode(old.code)).toBeNull();
    expect(await resolveTvCode(fresh.code)).toEqual(fresh);
  });

  it("the link row is deleted when the quick match is (the sweep's own delete), live or revoked", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    const qm2 = await makeQuickMatch();
    const revoked = await createQuickMatchTvLink(qm2);
    await withTenant(QUICK_MATCH_SYSTEM_ORG_ID, (tx) => tx`update tv_links set revoked_at = now() where id = ${revoked.id}`);
    const count = async (id: string) =>
      (await sql<{ n: number }[]>`select count(*)::int as n from tv_links where quick_match_id = ${id}`)[0]!.n;
    expect(await count(qm.id)).toBe(1);
    expect(await count(qm2.id)).toBe(1);
    const gone = await hardDeleteQuickMatchCompetition(qm.competitionId);
    expect(gone.deleted).toBe(true);
    await hardDeleteQuickMatchCompetition(qm2.competitionId);
    expect(await count(qm.id)).toBe(0);
    expect(await count(qm2.id)).toBe(0);
    expect(await resolveTvCode(link.code)).toBeNull();
  });

  it("a quick match that is already gone is a 404, not a database error", async () => {
    const qm = await makeQuickMatch();
    await hardDeleteQuickMatchCompetition(qm.competitionId);
    await expect(createQuickMatchTvLink(qm)).rejects.toMatchObject({ status: 404 });
  });
});

describe.skipIf(!HAS_DB)("the code source: a collision retries, five in a row gives up", () => {
  /** A source that answers `script` in order, then random codes; `calls` counts what was asked. */
  const scripted = (script: string[]) => {
    const state = { calls: 0 };
    __setTvCodeSourceForTests(() => {
      const next = script[state.calls];
      state.calls += 1;
      return next ?? generateTvCode();
    });
    return state;
  };

  it("a live code already taken is skipped: the new link gets the next code, after 4 collisions on the 5th try", async () => {
    const r = await rig();
    const taken = await createTvLink(r.auth, { kind: "wall", competitionId: r.competitionId });
    const next = generateTvCode();   // random per run: a fixed literal would already exist on a database a previous run used
    const state = scripted([taken.code, taken.code, taken.code, taken.code, next]);
    const link = await courtLink(r);
    expect(link.code).toBe(next);
    expect(state.calls).toBe(5);
    expect(await resolveTvCode(taken.code)).toEqual(taken);
  });

  it("a REVOKED code counts as taken: it is never issued to anyone else", async () => {
    const r = await rig();
    const old = await courtLink(r);
    await revokeTvLink(r.auth, old.id);
    const next = generateTvCode();
    const state = scripted([old.code, next]);
    const fresh = await courtLink(r);
    expect(fresh.code).toBe(next);
    expect(state.calls).toBe(2);
    expect(await resolveTvCode(old.code)).toBeNull();
  });

  it("five collisions in a row throw, after exactly five tries, and write nothing", async () => {
    const r = await rig();
    const taken = await createTvLink(r.auth, { kind: "wall", competitionId: r.competitionId });
    const before = await rowsFor(r.orgId);
    const state = scripted(Array.from({ length: 12 }, () => taken.code));
    await expect(courtLink(r)).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/code/i) });
    expect(state.calls).toBe(5);
    expect(await rowsFor(r.orgId)).toBe(before);
  });
});

describe.skipIf(!HAS_DB)("the table's own guards (raw inserts, past the service)", () => {
  /** The columns of a wall link, which every case below bends. Fresh code per row. */
  async function base(): Promise<{ r: Rig; wall: () => Record<string, unknown> }> {
    const r = await rig();
    return {
      r,
      wall: () => ({ code: generateTvCode(), kind: "wall", org_id: r.orgId, competition_id: r.competitionId }),
    };
  }
  const sqlState = async (p: Promise<unknown>): Promise<{ code?: string; constraint?: string } | null> => {
    try {
      await p;
      return null;
    } catch (e) {
      const err = e as { code?: string; constraint_name?: string };
      return { code: err.code, constraint: err.constraint_name };
    }
  };

  it("controls: each of the three valid shapes inserts (so the refusals below are the shape, not a broken fixture)", async () => {
    const { r, wall } = await base();
    const qm = await makeQuickMatch();
    await sql`insert into tv_links ${sql(wall())}`;
    await sql`insert into tv_links ${sql({ code: generateTvCode(), kind: "court", org_id: r.orgId, competition_id: r.competitionId, court_id: r.courtId })}`;
    await sql`insert into tv_links ${sql({ code: generateTvCode(), kind: "court", org_id: QUICK_MATCH_SYSTEM_ORG_ID, quick_match_id: qm.id })}`;
    expect(await rowsFor(r.orgId)).toBe(2);
  });

  it("refuses every malformed code and every impossible shape, by the constraint that names it", async () => {
    const { r, wall } = await base();
    const qm = await makeQuickMatch();
    const cases: { name: string; row: Record<string, unknown>; constraint: string }[] = [
      { name: "lowercase code", row: { ...wall(), code: "abcd2345" }, constraint: "tv_links_code_shape" },
      { name: "7 characters", row: { ...wall(), code: "ABCD234" }, constraint: "tv_links_code_shape" },
      { name: "9 characters", row: { ...wall(), code: "ABCD23456" }, constraint: "tv_links_code_shape" },
      { name: "a 1 (not in the alphabet)", row: { ...wall(), code: "ABCD1234" }, constraint: "tv_links_code_shape" },
      { name: "a trailing newline", row: { ...wall(), code: "ABCD2345\n" }, constraint: "tv_links_code_shape" },
      { name: "a wall with a court", row: { ...wall(), court_id: r.courtId }, constraint: "tv_links_shape" },
      { name: "a court link with no court", row: { ...wall(), kind: "court" }, constraint: "tv_links_shape" },
      { name: "a court link with no owner", row: { code: generateTvCode(), kind: "court", org_id: r.orgId, court_id: r.courtId }, constraint: "tv_links_one_owner" },
      { name: "a competition AND a quick match", row: { ...wall(), quick_match_id: qm.id }, constraint: "tv_links_one_owner" },
      { name: "neither a competition nor a quick match", row: { code: generateTvCode(), kind: "wall", org_id: r.orgId }, constraint: "tv_links_one_owner" },
      { name: "a quick match link with a court", row: { code: generateTvCode(), kind: "court", org_id: r.orgId, quick_match_id: qm.id, court_id: r.courtId }, constraint: "tv_links_shape" },
      { name: "a quick match wall", row: { code: generateTvCode(), kind: "wall", org_id: QUICK_MATCH_SYSTEM_ORG_ID, quick_match_id: qm.id }, constraint: "tv_links_shape" },
      { name: "a kind that is not court or wall", row: { ...wall(), kind: "tv" }, constraint: "tv_links_kind_check" },
    ];
    let refused = 0;
    for (const c of cases) {
      const got = await sqlState(sql`insert into tv_links ${sql(c.row)}`);
      expect(got, c.name).toEqual({ code: "23514", constraint: c.constraint });
      refused += 1;
    }
    expect(refused).toBe(cases.length);
    expect(refused).toBeGreaterThan(10);
    expect(await rowsFor(r.orgId)).toBe(0);
  });

  it("a court of another org cannot be linked (the court's own composite key)", async () => {
    const a = await rig();
    const b = await rig();
    const got = await sqlState(sql`insert into tv_links ${sql({
      code: generateTvCode(), kind: "court", org_id: b.orgId, competition_id: b.competitionId, court_id: a.courtId,
    })}`);
    expect(got).toMatchObject({ code: "23503" });
  });

  it("one LIVE link per court, per wall and per quick match; a revoked row does not count", async () => {
    const { r, wall } = await base();
    const qm = await makeQuickMatch();
    const court = () => ({ code: generateTvCode(), kind: "court", org_id: r.orgId, competition_id: r.competitionId, court_id: r.courtId });
    const quick = () => ({ code: generateTvCode(), kind: "court", org_id: QUICK_MATCH_SYSTEM_ORG_ID, quick_match_id: qm.id });
    const shapes: { name: string; row: () => Record<string, unknown>; index: string }[] = [
      { name: "court", row: court, index: "tv_links_one_live_court" },
      { name: "wall", row: wall, index: "tv_links_one_live_wall" },
      { name: "quick match", row: quick, index: "tv_links_one_live_quick_match" },
    ];
    for (const s of shapes) {
      await sql`insert into tv_links ${sql(s.row())}`;
      expect(await sqlState(sql`insert into tv_links ${sql(s.row())}`), `${s.name}: a second live row`).toEqual({ code: "23505", constraint: s.index });
      await sql`update tv_links set revoked_at = now() where ${s.name === "quick match" ? sql`quick_match_id = ${qm.id}` : sql`competition_id = ${r.competitionId} and kind = ${s.name === "wall" ? "wall" : "court"}`}`;
      expect(await sqlState(sql`insert into tv_links ${sql(s.row())}`), `${s.name}: a live row after a revoke`).toBeNull();
    }
    expect(shapes).toHaveLength(3);
  });

  it("a code is unique across EVERY row, revoked included", async () => {
    const { r, wall } = await base();
    const w = wall();
    await sql`insert into tv_links ${sql({ ...w, revoked_at: new Date() })}`;
    const dup = await sqlState(sql`insert into tv_links ${sql({ ...wall(), code: w.code as string, kind: "court", court_id: r.courtId })}`);
    expect(dup).toEqual({ code: "23505", constraint: "tv_links_code_key" });
  });
});

describe.skipIf(!HAS_DB)("row level security and the by-code reader", () => {
  it("another org's session sees no row in the table, yet tv_link_by_code answers for any session (the public reader)", async () => {
    const a = await rig();
    const b = await rig();
    const link = await courtLink(a);
    const seenByB = await withTenant(b.orgId, (tx) => tx<{ n: number }[]>`select count(*)::int as n from tv_links where id = ${link.id}`);
    expect(seenByB[0]!.n).toBe(0);
    const seenByA = await withTenant(a.orgId, (tx) => tx<{ n: number }[]>`select count(*)::int as n from tv_links where id = ${link.id}`);
    expect(seenByA[0]!.n).toBe(1);
    const viaFunction = await withTenant(b.orgId, (tx) => tx<{ id: string; org_id: string }[]>`select id, org_id from tv_link_by_code(${link.code})`);
    expect(viaFunction).toEqual([{ id: link.id, org_id: a.orgId }]);
  });

  it("a session of another org cannot write a row for an org that is not its own", async () => {
    const a = await rig();
    const b = await rig();
    await expect(
      withTenant(b.orgId, (tx) => tx`
        insert into tv_links (code, kind, org_id, competition_id)
        values (${generateTvCode()}, 'wall', ${a.orgId}, ${a.competitionId})`),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await rowsFor(a.orgId)).toBe(0);
  });

  describe("who may EXECUTE tv_link_by_code", () => {
    const SCHEMA = process.env.DB_SCHEMA ?? "seazn_club";
    const MIGRATION_FILE = (() => {
      const dir = path.resolve(__dirname, "../../../../../../db/migration/deltas");
      const found = readdirSync(dir).filter((f) => /^V\d+__tv_links\.sql$/.test(f));   // by suffix: a renumber must not break this
      if (found.length !== 1) throw new Error(`precondition: expected one *__tv_links.sql delta, found ${found.length}`);
      return path.join(dir, found[0]!);
    })();
    const ROLLBACK = new Error("rollback: the ACL probe leaves nothing behind");
    /** Every grantee of the function ("PUBLIC" for grantee 0) and its owner, from the function's own ACL. */
    const aclOf = async (tx: typeof sql): Promise<{ owner: string; grantees: string[] }> => {
      const rows = await tx<{ who: string; owner: string }[]>`
        select case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end as who, pg_get_userbyid(p.proowner) as owner
        from pg_proc p cross join lateral aclexplode(p.proacl) a
        where p.oid = ${`${SCHEMA}.tv_link_by_code(text)`}::regprocedure`;
      if (rows.length === 0) throw new Error("precondition: tv_link_by_code has no ACL entries");
      return { owner: rows[0]!.owner, grantees: rows.map((x) => x.who).sort() };
    };

    it("the owner and app_user only (nothing for PUBLIC, nothing named in the migration)", async () => {
      const { owner, grantees } = await aclOf(sql);
      expect(grantees).toEqual([...new Set([owner, "app_user"])].sort());
    });

    it("the migration's ACL loop revokes a stranger that holds EXECUTE (default privileges on Supabase), and leaves app_user", async () => {
      const migration = readFileSync(MIGRATION_FILE, "utf8");
      expect(migration.match(/^do \$\$/gm) ?? [], "the ACL loop is the file's only do-block").toHaveLength(1);
      // The ACL section: the revoke from PUBLIC, the loop, and the grant to app_user that follows it.
      const section = migration.match(/^revoke execute on function tv_link_by_code\(text\) from public;[\s\S]*?^grant execute on function tv_link_by_code\(text\) to [^;]*;/m);
      expect(section, "the ACL section is found").not.toBeNull();
      const stranger = `tvacl_${randomUUID().slice(0, 8)}`;
      let seen: { before: string[]; after: string[]; owner: string } | null = null;
      await sql
        .begin(async (tx) => {
          await tx.unsafe(`create role ${stranger} nologin`);
          await tx.unsafe(`grant execute on function ${SCHEMA}.tv_link_by_code(text) to ${stranger}`);
          const before = await aclOf(tx as unknown as typeof sql);
          await tx.unsafe(section![0].replaceAll("${flyway:defaultSchema}", SCHEMA));
          const after = await aclOf(tx as unknown as typeof sql);
          seen = { before: before.grantees, after: after.grantees, owner: after.owner };
          throw ROLLBACK;
        })
        .catch((e: unknown) => {
          if (e !== ROLLBACK) throw e;
        });
      expect(seen, "the probe ran").not.toBeNull();
      const s = seen!;
      expect(s.before, "the stranger held EXECUTE before the loop (the control)").toContain(stranger);
      expect(s.after).not.toContain(stranger);
      expect(s.after).toEqual([...new Set([s.owner, "app_user"])].sort());
    });
  });
});
