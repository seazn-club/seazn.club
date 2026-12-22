// The campaign tags a visitor arrives with (lib/utm.ts): what may be one, and when the browser may keep and send them. The
// consent half runs the REAL client boot file (instrumentation-client.ts: the page load and the router hook) and the REAL
// banner choice (cookie-consent.tsx `recordConsentChoice`); the browser's storage, its address and the network are stood in.
//
// Expected values are typed here from the owner's rule (2026-12-22): five keys, strings, at most 100 characters, no control
// character, never an email address; nothing stored or sent before Accept, everything dropped on Reject or a withdrawal.
// Sport: not applicable, a campaign tag is not the sport's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { funnelPayloadSchema } from "@/lib/funnel";
import { cleanUtm } from "@/lib/utm";

vi.mock("posthog-js", () => ({ default: { __loaded: false, init: vi.fn(), capture: vi.fn() } }));

describe("cleanUtm: what may be a campaign tag", () => {
  const cases: [string, unknown, unknown][] = [
    [
      "all five, as they came",
      { utm_source: "newsletter", utm_medium: "email", utm_campaign: "spring-cup", utm_content: "Hero button", utm_term: "torneo de bádminton" },
      { utm_source: "newsletter", utm_medium: "email", utm_campaign: "spring-cup", utm_content: "Hero button", utm_term: "torneo de bádminton" },
    ],
    ["only the five keys", { utm_source: "a", utm_id: "7", gclid: "x", email: "sam", via: "aff" }, { utm_source: "a" }],
    ["trimmed, control and invisible characters out", { utm_source: "  news\u0000le\nt\u200bter\u0007 " }, { utm_source: "newsletter" }],
    ["at most 100 characters, an emoji never cut in half", { utm_source: "😀".repeat(101), utm_term: "x".repeat(5000) }, { utm_source: "😀".repeat(100), utm_term: "x".repeat(100) }],
    ["half a character (Postgres refuses it in JSON) goes", { utm_source: "a\ud83d" }, { utm_source: "a" }],
    [
      "an email address drops its tag and leaves the others",
      { utm_source: "sam@harbourvale.org", utm_medium: "sam+cup@harbourvale.org", utm_content: "to:SAM%40HARBOURVALE.ORG", utm_term: "sam%2540harbourvale.org", utm_campaign: "spring" },
      { utm_campaign: "spring" },
    ],
    ["an address past the cap is still seen", { utm_source: `${"x".repeat(99)}@harbourvale.org` }, undefined],
    [
      "an address spelled another way: a full-width sign, spaces round it, the sign twice, the two mail encodings",
      { utm_source: "sam\uFF20harbourvale.org", utm_medium: "sam @ harbourvale.org", utm_content: "sam@@harbourvale.org", utm_term: "sam&#64;harbourvale.org", utm_campaign: "sam=40harbourvale.org" },
      undefined,
    ],
    [
      "a normal campaign name passes",
      { utm_source: "@seazn", utm_medium: "price=400", utm_campaign: "Spring 2026: U12/U14 - 40% off", utm_content: "north_east+cup&co #64", utm_term: "caf\u00e9 \u65e5\u672c" },
      { utm_source: "@seazn", utm_medium: "price=400", utm_campaign: "Spring 2026: U12/U14 - 40% off", utm_content: "north_east+cup&co #64", utm_term: "caf\u00e9 \u65e5\u672c" },
    ],
    ["values that are not text", { utm_source: 7, utm_medium: null, utm_campaign: ["a"], utm_content: { a: 1 }, utm_term: true }, undefined],
    ["blank values", { utm_source: "", utm_medium: "  ", utm_campaign: "\u0000" }, undefined],
    ["nothing", {}, undefined],
    ["no object at all", "utm_source=a", undefined],
    ["null", null, undefined],
    ["a list", ["a"], undefined],
  ];

  it("keeps what may be kept and drops the rest", () => {
    for (const [name, raw, expected] of cases) {
      const got = cleanUtm(raw);
      expect(got, name).toEqual(expected);
      if (got) expect(cleanUtm(got), `${name}: cleaning twice changes nothing (the claim re-reads the draft)`).toEqual(got);
    }
    expect(cases.length, "anti-vacuity").toBeGreaterThan(10);
  });

  it("the setup's payload carries the clean tags, and no bad ones ever refuse it", () => {
    const payload = { name: "Harbour Vale Open", sport: "Badminton", entrants: 8 };
    expect(funnelPayloadSchema.parse(payload), "an old client, an old draft: no field").toStrictEqual(payload);
    const bad = [...cases, ["a number", 7, undefined] as const];
    for (const [name, raw, expected] of bad) {
      const parsed = funnelPayloadSchema.safeParse({ ...payload, utm: raw });
      expect(parsed.success, name).toBe(true);
      expect(parsed.data, name).toEqual(expected === undefined ? payload : { ...payload, utm: expected });
    }
  });
});

