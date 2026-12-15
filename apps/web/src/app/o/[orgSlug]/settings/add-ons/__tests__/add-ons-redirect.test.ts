// The old Settings -> Add-ons address (an email, a bookmark, a help link written before the tab was folded into Plan & Billing)
// permanently redirects to the bill's own section and keeps the `#billing-group` hash (plan-billing-redesign PR 6, Task 10, Review
// Focus 5). `permanentRedirect()` throws a NEXT_REDIRECT error whose `digest` is `NEXT_REDIRECT;<type>;<url>;<status>;`: the target
// and the status are read from there. Happy path only (owner 12-14). Another sport: N/A, a settings address has no sport input.
import { describe, expect, it } from "vitest";
import { routes } from "@/lib/routes";
import AddOnsSettingsPage from "../page";

describe("/o/<org>/settings/add-ons", () => {
  it("permanently redirects to Plan & Billing at the Who's on this bill section", async () => {
    let digest = "";
    try {
      await AddOnsSettingsPage({ params: Promise.resolve({ orgSlug: "riverside" }) });
    } catch (err) {
      digest = String((err as { digest?: unknown }).digest ?? "");
    }
    expect(digest, "the page redirected").toMatch(/^NEXT_REDIRECT;/);
    const [, , url, status] = digest.split(";");
    expect(url).toBe(`${routes.billing("riverside")}#billing-group`);
    expect(status, "a permanent redirect").toBe("308");
  });
});
