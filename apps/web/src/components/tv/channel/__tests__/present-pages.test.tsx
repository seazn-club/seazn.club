// The two public Present pages, through the REAL channel read (hall TV slideshow, Task 8): `getPublicCompetition` and
// `getPublicDivision` are the only data seams mocked (and the two reads that need a database, `finishTimesOf` and
// `liveCourtMatches`, which answer "nothing finished, nothing on court" for this fixture); the page, `publicChannel`, the real
// slide builder and the real scenes are what run. Ported from the old board's `slideshow-labels` suite: the org's language on
// every turn and on the chrome, the Pts ratio column from the division's own cascade, round names (never the organiser's code),
// and the phone card's address and words.
//
// Expected words come from the DICTIONARIES (`getDictionary`), never from `channelWords`; the leak probes are English values the
// org's language spells differently, each negative with its positive pair (the same page in an English org DOES show them).
// The channel is drawn for a 1920x1080 hall TV: nothing here measures a phone or a 720p screen (owner, 2026-12-12).
import { ratioText } from "@seazn/engine/competition";
import type { AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { defaultOrderOf } from "@seazn/engine/testkit";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getPublicDivision, getPublicCompetition, onCourtNow } = vi.hoisted(() => ({
  getPublicDivision: vi.fn(),
  getPublicCompetition: vi.fn(),
  /** What `liveCourtMatches` answers: nothing on court, until a test puts a match there (and takes it away again). */
  onCourtNow: { matches: [] as unknown[] },
}));

vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "font-tv-sentinel", className: "" }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/server/public-site/data", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getPublicDivision,
  getPublicCompetition,
}));
// The channel's two reads that touch the database: nothing finished, and what is on court (nothing, unless a test says so).
vi.mock("@/server/tv/channel/deck", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  finishTimesOf: async () => new Map(),
}));
vi.mock("@/server/tv/court-view", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  liveCourtMatches: async () => onCourtNow.matches,
}));

import PresentDivisionPage from "@/app/(public)/live/(kiosk)/[orgSlug]/[competitionSlug]/[divisionSlug]/present/page";
import PresentCompetitionPage from "@/app/(public)/live/(kiosk)/[orgSlug]/[competitionSlug]/present/page";
import { getDictionary } from "@/lib/i18n";
import { t } from "@/lib/i18n-runtime";
import { LOCALES } from "@/lib/i18n-constants";
import { unpinnedRulesDoc } from "@/server/engine-db/__tests__/helpers/table-rules-doc";
import { TV_LABEL_DICT_KEYS } from "@/components/tv/core/tv-labels";
import { matchOf } from "../../designs/__tests__/_frame";
import { TurnScene, type ChannelScreenProps } from "../channel-screen";
import { playlistOf } from "../playlist";

type Page = ReactElement<ChannelScreenProps>;
const params = <P,>(p: P) => ({ params: Promise.resolve(p) });
const NOW = { lead: 0, kickoffs: {}, now: () => Date.now() };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
/** A whole text node, or a whole value of an attribute a person reads or hears (a `data-*` is geometry, not a word). */
const shows = (html: string, text: string) => html.includes(`>${esc(text)}<`) || ["aria-label", "title", "alt"].some((a) => html.includes(`${a}="${esc(text)}"`));

/** Every turn the screen would air for what the page handed it, each drawn by the real scene, plus the screen's own first paint
 *  (the chrome: its exit link and kiosk words). */
function drawn(page: Page): { turns: string[]; shell: string } {
  const { data, words, tvLabels, matchTime } = page.props;
  const list = playlistOf(data);
  const turns = [...list.main, ...list.live].map((turn) =>
    renderToStaticMarkup(createElement(TurnScene, { turn, data, words, tvLabels, health: "live", reducedMotion: true, liveClock: NOW, matchTime })),
  );
  return { turns, shell: renderToStaticMarkup(page) };
}

// --- the fixture: a group stage and a knockout, two entrants a side --------------------------------------------------------

