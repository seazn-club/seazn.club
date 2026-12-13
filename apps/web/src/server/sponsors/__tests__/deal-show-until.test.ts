// "Show until" meets a sponsor deal (#141, #238; controller ruling on review finding I1). A date the club set before a deal would
// keep a sponsor who has just paid off the public pages. So when a deal GOES live, the sponsor's date is cleared if it has already
// passed (the organisation's zone) or falls before the deal's own last day. A later date, or a future one on an open-ended deal,
// stays. A date the club sets AFTER the deal is live is the club's, whatever applies the deal again.
//
// Every case runs the REAL producers (createDeal, markDealPaid, approveDeal, endDealNow, patchSponsor) on a real database: a deal
// goes live in four different places, and only one of them is apply's own promotion.
//
// Expected values are the ruling's, typed below as `stays` / `cleared`; nothing is read back from the code under test.
// Another sport: not applicable (a deal reads no sport).
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
// No case here is online: a Stripe or mail call would be a bug, and fails loudly.
vi.mock("@/lib/stripe", () => ({ getStripe: () => { throw new Error("no case here reaches Stripe"); } }));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: async () => ({ ok: true, providerId: "none" }) }));

import { sql } from "@/lib/db";
import { dayKeyInZone } from "@/lib/matches-hub";
import { approveDeal, createDeal, endDealNow, markDealPaid } from "@/server/usecases/sponsor-deals";
import { patchSponsor, resolveSponsors } from "@/server/usecases/sponsors";
import { cleanUp, dealInput, rigOrg, rigPackage, rigSponsor, type RigOrg } from "./_invoice-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const ORIGIN = "https://show-until.test";

afterAll(async () => {
  if (HAS_DB) await cleanUp();
});

/** `days` from today, as a calendar day in `zone`. */
const day = (days: number, zone = "UTC"): string =>
  dayKeyInZone(new Date(Date.now() + days * 86_400_000).toISOString(), zone)!;

interface Case {
  label: string;
  /** The date on the sponsor before the deal goes live. */
  showUntil: string | null;
  /** The deal's "Ends on" day; null is open-ended. */
  endsOn: string | null;
  want: "stays" | "cleared";
}
const CASES: Case[] = [
  { label: "passed, open-ended deal", showUntil: day(-2), endsOn: null, want: "cleared" },
  { label: "passed, dated deal", showUntil: day(-2), endsOn: day(30), want: "cleared" },
  { label: "future, but before the deal's end", showUntil: day(10), endsOn: day(30), want: "cleared" },
  { label: "the deal's own last day", showUntil: day(30), endsOn: day(30), want: "stays" },
  { label: "after the deal's end", showUntil: day(60), endsOn: day(30), want: "stays" },
  { label: "future, open-ended deal", showUntil: day(10), endsOn: null, want: "stays" },
  { label: "no date", showUntil: null, endsOn: day(30), want: "stays" },
];

const setDate = (sponsorId: string, value: string | null) => sql`update sponsors set show_until = ${value} where id = ${sponsorId}`;
const dateOf = async (sponsorId: string): Promise<string | null> =>
  (await sql<{ show_until: string | null }[]>`select show_until from sponsors where id = ${sponsorId}`)[0]!.show_until;
const statusOf = async (dealId: string): Promise<string> =>
  (await sql<{ deal_status: string }[]>`select deal_status from sponsor_orders where id = ${dealId}`)[0]!.deal_status;
const listed = async (orgId: string): Promise<string[]> => (await resolveSponsors(orgId)).map((s) => s.id);

/** The four places a deal goes live, each as its real producer. Every one returns the live deal's id. `before` sets the date
 *  while the deal is still waiting (or, for an immediate deal, before it is made). */
const PATHS: { name: string; run: (o: RigOrg, pkg: string, sponsorId: string, endsOn: string | null, before: () => Promise<unknown>) => Promise<string> }[] = [
  {
    name: "an immediate deal (createDeal)",
    async run(o, pkg, sponsorId, endsOn, before) {
      await before();
      const made = await createDeal(o.auth, sponsorId, dealInput(pkg, { payment_method: "complimentary", ends_on: endsOn }), ORIGIN);
      return made.deal.id;
    },
  },
  {
    name: "a payment recorded by hand (markDealPaid)",
    async run(o, pkg, sponsorId, endsOn, before) {
      const made = await createDeal(o.auth, sponsorId, dealInput(pkg, { payment_method: "offline", go_live: "on_payment", ends_on: endsOn }), ORIGIN);
      expect(await statusOf(made.deal.id), "premise: waiting for the money").toBe("awaiting_payment");
      await before();
      await markDealPaid(o.auth, made.deal.id);
      return made.deal.id;
    },
  },
  {
    name: "an approval (approveDeal)",
    async run(o, pkg, sponsorId, endsOn, before) {
      const made = await createDeal(o.auth, sponsorId, dealInput(pkg, { payment_method: "complimentary", go_live: "on_approval", ends_on: endsOn }), ORIGIN);
      expect(await statusOf(made.deal.id), "premise: waiting for the club").toBe("awaiting_approval");
      await before();
      await approveDeal(o.auth, made.deal.id);
      return made.deal.id;
    },
  },
  {
    name: "the queue's promotion (endDealNow on the deal ahead)",
    async run(o, pkg, sponsorId, endsOn, before) {
      const ahead = await createDeal(o.auth, sponsorId, dealInput(pkg, { payment_method: "complimentary" }), ORIGIN);
      const queued = await createDeal(o.auth, sponsorId, dealInput(pkg, { payment_method: "complimentary", ends_on: endsOn }), ORIGIN);
      expect(await statusOf(queued.deal.id), "premise: queued behind the live deal").toBe("scheduled");
      await before();
      await endDealNow(o.auth, ahead.deal.id);
      return queued.deal.id;
    },
  },
];

