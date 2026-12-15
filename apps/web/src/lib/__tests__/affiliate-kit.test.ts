// The affiliate kit's facts and copy: the prices it quotes (from the pricing seed, never typed), the audiences, and the posts in all four
// locales. Pure apart from reading the shipped dictionaries. Every expected price is read from stripe-plans.json DIRECTLY (not through
// the readers the kit uses), so a wrong reader cannot agree with its own fixture.
import { afterEach, describe, expect, it } from "vitest";
import stripePlans from "@/config/stripe-plans.json";
import { AUDIENCES, EMAIL_PARAGRAPHS, NO_PASS_VARIANTS, PITCH_POINTS, buildAudiences, isAudience, kitPrices } from "@/lib/affiliate-kit";
import { shownPrice } from "@/lib/discount-price";
import { blanksIn } from "@/lib/affiliate-kit-posts";
import { getDictionary, t } from "@/lib/i18n";
import { LOCALES } from "@/lib/i18n-constants";

const proSeed = () => stripePlans.plans.find((p) => p.key === "pro")!.prices;
const passSeed = () => stripePlans.passes!.find((p) => p.key === "event_pass")!.price;

describe("audiences", () => {
  it("are the four the owner named, club secretary first", () => {
    expect([...AUDIENCES]).toEqual(["club", "league", "tournament", "chess"]);
  });
  it("isAudience accepts those and nothing else", () => {
    for (const a of AUDIENCES) expect(isAudience(a)).toBe(true);
    for (const bad of ["", "Club", "toString", "__proto__", null, undefined, 3]) expect(isAudience(bad), String(bad)).toBe(false);
  });
});

