import { v1, reply } from "@/server/api-v1/http";
import { HttpError } from "@/lib/errors";
import { getCurrentUser, getOrgRole } from "@/lib/auth";
import { publicRateLimit } from "@/server/usecases/public";
import { fixtureRealtimeEligible } from "@/server/public-site/data";
import { OVERLAY_KEY_PARAM, REALTIME_PURPOSE_PARAM } from "@/lib/realtime-purpose";
import { overlayEarnsRealtime } from "@/server/overlay/overlay-access";
import { fixtureScope, acceptedOfficialCovers } from "@/server/usecases/scorers";
import { mintPublicFixtureToken } from "@/lib/realtime";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Public realtime subscriber token for `fixture:{id}` (doc 09 §4). 403 unless
 * the fixture's org has the `realtime` entitlement — Community spectators use
 * the 15 s polling fallback. Enforced here (service layer), not in the UI.
 * Exception (doc 13 §6): the fixture's own officials — editors and covering
 * scorers — get realtime regardless of plan; they are producing the data.
 * Exception (RT, ruled 2026-09-29): the STREAM OVERLAY gets realtime
 * regardless of plan when it declares `?purpose=overlay` AND its `?key=`
 * verifies for THIS fixture (server/overlay/overlay-key.ts, constant-time —
 * the organiser's panel puts it in the OBS URL it copies) AND the org has
 * `streaming.overlay` (`fixtureOverlayEntitled`). The purpose only asks; the
 * key is the grant. A keyless or bad-key request takes the normal path above,
 * and a spectator page, which sends neither, keeps the poll.
 * Per-sport overlay T2 (C4): every overlay door — the OBS key, the phone's key,
 * and the compositor's relay page access (`sid` + `st`) — is decided by ONE
 * function, `overlayEarnsRealtime` (server/overlay/overlay-access.ts).
 */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    await publicRateLimit(req);
    const { id } = await params;
    const query = new URL(req.url).searchParams;
    const eligible =
      (await fixtureRealtimeEligible(id)) ||
      (await isFixtureOfficial(id)) ||
      (await isFixtureDeviceLink(req, id)) ||
      // Every overlay door (OBS key, phone key, relay sid + st), under the declared purpose. A value the query repeats
      // is not a value (`getAll` > 1 reads as absent), as the page reads it.
      (await overlayEarnsRealtime(id, {
        purpose: one(query, REALTIME_PURPOSE_PARAM),
        key: one(query, OVERLAY_KEY_PARAM),
        sid: one(query, "sid"),
        st: one(query, "st"),
      }));
    if (!eligible) throw new HttpError(403, "realtime not available for this competition");
    const token = await mintPublicFixtureToken(id);
    // `url` and `apikey` are the PUBLIC project URL and anon key the browser already ships (lib/supabase-browser.ts), so a phone
    // reads them here instead of baking them in (owner, 2026-11-01). The web's own client reads `token` and `channel` only.
    return reply(200, {
      token,
      channel: `fixture:${id}`,
      url: process.env.NEXT_PUBLIC_SUPABASE_URL || null,
      apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || null,
    });
  });
}

/** A query value given exactly once, else undefined. */
function one(q: URLSearchParams, name: string): string | undefined {
  const all = q.getAll(name);
  return all.length === 1 ? all[0] : undefined;
}

/** Doc 13 §7: a valid device link for THIS fixture gets the realtime token —
 *  same officials bypass as scorers; the holder is producing the data.
 *
 *  Ownership is NOT re-spelled here: it is the same predicate the scoring door
 *  refuses on (`deviceLinkCoversFixture`, device-links.ts), so a change to one
 *  is a change to both.
 *
 *  The prefix test stays HERE, ahead of the dynamic import, because this is a
 *  public route: an anonymous spectator with no `dl_` token must not pull the
 *  usecase module (and the entitlement lane behind it) into their request. It
 *  is a cheap negative filter, not the authorisation decision —
 *  `requestDeviceLinkCoversFixture` re-tests it against `DEVICE_LINK_PREFIX`
 *  and is the only thing that can return true. */
async function isFixtureDeviceLink(req: Request, fixtureId: string): Promise<boolean> {
  if (!req.headers.get("authorization")?.startsWith("Bearer dl_")) return false;
  const { requestDeviceLinkCoversFixture } = await import("@/server/usecases/device-links");
  return requestDeviceLinkCoversFixture(req, fixtureId);
}

async function isFixtureOfficial(fixtureId: string): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user) return false;
  const scope = await fixtureScope(fixtureId);
  if (!scope) return false;
  const role = await getOrgRole(scope.org_id, user.id);
  if (role === "owner" || role === "admin") return true;
  return acceptedOfficialCovers(user.id, fixtureId);
}
