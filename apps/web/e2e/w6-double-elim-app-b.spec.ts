import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import { TAG, activeOrg, apiJson, divisionPath, expectNoHorizontalScroll, fixturePath, pickBuilderSport, showAllFormats } from "./helpers";
import { openMatchActions } from "./helpers/match-actions";
import { dismissCookieBanner } from "./scorepad-a11y-kit";
import { deDivision, homeWins, newCompetition, playable, playOut, say, type Fx } from "./support/w6-double-elim-kit";
import { placesRB6 } from "../../../packages/reference/src/families/bracket-finish.ts";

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
// e2e/hub-knockout.spec.ts and e2e/mobile/public-pages.spec.ts. The hub banner and the live page's vacant title are Task 15's walkthrough and the visual batch.
test.describe("X-CH-9 both finalists withdraw: the title is vacant, and Reinstate brings the final back", () => {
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
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();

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
  type Req = Parameters<typeof newCompetition>[0];
  const surfaces = async (page: Page, request: Req, divisionId: string) => {
    const path = await divisionPath(request, divisionId);
    const [, orgSlug, compSlug, divSlug] = /^\/o\/([^/]+)\/c\/([^/]+)\/d\/([^/]+)/.exec(path)!;
    return { path, live: `/live/${orgSlug}/${compSlug}/${divSlug}`, page };
  };
  /** The organiser's run sheet and bracket, then the public bracket, then the big-screen bracket slide: what each one says about the reset right now. */
  async function read(page: Page, s: Awaited<ReturnType<typeof surfaces>>, resetNo: number, resetId: string) {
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
    await page.goto(`${s.live}/present`);
    await dismissCookieBanner(page);
    let onSlide = false;
    for (let i = 0; i < 14 && !onSlide; i++) {
      await page.waitForTimeout(400);
      onSlide = (await page.getByText(say("bracket.winners"), { exact: false }).count()) > 0;
      if (!onSlide) await page.keyboard.press("ArrowRight");
    }
    expect(onSlide, "premise: the big screen has a bracket slide").toBe(true);
    const slide = {
      ifNeeded: await page.getByTestId("slide-reset-if-needed").count(),
      caption: await page.getByText(say("bracket.reset"), { exact: true }).count(),
    };
    // "Coming up" is another slide of the same deck: walk it round and count the row that reads the word (the reset's row, never a slot label).
    let comingUp = 0;
    for (let i = 0; i < 14; i++) {
      comingUp += await page.getByTestId("slide-row-if-needed").count();
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(300);
    }
    return { sheet, organiserBracket, publicBracket, slide, hub, rail, matchPage, comingUp };
  }

  test("if needed, then not needed: ONE division reads \"If needed\" before GF1 and \"Not needed\" after it, and every bracket removes the reset", async ({ page, request }) => {
    test.setTimeout(budget(8, 80));
    const { de, wb, gf } = await toGrandFinal(request, "T11 Sequence");
    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([reset.status, reset.outcome ?? null, reset.home_entrant_id, reset.away_entrant_id], "premise: the reset is 'if needed' - scheduled, nobody seated").toEqual(["scheduled", null, null, null]);
    const s = await surfaces(page, request, de.divisionId);

    const before = await read(page, s, reset.fixture_no, reset.id);
    expect(before.sheet.voidRow, "'if needed' is an ordinary row, not the muted void row").toBe(0);
    expect(before.sheet.rowText, "the run sheet row reads 'If needed'").toContain(say("fixture.status.ifNeeded"));
    expect(before.sheet.rowText, "and no longer 'Awaiting draw'").not.toContain(say("runsheet.sub.awaitingDraw"));
    expect(before.sheet.roundBars.some((t) => t.includes(say("fixture.status.notNeeded"))), "no round bar says 'Not needed' yet").toBe(false);
    expect([before.organiserBracket.ifNeeded, before.organiserBracket.voidTile, before.organiserBracket.caption], "the organiser's bracket: the dashed tile under the Reset caption").toEqual([1, 0, 1]);
    expect([before.publicBracket.ifNeeded, before.publicBracket.caption], "the public bracket: the dashed card under the Reset caption").toEqual([1, 1]);
    expect([before.slide.ifNeeded, before.slide.caption], "the big screen: the dashed tile under the Reset caption").toEqual([1, 1]);
    // Fix round 1 (I1): every OTHER public surface says the word too, never the two slot labels of a match that may not be played.
    expect([before.hub.card, before.hub.cardIfNeeded], "the hub's Matches card reads 'If needed'").toEqual([1, 1]);
    expect(before.hub.cardText, "and no slot label on it").not.toMatch(/Winner of|Loser of/);
    expect(before.rail.chip, "the hub's Knockout rail chip reads 'If needed' (once)").toBe(1);
    expect([before.matchPage.status, before.matchPage.ifNeeded, before.matchPage.scheduledChip], "the match page reads 'If needed' and has no 'Scheduled' chip").toEqual([200, 1, 0]);
    expect(before.matchPage.h1, "its title is the word, not the two slot labels").toContain(publicDict["matchCentre.status.ifNeeded"]!);
    expect(before.comingUp, "the big screen's 'Coming up' row reads 'If needed'").toBeGreaterThanOrEqual(1);

    await homeWins(request, gf.id, gf.home_entrant_id === wb); // the winners' champion wins GF1: the reset is not needed
    const stored = (await de.rows()).find((l) => l.ext_key === "gf-reset")!;
    expect([stored.status, stored.outcome ?? null, stored.home_entrant_id, stored.away_entrant_id], "premise: the stored void line").toEqual(["abandoned", null, null, null]);

    const after = await read(page, s, reset.fixture_no, reset.id);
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
  });

  test("owed: the losers' champion wins GF1 - the reset is an ordinary match on every surface, neither word and no dashed tile", async ({ page, request }) => {
    test.setTimeout(budget(4, 80));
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
  });
});
