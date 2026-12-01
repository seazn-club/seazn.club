import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type APIRequestContext, type Locator, type Page, type Request, type Response } from "@playwright/test";
import {
  TAG,
  apiJson,
  competitionPath,
  createStageAndGenerate,
  expectNoHorizontalScroll,
  fixturePath,
  invalidateOrgEntitlements,
  overflowingIn,
  seedVenueWithCourts,
  setOrgPlanBySql,
  withDb,
} from "../helpers";
import { openMatchActions } from "../helpers/match-actions";
import { dismissConsent, freshOrg, waitForHydration } from "../directory-kit";
import { uiEn, fill } from "../match-room-kit";
import { middayZoneFor } from "../midday-zone";
import { LIVE_POLL_MS } from "../../src/components/v2/desk/band-poll";

/**
 * Match Day's blockers, WALKED (spec docs/superpowers/specs/2026-12-01-match-day-blockers-design.md; plan Task 4). An organiser
 * runs "this" competition while matches in another one were started and never finished, so their players and a court are still
 * taken. Everything under test is TAPPED (Show, Open, Abandon, the browser's Back); the API only reaches a state, as another
 * desk or a scorer's pad would. Straight to the database go only the setup (the org's plan and zone) and the CLOCK of the stuck
 * matches that must look old (their events are aged), because a match cannot be left unfinished for months inside a test.
 *
 * Three tests:
 *   1. the walk, at the project's 1280: a blocked match's line and list, a real poll with the lists open (a finished blocker's
 *      row leaves an open list; when a match's last blocker goes, its call taken back, the match is callable), Open, Abandon,
 *      Back, then the same on a court another competition has in use, until it reads Free;
 *   2. long competition, division, team, player and court names at 1280, 768 and 320: collapsed and open, a candidate's list and
 *      a court's, nothing scrolls sideways or is cut off, and Show and Open take the tap. `MDB_SHOTS_DIR=<dir>` also saves each
 *      state as a picture (unset, as in CI, no picture is written; every assertion still runs);
 *   3. a match that was only CALLED, never started: Open leads to a console that can end it, and the player is free.
 *
 * One sport (generic), on purpose: who holds whom is judged on people, sides and courts, never on a sport's rules.
 * Expected words come from the English dictionary and expected dates from `Intl` over the instants read back from the database,
 * never from the code that writes them on the page.
 */

// ── budget (class 20): derived from the poll the walk waits on, never one flat number ────────────────────────────────────────────
const SEED_MS = 150_000; // login + org + plan + ~60 API calls + SQL
const NAV_MS = 20_000; // a page load or a client navigation
const ACT_MS = 4_000; // one tap and the assertion that follows it
/** One live poll of the page (the shell's own cadence) plus slack. */
const POLL_WAIT_MS = LIVE_POLL_MS + 20_000;
const budget = (navs: number, acts: number, polls: number): number => SEED_MS + navs * NAV_MS + acts * ACT_MS + polls * POLL_WAIT_MS;

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ── the pictures (only when asked for) ──────────────────────────────────────────────────────────────────────────────────────────
const SHOTS_DIR = process.env.MDB_SHOTS_DIR ?? "";
const shotHashes = new Map<string, string>();
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS_DIR === "") return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  // From the top: a whole-page picture of a scrolled page draws the sticky header across the middle of it.
  await page.evaluate(() => window.scrollTo(0, 0));
  const png = await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`), fullPage: true });
  shotHashes.set(name, createHash("sha256").update(png).digest("hex"));
}

// ── seed, through the product ───────────────────────────────────────────────────────────────────────────────────────────────────
/** A brand-new user is shown onboarding and the product tour over the org home (a dialog that intercepts every tap). */
async function skipTour(page: Page): Promise<void> {
  await page.request.post("/api/onboarding/complete", { data: {} }).catch(() => undefined);
  const res = await page.request.post("/api/tour", { data: {} });
  expect(res.status(), "the tour is marked seen").toBeLessThan(300);
}

/** An organisation of the walker's own, on Pro, whose zone is the one where the clock reads midday: "today" cannot turn over
 *  in the middle of the walk. */
async function ownOrg(page: Page, label: string): Promise<{ orgId: string; zone: string }> {
  const { orgId } = await freshOrg(page, label);
  await dismissConsent(page);
  await skipTour(page);
  await setOrgPlanBySql({ orgId }, "pro");
  await invalidateOrgEntitlements(page.request, orgId);
  const zone = middayZoneFor(Date.now());
  await withDb((sql) => sql`update organizations set timezone = ${zone} where id = ${orgId}`);
  return { orgId, zone };
}

interface Competition {
  id: string;
  name: string;
}

async function competition(request: APIRequestContext, name: string): Promise<Competition> {
  const made = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name, visibility: "private" });
  expect(made.status, `competition ${name}: ${JSON.stringify(made.error)}`).toBe(201);
  return { id: made.data!.id, name };
}

async function person(request: APIRequestContext, fullName: string): Promise<string> {
  const made = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: fullName, consent: { public_name: true } });
  expect(made.status, `person ${fullName}: ${JSON.stringify(made.error)}`).toBeLessThan(300);
  return made.data!.id;
}

interface Side {
  name: string;
  kind?: "individual" | "team" | "pair";
  /** Person ids on the side's roster. None: a name-only side, which is held as the entrant itself. */
  people?: string[];
}

interface Division {
  id: string;
  name: string;
  competition: Competition;
  /** Entrant ids, in the order given. */
  sides: string[];
}

/** A started league whose matches may be played on `courts`. */
async function division(
  request: APIRequestContext,
  comp: Competition,
  name: string,
  sides: Side[],
  courts: string[],
  zone: string,
): Promise<Division> {
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.id}/divisions`, "POST", { name, sport_key: "generic", variant_key: "score" });
  expect(div.status, `division ${name}: ${JSON.stringify(div.error)}`).toBe(201);
  const divisionId = div.data!.id;
  const ents = await apiJson<{ id: string }[]>(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    sides.map((s, i) => ({
      kind: s.kind ?? "individual",
      display_name: s.name,
      seed: i + 1,
      members: (s.people ?? []).map((id) => ({ person_id: id })),
    })),
  );
  expect(ents.status, `entrants of ${name}: ${JSON.stringify(ents.error)}`).toBeLessThan(300);
  expect(ents.data, `entrants of ${name}`).toHaveLength(sides.length);
  await createStageAndGenerate(request, divisionId);
  const started = await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");
  expect(started.status, `start ${name}: ${JSON.stringify(started.error)}`).toBeLessThan(300);
  const settings = await apiJson(request, `/api/v1/divisions/${divisionId}/schedule-settings`, "PUT", {
    tz: zone,
    config: { matchMinutes: 30, perEntrantMinRest: 0, courts },
  });
  expect(settings.status, `schedule settings of ${name}: ${JSON.stringify(settings.error)}`).toBeLessThan(300);
  return { id: divisionId, name, competition: comp, sides: ents.data!.map((e) => e.id) };
}

