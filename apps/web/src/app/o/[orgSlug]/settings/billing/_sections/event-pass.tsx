// Event Pass (plan-billing-redesign PR 6, Task 14): the right column's second section. It IS the Task 11 component, mounted under the
// section's own name: the passes this organisation bought (local rows, so not gated on the Stripe read, and kept by a covered owner,
// read-only: R3), then, for an owner who may buy one, the Community ticket or the Pro pitch above the competitions a pass could be bought for.
// `id="event-pass"` is on the component's ROOT, and it draws nothing at all when there is none of either, so the column has no empty frame.
//
// The page decides WHO is offered what (`canBuyPass`, `passPitchAxes`) and what the price reads (`inlineSalePrice`): this section is only where
// the result is placed.
import type { ComponentProps } from "react";
import { BillingPassSection } from "@/components/billing-pass-section";

export type EventPassSectionProps = ComponentProps<typeof BillingPassSection>;

export function EventPassSection(props: EventPassSectionProps) {
  return <BillingPassSection {...props} />;
}
