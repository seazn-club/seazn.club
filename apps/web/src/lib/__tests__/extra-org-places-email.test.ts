// The payer's notice that staff changed the extra-organisation places on their bill: what was added or removed, one place's price per period, and when it is charged — in every locale.
import { describe, expect, it } from "vitest";
import { extraOrgPlacesChangedEmail, unrecordedRaiseAlertEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/email-templates/shared";
import { LOCALES } from "@/lib/i18n-constants";

const base = {
  orgName: "Riverside <Juniors> & Co",
  priceMinor: 699,
  currency: "usd",
  interval: "month" as const,
  billingUrl: "https://seazn.test/o/riverside/settings/billing",
};

describe("extraOrgPlacesChangedEmail", () => {
  it("in English: says what was added, the price per month, and that it is on the next invoice", async () => {
    const m = await extraOrgPlacesChangedEmail({ ...base, previous: 1, next: 3, timing: "next_invoice" }, "en");
    expect(m.subject).toBe("Your extra organisation places have changed");
    expect(m.text).toContain(
      "Seazn staff added extra organisation places to the billing group that includes Riverside <Juniors> & Co: it now has 3, up from 1.",
    );
    expect(m.text).toContain("Each extra place costs $6.99 per month.");
    expect(m.text).toContain("The added places are charged on your next invoice, for the rest of the current billing period.");
    expect(m.text).toContain(`View billing: ${base.billingUrl}`);
    // The HTML half escapes the organisation's name; the text half carries it as typed.
    expect(m.html).toContain("Riverside &lt;Juniors&gt; &amp; Co");
    expect(m.html).not.toContain("<Juniors>");
    expect(m.html).toContain(`href="${base.billingUrl}"`);
  });

  it("in English: a removal says so, says nothing is charged this period, and that the renewal bills the new number", async () => {
    const m = await extraOrgPlacesChangedEmail({ ...base, previous: 3, next: 1, timing: "none" }, "en");
    expect(m.text).toContain("Seazn staff removed extra organisation places");
    expect(m.text).toContain("it now has 1, down from 3.");
    expect(m.text).toContain("There is no change to what you pay this period.");
    expect(m.text).toContain("Your next renewal bills the new number of places.");
    expect(m.text).not.toContain("added extra organisation places");
  });

  it("in English: a yearly raise is charged now, priced per year", async () => {
    const m = await extraOrgPlacesChangedEmail(
      { ...base, interval: "year", priceMinor: 6399, previous: 0, next: 1, timing: "now" },
      "en",
    );
    expect(m.text).toContain("Each extra place costs $63.99 per year.");
    expect(m.text).toContain("The added places were charged now, for the rest of the current billing period.");
  });

  // A raise over the cap is one invoice that charges the places and credits the plan seats they free; at catalog prices it
  // comes to nothing. The invoice's own total decides what the payer is told (re-review 2, m-4).
  const NO_CHARGE =
    "The added places were billed on today's invoice, for the rest of the current billing period, together with a credit on your plan " +
    "for the organisations they now cover, so there is no charge today.";
  const CHARGED_NOW = "The added places were charged now, for the rest of the current billing period.";
  it.each([
    ["nets to nothing", 0, NO_CHARGE, CHARGED_NOW],
    ["nets to a credit", -150, NO_CHARGE, CHARGED_NOW],
    ["charges the difference", 600, CHARGED_NOW, NO_CHARGE],
    ["is not known", undefined, CHARGED_NOW, NO_CHARGE],
    ["is not known (null)", null, CHARGED_NOW, NO_CHARGE],
  ] as const)("in English: a raise charged now whose invoice %s", async (_, invoiceTotalMinor, says, never) => {
    const m = await extraOrgPlacesChangedEmail(
      { ...base, interval: "year", priceMinor: 6399, previous: 0, next: 2, timing: "now", invoiceTotalMinor },
      "en",
    );
    expect(m.text).toContain(says);
    expect(m.text).not.toContain(never);
    expect(m.html).toContain(escapeHtml(says));
  });

  it("in English: an invoice total speaks only for a charge made now — a raise on the next invoice, or none, keeps its own sentence", async () => {
    let checked = 0;
    for (const [timing, says] of [
      ["next_invoice", "The added places are charged on your next invoice, for the rest of the current billing period."],
      ["none", "There is no change to what you pay this period."],
    ] as const) {
      const m = await extraOrgPlacesChangedEmail({ ...base, previous: 0, next: 2, timing, invoiceTotalMinor: 0 }, "en");
      expect(m.text).toContain(says);
      expect(m.text).not.toContain(NO_CHARGE);
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("every locale renders the no-charge-today variant: no key left unresolved, no placeholder left unfilled, and it reads differently from 'charged now'", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const args = { ...base, interval: "year" as const, previous: 1, next: 2, timing: "now" as const };
      const free = await extraOrgPlacesChangedEmail({ ...args, invoiceTotalMinor: 0 }, locale);
      const charged = await extraOrgPlacesChangedEmail({ ...args, invoiceTotalMinor: 600 }, locale);
      for (const part of [free.subject, free.text, free.html]) {
        expect(part, `${locale}: no raw key`).not.toMatch(/extraOrgPlacesChanged\./);
        expect(part, `${locale}: no unfilled placeholder`).not.toMatch(/\{[a-zA-Z]+\}/);
      }
      expect(free.text, `${locale}: the no-charge mail is not the charged-now mail`).not.toBe(charged.text);
      checked += 1;
    }
    expect(checked, "anti-vacuity: every locale").toBe(4);
  });

  const NEXT_INVOICE = "The added places are charged on your next invoice, for the rest of the current billing period.";
  const ADDS_NOTHING =
    "The added places are on your next invoice, for the rest of the current billing period, together with a credit on your plan " +
    "for the organisations they now cover, so they add nothing to it.";
  it.each([
    ["nets to nothing", 0, ADDS_NOTHING, NEXT_INVOICE],
    ["nets to a credit", -400, ADDS_NOTHING, NEXT_INVOICE],
    ["adds the difference", 600, NEXT_INVOICE, ADDS_NOTHING],
    ["is not known", undefined, NEXT_INVOICE, ADDS_NOTHING],
    ["is not known (null)", null, NEXT_INVOICE, ADDS_NOTHING],
  ] as const)("in English: a raise left for the next invoice whose pending items %s", async (_, pendingNetMinor, says, never) => {
    const m = await extraOrgPlacesChangedEmail(
      { ...base, previous: 0, next: 2, timing: "next_invoice", invoiceTotalMinor: null, pendingNetMinor },
      "en",
    );
    expect(m.text).toContain(says);
    expect(m.text).not.toContain(never);
    expect(m.html).toContain(escapeHtml(says));
  });

  it("in English: the pending net speaks only for the next invoice — a charge made now, or none, keeps its own sentence", async () => {
    let checked = 0;
    const now = await extraOrgPlacesChangedEmail(
      { ...base, interval: "year", previous: 0, next: 2, timing: "now", invoiceTotalMinor: 600, pendingNetMinor: 0 },
      "en",
    );
    expect(now.text).toContain(CHARGED_NOW);
    expect(now.text).not.toContain(ADDS_NOTHING);
    checked += 1;
    const none = await extraOrgPlacesChangedEmail({ ...base, previous: 2, next: 0, timing: "none", pendingNetMinor: 0 }, "en");
    expect(none.text).toContain("There is no change to what you pay this period.");
    expect(none.text).not.toContain(ADDS_NOTHING);
    checked += 1;
    expect(checked).toBe(2);
  });

  it("every locale renders the next-invoice-adds-nothing variant: no key left unresolved, no placeholder left unfilled, and it reads differently from the plain next-invoice mail", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const args = { ...base, previous: 1, next: 2, timing: "next_invoice" as const, invoiceTotalMinor: null };
      const nothing = await extraOrgPlacesChangedEmail({ ...args, pendingNetMinor: 0 }, locale);
      const plain = await extraOrgPlacesChangedEmail({ ...args, pendingNetMinor: 600 }, locale);
      for (const part of [nothing.subject, nothing.text, nothing.html]) {
        expect(part, `${locale}: no raw key`).not.toMatch(/extraOrgPlacesChanged\./);
        expect(part, `${locale}: no unfilled placeholder`).not.toMatch(/\{[a-zA-Z]+\}/);
      }
      expect(nothing.text, `${locale}: the adds-nothing mail is not the plain next-invoice mail`).not.toBe(plain.text);
      checked += 1;
    }
    expect(checked, "anti-vacuity: every locale").toBe(4);
  });

  it("every locale renders every timing and both cycles: no key left unresolved, no placeholder left unfilled, and each timing reads differently", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const texts = new Set<string>();
      for (const timing of ["now", "next_invoice", "none"] as const) {
        for (const interval of ["month", "year"] as const) {
          const m = await extraOrgPlacesChangedEmail({ ...base, interval, previous: 1, next: 2, timing }, locale);
          for (const part of [m.subject, m.text]) {
            expect(part, `${locale} ${timing} ${interval}: no raw key`).not.toMatch(/extraOrgPlacesChanged\./);
            expect(part, `${locale} ${timing} ${interval}: no unfilled placeholder`).not.toMatch(/\{[a-zA-Z]+\}/);
          }
          expect(m.text, `${locale}: names the organisation`).toContain(base.orgName);
          expect(m.text, `${locale}: states both counts`).toMatch(/2[^0-9][\s\S]*1|1[^0-9][\s\S]*2/);
          texts.add(m.text);
          checked += 1;
        }
      }
      expect(texts.size, `${locale}: three timings x two cycles are six different mails`).toBe(6);
    }
    expect(checked, "anti-vacuity: every locale x timing x cycle").toBe(LOCALES.length * 6);
    expect(LOCALES.length).toBe(4);
  });
});

