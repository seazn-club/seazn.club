// The home page promotion's pure rules (lib/home-promo.ts).
import { describe, expect, it } from "vitest";
import { homePromoPill, isPromoLink, type HomePromo } from "@/lib/home-promo";

const NOW = new Date("2026-12-22T12:00:00.000Z");
const promo: HomePromo = {
  on: true,
  link: "/pricing",
  endsAt: null,
  tag: { en: "Sale", fr: "Promo", es: "", nl: "" },
  message: { en: "Half price until Friday", fr: "", es: "", nl: "" },
};

describe("the home page promotion's rules", () => {
  it("refuses a link that runs script, leaves the site unseen, or hides its host behind a username", () => {
    for (const link of ["javascript:alert(1)", "//evil.example", "https://seaznsports.com@evil.example/pilot"]) {
      expect(isPromoLink(link), link).toBe(false);
    }
  });

  it("is hidden from its end on", () => {
    expect(homePromoPill({ ...promo, endsAt: "2026-12-22T12:00:01.000Z" }, "en", NOW)).not.toBeNull();
    expect(homePromoPill({ ...promo, endsAt: "2026-12-22T12:00:00.000Z" }, "en", NOW)).toBeNull();
  });

  it("is absent in a language with no text", () => {
    expect(homePromoPill(promo, "en", NOW)).not.toBeNull();
    expect(homePromoPill(promo, "fr", NOW)).toBeNull();
  });
});
