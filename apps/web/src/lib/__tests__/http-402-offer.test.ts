// The 402 WIRE SHAPE (v17 gap #293).
//
// `lib/http.ts`'s `handler` is the only serialiser on the path both org-cap
// refusals actually take (`POST /api/orgs` and `POST /api/billing/group/attach`
// are both non-v1 routes): `extra` merges in at the TOP LEVEL, next to
// feature_key. The envelope is generic — any 402 extra is forwarded — so it is
// pinned with a hand-built error.
//
// The org cap itself stamps NO extra any more: extra organisation places are
// staff-only, so a full
// group's 402 carries no `offer`. The real `assertWithinGroupCap` is driven
// through the envelope below to pin that end to end.
//
// `server/api-v1/http.ts` is pinned too. No v1 route reaches either org cap
// today, so that half is insurance rather than live coverage. Note the SHAPE
// DIFFERS by envelope and that is pre-existing: `handler` merges extra at the
// TOP LEVEL (`body.offer`), v1 merges it INSIDE `error` (`body.error.offer`).
import { describe, expect, it } from "vitest";
import { handler } from "@/lib/http";
import { v1 } from "@/server/api-v1/http";
import { PaymentRequiredError } from "@/lib/errors";
import { assertWithinGroupCap } from "@/lib/billing-group";

const body = async (err: unknown) => {
  const res = await handler(async () => {
    throw err;
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
};

describe("handler — 402 envelope", () => {
  it("merges PaymentRequiredError.extra into the body at the top level", async () => {
    const r = await body(new PaymentRequiredError("orgs.max_owned", { offer: "extra_org" }));
    expect(r.status).toBe(402);
    expect(r.json.offer).toBe("extra_org");
    // The pre-existing contract must survive the merge, not be replaced by it.
    expect(r.json.ok).toBe(false);
    expect(r.json.feature_key).toBe("orgs.max_owned");
    expect(typeof r.json.reason).toBe("string");
  });

  it("carries no offer key when the error carries no extra", async () => {
    const r = await body(new PaymentRequiredError("orgs.max_owned"));
    expect(r.status).toBe(402);
    // Discriminator: the 402 itself must still be the fully-formed one, so
    // "no offer" cannot be satisfied by "no 402 was produced".
    expect(r.json.feature_key).toBe("orgs.max_owned");
    expect("offer" in r.json).toBe(false);
  });
});

describe("handler — the org cap's own 402", () => {
  const capRefusal = (): unknown => {
    try {
      assertWithinGroupCap(5, 5);
    } catch (err) {
      return err;
    }
    throw new Error("premise: a full group (5 of 5) is refused");
  };

  it("a full group's 402 carries no offer", async () => {
    const r = await body(capRefusal());
    expect(r.status).toBe(402);
    expect("offer" in r.json).toBe(false);
  });

  it("…and is still the orgs.max_owned 402, with a reason that names contact rather than Add-ons", async () => {
    const r = await body(capRefusal());
    expect(r.status).toBe(402);
    expect(r.json.feature_key).toBe("orgs.max_owned");
    expect(r.json.reason).toMatch(/contact us/i);
    expect(r.json.reason).not.toMatch(/Add-ons/);
  });
});

const v1Body = async (err: unknown) => {
  const res = await v1(async () => {
    throw err;
  });
  return {
    status: res.status,
    json: (await res.json()) as { error: Record<string, unknown> },
  };
};

describe("v1 — 402 envelope", () => {
  it("merges PaymentRequiredError.extra into error, alongside feature_key", async () => {
    const r = await v1Body(new PaymentRequiredError("orgs.max_owned", { offer: "extra_org" }));
    expect(r.status).toBe(402);
    expect(r.json.error.offer).toBe("extra_org");
    expect(r.json.error.code).toBe("PAYMENT_REQUIRED");
    expect(r.json.error.feature_key).toBe("orgs.max_owned");
  });

  it("carries no offer key when the error carries no extra", async () => {
    const r = await v1Body(new PaymentRequiredError("orgs.max_owned"));
    expect(r.status).toBe(402);
    expect(r.json.error.feature_key).toBe("orgs.max_owned");
    expect("offer" in r.json.error).toBe(false);
  });
});
