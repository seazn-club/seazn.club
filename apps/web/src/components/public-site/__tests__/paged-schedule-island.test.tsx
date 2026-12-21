// W5 follow-ups C, review I1: a big division's paged Schedule (`PagedSchedule`) reads a folded round's rows when it is opened
// (`[divisionSlug]/rounds`, fetch stubbed with the round's rows), and when the page hands it a NEW document (a poll, a
// `router.refresh()`) it reads every still-open folded round AGAIN and draws the new answer - never a "Loading" line that nothing
// will ever replace. A round nobody opened is not read. Node env: driven through the hook harness (effects run on commit).
// Single-sport: the loader is sport-blind (it reads round keys and fixture rows), the sport sweep is the planner's.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { packRows } from "@/lib/packed-rows";
import { pageSchedule, type PagedScheduleData } from "@/lib/schedule-paging";
import type { PublicFixture } from "@/server/public-site/data";
import { pagedScheduleCopy, publicScheduleCopy } from "@/server/public-site/schedule-copy";
import { PagedSchedule } from "../paged-schedule";

const NOW = Date.UTC(2026, 10, 23, 12, 0);
const DAY = 86_400_000;
let n = 0;
const F = (round: number, status: string, o: Partial<PublicFixture> = {}): PublicFixture => ({
  id: `f${++n}`, division_id: "d1", stage_id: "lg", pool_id: null, round_no: round, seq_in_round: n, home_entrant_id: "e1",
  away_entrant_id: "e2", home_slot_label: null, away_slot_label: null, scheduled_at: new Date(NOW + (round - 8) * DAY).toISOString(),
  venue: null, court_label: null, venue_name: null, court_name: null, status, outcome: status === "decided" ? { winner: "home" } : null,
  summary: null, last_seq: null, ext_key: null, ...o,
} as PublicFixture);

/** 15 rounds of 15 (225 rows, over the paging line): rounds 1-7 played, 8-15 to come - round 8 is next, 9-15 folded. */
function rows(): PublicFixture[] {
  n = 0;
  return Array.from({ length: 225 }, (_, i) => F(Math.floor(i / 15) + 1, Math.floor(i / 15) + 1 <= 7 ? "decided" : "scheduled"));
}
function dataOf(all: PublicFixture[]): PagedScheduleData {
  const { groups, rowsOf } = pageSchedule(all, { roundLabels: {}, stageOrder: { lg: 1 }, stageNames: { lg: "League" } });
  return { groups: groups.map((g) => (g.open ? { ...g, rows: packRows(rowsOf.get(g.key)!) } : g)), extras: { slotLabels: {}, forfeit: {} } };
}

