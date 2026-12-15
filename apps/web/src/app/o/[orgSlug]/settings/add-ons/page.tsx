// The old Settings -> Add-ons address. The tab was folded into Plan & Billing (plan-billing-redesign PR 6, Task 10): its one row, the places
// an extra organisation adds to a bill, now lives in "Who's on this bill" with its Contact link. An email, a bookmark or a help link written
// before that still arrives here, so it redirects permanently to that section rather than 404ing, hash included.
//
// No gate and no data read of its own: the billing page it lands on gates the viewer (a member, or the payer who is not one) and answers a
// stranger with its own 404, so a second gate here would only be a second copy of that rule.
import { permanentRedirect } from "next/navigation";
import { routes } from "@/lib/routes";

export default async function AddOnsSettingsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  permanentRedirect(routes.addOns(orgSlug));
}
