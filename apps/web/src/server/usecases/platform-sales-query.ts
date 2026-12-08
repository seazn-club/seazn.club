// The Sales table's one query, over the tables the Supabase Stripe Sync Engine
// keeps in the `stripe` schema. Kept free of app imports so the same text can
// be run against any database that has the sync installed.
import type postgres from "postgres";

export interface SalesQueryRow {
  product: string;
  currency: string;
  full: number;
  discount: number;
  tax: number;
  paid: number;
  refunded: number;
  count: number;
}

/** True when the sync's tables are in this database. CI and local have none. */
export async function stripeSynced(sql: postgres.Sql): Promise<boolean> {
  const [row] = await sql<{ synced: boolean }[]>`
    select to_regclass('stripe.checkout_sessions') is not null
       and to_regclass('stripe.invoices') is not null
       and to_regclass('stripe.subscriptions') is not null
       and to_regclass('stripe.charges') is not null as synced`;
  return row?.synced === true;
}

/** True while the sync has not finished reading these objects from Stripe (a
 *  first backfill, or a failed run): the tables exist but are not yet whole,
 *  so any total read from them may be low. `_sync_obj_runs` is the engine's
 *  own progress table; if a later engine drops it, this answers false. */
export async function stripeSyncBehind(sql: postgres.Sql): Promise<boolean> {
  const [table] = await sql<{ present: boolean }[]>`
    select to_regclass('stripe._sync_obj_runs') is not null as present`;
  if (table?.present !== true) return false;
  const [row] = await sql<{ behind: boolean }[]>`
    select exists(
      select 1 from stripe._sync_obj_runs
       where object in ('checkout_sessions', 'invoices', 'charges', 'subscriptions')
         and status <> 'complete') as behind`;
  return row?.behind === true;
}

/**
 * What was really paid per product and currency for sales made in
 * [gte, lt) (unix seconds). One-off products are paid Checkout Sessions, told
 * apart by the metadata lib/credit-packs.ts, lib/relay-checkout.ts,
 * the size-pack checkout that used to sit in lib/size-packs.ts, and lib/billing.ts write (Event Pass: pass_key +
 * competition_id, no kind). Pro is every paid subscription invoice. A sale's
 * refunds count against it whenever they happened, and hand its tax back in
 * proportion. Objects tagged for another deployment are skipped; untagged
 * ones are kept.
 */
export async function salesQuery(
  sql: postgres.Sql,
  range: { gte: number; lt: number },
  env: string,
): Promise<SalesQueryRow[]> {
  const { gte, lt } = range;
  const rows = await sql<Record<keyof SalesQueryRow, string>[]>`
    with sale as (
      select case s.metadata->>'kind'
               when 'credit_pack' then 'ai_credits'
               when 'stream_credits' then 'seazn_credits'
               when 'size_pack' then 'size_packs'
               else 'event_pass'
             end as product,
             s.currency,
             coalesce(s.amount_subtotal, 0) as full_price,
             coalesce((s.total_details->>'amount_discount')::bigint, 0) as discount,
             coalesce((s.total_details->>'amount_tax')::bigint, 0) as tax,
             coalesce(s.amount_total, 0) as paid,
             s.payment_intent as intent
        from stripe.checkout_sessions s
       where s.mode = 'payment'
         and s._raw_data->>'payment_status' = 'paid'
         and (s._raw_data->>'created')::bigint >= ${gte}
         and (s._raw_data->>'created')::bigint < ${lt}
         and coalesce(s.metadata->>'seazn_env', ${env}) = ${env}
         and (s.metadata->>'kind' in ('credit_pack', 'stream_credits', 'size_pack')
              or (s.metadata->>'kind' is null
                  and s.metadata->>'pass_key' is not null
                  and s.metadata->>'competition_id' is not null))
      union all
      select 'pro',
             i.currency,
             coalesce(i.subtotal, 0),
             case when jsonb_typeof(i.total_discount_amounts) = 'array'
                  then (select coalesce(sum((d->>'amount')::bigint), 0)
                          from jsonb_array_elements(i.total_discount_amounts) d)
                  else 0 end,
             coalesce(i.total - (i._raw_data->>'total_excluding_tax')::bigint, 0),
             coalesce(i.amount_paid, 0),
             i.payment_intent
        from stripe.invoices i
       where i.status = 'paid'
         and i.subscription is not null
         and i.created >= ${gte}
         and i.created < ${lt}
         and coalesce(
               i._raw_data->'parent'->'subscription_details'->'metadata'->>'seazn_env',
               (select sub.metadata->>'seazn_env' from stripe.subscriptions sub where sub.id = i.subscription),
               ${env}) = ${env}
    ), refund as (
      select c.payment_intent as intent, sum(c.amount_refunded) as refunded
        from stripe.charges c
       where c.paid and c.payment_intent is not null
       group by c.payment_intent
    ), settled as (
      select sale.*, coalesce(refund.refunded, 0) as refunded
        from sale
        left join refund on refund.intent = sale.intent
    )
    select product,
           currency,
           sum(full_price) as "full",
           sum(discount) as discount,
           sum(case when paid > 0
                    then round(least(tax, paid)::numeric * (paid - refunded) / paid)
                    else 0 end) as tax,
           sum(paid) as paid,
           sum(refunded) as refunded,
           count(*) as count
      from settled
     group by product, currency`;
  return rows.map((r) => ({
    product: r.product,
    currency: r.currency,
    full: Number(r.full),
    discount: Number(r.discount),
    tax: Number(r.tax),
    paid: Number(r.paid),
    refunded: Number(r.refunded),
    count: Number(r.count),
  }));
}