const DIVISION = {
  division: { id: "d1", name: "Open", status: "active", sport_key: "badminton" },
  stages: [
    { id: "sg", kind: "group", name: "Groups" },
    { id: "sk", kind: "knockout", name: "Knockout" },
  ],
  pools: [{ id: "pA", stage_id: "sg", key: "A", name: "Pool A" }],
  fixtures: [
    { id: "k1", stage_id: "sk", round_no: 0, seq_in_round: 1, home_entrant_id: "e1", away_entrant_id: "e2", status: "decided", summary: { headline: "2-0" } },
    { id: "k2", stage_id: "sk", round_no: 0, seq_in_round: 2, home_entrant_id: "e3", away_entrant_id: "e4", status: "scheduled", summary: null },
    { id: "kf", stage_id: "sk", round_no: 1, seq_in_round: 1, home_entrant_id: null, away_entrant_id: null, status: "scheduled", summary: null },
  ],
  standings: [
    {
      stage_id: "sg",
      pool_id: "pA",
      rows: [
        { entrantId: "e1", played: 3, won: 3, drawn: 0, lost: 0, points: 9, rank: 1 },
        { entrantId: "e2", played: 3, won: 0, drawn: 0, lost: 3, points: 0, rank: 2 },
      ],
    },
  ],
  entrants: [
    { id: "e1", display_name: "Mexico", status: "active" },
    { id: "e2", display_name: "Canada", status: "active" },
    { id: "e3", display_name: "Japan", status: "active" },
    { id: "e4", display_name: "Ghana", status: "active" },
  ],
  competition: { id: "c1", name: "Copa", branding: null },
  tz: "UTC",
};
const orgData = (default_locale: string, over: object = {}) => ({ ...DIVISION, org: { id: "o1", name: "Club", slug: "o", logo: null, branding: null, default_locale }, ...over });
/** The competition's own read, as `getPublicCompetition` answers it: the organisation, the competition and its divisions. The
 *  channel reads it for BOTH addresses (the division address too), so the two mocks always agree on the organisation. */
const competitionShell = (data: ReturnType<typeof orgData>) => ({ org: data.org, competition: data.competition, divisions: [{ slug: "open" }] });

async function divisionPage(data: ReturnType<typeof orgData>): Promise<Page> {
  getPublicCompetition.mockResolvedValue(competitionShell(data));
  getPublicDivision.mockResolvedValue(data);
  return (await PresentDivisionPage(params({ orgSlug: "o", competitionSlug: "c", divisionSlug: "d" }))) as Page;
}
async function competitionPage(data: ReturnType<typeof orgData>): Promise<Page> {
  getPublicCompetition.mockResolvedValue(competitionShell(data));
  getPublicDivision.mockResolvedValue(data);
  return (await PresentCompetitionPage(params({ orgSlug: "o", competitionSlug: "c" }))) as Page;
}

/** The words this screen draws, as `ui` dictionary keys: the chrome, the table's columns, the statuses, the rounds, the scene names. */
const KEYS = [
  "slideshow.exit",
  "slideshow.col.entrant",
  "slideshow.col.played",
  "slideshow.col.won",
  "slideshow.col.lost",
  "slideshow.col.points",
  "slideshow.status.scheduled",
  "slideshow.status.ended",
  "slideshow.scene.table",
  "slideshow.scene.results",
  "slideshow.startsAt",
  "slideshow.tbc",
  "bracket.winners",
  "bracket.grandFinal",
  "bracket.round.final",
  "bracket.round.semi",
] as const;

async function probes(locale: "es" | "en") {
  const en = await getDictionary("en", "ui");
  const local = await getDictionary(locale, "ui");
  const pairs = KEYS.map((k): [string, string] => [t(en, k), t(local, k)]);
  // A missing key renders as its dotted key: refuse that before trusting a value.
  for (const [e, l] of pairs) for (const v of [e, l]) expect(v.startsWith("slideshow.") || v.startsWith("bracket."), `${v} resolves`).toBe(false);
  const localValues = new Set(pairs.map(([, l]) => l));
  return { local: pairs.map(([, l]) => l), englishOnly: pairs.map(([e]) => e).filter((e) => !localValues.has(e)) };
}

