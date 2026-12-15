// G4 T3 (#266): a database blip is told apart from a bug. The v1() catch-all answered EVERY driver error 500 INTERNAL
// "Server error", so a client could not tell "try again in 2 s" from "this is broken". A TRANSIENT driver error (the
// connection dropped, the pool is full, the server is restarting, a serialisation or deadlock abort) now answers 503
// TEMPORARILY_UNAVAILABLE with a Retry-After, and is still logged and paged; everything else stays 500.
//
// The error below is the driver's OWN: postgres.js raised against a local server that drops the socket on connect.
// A hand-built `{ code: "ECONNRESET" }` would prove only the fixture.
import net from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { v1 } from "../http";
import { buildOpenApiDocument } from "../openapi";
import { apiV1, ApiV1Error, TRANSIENT_RETRY_WAITS_MS } from "@/lib/client-v1";

const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock("@sentry/nextjs", () => sentry);

let dropper: net.Server;
let driverError: Error;

beforeAll(async () => {
  // The client's first bytes are READ, then the connection is reset (RST). A bare `socket.destroy()` on accept is a race: with nothing
  // unread the close is a clean FIN, and postgres.js treats a close before ready as "reconnect" and loops (measured: 60 of 60 hung;
  // CI hit this hook's 30 s timeout), while an RST rejects with the driver's own ECONNRESET (measured: 60 of 60).
  dropper = net.createServer((socket) => socket.once("data", () => socket.resetAndDestroy()));
  await new Promise<void>((resolve) => dropper.listen(0, "127.0.0.1", resolve));
  const { port } = dropper.address() as net.AddressInfo;
  const sql = postgres(`postgres://nobody@127.0.0.1:${port}/none`, { max: 1, connect_timeout: 2, onnotice: () => {} });
  const err = await sql`select 1`.then(
    () => null,
    (e: unknown) => e as Error,
  );
  await sql.end({ timeout: 0 });
  expect(err, "premise: the driver raised a real error").not.toBeNull();
  driverError = err as Error;
});

afterAll(async () => {
  await new Promise<void>((resolve) => dropper.close(() => resolve()));
});

describe("v1 catch-all: a transient driver error", () => {
  it("answers 503 TEMPORARILY_UNAVAILABLE with a Retry-After, without the driver's sentence, and still pages", async () => {
    expect((driverError as { code?: unknown }).code, "premise: a dropped socket is the driver's ECONNRESET").toBe("ECONNRESET");
    sentry.captureException.mockClear();

    const res = await v1(async () => {
      throw driverError;
    });
    const json = (await res.json()) as { ok: boolean; error: { code: string; message: string }; requestId: string };

    expect(res.status).toBe(503);
    // The longest step of the client's own schedule, not a number typed here: see TRANSIENT_RETRY_AFTER_SECONDS.
    expect(res.headers.get("Retry-After")).toBe(String(Math.max(...TRANSIENT_RETRY_WAITS_MS) / 1000));
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("TEMPORARILY_UNAVAILABLE");
    expect(json.error.message).toBe("Server busy");
    expect(typeof json.requestId).toBe("string");
    expect(sentry.captureException, "a blip is still logged and sent to Sentry").toHaveBeenCalledWith(driverError);
  });
});

// G4 final review m1: the server's Retry-After shortens a client wait that is longer than it (`Math.min`), so a hint SMALLER than the last
// step turned the owner's 1 / 2 / 4 s into 1 / 2 / 2 s. The seam is the real answer of `v1()` read by the real `apiV1`: nothing here is a
// header typed into a fixture. The expected waits are the client's own declared schedule.
describe("a transient answer, read by the client that retries it", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("v1()'s own 503 leaves the client's 1 / 2 / 4 s waits as they are (the server's hint does not shorten a step)", async () => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("fetch", async () =>
      v1(async () => {
        throw driverError;
      }),
    );
    // Record every wait the client sets and run it at once, so the test does not sit through seven seconds.
    const waits: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      waits.push(ms ?? 0);
      return realSetTimeout(fn, 0);
    }) as unknown as typeof setTimeout);

    const failure = await apiV1("http://seazn.test/api/v1/fixtures/f1/events", {
      method: "POST",
      json: { type: "point", idempotency_key: "key-m1" },
      retryTransient: true,
    }).catch((e: unknown) => e);

    expect(failure, "the blip outlasts the retries: the typed 503 comes back").toBeInstanceOf(ApiV1Error);
    expect((failure as ApiV1Error).status).toBe(503);
    expect(waits, "one wait per retry, each the declared step").toEqual([...TRANSIENT_RETRY_WAITS_MS]);
    expect(waits, "anti-vacuity: three waits were recorded").toHaveLength(3);
  });
});

// G4 final review m7: every v1 route can now answer this 503, and the events POST (a public API-key contract) is the write a caller may
// send again, so the spec says so. The code and header asserted are the ones `v1()` really sent, not words typed into the test.
describe("the 503 is in the published contract", () => {
  it("the spec names the code v1() answers with, and lists 503 on the events POST (and on the published spec too)", async () => {
    const res = await v1(async () => {
      throw driverError;
    });
    const sent = (await res.json()) as { error: { code: string } };
    expect(res.status, "premise: a transient answer").toBe(503);

    let checked = 0;
    for (const published of [false, true]) {
      const doc = buildOpenApiDocument({ published }) as {
        info: { description: string };
        paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
      };
      expect(doc.info.description, `published=${published}: the envelope sentence names the code`).toContain(sent.error.code);
      expect(doc.info.description, `published=${published}: and the header`).toContain("Retry-After");
      const events = doc.paths["/api/v1/fixtures/{id}/events"]?.post;
      expect(events, `published=${published}: the events POST is in the spec`).toBeDefined();
      expect(Object.keys(events!.responses), `published=${published}: the events POST lists 503`).toContain("503");
      checked += 1;
    }
    expect(checked, "anti-vacuity: both documents were read").toBe(2);
  });
});