describe("kitPrices", () => {
  const restore: (() => void)[] = [];
  afterEach(() => {
    while (restore.length) restore.pop()!();
  });

  it("reads the Pro prices from the seed, in each currency", () => {
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      const seed = proSeed();
      const expectMonthly = currency === "usd" ? seed.monthly.unit_amount : (seed.monthly.currency_options as Record<string, number>)[currency];
      const expectAnnual = currency === "usd" ? seed.annual.unit_amount : (seed.annual.currency_options as Record<string, number>)[currency];
      const p = kitPrices(currency, true);
      expect(p.proMonthlyMinor, currency).toBe(expectMonthly);
      expect(p.proAnnualMinor, currency).toBe(expectAnnual);
      expect(p.currency).toBe(currency);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("follows the seed: change it and the kit's price changes (no typed price)", () => {
    const monthly = proSeed().monthly;
    const before = kitPrices("usd", true).proMonthlyMinor;
    monthly.unit_amount += 111;
    restore.push(() => (monthly.unit_amount -= 111));
    expect(kitPrices("usd", true).proMonthlyMinor).toBe(before + 111);
  });

  it("during a sale the PASS is shownPrice of its list price and Pro is the seed's list price, in every currency at every percent (checked counts prices)", () => {
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      const list = kitPrices(currency, true);
      expect(list.passMinor, `${currency}: PREMISE: the pass is on sale`).not.toBeNull();
      const seed = proSeed();
      const seedMonthly = currency === "usd" ? seed.monthly.unit_amount : (seed.monthly.currency_options as Record<string, number>)[currency];
      const seedAnnual = currency === "usd" ? seed.annual.unit_amount : (seed.annual.currency_options as Record<string, number>)[currency];
      for (const percent of [5, 33, 50, 90]) {
        const sold = kitPrices(currency, true, percent);
        expect(sold.passMinor, `${currency} ${percent}%`).toBe(shownPrice(list.passMinor!, percent).payMinor);
        // the differential: a quoted sale price equal to the list one would satisfy the line above by itself
        expect(sold.passMinor!, `${currency} ${percent}%`).toBeLessThan(list.passMinor!);
        // Pro's sale is a first-payment discount, so Pro is quoted at list whatever the pass is doing: derived from the pricing seed, not from kitPrices
        expect(sold.proMonthlyMinor, `${currency} ${percent}%`).toBe(seedMonthly);
        expect(sold.proAnnualMinor, `${currency} ${percent}%`).toBe(seedAnnual);
        checked += 3;
      }
    }
    expect(checked).toBe(4 * 4 * 3);
  });

  it("during a pass sale the on-screen pass price is the sale one and the price a copied post quotes is the LIST one; off sale both are null", () => {
    const list = passSeed().unit_amount; // the seed's own list price, read directly
    const sold = kitPrices("usd", true, 50);
    expect(sold.passListMinor, "the list price is the seed's, sale or not").toBe(list);
    expect(sold.passMinor, "the on-screen price is the sale price").toBe(shownPrice(list, 50).payMinor);
    expect(sold.passMinor!, "PREMISE: the sale lowers the price, or the two could not be told apart").toBeLessThan(sold.passListMinor!);
    expect(kitPrices("usd", true).passListMinor, "no sale: the two are one price").toBe(kitPrices("usd", true).passMinor);
    const off = kitPrices("usd", false, 50);
    expect([off.passMinor, off.passListMinor], "off sale the kit names no pass at all").toEqual([null, null]);
  });

  it("a pass that is off sale is null at any sale percent, and no sale is the list price (the default argument)", () => {
    expect(kitPrices("usd", false, 50).passMinor).toBeNull();
    expect(kitPrices("usd", true)).toEqual(kitPrices("usd", true, null));
    expect(kitPrices("usd", true, 50).passMinor).not.toBe(kitPrices("usd", true).passMinor);
  });

  it("the pass price is the seed's, while it is on sale, and null the moment it is not", () => {
    const base = passSeed();
    expect(kitPrices("usd", true).passMinor).toBe(base.unit_amount);
    expect(kitPrices("usd", false).passMinor).toBeNull();
    base.unit_amount += 77;
    restore.push(() => (base.unit_amount -= 77));
    expect(kitPrices("usd", true).passMinor).toBe(base.unit_amount);
  });
});

describe("the posts, in every locale", () => {
  const PRO = "PRO-PRICE";
  const PASS = "PASS-PRICE";
  const WINDOW = "WINDOW-SPAN";
  const TOKEN = "[TOKEN-LINK]";

  it("every audience gets its pitch (3 points), its three posts, an email of 4 paragraphs and its share copy", async () => {
    let audiences = 0;
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const kit = buildAudiences(d, { pro: PRO, pass: PASS, window: WINDOW, token: TOKEN });
      expect(Object.keys(kit).sort(), lang).toEqual([...AUDIENCES].sort());
      for (const aud of AUDIENCES) {
        const a = kit[aud];
        expect(a.points, `${lang} ${aud}`).toHaveLength(PITCH_POINTS);
        expect(a.posts.email.text.split("\n\n").length, `${lang} ${aud}`).toBe(EMAIL_PARAGRAPHS + 1); // + the disclosure
        for (const s of [a.title, a.who, a.shot.alt, a.shot.caption, a.share.label, a.share.alt, a.posts.social, a.posts.email.subject, a.posts.email.text, a.posts.blog, ...a.points]) {
          expect(s.trim().length, `${lang} ${aud}`).toBeGreaterThan(0);
        }
        audiences++;
      }
    }
    expect(audiences).toBe(LOCALES.length * AUDIENCES.length);
  });

  it("no string is a raw key or has an unfilled {placeholder}", async () => {
    let strings = 0;
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      for (const withPass of [true, false]) {
        const kit = buildAudiences(d, { pro: PRO, pass: withPass ? PASS : null, window: WINDOW, token: TOKEN });
        for (const aud of AUDIENCES) {
          const a = kit[aud];
          for (const s of [a.title, a.who, a.shot.alt, a.shot.caption, a.share.label, a.share.alt, a.posts.social, a.posts.email.subject, a.posts.email.text, a.posts.blog, ...a.points]) {
            expect(s, `${lang} ${aud}`).not.toMatch(/affiliateKit\./);
            expect(s, `${lang} ${aud}`).not.toMatch(/[{}]/);
            strings++;
          }
        }
      }
    }
    expect(strings).toBe(LOCALES.length * 2 * AUDIENCES.length * (10 + PITCH_POINTS));
  });

  it("every post carries the link token, and ends with the commission disclosure (the affiliate must keep it in)", async () => {
    let posts = 0;
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const kit = buildAudiences(d, { pro: PRO, pass: PASS, window: WINDOW, token: TOKEN });
      for (const aud of AUDIENCES) {
        const { social, email, blog } = kit[aud].posts;
        for (const [kind, text] of [["social", social], ["email", email.text], ["blog", blog]] as const) {
          expect(text, `${lang} ${aud} ${kind}`).toContain(TOKEN);
          expect(text.endsWith(t(d, `affiliateKit.post.disclose.${kind}`)), `${lang} ${aud} ${kind}`).toBe(true);
          posts++;
        }
      }
    }
    expect(posts).toBe(LOCALES.length * AUDIENCES.length * 3);
  });

  it("every [BRACKET] in a post is a blank the copy button can name (capitals and spaces, accents allowed): no blank hides behind an apostrophe", async () => {
    let brackets = 0;
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const kit = buildAudiences(d, { pro: PRO, pass: PASS, window: WINDOW, token: TOKEN });
      for (const aud of AUDIENCES) {
        const { social, email, blog } = kit[aud].posts;
        for (const text of [social, email.text, blog]) {
          const all = (text.split(TOKEN).join("").match(/\[[^\]]*\]/g) ?? []).filter((b, i, a) => a.indexOf(b) === i);
          expect(blanksIn(text, TOKEN), `${lang} ${aud}`).toEqual(all);
          brackets += all.length;
        }
      }
    }
    // every email opens "Hi [NAME]" and names the club/league/event: at least two blanks each, plus the blog's own
    expect(brackets).toBeGreaterThanOrEqual(LOCALES.length * AUDIENCES.length * 3);
  });

  it("the Pro price appears in the posts as the value given, never a typed figure", async () => {
    const d = await getDictionary("en", "marketing");
    const kit = buildAudiences(d, { pro: PRO, pass: PASS, window: WINDOW, token: TOKEN });
    // club blog, league email, tournament email and blog, and chess blog all quote the Pro monthly price
    expect(kit.club.posts.blog).toContain(PRO);
    expect(kit.league.posts.email.text).toContain(PRO);
    expect(kit.tournament.posts.blog).toContain(PRO);
    expect(kit.chess.posts.blog).toContain(PRO);
    const other = buildAudiences(d, { pro: "OTHER-PRO", pass: PASS, window: WINDOW, token: TOKEN });
    expect(other.club.posts.blog).toContain("OTHER-PRO");
    expect(other.club.posts.blog).not.toContain(PRO);
  });

  describe("the Event Pass", () => {
    it("is quoted in the tournament copy while it is on sale", async () => {
      for (const lang of LOCALES) {
        const d = await getDictionary(lang, "marketing");
        const kit = buildAudiences(d, { pro: PRO, pass: PASS, window: WINDOW, token: TOKEN });
        expect(kit.tournament.points[2], lang).toContain(PASS);
        expect(kit.tournament.posts.social, lang).toContain(PASS);
        expect(kit.tournament.posts.email.text, lang).toContain(PASS);
        expect(kit.tournament.posts.blog, lang).toContain(PASS);
      }
    });

    it("says how long it runs wherever it quotes the pass, and not where it does not (the window comes with the price, in every locale)", async () => {
      let withWindow = 0;
      for (const lang of LOCALES) {
        const d = await getDictionary(lang, "marketing");
        const on = buildAudiences(d, { pro: PRO, pass: PASS, window: WINDOW, token: TOKEN });
        const off = buildAudiences(d, { pro: PRO, pass: null, window: WINDOW, token: TOKEN });
        for (const aud of AUDIENCES) {
          const strings = [...on[aud].points, on[aud].posts.social, on[aud].posts.email.text, on[aud].posts.blog];
          for (const s of strings) {
            // the window rides with the pass price: every string that quotes one quotes the other
            expect(s.includes(WINDOW), `${lang} ${aud}: ${s.slice(0, 40)}`).toBe(s.includes(PASS));
            if (s.includes(WINDOW)) withWindow++;
          }
          for (const s of [...off[aud].points, off[aud].posts.social, off[aud].posts.email.text, off[aud].posts.blog]) {
            expect(s, `${lang} ${aud} off sale`).not.toContain(WINDOW);
          }
        }
        // the tournament audience is where the pass is sold: its pitch point and its three posts each carry it
        expect(on.tournament.points.filter((p) => p.includes(WINDOW)), lang).toHaveLength(1);
        for (const post of [on.tournament.posts.social, on.tournament.posts.email.text, on.tournament.posts.blog]) expect(post, lang).toContain(WINDOW);
      }
      expect(withWindow).toBe(LOCALES.length * 4);
    });

    it("is named NOWHERE once it is off sale: no pass price, no pass name, in any audience or locale", async () => {
      let checked = 0;
      for (const lang of LOCALES) {
        const d = await getDictionary(lang, "marketing");
        const passName = t(d, "pricing.pass.name");
        const kit = buildAudiences(d, { pro: PRO, pass: null, window: WINDOW, token: TOKEN });
        for (const aud of AUDIENCES) {
          const a = kit[aud];
          for (const s of [...a.points, a.posts.social, a.posts.email.text, a.posts.blog]) {
            expect(s, `${lang} ${aud}`).not.toContain(PASS);
            expect(s, `${lang} ${aud}`).not.toContain(passName);
            checked++;
          }
        }
      }
      expect(checked).toBe(LOCALES.length * AUDIENCES.length * (PITCH_POINTS + 3));
    });

    it("every dictionary string that quotes {pass} has a .noPass twin that does not, and nothing else does (declared by the dictionaries)", async () => {
      let quoting = 0;
      for (const lang of LOCALES) {
        const d = (await getDictionary(lang, "marketing")) as Record<string, string>;
        const quotes = Object.keys(d).filter((k) => k.startsWith("affiliateKit.") && !k.endsWith(".noPass") && d[k]!.includes("{pass}"));
        expect(new Set(quotes), lang).toEqual(NO_PASS_VARIANTS);
        // and the window is quoted by exactly the same strings: no string quotes the price without how long it lasts
        const windowed = Object.keys(d).filter((k) => k.startsWith("affiliateKit.") && !k.endsWith(".noPass") && d[k]!.includes("{window}"));
        expect(new Set(windowed), lang).toEqual(NO_PASS_VARIANTS);
        for (const key of quotes) {
          const twin = d[`${key}.noPass`];
          expect(twin, `${lang} ${key}.noPass`).toBeTypeOf("string");
          expect(twin, `${lang} ${key}.noPass`).not.toContain("{pass}");
          // the window is the pass's length: the twin that does not name the pass does not give its window either
          expect(twin, `${lang} ${key}.noPass`).not.toContain("{window}");
          quoting++;
        }
      }
      expect(quoting).toBe(LOCALES.length * NO_PASS_VARIANTS.size);
      expect(NO_PASS_VARIANTS.size).toBeGreaterThan(0);
    });
  });

  it("the four locales hold the same affiliateKit keys (none missing, none extra)", async () => {
    const en = Object.keys((await getDictionary("en", "marketing")) as Record<string, string>).filter((k) => k.startsWith("affiliateKit."));
    expect(en.length).toBeGreaterThan(100);
    for (const lang of LOCALES) {
      const keys = Object.keys((await getDictionary(lang, "marketing")) as Record<string, string>).filter((k) => k.startsWith("affiliateKit."));
      expect(new Set(keys), lang).toEqual(new Set(en));
    }
  });

  it("no kit string types a price: the figures are {pro} / {pass} placeholders (the entry-fee in a demo screenshot's alt text is the one exception)", async () => {
    const MONEY = /[£$€₹]\s?\d|\d\s?[£$€₹]/;
    const DEMO_ENTRY_FEE_ALTS = new Set(["affiliateKit.pitch.club.alt", "affiliateKit.media.entry.alt"]);
    let checked = 0;
    for (const lang of LOCALES) {
      const d = (await getDictionary(lang, "marketing")) as Record<string, string>;
      for (const [key, value] of Object.entries(d)) {
        if (!key.startsWith("affiliateKit.") || DEMO_ENTRY_FEE_ALTS.has(key)) continue;
        expect(value, `${lang} ${key}`).not.toMatch(MONEY);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(LOCALES.length * 100);
  });
});
