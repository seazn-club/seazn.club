import "server-only";
// Hall TV court screens (plan docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md Task 1; spec
// docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.3, §5.5): the link service behind
// `seazn.club/tv/{code}`. A link is one court of a competition, a competition's wall, a competition's slideshow, or a quick
// match's one implicit court.
//
//  - The code is a LOOKUP KEY, not a credential: 8 base32 characters, no login, nothing it opens can score. Revoke and
//    Regenerate are how an organiser retires one. Codes are unique across every row, revoked included, so a retired code is
//    never handed out again.
//  - `resolveTvCode` is the one public reader: no org session, answers null for an unknown code and a revoked one alike.
//  - The managing doors (create, setScoringQr, setSlideshowDivisions, regenerate, revoke) take an organiser session (owner or
//    admin) and run in that org's tenant, so another org's competition, court or link is a 404 (RLS), never a distinction.
//  - A quick match's link has no session behind it: the caller has resolved the quick match from its home token (the
//    credential, quick-match spec §7.4), as `ensureGuestDeviceLink` does. It lives in the quick match system org and dies with
//    the quick match (`on delete cascade`).
//  - The scoring QR (Task 3, `scoring-qr.ts`): turning it ON records who vouches for the screen's scoring links
//    (`scoring_qr_by`, V579: the session's user; a quick match's, the quick match system user). Turning it OFF, Revoke and
//    Regenerate stamp every scoring link the screen minted, in their own transaction (`revokeTvScoringLinks`), after the row
//    update that takes this link's row lock, so a mint racing them either sees the change or is stamped by it.
//  - A slideshow's DIVISION TICKS (slideshow plan 2026-12-08, D1): `division_ids` null is every division, including one added
//    later, and a list that names every division is stored as null. They are read from the table in the link's own org
//    (`slideshowDivisionIds`), never by the public by-code reader.
// The table and its guards: db/migration/deltas/V578__tv_links.sql, V579__tv_scoring_links.sql, V583__tv_slideshow_links.sql.
import { randomBytes } from "node:crypto";
import { sql, withTenant, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { QUICK_MATCH_SYSTEM_ORG_ID, QUICK_MATCH_SYSTEM_USER_ID } from "@/lib/quick-match-constants";
import { isEditorRole } from "@/lib/types";
import { assertUuid, type AuthCtx } from "@/server/api-v1/auth";
import { log } from "@/server/logger";
import { revokeTvScoringLinks } from "@/server/usecases/device-links";
import type { QuickMatchRow } from "@/server/usecases/quick-match-row";

export type TvLinkKind = "court" | "wall" | "slideshow";

export type TvLink = {
  id: string;
  code: string;
  kind: TvLinkKind;
  orgId: string;
  competitionId: string | null;
  courtId: string | null;
  quickMatchId: string | null;
  scoringQr: boolean;
  revokedAt: Date | null;
};

/** What a quick match's link needs from the caller: the quick match it was resolved from. The full row is what every
 *  quick match usecase holds (`resolveQuickMatchToken`); only `id` is read. */
export type QuickMatchCtx = Pick<QuickMatchRow, "id">;

// ── the code ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** RFC 4648 §6's base32 alphabet. */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** A code's shape, the table's own check (`tv_links_code_shape`): 8 characters of the alphabet, 40 bits. */
const CODE_RE = /^[A-Z2-7]{8}$/;
/** Tries at a free code before giving up. 40 bits make one collision astronomically rare, so five in a row is a broken
 *  source, not bad luck. */
const CODE_ATTEMPTS = 5;

/** Base32-encode exactly 5 bytes (40 bits) as 8 characters: no padding and nothing truncated, which is why the length is
 *  refused rather than coerced. */
export function encodeTvCode(bytes: Uint8Array): string {
  if (bytes.length !== 5) throw new RangeError(`a TV code is 5 bytes (40 bits), got ${bytes.length}`);
  let out = "";
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(acc >>> (bits - 5)) & 31];
      bits -= 5;
    }
    acc &= (1 << bits) - 1;
  }
  return out;
}

/** Whether `code` has a code's shape, the table's own check: the public view door's cheap refusal, before a malformed string spends a
 *  per-code bucket or a lookup. */
export function isTvCodeShape(code: string): boolean {
  return CODE_RE.test(code);
}

/** A fresh random code: 5 bytes from the platform CSPRNG, base32. */
export function generateTvCode(): string {
  return encodeTvCode(randomBytes(5));
}

let codeSource: () => string | Promise<string> = generateTvCode;
/** Test seam: replace where codes come from, to make a collision happen, or (it may be async) to hold a create between its
 *  "is there a live link" read and its insert. `null` restores the random source. */
