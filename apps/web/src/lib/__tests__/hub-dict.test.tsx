// The guarantee behind `hubDict()` — and it is this file, not the prefix list.
//
// A hand-written key list cannot fail when a new key is used: that is the shape
// that let `landing.status.matchDay` ship missing from four locales, and it is
// why `HUB_DICT_PREFIXES` is deliberately not the safety mechanism. The
// mechanism is differential: every tab is rendered TWICE, once with the full
// dictionary and once with the slice, and the markup must be byte-identical.
// Drop a prefix something needs and this fails with the missing copy visible,
// rather than a raw key string quietly rendering on the public page.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { HUB_DICT_KEYS, HUB_DICT_PREFIXES, SERVER_ONLY_KEYS, hubDict } from "@/lib/hub-dict";
import { NOT_FINISHED_KEY } from "@/lib/live-staleness";
import { STATUS_LINE_KEYS } from "@/server/public-site/competition-hub";
import { InfoTab } from "@/components/public-site/matches-hub/info-tab";
import { KnockoutTab } from "@/components/public-site/matches-hub/knockout-tab";
import { MatchesTab } from "@/components/public-site/matches-hub/matches-tab";
import { OverviewTab } from "@/components/public-site/matches-hub/overview-tab";
import { StatsTab } from "@/components/public-site/matches-hub/stats-tab";
import { TableTab } from "@/components/public-site/matches-hub/table-tab";
import { TeamsTab } from "@/components/public-site/matches-hub/teams-tab";
import {
  board,
  calendarFor,
  division,
  hubDoc,
  info,
  knockoutView,
  koRound,
  koSide,
  leader,
  m,
  member,
  suspension,
  tableRow,
  tableView,
  team,
} from "@/components/public-site/__tests__/hub-fixtures";
import { windowHubDoc } from "@/lib/hub-round-paging";

const full = en as Dict;
const slice = hubDict(full);
const NOW = Date.parse("2026-09-05T12:00:00.000Z");

/** A document that reaches as much copy as one document can: two divisions,
 *  every bucket, tables, leaders, teams and a full info block. */
const doc = hubDoc({
  // A division with prose, a ban and a calendar, and a squad with a suspended
  // and a positioned line — so the Info tab's Divisions section and the Teams
  // tab's squad reach their copy too (division-page parity, 2026-09-16).
  divisions: [
    division("premier", {
      description: "<p>Prose</p>",
      suspensions: [suspension("Arjun Mehta", 2, { entrantName: "Riverside FC" }), suspension("Dev P.", 1)],
      // A stage on its own rules (per-stage rules, T7): the Info tab resolves
      // its `format.` line client-side, so the slice must carry it.
      stageFormatLines: [
        { stageName: "Swiss", line: [{ key: "format.rules.oneGamePointsCap", params: { points: 15, cap: 21 } }] },
        // A multi-clause (tennis) line, so the slice is proved for the
        // `format.rules.tennis.` keys too (review round 2).
        {
          stageName: "Finals",
          line: [
            { key: "format.rules.tennis.bestOfSets", params: { n: 3 } },
            { key: "format.rules.tennis.setsTo", params: { games: 4 } },
            { key: "format.rules.tennis.noAd" },
          ],
        },
      ],
    }),
    division("sunday-league"),
  ],
  info: info({ calendars: [calendarFor("premier")] }),
  matches: [
    // A chess match says where it is played beside its division's name; the card looks the words up by a key it computes from the mode,
    // so the literal sweep at the end of this file cannot see it and this document is what proves the prefix.
    m("live-1", "live", "2026-09-05T11:00:00.000Z", "premier", { playMode: "online" }),
    m("up-1", "upcoming", "2026-09-06T13:00:00.000Z", "sunday-league", { playMode: "over_the_board" }),
    m("done-1", "completed", "2026-09-04T10:00:00.000Z", "premier"),
    m("tbd-1", "upcoming", null, "premier"),
  ],
  tables: [
    tableView("t1", "premier", { rows: [tableRow("e1", 1), tableRow("e2", 2)] }),
    tableView("t2", "sunday-league", { rows: [tableRow("e3", 1)] }),
  ],
  leaders: [board("premier", "runs", [leader("p1", "Arjun Mehta", "/o/c/players/p1")])],
  teams: [
    team("e1", "Riverside FC", null, "#1d6b4f", {
      members: [member("Arjun Mehta", 7, { suspendedRemaining: 2 }), member("Dev P.", null, { position: "WK" })],
    }),
    team("e2", "Summit FC", null, null),
  ],
});

