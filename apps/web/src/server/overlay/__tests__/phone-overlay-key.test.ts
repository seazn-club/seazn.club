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
import { withdrawCourtStream } from "@/server/usecases/court-streams";
import { overlayKeyFor } from "../overlay-key";
import { phoneKeyReadsFixture, phoneOverlayKeyFor } from "../phone-overlay-key";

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
    expect(key).toBe(ruled(`code:${id}`));
    expect(key).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(phoneOverlayKeyFor({ kind: "code", streamCodeId: id })).toBe(key);
    const court = randomUUID();
    expect(phoneOverlayKeyFor({ kind: "court", courtCodeId: court })).toBe(ruled(`court:${court}`));
  });

  it("different code gives different key", () => {
    const a = randomUUID();
    const b = randomUUID();
    expect(phoneOverlayKeyFor({ kind: "code", streamCodeId: a })).not.toBe(phoneOverlayKeyFor({ kind: "code", streamCodeId: b }));
    // The same id under the other kind is another scope, so another key.
    expect(phoneOverlayKeyFor({ kind: "code", streamCodeId: a })).not.toBe(phoneOverlayKeyFor({ kind: "court", courtCodeId: a }));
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
  const [target] = await sql<{ id: string }[]>`
    insert into org_stream_targets (org_id, kind, label, rtmp_enc)
    values (${auth.orgId}, 'youtube', 'Club channel', ${Buffer.from("not-a-real-envelope")}) returning id`;
  const [venue] = await sql<{ id: string }[]>`insert into venues (org_id, name) values (${auth.orgId}, 'Main Arena') returning id`;
  const courts = await sql<{ id: string }[]>`
    insert into courts (venue_id, org_id, name) values (${venue!.id}, ${auth.orgId}, 'Court 1'), (${venue!.id}, ${auth.orgId}, 'Court 2')
    returning id`;
  return {
    auth: { ...auth, userId }, orgId: auth.orgId, userId, fixtureId, otherFixtureId, competitionId: src!.competition_id,
    targetId: target!.id, courtId: courts[0]!.id, otherCourtId: courts[1]!.id,
  };
}
type Rig = Awaited<ReturnType<typeof rig>>;

const streamCode = (r: Rig, fixtureId: string) =>
  sql.begin((tx) => insertStreamCode(tx, { orgId: r.orgId, fixtureId, code: newCode(), tokHash: tokHash(), tokEnc: SEALED, issuedBy: r.userId }));

async function courtCode(r: Rig, courtId: string, day = "2026-11-15"): Promise<{ linkId: string; codeId: string }> {
  const [link] = await sql<{ id: string }[]>`
    insert into court_stream_links (org_id, competition_id, court_id, day, tz, opens_at, expires_at, target_id, created_by)
    values (${r.orgId}, ${r.competitionId}, ${courtId}, ${day}, 'Europe/London',
            ${day + "T00:00:00Z"}, ${day + "T23:59:59Z"}, ${r.targetId}, ${r.userId})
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

  it("withdrawn court code key reads nothing", async () => {
    const r = await rig();
    const { linkId, codeId } = await courtCode(r, r.courtId);
    await putOnCourt(r.fixtureId, r.courtId);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(codeId)), "before the withdraw").toBe(true);
    await withdrawCourtStream(r.auth, linkId);
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(codeId))).toBe(false);
  });

  it("each part of ACTIVE stands alone: a wiped tok on a current row, or a withdrawn link whose code is still current, reads nothing", async () => {
    const r = await rig();
    const { id } = await streamCode(r, r.fixtureId);
    await sql`update fixture_stream_codes set tok_enc = null where id = ${id}`;   // V430 allows it: only ended ⇒ wiped is checked
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, codeKey(id)), "match code, tok wiped, not ended").toBe(false);

    const { linkId, codeId } = await courtCode(r, r.courtId);
    await putOnCourt(r.fixtureId, r.courtId);
    await sql`update court_stream_links set withdrawn_at = now(), withdrawn_by = ${r.userId} where id = ${linkId}`;
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(codeId)), "court code current, link withdrawn").toBe(false);

    const { codeId: wiped } = await courtCode(r, r.courtId, "2026-11-16");
    await sql`update fixture_stream_codes set tok_enc = null where id = ${wiped}`;
    expect(await phoneKeyReadsFixture(sql, r.fixtureId, courtKey(wiped)), "court code, tok wiped, not ended").toBe(false);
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
    expect(obs).toMatch(/^[A-Za-z0-9_-]{22}$/);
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
