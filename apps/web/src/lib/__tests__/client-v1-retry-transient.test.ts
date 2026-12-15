// G4 T3 (#266): `apiV1(url, { json, retryTransient: true })` rides out a database blip. The server answers a transient driver
// failure 503 TEMPORARILY_UNAVAILABLE with a Retry-After (server/api-v1/http.ts); this is the client half: one more try
// after a short wait, announced to the page as "saving is slow" and cleared when the write settles.
//
// Real `apiV1` against a real `http.Server` (as client-v1.test.ts does): the retry reads the status and the Retry-After off
// a real response. The server answers `Retry-After: 0` so the wait is the smaller of 1 s and 0 - the "or Retry-After if
// smaller" rule - and the test does not sit through a real second.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { SAVING_SLOW_EVENT } from "@/lib/saving-status";

let server: Server | null = null;
const seen: { url: string; body: unknown }[] = [];
const slowStates: boolean[] = [];

async function serve(respond: (req: IncomingMessage, res: ServerResponse, n: number) => void): Promise<string> {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push({ url: req.url ?? "", body: JSON.parse(Buffer.concat(chunks).toString() || "null") });
      respond(req, res, seen.length);
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const sendJson = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};

beforeEach(() => {
  seen.length = 0;
  slowStates.length = 0;
  // The page's window, as far as the saving-slow signal is concerned: a real EventTarget, so the real emitter runs.
  const win = new EventTarget();
  win.addEventListener(SAVING_SLOW_EVENT, (e) => slowStates.push((e as CustomEvent<{ on: boolean }>).detail.on));
  vi.stubGlobal("window", win);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
});

describe("apiV1 retryTransient", () => {
  it("sends the same keyed write again after a 503, returns the second answer, and clears 'saving is slow'", async () => {
    const base = await serve((_req, res, n) =>
      n === 1
        ? sendJson(res, 503, { ok: false, error: { code: "TEMPORARILY_UNAVAILABLE", message: "Server busy" } }, { "Retry-After": "0" })
        : sendJson(res, 200, { ok: true, data: { seq: 7 } }),
    );
    const body = { type: "point", idempotency_key: "key-1" };

    const data = await apiV1<{ seq: number }>(`${base}/api/v1/fixtures/f1/events`, { method: "POST", json: body, retryTransient: true });

    expect(data).toEqual({ seq: 7 });
    expect(seen.map((s) => s.body), "the retry carries the SAME idempotency key, so a write that landed is answered from the ledger").toEqual([body, body]);
    expect(slowStates, "announced on the first retry, cleared once settled").toEqual([true, false]);
  });

  it("never retries a refusal (4xx): one request, the typed error, and no 'saving is slow'", async () => {
    const base = await serve((_req, res) => sendJson(res, 422, { ok: false, error: { code: "VALIDATION", message: "no" } }));

    const failure = await apiV1(`${base}/api/v1/fixtures/f1/events`, {
      method: "POST",
      json: { idempotency_key: "key-2" },
      retryTransient: true,
    }).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(ApiV1Error);
    expect((failure as ApiV1Error).status).toBe(422);
    expect(seen).toHaveLength(1);
    expect(slowStates).toEqual([]);
  });

  it("refuses to run without an idempotency_key: a retry of an unkeyed write could double it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const failure = await apiV1("http://127.0.0.1:1/api/v1/fixtures/f1/events", {
      method: "POST",
      json: { type: "point" },
      retryTransient: true,
    }).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(/idempotency_key/);
    expect(fetchSpy, "the guard answers before any request leaves").not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
