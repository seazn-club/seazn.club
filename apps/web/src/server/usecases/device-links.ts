import "server-only";
// Device links (doc 13 §7, PROMPT-21; scorer sheets §4): account-less,
// fixture-scoped scoring tokens. Ensure (re-show the fixture's sealed link, or
// mint one), Revoke & reissue, and revoke are session-editor actions; the
// token's own auth path lives in api-v1/auth.ts (requireFixtureActor).
// Capabilities are strictly ⊂ scorer: append + void-own-link-events
// pre-finalize, read fixture state/events, realtime token — nothing else.
//
// Two LANES share the table. A hall TV screen's scoring QR (server/tv/scoring-qr.ts, V579) mints links that carry
// `tv_link_id`; every other door (the console, a printed sheet, a capture phone, a Match Day code, a quick match guest)
// mints links that do not. The lanes never re-show or quietly replace each other's links: a screen's link dies with its
// screen's switch, and must never end up on a sheet or a phone that outlives it; the organiser's link must never end up
// on a public screen. Only the organiser's explicit Revoke & reissue reaches both.
import { createHash, randomBytes } from "node:crypto";
import { sql, withTenant, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { systemAuth } from "@/lib/quick-match-auth";
import { QUICK_MATCH_ERRORS } from "@/lib/quick-match-constants";
import { DEVICE_LINK_MINT_LIMIT, rateLimit } from "@/lib/rate-limit";
import { hasValidKek, openWith, sealWith } from "@/server/relay/crypto";
import { assertUuid, type AuthCtx } from "@/server/api-v1/auth";
import { log } from "@/server/logger";
import { storedVoidLineSql } from "@/server/engine-db/system-bye-sql";
import { knockoutRefusal } from "./knockout-refusal";
import type { QuickMatchRow } from "./quick-match-home";
import type { ResolvedCode } from "./stream-codes";

export const DEVICE_LINK_PREFIX = "dl_";

export function hashDeviceLinkToken(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/** Mint a new device-link secret. Stored twice: its sha256 (the lookup key
 *  the scoring door resolves by) and its sealed envelope (`secret_enc`, which
 *  ensure re-opens so a printed QR can be shown again). */
export function mintDeviceLinkSecret(): string {
  return DEVICE_LINK_PREFIX + randomBytes(32).toString("base64url");
}

export interface DeviceLinkRow {
  id: string;
  fixture_id: string;
  label: string | null;
  issued_by: string;
  /** null = no clock: a sealed link lives until its fixture is over (V417). */
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

const COLS = ["id", "fixture_id", "label", "issued_by", "expires_at", "revoked_at", "created_at"] as const;

/**
 * End of the CURRENT day in the fixture's venue timezone (doc 13 §7:
 * V305 venue lane: division override → org timezone → UTC). The self-check-in
 * QR (checkin-token.ts) dies here. Device links no longer do: a sealed link
 * has no clock and lives until its fixture is over (scorer sheets §4.1).
 */
export function endOfLocalDay(now: Date, tz: string): Date {
  let parts: { year: number; month: number; day: number };
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const [year, month, day] = fmt.format(now).split("-").map(Number);
    parts = { year, month, day };
  } catch {
    // Unknown tz string → UTC fallback.
    parts = { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, day: now.getUTCDate() };
  }
  // Next local midnight: take local date, add one day, find the UTC instant
  // of that local 00:00 by probing the tz offset at an approximate instant.
  const approxNextMidnightUtc = Date.UTC(parts.year, parts.month - 1, parts.day + 1, 0, 0, 0);
  const offsetMinutes = tzOffsetMinutes(new Date(approxNextMidnightUtc), tz);
  return new Date(approxNextMidnightUtc - offsetMinutes * 60_000);
}

/** Offset (minutes east of UTC) of `tz` at `instant`. */
function tzOffsetMinutes(instant: Date, tz: string): number {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const p = Object.fromEntries(fmt.formatToParts(instant).map((x) => [x.type, x.value]));
    const asUtc = Date.UTC(
      Number(p.year), Number(p.month) - 1, Number(p.day),
      Number(p.hour) % 24, Number(p.minute), Number(p.second),
    );
    return Math.round((asUtc - instant.getTime()) / 60_000);
  } catch {
    return 0;
  }
}

function requireSessionEditor(auth: AuthCtx): void {
  // Editors only, session only — a device link must not mint device links,
  // and neither may an API key (api_keys pattern).
  if (auth.via !== "session" || !auth.userId) {
    throw new HttpError(403, "Device links can only be managed with a session login");
  }
}

/** A link is live until its expiry; a sealed link (V417) has none — it lives
 *  until the fixture is over, which the SCORING path enforces (scorer sheets
 *  §4.3), not this clock. `new Date(null)` is the epoch, which is why this is
 *  a function and not an inline comparison (P1). */
export function isLiveExpiry(expiresAt: string | null, now: number = Date.now()): boolean {
  return expiresAt === null || new Date(expiresAt).getTime() > now;
}

// ── the hall TV lane (spec 2026-12-06 hall TV §5.4, §6c ruling 2; V579) ──────────────────────────────────────────────────

/** The fixture statuses in which a court screen offers its match for scoring: up next (`scheduled`) or under way
 *  (`in_play`), the two the court read model (`server/tv/court-view.ts`) shows a match in. Every other status (decided,
 *  finalized, abandoned, forfeited, cancelled, a held `needs_decision`) means the match has ended for the screen, and a
 *  screen's scoring link with it. */
export const TV_SCORABLE_FIXTURE_STATUSES: ReadonlySet<string> = new Set(["scheduled", "in_play"]);

/** What the token resolver reads, live, about a screen's link: its screen link row and its fixture row (null = gone). */
export type TvScoringLinkFacts = {
  tv: { revoked: boolean; scoringQr: boolean; courtId: string | null } | null;
  fixture: { status: string; courtId: string | null } | null;
};

/**
 * Whether a screen's scoring link still scores, read from the screen link and the fixture as they are NOW: no expiry is
 * stamped on it, so nothing has to run when a match ends (owner rule: "valid until that match ends or the organiser revokes
 * it"; the controller's: a missed hook must not leave a live credential behind). `revoked`: the screen link is gone, revoked
 * or its switch is off (the switch, Revoke and Regenerate also stamp the row; this is the backstop). `ended`: the match is no
 * longer one a screen offers, or it moved off the screen's court (a quick match's screen has no court).
 */
export function tvScoringLinkState(f: TvScoringLinkFacts): "live" | "revoked" | "ended" {
  if (f.tv === null || f.tv.revoked || !f.tv.scoringQr) return "revoked";
  if (f.fixture === null || !TV_SCORABLE_FIXTURE_STATUSES.has(f.fixture.status)) return "ended";
  if (f.tv.courtId !== null && f.fixture.courtId !== f.tv.courtId) return "ended";
  return "live";
}

/** Serialise every mint/ensure on one fixture. Without it two organisers
 *  printing at once both see "no live link", both mint, and the second revoke
 *  kills the first sheet before it leaves the printer. */
async function lockFixtureLinks(tx: Tx, fixtureId: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${"device_link:" + fixtureId}))`;
}

/** A finalized or cancelled match has nothing left to score, so no link. */
export const isFinishedFixtureStatus = (status: string): boolean => status === "finalized" || status === "cancelled";

/** The fixture's status; 404 when it is not in `competitionId` (or anywhere
 *  this tenant can see). A stored VOID line (`isStoredVoidLine`: a double elimination's reset that is not owed) is no
 *  match - nobody scores it, so no door links it: the named 422 `VOID_LINE_NOT_A_MATCH`, thrown HERE because every mint
 *  door reads the fixture through this one function (truth run 2026-12-02: the mint answered 201 and the pad read
 *  "ABANDONED"). The print path leaves such a line out of its batch (`ensureDeviceLinks`); the others refuse. */
async function linkableStatus(tx: Tx, fixtureId: string, competitionId?: string): Promise<string> {
  const [fixture] = await tx<{ status: string; competition_id: string; void_line: boolean }[]>`
    select f.status, d.competition_id, ${storedVoidLineSql(tx, "f")} as void_line from fixtures f
    join divisions d on d.id = f.division_id
    where f.id = ${fixtureId}`;
  if (!fixture || (competitionId !== undefined && fixture.competition_id !== competitionId)) {
    throw new HttpError(404, "fixture not found");
  }
  if (fixture.void_line) throw knockoutRefusal("VOID_LINE_NOT_A_MATCH");
  return fixture.status;
}

/** A finalized or cancelled match: a code-less 422, nothing left to score. */
function assertLinkableStatus(status: string): void {
  if (isFinishedFixtureStatus(status)) {
    throw new HttpError(422, `fixture is ${status} — nothing left to score`);
  }
}

async function loadLinkableFixture(tx: Tx, fixtureId: string, competitionId?: string): Promise<void> {
  assertLinkableStatus(await linkableStatus(tx, fixtureId, competitionId));
}

/** Owner ruling Q1 (2026-09-23): the key is always set, and a server without
 *  it fails CLOSED with a configuration error the organiser can report. It
 *  must not surface as a bare 500 or, worse, as an unsealed link. Only the
 *  paths that need the key go through these; resolving a link by hash does not. */
const KEK_MISSING = "Scoring links are not configured on this server (DEVICE_LINK_KEK missing or malformed)";

function sealSecret(secret: string): Buffer {
  try {
    return sealWith("DEVICE_LINK_KEK", secret);
  } catch {
    throw new HttpError(503, KEK_MISSING, "DEVICE_LINK_KEK_MISSING");
  }
}

function openSecret(enc: Uint8Array): string {
  if (!hasValidKek("DEVICE_LINK_KEK")) {
    throw new HttpError(503, KEK_MISSING, "DEVICE_LINK_KEK_MISSING");
  }
  return openWith("DEVICE_LINK_KEK", enc); // a tamper/wrong-key failure stays a 500 — it is not a config gap
}

/** Revoke the fixture's live links and mint a sealed, unexpiring one. `revoke` says whose: `organiser` (an ensure that found
 *  nothing to re-show) leaves a TV screen's link alone, a phone scoring through it keeps scoring; `every` (the organiser's
 *  explicit Revoke & reissue) kills the screen's too, so "kill every link" still means every link.
 *  Sealed BEFORE any write: a missing DEVICE_LINK_KEK throws with nothing revoked. */
async function mintInTx(
  tx: Tx,
  auth: AuthCtx,
  fixtureId: string,
  label: string | null,
  revoke: "organiser" | "every",
): Promise<DeviceLinkRow & { secret: string }> {
  const secret = mintDeviceLinkSecret();
  const sealed = sealSecret(secret);
  await tx`
    update device_links set revoked_at = now()
    where fixture_id = ${fixtureId} and revoked_at is null
      ${revoke === "organiser" ? tx`and tv_link_id is null` : tx``}`;
  const [created] = await tx<DeviceLinkRow[]>`
    insert into device_links (org_id, fixture_id, token_hash, secret_enc, label, issued_by, expires_at)
    values (${auth.orgId}, ${fixtureId}, ${hashDeviceLinkToken(secret)}, ${sealed},
            ${label}, ${auth.userId}, null)
    returning ${tx(COLS)}`;
  return { ...created, secret };
}

/**
 * Revoke & reissue (scorer sheets §4.2): kill every live link for the fixture
 * — a lost sheet, a phone that walked off — and mint a fresh sealed one. The
 * ONLY path that changes a fixture's QR. Secret returned; re-showable later
 * through ensureDeviceLink.
 *
 * Fix round 5: `linkId`, the link the caller's screen shows, finds the match when a mexicano redraw has deleted the one named: the match that link is
 * on now (`redrawnAway`, Revoke's own rule). A match that stands is reissued itself.
 */
export async function createDeviceLink(
  auth: AuthCtx,
  fixtureId: string,
  label: string | null,
  linkId?: string,
): Promise<DeviceLinkRow & { secret: string }> {
  requireSessionEditor(auth);
  return withTenant(auth.orgId, async (tx) => {
    let on = fixtureId;
    await lockFixtureLinks(tx, on);
    // A redraw holds the link lock until it commits, so each lock won is followed by a fresh look: the link may have moved on while this waited.
    for (let attempt = 0; linkId !== undefined && attempt < 3; attempt++) {
      const [link] = await tx<{ fixture_id: string }[]>`select fixture_id from device_links where id = ${linkId} and ${redrawnAway(tx, fixtureId)}`;
      if (!link || link.fixture_id === on) break;
      on = link.fixture_id;
      await lockFixtureLinks(tx, on);
    }
    await loadLinkableFixture(tx, on);
    return mintInTx(tx, auth, on, label, "every");
  });
}

export interface EnsuredDeviceLink {
  row: DeviceLinkRow;
  secret: string;
  /** false = an existing sealed link was re-opened (no write). */
  minted: boolean;
}

async function ensureInTx(
  tx: Tx,
  auth: AuthCtx,
  fixtureId: string,
  label: string | null,
  competitionId?: string,
): Promise<EnsuredDeviceLink> {
  await lockFixtureLinks(tx, fixtureId);
  await loadLinkableFixture(tx, fixtureId, competitionId);
  return ensureLocked(tx, auth, fixtureId, label);
}

type LiveLinkRow = DeviceLinkRow & { secret_enc: Uint8Array | null; token_hash: string };

/** The fixture's NEWEST live link — legacy or sealed — the one row the console's ensure re-shows or replaces. The
 *  console's ensure and the phone's link (W27) both read it here, so the two always look at the same row. Never a TV
 *  screen's link (`tv_link_id`): that one dies when the screen's switch goes off, so a sheet or a phone handed it would die
 *  with it. */
async function newestLiveLink(tx: Tx, fixtureId: string): Promise<LiveLinkRow | null> {
  const [live] = await tx<LiveLinkRow[]>`
    select ${tx(COLS)}, secret_enc, token_hash from device_links
    where fixture_id = ${fixtureId} and revoked_at is null and tv_link_id is null
      and (expires_at is null or expires_at > now())
    order by created_at desc limit 1`;
  return live ?? null;
}

/** Re-open the fixture's live sealed link, or mint one. The caller holds the
 *  fixture's link lock and has checked the fixture is linkable. */
async function ensureLocked(tx: Tx, auth: AuthCtx, fixtureId: string, label: string | null): Promise<EnsuredDeviceLink> {
  const live = await newestLiveLink(tx, fixtureId);
  if (live && live.secret_enc) {
    const { secret_enc, token_hash, ...row } = live;
    const secret = openSecret(secret_enc);
    // Re-shown only if the envelope IS this row's secret (final review M2): one
    // that opens under the KEK but hashes elsewhere — swapped from another row,
    // or written behind the app's back — would print a QR the row does not
    // resolve, or one that scores another match. It falls through to the
    // reissue below, exactly like a missing envelope, and is never returned.
    if (hashDeviceLinkToken(secret) === token_hash) return { row, secret, minted: false };
    log.warn(
      { linkId: row.id, fixtureId },
      "device link: sealed secret does not match the row's token hash; revoking and reissuing",
    );
  }
  // None, a legacy hash-only link (its secret is unrecoverable), or an envelope
  // that is not this row's secret: replace it. A TV screen's link is not this lane's to replace, and is left alone.
  const { secret, ...row } = await mintInTx(tx, auth, fixtureId, label, "organiser");
  return { row, secret, minted: true };
}

/**
 * The fixture's scoring link, re-shown if it exists (scorer sheets §4.2). A
 * console hand-over and a reprinted sheet both call this, so neither ever
 * kills a QR already on a court. TBD sides are allowed (D2).
 */
export async function ensureDeviceLink(
  auth: AuthCtx,
  fixtureId: string,
  label: string | null = null,
  /** Runs inside the transaction when a NEW link was minted (never for a re-show): the route spends the mint budget there, and
   *  a throw (its 429) rolls the mint back - the Match Day code's `onMint` (match-day-code-open.ts), the same rule. */
  opts: { onMint?: () => Promise<void> } = {},
): Promise<EnsuredDeviceLink> {
  requireSessionEditor(auth);
  return withTenant(auth.orgId, async (tx) => {
    const got = await ensureInTx(tx, auth, fixtureId, label);
    if (got.minted) await opts.onMint?.();
    return got;
  });
}

/**
 * Quick match (spec docs/superpowers/specs/2026-11-03-quick-match-design.md §7.4, C4, C18; plan 1 Task 8): the guest's
 * "Score" tap. The fixture's link, re-shown if it is live, else minted, issued by the quick match system user: a guest
 * has no session, so `requireSessionEditor` is not asked; the caller has resolved `qm` from its home token, which IS the
 * credential (§7.4). In order:
 *   - the mint limit, per quick match (`qm-mint:<id>`, DEVICE_LINK_MINT_LIMIT), before anything is read;
 *   - a fixture id that is not a uuid → 404, before any query (Postgres would refuse the cast with a 22P02, a 500);
 *   - an expired row (one `findQuickMatchByCompetition` can still return) → 404 `QUICK_MATCH_ERRORS.EXPIRED`, as its
 *     home answers an expired token; a saved row has no expiry;
 *   - under the fixture's link lock, in the system org: a fixture outside THIS quick match's competition → 404 (the
 *     per-match check, §7.1 point 3: every quick match shares the one org); a match marked Not played (`cancelled`, plan
 *     4's skip) → 422 `QUICK_MATCH_ERRORS.NOT_PLAYED`; finalized → 422, code-less; a match whose
 *     two sides are not both known (a knockout round waiting for its feeders, a bye) → 422 `QUICK_MATCH_ERRORS.SIDES_UNKNOWN`
 *     (C18);
 *   - `ensureLocked`: the live sealed link re-opened (no write), or one minted that revokes any other.
 * A decided match still opens: its link may undo its own events until an organizer finalizes.
 */
export async function ensureGuestDeviceLink(qm: QuickMatchRow, fixtureId: string): Promise<EnsuredDeviceLink> {
  await rateLimit(`qm-mint:${qm.id}`, DEVICE_LINK_MINT_LIMIT);
  assertUuid(fixtureId, "fixture");
  if (qm.expiresAt !== null && qm.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(404, "quick match not found or expired", QUICK_MATCH_ERRORS.EXPIRED);
  }
  const auth = systemAuth();
  return withTenant(auth.orgId, async (tx) => {
    await lockFixtureLinks(tx, fixtureId);
    // A match marked Not played (plan 4's skip writes `cancelled`): its own code, so the home says to put it back first, not
    // the generic "try again" (T1 review G1).
    const status = await linkableStatus(tx, fixtureId, qm.competitionId);
    if (status === "cancelled") throw new HttpError(422, "this match was marked Not played", QUICK_MATCH_ERRORS.NOT_PLAYED);
    assertLinkableStatus(status);
    const [seats] = await tx<{ home_entrant_id: string | null; away_entrant_id: string | null }[]>`
      select home_entrant_id, away_entrant_id from fixtures where id = ${fixtureId}`;
    if (!seats?.home_entrant_id || !seats.away_entrant_id) {
      throw new HttpError(422, "this match's sides are not known yet", QUICK_MATCH_ERRORS.SIDES_UNKNOWN);
    }
    return ensureLocked(tx, auth, fixtureId, "quick-match");
  });
}

/**
 * The print path: one transaction, every fixture's link. Ids are locked in SORTED order so two overlapping prints
 * cannot deadlock on each other's advisory locks. A fixture outside
 * `competitionId` is a 404, never a silent mint. A fixture finished (or
 * cancelled) since the sheet chose it is LEFT OUT of the map rather than
 * refusing the batch — one match finalized mid-print must not cost the
 * organiser every other sheet (controller ruling, scorer sheets T8). A stored void line is left out the same way.
 */
export async function ensureDeviceLinks(
  auth: AuthCtx,
  competitionId: string,
  fixtureIds: readonly string[],
): Promise<Map<string, EnsuredDeviceLink>> {
  requireSessionEditor(auth);
  const out = new Map<string, EnsuredDeviceLink>();
  await withTenant(auth.orgId, async (tx) => {
    for (const id of [...new Set(fixtureIds)].sort()) {
      await lockFixtureLinks(tx, id);
      let status: string;
      try {
        status = await linkableStatus(tx, id, competitionId);
      } catch (e) {
        // A void line (a reset not owed) is left out like a finished match: one such line must not cost the organiser the other sheets.
        if (e instanceof HttpError && e.code === "VOID_LINE_NOT_A_MATCH") continue;
        throw e;
      }
      if (isFinishedFixtureStatus(status)) continue;
      out.set(id, await ensureLocked(tx, auth, id, null));
    }
  });
  return out;
}

declare const holderVerified: unique symbol;
/** A stream code whose caller has passed the capture phone's holder check (§6.3.4 T12, `holderOf`) — the ONLY thing
 *  `provideDeviceLinkForPhone` takes, so no caller can provide a link for a code nobody checked (review M5). Branded only
 *  by capture-phone.ts's `currentPhoneCode`, right after that check. */
export type HolderVerifiedCode = ResolvedCode & { readonly [holderVerified]: true };

/** The phone's answer (capture QR v2 §6.3.5): the match's link, or "the match is over" (nothing written). */
export type PhoneScoringLink =
  | { kind: "link"; secret: string; linkId: string; minted: boolean }
  | { kind: "finished"; status: string };

/**
 * Capture QR v2 W27 (§6.3.5, owner sign-off 2026-10-06): the match's Remote scoring link for the capture phone. The
 * owner's rule: "must not remove or replace any existing QR … just provide or create the new one". So this NEVER
 * revokes and never calls `mintInTx` (which revokes every live link first): a printed sheet, a console hand-over and a
 * legacy or unreadable link all stay exactly as they were.
 *
 * No plan gate: remote scoring is free on every plan (V488). Under the fixture's link lock — the one the console's
 * ensure and the sheet print take, so a phone and a printer racing on a fixture with no link agree on ONE — in one
 * transaction:
 *  - a finalized or cancelled match → `{kind: "finished"}`, nothing written;
 *  - ONLY the fixture's newest live link is read — legacy or sealed, `newestLiveLink`, the row the console's ensure
 *    reads (review M1). Sealed, and its envelope opens AND hashes to its `token_hash`: returned unchanged;
 *  - otherwise (none, a legacy hash-only link, an envelope that hashes elsewhere or will not open — the last two logged
 *    by link id, never by secret) a new sealed link is inserted beside it: no label, no expiry, `issued_by` the stream
 *    code's issuer, and NOTHING revoked. It is stamped strictly after the row it was read past, so it IS the newest live
 *    link and the console's next ensure re-shows it instead of revoking and reissuing.
 * A missing DEVICE_LINK_KEK is the 503 `DEVICE_LINK_KEK_MISSING` (open and seal both check it) with nothing written.
 * The secret is the caller's to put on the wire: it is never logged here.
 */
export async function provideDeviceLinkForPhone(code: HolderVerifiedCode): Promise<PhoneScoringLink> {
  const { orgId, fixtureId, issuedBy } = code;
  return withTenant(orgId, (tx) => provideSealedLink(tx, fixtureId, issuedBy));
}

/**
 * The no-revoke core both phone doors share (W27's above; a Match Day code's open, capture S4 Match Day design §6, MD-1
 * Task 4): in the caller's tenant transaction, under the fixture's link lock, the match's newest live sealed link if it
 * opens and hashes to its row, otherwise a new sealed link beside whatever is there, `issued_by` the given issuer. A
 * finalized or cancelled match is `{kind: "finished"}`, nothing written. It NEVER revokes, never calls `mintInTx` or
 * `ensureLocked` (which do). A fixture this tenant cannot see is the 404 `linkableStatus` throws. The new row's `org_id`
 * is the fixture's own, read under the same RLS. The secret is the caller's to put on the wire: it is never logged here.
 */
export async function provideSealedLink(tx: Tx, fixtureId: string, issuer: string): Promise<PhoneScoringLink> {
  await lockFixtureLinks(tx, fixtureId);
  const status = await linkableStatus(tx, fixtureId);
  if (isFinishedFixtureStatus(status)) return { kind: "finished", status };
  const live = await newestLiveLink(tx, fixtureId);
  if (live && live.secret_enc) {
    let secret: string | null = null;
    try {
      secret = openSecret(live.secret_enc);
    } catch (e) {
      if (e instanceof HttpError) throw e; // the KEK is missing: a configuration gap, fail closed
      log.warn({ linkId: live.id, fixtureId }, "device link (capture phone): sealed secret will not open; passed over, left as it is, a new link issued");
    }
    if (secret !== null) {
      if (hashDeviceLinkToken(secret) === live.token_hash) return { kind: "link", secret, linkId: live.id, minted: false };
      log.warn({ linkId: live.id, fixtureId }, "device link (capture phone): sealed secret does not match the row's token hash; passed over, left as it is, a new link issued");
    }
  }
  const secret = mintDeviceLinkSecret();
  const sealed = sealSecret(secret); // before the insert: a missing KEK writes nothing
  // Stamped past every link the fixture has, in SQL (a JS Date would drop the microseconds and could land BEFORE the
  // row it must follow; `greatest` ignores the null of "no link yet"): `now()` is this transaction's start, and a row
  // written under a clock that has since stepped back would otherwise stay the newest — and the console's ensure would
  // revoke the phone's link to replace it.
  const [created] = await tx<{ id: string }[]>`
    insert into device_links (org_id, fixture_id, token_hash, secret_enc, label, issued_by, expires_at, created_at)
    values ((select org_id from fixtures where id = ${fixtureId}), ${fixtureId}, ${hashDeviceLinkToken(secret)}, ${sealed},
            null, ${issuer}, null,
            greatest(now(), (select max(created_at) + interval '1 microsecond' from device_links where fixture_id = ${fixtureId})))
    returning id`;
  return { kind: "link", secret, linkId: created.id, minted: true };
}

/** A screen's scoring link, as `provideTvScoringLink` hands it back. The secret is the caller's to put on the screen: it is never
 *  logged here. */
export type TvScoringLink = { secret: string; linkId: string; minted: boolean };

/**
 * The hall TV lane's mint (spec 2026-12-06 hall TV §5.4, §6c ruling 2; V579): the scoring link the court screen `tvLinkId`
 * shows for its current match `fixtureId`. Called ONLY by `server/tv/scoring-qr.ts` `getScoringQrUrl`, which has already
 * checked, against the court read model, that `fixtureId` is the match the screen offers now. Nothing else is taken from the
 * caller: in the caller's tenant transaction this reads the screen link's OWN row and locks it (`for update`, the lock the
 * switch, Revoke and Regenerate take first, so each of them either happens before this and nothing is minted, or after and
 * stamps what was), and answers `null`, writing nothing, unless it is a court screen, not revoked, its switch on and a voucher
 * on file (`scoring_qr_by`, the link's `issued_by`). Its competition (a quick match's, through the quick match) and its court
 * are the scope. Then, under the fixture's link lock, the fixture is checked AGAIN against that scope, from the fixture row as
 * it is now:
 *  - it is a match of the screen's competition (another competition's on the same org-level court, another org's: refused;
 *    another org's is not even visible under the tenant);
 *  - it sits on the screen's court (a quick match's screen has none: skipped);
 *  - it is to be played or under way (`TV_SCORABLE_FIXTURE_STATUSES`), with both seats held (a TBD line is nobody's to score).
 * Then ONE live link per screen, the one returned: the screen's own live link for this fixture is re-shown if its envelope opens
 * AND hashes to the row; with none to re-show, every live link of THIS screen (an earlier match's, a swapped envelope's) is
 * stamped revoked and a new sealed link is minted, carrying `tv_link_id` and `issued_by` = the screen's voucher. Since every mint
 * stamps the screen's others first, a re-shown link is already the screen's only live one. No other lane's link is read,
 * re-shown or revoked. A missing DEVICE_LINK_KEK is the 503 `DEVICE_LINK_KEK_MISSING`, sealed before any write.
 */
export async function provideTvScoringLink(tx: Tx, tvLinkId: string, fixtureId: string): Promise<TvScoringLink | null> {
  const [screen] = await tx<{ issuer: string; competition_id: string | null; court_id: string | null }[]>`
    select l.scoring_qr_by as issuer, coalesce(l.competition_id, q.competition_id) as competition_id, l.court_id
      from tv_links l
      left join quick_matches q on q.id = l.quick_match_id
     where l.id = ${tvLinkId}
       and l.kind = 'court'
       and l.revoked_at is null
       and l.scoring_qr
       and l.scoring_qr_by is not null
       for update of l`;
  if (!screen || screen.competition_id === null) return null;
  await lockFixtureLinks(tx, fixtureId);
  const [f] = await tx<{ status: string; court_id: string | null; competition_id: string; home: string | null; away: string | null }[]>`
    select f.status, f.court_id, d.competition_id, f.home_entrant_id as home, f.away_entrant_id as away
      from fixtures f join divisions d on d.id = f.division_id
     where f.id = ${fixtureId}`;
  if (!f || f.competition_id !== screen.competition_id) return null;
  if (screen.court_id !== null && f.court_id !== screen.court_id) return null;
  if (!TV_SCORABLE_FIXTURE_STATUSES.has(f.status) || f.home === null || f.away === null) return null;
  const [live] = await tx<{ id: string; secret_enc: Uint8Array | null; token_hash: string }[]>`
    select id, secret_enc, token_hash from device_links
     where tv_link_id = ${tvLinkId} and fixture_id = ${fixtureId} and revoked_at is null
     order by created_at desc limit 1`;
  if (live?.secret_enc) {
    const secret = openSecret(live.secret_enc);
    if (hashDeviceLinkToken(secret) === live.token_hash) return { secret, linkId: live.id, minted: false };
    log.warn({ linkId: live.id, tvLinkId, fixtureId }, "device link (tv screen): sealed secret does not match the row's token hash; revoked, a new link issued");
  }
  const secret = mintDeviceLinkSecret();
  const sealed = sealSecret(secret); // before any write: a missing KEK writes nothing
  await tx`update device_links set revoked_at = now() where tv_link_id = ${tvLinkId} and revoked_at is null`;
  const [created] = await tx<{ id: string }[]>`
    insert into device_links (org_id, fixture_id, token_hash, secret_enc, label, issued_by, expires_at, tv_link_id)
    values ((select org_id from fixtures where id = ${fixtureId}), ${fixtureId}, ${hashDeviceLinkToken(secret)}, ${sealed},
            null, ${screen.issuer}, null, ${tvLinkId})
    returning id`;
  return { secret, linkId: created!.id, minted: true };
}

/** Stamp every live scoring link a screen link has minted (its switch turned off, the screen link revoked or regenerated), in
 *  the caller's transaction, so the screen link's change and its links' death commit together. Returns how many it stamped. */
export async function revokeTvScoringLinks(tx: Tx, tvLinkId: string): Promise<number> {
  const rows = await tx`update device_links set revoked_at = now() where tv_link_id = ${tvLinkId} and revoked_at is null returning id`;
  return rows.length;
}

/** A live link taken off a match that is about to be deleted: the court it was on, and its whole row as JSON text (microseconds and all). */
export interface LiftedDeviceLink {
  seq_in_round: number;
  row: string;
}

/**
 * T15 fix round 3 (E-2): a mexicano's open round is drawn again by deleting its matches, and a match takes its links with it, so a sheet already
 * printed for that court would open nothing. The live links are lifted here, before the delete, and put on the new match of the same court
 * (`placeDeviceLinks`) with the same secret. Only LIVE ones, read by the delete itself: a link revoked or run out, even a moment ago, is never
 * among them. Under each match's link lock, in sorted order (`ensureDeviceLinks`' order), so no link is minted on a match as it goes.
 *
 * The locks are `lockDeviceLinksOf`'s. A screen's link is lifted only with its screen held; one minted by a screen made since is left to go with the
 * match, and that screen mints its next.
 */
export async function liftLiveDeviceLinks(tx: Tx, fixtureIds: readonly string[]): Promise<LiftedDeviceLink[]> {
  const screens = await lockDeviceLinksOf(tx, fixtureIds);
  return tx<LiftedDeviceLink[]>`
    with lifted as (
      delete from device_links
       where fixture_id in ${tx([...fixtureIds])} and revoked_at is null and (expires_at is null or expires_at > now())
         and (tv_link_id is null or tv_link_id = any(${screens}::uuid[]))
      returning *
    )
    select f.seq_in_round, to_jsonb(l)::text as row from lifted l join fixtures f on f.id = l.fixture_id`;
}

/**
 * What a redraw holds before it deletes matches, whether their links move (a mexicano) or go with them (an americano's dropped courts). Answers the
 * screens it holds.
 *
 * The matches' ROWS are locked before the link locks, NO KEY UPDATE: a phone opening a match holds its row FOR SHARE and then asks for the link lock
 * (`openMatchForCode`), so the row comes first; and a mint that holds the link lock writes a row whose foreign key asks KEY SHARE, which NO KEY
 * UPDATE lets through. Any other order or strength deadlocks with one of the two.
 *
 * Before both, the court screens that can hold a link on these matches (`tv_links`, in id order), held to the end: a screen's mint, its switch, Revoke and
 * Regenerate take the screen's row first and then want the link lock or the link's own row, and putting a screen's link back asks for that row by its
 * foreign key. FOR SHARE, which waits for the switch's plain update too: it stamps the rows it finds, and would find none while the link is in hand.
 */
export async function lockDeviceLinksOf(tx: Tx, fixtureIds: readonly string[]): Promise<string[]> {
  const screens = await tx<{ id: string }[]>`
    select l.id from tv_links l
     where l.revoked_at is null
       and (l.competition_id, l.court_id) in (select d.competition_id, f.court_id from fixtures f join divisions d on d.id = f.division_id
                                               where f.id in ${tx([...fixtureIds])})
     order by l.id
       for share of l`;
  await tx`select id from fixtures where id in ${tx([...fixtureIds])} order by id for no key update`;
  for (const id of [...fixtureIds].sort()) await lockFixtureLinks(tx, id);
  return screens.map((l) => l.id);
}

/** The lifted links on the matches that took their courts (`courts`: seq_in_round -> the new match). A court with no new match loses its link. */
export async function placeDeviceLinks(tx: Tx, links: readonly LiftedDeviceLink[], courts: ReadonlyMap<number, string>): Promise<void> {
  for (const link of links) {
    const fixtureId = courts.get(link.seq_in_round);
    if (fixtureId === undefined) continue;
    await tx`
      insert into device_links
      select (jsonb_populate_record(null::device_links, ${link.row}::text::jsonb || jsonb_build_object('fixture_id', ${fixtureId}::text))).*`;
  }
}

/** Fix round 4 (M-3): the named match is gone, and what took it away is a redraw that put the link (`device_links`) on the match it is on now: the same
 *  stage, round and court. A redraw moves a link nowhere else (`placeDeviceLinks`). */
const redrawnAway = (tx: Tx, fixtureId: string) => tx`(
  not exists (select 1 from fixtures gone where gone.id = ${fixtureId})
  and exists (select 1 from fixtures held join division_events ev on ev.division_id = held.division_id and ev.type = 'fixtures_cleared'
               where held.id = device_links.fixture_id
                 and ev.payload->'fixtures' @> jsonb_build_array(jsonb_build_object(
                       'id', ${fixtureId}::text, 'stage_id', held.stage_id, 'round_no', held.round_no, 'seq_in_round', held.seq_in_round))))`;

/** Fix round 4 (item 7): is `fixtureId` the match a redraw moved this link off? The caller has resolved the link, so it is live. */
export async function deviceLinkMovedFrom(linkId: string, fixtureId: string): Promise<boolean> {
  const rows = await sql`select 1 from device_links where id = ${linkId} and ${redrawnAway(sql as unknown as Tx, fixtureId)}`;
  return rows.length > 0;
}

/**
 * Whose link a Revoke names, so the route can judge the caller: the match's org, as ever, for a match that stands. A match a redraw deleted has no row to
 * ask, and its link went to the new match of that court (`placeDeviceLinks`): then the link's own org. Neither: 404, as for any match nobody has.
 */
export async function deviceLinkOrg(fixtureId: string, linkId: string): Promise<string> {
  const [row] = await sql<{ org_id: string }[]>`
    select org_id from fixtures where id = ${fixtureId}
    union all
    select org_id from device_links where id = ${linkId} and ${redrawnAway(sql as unknown as Tx, fixtureId)}
    limit 1`;
  if (!row) throw new HttpError(404, "fixture not found");
  return row.org_id;
}

/** Revoke one link (immediate 401 for the holder), on the match named or, when a redraw deleted that match, wherever the link is now. */
export async function revokeDeviceLink(
  auth: AuthCtx,
  fixtureId: string,
  linkId: string,
): Promise<DeviceLinkRow> {
  requireSessionEditor(auth);
  return withTenant(auth.orgId, async (tx) => {
    // Asked again when it finds nothing: a redraw moving the link deletes the row this waits for and writes it anew, which only a new statement sees.
    for (let attempt = 0; attempt < 3; attempt++) {
      const [row] = await tx<DeviceLinkRow[]>`
        update device_links set revoked_at = coalesce(revoked_at, now())
        where id = ${linkId} and (fixture_id = ${fixtureId} or ${redrawnAway(tx, fixtureId)})
        returning ${tx(COLS)}`;
      if (row) return row;
    }
    throw new HttpError(404, "device link not found");
  });
}

/** The fixture's active link, if any (organiser console; no secret). The console's own lane: the row its ensure re-shows
 *  (`newestLiveLink`), never a TV screen's. */
export async function getActiveDeviceLink(
  auth: AuthCtx,
  fixtureId: string,
): Promise<DeviceLinkRow | null> {
  requireSessionEditor(auth);
  return withTenant(auth.orgId, async (tx) => {
    const [row] = await tx<DeviceLinkRow[]>`
      select ${tx(COLS)} from device_links
      where fixture_id = ${fixtureId} and revoked_at is null and tv_link_id is null
        and (expires_at is null or expires_at > now())
      order by created_at desc limit 1`;
    return row ?? null;
  });
}

// ---------------------------------------------------------------------------
// Token resolution (the auth path; superuser read like api_keys — RLS-bounded
// reads happen in the use-cases proper once the org is pinned).
// ---------------------------------------------------------------------------

export interface ResolvedDeviceLink {
  id: string;
  org_id: string;
  fixture_id: string;
  issued_by: string;
  /** The hall TV screen link that minted this one (its scoring QR, `provideTvScoringLink`), or null for every other lane. THE
   *  authority for "this link came off a screen": whoever can see the screen holds it, so it scores its match and is given
   *  nothing beyond it (task 10 review C1: never a quick match's way home, `/score/[token]/page.tsx`). */
  tv_link_id: string | null;
}

/**
 * THE device-link fixture-ownership predicate (doc 13 §7) — one copy, two
 * askers. `requireFixtureActor` turns a false into 403 "This device link is
 * for a different fixture"; the public realtime-token route turns it into
 * "this caller is not an official of this fixture". Both used to spell it out
 * for themselves, so a change to one was not a change to the other.
 */
export function deviceLinkCoversFixture(
  link: Pick<ResolvedDeviceLink, "fixture_id">,
  fixtureId: string,
): boolean {
  return link.fixture_id === fixtureId;
}

/**
 * Request-level form of {@link deviceLinkCoversFixture} for the caller that
 * needs a boolean and must NOT throw: the public realtime-token route, where
 * an absent/expired/foreign link just means "not eligible this way" and the
 * request falls through to the plan check. Never let it widen — a `true` here
 * mints a subscriber token for a fixture that may be in a private
 * competition.
 */
export async function requestDeviceLinkCoversFixture(
  req: Request,
  fixtureId: string,
): Promise<boolean> {
  const header = req.headers.get("authorization");
  if (!header?.startsWith(`Bearer ${DEVICE_LINK_PREFIX}`)) return false;
  try {
    const link = await resolveDeviceLinkToken(header.slice("Bearer ".length).trim());
    return deviceLinkCoversFixture(link, fixtureId);
  } catch {
    return false;
  }
}

/**
 * Resolve a dl_ bearer token. Expired/revoked → 401 with a DISTINCT code the
 * pad renders as "link expired, ask the organiser" (doc 13 §7).
 * A TV screen's link (`tv_link_id`) is also read against its screen link and its fixture AS THEY ARE NOW
 * (`tvScoringLinkState`): the screen gone, revoked or switched off is LINK_REVOKED; its match over, or moved off the screen's
 * court, is LINK_EXPIRED. Nothing has to stamp it for that: a missed hook cannot leave it scoring.
 */
export async function resolveDeviceLinkToken(token: string): Promise<ResolvedDeviceLink> {
  const [link] = await sql<
    (ResolvedDeviceLink & {
      expires_at: string | null;
      revoked_at: string | null;
      tv_link_id: string | null;
      tv_found: boolean;
      tv_revoked: boolean | null;
      tv_scoring_qr: boolean | null;
      tv_court_id: string | null;
      fixture_found: boolean;
      fixture_status: string | null;
      fixture_court_id: string | null;
    })[]
  >`
    select dl.id, dl.org_id, dl.fixture_id, dl.issued_by, dl.expires_at, dl.revoked_at, dl.tv_link_id,
           tl.id is not null as tv_found, tl.revoked_at is not null as tv_revoked, tl.scoring_qr as tv_scoring_qr,
           tl.court_id as tv_court_id,
           f.id is not null as fixture_found, f.status as fixture_status, f.court_id as fixture_court_id
      from device_links dl
      left join tv_links tl on tl.id = dl.tv_link_id
      left join fixtures f on f.id = dl.fixture_id and dl.tv_link_id is not null
     where dl.token_hash = ${hashDeviceLinkToken(token)} limit 1`;
  if (!link) throw new HttpError(401, "Invalid device link", "LINK_INVALID");
  if (link.revoked_at) {
    throw new HttpError(401, "This device link was revoked — ask the organiser", "LINK_REVOKED");
  }
  if (!isLiveExpiry(link.expires_at)) {
    throw new HttpError(401, "This device link has expired — ask the organiser", "LINK_EXPIRED");
  }
  if (link.tv_link_id !== null) {
    const state = tvScoringLinkState({
      tv: link.tv_found ? { revoked: link.tv_revoked === true, scoringQr: link.tv_scoring_qr === true, courtId: link.tv_court_id } : null,
      fixture: link.fixture_found ? { status: link.fixture_status ?? "", courtId: link.fixture_court_id } : null,
    });
    if (state === "revoked") throw new HttpError(401, "This device link was revoked — ask the organiser", "LINK_REVOKED");
    if (state === "ended") throw new HttpError(401, "This device link has expired — ask the organiser", "LINK_EXPIRED");
  }
  return { id: link.id, org_id: link.org_id, fixture_id: link.fixture_id, issued_by: link.issued_by, tv_link_id: link.tv_link_id };
}

/**
 * What a dl_ token's dead-link screen says, whatever the link's state now (revoked, expired), or null for a token no link
 * holds: the org it was issued in (a quick match's guest has no organiser to ask, controller ruling 2026-11-12) and whether
 * it came off a court screen (its scanner scans the screen again, task 10 re-review (d)), and its match, whose entries may still wait in the browser that
 * scored it. For the COPY only: it authorises
 * nothing, and a dead link stays dead.
 */
export async function deviceLinkCopyFacts(token: string): Promise<{ orgId: string; fromScreen: boolean; fixtureId: string } | null> {
  const [link] = await sql<{ org_id: string; from_screen: boolean; fixture_id: string }[]>`
    select org_id, (tv_link_id is not null) as from_screen, fixture_id from device_links where token_hash = ${hashDeviceLinkToken(token)} limit 1`;
  return link ? { orgId: link.org_id, fromScreen: link.from_screen, fixtureId: link.fixture_id } : null;
}