describe("the Present pages speak the organisation's language on every turn and on the chrome", () => {
  it("division, es org: no English left on any turn, and the es dictionary's words are the ones drawn", async () => {
    const { local, englishOnly } = await probes("es");
    const { turns, shell } = drawn(await divisionPage(orgData("es")));
    const all = [...turns, shell];
    expect(turns.length, "anti-vacuity: the screen airs more than one turn").toBeGreaterThan(1);
    expect(englishOnly.length, "anti-vacuity: es spells most of the words differently").toBeGreaterThan(8);
    const seen = local.filter((word) => all.some((h) => shows(h, word)));
    expect(seen.length, `es words drawn: ${seen.join(", ")}`).toBeGreaterThan(6);
    expect(englishOnly.filter((word) => all.some((h) => shows(h, word)))).toEqual([]);
  });

  it("division, en org (the positive pair): the same probes DO see English", async () => {
    const { englishOnly } = await probes("es");
    const { turns, shell } = drawn(await divisionPage(orgData("en")));
    const all = [...turns, shell];
    const leaked = englishOnly.filter((word) => all.some((h) => shows(h, word)));
    expect(leaked.length, `English words the probes can see: ${leaked.join(", ")}`).toBeGreaterThan(6);
    expect(leaked).toEqual(expect.arrayContaining([t(await getDictionary("en", "ui"), "slideshow.exit")]));
  });

  it("competition, es org: the shell's org locale reaches the screen's chrome and its turns", async () => {
    const { local, englishOnly } = await probes("es");
    const page = await competitionPage(orgData("es"));
    const { turns, shell } = drawn(page);
    const all = [...turns, shell];
    expect(all.some((h) => shows(h, local[0]!)), "the exit word, in es").toBe(true);
    expect(englishOnly.filter((word) => all.some((h) => shows(h, word)))).toEqual([]);
    expect(page.props.data.locale).toBe("es");
  });
});

describe("what each Present page hands the screen", () => {
  it("a public kiosk: a page feed that reads the cached page every 45 s with no push, no running time and no sponsors", async () => {
    for (const page of [await divisionPage(orgData("en")), await competitionPage(orgData("en"))]) {
      expect(page.props.feed).toEqual({ kind: "page", realtime: false, liveMs: 45_000, idleMs: 45_000, safetyMs: 60_000 });
      expect(page.props.matchTime, "the public screen shows no running time").toBe(false);
      expect(page.props.data.sponsors, "and no sponsor strip").toEqual([]);
      expect(page.props.data.competitionId).toBe("c1");
      expect(page.props.clockLocale).toBe("en-GB");
    }
  });

  it("back goes to the page's own hub, and the phone card goes to the hub filtered to the division (competition: unfiltered)", async () => {
    const division = await divisionPage(orgData("en"));
    expect([division.props.backHref, division.props.liveHref]).toEqual(["/live/o/c/d", "/live/o/c?division=d"]);
    const competition = await competitionPage(orgData("en"));
    expect([competition.props.backHref, competition.props.liveHref]).toEqual(["/live/o/c", "/live/o/c"]);
  });

  it("the branding rides the data: a branded competition's palette reaches the screen (and the phone card)", async () => {
    const branded = await divisionPage(orgData("en", { competition: { id: "c1", name: "Copa", branding: { colors: { primary: "#123456" } } } }));
    expect(branded.props.data.themeStyle, "the competition's own colour").not.toBeNull();
    expect(JSON.stringify(branded.props.data.themeStyle).toLowerCase()).toContain("123456");
    const plain = await divisionPage(orgData("en"));
    expect(plain.props.data.themeStyle === null || !JSON.stringify(plain.props.data.themeStyle).toLowerCase().includes("123456")).toBe(true);
  });
});

