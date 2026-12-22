// The `/flags` request does not pass through `before_send`: posthog-js builds its `person_properties` from what it keeps in the
// browser (posthog-featureflags.js `_callFlagsEndpoint`), and that holds the first address and the first referrer as they were.
// The same value sits in PostHog's cookie, which can go out with a request to the PostHog proxy on our own domain.
//
// Here the REAL posthog-js runs under the REAL src/instrumentation-client.ts; only the browser around them is a stand-in, and
// the assertions read the requests the SDK hands `fetch`.
//
// Sport: not applicable - a page address is sport-agnostic.
import type { PostHog } from "posthog-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } from "@/lib/consent";

const KEY = "phc_test";
const STORE = `ph_${KEY}_posthog`;
const ORIGIN = "https://seaznsports.com";
const TOKEN = "dl_Q2hvb3NlIGEgcmVhbGx5IGxvbmcgcmFuZG9tIHRva2Vu_Ab-9";
const PLAYERS = `${ORIGIN}/o/lakeside/directory?tab=players&q=Jose+Brien`;
const PLAYERS_CLEAN = `${ORIGIN}/o/lakeside/directory?tab=players&q=[search]`;
const SCORE = `${ORIGIN}/score/${TOKEN}`;
const SCORE_CLEAN = `${ORIGIN}/score/[token]`;
const LEAK = new RegExp(`jose|brien|${TOKEN}`, "i");

