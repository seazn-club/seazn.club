// What an organiser types in a search box is usually a person's name, and it rides the page address (`?q=`) on the
// Directory's Players list and the registrants list, and the call that finds a person for a squad. It must not reach PostHog in
// any property that holds an address.
//
// Sport: not applicable - the lists are sport-agnostic.
import type { CaptureResult } from "posthog-js";
import { describe, expect, it } from "vitest";
import { registrantsExportHref } from "@/components/registration-hub-registrant-derive";
import { maskCapturedNetworkRequest, posthogBeforeSend, scrubScoreUrl } from "../scrub-score-url";

const ORIGIN = "https://seaznsports.com";
const NAME = "José O'Brien & Sons";
const typed = new URLSearchParams({ q: NAME }).toString();
const PLAYERS = `/o/lakeside/directory/players?${typed}&club=c1&page=2`;
const REGISTRANTS = `/o/lakeside/c/summer-open/registration?tab=registrants&status=confirmed&${typed}&sort=newest`;
/** Any piece of the name, whatever the encoding. */
const LEAK = /jos|brien|sons/i;

describe("search text on organiser pages", () => {
  it.each([
    ["the Players list", PLAYERS, "/o/lakeside/directory/players?q=[search]&club=c1&page=2"],
    ["the registrants list", REGISTRANTS, "/o/lakeside/c/summer-open/registration?tab=registrants&status=confirmed&q=[search]&sort=newest"],
    ["a repeated q", "/o/lakeside/directory?q=jose&q=brien", "/o/lakeside/directory?q=[search]&q=[search]"],
    ["the squad editor's person search", `/api/v1/orgs/0b7e/persons/search?${typed}`, "/api/v1/orgs/0b7e/persons/search?q=[search]"],
  ])("%s: only the search text goes, relative or with an origin, plain or inside another address", (_name, path, expected) => {
    expect(scrubScoreUrl(path)).toBe(expected);
    expect(scrubScoreUrl(ORIGIN + path)).toBe(ORIGIN + expected);
    const inside = (address: string) => encodeURIComponent(address).replaceAll("%5Bsearch%5D", "[search]");
    expect(scrubScoreUrl(encodeURIComponent(path))).toBe(inside(expected));
    expect(scrubScoreUrl(encodeURIComponent(encodeURIComponent(path)))).toBe(encodeURIComponent(inside(expected)).replaceAll("%5Bsearch%5D", "[search]"));
  });

  it("the registrants CSV link, built by the app", () => {
    const href = registrantsExportHref("0b7e", {
      status: null, divisionId: null, kind: null, freeAgent: false, consentPending: false, text: NAME, sort: "newest",
    } as Parameters<typeof registrantsExportHref>[1]);
    expect(href).toMatch(LEAK);
    expect(scrubScoreUrl(href)).toBe("/api/v1/competitions/0b7e/registrations/export?q=[search]&sort=newest");
  });

  it("the page inside another address, encoded once and twice: the name goes, the next parameter stays", () => {
    for (const page of [PLAYERS, ORIGIN + PLAYERS]) {
      const once = `${ORIGIN}/login?next=${encodeURIComponent(page)}&from=mail`;
      const twice = `${ORIGIN}/a?u=${encodeURIComponent(once)}`;
      for (const url of [once, twice]) {
        const out = scrubScoreUrl(url);
        expect(url).toMatch(LEAK);
        expect(out).not.toMatch(LEAK);
        expect(out).toContain("[search]");
        expect(out).toMatch(/club%(25)*3Dc1/);
        expect(out).toContain("from");
      }
    }
  });

  it("a PostHog event carries it in no property, and a replay's network entry does not either", () => {
    const url = ORIGIN + PLAYERS;
    const event = {
      uuid: "u1",
      event: "$pageview",
      properties: { $current_url: url, $pathname: "/o/lakeside/directory/players", $referrer: url, $elements: [{ attr__href: PLAYERS }] },
      $set_once: { $initial_current_url: url },
    } as unknown as CaptureResult;
    const out = JSON.stringify(posthogBeforeSend(event));
    expect(JSON.stringify(event)).toMatch(LEAK);
    expect(out).not.toMatch(LEAK);
    expect(out).toContain("/directory/players?q=[search]");

    const request = { name: `${url}&_rsc=1a2b` } as Parameters<typeof maskCapturedNetworkRequest>[0];
    expect(maskCapturedNetworkRequest(request).name).toBe(`${ORIGIN}/o/lakeside/directory/players?q=[search]&club=c1&page=2&_rsc=1a2b`);
  });

  it("an address inside JSON inside a string keeps its escaped quote, so the JSON still parses", () => {
    const search = "/o/lakeside/directory/players?q=[search]";
    const page = `/o/lakeside/directory/players?${typed}`;
    for (const [href, expected] of [
      [page, search],
      [`/login?next=${encodeURIComponent(page)}`, `/login?next=${encodeURIComponent("/o/lakeside/directory/players?q=")}[search]`],
    ] as const) {
      const text = JSON.stringify({ message: JSON.stringify({ href, status: 500 }) });
      expect(text).toMatch(LEAK);
      expect(JSON.parse(JSON.parse(scrubScoreUrl(text)).message)).toEqual({ href: expected, status: 500 });
    }
  });

  // The path part was unbounded, so every `/o/` in a long string scanned to its end: about 10 s at this size.
  it.each([
    ["plain", "=/o/a"],
    ["encoded", "=%2Fo%2Fa"],
    ["encoded origins", "%2F%2Fa%2Fo%2Fa"],
  ])("a long repeated input is scrubbed in linear time: %s", (_name, unit) => {
    const input = `&q=x ${unit.repeat(Math.ceil(160_000 / unit.length))}`;
    const start = performance.now();
    expect(scrubScoreUrl(input)).toBe(input);
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("the longest organiser address the app can build is inside the path bound", () => {
    const slug = "s".repeat(100);
    const path = `/o/${slug}/c/${slug}/d/${slug}/registration`;
    expect(scrubScoreUrl(`${path}?${typed}`)).toBe(`${path}?q=[search]`);
    expect(scrubScoreUrl(encodeURIComponent(`${path}?${typed}`))).toBe(`${encodeURIComponent(`${path}?q=`)}[search]`);
  });

  it("a backslash typed into the address goes with the search; an escaped quote after the address stays", () => {
    expect(scrubScoreUrl("/o/lakeside/directory?q=Smith\\Jones&page=2")).toBe("/o/lakeside/directory?q=[search]&page=2");
    const body = JSON.stringify({ inner: JSON.stringify({ url: "/o/lakeside/directory?q=Jose", next: 1 }) });
    const out = scrubScoreUrl(body);
    expect(out).not.toMatch(LEAK);
    expect(JSON.parse(JSON.parse(out).inner)).toEqual({ url: "/o/lakeside/directory?q=[search]", next: 1 });
  });

  it("leaves an empty search, other parameters and public pages as they are", () => {
    for (const url of ["/o/lakeside/directory/players?q=", "/o/lakeside/directory?faq=jose", "/api/v1/public/discovery?q=badminton", `${ORIGIN}/live?q=badminton`]) {
      expect(scrubScoreUrl(url)).toBe(url);
    }
  });
});

// PostHog's `$$heatmap` event keys `$heatmap_data` by page address (posthog-js lib/src/heatmaps.js), so an address is an object
// KEY there, not a value.
describe("an address used as an object key", () => {
  const TOKEN = "dl_Q2hvb3NlIGEgcmVhbGx5IGxvbmcgcmFuZG9tIHRva2Vu_Ab-9";
  const heatmap = (data: Record<string, unknown>) =>
    ({ uuid: "u1", event: "$$heatmap", properties: { $heatmap_data: data, $pathname: "/o/lakeside/directory/players" } }) as unknown as CaptureResult;
  const dataOf = (event: CaptureResult | null) => event?.properties.$heatmap_data as Record<string, unknown>;
  const players = (q: string) => `${ORIGIN}/o/lakeside/directory/players?q=${q}`;

  it("a heatmap event: every address is cleaned, and pages that become the same address keep all their points", () => {
    const input = {
      [players("jose")]: [{ x: 1 }, { x: 2 }],
      [`${ORIGIN}/live`]: [{ x: 3 }],
      [players("brien")]: [{ x: 4 }],
      [`${ORIGIN}/score/${TOKEN}`]: [{ x: 5 }],
    };
    const before = structuredClone(input);
    expect(dataOf(posthogBeforeSend(heatmap(input)))).toEqual({
      [players("[search]")]: [{ x: 1 }, { x: 2 }, { x: 4 }],
      [`${ORIGIN}/live`]: [{ x: 3 }],
      [`${ORIGIN}/score/[token]`]: [{ x: 5 }],
    });
    expect(input, "the input is not mutated").toEqual(before);
  });

  it("a cleaned key that meets a key already in the cleaned form merges with it, in either order", () => {
    for (const names of [["jose", "[search]"], ["[search]", "jose"]]) {
      const input = Object.fromEntries(names.map((name, i) => [players(name), [i]]));
      expect(dataOf(posthogBeforeSend(heatmap(input)))).toEqual({ [players("[search]")]: [0, 1] });
    }
  });

  it("values that cannot be joined are all kept, under numbered keys", () => {
    const input = { [players("jose")]: { n: 1 }, [players("brien")]: { n: 2 }, [players("sons")]: "three" };
    expect(dataOf(posthogBeforeSend(heatmap(input)))).toEqual({
      [players("[search]")]: { n: 1 },
      [`${players("[search]")} (2)`]: { n: 2 },
      [`${players("[search]")} (3)`]: "three",
    });
  });

  it("an event with clean keys keeps its reference", () => {
    const event = heatmap({ [`${ORIGIN}/live`]: [{ x: 3 }] });
    expect(posthogBeforeSend(event)).toBe(event);
  });
});
