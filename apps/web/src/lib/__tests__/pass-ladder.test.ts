// The Event Pass rung ladder (v17 #294, spec A7).
//
// This is the data half of the picker on a competition's upgrade page: the rungs that are sold, in order, each with the price the
// buyer is quoted and the caps. One rung is sold, so the ladder is one option long; the helpers stay rung-generic and the
// reducer below is exercised with synthetic rungs. It is pure so the numbers can be pinned without Postgres; the caps themselves are
// read live from `plan_entitlements` by the upgrade page and handed in, exactly as the comparison table on that page reads them.
//
// What these tests protect: a rung whose advertised price came from another price point. That is invisible on the page (both are
// plausible dollar amounts) and invisible to the charge (the charge resolves `plans.stripe_price_id_onetime` by key), so the only
// place it can be caught is here, against the seed.
import { describe, expect, it } from "vitest";
import {
  PASS_LOCK_REASON_KEY,
  PASS_RUNG_NAME_KEY,
  PASS_RUNG_SIZE_KEY,
  lowestPassRung,
  lowestPricedRung,
  passActiveLabel,
  passActiveLabels,
  passCheckoutErrorKey,
  passEndedReasons,
  passLadderOptions,
} from "../pass-ladder";
import { PASS_LOCK_REASONS } from "@/lib/entitlements";
import { PASS_KEYS, RETIRED_PASS_KEYS, SUPPORTED_CURRENCIES, passPrice, type PassKey } from "@/lib/currency";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import { NotOnSaleError } from "@/lib/on-sale";
import seed from "@/config/stripe-plans.json";

/**
 * Each rung's price point, READ FROM THE SEED and keyed by rung — never typed here. A typed pair freezes today's amounts and reds on
 * the next legitimate reprice, which teaches the next editor to retype the constants instead of re-checking the claim.
 *
 * It is NOT tautological against `passPrice`: the assertions below pin which OPTION carries which RUNG's amount. The seed, rather
 * than `passPrice`, so the pin does not route through the same reader the subject does.
 */
const SEED_PASS_PRICE = Object.fromEntries(
  seed.passes.map((pass) => [
    pass.key,
    (currency: string): number =>
      currency === "usd"
        ? pass.price.unit_amount
        : (pass.price.currency_options as Record<string, number>)[currency]!,
  ]),
) as Record<"event_pass", (currency: string) => number>;

/** Caps for the rungs the ladder renders — one entry per rung that is sold, which is what `PassRungCaps` is keyed by. */
const CAPS = {
  event_pass: { entrants: 128, divisions: 10 },
} as const;

describe("passLadderOptions", () => {
  // THE LADDER IS A SELLING SURFACE, so it renders `PASS_KEYS`: a `not.toContain("event_pass_l")` would also pass on a ladder that
  // rendered nothing at all, and the positive half is what stops that.
  it("renders exactly the rungs that are sold, in the authority's order", () => {
    const options = passLadderOptions("usd", CAPS);
    expect(options.map((o) => o.key)).toEqual([...PASS_KEYS]);
    // The positive: the entry rung is really there, priced and capped.
    expect(options[0]).toMatchObject({
      key: "event_pass",
      amountMinor: SEED_PASS_PRICE.event_pass("usd"),
      entrants: 128,
      divisions: 10,
    });
    // …and the negative, stated against the retired list rather than a literal.
    for (const retired of RETIRED_PASS_KEYS) {
      expect(options.map((o) => o.key), `${retired} is not sold`).not.toContain(retired);
    }
    // Anti-vacuity for that loop: something IS retired, and the ladder is non-empty.
    expect(RETIRED_PASS_KEYS.length).toBeGreaterThan(0);
    expect(options.length).toBe(PASS_KEYS.length);
    expect(options.length).toBeGreaterThan(0);
  });

  it("prices in the requested currency", () => {
    const options = passLadderOptions("gbp", CAPS);
    expect(options[0]!.amountMinor).toBe(SEED_PASS_PRICE.event_pass("gbp"));
    // The gbp points must actually DIFFER from the usd ones, or this case
    // passes while `passLadderOptions` ignores its currency argument entirely.
    expect(SEED_PASS_PRICE.event_pass("gbp")).not.toBe(SEED_PASS_PRICE.event_pass("usd"));
  });
});

