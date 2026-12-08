// The hall TV channel's frame and five plain scenes. `apps/web` vitest has no layout, so this holds what the markup gives the
// browser: which cells a row has and in what order, where the cut line falls, what is marked, what is never drawn. What Chrome
// draws is the screenshots' and the e2e's. Every slide a scene draws here comes out of the real slide builder
// (`buildPublicDivisionSlides`, pure) over the engine's own sports, rules and recorded streams: never a row typed in.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { placementTable, type StandingsRow } from "@seazn/engine/competition";
import { registry, type AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { declaredCfgs, defaultOrderOf } from "@seazn/engine/testkit";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nameEm } from "@/components/kiosk/name-width";
import { SideName } from "@/components/v2/slideshow-score";
import { SPORTS, goldenMoments, type GoldenMoment } from "@/lib/score/__tests__/_golden";
import { unpinnedRulesDoc } from "@/server/engine-db/__tests__/helpers/table-rules-doc";
import { buildPublicDivisionSlides, type PublicSlideInput } from "@/server/slideshow-data";
import { channelWords } from "@/server/slideshow-labels";
import { ChampionScene } from "../champion-scene";
import { ChannelFrame } from "../frame";
import { HoldingScene } from "../holding-scene";
import { playlistOf, railOf } from "../playlist";
import { ResultsScene } from "../results-scene";
import { TableScene } from "../table-scene";
import type { FixturesSlide, StandingsSlide } from "../types";
import { UpNextScene } from "../up-next-scene";
import { bracket, channel, deck, list, onCourt, table } from "./_data";

const WORDS = channelWords("en");
const html = (el: ReactElement) => renderToStaticMarkup(el);
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The markup of every element carrying `data-testid="id"`, from its opening tag to its matching close. */
function elements(markup: string, id: string): string[] {
  const out: string[] = [];
  const open = new RegExp(`<([a-z0-9]+)[^>]*data-testid="${id}"[^>]*>`, "g");
  for (let m = open.exec(markup); m !== null; m = open.exec(markup)) {
    const tag = m[1]!;
    const step = new RegExp(`<${tag}[\\s>/]|</${tag}>`, "g");
    step.lastIndex = m.index + 1;
    let depth = 1;
    let end = markup.length;
    for (let s = step.exec(markup); s !== null; s = step.exec(markup)) {
      depth += s[0].startsWith("</") ? -1 : 1;
      if (depth === 0) {
        end = s.index + s[0].length;
        break;
      }
    }
    out.push(markup.slice(m.index, end));
  }
  return out;
}
/** The direct children of a row, by role. */
const cells = (row: string, role: "cell" | "columnheader") => {
  const open = new RegExp(`<span[^>]*role="${role}"[^>]*>`, "g");
  const starts: number[] = [];
  for (let m = open.exec(row); m !== null; m = open.exec(row)) starts.push(m.index);
  return starts.map((s, i) => text(row.slice(s, starts[i + 1] ?? row.length)));
};
const attrOf = (element: string, name: string) => new RegExp(`^<[^>]*\\s${name}="([^"]*)"`).exec(element)?.[1];

const sport = (key: string): AnySportModule => {
  const m = builtinModules.find((x) => x.key === key);
  if (m === undefined) throw new Error(`premise: ${key} is a built-in sport`);
  return m;
};

/** `n` rows whose every number differs, with every ledger the sport's metrics and ratios read. */
function rowsFor(m: AnySportModule, ids: readonly string[]): StandingsRow[] {
  const ledger = Object.fromEntries(m.metrics.map((x, k) => [x.key, 20 - k]));
  return ids.map((entrantId, i) => ({
    entrantId,
    played: ids.length - 1,
    won: ids.length - 1 - i,
    drawn: 0,
    lost: i,
    points: 3 * (ids.length - 1 - i),
    rank: i + 1,
    metrics: {
      ...ledger,
      points_won: 90 - 7 * i,
      points_lost: 40 + 3 * i,
      sets_won: 12 - i,
      sets_lost: 1 + i,
      buchholz: 7.5 - 0.5 * i,
      buchholz_cut1: 6 - 0.25 * i,
      opp_diff: 9 - i,
    },
  }));
}

