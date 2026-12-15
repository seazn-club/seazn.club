// The account menu's "Plan & Billing" target (owner 2026-12-14: the dropdown opens the billing page directly, under Organisation
// settings). `billingHref` follows the CURRENT organisation, exactly as `settingsHref` does, and is offered to every member of it:
// the billing page (`requireBillingPage`) admits every member, so no role is filtered out here.
import { describe, expect, it } from "vitest";
import { accountMenuModel, type AccountMenuOrgInput } from "@/lib/account-menu";
import { ORG_ROLES } from "@/lib/types";

const org = (id: string, slug: string, role: AccountMenuOrgInput["role"]): AccountMenuOrgInput => ({ id, name: slug, slug, role, logoUrl: null });

describe("accountMenuModel.billingHref", () => {
  it("no organisation: no Plan & Billing item (nothing for it to open)", () => {
    expect(accountMenuModel({ orgs: [], activeOrgId: null, isPlayer: false }).billingHref).toBeNull();
  });

  it("the current org's billing page, and it follows the current org when that changes (second call, other active org)", () => {
    const orgs = [org("o-1", "riverside", "owner"), org("o-2", "kettering", "admin")];
    const a = accountMenuModel({ orgs, activeOrgId: "o-1", isPlayer: false });
    const b = accountMenuModel({ orgs, activeOrgId: "o-2", isPlayer: false });
    expect([a.billingHref, b.billingHref]).toEqual(["/o/riverside/settings/billing", "/o/kettering/settings/billing"]);
  });

  it("every role gets it, a viewer included (the page admits every member)", () => {
    let checked = 0;
    for (const role of ORG_ROLES) {
      const m = accountMenuModel({ orgs: [org("o-1", "riverside", role)], activeOrgId: "o-1", isPlayer: false });
      expect(m.billingHref, role).toBe("/o/riverside/settings/billing");
      checked++;
    }
    expect(checked, "anti-vacuity: every role looked at").toBe(ORG_ROLES.length);
    expect(checked).toBeGreaterThan(0);
  });
});
