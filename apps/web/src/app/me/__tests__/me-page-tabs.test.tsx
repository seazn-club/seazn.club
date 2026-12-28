// /me as a profile header and tabs (spec 2026-12-22 player home, Part 1): the REAL page rendered whole with its reads doubled at
// their own boundary, and the real tab strip, sections and copy under it. What is proven: which tab the address opens and what
// it falls back to, who has Officiating, that an invite is on the page once, where a Lichess return lands, what sits above the
// tabs, what the header says, and the top bar's wording in all four languages.
//
// Sport: the career rows here are plain counts; nothing on the page outside the stats cards reads which sport it is.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { challenge, ME, myLadder } from "@/components/me/__tests__/_my-ladder-fixture";

type Query = { tab?: string; lichess?: string; claimed?: string };
const h = vi.hoisted(() => ({
  query: {} as Record<string, string>,
  signedIn: true,
  locale: "en" as "en" | "es" | "fr" | "nl",
  orgs: [] as { id: string; slug: string; name: string; role: string }[],
  fixtures: { upcoming: [] as unknown[], results: [] as unknown[], teams: [] as unknown[] },
  persons: [] as unknown[],
  career: [] as unknown[],
  suspensions: [] as unknown[],
  isOfficial: false,
  claims: [] as { id: string; org_name: string; official_name: string }[],
  quickMatches: [] as unknown[],
  profile: {} as Record<string, unknown>,
  impersonated: false,
  /** What `myLadders` answers; null when it throws. */
  ladders: null as { ladders: unknown[]; waiting: number } | null,
  logged: vi.fn(),
}));
const NO_PROFILE = { blocked: "no_player_record", needs_dob: false, on: false, slug: null, name: null, suggested_name: null };