const NAMES = ["Rao / Iyer", "De Vries / Smit", "Bos / Mak", "Hall / Pim", "Lim / Tan", "Das / Roy", "Kok / Pal", "Jha / Sen", "Ong / Teo", "Fox / Ito"];

async function tableSlides(opts: { sport: string; kind: "league" | "swiss"; count: number; rows?: readonly StandingsRow[] }): Promise<StandingsSlide[]> {
  const m = sport(opts.sport);
  const ids = Array.from({ length: opts.count }, (_, i) => `e${i}`);
  const cfg = declaredCfgs(m)[0]!.cfg;
  const slides = await buildPublicDivisionSlides({
    division: { id: "d1", name: "Open", sport_key: m.key, module_version: m.version },
    stages: [{ id: "s1", kind: opts.kind, name: "Group A", table_rules: unpinnedRulesDoc({ module: m, kind: opts.kind, divisionConfig: cfg }) as never }],
    pools: [],
    fixtures: [],
    standings: [{ stage_id: "s1", pool_id: null, rows: (opts.rows ?? rowsFor(m, ids)) as never }],
    entrants: ids.map((id, i) => ({ id, display_name: NAMES[i]! })),
  });
  return slides.filter((s): s is StandingsSlide => s.kind === "standings");
}

const rowsOf = (markup: string) => elements(markup, "tvc-row");
const headersOf = (markup: string) => cells(elements(markup, "tvc-colhead")[0]!, "columnheader");

