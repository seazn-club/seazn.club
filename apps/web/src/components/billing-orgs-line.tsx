import { plural, t, type Dict, type Locale } from "@/lib/i18n";
import { contactHref } from "@/lib/contact";
import type { OrgFacts } from "@/lib/billing-group-view";

/**
 * The line under the group panel's list (plan-billing-redesign PR 6, Task 10; addendum 2026-12-14 section 2.5): how many places the bill has
 * left and where to ask for more. It replaces the Add-ons tab, which only ever said the same thing and linked to the contact page.
 * Hook-free and server-rendered: the page builds the facts (`orgFacts`, the one function the summary card and the panel read too) and this
 * only draws them.
 *
 * Three shapes, decided by the facts alone:
 * - a finite cap above one: "2 places left. Need more than 5? Contact us";
 * - a bill with no cap, or one organisation on a plan that is not paid: "N organisations on this bill", nothing to ask for;
 * - one organisation on a paid plan: "Need more organisations? Contact us".
 *
 * "Contact us" is a plain anchor, not the console link: the contact page is a marketing page outside the console, so a full navigation is
 * the right one (the upgrade gate's contact link does the same). Each piece is a flex item that wraps whole and `min-w-0`, so a long
 * es/fr/nl sentence never pushes a phone sideways; the link keeps an 11-unit tap height below `md`.
 */
export function BillingOrgsLine({ facts, dict, locale }: { facts: OrgFacts; dict: Dict; locale: Locale }) {
  const finite = !facts.unlimited && facts.max !== null && facts.max > 1 && facts.placesLeft !== null;
  const asks = finite || facts.needMoreLine === "needMore";
  return (
    <p data-testid="billing-orgs-line" className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0 text-sm text-slate-500">
      {finite ? (
        <>
          <span className="min-w-0 font-medium text-slate-700">{plural(dict, "billing.group.placesLeft", facts.placesLeft!, locale)}</span>
          <span className="min-w-0">{t(dict, "billing.group.needMore", { max: facts.max! })}</span>
        </>
      ) : asks ? (
        <span className="min-w-0">{t(dict, "billing.group.needMoreOrgs")}</span>
      ) : (
        <span className="min-w-0">{plural(dict, "billing.group.orgsOnBill", facts.onBill, locale)}</span>
      )}
      {asks && (
        <a
          href={contactHref("more-orgs")}
          data-testid="billing-orgs-contact"
          className="inline-flex min-h-11 items-center font-semibold text-purple-700 underline decoration-purple-300 underline-offset-2 hover:text-purple-800 hover:decoration-purple-500 md:min-h-0"
        >
          {t(dict, "billing.group.contactUs")}
        </a>
      )}
    </p>
  );
}