// --- the Pts ratio column, through the REAL page -> read -> scene ---------------------------------------------------------
// The seam witness for the table's "Pts ratio" column: the builders are tested apart and the scene from hand-built slides; what
// neither shows is the division's own module version and cascade, and its snapshot rows' `metrics`, meeting through the page a
// screen actually loads. The sport that MUST get the column is the first shipped module whose default cascade ranks on
// `point_ratio`, the one that must NOT is the first whose default lacks it: the very same rows, ledger included.
const RATIO_SPORT = builtinModules.find((m) => defaultOrderOf(m).includes("point_ratio"));
const NO_RATIO_SPORT = builtinModules.find((m) => !defaultOrderOf(m).includes("point_ratio"));
if (!RATIO_SPORT || !NO_RATIO_SPORT) throw new Error("the shipped modules no longer split on point_ratio (the pair below proves nothing)");
const LEDGER_WON = 63;
const LEDGER_LOST = 42;

const sportData = (default_locale: string, sport: AnySportModule, tiebreakers: string[] | null = null) =>
  orgData(default_locale, {
    division: { ...DIVISION.division, sport_key: sport.key, module_version: sport.version, tiebreakers },
    stages: DIVISION.stages.map((s) => (s.kind === "group" ? { ...s, table_rules: unpinnedRulesDoc({ module: sport, kind: s.kind, divisionConfig: {}, divisionTiebreakers: tiebreakers }) } : s)),
    standings: [
      {
        stage_id: "sg",
        pool_id: "pA",
        rows: [
          { entrantId: "e1", played: 3, won: 3, drawn: 0, lost: 0, points: 9, rank: 1, metrics: { points_won: LEDGER_WON, points_lost: LEDGER_LOST } },
          { entrantId: "e2", played: 3, won: 0, drawn: 0, lost: 3, points: 0, rank: 2, metrics: { points_won: LEDGER_LOST, points_lost: LEDGER_WON } },
        ],
      },
    ],
  });
const tables = async (data: ReturnType<typeof orgData>) => drawn(await divisionPage(data)).turns.filter((h) => h.includes('data-testid="tvc-table"'));

describe("the Pts ratio column, through the real page and read", () => {
  it("the sports this test names really do split on point_ratio (else the pair below proves nothing)", () => {
    expect(defaultOrderOf(RATIO_SPORT)).toContain("point_ratio");
    expect(defaultOrderOf(NO_RATIO_SPORT)).not.toContain("point_ratio");
  });

  it.each([...LOCALES])("%s org: the table carries the ratio header in the org's language and both rows' ratios", async (locale) => {
    const label = t(await getDictionary(locale, "ui"), "slideshow.col.pointRatio");
    expect(label.startsWith("slideshow."), `${locale} resolves the key`).toBe(false);
    const found = await tables(sportData(locale, RATIO_SPORT));
    expect(found.length, "anti-vacuity: the screen airs the table").toBeGreaterThan(0);
    expect(found.some((h) => shows(h, label)), `header "${label}"`).toBe(true);
    // Each row's ratio is over ITS OWN pair: the second row's ledger is the first's reversed.
    expect(found.some((h) => shows(h, ratioText(LEDGER_WON, LEDGER_LOST, 2))), "row 1").toBe(true);
    expect(found.some((h) => shows(h, ratioText(LEDGER_LOST, LEDGER_WON, 2))), "row 2").toBe(true);
  });

  it("the SAME rows for a sport that does not rank on point_ratio: no header, no ratio cell (the negative pair)", async () => {
    const en = await getDictionary("en", "ui");
    const found = await tables(sportData("en", NO_RATIO_SPORT));
    expect(found.length, "anti-vacuity: the table is aired").toBeGreaterThan(0);
    expect(found.some((h) => shows(h, t(en, "slideshow.col.pointRatio")))).toBe(false);
    expect(found.some((h) => shows(h, ratioText(LEDGER_WON, LEDGER_LOST, 2)))).toBe(false);
    // ...while the screen drew its table, so the absence is the cascade's, not an empty screen.
    expect(found.some((h) => shows(h, t(en, "slideshow.col.points")))).toBe(true);
  });

  it("the division's own cascade override is honoured: drop the step from the ratio sport and the column goes", async () => {
    const en = await getDictionary("en", "ui");
    const dropped = defaultOrderOf(RATIO_SPORT).filter((k) => k !== "point_ratio");
    expect(dropped, "premise: there was a point_ratio step to drop").toHaveLength(defaultOrderOf(RATIO_SPORT).length - 1);
    const found = await tables(sportData("en", RATIO_SPORT, dropped));
    expect(found.length).toBeGreaterThan(0);
    expect(found.some((h) => shows(h, t(en, "slideshow.col.pointRatio")))).toBe(false);
    expect(found.some((h) => shows(h, t(en, "slideshow.col.points")))).toBe(true);
  });

  it("the competition page's own read reaches the builder too (es org)", async () => {
    const es = await getDictionary("es", "ui");
    const page = await competitionPage(sportData("es", RATIO_SPORT));
    const found = drawn(page).turns.filter((h) => h.includes('data-testid="tvc-table"'));
    expect(found.some((h) => shows(h, t(es, "slideshow.col.pointRatio")))).toBe(true);
    expect(found.some((h) => shows(h, ratioText(LEDGER_WON, LEDGER_LOST, 2)))).toBe(true);
  });
});

