// Seazn-hosted video (2026-12-02, owner: compare players on stg): `?player=cf` on the match page swaps the LIVE player for Cloudflare's
// own Stream Player (an iframe), beside the default hls.js player, so one phone round can compare error rate, delay and recovery after
// Stop on the same live. Without the param nothing here runs and the page is as before. Pure: strings in, strings out.
//
// The iframe address is built from the signed manifest address the route already hands over: Cloudflare takes a signed token where the
// video id goes (`https://<host>/<token>/iframe`), and the host and token are exactly the manifest's (seazn-signed-address.ts), so no
// uid is needed and none is exposed (cf-playback.ts hides it on purpose). A token refresh is NOT followed: the trial holds the first
// address, so the picture never reloads under the viewer (a trial round is far shorter than a token's life).
import { parseSignedAddress } from "./seazn-signed-address";

/** True for exactly `?player=cf` (a `location.search` string, with or without the leading `?`). */
export function wantsCfPlayer(search: string): boolean {
  return new URLSearchParams(search).get("player") === "cf";
}

/** The Cloudflare Stream Player address for a signed manifest address, or null when the address is not `https://<host>/<token>/...`. */
export function cfIframeSrc(manifestSrc: string): string | null {
  const signed = parseSignedAddress(manifestSrc);
  if (signed === null) return null;
  return `${signed.origin}/${signed.token}/iframe`;
}
