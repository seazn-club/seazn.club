import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import { TAG, activeOrg, activeOrgIdFromRequest, apiJson, divisionPath, expectNoHorizontalScroll, fixturePath, pickBuilderSport, seedVenueWithCourts, showAllFormats, stageCardOf } from "./helpers";
import { openMatchActions } from "./helpers/match-actions";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import { showAllFixtures } from "./support/swiss-app-a-kit";
import { TV_VIEWPORT, onAir, sceneKind, stepUntil, walkCycle } from "./support/channel-kit";
import { addEntrant, byeRowsOf, deDivision, deadOf, frameOf, homeWins, marksOn, newCompetition, playable, playOut, say, type Fx } from "./support/w6-double-elim-kit";
import { placesRB6 } from "../../../packages/reference/src/families/bracket-finish.ts";
import { EMBED_SETTLE_MS } from "./embed-isr";

// W6 double elimination, app PR B, Task 3 (ST-G33; X-FR-7, X-FR-9; rulebook-W6-double-elim.md section 10, RB6-R3). A finished double elimination
// shares its places by exit round: an 8-draw's four out in the losers' rounds 2 and 1 hold 5th, 5th, 7th, 7th. One describe, driven over the real HTTP
// API of a signed-in organiser and read back from three surfaces a person reaches: the private and the public standings, and the standings export.
//
// EXPECTED VALUES. Every place is the REFERENCE's (`placesRB6`, written from the rulebook by a separate hand) over the EXITS read from the fixture rows
// the product stored (who lost which losers'-bracket line; `lb-r{k}-i{j}` is LB round k + 1), never the product's own table. The shared-place words
// are the public dictionary's `table.sharedRank` (ruling 306(b): the export keeps those words, "5=" is never printed).
//
// WHAT THIS DOES NOT ASSERT, AND WHY. The brief expected a `standings-shared-place-<entrant>` chip on a page. No page mounts `StandingsTable` for a
// bracket stage: the public live page, the embed and the hub draw the BRACKET (ST-G7, W4 app A Task 23), and the organiser's division page lists
// league, group and Swiss stages only (`TABLE_KINDS`). The chip is reachable from the component alone, so a finished bracket's places reach a person
// through the export and the API. The last test below pins that, positive pair first (the page draws the bracket), so a future page that does mount
// the table for a bracket stage turns this red and is looked at on purpose.

const STEP_MS = 20_000;
const REACH_MS = 2_500;
/** Test budget from its own counts (AGENTS.md class 20): page loads plus the reaches (API calls) it makes. */
const budget = (navs: number, reaches = 0) => Math.max(120_000, navs * STEP_MS + reaches * REACH_MS);

// THE EIGHT ROWS (design 2026-11-23-format-matrix-w6-double-elim-design.md section 6.3, "Full e2e on the row"; Task 15). Each row is owned by one or more describes below,
// which register themselves while Playwright COLLECTS the file (a describe callback runs once per worker, whatever `-g` or a shard then filters), so the closing test
// counts what the file really holds, never what a comment says it holds. The older describes (one per task) carry a `row(...)` call each; Task 15's own describes carry the rest.
const ROWS = {
  earned: "the reset earned and played",
  notNeeded: "the reset not needed",
  forfeitDrops: "a forfeit that drops",
  lateEntry: "a late entry in each case",
  oddField: "an odd field (n = 5): the dead line holds no court",
  rebuild: "a Rebuild across a size change (4 to 5, 8 to 5)",
  settingChanged: "the setting changed after Generate",
  bothOut: "both finalists out: a vacant title, then Reinstate",
} as const;
type RowKey = keyof typeof ROWS;
const homes = new Map<RowKey, string[]>();
/** Register the describe being collected as a home of `key`. */
const row = (key: RowKey, describe: string): void => {
  homes.set(key, [...(homes.get(key) ?? []), describe]);
};

const publicDict = JSON.parse(readFileSync(fileURLToPath(new URL("../src/dictionaries/en/public.json", import.meta.url)), "utf8")) as Record<string, string>;
const sharedWords = (rank: number): string => {
  const template = publicDict["table.sharedRank"];
  expect(template, 'the public dictionary has "table.sharedRank"').toBeDefined();
  return template!.replace(/\{rank\}/g, String(rank));
};

type Outcome = { kind?: string; winner?: string; loser?: string } | null;
type Row = { entrantId: string; rank: number | null };

/** The rulebook's places for a finished double elimination of the home-side-always-wins kind, from the stored lines. */
function rulebookPlaces(lines: readonly Fx[]): Map<string, number> {
  const decided = lines.filter((l) => l.status === "decided");
  const outcome = (l: Fx) => l.outcome as Outcome;
  const grand = decided.find((l) => l.ext_key === "gf");
  expect(grand, "premise: the grand final is decided").toBeDefined();
  const exits = decided
    .filter((l) => /^lb-r\d+-i\d+$/.test(l.ext_key ?? ""))
    .map((l) => ({ entrantId: outcome(l)!.loser!, lbRound: Number(/^lb-r(\d+)-/.exec(l.ext_key!)![1]) + 1 }));
  return new Map(
    placesRB6({
      title: { kind: "champion", champion: outcome(grand!)!.winner!, runnerUp: outcome(grand!)!.loser! },
      exits,
    }),
  );
}

test.describe("X-FR-7 the finished bracket shows shared places", () => {
  test("an 8-draw's standings hold two at 5th and two at 7th on the private API, the public API and the export, each place the rulebook's", async ({ request }) => {
    test.setTimeout(budget(0, 160));
    const comp = await newCompetition(request, "W6 B shared places", "public");
    const de = await deDivision(request, comp.id, "Shared8", 8, { start: true });
    expect(await playOut(request, de.rows), "premise: every line was played").toBeGreaterThan(10);
    const done = await apiJson(request, `/api/v1/stages/${de.stageId}/complete`, "POST");
    expect(done.status, JSON.stringify(done.error)).toBe(200);
    expect(await de.stageStatus(), "the stage is complete").toBe("complete");

    const want = rulebookPlaces(await de.rows());
    expect([...want.values()].sort((a, b) => a - b), "the rulebook's 8-draw (RB6 section 10)").toEqual([1, 2, 3, 4, 5, 5, 7, 7]);

    // private API
    const own = await apiJson<{ rows: Row[] }>(request, `/api/v1/stages/${de.stageId}/standings`);
    expect(own.status, JSON.stringify(own.error)).toBe(200);
    // public API
    const [, orgSlug, compSlug, divSlug] = /^\/o\/([^/]+)\/c\/([^/]+)\/d\/([^/]+)/.exec(await divisionPath(request, de.divisionId))!;
    const pub = await apiJson<{ standings: { stage_id: string; rows: Row[] }[] }>(
      request,
      `/api/v1/public/orgs/${orgSlug}/competitions/${compSlug}/divisions/${divSlug}/standings`,
    );
    expect(pub.status, JSON.stringify(pub.error)).toBe(200);
    const pubRows = pub.data!.standings.find((s) => s.stage_id === de.stageId)?.rows;
    expect(pubRows, "the public document holds the bracket's placement table").toBeDefined();
    let checked = 0;
    for (const [what, rows] of [["private API", own.data!.rows], ["public API", pubRows!]] as const) {
      expect(rows.length, `${what}: one row per entrant`).toBe(8);
      for (const r of rows) {
        expect(r.rank, `${what}: ${r.entrantId} keeps the rulebook's place, never nulled or renumbered`).toBe(want.get(r.entrantId));
        checked++;
      }
    }
    expect(checked, "both documents, every entrant").toBe(16);

    // the export: the four sharing wear the dictionary's words, the four others a plain number
    const res = await request.get(`/api/v1/divisions/${de.divisionId}/exports/standings?format=xlsx`);
    expect(res.status()).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await res.body()) as unknown as ExcelJS.Buffer);
    const cells: string[] = [];
    book.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.value ?? "")))));
    const held = (rank: number) => [...want.values()].filter((p) => p === rank).length;
    for (const rank of [5, 7]) {
      expect(held(rank), `premise: the rulebook has two at ${rank}`).toBe(2);
      expect(cells.filter((c) => c === sharedWords(rank)), `the export prints the shared words for ${rank}, once per holder`).toHaveLength(2);
    }
    expect(cells.filter((c) => /\d\s*=/.test(c)), 'ruling 306(b): "5=" is never printed').toEqual([]);
  });

  test("a finished double elimination's public page draws the bracket and no table of places, so no chip is on any screen (pin)", async ({ page, request }) => {
    test.setTimeout(budget(1, 160));
    const comp = await newCompetition(request, "W6 B shared places page", "public");
    const de = await deDivision(request, comp.id, "Page8", 8, { start: true });
    await playOut(request, de.rows);
    expect((await apiJson(request, `/api/v1/stages/${de.stageId}/complete`, "POST")).status).toBe(200);
    const lines = await de.rows();
    const [, orgSlug, compSlug, divSlug] = /^\/o\/([^/]+)\/c\/([^/]+)\/d\/([^/]+)/.exec(await divisionPath(request, de.divisionId))!;
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/live/${orgSlug}/${compSlug}/${divSlug}?tab=standings`);
    await dismissCookieBanner(page);
    // positive pair first: the page is drawing this division's bracket, so the absence below is the page's, not an unmounted tab's
    await expect(page.locator(`a[href$="/fixtures/${lines.find((l) => l.ext_key === "gf")!.id}"]`).first()).toBeAttached({ timeout: STEP_MS });
    await expect(page.locator('[data-testid^="standings-shared-place-"]')).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });
});

// W6 double elimination, app PR B, Task 4 (X-DE-13, X-DE-14, X-DE-1 as amended; RB6-F1..F4, F10; owner rulings 294, 301, 302; FX-G24). A forfeit is ONE
// loss in a double elimination: the organiser's walkover on WB 1.1 seats the absent side in LB 1.1 (it used to stamp that seat dead, so the absent side
// was out at their first match), the opponent advances, and the absent side plays on. Driven over the real HTTP API of a signed-in organiser; the places
// are the REFERENCE's (`placesRB6`) over the exits the stored lines show, never the product's own table.
//
// DIFFERENTIAL. On the old product LB 1.1 held a dead seat after the walkover and settled by an award, so the absent side held no seat in the losers'
// bracket and the table placed them where they left WB round 1; the two assertions below that name the seat and the place go red there.
test.describe("X-DE-13 a no-show drops to the losers' bracket", () => {
  row("forfeitDrops", "X-DE-13 a no-show drops to the losers' bracket");
  test("a walkover on WB 1.1 seats the absent side in LB 1.1, the opponent advances, and the finished four's places are the rulebook's", async ({ request }) => {
    test.setTimeout(budget(0, 120));
    const comp = await newCompetition(request, "W6 B no-show", "public");
    const de = await deDivision(request, comp.id, "NoShow4", 4, { start: true });
    const before = await de.rows();
    const wb11 = before.find((l) => l.ext_key === "wb-r0-i0")!;
    expect(wb11, "premise: the draw has WB 1.1").toBeDefined();
    const absent = wb11.away_entrant_id!;
    const present = wb11.home_entrant_id!;
    expect([absent, present].every((id) => typeof id === "string"), "premise: WB 1.1 is seated on both sides").toBe(true);

    // The organiser's walkover, through the real events door: before play, reason `walkover`.
    const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${wb11.id}/state`);
    const walked = await apiJson(request, `/api/v1/fixtures/${wb11.id}/events`, "POST", {
      expected_seq: state.data!.last_seq,
      type: "core.forfeit",
      payload: { by: absent, reason: "walkover" },
    });
    expect(walked.status, JSON.stringify(walked.error)).toBeLessThan(300);

    const mid = await de.rows();
    const lb11 = mid.find((l) => l.ext_key === "lb-r0-i0")!;
    expect([lb11.home_entrant_id, lb11.away_entrant_id], "the absent side holds a seat in LB 1.1: one loss, not out").toContain(absent);
    const wb21 = mid.find((l) => l.ext_key === "wb-r1-i0")!;
    expect([wb21.home_entrant_id, wb21.away_entrant_id], "the opponent advanced to WB 2.1 by walkover").toContain(present);
    expect([wb21.home_entrant_id, wb21.away_entrant_id], "and the absent side is not there").not.toContain(absent);

    expect(await playOut(request, de.rows), "premise: the rest of the bracket was played").toBeGreaterThan(3);
    const done = await apiJson(request, `/api/v1/stages/${de.stageId}/complete`, "POST");
    expect(done.status, JSON.stringify(done.error)).toBe(200);

    const want = rulebookPlaces(await de.rows());
    expect(want.size, "the rulebook placed all four").toBe(4);
    expect(want.get(absent), "the absent side is placed (never dropped from the table)").toBeDefined();

    const own = await apiJson<{ rows: Row[] }>(request, `/api/v1/stages/${de.stageId}/standings`);
    expect(own.status, JSON.stringify(own.error)).toBe(200);
    expect(own.data!.rows.length, "one row per entrant").toBe(4);
    let checked = 0;
    for (const r of own.data!.rows) {
      expect(r.rank, `${r.entrantId} keeps the rulebook's place`).toBe(want.get(r.entrantId));
      checked++;
    }
    expect(checked, "every entrant was compared").toBe(4);
  });
});

// W6 double elimination, app PR B, Task 5 (X-DE-11, X-DE-12; RB6-G6, G7, G11; owner rulings 293, 298). The grand-final reset is played only when the
// losers' champion wins the first final, and that is a STORED fact: the reset the grand final did not earn is the stored void line (abandoned, no outcome,
// no seat), the one it earned is seated with both finalists and holds the stage open. Driven over the real HTTP API of a signed-in organiser, two runs of a
// four with the reset on (`bracketReset`): earned and played; not needed.
//
// EXPECTED VALUES. Who the two finalists are is read off the stored outcomes of the two lanes' last lines (the winners' champion won the highest
// winners'-lane line, the losers' champion the highest losers'-lane line), and GF1 is won by the side the case asks for found by THAT identity, never by
// which seat is home. Nothing here derives the reset's answer from GF1's winner or its home seat.
//
// NOT RUN LOCALLY (AGENTS.md: e2e is CI's job); its covering specs are e2e/knockout.spec.ts, e2e/bracket-finish.spec.ts, e2e/competition-desk.spec.ts,
// e2e/run-sheet.spec.ts, e2e/w4-knockout-app-b.spec.ts and e2e/walkthrough/w4-final-stages.spec.ts.
/** Drive a 4-draw (reset on) to its grand final: every line before GF1 played, the two finalists read off the lanes (shared by the X-DE-11 and X-DE-12 describes). */
async function toGrandFinal(request: Parameters<typeof newCompetition>[0], label: string) {
  const comp = await newCompetition(request, `W6 B reset ${label}`, "public");
  const de = await deDivision(request, comp.id, label, 4, { start: true, stageConfig: { bracketReset: true } });
  const isFinalOrReset = (l: Fx) => l.ext_key === "gf" || l.ext_key === "gf-reset";
  for (let pass = 0; pass < 20; pass++) {
    const next = (await de.rows()).find((l) => playable(l) && !isFinalOrReset(l));
    if (next === undefined) break;
    await homeWins(request, next.id);
  }
  const rows = await de.rows();
  const winnerOf = (l: Fx | undefined) => (l?.outcome as { winner?: string } | null | undefined)?.winner;
  const laneFinal = (prefix: string) =>
    rows.filter((l) => l.ext_key?.startsWith(prefix)).sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0];
  const wb = winnerOf(laneFinal("wb-"));
  const lb = winnerOf(laneFinal("lb-"));
  expect([typeof wb, typeof lb], "premise: both lanes' last lines are decided").toEqual(["string", "string"]);
  expect(wb, "premise: two different finalists").not.toBe(lb);
  const gf = rows.find((l) => l.ext_key === "gf")!;
  expect(playable(gf), "premise: the grand final is seated and waiting").toBe(true);
  return { de, wb: wb!, lb: lb!, gf };
}
const complete = (request: Parameters<typeof newCompetition>[0], stageId: string) =>
  apiJson<{ completed: boolean }>(request, `/api/v1/stages/${stageId}/complete`, "POST");

