// Truth-in-copy for who bears Stripe's card processing fee on an entry paid by card (P2, owner-confirmed 2026-12-22).
//
// The registration checkout is a Connect DESTINATION charge: `transfer_data.destination` plus `application_fee_amount`, and no
// `on_behalf_of` (server/usecases/registrations/checkout.ts). Connect accounts are created with `fees_collector: "application"`
// (server/usecases/stripe-connect.ts). On that charge Stripe debits its fee from the PLATFORM account, so the organiser receives the
// entry less our platform fee alone. Help, blog and four dictionary keys said the opposite ("Stripe's processing fee is separate",
// "minus Stripe's processing fee and the platform fee"), written for an `on_behalf_of` charge that never landed.
//
// The dictionary half is pinned word for word in _approved-dictionary-copy.ts. This file holds the help and blog half, and the
// premise both halves rest on: if the charge path moves, this reds and every sentence below needs re-reading.
// Sport: not applicable (registration payments are sport-agnostic).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { helpArticleBySlug } from "./_help-copy";

const SRC = (rel: string) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), "utf8");
const BLOG = (slug: string) => readFileSync(fileURLToPath(new URL(`../../../content/blog/${slug}.md`, import.meta.url)), "utf8");

/** The one sentence each page owes: Stripe's fee comes out of the platform fee, never on top of the organiser's share. */
const PLATFORM_BEARS_STRIPE_FEE = /Stripe's (card )?processing fee comes out of (that|this) platform fee, not your share\./;

const PAGES: Array<{ page: string; text: () => string }> = [
  { page: "help registration/card-payments (Payouts)", text: () => helpArticleBySlug("registration/card-payments") },
  { page: "help billing/plans (The platform fee on entry fees)", text: () => helpArticleBySlug("billing/plans") },
  { page: "blog how-to-take-tournament-entry-fees (What it costs you)", text: () => BLOG("how-to-take-tournament-entry-fees") },
];

describe("who bears Stripe's card fee on a card entry", () => {
  it("premise: the registration checkout is a destination charge and the platform collects Stripe's fees", () => {
    const checkout = SRC("server/usecases/registrations/checkout.ts");
    expect(checkout, "the charge sends the money on to the organiser's account").toMatch(/transfer_data:\s*\{\s*destination\s*\}/);
    expect(checkout, "our cut is an application fee on that charge").toMatch(/application_fee_amount:\s*applicationFeeMinor\(/);
    // on_behalf_of makes the CONNECTED account the settlement merchant, and Stripe then takes its fee from the organiser's share.
    expect(checkout, "no on_behalf_of: an on_behalf_of charge would make every sentence below false").not.toMatch(/on_behalf_of/);
    expect(SRC("server/usecases/stripe-connect.ts"), "Connect accounts leave Stripe's fees to the platform").toMatch(
      /fees_collector:\s*"application"/,
    );
  });

  it("every help and blog page that prices a card entry says Stripe's fee comes out of the platform fee", () => {
    let checked = 0;
    for (const { page, text } of PAGES) {
      expect(text(), page).toMatch(PLATFORM_BEARS_STRIPE_FEE);
      checked++;
    }
    expect(checked, "anti-vacuity: every page was read").toBe(PAGES.length);
  });
});