export function __setTvCodeSourceForTests(fn: (() => string | Promise<string>) | null): void {
  codeSource = fn ?? generateTvCode;
}

// ── rows ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface TvLinkRow {
  id: string;
  code: string;
  kind: TvLinkKind;
  org_id: string;
  competition_id: string | null;
  court_id: string | null;
  quick_match_id: string | null;
  scoring_qr: boolean;
  revoked_at: Date | null;
}

/** The columns of a `TvLink`. `resolveTvCode` selects them FROM `tv_link_by_code`, which returns these and no other: naming a column
 *  that function does not return (`division_ids` is one) stops every code opening. */
const COLS = ["id", "code", "kind", "org_id", "competition_id", "court_id", "quick_match_id", "scoring_qr", "revoked_at"] as const;

const toLink = (r: TvLinkRow): TvLink => ({
  id: r.id,
  code: r.code,
  kind: r.kind,
  orgId: r.org_id,
  competitionId: r.competition_id,
  courtId: r.court_id,
  quickMatchId: r.quick_match_id,
  scoringQr: r.scoring_qr,
  revokedAt: r.revoked_at,
});

const linkNotFound = (): HttpError => new HttpError(404, "tv link not found");

/** Who may manage links: an owner or admin SESSION. A viewer, an API key and a device link are refused (403), as the device
 *  link usecases refuse everything but a session: a link is a public URL, not something an integration or a scorer mints. */
export function requireManager(auth: AuthCtx): void {
  if (auth.via !== "session" || !auth.userId || !isEditorRole(auth.role)) {
    throw new HttpError(403, "Managing screen links needs an owner or admin session");
  }
}

/** Serialise every create for one slot (a court of a competition, a wall, a slideshow, a quick match). Two taps at once then
 *  both see "no live link" one after the other, and the second returns the first's. The partial unique indexes are the backstop. */
