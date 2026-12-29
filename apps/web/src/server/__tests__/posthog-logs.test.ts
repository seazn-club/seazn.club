import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("server logs to PostHog", () => {
  it("sends info and above, scrubbed, to the logs endpoint with the project token", async () => {
    const requests: { auth: string | undefined; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        requests.push({ auth: req.headers.authorization, body });
        res.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    vi.stubEnv("POSTHOG_LOGS", "on");
    vi.stubEnv("POSTHOG_HOST", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.stubEnv("POSTHOG_KEY", "phc_test");
    vi.stubEnv("LOG_LEVEL", "debug");
    const { log } = await import("@/server/logger");
    const { flushPosthogLogs } = await import("@/server/posthog-logs");

    const { stdoutStream } = await import("@/server/client-reports/receive");

    log.debug("debug-line-stays-local");
    log.info({ orgId: "org_1", path: "/score/dl_secretpath123" }, "info-line");
    const err = Object.assign(new Error("duplicate key"), { detail: "Key (email)=(a@b.example) already exists." });
    log.error({ err }, "error-line");
    // The client reports' over-budget line goes to stdout only.
    stdoutStream(log).write('{"level":40,"msg":"over-budget-line"}\n');
    await flushPosthogLogs();
    server.close();

    const sent = requests.map((r) => r.body).join("");
    expect(requests[0]?.auth).toBe("Bearer phc_test");
    expect(sent).toContain("info-line");
    expect(sent).toContain("org_1");
    expect(sent).toContain("error-line");
    expect(sent).toContain("duplicate key");
    expect(sent).not.toContain("debug-line-stays-local");
    expect(sent).not.toContain("over-budget-line");
    expect(sent).not.toContain("dl_secretpath123");
    expect(sent).not.toContain("a@b.example");
  });
});
