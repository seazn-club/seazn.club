// Start competition, the outcome of each division when its start does not go through - without a database. The tenant
// reads are a fake `withTenant` answering three statements, and each division's rehearsal and start are scripted, so the
// two rules below are judged on `startCompetition`'s own classification, not on a seed:
//
//  1. A division whose start fails with a server fault (5xx) is reported `failed` AND paged (Sentry), as `v1` pages a 5xx it
//     answers - the bulk route answers 200, so its own catch never sees it. A refusal (4xx) is `blocked` and is not paged.
//  2. Two organisers at once: a start refused because the other organiser's start landed first reads `already_started`
//     (the division is running), while a refusal on a division still in setup stays `blocked`.
//  3. Start competition also publishes (owner, 2026-12-22): a DRAFT with a division started is published, then live, through
//     the competition PATCH's own usecase; nothing started, nothing published; a refused publish is reported with its reason
//     and the started division stays started; an already-published competition is not patched.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";

interface Div {
  id: string;
  name: string;
  slug: string;
  status: string;
}

const db = vi.hoisted(() => ({
  divisions: [] as { id: string; name: string; slug: string; status: string }[],
  /** The status a re-read after a refused start sees (another organiser's start may have landed). */
  statusAfter: new Map<string, string>(),
  /** The competition's status: what the run reads first, and what it reads again before publishing (the scripted PATCH moves it). */
  competitionStatus: "published",
}));

vi.mock("@/lib/db", () => ({
  withTenant: vi.fn(async (_org: string, fn: (tx: unknown) => unknown) => {
    const tx = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join("?");
      if (q.includes("from competitions where id")) {
        return Promise.resolve(q.includes("select status") ? [{ status: db.competitionStatus }] : [{ id: "c1", status: db.competitionStatus }]);
      }
      if (q.includes("from divisions") && q.includes("competition_id")) return Promise.resolve(db.divisions);
      if (q.includes("select status from divisions where id")) {
        const s = db.statusAfter.get(values[0] as string);
        return Promise.resolve(s ? [{ status: s }] : []);
      }
      throw new Error(`premise: the fake answers no other statement: ${q}`);
    };
    return fn(tx);
  }),
}));

const schedule = vi.hoisted(() => ({
  rehearseStartDivision: vi.fn<(auth: unknown, id: string) => Promise<{ alreadyStarted: boolean }>>(),
  startDivision: vi.fn<(auth: unknown, id: string) => Promise<{ started: boolean; generated?: number }>>(),
}));
vi.mock("../schedule", () => schedule);

const competitions = vi.hoisted(() => ({ patchCompetition: vi.fn<(auth: unknown, id: string, patch: { status?: string }) => Promise<unknown>>() }));
vi.mock("../competitions", () => competitions);

