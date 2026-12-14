// P1 G3 (#281): the name search over the run sheet. Driven through the real seam: the panel's filter bar takes the query, the
// panel hands the matched entrants to each stage's run sheet, the sheet reads its folded rounds through the panel's own fetch,
// and that fetch is answered by the real `rounds` route. Expected rows are counted off the scene, never off the code.
// single-sport (none): the search reads entrant names and seats, never a sport.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { StagesPanel } from "@/components/v2/stages-panel";
import { RunSheet, RunSheetFilterBar } from "@/components/v2/desk/run-sheet";
import { GET as roundsGET } from "@/app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/rounds/route";
import { windowRunSheet } from "@/lib/run-sheet-paging";
import en from "@/dictionaries/en/ui.json";

vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/server/api-v1/auth", () => ({ requireResourceAuth: vi.fn(async () => ({ orgId: "o1" })) }));
/** `listDivisionFixtures` is division-scoped: each division answers its own rows only. */
const db = vi.hoisted(() => ({ divisions: new Map<string, unknown[]>() }));
vi.mock("@/server/usecases/fixtures", () => ({ listDivisionFixtures: vi.fn(async (_auth: unknown, id: string) => db.divisions.get(id) ?? []) }));

const NOW = Date.now();
/** A 22-player single league (231 lines, over the paging line): rounds 1-5 played, 6-21 to come. */
function league(stageId: string, divisionId: string) {
  const rows = [];
  let n = 0;
  for (let round = 1; round <= 21; round++) {
    for (let seq = 1; seq <= 11; seq++) {
      n += 1;
      const done = round <= 5;
      rows.push({
        id: `${stageId}-f${n}`, division_id: divisionId, stage_id: stageId, pool_id: null, fixture_no: n, round_no: round, seq_in_round: seq,
        status: done ? "decided" : "scheduled", scheduled_at: new Date(NOW + (round - 6) * 7 * 86_400_000).toISOString(),
        home_entrant_id: `e${seq}`, away_entrant_id: `e${seq + 11}`, outcome: done ? { kind: "win", winner: `e${seq}` } : null,
        home_slot_label: null, away_slot_label: null, court_id: null, court_name: null, venue_name: null, officials: [], lane: null,
        is_final: false, third_place: false, conditional: false, ext_key: null,
      });
    }
  }
  return rows;
}
const ALL = league("s1", "d1");
db.divisions.set("d1", ALL);
db.divisions.set("d2", league("s9", "d2"));
const W = windowRunSheet(ALL, [{ id: "s1", kind: "league" }], { held: new Set(), nowMs: NOW, tz: "UTC" });
const NAMES: Record<string, string> = Object.fromEntries(
  Array.from({ length: 22 }, (_, i) => [`e${i + 1}`, i === 0 ? "José Álvarez" : `Player ${i + 1}`]),
);
/** Every match e1 (José) is in, by the scene. */
const HIS = ALL.filter((f) => f.home_entrant_id === "e1" || f.away_entrant_id === "e1").map((f) => f.fixture_no);

const panelProps = {
  divisionId: "d1", competitionId: "c1", orgSlug: "org", compSlug: "comp", divSlug: "div", tz: "UTC", orgTz: "UTC", canExport: false,
  viewerPlan: "community" as const, canEdit: true, matchMinutes: 60, entrantNames: NAMES,
  stages: [{ id: "s1", seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null, status: "active" }],
  fixtures: W.shipped, foldedRounds: W.folded,
};

/** The `rounds` reads asked (the panel's own schedule-settings read is not one of them, and is left unanswered). */
const urls: string[] = [];
function stubFetch() {
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.includes("/rounds?")) return new Response("{}", { status: 404 });
    urls.push(url);
    return roundsGET(new Request(new URL(url, "http://localhost")));
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
  urls.length = 0;
});

type Island = { tree: () => ReactElement[] };
const only = (island: Island, type: unknown) => {
  const hit = island.tree().find((el) => el.type === type);
  expect(hit, "premise: the panel draws it").toBeDefined();
  return propsOf(hit!);
};
const type = (panel: Island, query: string) => (only(panel, RunSheetFilterBar).onQuery as (q: string) => void)(query);
const sheetProps = (panel: Island) => only(panel, RunSheet) as unknown as Parameters<typeof RunSheet>[0];
/** The fixture numbers a sheet draws, in order. */
const drawn = (sheet: Island) => sheet.tree().flatMap((el) => (propsOf(el).fixture ? [(propsOf(el).fixture as { fixture_no: number }).fixture_no] : []));
const openPanel = () => renderIsland(StagesPanel, panelProps as never);

