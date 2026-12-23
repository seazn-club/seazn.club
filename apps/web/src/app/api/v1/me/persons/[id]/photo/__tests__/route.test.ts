// /api/v1/me/persons/{id}/photo: whose photo this is. It is on the club's pages and the player's public profile, so a staff member's
// view of the account is refused as the consent switches beside it are. What a photo does is server/usecases/__tests__/me-photo.test.ts's.
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ session: null as { user: { id: string }; impersonated: boolean } | null }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getCurrentSession: async () => auth.session,
  // As the real one reads it: a staff view is signed in as the player.
  requireUser: async () => {
    if (!auth.session) throw new (await importOriginal<typeof import("@/lib/auth")>()).AuthError("Not authenticated");
    return auth.session.user;
  },
}));
const setMyPersonPhoto = vi.hoisted(() => vi.fn<(...given: unknown[]) => Promise<unknown>>(async () => ({ photo: null })));
vi.mock("@/server/usecases/me", () => ({ setMyPersonPhoto }));

import { DELETE, POST } from "../route";

const PERSON = "0f0e0d0c-0b0a-4908-8706-050403020100";
const params = { params: Promise.resolve({ id: PERSON }) };
const upload = () => {
  const body = new FormData();
  body.append("file", new File(["x"], "me.png", { type: "image/png" }));
  return POST(new Request(`http://localhost/api/v1/me/persons/${PERSON}/photo`, { method: "POST", body }), params);
};
const remove = () => DELETE(new Request(`http://localhost/api/v1/me/persons/${PERSON}/photo`, { method: "DELETE" }), params);

describe("/api/v1/me/persons/{id}/photo", () => {
  beforeEach(() => {
    setMyPersonPhoto.mockClear();
    auth.session = { user: { id: "me" }, impersonated: false };
  });

  it("saves and removes the signed-in player's own photo", async () => {
    expect([(await upload()).status, (await remove()).status]).toEqual([200, 200]);
    expect(setMyPersonPhoto.mock.calls).toEqual([["me", PERSON, { contentType: "image/png", bytes: Buffer.from("x") }], ["me", PERSON, null]]);
  });

  it.each([["a new one", upload], ["its removal", remove]])("refuses a staff view %s, and changes nothing", async (_what, send) => {
    auth.session = { user: { id: "me" }, impersonated: true };
    const res = await send();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "PROFILE_IMPERSONATED" } });
    expect(setMyPersonPhoto).not.toHaveBeenCalled();
  });

  it("needs a session", async () => {
    auth.session = null;
    expect([(await upload()).status, (await remove()).status]).toEqual([401, 401]);
    expect(setMyPersonPhoto).not.toHaveBeenCalled();
  });
});
