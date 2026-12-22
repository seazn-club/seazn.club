// The `/flags` request does not pass through `before_send`: posthog-js builds its `person_properties` from what it keeps in the
// browser (posthog-featureflags.js `_callFlagsEndpoint`), and that holds the first address and the first referrer as they were.
// The same value sits in PostHog's cookie, which can go out with a request to the PostHog proxy on our own domain.
//
// Here the REAL posthog-js runs under the REAL src/instrumentation-client.ts (_real-posthog.ts), and the assertions read the
// requests the SDK hands `fetch`.
//
// Sport: not applicable - a page address is sport-agnostic.
import { describe, expect, it } from "vitest";
import { KEY, boot, choose, documentStub, local, nextFlags, sent, installRealPosthog, visit } from "./_real-posthog";

const STORE = `ph_${KEY}_posthog`;
const ORIGIN = "https://seaznsports.com";
const TOKEN = "dl_Q2hvb3NlIGEgcmVhbGx5IGxvbmcgcmFuZG9tIHRva2Vu_Ab-9";
const PLAYERS = `${ORIGIN}/o/lakeside/directory?tab=players&q=Jose+Brien`;
const PLAYERS_CLEAN = `${ORIGIN}/o/lakeside/directory?tab=players&q=[search]`;
const SCORE = `${ORIGIN}/score/${TOKEN}`;
const SCORE_CLEAN = `${ORIGIN}/score/[token]`;
const LEAK = new RegExp(`jose|brien|${TOKEN}`, "i");

/** No request, no cookie sent with one and nothing PostHog keeps holds the name or the token. */
function expectNoLeak(): void {
  expect(sent.length, "anti-vacuity: requests checked").toBeGreaterThan(0);
  for (const r of sent) expect(JSON.stringify([r.url, r.body, r.cookie])).not.toMatch(LEAK);
  expect(decodeURIComponent(documentStub.cookie)).not.toMatch(LEAK);
}

installRealPosthog();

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

  // The SDK reads the stored value before it removes it for an opted-out visitor, and sends it once they accept on that page.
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
    if (choice === "rejected") (await import("@/components/cookie-consent")).recordConsentChoice("accepted");
    expect(await nextFlags()).toMatchObject({ $initial_referrer: PLAYERS_CLEAN, $initial_current_url: SCORE_CLEAN, $initial_pathname: "/score/[token]" });
    expectNoLeak();
  });

  it("a returning visitor with the SDK's older keys, and with an address in the stored person properties", async () => {
    visit(`${ORIGIN}/dashboard`);
    choose("accepted");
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
