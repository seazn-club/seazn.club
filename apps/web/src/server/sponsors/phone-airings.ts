import "server-only";
// server/sponsors/phone-airings.ts — sponsor airtime (capture spec 2026-11-30 §6.1.4–5, web plan T4): the phone's overlay
// page reports each sponsor card it showed, and this ADAPTER puts those reports in front of `recordAirings` (airings.ts),
// the one writer of airing semantics. Rules 0–5 apply unchanged; the heartbeat is the other caller. What it adds:
//
//  - the session (§6.1.4): the page's key must read the fixture (`phoneKeyScopeFor`), and the session is the fixture's
//    latest one PAIRED THROUGH THAT SCOPE'S CODE that is active by the relay's own authority (`isActive`), or ended
//    within AIRING_CLOCK_SKEW_MS, and whose phone draws the overlay (`scoreSourceOf(mode)` is "phone": a composed
//    session's overlay is the compositor's, plan D3). Anything else is `no_session` — a page with no phone streaming, a
//    page left open after the match, a copied URL. A key that reads nothing is `unauthorized`;
//  - the ids (plan D16): every item is parsed alone against `RelayAiring` and its moment id must be the title contract's
//    (`CaptureOverlayMomentId`) AND one the proof route can join (`isFrameMomentId`: a declared break kind or a carousel
//    scene), and a start's source and break kind must agree with that id (T4 review m3), else it is refused
//    `invalid_item` and the batch's other items are still written; those refusals come first in `why[]` (plan D9);
//  - the start budget (plan D10, R2-3): inside the write's transaction, after the writer, the session's start bucket is
//    spent once per start the writer actually WROTE. Any spend refused throws the limiter's 429, the transaction rolls
//    back, and nothing of the batch is written.
//
// The key is never logged and never stored: it reaches `phoneAiringSession` only, which hands it to the key module.
// PRIVILEGED path, like the heartbeat's: app_user cannot write sponsor_airings, and the key read needs the non-tenant
// client (fixture_stream_codes is FORCE RLS with no policy).
import { sql, type Tx } from "@/lib/db";
import { rateLimit, type RateLimitConfig } from "@/lib/rate-limit";
import { CaptureOverlayMomentId } from "@/lib/overlay-title";
import { breakKindOfMomentId, sceneOfMomentId } from "@/lib/sponsor-moment-id";
import { scoreSourceOf } from "@/lib/stream-settings";
import { RelayAiring } from "@/server/api-v1/schemas";
import { phoneKeyScopeFor } from "@/server/overlay/phone-overlay-key";
import { isActive, isTerminal, type Mode, type SessionState } from "@/server/relay/domain/session";
import { log } from "@/server/logger";
import { AIRING_CLOCK_SKEW_MS, AIRING_HOLD_MS, closeOpenAirings, isFrameMomentId, recordAirings, type AiringSession, type AiringsRecorded } from "./airings";

/** Why the route answers no session at all: the key reads nothing of the fixture (401), or no phone session of its code
 *  is running or ended within the clock window (404). */
export type PhoneAiringRefusal = "unauthorized" | "no_session";

/** The start budget's window (plan D10): ten minutes, the clock window a page's queued items may still land in. */
const START_WINDOW_MS = 600_000;

/**
 * Plan D10 (F6, R2-3): one session's NEW starts in ten minutes. The densest legitimate showing is back-to-back cards of the
 * shortest declared hold; 1.5 × that leaves room for a flushed queue and a resync. Derived from AIRING_HOLD_MS — the
 * carousel's SCENE_CAROUSEL_MS and each break SIZE's `SPONSOR_HOLD_MS_BY_SIZE` hold (per-sport overlay T4: a card's look
 * no longer names a hold) — so it moves with the declarations (today ceil(1.5 × 600 000 / 8 000) = 113). Kept here, beside the holds it is derived from, rather
 * than in lib/rate-limit.ts, which every route imports and which would otherwise load the airing writer's module graph.
 * Fail-open, as the capture budgets are: a Redis blip must not refuse a broadcast's proof of play.
 */
export const OVERLAY_AIRING_START_LIMIT: RateLimitConfig = {
  max: Math.ceil((1.5 * START_WINDOW_MS) / Math.min(...Object.values(AIRING_HOLD_MS))),
  windowSeconds: START_WINDOW_MS / 1000,
};

/** The session the key resolved to was gone when the write took its lock (its org deleted mid-request). The route answers
 *  it as `no_session`, exactly as if the session had not been found. */
