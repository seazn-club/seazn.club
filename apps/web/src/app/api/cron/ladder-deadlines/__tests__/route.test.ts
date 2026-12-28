// POST /api/cron/ladder-deadlines: the x-cron-secret contract of every cron route here, and one unscoped pass. The pass is mocked, so this file never
// sweeps the shared database: the pass itself is server/usecases/__tests__/ladder-deadlines-w7b-ladder.test.ts.
import { afterEach, expect, it, vi } from "vitest";

const hdrs = vi.hoisted(() => ({ store: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => hdrs.store }));
const sweep = vi.hoisted(() => vi.fn());
vi.mock("@/server/usecases/ladder-selfserve", () => ({ sweepLadderDeadlines: sweep }));

import { POST } from "../route";

afterEach(() => {
  vi.unstubAllEnvs();
  sweep.mockReset();
});

it("503 with no secret configured, 401 on a wrong one, and one pass with nothing scoped on the right one", async () => {
  hdrs.store = new Headers({ "x-cron-secret": "s3cret" });
  vi.stubEnv("CRON_SECRET", "");
  expect((await POST()).status).toBe(503);
  vi.stubEnv("CRON_SECRET", "another");
  expect((await POST()).status).toBe(401);
  expect(sweep).not.toHaveBeenCalled();

  vi.stubEnv("CRON_SECRET", "s3cret");
  const report = { checked: 1, confirmed: 1, walkovers: 0, reminded: 0, skipped: {}, failed: 0, deferred: 0 };
  sweep.mockResolvedValue(report);
  const res = await POST();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, data: report });
  expect(sweep.mock.calls).toEqual([[]]);
});
