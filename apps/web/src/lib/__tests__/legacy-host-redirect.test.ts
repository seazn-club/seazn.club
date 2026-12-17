// The old-domain redirect (domain migration, spec 2026-12-16 §5 and §8): a build whose origin is on seaznsports.com sends
// every seazn.club page to the same path and query on the matching new host with a 302; `/api/**` and
// `/.well-known/assetlinks.json` stay served on the old host; any other build has no such rule.
//
// Rules are resolved the way Next's server resolves them (buildCustomRoute, matchHas on the Host header,
// prepareDestination, getRedirectStatus). Expected destinations are TYPED from the spec's subdomain map, never built from
// the code under test.
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import { matchHas, prepareDestination } from "next/dist/shared/lib/router/utils/prepare-destination";
import { getRedirectStatus } from "next/dist/lib/redirect-status";
import { nextConfig } from "../../../next.config.js";

type RedirectRule = Parameters<typeof getRedirectStatus>[0] & {
  source: string;
  destination: string;
  has?: Parameters<typeof matchHas>[2];
};

async function rulesFor(buildOrigin: string): Promise<RedirectRule[]> {
  vi.stubEnv("NEXT_PUBLIC_BASE_URL", buildOrigin);
  return (await (nextConfig as unknown as { redirects: () => Promise<RedirectRule[]> }).redirects()) as RedirectRule[];
}

/** Where a request for `path` on `host` is sent, and with what status; null when no rule matches. */
function redirectOf(rules: RedirectRule[], host: string, path: string, headers: Record<string, string> = {}) {
  const parsed = new URL(path, "http://unused.invalid");
  const query: Record<string, string | string[]> = {};
  for (const key of new Set(parsed.searchParams.keys())) {
    const all = parsed.searchParams.getAll(key);
    query[key] = all.length > 1 ? all : all[0]!;
  }
  for (const rule of rules) {
    let params = buildCustomRoute("redirect", rule).match(parsed.pathname);
    if (params === false) continue;
    if (rule.has) {
      const req = { headers: { host, ...headers } } as unknown as Parameters<typeof matchHas>[0];
      const hasParams = matchHas(req, query, rule.has);
      if (hasParams === false) continue;
      params = { ...params, ...hasParams };
    }
    const { parsedDestination } = prepareDestination({
      appendParamsToQuery: false,
      destination: rule.destination,
      params,
      query,
    } as Parameters<typeof prepareDestination>[0]);
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(parsedDestination.query)) {
      for (const one of Array.isArray(value) ? value : [value]) search.append(key, String(one));
    }
    const qs = search.toString();
    const origin = parsedDestination.hostname ? `${parsedDestination.protocol}//${parsedDestination.hostname}` : "";
    return { status: getRedirectStatus(rule), location: `${origin}${parsedDestination.pathname}${qs ? `?${qs}` : ""}` };
  }
  return null;
}

const NEW_ORIGIN = "https://seaznsports.com";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("old-domain redirect", () => {
  it("is built only for a new-domain origin: today's origins have no host rule, the new ones do", async () => {
    let checked = 0;
    for (const today of ["https://seazn.club", "https://stg.seazn.club", "http://localhost:3000", ""]) {
      const rules = await rulesFor(today);
      expect(rules.filter((rule) => rule.has), today).toEqual([]);
      expect(redirectOf(rules, "seazn.club", "/en/pricing"), today).toBeNull();
      checked += 1;
    }
    for (const next of [NEW_ORIGIN, "https://stg.seaznsports.com"]) {
      const rules = await rulesFor(next);
      expect(rules.some((rule) => rule.has), next).toBe(true);
      checked += 1;
    }
    expect(checked, "anti-vacuity: origins").toBe(6);
  });

  it("302s every old host to the same path and query on the matching new host, /shared in one hop", async () => {
    const rows: [host: string, path: string, location: string][] = [
      ["seazn.club", "/", "https://seaznsports.com/"],
      ["seazn.club", "/en/pricing?ref=abc123", "https://seaznsports.com/en/pricing?ref=abc123"],
      ["www.seazn.club", "/s/K7QX", "https://seaznsports.com/s/K7QX"],
      ["stg.seazn.club", "/live/o/c/d?tab=standings", "https://stg.seaznsports.com/live/o/c/d?tab=standings"],
      ["seazn.club", "/shared/o/c/d?x=1&x=2", "https://seaznsports.com/live/o/c/d?x=1&x=2"],
      ["stg.seazn.club", "/shared/o", "https://stg.seaznsports.com/live/o"],
      ["seazn.club", "/app/score?c=1", "https://seaznsports.com/app/score?c=1"],
      ["seazn.club", "/.well-known/security.txt", "https://seaznsports.com/.well-known/security.txt"],
      ["seazn.club", "/api-keys", "https://seaznsports.com/api-keys"],
    ];
    const rules = await rulesFor(NEW_ORIGIN);
    let checked = 0;
    for (const [host, path, location] of rows) {
      expect(redirectOf(rules, host, path), `${host}${path}`).toEqual({ status: 302, location });
      checked += 1;
    }
    expect(checked, "anti-vacuity: redirected rows").toBe(rows.length);
  });

  it("leaves /api and assetlinks on the old host, and never redirects a new host, even with a forged X-Forwarded-Host", async () => {
    const rules = await rulesFor(NEW_ORIGIN);
    // The positive pair: these rules do redirect the old host.
    expect(redirectOf(rules, "seazn.club", "/en/pricing")).not.toBeNull();
    let checked = 0;
    for (const path of ["/api/v1/x", "/api/auth/change-email/confirm?token=t", "/.well-known/assetlinks.json"]) {
      expect(redirectOf(rules, "seazn.club", path), path).toBeNull();
      checked += 1;
    }
    for (const host of ["seaznsports.com", "stg.seaznsports.com"]) {
      expect(redirectOf(rules, host, "/en/pricing", { "x-forwarded-host": "seazn.club" }), host).toBeNull();
      checked += 1;
    }
    expect(checked, "anti-vacuity: untouched rows").toBe(5);
  });
});
