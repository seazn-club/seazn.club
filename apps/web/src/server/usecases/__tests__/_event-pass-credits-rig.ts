// The rig of the two suites about a pass's credits (event-pass-credits.test.ts, event-pass-credits-money.test.ts). A pass is bought through
// the one production writer (`recordPassPurchase`), and when it ends is set on its own row: no test writes a `pass` ledger row by hand
// except the ones about a ledger an older app version left behind.
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { recordPassPurchase } from "@/lib/billing";
import { recordPackPurchase, walletIdFor } from "@/lib/credits";
import { recordPurchase } from "@/server/usecases/stream-credits";
import { PASS_SAFETY_STOP_DAYS } from "@/lib/event-pass-window";

export const uniq = () => randomUUID().slice(0, 8);

/** The figure on the pass's own catalogue row, read in SQL: never the number the code under test granted. */
export async function passRowFigure(feature: "ai.credits.monthly" | "streaming.credits.monthly"): Promise<number> {
  const [row] = await sql<{ int_value: number | null }[]>`
    select int_value from plan_entitlements where plan_key = 'event_pass' and feature_key = ${feature}`;
  if (!row?.int_value || row.int_value < 4) throw new Error(`premise: the Event Pass row of ${feature} is ${row?.int_value}, too small for these cases`);
  return row.int_value;
}

/** The instant the plan's credits of this UTC month end, by the database's clock. */
export async function monthEnd(): Promise<Date> {
  const [row] = await sql<{ at: Date }[]>`
    select (date_trunc('month', now() at time zone 'UTC') + interval '1 month') at time zone 'UTC' as at`;
  return row!.at;
}
/** A moment that is still to come and before the month's end: halfway. */
export const beforeMonthEnd = async () => new Date((Date.now() + (await monthEnd()).getTime()) / 2);
export const afterMonthEnd = async () => new Date((await monthEnd()).getTime() + 10 * 86_400_000);
export const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

export async function buyPass(orgId: string, competitionId: string, over: { intent?: string } = {}): Promise<string> {
  const intent = over.intent ?? `pi_pass_${uniq()}`;
  const res = await recordPassPurchase({ orgId, competitionId, passKey: "event_pass", paymentIntent: intent });
  if (!res.recorded) throw new Error("premise: the pass was not recorded");
  return intent;
}

/** The pass stops applying at `at`, its clock not started. */
export async function passStopsAt(competitionId: string, at: Date): Promise<void> {
  const rows = await sql`
    update competition_passes set safety_stop_at = ${at}, clock_started_at = null,
           purchased_at = least(purchased_at, ${at}::timestamptz - make_interval(hours => ${PASS_SAFETY_STOP_DAYS * 24}))
     where competition_id = ${competitionId} returning 1`;
  if (rows.length !== 1) throw new Error("premise: no pass row to date");
}

export async function secondCompetition(orgId: string): Promise<string> {
  const s = uniq();
  const [row] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${orgId}, ${"Second Cup " + s}, ${"second-cup-" + s}) returning id`;
  return row!.id;
}

/** Credits in the AI plan bucket, as the monthly grant leaves them. */
export async function aiGrant(walletId: string, credits: number): Promise<void> {
  await sql`
    insert into ai_credit_ledger (wallet_id, delta, source, bucket, balance_after, idempotency_key)
    select ${walletId}, ${credits}::int, 'monthly_grant', 'grant', coalesce(sum(delta), 0) + ${credits}::int, ${"test-grant:" + uniq()}
      from ai_credit_ledger where wallet_id = ${walletId}`;
}
/** Both answer the payment the pack was bought with. */
export const aiPack = async (walletId: string, credits: number) => {
  const intent = `pi_pack_${uniq()}`;
  await recordPackPurchase(walletId, credits, intent);
  return intent;
};
export const seaznPack = async (orgId: string, credits: number) => {
  const cs = `cs_${uniq()}`;
  const intent = `pi_${cs}`;
  await recordPurchase({
    orgId, delta: credits, stripeEventId: cs,
    link: { checkoutSessionId: cs, paymentIntentId: intent, pack: `seazn_stream_pack_${credits}`, amountMinor: 600, currency: "gbp" },
  });
  return intent;
};

export interface AiRow { source: string; bucket: string; pass_competition_id: string | null; delta: number }
/** The wallet's rows after `since`, oldest first. The running total breaks a tie inside one transaction the way it was written. */
export const aiRows = (walletId: string) => sql<AiRow[]>`
  select source, bucket, pass_competition_id, delta from ai_credit_ledger where wallet_id = ${walletId} order by created_at, source`;
export const aiRawTotal = async (walletId: string) =>
  Number((await sql<{ n: string }[]>`select coalesce(sum(delta), 0)::text as n from ai_credit_ledger where wallet_id = ${walletId}`)[0]!.n);

export interface SeaznRow { reason: string; bucket: string; pass_competition_id: string | null; delta: number }
export const seaznRows = (orgId: string) => sql<SeaznRow[]>`
  select reason, bucket, pass_competition_id, delta from org_stream_credits where org_id = ${orgId} order by created_at, reason`;
export const seaznRawTotal = async (orgId: string) =>
  Number((await sql<{ n: string }[]>`select coalesce(sum(delta), 0)::text as n from org_stream_credits where org_id = ${orgId}`)[0]!.n);

/** What each bucket of a ledger holds, straight from its rows: a pass bucket is named by its competition. */
export async function held(ledger: "ai" | "seazn", key: string): Promise<Record<string, number>> {
  const rows = ledger === "ai"
    ? await sql<{ k: string; n: number }[]>`
        select coalesce('pass:' || pass_competition_id, bucket) as k, sum(delta)::int as n from ai_credit_ledger where wallet_id = ${key} group by 1`
    : await sql<{ k: string; n: number }[]>`
        select coalesce('pass:' || pass_competition_id, bucket) as k, sum(delta)::int as n from org_stream_credits where org_id = ${key} group by 1`;
  return Object.fromEntries(rows.filter((r) => r.n !== 0).map((r) => [r.k, r.n]));
}

export { walletIdFor };

export async function closeDb(): Promise<void> {
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
}
