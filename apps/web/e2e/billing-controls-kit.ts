// The control-set diff of the redesigned Plan & Billing page against the page it replaced (R8: no control lost, none doubled), shared by
// e2e/mobile/billing-page.spec.ts (the viewers a Stripe-less rig can draw) and e2e/walkthrough/settings-billing-panels.spec.ts (the payer
// whose Stripe-backed controls only a real sandbox subscription draws). Not a spec: it registers no test.
//
// The "old" lists are read from the page as it stood at origin/main d1e8f418ee, the commit this programme branched from:
//   git show d1e8f418ee:apps/web/src/app/o/[orgSlug]/settings/billing/page.tsx
//   git show d1e8f418ee:apps/web/src/components/billing-manage.tsx      (the old labels that are no longer in the dictionary)
import { expect, type Page } from "@playwright/test";
import { en } from "./discount-kit";

/** One interactive control as the live page draws it, outside the group panel (that component moved verbatim and is covered by
 *  billing-groups.spec.ts; its per-row buttons repeat by design). */
export interface Ctl {
  role: "button" | "link";
  name: string;
  href: string | null;
}

export async function liveControls(page: Page): Promise<Ctl[]> {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="billing-columns"]')!.parentElement!;
    const panels = Array.from(root.querySelectorAll('[data-testid="billing-group-panel"]'));
    const norm = (s: string): string => s.replace(/\s+/g, " ").trim();
    const out: { role: "button" | "link"; name: string; href: string | null }[] = [];
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("a[href], button, [role=button]"))) {
      if (panels.some((p) => p.contains(el))) continue;
      if (el.getClientRects().length === 0) continue;
      const isLink = el.tagName === "A";
      out.push({ role: isLink ? "link" : "button", name: norm(el.getAttribute("aria-label") ?? el.textContent ?? ""), href: isLink ? el.getAttribute("href") : null });
    }
    return out;
  });
}

export interface Pred {
  role: "button" | "link";
  name?: RegExp;
  href?: RegExp;
}
const matches = (c: Ctl, p: Pred): boolean => c.role === p.role && (!p.name || p.name.test(c.name)) && (!p.href || (c.href !== null && p.href.test(c.href)));
export const countOf = (all: Ctl[], p: Pred): number => all.filter((c) => matches(c, p)).length;
export const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exact = (s: string): RegExp => new RegExp(`^${esc(s)}$`);

/**
 * A control the OLD page drew for a viewer.
 *  - `kept`: the same control is on the page exactly once (R8: each control once).
 *  - `moved`: the old one is gone and `now` is on the page exactly once, with the reason a reviewer can check.
 *  - `dropped`: the old one is gone and nothing outside the group panel replaces it; `because` names the task that removed it and where
 *    the thing it did now lives. Nothing is silently lost: a dropped control is a NAMED exception.
 */
export type OldControl =
  | { id: string; old: Pred; fate: "kept" }
  | { id: string; old: Pred; fate: "moved"; now: Pred; because: string }
  | { id: string; old: Pred; fate: "dropped"; because: string };

/** Check one viewer's live controls against the old list. Returns how many old controls it checked. */
export function diffControls(viewer: string, live: Ctl[], old: OldControl[]): number {
  expect(old.length, `${viewer}: the old list is not empty`).toBeGreaterThan(0);
  expect(live.length, `${viewer}: the live page has controls`).toBeGreaterThan(0);
  for (const o of old) {
    if (o.fate === "kept") {
      expect(countOf(live, o.old), `${viewer}: "${o.id}" is on the page exactly once`).toBe(1);
    } else if (o.fate === "moved") {
      expect(countOf(live, o.old), `${viewer}: the old "${o.id}" is gone (${o.because})`).toBe(0);
      expect(countOf(live, o.now), `${viewer}: "${o.id}" now lives in one place (${o.because})`).toBe(1);
    } else {
      expect(countOf(live, o.old), `${viewer}: "${o.id}" is a named exception and is not on the page (${o.because})`).toBe(0);
    }
  }
  // R8's other half: no control is drawn twice (the same role, name and target), so no action is offered in two places.
  const seen = new Map<string, number>();
  for (const c of live) seen.set(`${c.role}|${c.name}|${c.href ?? ""}`, (seen.get(`${c.role}|${c.name}|${c.href ?? ""}`) ?? 0) + 1);
  const twice = [...seen].filter(([, n]) => n > 1).map(([k]) => k);
  expect(twice, `${viewer}: no control appears twice outside the group panel`).toEqual([]);
  return old.length;
}

// ── the controls every viewer's old page shared, and where they went ──────────────────────────────────────────────────────────

export const OLD_CREDITS_POINTER: Pred = { role: "link", href: /\/settings\/credits\?kind=ai$/ };
export const creditsMovedTo = (slug: string): Pred => ({
  role: "link",
  name: exact(en("billing.credits.manage")),
  href: new RegExp(`^/o/${esc(slug)}/settings/credits\\?kind=stream$`),
});
export const TASK8 = "Task 8: one Manage credits link inside the Usage card, opening the Seazn side";
export const downgrade: OldControl = { id: "Downgrade to Community", old: { role: "button", name: exact(en("billing.downgrade.button")) }, fate: "kept" };
export const competitionLink = (org: { slug: string }, comp: { slug: string; name: string }): OldControl => ({
  id: `link to ${comp.name}`,
  old: { role: "link", href: new RegExp(`^/o/${esc(org.slug)}/c/${esc(comp.slug)}$`) },
  fate: "kept",
});
export const creditsPointer = (slug: string): OldControl => ({ id: "Manage AI credits", old: OLD_CREDITS_POINTER, fate: "moved", now: creditsMovedTo(slug), because: TASK8 });

/** The ⓘ chip's button, named the way the Tip component names it ("About: {title}"). */
export const tipButton = (id: "billing.groups" | "billing.billed-by"): Pred => ({
  role: "button",
  name: exact(en("tips.about", { title: en(`tips.${id}.title`) })),
});
/** The old plan card's chip. The new Your plan card exists only for a viewer with a control to hold, and the same chip heads Who's on this bill
 *  (inside the group panel, which this diff leaves out and the caller asserts separately). */
export const GROUPS_TIP_DROPPED: OldControl = {
  id: "ⓘ One subscription, several organisations (Current plan heading)",
  old: tipButton("billing.groups"),
  fate: "dropped",
  because:
    "Tasks 7/10: the Your plan card is drawn only when it holds a control, and this viewer has none there (a covered guest has no action at all, any other viewer's one action sits in the summary); the same chip still heads Who's on this bill for a payer",
};
export const BILLED_BY_TIP: OldControl = { id: "ⓘ Why the plan is managed elsewhere (covered note)", old: tipButton("billing.billed-by"), fate: "kept" };
