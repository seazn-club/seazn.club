// The home page promotion's pure rules (lib/home-promo.ts): which links staff may set, where a link sends a visitor, and what the pill says.
import { describe, expect, it } from "vitest";
import enMarketing from "@/dictionaries/en/marketing.json";
import { homePromoDefault, homePromoPill, isPromoLink, promoHref, type HomePromo } from "@/lib/home-promo";
import { PILOT_OFFER } from "@/lib/pilot";

const NOW = new Date("2026-12-22T12:00:00.000Z");
const promo: HomePromo = {
  on: true,
  link: "/pricing",
  endsAt: null,
  tag: { en: "Sale", fr: "Promo", es: "", nl: "" },
  message: { en: "Half price until Friday", fr: "Moitié prix jusqu'à vendredi", es: "", nl: "" },
};

describe("isPromoLink", () => {
  it("takes a path on this site or an https:// address, and nothing that runs script or leaves the site unseen", () => {
    const allowed = ["/", "/pilot", "/fr/pilot", "/pricing?ref=x#plans", "https://example.com/offer"];
    const refused = [
      "", "pilot", "javascript:alert(1)", " javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "http://example.com", "mailto:a@b.c",
      // Each of these starts with a slash and leaves the site in a browser.
      "//evil.example", "/\\evil.example", "/\t/evil.example", "/\n/evil.example",
      "https://", `/${"a".repeat(300)}`,
      // A username or a password before the host.
      "https://seaznsports.com@evil.example/pilot", "https://user:secret@example.com", "https://:secret@example.com",
      // Whitespace or a control character anywhere.
      "/pilot offer", "https://example.com/a b", "/pilot\u00a0", "/pi\tlot", "/pilot\u0000", "https://example.com/\u007f",
    ];
    for (const link of allowed) expect(isPromoLink(link), link).toBe(true);
    for (const link of refused) expect(isPromoLink(link), JSON.stringify(link)).toBe(false);
  });
});

describe("promoHref", () => {
  it("puts the visitor's language on a marketing path without one, and leaves every other link as it is", () => {
    expect(promoHref("/pilot", "fr")).toBe("/fr/pilot");
    expect(promoHref("/pilot/cricket?utm_source=home#clips", "nl")).toBe("/nl/pilot/cricket?utm_source=home#clips");
    expect(promoHref("/", "es")).toBe("/es");
    expect(promoHref("/en/pilot", "fr")).toBe("/en/pilot");
    expect(promoHref("/help/registration/waitlist", "fr")).toBe("/help/registration/waitlist");
    expect(promoHref("https://example.com/pilot/x", "fr")).toBe("https://example.com/pilot/x");
  });
});

describe("homePromoPill", () => {
  it("is absent when nothing is stored and when the promotion is off", () => {
    expect(homePromoPill(null, "en", NOW)).toBeNull();
    expect(homePromoPill({ ...promo, on: false }, "en", NOW)).toBeNull();
  });

  it("shows until its end, and not from that moment on", () => {
    expect(homePromoPill({ ...promo, endsAt: "2026-12-22T12:00:01.000Z" }, "en", NOW)).not.toBeNull();
    expect(homePromoPill({ ...promo, endsAt: "2026-12-22T12:00:00.000Z" }, "en", NOW)).toBeNull();
  });

  it("says the visitor's language, and is absent in a language whose message is empty", () => {
    const englishOnly = { ...promo, message: { ...promo.message, fr: "" } };
    expect(homePromoPill(englishOnly, "en", NOW)).toEqual({ tag: "Sale", message: "Half price until Friday", href: "/en/pricing" });
    expect(homePromoPill(englishOnly, "fr", NOW), "a tag alone is no promotion").toBeNull();
    expect(homePromoPill(promo, "fr", NOW)).toEqual({ tag: "Promo", message: "Moitié prix jusqu'à vendredi", href: "/fr/pricing" });
  });
});

describe("homePromoDefault", () => {
  it("is the pilot offer, with the offer's own figure", () => {
    expect(homePromoDefault(enMarketing)).toEqual({ tag: "Pilot", message: `Get Pro free for ${PILOT_OFFER.proMonths} months. Join the pilot programme` });
  });
});
