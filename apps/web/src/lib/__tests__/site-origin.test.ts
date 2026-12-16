// The one reader of the site origin. Spec §4 (docs/superpowers/specs/2026-12-16-domain-and-brand-migration-seaznsports-design.md):
// OAUTH_BASE_URL || NEXT_PUBLIC_BASE_URL; no default in production; `http://localhost:3000` elsewhere; one assertion at boot.
// Every expected value below is typed from that spec (or from next/constants), never read back from site-origin.ts.
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FAKE_DRIVER_ENV_NAMES } from "@/server/relay/config";
import {
  HARNESS_ENV_NAMES,
  LOCAL_ORIGIN,
  SiteOriginNotConfiguredError,
  assertSiteOriginConfigured,
  configuredSiteOrigin,
  parseSiteOrigin,
  siteOrigin,
} from "@/lib/site-origin";
import { ALT_ORIGIN, stgOrigin } from "./_site-fixtures";

/** Neither origin variable, not the build phase, no deployment name: each test sets what it needs on top of this. */
function bareEnv(nodeEnv: string): void {
  vi.stubEnv("NODE_ENV", nodeEnv);
  vi.stubEnv("OAUTH_BASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_BASE_URL", "");
  vi.stubEnv("NEXT_PHASE", undefined);
  vi.stubEnv("ENV_NAME", undefined);
}

/** The error siteOrigin() throws, or a failing assertion when it does not throw. */
function refusal(): SiteOriginNotConfiguredError {
  try {
    siteOrigin();
  } catch (e) {
    expect(e).toBeInstanceOf(SiteOriginNotConfiguredError);
    return e as SiteOriginNotConfiguredError;
  }
  throw new Error("siteOrigin() did not throw");
}

