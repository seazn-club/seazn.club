import { afterEach, describe, expect, it, vi } from "vitest";
import { renderEmail } from "@/lib/email-templates/compose";
import { ALT_ORIGIN, stubOrigin } from "@/lib/__tests__/_site-fixtures";

// Growth loop (PLG L2): every outbound platform email carries a persistent,
// English-only micro-CTA back to /start — consistent with the existing
// "Powered by seaznsports.com" style attribution elsewhere in the product.
describe("email shell footer", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("includes a run-your-own CTA linking to /start", () => {
    const html = renderEmail({
      subject: "Subject",
      preheader: "Preheader",
      eyebrow: "Eyebrow",
      title: "Title",
      contentHtml: "<p>Body</p>",
    });
    expect(html).toContain("seaznsports.com/start");
    expect(html).toMatch(/run your own/i);
  });

  it("builds that link on the deployment's origin, UTM intact", () => {
    stubOrigin(ALT_ORIGIN);
    const html = renderEmail({ subject: "s", preheader: "p", eyebrow: "e", title: "t", contentHtml: "" });
    expect(html).toContain(`href="${ALT_ORIGIN}/start?utm_source=email&amp;utm_medium=footer&amp;utm_campaign=plg"`);
  });
});