describe("rung label maps", () => {
  it("name and size every rung that is sold, with no key reused", () => {
    // A rung added to PASS_KEYS without a label here renders the raw plan key on the ticket. tsc catches the omission; this catches
    // the subtler slip — two rungs pointing at ONE key, which labels one rung as another on a purchase.
    let checked = 0;
    for (const map of [PASS_RUNG_NAME_KEY, PASS_RUNG_SIZE_KEY]) {
      expect(PASS_KEYS.filter((k) => !map[k]).join(", ")).toBe("");
      expect(new Set(Object.values(map)).size).toBe(PASS_KEYS.length);
      checked++;
    }
    expect(checked, "anti-vacuity: both maps were checked").toBe(2);
    expect(PASS_KEYS.length).toBeGreaterThan(0);
  });
});

describe("lowestPricedRung", () => {
  // The reducer, tested away from the seed with synthetic rungs: against the live price list the one rung is trivially the
  // cheapest, so an implementation that simply returned the first rung would pass every assertion in the sibling describe below.
  // The keys are synthetic stand-ins: the reducer reads the amount only.
  const rung = (key: string, amountMinor: number) => ({ key: key as PassKey, amountMinor });

  it("picks the cheapest rung, whichever one that is", () => {
    const rungs = [rung("rung_a", 9900), rung("rung_b", 1900)];
    expect(lowestPricedRung(rungs).key).toBe("rung_b");
  });

  it("keeps the earlier rung when two are priced the same", () => {
    // Ordering is the tie-break, not chance: `passLadderOptions` renders in ladder order, and a "from" price that flipped rung
    // between renders on equal amounts would flip the NAME beside it too.
    const rungs = [rung("rung_a", 2900), rung("rung_b", 2900)];
    expect(lowestPricedRung(rungs).key).toBe("rung_a");
  });
});

describe("lowestPassRung", () => {
  // Every surface that quotes ONE number for a ladder ("Event Pass — from $11.99") has to quote the floor of the rungs that are sold.
  it("is the cheapest rung that is sold, in every supported currency", () => {
    let checked = 0;
    const wrong = SUPPORTED_CURRENCIES.filter((c) => {
      checked++;
      const cheapest = Math.min(...PASS_KEYS.map((k) => passPrice(c, k)));
      return lowestPassRung(c).amountMinor !== cheapest;
    });
    expect(wrong.join(", ")).toBe("");
    expect(checked, "anti-vacuity: every currency was checked").toBe(SUPPORTED_CURRENCIES.length);
  });

  it("never quotes a retired rung, and always a rung that is sold", () => {
    // The load-bearing direction: a "from" figure for a rung the checkout refuses is a worse version of the mis-sale the "from"
    // wording exists to prevent. Both arms, so a floor that read nothing would not satisfy the second.
    for (const c of SUPPORTED_CURRENCIES) {
      expect(RETIRED_PASS_KEYS as readonly string[], c).not.toContain(lowestPassRung(c).key);
      expect(PASS_KEYS as readonly string[], c).toContain(lowestPassRung(c).key);
    }
  });

  it("quotes the real price point of the rung it names", () => {
    expect(lowestPassRung("usd")).toEqual({
      key: "event_pass",
      amountMinor: SEED_PASS_PRICE.event_pass("usd"),
    });
    expect(lowestPassRung("gbp")).toEqual({
      key: "event_pass",
      amountMinor: SEED_PASS_PRICE.event_pass("gbp"),
    });
  });
});

