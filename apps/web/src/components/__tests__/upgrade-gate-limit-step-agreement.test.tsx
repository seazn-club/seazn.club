// Plan limits PR 4, D8b (the D8 re-review's M-b): ONE provider state, TWO readers of it. The gate beside a refusal (`<UpgradeGate>`) and the
// plain-text refusal's next step (`useLimitStep`, `limitStep`) answer the same question - "what does this reader do next?" - from the same
// layout facts, in two places that were written a day apart. They agree on every state the layout can produce, or a refusal says "buy the
// pass" under a card saying "Go Pro".
//
// The states are the layout's own outputs (`o/[orgSlug]/c/[compSlug]/layout.tsx` `passState`, read with the real layout against Postgres in
// `competition-pass-layout.test.tsx`), written here by hand from its rules: a competition that holds a pass offers none; a paid plan that
// nothing beats offers none and reads `paid_plan`; a finished competition that never held one is `closed`. The expected step of each is the
// OWNER's rule (limit-step doc in `lib/viewer-plan.ts`), written in the table below and never read back from either reader.
//
// The gate is read through its pill (`compact`), one link with one destination: contact (`/contact?topic=`), the pass (the pill's `from $`
// line on the pass's own upgrade URL, `data-beyond-plan` beside it), or the plan ("Upgrade →"). The keys are the two limits `limitStep` is
// for (the divisions a competition holds and the teams or players per division, `PASS_ABOVE_PRO_KEYS`); a pass-lifted key outside them
// has no refusal that asks `limitStep`.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CompetitionPassProvider, useLimitStep } from "@/components/competition-pass-provider";
import { UpgradeGate } from "@/components/upgrade-gate";
import { PASS_ABOVE_PRO_KEYS } from "@/lib/pass-comparison";
import type { LimitStep, ViewerPlan } from "@/lib/viewer-plan";
import type { PassLockReason } from "@/lib/entitlements";
import type { PassKey } from "@/lib/currency";
import { t } from "@/lib/i18n-runtime";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";

vi.mock("next/navigation", () => ({ usePathname: () => "/o/riverside/c/summer-league/d/main" }));

const EN = uiEn as unknown as Dict;
const PASS: PassKey = "event_pass";

interface State {
  name: string;
  viewer: ViewerPlan;
  passKey: PassKey | null;
  paidPlan: boolean;
  lockReason: PassLockReason | null;
  sellable: readonly PassKey[];
  passAbovePro: boolean;
  /** The owner's rule. */
  step: LimitStep;
}

// What the layout answers for each organisation and competition; `step` is what a reader in it is told to do next.
const STATES: State[] = [
  // Community: the plan is the step in every state the pass cannot answer, and a held pass bigger than Pro ends the road.
  { name: "community, no pass, one on offer", viewer: "community", passKey: null, paidPlan: false, lockReason: null, sellable: [PASS], passAbovePro: false, step: "upgrade" },
  { name: "community, no pass, none on sale", viewer: "community", passKey: null, paidPlan: false, lockReason: null, sellable: [], passAbovePro: false, step: "upgrade" },
  { name: "community, pass held, not bigger than Pro", viewer: "community", passKey: PASS, paidPlan: false, lockReason: null, sellable: [], passAbovePro: false, step: "upgrade" },
  { name: "community, pass held, bigger than Pro", viewer: "community", passKey: PASS, paidPlan: false, lockReason: null, sellable: [], passAbovePro: true, step: "contact" },
  { name: "community, pass ended (expired)", viewer: "community", passKey: PASS, paidPlan: false, lockReason: "expired", sellable: [], passAbovePro: false, step: "upgrade" },
  { name: "community, pass ended, bigger than Pro", viewer: "community", passKey: PASS, paidPlan: false, lockReason: "expired", sellable: [], passAbovePro: true, step: "upgrade" },
  { name: "community, competition closed, never held one", viewer: "community", passKey: null, paidPlan: false, lockReason: "terminal", sellable: [], passAbovePro: false, step: "upgrade" },
  // Pro: the pass is the step while one is on offer; otherwise nothing self-serve is left.
  { name: "pro, a pass on offer", viewer: "pro", passKey: null, paidPlan: false, lockReason: null, sellable: [PASS], passAbovePro: false, step: "pass" },
  { name: "pro, no pass can be sold (nothing beats Pro, or the competition is closed)", viewer: "pro", passKey: null, paidPlan: true, lockReason: null, sellable: [], passAbovePro: false, step: "contact" },
  { name: "pro, competition closed", viewer: "pro", passKey: null, paidPlan: true, lockReason: "terminal", sellable: [], passAbovePro: false, step: "contact" },
  { name: "pro, pass held", viewer: "pro", passKey: PASS, paidPlan: true, lockReason: null, sellable: [], passAbovePro: true, step: "contact" },
  { name: "pro, pass held, not bigger than Pro", viewer: "pro", passKey: PASS, paidPlan: true, lockReason: null, sellable: [], passAbovePro: false, step: "contact" },
  { name: "pro, pass ended", viewer: "pro", passKey: PASS, paidPlan: true, lockReason: "expired", sellable: [], passAbovePro: true, step: "contact" },
  // Enterprise: nothing beats it.
  { name: "enterprise, nothing for sale", viewer: "enterprise", passKey: null, paidPlan: true, lockReason: null, sellable: [], passAbovePro: false, step: "contact" },
  { name: "enterprise, pass held", viewer: "enterprise", passKey: PASS, paidPlan: true, lockReason: null, sellable: [], passAbovePro: true, step: "contact" },
];