/**
 * The EMPTY arms, rendered alongside the rich document.
 *
 * The rich document alone left `leaders.`, `teams.` and `division.` looking
 * unused — not because the hub does not read them, but because a document with
 * a leaderboard, seeded teams and populated divisions never reaches
 * `leaders.empty`, `teams.seed` or `division.entrantsEmpty`. A slice proved
 * against one shape of document is a slice proved for that shape only, which is
 * the same "one sample is not a parity sweep" rule the engine tests follow.
 */
const bare = hubDoc({
  divisions: [division("premier")],
  matches: [],
  tables: [],
  leaders: [],
  teams: [],
});

/** A seeded team, so `teams.seed` is reached at all. */
const seeded = hubDoc({
  divisions: [division("premier")],
  teams: [team("e9", "Lakeside FC", null, null, { seed: 1, divisionSlug: "premier" })],
});

/** Two brackets that between them reach the Knockout tab's copy: one mid-event
 *  (a live round badge, the rounds rail, the "next" sentences, the view
 *  switch) and one won (the champion banner). `useSearchParam` answers null in
 *  a server render, so the Draw's region label is the one `knockout.` string
 *  this document cannot reach — the prefix covers it by construction. */
const koMatch = (
  id: string,
  bucket: "live" | "upcoming" | "completed",
  roundLabel: string,
  [a, b]: [string, string],
  winnerIndex: 0 | 1 | null,
  divisionSlug: string,
) =>
  m(id, bucket, "2026-09-05T10:00:00.000Z", divisionSlug, {
    roundLabel,
    winnerIndex,
    header: { sides: [koSide(a), koSide(b)] },
  });
const knockouts = hubDoc({
  matches: [
    koMatch("k-s1", "completed", "Semi-finals", ["Ana", "Ben"], 0, "premier"),
    koMatch("k-s2", "live", "Semi-finals", ["Cara", "Dev"], null, "premier"),
    koMatch("k-f", "upcoming", "Final", ["Ana", "Dev"], null, "premier"),
    koMatch("p-f", "completed", "Final", ["Eli", "Fay"], 1, "sunday-league"),
  ],
  knockouts: [
    knockoutView("cup", "premier", [
      koRound("main-1", "Semi-finals", ["k-s1", "k-s2"]),
      koRound("main-2", "Final", ["k-f"]),
    ]),
    knockoutView("plate", "sunday-league", [koRound("main-1", "Final", ["p-f"])], {
      championFixtureId: "p-f",
      drawable: false,
    }),
  ],
});

/** The deciding final that ends in JOINT winners, and one that ends VACANT (W4 X-CH-1), plus a standings table with two
 *  champions: the three places the hub prints `title.*` copy. None of the documents above reached them, so the slice
 *  shipped without `title.` and a joint final printed the raw keys "title.joint" / "title.jointNames" on the public
 *  knockout view with this whole suite green. */
