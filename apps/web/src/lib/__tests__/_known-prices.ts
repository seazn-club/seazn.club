// A price on a plan the product KNOWS, for a test that syncs a subscription (plan limits PR 5, E1a).
//
// `syncSubscriptionForGroup` reads the plan a Stripe price buys from `plans` (`planKeyForPrice`, lib/billing.ts), and a price on any
// plan the product does not know lands Community. So a test that wants "this price buys a paid plan" needs a price on `pro`, and
// `plans` is global: its Pro row is read by every checkout suite, run in parallel workers against the same database, so no test may
// write a price id onto it. This interposer is the way round. The one lookup that maps a price to a plan answers from
// `knownPrices` for the ids a test registers, and every other statement, and every price not registered, goes to the real client
// untouched (the pattern of pass-checkout-plan-gate.test.ts, which does it for the pass's one-time price).
//
// Use:
//   vi.mock("@/lib/db", async (importOriginal) => (await import("./_known-prices")).withKnownPrices(await importOriginal<typeof import("@/lib/db")>()));
//   import { knownPrices } from "./_known-prices";
//   knownPrices.rows.set(priceId, "pro");
import type * as Db from "@/lib/db";

/** price id -> the plan key its `plans` row would name. */
export const knownPrices = { rows: new Map<string, string>() };

const PLAN_FOR_PRICE = /select key from plans where stripe_price_id_monthly = \? or stripe_price_id_annual = \?/;

export function withKnownPrices(actual: typeof Db): typeof Db {
  const sql = new Proxy(actual.sql, {
    apply(target, thisArg, args: unknown[]) {
      const [strings, ...values] = args as [TemplateStringsArray, ...unknown[]];
      const priceId = values[0];
      const isPlanForPrice =
        Array.isArray(strings) &&
        typeof priceId === "string" &&
        knownPrices.rows.has(priceId) &&
        PLAN_FOR_PRICE.test(strings.join("?").replace(/\s+/g, " "));
      return isPlanForPrice ? Promise.resolve([{ key: knownPrices.rows.get(priceId) }]) : Reflect.apply(target, thisArg, args);
    },
  });
  return { ...actual, sql };
}
