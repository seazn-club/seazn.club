// What really leaves for PostHog around a cookie choice: the REAL posthog-js under the REAL client boot file and the REAL
// banner choice (_real-posthog.ts stands in the browser). Read off the SDK's own `eventCaptured`, after our `before_send`.
//
// Why the SDK is not mocked: each rule here is about something the SDK does by itself. It keeps its own opt-in in the browser,
// it sends a page view inside `opt_in_capturing()`, and it adds the address and the campaign to every event.
//
// Sport: not applicable, a cookie choice is not the sport's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { KEY, boot, choose, documentStub, events, flagRequests, flagValues, local, nextFlags, sent, installRealPosthog, visit } from "./_real-posthog";

installRealPosthog();

const ORIGIN = "https://seaznsports.com";
const banner = async () => (await import("@/components/cookie-consent")).recordConsentChoice;
const push = (url: string) => (globalThis as unknown as Window).history.pushState({}, "", url);
const pageViews = () => events.filter((e) => e.event === "$pageview").map((e) => new URL(String(e.properties.$current_url)).pathname);
/** The SDK sends the first page view of a load a tick after it starts. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("a choice made under an older cookie policy", () => {
  it("sends nothing until the visitor chooses again, though the SDK still holds the old opt-in", async () => {
    visit(`${ORIGIN}/en/start`);
    choose("accepted", "2025-01-01");
    local.set(`__ph_opt_in_out_${KEY}`, "1");
    const client = await boot();
    client.capture("start_step_viewed", { step: "sport" });
    push("/en/pricing");
    await settle();
    expect(events.map((e) => e.event)).toEqual([]);

    (await banner())("accepted");
    client.capture("start_step_viewed", { step: "size" });
    expect(events.map((e) => e.event), "the new Accept counts again").toEqual(["$opt_in", "$pageview", "start_step_viewed"]);
  });

  it("a visitor who has not chosen yet is not written down as a refusal", async () => {
    visit(`${ORIGIN}/en/start`);
    await boot();
    expect(local.get(`__ph_opt_in_out_${KEY}`)).toBeUndefined();
  });
});

describe("one page view per page", () => {
  it("one on Accept, one per later navigation", async () => {
    visit(`${ORIGIN}/en/start`);
    await boot();
    await settle();
    expect(pageViews(), "nothing before the choice").toEqual([]);
    (await banner())("accepted");
    await settle();
    expect(pageViews()).toEqual(["/en/start"]);
    push("/en/pricing");
    push("/en/tools");
    push("/en/tools?tab=2");
    await settle();
    expect(pageViews(), "a changed query is not a new page").toEqual(["/en/start", "/en/pricing", "/en/tools"]);
  });

  it("one per load for a visitor who accepted on an earlier visit, then one per navigation", async () => {
    visit(`${ORIGIN}/en/start`);
    choose("accepted");
    local.set(`__ph_opt_in_out_${KEY}`, "1");
    await boot();
    await settle();
    expect(pageViews()).toEqual(["/en/start"]);
    push("/en/pricing");
    expect(pageViews()).toEqual(["/en/start", "/en/pricing"]);
  });

  it("none after a Reject", async () => {
    visit(`${ORIGIN}/en/start`);
    await boot();
    (await banner())("rejected");
    push("/en/pricing");
    await settle();
    expect(events).toEqual([]);
  });
});

describe("an email address in a campaign link", () => {
  // The five spellings a link can carry it in; `sam` or `harbourvale` left anywhere is a leak, however it is encoded.
  const LEAK = /sam|harbourvale/i;
  const SPELLINGS = ["sam@harbourvale.org", "sam%40harbourvale.org", "sam%2540harbourvale.org", "sam+%40+harbourvale.org", "sam%EF%BC%A0harbourvale.org"];

  it.each(SPELLINGS)("is in no event and no /flags request: %s", async (address) => {
    const landing = `${ORIGIN}/en/start?utm_source=${address}&utm_medium=email&utm_campaign=spring-cup&sport=badminton#utm_term=${address}`;
    visit(landing, `${ORIGIN}/en/tools?utm_content=${address}&tab=2`);
    choose("accepted");
    const client = await boot();
    // The first event carries the person's `$set_once` first-touch copies, and a link's address rides a property of its own.
    client.capture("click", { $external_click_url: `${ORIGIN}/login?next=${encodeURIComponent(`/en/start?utm_source=${address}&step=date`)}`, $set: { landing } });
    client.identify("user-1", { landing });
    client.capture("$$heatmap", { $heatmap_data: { [landing]: [{ x: 1, y: 2 }] } });
    await nextFlags();
    await settle();

    expect(events.map((e) => e.event)).toEqual(expect.arrayContaining(["$pageview", "click", "$identify", "$$heatmap"]));
    for (const event of events) expect(JSON.stringify(event), event.event).not.toMatch(LEAK);
    expect(sent.length, "anti-vacuity: requests read").toBeGreaterThan(0);
    expect(JSON.stringify(sent)).not.toMatch(LEAK);
    expect(decodeURIComponent(documentStub.cookie), "PostHog's cookie goes out with requests to our own domain").not.toMatch(LEAK);

    const page = events.find((e) => e.event === "$pageview")!.properties;
    const clean = `${ORIGIN}/en/start?utm_source=[email]&utm_medium=email&utm_campaign=spring-cup&sport=badminton#utm_term=[email]`;
    expect(page, "the rest of the address and the other tags stay").toMatchObject({
      $current_url: clean,
      $session_entry_url: clean,
      $referrer: `${ORIGIN}/en/tools?utm_content=[email]&tab=2`,
      utm_medium: "email",
      utm_campaign: "spring-cup",
      $session_entry_utm_campaign: "spring-cup",
    });
    expect(page).not.toHaveProperty("utm_source");
    expect(page).not.toHaveProperty("$session_entry_utm_source");
    const click = events.find((e) => e.event === "click")!;
    expect(decodeURIComponent(String(click.properties.$external_click_url)), "inside another link's own address").toBe(`${ORIGIN}/login?next=/en/start?utm_source=[email]&step=date`);
    expect(events.find((e) => e.event === "$identify")!.$set_once).toMatchObject({ $initial_current_url: clean, $initial_utm_medium: "email" });
  });

  it("nor in a request a replay records", async () => {
    const { maskCapturedNetworkRequest } = await import("@/lib/scrub-score-url");
    expect(maskCapturedNetworkRequest({ name: `${ORIGIN}/en/start?utm_source=sam%40harbourvale.org&_rsc=1` } as never)).toEqual({ name: `${ORIGIN}/en/start?utm_source=[email]&_rsc=1` });
  });

  it("a clean campaign and every other property pass as they came", async () => {
    const { posthogBeforeSend } = await import("@/lib/scrub-score-url");
    const url = `${ORIGIN}/en/start?utm_source=news%20letter&utm_campaign=spring%2Fcup&utm_term=%40seazn&ref=a%40b.org`;
    const event = {
      uuid: "u",
      event: "$pageview",
      properties: { utm_source: "news letter", utm_term: "@seazn", $session_entry_utm_source: null, $current_url: url, contact: "sam@harbourvale.org", n: 3 },
      $set_once: { $initial_utm_campaign: "spring/cup", $initial_current_url: url },
    };
    expect(posthogBeforeSend(event as never), "the very same object: nothing was rewritten").toBe(event);
  });
});

// `/flags` names the visitor (their id, their device's, their time zone) and passes no `before_send`: it waits for the cookie choice
// like the events do. The SDK asks at boot, on identify() and group(), and every five minutes by itself.
describe("the /flags request", () => {
  /** Past the SDK's longest timer: its own reload, five minutes after the last. */
  const A_RELOAD = 5 * 60_000 + 1_000;
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const asked = () => flagRequests().length;
  /** What the root layout does once it knows who is signed in. */
  const signedIn = async () => {
    const { AnalyticsIdentify } = await import("@/components/analytics-identify");
    renderIsland(AnalyticsIdentify, { userId: "user-1", orgId: "org-1", orgName: "Lakeside", plan: "pro" });
  };

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it.each([
    ["has not chosen", () => {}, undefined],
    ["declined on an earlier visit", () => choose("rejected"), undefined],
    ["declines on this page", () => {}, "rejected"],
    ["accepted an older cookie policy", () => (choose("accepted", "2025-01-01"), local.set(`__ph_opt_in_out_${KEY}`, "1")), undefined],
  ] as const)("is never sent for a visitor who %s, signed in or not, and is sent once they accept", async (_name, earlier, choice) => {
    visit(`${ORIGIN}/en/start`);
    earlier();
    const client = await boot();
    const decide = await banner();
    if (choice) decide(choice);
    await wait(A_RELOAD);
    await signedIn();
    expect(client.get_distinct_id(), "premise: the SDK was told who it is").toBe("user-1");
    push("/en/pricing");
    await wait(A_RELOAD);
    expect(asked()).toBe(0);

    decide("accepted");
    await wait(1_000);
    expect(asked(), "the Accept asks, in the same page").toBe(1);
    expect(flagRequests()[0]!.body).toMatchObject({ distinct_id: "user-1", groups: { organization: "org-1" } });
    decide("accepted");
    await wait(1_000);
    expect(asked(), "once: a second Accept changes nothing").toBe(1);
    await wait(A_RELOAD);
    expect(asked(), "the SDK's own reload ran all along").toBe(2);
  });

  it("is sent once at boot for a visitor who accepted on an earlier visit", async () => {
    visit(`${ORIGIN}/en/start`);
    choose("accepted");
    await boot();
    await wait(1_000);
    expect(asked()).toBe(1);
  });

  it.each([
    ["on this page", async () => (await banner())("rejected")],
    [
      "in another tab",
      async () => {
        choose("rejected");
        for (const [type, listener] of vi.mocked(addEventListener).mock.calls) if (type === "storage") (listener as () => void)();
      },
    ],
  ])("stops at a withdrawal %s, one already queued included", async (_name, withdraw) => {
    vi.stubGlobal("addEventListener", vi.fn());
    visit(`${ORIGIN}/en/start`);
    choose("accepted");
    const client = await boot();
    await wait(A_RELOAD);
    const before = asked();
    expect(before, "premise: asked at boot and again by the SDK's own reload").toBe(2);
    client.reloadFeatureFlags();
    await withdraw();
    await signedIn();
    await wait(A_RELOAD);
    expect(asked()).toBe(before);
  });

  it("the AI scheduling switch, already on screen: shown without consent, hidden once an Accept brings the answer that it is off", async () => {
    visit(`${ORIGIN}/o/lakeside`);
    flagValues["ai-scheduling"] = false;
    await boot();
    const { useAiSchedulingEnabled } = await import("@/components/v2/board/ai-console");
    const board = renderIsland(() => (useAiSchedulingEnabled() ? "shown" : "hidden"), {});
    await wait(A_RELOAD);
    expect(board.text()).toBe("shown");
    (await banner())("accepted");
    await wait(1_000);
    expect(board.text()).toBe("hidden");
  });
});
