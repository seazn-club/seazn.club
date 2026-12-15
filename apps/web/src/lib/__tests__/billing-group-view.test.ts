// The billing-group panel's decisions (V314). This is the copy and the
// arithmetic a payer reads immediately before spending money or giving a
// subscription away, so every branch is pinned here rather than left to a
// screenshot someone remembers to look at.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  attachConfirmKey,
  groupView,
  orgFacts,
  transferConfirmKey,
  transferExplainerKey,
  type ViewGroup,
  type ViewGroupOrg,
  type ViewOffer,
  attachRefusalKey,
} from "@/lib/billing-group-view";
import { AUTHENTICATION_REQUIRED, CARD_DECLINED } from "@/lib/subscription-items";
import { BILLED_NOT_ADDED, CHARGED_NOT_ADDED, PREVIEW_EXPIRED } from "@/server/usecases/billing-groups";
import { planSellsExtraOrg } from "@/lib/org-addon-plans";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

/** All four locales, so a rate claim cannot creep into one of them alone —
 *  which is exactly how a translation gets it wrong (the flat dotted-key dicts
 *  make this a plain lookup). */
const DICTS = { en: uiEn, es: uiEs, fr: uiFr, nl: uiNl };
// The full-bill sentences are plural bases (the cap is quoted: "covers 1 organisation" / "covers 3 organisations"), so each is two keys.
const AT_CAP_FORMS = ["billing.group.atCap.one", "billing.group.atCap.other"];
const AT_CAP_ADD_ON_FORMS = ["billing.group.atCapAddOn.one", "billing.group.atCapAddOn.other"];

const ME = "user-me";

function org(over: Partial<ViewGroupOrg> = {}): ViewGroupOrg {
  const owner_user_id = over.owner_user_id === undefined ? ME : over.owner_user_id;
  const owner_name = over.owner_name === undefined ? "Me" : over.owner_name;
  return {
    id: over.id ?? "org-1",
    name: over.name ?? "Riverside FC",
    slug: over.slug ?? "riverside",
    status: over.status ?? "active",
    owner_user_id,
    owner_name,
    // Unless a test names the owner members, the org has exactly the one `owner_user_id` names (none when that is null).
    owners: over.owners ?? (owner_user_id === null ? [] : [{ id: owner_user_id, name: owner_name }]),
  };
}

function group(over: Partial<ViewGroup> = {}): ViewGroup {
  return {
    id: over.id ?? "grp-1",
    plan_key: over.plan_key ?? "pro",
    status: over.status ?? "active",
    quantity_paid: over.quantity_paid ?? 1,
    max_orgs: over.max_orgs === undefined ? null : over.max_orgs,
    has_live_subscription: over.has_live_subscription ?? true,
    accepts_orgs: over.accepts_orgs ?? true,
    ride_out_available: over.ride_out_available ?? true,
    next_attach_on_paid_place: over.next_attach_on_paid_place ?? false,
    orgs: over.orgs ?? [org()],
  };
}

function offer(over: Partial<ViewOffer> = {}): ViewOffer {
  return {
    setup_intent_id: over.setup_intent_id ?? "seti_1",
    subscription_id: over.subscription_id ?? "grp-1",
    client_secret: over.client_secret ?? null,
    to_user_id: over.to_user_id === undefined ? "user-heir" : over.to_user_id,
    expires_at: over.expires_at ?? null,
    direction: over.direction ?? "made_by_me",
  };
}

function view(groups: ViewGroup[], offers: ViewOffer[] = [], subscriptionId = "grp-1") {
  return groupView({ groups, offers, subscriptionId, currentUserId: ME });
}

describe("orgFacts: the one authority for the organisation numbers", () => {
  // The summary card ("3 of 5 organisations"), the line under the group panel ("2 places left. Need more than 5?") and the panel's own
  // count all read this one function (plan-billing-redesign PR 6, Review Focus 3). The group is the fixture's: three organisations on a
  // bill that holds five, so every expected figure below is that arithmetic and not a read of the function.
  const THREE_OF_FIVE = group({
    plan_key: "pro",
    max_orgs: 5,
    orgs: [org({ id: "a" }), org({ id: "b" }), org({ id: "c" })],
  });

  it("a finite cap above one gives who is on the bill, the places left and the need-more line", () => {
    expect(orgFacts(THREE_OF_FIVE, "pro")).toEqual({
      onBill: 3,
      max: 5,
      placesLeft: 2,
      unlimited: false,
      needMoreLine: "needMore",
    });
  });

  it("a CLOSED bill states who is on it and no cap, no places left and no need-more line", () => {
    // `max_orgs` of a closed bill is the count it already holds (the listing's own rule), never a plan limit. Quoting it read "3 of 3
    // organisations" in the summary and "0 places left. Need more than 3?" under the list, for a bill that cannot take an organisation.
    const closed = group({
      plan_key: "pro",
      accepts_orgs: false,
      has_live_subscription: false,
      max_orgs: 3,
      orgs: [org({ id: "a" }), org({ id: "b" }), org({ id: "c" })],
    });
    expect(orgFacts(closed, "pro")).toEqual({ onBill: 3, max: null, placesLeft: null, unlimited: false, needMoreLine: "none" });
    // The positive pair: the same group, open, is the finite shape (so the above is the flag's doing, not the fixture's).
    expect(orgFacts({ ...closed, accepts_orgs: true, max_orgs: 5 }, "pro")).toMatchObject({ max: 5, placesLeft: 2, needMoreLine: "needMore" });
    // And it stays full for the panel: a closed bill offers no move.
    expect(view([closed])!.atCap).toBe(true);
  });

  it("the panel's own count and its full-bill state come from the same facts for the same group", () => {
    const facts = orgFacts(THREE_OF_FIVE, "pro");
    const v = view([THREE_OF_FIVE])!;
    expect(v.onBill, "the panel counts the bill as the summary does").toBe(facts.onBill);
    expect(v.atCap, "two places left is not full").toBe(false);

    // The same group with two more organisations in it: the facts move, and the panel's full-bill state moves with them.
    const full = group({
      plan_key: "pro",
      max_orgs: 5,
      orgs: ["a", "b", "c", "d", "e"].map((id) => org({ id })),
    });
    const fullFacts = orgFacts(full, "pro");
    expect(fullFacts.placesLeft).toBe(0);
    const fullView = view([full])!;
    expect(fullView.onBill).toBe(fullFacts.onBill);
    expect(fullView.atCap, "no places left is full").toBe(true);
  });
});

