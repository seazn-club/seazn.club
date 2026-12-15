// UpgradeButton's accessible name (plan-billing-redesign PR 6, Task 9 fix round): the Pro card's two tiles and the summary's CTA print the
// same visible words, so a tile passes `ariaLabel` and the button's accessible name is that. vitest is node/SSR only: the initial render.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { UpgradeButton } from "@/components/billing-actions";

describe("UpgradeButton accessible name", () => {
  it("renders the given ariaLabel on the button while the visible text stays the label", () => {
    const html = renderToStaticMarkup(<UpgradeButton interval="annual" label="Start free trial" ariaLabel="Start free trial, yearly" />);
    expect(html).toMatch(/<button[^>]*aria-label="Start free trial, yearly"[^>]*>Start free trial<\/button>/);
  });
});