test.describe("X-DE-11 the reset is played only when the losers' champion wins the first final", () => {
  row("earned", "X-DE-11 the reset is played only when the losers' champion wins the first final");
  row("notNeeded", "X-DE-11 the reset is played only when the losers' champion wins the first final");
  test("earned: the losers' champion wins GF1 - the reset is seated and held open, played, and its winner is the champion", async ({ request }) => {
    test.setTimeout(budget(0, 160));
    const { de, wb, lb, gf } = await toGrandFinal(request, "Earned");
    await homeWins(request, gf.id, gf.home_entrant_id === lb);

    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect(reset.status, "the reset is owed, so a scheduled line").toBe("scheduled");
    expect([reset.home_entrant_id, reset.away_entrant_id].sort(), "both finalists are seated in it").toEqual([lb, wb].sort());
    const waiting = await complete(request, de.stageId);
    expect([waiting.status, waiting.data?.completed], "Complete waits for the owed reset").toEqual([200, false]);
    expect(await de.stageStatus(), "the stage is still running").toBe("active");

    await homeWins(request, reset.id);
    const done = await complete(request, de.stageId);
    expect([done.status, done.data?.completed], JSON.stringify(done.error)).toEqual([200, true]);
    const played = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    const champion = (played.outcome as { winner?: string }).winner;
    expect(champion, "the reset has a winner").toBeDefined();
    const table = await apiJson<{ rows: Row[] }>(request, `/api/v1/stages/${de.stageId}/standings`);
    expect(table.status, JSON.stringify(table.error)).toBe(200);
    expect(table.data!.rows.find((r) => r.rank === 1)?.entrantId, "the reset's winner is first").toBe(champion);
  });

  test("not needed: the winners' champion wins GF1 - the reset is the stored void line, nothing is left to play, and GF1's winner is the champion", async ({ request }) => {
    test.setTimeout(budget(0, 120));
    const { de, wb, gf } = await toGrandFinal(request, "NotNeeded");
    await homeWins(request, gf.id, gf.home_entrant_id === wb);

    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, reset.outcome ?? null, reset.home_entrant_id, reset.away_entrant_id], "the stored void line: abandoned, no outcome, no seat").toEqual([
      "abandoned",
      null,
      null,
      null,
    ]);
    const done = await complete(request, de.stageId);
    expect([done.status, done.data?.completed], "the first Complete ends the stage - nothing is owed").toEqual([200, true]);
    const table = await apiJson<{ rows: Row[] }>(request, `/api/v1/stages/${de.stageId}/standings`);
    expect(table.status, JSON.stringify(table.error)).toBe(200);
    expect(table.data!.rows.find((r) => r.rank === 1)?.entrantId, "GF1's winner is first").toBe(wb);
  });

  test("not needed: the scorer pad opened on the void reset's link says the match no longer exists - never 'Abandoned' - and a new link for it is refused by name", async ({ page, request }) => {
    test.setTimeout(budget(2, 120));
    const { de, wb, gf } = await toGrandFinal(request, "NotNeededPad");
    // While the reset is still the unseated "if needed" line a link may be minted for it (a legal, quiet mint: the console offers one on every line).
    const early = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    const minted = await apiJson<{ secret: string }>(request, `/api/v1/fixtures/${early.id}/device-links`, "POST", { label: "W6 void pad" });
    expect(minted.status, `premise: the owed-or-not reset takes a link before GF1 is played - ${JSON.stringify(minted.error)}`).toBe(201);
    await homeWins(request, gf.id, gf.home_entrant_id === wb);
    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, reset.outcome ?? null, reset.home_entrant_id, reset.away_entrant_id], "premise: the reset is now the stored void line").toEqual(["abandoned", null, null, null]);

    // The pad, as a person with the link opens it: the dead screen, in the product's words - not a pad, not the word Abandoned.
    await page.goto(`/score/${minted.data!.secret}`);
    await dismissCookieBanner(page);
    await expect(page.getByTestId("scan-dead-link"), "the dead screen is what rendered").toBeVisible({ timeout: STEP_MS });
    await expect(page.getByText(say("device.dead.gone")), "the pad says the match is gone").toBeVisible();
    await expect(page.getByTestId("scan-scorebug-line"), "and no pad's score strip is on it").toHaveCount(0);
    await expect(page.getByText(/abandoned/i), "and never calls a void reset Abandoned").toHaveCount(0);
    // The mint door: a new link for a void line is refused, by the table's own name, and writes nothing.
    const refused = await apiJson<unknown>(request, `/api/v1/fixtures/${reset.id}/device-links`, "POST", { label: "W6 void pad again" });
    expect([refused.status, refused.error?.code], "refused by name").toEqual([422, "VOID_LINE_NOT_A_MATCH"]);
    // Positive pair: a real line (GF1) mints and opens a pad.
    const real = await apiJson<{ secret: string }>(request, `/api/v1/fixtures/${gf.id}/device-links`, "POST", { label: "W6 real pad" });
    expect([200, 201], JSON.stringify(real.error)).toContain(real.status);
    await page.goto(`/score/${real.data!.secret}`);
    await expect(page.getByTestId("scan-scorebug-line"), "a real line's link renders the pad: its score strip is on the screen").toBeVisible({ timeout: STEP_MS });
    await expect(page.getByTestId("scan-dead-link"), "and the dead screen is not").toHaveCount(0);
    await expect(page.getByText(say("device.dead.gone"))).toHaveCount(0);
  });
});


// W6 double elimination, app PR B, Task 5b (X-CH-9, X-FR-8; RB6-C4, R7; owner ruling 306(c)). When BOTH finalists are out before the deciding match, the title is
// VACANT: the grand final is stored as a double walkover, Complete finishes the stage, nobody is first and both finalists share 2nd; Reinstate reverses it.
// Driven over the real HTTP API of a signed-in organiser (`POST /entrants/{id}/withdraw` twice, `PATCH /entrants/{id}` back to `registered`).
//
// EXPECTED VALUES. The places are the REFERENCE's (`placesRB6`, a `vacant` title over the two finalists + the exits read off the stored losers'-bracket
// lines), and who the finalists are is read off the stored outcomes of the lanes' last lines - never the product's own table.
//
// DIFFERENTIAL. On the old product the grand final was left open with both finalists out (scheduled, no outcome) and Complete refused, so the first
// assertions below (the stored double walkover, Complete) go red there.
//
// NOT RUN LOCALLY (AGENTS.md: e2e is CI's job); its covering specs are e2e/walkthrough/withdrawn-entrant-organiser.spec.ts, e2e/bracket-finish.spec.ts,
// e2e/hub-knockout.spec.ts and e2e/mobile/public-pages.spec.ts. The hub banner (`mh-knockout-vacant-*`) and the live page's vacant title (`division-title-vacant`) are asserted where the
// screens are driven: the "vacant: both finalists withdraw ..." test of the public describe below (live page + hub read), and Task 15's "Row8 Vacant" journey (banner present, then gone on Reinstate); the
// pictures are the screens batch's (T29, Task 16 fix wave A2: closed by those assertions, nothing owed here).
test.describe("X-CH-9 both finalists withdraw: the title is vacant, and Reinstate brings the final back", () => {
  row("bothOut", "X-CH-9 both finalists withdraw: the title is vacant, and Reinstate brings the final back");
  test("both out before the grand final: a stored double walkover, Complete ends the stage, nobody is first and both finalists are 2nd; Reinstate reopens the final", async ({
    request,
  }) => {
    test.setTimeout(budget(0, 200));
    const comp = await newCompetition(request, "W6 B vacant", "public");
    const de = await deDivision(request, comp.id, "Vacant4", 4, { start: true, stageConfig: { bracketReset: true } });
    const isFinalOrReset = (l: Fx) => l.ext_key === "gf" || l.ext_key === "gf-reset";
    for (let pass = 0; pass < 20; pass++) {
      const next = (await de.rows()).find((l) => playable(l) && !isFinalOrReset(l));
      if (next === undefined) break;
      await homeWins(request, next.id);
    }
    const rows = await de.rows();
    const winnerOf = (l: Fx | undefined) => (l?.outcome as { winner?: string } | null | undefined)?.winner;
    const laneFinal = (prefix: string) =>
      rows.filter((l) => l.ext_key?.startsWith(prefix)).sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0];
    const wb = winnerOf(laneFinal("wb-"));
    const lb = winnerOf(laneFinal("lb-"));
    expect([typeof wb, typeof lb], "premise: both lanes' last lines are decided").toEqual(["string", "string"]);
    expect(wb, "premise: two different finalists").not.toBe(lb);
    expect(playable(rows.find((l) => l.ext_key === "gf")!), "premise: the grand final is seated and waiting").toBe(true);

    // both finalists withdraw, through the organiser's Withdraw door
    for (const id of [wb!, lb!]) {
      const out = await apiJson(request, `/api/v1/entrants/${id}/withdraw`, "POST");
      expect(out.status, JSON.stringify(out.error)).toBe(200);
    }
    const after = await de.rows();
    const gf = after.find((l) => l.ext_key === "gf")!;
    expect([gf.status, gf.outcome], "the grand final is the stored double walkover").toEqual(["forfeited", { kind: "double_walkover" }]);
    const reset = after.find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, reset.outcome ?? null, reset.home_entrant_id, reset.away_entrant_id], "the reset behind it is the stored void line").toEqual(["abandoned", null, null, null]);

    const done = await apiJson<{ completed: boolean }>(request, `/api/v1/stages/${de.stageId}/complete`, "POST");
    expect([done.status, done.data?.completed], JSON.stringify(done.error)).toEqual([200, true]);

    // the places: the rulebook's vacant title over the two finalists, the two others by their exit round
    const exits = after
      .filter((l) => /^lb-r\d+-i\d+$/.test(l.ext_key ?? "") && l.status === "decided")
      .map((l) => ({ entrantId: (l.outcome as { loser: string }).loser, lbRound: Number(/^lb-r(\d+)-/.exec(l.ext_key!)![1]) + 1 }));
    const want = new Map(placesRB6({ title: { kind: "vacant", finalists: [wb!, lb!] }, exits }));
    expect(want.size, "the rulebook placed all four").toBe(4);
    expect([want.get(wb!), want.get(lb!)], "oracle: both finalists are 2nd").toEqual([2, 2]);
    expect([...want.values()].includes(1), "oracle: nobody is first").toBe(false);
    const table = await apiJson<{ rows: Row[] }>(request, `/api/v1/stages/${de.stageId}/standings`);
    expect(table.status, JSON.stringify(table.error)).toBe(200);
    let checked = 0;
    for (const r of table.data!.rows) {
      expect(r.rank, `${r.entrantId} keeps the rulebook's place`).toBe(want.get(r.entrantId));
      checked++;
    }
    expect(checked, "every entrant was compared").toBe(4);

    // Reinstate the first finalist: a walkover to them (champion), the stage stays complete
    const back1 = await apiJson(request, `/api/v1/entrants/${wb}`, "PATCH", { status: "registered" });
    expect(back1.status, JSON.stringify(back1.error)).toBe(200);
    const one = (await de.rows()).find((l) => l.ext_key === "gf")!;
    expect([one.status, (one.outcome as { winner?: string; reason?: string } | null)?.winner, (one.outcome as { reason?: string } | null)?.reason], "a walkover to the finalist who is back").toEqual([
      "forfeited",
      wb,
      "withdrew",
    ]);
    // Reinstate the second: the grand final is open again, and the stage with it
    const back2 = await apiJson(request, `/api/v1/entrants/${lb}`, "PATCH", { status: "registered" });
    expect(back2.status, JSON.stringify(back2.error)).toBe(200);
    const both = (await de.rows()).find((l) => l.ext_key === "gf")!;
    expect([both.status, both.outcome ?? null], "the grand final is open again").toEqual(["scheduled", null]);
    expect([both.home_entrant_id, both.away_entrant_id].sort(), "both finalists seated again").toEqual([wb, lb].sort());
    expect(await de.stageStatus(), "the stage is running again").toBe("active");
  });
});

// W6 double elimination, app PR B, Task 6 (X-CH-9, X-DE-11; RB6-G6, G7, G11; owner ruling 293). The PUBLIC champion reads the reset row the product STORED
// (`settleReset`: owed = both finalists seated, void line = abandoned with no seat, "if needed" = unseated), never GF1's seat order. Driven over the real
// HTTP API of a signed-in organiser, read back from the two public surfaces that crown a bracket: the hub's knockout view (`.../hub`, its
// `championFixtureId` and `title`) and the live division page (`division-title-champion` / `division-title-vacant`, the same `divisionTitle`).
//
// EXPECTED VALUES. Who crowned is read off the stored finals' own rows (the lanes' last lines name the two finalists; the fixture ids are found by `ext_key`),
// never by which seat is home; the vacant title is the case the live page withheld on the old product (its reader saw the stored void line as an unplayed
// reset). The swapped-seat grand final and the joint ruling cannot be reached from the API (the generator seats the winners' champion home; the joint
// door is Task 8), so they are pinned where a database runs them: `champion-double-elim.test.ts` and `champion.test.ts`.
//
// NOT RUN LOCALLY (AGENTS.md: e2e is CI's job); its covering specs are e2e/hub-knockout.spec.ts, e2e/public-dashboards.spec.ts, e2e/bracket-finish.spec.ts,
// e2e/mobile/public-pages.spec.ts and e2e/walkthrough/w6-double-elim-organiser.spec.ts. Visual: deferred to PR B's screen batch (no screenshots here).
test.describe("X-CH-9 the public page crowns off the stored reset, not off GF1's seats", () => {
  type HubKnockout = { stageId: string; championFixtureId: string | null; title: { kind: string; champion?: string } | null; rounds: { fixtureIds: string[] }[] };

  async function publicRun(request: Parameters<typeof newCompetition>[0], label: string) {
    const comp = await newCompetition(request, `W6 B public ${label}`, "public");
    const de = await deDivision(request, comp.id, label, 4, { start: true, stageConfig: { bracketReset: true } });
    const isFinalOrReset = (l: Fx) => l.ext_key === "gf" || l.ext_key === "gf-reset";
    for (let pass = 0; pass < 20; pass++) {
      const next = (await de.rows()).find((l) => playable(l) && !isFinalOrReset(l));
      if (next === undefined) break;
      await homeWins(request, next.id);
    }
    const rows = await de.rows();
    const winnerOf = (l: Fx | undefined) => (l?.outcome as { winner?: string } | null | undefined)?.winner;
    const laneFinal = (prefix: string) =>
      rows.filter((l) => l.ext_key?.startsWith(prefix)).sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0];
    const wb = winnerOf(laneFinal("wb-"));
    const lb = winnerOf(laneFinal("lb-"));
    expect([typeof wb, typeof lb], "premise: both lanes' last lines are decided").toEqual(["string", "string"]);
    expect(wb, "premise: two different finalists").not.toBe(lb);
    const gf = rows.find((l) => l.ext_key === "gf")!;
    expect(playable(gf), "premise: the grand final is seated and waiting").toBe(true);
    const [, orgSlug, compSlug, divSlug] = /^\/o\/([^/]+)\/c\/([^/]+)\/d\/([^/]+)/.exec(await divisionPath(request, de.divisionId))!;
    const hub = async (): Promise<HubKnockout | undefined> => {
      const res = await apiJson<{ knockouts?: HubKnockout[] }>(request, `/api/v1/public/orgs/${orgSlug}/competitions/${compSlug}/hub`);
      expect(res.status, JSON.stringify(res.error)).toBe(200);
      return res.data?.knockouts?.find((k) => k.stageId === de.stageId);
    };
    const nameOf = async (entrantId: string) => (await de.entrants()).find((e) => e.id === entrantId)!.display_name;
    return { de, wb: wb!, lb: lb!, gf, orgSlug, compSlug, divSlug, hub, nameOf };
  }

  test("earned: the losers' champion wins GF1 - no champion on the hub or the live page until the reset is played, then the reset's winner", async ({ page, request }) => {
    test.setTimeout(budget(3, 200));
    const r = await publicRun(request, "PubEarned");
    await homeWins(request, r.gf.id, r.gf.home_entrant_id === r.lb);
    const reset = (await r.de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, [reset.home_entrant_id, reset.away_entrant_id].sort()], "premise: the reset is owed and seated").toEqual(["scheduled", [r.lb, r.wb].sort()]);

    const before = await r.hub();
    expect(before, "the hub draws this bracket").toBeDefined();
    expect([before!.championFixtureId, before!.title], "nobody is crowned while the earned reset is unplayed").toEqual([null, null]);
    expect(before!.rounds.some((rd) => rd.fixtureIds.includes(reset.id)), "and the reset is on the rail, the round still to play").toBe(true);
    await page.goto(`/live/${r.orgSlug}/${r.compSlug}/${r.divSlug}`);
    await expect(page.getByTestId("division-title-champion")).toHaveCount(0);
    await expect(page.getByTestId("division-title-vacant")).toHaveCount(0);

    await homeWins(request, reset.id);
    expect((await apiJson<{ completed: boolean }>(request, `/api/v1/stages/${r.de.stageId}/complete`, "POST")).data?.completed).toBe(true);
    const played = (await r.de.rows()).find((l) => l.ext_key === "gf-reset")!;
    const champion = (played.outcome as { winner?: string }).winner!;
    await expect
      .poll(async () => (await r.hub())?.championFixtureId, { timeout: 30_000, message: "the hub crowns the reset's own fixture" })
      .toBe(reset.id);
    expect((await r.hub())!.title).toEqual({ kind: "champion", champion });
    await expect
      .poll(async () => {
        await page.goto(`/live/${r.orgSlug}/${r.compSlug}/${r.divSlug}`);
        return page.getByTestId("division-title-champion").count();
      }, { timeout: 30_000, message: "the champion banner on the live page" })
      .toBe(1);
    await expect(page.getByTestId("division-title-champion")).toContainText(await r.nameOf(champion));
  });

  test("not needed: the winners' champion wins GF1 - the hub and the live page crown GF1's winner and the void reset is not on the rail", async ({ page, request }) => {
    test.setTimeout(budget(2, 160));
    const r = await publicRun(request, "PubNotNeeded");
    await homeWins(request, r.gf.id, r.gf.home_entrant_id === r.wb);
    const reset = (await r.de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, reset.outcome ?? null, reset.home_entrant_id, reset.away_entrant_id], "premise: the stored void line").toEqual(["abandoned", null, null, null]);
    expect((await apiJson<{ completed: boolean }>(request, `/api/v1/stages/${r.de.stageId}/complete`, "POST")).data?.completed).toBe(true);

    await expect
      .poll(async () => (await r.hub())?.championFixtureId, { timeout: 30_000, message: "the hub crowns GF1's own fixture" })
      .toBe(r.gf.id);
    const crowned = (await r.hub())!;
    expect(crowned.title).toEqual({ kind: "champion", champion: r.wb });
    expect(crowned.rounds.some((rd) => rd.fixtureIds.includes(reset.id)), "the void reset is no round of the rail").toBe(false);
    await expect
      .poll(async () => {
        await page.goto(`/live/${r.orgSlug}/${r.compSlug}/${r.divSlug}`);
        return page.getByTestId("division-title-champion").count();
      }, { timeout: 30_000, message: "the champion banner on the live page" })
      .toBe(1);
    await expect(page.getByTestId("division-title-champion")).toContainText(await r.nameOf(r.wb));
  });

  test("vacant: both finalists withdraw before the grand final - the live page says the title is vacant (it withheld it behind the stored void reset) and the hub agrees", async ({ page, request }) => {
    test.setTimeout(budget(2, 200));
    const r = await publicRun(request, "PubVacant");
    for (const id of [r.wb, r.lb]) {
      const out = await apiJson(request, `/api/v1/entrants/${id}/withdraw`, "POST");
      expect(out.status, JSON.stringify(out.error)).toBe(200);
    }
    const rows = await r.de.rows();
    expect([rows.find((l) => l.ext_key === "gf")!.status, rows.find((l) => l.ext_key === "gf-reset")!.status], "premise: the stored double walkover and the void reset").toEqual(["forfeited", "abandoned"]);
    expect((await apiJson<{ completed: boolean }>(request, `/api/v1/stages/${r.de.stageId}/complete`, "POST")).data?.completed).toBe(true);

    await expect
      .poll(async () => (await r.hub())?.title?.kind, { timeout: 30_000, message: "the hub reads the title as vacant" })
      .toBe("vacant");
    await expect
      .poll(async () => {
        await page.goto(`/live/${r.orgSlug}/${r.compSlug}/${r.divSlug}`);
        return page.getByTestId("division-title-vacant").count();
      }, { timeout: 30_000, message: "the vacant banner on the live page" })
      .toBe(1);
    await expect(page.getByTestId("division-title-champion")).toHaveCount(0);
  });
});

