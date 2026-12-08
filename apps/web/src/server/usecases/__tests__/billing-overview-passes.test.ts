// Event Pass purchases on the billing page (v3/07 §3, Task 14). A $29 pass used
// to leave the buyer with a generic Stripe invoice row and no clue which
// competition it paid for; getPassPurchases names the competition.
//
// The shape under test is the point: `competition_passes` (V271) is five columns
// with NO amount and NO invoice id, so the rows come from the DATABASE and are
// only ENRICHED from Stripe by payment intent. That is why this is not part of
// BillingOverview — that whole shape is a live Stripe read that returns null for
// an org with no Stripe customer or an unreachable Stripe, which would hide a
// pass the org genuinely holds. Both of those cases are covered below.
//
// Real Postgres required; skipped without DATABASE_URL. Stripe is mocked (the
// suite never has a key), and `stripeMock.fail` reproduces the keyless /
// unreachable case where getStripe() itself throws. Seeds are run-unique
// (randomUUID) and torn down in afterAll.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const stripeMock = vi.hoisted(() => ({
  list: vi.fn(),
  /** true = getStripe() throws, exactly as it does with no STRIPE_SECRET_KEY. */
  fail: false,
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => {
    if (stripeMock.fail) throw new Error("STRIPE_SECRET_KEY is not set.");
    return { invoicePayments: { list: stripeMock.list } };
  },
}));

import { sql } from "@/lib/db";
import { getPassPurchases } from "../billing-manage";
import type { PassKey, RetiredPassKey } from "@/lib/currency";
import { PASS_SAFETY_STOP_DAYS, PASS_WINDOW_DAYS } from "@/lib/event-pass-window";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 12);
const orgIds: string[] = [];

async function seedOrg(): Promise<string> {
  const suffix = uniq();
  const [{ id }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug)
    values (${"Pass Org " + suffix}, ${"pass-org-" + suffix}) returning id`;
  orgIds.push(id);
  return id;
}

async function seedComp(orgId: string, label: string): Promise<{ id: string; slug: string }> {
  const suffix = uniq();
  const slug = `${label}-${suffix}`;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug)
    values (${orgId}, ${`${label} ${suffix}`}, ${slug}) returning id`;
  return { id, slug };
}

/** `passKey` is REQUIRED (v17 #294): the column is `not null default
 *  'event_pass'`, so an omitted rung is silently an M row — the same landmine
 *  `recordPassPurchase` carried, and the exact state a test asserting L would
 *  pass against for the wrong reason. */
async function grantPass(
  compId: string,
  orgId: string,
  intent: string | null,
  purchasedAt: string,
  passKey: PassKey | RetiredPassKey,
): Promise<void> {
  await sql`
    insert into competition_passes (competition_id, org_id, stripe_payment_intent, purchased_at, pass_key)
    values (${compId}, ${orgId}, ${intent}, ${purchasedAt}, ${passKey})`;
}

/** SPEC-4 §9: set the competition's lifecycle so `ended` can be exercised. */
async function setCompLifecycle(
  compId: string,
  status: string,
  endsOn: string | null,
): Promise<void> {
  await sql`update competitions set status = ${status}, ends_on = ${endsOn} where id = ${compId}`;
}

/** One paid invoice for the intent, as invoicePayments.list returns it. */
function invoiceFor(total: number, currency = "gbp", url = "https://invoice.stripe.test/i/x") {
  return { data: [{ invoice: { total, currency, hosted_invoice_url: url } }] };
}

beforeEach(() => {
  stripeMock.list.mockReset();
  stripeMock.fail = false;
});

