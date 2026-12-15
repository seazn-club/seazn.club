// <BillingOrgsLine>: the line under the group panel, "2 places left. Need more than 5? Contact us" (plan-billing-redesign PR 6, Task 10).
//
// Rendered through react-dom/server (vitest runs `environment: "node"`, no DOM), once per locale. The facts come from the REAL `orgFacts`
// over a group fixture, so the producer and this consumer meet; every sentence is expected from the dictionary the component reads (never
// typed here), and the figures are the fixture's arithmetic (three organisations on a bill that holds five leave two places). Happy path
// only (owner 12-14): the unlimited, solo and Community branches carry no test here. Another sport: N/A, a bill has no sport input.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingOrgsLine } from "@/components/billing-orgs-line";
import { orgFacts, type ViewGroup } from "@/lib/billing-group-view";
import { contactHref } from "@/lib/contact";
import { plural, t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

const UI = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as unknown as Record<"en" | "es" | "fr" | "nl", Dict>;
const dictOf = (l: keyof typeof UI): Dict => ({ ...(enUi as unknown as Dict), ...UI[l] }) as Dict;

const plain = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const ORGS = ["a", "b", "c"].map((id) => ({
  id,
  name: `Club ${id}`,
  slug: `club-${id}`,
  status: "active",
  owner_user_id: "u-1",
  owner_name: "Priya Nair",
  owners: [{ id: "u-1", name: "Priya Nair" }],
}));
const GROUP: ViewGroup = {
  id: "grp-1",
  plan_key: "pro",
  status: "active",
  quantity_paid: 3,
  max_orgs: 5,
  has_live_subscription: true,
  accepts_orgs: true,
  ride_out_available: true,
  next_attach_on_paid_place: false,
  orgs: ORGS,
};

describe("BillingOrgsLine", () => {
  for (const locale of ["en", "es", "fr", "nl"] as const) {
    it(`${locale}: says how many places are left and where to ask for more, with the Contact link on the more-orgs topic`, () => {
      const dict = dictOf(locale);
      const facts = orgFacts(GROUP, "pro");
      const html = renderToStaticMarkup(<BillingOrgsLine facts={facts} dict={dict} locale={locale} />);

      // The fixture's own arithmetic: five places, three organisations.
      expect(facts.placesLeft, "anti-vacuity: the fixture leaves places").toBe(2);
      const text = plain(html);
      expect(text).toContain(plural(dict, "billing.group.placesLeft", 2, locale));
      expect(text).toContain(t(dict, "billing.group.needMore", { max: 5 }));
      expect(text).toContain(t(dict, "billing.group.contactUs"));

      // One plain anchor to the contact page, as the old Add-ons page drew it.
      const links = [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)];
      expect(links.map((m) => m[1])).toEqual([contactHref("more-orgs")]);
      expect(links[0]![2]).toBe(t(dict, "billing.group.contactUs"));
    });

    it(`${locale}: a closed bill says how many organisations are on it and asks for nothing`, () => {
      // A bill with no card subscription takes no organisation, so no places figure and no "Need more than N?" (nor a Contact link): its
      // listed cap is only the count it holds.
      const dict = dictOf(locale);
      const closed = orgFacts({ ...GROUP, accepts_orgs: false, has_live_subscription: false, max_orgs: 3 }, "pro");
      const html = renderToStaticMarkup(<BillingOrgsLine facts={closed} dict={dict} locale={locale} />);
      expect(plain(html)).toBe(plural(dict, "billing.group.orgsOnBill", 3, locale));
      expect(html, "no Contact link").not.toContain("<a ");
    });
  }
});