const calls: string[] = [];
/** The rounds route stubbed: round `key`'s rows as `current()` holds them now. */
function stubFetch(current: () => PublicFixture[], fail: number[] = []) {
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(url);
    if (fail.includes(calls.length)) return new Response("{}", { status: 500 });
    const key = new URL(url, "http://x").searchParams.get("round")!;
    const { rowsOf } = pageSchedule(current(), { roundLabels: {}, stageOrder: { lg: 1 }, stageNames: { lg: "League" } });
    return new Response(JSON.stringify({ ok: true, data: { kind: "round", key, rows: rowsOf.get(key) ?? [], extras: { slotLabels: {}, forfeit: {} } } }), { status: 200 });
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const dict = en as unknown as Dict;
const props = (data: PagedScheduleData) => ({
  data,
  entrantNames: { e1: "Alpha", e2: "Bravo" },
  divisionPath: "/live/o/c/d",
  tz: "UTC",
  copy: publicScheduleCopy(dict, () => "TBD"),
  pagedCopy: pagedScheduleCopy(dict),
  locale: "en",
});
type Island = { tree: () => ReactElement[]; rerender: (p: never) => void };
const sectionAt = (island: Island, key: string) => island.tree().findIndex((el) => propsOf(el)["data-round-key"] === key && propsOf(el)["data-testid"] === "paged-round");
const toggleOf = (island: Island, key: string) => island.tree().slice(sectionAt(island, key)).find((el) => propsOf(el)["data-testid"] === "paged-round-toggle")!;
const loadingIn = (island: Island, key: string) => {
  const tree = island.tree();
  const at = sectionAt(island, key);
  const next = tree.findIndex((el, i) => i > at && propsOf(el)["data-testid"] === "paged-round");
  return tree.slice(at, next === -1 ? undefined : next).some((el) => propsOf(el)["data-testid"] === "paged-round-loading");
};
const courtsIn = (island: Island, key: string) => {
  const tree = island.tree();
  const at = sectionAt(island, key);
  const next = tree.findIndex((el, i) => i > at && propsOf(el)["data-testid"] === "paged-round");
  return tree
    .slice(at, next === -1 ? undefined : next)
    .filter((el) => (propsOf(el).fixture as PublicFixture | undefined)?.id !== undefined && propsOf(el).railMode !== undefined)
    .map((el) => (propsOf(el).fixture as PublicFixture).court_name);
};
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("review I1: an open folded round of the paged Schedule is read again under a new document, never stuck on Loading", () => {
  it("opening folded round 9 reads it once and draws its rows", async () => {
    let now = rows();
    stubFetch(() => now);
    const data = dataOf(now);
    const key9 = data.groups.find((g) => g.roundNo === 9)!.key;
    expect(data.groups.find((g) => g.roundNo === 9)!.open, "premise: round 9 is folded").toBe(false);
    const island = renderIsland(PagedSchedule, props(data) as never) as unknown as Island;
    (propsOf(toggleOf(island, key9)).onClick as () => void)();
    await settle();
    expect(calls.length).toBe(1);
    expect(courtsIn(island, key9)).toEqual(Array(15).fill(null));
    now = [];
  });

  it("a new document (round 9's first match moved to Court 4) re-reads the open round and draws the new answer; not stuck on Loading", async () => {
    let now = rows();
    stubFetch(() => now);
    const data = dataOf(now);
    const key9 = data.groups.find((g) => g.roundNo === 9)!.key;
    const island = renderIsland(PagedSchedule, props(data) as never) as unknown as Island;
    (propsOf(toggleOf(island, key9)).onClick as () => void)();
    await settle();
    expect(courtsIn(island, key9).length, "premise: round 9 is drawn").toBe(15);
    // A change that does not move the plan (round 9 stays folded, so the new document still ships none of its rows).
    const first9 = now.find((f) => f.round_no === 9)!.id;
    now = now.map((f) => (f.id === first9 ? { ...f, court_name: "Court 4" } : f));
    const next = dataOf(now);
    expect(next.groups.find((g) => g.key === key9)!.rows, "premise: still folded").toBeUndefined();
    island.rerender(props(next) as never);
    await settle();
    expect(calls.length, "round 9 is read again, once").toBe(2);
    expect(loadingIn(island, key9), "not stuck on Loading").toBe(false);
    expect(courtsIn(island, key9)).toEqual(["Court 4", ...Array(14).fill(null)]);
  });

  it("a new document reads nothing for a folded round nobody opened", async () => {
    const now = rows();
    stubFetch(() => now);
    const island = renderIsland(PagedSchedule, props(dataOf(now)) as never) as unknown as Island;
    island.rerender(props(dataOf(now)) as never);
    await settle();
    expect(calls).toEqual([]);
  });

  it("a failed read says so with Try again, is not retried on its own, and Try again reads the round again", async () => {
    const now = rows();
    stubFetch(() => now, [1]);
    const data = dataOf(now);
    const key9 = data.groups.find((g) => g.roundNo === 9)!.key;
    const island = renderIsland(PagedSchedule, props(data) as never) as unknown as Island;
    (propsOf(toggleOf(island, key9)).onClick as () => void)();
    await settle();
    const alert = island.tree().find((el) => propsOf(el).role === "alert")!;
    expect(alert, "the failure is said").toBeDefined();
    await settle();
    expect(calls.length, "no read loop").toBe(1);
    const retry = island.tree().slice(island.tree().indexOf(alert)).find((el) => el.type === "button")!;
    (propsOf(retry).onClick as () => void)();
    await settle();
    expect(calls.length).toBe(2);
    expect(courtsIn(island, key9).length).toBe(15);
  });
});

// Review minor: the team search's answer is checked against the pick it was asked for. A slow answer for an earlier pick, landing after
// a newer pick's, must never draw the earlier team's rows under "Showing <newer team>"; nor may an answer naming another team.
describe("the team search draws only the answer for the team on screen", () => {
  type Answer = { kind: "entrant"; entrantId: string; rounds: { key: string; rows: PublicFixture[] }[]; extras: { slotLabels: object; forfeit: object } };
  const answerFor = (entrantId: string, key: string): Answer => ({
    kind: "entrant",
    entrantId,
    rounds: [{ key, rows: [F(9, "scheduled", { id: `${entrantId}-row` })] }],
    extras: { slotLabels: {}, forfeit: {} },
  });
  /** Fetch held open per entrant until the test answers it. */
  function deferredFetch() {
    const pending = new Map<string, (body: unknown) => void>();
    vi.stubGlobal("fetch", (url: string) => {
      calls.push(url);
      const entrant = new URL(url, "http://x").searchParams.get("entrant")!;
      return new Promise((resolve) => pending.set(entrant, (body) => resolve(new Response(JSON.stringify({ ok: true, data: body }), { status: 200 }))));
    });
    return pending;
  }
  const pick = (island: Island, name: string) => {
    const input = island.tree().find((el) => propsOf(el)["data-testid"] === "paged-team-search")!;
    (propsOf(input).onChange as (e: { target: { value: string } }) => void)({ target: { value: name.slice(0, 3) } });
    const button = island.tree().find((el) => el.type === "button" && textOf(el) === name)!;
    expect(button, `premise: ${name} is suggested`).toBeDefined();
    (propsOf(button).onClick as () => void)();
  };
  const teamRows = (island: Island) =>
    island.tree().filter((el) => propsOf(el).railMode !== undefined && (propsOf(el).fixture as PublicFixture | undefined)?.id?.endsWith("-row")).map((el) => (propsOf(el).fixture as PublicFixture).id);

  it("Alpha asked, then Bravo; Bravo answers first, Alpha's late answer is dropped: Bravo's rows stay", async () => {
    const pending = deferredFetch();
    const data = dataOf(rows());
    const key9 = data.groups.find((g) => g.roundNo === 9)!.key;
    const island = renderIsland(PagedSchedule, props(data) as never) as unknown as Island;
    pick(island, "Alpha");
    pick(island, "Bravo");
    expect(calls.length, "premise: two reads out").toBe(2);
    pending.get("e2")!(answerFor("e2", key9));
    await settle();
    expect(teamRows(island)).toEqual(["e2-row"]);
    pending.get("e1")!(answerFor("e1", key9));
    await settle();
    expect(teamRows(island), "Alpha's late answer never replaces Bravo's").toEqual(["e2-row"]);
  });

  // The same double "x" as the hub's box (team-search.test.tsx): the browser draws one in a type="search" box, beside ours.
  it("hides the browser's own clear button, so only ours shows", () => {
    deferredFetch();
    const island = renderIsland(PagedSchedule, props(dataOf(rows())) as never) as unknown as Island;
    const input = () => propsOf(island.tree().find((el) => propsOf(el)["data-testid"] === "paged-team-search")!);
    (input().onChange as (e: { target: { value: string } }) => void)({ target: { value: "Al" } });
    expect(input().type, "premise: still a search box").toBe("search");
    expect(island.tree().some((el) => propsOf(el)["data-testid"] === "paged-team-clear"), "premise: our own clear button is up").toBe(true);
    expect(String(input().className)).toContain("[&::-webkit-search-cancel-button]:appearance-none");
  });

  it("an answer naming another team is not drawn: the search says it failed", async () => {
    const pending = deferredFetch();
    const data = dataOf(rows());
    const key9 = data.groups.find((g) => g.roundNo === 9)!.key;
    const island = renderIsland(PagedSchedule, props(data) as never) as unknown as Island;
    pick(island, "Bravo");
    pending.get("e2")!(answerFor("e1", key9));
    await settle();
    expect(teamRows(island)).toEqual([]);
    expect(island.tree().some((el) => propsOf(el).role === "alert"), "the failure is said").toBe(true);
  });

  // Review minor (the I1 pattern): a new document (a poll, a refresh) must read the shown team's rounds again, keeping the old rows
  // drawn until the new answer lands - never leave a stale answer, nor drop to "Loading" for good.
  it("a new document reads the shown team's rounds again and draws the new answer", async () => {
    let version = 1;
    const key9 = dataOf(rows()).groups.find((g) => g.roundNo === 9)!.key;
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      const entrant = new URL(url, "http://x").searchParams.get("entrant")!;
      const body = { kind: "entrant", entrantId: entrant, rounds: [{ key: key9, rows: [F(9, "scheduled", { id: `${entrant}-row-v${version}` })] }], extras: { slotLabels: {}, forfeit: {} } };
      return new Response(JSON.stringify({ ok: true, data: body }), { status: 200 });
    });
    const now = rows();
    const island = renderIsland(PagedSchedule, props(dataOf(now)) as never) as unknown as Island;
    pick(island, "Bravo");
    await settle();
    const drawn = () => island.tree().filter((el) => propsOf(el).railMode !== undefined && (propsOf(el).fixture as PublicFixture | undefined)?.id?.startsWith("e2-row")).map((el) => (propsOf(el).fixture as PublicFixture).id);
    expect(drawn()).toEqual(["e2-row-v1"]);
    version = 2;
    island.rerender(props(dataOf(now)) as never);
    expect(drawn(), "the old rows stay drawn while the new read is out").toEqual(["e2-row-v1"]);
    await settle();
    expect(calls.filter((u) => u.includes("entrant=e2")).length, "read again, once").toBe(2);
    expect(drawn()).toEqual(["e2-row-v2"]);
    expect(island.tree().some((el) => propsOf(el)["data-testid"] === "paged-team-loading"), "not stuck on Loading").toBe(false);
  });
});