const titled = hubDoc({
  matches: [
    koMatch("j-f", "completed", "Final", ["W4 Team B", "W4 Team C"], null, "premier"),
    koMatch("v-f", "completed", "Final", ["Gil", "Hal"], null, "sunday-league"),
  ],
  knockouts: [
    knockoutView("joint", "premier", [koRound("main-1", "Final", ["j-f"])], {
      championFixtureId: "j-f",
      title: { kind: "joint", winners: ["w4-team-b", "w4-team-c"] },
      drawable: false,
    }),
    knockoutView("vacant", "sunday-league", [koRound("main-1", "Final", ["v-f"])], {
      championFixtureId: "v-f",
      title: { kind: "vacant" },
      drawable: false,
    }),
  ],
});
/**
 * The Overview's Champions panel (owner ruling 2026-12-02): every row shape it prints - a champion with the beaten finalist,
 * a walkover final, joint winners, a vacant title, a table champion - beside an undecided division, and a Knockout tab so
 * the "All brackets" link is reached. Its words span `landing.` (heading, count, link), `title.` (joint, vacant) and
 * `knockout.` (the champion line); a prefix dropped from the slice would print a raw key here and not in the full render.
 */
const championsDoc = hubDoc({
  divisions: [
    division("premier", { title: { kind: "champion", name: "Asha Rao", beat: { name: "Hiro Tanaka", round: "Grand final", walkover: false } } }),
    division("sunday-league", { title: { kind: "joint", names: ["Chloe Martin", "Elena Rossi"] } }),
    division("masters", { title: { kind: "vacant" } }),
    division("juniors", { title: { kind: "champion", name: "Ben Okafor", beat: { name: "Dev Patel", round: "Final", walkover: true } } }),
    division("veterans"),
  ],
  matches: [m("c1", "completed", "2026-09-01T10:00:00.000Z", "premier")],
  knockouts: [knockoutView("cup", "premier", [koRound("main-1", "Final", ["c1"])])],
});
/** An abandoned fixture WITH a result line: `MatchCard` swaps the tag for `forfeit.tag.abandoned` client-side. */
const abandoned = hubDoc({
  matches: [
    m("ab-1", "completed", "2026-09-05T10:00:00.000Z", "premier", {
      roundLabel: "Final",
      resultLine: "Ana won by 12 runs (DLS)",
      winnerIndex: 0,
      forfeit: { kind: "abandoned_dls", tag: "Aband. · DLS", sentence: "Abandoned (rain) - Ana won by 12 runs (DLS)" },
      header: { sides: [koSide("Ana"), koSide("Ben")] },
    }),
  ],
  knockouts: [knockoutView("ab", "premier", [koRound("main-1", "Final", ["ab-1"])], { drawable: false })],
});
const jointTable = hubDoc({
  divisions: [division("premier")],
  tables: [
    tableView("tj", "premier", {
      rows: [tableRow("e1", 1, { champion: true }), tableRow("e2", 1, { champion: true })],
    }),
  ],
});

/**
 * Every status sentence a hub card can print, one fixture each (Knockout fix
 * round, P2).
 *
 * `hubHeader` (`competition-hub.ts`) sets `statusLine` only for a called-off
 * fixture — `matchCentre.status.<status>` for a member of `STATUS_LINE_KEYS`,
 * `matchCentre.status.other` for anything else — and `MatchCard` prints it.
 * No document above carried one, so the slice shipped without those keys and
 * a forfeited final printed `matchCentre.status.forfeited` on the public page
 * with this whole suite green. DERIVED from the builder's own set, so a new
 * called-off status the builder learns to emit is a new fixture here.
 *
 * Postponed is not terminal (it sits in Upcoming); the rest are completed. One
 * round holding all six, on a view that cannot be drawn, is the one round the
 * rail can open on — so every card renders.
 */