describe("the two counts", () => {
  // The single most important property of this panel. Seats paid and orgs on
  // the bill are DIFFERENT numbers, and merging them into "4 of 5" would price
  // a free re-add as a purchase — the opposite of what the customer was told.
  it("keeps seats paid and orgs on the bill as separate numbers", () => {
    const v = view([group({ quantity_paid: 5, orgs: [org({ id: "a" }), org({ id: "b" })] })])!;
    expect(v.onBill).toBe(2);
    expect(v.seatsPaid).toBe(5);
    expect(v.freeSlots).toBe(3);
  });

  it("reports no free slots when the bill is exactly full", () => {
    const v = view([group({ quantity_paid: 2, orgs: [org({ id: "a" }), org({ id: "b" })] })])!;
    expect(v.freeSlots).toBe(0);
  });

  // quantity_paid is only written once Stripe CONFIRMS the item, so a group
  // that has never synced sits at 0 with live orgs on it. That is a real
  // resting state (a failed sync the reconcile sweep will correct), and it must
  // read as "nothing paid ahead", never as free capacity.
  it("treats a never-synced group as having no free slots, not free capacity", () => {
    const v = view([group({ quantity_paid: 0, orgs: [org({ id: "a" })] })])!;
    expect(v.freeSlots).toBe(0);
    expect(attachConfirmKey(v.freeSlots, false)).toBe("billing.group.attach.confirmCharge");
  });

  // An EMPTY group with seats still paid for: every org detached mid-period.
  // The slots remain the customer's until renewal, which is the whole promise
  // behind "removing an org frees a slot you can reuse at no charge".
  it("still counts the paid slots of a group every org has left", () => {
    const v = view([group({ quantity_paid: 3, orgs: [] })])!;
    expect(v.onBill).toBe(0);
    expect(v.freeSlots).toBe(3);
    expect(attachConfirmKey(v.freeSlots, false)).toBe("billing.group.attach.confirmFree");
  });

  // Drift the other way: more live orgs than Stripe has been told about, which
  // is exactly the state the reconcile sweep exists to correct. The panel must
  // not render a NEGATIVE free-slot count while that is being fixed, and must
  // never offer the "costs nothing" copy on the strength of it.
  it("floors free slots at zero when more orgs are live than seats were paid for", () => {
    const v = view([
      group({ quantity_paid: 1, orgs: [org({ id: "a" }), org({ id: "b" }), org({ id: "c" })] }),
    ])!;
    expect(v.freeSlots).toBe(0);
    expect(attachConfirmKey(v.freeSlots, false)).toBe("billing.group.attach.confirmCharge");
  });
});

describe("the cap", () => {
  it("is not at cap below the limit, and is at cap on it", () => {
    expect(view([group({ max_orgs: 3, orgs: [org({ id: "a" }), org({ id: "b" })] })])!.atCap).toBe(
      false,
    );
    expect(
      view([group({ max_orgs: 2, orgs: [org({ id: "a" }), org({ id: "b" })] })])!.atCap,
    ).toBe(true);
  });

  // An org count OVER the cap is reachable: a staff downgrade moves the whole
  // group to a smaller plan without evicting anyone. Reading `> max` instead of
  // `>= max` would then reopen the add control on an over-full bill.
  it("stays at cap when the group is already over it after a downgrade", () => {
    const v = view([
      group({ max_orgs: 1, orgs: [org({ id: "a" }), org({ id: "b" }), org({ id: "c" })] }),
    ])!;
    expect(v.atCap).toBe(true);
  });

  // null is unlimited, not zero. Treating it as a number would make every
  // group at cap and hide the add control from the plans that most need it.
  it("is never at cap when the plan has no limit", () => {
    const v = view([
      group({ max_orgs: null, orgs: Array.from({ length: 40 }, (_, i) => org({ id: `o${i}` })) }),
    ])!;
    expect(v.atCap).toBe(false);
  });

  // A cap of 1 is the Community plan, where a solo org is ALREADY at cap. The
  // add control must be closed, not open with a charge attached.
  it("is at cap for a solo org on a one-org plan", () => {
    expect(view([group({ max_orgs: 1, orgs: [org()] })])!.atCap).toBe(true);
  });

  // The conflict worth being explicit about: a paid slot going spare does NOT
  // buy a way past the plan's cap. The two are independent, and the panel shows
  // the cap message rather than a free-of-charge add it would then have to
  // refuse server-side.
  it("stays at cap even with a paid slot free — a spare seat is not extra capacity", () => {
    const v = view([
      group({ max_orgs: 2, quantity_paid: 5, orgs: [org({ id: "a" }), org({ id: "b" })] }),
    ])!;
    expect(v.atCap).toBe(true);
    expect(v.freeSlots).toBe(3);
  });
});

