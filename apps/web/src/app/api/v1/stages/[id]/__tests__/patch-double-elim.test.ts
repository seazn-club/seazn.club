// W6 app B, Task 9 (X-DE-9) - the route half of the grand-final reset setting: `PATCH /stages/{id}` with `{ bracketReset }`. The usecase
// is double-elim-reset-setting.test.ts's on Postgres; what that suite cannot see without a database is the HANDLER: the body's shape
// picking the double-elimination usecase and neither of the others, the strict body refusing an empty object, a typo, a non-boolean or a MIXED
// body (a Swiss or knockout key beside `bracketReset`) before the usecase, the auth door opening first (#376), and the refusals' machine-readable
// code surviving the envelope. Harness as patch-knockout.test.ts: the auth door and the usecases mocked, the real handler and the real `v1()` envelope.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/errors";
import { DOUBLE_ELIM_REFUSALS } from "@/lib/double-elim-refusals";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { patchSwissStage as SwissFn } from "@/server/usecases/swiss-rounds-admin";
import type { patchDoubleElimStage as DeFn, patchKnockoutStage as KoFn } from "@/server/usecases/stages";

const AUTH: AuthCtx = { orgId: "org1", via: "session", userId: "user1", role: "owner", keyId: null };
const STAGE_ID = "11111111-1111-4111-8111-111111111111";

const deMock = vi.hoisted(() => vi.fn<typeof DeFn>());
const koMock = vi.hoisted(() => vi.fn<typeof KoFn>());
const swissMock = vi.hoisted(() => vi.fn<typeof SwissFn>());
const authMock = vi.hoisted(() => vi.fn(async () => AUTH));
vi.mock("@/server/usecases/swiss-rounds-admin", () => ({ patchSwissStage: swissMock }));
vi.mock("@/server/usecases/stages", () => ({
  deleteStage: vi.fn(),
  getStageWithTableRules: vi.fn(),
  patchKnockoutStage: koMock,
  patchDoubleElimStage: deMock,
}));
vi.mock("@/server/api-v1/auth", () => ({ requireResourceAuth: authMock }));

import { PATCH } from "../route";

const ctx = { params: Promise.resolve({ id: STAGE_ID }) };
const patch = (body: string) =>
  new Request(`http://localhost/api/v1/stages/${STAGE_ID}`, { method: "PATCH", headers: { "content-type": "application/json" }, body });

interface ErrorEnvelope {
  ok: false;
  error: { code: string; message: string; [k: string]: unknown };
}

beforeEach(() => {
  deMock.mockReset();
  koMock.mockReset();
  swissMock.mockReset();
  authMock.mockReset();
  authMock.mockResolvedValue(AUTH);
  deMock.mockResolvedValue({ stage: { id: STAGE_ID } as never, changed: true, reset_fixture_id: null, released_slot: null });
  koMock.mockResolvedValue({ stage_id: STAGE_ID, thirdPlace: "playoff", regenerated: true });
  swissMock.mockResolvedValue({ rounds: 3, chess: false, swiss_rounds: null, shells: { added: 0, removed: 0, slots_freed: 0 } } as never);
});

describe("PATCH /api/v1/stages/{id} - a double elimination's grand-final reset", () => {
  it.each([true, false])("%s reaches the double-elimination usecase verbatim, behind the stage's write door, and never the other two", async (bracketReset) => {
    deMock.mockResolvedValueOnce({ stage: { id: STAGE_ID } as never, changed: true, reset_fixture_id: bracketReset ? "f-reset" : null, released_slot: bracketReset ? null : { fixture_id: "f-held" } });
    const res = await PATCH(patch(JSON.stringify({ bracketReset })), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      data: { changed: true, reset_fixture_id: bracketReset ? "f-reset" : null, released_slot: bracketReset ? null : { fixture_id: "f-held" } },
    });
    expect(authMock.mock.calls[0]).toEqual([expect.any(Request), "stage", STAGE_ID, "write"]);
    expect(deMock.mock.calls).toEqual([[AUTH, STAGE_ID, { bracketReset }]]);
    expect(koMock).not.toHaveBeenCalled();
    expect(swissMock).not.toHaveBeenCalled();
  });

  it("a knockout body and a Swiss body still reach their own usecases, and never this one", async () => {
    expect((await PATCH(patch(JSON.stringify({ thirdPlace: "shared" })), ctx)).status).toBe(200);
    expect((await PATCH(patch(JSON.stringify({ rounds: 3 })), ctx)).status).toBe(200);
    expect(koMock.mock.calls).toEqual([[AUTH, STAGE_ID, { thirdPlace: "shared" }]]);
    expect(swissMock.mock.calls).toEqual([[AUTH, STAGE_ID, { rounds: 3 }]]);
    expect(deMock).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty object", "{}"],
    ["a misspelt key", JSON.stringify({ bracketreset: true })],
    ["a string", JSON.stringify({ bracketReset: "true" })],
    ["a number", JSON.stringify({ bracketReset: 1 })],
    ["null", JSON.stringify({ bracketReset: null })],
    ["an unknown key beside a good one", JSON.stringify({ bracketReset: true, name: "x" })],
    ["Swiss keys beside bracketReset (one door, one setting at a time)", JSON.stringify({ bracketReset: true, rounds: 3 })],
    ["a knockout key beside bracketReset", JSON.stringify({ bracketReset: true, thirdPlace: "playoff" })],
  ])("400s %s and edits nothing", async (_label, body) => {
    const res = await PATCH(patch(body), ctx);
    const json = (await res.json()) as ErrorEnvelope;
    expect(res.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION");
    expect(deMock).not.toHaveBeenCalled();
    expect(koMock).not.toHaveBeenCalled();
    expect(swissMock).not.toHaveBeenCalled();
  });

  it("refuses an unauthorised caller for AUTH, not for the shape of its body", async () => {
    authMock.mockRejectedValueOnce(new HttpError(403, "Forbidden"));
    const res = await PATCH(patch("{bracketReset"), ctx);
    expect(res.status).toBe(403);
    expect(deMock).not.toHaveBeenCalled();
  });

  it("passes RESET_SETTING_LOCKED and STAGE_NOT_DOUBLE_ELIM (both 422) through the envelope intact", async () => {
    let seen = 0;
    for (const code of ["RESET_SETTING_LOCKED", "STAGE_NOT_DOUBLE_ELIM"] as const) {
      const row = DOUBLE_ELIM_REFUSALS[code];
      deMock.mockRejectedValueOnce(new HttpError(row.status, row.en, code));
      const res = await PATCH(patch(JSON.stringify({ bracketReset: false })), ctx);
      const json = (await res.json()) as ErrorEnvelope;
      expect(res.status, code).toBe(422);
      expect(json.error, code).toMatchObject({ code, message: row.en });
      seen++;
    }
    expect(seen, "anti-vacuity: both refusals driven").toBe(2);
  });
});
