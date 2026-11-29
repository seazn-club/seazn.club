import { v1, reply } from "@/server/api-v1/http";
import { publicPollRateLimit } from "@/server/usecases/public";
import { loadOverlayLiveData } from "@/server/overlay/load";
import { readDoor, readsBaseTables, recordsSponsors } from "@/server/overlay/overlay-access";
import { OVERLAY_PREVIEW_PARAM, OVERLAY_PREVIEW_VALUE } from "@/lib/overlay-preview";
import { OVERLAY_KEY_PARAM } from "@/lib/realtime-purpose";

type Ctx = { params: Promise<{ id: string }> };

/** Live overlay JSON. Review 2026-09-14 (I9, twin of the fixture summary
 *  route's fix): this used to be `private, no-store`, which fixed OBS/browser
 *  polls reusing the pre-ball body but also killed CDN collapsing on this
 *  high-traffic poll target. The browser-staleness bug is fixed client-side —
 *  `fetchOverlayFixture` (`live-score-data.ts`) already sends
 *  `{cache: "no-store"}` — so the edge can hold a short PUBLIC, collapsible
 *  window instead: 2s bounds staleness well under the old 30s. */
const LIVE_CACHE_CONTROL = "public, s-maxage=2, stale-while-revalidate=30";

/** R2005 change 6 (fallback B): the relay answer names one session's programme phase and may carry a fixture that is
 *  not public, so no shared cache may hold it — never the edge's collapsing window above. The phone's answer (Stage A)
 *  carries the same risk (a private fixture, read on a credential), so it takes the same header. */
const RELAY_CACHE_CONTROL = "private, no-store";

/** One value per name, or none: a repeated `sid` / `st` is not a relay request (`relayParamsOf`'s rule). */
function single(url: URL, name: string): string | undefined {
  const all = url.searchParams.getAll(name);
  return all.length === 1 ? all[0] : undefined;
}

/** The stream overlay's one poll target (design §3.2): the public live
 *  summary plus the two folded-state facts a scorebug needs. Visibility is
 *  the public view's (404 ≡ missing); the ENTITLEMENT gate is on the overlay
 *  PAGE, not here — this JSON is public exactly as /public/fixtures/{id} is. */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    await publicPollRateLimit(req);
    const { id } = await params;
    const url = new URL(req.url);
    // Who reads is `overlay-access.ts`'s one decision (every refusal falls through to the public answer exactly).
    // R2005: a verified composed session's compositor (sid + st) reads through the bypass and gets the phase its last
    // stored beat carried (fallback B, compositor spec §4.3) — absent when the beat had none.
    // Stage A: the phone (`host=phone` + its key) reads a private fixture too, writes no sponsor airing, and is no more
    // cacheable by a shared cache than the relay's answer.
    const door = await readDoor(id, {
      sid: single(url, "sid"), st: single(url, "st"), host: single(url, "host"), key: single(url, OVERLAY_KEY_PARAM),
    });
    if (door.door !== "public") {
      const data = await loadOverlayLiveData(id, {
        ...(readsBaseTables(door) ? { relay: true } : {}),
        ...(recordsSponsors(door) ? {} : { recordSponsors: false }),
      });
      const phase = door.door === "relay" ? door.access.programmePhase : undefined;
      return reply(200, phase ? { ...data, programmePhase: phase } : data, { "Cache-Control": RELAY_CACHE_CONTROL });
    }
    // R4 S5 fix round 1 (m6): `?preview=1` is the console preview's read-only door — the same answer, but its sponsor
    // plan writes no assignment and mints no short code. Every other poll (OBS, a third-party poller) plans AND writes (P3).
    const readOnly = single(url, OVERLAY_PREVIEW_PARAM) === OVERLAY_PREVIEW_VALUE;
    const data = await loadOverlayLiveData(id, { readOnly });
    return reply(200, data, { "Cache-Control": LIVE_CACHE_CONTROL });
  });
}