describe("the table scene", () => {
  it("draws every column the slide carries: result columns, points, the ratio and the tie-breaks, row for row", async () => {
    // A league of a sport whose own order ranks on the points ratio; a chess Swiss, which carries two tie-break columns.
    const ranksOnRatio = builtinModules.find((m) => defaultOrderOf(m).includes("point_ratio"))!.key;
    const cases = [await tableSlides({ sport: ranksOnRatio, kind: "league", count: 4 }), await tableSlides({ sport: "boardgame", kind: "swiss", count: 4 })];
    const [ratio, swiss] = [cases[0]![0]!, cases[1]![0]!];
    expect(ratio.rows.every((r) => r.pointRatio !== undefined), "premise: a ratio table").toBe(true);
    expect(swiss.tiebreakColumns?.length, "premise: two tie-breaks").toBe(2);
    let checked = 0;
    for (const slide of [ratio, swiss]) {
      const out = html(createElement(TableScene, { slide, words: WORDS }));
      const head = [
        "#",
        WORDS.entrant,
        ...slide.columns.map((c) => WORDS[c.key]),
        WORDS.points,
        ...(slide.rows[0]!.pointRatio === undefined ? [] : [WORDS.pointRatio]),
        ...(slide.tiebreakColumns ?? []).map((c) => c.header),
      ];
      expect(headersOf(out)).toEqual(head);
      const rows = rowsOf(out);
      expect(rows.length).toBe(slide.rows.length);
      rows.forEach((row, i) => {
        const r = slide.rows[i]!;
        expect(cells(row, "cell")).toEqual([
          r.rank,
          r.name,
          ...r.results,
          r.points,
          ...(r.pointRatio === undefined ? [] : [r.pointRatio]),
          ...(r.tiebreaks ?? []),
        ]);
        checked++;
      });
    }
    expect(checked, "anti-vacuity").toBe(8);
  });

  it("tie-break columns appear only from a 1536px stage; the sheet's container rule is what shows them", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../channel.css"), "utf8");
    expect(css).toMatch(/\.tvc\s*\{[^}]*container:\s*tvc\s*\/\s*inline-size/);
    expect(css).toMatch(/\.tvc \.tvc-tb\s*\{[^}]*display:\s*none/);
    const wide = /@container tvc \(min-width: 96rem\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(wide).toMatch(/\.tvc \.tvc-tb\s*\{[^}]*display:\s*block/);
    expect(wide).toMatch(/--tvc-cols-wide/);
  });

  it("draws the heavy cut line after the row the slide says, and the rows below it lighter", async () => {
    const [slide] = await tableSlides({ sport: "badminton", kind: "league", count: 5 });
    const out = html(createElement(TableScene, { slide: { ...slide!, cut: 2 }, words: WORDS }));
    expect(rowsOf(out).map((r) => attrOf(r, "data-cut"))).toEqual([undefined, undefined, "above", undefined, undefined]);
    expect(rowsOf(out).map((r) => attrOf(r, "data-out"))).toEqual([undefined, undefined, "true", "true", "true"]);
    expect(out).toContain(WORDS.cut);
    // A line under the page's last row (the next page holds the rest).
    const under = html(createElement(TableScene, { slide: { ...slide!, cut: 5 }, words: WORDS }));
    expect(rowsOf(under).map((r) => attrOf(r, "data-cut"))).toEqual([undefined, undefined, undefined, undefined, "under"]);
    // No line: no legend and nobody lighter.
    const none = html(createElement(TableScene, { slide: slide!, words: WORDS }));
    expect(none).not.toContain(WORDS.cut);
    expect(rowsOf(none).some((r) => attrOf(r, "data-cut") !== undefined || attrOf(r, "data-out") !== undefined)).toBe(false);
  });

  it("marks the leader on page 1 alone, nobody on a level table, and page 2 carries its number", async () => {
    const pages = await tableSlides({ sport: "badminton", kind: "league", count: 10 });
    expect(pages.length, "premise: ten rows are two pages").toBe(2);
    const [one, two] = pages.map((slide) => html(createElement(TableScene, { slide, words: WORDS })));
    expect(rowsOf(one!).map((r) => attrOf(r, "data-leads")).filter(Boolean)).toEqual(["true"]);
    expect(attrOf(rowsOf(one!)[0]!, "data-leads")).toBe("true");
    expect(rowsOf(two!).some((r) => attrOf(r, "data-leads") !== undefined)).toBe(false);
    expect(text(elements(two!, "slide-page")[0]!)).toBe("2/2");
    const m = sport("badminton");
    const level = rowsFor(m, ["e0", "e1"]).map((r) => ({ ...r, played: 0, won: 0, lost: 0, points: 0, metrics: {}, level: true }));
    const [slide] = await tableSlides({ sport: "badminton", kind: "league", count: 2, rows: level });
    expect(slide!.level, "premise: nothing counted yet").toBe(true);
    // All zeros too, but nobody has played: its columns stay, it is no finishing order.
    expect(slide!.placesOnly).toBeUndefined();
    const out = html(createElement(TableScene, { slide: slide!, words: WORDS }));
    expect(rowsOf(out).length).toBe(2);
    expect(rowsOf(out).some((r) => attrOf(r, "data-leads") !== undefined)).toBe(false);
  });

  // A completed ladder stores its finishing order only (the engine's `placementTable`): zeros are not its results.
  it("a table that holds places only shows the places, never a column of zeros", async () => {
    const m = sport("badminton");
    const placed = placementTable(["e0", "e1", "e2"]).rows;
    expect(placed.every((r) => r.played + r.won + r.lost + r.points === 0), "premise: the engine's placement rows are all zero").toBe(true);
    const [slide] = await tableSlides({ sport: m.key, kind: "league", count: 3, rows: placed });
    expect(slide!.placesOnly).toBe(true);
    const out = html(createElement(TableScene, { slide: slide!, words: WORDS }));
    expect(headersOf(out)).toEqual(["#", WORDS.entrant]);
    expect(rowsOf(out).map((r) => cells(r, "cell"))).toEqual([
      ["1", NAMES[0]],
      ["2", NAMES[1]],
      ["3", NAMES[2]],
    ]);
    // A table with results keeps them: the flag is the placement table's alone.
    const [played] = await tableSlides({ sport: m.key, kind: "league", count: 3 });
    expect(played!.placesOnly).toBeUndefined();
  });
});

/** Up to `n` decided moments of the sport's recorded streams (any moment where it records none), the one with the most sets
 *  last, so it is the newest and the headline. */
