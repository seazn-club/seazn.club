// lib/on-sale.ts — the on-sale registry reader (plan-limits A3). One boolean per sellable in `config/on-sale.json`, read by every
// sale DOOR (a route or usecase that takes the buyer's money or turns a paid thing on) and every OFFER (a button, a card, a price
// line, a help block). Client-safe on purpose: the offers are rendered by client components too, and the registry is build-time
// config, so a flip is a reviewed change to the JSON, never a runtime setting and never an environment variable.
//
// A switch gates NEW sales and offers ONLY. It never takes away what a customer already bought: a checkout session opened while the
// sellable was on sale is fulfilled when it completes, a held pass keeps lifting its competition, bought credits keep spending, a
// live Seazn session keeps running and its replay keeps playing (I10). So the webhook, the reconcile-on-return paths and every
// reader of a bought thing must NEVER call `onSale`; the doors in app/api/billing and `stream-targets.ts` are the only gates.
//
// FAILS CLOSED: a sellable the registry does not name, or whose value is anything but the literal `true`, is not on sale. A typo in the
// JSON therefore hides an offer, never opens a door nobody meant to open.
//
// ID MAP (the catalogues that declare what is sold; `__tests__/on-sale.test.ts` pins that every one has an entry and none is orphaned):
//   event_pass                              the Event Pass (`SELLABLE_PASS_KEYS`; every rung shares the one switch)
//   stream_pack_<size>                      a Seazn-credit pack, `STREAM_CREDIT_PACKS[].size` (1 / 5 / 20)
//   credits_10 / _25 / _50 / _100           an AI credit pack, `config/stripe-plans.json` `packs[].key`
//   seazn_hosted                            turning Seazn-hosted video ON (a feature, not a Stripe product)
import onSaleJson from "@/config/on-sale.json";
import { HttpError } from "@/lib/errors";

export type SellableId = keyof typeof onSaleJson;

/** Every sellable the registry names, in file order. */
export const SELLABLE_IDS: readonly SellableId[] = Object.keys(onSaleJson) as SellableId[];

/** Is `raw` a sellable the registry names? (Own keys only: `toString` and `__proto__` are not sellables.) */
export function isSellableId(raw: unknown): raw is SellableId {
  return typeof raw === "string" && Object.hasOwn(onSaleJson, raw);
}

/** Is this sellable on sale? `registry` is injectable for a pure test; omitted, it reads the shipped config at call time. */
export function onSale(id: SellableId, registry: Readonly<Record<SellableId, boolean>> = onSaleJson): boolean {
  return registry[id] === true;
}

/** 409 `not_on_sale`: the sellable is switched off, so the door refuses before any Stripe call, price lookup or write. */
export class NotOnSaleError extends HttpError {
  constructor(public readonly sellable: string) {
    super(409, `${sellable} is not on sale`, "not_on_sale", { sellable });
  }
}

/** The door's one line: throws `NotOnSaleError` unless `id` is a registry sellable that is on sale. Takes a plain string because a
 *  door often holds a parsed key (a pack key from a body), and an id the registry does not know is NOT on sale: fails closed. */
export function requireOnSale(id: string, registry: Readonly<Record<SellableId, boolean>> = onSaleJson): void {
  if (!isSellableId(id) || !onSale(id, registry)) throw new NotOnSaleError(id);
}