// #240: the stale line is not a wire status, so it is not in `STATUS_LINE_KEYS`; its word comes from the key `hubHeader` uses.
const CALLED_OFF = [...STATUS_LINE_KEYS, "other", NOT_FINISHED_KEY.slice("matchCentre.status.".length)];
const calledOff = hubDoc({
  matches: CALLED_OFF.map((status) =>
    m(`off-${status}`, status === "postponed" ? "upcoming" : "completed", "2026-09-05T10:00:00.000Z", "premier", {
      roundLabel: "Final",
      winnerIndex: status === "forfeited" || status === "walkover" ? 0 : null,
      header: {
        sides: [koSide(`Home ${status}`), koSide(`Away ${status}`)],
        status: "other",
        statusLine: { key: `matchCentre.status.${status}` },
      },
    }),
  ),
  knockouts: [
    knockoutView("off", "premier", [koRound("main-1", "Final", CALLED_OFF.map((status) => `off-${status}`))], {
      drawable: false,
    }),
  ],
});

/**
 * An "if needed" grand-final reset (W6 app PR B Task 11, I1): `hubHeader` marks it `header.ifNeeded` (`isIfNeededReset`) and the hub reads "If needed" - on the Matches card
 * (`match-card.tsx`) and on the Knockout rail chip (`knockout-tab.tsx`) - from `matchCentre.status.ifNeeded`, a key that sits under neither prefix. Round 1 rendered both with
 * the FULL dictionary, so a slice that dropped the key printed the raw key on the live page with every test green; this document is in the differential below.
 */
const IF_NEEDED_KEY = "matchCentre.status.ifNeeded";
const ifNeeded = hubDoc({
  matches: [
    m("gf1", "completed", "2026-09-05T10:00:00.000Z", "premier", { roundLabel: "Grand final", winnerIndex: 0 }),
    // With a time: an untimed card with unknown sides is not listed under Upcoming (#142).
    m("reset", "upcoming", "2026-09-06T10:00:00.000Z", "premier", {
      roundLabel: "Grand final (reset)",
      header: { sides: [koSide("Winner of Grand final", null), koSide("Loser of Grand final", null)], ifNeeded: true },
    }),
  ],
  knockouts: [
    knockoutView("off", "premier", [koRound("gf-1", "Grand final", ["gf1"], "GF"), koRound("gf-2", "Grand final (reset)", ["reset"], "GF")], {
      kind: "double_elim",
      drawable: false,
    }),
  ],
});

const TABS: [string, (d: Dict) => string][] = [
  [
    "Overview",
    (d) =>
      renderToStaticMarkup(<OverviewTab doc={doc} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<OverviewTab doc={bare} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<OverviewTab doc={championsDoc} dict={d} locale="en" now={NOW} />),
  ],
  [
    "Matches",
    (d) =>
      renderToStaticMarkup(<MatchesTab doc={doc} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<MatchesTab doc={bare} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<MatchesTab doc={calledOff} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<MatchesTab doc={ifNeeded} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<MatchesTab doc={abandoned} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<MatchesTab doc={pagedDoc()} dict={d} locale="en" now={NOW} initialFilter="upcoming" />),
  ],
  [
    "Table",
    (d) =>
      renderToStaticMarkup(<TableTab doc={doc} dict={d} />) +
      renderToStaticMarkup(<TableTab doc={bare} dict={d} />) +
      renderToStaticMarkup(<TableTab doc={jointTable} dict={d} />),
  ],
  [
    "Knockout",
    (d) =>
      renderToStaticMarkup(<KnockoutTab doc={knockouts} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<KnockoutTab doc={bare} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<KnockoutTab doc={calledOff} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<KnockoutTab doc={ifNeeded} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<KnockoutTab doc={titled} dict={d} locale="en" now={NOW} />) +
      renderToStaticMarkup(<KnockoutTab doc={abandoned} dict={d} locale="en" now={NOW} />),
  ],
  [
    "Stats",
    (d) =>
      renderToStaticMarkup(<StatsTab doc={doc} dict={d} />) +
      renderToStaticMarkup(<StatsTab doc={bare} dict={d} />),
  ],
  [
    "Teams",
    (d) =>
      renderToStaticMarkup(<TeamsTab doc={doc} dict={d} locale="en" />) +
      renderToStaticMarkup(<TeamsTab doc={bare} dict={d} locale="en" />) +
      renderToStaticMarkup(<TeamsTab doc={seeded} dict={d} locale="en" />),
  ],
  [
    "Info",
    (d) =>
      renderToStaticMarkup(<InfoTab doc={doc} dict={d} locale="en" />) +
      renderToStaticMarkup(<InfoTab doc={bare} dict={d} locale="en" />),
  ],
];