function finished(key: string, n: number): GoldenMoment[] {
  const all = goldenMoments(key).filter((m) => m.summary.perSide?.length === 2);
  const decided = all.filter((m) => m.decided);
  const sets = (m: GoldenMoment) => (m.summary.detail as { sets?: unknown[] } | undefined)?.sets?.length ?? 0;
  return [...(decided.length > 0 ? decided : all)].sort((a, b) => sets(a) - sets(b)).slice(-n);
}

async function matchSlides(key: string, n: number): Promise<{ results: FixturesSlide; upnext: FixturesSlide }> {
  const m = registry.latest(key) as AnySportModule;
  const moments = finished(key, n);
  const fixtures: PublicSlideInput["fixtures"] = moments.map((moment, i) => ({
    id: `r${i}`,
    stage_id: "s1",
    round_no: 1,
    seq_in_round: i + 1,
    home_entrant_id: moment.summary.perSide![0]!.entrantId,
    away_entrant_id: moment.summary.perSide![1]!.entrantId,
    status: "decided",
    summary: moment.summary,
    outcome: (moment.state as { outcome?: unknown }).outcome ?? null,
    scheduled_at: `2026-12-08T${String(9 + i).padStart(2, "0")}:00:00.000Z`,
    court_name: `Court ${i + 1}`,
  }));
  const ids = [...new Set(fixtures.flatMap((f) => [f.home_entrant_id!, f.away_entrant_id!]))];
  const next: PublicSlideInput["fixtures"] = [0, 1, 2].map((i) => ({
    id: `u${i}`,
    stage_id: "s1",
    round_no: 2,
    seq_in_round: i + 1,
    home_entrant_id: ids[0]!,
    away_entrant_id: ids[1]!,
    status: "scheduled",
    summary: null,
    // Two timed on a court, one with neither.
    ...(i < 2 ? { scheduled_at: `2026-12-08T${13 + i}:50:00.000Z`, court_name: i === 0 ? "Court 4" : "Centre" } : {}),
  }));
  const slides = await buildPublicDivisionSlides({
    division: { id: "d1", name: "Open", sport_key: m.key, module_version: m.version },
    stages: [{ id: "s1", kind: "league", name: "League" }],
    pools: [],
    fixtures: [...fixtures, ...next],
    standings: [],
    entrants: ids.map((id, i) => ({ id, display_name: NAMES[i]!, kind: "team" })),
  });
  const of = (scene: string) => slides.find((s): s is FixturesSlide => s.kind === "fixtures" && s.scene === scene)!;
  return { results: of("results"), upnext: of("upnext") };
}

const upNext = (slide: FixturesSlide, timeZone = "Europe/Amsterdam") => html(createElement(UpNextScene, { slide, words: WORDS, locale: "en", timeZone }));

describe("the up next scene", () => {
  it("time and court are the two big figures, in the venue's zone; with neither it says TBC", async () => {
    const { upnext } = await matchSlides("badminton", 1);
    expect(upnext.items.map((i) => [i.at !== undefined, i.court])).toEqual([[true, "Court 4"], [true, "Centre"], [false, undefined]]);
    const rows = elements(upNext(upnext), "tvc-up-row");
    expect(rows.length).toBe(3);
    // 13:50Z is 14:50 in Amsterdam.
    expect(rows.map((r) => text(elements(r, "tvc-up-time")[0]!))).toEqual(["14:50", "15:50", WORDS.tbc]);
    const courts = rows.map((r) => elements(r, "tvc-up-court")[0]!);
    expect(courts.map(text)).toEqual(["Court 4", "Centre", WORDS.tbc]);
    // The number is the big figure; a court with no number is its name.
    expect(courts[0]).toMatch(/<b[^>]*>4<\/b>/);
    expect(courts[1]).not.toMatch(/<b[\s>]/);
    for (const row of rows) expect(text(row)).toContain(WORDS.vs);
  });

  it("rows on more than one day say which day; on one day they do not", async () => {
    const { upnext } = await matchSlides("badminton", 1);
    const two: FixturesSlide = {
      ...upnext,
      items: [
        { ...upnext.items[0]!, at: "2026-12-08T13:50:00.000Z" },
        { ...upnext.items[1]!, at: "2026-12-09T08:00:00.000Z" },
      ],
    };
    expect(elements(upNext(two), "tvc-up-time").map(text)).toEqual(["14:50 Tue", "09:00 Wed"]);
    expect(elements(upNext(upnext), "tvc-up-time").map(text)[0]).toBe("14:50");
  });

  it("a venue with no courts draws no court column, and a reset not yet owed says so instead of two sides", async () => {
    const { upnext } = await matchSlides("badminton", 1);
    const bare: FixturesSlide = { ...upnext, items: upnext.items.map((i) => ({ ...i, court: undefined })) };
    expect(elements(upNext(bare), "tvc-up-court")).toEqual([]);
    const reset: FixturesSlide = { ...upnext, items: [{ ...upnext.items[0]!, ifNeeded: true }] };
    const out = upNext(reset);
    expect(text(elements(out, "slide-row-if-needed")[0]!)).toBe(WORDS.ifNeeded);
    expect(text(out)).not.toContain(upnext.items[0]!.home);
  });
});