interface Match {
  id: string;
  no: number;
  division: Division;
  home: string;
  away: string;
}

/** The league match between sides `a` and `b` (indexes into the division's sides), with its two sides' names as drawn. */
async function matchOf(div: Division, a: number, b: number): Promise<Match> {
  const x = div.sides[a]!;
  const y = div.sides[b]!;
  const rows = await withDb(
    (sql) => sql<{ id: string; fixture_no: number; home: string; away: string }[]>`
      select f.id, f.fixture_no, h.display_name as home, w.display_name as away
        from fixtures f join entrants h on h.id = f.home_entrant_id join entrants w on w.id = f.away_entrant_id
       where f.division_id = ${div.id}
         and ((f.home_entrant_id = ${x} and f.away_entrant_id = ${y}) or (f.home_entrant_id = ${y} and f.away_entrant_id = ${x}))`,
  );
  expect(rows, `one match between sides ${a} and ${b} of ${div.name}`).toHaveLength(1);
  const r = rows[0]!;
  return { id: r.id, no: r.fixture_no, division: div, home: r.home, away: r.away };
}

/** One ledger event, appended as a scorer's pad appends it. */
async function send(request: APIRequestContext, fixtureId: string, type: string, payload: Record<string, unknown> = {}): Promise<void> {
  const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`);
  expect(state.status, `state before ${type}`).toBe(200);
  const res = await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: state.data!.last_seq, type, payload });
  expect(res.status, `${type}: ${JSON.stringify(res.error)}`).toBeLessThan(300);
}

/** A point for the match's home side: scored, and the match still in play. */
async function point(request: APIRequestContext, m: Match): Promise<void> {
  const [row] = await withDb((sql) => sql<{ home: string }[]>`select home_entrant_id as home from fixtures where id = ${m.id}`);
  await send(request, m.id, "generic.score", { by: row!.home, points: 1 });
}

/** Puts a planned court on a match, as the board does. */
async function place(request: APIRequestContext, m: Match, courtId: string, atMs: number): Promise<void> {
  const moved = await apiJson(request, `/api/v1/fixtures/${m.id}`, "PATCH", { court_id: courtId, scheduled_at: new Date(atMs).toISOString() });
  expect(moved.status, `place match: ${JSON.stringify(moved.error)}`).toBeLessThan(300);
}

/** Ages a stuck match's whole ledger by `days`: the state was reached through the API, only its clock is moved. */
async function ageLedgerSql(fixtureId: string, days: number): Promise<void> {
  const moved = await withDb(
    (sql) => sql<{ id: string }[]>`update score_events set recorded_at = recorded_at - make_interval(days => ${days}) where fixture_id = ${fixtureId} returning id`,
  );
  expect(moved.length, "anti-vacuity: the stuck match had a ledger to age").toBeGreaterThan(0);
}

// ── the instants the page dates a blocker by, read back from the database ───────────────────────────────────────────────────────
async function instant(rows: { at: Date | null }[], what: string): Promise<Date> {
  expect(rows[0]?.at, what).toBeTruthy();
  return new Date(rows[0]!.at!);
}
const lastScoredAt = async (id: string): Promise<Date> =>
  instant(await withDb((sql) => sql<{ at: Date | null }[]>`select max(recorded_at) as at from score_events where fixture_id = ${id} and type <> 'core.start'`), "a score event");
const startedAt = async (id: string): Promise<Date> =>
  instant(await withDb((sql) => sql<{ at: Date | null }[]>`select recorded_at as at from score_events where fixture_id = ${id} and type = 'core.start'`), "a start");
const calledAt = async (id: string): Promise<Date> =>
  instant(await withDb((sql) => sql<{ at: Date | null }[]>`select called_at as at from fixture_calls where fixture_id = ${id}`), "a call");

const inZone = (at: Date, tz: string, opts: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }).format(at);
/** "14 Jul", with the year when it is not this year in the zone (spec "Date format"). */
function dayText(at: Date, tz: string): string {
  const year = (d: Date): string => inZone(d, tz, { year: "numeric" });
  return inZone(at, tz, { day: "numeric", month: "short", ...(year(at) === year(new Date()) ? {} : { year: "numeric" }) });
}
const timeText = (at: Date, tz: string): string => inZone(at, tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const refOf = (m: Match): string => fill("matchDay.blockers.ref", { competition: m.division.competition.name, division: m.division.name, no: m.no });
const playingFor = (who: string, side: string): string => fill("matchDay.blockers.playingFor", { person: who, entrant: side });

// ── the page ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const courtRow = (page: Page, courtId: string): Locator => page.locator(`[data-testid="md-court-row"][data-court-id="${courtId}"]`);
/** Two or more free courts with nothing queued fold into one line; a person opens it to pick one. True when it was closed. */
async function openFold(page: Page): Promise<boolean> {
  const toggle = page.getByTestId("md-court-fold-toggle");
  if ((await toggle.count()) === 0 || (await toggle.getAttribute("aria-expanded")) !== "false") return false;
  await toggle.click();
  return true;
}
const candidate = (page: Page, fixtureId: string): Locator => page.getByTestId("md-focus").locator(`[data-testid="md-candidate"][data-fixture-id="${fixtureId}"]`);
const listIn = (box: Locator): Locator => box.getByTestId("md-blockers");
const summaryOf = (box: Locator): Locator => listIn(box).locator(":scope > div > p");
const toggleOf = (box: Locator): Locator => listIn(box).locator(":scope > div > button");
const rowsIn = (box: Locator): Locator => listIn(box).getByTestId("md-blocker");
const rowOf = (box: Locator, m: Match): Locator => box.locator(`[data-testid="md-blocker"][data-fixture-id="${m.id}"]`);
const openOf = (box: Locator, m: Match): Locator =>
  rowOf(box, m).getByRole("link", { name: fill("matchDay.blockers.openLabel", { match: refOf(m) }), exact: true });
const rowIds = (box: Locator): Promise<string[]> => rowsIn(box).evaluateAll((els) => els.map((e) => e.getAttribute("data-fixture-id") ?? ""));

/** What a blocker's row SAYS: its two lines, the second only when it has a date. */
async function expectRow(box: Locator, m: Match, detail: string[], when: string): Promise<void> {
  const lines = rowOf(box, m).locator("p");
  await expect(lines.nth(0), `which match, and what is held (${m.division.name})`).toHaveText([refOf(m), ...detail].join(" · "));
  await expect(lines.nth(1), `when it last moved (${m.division.name})`).toHaveText(when);
}

/** How many points across and down a control `hitTest` taps at. */
const HIT_X = [0.15, 0.5, 0.85];
const HIT_Y = [0.15, 0.5, 0.85];
/** A tap anywhere on the control lands ON it, and it is a thumb's size: measured with `elementFromPoint`, because a bounding
 *  box measures paint, not what takes the tap. Returns how many points it tried. */
async function hitTest(control: Locator, what: string): Promise<number> {
  await control.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
  const box = (await control.boundingBox())!;
  expect(box.height, `${what} is at least 44px tall`).toBeGreaterThanOrEqual(44);
  expect(box.width, `${what} is at least 44px wide`).toBeGreaterThanOrEqual(44);
  const hits = await control.evaluate(
    (el, { xs, ys }) => {
      const r = el.getBoundingClientRect();
      return xs.flatMap((fx) =>
        ys.map((fy) => {
          const at = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          return at !== null && (at === el || el.contains(at));
        }),
      );
    },
    { xs: HIT_X, ys: HIT_Y },
  );
  expect(hits.filter(Boolean).length, `every tap on ${what} lands on it`).toBe(HIT_X.length * HIT_Y.length);
  return hits.length;
}

const isViewRead = (r: Request): boolean => r.method() === "GET" && /\/api\/v1\/competitions\/[^/]+\/match-day$/.test(new URL(r.url()).pathname);
const isCandidatesRead = (r: Request): boolean =>
  r.method() === "GET" && /\/api\/v1\/competitions\/[^/]+\/match-day\/candidates$/.test(new URL(r.url()).pathname);

/** Waits for the page's own next poll of the day that is ASKED after this call (so it carries what was just done elsewhere),
 *  and, on a free court, for the candidates read that poll sets off. Both must answer 200. Nothing here sleeps or reloads. */
async function nextPoll(page: Page, { candidates }: { candidates: boolean }): Promise<void> {
  const viewAsked = await page.waitForRequest(isViewRead, { timeout: POLL_WAIT_MS });
  const candidatesAsked: Promise<Request> | null = candidates ? page.waitForRequest(isCandidatesRead, { timeout: POLL_WAIT_MS }) : null;
  const view: Response | null = await viewAsked.response();
  expect(view?.status(), "the poll of the day answered").toBe(200);
  if (candidatesAsked !== null) {
    const answered = await (await candidatesAsked).response();
    expect(answered?.status(), "the candidates read the poll set off answered").toBe(200);
    expect(await answered!.finished(), "its body arrived").toBeNull();
  }
}

/** Marks the list's own DOM node, so a later `stillOpen` can tell "still open" from "mounted again". */
const markList = (box: Locator): Promise<void> => listIn(box).evaluate((el) => void ((el as HTMLElement & { __mdbSeen?: boolean }).__mdbSeen = true));
async function stillOpen(box: Locator, what: string): Promise<void> {
  await expect(toggleOf(box), `${what}: still open after the poll`).toHaveAttribute("aria-expanded", "true");
  await expect(toggleOf(box)).toHaveText(uiEn["matchDay.blockers.hide"]!);
  expect(await listIn(box).evaluate((el) => (el as HTMLElement & { __mdbSeen?: boolean }).__mdbSeen === true), `${what}: the same list, never remounted`).toBe(true);
}

/** Abandons the match on its console, by hand: Match actions, Abandon…, a reason, Apply. */
async function abandonOnConsole(page: Page, m: Match, reason: string): Promise<void> {
  await openMatchActions(page);
  await page.getByRole("button", { name: uiEn["score.abandon"]!, exact: true }).click();
  await page.getByTestId("score-prompt-reason").fill(reason);
  await page.getByTestId("score-prompt-submit").click();
  await expect
    .poll(async () => (await withDb((sql) => sql<{ status: string }[]>`select status from fixtures where id = ${m.id}`))[0]!.status, {
      message: "the match is abandoned",
      timeout: 20_000,
    })
    .toBe("abandoned");
  const [written] = await withDb((sql) => sql<{ reason: string }[]>`select payload->>'reason' as reason from score_events where fixture_id = ${m.id} and type = 'core.abandon'`);
  expect(written?.reason, "with the reason typed").toBe(reason);
  await expect(page.getByRole("button", { name: uiEn["score.abandon"]!, exact: true }), "the console takes it as over").toHaveCount(0, { timeout: 20_000 });
}

test.describe("Match Day - what is blocking a match or a court", () => {
  test("a match left unfinished elsewhere: the line, Show, a poll, Open, Abandon, Back - and the match and the court are free", async ({ page }) => {
    const NAVS = 8;
    const ACTS = 60;
    const POLLS = 5;
    test.setTimeout(budget(NAVS, ACTS, POLLS));
    const { orgId, zone } = await ownOrg(page, "mdblk");
    const request = page.request;
    const nonce = Math.random().toString(36).slice(2, 7);
    const venue = await seedVenueWithCourts(request, [`Court 1 ${nonce}`, `Court 2 ${nonce}`, `Court 3 ${nonce}`, `Court 4 ${nonce}`], {
      orgId,
      venueName: `Hall ${nonce} ${TAG}`,
    });
    const [c1, c2, c3, c4] = venue.courts as [{ id: string; name: string }, { id: string; name: string }, { id: string; name: string }, { id: string; name: string }];

    const names = {
      ana: `Ana ${nonce}`, ben: `Ben ${nonce}`, cal: `Cal ${nonce}`, dee: `Dee ${nonce}`,
      westside: `Westside ${nonce}`, eastside: `Eastside ${nonce}`,
    };
    const people = {
      ana: await person(request, names.ana),
      ben: await person(request, names.ben),
      cal: await person(request, names.cal),
      dee: await person(request, names.dee),
      gus: await person(request, `Gus ${nonce}`),
      finn: await person(request, `Finn ${nonce}`),
      hope: await person(request, `Hope ${nonce}`),
    };

    // THIS competition: the league that waits, and a Cup match in play on Court 4 (a match day under way: the page polls at its live cadence).
    const here = await competition(request, `Club Night ${nonce} ${TAG}`);
    const league = await division(
      request, here, "League",
      [{ name: names.ana, people: [people.ana] }, { name: names.ben, people: [people.ben] }, { name: names.cal, people: [people.cal] }, { name: names.dee, people: [people.dee] }],
      [c1.id, c2.id], zone,
    );
    const cup = await division(request, here, "Cup", [{ name: `Wil ${nonce}` }, { name: `Xan ${nonce}` }], [c4.id], zone);
    const cupMatch = await matchOf(cup, 0, 1);
    await place(request, cupMatch, c4.id, Date.now() - 10 * 60_000);
    await send(request, cupMatch.id, "core.start");

    // ANOTHER competition of the same organisation: its matches were started and never finished.
    const stale = await competition(request, `Winter League ${nonce} ${TAG}`);
    // A TEAM match Ana plays in for a side that is not called Ana; no court.
    const teams = await division(
      request, stale, "Teams",
      [{ name: names.westside, kind: "team", people: [people.ana, people.gus] }, { name: names.eastside, kind: "team", people: [people.finn, people.hope] }],
      [c3.id], zone,
    );
    const teamMatch = await matchOf(teams, 0, 1);
    await send(request, teamMatch.id, "core.start");
    await point(request, teamMatch);
    await ageLedgerSql(teamMatch.id, 140);
    // A match left in play on Court 2, which this competition also uses.
    const singles = await division(request, stale, "Singles", [{ name: `Hal ${nonce}` }, { name: `Ivy ${nonce}` }], [c2.id], zone);
    const courtMatch = await matchOf(singles, 0, 1);
    await place(request, courtMatch, c2.id, Date.now() - 20 * 60_000);
    await send(request, courtMatch.id, "core.start");
    await ageLedgerSql(courtMatch.id, 30);
    // Two more, holding Cal and Dee today: one in play, one called to Court 3.
    const ladder = await division(request, stale, "Ladder", [{ name: names.cal, people: [people.cal] }, { name: `Pat ${nonce}` }], [c3.id], zone);
    const ladderMatch = await matchOf(ladder, 0, 1);
    await send(request, ladderMatch.id, "core.start");
    await point(request, ladderMatch);
    const friendlies = await division(request, stale, "Friendlies", [{ name: names.dee, people: [people.dee] }, { name: `Quinn ${nonce}` }], [c3.id], zone);
    const calledMatch = await matchOf(friendlies, 0, 1);
    const call = await apiJson(request, `/api/v1/fixtures/${calledMatch.id}/call`, "POST", { court_id: c3.id });
    expect(call.status, `call: ${JSON.stringify(call.error)}`).toBeLessThan(300);

    const anaBen = await matchOf(league, 0, 1); // blocked by the team match alone (Ana)
    const calDee = await matchOf(league, 2, 3); // blocked by the Ladder match (Cal) and the called Friendlies match (Dee)

    const teamScored = await lastScoredAt(teamMatch.id);
    expect(dayText(teamScored, zone), "premise: the team match reads as an old day, not as today").not.toBe(dayText(new Date(), zone));

    const compPath = await competitionPath(request, here.id);
    const matchDayUrl = new RegExp(`${esc(compPath)}/match-day`);
    await page.goto(`${compPath}/match-day`, { waitUntil: "load" });
    await waitForHydration(page.getByTestId("md-court-row"));
    const focus = page.getByTestId("md-focus");
    await courtRow(page, c1.id).click();
    await expect(focus).toHaveAttribute("data-court-id", c1.id);
    await expect(focus).toHaveAttribute("data-state", "free");

    // ── 1. THE LINE ───────────────────────────────────────────────────────────────────────────────────────────────────────────
    const w = candidate(page, anaBen.id);
    const w2 = candidate(page, calDee.id);
    await expect(w).toHaveAttribute("data-blocked", "true");
    await expect(summaryOf(w)).toHaveText(`${fill("matchDay.blockers.count.one", { count: 1 })} · ${fill("matchDay.blockers.since", { date: dayText(teamScored, zone) })}`);
    await expect(w.getByRole("button"), "no Call: the row's one button is Show").toHaveText([uiEn["matchDay.blockers.show"]!]);
    // The reason this row used to show: its one blocking match has no court, so it would be the no-court sentence.
    await expect(w, "the one-name reason is replaced by the line").not.toContainText(fill("matchDay.candidate.blockedNoCourt", { person: names.ana }));
    await expect(summaryOf(w2)).toHaveText(`${fill("matchDay.blockers.count.other", { count: 2 })} · ${uiEn["matchDay.blockers.activeToday"]!}`);
    await expect(rowsIn(w), "closed until asked").toHaveCount(0);
    await expectNoHorizontalScroll(page);

    // ── 2. SHOW ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
    let taps = 0;
    taps += await hitTest(toggleOf(w2), "Show on Cal v Dee");
    await toggleOf(w2).click();
    taps += await hitTest(toggleOf(w), "Show on Ana v Ben");
    await toggleOf(w).click();
    await expect(toggleOf(w)).toHaveAttribute("aria-expanded", "true");
    await expect(rowsIn(w)).toHaveCount(1);
    await expectRow(w, teamMatch, [uiEn["matchDay.blockers.noCourt"]!, playingFor(names.ana, names.westside)], fill("matchDay.blockers.scored", { when: dayText(teamScored, zone) }));
    const teamPath = await fixturePath(request, teamMatch.id);
    await expect(openOf(w, teamMatch)).toHaveText(uiEn["matchDay.blockers.open"]!);
    await expect(openOf(w, teamMatch)).toHaveAttribute("href", teamPath);
    await expect.poll(() => rowIds(w2), { message: "oldest activity first: scored before the call" }).toEqual([ladderMatch.id, calledMatch.id]);
    await expectRow(w2, ladderMatch, [uiEn["matchDay.blockers.noCourt"]!, names.cal], fill("matchDay.blockers.scored", { when: timeText(await lastScoredAt(ladderMatch.id), zone) }));
    await expectRow(w2, calledMatch, [c3.name, names.dee], fill("matchDay.blockers.called", { when: timeText(await calledAt(calledMatch.id), zone) }));
    await expectNoHorizontalScroll(page);

    // ── 3. A REAL POLL, WITH BOTH LISTS OPEN ──────────────────────────────────────────────────────────────────────────────────
    await markList(w);
    await markList(w2);
    // Elsewhere: a scorer taps a point on the team match, and the Ladder match is finished.
    await point(request, teamMatch);
    await send(request, ladderMatch.id, "generic.result", { p1Score: 2, p2Score: 0 });
    await nextPoll(page, { candidates: true });
    await stillOpen(w, "Ana v Ben");
    await expectRow(w, teamMatch, [uiEn["matchDay.blockers.noCourt"]!, playingFor(names.ana, names.westside)], fill("matchDay.blockers.scored", { when: timeText(await lastScoredAt(teamMatch.id), zone) }));
    await expect(summaryOf(w)).toHaveText(`${fill("matchDay.blockers.count.one", { count: 1 })} · ${uiEn["matchDay.blockers.activeToday"]!}`);
    await stillOpen(w2, "Cal v Dee");
    await expect.poll(() => rowIds(w2), { message: "the finished match's row is gone; the call's stays" }).toEqual([calledMatch.id]);
    await expect(summaryOf(w2)).toHaveText(`${fill("matchDay.blockers.count.one", { count: 1 })} · ${uiEn["matchDay.blockers.activeToday"]!}`);

    // The last blocker goes while the list is open: the other desk takes its call back.
    const undone = await apiJson(request, `/api/v1/fixtures/${calledMatch.id}/call`, "DELETE");
    expect(undone.status, `undo call: ${JSON.stringify(undone.error)}`).toBeLessThan(300);
    await nextPoll(page, { candidates: true });
    await expect(listIn(w2), "nothing blocks it: no list").toHaveCount(0);
    await expect(w2).not.toHaveAttribute("data-blocked", /.+/);
    const callCalDee = w2.getByRole("button", { name: fill("matchDay.candidate.call", { court: c1.name }), exact: true });
    await expect(callCalDee, "the match is callable, with no reload").toBeVisible();
    await expect(callCalDee).toBeEnabled();
    await stillOpen(w, "Ana v Ben, through a second poll");

    // ── 4. OPEN, ABANDON, BACK ────────────────────────────────────────────────────────────────────────────────────────────────
    taps += await hitTest(openOf(w, teamMatch), "Open on the team match");
    await openOf(w, teamMatch).click();
    await expect(page).toHaveURL((url) => url.pathname === teamPath, { timeout: NAV_MS });
    await expect(page.getByText(names.westside).first(), "the blocking match's own console").toBeVisible({ timeout: NAV_MS });
    await expect(page.getByText(names.eastside).first()).toBeVisible();
    await expectNoHorizontalScroll(page);
    await abandonOnConsole(page, teamMatch, "Never finished: the hall was locked");
    await page.goBack();
    await expect(page).toHaveURL(matchDayUrl, { timeout: NAV_MS });
    await expect(page.getByTestId("md-court-row").first()).toBeVisible({ timeout: NAV_MS });
    await shot(page, "walk-1280-back-after-abandoning-the-team-match");
    const focusedAfterBack = await focus.getAttribute("data-court-id");
    test.info().annotations.push({ type: "after Back (team match)", description: `focused court is ${focusedAfterBack === c1.id ? "the one left (Court 1)" : `another (${focusedAfterBack})`}` });
    if (focusedAfterBack !== c1.id) await courtRow(page, c1.id).click();
    await expect(focus).toHaveAttribute("data-court-id", c1.id);
    const callAnaBen = w.getByRole("button", { name: fill("matchDay.candidate.call", { court: c1.name }), exact: true });
    await expect(callAnaBen, "the match that was blocked now has Call").toBeVisible({ timeout: POLL_WAIT_MS });
    await expect(listIn(w), "and no list of blockers").toHaveCount(0);
    await expect(w).not.toHaveAttribute("data-blocked", /.+/);
    taps += await hitTest(callAnaBen, "Call on Ana v Ben");
    await expectNoHorizontalScroll(page);

    // ── 5. A COURT ANOTHER COMPETITION HAS IN USE ─────────────────────────────────────────────────────────────────────────────
    const courtStarted = await startedAt(courtMatch.id);
    await courtRow(page, c2.id).click();
    await expect(focus).toHaveAttribute("data-court-id", c2.id);
    await expect(focus).toHaveAttribute("data-state", "in_use_elsewhere");
    await expect(focus).toContainText(fill("matchDay.state.inUse", { competition: stale.name }));
    await expect(summaryOf(focus)).toHaveText(`${fill("matchDay.blockers.court.count.one", { count: 1 })} · ${fill("matchDay.blockers.since", { date: dayText(courtStarted, zone) })}`);
    await expect(rowsIn(focus), "closed until asked").toHaveCount(0);
    taps += await hitTest(toggleOf(focus), "Show on the court in use");
    await toggleOf(focus).click();
    await expect(rowsIn(focus)).toHaveCount(1);
    // A court's row names the two sides, not the court on screen and not who is waiting.
    await expectRow(focus, courtMatch, [fill("matchDay.match", { home: courtMatch.home, away: courtMatch.away })], fill("matchDay.blockers.started", { when: dayText(courtStarted, zone) }));
    await expect(rowOf(focus, courtMatch)).not.toContainText(uiEn["matchDay.blockers.noCourt"]!);
    await expect(rowOf(focus, courtMatch)).not.toContainText(c2.name);
    await markList(focus);
    // Elsewhere: a scorer taps a point on the court's match. The page's own next poll is what brings it, and a check made right after
    // that poll was ASKED can pass on the old page (a list that was never refreshed is also "still open"). So wait for the row to read
    // the new "Last scored" first, as the candidate path does, and only then ask whether the list stayed open.
    await point(request, courtMatch);
    await nextPoll(page, { candidates: false });
    const courtScored = await lastScoredAt(courtMatch.id);
    expect(dayText(courtScored, zone), "premise: the point is today's, so the row and the summary change from the start's date").toBe(dayText(new Date(), zone));
    await expectRow(focus, courtMatch, [fill("matchDay.match", { home: courtMatch.home, away: courtMatch.away })], fill("matchDay.blockers.scored", { when: timeText(courtScored, zone) }));
    await expect(summaryOf(focus)).toHaveText(`${fill("matchDay.blockers.court.count.one", { count: 1 })} · ${uiEn["matchDay.blockers.activeToday"]!}`);
    await stillOpen(focus, "the court's list");
    await expect(rowsIn(focus)).toHaveCount(1);
    const courtPath = await fixturePath(request, courtMatch.id);
    await expect(openOf(focus, courtMatch)).toHaveAttribute("href", courtPath);
    taps += await hitTest(openOf(focus, courtMatch), "Open on the court's match");
    await openOf(focus, courtMatch).click();
    await expect(page).toHaveURL((url) => url.pathname === courtPath, { timeout: NAV_MS });
    await abandonOnConsole(page, courtMatch, "Never finished: no one came back");
    await page.goBack();
    await expect(page).toHaveURL(matchDayUrl, { timeout: NAV_MS });
    await expect(page.getByTestId("md-court-row").first()).toBeVisible({ timeout: NAV_MS });
    // What the organiser sees the moment they are back is recorded, not asserted: the page's own next read of the day is what must
    // say Free. The whole list's words, so a stale "In use" would be on the record.
    const backAt = Date.now();
    const onReturn = (await page.getByRole("list", { name: uiEn["matchDay.list.label"]!, exact: true }).innerText()).replace(/\s+/g, " ").trim();
    await shot(page, "walk-1280-back-after-abandoning-the-court-match");
    // Free with nothing queued, beside Court 1: the two fold into one line, so open it to read the court's own row.
    await expect
      .poll(
        async () => {
          await openFold(page);
          return (await courtRow(page, c2.id).count()) === 0 ? null : courtRow(page, c2.id).getAttribute("data-state");
        },
        { message: "after abandoning, the court reads Free", timeout: POLL_WAIT_MS },
      )
      .toBe("free");
    const freeAfterMs = Date.now() - backAt;
    const said = `on return the court list read "${onReturn}"; Court 2 read free ${Math.round(freeAfterMs / 1000)} s later`;
    test.info().annotations.push({ type: "after Back (court match)", description: said });
    console.log(`[match-day-blockers] ${said}`);
    await expect(courtRow(page, c2.id)).toContainText(uiEn["matchDay.state.free"]!);
    if ((await focus.getAttribute("data-court-id")) !== c2.id) await courtRow(page, c2.id).click();
    await expect(focus).toHaveAttribute("data-court-id", c2.id);
    await expect(focus).toHaveAttribute("data-state", "free");
    await expect(focus).toContainText(fill("matchDay.free.title", { court: c2.name }));
    await expect(focus.locator(':scope [data-testid="md-blocker"]'), "no blocking match left on the court").toHaveCount(0);
    await expect(focus).not.toContainText(fill("matchDay.state.inUse", { competition: stale.name }));
    await expectNoHorizontalScroll(page);

    expect(taps, "anti-vacuity: every hit-tested control, every point").toBe(6 * HIT_X.length * HIT_Y.length);
  });

  test("a match only called, never started, holds too: Show, Open, Abandon on its console, and the waiting match is callable", async ({ page }) => {
    test.setTimeout(budget(3, 20, 0));
    const { orgId, zone } = await ownOrg(page, "mdcall");
    const request = page.request;
    const nonce = Math.random().toString(36).slice(2, 7);
    const venue = await seedVenueWithCourts(request, [`Court 1 ${nonce}`, `Court 2 ${nonce}`], { orgId, venueName: `Hall ${nonce} ${TAG}` });
    const [c1, c2] = venue.courts as [{ id: string; name: string }, { id: string; name: string }];
    const ana = await person(request, `Ana ${nonce}`);
    const here = await competition(request, `Club Night ${nonce} ${TAG}`);
    const league = await division(request, here, "League", [{ name: `Ana ${nonce}`, people: [ana] }, { name: `Ben ${nonce}` }], [c1.id], zone);
    const waiting = await matchOf(league, 0, 1);
    const stale = await competition(request, `Winter League ${nonce} ${TAG}`);
    const friendlies = await division(request, stale, "Friendlies", [{ name: `Ana ${nonce}`, people: [ana] }, { name: `Quinn ${nonce}` }], [c2.id], zone);
    const called = await matchOf(friendlies, 0, 1);
    const call = await apiJson(request, `/api/v1/fixtures/${called.id}/call`, "POST", { court_id: c2.id });
    expect(call.status, `call: ${JSON.stringify(call.error)}`).toBeLessThan(300);

    const compPath = await competitionPath(request, here.id);
    await page.goto(`${compPath}/match-day`, { waitUntil: "load" });
    await waitForHydration(page.getByTestId("md-court-row"));
    const focus = page.getByTestId("md-focus");
    await courtRow(page, c1.id).click();
    await expect(focus).toHaveAttribute("data-state", "free");
    const w = candidate(page, waiting.id);
    await expect(summaryOf(w)).toHaveText(`${fill("matchDay.blockers.count.one", { count: 1 })} · ${uiEn["matchDay.blockers.activeToday"]!}`);
    await toggleOf(w).click();
    await expectRow(w, called, [c2.name, `Ana ${nonce}`], fill("matchDay.blockers.called", { when: timeText(await calledAt(called.id), zone) }));
    const calledPath = await fixturePath(request, called.id);
    await openOf(w, called).click();
    await expect(page).toHaveURL((url) => url.pathname === calledPath, { timeout: NAV_MS });
    const before = await withDb((sql) => sql<{ status: string }[]>`select status from fixtures where id = ${called.id}`);
    expect(before[0]!.status, "premise: the match was never started").toBe("scheduled");
    await abandonOnConsole(page, called, "The players never came to the court");
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${esc(compPath)}/match-day`), { timeout: NAV_MS });
    await expect(page.getByTestId("md-court-row").first()).toBeVisible({ timeout: NAV_MS });
    if ((await focus.getAttribute("data-court-id")) !== c1.id) await courtRow(page, c1.id).click();
    await expect(w.getByRole("button", { name: fill("matchDay.candidate.call", { court: c1.name }), exact: true }), "the player is free: Call is back").toBeVisible({
      timeout: POLL_WAIT_MS,
    });
    await expect(listIn(w)).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  test("long names at 1280, 768 and 320: the lists wrap, nothing scrolls sideways or is cut off, Show and Open take the tap", async ({ page }) => {
    const WIDTHS = [1280, 768, 320] as const;
    test.setTimeout(budget(WIDTHS.length * 2, WIDTHS.length * 30, 0));
    const { orgId, zone } = await ownOrg(page, "mdlong");
    const request = page.request;
    const nonce = Math.random().toString(36).slice(2, 6);
    const venue = await seedVenueWithCourts(
      request,
      [`Pitch 1, North Pavilion Outer Field ${nonce}`, `Pitch 2, Sports Hall Mezzanine ${nonce}`, `Pitch 3, Westcliff Annexe Ground ${nonce}`, `Pitch 5, Riverside ${nonce}`],
      { orgId, venueName: `Southend Leisure and Tennis Centre ${nonce} ${TAG}` },
    );
    const [c1, c2, c3, c5] = venue.courts as [{ id: string; name: string }, { id: string; name: string }, { id: string; name: string }, { id: string; name: string }];

    // 40 characters and a 4-digit tag with spaces, and one name with none at all (nothing to wrap at but "anywhere").
    const long = {
      alex: `Alexandrina Vanterpool-Oyelaran-Whitmore ${nonce}`,
      unbroken: `onlinehandletypedwithoutanyspacesatall${nonce}`,
      cy: `Cy ${nonce}`,
      strikers: `The Westcliff-on-Sea Saturday Night Strikers ${nonce}`,
      wanderers: `Shoeburyness Harbour Wanderers Second Team ${nonce}`,
      pair: `Vanterpool-Oyelaran-Whitmore / Raghunathan-Fairweather ${nonce}`,
    };
    const alex = await person(request, long.alex);
    const unbroken = await person(request, long.unbroken);
    const cy = await person(request, long.cy);
    const priya = await person(request, `Priyanka Raghunathan-Fairweather ${nonce}`);
    const mates = [await person(request, `Mo ${nonce}`), await person(request, `Nia ${nonce}`), await person(request, `Oz ${nonce}`)];

    const here = await competition(request, `Westcliff-on-Sea Community Sports Association Saturday Club Night ${nonce} ${TAG}`);
    const league = await division(
      request, here, "Premier Singles Championship, Division One",
      [{ name: long.alex, people: [alex] }, { name: long.unbroken, people: [unbroken] }, { name: long.cy, people: [cy] }],
      [c1.id, c2.id], zone,
    );
    const evening = await division(
      request, here, "Evening Doubles, Open Section",
      [{ name: long.pair, kind: "pair", people: [alex, priya] }, { name: `Quill / Rosewood ${nonce}`, kind: "pair", people: [mates[0]!, mates[1]!] }],
      [c5.id], zone,
    );
    const stale = await competition(request, `Southend and District Premier Racketlon League, Winter Season ${nonce} ${TAG}`);
    const teams = await division(
      request, stale, "Over-45 Mixed Team Championship, Division Two (Sunday)",
      [{ name: long.strikers, kind: "team", people: [alex, mates[2]!] }, { name: long.wanderers, kind: "team" }],
      [c3.id], zone,
    );
    // Called FIRST, while Alexandrina is free: a call refuses a busy player. The matches below are started afterwards, as a pad
    // starts one, which asks nothing about who else is playing.
    const pairsMatch = await matchOf(evening, 0, 1);
    const call = await apiJson(request, `/api/v1/fixtures/${pairsMatch.id}/call`, "POST", { court_id: c5.id });
    expect(call.status, `call: ${JSON.stringify(call.error)}`).toBeLessThan(300);
    const teamMatch = await matchOf(teams, 0, 1);
    await place(request, teamMatch, c3.id, Date.now() - 30 * 60_000);
    await send(request, teamMatch.id, "core.start");
    await point(request, teamMatch);
    await ageLedgerSql(teamMatch.id, 400); // last year: the date carries its year
    const veterans = await division(
      request, stale, "Veterans Singles Ladder, Autumn Block",
      [{ name: long.unbroken, people: [unbroken] }, { name: `Bartholomew Featherstonehaugh-Montgomery ${nonce}` }],
      [c3.id], zone,
    );
    const ladderMatch = await matchOf(veterans, 0, 1);
    await send(request, ladderMatch.id, "core.start");
    await point(request, ladderMatch);
    await ageLedgerSql(ladderMatch.id, 140);
    // TWO matches left in play on one court (what stg showed): a court's list with two rows.
    const block = await division(
      request, stale, "Block Booking League, Thursday Late Session",
      ["Hallelujah Okonkwo-Brightwater", "Ivy Montague-Featherington", "Jonquil Abernathy-Pemberton", "Kestrel Vandenberg-Ashcombe"].map((n) => ({ name: `${n} ${nonce}` })),
      [c2.id], zone,
    );
    const first = await matchOf(block, 0, 1);
    const second = await matchOf(block, 2, 3);
    await place(request, first, c2.id, Date.now() - 3 * 3_600_000);
    await send(request, first.id, "core.start");
    await ageLedgerSql(first.id, 21);
    await place(request, second, c2.id, Date.now() - 3_600_000);
    await send(request, second.id, "core.start");
    await point(request, second);

    const waiting = await matchOf(league, 0, 1); // long v unbroken: held by the team match, the ladder match and the called pairs match
    const dates = {
      team: await lastScoredAt(teamMatch.id),
      ladder: await lastScoredAt(ladderMatch.id),
      called: await calledAt(pairsMatch.id),
      first: await startedAt(first.id),
      second: await lastScoredAt(second.id),
    };
    expect(dayText(dates.team, zone), "premise: the oldest blocker is in another year").toMatch(/\d{4}$/);

    const compPath = await competitionPath(request, here.id);
    const focus = page.getByTestId("md-focus");
    /** The page, the focus and every box in them hold their content: no sideways scroll, nothing cut off, nothing outside. */
    const fits = async (what: string): Promise<void> => {
      await expectNoHorizontalScroll(page);
      const scan = await overflowingIn(page, '[data-testid="md-focus"]', "*", "no focus panel");
      expect(scan.clipped, `${what}: no box cuts its content off`).toEqual([]);
      const outside = await focus.evaluate((root) => {
        const bounds = root.getBoundingClientRect();
        const boxes = Array.from(root.querySelectorAll<HTMLElement>('[data-testid="md-blockers"], [data-testid="md-blockers"] *'));
        return {
          checked: boxes.length,
          out: boxes
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && (r.left < bounds.left - 1 || r.right > bounds.right + 1 || r.right > document.documentElement.clientWidth + 1);
            })
            .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? "").slice(0, 60)}"`),
        };
      });
      expect(outside.checked, `${what}: anti-vacuity, boxes of the list measured`).toBeGreaterThan(2);
      expect(outside.out, `${what}: every part of the list is inside the panel and the screen`).toEqual([]);
      // `clipped` above leaves out two kinds of overhang that the scan reports apart: a box that scrolls sideways, and one that ends
      // in an ellipsis or a line clamp. Elsewhere in the panel either may be right. Inside a blocker list neither is: a long name
      // WRAPS there, and a row that scrolled or ended in "..." would hide part of a name or a date from the person reading it.
      // The same scan, restricted to the lists and everything in them.
      const inLists = await overflowingIn(page, '[data-testid="md-focus"]', '[data-testid="md-blockers"], [data-testid="md-blockers"] *', "no focus panel");
      expect(inLists.scrollable, `${what}: nothing in a blocker list scrolls sideways`).toEqual([]);
      expect(inLists.truncatedByDesign, `${what}: nothing in a blocker list ends in an ellipsis or a line clamp`).toEqual([]);
      await expect(page.locator("body"), what).not.toContainText("Invalid Date");
    };

    let shows = 0;
    let opens = 0;
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 768 ? 640 : 900 });
      await page.goto(`${compPath}/match-day`, { waitUntil: "load" });
      await waitForHydration(page.getByTestId("md-court-row"));

      // The candidate's list, on the free court.
      await courtRow(page, c1.id).click();
      await expect(focus).toHaveAttribute("data-court-id", c1.id);
      await expect(focus).toBeVisible();
      const w = candidate(page, waiting.id);
      await expect(summaryOf(w)).toHaveText(`${fill("matchDay.blockers.count.other", { count: 3 })} · ${fill("matchDay.blockers.oldest", { date: dayText(dates.team, zone) })}`);
      await expect(rowsIn(w)).toHaveCount(0);
      await fits(`candidate collapsed at ${width}`);
      await shot(page, `${width}-1-candidate-collapsed`);
      shows += (await hitTest(toggleOf(w), `Show on the candidate at ${width}`)) > 0 ? 1 : 0;
      await toggleOf(w).click();
      await expect.poll(() => rowIds(w), { message: "oldest first" }).toEqual([teamMatch.id, ladderMatch.id, pairsMatch.id]);
      await expectRow(w, teamMatch, [c3.name, playingFor(long.alex, long.strikers)], fill("matchDay.blockers.scored", { when: dayText(dates.team, zone) }));
      await expectRow(w, ladderMatch, [uiEn["matchDay.blockers.noCourt"]!, long.unbroken], fill("matchDay.blockers.scored", { when: dayText(dates.ladder, zone) }));
      await expectRow(w, pairsMatch, [c5.name, playingFor(long.alex, long.pair)], fill("matchDay.blockers.called", { when: timeText(dates.called, zone) }));
      await fits(`candidate open at ${width}`);
      await shot(page, `${width}-2-candidate-open`);
      for (const m of [teamMatch, ladderMatch, pairsMatch]) {
        opens += (await hitTest(openOf(w, m), `Open (${m.division.name}) at ${width}`)) > 0 ? 1 : 0;
      }
      await hitTest(toggleOf(w), `Hide on the candidate at ${width}`);

      // The court's list. On a phone the focus is a screen of its own: back to the courts first.
      if (width < 768) await page.getByRole("button", { name: uiEn["matchDay.back.court"]! }).click();
      await courtRow(page, c2.id).click();
      await expect(focus).toHaveAttribute("data-court-id", c2.id);
      await expect(focus).toHaveAttribute("data-state", "in_use_elsewhere");
      // TWO matches hold this court, so the sentence above the count says nothing about how many (ruling R7, 2026-12-01).
      // Typed from the ruling, not read from the dictionary it checks.
      await expect(focus.getByText("Another competition is using this court. It can't be used from here until the court is free.", { exact: true }), `the court's sentence at ${width}`).toBeVisible();
      await expect(summaryOf(focus)).toHaveText(`${fill("matchDay.blockers.court.count.other", { count: 2 })} · ${fill("matchDay.blockers.oldest", { date: dayText(dates.first, zone) })}`);
      await expect(rowsIn(focus)).toHaveCount(0);
      await fits(`court collapsed at ${width}`);
      await shot(page, `${width}-3-court-collapsed`);
      shows += (await hitTest(toggleOf(focus), `Show on the court at ${width}`)) > 0 ? 1 : 0;
      await toggleOf(focus).click();
      await expect.poll(() => rowIds(focus), { message: "oldest first" }).toEqual([first.id, second.id]);
      await expectRow(focus, first, [fill("matchDay.match", { home: first.home, away: first.away })], fill("matchDay.blockers.started", { when: dayText(dates.first, zone) }));
      await expectRow(focus, second, [fill("matchDay.match", { home: second.home, away: second.away })], fill("matchDay.blockers.scored", { when: timeText(dates.second, zone) }));
      await fits(`court open at ${width}`);
      await shot(page, `${width}-4-court-open`);
      for (const m of [first, second]) opens += (await hitTest(openOf(focus, m), `Open (court, #${m.no}) at ${width}`)) > 0 ? 1 : 0;
    }
    expect(shows, "anti-vacuity: Show hit-tested for the candidate and the court at every width").toBe(WIDTHS.length * 2);
    expect(opens, "anti-vacuity: every Open of every row at every width").toBe(WIDTHS.length * 5);
    if (SHOTS_DIR !== "") {
      const mine = [...shotHashes].filter(([name]) => /^\d+-/.test(name));
      expect(mine, "four states at each width").toHaveLength(WIDTHS.length * 4);
      expect(new Set(mine.map(([, hash]) => hash)).size, "every picture differs").toBe(mine.length);
    }
  });
});