// --- N1d d4: a fixtures row names its ROUND, never the organiser's code ---------------------------------------------------
// Expected names are the `bracket.round.*` keys the public round namer resolves, read from the dictionaries, never from the
// namer, so a builder that stopped naming cannot move its own expectation.
const DOUBLE_ELIM = {
  division: { id: "d2", name: "Open", status: "active", sport_key: "badminton" },
  stages: [{ id: "de", kind: "double_elim", name: "Double elimination" }],
  pools: [],
  fixtures: [
    { id: "w1", stage_id: "de", lane: "WB", round_no: 1, seq_in_round: 1, home_entrant_id: "e1", away_entrant_id: "e2", status: "decided", summary: { headline: "2-1" } },
    { id: "w2", stage_id: "de", lane: "WB", round_no: 1, seq_in_round: 2, home_entrant_id: "e3", away_entrant_id: "e4", status: "decided", summary: { headline: "3-0" } },
    { id: "wf", stage_id: "de", lane: "WB", round_no: 2, seq_in_round: 1, home_entrant_id: "e1", away_entrant_id: "e3", status: "scheduled", summary: null },
    { id: "l1", stage_id: "de", lane: "LB", round_no: 3, seq_in_round: 1, home_entrant_id: "e2", away_entrant_id: "e4", status: "scheduled", summary: null },
    { id: "lf", stage_id: "de", lane: "LB", round_no: 4, seq_in_round: 1, home_entrant_id: null, away_entrant_id: null, status: "scheduled", summary: null },
    { id: "gf", stage_id: "de", lane: "GF", round_no: 5, seq_in_round: 1, home_entrant_id: null, away_entrant_id: null, status: "scheduled", summary: null },
  ],
  standings: [],
  entrants: DIVISION.entrants,
  competition: DIVISION.competition,
  tz: "UTC",
};
/** The rounds the board above plays that are NOT a fixed word: the losers' lane's rounds, as `bracket.round.losersRound`. */
const ROUND_WORDS: [string, Record<string, number>?][] = [
  ["bracket.round.semi"],
  ["bracket.round.winnersFinal"],
  ["bracket.round.losersRound", { n: 1 }],
  ["bracket.round.losersFinal"],
  ["bracket.grandFinal"],
];

