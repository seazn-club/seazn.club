// Quick match streaming, Task 4 (ruling R14): a guest's page is `/q/<home token>`, and whoever holds that address can score the match.
// `Referrer-Policy: strict-origin` keeps the path out of every request the page makes, our own included (under the site's default, a
// same-origin request is told the whole address). Not `no-referrer`: that also blanks the `Origin` of the page's own form posts, which
// the Save post checks (app/q/[token]/save/confirm/route.ts). Its watch link, `/watch/<code>`, is served the same: that address plays the
// video, and its players share it with the people they choose. Resolved as tv-screen-headers.test.ts does: Next's own route builder, in config order, a later rule's key
// replacing an earlier one, so this reads what the browser would be sent.
import { describe, expect, it } from "vitest";
import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import { nextConfig } from "../../next.config.js";
import { routes } from "@/lib/routes";

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

async function servedHeaders(pathname: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  for (const rule of await (nextConfig as { headers: () => Promise<HeaderRule[]> }).headers()) {
    if (buildCustomRoute("header", rule).match(pathname) === false) continue;
    for (const h of rule.headers) headers[h.key] = h.value;
  }
  return headers;
}

const TOKEN = `qm_${"a".repeat(43)}`;
const CODE = "A".repeat(22);

describe("what a quick match's page is served with", () => {
  it("the match's link, and every address below it, tells another page our origin and never the path; the other headers stay", async () => {
    const paths = [
      routes.quickMatch(TOKEN), routes.quickMatchSave(TOKEN), routes.quickMatchScore(TOKEN, "f1"), routes.quickMatchStream(TOKEN),
      routes.quickMatchWatch(CODE), routes.quickMatchWatchStream(CODE), `${routes.quickMatchWatchStream(CODE)}/f1/video`,
    ];
    let checked = 0;
    for (const path of paths) {
      expect(path, "PREMISE: the secret is in the path").toMatch(new RegExp(`/(${TOKEN}|${CODE})(/|$)`));
      const headers = await servedHeaders(path);
      expect(headers["Referrer-Policy"], path).toBe("strict-origin");
      expect(headers["X-Content-Type-Options"], `${path}: the catch-all still applies`).toBe("nosniff");
      checked++;
    }
    expect(checked).toBe(7);
  });

  it("the staff page, whose address holds the video link staff searched for, tells nobody more than our origin", async () => {
    expect((await servedHeaders("/admin/quick-matches"))["Referrer-Policy"]).toBe("strict-origin");
    expect((await servedHeaders("/admin/audit"))["Referrer-Policy"], "the rest of /admin is as it was").toBe("strict-origin-when-cross-origin");
  });

  it("no other path is touched, one that only looks like it included", async () => {
    let checked = 0;
    for (const path of ["/", "/play", "/quick", "/api/quick-match", "/live/club/spring-open", "/o/club/q/x", "/watching", "/live/club/watch/x"]) {
      expect((await servedHeaders(path))["Referrer-Policy"], path).toBe("strict-origin-when-cross-origin");
      checked++;
    }
    expect(checked).toBe(8);
  });
});
