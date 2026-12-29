// Test-only (no `.test.` in the name, so vitest never collects it): the REAL posthog-js under the REAL
// src/instrumentation-client.ts, with only the browser around them stood in. Call `installRealPosthog()` at the top of a file.
import type { CaptureResult, PostHog } from "posthog-js";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } from "@/lib/consent";

export const KEY = "phc_test";

// posthog-js reads the browser's globals ONCE, when it is imported, so one stand-in serves the file and each test resets it.
export const local = new Map<string, string>();
export const session = new Map<string, string>();
const cookies = new Map<string, string>();
/** Every event as it leaves, after the client file's `before_send`. */
export const events: CaptureResult[] = [];
/** Every request the SDK handed `fetch`. */
export const sent: { url: string; body: unknown; cookie: string }[] = [];
/** What the project's flags are, in the answer to `/flags`. None unless a test sets them. */
export const flagValues: Record<string, boolean> = {};
const location = { href: "", protocol: "https:", host: "", hostname: "", pathname: "", search: "", hash: "", origin: "" };
const storage = (store: Map<string, string>) => ({
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
});
export const documentStub = {
  // The SDK's scroll timer reads this. There is no `body`, so the SDK never adds its external scripts.
  documentElement: { scrollTop: 0, scrollLeft: 0, scrollHeight: 800, clientHeight: 800 },
  referrer: "",
  title: "Page",
  readyState: "complete",
  visibilityState: "visible",
  location,
  get URL() {
    return location.href;
  },
  get cookie() {
    return [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  },
  set cookie(line: string) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
    if (/max-age=0|expires=Thu, 01 Jan 1970/i.test(line) || value === "") cookies.delete(name!);
    else cookies.set(name!, value!);
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelectorAll: () => [],
  // The SDK parses an address with an `<a>`.
  createElement: () => {
    const a = {} as Record<string, string>;
    return Object.defineProperty(a, "href", {
      set(v: string) {
        const u = URL.canParse(v) ? new URL(v) : undefined;
        Object.assign(a, { host: u?.host ?? "", hostname: u?.hostname ?? "", pathname: u?.pathname ?? "" });
      },
    });
  },
};
/** The History API: a call with an address moves there. Put back before each test, since the SDK wraps both methods. */
function move(_state: unknown, _title: string, url?: string): void {
  if (url) visit(new URL(url, location.href).href, documentStub.referrer);
}
const browser = {
  location,
  document: documentStub,
  navigator: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36", language: "en", onLine: true, vendor: "Google Inc." },
  localStorage: storage(local),
  sessionStorage: storage(session),
  history: { pushState: move, replaceState: move },
  screen: { width: 1280, height: 800 },
  addEventListener: () => {},
  removeEventListener: () => {},
  fetch: async (url: string, init: { body?: string }) => {
    const data = init.body?.startsWith?.("data=") ? JSON.parse(Buffer.from(decodeURIComponent(init.body.slice(5)), "base64").toString()) : undefined;
    sent.push({ url, body: data, cookie: decodeURIComponent(documentStub.cookie) });
    const answer = url.includes("/flags/") ? { flags: Object.fromEntries(Object.entries(flagValues).map(([key, enabled]) => [key, { key, enabled }])) } : {};
    return { status: 200, headers: new Headers(), text: async () => JSON.stringify(answer) };
  },
  // The project's remote config, in the slot the SDK reads before it fetches one.
  _POSTHOG_REMOTE_CONFIG: { [KEY]: { config: { token: KEY, hasFeatureFlags: true, supportedCompression: [], autocapture_opt_out: true, surveys: false }, siteApps: [] } },
};

export function visit(url: string, referrer = ""): void {
  const u = new URL(url);
  Object.assign(location, { href: url, host: u.host, hostname: u.hostname, pathname: u.pathname, search: u.search, hash: u.hash, origin: u.origin });
  documentStub.referrer = referrer;
}
/** The choice as an earlier visit left it, made under `version` of the cookie policy. */
export function choose(choice: "accepted" | "rejected", version: string = COOKIE_POLICY_VERSION): void {
  local.set(CONSENT_KEY, choice);
  local.set(CONSENT_VERSION_KEY, version);
}
/** The clients of this test. They share one browser with the next test's. */
const clients: PostHog[] = [];
/** The page boots: a new SDK instance under the real client file. */
export async function boot(): Promise<PostHog> {
  const { PostHog } = await vi.importActual<typeof import("posthog-js")>("posthog-js");
  const client = new PostHog();
  clients.push(client);
  client.on("eventCaptured", (event) => void events.push(event as CaptureResult));
  vi.doMock("posthog-js", () => ({ default: client }));
  await import("../../instrumentation-client");
  expect(client.__loaded, "premise: the client file started the SDK").toBe(true);
  return client;
}
export const flagRequests = () => sent.filter((r) => r.url.includes("/flags/"));
/** The person properties of the next `/flags` request. */
export async function nextFlags(after = 0): Promise<Record<string, unknown>> {
  await vi.waitFor(() => expect(flagRequests().length).toBeGreaterThan(after), { timeout: 5_000 });
  return (flagRequests()[after]!.body as { person_properties: Record<string, unknown> }).person_properties;
}
/** A fresh browser before each test, and the globals given back after it. */
export function installRealPosthog(): void {
  beforeEach(() => {
    for (const store of [local, session, cookies]) store.clear();
    sent.length = 0;
    events.length = 0;
    for (const key of Object.keys(flagValues)) delete flagValues[key];
    Object.assign(browser.history, { pushState: move, replaceState: move });
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", KEY);
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    vi.stubGlobal("window", browser);
    for (const [name, value] of Object.entries(browser)) vi.stubGlobal(name, value);
  });
  afterEach(() => {
    // An answer that is still on its way is saved when it comes, and that would be in the next test's browser: a client saves nothing from here on.
    for (const client of clients.splice(0)) for (const store of [client.persistence, client.sessionPersistence]) store?.set_disabled(true);
    vi.doUnmock("posthog-js");
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
}
