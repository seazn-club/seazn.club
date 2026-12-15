import { BillingPassOffer, passOfferDrawn, type PassCandidate } from "@/components/billing-pass-offer";
import { BillingPassPurchases } from "@/components/billing-pass-purchases";
import { pitchLead, sizePhrase, type PassTicketLines, type PitchAxis } from "@/lib/billing-pass-pitch";
import { plural, t, type Dict, type Locale } from "@/lib/i18n";
import type { PassPurchaseRow } from "@/server/usecases/billing-manage";

/**
 * What the Event Pass section offers its viewer (billing redesign PR 6 Task 11, addendum 2.7). The page decides WHO is offered what; this
 * file only draws it.
 *  - `ticket`: a Community viewer, who is told what a pass is (its size, the own-channel line, the one-off credits).
 *  - `pitch`: a paid viewer, who is told only the axes where the pass beats their plan (`passPitchAxes`, at least one).
 * `rows` are the competitions a pass could be bought for (none already holds one) and `price` is the buyer's price as a finished string
 * (`inlineSalePrice`: the list price, or the sale price with its "N% off"). `activeCapped` is whether the viewer's own plan caps active
 * competitions (`planCapsActiveCompetitions`): only then may the card say a passed competition stops counting against that limit.
 */
export type PassOffer = { rows: PassCandidate[]; price: string; activeCapped: boolean } & (
  | { kind: "ticket"; ticket: PassTicketLines }
  | { kind: "pitch"; axes: PitchAxis[] }
);

interface Props {
  /** The org's own pass purchases (local rows). Shown to its owner whoever pays for the group, a covered owner included. */
  purchases: PassPurchaseRow[];
  /** Null for a viewer who is not offered a pass: a covered organisation (it keeps its purchases, read-only), a member who is not the owner,
   *  a pass off sale, or a paid plan the pass adds nothing to. */
  offer: PassOffer | null;
  orgSlug: string;
  /** True when the invoice list is also on the page, so the purchases' note may point at it. */
  invoicesListed: boolean;
  dict: Dict;
  locale: Locale;
}

/** The Community ticket: what one pass is, in the three lines that sell it. The own-channel line is the one that is lit. */
function PassTicket({ ticket, dict, locale }: { ticket: PassTicketLines; dict: Dict; locale: Locale }) {
  // A plan table that could not be read has no line to print: no empty box, the card is still complete without its lead.
  if (!ticket.size && !ticket.ownChannel && ticket.credits === null) return null;
  return (
    <ul data-pass-lead="ticket" className="mt-4 grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
      {ticket.size && (
        <li className="flex min-w-0 gap-2">
          <span aria-hidden className="text-lime-700">✓</span>
          <span data-pass-lead-size className="min-w-0 [overflow-wrap:anywhere]">{sizePhrase(dict, ticket.size)}</span>
        </li>
      )}
      {ticket.ownChannel && (
        <li className="flex min-w-0 gap-2">
          <span aria-hidden className="text-lime-700">✓</span>
          {/* Lit, and wrapping inside the card: `box-decoration-break: clone` keeps the highlight whole on every line it wraps onto. */}
          <span
            data-pass-lead-own-channel
            className="min-w-0 rounded bg-lime-400 px-1.5 py-0.5 font-semibold text-night [box-decoration-break:clone] [overflow-wrap:anywhere]"
          >
            {t(dict, "billing.pitch.ownChannelLine")}
          </span>
        </li>
      )}
      {ticket.credits !== null && (
        <li className="flex min-w-0 gap-2">
          <span aria-hidden className="text-lime-700">✓</span>
          <span data-pass-lead-credits className="min-w-0 [overflow-wrap:anywhere]">
            {plural(dict, "billing.pitch.credits", ticket.credits, locale)}
          </span>
        </li>
      )}
    </ul>
  );
}

/**
 * The Event Pass section of Plan & Billing: the passes this organisation already bought first (`BillingPassPurchases`, unchanged), then,
 * when the viewer is offered one, the ticket or the pitch above the competitions a pass could be bought for.
 *
 * `id="event-pass"` is the section's own anchor, on the root (the page asserts its section ids in order). It draws only when there is
 * something to show: no purchases, and no offer that would draw, is no section, never an empty frame.
 */
export function BillingPassSection({ purchases, offer, orgSlug, invoicesListed, dict, locale }: Props) {
  const offerDrawn = offer !== null && passOfferDrawn(offer.rows);
  if (purchases.length === 0 && !offerDrawn) return null;

  return (
    <section id="event-pass" className="flex min-w-0 flex-col gap-6">
      <BillingPassPurchases rows={purchases} orgSlug={orgSlug} locale={locale} dict={dict} invoicesListed={invoicesListed} />
      {offer !== null && (
        <BillingPassOffer
          rows={offer.rows}
          orgSlug={orgSlug}
          price={offer.price}
          activeCapped={offer.activeCapped}
          dict={dict}
          locale={locale}
          lead={
            offer.kind === "ticket" ? (
              <PassTicket ticket={offer.ticket} dict={dict} locale={locale} />
            ) : (
              <p
                data-pass-lead="pitch"
                className="mt-4 rounded-xl border border-dashed border-purple-200 bg-purple-50 p-4 text-sm text-slate-700 [overflow-wrap:anywhere]"
              >
                {pitchLead(dict, locale, offer.axes)}
              </p>
            )
          }
        />
      )}
    </section>
  );
}