describe("passActiveLabel", () => {
  // The held signal on the dashboard card, the competition header and competition settings. With one rung sold, a held pass reads as
  // the family name: a size that appeared only after payment would name something the buyer was never shown (the buy button reads
  // "Buy the pass", the /pricing ticket reads "Event Pass", and Stripe's own product name is "Seazn Club Event Pass").
  // `heldRungNeedsNaming` states the rule; this pins what it renders.
  it("names the pass that is held, plainly while one rung is sold", () => {
    expect(passActiveLabel(uiEn, "event_pass")).toBe("Event Pass active");
  });

  it("leaves no un-substituted placeholder in the rendered label", () => {
    // `t()` returns the literal `{rung}` when the caller forgets the var, and
    // three call sites would each have to remember. This helper is the reason
    // none of them can.
    let checked = 0;
    for (const key of PASS_KEYS) {
      expect(passActiveLabel(uiEn, key)).not.toContain("{");
      checked++;
    }
    expect(checked, "anti-vacuity: every rung was rendered").toBe(PASS_KEYS.length);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("passActiveLabels", () => {
  // A server page holds the dict; only the client provider knows which rung is
  // held. So the page hands over every finished string and the island picks.
  it("carries a finished label for every rung the product sells", () => {
    const labels = passActiveLabels(uiEn);
    expect(PASS_KEYS.filter((k) => !labels[k]).join(", ")).toBe("");
    expect(new Set(Object.values(labels)).size).toBe(PASS_KEYS.length);
    expect(Object.keys(labels).length, "no label for a rung that is not sold").toBe(PASS_KEYS.length);
  });

  it("agrees with passActiveLabel rung for rung", () => {
    const labels = passActiveLabels(uiEn);
    for (const key of PASS_KEYS) expect(labels[key]).toBe(passActiveLabel(uiEn, key));
  });
});

describe("passCheckoutErrorKey", () => {
  // The buyer must never read the server's own words: they are hardcoded
  // English in a four-locale UI, and lib/http.ts returns a RAW `err.message`
  // on an unexpected 500 — a Stripe or Postgres exception string one throw away
  // from being rendered as purchase advice.
  it("tells a buyer to try the other size when a rung has no synced price (503)", () => {
    expect(passCheckoutErrorKey(503)).toBe("upgrade.buyError.rung");
  });

  it("treats every other refusal as a stale page, not as a bad rung", () => {
    // The route 400s for five different reasons — already holds a pass, plan
    // now covers it, no active org, competition gone, rung not in PASS_KEYS —
    // and 401/404 add two more. They differ in cause and NOT in remedy.
    //
    // 409 is deliberately NOT in this list any more (v17 gap #326): see below.
    // Neither is 410 (v17 gap #353) — same reason, different remedy.
    for (const status of [400, 401, 402, 404, 429]) {
      expect(passCheckoutErrorKey(status)).toBe("upgrade.buyError.stale");
    }
  });

  it("does NOT tell a buyer to reload a competition that is over (410)", () => {
    // v17 gap #353. The route refuses a purchase for a completed, archived or
    // past-grace competition, because the pass would apply to nothing. 410 sits
    // INSIDE the 4xx range, so only the arm ordering keeps it out of the stale
    // bucket — and "the page may be out of date, reload and try again" is a lie
    // to this reader twice over: reloading changes nothing, and on the terminal
    // arm nothing the buyer can do changes anything (#248 Q4 — one pass per
    // competition, forever, and this one was never bought).
    expect(passCheckoutErrorKey(410)).toBe("upgrade.buyError.ended");
    expect(passCheckoutErrorKey(410)).not.toBe(passCheckoutErrorKey(400));
    expect(passCheckoutErrorKey(410)).not.toBe(passCheckoutErrorKey(409));
  });

  it("does NOT tell an already-charged buyer to reload and try again (409)", () => {
    // The mint guard refused a payment that was taken, so the route freezes the
    // sale until staff resolve it. The 4xx bucket's whole premise — "the page is
    // out of date, reload" — is a confident lie to this reader: reloading
    // changes nothing and their money has already gone. Split out with its own
    // sentence for that reason, not for tidiness.
    expect(passCheckoutErrorKey(409)).toBe("upgrade.buyError.underReview");
    expect(passCheckoutErrorKey(409)).not.toBe(passCheckoutErrorKey(400));
  });

  // Batch A gate I1. The route's SECOND 409: the Event Pass is switched off (A3). It shares a status with the mint guard's refusal,
  // so the status alone sent a buyer of an off-sale pass to "we've already taken a payment, don't pay again". The refusal's code is
  // what tells them apart; both facts below come from the real error class, not from literals typed here.
  it("tells a buyer of a switched-off pass it is not on sale, not that a payment was taken (409 not_on_sale)", () => {
    const refusal = new NotOnSaleError("event_pass");
    // Premise: it IS a 409 — the very status the under-review arm owns — or the code branch proves nothing.
    expect(refusal.status).toBe(409);
    expect(refusal.code).toBe("not_on_sale");
    const key = passCheckoutErrorKey(refusal.status, refusal.code);
    expect(key).toBe("upgrade.buyError.notOnSale");
    expect(key).not.toBe("upgrade.buyError.underReview");
    expect(key).not.toBe(passCheckoutErrorKey(409));
  });

  it("keeps the under-review sentence for a 409 with no code, or a code it does not know (the money-safe default)", () => {
    expect(passCheckoutErrorKey(409)).toBe("upgrade.buyError.underReview");
    expect(passCheckoutErrorKey(409, undefined)).toBe("upgrade.buyError.underReview");
    expect(passCheckoutErrorKey(409, null)).toBe("upgrade.buyError.underReview");
    expect(passCheckoutErrorKey(409, "some_future_code")).toBe("upgrade.buyError.underReview");
  });

  it("does not let a code change what a status that is not 409 means", () => {
    // A `not_on_sale` code belongs to the 409 only: no other status is re-routed by it, and the rest of the map is unchanged.
    for (const status of [400, 410, 500, 503, null]) {
      expect(passCheckoutErrorKey(status, "not_on_sale")).toBe(passCheckoutErrorKey(status));
    }
  });

  it("has the not-on-sale sentence in all four locales, each its own words", () => {
    const locales = { en: uiEn, es: uiEs, fr: uiFr, nl: uiNl } as Record<string, Record<string, string>>;
    expect(Object.keys(locales)).toHaveLength(4);
    expect(locales.en["upgrade.buyError.notOnSale"]).toBe("The Event Pass is not on sale right now.");
    for (const [locale, dict] of Object.entries(locales)) {
      const line = dict["upgrade.buyError.notOnSale"];
      expect(line, `${locale} has the line`).toBeTruthy();
      expect(line, `${locale} is not the under-review sentence`).not.toBe(dict["upgrade.buyError.underReview"]);
      if (locale !== "en") expect(line, `${locale} is translated`).not.toBe(locales.en["upgrade.buyError.notOnSale"]);
    }
  });

  it("says nothing it does not know for a 5xx, a rejected fetch or a missing secret", () => {
    for (const status of [500, 502, 504, null]) {
      expect(passCheckoutErrorKey(status)).toBe("upgrade.buyError.generic");
    }
  });
});

describe("PASS_LOCK_REASON_KEY / passEndedReasons", () => {
  const dict = uiEn;

  // W8 task 3 review, I-1. Every other assertion about these two sentences was
  // built FROM `passEndedReasons()` or FROM the Record — so swapping the
  // Record's two arms left the whole suite green, and the card would have told
  // an organiser whose competition merely ran past its end date that it was
  // "finished or archived", and told one whose competition had finished to go
  // and update the end date. The mapping is the thing most worth pinning and
  // was the one thing nothing pinned.
  //
  // Broken here by asserting against MEANING rather than against the mapping:
  // each reason's sentence has to talk about the situation that reason names.
  // A test that re-typed today's English would drift the first time the copy is
  // reworded; these two probes are about subject matter, not wording.
  it("points each reason at a sentence about that reason", () => {
    const terminal = passEndedReasons(dict).terminal;
    const pastEnds = passEndedReasons(dict).past_ends_on;

    // A finished/archived competition. Its next step is next season, NOT a date
    // edit — so the terminal sentence must not send anyone to the end date.
    expect(terminal).toMatch(/finished|archived/i);
    expect(terminal).not.toMatch(/end date/i);

    // A competition that merely ran past `ends_on` is often still being played,
    // and the date IS the fix. It must say so, and must not declare the
    // competition over.
    expect(pastEnds).toMatch(/end date/i);
    expect(pastEnds).not.toMatch(/finished|archived/i);
  });

  it("pins the two dictionary keys themselves", () => {
    // The literal keys, so a swap inside the Record is a diff in this file
    // rather than a silent re-pointing. Cheap, and it fails loudly in exactly
    // the case the review found.
    expect(PASS_LOCK_REASON_KEY).toEqual({
      terminal: "pass.entry.ended.reasonTerminal",
      past_ends_on: "pass.entry.ended.reasonPastEnds",
    });
  });

  it("covers every reason the resolver can return, with distinct real copy", () => {
    const reasons = passEndedReasons(dict);
    expect(Object.keys(reasons).sort()).toEqual([...PASS_LOCK_REASONS].sort());
    const sentences = Object.values(reasons);
    // Non-empty and non-identical: a missing dictionary key resolves to the key
    // name or to "", and two reasons sharing one sentence is the collapse the
    // separate arms exist to prevent.
    for (const s of sentences) {
      expect(s.length).toBeGreaterThan(20);
      expect(s).not.toMatch(/^pass\./);
    }
    expect(new Set(sentences).size).toBe(sentences.length);
  });
});
