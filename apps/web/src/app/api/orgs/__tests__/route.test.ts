import { it, expect, vi, beforeEach } from "vitest";

const createOrgForUser = vi.fn<
  (userId: string, name: string, opts?: unknown) => Promise<{ id: string; name: string; slug: string }>
>(async (_u, name) => ({ id: "org-9", name, slug: "s" }));
vi.mock("@/lib/auth", () => ({
  requireUser: vi.fn(async () => ({ id: "user-1" })),
  createOrgForUser: (...a: [string, string, unknown]) => createOrgForUser(...a),
  setActiveOrgId: vi.fn(async () => {}),
  getUserOrgs: vi.fn(async () => []),
}));
const attachOrgToGroup = vi.fn();
// The REAL price-moment bound (pinnedProrationDate): the route must apply the
// usecase's own rule before it creates anything, not a copy of it.
vi.mock("@/server/usecases/billing-groups", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/usecases/billing-groups")>();
  return {
    pinnedProrationDate: real.pinnedProrationDate,
    PREVIEW_EXPIRED: real.PREVIEW_EXPIRED,
    ATTACH_PREVIEW_MAX_AGE_S: real.ATTACH_PREVIEW_MAX_AGE_S,
    attachOrgToGroup: (...a: unknown[]) => attachOrgToGroup(...a),
  };
});

const post = async (body: unknown) => {
  const { POST } = await import("../route");
  const res = await POST(new Request("http://t/api/orgs", { method: "POST", body: JSON.stringify(body) }));
  return {
    status: res.status,
    json: (await res.json()) as {
      data?: { id: string; attach?: { ok: boolean; charged?: boolean; reason?: string; code?: string } };
      error?: unknown;
      code?: string;
    },
  };
};

beforeEach(() => {
  attachOrgToGroup.mockReset();
  createOrgForUser.mockClear();
});

it("no attachToGroupId → org created individual, attach never called", async () => {
  const r = await post({ name: "Solo" });
  expect(r.status).toBe(200);
  expect(attachOrgToGroup).not.toHaveBeenCalled();
  expect(r.json.data!.attach).toBeUndefined();
});

it("eligible attachToGroupId → attach called, charged surfaced", async () => {
  attachOrgToGroup.mockResolvedValue({ subscription_id: "grp-1", quantity: 2, charged: true });
  const r = await post({ name: "Joiner", attachToGroupId: "11111111-1111-4111-8111-111111111111" });
  expect(attachOrgToGroup).toHaveBeenCalledWith({
    actorUserId: "user-1", orgId: "org-9", subscriptionId: "11111111-1111-4111-8111-111111111111",
  });
  expect(r.json.data!.attach).toEqual({ ok: true, charged: true });
});

it("creates the org as manual, with no attribution argument", async () => {
  const r = await post({ name: "Plain" });
  expect(r.status).toBe(200);
  expect(createOrgForUser).toHaveBeenCalledWith("user-1", "Plain", { source: "manual" });
});

it("attach failure → org still created standalone, reason surfaced (200)", async () => {
  const { HttpError } = await import("@/lib/errors");
  attachOrgToGroup.mockRejectedValue(new HttpError(409, "This billing group has an unpaid invoice. Settle it before adding another organisation."));
  const r = await post({ name: "Joiner", attachToGroupId: "11111111-1111-4111-8111-111111111111" });
  expect(r.status).toBe(200);
  expect(r.json.data!.id).toBe("org-9");
  expect(r.json.data!.attach).toEqual({ ok: false, reason: "This billing group has an unpaid invoice. Settle it before adding another organisation." });
});

it("a declined yearly charge → org created standalone, the decline's code surfaced for the form to translate", async () => {
  // The REAL refusal the usecase throws (lib/subscription-items), not a copy of
  // its fields: the route must carry its machine code through, because the
  // create-org form shows its own translated sentence for it.
  const { cardDeclinedError, CARD_DECLINED } = await import("@/lib/subscription-items");
  attachOrgToGroup.mockRejectedValue(cardDeclinedError());
  const r = await post({ name: "Joiner", attachToGroupId: "11111111-1111-4111-8111-111111111111" });
  expect(r.status).toBe(200);
  expect(r.json.data!.id).toBe("org-9");
  expect(r.json.data!.attach).toEqual({
    ok: false,
    reason: "Your card was declined. Update your payment method and try again.",
    code: CARD_DECLINED,
  });
});

it("an attach failure with no code carries no code key (the shape is unchanged for it)", async () => {
  const { HttpError } = await import("@/lib/errors");
  attachOrgToGroup.mockRejectedValue(new HttpError(502, "We could not update your subscription quantity. Please try again from the billing page."));
  const r = await post({ name: "Joiner", attachToGroupId: "11111111-1111-4111-8111-111111111111" });
  expect(r.json.data!.attach).not.toHaveProperty("code");
});

it("an expired priced moment refuses the whole create BEFORE the organisation exists (re-review m-c)", async () => {
  const { ATTACH_PREVIEW_MAX_AGE_S, PREVIEW_EXPIRED } = await import("@/server/usecases/billing-groups");
  const now = Math.floor(Date.now() / 1000);
  let checked = 0;
  // Older than the bound, and later than now beyond another server's clock.
  for (const stale of [now - ATTACH_PREVIEW_MAX_AGE_S - 120, now + 3600]) {
    createOrgForUser.mockClear();
    const r = await post({
      name: "Joiner",
      attachToGroupId: "11111111-1111-4111-8111-111111111111",
      attachProrationDate: stale,
    });
    expect(r.status, String(stale)).toBe(409);
    expect(r.json.code).toBe(PREVIEW_EXPIRED);
    expect(r.json.code).toBe("preview_expired");
    // Nothing was created, so the form can re-price and send again.
    expect(createOrgForUser).not.toHaveBeenCalled();
    expect(attachOrgToGroup).not.toHaveBeenCalled();
    checked++;
  }
  expect(checked).toBe(2);

  // The positive pair: a moment from the last minute creates and attaches at it.
  attachOrgToGroup.mockResolvedValue({ subscription_id: "grp-1", quantity: 2, charged: true });
  const fresh = now - 60;
  const ok = await post({
    name: "Joiner",
    attachToGroupId: "11111111-1111-4111-8111-111111111111",
    attachProrationDate: fresh,
  });
  expect(ok.status).toBe(200);
  expect(createOrgForUser).toHaveBeenCalledTimes(1);
  expect(attachOrgToGroup).toHaveBeenCalledWith(expect.objectContaining({ prorationDate: fresh }));

  // And a create that is not attaching ignores the moment altogether.
  createOrgForUser.mockClear();
  const solo = await post({ name: "Solo", attachProrationDate: now - ATTACH_PREVIEW_MAX_AGE_S - 120 });
  expect(solo.status).toBe(200);
  expect(createOrgForUser).toHaveBeenCalledTimes(1);
});
