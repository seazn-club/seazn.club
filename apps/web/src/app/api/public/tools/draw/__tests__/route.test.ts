import { afterEach, describe, expect, it, vi } from "vitest";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.42" }),
}));

const { POST } = await import("../route");

function req(body: unknown) {
  return new Request("http://localhost:3000/api/public/tools/draw", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  __setRateLimitCounterForTests(null);
});

describe("POST /api/public/tools/draw", () => {
  it("returns 200 with a real single-elimination draw and americano draw", async () => {
    const res = await POST(req({ tool: "bracket-generator", variant: "single", entrants: ["A", "B", "C", "D"] }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tool).toBe("bracket-generator");
    expect(json.rounds).toBe(2);
    expect(json.matchCount).toBe(3);

    const am = await POST(
      req({ tool: "americano-generator", variant: "americano", entrants: ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"], courtCount: 2, rounds: 3 }),
    );
    expect(am.status).toBe(200);
    const amJson = await am.json();
    expect(amJson.tool).toBe("americano-generator");
    expect(amJson.rounds).toHaveLength(3);
  });

  it("returns 400 on malformed JSON or invalid input (< 2 entrants or unknown tool)", async () => {
    const badJson = new Request("http://localhost:3000/api/public/tools/draw", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad",
    });
    expect((await POST(badJson)).status).toBe(400);
    const res1 = await POST(req({ tool: "bracket-generator", entrants: ["OnlyOne"] }));
    expect(res1.status).toBe(400);
    const res2 = await POST(req({ tool: "not-a-tool", entrants: ["A", "B"] }));
    expect(res2.status).toBe(400);
  });

  it("enforces rate limits with 429", async () => {
    __setRateLimitCounterForTests(async () => ({ count: 999, ttlMs: 5000 }));
    const res = await POST(req({ tool: "bracket-generator", entrants: ["A", "B", "C", "D"] }));
    expect(res.status).toBe(429);
  });
});
