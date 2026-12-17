// The nine duplicate origin readers now ask `siteOrigin()` (spec §4): one origin, one fallback. Happy path only (owner override
// 2026-12-16): each real function is driven once with the origin unset and once with it set; the four-state precedence of
// OAUTH_BASE_URL over NEXT_PUBLIC_BASE_URL is the one reader's own test (site-origin.test.ts), not repeated per site.
//
// Expected values are typed from the spec: unset gives `http://localhost:3000` (outside production); set gives the variable's value.
import { afterEach, describe, expect, it, vi } from "vitest";
import { appOrigin, trialEndingEmail } from "@/lib/email";
import { baseUrl } from "@/lib/oauth";
import { baseUrlFromHeaders } from "@/lib/base-url";
import { sponsorLinkHost } from "@/lib/sponsor-clicks";
import { billingSettingsLink } from "@/server/usecases/billing-groups";
import { captureOrigin } from "@/server/usecases/capture-phone";
import { fallbackOrigin } from "@/server/usecases/registrations/lookups";
import { sponsorEmailOrigin } from "@/server/usecases/sponsors";
import { ALT_HOST, ALT_HOSTNAME, ALT_ORIGIN, stubOrigin } from "./_site-fixtures";
import common from "@/dictionaries/en/common.json";

// `next/headers` reads a request scope that a unit test does not have: stand in for the forwarded headers the RSC twin reads.
const forwarded = vi.hoisted(() => ({ host: "h.example.test" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-host": forwarded.host }),
}));

const UNSET_ORIGIN = "http://localhost:3000";

/** Both origin variables empty: the "no deployment names an origin" state. */
function unsetOrigin(): void {
  vi.stubEnv("OAUTH_BASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_BASE_URL", "");
}

afterEach(() => vi.unstubAllEnvs());

describe("the six readers that were their own fallback", () => {
  /** Each real function as a thunk, so one loop drives all six. */
  const sites: Array<[string, () => Promise<string> | string]> = [
    ["appOrigin", () => appOrigin()],
    ["fallbackOrigin", () => fallbackOrigin()],
    ["captureOrigin", () => captureOrigin()],
    ["billingSettingsLink", () => billingSettingsLink("x")],
    ["sponsorEmailOrigin", () => sponsorEmailOrigin()],
    [
      "trialEndingEmail",
      async () => (await trialEndingEmail({ planName: "Pro", trialEnd: "2027-01-01", hasPaymentMethod: true, orgSlug: "x" }, "en")).html,
    ],
  ];

  it("unset gives http://localhost:3000, set gives the variable's value", async () => {
    let checked = 0;
    for (const [name, site] of sites) {
      // billingSettingsLink and the trial mail append the billing path to the origin; the others return it bare.
      const expected = (origin: string): string => (name === "billingSettingsLink" ? `${origin}/o/x/settings/billing` : origin);
      const contains = name === "trialEndingEmail";

      unsetOrigin();
      const unset = await site();
      if (contains) expect(unset, `${name} unset`).toContain(`${UNSET_ORIGIN}/o/x/settings/billing`);
      else expect(unset, `${name} unset`).toBe(expected(UNSET_ORIGIN));
      checked++;

      stubOrigin(ALT_ORIGIN);
      const set = await site();
      if (contains) expect(set, `${name} set`).toContain(`${ALT_ORIGIN}/o/x/settings/billing`);
      else expect(set, `${name} set`).toBe(expected(ALT_ORIGIN));
      checked++;
    }
    expect(checked, "6 sites x 2 states").toBe(12);
  });
});

describe("the two readers that keep a request-header fallback", () => {
  // lib/oauth.ts baseUrl() and lib/base-url.ts baseUrlFromHeaders() are the OAuth redirect and the RSC twin: with no origin
  // configured they follow the request, so a claim link's origin equals the browser's (e2e scheduling-officials-handoff).
  const req = () => new Request("http://0.0.0.0:3000/x", { headers: { "x-forwarded-host": "h.example.test" } });

  it("with no origin configured both answer from the forwarded host", async () => {
    unsetOrigin();
    expect(baseUrl(req())).toBe("https://h.example.test");
    expect(await baseUrlFromHeaders()).toBe("https://h.example.test");
  });

  it("with an origin configured both answer with it", async () => {
    stubOrigin(ALT_ORIGIN);
    expect(baseUrl(req())).toBe(ALT_ORIGIN);
    expect(await baseUrlFromHeaders()).toBe(ALT_ORIGIN);
  });
});

describe("sponsorLinkHost", () => {
  // Client-inlined: it reads the literal NEXT_PUBLIC_BASE_URL (ruling R4), so OAUTH_BASE_URL never reaches it, and it never throws.
  it("NEXT_PUBLIC_BASE_URL's host when set, localhost:3000 when it is not", () => {
    vi.stubEnv("OAUTH_BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", ALT_ORIGIN);
    expect(sponsorLinkHost()).toBe(ALT_HOST);

    unsetOrigin();
    expect(sponsorLinkHost()).toBe("localhost:3000");

    // Only the server-side variable set: this reader cannot see it.
    vi.stubEnv("OAUTH_BASE_URL", ALT_ORIGIN);
    expect(sponsorLinkHost()).toBe("localhost:3000");
  });
});

describe("mail addresses and host text follow the configured origin", () => {
  // Module-level constants are fixed at import, so each module is imported fresh under the stubbed origin.
  it("the contact inbox, the Lichess user agent and the paywall copy name the configured host", async () => {
    stubOrigin(ALT_ORIGIN);
    vi.resetModules();
    const { CONTACT_EMAIL } = await import("@/lib/contact");
    const { SUPPORT_EMAIL } = await import("@/lib/site-config");
    const { CONTACT_INBOX } = await import("@/server/usecases/contact");
    const { LICHESS_USER_AGENT } = await import("@/lib/oauth");
    const { featureReason } = await import("@/lib/feature-copy");

    expect(CONTACT_EMAIL).toBe(`support@${ALT_HOSTNAME}`);
    expect(SUPPORT_EMAIL).toBe(CONTACT_EMAIL);
    expect(CONTACT_INBOX).toBe(CONTACT_EMAIL);
    expect(LICHESS_USER_AGENT).toBe(`${common["app.name"]} (${ALT_ORIGIN})`);
    expect(featureReason("discovery.listed")).toContain(ALT_HOST);
  });
});
