// The /pricing Event Pass column's call-to-action (task 19, spec D3; reshaped by plan-billing-redesign PR 6 Task 12, owner ruling B 2026-12-14).
//
// The column used to send EVERY reader to /login?tab=signup. For a signed-in organiser that is a dead end: they already have an account, and the
// page that sells the pass (routes.competitionUpgrade) needs a competition, which a marketing page does not have. So a signed-in reader is
// handed to the console, where the competition list offers the pass per competition.
//
// That includes a reader on a paid plan. The column used to tell them the pass "would sit dormant", which is false: a pass overlays any plan and
// takes the better value per axis (lib/entitlements.ts). They take the same hand-off; what differs is the words on the page (the pitch and
// "Add a pass"), which the page's own test covers, not the route.
import { describe, expect, it } from "vitest";
import { passCtaVariant } from "@/lib/pass-cta";

describe("passCtaVariant", () => {
  it("sends an anonymous visitor to signup, exactly as before", () => {
    expect(passCtaVariant({ signedIn: false })).toBe("signup");
  });

  it("hands every signed-in reader to the console, whatever their plan", () => {
    expect(passCtaVariant({ signedIn: true })).toBe("console");
  });
});