afterAll(async () => {
  if (!HAS_DB) return;
  if (orgIds.length) {
    await sql`delete from competition_passes where org_id = any(${orgIds})`;
    await sql`delete from competitions where org_id = any(${orgIds})`;
    await sql`delete from organizations where id = any(${orgIds})`;
  }
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("getPassPurchases", () => {
  it("returns one row per pass with the competition name and slug resolved", async () => {
    const orgId = await seedOrg();
    const spring = await seedComp(orgId, "spring-open");
    const autumn = await seedComp(orgId, "autumn-cup");
    await grantPass(spring.id, orgId, `pi_${uniq()}`, "2026-03-01T10:00:00Z", "event_pass");
    await grantPass(autumn.id, orgId, `pi_${uniq()}`, "2026-09-01T10:00:00Z", "event_pass");
    stripeMock.list.mockResolvedValue(invoiceFor(2900));

    const rows = await getPassPurchases(orgId);

    expect(rows).toHaveLength(2);
    // Newest first, and each row is NAMED — the whole point of the task.
    expect(rows[0].competitionSlug).toBe(autumn.slug);
    expect(rows[0].competitionName).toContain("autumn-cup");
    expect(rows[0].competitionId).toBe(autumn.id);
    expect(rows[0].purchasedIso).toBe("2026-09-01T10:00:00.000Z");
    expect(rows[1].competitionSlug).toBe(spring.slug);
    expect(rows[1].purchasedIso).toBe("2026-03-01T10:00:00.000Z");
  });

  it("carries the RUNG that was bought on every row, and reads a row naming the retired larger rung as the one rung", async () => {
    // v17 #294. The billing list carries the rung on each row. `amountMinor` cannot stand in: it is null for a staff grant and null
    // again whenever the Stripe read fails — precisely the rows where nothing else identifies the purchase.
    //
    // The larger rung's `plans` row stays until the contract migration (the foreign key on `competition_passes.pass_key` allows
    // it), so a row that names it CAN exist: one the old app wrote between the migration and the deploy. The reader answers with
    // the rung that is sold (`isPassKey`) rather than hand the page a key the dictionary no longer has a name for.
    const orgId = await seedOrg();
    const current = await seedComp(orgId, "small-open");
    const legacy = await seedComp(orgId, "big-open");
    await grantPass(current.id, orgId, `pi_${uniq()}`, "2026-03-01T10:00:00Z", "event_pass");
    await grantPass(legacy.id, orgId, `pi_${uniq()}`, "2026-09-01T10:00:00Z", "event_pass_l");
    stripeMock.list.mockResolvedValue(invoiceFor(2900));

    const rows = await getPassPurchases(orgId);
    const byId = Object.fromEntries(rows.map((r) => [r.competitionId, r.passKey]));

    // Anti-vacuity: both rows came back, and the stored key really is the retired one.
    expect(rows).toHaveLength(2);
    const [stored] = await sql<{ pass_key: string }[]>`select pass_key from competition_passes where competition_id = ${legacy.id}`;
    expect(stored?.pass_key).toBe("event_pass_l");
    expect(byId[legacy.id], "the retired rung reads as the one that is sold").toBe("event_pass");
    expect(byId[current.id]).toBe("event_pass");
  });

  it("takes the amount and the hosted invoice link from the pass's own invoice", async () => {
    const orgId = await seedOrg();
    const comp = await seedComp(orgId, "club-champs");
    const intent = `pi_${uniq()}`;
    await grantPass(comp.id, orgId, intent, "2026-05-05T09:00:00Z", "event_pass");
    stripeMock.list.mockResolvedValue(
      invoiceFor(2900, "gbp", "https://invoice.stripe.test/i/club-champs"),
    );

    const [row] = await getPassPurchases(orgId);

    // The payment intent is the ONLY correlation key the schema offers.
    expect(stripeMock.list).toHaveBeenCalledWith(
      expect.objectContaining({
        payment: { type: "payment_intent", payment_intent: intent },
      }),
    );
    expect(row.amountMinor).toBe(2900);
    expect(row.currency).toBe("gbp");
    expect(row.hostedInvoiceUrl).toBe("https://invoice.stripe.test/i/club-champs");
  });

  it("keeps a pass with NO payment intent — staff-granted, and never charged", async () => {
    const orgId = await seedOrg();
    const comp = await seedComp(orgId, "comped-cup");
    await grantPass(comp.id, orgId, null, "2026-04-01T09:00:00Z", "event_pass");

    const [row] = await getPassPurchases(orgId);

    // Dropping it would hide a competition the org genuinely holds a pass for.
    expect(row.competitionSlug).toBe(comp.slug);
    expect(row.amountMinor).toBeNull();
    expect(row.currency).toBeNull();
    expect(row.hostedInvoiceUrl).toBeNull();
    // Nothing to correlate, so no Stripe call is issued for it at all.
    expect(stripeMock.list).not.toHaveBeenCalled();
  });

  it("still lists the pass when Stripe is unreachable — only the money columns go", async () => {
    const orgId = await seedOrg();
    const comp = await seedComp(orgId, "storm-shield");
    await grantPass(comp.id, orgId, `pi_${uniq()}`, "2026-06-01T09:00:00Z", "event_pass");
    stripeMock.list.mockRejectedValue(new Error("Stripe is down"));

    const [row] = await getPassPurchases(orgId);

    expect(row.competitionSlug).toBe(comp.slug);
    expect(row.competitionName).toContain("storm-shield");
    expect(row.amountMinor).toBeNull();
    expect(row.hostedInvoiceUrl).toBeNull();
  });

  it("still lists the pass for an org with no Stripe account at all", async () => {
    const orgId = await seedOrg();
    const comp = await seedComp(orgId, "keyless-cup");
    await grantPass(comp.id, orgId, `pi_${uniq()}`, "2026-07-01T09:00:00Z", "event_pass");
    // getStripe() throws before any request is made — the getBillingOverview
    // null case, which must not take the purchases list down with it.
    stripeMock.fail = true;

    const [row] = await getPassPurchases(orgId);

    expect(row.competitionSlug).toBe(comp.slug);
    expect(row.amountMinor).toBeNull();
  });

  it("leaves the money columns null when the intent matches no invoice", async () => {
    const orgId = await seedOrg();
    const comp = await seedComp(orgId, "legacy-cup");
    await grantPass(comp.id, orgId, `pi_${uniq()}`, "2026-02-01T09:00:00Z", "event_pass");
    // A pass bought before Task 13 turned on invoice_creation: a real charge,
    // but no invoice object behind it.
    stripeMock.list.mockResolvedValue({ data: [] });

    const [row] = await getPassPurchases(orgId);

    expect(row.competitionSlug).toBe(comp.slug);
    expect(row.amountMinor).toBeNull();
    expect(row.hostedInvoiceUrl).toBeNull();
  });

  it("lists only this org's passes", async () => {
    const mine = await seedOrg();
    const theirs = await seedOrg();
    const myComp = await seedComp(mine, "mine");
    const theirComp = await seedComp(theirs, "theirs");
    await grantPass(myComp.id, mine, null, "2026-01-01T09:00:00Z", "event_pass");
    await grantPass(theirComp.id, theirs, null, "2026-01-02T09:00:00Z", "event_pass");

    const rows = await getPassPurchases(mine);

    expect(rows.map((r) => r.competitionSlug)).toEqual([myComp.slug]);
  });

  it("returns an empty list for an org that holds no pass", async () => {
    const orgId = await seedOrg();
    expect(await getPassPurchases(orgId)).toEqual([]);
  });

  // `ended` is the resolver's own question about the pass (design 2026-12-06 §4: 30 days from the first match, 90 from the purchase), so the
  // badge and the limits agree. The competition's status and dates have no part in it.
  it("marks a pass ended exactly when its window is over", async () => {
    const orgId = await seedOrg();
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const rows = [
      { slug: "waiting", bought: 89, started: null, status: "live", endsOn: null, ended: false },
      { slug: "playing", bought: 40, started: 29, status: "live", endsOn: null, ended: false },
      { slug: "finished-early", bought: 40, started: 29, status: "completed", endsOn: "2020-01-01", ended: false },
      { slug: "shelved-early", bought: 40, started: 29, status: "archived", endsOn: null, ended: false },
      { slug: "played-out", bought: 40, started: 31, status: "live", endsOn: "2099-01-01", ended: true },
      { slug: "never-played", bought: 91, started: null, status: "live", endsOn: null, ended: true },
    ];
    const want: Record<string, boolean> = {};
    for (const row of rows) {
      const comp = await seedComp(orgId, row.slug);
      await grantPass(comp.id, orgId, null, daysAgo(row.bought), "event_pass");
      if (row.started !== null) {
        await sql`update competition_passes set clock_started_at = ${daysAgo(row.started)} where competition_id = ${comp.id}`;
      }
      await setCompLifecycle(comp.id, row.status, row.endsOn);
      want[comp.id] = row.ended;
    }
    expect(Object.fromEntries((await getPassPurchases(orgId)).map((r) => [r.competitionId, r.ended]))).toEqual(want);
    expect(Object.keys(want)).toHaveLength(rows.length);
  });

  // The line beside each purchase (plan C2b): where the pass stands and the day. The expected instants are built from the inputs and the
  // declared figures (30 days from the first match, 90 from the purchase), never from the SQL function the code reads them with.
  it("reports where each pass stands and the instant its line is written from", async () => {
    const orgId = await seedOrg();
    await sql`update organizations set timezone = 'Pacific/Auckland' where id = ${orgId}`;
    const DAY = 86_400_000;
    const at = (daysAgo: number) => new Date(Math.floor((Date.now() - daysAgo * DAY) / 1000) * 1000);
    const cases = [
      // slug, bought (days ago), clock started (days ago)
      { slug: "st-waiting", bought: 10, started: null, kind: "waiting" },
      { slug: "st-running", bought: 40, started: 5, kind: "running" },
      { slug: "st-ended", bought: 80, started: 40, kind: "ended" },
      { slug: "st-stopped", bought: 100, started: null, kind: "ended" },
    ] as const;
    const want: Record<string, { kind: string; at: number }> = {};
    for (const c of cases) {
      const comp = await seedComp(orgId, c.slug);
      const bought = at(c.bought);
      await grantPass(comp.id, orgId, null, bought.toISOString(), "event_pass");
      let end = bought.getTime() + PASS_SAFETY_STOP_DAYS * DAY;
      if (c.started !== null) {
        const started = at(c.started);
        await sql`update competition_passes set clock_started_at = ${started.toISOString()} where competition_id = ${comp.id}`;
        end = Math.min(started.getTime() + PASS_WINDOW_DAYS * DAY, end);
      }
      want[comp.id] = { kind: c.kind, at: end };
    }
    const rows = await getPassPurchases(orgId);
    expect(rows).toHaveLength(cases.length);
    for (const r of rows) {
      const expected = want[r.competitionId]!;
      expect(r.status.kind, r.competitionName).toBe(expected.kind);
      const instant = r.status.kind === "waiting" ? r.status.stopsAt : r.status.kind === "running" ? r.status.endsAt : r.status.kind === "ended" ? r.status.endedAt : null;
      expect(instant?.getTime(), r.competitionName).toBe(expected.at);
      expect(r.ended).toBe(expected.kind === "ended");
      expect(r.tz, "the organisation's own zone").toBe("Pacific/Auckland");
    }
  });
});
