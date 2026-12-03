// Seazn-hosted video (2026-12-02, owner: Cloudflare's own Stream Player is the match page's primary player; ours stays behind
// `?player=hls`): the live, and the interim Cloudflare recording that plays until Bunny's copy is ready, are an iframe. The island's
// `cfPlayer` prop is the page's default; `?player=cf` / `?player=hls` override it for one visit. Pure: strings in, strings out.
//
// The iframe address is built from the signed manifest address the route already hands over: Cloudflare takes a signed token where the
// video id goes (`https://<host>/<token>/iframe`), and the host and token are exactly the manifest's (seazn-signed-address.ts), so no
// uid is needed and none is exposed (cf-playback.ts hides it on purpose). A token lives an hour (relay/config.ts
// SEAZN_LIVE_TOKEN_TTL_SECONDS) and the island hands over a fresh address 5 minutes before it lapses. The LIVE iframe follows it (one
// reload at the live edge an hour in, which a lapsed token would turn into a dead picture); a RECORDING's iframe holds its first address
// (a reload would restart it at 0:00, and its copy is replaced by Bunny's within minutes).
import { parseSignedAddress } from "./seazn-signed-address";

/** Which player the page uses (a `location.search` string, with or without the leading `?`): `?player=cf` forces Cloudflare's,
 *  `?player=hls` forces ours, anything else takes `preferred` (the page's own default, a prop of the island). */
export function wantsCfPlayer(search: string, preferred = false): boolean {
  const v = new URLSearchParams(search).get("player");
  return v === "cf" ? true : v === "hls" ? false : preferred;
}

/** The Cloudflare Stream Player address for a signed manifest address, or null when the address is not `https://<host>/<token>/...`. */
export function cfIframeSrc(manifestSrc: string, accent?: string): string | null {
  const signed = parseSignedAddress(manifestSrc);
  if (signed === null) return null;
  // The org's brand colour for the player's controls (`primaryColor`, Cloudflare's own setting); only a plain hex is passed on.
  const colour = accent !== undefined && /^#[0-9a-f]{3,8}$/i.test(accent) ? `?primaryColor=${encodeURIComponent(accent)}` : "";
  return `${signed.origin}/${signed.token}/iframe${colour}`;
}
