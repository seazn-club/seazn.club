import "server-only";
// server/sponsors/airings.ts — R4 sponsors on stream, S8: proof of play (spec 2026-10-27 §3.6.4). The compositor's
// heartbeat carries the overlay page's `seazn:sponsor:start|end` lines as `airings` (RelayAiring, api-v1/schemas/streaming.ts);
// `heartbeat` (usecases/stream-sessions/heartbeat.ts) hands them here inside the beat's own transaction, under the session row's
// lock, and the session's end closes whatever is still open (`closeOpenAirings`, from the one transition writer). Sponsor
// airtime (web plan T4): the phone's overlay page reports the same items on its own route, and `phone-airings.ts` (an
// adapter) hands them here too, `writer: 'phone'` — one writer of airing semantics, two callers.
//
// PRIVILEGED path: app_user cannot write sponsor_airings (V492 grants it SELECT only); this runs on the relay's `sql`
// client like the rest of heartbeat handling. The database checks no cross-org reference (V492 has no composite FKs),
// so every read below is scoped to the session's org, and the session's fixture is checked to be that org's.
//
// Rules, per item, in order:
//   0. A NUL (U+0000) in any text field is refused (`nul_byte`) BEFORE any SQL: Postgres text cannot hold one, and the
//      error would roll back the beat's whole savepoint — every other item with it, which the 200 then clears.
//   1. The clock: an item whose `at` is more than AIRING_CLOCK_SKEW_MS from the server's time is refused (counted).
//   2. start, scene (`source: "scene"`): the sponsor is the CARD's (`sponsorIdOfCard`), a sponsor row of this org, its
//      name read at ingest; break_kind null (a scene is not a break). A card id that is no uuid is `card_not_sponsor`
//      (S5 broke the card id = sponsor id contract: logged and captured as an error); a uuid with no sponsor of this org
//      is `sponsor_gone` (deleted since, or another org's — the read is org-scoped, so the two look alike).
//   3. start, any other source: the sponsor, its name snapshot, the source (rotation | operator — ruling R5: the page
//      sends `rotation` for every break card), the break kind and the style are the fixture's ASSIGNMENT for the moment
//      (sponsor_assignments, S5). A sponsor deleted since keeps its assignment's name (sponsor_id null): Review Focus 4.
//      The assignment's sponsor is a value COPIED into this org's row, so it is checked to be this org's too
//      (`foreign_sponsor` otherwise). NO assignment (S5 deleted it: a take-back voided the break while its card was on
//      air — coordinator ruling, S8 review) falls back to the CARD's sponsor exactly as rule 2 reads it, recorded as
//      `rotation` with the item's break kind and style, so the void race alone does not lose an airing (it is still refused
//      when the card's sponsor is gone too: deleted since, or another org's - `sponsor_gone`).
//   4. A start already recorded for (session, moment) keeps the FIRST row — never its card or sponsor overwritten. The
//      same sponsor again is a re-send after a lost 2xx (neither written nor refused); another one is refused, counted
//      (a compositor page reload inside a carousel showing's 10 s bucket, S7's note).
//   5. end: closes the open row (ended_at, cut_short). No row ⇒ refused (its start was dropped by the compositor's
//      64-item cap, or refused itself); an already ended row ⇒ a re-send; an end earlier than its start ⇒ refused, and
//      the row stays open for the session end to close.
// CROSS-PLAN SEAM for console C3: `skipped` is set from the operator log (`operatorLogFor`, S5); S8 writes false.
//
// S9 (spec §3.6.3, plan P4): the FRAME — one JPEG the compositor grabs 1.5 s after a `start` and posts on its own, keyed
// like the airing in sponsor_airing_frames (session_id, moment_id) with no foreign key to it, because the frame usually
// arrives before the beat that carries its start. `storeAiringFrame` below; the report (S14) left-joins it, driven from
// the airings, and `purgeOrphanFrames` (the daily relay sweep) removes the frames no airing ever claimed, then every
// object whose row has gone (sponsor_frame_tombstones, V492: an orphan purged, a session or org deleted, a key moved).
import { builtinModules } from "@seazn/engine/sports";
import { sql, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { SCENE_CAROUSEL_MS, SPONSOR_HOLD_MS_BY_SIZE, type BreakSize, type SponsorStyle } from "@/lib/sponsor-plan";
import { putStorageObject, removeStorageObjects } from "@/lib/supabase-storage";
import { SPONSOR_CAROUSEL_SCENES } from "@/components/overlay/overlay-scenes";
import { CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES, RelayAiring, type OverlayAiringsRecorded } from "@/server/api-v1/schemas";
import { TERMINAL_STATES, isTerminal, supersededAttempt, type SessionState } from "@/server/relay/domain/session";
import { verifyRelayToken } from "@/server/relay/tokens";
import { log } from "@/server/logger";
import { captureError } from "@/lib/sentry";
import { breakKindOfMomentId, sceneOfMomentId } from "@/lib/sponsor-moment-id";

/** Spec §3.6.4: "Times > 10 min from server time are refused." Exactly 10 min is written. */
export const AIRING_CLOCK_SKEW_MS = 600_000;

/** Why an item was not recorded. A re-send of a recorded item is neither written nor refused. */
export type AiringRefusal =
  | "nul_byte"          // a text field carries U+0000, which Postgres text cannot store
  | "clock_skew"        // `at` more than AIRING_CLOCK_SKEW_MS from the server's clock
  | "foreign_fixture"   // the session's fixture is not the session's org's (cannot happen; refused by name if it does)
  | "card_not_sponsor"  // a card id that is no uuid, so names no sponsor (the S5 card id = sponsor id contract broke)
  | "sponsor_gone"      // a card naming no sponsor of this org: deleted since, or another org's
  | "foreign_sponsor"   // a break's assignment names a sponsor that is not the assignment's org's (a corrupt row: an error)
  | "another_card"      // a second start for a recorded moment, naming another sponsor: the first row stands
  | "no_start"          // an end with no recorded start
  | "end_before_start"  // an end earlier than its start
  | "invalid_item";     // the overlay page's route only (phone-airings.ts): the item failed its parse or names no sponsor moment

/** Who wrote an airing (V566 `sponsor_airings.writer`): the compositor's heartbeat, or the phone's overlay page through
 *  its airing route. Credit reads it (the view trims a phone row to the session's live window; a compositor row whole). */
export type AiringWriter = "compositor" | "phone";

export interface AiringsRecorded {
  written: number;
  refused: number;
  /** One entry per refused item, in item order. On the overlay page's route the adapter's `invalid_item` refusals come
   *  first, then the writer's, each in item order (plan D9). */
  why: AiringRefusal[];
  /** Starts that opened a NEW row: a rule-4 repeat, a clock_skew start and a refused start are not counted. What the
   *  page route's per-session start budget spends (plan R2-3). Additive: the heartbeat ignores it, and the route's 200
   *  body never carries it. */
  startsWritten: number;
}

// tsc holds the writer's refusal words and the route's 200 body's `why` words equal, both ways.
type MutuallyAssignable<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type AssertTrue<T extends true> = T;
export type AiringRefusalMatchesTheRoute = AssertTrue<MutuallyAssignable<AiringRefusal, OverlayAiringsRecorded["why"][number]>>;

/** Who the airing is for: the session row's own ids, read under its lock. `fixtureId` is null once the fixture was deleted
 *  mid-session (V410 `on delete set null`): a break card then has no assignment to read, so it takes the CARD's sponsor
 *  as rule 3's fallback does (refused `sponsor_gone` when that sponsor is not this org's). */
export interface AiringSession {
  sessionId: string;
  orgId: string;
  fixtureId: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The sponsor a scene card names. The MVP card source (spec §3.3) reads `sponsors`, one card per sponsor, and the
 * card's id IS the sponsor's id — so a card id that is not a uuid names no sponsor (null, never a cast error inside the
 * beat's transaction). SEAM for S5: `sponsorsTableCardSource` must serve `card.id === card.sponsorId`; its test should
 * assert `sponsorIdOfCard(card.id) === card.sponsorId` for every card it serves, or every scene airing is refused here.
 */
export function sponsorIdOfCard(cardId: string): string | null {
  return UUID.test(cardId) ? cardId.toLowerCase() : null;
}

type Outcome = "written" | "resent" | AiringRefusal;

/** The airing's sponsor and shape for a start, or why there is none. */
type StartFacts = { sponsorId: string | null; sponsorName: string; source: string; breakKind: string | null; style: SponsorStyle };

/** The card's sponsor, a row of this org (rules 2 and 3's fallback). */
async function cardSponsor(tx: Tx, s: AiringSession, cardId: string): Promise<{ id: string; name: string } | AiringRefusal> {
  const id = sponsorIdOfCard(cardId);
  if (id === null) return "card_not_sponsor";
  const [sp] = await tx<{ id: string; name: string }[]>`select id, name from sponsors where id = ${id} and org_id = ${s.orgId}`;
  return sp ?? "sponsor_gone";
}

async function startFacts(tx: Tx, s: AiringSession, item: Extract<RelayAiring, { kind: "start" }>): Promise<StartFacts | AiringRefusal> {
  if (item.source === "scene") {
    const sp = await cardSponsor(tx, s, item.cardId);
    if (typeof sp === "string") return sp;
    return { sponsorId: sp.id, sponsorName: sp.name, source: "scene", breakKind: null, style: item.style };
  }
  // `style` is V492's checked column (sponsor_assignments_style_check: lower_third or banner).
  const [a] = s.fixtureId === null ? [] : await tx<{ sponsor_id: string | null; sponsor_name: string; source: string; break_kind: string; style: SponsorStyle; sponsor_of_org: string | null }[]>`
    select a.sponsor_id, a.sponsor_name, a.source, a.break_kind, a.style, sp.id as sponsor_of_org
      from sponsor_assignments a
      left join sponsors sp on sp.id = a.sponsor_id and sp.org_id = a.org_id
     where a.fixture_id = ${s.fixtureId} and a.moment_id = ${item.momentId} and a.org_id = ${s.orgId}`;
  if (a) {
    if (a.sponsor_id !== null && a.sponsor_of_org === null) return "foreign_sponsor";
    return { sponsorId: a.sponsor_id, sponsorName: a.sponsor_name, source: a.source, breakKind: a.break_kind, style: a.style };
  }
  // The void race (rule 3): the assignment is gone, the card was on air.
  const sp = await cardSponsor(tx, s, item.cardId);
  if (typeof sp === "string") return sp;
  return { sponsorId: sp.id, sponsorName: sp.name, source: "rotation", breakKind: item.breakKind, style: item.style };
}

const NUL = String.fromCharCode(0);
const hasNul = (item: RelayAiring): boolean => Object.values(item).some((v) => typeof v === "string" && v.includes(NUL));

async function recordStart(
  tx: Tx, s: AiringSession, item: Extract<RelayAiring, { kind: "start" }>, at: Date, writer: AiringWriter,
): Promise<Outcome> {
  const facts = await startFacts(tx, s, item);
  if (typeof facts === "string") return facts;
  // The row's hold is its OWN slot's (the facts': a break card's assignment style, not the item's), stamped once so an
  // open row's credit and its close read the hold it was shown under, whatever the declarations say later (V566).
  const inserted = await tx`
    insert into sponsor_airings (org_id, sponsor_id, sponsor_name, fixture_id, session_id, moment_id, source, break_kind, style, started_at, skipped,
                                 writer, hold_ms)
    values (${s.orgId}, ${facts.sponsorId}, ${facts.sponsorName}, ${s.fixtureId}, ${s.sessionId}, ${item.momentId}, ${facts.source},
            ${facts.breakKind}, ${facts.style}, ${at}, false, ${writer}, ${airingHoldMs(facts)})
    on conflict (session_id, moment_id) do nothing
    returning id`;
  if (inserted.length === 1) return "written";
  // Rule 4: the first row stands. A re-send names the sponsor it named; anything else is another card.
  const [first] = await tx<{ sponsor_id: string | null }[]>`
    select sponsor_id from sponsor_airings where session_id = ${s.sessionId} and moment_id = ${item.momentId}`;
  return first !== undefined && first.sponsor_id === facts.sponsorId ? "resent" : "another_card";
}

async function recordEnd(tx: Tx, s: AiringSession, item: Extract<RelayAiring, { kind: "end" }>, at: Date): Promise<Outcome> {
  const closed = await tx`
    update sponsor_airings set ended_at = ${at}, cut_short = ${item.cutShort}
     where session_id = ${s.sessionId} and moment_id = ${item.momentId} and org_id = ${s.orgId}
       and ended_at is null and started_at <= ${at}
    returning id`;
  if (closed.length === 1) return "written";
  const [row] = await tx<{ ended_at: Date | null }[]>`
    select ended_at from sponsor_airings where session_id = ${s.sessionId} and moment_id = ${item.momentId} and org_id = ${s.orgId}`;
  if (!row) return "no_start";
  return row.ended_at !== null ? "resent" : "end_before_start";
}

/**
 * Records one beat's proof-of-play items (spec §3.6.4). Runs on the caller's transaction (the beat's, under the session
 * row's lock, inside a savepoint the caller owns): a database error is thrown, never swallowed here. An empty list reads
 * nothing. Returns what it wrote and what it refused, and why. `opts.writer` names who reported the items (the heartbeat:
 * `compositor`, the default; the overlay page's route: `phone`), written explicitly on every new row.
 */
export async function recordAirings(
  tx: Tx, s: AiringSession, items: readonly RelayAiring[], now: Date, opts: { writer?: AiringWriter } = {},
): Promise<AiringsRecorded> {
  const writer: AiringWriter = opts.writer ?? "compositor";
  const out: AiringsRecorded = { written: 0, refused: 0, why: [], startsWritten: 0 };
  if (items.length === 0) return out;
  // "Cannot happen" as a guard: the session's fixture is the session's org's (the DB does not check it, V492 note).
  if (s.fixtureId !== null) {
    const [f] = await tx<{ org_id: string }[]>`select org_id from fixtures where id = ${s.fixtureId}`;
    if (f !== undefined && f.org_id !== s.orgId) {
      log.error({ sid: s.sessionId, orgId: s.orgId, fixtureId: s.fixtureId, items: items.length }, "sponsor airings: the session's fixture belongs to another org — every item refused");
      return { written: 0, refused: items.length, why: items.map(() => "foreign_fixture"), startsWritten: 0 };
    }
  }
  for (const item of items) {
    const atMs = Date.parse(item.at);
    let outcome: Outcome;
    if (hasNul(item)) outcome = "nul_byte";
    else if (!(Math.abs(atMs - now.getTime()) <= AIRING_CLOCK_SKEW_MS)) outcome = "clock_skew";
    else if (item.kind === "start") outcome = await recordStart(tx, s, item, new Date(atMs), writer);
    else outcome = await recordEnd(tx, s, item, new Date(atMs));
    if (outcome === "written") {
      out.written++;
      if (item.kind === "start") out.startsWritten++;
    }
    else if (outcome !== "resent") {
      out.refused++;
      out.why.push(outcome);
    }
  }
  if (out.refused > 0) {
    log.warn({ sid: s.sessionId, orgId: s.orgId, written: out.written, refused: out.refused, why: out.why }, "sponsor airings: items refused — not recorded; the beat is answered");
  }
  // A card id that names no sponsor means the card source broke the card id = sponsor id contract (S5): every scene
  // airing of this org is being lost. An error, reported once per beat — not a warning among the refusals.
  const notSponsor = out.why.filter((w) => w === "card_not_sponsor").length;
  if (notSponsor > 0) {
    log.error({ sid: s.sessionId, orgId: s.orgId, items: notSponsor }, "sponsor airings: a card id is not a sponsor id — the card source broke the card id = sponsor id contract");
    captureError(new Error("sponsor airings: a card id is not a sponsor id (card id = sponsor id contract broken)"),
      { orgId: s.orgId, route: "relay.sponsor_airings.card_not_sponsor", extra: { sessionId: s.sessionId, items: notSponsor } });
  }
  // A break's assignment row of THIS org naming ANOTHER org's sponsor (final review S8 m4): the database checks no composite
  // reference, so a corrupt row is a tenancy breach to look at, not a refusal among the others. An error, reported once per beat.
  const foreign = out.why.filter((w) => w === "foreign_sponsor").length;
  if (foreign > 0) {
    log.error({ sid: s.sessionId, orgId: s.orgId, items: foreign }, "sponsor airings: a break's assignment names another org's sponsor — refused; the assignment row is corrupt");
    captureError(new Error("sponsor airings: a break's assignment names another org's sponsor"),
      { orgId: s.orgId, route: "relay.sponsor_airings.foreign_sponsor", extra: { sessionId: s.sessionId, items: foreign } });
  }
  return out;
}

/** A sport module's break declarations, structurally the engine's (`naturalBreaks.kinds`): all this file reads of one. */
type DeclaresBreaks = { naturalBreaks?: { kinds: readonly { kind: string; size: BreakSize }[] } };

/** Each declared break kind's size, across `modules` (per-sport overlay T4, m10). Since T4 a card's LOOK comes from its
 *  tier, so the look no longer names a hold: the break's size does, and the airing row carries its break kind. A guard,
 *  not a comment: a kind declared with two sizes would make "the airing's hold" ambiguous, so it is refused by name. */
export function breakSizeByKind(modules: readonly DeclaresBreaks[]): ReadonlyMap<string, BreakSize> {
  const sizes = new Map<string, BreakSize>();
  for (const m of modules) {
    for (const k of m.naturalBreaks?.kinds ?? []) {
      const had = sizes.get(k.kind);
      if (had !== undefined && had !== k.size) {
        throw new Error(`sponsor airings: break kind ${k.kind} is declared both ${had} and ${k.size} — want exactly one size`);
      }
      sizes.set(k.kind, k.size);
    }
  }
  return sizes;
}
/** The kinds a shipped sport declares MAJOR: an airing at one holds the major hold; any other (minor, a kind no sport
 *  declares, a scene's null) the minor hold — the shorter, so an estimate never claims airtime it may not have had.
 *  Resolved on first use and kept, never at import (PR 1 whole-branch review M4): a bad engine bump (one kind declared with
 *  two sizes) must fail the call that needs the table, with `breakSizeByKind`'s named error, not 500 every route and report
 *  that merely imports this module. A failed resolution is not kept: the next call fails the same way. */
let majorBreakKindsMemo: readonly string[] | null = null;
function majorBreakKinds(): readonly string[] {
  return (majorBreakKindsMemo ??= [...breakSizeByKind(builtinModules)].filter(([, size]) => size === "major").map(([kind]) => kind));
}

/** The holds a row is stamped with (V566), keyed by what decides them since per-sport overlay T4: a scene showing's
 *  SCENE_CAROUSEL_MS, a break card's by its break's declared SIZE (`SPONSOR_HOLD_MS_BY_SIZE`) — never its look, which
 *  comes from the card's tier. (Was keyed by SponsorStyle before the rebase onto the airtime PR #1339.) */
export const AIRING_HOLD_MS: Readonly<{ scene: number } & Record<BreakSize, number>> = {
  scene: SCENE_CAROUSEL_MS,
  minor: SPONSOR_HOLD_MS_BY_SIZE.minor,
  major: SPONSOR_HOLD_MS_BY_SIZE.major,
};

/** A break kind's size for its hold: major only when a shipped sport declares it so, else minor (see majorBreakKinds). */
export const airingBreakSize = (breakKind: string | null): BreakSize =>
  breakKind !== null && majorBreakKinds().includes(breakKind) ? "major" : "minor";

/** A new row's `hold_ms` (V566): the hold of the slot it fills, from the row's own facts — a scene showing's
 *  SCENE_CAROUSEL_MS, else its break kind's size's hold. */
export function airingHoldMs(start: { source: string; breakKind: string | null }): number {
  return start.source === "scene" ? AIRING_HOLD_MS.scene : AIRING_HOLD_MS[airingBreakSize(start.breakKind)];
}

/**
 * Spec §3.6.4: "An airing with no `end` by session end closes at the last beat and is flagged `ended_estimated`" — and,
 * coordinator addendum (SC1 review): TRUTHFULLY. A start with no end is a crashed page or compositor (a retired page
 * sends its own `end`, cutShort), so the card left the screen no later than its hold ran out: the end is the EARLIER of
 * `sessionEndAt` (the last beat received) and the start plus its hold, never before the start itself, and the row is
 * marked cut_short (it did not end as the page meant it to). The hold is the ROW's own `hold_ms` (stamped at its start,
 * V566); a row written before V566 has none and takes it from the declarations — a scene showing's SCENE_CAROUSEL_MS, a
 * break card's by its break kind's declared size (T4: `SPONSOR_HOLD_MS_BY_SIZE`, never its look). Called once, from the
 * transition that ends the session. Returns how many it closed.
 */
export async function closeOpenAirings(tx: Tx, sessionId: string, sessionEndAt: Date): Promise<number> {
  const closed = await tx`
    update sponsor_airings
       set ended_at = greatest(started_at, least(${sessionEndAt}::timestamptz, started_at + make_interval(secs => coalesce(hold_ms,
             case when source = 'scene' then ${AIRING_HOLD_MS.scene}::int
                  when break_kind = any(${majorBreakKinds() as string[]}::text[]) then ${AIRING_HOLD_MS.major}::int
                  else ${AIRING_HOLD_MS.minor}::int end) / 1000.0))),
           ended_estimated = true, cut_short = true
     where session_id = ${sessionId} and ended_at is null
    returning id`;
  return closed.length;
}

// ---------------------------------------------------------------------------------------------------------------
// S9: the frame (spec §3.6.3).
// ---------------------------------------------------------------------------------------------------------------

/** Spec §3.6.3: a frame is "≤ 256 KiB", and the bound is INCLUSIVE (SC2 addendum 3): 262 144 bytes is stored, 262 145 is a
 *  413. The compositor never sends more (its `FRAME_UPLOAD_MAX_BYTES`). */
export const AIRING_FRAME_MAX_BYTES = 262_144;

/** A JPEG's Start Of Image marker and the first byte of the marker after it — the ONLY test a frame's bytes face (SC2
 *  addendum 4: jpegenc writes JFIF, but no minimum size and no APP or EXIF rule is imposed). */
const JPEG_SOI = [0xff, 0xd8, 0xff] as const;

/** Plan ruling (S9, orphans): a frame no airing row claims is purged once its session ended more than this long ago. */
export const ORPHAN_FRAME_GRACE_MS = 24 * 3_600_000;

/** One batch of the purge: this many rows per delete, this many objects per storage call. */
export const ORPHAN_PURGE_BATCH = 500;

/** The batches one pass runs at most, per loop (orphan rows; tombstones): 10 000 frames a day each. The rest wait for the
 *  next daily pass, so one pass never runs unbounded. */
export const ORPHAN_PURGE_MAX_BATCHES = 20;

/** The heartbeat's own bound on a moment id, read off its contract twin (RelayAiring, S8): a frame names a moment the
 *  beat can carry. */
const WIRE_MOMENT_ID = RelayAiring.options.find((o) => o.shape.kind.value === "start")!.shape.momentId;

/** Every break kind a shipped sport declares (`naturalBreaks.kinds`): the kinds S5 can mint a break card's id for. */
const DECLARED_BREAK_KINDS: ReadonlySet<string> = new Set(builtinModules.flatMap((m) => (m.naturalBreaks?.kinds ?? []).map((k) => k.kind)));

/**
 * Is `momentId` an id a sponsor airing can carry? S5's break id `<seq>:sponsor.<kind>` for a kind a shipped sport
 * declares, or S7's carousel id for a scene the carousel airs in (both shapes: lib/sponsor-moment-id.ts; the scenes: `SPONSOR_CAROUSEL_SCENES`,
 * the gate the overlay stage itself reads) — within the heartbeat's bound. Anything else names no airing and is refused
 * (400) before a byte is stored, so a decoded `/` or `..` never gets near a storage key. The key does not lean on this:
 * `airingFramePath` encodes the id, so a later, looser grammar still cannot add a path segment.
 */
export function isFrameMomentId(momentId: string): boolean {
  if (!WIRE_MOMENT_ID.safeParse(momentId).success) return false;
  const kind = breakKindOfMomentId(momentId);
  if (kind !== null) return DECLARED_BREAK_KINDS.has(kind);
  const scene = sceneOfMomentId(momentId);
  return scene !== null && (SPONSOR_CAROUSEL_SCENES as readonly string[]).includes(scene);
}

/**
 * The frame's object key in the private bucket: `<orgId>/<sessionId>/<base64url(momentId)>.jpg`. The id is ENCODED, never
 * spliced in — base64url's alphabet is `A-Z a-z 0-9 - _` — so whatever the id holds (a `/`, a `..`, a NUL) the key keeps
 * exactly three segments. Refused by name: the empty id, and an id the encoding cannot carry back (a lone surrogate
 * encodes as U+FFFD's bytes, so two ids would share one key).
 */
export function airingFramePath(orgId: string, sessionId: string, momentId: string): string {
  const encoded = Buffer.from(momentId, "utf8").toString("base64url");
  if (momentId === "" || Buffer.from(encoded, "base64url").toString("utf8") !== momentId) {
    throw new RangeError("airingFramePath: the moment id is empty, or cannot be read back from its encoding (a lone surrogate)");
  }
  return `${orgId}/${sessionId}/${encoded}.jpg`;
}

/** The moment id a refusal logs, at most: the wire's bound and some (S9 review m4). */
export const FRAME_MOMENT_LOG_CHARS = 120;

/** The Sentry route tag a frame's storage failure is reported under (with its org as a tag and its session attached). */
export const FRAME_STORAGE_ROUTE = "relay.sponsor_frame.storage";
/** The Sentry route tag of a drain pass whose storage remove failed (once per pass: the pass stops there). */
export const FRAME_REMOVE_ROUTE = "relay.sweep.sponsor_frames_remove";

/** The frame upload's storage failure: a 502 the usecase has ALREADY reported, with its org and session. The route answers
 *  it itself, so the generic handler (which captures every 5xx it sees, context-free) never reports it a second time. */
export class FrameStorageFailed extends HttpError {
  constructor(cause: unknown) {
    super(502, "the frame could not be stored", "FRAME_STORAGE_FAILED");
    this.cause = cause;
  }
}

const tombstoneFrame = (path: string) => sql`
  insert into sponsor_frame_tombstones (path) values (${path}) on conflict (path) do update set deleted_at = excluded.deleted_at`;

const isJpeg = (bytes: Uint8Array): boolean => JPEG_SOI.every((b, i) => bytes[i] === b);

/**
 * S9: stores one proof-of-play frame. `bytes` is the raw JPEG, or null when the body ran past AIRING_FRAME_MAX_BYTES (the
 * route stops reading there). Each refusal comes before anything is stored, in this order:
 *   401  not this session's relay JOB token — `verifyRelayToken`, the heartbeat's own check and its one refusal;
 *   404  no such session; 410 SESSION_ENDED once it is terminal (`isTerminal`, as the heartbeat; SC2 then stops grabbing);
 *        410 ATTEMPT_SUPERSEDED when the token names an attempt a retry replaced (`supersededAttempt`, the question the
 *        heartbeat asks before it drains such a Machine): a stray Machine's page is not this session's programme;
 *   400  the id names no airing (`isFrameMomentId`);
 *   413  past the bound (inclusive); 415 no JPEG SOI.
 * Then the storage half, `writeAiringFrame` (kind compositor): the object is written (replacing an earlier frame of the
 * moment) and the row upserted: one row per (session, moment), its path this frame's. The id is stored VERBATIM — the route
 * hands it over decoded once — so it joins sponsor_airings.moment_id. A storage failure is a 502 (`FrameStorageFailed`)
 * and writes no row (SC2 retries a 5xx once); it is reported ONCE, tagged with the session's org and FRAME_STORAGE_ROUTE
 * and carrying the session id (S9 carry: the route's `handler` captures a bare 5xx with none of them), with the provider's
 * error as its `cause` — and the route answers that one 502 itself, so its handler does not report it a second time. A row
 * write that fails after the object was stored tombstones the path (V492), so the sweep removes the object no row names.
 * The token and the bytes are never logged. No lock: a frame racing the session's end is still a real frame of a real
 * showing.
 */
export async function storeAiringFrame(sessionId: string, token: string, momentId: string, bytes: Uint8Array | null): Promise<void> {
  const { att } = await verifyRelayToken(token, { sid: sessionId, scope: "relay-job" });
  const [s] = await sql<{ id: string; org_id: string; state: SessionState; runner_attempts: number }[]>`
    select id, org_id, state, runner_attempts from fixture_stream_sessions where id = ${sessionId}`;
  if (!s) throw new HttpError(404, "session not found");
  if (isTerminal(s.state)) throw new HttpError(410, "session has ended", "SESSION_ENDED");
  if (supersededAttempt(att, s.runner_attempts)) {
    log.info({ sid: s.id, att, attempt: s.runner_attempts }, "sponsor frame: from a superseded attempt's Machine — refused, the current attempt's frames stand");
    throw new HttpError(410, "this runner attempt was superseded", "ATTEMPT_SUPERSEDED");
  }
  if (!isFrameMomentId(momentId)) {
    // The id is the Machine's own text: bounded here, so a long path segment cannot flood the log line.
    log.warn({ sid: s.id, momentId: momentId.slice(0, FRAME_MOMENT_LOG_CHARS), length: momentId.length }, "sponsor frame: the moment id names no sponsor airing — refused");
    throw new HttpError(400, "the moment id names no sponsor airing", "FRAME_MOMENT_INVALID");
  }
  if (bytes === null || bytes.byteLength > AIRING_FRAME_MAX_BYTES) {
    throw new HttpError(413, `a frame is at most ${AIRING_FRAME_MAX_BYTES} bytes`, "FRAME_TOO_LARGE");
  }
  if (!isJpeg(bytes)) throw new HttpError(415, "a frame is a JPEG (image/jpeg)", "FRAME_NOT_JPEG");
  await writeAiringFrame({ kind: "compositor", sessionId: s.id, orgId: s.org_id, momentId, bytes });
}

/** One frame write, AFTER its route's own checks (sponsor airtime spec §6.2.3; web plan T5): the compositor's still (the
 *  relay route, `storeAiringFrame`) or the phone's proof (`postSponsorProof`), with the proof's facts. */
export type AiringFrameWrite =
  | { kind: "compositor"; sessionId: string; orgId: string; momentId: string; bytes: Uint8Array }
  | {
    kind: "phone"; sessionId: string; orgId: string; momentId: string;
    /** The picture, or null when the phone's capture failed: the times are stored, with no object. */
    bytes: Uint8Array | null;
    capturedAt: Date; inVideoAtCapture: boolean; onAirMs: number; inVideoMs: number;
  };

/** Each kind's byte cap, as its route states it: the compositor's still (spec 2026-10-27 §3.6.3) and the phone's proof
 *  picture (capture-sponsor-proof.v1, §6.2.2). */
const FRAME_CAP_BYTES: Readonly<Record<AiringFrameWrite["kind"], number>> = {
  compositor: AIRING_FRAME_MAX_BYTES,
  phone: CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES,
};

/** Reports a frame's storage failure ONCE (S9 carry: tagged with its org and FRAME_STORAGE_ROUTE, its session attached, the
 *  provider's error as the cause) and hands back the error to throw. Never the bytes, never a credential. */
function storageFailed(f: AiringFrameWrite, err: unknown, said: string): FrameStorageFailed {
  const failure = new FrameStorageFailed(err);
  log.error({ sid: f.sessionId, orgId: f.orgId, kind: f.kind, err: String(err) }, said);
  captureError(failure, { orgId: f.orgId, route: FRAME_STORAGE_ROUTE, extra: { sessionId: f.sessionId } });
  return failure;
}

/** Tombstones `path` (V492: the drain removes an object no row names, and keeps one a row names again); a tombstone that
 *  cannot be written either is logged, and the object stays until removed by hand. */
async function tombstoneOrLog(f: AiringFrameWrite, path: string): Promise<void> {
  await tombstoneFrame(path).catch((e: unknown) => {
    log.error({ sid: f.sessionId, orgId: f.orgId, kind: f.kind, err: String(e) }, "sponsor frame: the write failed and so did the object's tombstone — the object stays until removed by hand");
  });
}

/**
 * The storage half of a frame, token-free: both routes call it AFTER their own checks (the relay route keeps its token,
 * attempt and terminal checks; the proof route its tok, session and picture checks). Same bucket, same `airingFramePath`,
 * same tombstones and sweep for both kinds. A conflict rule per kind (§6.2.3):
 *
 *  - compositor: the row's kind is read first, and a PHONE row there means the compositor never touches it (plan D17:
 *    nothing put, nothing changed, one error logged, "resent"). Else, as S9 always did: the object first (replacing an
 *    earlier still), then the row upserted — `where kind = 'compositor'`, so a phone row that landed in between is never
 *    taken over: that is logged, "resent". The object, though, is at the SHARED path: a phone proof that lands between
 *    the kind read and the put has its picture replaced by the compositor's still, and one with no picture that lands
 *    after the put leaves that still with no row and no tombstone. For that window the privacy promise RESTS ON D4 (a
 *    composed session takes no phone proof, and a session's mode is never changed) — T5 review m1, found, not fixed.
 *    A failed put is a reported FrameStorageFailed; a failed row write tombstones the path and rethrows.
 *  - phone (plan D6): the FIRST proof stands. The row is claimed first, its path null (`on conflict do nothing`); none
 *    claimed ⇒ "resent", nothing put. No picture ⇒ "stored" (its times only). Else the object is put, then the path set
 *    on the claimed row — so a row reads proven only once its object is stored. ANY failure after the claim (the put
 *    throws, even after it stored; the path-set throws; the path-set finds no row because the session or org was deleted
 *    mid-upload) tombstones the path, deletes the claimed row if it is still there, and throws one reported
 *    FrameStorageFailed (R2-4, F5): no row is left that reads proven, and the retry claims afresh. Residual (named in the
 *    PR): a delete that fails too leaves a path-null row, read truthfully as unproven, and its retry answers "resent".
 *
 * Refused by name before any write: bytes over the kind's cap (RangeError) — each route bounds them first, so it cannot
 * happen.
 */
export async function writeAiringFrame(f: AiringFrameWrite): Promise<"stored" | "resent"> {
  if (f.bytes !== null && f.bytes.byteLength > FRAME_CAP_BYTES[f.kind]) {
    throw new RangeError(`writeAiringFrame: a ${f.kind} frame is at most ${FRAME_CAP_BYTES[f.kind]} bytes, got ${f.bytes.byteLength}`);
  }
  const path = airingFramePath(f.orgId, f.sessionId, f.momentId);
  return f.kind === "compositor" ? writeCompositorFrame(f, path) : writePhoneFrame(f, path);
}

async function writeCompositorFrame(f: Extract<AiringFrameWrite, { kind: "compositor" }>, path: string): Promise<"stored" | "resent"> {
  const [held] = await sql<{ kind: string }[]>`
    select kind from sponsor_airing_frames where session_id = ${f.sessionId} and moment_id = ${f.momentId}`;
  if (held?.kind === "phone") {
    log.error({ sid: f.sessionId, orgId: f.orgId }, "sponsor frame: the compositor's still names a moment the phone proved — not stored, the phone's proof stands");
    return "resent";
  }
  try {
    await putStorageObject(path, f.bytes, "image/jpeg");
  } catch (err) {
    throw storageFailed(f, err, "sponsor frame: storage refused the frame — 502, the compositor retries once");
  }
  let written: readonly unknown[];
  try {
    written = await sql`
      insert into sponsor_airing_frames (session_id, moment_id, org_id, path)
      values (${f.sessionId}, ${f.momentId}, ${f.orgId}, ${path})
      on conflict (session_id, moment_id) do update set path = excluded.path, created_at = now()
       where sponsor_airing_frames.kind = 'compositor'
      returning 1`;
  } catch (err) {
    // The object is stored and no row names it (the session deleted mid-upload, the database gone): its tombstone lets the
    // sweep remove it. A row that does name the path (a replace) keeps its object — the drain checks. The error itself is
    // the route's to report; only a tombstone that cannot be written either is logged here.
    await tombstoneOrLog(f, path);
    throw err;
  }
  if (written.length === 0) {
    log.error({ sid: f.sessionId, orgId: f.orgId }, "sponsor frame: a phone proof claimed the moment while the compositor's still was stored — its row stands untouched");
    return "resent";
  }
  return "stored";
}

async function writePhoneFrame(f: Extract<AiringFrameWrite, { kind: "phone" }>, path: string): Promise<"stored" | "resent"> {
  const claimed = await sql`
    insert into sponsor_airing_frames (session_id, moment_id, org_id, path, kind, captured_at, in_video_at_capture, on_air_ms, in_video_ms)
    values (${f.sessionId}, ${f.momentId}, ${f.orgId}, null, 'phone', ${f.capturedAt}, ${f.inVideoAtCapture}, ${f.onAirMs}, ${f.inVideoMs})
    on conflict (session_id, moment_id) do nothing
    returning 1`;
  if (claimed.length === 0) return "resent";
  if (f.bytes === null) return "stored";
  let failure: unknown = null;
  try {
    await putStorageObject(path, f.bytes, "image/jpeg");
    const set = await sql`
      update sponsor_airing_frames set path = ${path}
       where session_id = ${f.sessionId} and moment_id = ${f.momentId} and kind = 'phone' and path is null
      returning 1`;
    if (set.length === 0) failure = new Error("the claimed proof row was gone when its path was set (its session or org was deleted mid-upload)");
  } catch (err) {
    failure = err;
  }
  if (failure === null) return "stored";
  await tombstoneOrLog(f, path);
  await sql`
    delete from sponsor_airing_frames where session_id = ${f.sessionId} and moment_id = ${f.momentId} and kind = 'phone'`
    .catch((e: unknown) => {
      log.error({ sid: f.sessionId, orgId: f.orgId, err: String(e) }, "sponsor proof: its storage failed and so did the delete of its claimed row — that row reads unproven, and a retry answers resent");
    });
  throw storageFailed(f, failure, "sponsor proof: its picture could not be stored — 503, the phone retries");
}


/** What one purge did: orphan ROWS deleted, OBJECTS removed from storage, and objects whose remove failed (their
 *  tombstones kept for the next pass). */
export interface FramePurge { orphans: number; purged: number; failed: number }

/**
 * Plan ruling (S9, orphans): a frame posted for an airing web never records — the compositor's 64-item buffer overflowed,
 * a beat was refused, the final beat was lost — is claimed by no sponsor_airings row, and S14's report (driven from the
 * airings) never shows it. Once its session has been over for longer than ORPHAN_FRAME_GRACE_MS no airing can still land
 * (the heartbeat answers 410), so its row goes; V492's trigger tombstones its path in the same statement. Then the
 * tombstones are drained — every object whose row went, by this purge or by a cascade (a session or org deleted) or a
 * moved key — storage first: the objects in one call per batch, then the tombstones it READ, matched on (path,
 * deleted_at): a path that departs again while the batch is in storage keeps its re-stamped tombstone for the next pass. A
 * remove that fails keeps the batch's tombstones, counted, for the next pass, stops the drain, and is reported once
 * (FRAME_REMOVE_ROUTE) — once per pass, so once per daily sweep. A tombstoned path a frame row names again keeps its object.
 * Each loop runs batches of `batchSize` until one comes back short, at most `maxBatches` (ORPHAN_PURGE_MAX_BATCHES).
 * "Over" is a terminal state with `ended_at` past the grace (both: the state is the authority, `ended_at` the clock).
 * `orgIds` is the sweep's TEST-ONLY scope — tombstones carry no org, so they are scoped by their key's first segment
 * (`airingFramePath`); an empty one is refused, never read as "every org". Run by the daily relay sweep (step 7d).
 */
export async function purgeOrphanFrames(
  now: Date,
  opts: { orgIds?: readonly string[]; batchSize?: number; maxBatches?: number } = {},
): Promise<FramePurge> {
  const orgIds = opts.orgIds === undefined ? undefined : [...opts.orgIds];
  if (orgIds !== undefined && orgIds.length === 0) {
    throw new Error("purgeOrphanFrames: orgIds is empty — omit it to purge every organisation, or name at least one");
  }
  const batchSize = opts.batchSize ?? ORPHAN_PURGE_BATCH;
  const maxBatches = opts.maxBatches ?? ORPHAN_PURGE_MAX_BATCHES;
  for (const [name, n] of [["batchSize", batchSize], ["maxBatches", maxBatches]] as const) {
    if (!Number.isInteger(n) || n < 1) throw new RangeError(`purgeOrphanFrames: ${name} must be a whole number of at least 1, got ${n}`);
  }
  const cutoff = new Date(now.getTime() - ORPHAN_FRAME_GRACE_MS);
  let orphans = 0;
  for (let batch = 0; batch < maxBatches; batch++) {
    const gone = await sql<{ session_id: string }[]>`
      delete from sponsor_airing_frames d
       using (select f.session_id, f.moment_id
                from sponsor_airing_frames f
                join fixture_stream_sessions s on s.id = f.session_id
               where s.state in ${sql([...TERMINAL_STATES])} and s.ended_at < ${cutoff}
                 and not exists (select 1 from sponsor_airings a where a.session_id = f.session_id and a.moment_id = f.moment_id)
                 ${orgIds ? sql`and f.org_id in ${sql(orgIds)}` : sql``}
               order by s.ended_at, f.session_id, f.moment_id
               limit ${batchSize}) k
       where d.session_id = k.session_id and d.moment_id = k.moment_id
      returning d.session_id`;
    orphans += gone.length;
    if (gone.length < batchSize) break;
  }
  let purged = 0;
  for (let batch = 0; batch < maxBatches; batch++) {
    // deleted_at travels as TEXT both ways: a JS Date keeps milliseconds and the column microseconds, so a Date (or a
    // timestamptz[] parameter, which the client serialises through a Date) could never match the row it was read from.
    const graves = await sql<{ path: string; deleted_at: string; named: boolean }[]>`
      select t.path, t.deleted_at::text as deleted_at, exists (select 1 from sponsor_airing_frames f where f.path = t.path) as named
        from sponsor_frame_tombstones t
       where true ${orgIds ? sql`and split_part(t.path, '/', 1) in ${sql(orgIds)}` : sql``}
       order by t.deleted_at, t.path
       limit ${batchSize}`;
    if (graves.length === 0) break;
    const dead = graves.filter((g) => !g.named).map((g) => g.path);
    try {
      await removeStorageObjects(dead);
    } catch (err) {
      log.warn({ frames: dead.length, err }, "sponsor frames: removing frame objects from storage failed — their tombstones are kept for the next pass");
      captureError(err, { route: FRAME_REMOVE_ROUTE, extra: { frames: dead.length } });
      return { orphans, purged, failed: dead.length };
    }
    await sql`
      delete from sponsor_frame_tombstones t
       using (select unnest(${graves.map((g) => g.path)}::text[]) as path,
                     unnest(${graves.map((g) => g.deleted_at)}::text[])::timestamptz as deleted_at) g
       where t.path = g.path and t.deleted_at = g.deleted_at`;
    purged += dead.length;
    if (graves.length < batchSize) break;
  }
  return { orphans, purged, failed: 0 };
}
