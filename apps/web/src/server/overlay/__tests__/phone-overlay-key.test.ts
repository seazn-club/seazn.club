// Stage A (the phone draws the score, plan Task 1): the phone's own overlay key. Key = HMAC-SHA256(AUTH_SECRET,
// `overlay-phone:{scope}`), 16 bytes base64url, scope `code:{streamCodeId}` or `court:{courtCodeId}`; never stored. It reads
// a fixture's overlay only while the code it was derived from is ACTIVE (not replaced, not withdrawn, tok not wiped): a
// stream code for that fixture, or a court code whose court the fixture is on (controller's ruling: no date window).
// Every expected key is computed HERE from that rule with node's own crypto, never read back from the module under test.
//
// The pure half runs everywhere; the DB half needs real Postgres and skips without DATABASE_URL like every DB suite. Code
// rows are written through the same writers the usecases use (insertStreamCode / wipeStreamCodeTok), and a court is
// withdrawn through the real `withdrawCourtStream`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { seedOrg, startedDivisionWithFixture } from "@/server/usecases/__tests__/_rig";
import { insertCourtStreamCode, insertStreamCode, wipeStreamCodeTok } from "@/server/relay/secret-columns";
import { rigTarget } from "@/server/relay/__tests__/_session-rig";
import { withdrawCourtStream } from "@/server/usecases/court-streams";
// The constant-time compare, observed (sponsor airtime T4): `phoneKeyScopeFor` must compare EVERY scope, never stop at the
// first hit, so the time taken never says which one matched. Passed through untouched.
vi.mock("../overlay-key", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../overlay-key")>();
  return { ...actual, sameMac: vi.fn(actual.sameMac) };
});
import { overlayKeyFor, sameMac } from "../overlay-key";
import { phoneKeyReadsFixture, phoneKeyScopeFor, phoneOverlayKeyFor } from "../phone-overlay-key";

const HAS_DB = !!process.env.DATABASE_URL;
const SECRET = "unit-phone-overlay-key-secret-0123456789";