describe("siteOrigin", () => {
  beforeEach(() => bareEnv("test"));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("OAUTH_BASE_URL wins and a trailing slash is stripped", () => {
    vi.stubEnv("OAUTH_BASE_URL", `${ALT_ORIGIN}/`);
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", stgOrigin(ALT_ORIGIN));
    expect(siteOrigin()).toBe("https://alt.example.test");
  });

  it("falls back to NEXT_PUBLIC_BASE_URL", () => {
    vi.stubEnv("OAUTH_BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", stgOrigin(ALT_ORIGIN));
    expect(siteOrigin()).toBe("https://stg.alt.example.test");
  });

  it("outside production, with both names empty, answers LOCAL_ORIGIN", () => {
    let checked = 0;
    for (const nodeEnv of ["development", "test"]) {
      bareEnv(nodeEnv);
      expect(siteOrigin(), nodeEnv).toBe("http://localhost:3000"); // typed from spec §4, not read from LOCAL_ORIGIN
      checked++;
    }
    expect(checked).toBe(2);
    expect(LOCAL_ORIGIN).toBe("http://localhost:3000");
  });

  it("an empty string is unset (second call after env change returns the new value: nothing is cached)", () => {
    vi.stubEnv("OAUTH_BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", ALT_ORIGIN);
    expect(siteOrigin()).toBe("https://alt.example.test");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", stgOrigin(ALT_ORIGIN));
    expect(siteOrigin()).toBe("https://stg.alt.example.test");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "");
    expect(siteOrigin()).toBe("http://localhost:3000");
  });

  it("production, both empty: ENV_NAME stg, prod, 'staging', and unset each throw SiteOriginNotConfiguredError naming OAUTH_BASE_URL, NEXT_PUBLIC_BASE_URL and the ENV_NAME seen", () => {
    const rows: { envName: string | undefined; seen: string }[] = [
      { envName: "stg", seen: 'ENV_NAME="stg"' },
      { envName: "prod", seen: 'ENV_NAME="prod"' },
      { envName: "staging", seen: 'ENV_NAME="staging"' },
      { envName: undefined, seen: "ENV_NAME is unset" },
    ];
    let checked = 0;
    for (const row of rows) {
      bareEnv("production");
      vi.stubEnv("ENV_NAME", row.envName);
      const error = refusal();
      expect(error.message, JSON.stringify(row)).toContain("OAUTH_BASE_URL");
      expect(error.message, JSON.stringify(row)).toContain("NEXT_PUBLIC_BASE_URL");
      expect(error.message, JSON.stringify(row)).toContain(row.seen);
      // the boot call refuses the same way: it is the one the server runs
      expect(() => assertSiteOriginConfigured(), JSON.stringify(row)).toThrow(SiteOriginNotConfiguredError);
      checked++;
    }
    expect(checked).toBe(4);
    // positive pair: the same named deployments are fine once either variable is set
    let configured = 0;
    for (const name of ["stg", "prod"]) {
      for (const variable of ["OAUTH_BASE_URL", "NEXT_PUBLIC_BASE_URL"]) {
        bareEnv("production");
        vi.stubEnv("ENV_NAME", name);
        vi.stubEnv(variable, ALT_ORIGIN);
        expect(siteOrigin(), `${name} ${variable}`).toBe("https://alt.example.test");
        configured++;
      }
    }
    expect(configured).toBe(4);
  });

  it("production, both empty: ENV_NAME ci and local answer LOCAL_ORIGIN", () => {
    expect(HARNESS_ENV_NAMES.length).toBeGreaterThan(0);
    let checked = 0;
    for (const name of HARNESS_ENV_NAMES) {
      bareEnv("production");
      vi.stubEnv("ENV_NAME", name);
      expect(siteOrigin(), name).toBe("http://localhost:3000");
      expect(() => assertSiteOriginConfigured(), name).not.toThrow();
      checked++;
    }
    expect(checked).toBe(HARNESS_ENV_NAMES.length);
  });

  it("production build phase does not throw", () => {
    bareEnv("production");
    vi.stubEnv("ENV_NAME", "stg");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    expect(siteOrigin()).toBe("http://localhost:3000");
    // positive pair: any other phase is the running server, which refuses
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    expect(() => siteOrigin()).toThrow(SiteOriginNotConfiguredError);
  });

  it("a browser (`vi.stubGlobal('window', {})`) does not throw", () => {
    bareEnv("production");
    vi.stubEnv("ENV_NAME", "stg");
    expect(() => siteOrigin()).toThrow(SiteOriginNotConfiguredError); // positive pair: the server side of the same env refuses
    vi.stubGlobal("window", {});
    expect(siteOrigin()).toBe("http://localhost:3000");
  });

  it("HARNESS_ENV_NAMES equals FAKE_DRIVER_ENV_NAMES", () => {
    expect([...HARNESS_ENV_NAMES]).toEqual([...FAKE_DRIVER_ENV_NAMES]);
    expect([...HARNESS_ENV_NAMES].sort()).toEqual(["ci", "local"]); // typed from plan ruling R1, so an edit to both lists is seen
  });

  it("the build-phase literal equals next/constants PHASE_PRODUCTION_BUILD", () => {
    bareEnv("production");
    vi.stubEnv("ENV_NAME", "stg");
    vi.stubEnv("NEXT_PHASE", PHASE_PRODUCTION_BUILD);
    expect(siteOrigin()).toBe("http://localhost:3000");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    expect(() => siteOrigin()).toThrow(SiteOriginNotConfiguredError);
  });

  // legacy-domain-ok: a no-scheme malformed-origin row, the literal is the point of the test
  it("parseSiteOrigin rejects `seazn.club` (no scheme), `ftp://x`, `` (empty), and accepts `https://a.b/` and `http://localhost:3000`", () => {
    let checked = 0;
    // legacy-domain-ok: a no-scheme malformed-origin row, the literal is the point of the test
    for (const malformed of ["seazn.club", "ftp://x", ""]) {
      expect(() => parseSiteOrigin(malformed), JSON.stringify(malformed)).toThrow(SiteOriginNotConfiguredError);
      checked++;
    }
    expect(checked).toBe(3);
    expect(parseSiteOrigin("https://a.b/").host).toBe("a.b");
    expect(parseSiteOrigin("https://a.b/").protocol).toBe("https:");
    expect(parseSiteOrigin("http://localhost:3000").host).toBe("localhost:3000");
  });

  // Every builder appends `${siteOrigin()}/path`, so only a bare lower-case origin may pass the boot check (plan Review Focus 1).
  it("parseSiteOrigin accepts only a bare lower-case http(s) origin: path, query, fragment, userinfo, upper case, `https:a.b` and a double slash are rejected; one trailing slash is accepted and stripped", () => {
    const rejected = [
      "https://a.b/x", // a path
      "https://a.b/x?y=1", // a path and a query
      "https://a.b?y=1", // a query
      "https://a.b#f", // a fragment
      "HTTPS://a.b", // upper-case scheme
      "https://A.B", // upper-case host
      "https://u:p@a.b", // credentials
      "https:a.b", // scheme without the slashes
      "https://a.b//", // more than one trailing slash
    ];
    let checkedRejected = 0;
    for (const value of rejected) {
      expect(() => parseSiteOrigin(value), JSON.stringify(value)).toThrow(SiteOriginNotConfiguredError);
      checkedRejected++;
    }
    expect(checkedRejected).toBe(9);

    const accepted: { value: string; origin: string }[] = [
      { value: "https://a.b", origin: "https://a.b" },
      { value: "https://a.b/", origin: "https://a.b" }, // one trailing slash, stripped
      { value: "http://localhost:3000/", origin: "http://localhost:3000" },
      { value: "https://stg.alt.example.test", origin: "https://stg.alt.example.test" },
    ];
    let checkedAccepted = 0;
    for (const { value, origin } of accepted) {
      expect(parseSiteOrigin(value).origin, JSON.stringify(value)).toBe(origin);
      checkedAccepted++;
    }
    expect(checkedAccepted).toBe(4);
  });

  it("a configured but malformed origin: siteOrigin() returns it, assertSiteOriginConfigured() refuses it naming the value", () => {
    const rows = [
      { variable: "OAUTH_BASE_URL", value: "alt.example.test", envName: "prod" }, // no scheme
      { variable: "NEXT_PUBLIC_BASE_URL", value: "alt.example.test", envName: "stg" },
      { variable: "OAUTH_BASE_URL", value: "https://alt.example.test/x", envName: "prod" }, // a path
      { variable: "OAUTH_BASE_URL", value: "HTTPS://ALT.EXAMPLE.TEST", envName: "prod" }, // upper case
    ];
    let checked = 0;
    for (const row of rows) {
      bareEnv("production");
      vi.stubEnv("ENV_NAME", row.envName);
      vi.stubEnv(row.variable, row.value);
      expect(siteOrigin(), JSON.stringify(row)).toBe(row.value); // siteOrigin() stays cheap: it does not parse
      let refused: unknown = null;
      try {
        assertSiteOriginConfigured();
      } catch (e) {
        refused = e;
      }
      expect(refused, JSON.stringify(row)).toBeInstanceOf(SiteOriginNotConfiguredError);
      expect((refused as Error).message, JSON.stringify(row)).toContain(JSON.stringify(row.value));
      checked++;
    }
    expect(checked).toBe(4);
    // positive pair: the same two variables with a bare origin boot
    for (const variable of ["OAUTH_BASE_URL", "NEXT_PUBLIC_BASE_URL"]) {
      bareEnv("production");
      vi.stubEnv("ENV_NAME", "prod");
      vi.stubEnv(variable, ALT_ORIGIN);
      expect(() => assertSiteOriginConfigured(), variable).not.toThrow();
    }
  });

  it("configuredSiteOrigin is null when both are empty", () => {
    expect(configuredSiteOrigin()).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", `${ALT_ORIGIN}//`);
    expect(configuredSiteOrigin()).toBe("https://alt.example.test");
    vi.stubEnv("OAUTH_BASE_URL", stgOrigin(ALT_ORIGIN));
    expect(configuredSiteOrigin()).toBe("https://stg.alt.example.test");
  });
});
