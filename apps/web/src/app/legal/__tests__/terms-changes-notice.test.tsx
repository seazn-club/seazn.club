import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Owner ruling R72 (2026-12-02): there are no real users yet, so these changes send no email, and the policy's promise about changes
// is softened to what Seazn will actually do: tell people by email OR in the app, before significant changes take effect. The Terms
// make the same promise as the Privacy Policy (privacy-changes-notice.test.tsx), word for word, and keep their own second sentence.
// The owner's words, typed here from the ruling (never read back from the page). The section is pinned WHOLE, so a sentence added
// beside it - a deadline, a channel - is a red until the owner rules on it.
// The page is static English like the rest of /legal: no dictionary. Its date is LEGAL_VERSION's (terms-youtube.test.tsx).
vi.mock("@/components/marketing-nav", () => ({ MarketingNav: () => null }));
vi.mock("@/components/marketing-footer", () => ({ MarketingFooter: () => null }));

import TermsPage from "../terms/page";

const html = renderToStaticMarkup(<TermsPage />);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ").trim();

/** Each `<section>` of the terms as [its heading without the number, its body's text]. */
const sections: [title: string, body: string][] = [...html.matchAll(/<section[^>]*>([\s\S]*?)<\/section>/g)].map(([, inner]) => {
  const heading = /<h2[^>]*>([\s\S]*?)<\/h2>/.exec(inner!);
  return [text(heading?.[1] ?? "").replace(/^\d+\.\s*/, ""), text(inner!.replace(/<h2[^>]*>[\s\S]*?<\/h2>/, ""))];
});

describe("terms - notice of changes (owner ruling R72)", () => {
  it("the Changes section says, whole, that we tell you by email or in the app before significant changes take effect, and that continued use is acceptance", () => {
    expect(sections.length, "anti-vacuity: the terms' sections were read").toBeGreaterThan(10);
    const changes = sections.filter(([title]) => title === "Changes");
    expect(changes.length, "exactly one Changes section").toBe(1);
    expect(changes[0]![1]).toBe(
      "We will tell you by email or in the app before significant changes take effect. Continued use after that date constitutes acceptance.",
    );
  });
});
