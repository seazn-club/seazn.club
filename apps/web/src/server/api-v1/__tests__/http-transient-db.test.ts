// G4 T3 (#266): a database blip is told apart from a bug. The v1() catch-all answered EVERY driver error 500 INTERNAL
// "Server error", so a client could not tell "try again in 2 s" from "this is broken". A TRANSIENT driver error (the
// connection dropped, the pool is full, the server is restarting, a serialisation or deadlock abort) now answers 503
// TEMPORARILY_UNAVAILABLE with a Retry-After, and is still logged and paged; everything else stays 500.
//
// The error below is the driver's OWN: postgres.js raised against a local server that drops the socket on connect.
// A hand-built `{ code: "ECONNRESET" }` would prove only the fixture.
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { v1 } from "../http";

const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock("@sentry/nextjs", () => sentry);

let dropper: net.Server;
let driverError: Error;

beforeAll(async () => {
  dropper = net.createServer((socket) => socket.destroy());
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
    expect(res.headers.get("Retry-After")).toBe("2");
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("TEMPORARILY_UNAVAILABLE");
    expect(json.error.message).toBe("Server busy");
    expect(typeof json.requestId).toBe("string");
    expect(sentry.captureException, "a blip is still logged and sent to Sentry").toHaveBeenCalledWith(driverError);
  });
});
