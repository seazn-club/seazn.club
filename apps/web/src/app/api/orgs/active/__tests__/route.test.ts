// Which organisation becomes the active one: only one the caller belongs to. An open page posts here by itself, so being refused is an
// ordinary answer (403) and not a server error. Sport: not applicable.
import { beforeEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ requireUser: vi.fn(), getOrgRole: vi.fn(), setActiveOrgId: vi.fn() }));
vi.mock("@/lib/auth", () => auth);
import { POST } from "../route";

const ORG = "11111111-1111-4111-8111-111111111111";
const post = () => POST(new Request("http://t/api/orgs/active", { method: "POST", body: JSON.stringify({ org_id: ORG }) }));

beforeEach(() => {
  auth.requireUser.mockReset().mockResolvedValue({ id: "user-1" });
  auth.getOrgRole.mockReset().mockResolvedValue("viewer");
  auth.setActiveOrgId.mockReset();
});

it("makes a member's organisation the active one", async () => {
  expect((await post()).status).toBe(200);
  expect(auth.setActiveOrgId.mock.calls).toEqual([[ORG]]);
});

it("answers 403 to somebody who is no member, and leaves the active one as it is", async () => {
  auth.getOrgRole.mockResolvedValue(null);
  const res = await post();
  expect([res.status, await res.json()]).toEqual([403, { ok: false, error: "You are not a member of this organization" }]);
  expect(auth.setActiveOrgId).not.toHaveBeenCalled();
});
