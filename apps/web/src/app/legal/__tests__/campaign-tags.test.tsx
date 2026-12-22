// What the legal pages say about the campaign tags the /start setup keeps (lib/utm.ts). The privacy sentence is the owner's,
// approved word for word on 2026-12-22 and typed here from the approval, so an edit to it is red until the owner rules on it.
// The pages are static English like the rest of /legal: no dictionary.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/marketing-nav", () => ({ MarketingNav: () => null }));
vi.mock("@/components/marketing-footer", () => ({ MarketingFooter: () => null }));
vi.mock("@/components/cookie-settings-button", () => ({ CookieSettingsButton: () => null }));

import CookiePolicyPage from "../cookie-policy/page";
import PrivacyPage from "../privacy/page";

const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("the campaign tags on the legal pages", () => {
  it("privacy: the approved sentence, in the list right after the browser usage data", () => {
    const items = [...renderToStaticMarkup(<PrivacyPage />).matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]!);
    const usage = items.findIndex((item) => item.startsWith("<strong>Usage data in your browser:</strong>"));
    expect(usage, "premise: the list was read").toBeGreaterThan(0);
    expect(items[usage + 1], "the label in bold, as every entry's").toContain("<strong>Campaign tags:</strong>");
    expect(text(items[usage + 1]!)).toBe(
      "Campaign tags: if you accept cookies and arrive from a link that carries campaign tags (such as utm_source), we keep them in your browser for that visit and save them with the event you set up, so we know which campaign it came from.",
    );
  });

  it("cookie policy: a row for the stored copy, under the key the browser really holds", async () => {
    const rows = [...renderToStaticMarkup(<CookiePolicyPage />).matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1]!)));
    const tab = new Map<string, string>();
    const local = new Map<string, string>();
    const storage = (m: Map<string, string>) => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });
    vi.stubGlobal("localStorage", storage(local));
    vi.stubGlobal("sessionStorage", storage(tab));
    vi.stubGlobal("location", new URL("https://seaznsports.com/en/start?utm_source=newsletter"));
    const { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } = await import("@/lib/consent");
    local.set(CONSENT_KEY, "accepted");
    local.set(CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION);
    (await import("@/lib/utm")).noteUtm();
    vi.unstubAllGlobals();
    expect(tab.size, "premise: the tags were stored").toBe(1);
    const row = rows.find(([name]) => name === [...tab.keys()][0]);
    expect(row).toEqual([
      "seazn_utm",
      "Holds the campaign tags (such as utm_source) of the link you arrived from — only set after you Accept",
      "Until you close the tab (sessionStorage)",
      "Analytics (opt-in)",
    ]);
  });
});