const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock("@sentry/nextjs", () => sentry);
vi.mock("@/server/logger", () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

const { previewCompetitionStart, startCompetition } = await import("../competition-start");

const AUTH = { orgId: "o1" } as AuthCtx;
const div = (id: string): Div => ({ id, name: id, slug: id, status: "setup" });

beforeEach(() => {
  db.divisions = [];
  db.statusAfter.clear();
  db.competitionStatus = "published";
  competitions.patchCompetition.mockReset();
  competitions.patchCompetition.mockImplementation(async (_a, _id, patch) => {
    if (patch.status) db.competitionStatus = patch.status;
    return {};
  });
  schedule.rehearseStartDivision.mockReset();
  schedule.startDivision.mockReset();
  sentry.captureException.mockReset();
});

describe("startCompetition outcomes", () => {
  it("the empty case: a competition with no division starts nothing and pages nothing", async () => {
    const out = await startCompetition(AUTH, "c1");
    expect(out).toMatchObject({ started: 0, blocked: 0, failed: 0, already_started: 0, divisions: [] });
    expect(schedule.startDivision).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("a server fault is failed and paged once; a refusal is blocked and not paged", async () => {
    db.divisions = [div("fault"), div("refused")];
    const fault = new Error("connection reset");
    schedule.rehearseStartDivision.mockImplementation(async (_a, id) => {
      if (id === "fault") throw fault;
      throw new HttpError(422, "not ready", "STAGE_NOT_READY");
    });
    db.statusAfter.set("fault", "setup").set("refused", "setup");

    const out = await startCompetition(AUTH, "c1");
    const by = new Map(out.divisions.map((d) => [d.division_id, d]));
    expect(by.get("fault")).toMatchObject({ outcome: "failed", reason: { status: 500 } });
    expect(by.get("refused")).toMatchObject({ outcome: "blocked", reason: { status: 422, code: "STAGE_NOT_READY" } });
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).toHaveBeenCalledWith(fault);
  });

  it("a start the other organiser's start beat reads already_started; one refused in setup stays blocked", async () => {
    db.divisions = [div("raced"), div("refused")];
    schedule.rehearseStartDivision.mockResolvedValue({ alreadyStarted: false });
    schedule.startDivision.mockRejectedValue(new HttpError(422, "stage already drawn", "SOME_DRAW_REFUSAL"));
    db.statusAfter.set("raced", "active").set("refused", "setup");

    const out = await startCompetition(AUTH, "c1");
    const by = new Map(out.divisions.map((d) => [d.division_id, d]));
    expect(schedule.startDivision).toHaveBeenCalledTimes(2);
    expect(by.get("raced")).toEqual({ division_id: "raced", name: "raced", slug: "raced", outcome: "already_started" });
    expect(by.get("refused")).toMatchObject({ outcome: "blocked", reason: { code: "SOME_DRAW_REFUSAL" } });
    expect({ started: out.started, blocked: out.blocked, already: out.already_started }).toEqual({ started: 0, blocked: 1, already: 1 });
  });

  it("a draft with a division started is published, then live, through the competition PATCH; the preview says so first", async () => {
    db.competitionStatus = "draft";
    db.divisions = [div("ready"), div("refused")];
    schedule.rehearseStartDivision.mockImplementation(async (_a, id) => {
      if (id === "refused") throw new HttpError(422, "not ready", "STAGE_NOT_READY");
      return { alreadyStarted: false };
    });
    schedule.startDivision.mockResolvedValue({ started: true, generated: 6 });

    expect((await previewCompetitionStart(AUTH, "c1")).publishes).toBe(true);
    const out = await startCompetition(AUTH, "c1");
    expect(out.publish).toEqual({ outcome: "published" });
    expect(competitions.patchCompetition.mock.calls.map((c) => c[2])).toEqual([{ status: "published" }, { status: "live" }]);
  });

  it("a draft where nothing starts is not published, and its preview does not promise it", async () => {
    db.competitionStatus = "draft";
    db.divisions = [div("refused")];
    schedule.rehearseStartDivision.mockRejectedValue(new HttpError(422, "not ready", "STAGE_NOT_READY"));

    expect((await previewCompetitionStart(AUTH, "c1")).publishes).toBe(false);
    const out = await startCompetition(AUTH, "c1");
    expect(out).toMatchObject({ started: 0, publish: { outcome: "unchanged" } });
    expect(competitions.patchCompetition).not.toHaveBeenCalled();
  });

  it("a refused publish is reported with its reason, and the started division stays started", async () => {
    db.competitionStatus = "draft";
    db.divisions = [div("ready")];
    schedule.rehearseStartDivision.mockResolvedValue({ alreadyStarted: false });
    schedule.startDivision.mockResolvedValue({ started: true, generated: 6 });
    competitions.patchCompetition.mockRejectedValue(new HttpError(402, "public competitions limit reached", "PAYMENT_REQUIRED"));

    const out = await startCompetition(AUTH, "c1");
    expect(out.divisions[0]).toMatchObject({ division_id: "ready", outcome: "started" });
    expect(out.publish).toMatchObject({ outcome: "refused", reason: { status: 402 } });
    // Refused at publish: never moved to live, and a refusal is not a fault to page.
    expect(competitions.patchCompetition).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("an already-published competition is not patched: the divisions' own start moves it to live", async () => {
    db.divisions = [div("ready")];
    schedule.rehearseStartDivision.mockResolvedValue({ alreadyStarted: false });
    schedule.startDivision.mockResolvedValue({ started: true, generated: 6 });

    expect((await previewCompetitionStart(AUTH, "c1")).publishes).toBe(false);
    const out = await startCompetition(AUTH, "c1");
    expect(out.publish).toEqual({ outcome: "unchanged" });
    expect(competitions.patchCompetition).not.toHaveBeenCalled();
  });

  it("an API key below manage starts the divisions but does not publish: the PATCH's door is manage", async () => {
    db.competitionStatus = "draft";
    db.divisions = [div("ready")];
    schedule.rehearseStartDivision.mockResolvedValue({ alreadyStarted: false });
    schedule.startDivision.mockResolvedValue({ started: true, generated: 6 });
    const scorerKey = { orgId: "o1", via: "api_key", keyScopes: ["score"] } as unknown as AuthCtx;
    const managerKey = { orgId: "o1", via: "api_key", keyScopes: ["manage"] } as unknown as AuthCtx;

    expect((await previewCompetitionStart(scorerKey, "c1")).publishes).toBe(false);
    const out = await startCompetition(scorerKey, "c1");
    expect(out.divisions[0]?.outcome).toBe("started");
    expect(out.publish).toMatchObject({ outcome: "refused", reason: { status: 403 } });
    expect(competitions.patchCompetition).not.toHaveBeenCalled();

    // The positive pair: a manage key publishes, so the refusal above is the scope's, not the key's.
    expect((await previewCompetitionStart(managerKey, "c1")).publishes).toBe(true);
    expect((await startCompetition(managerKey, "c1")).publish).toEqual({ outcome: "published" });
  });
});