describe("unrecordedRaiseAlertEmail — what staff are told to do, by what Stripe did", () => {
  const ROWS = [
    // Stripe answered the raise, and it was put back: done, but the payer paid for something nothing records.
    ["accepted", true, /put back\. Check the subscription's latest invoice/, /may still apply|could NOT/],
    ["accepted", false, /could NOT be put back/, /may still apply/],
    // Found at Stripe after no answer, and put back.
    ["unknown", true, /put back\. Check the subscription's latest invoice/, /may still apply|could NOT/],
    // Not found at Stripe after no answer: it may still land, so nothing was put back — check Stripe.
    ["unknown", false, /may still apply it, so nothing was put back\. Check Stripe before acting/, /could NOT/],
  ] as const;
  it.each(ROWS)("outcome %s, restored %s", (outcome, restored, says, never) => {
    const mail = unrecordedRaiseAlertEmail({
      source: "attach",
      subscriptionId: "grp_1",
      stripeSubscriptionId: "sub_1",
      orgId: "org_1",
      outcome,
      restored,
    });
    expect(mail.text).toMatch(says);
    expect(mail.text).not.toMatch(never);
    expect(mail.html).toMatch(says);
  });

  // A raise over the cap moved two items. When only one of them went back, "check Stripe" alone shows plausible
  // quantities, so the alert names both items, where each stands now, and what the raise did to it (re-review 2, m-1).
  const alertFor = (items: NonNullable<Parameters<typeof unrecordedRaiseAlertEmail>[0]["items"]>) =>
    unrecordedRaiseAlertEmail({
      source: "extra_org_places",
      subscriptionId: "grp_1",
      stripeSubscriptionId: "sub_1",
      orgId: "org_1",
      outcome: "accepted",
      restored: false,
      items,
    });
  it.each([
    [
      "the rider stayed, so the plan item was left",
      { rider: { from: 0, to: 2, now: 2, back: false }, plan: { from: 14, to: 12, now: 12, back: null } },
      [
        "rider: now 2 (the raise moved it 0 → 2; NOT put back)",
        "plan item: now 12 (the raise moved it 14 → 12; left where the raise put it)",
        /The rider could NOT be put back, so the plan item was left where the raise put it/,
      ],
    ],
    [
      "the rider went back, the plan item did not",
      { rider: { from: 0, to: 2, now: 0, back: true }, plan: { from: 14, to: 12, now: 12, back: false } },
      [
        "rider: now 0 (the raise moved it 0 → 2; put back)",
        "plan item: now 12 (the raise moved it 14 → 12; could NOT be put back)",
        /The rider was put back, but the plan item could NOT be/,
      ],
    ],
    [
      "neither could be read",
      { rider: { from: 0, to: 2, now: null, back: false }, plan: { from: 14, to: 12, now: null, back: null } },
      ["rider: now unknown (", "plan item: now unknown ("],
    ],
  ] as const)("both items of a combined raise are named, with where each stands: %s", (_, items, says) => {
    const mail = alertFor(items);
    let checked = 0;
    for (const s of says) {
      if (typeof s === "string") {
        expect(mail.text).toContain(s);
        expect(mail.html).toContain(escapeHtml(s));
      } else expect(mail.text).toMatch(s);
      checked += 1;
    }
    expect(checked).toBe(says.length);
  });

  it("a raise that moved one item says nothing of a plan item", () => {
    const mail = unrecordedRaiseAlertEmail({
      source: "extra_org_places",
      subscriptionId: "grp_1",
      stripeSubscriptionId: "sub_1",
      orgId: "org_1",
      outcome: "accepted",
      restored: false,
    });
    expect(mail.text).not.toMatch(/plan item/);
  });
});