const results = (slide: FixturesSlide) => html(createElement(ResultsScene, { slide, words: WORDS }));

describe("the results scene", () => {
  it("shows the newest as the headline and at most four beside it", async () => {
    const { results: slide } = await matchSlides("badminton", 5);
    expect(slide.items.length, "premise: the builder's five").toBe(5);
    const out = results(slide);
    expect(elements(out, "tvc-headline").length).toBe(1);
    expect(elements(out, "tvc-result").length).toBe(4);
    expect(elements(out, "tvc-headline")[0]).toContain(slide.items[0]!.court!);
    // More than the builder caps to is still one and four.
    expect(elements(results({ ...slide, items: [...slide.items, ...slide.items] }), "tvc-result").length).toBe(4);
    // One result: a headline and an empty list.
    const one = results({ ...slide, items: slide.items.slice(0, 1) });
    expect(elements(one, "tvc-headline").length).toBe(1);
    expect(elements(one, "tvc-result")).toEqual([]);
  });

  it("a set sport draws a column per set, aligned, and the winner is marked", async () => {
    const { results: slide } = await matchSlides("badminton", 5);
    const headline = slide.items[0]!;
    if (headline.score?.kind !== "board") throw new Error("premise: a scoreboard");
    expect(headline.score.columns.length, "premise: sets").toBeGreaterThan(1);
    const hero = elements(results(slide), "tvc-headline")[0]!;
    expect(elements(hero, "slide-set").length).toBe(2 * headline.score.columns.length);
    expect(elements(hero, "slide-figure").length).toBe(2);
    expect(hero).toContain(`grid-template-columns:minmax(0,1fr) `);
    expect(hero).toContain(`repeat(${headline.score.columns.length},`);
    const won = elements(hero, "tvc-side-name").map((e) => attrOf(e, "data-won"));
    expect(headline.winner, "premise: somebody won").toBeDefined();
    expect(won).toEqual(headline.winner === 0 ? ["true", undefined] : [undefined, "true"]);
  });

  it("a result with no score says how it ended instead of an empty cell", async () => {
    const { results: slide } = await matchSlides("badminton", 1);
    const bare: FixturesSlide = { ...slide, items: [{ ...slide.items[0]!, score: null, status: "forfeited", winner: 0 }] };
    const hero = elements(results(bare), "tvc-headline")[0]!;
    expect(elements(hero, "slide-figure")).toEqual([]);
    expect(text(hero)).toContain(WORDS.status.forfeited);
  });
});