/** The ruled construction, spelled independently of the module. */
const ruled = (scope: string): string =>
  createHmac("sha256", SECRET).update(`overlay-phone:${scope}`).digest().subarray(0, 16).toString("base64url");

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("phoneOverlayKeyFor — the ruled construction", () => {
  it("same scope gives same key", () => {
    const id = randomUUID();
    const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: id });
    expect(key === ruled(`code:${id}`), "the ruled construction (compared as a boolean: a failure never prints a key)").toBe(true);
    expect(/^[A-Za-z0-9_-]{22}$/.test(key ?? ""), "22 URL-safe characters").toBe(true);
    expect(phoneOverlayKeyFor({ kind: "code", streamCodeId: id }) === key, "deterministic").toBe(true);
    const court = randomUUID();
    expect(phoneOverlayKeyFor({ kind: "court", courtCodeId: court }) === ruled(`court:${court}`)).toBe(true);
  });

  it("different code gives different key", () => {
    const a = randomUUID();
    const b = randomUUID();
    expect(phoneOverlayKeyFor({ kind: "code", streamCodeId: a }) === phoneOverlayKeyFor({ kind: "code", streamCodeId: b })).toBe(false);
    // The same id under the other kind is another scope, so another key.
    expect(phoneOverlayKeyFor({ kind: "code", streamCodeId: a }) === phoneOverlayKeyFor({ kind: "court", courtCodeId: a })).toBe(false);
  });

  it("no AUTH_SECRET gives null", () => {
    vi.stubEnv("AUTH_SECRET", "");
    expect(phoneOverlayKeyFor({ kind: "code", streamCodeId: randomUUID() })).toBeNull();
    expect(phoneOverlayKeyFor({ kind: "court", courtCodeId: randomUUID() })).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------

const CROCKFORD = "0123456789abcdefghjkmnpqrstvwxyz";
const newCode = (): string => Array.from(randomBytes(12), (b) => CROCKFORD[b % 32]).join("");
const tokHash = (): string => createHash("sha256").update(randomBytes(16)).digest("hex");
const SEALED = Buffer.from("sealed-in-test");

async function rig() {
  const { auth } = await seedOrg();
  const userId = randomUUID();
  const { fixtureIds } = await startedDivisionWithFixture(auth, { fixtures: 2 });
  const [fixtureId, otherFixtureId] = fixtureIds as [string, string];
  const [src] = await sql<{ competition_id: string }[]>`
    select d.competition_id from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId}`;
  const targetId = await rigTarget(auth.orgId, "Club channel");
  const [venue] = await sql<{ id: string }[]>`insert into venues (org_id, name) values (${auth.orgId}, 'Main Arena') returning id`;
  const courts = await sql<{ id: string }[]>`
    insert into courts (venue_id, org_id, name) values (${venue!.id}, ${auth.orgId}, 'Court 1'), (${venue!.id}, ${auth.orgId}, 'Court 2')
    returning id`;
  return {
    auth: { ...auth, userId }, orgId: auth.orgId, userId, fixtureId, otherFixtureId, competitionId: src!.competition_id,
    targetId, courtId: courts[0]!.id, otherCourtId: courts[1]!.id,
  };
}
type Rig = Awaited<ReturnType<typeof rig>>;

const streamCode = (r: Rig, fixtureId: string) =>
  sql.begin((tx) => insertStreamCode(tx, { orgId: r.orgId, fixtureId, code: newCode(), tokHash: tokHash(), tokEnc: SEALED, issuedBy: r.userId }));

const HOUR = 3_600_000;
/** A court link and its code. By default the link is open now (opened an hour ago, expires in a day); `expiresAt` in the
 *  past makes an expired link the sweep has not yet ended. `day` only keeps (court, day) unique when one court has two. */
async function courtCode(
  r: Rig, courtId: string, o: { day?: string; expiresAt?: Date } = {},
): Promise<{ linkId: string; codeId: string }> {
  const expiresAt = o.expiresAt ?? new Date(Date.now() + 24 * HOUR);
  const opensAt = new Date(expiresAt.getTime() - 25 * HOUR);
  const [link] = await sql<{ id: string }[]>`
    insert into court_stream_links (org_id, competition_id, court_id, day, tz, opens_at, expires_at, target_id, created_by)
    values (${r.orgId}, ${r.competitionId}, ${courtId}, ${o.day ?? "2026-11-15"}, 'Europe/London',
            ${opensAt}, ${expiresAt}, ${r.targetId}, ${r.userId})
    returning id`;
  const { id } = await sql.begin((tx) => insertCourtStreamCode(tx, {
    orgId: r.orgId, courtLinkId: link!.id, code: newCode(), tokHash: tokHash(), tokEnc: SEALED, issuedBy: r.userId,
  }));
  return { linkId: link!.id, codeId: id };
}

const putOnCourt = (fixtureId: string, courtId: string) => sql`update fixtures set court_id = ${courtId} where id = ${fixtureId}`;
const codeKey = (id: string) => phoneOverlayKeyFor({ kind: "code", streamCodeId: id })!;
const courtKey = (id: string) => phoneOverlayKeyFor({ kind: "court", courtCodeId: id })!;

describe.skipIf(!HAS_DB)("phoneKeyReadsFixture — only an active code's key reads, and only its own fixture", () => {
  it("active match code key reads its fixture", async () => {
    const r = await rig();
    const { id } = await streamCode(r, r.fixtureId);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, codeKey(id))).toBe(true);
  });

  it("key does not read another fixture", async () => {
    const r = await rig();
    const { id } = await streamCode(r, r.fixtureId);
    await streamCode(r, r.otherFixtureId);
    expect(await phoneKeyReadsFixture(sql, r.otherFixtureId, codeKey(id))).toBe(false);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, codeKey(id)), "its twin still reads").toBe(true);
  });

  it("replaced code key reads nothing", async () => {
    const r = await rig();
    const { id: old } = await streamCode(r, r.fixtureId);
    // Reissue, as reissueStreamCode does it: end the current code `reissued` (tok wiped), mint a fresh one.
    await sql.begin((tx) => wipeStreamCodeTok(tx, old, "reissued", r.userId));
    const { id: fresh } = await streamCode(r, r.fixtureId);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, codeKey(old))).toBe(false);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, codeKey(fresh)), "the new code's key reads").toBe(true);
  });

  it("court key reads the fixture the court is streaming", async () => {
    const r = await rig();
    const { codeId } = await courtCode(r, r.courtId);
    await putOnCourt(r.fixtureId, r.courtId);
    await putOnCourt(r.otherFixtureId, r.otherCourtId);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(codeId))).toBe(true);
    expect(await phoneKeyReadsFixture(sql, r.otherFixtureId, courtKey(codeId)), "a fixture on another court").toBe(false);
    // A court key is never a match key, and a match key never reads by the court: kinds do not cross.
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, codeKey(codeId)), "the court code's id under the code scope").toBe(false);
  });

  it("expired court link key reads nothing", async () => {
    const r = await rig();
    // Expired a minute ago, not withdrawn, its code not yet ended: the window between expiry and the sweep.
    const { codeId } = await courtCode(r, r.courtId, { expiresAt: new Date(Date.now() - 60_000) });
    await putOnCourt(r.fixtureId, r.courtId);
    const [state] = await sql<{ ended: boolean; withdrawn: boolean }[]>`
      select k.ended_at is not null as ended, l.withdrawn_at is not null as withdrawn
        from fixture_stream_codes k join court_stream_links l on l.id = k.court_link_id where k.id = ${codeId}`;
    expect(state, "precondition: only the expiry has passed").toEqual({ ended: false, withdrawn: false });
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(codeId))).toBe(false);
    // `now` is the caller's, as court-streams.ts takes it: the same link read at a time before its expiry still reads.
    const before = new Date(Date.now() - 2 * 60_000);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(codeId), before), "before the expiry").toBe(true);
  });

  it("withdrawn court code key reads nothing", async () => {
    const r = await rig();
    const { linkId, codeId } = await courtCode(r, r.courtId);
    await putOnCourt(r.fixtureId, r.courtId);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(codeId)), "before the withdraw").toBe(true);
    await withdrawCourtStream(r.auth, linkId);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(codeId))).toBe(false);
  });

  it("a withdrawn link whose code is still current reads nothing", async () => {
    const r = await rig();
    const { linkId, codeId } = await courtCode(r, r.courtId);
    await putOnCourt(r.fixtureId, r.courtId);
    await sql`update court_stream_links set withdrawn_at = now(), withdrawn_by = ${r.userId} where id = ${linkId}`;
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(codeId)), "court code current, link withdrawn").toBe(false);
  });

  it("a court code's key never reads another org's fixture: the schema refuses putting it on this org's court", async () => {
    const r = await rig();
    const other = await rig();
    const { codeId } = await courtCode(r, r.courtId);
    // The module has no org check of its own; this pins the composite FK (V367) it relies on instead.
    await expect(putOnCourt(other.fixtureId, r.courtId)).rejects.toMatchObject({ code: "23503" });
    expect(await phoneKeyReadsFixture(sql, other.fixtureId, courtKey(codeId))).toBe(false);
  });

  it("OBS key is not a phone key", async () => {
    const r = await rig();
    await streamCode(r, r.fixtureId);
    const obs = overlayKeyFor(r.fixtureId)!;
    expect(/^[A-Za-z0-9_-]{22}$/.test(obs), "the OBS key has the phone key's shape").toBe(true);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, obs)).toBe(false);
  });

  it("no AUTH_SECRET, garbage, or a key with no code: nothing reads, nothing throws", async () => {
    const r = await rig();
    const { id } = await streamCode(r, r.fixtureId);
    const key = codeKey(id);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, "")).toBe(false);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, "short")).toBe(false);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, codeKey(randomUUID()))).toBe(false);
    vi.stubEnv("AUTH_SECRET", "");
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, key)).toBe(false);
  });
});