test.describe("X-DE-12 an earned reset cannot be voided", () => {
  test("the console's Abandon on the owed reset is refused with the named reason on the screen; nothing is written, and a walkover still settles it", async ({ page, request }) => {
    test.setTimeout(budget(2, 140));
    const { de, wb, lb, gf } = await toGrandFinal(request, "Voided");
    await homeWins(request, gf.id, gf.home_entrant_id === lb);
    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, [reset.home_entrant_id, reset.away_entrant_id].sort()], "premise: the reset is owed and seated").toEqual(["scheduled", [lb, wb].sort()]);

    // The console offers Abandon once the match has started: Start it through the event route, then ask the console to abandon it.
    const tip = async () => (await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${reset.id}/state`)).data!.last_seq;
    const started = await apiJson(request, `/api/v1/fixtures/${reset.id}/events`, "POST", { expected_seq: await tip(), type: "core.start", payload: {} });
    expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);
    const before = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect(before.status, "premise: the reset is in play").toBe("in_play");

    await page.goto(await fixturePath(request, reset.id));
    await dismissCookieBanner(page);
    await openMatchActions(page);
    await page.getByRole("button", { name: say("score.abandon"), exact: true }).click({ timeout: 20_000 });
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog.locator('input[name="reason"]').fill("rain");
    // The prompt's own submit, by its testid (`score-prompt-submit`): a button NAMED "Apply" is the dictionary's word and the first thing a copy edit moves.
    await dialog.getByTestId("score-prompt-submit").click();

    // The desk says WHY, in the reader's words (the dictionary's sentence, never the server's code or a generic failure).
    await expect(page.getByText(say("doubleElim.refusal.RESET_OWED_NEEDS_A_RESULT"), { exact: true })).toBeVisible({ timeout: 15_000 });
    const after = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([after.status, after.outcome, after.home_entrant_id, after.away_entrant_id], "nothing was written: the reset is still in play, seated").toEqual([
      "in_play",
      null,
      before.home_entrant_id,
      before.away_entrant_id,
    ]);
    const waiting = await complete(request, de.stageId);
    expect([waiting.status, waiting.data?.completed], "Complete still waits for the owed reset").toEqual([200, false]);

    // The organiser's way out: a walkover decides the reset, and the stage completes.
    const walkover = await apiJson(request, `/api/v1/fixtures/${reset.id}/events`, "POST", {
      expected_seq: await tip(),
      type: "core.forfeit",
      payload: { by: wb, reason: "walkover" },
    });
    expect(walkover.status, JSON.stringify(walkover.error)).toBeLessThan(300);
    const done = await complete(request, de.stageId);
    expect([done.status, done.data?.completed], JSON.stringify(done.error)).toEqual([200, true]);
  });
});

// W6 double elimination, app PR B, Task 8 (X-CH-10 <- RB6-C5; owner rulings 267, 305(b)). Rain stops the deciding match: the organiser rules JOINT WINNERS on a double
// elimination's grand final (GF1) while the reset is not owed - and on the reset itself once the losers' champion has earned it. Driven through the console (the Match
// actions panel, the confirm sheet, the Undo) and read back from the API, the standings and the live page. Not run locally (AGENTS.md: e2e is CI's job); its covering
// specs are e2e/w4-knockout-app-b.spec.ts, e2e/walkthrough/w4-final-stages.spec.ts and e2e/mobile/match-surfaces.spec.ts.
//
// EXPECTED VALUES. Every place is the REFERENCE's (`placesRB6`, a joint title) over the exits read from the stored losers'-lane lines, never the product's table; the two
// finalists are read off the lanes' last lines; the confirm sentence is the dictionary's own with the two finalists' stored names (home first); what the reset holds
// after each step is the rulebook's: void and unseated while GF1 stands unsettled-or-ruled, seated and open while owed.
test.describe("X-CH-10 rain stops the grand final: joint winners", () => {
  const read = async (request: Parameters<typeof newCompetition>[0], id: string) => {
    const res = await apiJson<{ status: string; outcome: unknown; joint_winners_at: string | null; home_entrant_id: string | null; away_entrant_id: string | null }>(request, `/api/v1/fixtures/${id}`);
    expect(res.status, JSON.stringify(res.error)).toBe(200);
    return res.data!;
  };

  /** The rulebook's places for a stage whose title is the joint pair: every other entrant's place from where they went out in the losers' lane. */
  function jointPlaces(lines: readonly Fx[], winners: [string, string]): Map<string, number> {
    const exits = lines
      .filter((l) => l.status === "decided" && /^lb-r\d+-i\d+$/.test(l.ext_key ?? ""))
      .map((l) => ({ entrantId: (l.outcome as { loser: string }).loser, lbRound: Number(/^lb-r(\d+)-/.exec(l.ext_key!)![1]) + 1 }));
    return new Map(placesRB6({ title: { kind: "joint", winners }, exits }));
  }

  async function expectJointOnEverySurface(page: Page, request: Parameters<typeof newCompetition>[0], de: Awaited<ReturnType<typeof toGrandFinal>>["de"], winners: [string, string], label: string) {
    const want = jointPlaces(await de.rows(), winners);
    expect([want.get(winners[0]), want.get(winners[1])], `${label}: oracle - both finalists rank 1st`).toEqual([1, 1]);
    expect([...want.values()].filter((p) => p === 2).length, `${label}: oracle - nobody ranks 2nd`).toBe(0);
    const table = await apiJson<{ rows: Row[] }>(request, `/api/v1/stages/${de.stageId}/standings`);
    expect(table.status, JSON.stringify(table.error)).toBe(200);
    expect(table.data!.rows.length, `${label}: the standings list every entrant`).toBe(want.size);
    for (const row of table.data!.rows) expect(row.rank, `${label}: ${row.entrantId}'s place is the rulebook's`).toBe(want.get(row.entrantId));
    const [, orgSlug, compSlug, divSlug] = /^\/o\/([^/]+)\/c\/([^/]+)\/d\/([^/]+)/.exec(await divisionPath(request, de.divisionId))!;
    await expect
      .poll(
        async () => {
          await page.goto(`/live/${orgSlug}/${compSlug}/${divSlug}`);
          return page.getByTestId("division-title-joint").count();
        },
        { timeout: 30_000, message: `${label}: the live page's joint banner` },
      )
      .toBe(1);
    await expect(page.getByTestId("division-title-champion"), `${label}: no single champion beside it`).toHaveCount(0);
  }

  test("on the grand final while the reset is not owed: it is offered, declared from the console, the reset is the stored void, places and the live page read joint, and the Undo brings back 'if needed'", async ({ page, request }) => {
    test.setTimeout(budget(7, 240));
    const { de, wb, lb, gf } = await toGrandFinal(request, "JointGf");
    const resetBefore = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([resetBefore.status, resetBefore.home_entrant_id, resetBefore.away_entrant_id], "premise: the reset is 'if needed' - scheduled and unseated").toEqual(["scheduled", null, null]);

    await page.goto(await fixturePath(request, gf.id));
    await dismissCookieBanner(page);
    await openMatchActions(page);
    await expect(page.getByTestId("joint-winners-open"), "the grand final is offered the ruling").toBeVisible({ timeout: 20_000 });
    await expectNoHorizontalScroll(page);
    await page.getByTestId("joint-winners-open").click();
    const names = new Map((await de.entrants()).map((e) => [e.id, e.display_name]));
    await expect(page.getByTestId("joint-winners-confirm-text")).toHaveText(say("jointWinners.confirm", { a: names.get(gf.home_entrant_id!)!, b: names.get(gf.away_entrant_id!)! }));
    expect((await read(request, gf.id)).status, "opening the sheet writes nothing").toBe("scheduled");
    await page.getByTestId("joint-winners-confirm").click();
    await expect(page.getByTestId("joint-winners-declared")).toBeVisible({ timeout: 20_000 });

    const ruled = await read(request, gf.id);
    expect([ruled.status, ruled.outcome], "GF1 is stored decided with no result").toEqual(["decided", null]);
    expect(ruled.joint_winners_at, "the wire carries the ruling").toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, reset.outcome ?? null, reset.home_entrant_id, reset.away_entrant_id], "the reset a joint GF1 earns is the stored void line").toEqual(["abandoned", null, null, null]);
    await expect.poll(() => de.stageStatus(), { message: "the ruling completed the stage" }).toBe("complete");
    await expectJointOnEverySurface(page, request, de, [wb, lb], "declared on GF1");

    // the Undo, from a console loaded in the declared state: GF1 is open again, the reset is 'if needed' again, the stage runs again, the offer is back
    await page.goto(await fixturePath(request, gf.id));
    await expect(page.getByTestId("joint-winners-declared"), "the console loaded in the declared state").toBeVisible({ timeout: 20_000 });
    await page.getByTestId("joint-winners-undo").click();
    await expect(page.getByTestId("joint-winners-declared")).toHaveCount(0, { timeout: 20_000 });
    await openMatchActions(page);
    await expect(page.getByTestId("joint-winners-open")).toBeVisible();
    const open = await read(request, gf.id);
    expect([open.status, open.joint_winners_at], "GF1 is open again").toEqual(["scheduled", null]);
    const revived = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([revived.status, revived.home_entrant_id, revived.away_entrant_id], "the reset is 'if needed' again - scheduled, unseated").toEqual(["scheduled", null, null]);
    expect(await de.stageStatus(), "the stage runs again").toBe("active");
  });

  test("on an earned reset: GF1 (decided) is not offered it, the reset is; declared from the console it settles the stage, GF1 keeps its result, and the Undo owes the reset again", async ({ page, request }) => {
    test.setTimeout(budget(8, 260));
    const { de, wb, lb, gf } = await toGrandFinal(request, "JointReset");
    await homeWins(request, gf.id, gf.home_entrant_id === lb);
    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, [reset.home_entrant_id, reset.away_entrant_id].sort()], "premise: the reset is owed and seated").toEqual(["scheduled", [lb, wb].sort()]);

    // the reset is the deciding match now: it carries the offer (positive pair first), the decided GF1 beside it does not
    await page.goto(await fixturePath(request, reset.id));
    await dismissCookieBanner(page);
    await openMatchActions(page);
    await expect(page.getByTestId("joint-winners-open"), "the owed reset is offered the ruling").toBeVisible({ timeout: 20_000 });
    await page.goto(await fixturePath(request, gf.id));
    // a positive anchor first: `openMatchActions` swallows its own wait, so a count of 0 on a page that never rendered would pass for the wrong reason
    await expect(page.locator('[data-role="console-scoring"]'), "the decided GF1's console rendered").toBeAttached({ timeout: 20_000 });
    await openMatchActions(page);
    await expect(page.getByTestId("joint-winners-open"), "a decided GF1 is no longer offered it").toHaveCount(0);

    await page.goto(await fixturePath(request, reset.id));
    await openMatchActions(page);
    await page.getByTestId("joint-winners-open").click();
    const names = new Map((await de.entrants()).map((e) => [e.id, e.display_name]));
    await expect(page.getByTestId("joint-winners-confirm-text")).toHaveText(say("jointWinners.confirm", { a: names.get(reset.home_entrant_id!)!, b: names.get(reset.away_entrant_id!)! }));
    await page.getByTestId("joint-winners-confirm").click();
    await expect(page.getByTestId("joint-winners-declared")).toBeVisible({ timeout: 20_000 });

    const ruled = await read(request, reset.id);
    expect([ruled.status, ruled.outcome], "the reset is stored decided with no result").toEqual(["decided", null]);
    expect(ruled.joint_winners_at, "the wire carries the ruling").toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const gfNow = await read(request, gf.id);
    expect([gfNow.status, (gfNow.outcome as { winner?: string }).winner, gfNow.joint_winners_at], "GF1 keeps the losers' champion's win").toEqual(["decided", lb, null]);
    await expect.poll(() => de.stageStatus(), { message: "the ruling on the reset completed the stage" }).toBe("complete");
    await expectJointOnEverySurface(page, request, de, [wb, lb], "declared on the reset");

    // the Undo: the reset is owed and open again, seated with both finalists; the stage runs again
    await page.goto(await fixturePath(request, reset.id));
    await expect(page.getByTestId("joint-winners-declared"), "the console loaded in the declared state").toBeVisible({ timeout: 20_000 });
    await page.getByTestId("joint-winners-undo").click();
    await expect(page.getByTestId("joint-winners-declared")).toHaveCount(0, { timeout: 20_000 });
    const owedAgain = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([owedAgain.status, [owedAgain.home_entrant_id, owedAgain.away_entrant_id].sort()], "the reset is owed and seated again").toEqual(["scheduled", [lb, wb].sort()]);
    expect(await de.stageStatus(), "the stage runs again").toBe("active");
  });
});

