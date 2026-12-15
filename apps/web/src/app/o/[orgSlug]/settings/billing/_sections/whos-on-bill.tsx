// Who's on this bill (plan-billing-redesign PR 6, Task 14): the left column's second section, the organisations this subscription covers.
// A verbatim move of what Task 10 mounted: the group panel, the places-left line under it (the panel's footer), then the operator console.
// Payer-only (the page mounts it for the payer of a group and nobody else), and the panel hides itself for a solo organisation with nothing to
// add (the line is its footer, so it goes with it): see the component.
//
// `id="billing-group"` is on the ROOT, which is where the old Add-ons address lands and where the console's "Add organisation" scrolls to. The
// root is EMPTY at load: the panel (a client island that reads the listing in an effect) draws nothing on the server. `display: none` would
// take the anchor out of layout, so a `#billing-group` address could not scroll to it. An empty root keeps a zero-height box instead
// (`empty:h-0`), and `empty:-mt-6` cancels the column's gap above it, so a solo payer's column still has no hole where the section would be.
import { BillingGroupPanel } from "@/components/billing-group-panel";
import { BillingOrgsLine } from "@/components/billing-orgs-line";
import { OperatorConsole } from "@/components/operator-console";
import type { OrgFacts } from "@/lib/billing-group-view";
import type { Dict, Locale } from "@/lib/i18n";
import type { ComponentProps } from "react";

export interface WhosOnBillSectionProps {
  subscriptionId: string;
  userId: string;
  /** Community's live entry-fee rate in basis points for the panel's past-due remove dialog; null when the row could not be read. */
  communityFeeBps: number | null;
  /** The bill's plan as the page reads it: the one plan key behind the organisation facts. */
  planKey: string;
  /** The organisation numbers from ONE helper (`orgFacts`), the same the summary prints; null when the listing could not be read. */
  facts: OrgFacts | null;
  /** The bill's admission cap is below what was bought (`cap_reduced`): the panel leads with the notice and quotes no room. */
  capReduced: boolean;
  /** The operator console's data, or null when it is not shown: it is the Pro Plus multi-org command centre, for the operator group's payer. */
  operator: Pick<ComponentProps<typeof OperatorConsole>, "poolBalance" | "members" | "resetsInDays" | "packs" | "currency"> | null;
  dict: Dict;
  locale: Locale;
}

export function WhosOnBillSection({
  subscriptionId,
  userId,
  communityFeeBps,
  planKey,
  facts,
  capReduced,
  operator,
  dict,
  locale,
}: WhosOnBillSectionProps) {
  return (
    <section id="billing-group" className="flex min-w-0 flex-col gap-6 empty:-mt-6 empty:h-0">
      <BillingGroupPanel
        subscriptionId={subscriptionId}
        currentUserId={userId}
        communityFeeBps={communityFeeBps}
        planKey={planKey}
        footer={
          // While adding is paused (`cap_reduced`) the panel leads with the notice and quotes no room, so the places-left line is not
          // drawn either: its "N places left. Need more than N? Contact us" would be built on the resolver's degraded cap, the very
          // figure the notice says not to trust.
          facts && !capReduced ? <BillingOrgsLine facts={facts} dict={dict} locale={locale} /> : undefined
        }
      />
      {/* Operator console (SPEC-6 §B1/B2) — the Pro Plus multi-org command center. Sits with the group panel (its "Add organisation"
          scrolls there) and the credit wallet; shown only to the operator group's payer. "Top up" reuses the A4 Buy Credits modal; the
          per-org editor PUTs the cap via /api/billing/group/allocation. */}
      {operator && <OperatorConsole {...operator} addOrgHref="#billing-group" dict={dict} locale={locale} />}
    </section>
  );
}