describe("a fixtures row names its round, not the organiser's code", () => {
  it.each(["en", "es"] as const)("%s org: every round of a double elimination is named in the org's language, and no row prints R{n}", async (locale) => {
    const ui = await getDictionary(locale, "ui");
    const page = await divisionPage(orgData(locale, DOUBLE_ELIM));
    const { turns } = drawn(page);
    const lists = turns.filter((h) => !h.includes('data-testid="tvc-table"') && !h.includes('data-testid="slide-bracket"'));
    expect(lists.length, "anti-vacuity: an up-next and a results turn are aired").toBeGreaterThan(0);
    const rows = lists.join("");
    // The code an organiser's board used to print: `R` and the number.
    const code = t(ui, "slideshow.round", { round: 3 });
    expect(rows.includes(`>${code}<`), `no "${code}" code on any row`).toBe(false);
    expect(turns.some((h) => h.includes(`>${code}<`)), `no "${code}" code on any turn`).toBe(false);
    for (const [key, vars] of ROUND_WORDS) expect(t(ui, key, vars).startsWith("bracket."), key).toBe(false);
    // EVERY round the board plays is named, in the org's language, somewhere on the screen's turns (the rows and the bracket's headings).
    const names = ROUND_WORDS.map(([key, vars]) => t(ui, key, vars));
    expect(names.filter((name) => !turns.some((h) => shows(h, name))), `round names not drawn on any turn`).toEqual([]);
    expect(names.length, "anti-vacuity: the rounds checked").toBe(ROUND_WORDS.length);
  });

  it("es org: no English round name is left on any turn (the en org, above, DOES show them)", async () => {
    const [en, es] = await Promise.all([getDictionary("en", "ui"), getDictionary("es", "ui")]);
    const { turns } = drawn(await divisionPage(orgData("es", DOUBLE_ELIM)));
    const esNames = ROUND_WORDS.map(([key, vars]) => t(es, key, vars));
    const englishNames = ROUND_WORDS.map(([key, vars]) => t(en, key, vars)).filter((name) => !esNames.includes(name));
    expect(englishNames.length, "some en round name must differ from es to witness a leak").toBeGreaterThan(0);
    expect(englishNames.filter((name) => turns.some((h) => shows(h, name)))).toEqual([]);
  });
});

// --- a match in play on court: the live turn draws the sport's own board in the org's language ------------------------------------
// The public screen's live scene is the same court board the signed-in screen draws, handed the org's words (`tvLabelsFrom` over its
// `public` dictionary) and no running time. The read that finds the match needs a database and is the one seam mocked here; what is
// pinned is what the page does with what it returns: the live turn is aired, and its words are the org's. Expected words come from the
// dictionaries by the key each label is read from (`TV_LABEL_DICT_KEYS`), the leak probes are the English values es spells differently.
const BADMINTON = { sides: [{ name: "R. Kumar / S. Lee", colour: null }, { name: "T. Brandt / J. Oyelaran", colour: null }] };
const liveMatch = () => ({
  match: matchOf({ elapsed: null, sides: BADMINTON.sides as ReturnType<typeof matchOf>["sides"] }),
  sportKey: "badminton",
  courtName: "Pista 1",
  divisionName: "Open",
});
const labelValues = async (locale: "en" | "es") => {
  const dict = await getDictionary(locale, "public");
  const words = (["live", "historyInPlay", "levelMid"] as const).map((label) => t(dict, TV_LABEL_DICT_KEYS[label]));
  for (const word of words) expect(word.startsWith("tv.") || word.startsWith("overlay."), `${word} resolves`).toBe(false);
  return words;
};

describe("a match in play on court: the live turn speaks the organisation's language", () => {
  afterEach(() => {
    onCourtNow.matches = [];
  });

  it("es org: the live board's chip and level words are the es dictionary's, and none of the English ones is left", async () => {
    onCourtNow.matches = [liveMatch()];
    const [en, es] = [await labelValues("en"), await labelValues("es")];
    const englishOnly = en.filter((word) => !es.includes(word));
    expect(englishOnly.length, "anti-vacuity: es spells most of the words differently").toBeGreaterThan(1);

    const page = await divisionPage(orgData("es"));
    const live = playlistOf(page.props.data).live;
    expect(live.length, "the screen airs the match in play as a live turn").toBe(1);
    const html = renderToStaticMarkup(createElement(TurnScene, { turn: live[0]!, data: page.props.data, words: page.props.words, tvLabels: page.props.tvLabels, health: "live", reducedMotion: true, liveClock: NOW, matchTime: false }));
    expect(html, "the board of the sport").toContain('data-sport="badminton"');
    expect(html, "the match is on it").toContain("R. Kumar");
    expect(es.filter((word) => shows(html, word)).length, `es words drawn: ${es.join(", ")}`).toBeGreaterThan(1);
    expect(englishOnly.filter((word) => shows(html, word))).toEqual([]);
    expect(html, "a public screen shows no running time").not.toContain('data-testid="tv-clock"');
  });

  it("en org (the positive pair): the same match draws the English words the es page does not", async () => {
    onCourtNow.matches = [liveMatch()];
    const [en, es] = [await labelValues("en"), await labelValues("es")];
    const englishOnly = en.filter((word) => !es.includes(word));
    const page = await divisionPage(orgData("en"));
    const live = playlistOf(page.props.data).live;
    expect(live.length).toBe(1);
    const html = renderToStaticMarkup(createElement(TurnScene, { turn: live[0]!, data: page.props.data, words: page.props.words, tvLabels: page.props.tvLabels, health: "live", reducedMotion: true, liveClock: NOW, matchTime: false }));
    expect(englishOnly.filter((word) => shows(html, word)).length, `English words the probes can see: ${englishOnly.join(", ")}`).toBeGreaterThan(0);
  });
});

