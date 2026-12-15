// The promo code on Your plan, as a text link that opens the code field (plan-billing-redesign PR 6, Task 9; addendum 2026-12-14 section 2.3).
//
// vitest here is `environment: "node"` with no DOM, so only the first paint is asserted: the collapsed link, in the active language. The click
// that reveals the input and the localised sentence after a refused code need a browser and are walked in Task 16's e2e (R15).
// Another sport: N/A, a billing control has no sport input.
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

import { PromoCodeLink } from "../billing-manage";
import { DictProvider } from "@/components/i18n/dict-provider";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";

describe("PromoCodeLink", () => {
  it("renders collapsed: one link with the promo-box test id and its words from the dictionary, and no code input yet", () => {
    const html = renderToStaticMarkup(createElement(PromoCodeLink));
    expect(html).toMatch(/<button[^>]*data-testid="promo-box"[^>]*>/);
    expect(html).toContain(`>${enUi["billing.promo.link"]}<`);
    expect(html, "the input is revealed by the click").not.toContain("<input");
  });

  it("speaks the active language", () => {
    const html = renderToStaticMarkup(
      <DictProvider dict={esUi as never} locale="es">
        <PromoCodeLink />
      </DictProvider>,
    );
    expect(esUi["billing.promo.link"], "the Spanish link differs from English, so this proves the provider is read").not.toBe(enUi["billing.promo.link"]);
    expect(html).toContain(`>${esUi["billing.promo.link"]}<`);
    expect(html).toContain('data-testid="promo-box"');
  });
});