// #240: a match idle for 24 hours (`live_stale`) is a Results row. The counts come from `pageSchedule`, the rows from the
// chip filter, and both must agree; the fresh in-play row in the same round is the positive control.
describe("a stale in-play match is filed under Results, not Live, by the paged Schedule's chips", () => {
  it("Live draws only the fresh match; Results draws only the stale one", () => {
    const now = rows();
    const [stale, fresh] = now.filter((f) => f.round_no === 8);
    Object.assign(stale!, { status: "in_play", live_stale: true });
    Object.assign(fresh!, { status: "in_play", live_stale: false });
    stubFetch(() => now);
    const data = dataOf(now);
    const round8 = data.groups.find((g) => g.roundNo === 8)!;
    expect({ live: round8.live, result: round8.result }).toEqual({ live: 1, result: 1 });
    expect(round8.open, "premise: round 8's rows are on the page").toBe(true);
    const island = renderIsland(PagedSchedule, props(data) as never) as unknown as Island;
    const drawn = (chip: "live" | "result") => {
      const button = island.tree().find((el) => propsOf(el)["data-testid"] === `paged-chip-${chip}`)!;
      (propsOf(button).onClick as () => void)();
      return island
        .tree()
        .filter((el) => propsOf(el).railMode !== undefined)
        .map((el) => (propsOf(el).fixture as PublicFixture).id)
        .filter((id) => id === stale!.id || id === fresh!.id);
    };
    expect(drawn("live")).toEqual([fresh!.id]);
    expect(drawn("result")).toEqual([stale!.id]);
  });
});