describe("#281: the run sheet's name search", () => {
  it("search finds a match in a folded round", async () => {
    stubFetch();
    const folded = new Set(W.folded.map((r) => r.round));
    const hidden = ALL.filter((f) => HIS.includes(f.fixture_no) && folded.has(f.round_no));
    expect(hidden.length, "premise: some of his matches sit in folded rounds").toBeGreaterThan(5);

    const panel = openPanel();
    type(panel, "José");
    const sheet = renderIsland(RunSheet, sheetProps(panel));
    await vi.waitFor(() => expect([...drawn(sheet)].sort((a, b) => a - b)).toEqual(HIS), { timeout: 5_000 });
    expect(urls.length, "one read").toBe(1);
    expect(new URL(urls[0]!, "http://x").searchParams.get("entrants")).toBe("e1");
  });

  it("a page refresh keeps the found rows while it reads again, and an answer overtaken by a newer read is ignored", async () => {
    const his = ALL.filter((f) => HIS.includes(f.fixture_no) && W.folded.some((r) => r.round === f.round_no));
    const reads: ((rows: unknown[]) => void)[] = [];
    const searchRounds = () => new Promise<never[]>((resolve) => void reads.push(resolve as (rows: unknown[]) => void));
    stubFetch();
    const panel = openPanel();
    type(panel, "José");
    const props = { ...sheetProps(panel), searchRounds };
    const sheet = renderIsland(RunSheet, props);
    const all = () => [...drawn(sheet)].sort((a, b) => a - b);
    const asked = (n: number) => vi.waitFor(() => expect(reads.length).toBe(n), { timeout: 5_000 });
    await asked(1);
    reads[0]!(his);
    await vi.waitFor(() => expect(all()).toEqual(HIS));

    sheet.rerender({ ...props, foldedRounds: [...W.folded] });
    expect(all(), "the old rows stay drawn while the new read is out").toEqual(HIS);
    await asked(2);
    sheet.rerender({ ...props, foldedRounds: [...W.folded] });
    await asked(3);
    reads[2]!(his);
    await new Promise((resolve) => setTimeout(resolve, 0));
    reads[1]!([]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(all(), "the overtaken answer changed nothing").toEqual(HIS);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(reads.length, "and nothing is asked again").toBe(3);
  });

  it("accented name found without accent", () => {
    stubFetch();
    const panel = openPanel();
    type(panel, "jose alvarez");
    expect([...sheetProps(panel).search!.ids]).toEqual(["e1"]);
  });

  it("clearing restores the sheet (after a name nobody has)", () => {
    stubFetch();
    const panel = openPanel();
    const before = renderToStaticMarkup(createElement(StagesPanel, panelProps as never));
    const rowsBefore = drawn(renderIsland(RunSheet, sheetProps(panel)));
    expect(rowsBefore.length, "anti-vacuity: the sheet draws rows").toBeGreaterThan(0);

    type(panel, "Nobody at all");
    const none = (en as Record<string, string>)["runsheet.search.none"]!.replace("{query}", "Nobody at all");
    expect(panel.tree().map((el) => textOf(el)).join(" ")).toContain(none);
    expect(drawn(renderIsland(RunSheet, sheetProps(panel)))).toEqual([]);

    type(panel, "");
    expect(sheetProps(panel).search).toBeNull();
    expect(panel.tree().map((el) => textOf(el)).join(" ")).not.toContain(none);
    expect(drawn(renderIsland(RunSheet, sheetProps(panel)))).toEqual(rowsBefore);
    expect(before, "premise: the bar carries the search box").toContain('data-testid="run-sheet-search"');
    expect(urls, "a name nobody has reads nothing").toEqual([]);
  });
});

describe("#281: rounds?entrants=", () => {
  const ask = (query: string) => roundsGET(new Request(`http://localhost/o/org/c/comp/d/div/rounds?${query}`));

  it("returns only those entrants, 400 on blank, never another division's rows", async () => {
    const found = await ask("division=d1&stage=s1&entrants=e1,e2");
    expect(found.status).toBe(200);
    const rows = ((await found.json()) as { data: { id: string }[] }).data;
    const expected = ALL.filter((f) => [f.home_entrant_id, f.away_entrant_id].some((id) => id === "e1" || id === "e2"));
    expect(expected.length, "anti-vacuity").toBeGreaterThan(0);
    expect(rows.map((r) => r.id)).toEqual(expected.map((f) => f.id));

    for (const blank of ["", ",", "%20"]) expect((await ask(`division=d1&stage=s1&entrants=${blank}`)).status, `blank "${blank}"`).toBe(400);

    // Division d2's stage asked of division d1: not one row of it.
    const foreign = await ask("division=d1&stage=s9&entrants=e1");
    expect(foreign.status).toBe(200);
    expect(((await foreign.json()) as { data: unknown[] }).data).toEqual([]);
  });
});
