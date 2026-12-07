// Hall TV court screens, Task 7: a screen's page (`/tv/<code>`) carries a credential in its path, so what it is served with is part of
// keeping that credential in one place. Resolved the way `permissions-policy-headers.test.ts` does (Next's own route builder, in config
// order, a later rule's key replacing an earlier one), so this reads what the browser would be sent and not what the config file says:
//  - `Cache-Control: no-store`: a shared cache (a hall's proxy, Cloudflare) must never hold a copy of a board page that was drawn for
//    one code, nor of the scoring path inside it;
//  - `Referrer-Policy: no-referrer`: the page's own address is the credential, and the page makes requests (the view poll, the realtime
//    channel, the scoring app a QR opens) that must not be told where they came from;
//  - `X-Robots-Tag: noindex, nofollow`: not a page to find.
// The same catch-all security headers still apply (nothing is dropped by the screen's own rule).
import { describe, expect, it } from "vitest";
import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import { nextConfig } from "../../next.config.js";
import { routes } from "@/lib/routes";

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

async function servedHeaders(pathname: string): Promise<{ headers: Record<string, string>; matched: number }> {
  const rules = (await (nextConfig as { headers: () => Promise<HeaderRule[]> }).headers()) ?? [];
  const headers: Record<string, string> = {};
  let matched = 0;
  for (const rule of rules) {
    if (buildCustomRoute("header", rule).match(pathname) === false) continue;
    matched += 1;
    for (const h of rule.headers) headers[h.key] = h.value;
  }
  return { headers, matched };
}

// Literals from the task's ruling, never read from next.config.
const SCREEN = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" } as const;
const CATCH_ALL_REFERRER = "strict-origin-when-cross-origin";

describe("what a hall TV screen's page is served with", () => {
  it("the screen's own path is served no-store, no-referrer and noindex, and keeps every catch-all security header (one value per key)", async () => {
    const { headers, matched } = await servedHeaders(routes.tv("K7M2QX9P"));
    expect(matched, "premise: the catch-all, the frame guard and the screen's own rule all match").toBeGreaterThanOrEqual(3);
    for (const [key, value] of Object.entries(SCREEN)) expect(headers[key], key).toBe(value);
    expect(headers["X-Content-Type-Options"], "the catch-all still applies").toBe("nosniff");
    expect(headers["X-Frame-Options"], "not frameable").toBe("SAMEORIGIN");
    expect(Object.keys(headers).filter((k) => k.toLowerCase() === "referrer-policy"), "one Referrer-Policy key").toEqual(["Referrer-Policy"]);
  });

  it("no other path is touched: the site, the poll's endpoint, a hub page, the scoring pad, and paths that merely look like the screen keep the default - counted", async () => {
    const others = ["/", "/api/tv/K7M2QX9P/view", "/live/club/spring-open", "/score/dl_abc", "/tvs/K7M2QX9P", "/blog/tv", "/o/club/tv/K7M2QX9P", "/live/club/tv/K7M2QX9P"];
    let checked = 0;
    for (const path of others) {
      const { headers } = await servedHeaders(path);
      expect(headers["Referrer-Policy"], `${path}: keeps the default referrer policy`).toBe(CATCH_ALL_REFERRER);
      expect(headers["X-Robots-Tag"], `${path}: not marked noindex by the screen's rule`).toBeUndefined();
      checked++;
    }
    expect(checked, "anti-vacuity: eight paths").toBe(8);
  });
});