// W6 double elimination, app PR B, Task 10 (X-DE-9 <- RB6-G1, G3; R24 picks 1 and 2, option A; owner rulings 293, 305(a)). The Grand final control - "Reset if needed |
// Single match" - in the division builder's format picker and in the double elimination's stage settings. A new double elimination opens at "Reset if needed" in
// both; the builder SENDS the organiser's choice (the seam: what the stage holds is what the control showed); a flip on the stage card adds or removes the unplayed
// reset and says the slot it released; once the first grand final has a result the control is read-only and the server refuses the flip by name.
//
// EXPECTED VALUES. Every sentence is the dictionary's (`say`); what the stage holds is read back from the API (`config.bracketReset`, the reset row's presence); the
// grand final's result is played through the real event route. The builder's half runs at desktop width; the phone widths are e2e/mobile/organiser-console.spec.ts.
test.describe("X-DE-9 the reset control opens at reset if needed and locks once the grand final is played", () => {
  row("settingChanged", "X-DE-9 the reset control opens at reset if needed and locks once the grand final is played");
  type Req = Parameters<typeof newCompetition>[0];
  const storedReset = async (request: Req, divisionId: string, stageId: string) => {
    const all = await apiJson<{ id: string; config: { bracketReset?: boolean } }[]>(request, `/api/v1/divisions/${divisionId}/stages`);
    expect(all.status, JSON.stringify(all.error)).toBe(200);
    return all.data!.find((x) => x.id === stageId)!.config.bracketReset;
  };
  const historyLength = async (request: Req, divisionId: string) => {
    const h = await apiJson<{ events: unknown[] }>(request, `/api/v1/divisions/${divisionId}/history`);
    expect(h.status, JSON.stringify(h.error)).toBe(200);
    return h.data!.events.length;
  };
  const opened = async (page: Page, request: Req, divisionId: string) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${await divisionPath(request, divisionId)}?tab=fixtures`);
    await dismissCookieBanner(page);
    const control = page.getByTestId("stage-grand-final-choice");
    await expect(control, "the stage card mounts the Grand final control for a double elimination").toBeAttached({ timeout: STEP_MS });
    await control.scrollIntoViewIfNeeded();
    return control;
  };

  test("the builder: a new double elimination opens at Reset if needed, Single match is what the stage holds after Create, and the control is not on a knockout", async ({ page, request }) => {
    test.setTimeout(budget(4, 40));
    const org = await activeOrg(page);
    const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W6 B builder ${TAG}`, visibility: "public" });
    expect(comp.status, JSON.stringify(comp.error)).toBeLessThan(300);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/o/${org.slug}/c/${comp.data!.slug}/d/new`);
    await dismissCookieBanner(page);
    const name = page.getByTestId("division-builder-name");
    await expect(name).toBeVisible({ timeout: STEP_MS });
    await name.fill(`Builder GF ${TAG}`);
    await pickBuilderSport(page, "badminton");
    await page.getByTestId("division-builder-step-format").click();
    await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "format");
    await showAllFormats(page);

    // the negative pair first: a knockout offers Third place and no Grand final
    await page.locator('label[data-template="knockout"]').click();
    await expect(page.getByTestId("third-place-choice"), "premise: a knockout shows Third place").toBeAttached();
    await expect(page.getByTestId("grand-final-choice"), "a knockout has no grand-final reset").toHaveCount(0);

    await page.locator('label[data-template="double_elim"]').click();
    const control = page.getByTestId("grand-final-choice");
    await expect(control, "a double elimination shows the Grand final control").toBeAttached();
    await control.scrollIntoViewIfNeeded();
    await expect(control, "opens at Reset if needed").toHaveAttribute("data-grand-final", "reset");
    await expect(control.getByTestId("grand-final-choice-note")).toHaveText(say("grandFinal.resetHint"));
    await control.locator('[data-grand-final-option="single"]').click();
    await expect(control).toHaveAttribute("data-grand-final", "single");
    await expect(control.getByTestId("grand-final-choice-note"), "the helper line follows the pick").toHaveText(say("grandFinal.singleHint"));
    await expectNoHorizontalScroll(page);

    await page.getByRole("button", { name: "Review", exact: true }).click();
    await page.getByRole("button", { name: /create division/i }).click();
    await page.waitForURL(/\/o\/[^/]+\/c\/[^/]+\/d\/(?!new(?:$|[/?]))[^/?]+/, { timeout: 20_000 });
    const divSlug = page.url().match(/\/d\/([^/?]+)/)![1]!;
    const divs = await apiJson<{ id: string; slug: string }[]>(request, `/api/v1/competitions/${comp.data!.id}/divisions`);
    const divisionId = divs.data!.find((d) => d.slug === divSlug)!.id;
    // The seam: what the builder SENT is what the stage holds - an explicit false, not the template's own true.
    const stages = await apiJson<{ id: string; kind: string; config: { bracketReset?: boolean } }[]>(request, `/api/v1/divisions/${divisionId}/stages`);
    const de = stages.data!.find((x) => x.kind === "double_elim")!;
    expect(de.config.bracketReset, "the builder wrote the organiser's Single match onto the stage").toBe(false);
  });

  test("the stage card: a new stage opens at Reset if needed; a flip to Single match removes the reset, names the slot it held, writes no history, and flipping back puts the row back", async ({ page, request }) => {
    test.setTimeout(budget(2, 60));
    const comp = await newCompetition(request, "W6 B control flip", "public");
    // created through the real door with NO setting: a new double elimination is stored with the reset on (Task 9), and the card must say so
    const de = await deDivision(request, comp.id, "Flip", 4, { start: true, stageConfig: {} });
    expect(await storedReset(request, de.divisionId, de.stageId), "premise: the create door wrote the default").toBe(true);
    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset");
    expect(reset, "premise: the drawn bracket holds the reset row").toBeDefined();
    // the reset holds a slot ("if needed" may, RB6-G8): the flip must say it is free again
    const placed = await apiJson(request, `/api/v1/fixtures/${reset!.id}`, "PATCH", { scheduled_at: "2030-06-01T10:00:00.000Z" });
    expect(placed.status, JSON.stringify(placed.error)).toBeLessThan(300);

    const control = await opened(page, request, de.divisionId);
    await expect(control, "opens at Reset if needed").toHaveAttribute("data-grand-final", "reset");
    await expect(control.getByTestId("stage-grand-final-choice-note")).toHaveText(say("grandFinal.resetHint"));
    await expect(control, "editable before play").not.toHaveAttribute("data-read-only", "");
    const eventsBefore = await historyLength(request, de.divisionId);

    await control.locator('[data-grand-final-option="single"]').click();
    await expect(control).toHaveAttribute("data-grand-final", "single", { timeout: STEP_MS });
    const notice = page.getByTestId("stage-grand-final-notice");
    await expect(notice, "the released slot is said once").toBeVisible({ timeout: STEP_MS });
    const prefix = say("grandFinal.released", { slot: "\u0000" }).split("\u0000")[0]!;
    await expect(notice).toContainText(prefix);
    await expect(notice, "it names the time the reset held").toContainText(/\d{2}:\d{2}/);
    await expect(notice, "and says it is placed again if the reset is turned back on").toContainText(say("grandFinal.releasedNoSlot").split(". ").at(-1)!);
    expect(await storedReset(request, de.divisionId, de.stageId)).toBe(false);
    expect((await de.rows()).find((l) => l.ext_key === "gf-reset"), "the unplayed reset row is gone").toBeUndefined();
    expect(await historyLength(request, de.divisionId), "a flip writes no ledger row: Recent edits is as it was").toBe(eventsBefore);

    await control.locator('[data-grand-final-option="reset"]').click();
    await expect(control).toHaveAttribute("data-grand-final", "reset", { timeout: STEP_MS });
    expect(await storedReset(request, de.divisionId, de.stageId)).toBe(true);
    const back = (await de.rows()).find((l) => l.ext_key === "gf-reset");
    expect([back?.status, back?.home_entrant_id, back?.away_entrant_id, back?.scheduled_at], "flipping back is the undo: an unseated, unplaced 'if needed' row").toEqual(["scheduled", null, null, null]);
    expect(await historyLength(request, de.divisionId)).toBe(eventsBefore);
    await expectNoHorizontalScroll(page);
  });

  test("once the first grand final is played the control is read-only with the owner's sentence, and the server refuses the flip by name", async ({ page, request }) => {
    test.setTimeout(budget(2, 120));
    const { de, wb, gf } = await toGrandFinal(request, "LockedCtl");
    const control0 = await opened(page, request, de.divisionId);
    await expect(control0, "premise: open while GF1 is unplayed").not.toHaveAttribute("data-read-only", "");
    await expect(control0).toHaveAttribute("data-grand-final", "reset");

    await homeWins(request, gf.id, gf.home_entrant_id === wb); // the winners' champion wins: no reset is needed, GF1 has its result
    await page.reload();
    const control = page.getByTestId("stage-grand-final-choice");
    await expect(control).toHaveAttribute("data-read-only", "", { timeout: STEP_MS });
    await expect(control.getByTestId("stage-grand-final-choice-note")).toHaveText(say("grandFinal.locked"));
    await expect(control.locator('input[type="radio"]:disabled'), "both segments inert").toHaveCount(2);
    await expect(control, "never hidden: what was chosen is still shown").toHaveAttribute("data-grand-final", "reset");
    const flip = await apiJson<unknown>(request, `/api/v1/stages/${de.stageId}`, "PATCH", { bracketReset: false });
    expect([flip.status, flip.error && (flip.error as { code?: string }).code], "the server refuses the flip by name").toEqual([422, "RESET_SETTING_LOCKED"]);
    expect(await storedReset(request, de.divisionId, de.stageId), "nothing was written").toBe(true);
    await expectNoHorizontalScroll(page);
  });
});

// W6 double elimination, app PR B, Task 11 (X-DE-11; RB6-G6, G8; R24 picks 3 and 4). The grand-final reset is told by what its stored row holds: while GF1 has no result
// it is "If needed" (a dashed tile in the organiser's, the public and the big-screen bracket, and a row reading "If needed" on the run sheet); once the winners' champion
// wins GF1 it is not needed - the run sheet's row reads "Not needed" and every bracket REMOVES it (no tile, no Reset caption); once the losers' champion wins GF1 it is owed
// and is an ordinary match everywhere. Driven in the browser over a real double elimination of four, the reset's three forms reached by playing it (never by writing a row).
//
// EXPECTED VALUES. The words are the dictionary's own (`say`), the forms are the rulebook's (the stored void line: abandoned, no outcome, nobody seated), read back from the
// rows the product stored. The sequence matters: ONE division is read as "If needed" and then, after GF1, as "Not needed" - a page that drew one marker for both fails one.
//
// Sport-free by construction (M6): the reset's three forms are told by stored columns (ext_key, status, outcome, the two seats), which no sport's rule reads and no surface here reads a sport
// field to choose, so one sport (the kit's badminton division) is the whole input space; the builders that DO take a sport sweep the registry in server/public-site/__tests__/if-needed-header.test.ts.
//
// NOT RUN LOCALLY BY DEFAULT (AGENTS.md: e2e is CI's job); the covering specs are e2e/run-sheet.spec.ts, e2e/hub-knockout.spec.ts, e2e/mobile/organiser-console.spec.ts and
// e2e/mobile/public-pages.spec.ts. The 320/768/1280 screen batch is the PR's, not this task's.
test.describe("X-DE-11 the unneeded reset is on the run sheet as \"Not needed\"", () => {
  row("notNeeded", "X-DE-11 the unneeded reset is on the run sheet as \"Not needed\"");
  row("earned", "X-DE-11 the unneeded reset is on the run sheet as \"Not needed\"");
  type Req = Parameters<typeof newCompetition>[0];
  const surfaces = async (page: Page, request: Req, divisionId: string) => {
    const path = await divisionPath(request, divisionId);
    const [, orgSlug, compSlug, divSlug] = /^\/o\/([^/]+)\/c\/([^/]+)\/d\/([^/]+)/.exec(path)!;
    return { path, live: `/live/${orgSlug}/${compSlug}/${divSlug}`, page, divisionId };
  };
  /** The organiser's run sheet and bracket, then the public bracket, then the big-screen bracket slide: what each one says about the reset right now. */
  /** `embedRows`: how many rows the embed widget must list for the reset before it is read - set by a read that comes AFTER a write to a division whose embed an earlier read already rendered (see `listedOn`).
   *  `besideId`: another match, counted on the hub's Matches tab in the same read, so a 0 for the reset is not an empty list. */
  async function read(page: Page, s: Awaited<ReturnType<typeof surfaces>>, resetNo: number, resetId: string, embedRows?: number, besideId?: string) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${s.path}?tab=fixtures`);
    await dismissCookieBanner(page);
    const row = page.locator(`[data-fixture-no="${resetNo}"]`).first();
    await expect(row, "the reset has a row on the run sheet").toBeAttached({ timeout: STEP_MS });
    const sheet = {
      voidRow: await page.locator(`[data-testid="run-sheet-void"][data-fixture-no="${resetNo}"]`).count(),
      rowText: ((await row.innerText()) ?? "").replace(/\s+/g, " "),
      roundBars: (await page.getByTestId("run-sheet-round-bar").allInnerTexts()).map((t) => t.replace(/\s+/g, " ")),
    };
    const console_ = page.getByTestId("bracket-panel-de");
    await expect(console_, "the organiser's bracket is on the page").toBeAttached({ timeout: STEP_MS });
    const organiserBracket = {
      ifNeeded: await console_.getByTestId("bracket-reset-if-needed").count(),
      voidTile: await console_.getByTestId("bracket-void-tile").count(),
      caption: await console_.getByText(say("bracket.reset"), { exact: true }).count(),
    };
    await page.goto(`${s.live}?tab=standings`);
    const tree = page.locator('[data-bracket="double-elim"]');
    await expect(tree, "the public bracket is on the page").toBeAttached({ timeout: STEP_MS });
    const publicBracket = {
      ifNeeded: await tree.getByTestId("bracket-reset-if-needed").count(),
      caption: await tree.getByText(say("bracket.reset"), { exact: true }).count(),
      treeWidth: await tree.locator("div.relative").first().evaluate((el) => (el as HTMLElement).getBoundingClientRect().width),
    };
    // Fix round 1 (I1): the hub's Matches card and Knockout rail chip, and the match page - the same reset, read as a spectator reads it. A void line has no public
    // page (a 404), so the page is read only while the reset is a match; the card and the chip are simply absent then.
    const hubBase = s.live.replace(/\/[^/]+$/, "");
    await page.goto(`${hubBase}?tab=matches`);
    await dismissCookieBanner(page);
    await expect(page.getByTestId("mh-tab-panel-matches"), "the hub's Matches tab is on the page").toBeVisible({ timeout: STEP_MS });
    const hubCard = page.getByTestId(`mh-match-${resetId}`);
    const hub = {
      card: await hubCard.count(),
      cardIfNeeded: await hubCard.getByTestId("mh-match-if-needed").count(),
      cardText: ((await hubCard.count()) > 0 ? await hubCard.first().innerText() : "").replace(/\s+/g, " "),
      beside: besideId === undefined ? 0 : await page.getByTestId(`mh-match-${besideId}`).count(),
    };
    await page.goto(`${hubBase}?tab=knockout`);
    await expect(page.getByTestId("mh-tab-panel-knockout"), "the hub's Knockout tab is on the page").toBeVisible({ timeout: STEP_MS });
    const rail = { chip: await page.getByTestId("knockout-round-if-needed").count() };
    const matchPageRes = await page.goto(`${s.live}/fixtures/${resetId}`);
    const matchPage = {
      status: matchPageRes?.status() ?? 0,
      ifNeeded: await page.getByTestId("mc-if-needed").count(),
      scheduledChip: await page.getByTestId("mc-result-chip").count(),
      h1: ((await page.locator("h1").first().innerText().catch(() => "")) ?? "").replace(/\s+/g, " "),
    };
    // Task 16 fix wave A2 (T27; T72 / I1b): the surfaces that listed the reset as an ordinary match - the public Schedule tab, the embed schedule widget, the calendar feed, the
    // fixture page's JSON-LD and the share card. Read here, beside the others, so ONE division is read as "If needed", then "Not needed" (hidden on every one), then owed.
    // One sport (this describe's badminton kit) is enough: see the describe header (M6) - the readers choose by stored columns, never by a sport field.
    //
    // THE EMBED IS NOT BUSTED BY A WRITE (fix round 2). The /live pages read through tagged caches a write busts, so the Schedule tab is true the moment after one; the embed route is plain
    // ISR (`revalidate = 30`, e2e/embed-isr.ts) - a second read of the same division's embed inside the window is the first read's render, and the first read after it is that render once
    // more while the new one is made. So a read that follows a write to a division already read (`embedRows`) re-opens the widget until it lists that many rows, for at most the window
    // plus its slack; the assertion on what it lists is unchanged, and a widget that never converges still fails it. Waiting is not weakening: the product's own cap is the wait.
    const listedOn = async (url: string, settleRows?: number) => {
      const open = async () => {
        await page.goto(url);
        await dismissCookieBanner(page);
        await expect(page.locator('a[href*="/fixtures/"]').first(), `${url}: the schedule lists its fixtures`).toBeAttached({ timeout: STEP_MS });
        return page.locator(`a[href$="/fixtures/${resetId}"]`).count();
      };
      if (settleRows === undefined) await open();
      else await expect.poll(open, { message: `${url}: the page converges on ${settleRows} row(s) for the reset within the ISR window`, timeout: EMBED_SETTLE_MS, intervals: [2_000] }).toBe(settleRows);
      const link = page.locator(`a[href$="/fixtures/${resetId}"]`);
      const rows = await link.count();
      return {
        rows,
        ifNeeded: rows > 0 ? await link.first().getByTestId("schedule-if-needed").count() : 0,
        text: rows > 0 ? (await link.first().innerText()).replace(/\s+/g, " ") : "",
      };
    };
    const schedule = await listedOn(`${s.live}?tab=schedule`);
    const embed = await listedOn(`/embed/divisions/${s.divisionId}/schedule`, embedRows);
    const icsRes = await page.request.get(`${s.live}/calendar.ics`);
    expect(icsRes.status(), "the calendar feed answers").toBe(200);
    const icsEvents = (await icsRes.text()).split("BEGIN:VEVENT").slice(1);
    const icsMine = icsEvents.find((e) => e.includes(`UID:${resetId}@`));
    const calendar = { events: icsEvents.length, present: icsMine !== undefined, summary: /\r?\nSUMMARY:([^\r\n]*)/.exec(icsMine ?? "")?.[1] ?? "" };
    // The share card is the fixture page's own og:image (Next serves it behind a hashed path, so the URL is READ off the page's meta tag, never typed - the way e2e/seo-meta.spec.ts does);
    // the poster is a fixed route. A void reset has no page, so both read 404 / null there (and nothing below asserts them).
    const cardOf = async (url: string | null) => {
      if (url === null) return null;
      const res = await page.request.get(url);
      return { status: res.status(), type: res.headers()["content-type"] ?? "", bytes: (await res.body()).length };
    };
    const pageRes = await page.request.get(`${s.live}/fixtures/${resetId}`);
    const html = pageRes.status() === 200 ? await pageRes.text() : "";
    const ogUrl = (/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/.exec(html) ?? /<meta[^>]+content="([^"]+)"[^>]+property="og:image"/.exec(html))?.[1];
    const ogPath = ogUrl === undefined ? null : ((u) => u.pathname + u.search)(new URL(ogUrl.replace(/&amp;/g, "&"), pageRes.url()));
    const share = { og: await cardOf(ogPath), poster: await cardOf(pageRes.status() === 200 ? `${s.live}/fixtures/${resetId}/poster.png` : null) };
    await page.goto(`${s.live}/fixtures/${resetId}`);
    const jsonLdText = await page.locator('script[type="application/ld+json"]').first().textContent({ timeout: 5_000 }).catch(() => null);
    const jsonLd = jsonLdText === null ? null : (JSON.parse(jsonLdText) as { name: string; homeTeam?: { name: string }; awayTeam?: { name: string } });
    // The big screen is the hall TV's channel (hall TV slideshow, Task 9), read at a TV's size only. Its bracket scene is stepped to with
    // the arrow key and read in ONE evaluate (the rotation can turn between two locator reads). The reset's tile is the dashed one
    // (`slide-reset-if-needed`); its caption is the "Reset" word standing over the tile (or over its column, on a lane's screen).
    await page.setViewportSize(TV_VIEWPORT);
    await page.goto(`${s.live}/present`);
    await dismissCookieBanner(page);
    await onAir(page);
    const resetWord = say("bracket.reset");
    const resetOnAir = () =>
      page.evaluate((word) => {
        const turn = document.querySelector('[data-testid="tvc-turn"]');
        const kind = document.querySelector('[data-testid="tvc-frame"]')?.getAttribute("data-kind") ?? "";
        const leaves = [...(turn?.querySelectorAll("span, div, h2") ?? [])].filter((x) => x.children.length === 0 && x.textContent?.trim() === word);
        return { kind, ifNeeded: turn?.querySelectorAll('[data-testid="slide-reset-if-needed"]').length ?? 0, caption: leaves.length };
      }, resetWord);
    const onSlide = await stepUntil(page, async () => (await resetOnAir()).kind === "bracket", 14);
    expect(onSlide, "premise: the big screen has a bracket scene").toBe(true);
    const { ifNeeded, caption } = await resetOnAir();
    const slide = { ifNeeded, caption };
    // "Coming up" is another scene of the same deck: walk the cycle round and count the row that reads the word (the reset's row, never a slot label).
    let comingUp = 0;
    const turns = await walkCycle(page, async () => {
      comingUp += await page.getByTestId("tvc-turn").getByTestId("slide-row-if-needed").count();
    }, 14);
    expect(turns.length, `anti-vacuity: the cycle was walked (${await sceneKind(page)})`).toBeGreaterThan(0);
    return { sheet, organiserBracket, publicBracket, slide, hub, rail, matchPage, comingUp, schedule, embed, calendar, share, jsonLd };
  }

  test("if needed, then not needed: ONE division reads \"If needed\" before GF1 and \"Not needed\" after it, and every bracket removes the reset", async ({ page, request }) => {
    test.setTimeout(budget(8 + 2 * 6 + 1, 80) + EMBED_SETTLE_MS); // + the one wait the embed's ISR window can ask of the `after` read
    const { de, wb, gf } = await toGrandFinal(request, "T11 Sequence");
    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, reset.outcome ?? null, reset.home_entrant_id, reset.away_entrant_id], "premise: the reset is 'if needed' - scheduled, nobody seated").toEqual(["scheduled", null, null, null]);
    const s = await surfaces(page, request, de.divisionId);

    const before = await read(page, s, reset.fixture_no, reset.id, undefined, gf.id);
    expect(before.sheet.voidRow, "'if needed' is an ordinary row, not the muted void row").toBe(0);
    expect(before.sheet.rowText, "the run sheet row reads 'If needed'").toContain(say("fixture.status.ifNeeded"));
    expect(before.sheet.rowText, "and no longer 'Awaiting draw'").not.toContain(say("runsheet.sub.awaitingDraw"));
    expect(before.sheet.roundBars.some((t) => t.includes(say("fixture.status.notNeeded"))), "no round bar says 'Not needed' yet").toBe(false);
    expect([before.organiserBracket.ifNeeded, before.organiserBracket.voidTile, before.organiserBracket.caption], "the organiser's bracket: the dashed tile under the Reset caption").toEqual([1, 0, 1]);
    expect([before.publicBracket.ifNeeded, before.publicBracket.caption], "the public bracket: the dashed card under the Reset caption").toEqual([1, 1]);
    expect([before.slide.ifNeeded, before.slide.caption], "the big screen: the dashed tile under the Reset caption").toEqual([1, 1]);
    // Fix round 1 (I1): every OTHER public surface says the word too, never the two slot labels of a match that may not be played.
    // #142: with no time and nobody seated the hub's Matches tab does not list it (with a time it does: below).
    expect([before.hub.card, before.hub.cardIfNeeded, before.hub.beside], "an untimed, unseated reset is left off Upcoming; the seated grand final beside it is listed").toEqual([0, 0, 1]);
    expect(before.rail.chip, "the hub's Knockout rail chip reads 'If needed' (once)").toBe(1);
    expect([before.matchPage.status, before.matchPage.ifNeeded, before.matchPage.scheduledChip], "the match page reads 'If needed' and has no 'Scheduled' chip").toEqual([200, 1, 0]);
    // Given a time, the hub lists it and its card says the word. The time comes off again, so the later reads see the line the product made.
    const at = (scheduled_at: string | null) => apiJson(request, `/api/v1/fixtures/${reset.id}`, "PATCH", { scheduled_at });
    expect((await at("2030-06-01T10:00:00.000Z")).status, "the reset takes a time").toBeLessThan(300);
    await page.goto(`${s.live.replace(/\/[^/]+$/, "")}?tab=matches`);
    const timedCard = page.getByTestId(`mh-match-${reset.id}`);
    await expect(timedCard.getByTestId("mh-match-if-needed"), "the hub's Matches card reads 'If needed'").toHaveCount(1, { timeout: STEP_MS });
    await expect(timedCard, "and no slot label on it").not.toContainText(/Winner of|Loser of/);
    expect((await at(null)).status, "and gives it back").toBeLessThan(300);
    expect(before.matchPage.h1, "its title is the word, not the two slot labels").toContain(publicDict["matchCentre.status.ifNeeded"]!);
    expect(before.comingUp, "the big screen's 'Coming up' row reads 'If needed'").toBeGreaterThanOrEqual(1);
    // Task 16 fix wave A2 (T72 / I1b): the public Schedule tab, the embed widget, the calendar, the JSON-LD and the share card say the word too.
    for (const [name, listed] of [["the public Schedule tab", before.schedule], ["the embed schedule widget", before.embed]] as const) {
      expect([listed.rows, listed.ifNeeded], `${name}: the reset is one row reading the word`).toEqual([1, 1]);
      expect(listed.text, `${name}: the public dictionary's word`).toContain(publicDict["matchCentre.status.ifNeeded"]!);
      expect(listed.text, `${name}: and no slot label`).not.toMatch(/Winner of|Loser of/);
    }
    expect(before.calendar.events, "anti-vacuity: the calendar holds events").toBeGreaterThan(0);
    expect(before.calendar.present, "the calendar lists the reset").toBe(true);
    expect(before.calendar.summary, "its SUMMARY is the word, not the two slot labels").toContain(say("fixture.status.ifNeeded"));
    expect(before.calendar.summary).not.toMatch(/Winner of|Loser of/);
    expect(before.jsonLd, "the fixture page carries its SportsEvent JSON-LD").not.toBeNull();
    expect(before.jsonLd!.name, "a crawler reads the word").toContain(say("fixture.status.ifNeeded"));
    expect(before.jsonLd!.name).not.toMatch(/Winner of|Loser of/);
    expect([before.jsonLd!.homeTeam, before.jsonLd!.awayTeam], "and no team: the two sides are slot labels").toEqual([undefined, undefined]);
    for (const [leaf, card] of [["the og:image", before.share.og], ["the poster", before.share.poster]] as const) {
      expect(card, `${leaf}: the page names it and it answers`).not.toBeNull();
      expect([card!.status, card!.type.startsWith("image/"), card!.bytes > 5_000], `${leaf}: a real picture`).toEqual([200, true, true]);
    }

    await homeWins(request, gf.id, gf.home_entrant_id === wb); // the winners' champion wins GF1: the reset is not needed
    const stored = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([stored.status, stored.outcome ?? null, stored.home_entrant_id, stored.away_entrant_id], "premise: the stored void line").toEqual(["abandoned", null, null, null]);

    // The embed was rendered by the `before` read of this same division: it lists no row for the reset only once its ISR window has turned over (`listedOn`).
    const after = await read(page, s, reset.fixture_no, reset.id, 0);
    expect(after.sheet.voidRow, "the unneeded reset is the muted void row").toBe(1);
    expect(after.sheet.rowText, "it reads 'Not needed'").toContain(say("fixture.status.notNeeded"));
    expect(after.sheet.rowText, "never the draw-dead line's sentence").not.toContain(say("schedule.voidLine"));
    expect(after.sheet.rowText, "never 'abandoned'").not.toMatch(/abandoned/i);
    expect(after.sheet.roundBars.some((t) => t.includes(say("fixture.status.notNeeded"))), "its round's bar says 'Not needed'").toBe(true);
    expect([after.organiserBracket.ifNeeded, after.organiserBracket.voidTile, after.organiserBracket.caption], "the organiser's bracket: no tile, no 'No match' tile, no Reset caption").toEqual([0, 0, 0]);
    expect([after.publicBracket.ifNeeded, after.publicBracket.caption], "the public bracket: no card, no Reset caption").toEqual([0, 0]);
    expect(after.publicBracket.treeWidth, "and the reserved column is gone: the tree is narrower").toBeLessThan(before.publicBracket.treeWidth);
    expect([after.slide.ifNeeded, after.slide.caption], "the big screen: no tile, no Reset caption").toEqual([0, 0]);
    expect([after.hub.card, after.hub.cardIfNeeded, after.rail.chip, after.comingUp], "no card, no chip, no 'Coming up' row once it is not needed").toEqual([0, 0, 0, 0]);
    expect(after.matchPage.status, "and its direct URL is the void line's 404").toBe(404);
    // Task 16 fix wave A2 (T27): hidden on the public Schedule tab and the embed widget (the same filter as every other public surface), and no event in the calendar - while the rest of
    // each is still listed (anti-vacuity: an empty page would also read "no row").
    expect([after.schedule.rows, after.embed.rows], "no row on the public Schedule tab or the embed widget once it is not needed").toEqual([0, 0]);
    expect(after.calendar.events, "anti-vacuity: the calendar still holds the real matches").toBeGreaterThan(0);
    expect(after.calendar.present, "and no event for the void reset").toBe(false);
    expect(after.jsonLd, "no fixture page, so no JSON-LD").toBeNull();
  });

  test("owed: the losers' champion wins GF1 - the reset is an ordinary match on every surface, neither word and no dashed tile", async ({ page, request }) => {
    test.setTimeout(budget(4 + 6, 80));
    const { de, lb, gf } = await toGrandFinal(request, "T11 Owed");
    await homeWins(request, gf.id, gf.home_entrant_id === lb);
    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, [reset.home_entrant_id, reset.away_entrant_id].every((x) => x !== null)], "premise: the reset is owed - scheduled and seated").toEqual(["scheduled", true]);
    const s = await surfaces(page, request, de.divisionId);

    const owed = await read(page, s, reset.fixture_no, reset.id);
    expect(owed.sheet.voidRow, "an owed reset is not the void row").toBe(0);
    expect(owed.sheet.rowText).not.toContain(say("fixture.status.ifNeeded"));
    expect(owed.sheet.rowText).not.toContain(say("fixture.status.notNeeded"));
    for (const name of await de.entrants().then((es) => es.filter((e) => [reset.home_entrant_id, reset.away_entrant_id].includes(e.id)).map((e) => e.display_name))) {
      expect(owed.sheet.rowText, "both finalists are named on its row").toContain(name);
    }
    expect([owed.organiserBracket.ifNeeded, owed.organiserBracket.voidTile, owed.organiserBracket.caption], "the organiser's bracket: an ordinary tile under the Reset caption").toEqual([0, 0, 1]);
    expect([owed.publicBracket.ifNeeded, owed.publicBracket.caption], "the public bracket: an ordinary card under the Reset caption").toEqual([0, 1]);
    expect([owed.slide.ifNeeded, owed.slide.caption], "the big screen: an ordinary tile under the Reset caption").toEqual([0, 1]);
    expect([owed.hub.card, owed.hub.cardIfNeeded, owed.rail.chip, owed.comingUp], "the hub's card is ordinary and no chip or 'Coming up' row reads the word").toEqual([1, 0, 0, 0]);
    expect([owed.matchPage.status, owed.matchPage.ifNeeded, owed.matchPage.scheduledChip], "the match page is an ordinary scheduled match").toEqual([200, 0, 1]);
    // Task 16 fix wave A2 (T72 / I1b): an owed reset is an ordinary row, event and page again - neither word, both finalists named.
    for (const [name, listed] of [["the public Schedule tab", owed.schedule], ["the embed schedule widget", owed.embed]] as const) {
      expect([listed.rows, listed.ifNeeded], `${name}: one row, and not the word's`).toEqual([1, 0]);
      expect(listed.text, `${name}: no word`).not.toContain(publicDict["matchCentre.status.ifNeeded"]!);
    }
    expect([owed.calendar.present, owed.calendar.summary.includes(say("fixture.status.ifNeeded"))], "the calendar lists it, and not as the word").toEqual([true, false]);
    expect(owed.jsonLd!.name, "the JSON-LD is named by its two entrants").not.toContain(say("fixture.status.ifNeeded"));
    expect([typeof owed.jsonLd!.homeTeam?.name, typeof owed.jsonLd!.awayTeam?.name], "and names both teams").toEqual(["string", "string"]);
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// W6 double elimination, app PR B, Task 15 - the design's eight e2e rows, made whole (design section 6.3 "Full e2e on the row"; owner rulings 293, 294, 296, 299, 301, 305, 306).
// Everything below runs with the grand-final reset ON (the product's default for a new double elimination): the kit's `bracketReset: false` pin belongs to the single match's older
// journeys. Each row is driven through the desk (the run sheet, the stage card's controls, the console's dialogs, the entrants form) and read back from the rows the product STORED; every
// sentence is the dictionary's (`say`) and every dead line, bye and mark is the REFERENCE's (`deadOf`, `frameOf`, `byeRowsOf`), never typed.
//
// BADMINTON ONLY, one reason: the drops, byes, dead lines and the reset are the double elimination's own, drawn by the bracket layer whatever the sport, and the sport only supplies the
// score payload - `homeWins` speaks badminton's (the kit's one scorer), so a single sport proves the format and a sport sweep would re-prove the scorer.
//
// SERIAL OR NOT. No describe shares state: each test builds its own competition over the v1 API (REACHES), so the file stays in the default parallel project and NO describe is serial.
// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
type Req15 = Parameters<typeof newCompetition>[0];
const byKey = (rows: Fx[], key: string): Fx => {
  const f = rows.find((r) => r.ext_key === key);
  expect(f, `premise: the stage holds ${key}`).toBeDefined();
  return f!;
};
const seatsOf = (f: Fx | undefined): string[] => [f?.home_entrant_id, f?.away_entrant_id].filter((x): x is string => typeof x === "string").sort();
const slotOf = (f: Fx | undefined) => ({ at: f?.scheduled_at ? new Date(f.scheduled_at).toISOString() : null, court: f?.court_id ?? null });
const nameById = async (de: { entrants: () => Promise<{ id: string; display_name: string }[]> }, id: string) => (await de.entrants()).find((e) => e.id === id)!.display_name;
const slugsOf = async (request: Req15, divisionId: string) => {
  const [, orgSlug, compSlug, divSlug] = /^\/o\/([^/]+)\/c\/([^/]+)\/d\/([^/]+)/.exec(await divisionPath(request, divisionId))!;
  return { orgSlug, compSlug, divSlug, live: `/live/${orgSlug}/${compSlug}/${divSlug}`, hub: `/live/${orgSlug}/${compSlug}` };
};
const runSheetRow = (page: Page, f: Fx) => page.locator(`li[data-fixture-no="${f.fixture_no}"]`);
const roundBarOf = (page: Page, round: string) => page.getByTestId("run-sheet-round-bar").filter({ hasText: round });
/** The organiser's Rebuild, from the roster-drift banner and its confirmation. */
async function rebuildOnTheDesk(page: Page): Promise<void> {
  const banner = page.getByTestId("roster-drift-banner");
  await expect(banner, "the desk says the fixtures no longer match the roster").toBeVisible({ timeout: STEP_MS });
  await banner.getByTestId("roster-drift-rebuild").click();
  const dialog = page.getByRole("alertdialog", { name: say("progression.rosterDrift.confirmTitle") });
  await expect(dialog).toBeVisible({ timeout: STEP_MS });
  await dialog.getByRole("button", { name: say("progression.rosterDrift.confirmLabel") }).click();
}
/** The Rebuild notice's three counts, as the desk printed them. */
async function rebuildSlotsNotice(page: Page): Promise<{ kept: number; freed: number; unscheduled: number }> {
  const template = say("progression.rosterDrift.rebuiltSlots", { kept: "\u0001", freed: "\u0002", unscheduled: "\u0003" });
  const pattern = new RegExp(template.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("\u0001", "(\\d+)").replace("\u0002", "(\\d+)").replace("\u0003", "(\\d+)"));
  const text = (await page.getByText(pattern).first().innerText({ timeout: STEP_MS })).replace(/\s+/g, " ");
  const m = pattern.exec(text);
  expect(m, `the desk's Rebuild notice (${text})`).not.toBeNull();
  return { kept: Number(m![1]), freed: Number(m![2]), unscheduled: Number(m![3]) };
}

