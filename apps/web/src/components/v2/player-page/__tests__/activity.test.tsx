// What a player's page says they have done. Rendered from the usecase's own shape; the words come from the dictionary and the addresses
// are typed out. Sport: any, the page is told a score line and a result in words and reads neither.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PlayerActivity } from "@/components/v2/player-page/activity";
import type { PersonMatch, PersonPage } from "@/server/usecases/person-page";
import type { Locale } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import nl from "@/dictionaries/nl/ui.json";

vi.mock("server-only", () => ({}));

const EMPTY: PersonPage = { teams: [], entries: [], recent: [], next: null };
const match = (over: Partial<PersonMatch>): PersonMatch => ({
  fixtureId: "f-1", fixtureNo: 7, competitionSlug: "open-26", competitionName: "City Open", divisionSlug: "ladies", divisionName: "Ladies",
  scheduledAt: "2026-11-07T23:30:00.000Z", opponent: "Holly Grant", result: null, score: null, won: null, ...over,
});

function render(page: Partial<PersonPage>, opts: { tz?: string; locale?: Locale } = {}) {
  const locale = opts.locale ?? "en";
  const html = renderToStaticMarkup(
    <PlayerActivity
      orgSlug="riverside"
      playerName="Aisha Okafor"
      page={{ ...EMPTY, ...page }}
      tz={opts.tz ?? "UTC"}
      locale={locale}
      ui={(locale === "nl" ? nl : en) as never}
    />,
  );
  /** One section's text, by its heading. */
  const section = (key: keyof typeof en) => {
    const title = (locale === "nl" ? nl : en)[key];
    const found = html.match(/<section[\s\S]*?<\/section>/g)!.filter((s) => s.includes(`>${title}</h2>`));
    if (found.length !== 1) throw new Error(`${found.length} sections headed "${title}"`);
    return found[0]!;
  };
  const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return { html, section, text: (key: keyof typeof en) => text(section(key)) };
}

describe("PlayerActivity", () => {
  it("lists teams with their club, each opening the team's page, and entries with who they entered as and whether they left", () => {
    const entry = (n: number, over: object) => ({
      competition: { slug: "open-26", name: "City Open" }, division: { slug: `d-${n}`, name: `Division ${n}` },
      entrant: { id: `e-${n}`, name: "Aisha Okafor" }, status: "confirmed" as const, ...over,
    });
    const r = render({
      teams: [
        { id: "t-1", name: "Riverside 1", club: { id: "c-1", name: "Riverside" }, squad_number: 9, is_captain: true },
        { id: "t-2", name: "Office Five", club: null, squad_number: null, is_captain: false },
      ],
      entries: [
        entry(1, {}),
        entry(2, { entrant: { id: "e-2", name: "Aisha & Holly" }, status: "withdrawn" }),
        entry(3, { status: "disqualified" }),
        entry(4, { status: "registered" }),
      ],
    });
    expect(r.text("persons.page.teams")).toBe("Teams Riverside 1 Riverside No. 9 Captain Office Five");
    expect([...r.section("persons.page.teams").matchAll(/<a [^>]*href="([^"]*)"/g)].map(([, href]) => href)).toEqual([
      "/o/riverside/directory/teams/t-1",
      "/o/riverside/directory/teams/t-2",
    ]);
    expect(r.text("persons.page.entries")).toBe(
      "Competitions entered Division 1 City Open Division 2 Withdrawn City Open Entered as Aisha & Holly".replace("&", "&amp;") +
        " Division 3 Disqualified City Open Division 4 City Open",
    );
    expect(r.section("persons.page.entries")).toContain('href="/o/riverside/c/open-26/d/d-2"');
  });

  it("a match says won or lost in words, and says neither when it was nobody's win", () => {
    const row = (over: Partial<PersonMatch>) => render({ recent: [match(over)] }).text("persons.page.recent");
    expect(row({ won: true, score: "2 — 1", result: "Aisha won" })).toBe("Latest matches v Holly Grant Won 2 — 1 Aisha won Ladies, City Open 7 Nov 2026");
    expect(row({ won: false, score: "1 — 2", result: "Holly won" })).toContain("v Holly Grant Lost 1 — 2");
    const neither = row({ won: null, score: "1 — 1", result: "Draw" });
    expect(neither).toBe("Latest matches v Holly Grant 1 — 1 Draw Ladies, City Open 7 Nov 2026");
    expect(row({ scheduledAt: null, opponent: null })).toBe(`Latest matches ${en["persons.page.noOpponent"]} Ladies, City Open`);
  });

  it("the next match has its day and time on the organisation's clock, in the reader's language, and opens the match", () => {
    const next = match({ fixtureNo: 12 });
    const london = render({ next });
    expect(london.text("persons.page.next")).toBe("Next match Sat, 7 Nov 2026, 23:30 v Holly Grant Ladies, City Open");
    expect(london.section("persons.page.next")).toContain('href="/o/riverside/c/open-26/d/ladies/f/12"');
    expect(render({ next }, { tz: "Asia/Tokyo" }).text("persons.page.next")).toContain("Sun, 8 Nov 2026, 08:30");
    expect(render({ next }, { locale: "nl" }).text("persons.page.next")).toContain("za 7 nov 2026, 23:30");
  });

  it("a player who has done nothing yet is told so four times over, with no totals", () => {
    const r = render({});
    let checked = 0;
    for (const [title, words] of [
      ["persons.page.next", "No match scheduled"],
      ["persons.page.recent", "No matches played yet"],
      ["persons.page.teams", "Not in a team"],
      ["persons.page.entries", "Not entered in a competition yet"],
    ] as const) {
      expect(r.text(title)).toBe(`${en[title]} ${words}`);
      checked++;
    }
    expect(checked).toBe(4);
    expect(r.html).not.toMatch(/\d+ match/);
  });
});