// A ride-out or comped bill (a paid plan with no Stripe
// subscription) takes no new organisation — the server refuses every attach
// into it with a 409. The panel must not offer a move it would refuse, and it
// must say WHY in the bill's own terms: "This plan covers 1 organisations ...
// Upgrade" would be false twice over for a Pro ride-out.
describe("a bill closed to attach (ride-out or comp)", () => {
  // Another of the payer's groups holds an org that could otherwise move here.
  const elsewhere = group({
    id: "grp-2",
    plan_key: "community",
    has_live_subscription: false,
    max_orgs: 1,
    orgs: [org({ id: "loose", name: "Loose Club" })],
  });

  it("is at cap and reads the courtesy-period sentence, whatever its cap says", () => {
    // max_orgs null on purpose: the closure must come from the server's flag,
    // not from the cap arithmetic happening to line up.
    const v = view([
      group({ plan_key: "pro", has_live_subscription: false, accepts_orgs: false, max_orgs: null }),
      elsewhere,
    ])!;
    // Premise: there IS a candidate to withhold, so atCap is what stops it.
    expect(v.candidates.map((o) => o.id)).toEqual(["loose"]);
    expect(v.atCap).toBe(true);
    expect(v.atCapKey).toBe("billing.group.closed");
    // Still rendered: the payer owns an org they cannot move here, and silence
    // would read as a bug.
    expect(v.hidden).toBe(false);
  });

  it("the same bill with the flag open offers the move", () => {
    const v = view([
      group({ plan_key: "pro", has_live_subscription: true, accepts_orgs: true, max_orgs: 5 }),
      elsewhere,
    ])!;
    expect(v.atCap).toBe(false);
    expect(v.atCapKey).not.toBe("billing.group.closed");
  });

  // A comp over a group that once paid for three seats keeps quantity_paid 3
  // with one org left. The freed-slot line reads "Moving an organisation into
  // one costs nothing" — on a closed bill nothing can move in at all, so it
  // must not be offered. The seat count itself stays (it is a fact).
  it("a closed bill with seats paid ahead offers no free slot, and still shows its seats", () => {
    const paidAhead = { plan_key: "pro", has_live_subscription: false, quantity_paid: 3, max_orgs: 1 };
    const closed = view([group({ ...paidAhead, accepts_orgs: false }), elsewhere])!;
    expect(closed.seatsPaid).toBe(3);
    expect(closed.onBill).toBe(1);
    expect(closed.freeSlots).toBe(0);
    // Positive pair: the same seats on an OPEN bill are two free slots.
    const open = view([group({ ...paidAhead, accepts_orgs: true, max_orgs: 5 }), elsewhere])!;
    expect(open.freeSlots).toBe(2);
  });

  it("names no count and no remedy it cannot keep, in all four locales", () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const text = (DICTS[locale] as Record<string, string>)["billing.group.closed"];
      expect(text, locale).toBeTypeOf("string");
      expect(text.length, locale).toBeGreaterThan(0);
      // No {max}: a closed bill's "cap" is its own count, and quoting it as the
      // plan's coverage is the falsehood this key replaces.
      expect(text, locale).not.toMatch(/\{max\}/);
      // A staff comp can cover several organisations (admin-plan.ts `group_org_count`), so the sentence cannot say the bill is
      // for one organisation.
      expect(text, locale).not.toMatch(/one organisation|una organización|une organisation|één organisatie|courtesy|cortesía|courtoisie|coulance/i);
      checked++;
    }
    expect(checked).toBe(4);
    expect((DICTS.en as Record<string, string>)["billing.group.closed"]).toBe(
      "This bill has no card subscription, so it can't take another organisation.",
    );
  });
});

// WHICH remedy a full bill is told to take (v17 gap #293). One sentence used to
// serve every plan — "Upgrade to cover more" — and the extra-organisation rider
// made it wrong for the plans that sell one: it sends a paying customer to
// change their plan when what they need is a monthly add-on.
describe("the cap's remedy", () => {
  const atCapOn = (over: Partial<ViewGroup>) =>
    view([group({ max_orgs: 1, orgs: [org()], ...over })])!;

  it("points a rider-selling plan at our team (the Contact link below the list), not at an upgrade", () => {
    // Pro alone since entitlements v18 retired Pro Plus; the list is still a
    // loop rather than one call, because the rule is "every plan that sells a
    // rider", not "Pro".
    for (const plan of ["pro"]) {
      const v = atCapOn({ plan_key: plan });
      expect(v.atCap, plan).toBe(true);
      expect(v.atCapKey, plan).toBe("billing.group.atCapAddOn");
    }
  });

  // The discriminator. Without a plan that still reads "upgrade", a function
  // that returned the add-on key unconditionally would pass the test above —
  // and Community would be told to buy a rider it cannot buy.
  it("still tells Community to upgrade, because it sells no rider", () => {
    const v = atCapOn({ plan_key: "community", has_live_subscription: false });
    expect(v.atCap).toBe(true);
    expect(v.atCapKey).toBe("billing.group.atCap");
  });

  // A Pro group with nothing for a recurring item to ride (comped, or a
  // never-paid first invoice) would be told our team can add places to a bill
  // that has no subscription for a recurring item to ride. Same withholding as
  // the create-org picker's link, for the same reason: an offer that dead-ends
  // one screen later is worse than no offer.
  it("withholds the add-on remedy from a paid plan with no live subscription", () => {
    const v = atCapOn({ plan_key: "pro", has_live_subscription: false });
    expect(v.atCapKey).toBe("billing.group.atCap");
  });

  // Pinned against the catalog rather than against the literal ["pro",
  // "pro_plus"]: the day a tier gains or loses its SKU, this decision must move
  // with it and not with a list written in a test.
  it("agrees with the org-addon catalog on every plan it knows", () => {
    for (const plan of ["community", "pro", "pro_plus"]) {
      expect(atCapOn({ plan_key: plan }).atCapKey, plan).toBe(
        planSellsExtraOrg(plan) ? "billing.group.atCapAddOn" : "billing.group.atCap",
      );
    }
  });
});