// ── Row 1: the reset earned and played ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// T5 proves the stored rows over the API and T11 reads the owed reset on every surface BEFORE it is played; this is the rest of the row, through the desk: the owed reset is one ordinary
// round bar and row, it is played, the organiser's own Complete ends the stage, and ONE champion - the reset's winner, never GF1's - stands on the desk, the hub's rail and the live page.
test.describe("W6 B row 1: the reset earned and played, through the desk", () => {
  row("earned", "W6 B row 1: the reset earned and played, through the desk");

  test("the losers' champion wins GF1: the reset is an ordinary row naming both finalists, it is played, Complete ends the stage, and one champion stands on the desk, the hub and the live page", async ({ page, request }) => {
    test.setTimeout(budget(10, 60));
    const { de, wb, lb, gf } = await toGrandFinal(request, "Row1 Earned");
    const s = await slugsOf(request, de.divisionId);
    await page.setViewportSize({ width: 1280, height: 900 });

    // The hub's Knockout rail (the Task 9 journey owed here): before GF1 has a result the reset's round chip reads "If needed"; once the reset is owed it is an ordinary count; once played, "1/1".
    const resetTab = async () => {
      await page.goto(`${s.hub}?tab=knockout`);
      await dismissCookieBanner(page);
      await expect(page.getByTestId("mh-tab-panel-knockout"), "the hub's Knockout tab").toBeVisible({ timeout: STEP_MS });
      const tab = page.locator('[data-testid^="mh-knockout-round-"]').filter({ hasText: say("bracket.round.grandFinalReset") });
      await expect(tab, "the reset is a round tab of its own").toHaveCount(1, { timeout: 30_000 });
      return tab;
    };
    const ifNeededWord = publicDict["matchCentre.status.ifNeeded"]!;
    const beforeGf = await resetTab();
    await expect(beforeGf.getByTestId("knockout-round-if-needed"), "before GF1 has a result the chip reads 'If needed'").toHaveText(ifNeededWord);
    await expect(beforeGf, "and it is not a count").not.toContainText("0/1");
    await homeWins(request, gf.id, gf.home_entrant_id === lb);
    const owedTab = await resetTab();
    await expect(owedTab.getByTestId("knockout-round-if-needed"), "once the reset is owed the chip is gone").toHaveCount(0);
    await expect(owedTab, "and the round reads as an ordinary count: nothing played yet").toContainText("0/1");
    const reset = byKey(await de.rows(), "gf-reset");
    expect([reset.status, seatsOf(reset)], "premise: the reset is owed and seated").toEqual(["scheduled", [lb, wb].sort()]);
    const names = { wb: await nameById(de, wb), lb: await nameById(de, lb) };

    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const resetRow = runSheetRow(page, reset);
    await expect(resetRow, "the reset has its row").toBeAttached({ timeout: STEP_MS });
    await expect(resetRow, "it names the losers' champion").toContainText(names.lb);
    await expect(resetRow, "and the winners' champion").toContainText(names.wb);
    const bar = roundBarOf(page, say("bracket.round.grandFinalReset"));
    await expect(bar, "the reset is a round of its own on the run sheet").toHaveCount(1);
    await expect(bar, "with nothing played in it yet").toContainText(say("runsheet.round.done.one", { done: 0, total: 1 }));
    await expect(bar, "it is a round with a match, not 'Not needed'").not.toContainText(say("fixture.status.notNeeded"));

    // Played through the scorer's own route, and WON BY THE WINNERS' CHAMPION: the side that lost GF1. The reset seats GF1's winner on its home side, so a home win would crown GF1's
    // winner and every "the champion is the reset's winner, never GF1's" assertion below could not tell the two apart (T15 review I2). Which seat holds the winners' champion is read
    // off the stored row, never assumed. The home-side win is kept by the two X-DE-11 describes above.
    const gfWinner = ((byKey(await de.rows(), "gf").outcome as Outcome) ?? {}).winner;
    expect(gfWinner, "premise: GF1's winner is the losers' champion (that is why the reset is owed)").toBe(lb);
    expect(reset.home_entrant_id === wb || reset.away_entrant_id === wb, "premise: the winners' champion holds a seat in the reset").toBe(true);
    await homeWins(request, reset.id, reset.home_entrant_id === wb);
    const played = byKey(await de.rows(), "gf-reset");
    expect(played.status, "the reset is decided").toBe("decided");
    const champion = (played.outcome as Outcome)!.winner!;
    expect(champion, "the winners' champion won the reset").toBe(wb);
    expect(champion, "so the champion is NOT the side that won GF1").not.toBe(gfWinner);
    await page.reload();
    await expect(roundBarOf(page, say("bracket.round.grandFinalReset")), "the round bar counts the played reset").toContainText(say("runsheet.round.done.one", { done: 1, total: 1 }), { timeout: STEP_MS });

    // the organiser's Complete, pressed on the stage card (the button is the desk's, not the API's)
    const done = page.getByTestId("stage-complete");
    await expect(done, "nothing is owed any more: Complete is offered").toBeEnabled({ timeout: STEP_MS });
    await done.click();
    await expect.poll(() => de.stageStatus(), { timeout: STEP_MS, message: "the desk's Complete ended the stage" }).toBe("complete");
    await page.reload();
    await expect(page.getByTestId("stage-locked"), "the stage reads as finished").toBeAttached({ timeout: STEP_MS });
    const consoleBracket = page.getByTestId("bracket-panel-de");
    await expect(consoleBracket, "the organiser's bracket still draws the reset, as an ordinary tile").toBeAttached({ timeout: STEP_MS });
    await expect(consoleBracket.getByTestId("bracket-reset-if-needed"), "no dashed 'If needed' tile once it was played").toHaveCount(0);
    await expect(consoleBracket.getByText(say("bracket.reset"), { exact: true }), "under its Reset caption").toHaveCount(1);
    await expect(consoleBracket, "and the played reset names the finalists").toContainText(names.lb);

    // The places: the reset's winner is 1st and the reset's loser (GF1's winner) is 2nd, in the private and the public document alike.
    const own = await apiJson<{ rows: Row[] }>(request, `/api/v1/stages/${de.stageId}/standings`);
    expect(own.status, JSON.stringify(own.error)).toBe(200);
    const pub = await apiJson<{ standings: { stage_id: string; rows: Row[] }[] }>(
      request,
      `/api/v1/public/orgs/${s.orgSlug}/competitions/${s.compSlug}/divisions/${s.divSlug}/standings`,
    );
    expect(pub.status, JSON.stringify(pub.error)).toBe(200);
    const pubRows = pub.data!.standings.find((x) => x.stage_id === de.stageId)?.rows;
    expect(pubRows, "the public document holds the bracket's placement table").toBeDefined();
    let ranked = 0;
    for (const [what, rows] of [["private API", own.data!.rows], ["public API", pubRows!]] as const) {
      expect(rows.filter((r) => r.rank === 1).map((r) => r.entrantId), `${what}: 1st is the reset's winner, the winners' champion`).toEqual([wb]);
      expect(rows.filter((r) => r.rank === 2).map((r) => r.entrantId), `${what}: 2nd is GF1's winner, who lost the reset`).toEqual([lb]);
      ranked++;
    }
    expect(ranked, "both documents were read").toBe(2);

    // the live page and the hub: ONE champion, the reset's winner
    const championName = names.wb;
    await expect
      .poll(async () => {
        await page.goto(s.live);
        return page.getByTestId("division-title-champion").count();
      }, { timeout: 30_000, message: "exactly one champion banner on the live page" })
      .toBe(1);
    await expect(page.getByTestId("division-title-champion")).toContainText(championName);
    await expect(page.getByTestId("division-title-champion"), "and it is not the side that won GF1").not.toContainText(names.lb);
    await expect(page.getByTestId("division-title-vacant")).toHaveCount(0);
    await page.goto(`${s.hub}?tab=knockout`);
    await dismissCookieBanner(page);
    await expect(page.getByTestId("mh-tab-panel-knockout"), "the hub's Knockout tab").toBeVisible({ timeout: STEP_MS });
    const hubBanner = page.locator('[data-testid^="mh-knockout-champion-"]');
    await expect(hubBanner, "one crowned champion on the hub").toHaveCount(1, { timeout: 30_000 });
    await expect(hubBanner).toContainText(championName);
    // the banner prints the champion's name first and "Beat <runner-up> in the ..." under it: the winners' champion is the name on top, GF1's winner is the one beaten
    await expect(hubBanner, "the hub's line says whom the champion beat").toContainText(publicDict["knockout.championLine"]!.split("{round}")[0]!.replace("{name}", names.lb).trim());
    // textContent, not innerText: the banner's name paragraph is `uppercase` and innerText applies text-transform, so a mixed-case name would never be found in it
    const hubText = (await hubBanner.textContent()) ?? "";
    expect(hubText.indexOf(names.wb), "the winners' champion is named").toBeGreaterThanOrEqual(0);
    expect(hubText.indexOf(names.wb), "above the name of the side that won GF1").toBeLessThan(hubText.indexOf(names.lb));
    await expect(page.getByTestId("knockout-round-if-needed"), "the reset's rail chip is an ordinary count once it was owed and played").toHaveCount(0);
    await expect(page.locator('[data-testid^="mh-knockout-round-"]').filter({ hasText: say("bracket.round.grandFinalReset") }), "and it counts the played reset").toContainText("1/1");
    await expectNoHorizontalScroll(page);
  });
});

