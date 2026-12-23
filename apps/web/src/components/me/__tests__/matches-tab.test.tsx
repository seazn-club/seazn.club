// The player home's Matches tab (spec 2026-12-22 player home, Part 1, the Matches row): the next DATED match large with its answer
// and check-in, the other dated ones in order with the same controls, the undated ones as short rows with no answer, then results
// and quick matches. The real components and the real copy; only the router and the hydration flag are stood in.
//
// Sport: none of this reads one. What a result line prints per outcome is me-page-results-forfeit.test.tsx's.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ViewerTzProvider } from "@/components/client-time";
import { DictProvider } from "@/components/i18n/dict-provider";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { routes } from "@/lib/routes";
import type { MyFixture, MyResult } from "@/server/usecases/me";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
// A match's time is written after hydration only (client-time.tsx); this is the page a player reads, so it is past that.
vi.mock("@/lib/use-client-snapshot", async (actual) => ({ ...(await actual<object>()), useHydrated: () => true }));

import { walk } from "@/components/__tests__/_hook-harness";
import { MatchesTab } from "../matches-tab";
import { RsvpControl } from "../rsvp-control";

const DICTS = { en, es, fr, nl } as unknown as Record<"en" | "es" | "fr" | "nl", Dict>;

const match = (opponent: string, scheduled_at: string | null, over: Partial<MyFixture> = {}): MyFixture => ({
  id: `f-${opponent}`, fixture_no: 1, person_id: "p1", person_name: "Pat", org_name: "Club", org_slug: "club",
  competition_name: "Cup", competition_slug: "cup", competition_visibility: "public",
  division_name: "Open", division_slug: "open", sport_key: "badminton", round_no: 1,
  entrant_name: "Pat", opponent_name: opponent, scheduled_at, venue_tz: "UTC", venue_id: null, venue_name: null,
  court_id: null, court_name: null, status: "scheduled", live_stale: false, availability: null, checked_in_at: null, ...over,
});
const result = (opponent: string, over: Partial<MyResult> = {}): MyResult => ({
  id: `r-${opponent}`, fixture_no: 9, competition_name: "Cup", competition_slug: "cup", competition_visibility: "public",
  division_name: "Open", division_slug: "open", org_name: "Club", org_slug: "club", entrant_name: "Pat", opponent_name: opponent,
  player_home: true, scheduled_at: null, summary: { headline: "2 — 0" } as unknown as MyResult["summary"], outcome: { kind: "win" },
  home_entrant_id: "e1", away_entrant_id: "e2", abandon_reason: null, forfeit_loser_status: null, status: "decided", ...over,
});

const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const words = (html: string) => unescape(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

function render(
  p: { upcoming?: MyFixture[]; results?: MyResult[]; quickMatches?: Parameters<typeof MatchesTab>[0]["quickMatches"] },
  locale: keyof typeof DICTS = "en",
) {
  const html = renderToStaticMarkup(
    <ViewerTzProvider tz="UTC">
      <DictProvider dict={DICTS[locale]} locale={locale}>
        <MatchesTab
          ui={DICTS[locale]}
          upcoming={p.upcoming ?? []}
          results={p.results ?? []}
          teamsCount={1}
          quickMatches={p.quickMatches ?? []}
          steps={[]}
        />
      </DictProvider>
    </ViewerTzProvider>,
  );
  const section = (id: string) => new RegExp(`<(section|p)[^>]*data-testid="${id}"[\\s\\S]*?</\\1>`).exec(html)?.[0] ?? null;
  const rows = (id: string) => [...(section(id) ?? "").matchAll(/<li\b[\s\S]*?<\/li>/g)].map((m) => m[0]);
  return { html, section, rows };
}
/** The three answers in a piece of markup, each with whether it is the one given. */
const answers = (html: string | null) =>
  [...(html ?? "").matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>([\s\S]*?)<\/button>/g)].map(
    (m) => `${words(m[2]!).replace(/^\S+ /, "")}${m[1] === "true" ? "*" : ""}`,
  );