/** W5 follow-ups C: a division over the paging line, served by round (`windowHubDoc`) - its round headers read `paging.*`. */
function pagedDoc() {
  const matches = Array.from({ length: 210 }, (_, i) =>
    m(`P${i}`, i < 105 ? "completed" : "upcoming", new Date(NOW + (Math.floor(i / 15) - 7) * 86_400_000).toISOString(), "premier", { roundNo: Math.floor(i / 15) + 1 }),
  );
  const served = windowHubDoc(hubDoc({ matches }));
  if (served.roundPages === undefined) throw new Error("premise: the paged fixture must page");
  return served;
}

describe("hubDict", () => {
  it.each(TABS)("%s renders identically from the slice and from the full dictionary", (_n, render) => {
    expect(render(slice)).toBe(render(full));
  });

  it("is a real narrowing — it drops most of the dictionary, and specifically the key that found this", () => {
    const fullKeys = Object.keys(full).length;
    const sliceKeys = Object.keys(slice).length;
    // A slice that kept everything would pass every assertion above while
    // fixing nothing, so the saving is asserted rather than assumed.
    expect(sliceKeys).toBeLessThan(fullKeys / 2);

    // `scripts/smoke.ts:13611` asserts a free org's page does not contain
    // "Presented by". True of the markup — an un-tiered strip has no title row
    // — and false of the BODY, because the string arrived as serialised
    // dictionary data. `SponsorsBoard` is a SERVER component handed in as a
    // slot, so none of its three keys has any business crossing the boundary.
    for (const key of SERVER_ONLY_KEYS) {
      expect(Object.hasOwn(slice, key), key).toBe(false);
      expect(Object.hasOwn(full, key), key).toBe(true);
    }
  });

  it("keeps every key it keeps VERBATIM — a narrowing, never a rewrite", () => {
    for (const key of Object.keys(slice)) {
      expect(slice[key], key).toBe((full as Record<string, unknown>)[key]);
    }
  });

  it("every prefix earns its place — dropping any one of them changes a render", () => {
    // The list is not the guarantee, but a prefix nobody needs is dead weight
    // that will be copied forward by the next reader. Each is proved load-
    // bearing, which is the same standard the mutation sweeps hold code to.
    const unused: string[] = [];
    for (const prefix of HUB_DICT_PREFIXES) {
      const without: Record<string, unknown> = {};
      for (const k of Object.keys(slice)) if (!k.startsWith(prefix)) without[k] = slice[k];
      const changed = TABS.some(([, render]) => render(without) !== render(full));
      if (!changed) unused.push(prefix);
    }
    expect(unused, "prefixes no tab reads").toEqual([]);
  });

  it("the called-off document really prints every status sentence, and none of them raw (anti-vacuity for the renders above)", () => {
    // Without this, a fixture that stopped reaching a card (a round the rail
    // does not open, a result line outranking the status) would make the
    // identical-markup test pass on a render that never asked for the key.
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
    const h = renderToStaticMarkup(<KnockoutTab doc={calledOff} dict={slice} locale="en" now={NOW} />);
    for (const status of CALLED_OFF) {
      const sentence = (full as Record<string, string>)[`matchCentre.status.${status}`];
      expect(sentence, status).toBeTruthy();
      expect(h, status).toContain(`data-testid="mh-match-status" class="shrink-0 font-medium text-ink">${esc(sentence!)}<`);
    }
    expect(h).not.toContain("matchCentre.");
  });

  it("a joint final and a joint table print the words, never the raw title.* keys (anti-vacuity for the renders above)", () => {
    const k = renderToStaticMarkup(<KnockoutTab doc={titled} dict={slice} locale="en" now={NOW} />);
    const t = renderToStaticMarkup(<TableTab doc={jointTable} dict={slice} />);
    expect(k).toContain(`>${(full as Record<string, string>)["title.joint"]}<`);
    expect(k).toContain(">W4 Team B and W4 Team C<");
    expect(k).toContain(`>${(full as Record<string, string>)["title.vacant"]}<`);
    expect(t).toContain(`>${(full as Record<string, string>)["title.joint"]}<`);
    for (const h of [k, t]) expect(h).not.toMatch(/title\.(joint|vacant)/);
    // An abandoned fixture with a result line swaps its tag for `forfeit.tag.abandoned`, client-side.
    const a = renderToStaticMarkup(<MatchesTab doc={abandoned} dict={slice} locale="en" now={NOW} />);
    expect(a).toContain(`>${(full as Record<string, string>)["forfeit.tag.abandoned"]}<`);
    expect(a).not.toContain("forfeit.tag.");
  });

  it("the Champions panel prints the words through the slice, never the raw landing.* / title.* / knockout.* keys (anti-vacuity for the Overview render above)", () => {
    const h = renderToStaticMarkup(<OverviewTab doc={championsDoc} dict={slice} locale="en" now={NOW} />);
    const d = full as Record<string, string>;
    const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
    for (const key of ["landing.champions", "landing.championsAll", "title.joint", "title.vacant", "title.vacantReason"]) {
      expect(d[key], key).toBeTruthy();
      expect(h, key).toContain(`>${esc(d[key]!)}<`);
    }
    expect(h).toContain(">Beat Hiro Tanaka in the Grand final<");
    expect(h).toContain(">Won the Final by walkover against Dev Patel<");
    expect(h).toContain(">4 of 5 decided<");
    expect(h).not.toMatch(/landing\.champions|title\.(joint|vacant)|knockout\.championLine/);
  });

  it("a chess match prints where it is played through the slice, never the raw playMode.* key (anti-vacuity for the renders above)", () => {
    const h = renderToStaticMarkup(<MatchesTab doc={doc} dict={slice} locale="en" now={NOW} initialFilter="live" />);
    const next = renderToStaticMarkup(<MatchesTab doc={doc} dict={slice} locale="en" now={NOW} initialFilter="upcoming" />);
    expect(h).toContain(`>${(full as Record<string, string>)["playMode.online"]}</span>`);
    expect(next).toContain(`>${(full as Record<string, string>)["playMode.overTheBoard"]}</span>`);
    for (const x of [h, next]) expect(x).not.toContain("playMode.");
  });

  it("carries EXACTLY the status keys the builder can emit — not the whole `matchCentre.` family", () => {
    // The slice exists to keep the page small; `matchCentre.` is the match
    // centre's whole vocabulary. What crosses is derived from the same set
    // `hubHeader` keys its status line off, plus its catch-all and the stale line.
    // Plus the one word the marker `header.ifNeeded` (not a status) is read as.
    const emitted = [...CALLED_OFF.map((status) => `matchCentre.status.${status}`), IF_NEEDED_KEY].sort();
    expect(HUB_DICT_KEYS.filter((k) => k.startsWith("matchCentre.")).sort()).toEqual(emitted);
    expect(HUB_DICT_KEYS.filter((k) => !k.startsWith("matchCentre.")), "the one non-status exact key").toEqual([
      "forfeit.tag.abandoned",
    ]);
    expect(Object.keys(slice).filter((k) => k.startsWith("matchCentre.")).sort()).toEqual(emitted);
  });

  it("every exact key earns its place — dropping any one of them changes a render", () => {
    const unused: string[] = [];
    for (const key of HUB_DICT_KEYS) {
      const without: Record<string, unknown> = { ...slice };
      delete without[key];
      if (!TABS.some(([, render]) => render(without) !== render(full))) unused.push(key);
    }
    expect(unused, "exact keys no tab reads").toEqual([]);
  });
});