// --- C1 (owner ruling 2026-09-15): the phone card, on both Present pages -----------------------------------------------------
const PHONE_CARD_KEYS = {
  title: "slideshow.phoneCard.title",
  openLive: "slideshow.phoneCard.openLive",
  showBoard: "slideshow.phoneCard.showBoard",
} as const;
const PHONE_CARD_FIELDS = Object.keys(PHONE_CARD_KEYS) as (keyof typeof PHONE_CARD_KEYS)[];
async function phoneCardCopy(locale: (typeof LOCALES)[number]) {
  const dict = await getDictionary(locale, "ui");
  return Object.fromEntries(PHONE_CARD_FIELDS.map((f) => [f, t(dict, PHONE_CARD_KEYS[f])])) as Record<keyof typeof PHONE_CARD_KEYS, string>;
}
/** The rendered card's Open the live page: its opening tag, or a stand-in that no assertion accepts. */
const openLiveTag = (html: string) => /<a\b[^>]*\bdata-testid="kiosk-phone-card-open-live"[^>]*>/.exec(html)?.[0] ?? "(no Open the live page rendered)";

describe("the phone card (C1)", () => {
  it("the premise: every field of the card's copy is in each locale's dictionary, and es/fr/nl spell it differently from en", async () => {
    const en = await phoneCardCopy("en");
    for (const f of PHONE_CARD_FIELDS) expect(en[f], `en ${PHONE_CARD_KEYS[f]} is in the dictionary`).not.toBe(PHONE_CARD_KEYS[f]);
    for (const locale of LOCALES.filter((l) => l !== "en")) {
      const copy = await phoneCardCopy(locale);
      for (const f of PHONE_CARD_FIELDS) {
        expect(copy[f], `${locale} ${PHONE_CARD_KEYS[f]} is in the dictionary`).not.toBe(PHONE_CARD_KEYS[f]);
        expect(copy[f], `${locale} ${PHONE_CARD_KEYS[f]} differs from en`).not.toBe(en[f]);
      }
    }
  });

  it("en is the owner's words, verbatim", async () => {
    expect(await phoneCardCopy("en")).toEqual({ title: "This board is made for a TV", openLive: "Open the live page", showBoard: "Show the board anyway" });
  });

  it("division, es org: the card speaks es, and the rendered card links to the hub filtered to this division", async () => {
    const page = await divisionPage(orgData("es"));
    expect(page.props.words.phoneCard).toEqual(await phoneCardCopy("es"));
    const html = renderToStaticMarkup(page);
    expect(openLiveTag(html)).toContain('href="/live/o/c?division=d"');
    expect(html, "the retired banner is not drawn").not.toContain("kiosk-tv-hint");
    expect(page.props, "and not handed over").not.toHaveProperty("notice");
  });

  it("competition, es org: the card goes to the competition's hub, with no division filter", async () => {
    const page = await competitionPage(orgData("es"));
    expect(page.props.words.phoneCard).toEqual(await phoneCardCopy("es"));
    expect(openLiveTag(renderToStaticMarkup(page))).toContain('href="/live/o/c"');
    expect(openLiveTag(renderToStaticMarkup(page))).not.toContain("division=");
  });
});