export class PhoneAiringSessionGone extends Error {
  constructor(readonly sessionId: string) {
    super("the phone session is gone");
    this.name = "PhoneAiringSessionGone";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** §6.1.4: which session the page's key reports for, or why there is none. `fixtureId` is the route's path segment: one
 *  that is not a uuid reads nothing (`unauthorized`, never a cast error). */
export async function phoneAiringSession(fixtureId: string, key: string, now: Date): Promise<AiringSession | PhoneAiringRefusal> {
  if (!UUID.test(fixtureId)) return "unauthorized";
  const scope = await phoneKeyScopeFor(sql, fixtureId, key, now);
  if (scope === null) return "unauthorized";
  const codeId = scope.kind === "code" ? scope.streamCodeId : scope.courtCodeId;
  // The latest session the code's phone was paired to: one active session per fixture (fixture_stream_sessions_one_active),
  // so an older session of this code is terminal and ended before this one.
  const [s] = await sql<{ id: string; org_id: string; fixture_id: string; state: SessionState; mode: Mode; ended_at: Date | null }[]>`
    select s.id, s.org_id, s.fixture_id, s.state, s.mode, s.ended_at
      from fixture_stream_sessions s
      join fixture_stream_pairings p on p.id = s.pairing_id
     where s.fixture_id = ${fixtureId} and p.code_id = ${codeId}
     order by s.created_at desc, s.id desc
     limit 1`;
  if (s === undefined) return "no_session";
  const running = isActive(s.state) || (s.ended_at !== null && now.getTime() - s.ended_at.getTime() <= AIRING_CLOCK_SKEW_MS);
  if (!running || scoreSourceOf(s.mode) !== "phone") return "no_session";
  return { sessionId: s.id, orgId: s.org_id, fixtureId: s.fixture_id };
}

/** Plan D16: the item as the heartbeat's strict item, with a moment id the proof route can join — or null. A start must
 *  also agree with its own id (T4 review m3): `source` is "scene" exactly when the id is a carousel id, and a break
 *  start's `breakKind` is the kind its id names. Otherwise a scene start on a break id would mark that break's assignment
 *  aired, and a rotation start with no assignment would copy any text into the row's break_kind (rule 3's fallback). */
function airingOf(raw: unknown): RelayAiring | null {
  const parsed = RelayAiring.safeParse(raw);
  if (!parsed.success) return null;
  const item = parsed.data;
  const id = item.momentId;
  if (!CaptureOverlayMomentId.safeParse(id).success || !isFrameMomentId(id)) return null;
  if (item.kind === "end") return item;
  const sceneId = sceneOfMomentId(id) !== null;
  if ((item.source === "scene") !== sceneId) return null;
  return sceneId || item.breakKind === breakKindOfMomentId(id) ? item : null;
}

/**
 * Records one batch of the page's report for the session `phoneAiringSession` resolved. Writes through `recordAirings` with
 * `writer: "phone"` inside a transaction holding the session row's lock, as the heartbeat does; settles at once any start
 * written for a session already ENDED (the close's own rule, at its end: T4 review m2); then spends the session's
 * start budget once per start written (a refused spend throws the limiter's 429 and rolls the batch back). Returns the
 * writer's answer with the adapter's `invalid_item` refusals first. Throws PhoneAiringSessionGone when the session row is
 * gone at the lock.
 */
export async function recordPhoneAirings(s: AiringSession, rawItems: readonly unknown[], now: Date): Promise<AiringsRecorded> {
  const valid: RelayAiring[] = [];
  let invalid = 0;
  for (const raw of rawItems) {
    const item = airingOf(raw);
    if (item === null) invalid++;
    else valid.push(item);
  }
  if (invalid > 0) log.warn({ sid: s.sessionId, orgId: s.orgId, invalid, items: rawItems.length }, "phone airings: items refused invalid_item — not recorded");
  const written: AiringsRecorded = valid.length === 0
    ? { written: 0, refused: 0, why: [], startsWritten: 0 }
    : await sql.begin(async (tx: Tx) => {
      const [locked] = await tx<{ id: string; org_id: string; fixture_id: string | null; state: SessionState; ended_at: Date | null }[]>`
        select id, org_id, fixture_id, state, ended_at from fixture_stream_sessions where id = ${s.sessionId} for update`;
      if (locked === undefined) throw new PhoneAiringSessionGone(s.sessionId);
      const out = await recordAirings(tx, { sessionId: locked.id, orgId: locked.org_id, fixtureId: locked.fixture_id }, valid, now, { writer: "phone" });
      // T4 review m2: an ended session's close (closeOpenAirings) ran once, at its transition, so a start written after it
      // would stay open for ever. It is settled here, under the same lock, by the close's own rule at the session's end.
      if (isTerminal(locked.state) && locked.ended_at !== null) await closeOpenAirings(tx, locked.id, locked.ended_at);
      for (let i = 0; i < out.startsWritten; i++) await rateLimit(`overlay-airing-start:${s.sessionId}`, OVERLAY_AIRING_START_LIMIT);
      return out;
    });
  return {
    written: written.written,
    refused: invalid + written.refused,
    why: [...Array.from({ length: invalid }, () => "invalid_item" as const), ...written.why],
    startsWritten: written.startsWritten,
  };
}
