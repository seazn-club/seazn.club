/**
 * Which Event Pass call-to-action the /pricing column should carry (task 19, spec D3 — entry point 3 of 4; reshaped by plan-billing-redesign
 * PR 6 Task 12, owner ruling B, 2026-12-14).
 *
 * The column used to send everyone to `/login?tab=signup`, which for a signed-in
 * organiser is a dead end: they already have an account, and the one
 * page that can actually sell them a pass — `routes.competitionUpgrade` — needs
 * a competition, which a marketing page does not have. So the signed-in path
 * hands off to the console instead, where the competition list (entry point 4)
 * offers the pass per competition.
 *
 * That is the path for a reader on a PAID plan too. The column used to turn such a reader away with a note that the pass "would sit
 * dormant", and that was false: a pass overlays any plan and the better value wins per axis (`lib/entitlements.ts`), so Pro's matrix is a
 * superset of the pass's everywhere EXCEPT where the pass is bigger (places per division, divisions per competition, courts at once,
 * streams to your own channel, the card fee). What differs for a paid reader is therefore the WORDS on the ticket, not the route: the page
 * pitches the axes where the pass beats their plan (`passPitchAxes`, lib/billing-pass-pitch.ts) and labels the button "Add a pass", and it
 * draws neither when the pass beats their plan nowhere. The plan is read from `orgPlanKey` there, the resolver's own derivation (a lapsed
 * comp or a past_due org beyond its grace resolve as community and are told what a Community reader is told).
 *
 * Pure so the rule is pinned by unit tests rather than a browser run.
 */
export type PassCtaVariant = "signup" | "console";

export function passCtaVariant(opts: { signedIn: boolean }): PassCtaVariant {
  return opts.signedIn ? "console" : "signup";
}