// ── Row 3: a forfeit that drops, through the console ───────────────────────────────────────────────────────────────────────────────────────────────
// X-DE-13 above drives the walkover over the API on a four; this is the organiser's own hands on an eight with the reset on: the forfeit dialog (who, why, the credited score), then what the desk
// says. The absent side is SEATED in LB 1.1 (one loss, not out), the opponent is in WB 2.1 and the absent side is not, and the absent side plays on - it wins LB 1.1 and stands in LB round 2.
test.describe("W6 B row 3: a forfeit that drops, through the console at eight", () => {
  row("forfeitDrops", "W6 B row 3: a forfeit that drops, through the console at eight");

  test("a walkover on WB 1.1 from the forfeit dialog seats the absent side in LB 1.1 and the opponent in WB 2.1; the absent side plays on and is not out", async ({ page, request }) => {
    test.setTimeout(budget(5, 70));
    const comp = await newCompetition(request, "W6 B drop eight", "public");
    const de = await deDivision(request, comp.id, "Drop8", 8, { start: true, stageConfig: {} });
    const before = await de.rows();
    const wb11 = byKey(before, "wb-r0-i0");
    const absent = wb11.away_entrant_id!;
    const present = wb11.home_entrant_id!;
    expect([typeof absent, typeof present], "premise: WB 1.1 is seated on both sides").toEqual(["string", "string"]);
    const names = { absent: await nameById(de, absent), present: await nameById(de, present) };
    expect(byKey(before, "lb-r0-i0").home_entrant_id ?? byKey(before, "lb-r0-i0").away_entrant_id, "premise: nobody is in LB 1.1 before the walkover").toBeNull();

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await fixturePath(request, wb11.id));
    await dismissCookieBanner(page);
    await openMatchActions(page);
    await page.getByTestId("score-forfeit").click({ timeout: STEP_MS });
    const dialog = page.getByTestId("forfeit-dialog");
    await expect(dialog).toBeVisible({ timeout: STEP_MS });
    await dialog.getByTestId("forfeit-who-away").click();
    await dialog.getByTestId("forfeit-why-walkover").check();
    await expect(dialog.getByTestId("forfeit-preview"), "the credited score names both sides").toContainText(names.absent);
    await expect(dialog.getByTestId("forfeit-preview")).toContainText(names.present);
    await expect(dialog.getByTestId("forfeit-confirm")).toHaveText(say("forfeitDialog.confirm.walkover"));
    await dialog.getByTestId("forfeit-confirm").click();
    await expect(page.getByTestId("score-forfeit"), "decided: no Forfeit offered").toHaveCount(0, { timeout: STEP_MS });

    const mid = await de.rows();
    const lb11 = byKey(mid, "lb-r0-i0");
    const wb21 = byKey(mid, "wb-r1-i0");
    expect(seatsOf(lb11), "the absent side holds LB 1.1's seat: one loss, not out").toContain(absent);
    expect(seatsOf(wb21), "the opponent advanced to WB 2.1").toContain(present);
    expect(seatsOf(wb21), "and the absent side is not there").not.toContain(absent);

    // what the desk says
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await showAllFixtures(page);
    await expect(runSheetRow(page, lb11), "the run sheet's LB 1.1 names the absent side").toContainText(names.absent, { timeout: STEP_MS });
    await expect(runSheetRow(page, wb21), "WB 2.1 names the opponent").toContainText(names.present);
    await expect(runSheetRow(page, wb21), "and not the absent side").not.toContainText(names.absent);

    // the absent side plays on: WB 1.2 is played so LB 1.1 is seated on both sides, and the absent side wins it
    await homeWins(request, byKey(mid, "wb-r0-i1").id);
    const lb11Now = byKey(await de.rows(), "lb-r0-i0");
    expect(playable(lb11Now), "LB 1.1 is playable once both WB round-1 losers are in").toBe(true);
    await homeWins(request, lb11Now.id, lb11Now.home_entrant_id === absent);
    const after = await de.rows();
    expect(
      after.filter((f) => /^lb-r1-/.test(f.ext_key ?? "")).some((f) => seatsOf(f).includes(absent)),
      "the absent side won LB 1.1 and stands in LB round 2: it was never out",
    ).toBe(true);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=entrants"));
    const statusOf = async (name: string) => page.locator("tbody tr").filter({ hasText: name }).locator("[data-entrant-status]").first().getAttribute("data-entrant-status", { timeout: STEP_MS });
    const present_ = await statusOf(names.present);
    expect(present_, "premise: the opponent's status is readable").not.toBeNull();
    expect(await statusOf(names.absent), "the no-show's entrants row is an ordinary one, not withdrawn or disqualified").toBe(present_);
  });
});