// #240: the round header of a round still holding an idle match never reads "Finished", and it does not fold into the finished line.
describe("the header of a folded round holding a not-finished match", () => {
  /** Round 3 (behind the last played round 7) has one match nobody has scored for a day, or none. */
  const schedule = (idle: boolean) => {
    const now = rows();
    const match = now.find((f) => f.round_no === 3)!;
    if (idle) Object.assign(match, { status: "in_play", live_stale: true });
    stubFetch(() => now);
    const data = dataOf(now);
    return { data, round3: data.groups.find((g) => g.roundNo === 3)!, island: renderIsland(PagedSchedule, props(data) as never) as unknown as Island };
  };
  const headerText = (island: Island, key: string) => textOf(toggleOf(island, key));

  it("premise: with every match played round 3 folds into the finished line, so it has no header", () => {
    const { island, round3 } = schedule(false);
    expect(round3).toMatchObject({ state: "finished", open: false });
    expect(sectionAt(island, round3.key)).toBe(-1);
  });

  it("with the idle match it keeps its own header, saying In progress", () => {
    const { island, round3 } = schedule(true);
    expect(round3).toMatchObject({ state: "inProgress", open: false, result: 15 });
    expect(sectionAt(island, round3.key)).toBeGreaterThan(-1);
    expect(headerText(island, round3.key)).toContain(dict["paging.state.inProgress"]);
    expect(headerText(island, round3.key)).not.toContain(dict["paging.state.finished"]);
  });
});

