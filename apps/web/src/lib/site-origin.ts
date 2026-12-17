// The ONE reader of the site origin: `OAUTH_BASE_URL || NEXT_PUBLIC_BASE_URL`, the variables a deployment sets
// (fly.toml, fly.stg.toml). Spec §4 (docs/superpowers/specs/2026-12-16-domain-and-brand-migration-seaznsports-design.md).
//
//  * NO default in production. A production server that has neither variable (and is not a harness, below) REFUSES to boot
//    (`assertSiteOriginConfigured()`, called once from instrumentation.ts), so a deployment that lost its secret serves nothing
//    instead of serving links to the wrong host.
//  * Everywhere else the one fallback is `LOCAL_ORIGIN`: a developer's machine, a unit test, the `next build` phase, a browser,
//    and the CI / seazn-env servers (ENV_NAME `ci` or `local`, the same pair the relay's fake drivers accept), which run with
//    NODE_ENV=production and set neither variable.
//  * Deliberately NOT header-derived: a dynamic read in the root layout would opt every page out of static rendering (PERF-A).
//    (lib/oauth.ts and lib/base-url.ts keep their own header fallback on purpose, through `configuredSiteOrigin()`.)
//  * Never caches: every call reads the environment, so a test that changes it sees the new value.
//
// No imports, and literal `process.env.NAME` member reads: Next inlines `process.env.NEXT_PUBLIC_BASE_URL` into the client bundle
// only for a literal read, and `scripts/` import this file under `node --experimental-strip-types` (no enums, no constructor
// parameter properties, relative `.ts` imports only).

/** The fallback outside production: where `next dev` and every local server listen. */
export const LOCAL_ORIGIN = "http://localhost:3000";

/** ENV_NAMEs of a developer's machine (`local`, seazn-env) and of CI: production-mode servers that set no origin variable.
 *  Kept equal to FAKE_DRIVER_ENV_NAMES (server/relay/config.ts), which this file cannot import; a test pins the two together. */
export const HARNESS_ENV_NAMES: readonly string[] = ["local", "ci"];

// next/constants PHASE_PRODUCTION_BUILD, as a literal (no import here); a test pins it. `next build` renders pages under
// NODE_ENV=production with no deployment environment, so it must not refuse.
const BUILD_PHASE = "phase-production-build";

export class SiteOriginNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SiteOriginNotConfiguredError";
  }
}

/** The configured origin, trailing slashes stripped, or null when neither variable holds anything (an empty string is unset). */
export function configuredSiteOrigin(): string | null {
  const configured = (process.env.OAUTH_BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || "").replace(/\/+$/, "");
  return configured === "" ? null : configured;
}

/** True where an unset origin is a misconfiguration: a server (not a browser, not `next build`) running in production under a
 *  name that is not the harness. */
function mustBeConfigured(): boolean {
  if (typeof window !== "undefined") return false;
  if (process.env.NODE_ENV !== "production") return false;
  if (process.env.NEXT_PHASE === BUILD_PHASE) return false;
  return !HARNESS_ENV_NAMES.includes((process.env.ENV_NAME ?? "").trim());
}

export function siteOrigin(): string {
  const configured = configuredSiteOrigin();
  if (configured !== null) return configured;
  if (mustBeConfigured()) {
    const seen = (process.env.ENV_NAME ?? "").trim();
    throw new SiteOriginNotConfiguredError(
      `Neither OAUTH_BASE_URL nor NEXT_PUBLIC_BASE_URL is set under NODE_ENV=production (${seen === "" ? "ENV_NAME is unset" : `ENV_NAME=${JSON.stringify(seen)}`}): ` +
        `the site has no origin to build links from. Set OAUTH_BASE_URL (and NEXT_PUBLIC_BASE_URL, at build time) to the deployment's origin, e.g. https://example.com`,
    );
  }
  return LOCAL_ORIGIN;
}

// The next three are for code that ships in the BROWSER bundle, which must not import site-config.ts (server code only: its
// module constants parse the origin the moment the file is imported); these read it only when called.

/** `URL.host` of the configured origin: the hostname plus its port, if any. */
export function siteHost(): string {
  return new URL(siteOrigin()).host;
}

/** The domain the site's mail addresses live on: the hostname WITHOUT one leading `stg.` (staging mails from the apex's). */
export function mailDomainOf(hostname: string): string {
  return hostname.replace(/^stg\./, "");
}

/** `support@` on the configured origin's mail domain: the same address as site-config.ts's SUPPORT_EMAIL. */
export function siteSupportEmail(): string {
  return `support@${mailDomainOf(new URL(siteOrigin()).hostname)}`;
}

/** An origin is a BARE origin: `http(s)://host[:port]`, nothing else. Every builder appends `${siteOrigin()}/path`, so a path, a
 *  query, a fragment, credentials, an upper-case host or scheme, or a scheme with no `//` would pass a boot check and then print
 *  junk in every link. At most ONE trailing slash is tolerated (and stripped); the check is that the parsed URL's own `origin`
 *  equals the text, which is what makes the rejected shapes fall out without a list. A bare host has no scheme and `ftp://x`
 *  is not a site. Kept apart from `siteOrigin()`, which stays cheap and never parses. */
export function parseSiteOrigin(origin: string): URL {
  const bare = origin.replace(/\/$/, "");
  let url: URL;
  try {
    url = new URL(bare);
  } catch {
    throw new SiteOriginNotConfiguredError(
      `The site origin ${JSON.stringify(origin)} is not an absolute URL: set OAUTH_BASE_URL (and NEXT_PUBLIC_BASE_URL) to e.g. https://example.com`,
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SiteOriginNotConfiguredError(
      `The site origin ${JSON.stringify(origin)} must start with http:// or https://: set OAUTH_BASE_URL (and NEXT_PUBLIC_BASE_URL) to e.g. https://example.com`,
    );
  }
  if (url.origin !== bare) {
    throw new SiteOriginNotConfiguredError(
      `The site origin ${JSON.stringify(origin)} must be a bare lower-case origin (${JSON.stringify(url.origin)}): no path, query, fragment, credentials or upper case. Set OAUTH_BASE_URL (and NEXT_PUBLIC_BASE_URL) to e.g. https://example.com`,
    );
  }
  return url;
}

/** The boot assertion (instrumentation.ts `register()`): the origin exists, or this server may not start, and it is a URL. */
export function assertSiteOriginConfigured(): void {
  parseSiteOrigin(siteOrigin());
}