describe.skipIf(!HAS_DB)("phoneKeyScopeFor — which active code's key this is (sponsor airtime T4, spec §6.1.4)", () => {
  it("answers the matching scope: a match key its code scope, a court key its court scope; a wrong, ended or empty key null", async () => {
    const r = await rig();
    const { id } = await streamCode(r, r.fixtureId);
    const { codeId: court } = await courtCode(r, r.courtId);
    await putOnCourt(r.fixtureId, r.courtId);
    expect(await phoneKeyScopeFor(sql, r.fixtureId, codeKey(id))).toEqual({ kind: "code", streamCodeId: id });
    expect(await phoneKeyScopeFor(sql, r.fixtureId, courtKey(court))).toEqual({ kind: "court", courtCodeId: court });
    expect(await phoneKeyScopeFor(sql, r.fixtureId, codeKey(randomUUID())), "a key of no code").toBeNull();
    expect(await phoneKeyScopeFor(sql, r.fixtureId, codeKey(court)), "the court code's id under the code scope").toBeNull();
    expect(await phoneKeyScopeFor(sql, r.fixtureId, ""), "empty").toBeNull();
    await sql.begin((tx) => wipeStreamCodeTok(tx, id, "reissued", r.userId));
    expect(await phoneKeyScopeFor(sql, r.fixtureId, codeKey(id)), "an ended code's key").toBeNull();
    expect(await phoneKeyScopeFor(sql, r.fixtureId, courtKey(court)), "the court key still reads").toEqual({ kind: "court", courtCodeId: court });
    // The boolean door and the scope agree, both ways (one compare path).
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, codeKey(id))).toBe(false);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(court))).toBe(true);
  });

  it("compares EVERY scope on a FIRST-scope hit (no early return), and still answers that first scope", async () => {
    const r = await rig();
    const { id } = await streamCode(r, r.fixtureId);
    const courts = [await courtCode(r, r.courtId, { day: "2026-11-15" })];
    await putOnCourt(r.fixtureId, r.courtId);
    // One court holds one link per day: two more courts' worth of scopes would need two more courts, so a second link
    // on the same court on another day is the second court scope.
    courts.push(await courtCode(r, r.courtId, { day: "2026-11-16" }));
    const compares = vi.mocked(sameMac);
    compares.mockClear();
    // The fixture's own code is read first (`activeScopesOf` unions it ahead of the court codes).
    expect(await phoneKeyScopeFor(sql, r.fixtureId, codeKey(id))).toEqual({ kind: "code", streamCodeId: id });
    expect(compares.mock.results[0]?.value, "premise: the FIRST compare is the hit, so an early return would stop at 1").toBe(true);
    expect(compares.mock.calls.length, "every scope compared: the code and both court codes").toBe(1 + courts.length);
  });
});
