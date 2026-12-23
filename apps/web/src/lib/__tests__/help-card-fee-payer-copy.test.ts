// Truth-in-copy for who pays Stripe's card processing fee on an entry paid by card.
//
// Owner ruling 2026-12-22: the ORGANISER pays it, exactly as Stripe charges it, taken from their payout after each payment; the
// platform keeps only its plan cut. The registration checkout is still a Connect DESTINATION charge (`transfer_data.destination` plus
// `application_fee_amount`, no `on_behalf_of`; server/usecases/registrations/checkout.ts), on which Stripe debits its fee from the
// platform. What makes the organiser pay it is the step after payment: server/usecases/registrations/card-fee.ts reads the fee off
// the charge's balance transaction and reverses exactly that off the charge's transfer, run by the webhook
// (server/usecases/billing-events/checkout.ts). Until then help, blog and the dictionaries said the platform paid it.
//
// The dictionary half is pinned word for word in _approved-dictionary-copy.ts. This file holds the help and blog half, and the
// premise both halves rest on: if the charge path or the after-payment step moves, this reds and every sentence below needs re-reading.
// Sport: not applicable (registration payments are sport-agnostic).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { helpArticleBySlug } from "./_help-copy";

const SRC = (rel: string) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), "utf8");
const BLOG = (slug: string) => readFileSync(fileURLToPath(new URL(`../../../content/blog/${slug}.md`, import.meta.url)), "utf8");

/** The one sentence each page owes: the organiser pays Stripe's card fee, after each payment, exactly as Stripe charges it. */
const ORGANISER_PAYS_STRIPE_FEE = /You pay Stripe's card processing fee[^.]*, taken from your payout after each payment, exactly as Stripe charges it\./;

const PAGES: Array<{ page: string; text: () => string }> = [
  { page: "help registration/card-payments (Payouts)", text: () => helpArticleBySlug("registration/card-payments") },
  { page: "help billing/plans (The platform fee on entry fees)", text: () => helpArticleBySlug("billing/plans") },
  { page: "blog how-to-take-tournament-entry-fees (What it costs you)", text: () => BLOG("how-to-take-tournament-entry-fees") },
];

describe("who pays Stripe's card fee on a card entry", () => {
  it("premise: a destination charge, then the webhook reverses Stripe's exact fee off the charge's transfer", () => {
    const checkout = SRC("server/usecases/registrations/checkout.ts");
    expect(checkout, "the charge sends the money on to the organiser's account").toMatch(/transfer_data:\s*\{\s*destination\s*\}/);
    expect(checkout, "our cut is an application fee on that charge").toMatch(/application_fee_amount:\s*applicationFeeMinor\(/);
    // on_behalf_of makes the CONNECTED account the settlement merchant: Stripe would take its fee from the organiser itself, and
    // the reversal below would charge them for it twice.
    expect(checkout, "no on_behalf_of on the charge").not.toMatch(/on_behalf_of/);
    const cardFee = SRC("server/usecases/registrations/card-fee.ts");
    expect(cardFee, "the fee is read off the charge's balance transaction").toMatch(/latest_charge\.balance_transaction/);
    expect(cardFee, "and taken back off the charge's transfer").toMatch(/transfers\.createReversal\(/);
    expect(SRC("server/usecases/billing-events/checkout.ts"), "the webhook runs it after every paid registration checkout").toMatch(
      /await settleRegistrationCardFee\(session\)/,
    );
  });

  it("every help and blog page that prices a card entry says the organiser pays Stripe's fee after each payment", () => {
    let checked = 0;
    for (const { page, text } of PAGES) {
      expect(text(), page).toMatch(ORGANISER_PAYS_STRIPE_FEE);
      checked++;
    }
    expect(checked, "anti-vacuity: every page was read").toBe(PAGES.length);
  });
});