async function lockSlot(tx: Tx, slot: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${"tv_link:" + slot}))`;
}

interface NewLink {
  kind: TvLinkKind;
  orgId: string;
  competitionId: string | null;
  courtId: string | null;
  quickMatchId: string | null;
  scoringQr: boolean;
  /** Who vouches for the screen's scoring links: set exactly when `scoringQr` is. */
  scoringQrBy: string | null;
  /** A slideshow's ticks (null: every division). Null for every other kind. */
  divisionIds: string[] | null;
}

/** Insert a link under a code that is free. A taken code (live OR revoked: the column is unique across every row) is skipped
 *  by `on conflict (code) do nothing` and the next code tried, up to CODE_ATTEMPTS. Any OTHER failure (the shape check, the
 *  one-live index) is not a collision and surfaces as itself. */
async function insertWithFreshCode(tx: Tx, link: NewLink): Promise<TvLink> {
  for (let attempt = 1; attempt <= CODE_ATTEMPTS; attempt += 1) {
    const code = await codeSource();
    const [row] = await tx<TvLinkRow[]>`
      insert into tv_links (code, kind, org_id, competition_id, court_id, quick_match_id, scoring_qr, scoring_qr_by, division_ids)
      values (${code}, ${link.kind}, ${link.orgId}, ${link.competitionId}, ${link.courtId}, ${link.quickMatchId}, ${link.scoringQr},
              ${link.scoringQrBy}, ${link.divisionIds}::uuid[])
      on conflict (code) do nothing
      returning ${tx(COLS)}`;
    if (row) return toLink(row);
  }
  throw new HttpError(503, `could not mint a unique TV link code in ${CODE_ATTEMPTS} tries, try again`);
}

// ── the public reader ───────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The live link behind a code, or null: an unknown code, a malformed one and a REVOKED one all answer null, so the wire never
 * says which (plan Task 1). No org session: it reads through `tv_link_by_code`, the security definer, which returns a row
 * revoked or not; the `revoked_at is null` filter is here and nowhere else. A code that is not 8 base32 characters cannot
 * exist (the table's check), so it is answered without a query.
 */
export async function resolveTvCode(code: string): Promise<TvLink | null> {
  if (!CODE_RE.test(code)) return null;
  const [row] = await sql<TvLinkRow[]>`
    select ${sql(COLS)} from tv_link_by_code(${code}) where revoked_at is null`;
  return row ? toLink(row) : null;
}

// ── readers for the organiser's panel ───────────────────────────────────────────────────────────────────────────────────────

/** Every LIVE link of one competition (its courts', its wall and its slideshow), on the caller's open tenant transaction: the
 *  panel's read. */
export async function liveTvLinksOfCompetition(tx: Tx, competitionId: string): Promise<TvLink[]> {
  const rows = await tx<TvLinkRow[]>`
    select ${tx(COLS)} from tv_links where competition_id = ${competitionId} and revoked_at is null`;
  return rows.map(toLink);
}

/** A link by id, LIVE OR REVOKED, but only if it belongs to this competition (a quick match's never does, a link of another
 *  competition or organisation is not found through RLS). Null when it is none of those: the caller answers 404, never saying which. */
export async function tvLinkInCompetition(tx: Tx, competitionId: string, linkId: string): Promise<TvLink | null> {
  const [row] = await tx<TvLinkRow[]>`
    select ${tx(COLS)} from tv_links where id = ${linkId} and competition_id = ${competitionId}`;
  return row ? toLink(row) : null;
}

/** A link by id, LIVE OR REVOKED, but only if it is THIS quick match's own (`quick_match_id`, set on a quick match's link and
 *  nowhere else): the guest's scoping check, as `tvLinkInCompetition` is the organiser's. The tenant is the quick match system org,
 *  so an organiser's link is not found through RLS either; the predicate is what keeps one guest off another's link, which sits
 *  in the same org. Null when it is none of those: the caller answers 404, never saying which. */
export async function tvLinkInQuickMatch(tx: Tx, quickMatchId: string, linkId: string): Promise<TvLink | null> {
  const [row] = await tx<TvLinkRow[]>`
    select ${tx(COLS)} from tv_links where id = ${linkId} and quick_match_id = ${quickMatchId}`;
  return row ? toLink(row) : null;
}

/** The divisions a slideshow link shows, or null for EVERY one. On the caller's open tenant transaction. Only a slideshow link has
 *  ticks, so any other id (a court's, a wall's, unknown, another org's) is a 404 and never reads as "all". The list is the stored
 *  choice: a division archived or deleted since is still in it, so a reader intersects it with the divisions it can draw. */
export async function slideshowDivisionIds(tx: Tx, linkId: string): Promise<string[] | null> {
  const [row] = await tx<{ division_ids: string[] | null }[]>`
    select division_ids from tv_links where id = ${linkId} and kind = 'slideshow'`;
  if (!row) throw linkNotFound();
  return row.division_ids;
}

// ── the managing doors ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A court's link, a competition's wall, or its slideshow (spec §5.3: "one link per court; one for the competition wall"; the
 * slideshow is one a competition too). IDEMPOTENT: a court, wall or slideshow that already has a live link answers THAT link,
 * unchanged (a second tap, a second tab); `scoringQr` is applied only to a link this call creates (never to a slideshow, which
 * is refused it, 422), `setScoringQr` is the way to change a live one. After a revoke the slot is free and the next
 * create mints a new code. An ARCHIVED court is not found (404): it is out of every picker and the Screens list, so a link
 * made for it could never be shown or revoked.
 */
export async function createTvLink(
  auth: AuthCtx,
  input: { kind: TvLinkKind; competitionId: string; courtId?: string; scoringQr?: boolean },
): Promise<TvLink> {
  return (await ensureTvLink(auth, input)).link;
}

/** `createTvLink`, saying whether this call MINTED the link (true) or re-showed the live one (false): the route answers 201 or 200. */
export async function ensureTvLink(
  auth: AuthCtx,
  input: { kind: TvLinkKind; competitionId: string; courtId?: string; scoringQr?: boolean },
): Promise<{ link: TvLink; minted: boolean }> {
  requireManager(auth);
  const { kind, competitionId, courtId } = input;
  if (kind !== "court" && kind !== "wall" && kind !== "slideshow") throw new HttpError(422, "a screen link is a court, a wall or a slideshow");
  if (kind === "court" && courtId === undefined) throw new HttpError(422, "a court link needs a court");
  if (kind !== "court" && courtId !== undefined) throw new HttpError(422, `a ${kind} link has no court`);
  if (kind === "slideshow" && input.scoringQr === true) throw new HttpError(422, "A slideshow screen has no scoring QR");
  assertUuid(competitionId, "competition");
  if (courtId !== undefined) assertUuid(courtId, "court");
  const made = await withTenant(auth.orgId, async (tx) => {
    const [competition] = await tx<{ id: string }[]>`select id from competitions where id = ${competitionId}`;
    if (!competition) throw new HttpError(404, "competition not found");
    if (courtId !== undefined) {
      const [court] = await tx<{ id: string }[]>`select id from courts where id = ${courtId} and archived_at is null`;
      if (!court) throw new HttpError(404, "court not found");
    }
    await lockSlot(tx, courtId === undefined ? `${kind}:${competitionId}` : `court:${competitionId}:${courtId}`);
    const [live] = courtId === undefined
      ? await tx<TvLinkRow[]>`
          select ${tx(COLS)} from tv_links where competition_id = ${competitionId} and kind = ${kind} and revoked_at is null`
      : await tx<TvLinkRow[]>`
          select ${tx(COLS)} from tv_links where competition_id = ${competitionId} and court_id = ${courtId} and revoked_at is null`;
    if (live) return { link: toLink(live), minted: false };
    const link = await insertWithFreshCode(tx, {
      kind,
      orgId: auth.orgId,
      competitionId,
      courtId: courtId ?? null,
      quickMatchId: null,
      scoringQr: input.scoringQr ?? false,
      scoringQrBy: input.scoringQr === true ? auth.userId : null,
      divisionIds: null,
    });
    return { link, minted: true };
  });
  log.info({ orgId: auth.orgId, linkId: made.link.id, kind }, "tv_link_ready");
  return made;
}

/**
 * A quick match's one implicit court link (spec §5.5), the scoring QR ON (owner 2026-12-06; the guest can switch it off,
 * `setScoringQr`). IDEMPOTENT like `createTvLink`: a quick match with a live link answers it. The caller holds the quick match
 * it resolved from its home token, which is the credential, so no session is asked. A quick match that is gone is a 404.
 */
export async function createQuickMatchTvLink(qm: QuickMatchCtx): Promise<TvLink> {
  assertUuid(qm.id, "quick match");
  const link = await withTenant(QUICK_MATCH_SYSTEM_ORG_ID, async (tx) => {
    // `for key share`: the row cannot be deleted before this transaction commits, so the insert below cannot meet a vanished
    // quick match (the sweep deletes them) and the answer is a clean 404 instead of a foreign-key error.
    const [exists] = await tx<{ id: string }[]>`select id from quick_matches where id = ${qm.id} for key share`;
    if (!exists) throw new HttpError(404, "quick match not found");
    await lockSlot(tx, `quick-match:${qm.id}`);
    const [live] = await tx<TvLinkRow[]>`
      select ${tx(COLS)} from tv_links where quick_match_id = ${qm.id} and revoked_at is null`;
    if (live) return toLink(live);
    return insertWithFreshCode(tx, {
      kind: "court",
      orgId: QUICK_MATCH_SYSTEM_ORG_ID,
      competitionId: null,
      courtId: null,
      quickMatchId: qm.id,
      scoringQr: true,
      scoringQrBy: QUICK_MATCH_SYSTEM_USER_ID,
      divisionIds: null,
    });
  });
  log.info({ linkId: link.id, quickMatchId: qm.id }, "tv_link_ready");
  return link;
}

/** Turn the scoring QR on or off for a LIVE link (404 for a revoked, unknown or other org's one). The code does not move. ON:
 *  this session's user vouches for the screen's scoring links from now on (`scoring_qr_by`). OFF: every scoring link the screen
 *  minted is stamped revoked, in this transaction; the voucher is left as it was (the switch alone says off). A competition's WALL
 *  and its SLIDESHOW have no switch (spec §5.4: neither ever carries a scoring QR), so turning one ON is refused 422 and the row
 *  is left as it was. */
export async function setScoringQr(auth: AuthCtx, linkId: string, on: boolean): Promise<TvLink> {
  requireManager(auth);
  assertUuid(linkId, "tv link");
  return withTenant(auth.orgId, async (tx) => {
    const [row] = await tx<TvLinkRow[]>`
      update tv_links set scoring_qr = ${on} ${on ? tx`, scoring_qr_by = ${auth.userId}` : tx``}
       where id = ${linkId} and revoked_at is null and not (kind in ('wall', 'slideshow') and ${on}) returning ${tx(COLS)}`;
    if (!row) {
      if (on) {
        const [other] = await tx<{ kind: TvLinkKind }[]>`
          select kind from tv_links where id = ${linkId} and revoked_at is null and kind in ('wall', 'slideshow')`;
        if (other) throw new HttpError(422, other.kind === "wall" ? "A court wall has no scoring QR" : "A slideshow screen has no scoring QR");
      }
      throw linkNotFound();
    }
    if (!on) await revokeTvScoringLinks(tx, row.id);
    return toLink(row);
  });
}

/**
 * Choose which divisions a LIVE slideshow screen shows. `null` is all of them, and so is a list that names every division the
 * competition has now (archived ones are not counted): both are stored as null, so a division added later shows (plan D1). Any
 * other list stays exactly that list, each division once, in the competition's order (created, then id). 422 with the row left
 * as it was: an empty list, a division that is not this competition's or is archived, a link that is not a slideshow. A
 * revoked, unknown or other org's link is a 404.
 */
export async function setSlideshowDivisions(
  auth: AuthCtx,
  linkId: string,
  divisionIds: string[] | null,
): Promise<{ link: TvLink; divisionIds: string[] | null }> {
  requireManager(auth);
  assertUuid(linkId, "tv link");
  return withTenant(auth.orgId, async (tx) => {
    // The row lock: a Regenerate racing this either carries the choice or retires the row first (then this finds nothing, 404).
    const [row] = await tx<TvLinkRow[]>`select ${tx(COLS)} from tv_links where id = ${linkId} and revoked_at is null for update`;
    if (!row) throw linkNotFound();
    if (row.kind !== "slideshow") throw new HttpError(422, "only a slideshow screen has division ticks");
    let stored: string[] | null = null;
    if (divisionIds !== null) {
      if (divisionIds.length === 0) throw new HttpError(422, "a slideshow needs at least one division ticked");
      const every = await tx<{ id: string }[]>`
        select id from divisions where competition_id = ${row.competition_id} and archived_at is null order by created_at, id`;
      // Compared as sets, in the database's lower case: a repeated id must not pass for covering every division.
      const asked = new Set(divisionIds.map((id) => id.toLowerCase()));
      const picked = every.map((d) => d.id).filter((id) => asked.has(id));
      if (picked.length !== asked.size) throw new HttpError(422, "a ticked division is not one of this competition's");
      stored = picked.length === every.length ? null : picked;
    }
    await tx`update tv_links set division_ids = ${stored}::uuid[] where id = ${row.id}`;
    return { link: toLink(row), divisionIds: stored };
  });
}

/**
 * Retire a live link and mint its replacement under a NEW code, in one transaction (the old code answers null from the
 * moment this commits). The replacement keeps the kind, the target, the scoring QR setting and a slideshow's division ticks.
 * With the switch on, the session that regenerates vouches for the new screen's scoring links (`scoring_qr_by`), as if it had turned the switch on; a quick
 * match's only actor is the quick match system user (`systemAuth`), so its screen stays vouched for by that user. With the switch
 * off the voucher is carried as it was. A revoked, unknown or other org's link is a 404. Two Regenerates of one link serialise
 * on its row: the second finds it revoked and gets the 404.
 */
export async function regenerateTvLink(auth: AuthCtx, linkId: string): Promise<TvLink> {
  requireManager(auth);
  assertUuid(linkId, "tv link");
  const fresh = await withTenant(auth.orgId, async (tx) => {
    const [old] = await tx<(TvLinkRow & { scoring_qr_by: string | null; division_ids: string[] | null })[]>`
      select ${tx(COLS)}, scoring_qr_by, division_ids from tv_links where id = ${linkId} and revoked_at is null for update`;
    if (!old) throw linkNotFound();
    await tx`update tv_links set revoked_at = now() where id = ${old.id}`;
    // The old code's scoring links die with it; the new screen mints its own.
    await revokeTvScoringLinks(tx, old.id);
    return insertWithFreshCode(tx, {
      kind: old.kind,
      orgId: old.org_id,
      competitionId: old.competition_id,
      courtId: old.court_id,
      quickMatchId: old.quick_match_id,
      scoringQr: old.scoring_qr,
      scoringQrBy: old.scoring_qr ? auth.userId : old.scoring_qr_by,
      divisionIds: old.division_ids,
    });
  });
  log.info({ orgId: auth.orgId, linkId: fresh.id, replaced: linkId }, "tv_link_regenerated");
  return fresh;
}

/** Retire a link: its code answers null from now on, and the row stays as history; every scoring link it minted is stamped revoked
 *  in the same transaction. Revoking a link that is already revoked is a no-op (a double tap); an unknown or other org's link is a
 *  404. */
export async function revokeTvLink(auth: AuthCtx, linkId: string): Promise<void> {
  requireManager(auth);
  assertUuid(linkId, "tv link");
  await withTenant(auth.orgId, async (tx) => {
    const [row] = await tx<{ id: string; revoked_at: Date | null }[]>`
      select id, revoked_at from tv_links where id = ${linkId} for update`;
    if (!row) throw linkNotFound();
    if (row.revoked_at === null) await tx`update tv_links set revoked_at = now() where id = ${row.id}`;
    await revokeTvScoringLinks(tx, row.id);
  });
  log.info({ orgId: auth.orgId, linkId }, "tv_link_revoked");
}
