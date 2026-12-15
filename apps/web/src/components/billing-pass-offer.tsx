import type { ReactNode } from "react";
import Link from "@/components/ui/console-link";
import { routes } from "@/lib/routes";
import { t, type Dict, type Locale } from "@/lib/i18n";
import { passWindowSpan } from "@/lib/event-pass-dates";
import { onSale } from "@/lib/on-sale";

export interface PassCandidate {
  id: string;
  name: string;
  slug: string;
}

/** Does the offer card draw at all: a competition to buy for, and the pass on sale. The ONE answer, so the section that wraps the card
 *  (which must not draw an empty frame of its own) cannot disagree with the card about it. */
export function passOfferDrawn(rows: readonly PassCandidate[]): boolean {
  return rows.length > 0 && onSale("event_pass");
}

/**
 * Event Pass offer on the billing page (task 19, spec D3 — entry point 2 of 4).
 *
 * It answers the usage meter: that meter is where an
 * org learns it is at `competitions.max_active`, and a pass is the one thing
 * that moves the number: `assertActiveQuota` (and the meter's own `not exists`)
 * both exclude a passed competition from the count. The offer therefore answers
 * the question the meter raises.
 *
 * `lead` is what the section says BEFORE the competitions (PR 6 Task 11): the Community ticket or the Pro pitch, both built by
 * `BillingPassSection`. The card owns the two things that are the same for both: the sentence about price and window, and the one
 * link per competition. A caller with no lead (an older mount) draws the card exactly as before.
 *
 * Named competitions, not a generic "buy a pass" button, because the pass is
 * bought FOR a competition — `routes.competitionUpgrade` needs one. Without
 * these links the billing page could only send the reader back into the console
 * to hunt for the same page.
 *
 * The caller owns the two gates that matter and neither is re-derived here:
 *  - the plan: a paid org is offered a pass only on the axes where the pass beats its plan (`passPitchAxes`), never "to spend $29
 *    on strictly less than it holds";
 *  - `rows` excludes competitions that already hold a pass, so nothing here can
 *    re-sell one. Held passes have their own section above
 *    (<BillingPassPurchases>), which is where a pass already bought is listed,
 *    with the rung it was.
 *
 * Renders nothing with no candidates: an org with no competitions has nothing
 * to buy a pass for, and an empty card would be noise. The same goes while the
 * pass is off sale (A3, config/on-sale.json).
 */
export function BillingPassOffer({
  rows,
  orgSlug,
  price,
  activeCapped,
  lead,
  dict,
  locale,
}: {
  rows: PassCandidate[];
  orgSlug: string;
  /** Formatted one-time price, e.g. "$29" — priced in the org's currency. */
  price: string;
  /** Does the viewer's own plan cap active competitions? The sentence adds "a passed competition stops counting against your limit" only
   *  then: a plan with no limit (Pro) has nothing to stop counting against. Required, so every mount decides it. */
  activeCapped: boolean;
  /** The ticket or the pitch, drawn between the sentence and the competitions. Optional: the card is complete without it. */
  lead?: ReactNode;
  dict: Dict;
  locale: Locale;
}) {
  // Off sale (A3) is the same empty answer as no candidates: the section, its card and its margin are not rendered. The page also
  // skips the candidate query then; this check is the one that makes the offer itself honest wherever it is mounted.
  if (!passOfferDrawn(rows)) return null;

  return (
    <section data-pass-offer className="card min-w-0 p-5">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-purple-600">
        {t(dict, "billing.passOffer.title")}
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        {t(dict, activeCapped ? "billing.passOffer.note" : "billing.passOffer.noteUncapped", { price, window: passWindowSpan(dict, locale) })}
      </p>

      {lead}

      <ul className="mt-4 divide-y divide-slate-100">
        {rows.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-sm"
          >
            <span className="min-w-0 truncate font-medium text-slate-800" title={row.name}>
              {row.name}
            </span>
            <Link
              href={routes.competitionUpgrade(orgSlug, row.slug)}
              // ml-auto: a long competition name wraps the link onto its own line, where justify-between strands it left.
              // NOT shrink-0, and bounded by max-w-full: with the Event Pass sale on the label carries the chip words too (es and fr run to
              // about 50 characters, wider than a 320px card), and a link held at its full text width overflows the card. Free to shrink,
              // it wraps inside the row.
              className="ml-auto max-w-full text-xs font-semibold text-purple-600 hover:underline"
            >
              {t(dict, "billing.pitch.cta", { price })}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