vi.mock("next/navigation", () => ({
  // As Next's own: it throws, so nothing after it runs.
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/me",
  // The request's own query, as Next's hook answers it while the server renders a dynamic page.
  useSearchParams: () => new URLSearchParams(h.query),
}));
vi.mock("@/lib/auth", () => ({
  getCurrentSession: async () =>
    h.signedIn
      ? { user: { id: "u1", email: "pat@example.com", display_name: "Pat Player", timezone: "UTC" }, impersonated: h.impersonated }
      : null,
  getActiveOrgId: async () => null,
  getUserOrgs: async () => h.orgs,
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => h.locale }));
vi.mock("@/server/usecases/me", () => ({
  listMyFixtures: async () => h.fixtures,
  listMyPersons: async () => h.persons,
  listMyPlayerStats: async () => [],
  listMyCareerStats: async () => h.career,
  getMySuspensions: async () => h.suspensions,
}));
vi.mock("@/server/usecases/me-officiating", () => ({
  getMyOfficiating: async () => ({ is_official: h.isOfficial, assignments: [], completed: [], blackouts: [] }),
  listPendingOfficiatingClaims: async () => h.claims,
}));
vi.mock("@/server/usecases/official-marks", () => ({ myMarksAverage: async () => null }));
vi.mock("@/server/usecases/ladder-selfserve", () => ({
  myLadders: async () => {
    if (h.ladders === null) throw new Error("a ladder could not be read");
    return h.ladders;
  },
}));
vi.mock("@/server/logger", () => ({ log: { error: h.logged, warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/server/usecases/player-profile", () => ({ getMyPlayerProfile: async () => h.profile }));
vi.mock("@/server/usecases/quick-match-home", () => ({ listMyQuickMatches: async () => h.quickMatches }));
vi.mock("@/server/usecases/me-lichess", () => ({
  myLichessLink: async () => ({ linkedUsername: null, needsReconsent: false }),
}));

const { default: MePage } = await import("../page");
const { ORG_ROLES } = await import("@/lib/types");

const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const words = (html: string) => unescape(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const count = (html: string, needle: string) => html.split(needle).length - 1;

interface Page {
  html: string;
  /** Everything before the tab strip. */
  above: string;
  /** The tabs offered, in order, as they are worded. */
  tabs: string[];
  /** The tab marked current. */
  current: string[];
  /** Each panel's markup, and whether it is on screen. */
  panels: Record<string, { html: string; open: boolean }>;
}
async function render(query: Query = {}): Promise<Page> {
  h.query = query as Record<string, string>;
  const html = renderToStaticMarkup((await MePage({ searchParams: Promise.resolve(query) })) as ReactElement);
  const strip = html.indexOf('data-testid="me-tabs"');
  expect(strip, "the tab strip is on the page").toBeGreaterThan(0);
  const links = [...html.matchAll(/<a([^>]*)data-testid="me-tab-(\w+)"([^>]*)>([\s\S]*?)<\/a>/g)];
  const starts = [...html.matchAll(/<div id="me-panel-(\w+)"([^>]*)>/g)];
  const panels: Page["panels"] = {};
  starts.forEach((m, i) => {
    panels[m[1]!] = { html: html.slice(m.index, starts[i + 1]?.index ?? html.length), open: !/\shidden(=|\s|$)/.test(m[2]!) };
  });
  return {
    html,
    above: html.slice(0, strip),
    tabs: links.map((m) => words(m[4]!)),
    current: links.filter((m) => /aria-current="page"/.test(`${m[1]}${m[3]}`)).map((m) => m[2]!),
    panels,
  };
}
const openPanels = (p: Page) => Object.entries(p.panels).filter(([, v]) => v.open).map(([k]) => k);

const playerRecord = (id: string, org_id: string, over: Record<string, unknown> = {}) => ({
  id, org_id, lane: "player", full_name: "Pat P", org_name: "My organization", consent: {}, consent_locked: false,
  hasPhotoFeature: true, photo: null, ...over,
});
const officialRecord = (id: string, org_id: string) => playerRecord(id, org_id, { lane: "official", hasPhotoFeature: false });
const southXI = {
  entrant_id: "e1", entrant_name: "South XI", kind: "team", person_name: "Pat P", division_name: "Open", competition_name: "Cup",
  org_id: "org-a", org_name: "My organization", sport_key: "chess",
};
const invite = { id: "claim-1", org_name: "Riverside Cup", official_name: "Priya Ref" };
const sport = (sport_key: string, matches: number) => ({
  sport_key, sport_label: sport_key, divisions: 1, variants: 1, matches, metrics: [],
  by_division: [{
    org_name: "My organization", org_slug: "mine", competition_name: "Cup", competition_slug: "cup",
    division_name: "Open", division_slug: "open", matches,
  }],
});

beforeEach(() => {
  h.query = {};
  h.signedIn = true;
  h.locale = "en";
  h.orgs = [];
  h.fixtures = { upcoming: [], results: [], teams: [] };
  h.persons = [];
  h.career = [];
  h.suspensions = [];
  h.isOfficial = false;
  h.claims = [];
  h.quickMatches = [];
  h.profile = NO_PROFILE;
  h.impersonated = false;
  h.ladders = { ladders: [], waiting: 0 };
  h.logged.mockClear();
});

describe("/me: sharing the profile", () => {
  it("a player gets the button beside their name, and the link's state in the settings", async () => {
    h.persons = [playerRecord("p1", "org-a")];
    h.profile = { ...NO_PROFILE, blocked: null, on: true, slug: "pat", name: "Pat" };
    const p = await render();
    expect(words(p.above)).toContain(en["me.share.button"]);
    expect(words(p.panels.settings!.html)).toContain(en["me.share.on"]);
    // The person's own page: their switches are theirs to change.
    expect(p.panels.settings!.html).not.toContain(en["me.share.staff"]);
  });

  it("someone with nothing to share gets neither", async () => {
    const p = await render();
    expect(words(p.html)).not.toContain(en["me.share.button"]);
    expect(words(p.html)).not.toContain(en["me.share.off"]);
  });

  it("a staff view cannot change the switches in the settings", async () => {
    h.persons = [playerRecord("p1", "org-a")];
    h.impersonated = true;
    const { settings } = (await render()).panels;
    expect(settings!.html).toContain(en["me.share.staff"]);
    expect([...settings!.html.matchAll(/<input type="checkbox"[^>]*>/g)].map((m) => m[0].includes("disabled"))).toEqual([true, true]);
  });
});

describe("/me: the tab the address opens", () => {
  it("a player with nothing in the address: Matches open, the other three there and closed, no Officiating", async () => {
    const p = await render();
    expect(p.tabs).toEqual(["Matches", "Stats", "Teams", "Settings"]);
    expect(p.current).toEqual(["matches"]);
    expect(Object.keys(p.panels)).toEqual(["matches", "stats", "teams", "settings"]);
    expect(openPanels(p)).toEqual(["matches"]);
  });

  it("each tab opens by name", async () => {
    h.isOfficial = true;
    h.persons = [playerRecord("p1", "org-a")];
    let checked = 0;
    for (const tab of ["matches", "stats", "teams", "settings", "officiating"]) {
      const p = await render({ tab });
      expect(p.current, tab).toEqual([tab]);
      expect(openPanels(p), tab).toEqual([tab]);
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("an unknown tab, and Officiating for someone who is no official, open Matches", async () => {
    for (const tab of ["nope", "", "officiating"]) expect(openPanels(await render({ tab })), tab).toEqual(["matches"]);
  });
});

describe("/me: Ladders", () => {
  it("someone on a ladder gets the tab, after Matches; with nothing waiting the page opens on Matches", async () => {
    h.ladders = { ladders: [myLadder()], waiting: 0 };
    const p = await render();
    expect(p.tabs).toEqual(["Matches", "Ladders", "Stats", "Teams", "Settings"]);
    expect(openPanels(p)).toEqual(["matches"]);
    expect(words(p.panels.ladders!.html)).toContain("Doubles Ladder");
  });

  it("a challenge to answer: the tab says how many wait, and the page opens on it", async () => {
    h.ladders = { ladders: [myLadder({ challenges: [challenge("Fraser & Sato", ME)] })], waiting: 1 };
    const p = await render();
    expect(p.tabs[1]).toBe("Ladders 1 1 waiting for your answer");
    expect(openPanels(p)).toEqual(["ladders"]);
    // Another tab named in the address still wins.
    expect(openPanels(await render({ tab: "stats" }))).toEqual(["stats"]);
  });

  it("a match of a ladder challenge, still without a date, leads from Matches to the Ladders tab; any other to its page", async () => {
    const undated = (id: string, opponent_name: string) => ({
      id, person_id: "p1", entrant_name: ME, person_name: "Nadia Petrov", opponent_name, status: "scheduled", scheduled_at: null, venue_tz: "UTC",
      venue_name: null, court_name: null, availability: null, checked_in_at: null, org_name: "Harbour Vale", org_slug: "hv", competition_name: "Winter",
      competition_slug: "winter", division_name: "Doubles", division_slug: "doubles", competition_visibility: "public", live_stale: false,
    });
    const sent = challenge(ME, "Khan & Ellis", { fixture_id: "f-ladder" });
    h.ladders = { ladders: [myLadder({ challenges: [sent] })], waiting: 0 };
    h.fixtures = { upcoming: [undated("f-ladder", "Khan & Ellis"), undated("f-league", "Mill Street")], results: [], teams: [] };
    const rows = [...(await render()).panels.matches!.html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => [m[1], words(m[2]!)] as const);
    expect(rows.find(([, w]) => w.includes("Khan & Ellis"))?.[0]).toBe("/me?tab=ladders");
    expect(rows.find(([, w]) => w.includes("Mill Street"))?.[0]).toContain("f-league");
  });

  it("ladders that cannot be read cost the page the tab and nothing else, and are logged", async () => {
    h.ladders = null;
    const p = await render({ tab: "ladders" });
    expect(p.tabs).toEqual(["Matches", "Stats", "Teams", "Settings"]);
    expect(openPanels(p)).toEqual(["matches"]);
    expect(h.logged).toHaveBeenCalledTimes(1);
  });
});

describe("/me: Officiating", () => {
  it("opened signed out from an officiating email, signing in comes back to the Officiating tab", async () => {
    h.signedIn = false;
    await expect(render({ tab: "officiating" })).rejects.toThrow(
      `redirect /login?next=${encodeURIComponent("/me?tab=officiating")}`,
    );
  });

  it("an official with only an official's record gets the tab, last, and lands on it", async () => {
    h.isOfficial = true;
    h.persons = [officialRecord("p1", "org-a")];
    const p = await render();
    expect(p.tabs).toEqual(["Matches", "Stats", "Teams", "Settings", "Officiating"]);
    expect(openPanels(p)).toEqual(["officiating"]);
    expect(p.panels.officiating!.html).toContain(en["me.off.empty"]);
  });

  it("an official who also plays gets the tab and lands on Matches", async () => {
    h.isOfficial = true;
    h.persons = [officialRecord("p1", "org-a"), playerRecord("p2", "org-a")];
    const p = await render();
    expect(p.tabs).toContain("Officiating");
    expect(openPanels(p)).toEqual(["matches"]);
  });

  it("someone who only has an invite waiting: the invite above the tabs, once, and no Officiating tab", async () => {
    h.claims = [invite];
    // Their own address, and the one the officiating emails open.
    for (const query of [{}, { tab: "officiating" }]) {
      const p = await render(query);
      expect(count(p.html, "Priya Ref")).toBe(1);
      expect(words(p.above)).toContain("Riverside Cup set up an officiating profile for Priya Ref.");
      expect(words(p.above)).toContain("Accept");
      expect(p.tabs).toEqual(["Matches", "Stats", "Teams", "Settings"]);
      expect(openPanels(p)).toEqual(["matches"]);
    }
  });

  it("an official with a new invite from another club: still once, above the tabs, with the lane in its tab", async () => {
    h.isOfficial = true;
    h.claims = [invite];
    const p = await render();
    expect(count(p.html, "Priya Ref")).toBe(1);
    expect(p.above).toContain("Priya Ref");
    expect(p.panels.officiating!.html).toContain(en["me.off.empty"]);
  });
});

describe("/me: coming back from somewhere", () => {
  it("a Lichess return opens Settings, where the card is, with its message above the tabs", async () => {
    const p = await render({ lichess: "linked" });
    expect(openPanels(p)).toEqual(["settings"]);
    expect(p.panels.settings!.html).toContain('data-testid="lichess-link-card"');
    expect(p.above).toContain('data-testid="me-lichess-flash"');
    expect(words(p.above)).toContain(en["settings.account.lichess.flash.linked"]);
  });

  it("a claimed profile: its message above the tabs, Matches open", async () => {
    const p = await render({ claimed: "1" });
    expect(words(p.above)).toContain(en["me.claimed"]);
    expect(openPanels(p)).toEqual(["matches"]);
  });
});

describe("/me: what is where", () => {
  it("each section is in its own tab; a suspension is above them all", async () => {
    h.persons = [playerRecord("p1", "org-a")];
    h.career = [sport("chess", 3)];
    h.fixtures.teams = [southXI];
    h.quickMatches = [{ id: "q1", name: "Sunday league", token: "tok", format: "league", played: 0, notPlayed: 0, total: 1 }];
    h.suspensions = [
      { id: "s1", reason: "Red card", division_name: "Open", competition_name: "Cup", org_name: "Club", matches_served: 0, matches_total: 2 },
    ];
    const p = await render();
    expect(words(p.above)).toContain("Red card");
    const homes: [string, string][] = [
      ['data-testid="me-quick-matches"', "matches"],
      ['data-testid="me-career"', "stats"],
      ["South XI", "teams"],
      [en["me.consent.name"], "settings"],
      ['data-testid="lichess-link-card"', "settings"],
    ];
    for (const [needle, tab] of homes) {
      expect(count(p.html, needle), needle).toBe(1);
      expect(p.panels[tab]!.html, `${needle} in ${tab}`).toContain(needle);
    }
    expect(homes.length).toBe(5);
  });

  it("no tab opens on nothing: a new account reads a line in each of Matches, Stats and Teams", async () => {
    const p = await render();
    expect(words(p.panels.matches!.html)).toContain(en["me.empty"]);
    expect(words(p.panels.stats!.html)).toContain(en["me.career.empty"]);
    expect(words(p.panels.teams!.html)).toContain(en["me.teams.empty"]);
  });

  it("an official with no matches of their own reads that line in Matches too, and a player with teams is told so instead", async () => {
    h.isOfficial = true;
    expect(words((await render()).panels.matches!.html)).toContain(en["me.empty"]);
    h.fixtures.teams = [southXI];
    const matches = words((await render()).panels.matches!.html);
    expect(matches).toContain(en["me.emptyRostered"]);
    expect(matches).not.toContain(en["me.empty"]);
  });
});

describe("/me: somebody with no match yet", () => {
  const steps = (p: Page) => /<section data-testid="me-steps"[\s\S]*?<\/section>/.exec(p.panels.matches!.html)?.[0] ?? null;
  const hrefs = (html: string | null) => [...(html ?? "").matchAll(/href="([^"]+)"/g)].map((m) => m[1]);

  it("reads what they can do now, on Matches: a member of no club is offered to run their own, once on the whole page", async () => {
    const p = await render();
    expect(hrefs(steps(p))).toEqual(["/en/play"]);
    expect(count(p.html, 'data-testid="run-your-own"')).toBe(1);
    expect(p.html.indexOf('data-testid="run-your-own"')).toBeGreaterThan(p.html.indexOf('id="me-panel-settings"'));
  });

  it("an owner's own events come first, then a photo where a record of theirs has none", async () => {
    h.orgs = [{ id: "o1", slug: "riverside", name: "Riverside", role: "owner" }];
    h.persons = [playerRecord("p1", "org-a")];
    const p = await render();
    expect(hrefs(steps(p))).toEqual(["/o/riverside", "/en/play", "/me?tab=settings"]);
    expect(words(steps(p)!)).toContain("Events you run Riverside");
    expect(count(p.html, 'data-testid="run-your-own"')).toBe(0);
  });

  it("somebody who only views a club runs nothing there, so they are offered to run their own", async () => {
    h.orgs = [{ id: "o1", slug: "riverside", name: "Riverside", role: "viewer" }];
    const p = await render();
    expect(hrefs(steps(p))).toEqual(["/en/play"]);
    expect(count(p.html, 'data-testid="run-your-own"')).toBe(1);
  });

  it("on a team with nothing scheduled, and with quick matches alone: the same steps", async () => {
    h.fixtures.teams = [southXI];
    expect(hrefs(steps(await render()))).toEqual(["/en/play"]);
    h.fixtures.teams = [];
    h.quickMatches = [{ id: "q1", name: "Sunday league", token: "tok", format: "league", played: 0, notPlayed: 0, total: 1 }];
    const p = await render();
    expect(hrefs(steps(p))).toEqual(["/en/play"]);
    expect(p.panels.matches!.html).toContain('data-testid="me-quick-matches"');
  });
});

describe("/me: the header", () => {
  const header = (p: Page) => /<div[^>]*data-testid="me-header"[\s\S]*?(?=<nav|$)/.exec(p.above)?.[0] ?? "";

  it("a new account: the name, its initials and one plain line, never a row of zeros", async () => {
    const text = words(header(await render()));
    expect(text).toContain("Pat Player");
    expect(text).toContain("PP");
    expect(text).toContain(en["me.header.noMatches"]);
    expect(text).not.toMatch(/\b0 /);
  });

  it("someone who only officiates: the name alone, for the matches they are at are not ones they play", async () => {
    h.isOfficial = true;
    h.persons = [officialRecord("p1", "org-a")];
    expect(words(header(await render()))).toMatch(/PP Pat Player$/);
  });

  it("the page's heading names the page, in each language", async () => {
    const seen = new Set<string>();
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      h.locale = locale;
      const heads = [...(await render()).html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => unescape(m[1]!));
      expect(heads, locale).toEqual([{ en, es, fr, nl }[locale]["me.eyebrow"]]);
      seen.add(heads[0]!);
    }
    expect(seen).toContain("Player home");
    expect(seen.size).toBe(4);
  });

  it("counts sports, matches and distinct clubs: two clubs sharing a name are two, one club is one however many records are held there", async () => {
    h.persons = [
      playerRecord("p1", "org-a"), playerRecord("p5", "org-a"), officialRecord("p2", "org-a"),
      playerRecord("p3", "org-b"), officialRecord("p4", "org-c"),
    ];
    h.career = [sport("chess", 12), sport("badminton", 1)];
    expect(words(header(await render()))).toContain("2 sports, 13 matches, 2 clubs");
  });

  it("one of each reads in the singular", async () => {
    h.persons = [playerRecord("p1", "org-a")];
    h.career = [sport("chess", 1)];
    expect(words(header(await render()))).toContain("1 sport, 1 match, 1 club");
  });

  it("a club but no match yet: the club alone", async () => {
    h.persons = [playerRecord("p1", "org-a")];
    const text = words(header(await render()));
    expect(text).toContain("1 club");
    expect(text).not.toMatch(/\b0 /);
  });

  it("the first photo found across the player's records, in place of the initials", async () => {
    h.persons = [
      playerRecord("p1", "org-a"),
      playerRecord("p2", "org-b", { photo: "https://img.test/two.png" }),
      playerRecord("p3", "org-c", { photo: "https://img.test/three.png" }),
    ];
    const html = header(await render());
    expect(html).toContain('src="https://img.test/two.png"');
    expect(html).not.toContain("three.png");
    expect(words(html)).not.toContain("PP");
  });
});

describe("/me: the switch between Player and App in the top bar", () => {
  const LABELS = { en: ["Player", "App"], es: ["Jugador", "App"], fr: ["Joueur", "App"], nl: ["Speler", "App"] };
  const DICTS = { en, es, fr, nl } as Record<keyof typeof LABELS, Record<string, string>>;
  const bar = (html: string) => /<header class="app-gantry">[\s\S]*?<\/header>/.exec(html)?.[0] ?? "";
  /** The bar's links: where each goes, its words, and whether it is marked as the side you are on. */
  const sides = (html: string) =>
    [...bar(html).matchAll(/<a([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
      href: /href="([^"]*)"/.exec(m[1]!)?.[1],
      words: words(m[2]!),
      current: /aria-current="/.test(m[1]!),
    }));

  it("every member of an organisation, a viewer too, gets both sides in their language: Player is current, App goes to its home", async () => {
    let checked = 0;
    for (const role of ORG_ROLES) {
      h.orgs = [{ id: "o1", slug: "riverside", name: "Riverside", role }];
      for (const locale of ["en", "es", "fr", "nl"] as const) {
        h.locale = locale;
        const [player, app] = LABELS[locale];
        expect(sides((await render()).html), `${role} ${locale}`).toEqual([
          { href: "/me", words: player, current: true },
          { href: "/o/riverside", words: app, current: false },
        ]);
        checked++;
      }
    }
    expect(checked).toBe(12);
  });

  it("someone in no organisation has no other side to go to, so no switch", async () => {
    const { html } = await render();
    expect(bar(html), "the bar itself is there").toContain("Pat Player");
    expect(sides(html)).toEqual([]);
  });

  it("every tab is worded in each language", async () => {
    h.isOfficial = true;
    const seen = new Set<string>();
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      h.locale = locale;
      const { tabs } = await render();
      const d = DICTS[locale];
      expect(tabs, locale).toEqual([d["me.tab.matches"], d["me.tab.stats"], d["me.tab.teams"], d["me.tab.settings"], d["me.off.title"]]);
      expect(tabs.every((w) => typeof w === "string" && w.length > 0), locale).toBe(true);
      seen.add(tabs[0]!);
    }
    expect(seen.size, "Matches is worded four ways").toBe(4);
  });
});