// ── Row 4: a late entry in each case, on crossed drops ───────────────────────────────────────────────────────────────────────────────────────────────
// PR A's late-entry journeys were written on the single match and on the old drop order. Engine 11 draws the CROSSED drops, so WHICH winners'-bracket game an LB seat hears from changed (design
// 5.2: the test reads the pulled-back entrant from the stored rows, never names a WB game). Case (1) takes a bye whose losers'-bracket line has ALREADY settled (the take-back), case (2) takes a
// withdrawn slot (the walkover reversed), case (3) is refused by name; the reset is untouched by all three.
test.describe("W6 B row 4: a late entry in each case, on crossed drops with the reset on", () => {
  row("lateEntry", "W6 B row 4: a late entry in each case, on crossed drops with the reset on");

  test("case 1, take a bye: LB 1.1's settled bye is taken back - the entrant who advanced through it is on LB 1.1 again, LB round 2's seat is open, and the reset is still 'if needed'", async ({ page, request }) => {
    test.setTimeout(budget(4, 40));
    const comp = await newCompetition(request, "W6 B late bye");
    const de = await deDivision(request, comp.id, "Late7", 7, { start: true, stageConfig: {} });
    const holder = await de.seeded(frameOf(7) - 7); // the lowest-seeded bye holder (RB4-L4)
    // LB 1.1's FEED, read off its stored slot labels (the crossed drop: which winners'-bracket line this seat hears from is the draw's, never named here), and the draw's marks against the
    // reference's dead seats: independent counts, so the marks the check below reads at eight are known to be readable at seven.
    const drawn = await de.rows();
    const lb11Drawn = byKey(drawn, "lb-r0-i0");
    const feedLabels = [lb11Drawn.home_slot_label, lb11Drawn.away_slot_label].filter((l) => l?.key === "slot.loser_match") as { params?: { round?: number; seq?: number } }[];
    expect(feedLabels, "LB 1.1 has exactly one live seat, labelled 'Loser of <winners' line>' (the other is a dead seat at seven)").toHaveLength(1);
    const feeders = drawn.filter((f) => /^wb-r0-/.test(f.ext_key ?? "") && f.round_no === feedLabels[0]!.params?.round && f.seq_in_round === feedLabels[0]!.params?.seq);
    expect(feeders, "the label names exactly one winners' round-1 line (by its round and sequence)").toHaveLength(1);
    const feederKey = feeders[0]!.ext_key!;
    const marksDrawn = drawn.filter((f) => /^lb-/.test(f.ext_key ?? "")).reduce((n, f) => n + marksOn(f), 0);
    const deadSeats7 = [...deadOf(7).values()].reduce((n, v) => n + v, 0);
    expect(deadSeats7, "anti-vacuity: the reference lists dead seats at seven").toBeGreaterThan(0);
    expect(marksDrawn, "the draw carries exactly the reference's dead seats as marks (the helper reads marks)").toBe(deadSeats7);
    // play every seated WB round-1 line: the loser of the line that feeds LB 1.1 arrives, and LB 1.1 (one dead seat at seven) settles as a bye
    for (const f of (await de.rows()).filter((r) => /^wb-r0-/.test(r.ext_key ?? "") && playable(r))) await homeWins(request, f.id);
    const settled = await de.rows();
    const lb11Before = byKey(settled, "lb-r0-i0");
    const advancedFrom = seatsOf(lb11Before);
    expect(advancedFrom.length, "premise: exactly one real entrant is on LB 1.1 (its other seat is dead)").toBe(1);
    const pulled = advancedFrom[0]!;
    const feeder = byKey(settled, feederKey);
    expect(feeder.status, "the line LB 1.1 hears from was played").toBe("decided");
    expect(pulled, "the entrant on LB 1.1 is the LOSER of the line its stored label names").toBe((feeder.outcome as Outcome)!.loser);
    const inRoundTwo = (rows: Fx[]) => rows.filter((f) => /^lb-r1-/.test(f.ext_key ?? "") && seatsOf(f).includes(pulled));
    expect(inRoundTwo(settled).length, "premise: that entrant already advanced to LB round 2 by the bye (read from the stored rows)").toBe(1);
    const resetBefore = byKey(settled, "gf-reset");
    expect([resetBefore.status, seatsOf(resetBefore).length], "premise: the reset is 'if needed' - scheduled, nobody seated").toEqual(["scheduled", 0]);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=entrants"));
    await dismissCookieBanner(page);
    const form = page.locator("#add-entrant");
    await expect(form.getByTestId("entrants-knockout-late-note"), "the page names the double-elimination variant").toHaveText(say("entrants.doubleElimLate.note"), { timeout: STEP_MS });
    const newcomer = `Row4 Late ${TAG}`;
    await form.getByLabel(say("entrants.add.name"), { exact: true }).fill(newcomer);
    const answered = page.waitForResponse((r) => r.url().endsWith(`/api/v1/divisions/${de.divisionId}/entrants`) && r.request().method() === "POST");
    await form.getByRole("button", { name: say("entrants.add.submit") }).click();
    const body = (await (await answered).json()) as { data?: { id: string; late_entry?: { case: string; opponent_id: string } } };
    expect(body.data?.late_entry, "case (1): the lowest-seeded bye holder's bye").toMatchObject({ case: "bye", opponent_id: holder.id });
    await expect(page.getByTestId("entrants-late-entry-line").first()).toHaveText(say("knockout.lateEntry.tookBye", { name: newcomer, holder: holder.display_name }), { timeout: STEP_MS });

    const rows = await de.rows();
    const lb11 = byKey(rows, "lb-r0-i0");
    expect(lb11.status, "nothing is settled on LB 1.1 any more").toBe("scheduled");
    expect(seatsOf(lb11), "the entrant who advanced through the bye is back on LB 1.1").toEqual([pulled]);
    expect(marksOn(lb11), "and its other seat is a live seat now (waiting for the new WB 1.1's loser), not a dead mark").toBe(0);
    expect(inRoundTwo(rows), "LB round 2's seat is open again").toHaveLength(0);
    const newWb = rows.find((f) => /^wb-r0-/.test(f.ext_key ?? "") && seatsOf(f).includes(body.data!.id));
    expect(newWb, "the newcomer has a WB round-1 line").toBeDefined();
    expect(seatsOf(newWb), "against the bye holder").toEqual([body.data!.id, holder.id].sort());
    expect(deadOf(8).size, "premise: the reference lists no dead line for a field of eight").toBe(0);
    for (const f of rows.filter((r) => /^lb-/.test(r.ext_key ?? ""))) expect(marksOn(f), `${f.ext_key}: no draw mark remains at eight`).toBe(0);
    const resetAfter = byKey(rows, "gf-reset");
    expect([resetAfter.status, seatsOf(resetAfter).length, resetAfter.id], "the reset is untouched: the same row, 'if needed'").toEqual(["scheduled", 0, resetBefore.id]);
    // the desk reads it: the pulled-back entrant's name is on LB 1.1's row, and the run sheet no longer lists a bye for that line
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await showAllFixtures(page);
    await expect(runSheetRow(page, lb11), "the run sheet's LB 1.1 names the entrant who is back on it").toContainText(await nameById(de, pulled), { timeout: STEP_MS });
    await expect(page.getByTestId("run-sheet-bye"), "no bye row at eight").toHaveCount(byeRowsOf(8));
    await expectNoHorizontalScroll(page);
  });

  test("case 2, take a withdrawn slot: a withdrawn WB round-1 entrant's place goes to the newcomer, the walkover is reversed, and the reset is untouched", async ({ page, request }) => {
    test.setTimeout(budget(3, 40));
    const comp = await newCompetition(request, "W6 B late slot");
    const de = await deDivision(request, comp.id, "Late8", 8, { start: true, stageConfig: {} });
    const wb11 = byKey(await de.rows(), "wb-r0-i0");
    const leaver = wb11.away_entrant_id!;
    const opponent = wb11.home_entrant_id!;
    const leaverName = await nameById(de, leaver);
    const opponentName = await nameById(de, opponent);
    expect((await apiJson(request, `/api/v1/entrants/${leaver}/withdraw`, "POST")).status, "the organiser's Withdraw").toBe(200);
    const walked = await de.rows();
    expect(seatsOf(byKey(walked, "wb-r1-i0")), "premise: the withdrawal walked the opponent over into WB 2.1").toContain(opponent);
    const resetBefore = byKey(walked, "gf-reset");

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=entrants"));
    await dismissCookieBanner(page);
    const form = page.locator("#add-entrant");
    const newcomer = `Row4 Slot ${TAG}`;
    await form.getByLabel(say("entrants.add.name"), { exact: true }).fill(newcomer);
    const answered = page.waitForResponse((r) => r.url().endsWith(`/api/v1/divisions/${de.divisionId}/entrants`) && r.request().method() === "POST");
    await form.getByRole("button", { name: say("entrants.add.submit") }).click();
    const body = (await (await answered).json()) as { data?: { id: string; late_entry?: { case: string; opponent_id?: string } } };
    expect(body.data?.late_entry?.case, "case (2): a withdrawn slot, not a bye").toBe("withdrawn_slot");
    await expect(page.getByTestId("entrants-late-entry-line").first()).toHaveText(say("knockout.lateEntry.tookWithdrawnSlot", { name: newcomer, withdrawn: leaverName, opponent: opponentName }), { timeout: STEP_MS });

    const rows = await de.rows();
    const line = byKey(rows, "wb-r0-i0");
    expect(seatsOf(line), "the newcomer plays the opponent in the leaver's line").toEqual([body.data!.id, opponent].sort());
    expect(line.status, "the line is to be played again: the walkover was reversed").toBe("scheduled");
    expect(seatsOf(byKey(rows, "wb-r1-i0")), "so the opponent is no longer walked over into WB 2.1").not.toContain(opponent);
    const resetAfter = byKey(rows, "gf-reset");
    expect([resetAfter.status, seatsOf(resetAfter).length, resetAfter.id], "the reset is untouched").toEqual(["scheduled", 0, resetBefore.id]);
    await expectNoHorizontalScroll(page);
  });

  test("case 3, refused: with a round-1 match started and no slot left, the add is refused by name (409) and the form says so; nothing moves - not the field, not the lines, not the reset", async ({ page, request }) => {
    test.setTimeout(budget(2, 40));
    const comp = await newCompetition(request, "W6 B late refused");
    const de = await deDivision(request, comp.id, "LateFull", 4, { start: true, stageConfig: {} });
    const first = (await de.rows()).find((f) => f.round_no === 1 && playable(f))!;
    const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${first.id}/state`);
    expect((await apiJson(request, `/api/v1/fixtures/${first.id}/events`, "POST", { expected_seq: state.data!.last_seq, type: "core.start", payload: {} })).status).toBeLessThan(300);
    const snapshot = async () => JSON.stringify((await de.rows()).map((f) => [f.id, f.home_entrant_id, f.away_entrant_id, f.status]));
    const rowsBefore = await snapshot();
    const entrantsBefore = (await de.entrants()).length;

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=entrants"));
    await dismissCookieBanner(page);
    const form = page.locator("#add-entrant");
    await form.getByLabel(say("entrants.add.name"), { exact: true }).fill(`Row4 Refused ${TAG}`);
    const answered = page.waitForResponse((r) => r.url().endsWith(`/api/v1/divisions/${de.divisionId}/entrants`) && r.request().method() === "POST");
    await form.getByRole("button", { name: say("entrants.add.submit") }).click();
    const response = await answered;
    const body = (await response.json()) as { error?: { code?: string } };
    expect([response.status(), body.error?.code], "refused by name").toEqual([409, "KO_LATE_ENTRY_NO_SLOT"]);
    await expect(page.getByTestId("entrants-error"), "the form says so in the product's own sentence").toHaveText(say("knockout.refusal.KO_LATE_ENTRY_NO_SLOT"), { timeout: STEP_MS });
    expect(await snapshot(), "no line moved").toBe(rowsBefore);
    expect((await de.entrants()).length, "nobody was added").toBe(entrantsBefore);
    expect(byKey(await de.rows(), "gf-reset").status, "the reset is still 'if needed'").toBe("scheduled");
    await expectNoHorizontalScroll(page);
  });
});

// ── Row 5: an odd field (n = 5) with the reset on ───────────────────────────────────────────────────────────────────────────────────────────────────
// PR A proved that a dead line takes no court on the single match. With the reset on, a five holds TWO lines that are not matches and that read differently: the draw's own void line (LB 1.2: "No
// match: both places are empty in the draw") and, once the winners' champion wins GF1, the unneeded reset ("Not needed"). The dead lines hold no time and no court, the "if needed" reset is no void row,
// and Complete ends the stage over BOTH void lines. Dead lines and byes are the reference's.
test.describe("W6 B row 5: an odd field of five with the reset on - the dead line holds no court", () => {
  row("oddField", "W6 B row 5: an odd field of five with the reset on - the dead line holds no court");

  test("the dead lines hold no time and no court after BUILD, the 'if needed' reset is no void row; after the winners' champion wins GF1 the sheet shows two void rows that say different things, and Complete ends the stage", async ({ page, request }) => {
    test.setTimeout(budget(4, 110));
    const orgId = await activeOrgIdFromRequest(request);
    const { courts } = await seedVenueWithCourts(request, [`Odd Court A ${TAG}`, `Odd Court B ${TAG}`], { orgId });
    const comp = await newCompetition(request, "W6 B odd five");
    const de = await deDivision(request, comp.id, "Odd5", 5, { stageConfig: {} }); // no setting sent: the reset is the default
    const ref = deadOf(5);
    const voidKeys = [...ref].filter(([, v]) => v === 2).map(([k]) => k);
    expect([ref.size, voidKeys.length], "anti-vacuity: the reference lists three dead lines, one of them void, at five (RB6-B2)").toEqual([3, 1]);
    const drawn = await de.rows();
    expect(drawn.length, "a five draws fourteen lines and the reset").toBe(14 + 1);
    const reset = byKey(drawn, "gf-reset");
    expect([reset.status, seatsOf(reset).length, reset.outcome ?? null], "the reset is 'if needed': scheduled, nobody seated, no result").toEqual(["scheduled", 0, null]);
    const voided = byKey(drawn, voidKeys[0]!);
    expect([voided.status, seatsOf(voided).length], "the draw's void line: abandoned, nobody seated").toEqual(["abandoned", 0]);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await showAllFixtures(page);
    const sheet = page.getByTestId("stage-run-sheet");
    await expect(sheet.getByTestId("run-sheet-bye"), "the byes the reference lists").toHaveCount(byeRowsOf(5), { timeout: STEP_MS });
    await expect(sheet.getByTestId("run-sheet-void"), "one void row: the draw's. The 'if needed' reset is not a void row").toHaveCount(1);
    await expect(runSheetRow(page, voided), "the void row says the draw's sentence").toHaveText(say("schedule.voidLine"));
    await expect(runSheetRow(page, reset), "the reset reads 'If needed'").toContainText(say("fixture.status.ifNeeded"));
    await expect(runSheetRow(page, reset), "and is not the void row").not.toHaveAttribute("data-testid", "run-sheet-void");

    // BUILD + apply, as the Schedule tab's Build does
    const put = await apiJson(request, `/api/v1/divisions/${de.divisionId}/schedule-settings`, "PUT", {
      tz: "UTC",
      config: { startAt: "2030-08-01T09:00:00.000Z", matchMinutes: 30, gapMinutes: 0, courts: courts.map((c) => c.id), perEntrantMinRest: 0, blackouts: [], sessionWindows: [] },
    });
    expect(put.status, JSON.stringify(put.error)).toBeLessThan(300);
    const build = await apiJson<{ assignments: { fixture_id: string; scheduled_at: string; court_id: string }[] }>(request, `/api/v1/stages/${de.stageId}/schedule/auto`, "POST", { only_unlocked: false });
    expect(build.status, JSON.stringify(build.error)).toBe(200);
    const applied = await apiJson(request, `/api/v1/stages/${de.stageId}/schedule/apply`, "POST", { assignments: build.data!.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })), source: "auto" });
    expect(applied.status, JSON.stringify(applied.error)).toBe(200);
    const placed = await de.rows();
    const dead = placed.filter((f) => ref.has(f.ext_key ?? ""));
    expect(dead.length, "the three dead lines, read back").toBe(ref.size);
    for (const f of dead) expect(slotOf(f), `${f.ext_key} holds no time and no court`).toEqual({ at: null, court: null });
    expect(placed.filter((f) => f.scheduled_at !== null && f.court_id !== null).length, "the positive pair: BUILD did place real lines").toBeGreaterThan(0);
    expect(placed.filter((f) => ref.has(f.ext_key ?? "") && f.court_id !== null), "no dead line holds a court").toEqual([]);

    // played out (the home side wins every line, so the winners' champion wins GF1 and the reset is not needed), then the sheet and Complete
    expect((await apiJson(request, `/api/v1/divisions/${de.divisionId}/start`, "POST")).status).toBe(200);
    expect(await playOut(request, de.rows), "anti-vacuity: lines were played").toBeGreaterThan(5);
    const end = await de.rows();
    const resetEnd = byKey(end, "gf-reset");
    expect([resetEnd.status, resetEnd.outcome ?? null, seatsOf(resetEnd).length], "the winners' champion won GF1: the reset is the stored void line").toEqual(["abandoned", null, 0]);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await showAllFixtures(page);
    await expect(sheet.getByTestId("run-sheet-void"), "two void rows now: the draw's and the unneeded reset").toHaveCount(2, { timeout: STEP_MS });
    await expect(runSheetRow(page, voided), "the draw's void row keeps its own sentence").toHaveText(say("schedule.voidLine"));
    await expect(runSheetRow(page, resetEnd), "the reset's row says 'Not needed'").toContainText(say("fixture.status.notNeeded"));
    await expect(runSheetRow(page, resetEnd), "and not the draw's sentence").not.toContainText(say("schedule.voidLine"));
    const complete = page.getByTestId("stage-complete");
    await expect(complete, "Complete is offered over both void lines").toBeEnabled({ timeout: STEP_MS });
    await complete.click();
    await expect.poll(() => de.stageStatus(), { timeout: STEP_MS, message: "the stage completed over the two void lines" }).toBe("complete");
    await expectNoHorizontalScroll(page);
  });
});

// ── Row 6: a Rebuild across a size change ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// A slot stays with the match's ROLE (RB6-P1, P2): GF1 keeps GF1's, the reset keeps the reset's; a role that is now a bye or a dead line holds none (RB6-P3). 4 -> 5 grows the frame (every old
// role survives, two new real lines start unscheduled); 8 -> 5 keeps the frame and turns three real lines into byes and dead lines, so their slots are RELEASED. The notice's three counts are
// read off the desk and compared with the stored rows.
test.describe("W6 B row 6: a Rebuild across a size change, the reset on", () => {
  row("rebuild", "W6 B row 6: a Rebuild across a size change, the reset on");

  /** Lay every line of a drawn stage out hour by hour; GF1 and the reset each take their own court and time. */
  async function layOut(request: Req15, de: Awaited<ReturnType<typeof deDivision>>, venueId: string, courts: { id: string; name: string }[]) {
    const lines = await de.rows();
    const slots = new Map<string, { at: string; court: string }>();
    for (const [i, f] of lines.entries()) {
      const at = `2030-06-15T${String(6 + i).padStart(2, "0")}:00:00.000Z`;
      const court = f.ext_key === "gf" ? courts[1]!.id : f.ext_key === "gf-reset" ? courts[2]!.id : courts[0]!.id;
      const put = await apiJson(request, `/api/v1/fixtures/${f.id}`, "PATCH", { scheduled_at: at, venue_id: venueId, court_id: court });
      expect(put.status, `${f.ext_key}: ${JSON.stringify(put.error)}`).toBe(200);
      slots.set(f.ext_key!, { at, court });
    }
    return { lines, slots };
  }

  test("a four with the reset laid out, a fifth entrant, Rebuild: every one of the seven slots is carried by role (GF1 and the reset keep their own), the two new real lines start unscheduled, no dead line holds a slot", async ({ page, request }) => {
    test.setTimeout(budget(3, 40));
    const orgId = await activeOrgIdFromRequest(request);
    const { venueId, courts } = await seedVenueWithCourts(request, [`R6 Court A ${TAG}`, `R6 Court B ${TAG}`, `R6 Court C ${TAG}`], { orgId });
    const comp = await newCompetition(request, "W6 B rebuild four");
    const de = await deDivision(request, comp.id, "Rebuild4", 4, { stageConfig: {} });
    const { lines: before, slots } = await layOut(request, de, venueId, courts);
    expect(before.length, "premise: a four with the reset draws seven lines (the six and the reset)").toBe(7);
    expect((await addEntrant(request, de.divisionId, `Rebuild4 P5 ${TAG}`, 5)).status).toBe(201);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await rebuildOnTheDesk(page);
    const oldIds = new Set(before.map((f) => f.id));
    await expect.poll(async () => (await de.rows()).filter((f) => oldIds.has(f.id)).length, { message: "Rebuild replaced every old line", timeout: STEP_MS }).toBe(0);
    const after = await de.rows();
    expect(after.length, "the fresh draw of five, with the reset").toBe(14 + 1);
    const reset = byKey(after, "gf-reset");
    expect([reset.status, seatsOf(reset).length], "the reset survives the Rebuild as 'if needed'").toEqual(["scheduled", 0]);
    expect(slotOf(byKey(after, "gf")), "GF1 keeps GF1's court and time").toEqual({ at: slots.get("gf")!.at, court: slots.get("gf")!.court });
    expect(slotOf(reset), "the reset keeps the reset's court and time (RB6-P2)").toEqual({ at: slots.get("gf-reset")!.at, court: slots.get("gf-reset")!.court });
    const marked = after.filter((f) => marksOn(f) > 0);
    expect(marked.length, "anti-vacuity: the draw of five has mark-carrying lines").toBeGreaterThan(0);
    for (const f of marked) expect(slotOf(f), `${f.ext_key} carries a draw mark and holds no slot (RB6-P3)`).toEqual({ at: null, court: null });

    // the notice: the three counts the desk printed are the stored rows' own
    const notice = await rebuildSlotsNotice(page);
    const kept = after.filter((f) => f.scheduled_at !== null).length;
    const unscheduled = after.filter((f) => f.status === "scheduled" && marksOn(f) === 0 && f.scheduled_at === null).length;
    expect(notice, "kept = the slots the new rows hold; freed = the old slots they no longer hold; unscheduled = new real lines without one").toEqual({ kept, freed: before.length - kept, unscheduled });
    expect(notice.kept, "every role of the four exists in the five: all seven slots are kept").toBe(before.length);
    expect(notice.unscheduled, "and the new real lines (the larger frame's) start unscheduled").toBeGreaterThan(0);
    await expect(page.getByText(say("progression.rosterDrift.rebuiltNotice", { removed: before.length })), "the notice counts the lines replaced").toBeVisible();
    await expect(page.getByText(say("progression.rosterDrift.rebuiltCreated", { created: after.length })), "and the lines drawn in their place").toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test("an eight with the reset laid out, three entrants leave, Rebuild at five: the slots of the lines that became byes and dead lines are RELEASED, the others, GF1 and the reset among them, are kept", async ({ page, request }) => {
    test.setTimeout(budget(3, 50));
    const orgId = await activeOrgIdFromRequest(request);
    const { venueId, courts } = await seedVenueWithCourts(request, [`R6b Court A ${TAG}`, `R6b Court B ${TAG}`, `R6b Court C ${TAG}`], { orgId });
    const comp = await newCompetition(request, "W6 B rebuild eight");
    const de = await deDivision(request, comp.id, "Rebuild8", 8, { stageConfig: {} });
    const { lines: before, slots } = await layOut(request, de, venueId, courts);
    expect(before.length, "premise: an eight with the reset draws fifteen lines").toBe(14 + 1);
    expect(frameOf(5), "premise: five and eight share a frame, so the role set does not change").toBe(frameOf(8));
    for (const seed of [6, 7, 8]) {
      const leaver = await de.seeded(seed);
      expect((await apiJson(request, `/api/v1/entrants/${leaver.id}/withdraw`, "POST")).status, `seed ${seed} leaves`).toBe(200);
    }

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    await rebuildOnTheDesk(page);
    const oldIds = new Set(before.map((f) => f.id));
    await expect.poll(async () => (await de.rows()).filter((f) => oldIds.has(f.id)).length, { message: "Rebuild replaced every old line", timeout: STEP_MS }).toBe(0);
    const after = await de.rows();
    expect(after.length, "the fresh draw of the five who are left, with the reset").toBe(14 + 1);
    const reset = byKey(after, "gf-reset");
    expect(slotOf(byKey(after, "gf")), "GF1 keeps GF1's court and time").toEqual({ at: slots.get("gf")!.at, court: slots.get("gf")!.court });
    expect(slotOf(reset), "the reset keeps the reset's").toEqual({ at: slots.get("gf-reset")!.at, court: slots.get("gf-reset")!.court });
    // The roles that hold no match any more at five: the REFERENCE's dead losers'-bracket lines, and the winners' round-1 lines that are byes (the frame's own: frame - n of them, RB4-D2). The
    // bye lines are read off the stored rows by their slot label, and their count is the reference's.
    const isByeLabel = (l: Fx["home_slot_label"]) => l?.key === "bracket.slot.bye";
    const byeLines = after.filter((f) => /^wb-r0-/.test(f.ext_key ?? "") && (isByeLabel(f.home_slot_label) || isByeLabel(f.away_slot_label)));
    expect(byeLines.length, "premise: the winners' round 1 holds the frame's byes, and as many as the reference says").toBe(frameOf(5) - 5);
    expect(deadOf(5).size, "anti-vacuity: the reference lists dead losers'-bracket lines at five").toBeGreaterThan(0);
    const becameNothing = [...deadOf(5).keys(), ...byeLines.map((f) => f.ext_key!)];
    for (const key of becameNothing) {
      const f = byKey(after, key);
      expect(slotOf(f), `${key} is a bye or a dead line now and its slot is released (RB6-P3)`).toEqual({ at: null, court: null });
    }
    const releasedKeys = becameNothing.filter((k) => slots.has(k));
    expect(releasedKeys.length, "every one of them held a slot at eight").toBe(becameNothing.length);
    const notice = await rebuildSlotsNotice(page);
    expect(notice, "the roles are the same set: what is freed is exactly the old slots of the lines that became byes or dead lines; nothing new to schedule").toEqual({
      kept: before.length - releasedKeys.length,
      freed: releasedKeys.length,
      unscheduled: 0,
    });
    expect(after.filter((f) => f.scheduled_at !== null).length, "the stored rows hold the kept slots").toBe(notice.kept);
    await expectNoHorizontalScroll(page);
  });
});

// ── Row 7: the setting changed after Generate ───────────────────────────────────────────────────────────────────────────────────────────────────────
// X-DE-9 proves the control, the stored value and the server's refusal. This is what a person SEES change: the tree the stage card's Bracket button jumps to, and the run sheet. A division is
// generated with the reset on (the default): the dashed "If needed" tile stands under its Reset caption and the run sheet lists the reset. "Single match" before GF1 has a result removes the tile,
// the caption and the row; "Reset if needed" puts them back. Once GF1 has a result the control is read-only and says why, and the tree keeps what was chosen.
test.describe("W6 B row 7: the setting changed after Generate, before and after the first grand final", () => {
  row("settingChanged", "W6 B row 7: the setting changed after Generate, before and after the first grand final");

  test("Generate with the reset on, flip to Single match: the tree and the run sheet lose the reset; flip back: they get it; the stage card's Bracket button lands on the tree that shows it", async ({ page, request }) => {
    test.setTimeout(budget(4, 30));
    const comp = await newCompetition(request, "W6 B setting flip");
    const de = await deDivision(request, comp.id, "Flip8", 8, { stageConfig: {} }); // generated, not started: the setting after Generate
    const reset = byKey(await de.rows(), "gf-reset");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const tree = page.locator(`#bracket-${de.stageId}`);
    await expect(tree.getByTestId("bracket-panel-de"), "the stage card's anchor holds the two-lane tree").toBeAttached({ timeout: STEP_MS });
    const control = page.getByTestId("stage-grand-final-choice");
    await expect(control).toHaveAttribute("data-grand-final", "reset", { timeout: STEP_MS });

    // the stage card's own Bracket button lands on the tree, and the tree shows the reset as the dashed tile under its caption
    const link = stageCardOf(page, de.stageId).getByTestId("stage-tool-bracket");
    await expect(link).toHaveAttribute("href", `#bracket-${de.stageId}`);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`#bracket-${de.stageId}$`));
    const dashed = tree.getByTestId("bracket-reset-if-needed");
    await expect(dashed, "the dashed 'If needed' tile is in the tree the Bracket button opens").toBeVisible({ timeout: STEP_MS });
    await expect(dashed).toContainText(say("fixture.status.ifNeeded"));
    await expect(tree.getByText(say("bracket.reset"), { exact: true }), "under its Reset caption").toHaveCount(1);
    await showAllFixtures(page);
    await expect(runSheetRow(page, reset), "and the run sheet lists the reset as 'If needed'").toContainText(say("fixture.status.ifNeeded"));
    await expect(roundBarOf(page, say("bracket.round.grandFinalReset")), "in a round of its own").toHaveCount(1);

    // Single match: the tile, the caption and the row go; the stored value is false
    await control.scrollIntoViewIfNeeded();
    await control.locator('[data-grand-final-option="single"]').click();
    await expect(control).toHaveAttribute("data-grand-final", "single", { timeout: STEP_MS });
    await expect(tree.getByTestId("bracket-reset-if-needed"), "the tile is gone from the tree").toHaveCount(0, { timeout: STEP_MS });
    await expect(tree.getByText(say("bracket.reset"), { exact: true }), "and its caption").toHaveCount(0);
    await expect(roundBarOf(page, say("bracket.round.grandFinalReset")), "and the run sheet has no reset round").toHaveCount(0, { timeout: STEP_MS });
    await expect(page.locator(`li[data-fixture-no="${reset.fixture_no}"]`), "nor its row").toHaveCount(0);
    expect((await de.rows()).find((f) => f.ext_key === "gf-reset"), "the unplayed reset row is gone").toBeUndefined();
    await expectNoHorizontalScroll(page);

    // Reset if needed: back again
    await control.locator('[data-grand-final-option="reset"]').click();
    await expect(control).toHaveAttribute("data-grand-final", "reset", { timeout: STEP_MS });
    await expect(tree.getByTestId("bracket-reset-if-needed"), "the tile is back").toBeVisible({ timeout: STEP_MS });
    await expect(tree.getByText(say("bracket.reset"), { exact: true })).toHaveCount(1);
    const back = byKey(await de.rows(), "gf-reset");
    expect([back.status, seatsOf(back).length], "flipping back is the undo: an 'if needed' row").toEqual(["scheduled", 0]);
    await expect(roundBarOf(page, say("bracket.round.grandFinalReset")), "and the run sheet has its round again").toHaveCount(1, { timeout: STEP_MS });
  });

  test("after the first grand final has a result the control is read-only with the owner's sentence, the tree keeps the reset the stage had, and the flip is refused by name", async ({ page, request }) => {
    test.setTimeout(budget(3, 40));
    const { de, lb, gf } = await toGrandFinal(request, "Row7 Locked");
    await homeWins(request, gf.id, gf.home_entrant_id === lb); // the losers' champion wins: the reset is owed, GF1 has its result
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const control = page.getByTestId("stage-grand-final-choice");
    await expect(control, "never hidden: what was chosen is still shown").toHaveAttribute("data-grand-final", "reset", { timeout: STEP_MS });
    await expect(control).toHaveAttribute("data-read-only", "");
    await expect(control.getByTestId("stage-grand-final-choice-note")).toHaveText(say("grandFinal.locked"));
    await expect(control.locator('input[type="radio"]:disabled'), "both segments are inert").toHaveCount(2);
    await expect(page.getByTestId("bracket-panel-de").getByText(say("bracket.reset"), { exact: true }), "the tree keeps the owed reset under its caption").toHaveCount(1);
    const flip = await apiJson<unknown>(request, `/api/v1/stages/${de.stageId}`, "PATCH", { bracketReset: false });
    expect([flip.status, flip.error && (flip.error as { code?: string }).code], "the server refuses the flip by name").toEqual([422, "RESET_SETTING_LOCKED"]);
    expect((await de.rows()).find((f) => f.ext_key === "gf-reset"), "the owed reset is still there").toBeDefined();
    await expectNoHorizontalScroll(page);
  });
});