// Neither sentence may state a RATE. The plan's per-organisation tier and the
// rider SKU agree monthly and diverge ~37% annually, so any figure here is
// false for somebody — the staff screen that sets the places, which knows the
// currency and reads the SKU, is the only surface that quotes one. (extra-org-price-parity.test.ts
// keeps the registry of copy that DOES state the rate; this must stay off it.)
describe("the cap copy quotes no price", () => {
  it("names the remedy and the cadence, and no rate", () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const dict = DICTS[locale] as Record<string, string>;
      for (const key of [...AT_CAP_FORMS, ...AT_CAP_ADD_ON_FORMS]) {
        const copy = dict[key]!;
        expect(copy, `${locale}/${key}`).toBeTruthy();
        expect(copy, `${locale}/${key} must not quote a figure`).not.toMatch(
          /[$£€]\s?\d|\d+\s?(?:%|USD|EUR|GBP)|half|mitad|moitié|helft/i,
        );
        checked++;
      }
    }
    expect(checked, "anti-vacuity: both plural forms of both sentences, in all four locales").toBe(4 * 4);
  });

  // The extra place bills on the SAME cycle as the plan —
  // monthly on a monthly bill, yearly on a yearly one. The copy cannot know
  // which (the view has no interval), so it must state the rule, and a fixed
  // cadence is false for one of the two. Checked per cadence: neither copy may
  // name the OTHER one's period, so the old "billed monthly" reds the yearly
  // case. The extra-organisation tip makes the same claim and is held to it.
  it("names the plan's own cycle for the extra place, true on a monthly AND a yearly bill", () => {
    const SAME_CYCLE: Record<string, RegExp> = {
      en: /same billing cycle as your plan/,
      es: /mismo ciclo de facturación que tu plan/,
      fr: /au même rythme que votre (formule|forfait)/,
      nl: /dezelfde factuurcyclus als je abonnement/,
    };
    const NAMES_PERIOD: Record<"month" | "year", RegExp> = {
      month: /month|\bmes\b|mensual|mois|mensuel|maand/i,
      year: /year|annual|\baño\b|anual|annuel|jaar/i,
    };
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const dict = DICTS[locale] as Record<string, string>;
      for (const key of [...AT_CAP_ADD_ON_FORMS, "tips.billing.addons.extra-org.body"]) {
        const copy = dict[key]!;
        expect(copy, `${locale}/${key} states the plan's cycle`).toMatch(SAME_CYCLE[locale]!);
        for (const cadence of ["month", "year"] as const) {
          const other = cadence === "month" ? "year" : "month";
          expect(copy, `${locale}/${key} on a ${cadence}ly bill names a ${other}ly charge`).not.toMatch(
            NAMES_PERIOD[other],
          );
          checked++;
        }
      }
    }
    expect(checked).toBe(4 * 3 * 2);
  });

  // The bill-full line renders on Plan & Billing itself, directly above the "Need more than {max}? Contact us" line that the page
  // draws under the list whenever this key is chosen. So the sentence names no page: it points at the link below it, by the
  // label that link carries in the same locale (R4: the one place "Contact us" is the wording, not "Plan & Billing").
  it("points at the Contact link below it, in the words that link carries in each locale", () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const dict = DICTS[locale] as Record<string, string>;
      const contact = dict["billing.group.contactUs"]!;
      expect(contact, `${locale} has the Contact label`).toBeTruthy();
      for (const key of AT_CAP_ADD_ON_FORMS) {
        expect(dict[key], `${locale}/${key} names the Contact link`).toContain(contact);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: both plural forms of all four locales were read").toBe(4 * 2);
  });

  // Extra organisation places are staff-only:
  // the full-bill line and the tip name our team and sell nothing, in every
  // locale. Checked per locale against that locale's own purchase verb — an
  // English-only regex would pass a Spanish "compra" untouched.
  it("sells no extra organisation, in any locale (staff-only)", () => {
    const BUY: Record<string, RegExp> = {
      en: /\bbuy\b|\bpurchase/i,
      es: /\bcompr/i,
      fr: /\bachet/i,
      nl: /\bkoop\b|\bkopen\b/i,
    };
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const dict = DICTS[locale] as Record<string, string>;
      for (const key of [
        ...AT_CAP_ADD_ON_FORMS,
        "tips.billing.addons.extra-org.title",
        "tips.billing.addons.extra-org.body",
      ]) {
        expect(dict[key], `${locale}/${key}`).toBeTruthy();
        expect(dict[key], `${locale}/${key} sells a place`).not.toMatch(BUY[locale]!);
        checked++;
      }
    }
    expect(checked).toBe(4 * 4);
  });

  // Two e2e specs (billing-groups.spec.ts and billing-groups-journey.spec.ts)
  // assert the FULL-bill line by this clause, on a Pro fixture that now renders
  // the add-on variant. Both English strings therefore have to keep it, or a
  // copy edit here reds a Playwright run nobody is watching at the time.
  it("keeps the clause the e2e specs match, in BOTH English variants", () => {
    for (const key of ["billing.group.atCap.other", "billing.group.atCapAddOn.other"]) {
      expect((uiEn as Record<string, string>)[key], key).toContain(
        "organisations, and they are all in use",
      );
    }
  });

  // "This plan covers 1 organisations" is what the one sentence said to a plan whose cap is one (Community's). The cap-quoting sentences
  // are plural bases now, chosen by the cap: every locale carries both forms, they differ, and both quote the cap.
  it("reads right for a cap of one and a cap of two, in every locale", () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const dict = DICTS[locale] as Record<string, string>;
      for (const base of ["billing.group.atCap", "billing.group.atCapAddOn"]) {
        const one = dict[`${base}.one`];
        const other = dict[`${base}.other`];
        expect(one, `${locale}/${base}.one`).toBeTruthy();
        expect(other, `${locale}/${base}.other`).toBeTruthy();
        expect(one, `${locale}/${base}: the singular form differs from the plural`).not.toBe(other);
        expect(one, `${locale}/${base}.one quotes the cap`).toContain("{max}");
        expect(other, `${locale}/${base}.other quotes the cap`).toContain("{max}");
        checked += 2;
      }
    }
    expect(checked).toBe(4 * 2 * 2);
    // The English rulebook: one noun, no "all". The cap of two keeps its plural.
    const en = DICTS.en as Record<string, string>;
    expect(en["billing.group.atCap.one"]).toMatch(/covers \{max\} organisation,/);
    expect(en["billing.group.atCapAddOn.one"]).toMatch(/covers \{max\} organisation,/);
    expect(en["billing.group.atCap.other"]).toMatch(/covers \{max\} organisations,/);
  });
});

