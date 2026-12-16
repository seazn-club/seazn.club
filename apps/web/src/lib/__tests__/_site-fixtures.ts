// Shared fixtures for every test that needs an origin of its own. ALT parts only: the pinned (fly.toml) parts arrive with the
// vitest.config.ts origin pin. A test that proves "this builder reads the origin, not a literal" runs it under ALT_ORIGIN and asserts
// the ALT host appears and the pinned one does not.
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