// ── Row 8: both finalists out, then Reinstate ───────────────────────────────────────────────────────────────────────────────────────────────────────
// The title is VACANT while both finalists are out (X-CH-9; T5b and T6 prove the stored rows and the public readers over the API). Here the organiser's own hands: Reinstate on the Entrants tab.
// The first finalist back is a walkover to them - the live page crowns THEM and the vacant banner goes; the second back reopens the grand final - nobody is crowned and GF1 is a match again.
test.describe("W6 B row 8: both finalists out, a vacant title, then Reinstate from the Entrants tab", () => {
  row("bothOut", "W6 B row 8: both finalists out, a vacant title, then Reinstate from the Entrants tab");

  test("a vacant title on the live page, one finalist reinstated on the desk: the page crowns them, the second reinstated: nobody is crowned and the grand final is playable", async ({ page, request }) => {
    test.setTimeout(budget(6, 50));
    const { de, wb, lb, gf } = await toGrandFinal(request, "Row8 Vacant");
    const names = { wb: await nameById(de, wb), lb: await nameById(de, lb) };
    for (const id of [wb, lb]) expect((await apiJson(request, `/api/v1/entrants/${id}/withdraw`, "POST")).status, "the organiser's Withdraw").toBe(200);
    expect((await complete(request, de.stageId)).data?.completed, "Complete ends the stage over the double walkover").toBe(true);
    const s = await slugsOf(request, de.divisionId);

    await page.setViewportSize({ width: 1280, height: 900 });
    await expect
      .poll(async () => {
        await page.goto(s.live);
        return page.getByTestId("division-title-vacant").count();
      }, { timeout: 30_000, message: "the live page says the title is vacant" })
      .toBe(1);
    await expect(page.getByTestId("division-title-champion"), "and crowns nobody").toHaveCount(0);
    await page.goto(`${s.hub}?tab=knockout`);
    await dismissCookieBanner(page);
    await expect(page.locator('[data-testid^="mh-knockout-vacant-"]'), "the hub's banner agrees").toHaveCount(1, { timeout: 30_000 });
    await expect(page.locator('[data-testid^="mh-knockout-champion-"]')).toHaveCount(0);

    // the organiser reinstates the first finalist from the Entrants tab
    const reinstate = async (name: string) => {
      await page.goto(await divisionPath(request, de.divisionId, "?tab=entrants"));
      const row_ = page.locator("tbody tr").filter({ hasText: name });
      await expect(row_, `${name} is on the list, withdrawn`).toHaveCount(1, { timeout: STEP_MS });
      await expect(row_.locator("[data-entrant-status]").first()).toHaveAttribute("data-entrant-status", "withdrawn");
      await row_.getByTestId("entrant-row-reinstate").click();
      // P2 #256: Reinstate asks first.
      const dialog = page.getByRole("alertdialog", { name: `Reinstate ${name}?` });
      await expect(dialog).toBeVisible({ timeout: STEP_MS });
      await dialog.getByRole("button", { name: "Reinstate", exact: true }).click();
      const statusCell = row_.locator("[data-entrant-status]");
      await expect(statusCell.first(), `${name} is still on the list, with its status cell`).toBeAttached({ timeout: STEP_MS });
      await expect(statusCell.first(), `${name} is no longer withdrawn`).not.toHaveAttribute("data-entrant-status", "withdrawn", { timeout: STEP_MS });
      const stored = (await de.entrants()).find((e) => e.display_name === name)?.status;
      expect(stored, `${name}: the stored status is a real one, not withdrawn`).toEqual(expect.any(String));
      expect(stored).not.toBe("withdrawn");
      await expect(statusCell.first(), `${name}: the row shows the stored status`).toHaveAttribute("data-entrant-status", stored!, { timeout: STEP_MS });
    };
    await reinstate(names.wb);
    const walkover = byKey(await de.rows(), "gf");
    expect([walkover.status, (walkover.outcome as { winner?: string } | null)?.winner], "a walkover to the finalist who is back").toEqual(["forfeited", wb]);
    await expect
      .poll(async () => {
        await page.goto(s.live);
        return page.getByTestId("division-title-champion").count();
      }, { timeout: 30_000, message: "the live page crowns the reinstated finalist" })
      .toBe(1);
    await expect(page.getByTestId("division-title-champion")).toContainText(names.wb);
    await expect(page.getByTestId("division-title-vacant"), "the vacant banner is gone").toHaveCount(0);

    // the second finalist back: the grand final is open again, nobody is crowned
    await reinstate(names.lb);
    const open = byKey(await de.rows(), "gf");
    expect([open.status, seatsOf(open)], "the grand final is open again, both seated").toEqual(["scheduled", [wb, lb].sort()]);
    await expect
      .poll(async () => {
        await page.goto(s.live);
        return page.getByTestId("division-title-champion").count();
      }, { timeout: 30_000, message: "nobody is crowned on the live page" })
      .toBe(0);
    await expect(page.getByTestId("division-title-vacant")).toHaveCount(0);
    expect(playable(open), "the grand final can be played").toBe(true);
    expect(await de.stageStatus(), "the stage is running again").toBe("active");
    expect(gf.id, "the same grand final row").toBe(open.id);
    await expectNoHorizontalScroll(page);
  });
});

// ── The count ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Describes register themselves while the file is COLLECTED, so this counts what the file really holds. A row with no describe, or fewer than eight rows, is a red test: a row cannot be silently dropped.
test("the file holds all eight rows of the design's e2e line, each owned by a describe", () => {
  const rows = Object.keys(ROWS) as RowKey[];
  expect(rows.length, "premise: the design's e2e line names eight rows").toBe(8);
  const empty = rows.filter((k) => (homes.get(k)?.length ?? 0) === 0).map((k) => ROWS[k]);
  expect(empty, "every row has a describe that owns it").toEqual([]);
  expect([...homes.keys()].sort(), "no row outside the eight").toEqual([...rows].sort());
  const describes = new Set([...homes.values()].flat());
  expect(describes.size, "the describes that own them (a row may have two homes: the task's own and Task 15's)").toBeGreaterThanOrEqual(rows.length);
  test.info().annotations.push({ type: "rows", description: rows.map((k) => `${ROWS[k]}: ${homes.get(k)!.length} describe(s)`).join(" | ") });
});
