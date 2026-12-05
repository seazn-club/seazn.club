import "server-only";
// server/stream-club-score.ts — what the Streaming page's "Score on stream" section draws its style previews from (Seazn-hosted video,
// Phase 4, Task 38). The section is the club's default, so it has no match to preview: it draws the club's OWN sports (the sports of
// its divisions that the overlay can render), each as the overlay draws a match of that sport in play — the staff gallery's snapshot,
// folded through the real engine and projected through the real overlay model (server/overlay/gallery-snapshots.ts), never a picture
// and never a hand-typed payload. A club with no division yet (or none the overlay renders) gets ONE generic preview.
//
// A preview must never take the page down: if the sample walk of a sport fails, that sport falls back to the plain scheduled card
// (the panel's own seed) and the failure is reported; the destinations above it still work.
//
// Per-sport overlay T7 (R26, WBR I2): each sport carries all FOUR states the Overlay preview card's six chips draw on (`warming` for
// Starting soon, `live` for Live, Break and Reconnecting, `ended` for Result, `abandoned` for Stream ended — the one `final` picture a
// phone or a browser source reaches on a match that is not decided), and the club page's SAMPLE sponsors live here.
import { sql } from "@/lib/db";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import type { PreviewStateKind } from "@/components/overlay/gallery-matrix";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlaySideInput } from "@/lib/overlay-model";
import type { SponsorCard } from "@/lib/sponsor-plan";
import { captureError } from "@/lib/sentry";
import { galleryPreviewStates } from "@/server/overlay/gallery-snapshots";

/** The sport a club with no (renderable) division is previewed as: the overlay's own generic sample. */
export const CLUB_PREVIEW_FALLBACK_SPORT = "generic";

/** The two sides every preview shows — the gallery's ids (its snapshots are written against `home` / `away`), names short enough to read
 *  at a thumbnail's width. */
export const CLUB_PREVIEW_SIDES: [OverlaySideInput, OverlaySideInput] = [
  { id: "home", name: "Ashgrove Rovers" },
  { id: "away", name: "Northbridge Athletic" },
];

/** The SAMPLE sponsors the club page's Overlay preview card draws (per-sport overlay T7, R26 (d), I5-6): one per tier, made
 *  up, beside `CLUB_PREVIEW_SIDES`. The club page reads no sponsor row at all. NO `shortCode`, on purpose: a made-up code
 *  could resolve to a real sponsor's `/s/<code>` link. No logo, so the card draws its monogram. */
export const CLUB_PREVIEW_SPONSORS: readonly SponsorCard[] = [
  { id: "club-preview-northstar", sponsorId: "club-preview-northstar", name: "Northstar", logoUrl: null, tier: "title", onStream: true },
  { id: "club-preview-kestrel", sponsorId: "club-preview-kestrel", name: "Kestrel Tyres", logoUrl: null, tier: "gold", onStream: true },
  { id: "club-preview-bluemill", sponsorId: "club-preview-bluemill", name: "Bluemill", logoUrl: null, tier: "silver", onStream: true },
  { id: "club-preview-orchard", sponsorId: "club-preview-orchard", name: "Orchard Cafe", logoUrl: null, tier: "partner", onStream: true },
];

/** One sport's states, as the overlay draws them before, during and after a match and for an abandoned one (`galleryPreviewStates`). */
export type ClubPreviewStates = Record<PreviewStateKind, OverlayLiveData>;

export interface ClubScorePreview {
  /** The sports the previews can switch between, by name. One entry (a club with a single sport, or the generic fallback) draws no switch. */
  sports: { key: string; name: string }[];
  /** True when `sports` is the generic fallback, not the club's own. */
  fallback: boolean;
  /** Each sport's five states (`warming`, `live`, `ended`, `abandoned`, `break`), keyed by sport — what every chip of the card draws on. */
  snapshots: Record<string, ClubPreviewStates>;
  sides: [OverlaySideInput, OverlaySideInput];
}

/** The plain scheduled card — the panel's own seed (fixture-stream-panel/panel.tsx), what a preview shows with nothing played. */
const SCHEDULED: OverlayLiveData = { status: "scheduled", summary: null, outcome: null, lastSeq: null, venueTz: "UTC" };
/** A sport whose sample walk failed: the plain scheduled card in every state (reported; the page still renders). */
const SCHEDULED_STATES: ClubPreviewStates = { warming: SCHEDULED, live: SCHEDULED, ended: SCHEDULED, abandoned: SCHEDULED, break: SCHEDULED };

/** WBR m4: a sport's states are folded through the real engine (69-148 ms for cricket) from module constants — the gallery's samples
 *  and the fixed sides — so they are built ONCE per sport per minute and shared by every render in the process, not once per editor's
 *  fixture page. The minute is the bucket because the walk anchors its events at the call's own instant (`now`): a states object is
 *  never older than the bucket, and the same `now` always reads the same entry. Only a successful walk is remembered. */
const PREVIEW_STATES_BUCKET_MS = 60_000;
const memo = new Map<string, { bucket: number; states: ClubPreviewStates }>();

/** Forget every remembered walk. For a test that injects a failure into the walk and needs it to run again; production never calls it. */
export function forgetPreviewStatesMemo(): void {
  memo.clear();
}

/** One sport's states for the Overlay preview card, by the gallery's own snapshots (real engine folds, never a typed
 *  payload) — warming, live, ended, abandoned and break (`galleryPreviewStates`). A sport the overlay cannot render, or a walk that
 *  fails, draws the plain scheduled card in every state and is reported — a preview must never take a page down (the panel's and
 *  the club page's alike). The returned object is shared: callers read it, never change it. */
export function previewStatesOf(sportKey: string, orgId: string, now: number = Date.now()): ClubPreviewStates {
  const bucket = Math.floor(now / PREVIEW_STATES_BUCKET_MS);
  const hit = memo.get(sportKey);
  if (hit !== undefined && hit.bucket === bucket) return hit.states;
  try {
    const states = galleryPreviewStates(now, [sportKey])[sportKey]!;
    memo.set(sportKey, { bucket, states });
    return states;
  } catch (err) {
    captureError(err, { orgId, route: "streaming.club_score_preview", extra: { sport: sportKey } });
    return SCHEDULED_STATES;
  }
}

/** The org's overlay-renderable sports, by name (the `sports` catalogue's own), in name order. */
export async function clubOverlaySports(orgId: string): Promise<{ key: string; name: string }[]> {
  const rows = await sql<{ key: string; name: string }[]>`
    select distinct s.key, s.name from divisions d join sports s on s.key = d.sport_key where d.org_id = ${orgId} order by s.name, s.key`;
  return rows.filter((r) => OVERLAY_SPORT_KEYS.includes(r.key));
}

export async function clubScorePreview(orgId: string, now: number = Date.now()): Promise<ClubScorePreview> {
  const own = await clubOverlaySports(orgId);
  let sports = own;
  let fallback = false;
  if (own.length === 0) {
    const [g] = await sql<{ name: string }[]>`select name from sports where key = ${CLUB_PREVIEW_FALLBACK_SPORT}`;
    sports = [{ key: CLUB_PREVIEW_FALLBACK_SPORT, name: g?.name ?? CLUB_PREVIEW_FALLBACK_SPORT }];
    fallback = true;
  }
  const snapshots: Record<string, ClubPreviewStates> = {};
  for (const { key } of sports) snapshots[key] = previewStatesOf(key, orgId, now);
  return { sports, fallback, snapshots, sides: CLUB_PREVIEW_SIDES };
}
