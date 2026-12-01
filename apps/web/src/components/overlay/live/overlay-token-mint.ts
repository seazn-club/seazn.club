// The overlay's ONE realtime token mint (per-sport overlay T2, I-4). The real transport's channel connector takes it as
// its `mint` (first mint, the keeper's re-mint before expiry, and the replacement of a server-closed channel all call it
// with the same target), and the e2e bridge client calls it too, so CI drives this function and not a copy.
//
// It asks for the overlay purpose with every credential the page holds: the phone's key or the OBS URL's signed
// `?key=` (both ride `key`; the route tells them apart), and the compositor's relay page access (`sid` + `st`). A host
// is never handed a credential it was not given. A keyless, relay-less page still asks: the route grants it on an org
// with `realtime` and refuses it otherwise (C4), and a refusal leaves the page on its one read.
import {
  fetchPublicRealtimeToken,
  OVERLAY_REALTIME_PURPOSE,
  type PublicRealtimeToken,
} from "@/components/public-site/live-score-data";
import type { OverlayLiveTarget } from "./overlay-live-transport";

export function mintOverlayToken(target: OverlayLiveTarget): Promise<PublicRealtimeToken> {
  return fetchPublicRealtimeToken(target.fixtureId, OVERLAY_REALTIME_PURPOSE, target.overlayKey, target.relay);
}
