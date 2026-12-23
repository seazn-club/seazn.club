// POST /api/cron/external-play-close: one pass of the no-show close. The same x-cron-secret / CRON_SECRET contract as every cron route; the pass
// itself is mocked, so this stays DB-free (the pass: usecases/external-play/__tests__/close-pass.test.ts).
//
// The seam (R3): the cron Worker reads this route's 200 body through ITS OWN `failureCountsOver0` and the REAL `external-play-close` row, both
// imported from apps/cron-worker, never a copy.
import { afterEach, describe, expect, it, vi } from "vitest";

// apps/cron-worker is outside the Fly image's build context, and ci.yml type-checks apps/web inside that image, so the
// specifiers are computed (stream-tick/route.test.ts's reason): vitest still loads the REAL modules.
type Job = { id: string; path: string; failureCounts?: readonly string[] };
const cronSrc = (file: string) => new URL(`../../../../../../cron-worker/src/${file}`, import.meta.url).href;
const { failureCountsOver0 } = (await import(/* @vite-ignore */ cronSrc("call.ts"))) as {
  failureCountsOver0: (job: Job, bodyText: string | null) => Record<string, number | "unreadable">;
};
const { JOBS } = (await import(/* @vite-ignore */ cronSrc("schedule.ts"))) as { JOBS: readonly Job[] };
const { SECOND_PASS_AT_MS } = (await import(/* @vite-ignore */ cronSrc("run.ts"))) as { SECOND_PASS_AT_MS: number };
const ROW = JOBS.find((j) => j.id === "external-play-close");

const hdrs = vi.hoisted(() => ({ store: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => hdrs.store }));

const closeMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/usecases/external-play", () => ({ closeNoShows: closeMock }));

import { NO_SHOW_CLOSE_BUDGET_MS } from "@/server/usecases/external-play/sweep/pass-limits";
import { POST } from "./route";

afterEach(() => {
  vi.unstubAllEnvs();
  hdrs.store = new Headers();
  closeMock.mockReset();
});

describe("POST /api/cron/external-play-close", () => {
  it("refuses without the secret (401) and when none is configured (503), never running the pass", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect((await POST()).status).toBe(401);
    hdrs.store = new Headers({ "x-cron-secret": "wrong" });
    expect((await POST()).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await POST()).status).toBe(503);
    expect(closeMock).not.toHaveBeenCalled();
  });

  it("runs ONE pass with production deps; the Worker's real row reads a big round's passes as healthy and a board that failed as degraded", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    hdrs.store = new Headers({ "x-cron-secret": "s3cret" });
    expect(ROW, "the external-play-close row").toBeDefined();
    const clean = { skipped: 0, scanned: 3, noShows: 2, heldForOrganiser: 1, deferred: 0, failed: 0, failures: [] };
    const cases: [string, object, Record<string, number | "unreadable">][] = [
      ["a clean pass", clean, {}],
      ["a pass whose time ran out", { ...clean, deferred: 39 }, {}],
      ["a pass that found one still working", { ...clean, scanned: 0, noShows: 0, heldForOrganiser: 0, skipped: 1 }, {}],
      ["a board that could not be closed", { ...clean, failed: 1, failures: [{ job: "no_show", fixtureId: "f-1", code: "X" }] }, { "data.failed": 1 }],
    ];
    for (const [name, report, want] of cases) {
      closeMock.mockResolvedValueOnce(report);
      const res = await POST();
      expect(res.status, name).toBe(200);
      const text = await res.text();
      expect(JSON.parse(text), name).toEqual({ ok: true, data: report });
      expect(failureCountsOver0(ROW!, text), name).toEqual(want);
    }
    expect(closeMock).toHaveBeenCalledTimes(cases.length);
    // No deps: every org, the database's clock, the lock.
    expect(closeMock).toHaveBeenCalledWith();
  });

  it("a pass is over before the Worker's second pass of the minute starts one", () => {
    expect(NO_SHOW_CLOSE_BUDGET_MS).toBeGreaterThan(0);
    expect(NO_SHOW_CLOSE_BUDGET_MS).toBeLessThan(SECOND_PASS_AT_MS);
  });
});