describe("holding and champion scenes", () => {
  const holding = (startsAt: string | null) =>
    html(createElement(HoldingScene, { competitionName: "Spring Open", startsAt, words: WORDS, locale: "en", timeZone: "Europe/Amsterdam" }));

  it("holding: the name, and the start in the venue's zone when there is one", () => {
    const out = text(holding("2026-12-12T08:00:00.000Z"));
    expect(out).toContain("Spring Open");
    expect(out).toContain(WORDS.startsAt);
    expect(out).toContain("09:00");
    expect(out).toContain("Saturday 12 December");
    for (const empty of [holding(null), holding("not a date")]) {
      expect(text(empty)).toBe("Spring Open");
    }
  });

  it("champion: one name, or both joint winners with their own word", () => {
    const one = html(createElement(ChampionScene, { crown: { kind: "champion", name: "Rao / Iyer" }, divisionName: "Men's doubles", words: WORDS }));
    expect(elements(one, "tvc-champion-name").map(text)).toEqual(["Rao / Iyer"]);
    expect(text(one)).toContain(WORDS.champion);
    expect(text(one)).toContain("Men's doubles");
    expect(text(one)).not.toContain(WORDS.jointWinners);
    const two = html(createElement(ChampionScene, { crown: { kind: "joint", names: ["Rao / Iyer", "Bos / Mak"] }, divisionName: "Open", words: WORDS }));
    expect(elements(two, "tvc-champion-name").map(text)).toEqual(["Rao / Iyer", "Bos / Mak"]);
    expect(text(two)).toContain(WORDS.jointWinners);
  });
});

describe("the frame", () => {
  const data = channel(
    [deck("d1", [table("g"), list("upnext"), bracket("k"), list("results")], { divisionName: "Men's doubles" })],
    [onCourt("f1", "d1"), onCourt("f2", "d1")],
    {
      sponsors: [{ id: "s1", name: "Northfield Sports", url: null, logo: null, poster: null, tier: "title" }],
    },
  );
  const playlist = playlistOf(data);
  const frame = (turnKey: string, over: Partial<Parameters<typeof ChannelFrame>[0]> = {}) => {
    const turn = [...playlist.main, ...playlist.live].find((t) => t.key === turnKey)!;
    return html(
      <ChannelFrame data={data} turn={turn} rail={railOf(turn, playlist)} words={WORDS} clock="14:32" health="live" reducedMotion={false} {...over}>
        SCENE
      </ChannelFrame>,
    );
  };

  it("names the competition and the division, draws the rail with the current segment counting down, the clock and the sponsor", () => {
    const out = frame("d1:upnext");
    expect(out).toContain("Spring Open");
    expect(text(elements(out, "tvc-division")[0]!)).toBe("Men&#x27;s doubles".replace("&#x27;", "'"));
    const rail = elements(out, "tvc-rail-item");
    expect(rail.map((r) => [attrOf(r, "data-kind"), attrOf(r, "data-state")])).toEqual([
      ["table", "done"],
      ["upnext", "on"],
      ["bracket", "to"],
      ["results", "to"],
      ["live", "to"],
    ]);
    expect(text(rail[1]!).startsWith(WORDS.scene.upnext)).toBe(true);
    // Nine seconds counting down on the current segment alone, over the turn's own length.
    expect(text(elements(rail[1]!, "tvc-countdown")[0]!)).toBe("9 8 7 6 5 4 3 2 1 s");
    expect(elements(out, "tvc-countdown").length).toBe(1);
    expect(rail[1]).toContain("animation-duration:9000ms");
    expect(text(elements(out, "tvc-clock")[0]!)).toBe("14:32");
    expect(text(elements(out, "tvc-strip")[0]!)).toBe(`${WORDS.sponsors} Northfield Sports`);
    expect(out).toContain("SCENE");
    expect(out).not.toContain("tv-qr");
  });

  it("a live turn reads Live 2 of 2 and counts ten seconds", () => {
    const out = frame("live:f2");
    const live = elements(out, "tvc-rail-item").find((r) => attrOf(r, "data-kind") === "live")!;
    expect(attrOf(live, "data-state")).toBe("on");
    expect(text(live)).toContain(`${WORDS.scene.live} 2 of 2`);
    expect(text(elements(live, "tvc-countdown")[0]!).startsWith("10 9 ")).toBe(true);
  });

  it("no sponsor draws no strip; no clock draws none; reduced motion counts nothing down", () => {
    const bare = frame("d1:upnext", { data: { ...data, sponsors: [] }, clock: null, reducedMotion: true });
    expect(elements(bare, "tvc-strip")).toEqual([]);
    expect(elements(bare, "tvc-clock")).toEqual([]);
    expect(elements(bare, "tvc-countdown")).toEqual([]);
    expect(bare).toContain('data-motion="off"');
    expect(frame("d1:upnext")).toContain('data-motion="on"');
  });

  it("says when the feed is late or gone, in the court screens' words, and nothing while it is live", () => {
    expect(frame("d1:upnext")).not.toContain("tv-health");
    expect(text(elements(frame("d1:upnext", { health: "stale" }), "tv-health")[0]!)).toBe(WORDS.reconnecting);
    expect(text(elements(frame("d1:upnext", { health: "offline" }), "tv-health")[0]!)).toBe(WORDS.offline);
  });

  it("takes the sport's palette from the turn on screen", () => {
    const mixed = channel([deck("d1", [list("results")], { sportKey: "football" }), deck("d2", [list("results")], { sportKey: "cricket" })]);
    const turns = playlistOf(mixed).main;
    const of = (i: number) =>
      html(
        <ChannelFrame data={mixed} turn={turns[i]!} rail={[]} words={WORDS} clock={null} health="live" reducedMotion={false}>
          {null}
        </ChannelFrame>,
      );
    expect(of(0)).toContain("--sport-board:#0b1f16");
    // Cricket has no override: it inherits the product's default tokens.
    expect(of(1)).not.toContain("--sport-board");
  });
});

