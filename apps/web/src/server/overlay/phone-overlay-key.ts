// Stage A (the phone draws the score, plan Task 1): the PHONE's overlay key. The Android app draws the web overlay page into
// its own video, so it needs a key that reads one fixture's overlay — a private one too — and that dies with the code the
// phone was paired by. The OBS key (overlay-key.ts) cannot do that: it is fixture-bound and lives as long as AUTH_SECRET.
//
// Key = HMAC-SHA256(AUTH_SECRET, `overlay-phone:{scope}`), its first 16 bytes as base64url (22 characters), where scope is
// `code:{streamCodeId}` (a match's stream code) or `court:{courtCodeId}` (a court's code). Never stored: it is re-derived
// from the code row's id. The `overlay-phone:` prefix keeps it apart from the OBS key's `overlay:` and every other message
// AUTH_SECRET signs; the kind in the scope keeps a court code's key from ever reading as a match code's.
//
// Revocable because it reads only while its code is ACTIVE — the row is current: `ended_at is null` (not reissued, not
// withdrawn, not expired), the repo's own test (stream-codes.ts `activeCodeOf`). The sealed tok needs no test of its own:
// secret-columns.ts wipes it only in the write that ends the row. A match code's key reads that code's fixture; a court code's key reads any fixture on that code's
// court (controller's ruling, 2026-11-29: no date window — the code's own life is the window, and a withdraw ends it).
import "server-only";
import { createHmac } from "node:crypto";
import type { sql as Sql, Tx } from "@/lib/db";
import { OVERLAY_KEY_BYTES, overlaySecret, sameMac } from "./overlay-key";

export type PhoneKeyScope = { kind: "code"; streamCodeId: string } | { kind: "court"; courtCodeId: string };

const scopeOf = (scope: PhoneKeyScope): string =>
  scope.kind === "code" ? `code:${scope.streamCodeId}` : `court:${scope.courtCodeId}`;

function mac(key: string, scope: PhoneKeyScope): string {
  return createHmac("sha256", key).update(`overlay-phone:${scopeOf(scope)}`).digest().subarray(0, OVERLAY_KEY_BYTES).toString("base64url");
}

/** The phone's key for this code; null when the server has no signing secret (fail closed). */
export function phoneOverlayKeyFor(scope: PhoneKeyScope): string | null {
  const s = overlaySecret();
  return s === null ? null : mac(s, scope);
}

/** Pure: the FIRST of these scopes `key` derives from, or null. Every scope is compared (no early return), so the time
 *  taken does not say which one matched. */
function scopeDerivingKey(secretKey: string, scopes: readonly PhoneKeyScope[], key: string): PhoneKeyScope | null {
  let hit: PhoneKeyScope | null = null;
  for (const scope of scopes) if (sameMac(mac(secretKey, scope), key) && hit === null) hit = scope;
  return hit;
}

/** The read: every ACTIVE code that could hold a key for this fixture — its own stream code, and the court code of every
 *  live link on its court: not withdrawn and not expired at `now` (`now < expires_at`, court-streams.ts's own test of an
 *  open link), so a court key dies at its link's expiry even before the sweep ends the code. No `opens_at` bound: the
 *  ruling has no date window, and a code is only shown to a phone once its link exists. Shaped like stream-codes.ts `activeCodeOf` (an executor in, rows out). ACTIVE is the repo's own
 *  `ended_at is null` (the one-active indexes' predicate; it ends on reissue, expiry and withdraw). A current row always
 *  holds its sealed tok: inserts seal one, and the only write that wipes it also ends the row. No org check: fixtures.court_id is a composite FK on (court_id, org_id) (V367), so a fixture's
 *  court is always its own org's. */
async function activeScopesOf(db: Tx | typeof Sql, fixtureId: string, now: Date): Promise<PhoneKeyScope[]> {
  const rows = await db<{ kind: "code" | "court"; id: string }[]>`
    select 'code' as kind, k.id
      from fixture_stream_codes k
     where k.fixture_id = ${fixtureId} and k.ended_at is null
    union all
    select 'court' as kind, k.id
      from fixtures f
      join court_stream_links l on l.court_id = f.court_id and l.withdrawn_at is null and ${now} < l.expires_at
      join fixture_stream_codes k on k.court_link_id = l.id and k.ended_at is null
     where f.id = ${fixtureId}`;
  return rows.map((r) => (r.kind === "code" ? { kind: "code", streamCodeId: r.id } : { kind: "court", courtCodeId: r.id }));
}

/**
 * Does `key` read this fixture's overlay? True only when an ACTIVE stream code of the fixture, or an ACTIVE court code of
 * a link on the fixture's court that is neither withdrawn nor expired at `now`, derives it. Anything else — no secret, a non-string or wrong-length key,
 * an ended or wiped code, another fixture's or court's code, the OBS key — is false, and nothing here throws on the key.
 *
 * `db` must be the non-tenant client (or a transaction on it): fixture_stream_codes and court_stream_links are FORCE RLS
 * with no policy, so a tenant transaction would see no code and answer false.
 */
export async function phoneKeyReadsFixture(
  db: Tx | typeof Sql, fixtureId: string, key: string, now: Date = new Date(),
): Promise<boolean> {
  return (await phoneKeyScopeFor(db, fixtureId, key, now)) !== null;
}

/**
 * WHICH active code's key this is, for this fixture: the scope `phoneKeyReadsFixture` accepts, or null when it reads
 * nothing (the same rules, the same `db` requirement). The overlay page's airing route reads it to find the session the
 * key's phone streams (spec §6.1.4: the session paired through THIS code). Every scope is compared, as the boolean door's.
 */
export async function phoneKeyScopeFor(
  db: Tx | typeof Sql, fixtureId: string, key: string, now: Date = new Date(),
): Promise<PhoneKeyScope | null> {
  const s = overlaySecret();
  if (s === null || typeof key !== "string" || key.length === 0) return null;
  return scopeDerivingKey(s, await activeScopesOf(db, fixtureId, now), key);
}
