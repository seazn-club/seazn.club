import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Owner ruling R72 (2026-12-02): there are no real users yet, so this privacy change sends no email, and the policy's own
// promise about changes is softened to what Seazn will actually do: tell people by email OR in the app, before significant
// changes take effect. The owner's words, typed here from the ruling (never read back from the page). The section is pinned
// WHOLE, so a sentence added beside it - a deadline, a channel - is a red until the owner rules on it.
// The page is static English like the rest of /legal: no dictionary. Its date is LEGAL_VERSION's (privacy-scheduling-note).
vi.mock("@/components/marketing-nav", () => ({ MarketingNav: () => null }));
vi.mock("@/components/marketing-footer", () => ({ MarketingFooter: () => null }));
vi.mock("@/components/cookie-settings-button", () => ({ CookieSettingsButton: () => null }));

import PrivacyPage from "../privacy/page";
import CookiePolicyPage from "../cookie-policy/page";
import DpaPage from "../dpa/page";
import SubProcessorsPage from "../sub-processors/page";
import TermsPage from "../terms/page";
import { ALT_HOSTNAME, ALT_ORIGIN, stubOrigin } from "@/lib/__tests__/_site-fixtures";

const html = renderToStaticMarkup(<PrivacyPage />);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ").trim();

/** Each `<section>` of the policy as [its heading without the number, its body's text]. */
const sections: [title: string, body: string][] = [...html.matchAll(/<section[^>]*>([\s\S]*?)<\/section>/g)].map(([, inner]) => {
  const heading = /<h2[^>]*>([\s\S]*?)<\/h2>/.exec(inner!);
  return [text(heading?.[1] ?? "").replace(/^\d+\.\s*/, ""), text(inner!.replace(/<h2[^>]*>[\s\S]*?<\/h2>/, ""))];
});

describe("privacy - notice of changes (owner ruling R72)", () => {
  it("the Changes section says, whole, that we tell you by email or in the app before significant changes take effect", () => {
    expect(sections.length, "anti-vacuity: the policy's sections were read").toBeGreaterThan(10);
    const changes = sections.filter(([title]) => title === "Changes");
    expect(changes.length, "exactly one Changes section").toBe(1);
    expect(changes[0]![1]).toBe("We will tell you by email or in the app before significant changes take effect.");
  });
});

describe("the legal pages' mail addresses", () => {
  it("every mailto on all five pages is on the configured domain", () => {
    stubOrigin(ALT_ORIGIN);
    const pages = [PrivacyPage, CookiePolicyPage, DpaPage, SubProcessorsPage, TermsPage];
    let checked = 0;
    for (const Page of pages) {
      const hrefs = [...renderToStaticMarkup(<Page />).matchAll(/href="mailto:([^"]+)"/g)].map((m) => m[1]!);
      expect(hrefs.length, `${Page.name} has a mailto`).toBeGreaterThan(0);
      for (const address of hrefs) expect(address, Page.name).toMatch(new RegExp(`^(privacy|legal)@${ALT_HOSTNAME.replace(/\./g, "\\.")}$`));
      checked += hrefs.length;
    }
    expect(checked, "addresses checked").toBeGreaterThanOrEqual(pages.length);
    vi.unstubAllEnvs();
  });
});
