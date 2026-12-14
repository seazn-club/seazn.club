// Tiny plan pill shown on any gated button/panel so users see the required
// tier before they click (doc 10 §3). Server- and client-safe (no hooks).
import { COMMUNITY_GRANTED_FEATURES, featurePlan, type FeaturePlan } from "@/lib/feature-copy";

// The pill names what a key needs: Pro (a priced upgrade) or "On request" (plan limits PR 5: no self-serve plan sells it, our team
// switches it on for one organisation — the Contact-us conversation, design §4). Both are
// `Record<FeaturePlan, …>`, so a third member with no style/word/glyph
// here is a compile error rather than a silently blank pill. "Pro" is the plan's name; "On request" is a phrase, so a caller that has the
// reader's dictionary hands the localized word in (`label`, `upgrade.badge.onRequest`); the English here is the fallback for a caller
// with none (this component stays hook-free so a server page can render it).
const STYLE: Record<FeaturePlan, string> = {
  pro: "bg-purple-100 text-purple-700",
  staff: "bg-indigo-100 text-indigo-700",
};

const WORD: Record<FeaturePlan, string> = {
  pro: "Pro",
  staff: "On request",
};

const GLYPH: Record<FeaturePlan, string> = {
  pro: "✦",
  staff: "◆",
};

export function PlanBadge({ plan, feature, label }: { plan?: FeaturePlan; feature?: string; label?: string }) {
  // A key Community already grants is free on every plan (owner ruling
  // 2026-10-20: what is free shows no gate) — naming Pro on it would sell the
  // reader something their free plan already has. Driven by the list, so a key
  // that becomes free sheds its badge everywhere at once.
  if (plan === undefined && feature !== undefined && COMMUNITY_GRANTED_FEATURES.has(feature)) return null;
  const p = plan ?? featurePlan(feature ?? "");
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${STYLE[p]}`}
    >
      {`${label ?? WORD[p]} ${GLYPH[p]}`}
    </span>
  );
}