// A group an org can actually move OUT of: Community, nothing live to refund.
// `group()` defaults to a live subscription, which is the payer's OWN bill —
// a source group that looks like that is one attach would refuse.
function communityGroup(over: Partial<ViewGroup> = {}): ViewGroup {
  return group({ plan_key: "community", has_live_subscription: false, ...over });
}

describe("candidates to add", () => {
  it("offers the orgs in the payer's other groups, and never one already on this bill", () => {
    const v = view([
      group({ id: "grp-1", orgs: [org({ id: "here" })] }),
      communityGroup({ id: "grp-2", orgs: [org({ id: "there", name: "Northside" })] }),
    ])!;
    expect(v.candidates.map((c) => c.id)).toEqual(["there"]);
    // The source group travels with the candidate — the panel needs it, and it
    // is where a wrong `from` would silently attach the wrong org.
    expect(v.candidates[0].from.id).toBe("grp-2");
  });

  it("has none when the payer owns only this one group", () => {
    expect(view([group()])!.candidates).toEqual([]);
  });

  // A payer with several groups is the normal shape AFTER a detach, so the
  // flatten across groups is not an edge case — and each candidate has to keep
  // its own source group, since attach is called with it.
  it("flattens every org across every other group, each keeping its own source", () => {
    const v = view([
      group({ id: "grp-1", orgs: [org({ id: "here" })] }),
      communityGroup({ id: "grp-2", orgs: [org({ id: "a" }), org({ id: "b" })] }),
      communityGroup({ id: "grp-3", orgs: [org({ id: "c" })] }),
    ])!;
    expect(v.candidates.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(v.candidates.map((c) => c.from.id)).toEqual(["grp-2", "grp-2", "grp-3"]);
  });

  // attachOrgToGroup refuses an org that still pays for a live subscription
  // (409): Stripe cannot move credit between customers, and refunding an annual
  // plan mid-term could be $130+. Offering it anyway meant the payer agreed to
  // "your bill goes up by half your plan's rate — charged now" and THEN got an
  // error, which is the worst possible order for those two events.
  it("does not offer an organisation that still pays for its own subscription", () => {
    const v = view([
      group({ id: "grp-1", orgs: [org({ id: "here" })] }),
      group({ id: "grp-2", has_live_subscription: true, orgs: [org({ id: "paying" })] }),
    ])!;
    expect(v.candidates).toEqual([]);
    expect(v.blocked.map((b) => b.id)).toEqual(["paying"]);
  });

  it("splits a mixed set, offering only the ones that can actually move", () => {
    const v = view([
      group({ id: "grp-1", orgs: [org({ id: "here" })] }),
      communityGroup({ id: "grp-2", orgs: [org({ id: "free" })] }),
      group({ id: "grp-3", has_live_subscription: true, orgs: [org({ id: "paying" })] }),
    ])!;
    expect(v.candidates.map((c) => c.id)).toEqual(["free"]);
    expect(v.blocked.map((b) => b.id)).toEqual(["paying"]);
  });

  // A cancelled group keeps its Stripe id for ever, so presence is not
  // liveness. Its orgs are billing nothing and CAN move.
  it("offers an org whose old group is cancelled, not merely present in Stripe", () => {
    const v = view([
      group({ id: "grp-1", orgs: [org({ id: "here" })] }),
      group({
        id: "grp-2",
        status: "canceled",
        has_live_subscription: false,
        orgs: [org({ id: "lapsed" })],
      }),
    ])!;
    expect(v.candidates.map((c) => c.id)).toEqual(["lapsed"]);
    expect(v.blocked).toEqual([]);
  });

  // The panel must not vanish on the one payer who most needs the explanation:
  // a solo bill whose only other org is blocked has no candidates, no freed
  // slots and no offers, which is precisely the old `hidden` predicate.
  it("stays visible for a solo bill whose only other organisation is blocked", () => {
    const v = view([
      group({ id: "grp-1", quantity_paid: 1, orgs: [org({ id: "here" })] }),
      group({ id: "grp-2", has_live_subscription: true, orgs: [org({ id: "paying" })] }),
    ])!;
    expect(v.hidden).toBe(false);
  });

  // An empty group of the payer's own — every org detached, subscription not
  // yet cancelled. It contributes no candidates and must not produce an
  // undefined entry in the picker.
  it("contributes nothing from an empty other group", () => {
    const v = view([
      group({ id: "grp-1", orgs: [org({ id: "here" })] }),
      group({ id: "grp-2", orgs: [] }),
    ])!;
    expect(v.candidates).toEqual([]);
  });
});

describe("who the bill can be handed to", () => {
  it("lists the owners of the orgs on the bill, excluding the payer themselves", () => {
    // A self-transfer 400s server-side; offering it would be a control that
    // exists only to fail.
    const v = view([
      group({
        orgs: [
          org({ id: "a", owner_user_id: ME, owner_name: "Me" }),
          org({ id: "b", name: "Northside", owner_user_id: "u2", owner_name: "Sam" }),
        ],
      }),
    ])!;
    expect(v.recipients).toEqual([{ id: "u2", name: "Sam", via: "Northside" }]);
  });

  // THE REPORTED DEFECT (naive walk N9): the payer made a teammate an Owner from the Team tab and "Hand this bill" still offered
  // nobody. The listing carried ONE owner per organisation (the oldest, who is the payer when they made the club), and the payer is
  // skipped as a self-transfer. Every owner member of an organisation on the bill is a candidate, however they became one.
  it("offers a second owner of an organisation, not only its oldest owner", () => {
    const v = view([
      group({
        orgs: [
          org({
            id: "a",
            name: "Riverside",
            owner_user_id: ME,
            owner_name: "Me",
            owners: [
              { id: ME, name: "Me" },
              { id: "u2", name: "Alex" },
            ],
          }),
        ],
      }),
    ])!;
    expect(v.recipients).toEqual([{ id: "u2", name: "Alex", via: "Riverside" }]);
  });

  it("counts one person owning three clubs as ONE recipient", () => {
    const v = view([
      group({
        orgs: [
          org({ id: "a", name: "A", owner_user_id: "u2", owner_name: "Sam" }),
          org({ id: "b", name: "B", owner_user_id: "u2", owner_name: "Sam" }),
          org({ id: "c", name: "C", owner_user_id: "u2", owner_name: "Sam" }),
        ],
      }),
    ])!;
    expect(v.recipients).toHaveLength(1);
    // First org wins the "via" label, matching the list order the payer sees.
    expect(v.recipients[0].via).toBe("A");
  });

  // An org whose owner member has left still BILLS and still shows in the list;
  // it simply cannot receive the group. Including it would put an undeletable
  // null-id button in the picker.
  it("skips an org that has lost its owner member", () => {
    const v = view([
      group({
        orgs: [
          org({ id: "a" }),
          org({ id: "b", owner_user_id: null, owner_name: null }),
        ],
      }),
    ])!;
    expect(v.recipients).toEqual([]);
  });

  // A missing display name must not remove someone from the picker — the panel
  // has its own fallback label. Dropping them would make the bill
  // untransferable for a data reason the payer cannot see or fix.
  it("keeps a recipient whose display name is missing", () => {
    const v = view([
      group({
        orgs: [
          org({ id: "a" }),
          org({ id: "b", name: "Northside", owner_user_id: "u2", owner_name: null }),
        ],
      }),
    ])!;
    expect(v.recipients).toEqual([{ id: "u2", name: null, via: "Northside" }]);
  });

  // The payer owns every org on the bill: there is genuinely nobody to hand it
  // to. The panel shows the "invite them first" empty state rather than an
  // empty picker, so this must be an empty list and not a near-miss.
  it("has nobody to offer to when the payer owns every org on the bill", () => {
    const v = view([
      group({ orgs: [org({ id: "a" }), org({ id: "b" }), org({ id: "c" })] }),
    ])!;
    expect(v.recipients).toEqual([]);
  });

  // Suspension is MODERATION, not billing: the slot is still paid for and the
  // org still bills. Its owner stays a valid recipient — dropping them would
  // make a bill untransferable because one club was suspended.
  it("keeps the owner of a suspended org as a recipient", () => {
    const v = view([
      group({
        orgs: [
          org({ id: "a" }),
          org({
            id: "b",
            name: "Northside",
            status: "suspended",
            owner_user_id: "u2",
            owner_name: "Sam",
          }),
        ],
      }),
    ])!;
    expect(v.recipients).toEqual([{ id: "u2", name: "Sam", via: "Northside" }]);
  });

  // Two different people, both eligible: the picker must offer both, and the
  // `via` label is what tells them apart.
  it("offers two distinct owners separately", () => {
    const v = view([
      group({
        orgs: [
          org({ id: "a" }),
          org({ id: "b", name: "Northside", owner_user_id: "u2", owner_name: "Sam" }),
          org({ id: "c", name: "Eastvale", owner_user_id: "u3", owner_name: "Sam" }),
        ],
      }),
    ])!;
    expect(v.recipients).toEqual([
      { id: "u2", name: "Sam", via: "Northside" },
      { id: "u3", name: "Sam", via: "Eastvale" },
    ]);
  });
});

describe("outstanding offers", () => {
  it("shows only the offers this payer made on THIS group", () => {
    const v = view(
      [group({ id: "grp-1", orgs: [org({ id: "a" }), org({ id: "b" })] })],
      [
        offer({ setup_intent_id: "mine", subscription_id: "grp-1", direction: "made_by_me" }),
        // Another group of the payer's — belongs on that group's panel, not here.
        offer({ setup_intent_id: "other-group", subscription_id: "grp-9" }),
        // An offer made TO this user is somebody else's group being handed over;
        // rendering it here would put a Withdraw button on an offer they cannot
        // withdraw.
        offer({ setup_intent_id: "incoming", subscription_id: "grp-1", direction: "made_to_me" }),
      ],
    )!;
    expect(v.outgoing.map((o) => o.setup_intent_id)).toEqual(["mine"]);
    // The incoming offer is surfaced separately (its own accept UI), for ANY
    // group — the recipient does not own the group being handed to them.
    expect(v.incoming.map((o) => o.setup_intent_id)).toEqual(["incoming"]);
  });

  it("stays visible for a solo bill that has ONLY an incoming offer", () => {
    // A user with a lone Community org gets offered someone else's bill: no
    // orgs to add, no outgoing offer, but the panel must still render so they
    // can accept it.
    const v = view(
      [group({ id: "grp-1", quantity_paid: 1, orgs: [org({ id: "solo" })] })],
      [offer({ setup_intent_id: "in", subscription_id: "grp-9", direction: "made_to_me" })],
    )!;
    expect(v.hidden).toBe(false);
    expect(v.incoming).toHaveLength(1);
  });

  it("has none when the payer has made no offer", () => {
    expect(view([group({ orgs: [org({ id: "a" }), org({ id: "b" })] })], [])!.outgoing).toEqual([]);
  });

  // V311's partial unique index allows at most one PENDING offer per group, so
  // this should not happen — but the view is a renderer, not the invariant. If
  // the database is ever wrong, showing both withdrawable is the recoverable
  // outcome; silently rendering one leaves a live claim the payer cannot see.
  it("renders every outgoing offer it is given rather than assuming there is one", () => {
    const v = view(
      [group({ orgs: [org({ id: "a" }), org({ id: "b" })] })],
      [offer({ setup_intent_id: "one" }), offer({ setup_intent_id: "two" })],
    )!;
    expect(v.outgoing.map((o) => o.setup_intent_id)).toEqual(["one", "two"]);
  });

  // The recipient left the group after being offered it. The offer row survives
  // (it references users, not membership), so it stays withdrawable — the panel
  // falls back to a generic name. The view's job is to keep the offer, not to
  // drop it for want of a label.
  it("keeps an offer whose recipient is no longer among the group's owners", () => {
    const v = view(
      [group({ orgs: [org({ id: "a" }), org({ id: "b" })] })],
      [offer({ to_user_id: "u-departed" })],
    )!;
    expect(v.outgoing).toHaveLength(1);
    expect(v.recipients.map((r) => r.id)).not.toContain("u-departed");
  });
});

describe("when the panel hides itself", () => {
  // A panel saying "On this bill: 1" on every Community account is noise.
  it("hides for a solo org with nothing paid ahead and nothing to add", () => {
    expect(view([group({ quantity_paid: 1, orgs: [org()] })])!.hidden).toBe(true);
  });

  it("appears once a second org is on the bill", () => {
    expect(
      view([group({ quantity_paid: 2, orgs: [org({ id: "a" }), org({ id: "b" })] })])!.hidden,
    ).toBe(false);
  });

  it("appears for a solo org with a paid slot going spare — that slot is the story", () => {
    expect(view([group({ quantity_paid: 3, orgs: [org()] })])!.hidden).toBe(false);
  });

  it("appears for a solo org when the payer has another org they could move in", () => {
    expect(
      view([
        group({ id: "grp-1", orgs: [org({ id: "a" })] }),
        group({ id: "grp-2", orgs: [org({ id: "b" })] }),
      ])!.hidden,
    ).toBe(false);
  });

  // The one that is easy to get wrong. An outstanding offer is a LIVE CLAIM on
  // the subscription, so it must stay withdrawable even on a group of one —
  // otherwise the payer has given someone a seven-day claim on their bill with
  // no way to take it back.
  it("appears for a solo org with an outstanding offer, so it can be withdrawn", () => {
    const v = view([group({ quantity_paid: 1, orgs: [org()] })], [offer()])!;
    expect(v.hidden).toBe(false);
    expect(v.outgoing).toHaveLength(1);
  });

  // An empty group with nothing paid ahead and nothing to move in: the
  // subscription is on its way out. Nothing useful to say, so nothing shown.
  it("hides an empty group with no paid slots and no offer", () => {
    expect(view([group({ quantity_paid: 0, orgs: [] })])!.hidden).toBe(true);
  });

  it("appears for an empty group that still has paid slots to reuse", () => {
    expect(view([group({ quantity_paid: 2, orgs: [] })])!.hidden).toBe(false);
  });

  it("returns null when the named group is not one of the payer's", () => {
    expect(view([group({ id: "grp-1" })], [], "grp-not-mine")).toBeNull();
  });

  // Distinct from `hidden`: an absent group means the caller was pointed at a
  // bill that is not the payer's, which is a routing accident rather than a
  // state to explain. Conflating the two would render an empty panel there.
  it("returns null rather than a hidden view when there are no groups at all", () => {
    expect(view([], [])).toBeNull();
  });
});

describe("what the confirm dialog promises", () => {
  it("says an attach is free only when a paid slot is actually free", () => {
    expect(attachConfirmKey(1, false)).toBe("billing.group.attach.confirmFree");
    expect(attachConfirmKey(0, false)).toBe("billing.group.attach.confirmCharge");
    // THE TRIAL PATH, which `freeSlots` cannot see (v17 gap #299 round 4).
    // syncGroupQuantity freezes quantity_paid while trialing, so freeSlots is 0
    // and the two-way version handed a trialing payer the CHARGED body while
    // nothing was being prorated at all.
    expect(attachConfirmKey(0, true)).toBe("billing.group.attach.confirmTrial");
    // …and a trialing group that also has a freed slot is still on the trial
    // path: the trial is the more specific truth, so it is checked first.
    expect(attachConfirmKey(2, true)).toBe("billing.group.attach.confirmTrial");
  });

  // This pair has been wrong once. With no live subscription there is nothing
  // to bill, so the handover is IMMEDIATE — promising "nothing changes until
  // they add a card, and you can withdraw at any time" would be a lie told to
  // the payer in the moment they lose the group.
  it("does not promise a two-phase handover when the transfer is immediate", () => {
    expect(transferConfirmKey(true)).toBe("billing.group.transfer.confirmBody");
    expect(transferConfirmKey(false)).toBe("billing.group.transfer.confirmBodyImmediate");
  });

  it("matches the picker's explainer to the same two cases", () => {
    expect(transferExplainerKey(true)).toBe("billing.group.transfer.explainer");
    expect(transferExplainerKey(false)).toBe("billing.group.transfer.explainerImmediate");
  });

  // The explainer and the confirm body must never disagree: reading "they must
  // add a card first" and then confirming a dialog that hands the group over on
  // the spot is worse than either message alone being wrong.
  it("never pairs the immediate explainer with the two-phase confirm body", () => {
    for (const hasLive of [true, false]) {
      const immediateExplainer = transferExplainerKey(hasLive).endsWith("Immediate");
      const immediateBody = transferConfirmKey(hasLive).endsWith("Immediate");
      expect(immediateExplainer).toBe(immediateBody);
    }
  });
});

// A source scan, kept alongside the RENDER test in
// `components/__tests__/billing-group-at-cap.test.tsx` rather than instead of
// it. This one earns its place by pinning the SHAPE — no message key named in
// the markup — so a future branch that reintroduces a literal for some other
// state is caught even where no render test covers that state. Same idiom as
// `app/__tests__/pass-entry-points.test.ts`.
describe("the panel renders the key this module chose", () => {
  const panel = () =>
    readFileSync(
      join(import.meta.dirname, "..", "..", "components", "billing-group-panel.tsx"),
      "utf8",
    );

  it("passes atCapKey through instead of naming a message key itself", () => {
    const src = panel();
    expect(src).toContain("atCapKey");
    expect(src).toMatch(/msgPlural\(atCapKey,\s*group\.max_orgs\s*\?\?\s*0,\s*\{\s*max:/);
    // The literal is what would make the split cosmetic: a hardcoded
    // "billing.group.atCap" renders the upgrade sentence to a Pro payer no
    // matter what groupView decided. Comments are exempt (the panel explains
    // the split in one), so only a QUOTED occurrence counts.
    expect(src).not.toMatch(/["'`]billing\.group\.atCap/);
  });
});

// The attach refusals whose machine code the payer reads in their own language
// (the dialog and the create-org form both go through attachRefusalKey). The
// codes are the SERVER's constants, so a renamed code reds here instead of
// silently falling back to the server's English.
describe("attachRefusalKey", () => {
  const rows: [code: string, key: string][] = [
    [CARD_DECLINED, "billing.cardDeclined"],
    [AUTHENTICATION_REQUIRED, "billing.authenticationRequired"],
    [PREVIEW_EXPIRED, "billing.group.attach.previewExpired"],
    [CHARGED_NOT_ADDED, "billing.group.attach.chargedNotAdded"],
    [BILLED_NOT_ADDED, "billing.group.attach.billedNotAdded"],
  ];
  it("maps every server code to its sentence, in all four locales", () => {
    let checked = 0;
    for (const [code, key] of rows) {
      expect(attachRefusalKey(code), code).toBe(key);
      for (const [locale, dict] of [["en", uiEn], ["es", uiEs], ["fr", uiFr], ["nl", uiNl]] as const) {
        const text = (dict as Record<string, string>)[key];
        expect(text, `${locale} ${key}`).toBeTruthy();
        if (locale !== "en") expect(text, `${locale} ${key} is translated`).not.toBe((uiEn as Record<string, string>)[key]);
      }
      checked++;
    }
    expect(checked).toBe(5);
    expect(new Set(rows.map((r) => r[0])).size).toBe(rows.length);
  });
  it("leaves every other code, and none, to the server's own reason", () => {
    for (const code of [undefined, "", "toString", "constructor", "something_else", "CARD_DECLINED"])
      expect(attachRefusalKey(code), String(code)).toBeNull();
  });
  it("a bank asking to confirm the payment is not called a declined card (D9-3)", () => {
    const en = uiEn as Record<string, string>;
    expect(en["billing.authenticationRequired"]).toBe(
      "Your bank asked to confirm this payment. Nothing was charged and the organisation was not added. Confirm payments are possible from this device, or use another card, then try again.",
    );
    expect(en["billing.authenticationRequired"]).not.toMatch(/declined/i);
  });
  it("the charged sentence says the card was charged and a re-add is free; the monthly one names the invoice and not a card", () => {
    const en = uiEn as Record<string, string>;
    expect(en["billing.group.attach.chargedNotAdded"]).toBe(
      "Your card was charged, but the organisation was not added. Add it again: there is no further charge.",
    );
    expect(en["billing.group.attach.billedNotAdded"]).toMatch(/next invoice/);
    expect(en["billing.group.attach.billedNotAdded"]).not.toMatch(/card/i);
  });
});
