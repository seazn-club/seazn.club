// PATCH /api/v1/me/persons/{id}/consent: whose switches these are. A club's "Show my name publicly" puts it on the player's public
// profile, so a staff member's view of the account is refused as that profile's own writes refuse it. What a switch does is
// server/usecases/__tests__/me.test.ts's.
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ session: null as { user: { id: string }; impersonated: boolean } | null }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getCurrentSession: async () => auth.session,
}));
const setMyConsent = vi.hoisted(() => vi.fn<(...given: unknown[]) => Promise<unknown>>(async () => ({ public_name: true })));
vi.mock("@/server/usecases/me", () => ({ setMyConsent }));

import { PATCH } from "../route";

const PERSON = "0f0e0d0c-0b0a-4908-8706-050403020100";
const patch = () =>
  PATCH(new Request(`http://localhost/api/v1/me/persons/${PERSON}/consent`, { method: "PATCH", body: JSON.stringify({ public_name: true }) }), {
    params: Promise.resolve({ id: PERSON }),
  });

describe("PATCH /api/v1/me/persons/{id}/consent", () => {
  beforeEach(() => {
    setMyConsent.mockClear();
    auth.session = { user: { id: "me" }, impersonated: false };
  });

  it("sets the signed-in player's own switch", async () => {
    expect((await patch()).status).toBe(200);
    expect(setMyConsent.mock.calls).toEqual([["me", PERSON, { public_name: true }]]);
  });

  it("refuses a staff view, and changes nothing", async () => {
    auth.session = { user: { id: "me" }, impersonated: true };
    const res = await patch();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "PROFILE_IMPERSONATED" } });
    expect(setMyConsent).not.toHaveBeenCalled();
  });

  it("needs a session", async () => {
    auth.session = null;
    expect((await patch()).status).toBe(401);
    expect(setMyConsent).not.toHaveBeenCalled();
  });
});
