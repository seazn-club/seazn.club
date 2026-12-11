// The payer's notice that STAFF changed the extra-organisation places on their bill: what was added or removed, the price of one place per period, and when it is charged. Rendering only: who gets it, and when,
// is the producer's (server/usecases/extra-orgs.ts staffSetExtraOrgPlaces), which queues it in the transaction that makes the change.
//
// Every interpolated value is escaped for the HTML half and left as it is for the text half; the sentences carry no markup of their
// own, so one key serves both. The amount is spelled by `money()` in the reader's language.
import { button, linkFallback, paragraph, renderEmail } from "./compose";
import { escapeHtml, money } from "./shared";
import { t, type Dict } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n-constants";

/** When the change is paid: on the card at once (a yearly bill's raise), on the next invoice (a monthly bill's raise), or not at all
 *  this period (a lowering, or a raise back into places this period already paid for). */
export type ExtraOrgPlacesTiming = "now" | "next_invoice" | "none";

export interface ExtraOrgPlacesChangedArgs {
  /** The organisation staff changed the places from; the bill is its billing group's. */
  orgName: string;
  previous: number;
  next: number;
  /** One place's price on the bill's own cycle, in `currency`'s minor units. */
  priceMinor: number;
  currency: string;
  interval: "month" | "year";
  timing: ExtraOrgPlacesTiming;
  /** For a raise charged now: the total of the invoice it was billed on, in `currency`'s minor units — negative when it nets to a credit.
   *  A raise over the cap is one invoice that charges the places and credits the plan seats they free, which at catalog
   *  prices comes to nothing, so the total, not the timing, says whether the payer was charged today (re-review 2, m-4). Null or absent
   *  when not known: the sentence is then the timing's own. */
  invoiceTotalMinor?: number | null;
  /** For a raise left for the NEXT invoice (a monthly bill's): the net of the pending invoice items its update booked, in `currency`'s minor
   *  units, before tax. The same raise over the cap books the places' charge and the plan seats' credit together, which at catalog prices
   *  come to nothing, so this, not the timing, says whether the next invoice grows. Null or absent when not known: the sentence is then
   *  the timing's own. */
  pendingNetMinor?: number | null;
  /** Absolute URL of the billing page the payer acts on. */
  billingUrl: string;
  locale: Locale;
}

/** The sentence that says when the change is paid: the timing's own, except a raise charged now whose invoice came to nothing or to a
 *  credit, which charged nothing today, and a raise left for the next invoice whose pending items net to nothing or to a credit, which
 *  adds nothing to it. */
function timingKey(a: ExtraOrgPlacesChangedArgs): string {
  const nothingToPay = a.timing === "now" && typeof a.invoiceTotalMinor === "number" && a.invoiceTotalMinor <= 0;
  if (nothingToPay) return "extraOrgPlacesChanged.timing.nowNoCharge";
  const nothingToAdd = a.timing === "next_invoice" && typeof a.pendingNetMinor === "number" && a.pendingNetMinor <= 0;
  return nothingToAdd ? "extraOrgPlacesChanged.timing.nextInvoiceNoCharge" : `extraOrgPlacesChanged.timing.${a.timing}`;
}

export function extraOrgPlacesChangedTemplate(a: ExtraOrgPlacesChangedArgs, dict: Dict): { subject: string; html: string; text: string } {
  const added = a.next > a.previous;
  const counts = { orgName: a.orgName, previous: a.previous, next: a.next };
  const price = money(a.priceMinor, a.currency, a.locale);
  const sentences: { key: string; vars: Record<string, string | number> }[] = [
    { key: added ? "extraOrgPlacesChanged.added" : "extraOrgPlacesChanged.removed", vars: counts },
    { key: `extraOrgPlacesChanged.price.${a.interval}`, vars: { price } },
    { key: timingKey(a), vars: {} },
    ...(added ? [] : [{ key: "extraOrgPlacesChanged.removedNext", vars: {} }]),
  ];
  const esc = (vars: Record<string, string | number>) =>
    Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, typeof v === "string" ? escapeHtml(v) : v]));
  const subject = t(dict, "extraOrgPlacesChanged.subject");
  const label = t(dict, "extraOrgPlacesChanged.button");
  return {
    subject,
    html: renderEmail({
      subject,
      preheader: t(dict, "extraOrgPlacesChanged.preheader", { previous: a.previous, next: a.next }),
      mastheadTag: a.orgName,
      eyebrow: t(dict, "extraOrgPlacesChanged.eyebrow"),
      title: t(dict, "extraOrgPlacesChanged.title"),
      contentHtml:
        sentences.map((s) => paragraph(t(dict, s.key, esc(s.vars)))).join("") +
        button(label, a.billingUrl) +
        linkFallback(a.billingUrl, dict),
      footerNote: t(dict, "extraOrgPlacesChanged.footer"),
    }),
    text: [...sentences.map((s) => t(dict, s.key, s.vars)), `${label}: ${a.billingUrl}`].join("\n"),
  };
}
