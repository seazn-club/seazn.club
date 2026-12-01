// Who may read a fixture's overlay, decided in ONE place (Stage A, plan Task 3). The overlay has three ways in; this module
// names them and the page, the JSON read and the realtime token each ask it instead of spelling their own rules:
//
//  - PUBLIC: no credential. The public visibility gate decides (a private fixture 404s there). OBS's `?key=` is NOT a way
//    in to a private fixture: it only earns the realtime token for a fixture the public gate already shows.
//  - RELAY: `sid` + `st`, the compositor's door (relay-access.ts). Reads private fixtures. Exclusive: when both are present
//    a refusal is a refusal, never a fall-through.
//  - PHONE: `host=phone` + `key`, the Android app drawing the page into its own video (phone-overlay-key.ts). Reads private
//    fixtures, only while the code it was derived from is active. The key is a credential: nothing here logs or returns it.
//
// Every door writes the sponsor rotation the same way (assignments and short codes). No door records airtime: the phone's
// page reports its airings on a separate route with the same key (`POST …/overlay/airings`, phone-airings.ts), and that
// route, not these read doors, writes them; the compositor's come from its heartbeat. Stage A's decision 5 ("the phone's
// page records no airing") is superseded by the sponsor airtime design's decision 1.
import "server-only";
import { sql } from "@/lib/db";
import { hasFeature } from "@/lib/entitlements";
import { log } from "@/server/logger";
import { OVERLAY_REALTIME_PURPOSE } from "@/lib/realtime-purpose";
import { fixtureOverlayEntitled } from "@/server/public-site/data";
import { verifyOverlayKey } from "./overlay-key";
import { phoneKeyReadsFixture } from "./phone-overlay-key";
import { relayPageAccess, relayParamsOf, type RelayPageAccess } from "./relay-access";

/** The `host` query value of the phone's page (capture-phone.ts is its only producer). */
export const PHONE_HOST = "phone";

export type OverlayDoor =
  | { door: "public" }
  | { door: "relay"; access: RelayPageAccess }
  | { door: "phone" };

/** What a request carries that can open a door. Every value is whatever the framework handed over, so each is `unknown`. */
export interface DoorQuery {
  sid?: unknown;
  st?: unknown;
  host?: unknown;
  key?: unknown;
}

/** A phone request: `host=phone` and ONE non-empty `key`. A repeated or empty key is not a key. */
function phoneKeyOf(q: DoorQuery): string | null {
  return q.host === PHONE_HOST && typeof q.key === "string" && q.key.length > 0 ? q.key : null;
}

/** Does the phone door read `fixtureId`? Non-tenant `sql`, because the code tables are FORCE RLS. */
async function phoneDoorOpen(fixtureId: string, q: DoorQuery): Promise<boolean> {
  const key = phoneKeyOf(q);
  return key !== null && (await phoneKeyReadsFixture(sql, fixtureId, key));
}

/**
 * The door the PAGE opens, or null for the opaque 404. Relay first and exclusive (R2005: a refusal is a 404, never a quiet
 * public read). A phone key that does not verify is no door at all: the request is judged as the public one it then is.
 */
export async function pageDoor(fixtureId: string, q: DoorQuery): Promise<OverlayDoor | null> {
  const relay = relayParamsOf(q);
  if (relay) {
    const access = await relayPageAccess(fixtureId, relay);
    return access ? { door: "relay", access } : null;
  }
  return (await phoneDoorOpen(fixtureId, q)) ? { door: "phone" } : { door: "public" };
}

/**
 * The door the JSON read opens. It never refuses: it is public exactly as the fixture summary is, so a relay refusal, an
 * error while checking one, and a phone key that does not verify all fall through to the public answer (a bad token
 * learns nothing it could not learn without one).
 */
export async function readDoor(fixtureId: string, q: DoorQuery): Promise<OverlayDoor> {
  const relay = relayParamsOf(q);
  if (relay) {
    try {
      const access = await relayPageAccess(fixtureId, relay);
      if (access) return { door: "relay", access };
    } catch (err) {
      log.error({ err, fixtureId }, "overlay: relay access check failed, serving the public answer");
    }
    return { door: "public" };
  }
  try {
    if (await phoneDoorOpen(fixtureId, q)) return { door: "phone" };
  } catch (err) {
    // The error is logged, never the key or the URL it came in on.
    log.error({ err, fixtureId }, "overlay: phone key check failed, serving the public answer");
  }
  return { door: "public" };
}

/** Does the door read off the base tables (visibility not applied, folded under the relay cache namespace)? */
export const readsBaseTables = (d: OverlayDoor): boolean => d.door !== "public";

/** Does the fixture's org hold `streaming.overlay` — read off the base tables, since a phone or relay page may stream a
 *  private fixture (the OBS key's own entitlement read is the public views', `fixtureOverlayEntitled`). */
async function overlayEntitledOnBaseTables(fixtureId: string): Promise<boolean> {
  const [row] = await sql<{ org_id: string; competition_id: string }[]>`
    select c.org_id, c.id as competition_id
      from fixtures f
      join divisions d on d.id = f.division_id
      join competitions c on c.id = d.competition_id
     where f.id = ${fixtureId}`;
  return row !== undefined && hasFeature(row.org_id, "streaming.overlay", row.competition_id);
}

/**
 * May the realtime token be minted on this phone key? True when it reads the fixture and the fixture's org has
 * `streaming.overlay`.
 */
async function phoneKeyEarnsRealtime(fixtureId: string, key: string | null): Promise<boolean> {
  if (key === null || key.length === 0 || !/^[0-9a-f-]{36}$/i.test(fixtureId)) return false;
  if (!(await phoneKeyReadsFixture(sql, fixtureId, key))) return false;
  return overlayEntitledOnBaseTables(fixtureId);
}

/**
 * Every overlay door's realtime decision, in one place (per-sport overlay T2; C4, I13). Only a request that DECLARES
 * the overlay purpose is judged here; anything else is a spectator's and the token route's own rules decide.
 *
 *  - RELAY (`sid` + `st`): the composed session's page access verifies for this fixture and the org has
 *    `streaming.overlay`. Exclusive, as the page door is: a refused relay is a refusal, never a fall-through to a key.
 *  - OBS (`?key=`): the signed overlay key verifies for this fixture (constant-time) and the PUBLIC fixture's org has
 *    `streaming.overlay` (`fixtureOverlayEntitled`, moved here from the route).
 *  - PHONE (the same `key` parameter, no `host` — the phone's token URL carries none): the key reads the fixture while
 *    its stream code is active, and the org has `streaming.overlay`, private fixtures included.
 *
 * A keyless, relay-less page earns nothing here: it subscribes only if the org has `realtime` (the route's spectator
 * rule), and otherwise draws from its one read.
 */
export async function overlayEarnsRealtime(fixtureId: string, q: DoorQuery & { purpose?: unknown }): Promise<boolean> {
  if (q.purpose !== OVERLAY_REALTIME_PURPOSE) return false;
  const relay = relayParamsOf(q);
  if (relay) {
    const access = await relayPageAccess(fixtureId, relay);
    return access !== null && (await overlayEntitledOnBaseTables(fixtureId));
  }
  const key = typeof q.key === "string" && q.key.length > 0 ? q.key : null;
  if (key === null) return false;
  if (verifyOverlayKey(fixtureId, key) && (await fixtureOverlayEntitled(fixtureId))) return true;
  return phoneKeyEarnsRealtime(fixtureId, key);
}