/** The refusal's reader, written into the markup so the test reads it back the way a page would show it. */
function Step() {
  return <span data-step={useLimitStep()} />;
}

/** What the pill says to do, from its destination and its own wording: the three outcomes carry three different links. */
function pillStep(html: string, key: string): LimitStep {
  const href = /href="([^"]+)"/.exec(html)?.[1];
  if (href === undefined) throw new Error("the pill rendered no link");
  if (href.startsWith("/contact?topic=")) {
    expect(html, "a contact pill says so").toContain(t(EN, "upgrade.contactUs"));
    return "contact";
  }
  if (html.includes("data-beyond-plan")) {
    // The pass, offered to an organisation that already holds the plan: its own upgrade page for this key, quoted from a price.
    expect(href, "the pass pill goes to the pass's own page for this key").toBe(`/o/riverside/c/summer-league/upgrade?feature=${key}`);
    expect(html, "and quotes a price").toMatch(/\$\d+/);
    return "pass";
  }
  expect(html, "the plan pill").toContain("Upgrade →");
  return "upgrade";
}

function both(s: State, key: string): { gate: LimitStep; hook: LimitStep } {
  const provider = (children: React.ReactNode) => (
    <CompetitionPassProvider
      passKey={s.passKey}
      paidPlan={s.paidPlan}
      lockReason={s.lockReason}
      sellableRungs={s.sellable}
      viewerPlan={s.viewer}
      passAbovePro={s.passAbovePro}
    >
      {children}
    </CompetitionPassProvider>
  );
  const read = /data-step="([a-z]+)"/.exec(renderToStaticMarkup(provider(<Step />)))?.[1];
  if (read !== "upgrade" && read !== "pass" && read !== "contact") throw new Error(`the refusal's reader rendered no step: ${String(read)}`);
  const html = renderToStaticMarkup(provider(<UpgradeGate feature={key} viewerPlan={s.viewer} compact />));
  return { gate: pillStep(html, key), hook: read };
}

describe("UpgradeGate and limitStep read one provider state and agree (D8b, M-b)", () => {
  const KEYS = [...PASS_ABOVE_PRO_KEYS];

  it("premise: the two limits limitStep is for, and every step is reached by some state", () => {
    expect(KEYS.sort()).toEqual(["divisions.per_competition.max", "entrants.per_division.max"]);
    expect(new Set(STATES.map((s) => s.step))).toEqual(new Set(["upgrade", "pass", "contact"]));
    for (const plan of ["community", "pro", "enterprise"] as const) expect(STATES.some((s) => s.viewer === plan), plan).toBe(true);
  });

  it("agree with each other and with the owner's rule, in every state and for both limits", () => {
    let checked = 0;
    const seen = new Set<string>();
    for (const s of STATES) {
      for (const key of KEYS) {
        const { gate, hook } = both(s, key);
        expect({ hook, gate }, `${s.name} at ${key}: the refusal and the gate`).toEqual({ hook: s.step, gate: s.step });
        seen.add(`${gate}`);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every state at both limits").toBe(STATES.length * KEYS.length);
    expect(seen, "all three steps were seen on the gate's side too").toEqual(new Set(["upgrade", "pass", "contact"]));
  });

  it("a Pro organisation with no pass to sell is told to talk to us by both, never 'Go Pro' (the held-pass and the empty-ladder rows)", () => {
    const rows = STATES.filter((s) => s.viewer === "pro" && s.step === "contact");
    expect(rows.length, "anti-vacuity").toBeGreaterThan(2);
    for (const s of rows) for (const key of KEYS) expect(both(s, key), `${s.name} at ${key}`).toEqual({ gate: "contact", hook: "contact" });
  });
});