// posthog-js reads the browser's globals ONCE, when it is imported, so one stand-in serves the file and each test resets it.
const local = new Map<string, string>();
const session = new Map<string, string>();
const cookies = new Map<string, string>();
const sent: { url: string; body: unknown; cookie: string }[] = [];
const location = { href: "", protocol: "https:", host: "", hostname: "", pathname: "", search: "", hash: "", origin: "" };
const storage = (store: Map<string, string>) => ({
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
});
const documentStub = {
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
const browser = {
  location,
  document: documentStub,
  navigator: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36", language: "en", onLine: true, vendor: "Google Inc." },
  localStorage: storage(local),
  sessionStorage: storage(session),
  history: { pushState: () => {}, replaceState: () => {} },
  screen: { width: 1280, height: 800 },
  addEventListener: () => {},
  removeEventListener: () => {},
  fetch: async (url: string, init: { body?: string }) => {
    const data = init.body?.startsWith?.("data=") ? JSON.parse(Buffer.from(decodeURIComponent(init.body.slice(5)), "base64").toString()) : undefined;
    sent.push({ url, body: data, cookie: decodeURIComponent(documentStub.cookie) });
    return { status: 200, headers: new Headers(), text: async () => "{}" };
  },
  // The project's remote config, in the slot the SDK reads before it fetches one.
  _POSTHOG_REMOTE_CONFIG: { [KEY]: { config: { token: KEY, hasFeatureFlags: true, supportedCompression: [], autocapture_opt_out: true, surveys: false }, siteApps: [] } },
};

function visit(url: string, referrer = ""): void {
  const u = new URL(url);
  Object.assign(location, { href: url, host: u.host, hostname: u.hostname, pathname: u.pathname, search: u.search, hash: u.hash, origin: u.origin });
  documentStub.referrer = referrer;
}
function choose(choice: "accepted" | "rejected"): void {
  local.set(CONSENT_KEY, choice);
  local.set(CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION);
}
/** The page boots: a new SDK instance under the real client file. */
async function boot(): Promise<PostHog> {
  const { PostHog } = await vi.importActual<typeof import("posthog-js")>("posthog-js");
  const client = new PostHog();
  vi.doMock("posthog-js", () => ({ default: client }));
  await import("../../instrumentation-client");
  expect(client.__loaded, "premise: the client file started the SDK").toBe(true);
  return client;
}
const flagRequests = () => sent.filter((r) => r.url.includes("/flags/"));
/** The person properties of the next `/flags` request. */
async function nextFlags(after = 0): Promise<Record<string, unknown>> {
  await vi.waitFor(() => expect(flagRequests().length).toBeGreaterThan(after), { timeout: 5_000 });
  return (flagRequests()[after]!.body as { person_properties: Record<string, unknown> }).person_properties;
}
/** No request, no cookie sent with one and nothing PostHog keeps holds the name or the token. */
function expectNoLeak(): void {
  expect(sent.length, "anti-vacuity: requests checked").toBeGreaterThan(0);
  for (const r of sent) expect(JSON.stringify([r.url, r.body, r.cookie])).not.toMatch(LEAK);
  expect(decodeURIComponent(documentStub.cookie)).not.toMatch(LEAK);
}

beforeEach(() => {
  for (const store of [local, session, cookies]) store.clear();
  sent.length = 0;
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", KEY);
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
  vi.stubGlobal("window", browser);
  for (const [name, value] of Object.entries(browser)) vi.stubGlobal(name, value);
});
afterEach(() => {
  vi.doUnmock("posthog-js");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("PostHog's /flags request", () => {
  it.each([
    ["the Players search", PLAYERS, "", { $initial_current_url: PLAYERS_CLEAN, $initial_pathname: "/o/lakeside/directory", $initial_referrer: "$direct" }],
    ["a scoring link", SCORE, "", { $initial_current_url: SCORE_CLEAN, $initial_pathname: "/score/[token]", $initial_referrer: "$direct" }],
    ["a public page reached from a scoring link", `${ORIGIN}/live`, SCORE, { $initial_current_url: `${ORIGIN}/live`, $initial_referrer: SCORE_CLEAN }],
    ["a staff page (its events are dropped) reached from a scoring link", `${ORIGIN}/admin/orgs`, SCORE, { $initial_pathname: "/admin/orgs", $initial_referrer: SCORE_CLEAN }],
  ])("a visitor whose first page is %s", async (_name, url, referrer, expected) => {
    visit(url, referrer);
    choose("accepted");
    const client = await boot();
    expect(await nextFlags()).toMatchObject(expected);
    expect(JSON.stringify(client.get_property("$initial_person_info"))).not.toMatch(LEAK);
    expectNoLeak();
  });

  // The SDK reads the stored value before it removes it for an opted-out visitor, and asks for flags without consent.
  it.each([
    ["opted in", "accepted", "1"],
    ["opted out", "rejected", "0"],
  ] as const)("a returning visitor, %s, whose first address was stored before this rule", async (_name, choice, optIn) => {
    visit(`${ORIGIN}/dashboard`);
    choose(choice);
    local.set(`__ph_opt_in_out_${KEY}`, optIn);
    local.set(STORE, JSON.stringify({ distinct_id: "d1", $device_id: "d1", $initial_person_info: { r: PLAYERS, u: SCORE } }));
    const client = await boot();
    expect(client.has_opted_out_capturing()).toBe(choice === "rejected");
    expect(await nextFlags()).toMatchObject({ $initial_referrer: PLAYERS_CLEAN, $initial_current_url: SCORE_CLEAN, $initial_pathname: "/score/[token]" });
    expectNoLeak();
  });

  it("a returning visitor with the SDK's older keys, and with an address in the stored person properties", async () => {
    visit(`${ORIGIN}/dashboard`);
    choose("rejected");
    local.set(STORE, JSON.stringify({
      distinct_id: "d1",
      $device_id: "d1",
      $initial_referrer_info: { $referrer: PLAYERS, $referring_domain: "seaznsports.com" },
      $initial_campaign_params: { utm_source: SCORE, utm_medium: "email" },
      $stored_person_properties: { landing: SCORE, plan: "pro" },
    }));
    await boot();
    expect(await nextFlags()).toEqual({
      $initial_referrer: PLAYERS_CLEAN,
      $initial_referring_domain: "seaznsports.com",
      $initial_utm_source: SCORE_CLEAN,
      $initial_utm_medium: "email",
      landing: SCORE_CLEAN,
      plan: "pro",
    });
    expectNoLeak();
  });

  it("after a sign-out's reset(), and after identify() with an address", async () => {
    visit(`${ORIGIN}/dashboard`);
    choose("accepted");
    const client = await boot();
    await nextFlags();
    client.reset();
    visit(SCORE);
    client.opt_in_capturing();
    client.reloadFeatureFlags();
    expect(await nextFlags(1)).toMatchObject({ $initial_current_url: SCORE_CLEAN });
    client.identify("user-1", { landing: PLAYERS });
    expect(await nextFlags(2)).toMatchObject({ $initial_current_url: SCORE_CLEAN, landing: PLAYERS_CLEAN });
    expectNoLeak();
  });

  it("keeps a public search and an ad click id: only what the scrubber knows is cleaned", async () => {
    const url = `${ORIGIN}/live?q=badminton&gclid=abc&utm_source=google`;
    visit(url, "https://www.google.com/");
    choose("accepted");
    await boot();
    expect(await nextFlags()).toMatchObject({ $initial_current_url: url, $initial_gclid: "abc", $initial_utm_source: "google", $initial_referrer: "https://www.google.com/" });
  });
});