describe("the browser keeps them only as the visitor's choice allows", () => {
  const SPRING = { utm_source: "newsletter", utm_medium: "email", utm_campaign: "spring-cup" };
  const LANDING = "https://seaznsports.com/en/pricing?utm_source=newsletter&utm_medium=email&utm_campaign=spring-cup&utm_term=sam%40harbourvale.org";
  const OTHER = "https://seaznsports.com/en/tools?utm_source=other";
  const START = "https://seaznsports.com/en/start";
  const local = new Map<string, string>();
  const tab = new Map<string, string>();
  const storage = (m: Map<string, string>) => ({
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  });

  /** What the page does when another tab writes the shared storage. */
  let onStorage: (() => void) | undefined;

  /** A full page load: every module anew, the real boot file; only the browser's storage lives on. */
  async function open(address: string) {
    vi.resetModules();
    vi.stubGlobal("location", new URL(address));
    const { onRouterTransitionStart } = await import("../../instrumentation-client");
    const { recordConsentChoice } = await import("@/components/cookie-consent");
    const { syncUtm } = await import("@/lib/utm");
    onStorage = undefined;
    for (const [type, listener] of vi.mocked(addEventListener).mock.calls) if (type === "storage") onStorage = listener as () => void;
    return { navigate: (href: string) => onRouterTransitionStart(href, "push"), choose: recordConsentChoice, toSend: syncUtm };
  }

  beforeEach(() => {
    local.clear();
    tab.clear();
    vi.stubGlobal("localStorage", storage(local));
    vi.stubGlobal("sessionStorage", storage(tab));
    vi.stubGlobal("addEventListener", vi.fn());
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
  });
  afterEach(() => void vi.unstubAllGlobals());

  it("before a choice: held in memory only; Accept stores them, and the session's first tags outlive reloads and later campaigns", async () => {
    const page = await open(LANDING);
    page.navigate("/en/start");
    expect(page.toSend(), "nothing may be sent yet").toBeUndefined();
    expect([local.size, tab.size], "nothing written to storage").toEqual([0, 0]);

    page.choose("accepted");
    expect(page.toSend()).toEqual(SPRING);
    expect(tab.size, "stored now").toBe(1);
    expect([...tab.values()].join(), "the address in the link is not").not.toMatch(/sam|harbourvale/);

    page.navigate("/en/tools?utm_source=other");
    expect(page.toSend(), "the first tags win").toEqual(SPRING);
    expect((await open(OTHER)).toSend(), "after a reload too").toEqual(SPRING);
    expect((await open(START)).toSend()).toEqual(SPRING);
  });

  it("Reject drops them, and a campaign link opened after it leaves nothing", async () => {
    const page = await open(LANDING);
    page.choose("rejected");
    expect(page.toSend()).toBeUndefined();
    page.navigate("/en/tools?utm_source=other");
    const again = await open(LANDING);
    expect(again.toSend()).toBeUndefined();
    expect(tab.size).toBe(0);
    // They are gone, not only held back: a later Accept finds none of the earlier page's.
    again.navigate("/en/start");
    vi.stubGlobal("location", new URL(START));
    again.choose("accepted");
    expect(again.toSend()).toBeUndefined();
  });

  it("a withdrawal removes the stored copy", async () => {
    const page = await open(LANDING);
    page.choose("accepted");
    expect(tab.size, "premise: stored").toBe(1);
    page.choose("rejected");
    expect(tab.size).toBe(0);
    expect(page.toSend()).toBeUndefined();
  });

  it("a withdrawal in another tab clears this one at once, memory too", async () => {
    const page = await open(LANDING);
    page.choose("accepted");
    expect(tab.size, "premise: stored").toBe(1);
    local.set("seazn_cookie_consent", "rejected");
    onStorage!();
    expect(tab.size).toBe(0);
    local.set("seazn_cookie_consent", "accepted");
    onStorage!();
    expect(page.toSend(), "gone, not held back").toBeUndefined();
  });

  it("a new cookie policy: the stored copy goes at the next page, and comes back only with a new Accept", async () => {
    (await open(LANDING)).choose("accepted");
    expect(tab.size, "premise: stored").toBe(1);
    local.set("seazn_cookie_consent_version", "2025-01-01");
    const page = await open(START);
    expect(tab.size, "nothing stored without a choice that stands").toBe(0);
    expect(page.toSend()).toBeUndefined();
    page.choose("accepted");
    expect(page.toSend(), "held in memory until then").toEqual(SPRING);
    expect(tab.size).toBe(1);

    local.set("seazn_cookie_consent_version", "2025-01-01");
    const again = await open(START);
    again.choose("rejected");
    again.choose("accepted");
    expect(again.toSend(), "a Reject drops them").toBeUndefined();
  });

  it("an accepted visitor's first tags can come from a link inside the site; a page without any leaves none", async () => {
    const page = await open(START);
    page.choose("accepted");
    expect(page.toSend()).toBeUndefined();
    expect(tab.size).toBe(0);
    page.navigate("/start?utm_source=me&utm_medium=player");
    expect(page.toSend()).toEqual({ utm_source: "me", utm_medium: "player" });
    expect(tab.size).toBe(1);
  });

  it("a browser that refuses storage neither breaks the page nor sends", async () => {
    const refuse = () => {
      throw new Error("SecurityError");
    };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    vi.stubGlobal("sessionStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    const page = await open(LANDING);
    page.navigate("/en/start");
    expect(page.toSend()).toBeUndefined();
  });
});
