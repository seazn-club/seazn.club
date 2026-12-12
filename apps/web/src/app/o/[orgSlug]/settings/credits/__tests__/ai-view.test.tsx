// The AI side's markup (components/billing-credits.tsx). One thing is pinned here: there is no "Invite & earn" referral
// card — the referral programme is removed (owner, 2026-11-11). Its copy is gone from the dictionaries and its reads from
// the view model (credits-tab.ts), so the card is asserted absent by its markup — `data-referral` and the `/refer/` link —
// in every locale.
//
// Expected strings come from the dictionary FILES read off disk, never from the component's own keys.
//
// Mutant table (applied once by hand):
//   A1 referral card   restore the `data-referral` section   → "the AI side shows no Invite & earn card"
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getDictionary } from "@/lib/i18n";
import type { CreditsTabView } from "@/server/usecases/credits-tab";

// The pack button is a client island with its own checkout; it is not what this file is about.
vi.mock("@/components/buy-credits", () => ({ BuyCredits: () => <button type="button" data-buy-credits /> }));

import { BillingCredits } from "@/components/billing-credits";

const LOCALES = ["en", "nl", "fr", "es"] as const;
const dictFile = (loc: string): Record<string, string> =>
  JSON.parse(readFileSync(path.join(process.cwd(), "src/dictionaries", loc, "ui.json"), "utf8"));
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#x27;");

const VIEW: CreditsTabView = {
  balance: 42,
  grantUsed: 3,
  grantCap: 10,
  grantResetsInDays: 12,
  passBalance: 0,
  packBalance: 35,
  sharedOrgCount: 1,
  history: [],
};

async function markup(loc: (typeof LOCALES)[number], over: Partial<CreditsTabView> = {}): Promise<string> {
  const dict = await getDictionary(loc, "ui");
  return renderToStaticMarkup(
    <BillingCredits view={{ ...VIEW, ...over }} dict={dict} locale={loc} exportHref="/o/riverside/settings/billing/credits.csv" packs={[]} currency="gbp" />,
  );
}

describe("Settings → Credits → AI", () => {
  it("an Event Pass's credits have a line of their own that says they expire when the pass ends, and the history names that expiry", async () => {
    let checked = 0;
    for (const loc of LOCALES) {
      const d = dictFile(loc);
      const line = `${esc(d["credits.pass.held"]!.replace("{count}", "10"))} <span class="text-xs text-slate-500">(${esc(d["credits.pass.expires"]!)})</span>`;
      const held = await markup(loc, {
        balance: 52, passBalance: 10,
        history: [{ dateIso: "2026-10-20T09:00:00.000Z", action: "passExpiry", model: null, delta: -2, competitionName: null, orgName: null }],
      });
      expect(held, loc).toContain(line);
      expect(held, `${loc}: the history's own words`).toContain(esc(d["billing.credits.action.passExpiry"]!));
      expect(d["billing.credits.action.passExpiry"], `${loc}: not the monthly reset's words`).not.toBe(d["billing.credits.action.expiry"]);
      expect(await markup(loc), `${loc}: no pass, no line`).not.toContain("data-pass-credits");
      checked++;
    }
    expect(checked, "anti-vacuity: all four locales were rendered").toBe(4);
  });

  it("the AI side shows no Invite & earn card, in any locale (A1)", async () => {
    let checked = 0;
    for (const loc of LOCALES) {
      const out = await markup(loc);
      const file = dictFile(loc);
      expect(out, loc).not.toContain("data-referral");
      expect(out, loc).not.toContain('href="/refer/');
      // The card's copy left the dictionaries with it.
      expect(Object.keys(file).filter((k) => k.startsWith("billing.credits.referral.")), loc).toEqual([]);
      // positive pair: the wallet card itself is still there, with its title
      expect(out, loc).toContain("data-credits");
      expect(out, loc).toContain(esc(file["billing.credits.title"]!));
      checked++;
    }
    expect(checked, "anti-vacuity: all four locales were rendered").toBe(4);
  });
});
