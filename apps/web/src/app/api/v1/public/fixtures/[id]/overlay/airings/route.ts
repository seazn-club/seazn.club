import { OVERLAY_AIRING_LIMIT, rateLimit } from "@/lib/rate-limit";
import { CaptureRefusalError, captureBearer, captureJson, captureRoute, credentialKeyOf } from "@/server/api-v1/capture-http";
import { OVERLAY_AIRING_BATCH_MAX, OVERLAY_AIRING_BODY_MAX_BYTES, OverlayAiringBatch, type OverlayAiringsRecorded } from "@/server/api-v1/schemas";
import { readCapped } from "@/server/relay/record-body";
import { PhoneAiringSessionGone, phoneAiringSession, recordPhoneAirings } from "@/server/sponsors/phone-airings";

type Ctx = { params: Promise<{ id: string }> };

/** The page's key rides ONLY in the Authorization header (spec §6.1 decision 3): a `?key=` in the query is never read. It is
 *  read by `captureBearer`, the one Bearer reader the capture routes share, here refusing in this contract's word. */
const unauthorized = () => new CaptureRefusalError(401, "unauthorized", "this key reads nothing of the fixture");
const noSession = () => new CaptureRefusalError(404, "no_session", "no phone session of this key's code is streaming");

/**
 * Sponsor airtime (capture spec 2026-11-30 §6.1, §7.1; web plan T4): the phone's overlay page reports the sponsor cards it
 * showed — `overlay-airing.v1`, Bearer = the phone's overlay key, never an API key (no API key derives a phone key). In
 * order: the Bearer (401 `unauthorized`); the body read with a counting cap (413 `too_large` past 16 384 bytes); the
 * envelope (422 `invalid`: 1 to 16 items, nothing else); the key and the session (401 `unauthorized`, 404 `no_session`);
 * THEN the key's bucket (429 `rate_limited` with `Retry-After`) — so a dead key is answered 401 forever, never 429; then the
 * write, whose per-session start budget may also answer 429, nothing written. The 200 is the bare `{written, refused,
 * why}`. Every answer is `private, no-store` (`captureRoute`); the key is never logged. The page drops a batch on every
 * 4xx but 429, and retries a 429 and a 5xx. Its producer is the phone's overlay page (`components/overlay/live/overlay-airing-report.ts`,
 * overlay plan T4b): `airtime-emitter.test.tsx` replays that page's own requests through this route.
 */
export async function POST(req: Request, { params }: Ctx) {
  return captureRoute(async () => {
    const key = captureBearer(req, unauthorized);
    const raw = await readCapped(req.body, OVERLAY_AIRING_BODY_MAX_BYTES);
    if (raw === null) throw new CaptureRefusalError(413, "too_large", `the body is over ${OVERLAY_AIRING_BODY_MAX_BYTES} bytes`);
    let json: unknown;
    try {
      json = JSON.parse(raw.toString("utf8"));
    } catch {
      throw new CaptureRefusalError(422, "invalid", "the body is not JSON");
    }
    const batch = OverlayAiringBatch.safeParse(json);
    if (!batch.success) throw new CaptureRefusalError(422, "invalid", `the body is {items: [1 to ${OVERLAY_AIRING_BATCH_MAX} airings]} and nothing else`);
    const { id } = await params;
    const now = new Date();
    const session = await phoneAiringSession(id, key, now);
    if (session === "unauthorized") throw unauthorized();
    if (session === "no_session") throw noSession();
    await rateLimit(`overlay-airing:${credentialKeyOf(req)}`, OVERLAY_AIRING_LIMIT);
    let out;
    try {
      out = await recordPhoneAirings(session, batch.data.items, now);
    } catch (e) {
      if (e instanceof PhoneAiringSessionGone) throw noSession();
      throw e;
    }
    const body: OverlayAiringsRecorded = { written: out.written, refused: out.refused, why: out.why };
    return captureJson(200, body);
  });
}
