import { panel, paragraph, renderEmail } from "./compose";
import { escapeHtml } from "./shared";

export interface PassPriceDriftAlertEmail {
  /** The rung's lookup key: what `stripe:sync` and the checkout both resolve by. */
  lookupKey: string;
  /** The live price whose amounts differ from the table. */
  priceId: string;
  /** Every differing currency, `cur: live X, table Y`, from `passPriceDrift`. */
  drift: string;
}

/** Internal staff alert: the Event Pass checkout found a rung's live Stripe price charging something other than
 *  `config/stripe-plans.json`, the table every page quotes from, so EVERY pass checkout for that rung is refused (502) until they agree:
 *  nobody is charged an amount they were not quoted. The usual cause is the minutes between a deploy and `stripe:sync` after a price
 *  change in the table; a hand edit in the Stripe dashboard is the other. The remedy is to run stripe:sync (it re-mints the price to the
 *  table) or fix the table.
 *  Ops-only, no user-facing i18n (mirrors the builders in lib/email.ts). RENDERED here; it is queued on the email outbox by
 *  `alertPassPriceDrift` (lib/pass-price-guard.ts), once per drifted price per UTC day, never per refused checkout. */
export function passPriceDriftAlertEmail(opts: PassPriceDriftAlertEmail): { subject: string; html: string; text: string } {
  const subject = `Event Pass price differs from the table: ${opts.lookupKey}`;
  const bodyText =
    `The live Stripe price ${opts.priceId} for ${opts.lookupKey} does not charge what ` +
    `apps/web/src/config/stripe-plans.json says (${opts.drift}). Every checkout for this Event Pass is refused ` +
    `until they agree, so no buyer is charged a price the page did not quote. ` +
    `This alert is expected for the few minutes between a deploy and its Stripe sync: check the deploy run before syncing by hand. ` +
    `To fix: run stripe:sync or fix the table.`;
  const html = renderEmail({
    subject,
    preheader: `Event Pass checkouts refused — ${opts.lookupKey}`,
    eyebrow: "Billing · Event Pass",
    title: "Event Pass price drift",
    contentHtml:
      paragraph(escapeHtml(bodyText)) +
      panel("Price", `lookup key: ${opts.lookupKey}\nprice: ${opts.priceId}\ndrift: ${opts.drift}`),
    footerNote: "Automated staff alert — Event Pass checkout price guard.",
  });
  const text = `${bodyText}\n\nlookup key: ${opts.lookupKey} · price: ${opts.priceId} · drift: ${opts.drift}`;
  return { subject, html, text };
}
