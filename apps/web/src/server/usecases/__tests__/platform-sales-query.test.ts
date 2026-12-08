// The Sales query's product mapping, run for real: a size pack sale comes out as `size_packs`, an Event Pass sale (a session carrying
// pass_key + competition_id and no kind, for the pass that is sold or the retired larger one) as `event_pass`, a credit pack as its own
// product. `platform-sales.test.ts` fakes the query; this runs its SQL.
//
// CI and local databases have no synced `stripe` schema, so the four tables the query reads are created INSIDE one transaction, filled with
// the sales below and thrown away by a rollback: nothing is left behind, and no other session ever sees them. A database that already has
// the sync (staging) is skipped rather than touched. Expected rows are worked out from the seed here (sums of the amounts inserted below),
// never from the query. Another sport: not applicable (billing).
import { describe, expect, it } from "vitest";
import type postgres from "postgres";
import { sql } from "@/lib/db";
import { salesQuery, stripeSynced, type SalesQueryRow } from "../platform-sales-query";

const HAS_DB = !!process.env.DATABASE_URL;
const ENV = "sales-query-test";
/** Inside the range below, in unix seconds. */
const CREATED = 1_800_000_000;
const RANGE = { gte: CREATED - 1_000, lt: CREATED + 1_000 };

class Rollback extends Error {}

describe.skipIf(!HAS_DB)("Sales query product mapping", () => {
  it("maps a size pack sale to size_packs and an Event Pass sale to the Event Pass, per currency, with refunds against their sale", async (ctx) => {
    if (await stripeSynced(sql)) ctx.skip(); // a database that really has the sync: never create a schema over it
    let rows: SalesQueryRow[] = [];
    try {
      await sql.begin(async (tx) => {
        await tx.unsafe(`
          create schema stripe;
          create table stripe.checkout_sessions (mode text, _raw_data jsonb, metadata jsonb, currency text, amount_subtotal bigint,
                                                 total_details jsonb, amount_total bigint, payment_intent text);
          create table stripe.invoices (id text, status text, subscription text, created bigint, currency text, subtotal bigint,
                                        total_discount_amounts jsonb, total bigint, _raw_data jsonb, amount_paid bigint, payment_intent text);
          create table stripe.subscriptions (id text, metadata jsonb);
          create table stripe.charges (payment_intent text, amount_refunded bigint, paid boolean);`);
        const session = async (intent: string, meta: Record<string, string>, currency: string, total: number, opts: { paid?: boolean } = {}) => {
          await tx`
            insert into stripe.checkout_sessions (mode, _raw_data, metadata, currency, amount_subtotal, total_details, amount_total, payment_intent)
            values ('payment', ${tx.json({ payment_status: opts.paid === false ? "unpaid" : "paid", created: CREATED })}, ${tx.json({ ...meta })},
                    ${currency}, ${total}, ${tx.json({ amount_discount: 0, amount_tax: 0 })}, ${total}, ${intent})`;
        };
        // Sold in the range, tagged for this deployment.
        await session("pi_size_1", { kind: "size_pack", seazn_env: ENV }, "gbp", 900);
        await session("pi_size_2", { kind: "size_pack", seazn_env: ENV }, "gbp", 900);
        await session("pi_pass_1", { pass_key: "event_pass", competition_id: "c1", seazn_env: ENV }, "usd", 1199);
        // A pass bought through a checkout opened for the retired larger rung is still an Event Pass sale.
        await session("pi_pass_2", { pass_key: "event_pass_l", competition_id: "c2", seazn_env: ENV }, "usd", 1999);
        await session("pi_credits_1", { kind: "credit_pack", seazn_env: ENV }, "usd", 500);
        // Left out: another deployment's sale, an unpaid session, and a pass-shaped session with no competition.
        await session("pi_other_env", { kind: "size_pack", seazn_env: "someone-else" }, "gbp", 900);
        await session("pi_unpaid", { kind: "size_pack", seazn_env: ENV }, "gbp", 900, { paid: false });
        await session("pi_no_comp", { pass_key: "event_pass", seazn_env: ENV }, "usd", 1199);
        // A partial refund on the first pass, and a full one on the first size pack.
        await tx`insert into stripe.charges (payment_intent, amount_refunded, paid) values ('pi_pass_1', 199, true), ('pi_size_1', 900, true)`;
        rows = await salesQuery(tx as unknown as postgres.Sql, RANGE, ENV);
        throw new Rollback();
      });
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
    }
    const by = (product: string, currency: string) => rows.find((r) => r.product === product && r.currency === currency);
    expect(by("size_packs", "gbp"), "two size pack sales, one fully refunded").toMatchObject({ count: 2, full: 1800, paid: 1800, refunded: 900 });
    expect(by("event_pass", "usd"), "the sold pass and the retired larger one, one partial refund").toMatchObject({ count: 2, full: 3198, paid: 3198, refunded: 199 });
    expect(by("ai_credits", "usd"), "a credit pack stays its own product").toMatchObject({ count: 1, paid: 500 });
    expect(rows.map((r) => `${r.product}:${r.currency}`).sort(), "nothing else was counted: not the other deployment's, the unpaid or the competition-less sale").toEqual([
      "ai_credits:usd",
      "event_pass:usd",
      "size_packs:gbp",
    ]);
    expect(rows.length, "anti-vacuity: rows came back").toBeGreaterThan(0);
  });
});
