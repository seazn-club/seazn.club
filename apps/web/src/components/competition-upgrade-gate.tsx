"use client";
import { UpgradeGate } from "@/components/upgrade-gate";
import { useViewerPlan } from "@/components/competition-pass-provider";

/**
 * The paywall card for a limit met on a competition's OWN page (a Server Component): `UpgradeGate` requires the viewer's plan so every call
 * site says it, and the competition layout has already resolved it into the provider this sits under, so it is read here rather than
 * resolved a second time by the page.
 */
export function CompetitionUpgradeGate({ feature, compact = false }: { feature: string; compact?: boolean }) {
  return <UpgradeGate feature={feature} compact={compact} viewerPlan={useViewerPlan()} />;
}
