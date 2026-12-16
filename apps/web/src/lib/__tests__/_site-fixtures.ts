// Shared fixtures for every test that needs an origin of its own. Two parts:
//  * ALT: an origin no environment of ours uses. A test that proves "this builder reads the origin, not a literal" runs it under
//    ALT_ORIGIN and asserts the ALT host appears and the pinned one does not.
//  * PINNED: the origin the unit suite runs under, which vitest.config.ts pins to the one fly.toml declares (`test.env`). A test that
//    expects "the deployment's origin" from an env-less builder expects PINNED_ORIGIN, never a retyped literal.
import { vi } from "vitest";

/** An origin no environment of ours uses, so a builder still holding a literal cannot pass by coincidence. */
export const ALT_ORIGIN = "https://alt.example.test";
/** Typed, never derived from ALT_ORIGIN: the expected value must not come from the code a test is proving. */
export const ALT_HOST = "alt.example.test";
/** The host without a port: the same text, because ALT_ORIGIN carries none. */
export const ALT_HOSTNAME = "alt.example.test";

/** Point BOTH origin variables at one value. Callers `vi.unstubAllEnvs()` in `afterEach`. */
export function stubOrigin(origin: string): void {
  vi.stubEnv("OAUTH_BASE_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_BASE_URL", origin);
}

/** The staging origin of an origin: `https://stg.` + its host. */
export function stgOrigin(origin: string): string {
  return `https://stg.${new URL(origin).host}`;
}

/** The `www.` origin of an origin: `https://www.` + its host. */
export function wwwOrigin(origin: string): string {
  return `https://www.${new URL(origin).host}`;
}

/** Escape a string for use inside a RegExp (a host's dots are not wildcards). */
export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The origin the unit suite runs under: vitest.config.ts pins NEXT_PUBLIC_BASE_URL to fly.toml's origin. Read when this module is
 *  imported (before any test stubs the variable). A missing pin is a harness fault, named, not an empty string a test would pass on. */
function pinnedOrigin(): string {
  const origin = process.env.NEXT_PUBLIC_BASE_URL;
  if (!origin) {
    throw new Error("The unit suite's origin pin is missing: vitest.config.ts must set test.env.NEXT_PUBLIC_BASE_URL from fly.toml");
  }
  return origin;
}
export const PINNED_ORIGIN = pinnedOrigin();
/** The pinned origin's host (with a port, if it has one) and hostname (never a port): typed from spec §4, not from site-config.ts. */
export const PINNED_HOST = new URL(PINNED_ORIGIN).host;
export const PINNED_HOSTNAME = new URL(PINNED_ORIGIN).hostname;
/** The mail domain: the hostname with ONE leading `stg.` removed (staging mails from the apex's addresses). */
export const PINNED_EMAIL_DOMAIN = PINNED_HOSTNAME.replace(/^stg\./, "");
/** The staging and `www.` origins of the pinned host, and the Seazn Games host (`games.` + hostname). */
export const STG_ORIGIN = stgOrigin(PINNED_ORIGIN);
export const WWW_ORIGIN = wwwOrigin(PINNED_ORIGIN);
export const GAMES_HOST = `games.${PINNED_HOSTNAME}`;
