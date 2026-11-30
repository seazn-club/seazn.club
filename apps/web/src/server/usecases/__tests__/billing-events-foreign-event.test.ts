// The webhook's screen for events this deployment must acknowledge and leave alone (stg 2026-11-30): another
// environment's objects on the shared Stripe test account, and orgs this database does not have. Pure: the org lookup
// is the caller's, faked here; the real lookup and the route are covered on Postgres by
// app/api/webhooks/stripe/__tests__/env-guard.test.ts.
import { describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { screenForeignEvent } from "../billing-events/foreign-event";

const KNOWN = "11111111-1111-4111-8111-111111111111";
const GONE = "22222222-2222-4222-8222-222222222222";

function event(type: string, object: Record<string, unknown>): Stripe.Event {
  return { id: `evt_${type}`, type, data: { object } } as unknown as Stripe.Event;
}

const deps = (known: string[] = [KNOWN]) => ({
  here: "stg",
  orgExists: vi.fn(async (id: string) => known.includes(id)),
});

describe("screenForeignEvent — another environment", () => {
  // Each object type the web creates or annotates, and where Stripe carries its metadata on the event.
  const tagged: Array<[string, string, Record<string, unknown>]> = [
    ["checkout session", "checkout.session.completed", { metadata: { seazn_env: "local", org_id: KNOWN } }],
    ["subscription", "customer.subscription.updated", { metadata: { seazn_env: "local", org_id: KNOWN } }],
    ["payment intent", "payment_intent.succeeded", { metadata: { seazn_env: "local" } }],
    // Stripe never copies subscription metadata onto the invoice itself, only onto its parent's details.
    ["invoice", "invoice.payment_succeeded", { metadata: {}, parent: { subscription_details: { metadata: { seazn_env: "local" } } } }],
    ["connect account", "account.updated", { metadata: { seazn_env: "local", org_id: KNOWN } }],
  ];

  it.each(tagged)("a %s tagged by another environment is foreign, before any org lookup", async (_label, type, object) => {
    const d = deps();
    expect(await screenForeignEvent(event(type, object), d)).toEqual({ kind: "other_env", eventEnv: "local", here: "stg" });
    expect(d.orgExists).not.toHaveBeenCalled();
  });

  it("swept every object shape (anti-vacuity)", () => {
    expect(tagged.length).toBe(5);
  });

  it("an object tagged by THIS environment, for a known org, passes", async () => {
    const d = deps();
    expect(await screenForeignEvent(event("checkout.session.completed", { metadata: { seazn_env: "stg", org_id: KNOWN } }), d)).toBeNull();
    expect(d.orgExists).toHaveBeenCalledWith(KNOWN);
  });

  it("an untagged object for a known org passes (older objects, or made outside the web)", async () => {
    expect(await screenForeignEvent(event("checkout.session.completed", { metadata: { org_id: KNOWN } }), deps())).toBeNull();
  });

  it("an object with no metadata at all passes and looks nothing up (a charge, a payout)", async () => {
    const d = deps();
    expect(await screenForeignEvent(event("charge.refunded", { id: "ch_1" }), d)).toBeNull();
    expect(d.orgExists).not.toHaveBeenCalled();
  });

  it("a blank tag reads as untagged", async () => {
    expect(await screenForeignEvent(event("checkout.session.completed", { metadata: { seazn_env: "  ", org_id: KNOWN } }), deps())).toBeNull();
  });
});

describe("screenForeignEvent — an org this database does not have", () => {
  it("an untagged purchase naming an unknown org_id is foreign", async () => {
    expect(await screenForeignEvent(event("checkout.session.completed", { metadata: { org_id: GONE } }), deps())).toEqual({
      kind: "unknown_org",
      orgId: GONE,
    });
  });

  it("an own-environment purchase naming an unknown org is foreign too (a database reset under a live Stripe object)", async () => {
    expect(
      await screenForeignEvent(event("checkout.session.completed", { metadata: { seazn_env: "stg", org_id: GONE } }), deps()),
    ).toEqual({ kind: "unknown_org", orgId: GONE });
  });

  it("a size pack names its org as target_org_id", async () => {
    expect(
      await screenForeignEvent(event("checkout.session.completed", { metadata: { kind: "size_pack", target_org_id: GONE } }), deps()),
    ).toEqual({ kind: "unknown_org", orgId: GONE });
  });

  it("an invoice names its org on the parent subscription's details", async () => {
    const inv = { metadata: {}, parent: { subscription_details: { metadata: { org_id: GONE } } } };
    expect(await screenForeignEvent(event("invoice.payment_succeeded", inv), deps())).toEqual({ kind: "unknown_org", orgId: GONE });
  });

  it("every named org must exist: one known and one gone is foreign", async () => {
    const md = { kind: "size_pack", org_id: KNOWN, target_org_id: GONE };
    expect(await screenForeignEvent(event("checkout.session.completed", { metadata: md }), deps())).toEqual({
      kind: "unknown_org",
      orgId: GONE,
    });
  });

  it("a lookup failure is NOT an unknown org: it throws, so the webhook answers 5xx and Stripe retries", async () => {
    const d = { here: "stg", orgExists: vi.fn(async () => Promise.reject(new Error("connection terminated"))) };
    await expect(screenForeignEvent(event("checkout.session.completed", { metadata: { org_id: KNOWN } }), d)).rejects.toThrow(
      "connection terminated",
    );
  });
});
