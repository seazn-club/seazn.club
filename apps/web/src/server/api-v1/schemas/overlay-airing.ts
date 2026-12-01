// /api/v1 contracts — `overlay-airing.v1` (sponsor airtime, capture spec §7.1; web plan T4): the phone's overlay page
// reports each sponsor card it showed, `POST /public/fixtures/{id}/overlay/airings`, Bearer = the phone's overlay key.
// Web only: a zod module and an OpenAPI entry, never a vendored `docs/contracts` file (plan P7 — the phone's vendor
// script takes only `capture-*` files). Its own module (plan m11), so the overlay plan's edit of streaming.ts's
// `RelayAiring.style` cannot conflict with it. The overlay plan's T4b (the page's emitter) imports these names as they are.
// One module of the schemas/ folder; ./index.ts is the map and the public surface. Pure zod (loads bare under
// `node --experimental-strip-types`): it imports zod and the moment-id grammar's one authority (pure, import-free).
import { z } from "zod";
import { sceneMomentId } from "../../../lib/sponsor-moment-id.ts";

/** §7.1: at most 16 items per request (the page batches to it). */
export const OVERLAY_AIRING_BATCH_MAX = 16;
/** §7.1: the body is at most 16 KiB, read with a counting cap before any parse (413 `too_large` past it, inclusive). */
export const OVERLAY_AIRING_BODY_MAX_BYTES = 16_384;

/**
 * §7.1, per-item refusal (cross-check I5): the ENVELOPE is strict — one key, an array of 1 to 16 — and each item is NOT
 * typed here. The server parses every item alone against `RelayAiring` (the compositor beat's strict item) and checks its
 * moment id, and a start's source and break kind against that id; an item that fails, an unknown `style` included, is refused in `why[]` as `invalid_item` while the batch's
 * other items are written. So a page that knows a style the server does not yet (deploy skew) loses that card only.
 */
export const OverlayAiringBatch = z.strictObject({
  items: z.array(z.unknown()).min(1).max(OVERLAY_AIRING_BATCH_MAX),
}).meta({
  // T4 review m4: the published example is a real report (a carousel card on and off, 8 s apart), so a client that copies it
  // is answered per item, never `invalid_item` for the shape (an untyped item alone would publish `[null]`).
  examples: [{
    items: [
      { kind: "start", momentId: sceneMomentId("starting", 1), cardId: "3f1a2b04-8c1d-4e5f-9a6b-7c8d9e0f1a2b", style: "banner", source: "scene", breakKind: null, at: "2026-08-01T09:00:00Z" },
      { kind: "end", momentId: sceneMomentId("starting", 1), at: "2026-08-01T09:00:08Z", cutShort: false },
    ],
  }],
});
export type OverlayAiringBatch = z.infer<typeof OverlayAiringBatch>;

/** Why one item was not recorded — the 200's `why[]` words: the writer's own words (`AiringRefusal`,
 *  server/sponsors/airings.ts — tsc holds the two lists equal) and the route's `invalid_item` (the item failed its parse,
 *  names no sponsor moment, or is a start whose source or break kind disagrees with its id). NOT the route-level refusal words (`OverlayAiringRefusalCode`); the two sets are disjoint. The
 *  overlay plan's T4b counts these by this name (T4 review I3). */
export const OverlayAiringItemRefusalCode = z.enum([
  "nul_byte", "clock_skew", "foreign_fixture", "card_not_sponsor", "sponsor_gone", "foreign_sponsor", "another_card",
  "no_start", "end_before_start", "invalid_item",
]);
export type OverlayAiringItemRefusalCode = z.infer<typeof OverlayAiringItemRefusalCode>;

/**
 * The 200: what was written, what was refused and why — the writer's `AiringsRecorded` shape. `why[]` holds one word per
 * refused item: the route's `invalid_item` refusals first, then the writer's, each in item order (plan D9). A re-sent
 * item (a lost 200) is neither written nor refused.
 */
export const OverlayAiringsRecorded = z.strictObject({
  written: z.number().int().nonnegative(),
  refused: z.number().int().nonnegative(),
  why: z.array(OverlayAiringItemRefusalCode),
});
export type OverlayAiringsRecorded = z.infer<typeof OverlayAiringsRecorded>;

/**
 * The refusals, in the capture envelope `{code, message}` (§7.1): 401 `unauthorized` (no Bearer, a `?key=` alone, a key
 * that reads no active code of the fixture), 404 `no_session` (no phone session of that key's code is running, or ended
 * within the clock window; a composed session too), 413 `too_large`, 422 `invalid` (the envelope only), 429
 * `rate_limited` with `Retry-After`, 503 `unavailable`. The page drops a batch on every 4xx but 429, and retries a 429 and
 * a 5xx (§6.1 item 2).
 */
export const OverlayAiringRefusalCode = z.enum(["unauthorized", "no_session", "too_large", "invalid", "rate_limited", "unavailable"]);
export type OverlayAiringRefusalCode = z.infer<typeof OverlayAiringRefusalCode>;
export const OverlayAiringRefusal = z.strictObject({ code: OverlayAiringRefusalCode, message: z.string() });
export type OverlayAiringRefusal = z.infer<typeof OverlayAiringRefusal>;
