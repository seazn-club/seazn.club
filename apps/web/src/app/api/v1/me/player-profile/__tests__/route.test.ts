// /api/v1/me/player-profile: who the door lets in (spec 2026-12-22 player home and public profile, Part 2 "Turning it on"; staff viewing
// as a player are refused). What each function does is usecases/__tests__/player-profile-link.test.ts's.
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ session: null as { user: { id: string }; impersonated: boolean } | null }));
vi.mock("@/lib/auth", async () => {
  const { AuthError } = await import("@/lib/errors");
  return {
    getCurrentSession: async () => auth.session,
    requireUser: async () => {
      if (!auth.session) throw new AuthError("Not authenticated");
      return auth.session.user;
    },
  };
});
const usecase = vi.hoisted(() => ({
  getMyPlayerProfile: vi.fn<(...given: unknown[]) => Promise<unknown>>(async () => ({ did: "read" })),
  turnOnMyPlayerProfile: vi.fn<(...given: unknown[]) => Promise<unknown>>(async () => ({ did: "on" })),
  turnOffMyPlayerProfile: vi.fn<(...given: unknown[]) => Promise<unknown>>(async () => ({ did: "off" })),
  renameMyPlayerProfile: vi.fn<(...given: unknown[]) => Promise<unknown>>(async () => ({ did: "rename" })),
}));
vi.mock("@/server/usecases/player-profile", () => usecase);

import { DELETE, GET, PATCH, PUT } from "../route";

const send = (method: string, body?: unknown) =>
  new Request("http://localhost/api/v1/me/player-profile", { method, body: body === undefined ? undefined : JSON.stringify(body) });
const WRITES = {
  PUT: () => PUT(send("PUT", { name: "Sam Lee" })),
  PATCH: () => PATCH(send("PATCH", { name: "Sam Lee" })),
  DELETE: () => DELETE(),
};

describe("/api/v1/me/player-profile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.session = { user: { id: "me" }, impersonated: false };
  });

  it("acts for the signed-in account, with the name trimmed", async () => {
    expect((await GET()).status).toBe(200);
    expect((await PUT(send("PUT", { name: "  Sam Lee " }))).status).toBe(200);
    expect((await PUT(send("PUT", { name: "Sam Lee", dob: "1990-05-06", replaces: "Sam" }))).status).toBe(200);
    expect((await PATCH(send("PATCH", { name: "Sam L" }))).status).toBe(200);
    expect((await DELETE()).status).toBe(200);
    expect(usecase.getMyPlayerProfile.mock.calls).toEqual([["me"]]);
    expect(usecase.turnOnMyPlayerProfile.mock.calls).toEqual([["me", "Sam Lee", undefined, undefined], ["me", "Sam Lee", "1990-05-06", "Sam"]]);
    expect(usecase.renameMyPlayerProfile.mock.calls).toEqual([["me", "Sam L"]]);
    expect(usecase.turnOffMyPlayerProfile.mock.calls).toEqual([["me"]]);
  });

  it.each(Object.entries(WRITES))("refuses a staff view: %s", async (_, call) => {
    auth.session = { user: { id: "me" }, impersonated: true };
    const res = await call();
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).toContain("PROFILE_IMPERSONATED");
    for (const fn of [usecase.turnOnMyPlayerProfile, usecase.turnOffMyPlayerProfile, usecase.renameMyPlayerProfile]) expect(fn).not.toHaveBeenCalled();
  });

  it.each(Object.entries({ GET, ...WRITES }))("needs a session: %s", async (_, call) => {
    auth.session = null;
    expect((await call()).status).toBe(401);
    for (const fn of Object.values(usecase)) expect(fn).not.toHaveBeenCalled();
  });

  it("refuses a name that is no name, and any field beside it", async () => {
    const bodies = [{}, { name: "  " }, { name: "..." }, { name: "a".repeat(81) }, { name: "Sam\u202e" }, { name: "Sam", slug: "mine" }, { name: "Sam", dob: "2001-02-30" }];
    for (const body of bodies) expect((await PUT(send("PUT", body))).status, JSON.stringify(body)).toBe(400);
    expect(bodies.length).toBe(7);
    expect(usecase.turnOnMyPlayerProfile).not.toHaveBeenCalled();
  });
});