describe("hubDict - the hub's 'If needed' (W6 T11 fix round 3: the key was missing from the slice)", () => {
  it("through the REAL slice, the Matches card and the Knockout rail chip print the word - never the raw key - and the card's crest is the waiting crest a TBD knockout card draws", () => {
    expect(IF_NEEDED_KEY in slice, "the slice carries the key").toBe(true);
    const word = (full as Record<string, string>)[IF_NEEDED_KEY]!;
    expect(word, "premise: the dictionary's word").toBe("If needed");
    const matches = renderToStaticMarkup(<MatchesTab doc={ifNeeded} dict={slice} locale="en" now={NOW} />);
    const card = /<div data-testid="mh-match-if-needed"[^>]*>([\s\S]*?)<\/div>/.exec(matches)?.[1] ?? "";
    expect(card, "premise: the card draws its if-needed row").not.toBe("");
    expect(card, "the card's word, anchored").toContain(`>${word}</span>`);
    expect(card, "no raw key on the card").not.toContain(IF_NEEDED_KEY);
    // What the "?" is (fix round 3): `PendingCrest`, the no-entrant avatar a waiting side of a TBD knockout card draws (owner-approved mock) - the one crest, not a second look.
    expect(card, "the avatar slot is the pending crest").toContain('data-crest="pending"');
    const tbd = renderToStaticMarkup(<MatchesTab doc={hubDoc({ matches: [m("tbd", "upcoming", "2026-09-06T10:00:00.000Z", "premier", { header: { sides: [koSide("Winner of Semi-finals, match 1", null), koSide("Winner of Semi-finals, match 2", null)] } })] })} dict={slice} locale="en" now={NOW} />);
    expect((tbd.match(/data-crest="pending"/g) ?? []).length, "a TBD knockout card draws the same crest for each waiting side").toBe(2);
    const rail = renderToStaticMarkup(<KnockoutTab doc={ifNeeded} dict={slice} locale="en" now={NOW} />);
    expect(rail, "the rail chip's word, anchored").toContain(`data-testid="knockout-round-if-needed"`);
    expect(rail).toContain(`>${word}</span>`);
    expect(rail, "no raw key on the rail").not.toContain(IF_NEEDED_KEY);
    expect(rail + matches, "no raw matchCentre.* key anywhere on either").not.toMatch(/matchCentre\.status\.[A-Za-z_]+</);
  });

  it("SWEEP: every dictionary key a hub component reads by a literal `t(dict, \"...\")` is in the slice - so a key under no prefix cannot ship missing again", () => {
    const dir = join(__dirname, "../../components/public-site/matches-hub");
    const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f));
    expect(files.length, "anti-vacuity: the hub components were found").toBeGreaterThan(10);
    const read = new Map<string, string>();
    for (const file of files) {
      const text = readFileSync(join(dir, file), "utf8");
      for (const hit of text.matchAll(/\bt\(\s*[A-Za-z_.]+\s*,\s*"([^"]+)"/g)) {
        if (hit[1]! in full) read.set(hit[1]!, file);
      }
    }
    expect(read.size, "anti-vacuity: keys were read").toBeGreaterThan(20);
    expect(read.has(IF_NEEDED_KEY), "the sweep sees the key that found this").toBe(true);
    expect([...read.keys()].filter((k) => k.startsWith("matchCentre.")).length, "and reaches the exact-key family it guards").toBeGreaterThan(0);
    const missing = [...read.entries()].filter(([key]) => !(key in slice) && !(SERVER_ONLY_KEYS as readonly string[]).includes(key)).map(([key, file]) => `${key} (${file})`);
    expect(missing, `${read.size} keys read by literal; these are missing from the hub's slice`).toEqual([]);
  });
});