// P1 G3 #78: the paged list hands a row what a bye row reads - the words for its stage's kind - and nothing for a played row.
describe("#78: a bye row in the paged Schedule", () => {
  it("reads its stage kind's sentence; a row with two sides gets none", () => {
    const all = rows();
    const at = all.findIndex((f) => f.round_no === 8);
    all[at] = { ...all[at]!, away_entrant_id: null, away_slot_label: { key: "bracket.slot.bye", params: {} }, status: "forfeited", outcome: { kind: "award", winner: "e1", reason: "bye" } } as PublicFixture;
    let checked = 0;
    for (const [kind, line] of [["knockout", "Bye — goes straight to the next round"], ["league", "Bye — no match this round"]] as const) {
      const island = renderIsland(PagedSchedule, { ...props(dataOf(all)), stageKinds: { lg: kind } } as never) as unknown as Island;
      const rowsDrawn = island.tree().filter((el) => propsOf(el).railMode !== undefined);
      expect(rowsDrawn.length, "premise: whole rounds of rows are drawn, the bye among them").toBeGreaterThanOrEqual(15);
      expect(rowsDrawn.filter((el) => propsOf(el).bye != null).map((el) => propsOf(el).bye), kind).toEqual([{ side: "home", line }]);
      checked++;
    }
    expect(checked, "kinds checked").toBe(2);
  });
});

describe("the paged Schedule's search words follow the entrant noun (review of Task 17)", () => {
  it("a division of players asks 'Find a player' and answers 'No player called', pairs likewise; the team words are the default", () => {
    const words = (noun?: "team" | "player" | "pair" | "entrant") => {
      const c = pagedScheduleCopy(dict, noun);
      return [c.searchLabel, c.searchNone];
    };
    expect(words()).toEqual(["Find a team", "No team called “{query}”"]);
    expect(words("player")).toEqual(["Find a player", "No player called “{query}”"]);
    expect(words("pair")).toEqual(["Find a pair", "No pair called “{query}”"]);
    expect(words("entrant")).toEqual(["Find an entrant", "No entrant called “{query}”"]);
  });
});
