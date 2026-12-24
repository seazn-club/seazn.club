// The marketing clips and posters under /media are served cacheable: a day in the browser, 30 days at Cloudflare (owner, 2026-12-24).
// Resolved the way tv-screen-headers.test.ts does: Next's own route builder, in config order.
import { describe, expect, it } from "vitest";
import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import { nextConfig } from "../../next.config.js";

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

async function cacheControl(pathname: string): Promise<string | undefined> {
  const rules = (await (nextConfig as { headers: () => Promise<HeaderRule[]> }).headers()) ?? [];
  let value: string | undefined;
  for (const rule of rules) {
    if (buildCustomRoute("header", rule).match(pathname) === false) continue;
    for (const h of rule.headers) if (h.key === "Cache-Control") value = h.value;
  }
  return value;
}

describe("what a marketing clip is served with", () => {
  it("a clip under /media is cacheable for a day in the browser and 30 days at the CDN; a page is not touched", async () => {
    expect(await cacheControl("/media/pilot/badminton/badminton-scoring.mp4")).toBe("public, max-age=86400, s-maxage=2592000");
    expect(await cacheControl("/en/pilot/badminton")).toBeUndefined();
  });
});
