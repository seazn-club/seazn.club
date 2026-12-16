// The boot refusal (spec §4: "when neither variable is set under NODE_ENV=production the server refuses to start"), driven through
// the real seam: register() in instrumentation.ts is what Next calls once before the server takes a request, so an assertion that
// nothing calls would be an inert seam. Named deployments (stg, prod, an unknown name, none) refuse; the harness (ENV_NAME ci or
// local, plan ruling R1) boots on LOCAL_ORIGIN. Next caches a rejected register() and answers 500 to every request, /api/health
// included, which is the intended effect of the refusal: a deployment with no origin serves nothing rather than the wrong links.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALT_ORIGIN } from "@/lib/__tests__/_site-fixtures";

const order = vi.hoisted(() => [] as string[]);
const logMock = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }));
vi.mock("@/server/logger", () => ({ log: logMock }));
const sentryMock = vi.hoisted(() => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureRequestError: () => {}, init: () => {}, ...sentryMock }));
vi.mock("../../sentry.edge.config", () => ({}));
// The two other boot checks register() runs are not the subject here; the relay's own tests drive them.
const relayMock = vi.hoisted(() => ({ relayDriverMode: vi.fn() }));
vi.mock("@/server/relay/config", () => relayMock);
vi.mock("@/server/public-site/error-no-store", () => ({ installPublicErrorNoStore: vi.fn() }));

/** A production server with neither origin variable: the box a deployment with a missing secret looks like. */
function bareProduction(envName: string | undefined): void {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("OAUTH_BASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_BASE_URL", "");
  vi.stubEnv("NEXT_PHASE", undefined);
  vi.stubEnv("ENV_NAME", envName);
  // not the subject: a ready outbox, so the later boot checks stay quiet
  vi.stubEnv("RESEND_API_KEY", undefined);
  vi.stubEnv("EMAIL_OUTBOX_KEK", undefined);
}

// A fresh module registry per test, so the error class the test holds is the one the freshly imported instrumentation.ts throws.
// Sentry's init is the config module's side effect: registering its factory here (doMock, which resetModules does not cache past)
// lets each test say "Sentry was initialised first" from its own `order`.
async function load() {
  vi.resetModules();
  vi.doMock("../../sentry.server.config", () => {
    order.push("sentry");
    return {};
  });
  const { SiteOriginNotConfiguredError } = await import("@/lib/site-origin");
  const { register } = await import("../../instrumentation");
  return { register, SiteOriginNotConfiguredError };
}

beforeEach(() => {
  order.length = 0;
  relayMock.relayDriverMode.mockReset().mockImplementation(() => {
    order.push("relay");
  });
  for (const m of [logMock.error, logMock.warn, logMock.info, logMock.debug, sentryMock.captureMessage, sentryMock.captureException]) m.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("register() (instrumentation.ts) refuses a production server with no origin", () => {
  it("register() on nodejs, NODE_ENV production, ENV_NAME stg, both names empty: rejects with SiteOriginNotConfiguredError and Sentry was initialised first", async () => {
    bareProduction("stg");
    const { register, SiteOriginNotConfiguredError } = await load();
    const rejection = register();
    await expect(rejection).rejects.toBeInstanceOf(SiteOriginNotConfiguredError);
    await expect(rejection).rejects.toThrow(/OAUTH_BASE_URL.*NEXT_PUBLIC_BASE_URL|NEXT_PUBLIC_BASE_URL.*OAUTH_BASE_URL/s);
    // Sentry ran, and the refusal came before the relay check (the next thing register() would have done)
    expect(order).toEqual(["sentry"]);
    expect(relayMock.relayDriverMode).not.toHaveBeenCalled();
  });

  it("same with ENV_NAME ci: resolves", async () => {
    bareProduction("ci");
    const { register } = await load();
    await expect(register()).resolves.toBeUndefined();
    // the boot ran on past the origin check: Sentry first, then the relay check
    expect(order).toEqual(["sentry", "relay"]);
  });

  it("with ENV_NAME prod and a configured but malformed OAUTH_BASE_URL (no scheme): rejects, naming the value, before the relay check", async () => {
    bareProduction("prod");
    vi.stubEnv("OAUTH_BASE_URL", "alt.example.test");
    const { register, SiteOriginNotConfiguredError } = await load();
    const rejection = register();
    await expect(rejection).rejects.toBeInstanceOf(SiteOriginNotConfiguredError);
    await expect(rejection).rejects.toThrow(/"alt\.example\.test"/);
    expect(order).toEqual(["sentry"]);
    expect(relayMock.relayDriverMode).not.toHaveBeenCalled();
  });

  it("with ENV_NAME prod and OAUTH_BASE_URL set: resolves", async () => {
    bareProduction("prod");
    vi.stubEnv("OAUTH_BASE_URL", ALT_ORIGIN);
    const { register } = await load();
    await expect(register()).resolves.toBeUndefined();
    expect(order).toEqual(["sentry", "relay"]);
  });

  it("a second register() returns the same outcome", async () => {
    bareProduction("stg");
    const refused = await load();
    const first = await refused.register().then(() => null, (e: unknown) => e);
    const second = await refused.register().then(() => null, (e: unknown) => e);
    expect(first).toBeInstanceOf(refused.SiteOriginNotConfiguredError);
    expect(second).toBeInstanceOf(refused.SiteOriginNotConfiguredError);
    expect((second as Error).message).toBe((first as Error).message);

    bareProduction("ci");
    const booted = await load();
    await expect(booted.register()).resolves.toBeUndefined();
    await expect(booted.register()).resolves.toBeUndefined();
  });

  it("NEXT_RUNTIME edge: never asserts", async () => {
    bareProduction("stg");
    vi.stubEnv("NEXT_RUNTIME", "edge");
    const { register } = await load();
    await expect(register()).resolves.toBeUndefined();
    expect(order).toEqual([]); // the edge branch loads its own (mocked) config and none of the node checks
    // positive pair: the same env on nodejs refuses
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await expect(register()).rejects.toThrow(/OAUTH_BASE_URL/);
  });
});