describe("Matches: what is dated", () => {
  // The undated one comes first here, as nothing but the date may decide which is large.
  const upcoming = [
    match("Undated", null),
    match("First", "2031-05-01T10:00:00Z", { availability: { status: "in", note: null }, checked_in_at: "2031-05-01T09:00:00Z" }),
    match("Second", "2031-05-02T10:00:00Z", { availability: { status: "out", note: "away" } }),
    match("Third", "2031-05-03T10:00:00Z"),
  ];

  it("the next dated match is the large one, with its answer and its check-in", () => {
    const next = render({ upcoming }).section("me-next");
    expect(words(next!)).toContain("Pat vs First");
    expect(words(next!)).toContain("1 May");
    expect(answers(next)).toEqual(["In*", "Maybe", "Out"]);
    expect(words(next!)).toContain(en["me.checkedin"]);
  });

  it("the other dated ones follow in order, each with the same three answers", () => {
    const later = render({ upcoming }).rows("me-later");
    expect(later.map((li) => /Pat vs (\w+)/.exec(words(li))?.[1])).toEqual(["Second", "Third"]);
    expect(later.map(answers)).toEqual([["In", "Maybe", "Out*"], ["In", "Maybe", "Out"]]);
  });

  it("the large card's answer is its match's own: the next one to take its place does not inherit it", () => {
    // React keeps a control's answer while its key stays, and the page refreshes in place.
    const keyOf = (up: MyFixture[]) =>
      walk(MatchesTab({ ui: DICTS.en, upcoming: up, results: [], teamsCount: 1, quickMatches: [], steps: [] })).find((el) => el.type === RsvpControl)!.key;
    const keys = [keyOf(upcoming), keyOf(upcoming.slice(2))];
    expect(keys.every(Boolean), String(keys)).toBe(true);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("a match that has just become a result is not also still to come", () => {
    const r = render({ upcoming, results: [result("First", { id: "f-First" })] });
    expect(words(r.section("me-next")!)).toContain("Pat vs Second");
    expect(r.html.split("First").length - 1, "once, as a result").toBe(1);
    expect(words(r.section("me-results")!)).toContain("Pat vs First");
  });
});

describe("Matches: being played", () => {
  const playing = (opponent: string, over: Partial<MyFixture> = {}) => match(opponent, null, { status: "in_play", ...over });
  const idle = { live_stale: true };

  it("with no date it is the next match, says it has started and asks for no answer; it never waits for a date", () => {
    const r = render({ upcoming: [playing("Ann"), match("Dated", "2031-05-01T10:00:00Z"), match("Bob", null)] });
    const next = r.section("me-next")!;
    expect(words(next)).toContain("Pat vs Ann");
    expect(words(next)).toContain(en["me.started"]);
    expect(answers(next)).toEqual([]);
    expect(words(r.section("me-undated")!)).toContain("Waiting for a date (1)");
    expect(words(r.section("me-undated")!)).not.toContain("Ann");
  });

  it("one nobody has scored for a day is last under Coming up and never the next, dated or not, even with nothing else to come", () => {
    const old = [match("Old", "2031-04-01T10:00:00Z", { status: "in_play", ...idle }), playing("Older", idle)];
    // In the order the read gives them: the idle ones last.
    const r = render({ upcoming: [match("First", "2031-05-01T10:00:00Z"), match("Second", "2031-05-02T10:00:00Z"), ...old] });
    expect(words(r.section("me-next")!)).toContain("Pat vs First");
    expect(r.rows("me-later").map((li) => /Pat vs (\w+)/.exec(words(li))?.[1])).toEqual(["Second", "Old", "Older"]);
    const alone = render({ upcoming: old });
    expect(alone.section("me-next")).toBeNull();
    expect(alone.rows("me-later")).toHaveLength(2);
    expect(words(alone.rows("me-later")[1]!)).toContain(en["me.started"]);
  });

  it("one with a date asks for no answer either, large or in the list, and keeps its check-in", () => {
    const at = (opponent: string, over: Partial<MyFixture>) =>
      match(opponent, "2031-04-01T10:00:00Z", { status: "in_play", checked_in_at: "2031-04-01T09:00:00Z", ...over });
    const r = render({ upcoming: [at("Now", {}), match("Later", "2031-05-01T10:00:00Z"), at("Old", idle)] });
    const [later, old] = r.rows("me-later");
    expect(answers(later!), "premise: a match to come does ask").toHaveLength(3);
    for (const started of [r.section("me-next")!, old!]) {
      expect(answers(started)).toEqual([]);
      expect(words(started)).toContain(en["me.checkedin"]);
    }
  });
});

describe("Matches: waiting for a date", () => {
  it("counted, each naming the other side, with no answer to give", () => {
    const r = render({
      upcoming: [
        match("Dated", "2031-05-01T10:00:00Z"),
        match("Ann", null, { availability: { status: "in", note: "see you" } }),
        match("Bob", null, { competition_visibility: "private" }),
      ],
    });
    const waiting = r.section("me-undated")!;
    expect(words(waiting)).toContain("Waiting for a date (2)");
    const rows = r.rows("me-undated");
    expect(rows.map((li) => /vs (\w+)/.exec(words(li))?.[1])).toEqual(["Ann", "Bob"]);
    expect(answers(waiting), "an answer already given waits with the match").toEqual([]);
    expect(waiting).not.toContain("see you");
    // The match page opens from the row where the competition has one.
    expect(rows.map((li) => /href="([^"]*)"/.exec(li)?.[1] ?? null)).toEqual([routes.publicFixture("club", "cup", "open", "f-Ann"), null]);
  });

  it("a side that plays under its own name is named, and so is a match checked in for", () => {
    const [team, own] = render({
      upcoming: [match("Ann", null, { entrant_name: "South XI", checked_in_at: "2031-05-01T09:00:00Z" }), match("Bob", null)],
    }).rows("me-undated");
    expect(words(team!)).toContain("South XI");
    expect(words(team!)).toContain(en["me.checkedin"]);
    expect(words(own!)).not.toContain("Pat");
    expect(words(own!)).not.toContain(en["me.checkedin"]);
  });

  it("the button that opens the rest says how many it opens", () => {
    const r = render({ upcoming: ["Ann", "Bob", "Cy", "Di", "Ed"].map((n) => match(n, null)) });
    const button = /<button[^>]*data-testid="me-undated-more"[^>]*>([\s\S]*?)<\/button>/.exec(r.html);
    expect(words(button![1]!)).toBe("Show 2 more");
    expect(r.rows("me-undated"), "all five are on the page").toHaveLength(5);
  });

  it("with no dated match, one sentence stands where the large card would, in each language", () => {
    const seen = new Set<string>();
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const r = render({ upcoming: [match("Ann", null)] }, locale);
      expect(r.section("me-next"), locale).toBeNull();
      const line = words(r.section("me-next-undated")!);
      expect(line, locale).toMatch(/^[^.]+\.$/);
      seen.add(line);
    }
    expect(seen).toContain("Your next match shows here once it has a date.");
    expect(seen.size).toBe(4);
  });

  it("nothing undated: no sentence and no heading, with a match to come or with results alone", () => {
    for (const p of [{ upcoming: [match("Dated", "2031-05-01T10:00:00Z")] }, { results: [result("Cy")] }]) {
      const r = render(p);
      expect([r.section("me-next-undated"), r.section("me-undated")]).toEqual([null, null]);
      expect(words(r.html), "premise: the tab has something on it").toMatch(/Dated|Cy/);
    }
  });
});

describe("Matches: a result line", () => {
  const line = (over: Partial<MyResult>) => words(render({ results: [result("Cy", over)] }).rows("me-results")[0]!);
  const summary = (headline: string) => ({ headline }) as unknown as MyResult["summary"];
  const walkover = { kind: "award", winner: "e1", loser: "e2", reason: "walkover" };

  const TAIL = "Cup · Open · Club";
  const away = { player_home: false };

  it("a match called off before any score leaves the word that says so, alone", () => {
    const calledOff = { summary: summary("— — —"), outcome: null, abandon_reason: "rain" };
    expect(line(calledOff)).toBe(`Pat vs Cy ${TAIL} ${en["forfeit.tag.abandoned"]}`);
    // From the away seat too: there is no score for the names to follow.
    expect(line({ ...calledOff, ...away })).toMatch(/^Pat vs Cy /);
    // So does a walkover with no ball bowled: cricket stores the dashes then too, though somebody won.
    expect(line({ summary: summary("— — —"), outcome: walkover })).toBe(`Pat vs Cy ${TAIL} ${en["forfeit.tag.walkover"]}`);
    // A number stays, and so does a played result written in letters.
    expect(line({ summary: summary("2 — 0"), outcome: walkover })).toBe(`Pat vs Cy ${TAIL} 2 — 0 ${en["forfeit.tag.walkover"]}`);
    expect(line({ summary: summary("W — L"), outcome: { kind: "win", winner: "e1" } })).toBe(`Pat vs Cy ${TAIL} W — L`);
  });

  // The generic sport with no score kept: "W/O" on a walkover's winner, "W" on the winner of a retirement or a disqualification.
  it("a result with no number still says who won, from either seat, and a walkover says so once", () => {
    const retired = { ...walkover, reason: "retired" };
    const ret = en["forfeit.tag.retired"];
    expect(line({ summary: summary("W — L"), outcome: retired })).toBe(`Pat vs Cy ${TAIL} W — L ${ret}`);
    expect(line({ summary: summary("W — L"), outcome: retired, ...away }), "the loser's own side first").toBe(`Pat vs Cy ${TAIL} L — W ${ret}`);
    expect(line({ summary: summary("W/O — L"), outcome: walkover })).toBe(`Pat vs Cy ${TAIL} W/O — L`);
    expect(line({ summary: summary("W/O — L"), outcome: walkover, ...away })).toBe(`Pat vs Cy ${TAIL} L — W/O`);
    // The full words are still there to be read.
    const cell = render({ results: [result("Cy", { summary: summary("W/O — L"), outcome: walkover })] }).rows("me-results")[0]!;
    expect(cell).toContain(`title="${en["forfeit.tagFull.walkover"]}"`);
  });

  it("a level knockout match says it waits for a decision; a decided one does not", () => {
    const held = line({ status: "needs_decision", summary: summary("1 — 1"), outcome: null });
    expect(held).toContain("1 — 1");
    expect(held).toContain(en["score.status.needs_decision"]);
    expect(line({ summary: summary("1 — 1"), outcome: { kind: "draw" } })).not.toContain(en["score.status.needs_decision"]);
  });
});

it("quick matches come last, under the id their link opens", () => {
  const { html } = render({
    upcoming: [match("Dated", "2031-05-01T10:00:00Z"), match("Ann", null)],
    results: [result("Cy")],
    quickMatches: [{ id: "q1", name: "Sunday league", token: "tok", format: "league", played: 0, notPlayed: 0, total: 1 }],
  });
  const at = ['data-testid="me-next"', 'data-testid="me-undated"', 'data-testid="me-results"', 'id="quick-matches"'].map((s) => html.indexOf(s));
  expect(at.every((i) => i >= 0), String(at)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
});