// Every sport the engine registers: its table through the real builder with its own rules and metrics, its up next and its
// results from its own recorded streams.
describe("every sport draws the three list scenes", () => {
  it("no empty score cell and no QR, in every sport", async () => {
    let sports = 0;
    let scoreCells = 0;
    let rows = 0;
    for (const key of SPORTS) {
      const m = registry.latest(key) as AnySportModule;
      const ids = ["e0", "e1", "e2"];
      const tables = await buildPublicDivisionSlides({
        division: { id: "d1", name: "Open", sport_key: m.key, module_version: m.version },
        stages: [{ id: "s1", kind: "league", name: "League", table_rules: { tiebreakers: defaultOrderOf(m) } }],
        pools: [],
        fixtures: [],
        standings: [{ stage_id: "s1", pool_id: null, rows: rowsFor(m, ids) as never }],
        entrants: ids.map((id, i) => ({ id, display_name: NAMES[i]! })),
      });
      const { results: result, upnext } = await matchSlides(key, 5);
      const drawn = [
        html(createElement(TableScene, { slide: tables[0] as StandingsSlide, words: WORDS })),
        upNext(upnext),
        results(result),
      ];
      for (const out of drawn) expect(out, key).not.toContain("tv-qr");
      const empty = [...elements(drawn[2]!, "slide-figure"), ...elements(drawn[2]!, "slide-set")];
      for (const cell of empty) expect(text(cell), `${key}: a score cell`).not.toBe("");
      // Every result shows something where its score stands: figures, or the words that replace them.
      for (const [i, item] of [elements(drawn[2]!, "tvc-headline"), elements(drawn[2]!, "tvc-result")].flat().entries()) {
        expect(elements(item, "slide-figure").length > 0 || elements(item, "tvc-score-words").length > 0 || /line-clamp-2/.test(item), `${key}: result ${i}`).toBe(true);
        rows++;
      }
      for (const row of rowsOf(drawn[0]!)) for (const cell of cells(row, "cell")) expect(cell, `${key}: a table cell`).not.toBe("");
      scoreCells += empty.length;
      sports++;
    }
    console.log(`channel scenes: ${sports} sports, ${rows} results, ${scoreCells} score cells checked`);
    expect(sports).toBe(SPORTS.length);
    expect(sports).toBeGreaterThan(0);
    expect(rows).toBeGreaterThan(0);
    expect(scoreCells).toBeGreaterThan(0);
  });
});

describe("the slideshow's score takes the face's width factor", () => {
  it("defaults to the board's condensed face, and takes the channel's own", () => {
    const name = "Rao / Iyer";
    const em = (factor?: number) =>
      Number(/--ss-name-em:([\d.]+)/.exec(html(createElement(SideName, { name, winner: false, lost: false, ...(factor === undefined ? {} : { factor }) })))![1]);
    expect(em()).toBe(Math.round(nameEm(name) * 0.75 * 100) / 100);
    expect(em(1)).toBe(nameEm(name));
  });
});
