// The old domain's redirect (domain migration, spec 2026-12-16 §5 and §8). Plain ESM so next.config.js can import it, like
// ./public-hub-root.mjs. Next runs redirects() before the filesystem and before proxy.ts, matches `has: host` on the Host
// header (never X-Forwarded-Host), and bakes the rules into the routes manifest at BUILD time. It never matches `/_next/…`
// (Next excludes it from every redirect), so the old host keeps serving build assets.
import { LEGACY_PUBLIC_HUB_ROOT, PUBLIC_HUB_ROOT } from "./public-hub-root.mjs";

/** The domain the product moved from, and the one it moved to. */
export const LEGACY_APEX = "seazn.club";
export const NEW_APEX = "seaznsports.com";

/** 302 for the first week after the prod flip, then 301: a browser caches a 301, so a rollback in week one would strand it. */
export const LEGACY_REDIRECT_STATUS = 302;

// What the old host keeps answering itself (spec §8, ruling g): an old Android build calls /api and verifies its app link
// there. `(?:/|$)` so that only these paths are kept: `/api-keys` still redirects.
const EXEMPT = "api(?:/|$)|\\.well-known/assetlinks\\.json(?:/|$)";

const escapedApex = LEGACY_APEX.replaceAll(".", "\\.");

// Old host -> new origin. The destinations are constants, never read from the request. First match wins, so `stg.` comes
// before the apex's rule, which also takes `www.`, `games.` and any other subdomain.
const HOSTS = [
  { old: `(?:[a-z0-9-]+\\.)*stg\\.${escapedApex}`, origin: `https://stg.${NEW_APEX}` },
  { old: `(?:[a-z0-9-]+\\.)*${escapedApex}`, origin: `https://${NEW_APEX}` },
];

/** @param {string | undefined} origin */
function isNewDomain(origin) {
  const hostname = URL.parse(origin ?? "")?.hostname ?? "";
  return hostname === NEW_APEX || hostname.endsWith(`.${NEW_APEX}`);
}

/**
 * The redirect rules for a build whose origin is `buildOrigin` (NEXT_PUBLIC_BASE_URL): none unless that origin is on the
 * new domain, so a build for today's origin, a local build and CI have no rule at all.
 *
 * @param {string | undefined} buildOrigin
 */
export function legacyHostRedirects(buildOrigin) {
  if (!isNewDomain(buildOrigin)) return [];
  return HOSTS.flatMap(({ old, origin }) => {
    const rule = { has: [{ type: /** @type {const} */ ("host"), value: old }], statusCode: LEGACY_REDIRECT_STATUS };
    return [
      // One hop: without this, `/shared/x` takes the rule below and then the new host's own `/shared` 308.
      { ...rule, source: `${LEGACY_PUBLIC_HUB_ROOT}/:path*`, destination: `${origin}${PUBLIC_HUB_ROOT}/:path*` },
      { ...rule, source: `/:path((?!${EXEMPT}).*)`, destination: `${origin}/:path` },
    ];
  });
}