describe.skipIf(!HAS_DB)("a deal going live clears a Show-until date that would cut it short", () => {
  for (const path of PATHS) {
    it(`${path.name}: the date is cleared or kept by the rule (7 checked)`, async () => {
      const o = await rigOrg();
      const pkg = await rigPackage(o);
      let checked = 0;
      for (const c of CASES) {
        const sponsor = await rigSponsor(o);
        const dealId = await path.run(o, pkg.id, sponsor.id, c.endsOn, () => setDate(sponsor.id, c.showUntil));
        expect(await statusOf(dealId), `${c.label}: premise: the deal is live`).toBe("live");
        expect(await dateOf(sponsor.id), c.label).toBe(c.want === "cleared" ? null : c.showUntil);
        checked++;
      }
      expect(checked).toBe(CASES.length);
      expect(checked).toBe(7);
    });
  }

  it("the sponsor is back on the public read once the deal is live", async () => {
    const o = await rigOrg();
    const pkg = await rigPackage(o);
    const sponsor = await rigSponsor(o);
    await setDate(sponsor.id, day(-2));
    expect(await listed(o.orgId), "premise: the passed date hides it").not.toContain(sponsor.id);
    await createDeal(o.auth, sponsor.id, dealInput(pkg.id, { payment_method: "complimentary" }), ORIGIN);
    expect(await listed(o.orgId)).toContain(sponsor.id);
  });

  it("a date the club sets AFTER the deal is live survives the deal being applied again (a late payment on a live deal; 2 checked)", async () => {
    const o = await rigOrg();
    const pkg = await rigPackage(o);
    let checked = 0;
    // Both would be cleared on go-live: the passed one, and the one before the deal's end.
    for (const later of [day(-2), day(10)]) {
      const sponsor = await rigSponsor(o);
      const made = await createDeal(o.auth, sponsor.id, dealInput(pkg.id, { payment_method: "offline", go_live: "immediate", ends_on: day(30) }), ORIGIN);
      expect(await statusOf(made.deal.id), "premise: live, not yet paid").toBe("live");
      await patchSponsor(o.auth, sponsor.id, { show_until: later });
      await markDealPaid(o.auth, made.deal.id);
      expect(await statusOf(made.deal.id), "premise: still the live deal").toBe("live");
      expect(await dateOf(sponsor.id), later).toBe(later);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a deal that only WAITS changes nothing: the date is cleared when it goes live, not when it is made", async () => {
    const o = await rigOrg();
    const pkg = await rigPackage(o);
    const sponsor = await rigSponsor(o);
    await setDate(sponsor.id, day(-2));
    const made = await createDeal(o.auth, sponsor.id, dealInput(pkg.id, { payment_method: "offline", go_live: "on_payment" }), ORIGIN);
    expect(await statusOf(made.deal.id)).toBe("awaiting_payment");
    expect(await dateOf(sponsor.id)).toBe(day(-2));
  });

  // The two zones are 25 hours apart, so "today in Pago Pago" is already yesterday in Kiritimati at any hour: a rule read in UTC
  // answers one of these two wrongly whenever it runs.
  it("\"passed\" is the organisation's day: today in Pago Pago stays there and is cleared in Kiritimati (2 checked)", async () => {
    const pagoToday = day(0, "Pacific/Pago_Pago");
    let checked = 0;
    for (const [zone, want] of [["Pacific/Pago_Pago", pagoToday], ["Pacific/Kiritimati", null]] as const) {
      const o = await rigOrg({ timezone: zone });
      const pkg = await rigPackage(o);
      const sponsor = await rigSponsor(o);
      await setDate(sponsor.id, pagoToday);
      await createDeal(o.auth, sponsor.id, dealInput(pkg.id, { payment_method: "complimentary" }), ORIGIN);
      expect(await dateOf(sponsor.id), zone).toBe(want);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the deal's last day is read in the organisation's zone: a date equal to it stays, the day before is cleared (4 checked)", async () => {
    let checked = 0;
    for (const zone of ["Pacific/Pago_Pago", "Pacific/Kiritimati"]) {
      const o = await rigOrg({ timezone: zone });
      const pkg = await rigPackage(o);
      const ends = day(30, zone);
      for (const [showUntil, want] of [[ends, ends], [day(29, zone), null]] as const) {
        const sponsor = await rigSponsor(o);
        await setDate(sponsor.id, showUntil);
        await createDeal(o.auth, sponsor.id, dealInput(pkg.id, { payment_method: "complimentary", ends_on: ends }), ORIGIN);
        expect(await dateOf(sponsor.id), `${zone} ${showUntil}`).toBe(want);
        checked++;
      }
    }
    expect(checked).toBe(4);
  });
});
