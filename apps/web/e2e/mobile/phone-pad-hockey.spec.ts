import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { apiJson, expectNoHorizontalScroll, fixturePath, overflowingIn, seedRosteredFixture, TAG, withDb } from "../helpers";
import {
  closePhonePad,
  dismissPhoneSheet,
  isPhoneWidth,
  openPhoneActivity,
  openPhoneDetails,
  openPhoneMore,
  openPhonePad,
  phoneBack,
  phoneBackToStart,
  phoneDoor,
  phoneEnter,
  phoneGuardGone,
  phoneLineUndo as undo,
  phoneMoreIds,
  phoneOption,
  phonePad,
  phonePerson,
  phoneRules,
  phoneSheet,
  phoneStart,
  phoneStartAnswers,
  type KeyBox,
} from "../helpers/phone-pad";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";
import {
  answer,
  answers,
  asked,
  at,
  BAR,
  board,
  boxes,
  budget,
  clockWords,
  closeAfterTest,
  closeOpened,
  column,
  COMMON,
  courtside,
  digits,
  doubleTap,
  expectFits,
  expectInReach,
  expectNoScroll,
  key,
  keysThatStay,
  kickRow,
  LANDS_MS,
  ledger,
  lies,
  marksOf,
  MEDIUM_SHORT,
  named,
  NARROW,
  ofType,
  onThePad,
  openPad,
  PHONE,
  post,
  result,
  saved,
  score,
  SHORT,
  SIDES,
  standing,
  viewport,
  withoutTime,
  type Entry,
  type Side,
} from "./_phone-pad-kit";
import { assertV3PadHoldsAtThisWidth, projectTag } from "./_shared";

// The phone layout of the scoring pad with field hockey: the clock over a column for each team, cards that run out, three breaks, and the
// board of the shoot-out. What the board and the ledger must say is worked out here from the FIH Rules of Hockey: four quarters of 15
// minutes, a green card for 2 minutes, a yellow for 5, a red for good, and a shoot-out of five attempts each and then one by one.
// Field hockey only: phone-pad-football.spec.ts has the same board with football.
//
// What each width runs. The stages of a match, with every key measured, run on all five. The rest runs in the projects of 390 and 430, whose
// CI jobs have the time for it: a test about the narrowest phone opens a page of that size itself (`NARROW`), and says so in its title.

const COMMONEST = 390;
const WIDEST = 430;
const only = (width: number) => test.skip(viewport().width !== width, `one project is enough: ${width}`);

/** An entry with a question still open waits on the phone for as long as this at most. */
const LANDS = HOLD_MS + LANDS_MS;

/** The away team's name has 43 characters, everywhere in this file. */
const TEAMS: Record<Side, string> = { home: "Riverside HC", away: "Westbridge and District Masters Hockey Club" };
const SQUADS: Record<Side, string[]> = {
  home: ["Peter Hale", "Liam Doyle", "Joost Banks", "Carl Reidy", "Kwame Osei", "Toby Bellwood", "Marco Ortizo"],
  away: ["Jan Brandtner", "Nico Ferrolo", "Ken Itomura", "Dario Costello", "Milan Novakic", "Rafa Vegano", "Lukas Holmby"],
};
/** The last ones of a squad are on the bench. */
const BENCH = 2;
/** A quarter, in seconds. */
const QUARTER = 15 * 60;

interface Match {
  fixtureId: string;
  divisionId: string;
  label: string;
  entrant: Record<Side, string>;
  /** Everybody's id, in the order of the squad. The shirts are 1 to 7 in the same order. */
  people: Record<Side, string[]>;
}

async function seedMatch(request: APIRequestContext, label: string, { lineups = true }: { lineups?: boolean } = {}): Promise<Match> {
  const slots = (side: Side) =>
    SQUADS[side].map((fullName, index) => ({ fullName, squadNumber: index + 1, ...(index === 0 ? { positionKey: "GK" } : {}), ...(index >= SQUADS[side].length - BENCH ? { slot: "bench" as const } : {}) }));
  const seeded = await seedRosteredFixture(request, { label, sportKey: "hockey", variantKey: "fih-shootout", home: slots("home"), away: slots("away"), skipLineups: !lineups });
  const entrant = { home: seeded.homeEntrantId, away: seeded.awayEntrantId };
  await withDb(async (sql) => {
    for (const side of SIDES) await sql`update entrants set display_name = ${TEAMS[side]} where id = ${entrant[side]}`;
  });
  const people = (side: Side) => SQUADS[side].map((name) => seeded.personIds[name]!);
  return { fixtureId: seeded.fixtureId, divisionId: seeded.divisionId, label, entrant, people: { home: people("home"), away: people("away") } };
}

const clockTo = (request: APIRequestContext, match: Match, period: string, elapsed: number, running = false) =>
  post(request, match.fixtureId, "hockey.clock", { at: at(period, elapsed), running });
/** The end of a period, `elapsed` seconds into it. */
const NEXT = { Q1: "Q2", Q2: "Q3", Q3: "Q4", Q4: "FT" } as const;
const whistle = (request: APIRequestContext, match: Match, period: keyof typeof NEXT, elapsed: number) =>
  post(request, match.fixtureId, "hockey.period.advance", { to: NEXT[period], at: at(period, elapsed) });

const types = (entries: readonly Entry[]): string[] => entries.map(({ type }) => type.replace("hockey.", ""));

/** Goals and cards ask by the place in the squad. */
const player = (index: number) => `player-${index}`;
/** The two lines of running cards in a team's column. What is only read out is left out. */
const running = (page: Page, side: Side): Promise<string[]> =>
  column(page, side)
    .locator('[data-role="phone-running"] p')
    .evaluateAll((lines) => lines.map((line) => [...line.querySelectorAll("span")].filter((el) => el.children.length === 0 && !el.classList.contains("sr-only")).map((el) => el.textContent).join(" ").trim()).filter((words) => words !== ""));
const strength = (page: Page): Locator => phonePad(page).locator('[data-role="phone-clock-beside"]');
const row = (page: Page, id: string): Locator => phoneSheet(page).locator(`[data-more="${id}"]`);
/** The rows of More, in order, and how far down the screen each of them is, once the sheet has finished sliding in. */
const rowPlaces = (page: Page): Promise<[string, number][]> =>
  phoneSheet(page).evaluate(async (sheet) => {
    await Promise.all(sheet.getAnimations().map((slide) => slide.finished));
    return [...sheet.querySelectorAll("[data-more]")].map((el): [string, number] => [el.getAttribute("data-more")!, Math.round(el.getBoundingClientRect().top)]);
  });
/** Another scorer's card has reached this phone while More is open, and nothing in the list has moved from under the thumb: a tap already on its way meets
 *  the row it was meant for. `side` had no card running. The card's own row is there when More is opened again. Gives the number of rows. */
async function expectRowsHeld(page: Page, before: [string, number][], side: Side, added: string): Promise<number> {
  expect(before.length, "premise: there were rows").toBeGreaterThan(0);
  expect(before.map(([id]) => id), "premise: the card is new").not.toContain(added);
  await expect.poll(() => running(page, side), { message: "the other scorer's card is on the board under More", timeout: LANDS_MS }).toHaveLength(1);
  expect((await rowPlaces(page)).filter(([id]) => id !== added), "every row is where it was").toEqual(before);
  await dismissPhoneSheet(page);
  await openPhoneMore(page);
  await expect(row(page, added), "the row of that card").toBeEnabled();
  return before.length;
}
const sentence = (page: Page): Locator => phoneSheet(page).getByTestId("pad-sheet-context-line");
const refused = (page: Page): Locator => phonePad(page).locator('[data-role="v3-rejection"]');
const kicksCount = (page: Page): Locator => phonePad(page).locator('[data-role="phone-kicks-count"]');

const COLUMN = (side: Side): string[] => [`goal-${side}`, `card-${side}`, `corner-${side}`];
const PLAY = [...BAR, "clock", ...COLUMN("home"), ...COLUMN("away"), "undo", "period-end", "more"];
const WHO_FIRST = [...BAR, "first-home", "first-away", "undo", "more"];
const FIRST_ATTEMPT = [...BAR, "taker", "scored", "missed", "undo", "other-first", "retake", "more"];
const ATTEMPT = [...BAR, "taker", "scored", "missed", "undo", "retake", "more"];
const OVER = [...BAR, "undo"];

/** The word or the time in the clock's place is one line, and is not cut. */
async function wordFits(page: Page, shows: string): Promise<{ font: string; left: number }> {
  await expect(digits(page)).toHaveText(shows);
  const fit = await digits(page).evaluate((el) => {
    const text = document.createRange();
    text.selectNodeContents(el);
    const lines = new Set([...text.getClientRects()].map(({ top }) => Math.round(top)));
    return { lines: lines.size, cut: el.scrollWidth > el.clientWidth, font: getComputedStyle(el).fontSize, left: el.clientWidth - text.getBoundingClientRect().width };
  });
  expect({ lines: fit.lines, cut: fit.cut }, shows).toEqual({ lines: 1, cut: false });
  return fit;
}

/** Every sheet at once: it does not scroll the page, and no text in it is cut. */
async function sheetFits(page: Page, where: string): Promise<void> {
  await phoneGuardGone(page);
  await expectNoScroll(page, where);
  const { clipped } = await overflowingIn(page, '[data-role="phone-sheet"]', "*", `${where}: no sheet`);
  expect(clipped, where).toEqual([]);
}

test.afterEach(closeOpened);

test.describe("on a phone", () => {
  test.beforeEach(() => {
    test.skip(!PHONE(), "from 768 up the pad has no phone layout");
  });

  for (const [size, project] of [[COMMON, COMMONEST], [NARROW, WIDEST]] as const) {
    const where = named(size);
    test(`a whole match on a scoring link at ${where}: goals, a card that runs out, a card in a break, a corner, a substitution, a card ended early, the shoot-out, and the last attempt taken back`, async ({ browser, request }) => {
      only(project);
      test.setTimeout(budget(70));
      const match = await seedMatch(request, `Phone hockey ${TAG}-${projectTag()}`);
      const { home, away } = match.entrant;
      const page = await courtside(browser, request, match.fixtureId, size);
      const now = async () => standing(await ledger(request, match.fixtureId));
      /** The newest entry that counts, once it is there. `when`: its period, or its exact time where the rules give one. */
      const lands = (type: string, payload: object, when?: string | { period: string; elapsed: number }) =>
        expect
          .poll(async () => {
            const last = (await now()).at(-1)!;
            const { at: stamp, ...rest } = last.payload as { at?: { period: string } };
            return { type: last.type, payload: rest, when: typeof when === "string" ? stamp?.period : stamp };
          }, { timeout: LANDS_MS })
          .toEqual({ type, payload, when });
      let reached = 0;
      let stages = 0;
      let sheets = 0;
      const look = async (when: string, ids: readonly string[]) => {
        reached += await expectInReach(page, when, ids);
        await expectFits(page, when);
        stages++;
      };
      const sheet = async (when: string) => {
        await sheetFits(page, when);
        sheets++;
      };
      const gone = () => expect(phoneSheet(page)).toHaveCount(0);

      await expect(phoneStart(page)).toBeVisible({ timeout: 30_000 });
      await expectNoScroll(page, "the start screen");
      await expect(phoneBack(page), "a scoring link has nothing behind it").toHaveCount(0);
      await phoneStart(page).tap();
      await expect(phoneStartAnswers(page), "hockey asks nothing before it starts").toHaveCount(0);
      await expect(board(page)).toBeVisible({ timeout: 30_000 });
      expect(types(await now())).toEqual(["core.start"]);
      await expect(clockWords(page)).toHaveText("1st quarter");
      await expect(digits(page)).toHaveText("0:00");
      await expect(undo(page), "a start is not this scorer's to take back").toBeDisabled();
      const play = keysThatStay(page, boxes);
      await look("before the clock runs", PLAY);
      await play.look("before the clock runs");

      await key(page, "clock").tap();
      await expect(key(page, "clock")).toContainText("Pause");
      await lands("hockey.clock", { running: true }, "Q1");
      await look("the clock runs", PLAY);
      await play.look("the clock runs");

      // A goal from a corner, and who scored it.
      await key(page, "goal-home").tap();
      await expect(phoneSheet(page)).toContainText("What kind of goal?");
      await expect(phoneOption(page, "og")).toContainText(TEAMS.away);
      await sheet("what kind of goal");
      await expect(score(page, "home"), "nothing is recorded before the kind is known").toHaveText("0");
      await phoneOption(page, "pc").tap();
      await expect(asked(page)).toContainText("Who scored?");
      await expect(score(page, "home")).toHaveText("1");
      await sheet("who scored");
      await play.look("under the question");
      expect(await answers(page), "the field first, then the bench").toEqual(SQUADS.home.map((_, index) => player(index)));
      await answer(page, player(1)).tap();
      await gone();
      await lands("hockey.goal", { by: home, kind: "pc", person: match.people.home[1] }, "Q1");

      // An own goal is the defender's, and counts for the other team.
      await key(page, "goal-away").tap();
      await phoneOption(page, "og").tap();
      await expect(asked(page)).toContainText("Who put it in?");
      await sheet("who put it in");
      await answer(page, player(3)).tap();
      await gone();
      for (const side of SIDES) await expect(score(page, side)).toHaveText("1");
      await lands("hockey.goal", { by: home, kind: "og", person: match.people.home[3] }, "Q1");

      // A green card is two minutes: the clock is put on by more than that, and it is over.
      await key(page, "card-home").tap();
      await sheet("which card");
      await phoneOption(page, "green").tap();
      await expect(phoneSheet(page)).toContainText("Who was carded?");
      await sheet("who was carded");
      await phonePerson(page, match.people.home[2]!).tap();
      await expect(asked(page)).toContainText("What for?");
      await expect(asked(page).locator('[data-role="phone-follow-up-stepper"]'), "only a yellow has a time to choose").toHaveCount(0);
      await sheet("what for");
      await answer(page, "obstruction").tap();
      await gone();
      await lands("hockey.suspension.start", { by: home, class: "green", person: match.people.home[2], reason: "obstruction" }, "Q1");
      expect(await running(page, "home")).toEqual([expect.stringMatching(/^#3 [12]:\d\d$/)]);
      await expect(strength(page)).toHaveText("10 v 11");
      await play.look("a green card runs");
      await openPhoneMore(page);
      await sheet("More");
      await row(page, "clock").tap();
      await sheet("correct the clock");
      for (const seconds of [60, 60, 10]) await phoneSheet(page).locator(`[data-step="${seconds}"]`).tap();
      await phoneSheet(page).locator('[data-role="phone-clock-done"]').tap();
      await gone();
      await lands("hockey.clock", { running: true }, "Q1");
      const stamps = ofType(await now(), "hockey.clock").map((payload) => (payload.at as { elapsed: number }).elapsed);
      expect(stamps.at(-1)! - (ofType(await now(), "hockey.suspension.start")[0]!.at as { elapsed: number }).elapsed, "premise: the card's two minutes are over").toBeGreaterThanOrEqual(120);
      await expect.poll(() => running(page, "home")).toEqual([]);
      await expect(strength(page), "both teams are complete").toHaveCount(0);
      await play.look("the green card is over");

      // The end of a quarter, and a card in the break: its time starts with the next quarter.
      await expect(key(page, "period-end")).toContainText("End Q1");
      await key(page, "period-end").tap();
      await expect(phoneSheet(page)).toContainText("End the quarter?");
      await expect(sentence(page)).toHaveText([/^1st quarter · \d+:\d\d$/, "1–1", /^\d+:\d\d left to play$/]);
      await sheet("the end of a quarter");
      await phoneOption(page, "end").tap();
      await gone();
      await lands("hockey.period.advance", { to: "Q2" }, "Q1");
      await wordFits(page, "Quarter-time");
      await expect(clockWords(page)).toHaveText("Next: 2nd quarter");
      await expect(key(page, "clock")).toContainText("Start the 2nd quarter");
      await look("quarter-time", PLAY);
      await play.look("quarter-time");
      await key(page, "card-away").tap();
      await expect(phoneSheet(page)).toContainText("Its time starts with the 2nd quarter.");
      await sheet("which card, in a break");
      await phoneOption(page, "yellow").tap();
      await phonePerson(page, match.people.away[3]!).tap();
      await expect(asked(page).locator('[data-role="phone-follow-up-stepper"]')).toContainText("5 min");
      await sheet("what for, with the minutes");
      await answer(page, "dissent").tap();
      await gone();
      await lands("hockey.suspension.start", { by: away, class: "yellow", person: match.people.away[3], reason: "dissent" }, at("Q2", 0));
      expect(await running(page, "away")).toEqual(["#4 5:00"]);
      await play.look("a card in the break");
      await key(page, "clock").tap();
      await expect(key(page, "clock")).toContainText("Pause");
      await lands("hockey.clock", { running: true }, "Q2");

      await key(page, "corner-away").tap();
      await lands("hockey.set_piece", { by: away, kind: "pc" }, "Q2");
      await expect(phoneSheet(page), "a corner asks nothing").toHaveCount(0);

      await openPhoneMore(page);
      await row(page, "swap-home").tap();
      await sheet("who comes off");
      await phonePerson(page, match.people.home[2]!).tap();
      await expect(phoneSheet(page)).toContainText("Going on");
      await sheet("who goes on");
      await phonePerson(page, match.people.home[5]!).tap();
      await gone();
      await expect.poll(async () => (await now()).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "core.lineup.substitution", payload: { side: home, off: match.people.home[2], on: { personId: match.people.home[5] } } });

      await openPhoneMore(page);
      await expect(row(page, "end-away-yellow-3")).toContainText(`Yellow card, #4 Dario Costello, ${TEAMS.away}`);
      await row(page, "end-away-yellow-3").scrollIntoViewIfNeeded();
      await sheet("More with a card to end");
      await row(page, "end-away-yellow-3").tap();
      await gone();
      await lands("hockey.suspension.end", { by: away, class: "yellow", person: match.people.away[3] }, "Q2");
      expect(await running(page, "away")).toEqual([]);

      // Two more quarters. The last one is level, so the shoot-out is next.
      for (const [quarter, name, to, word, next] of [["Q2", "End Q2", "Q3", "Half-time", "3rd"], ["Q3", "End Q3", "Q4", "Three-quarter-time", "4th"]] as const) {
        await expect(key(page, "period-end")).toContainText(name);
        await key(page, "period-end").tap();
        await phoneOption(page, "end").tap();
        await gone();
        await lands("hockey.period.advance", { to }, quarter);
        await wordFits(page, word);
        await expect(clockWords(page)).toHaveText(`Next: ${next} quarter`);
        await play.look(word);
        await key(page, "clock").tap();
        await expect(key(page, "clock")).toContainText("Pause");
        await lands("hockey.clock", { running: true }, to);
      }
      await expect(key(page, "period-end")).toContainText("Full time");
      await key(page, "period-end").tap();
      await expect(phoneSheet(page)).toContainText("End the match?");
      await expect(sentence(page).last()).toHaveText("The score is level, so the shoot-out comes next.");
      await sheet("the end of the match");
      play.verdict(`${where} play`);
      await phoneOption(page, "end").tap();
      await gone();
      await lands("hockey.period.advance", { to: "FT" }, "Q4");
      await expect(phonePad(page)).toContainText("Which team goes first?");
      await look("who goes first", WHO_FIRST);
      await key(page, "first-home").tap();
      await expect(kicksCount(page)).toHaveText("Attempt 1 of 5");
      await look("before the first attempt", FIRST_ATTEMPT);
      const last = keysThatStay(page, async (it) => (await boxes(it)).filter(({ id }) => id === "retake" || id === "more"));
      await last.look("before the first attempt");

      /** `named`: who takes it is on the key already. */
      const attempt = async (index: number, end: "scored" | "missed" | "retake", named = false) => {
        await expect(key(page, end), "the keys rest after an attempt, and come back").toBeEnabled();
        const side: Side = (await kickRow(page, "home").locator('[data-mark="next"]').count()) > 0 ? "home" : "away";
        if (!named) {
          await expect(key(page, "taker"), "every attempt asks again").toContainText("Optional");
          await key(page, "taker").tap();
          await sheet("who is taking it");
          await phonePerson(page, match.people[side][index]!).tap();
          await gone();
        }
        await expect(key(page, "taker")).toContainText(SQUADS[side][index]!);
        await key(page, end).tap();
        await lands("hockey.shootout.attempt", { by: match.entrant[side], person: match.people[side][index], scored: end === "scored", ...(end === "retake" ? { void: true } : {}) });
      };
      await attempt(1, "scored");
      await look("the second attempt", ATTEMPT);
      await last.look("the second attempt");
      const keys = keysThatStay(page, boxes);
      await keys.look("the second attempt");
      await attempt(1, "missed");
      await attempt(3, "retake");
      expect(await marksOf(page, "home"), "an attempt that is taken again is still to come").toEqual(["scored", "next", "open", "open", "open"]);
      expect(await marksOf(page, "away")).toEqual(["missed", "open", "open", "open", "open"]);
      await attempt(3, "scored", true);
      await attempt(4, "missed");
      await attempt(4, "scored");
      await expect(key(page, "missed")).toBeEnabled();
      await keys.look("the sixth attempt");
      await last.look("the sixth attempt");
      await expect(result(page), "3-0 with three to come is not over").toHaveCount(0);
      await attempt(0, "missed");

      // Three scored, and two left for a team that has none: nobody can change it.
      const isOver = async (when: string) => {
        await expect(result(page), when).toHaveText(`${TEAMS.home} won 3–0 in the shoot-out`);
        await lands("hockey.shootout.attempt", { by: away, person: match.people.away[0], scored: false });
        await expect(undo(page)).toBeEnabled();
        await look(when, OVER);
      };
      await isOver("the match is over");
      const deciding = (await now()).at(-1)!;
      await undo(page).tap();
      await expect(result(page)).toHaveCount(0);
      await expect.poll(async () => (await ledger(request, match.fixtureId)).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "core.void", payload: { event_id: deciding.id } });
      await expect(key(page, "missed")).toBeEnabled();
      await look("the deciding attempt was taken back", ATTEMPT);
      await keys.look("the deciding attempt was taken back");
      await attempt(0, "missed", true);
      await isOver("the match is over again");
      keys.verdict(`${where} the shoot-out`);
      last.verdict(`${where} Retake and More`);

      // All that counts, in order.
      expect(types(await now())).toEqual([
        "core.start", "clock", "goal", "goal", "suspension.start", "clock",
        "period.advance", "suspension.start", "clock", "set_piece", "core.lineup.substitution", "suspension.end",
        "period.advance", "clock", "period.advance", "clock", "period.advance",
        ...Array.from({ length: 7 }, () => "shootout.attempt"),
      ]);
      console.log(`[phone-pad ${projectTag()} ${where}] a whole match: ${stages} stages and ${sheets} sheets looked at, ${reached} controls in reach, 0 too small or covered`);
      expect([stages, sheets]).toEqual([9, 21]);
    });
  }

  test("every stage of a match with three cards on each side: each key in reach, none of them moves, nothing scrolls, and the longest word fits its place", async ({ browser, request }) => {
    // The two short screens in the projects that have the time.
    const short = { [COMMONEST]: MEDIUM_SHORT, [WIDEST]: SHORT }[viewport().width];
    const sizes = [viewport(), ...(short === undefined ? [] : [short])];
    test.setTimeout(budget(14 * sizes.length + 20));
    const match = await seedMatch(request, `Phone hockey stages ${TAG}-${projectTag()}`);
    const send = (type: string, payload: object) => post(request, match.fixtureId, type, payload);
    await send("core.start", {});
    /** Three yellows for each team with ten seconds of the quarter to go: five minutes, so 4:50 of each is left for the next one. */
    const cards = async (period: string) => {
      for (const side of SIDES) for (const index of [1, 2, 3]) await send("hockey.suspension.start", { by: match.entrant[side], class: "yellow", person: match.people[side][index], at: at(period, QUARTER - 10) });
    };
    await cards("Q1");

    const pages: { where: string; page: Page; play: ReturnType<typeof keysThatStay>; attempts: ReturnType<typeof keysThatStay>; last: ReturnType<typeof keysThatStay> }[] = [];
    let reached = 0;
    let stages = 0;
    let marked = 0;
    let least = Infinity;
    /** The same look at every size, after the page has read the match again. */
    const each = async (stage: string, ids: readonly string[], ready: (page: Page) => Promise<void>, stay: "play" | "attempts" | null) => {
      for (const it of pages) {
        if (stages >= sizes.length) await it.page.reload({ waitUntil: "load" });
        await onThePad(it.page);
        const where = `${it.where}, ${stage}`;
        await ready(it.page);
        reached += await expectInReach(it.page, where, ids);
        await expectFits(it.page, where);
        if (stay !== null) await it[stay].look(where);
        if (ids.includes("retake")) await it.last.look(where);
        stages++;
      }
    };
    /** The clock's place, and both columns full: two cards with their time, and one more. */
    const inPlay = (shows: string, words: string) => async (page: Page) => {
      least = Math.min(least, (await wordFits(page, shows)).left);
      await expect(clockWords(page)).toHaveText(words);
      for (const side of SIDES) {
        expect(await running(page, side), `${shows}, ${side}`).toEqual(["#2 4:50", "#3 4:50 +1"]);
        marked++;
      }
      await expect(strength(page)).toHaveText("8 v 8");
    };

    await clockTo(request, match, "Q1", 17 * 60 + 5);
    for (const size of sizes) {
      const page = await courtside(browser, request, match.fixtureId, size);
      const rowOf = async (it: Page): Promise<KeyBox[]> => (await boxes(it)).filter(({ id }) => id === "retake" || id === "more");
      pages.push({ where: named(size), page, play: keysThatStay(page, boxes), attempts: keysThatStay(page, boxes), last: keysThatStay(page, rowOf) });
    }
    // The quarter has gone two minutes over. A card does not run in those.
    await each("past the end of a quarter", PLAY, inPlay("17:05", "1st quarter"), "play");
    await whistle(request, match, "Q1", 17 * 60 + 5);
    await each("quarter-time", PLAY, inPlay("Quarter-time", "Next: 2nd quarter"), "play");
    // Those cards are over by the third quarter, and there are six more in the break with the longest word.
    await whistle(request, match, "Q2", QUARTER);
    await cards("Q3");
    await whistle(request, match, "Q3", QUARTER);
    await each("three-quarter-time", PLAY, inPlay("Three-quarter-time", "Next: 4th quarter"), "play");
    await whistle(request, match, "Q4", QUARTER);
    await each("who goes first", WHO_FIRST, async (page) => expect(phonePad(page)).toContainText("Which team goes first?"), null);
    await each("the first attempt", FIRST_ATTEMPT, async (page) => {
      await key(page, "first-home").tap();
      await expect(kicksCount(page)).toHaveText("Attempt 1 of 5");
      await phoneGuardGone(page);
    }, null);
    const attempt = (side: Side, scored: boolean) => send("hockey.shootout.attempt", { by: match.entrant[side], scored });
    await attempt("home", true);
    await each("the second attempt", ATTEMPT, async (page) => expect.poll(() => marksOf(page, "home")).toEqual(["scored", "open", "open", "open", "open"]), "attempts");
    for (const side of ["away", "home", "away", "home", "away", "home", "away", "home", "away"] as const) await attempt(side, true);
    await each("sudden death", ATTEMPT, async (page) => expect(kicksCount(page)).toHaveText("Sudden death"), "attempts");
    // The team that went second goes first now.
    await attempt("away", true);
    await attempt("home", false);
    await each("the result", OVER, async (page) => expect(result(page)).toHaveText(`${TEAMS.away} won 6–5 in the shoot-out`), null);

    for (const { where, play, attempts, last } of pages) {
      play.verdict(`${where} play`);
      attempts.verdict(`${where} attempts`);
      last.verdict(`${where} Retake and More`);
    }
    console.log(`[phone-pad ${projectTag()}] ${stages} stages at ${pages.map(({ where }) => where).join(" and ")}: ${reached} controls in reach, 0 too small or covered; ${marked} full columns; the clock's place has at least ${least.toFixed(1)}px left`);
    expect([stages, marked]).toEqual([8 * sizes.length, 6 * sizes.length]);
  });

  test(`the word of each break in four languages at ${named(NARROW)}: one line, not cut, and no key moves`, async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(4 * 4 * 2));
    const words = {
      en: ["Quarter-time", "Half-time", "Three-quarter-time"],
      es: ["Fin del 1.er cuarto", "Descanso", "Fin del 3.er cuarto"],
      fr: ["Fin du 1er quart", "Mi-temps", "Fin du 3e quart"],
      nl: ["Einde eerste kwart", "Rust", "Einde derde kwart"],
    };
    const match = await seedMatch(request, `Phone hockey words ${TAG}`);
    await post(request, match.fixtureId, "core.start", {});
    await clockTo(request, match, "Q1", 300);
    const pages: { language: keyof typeof words; page: Page; keys: ReturnType<typeof keysThatStay> }[] = [];
    for (const language of Object.keys(words) as (keyof typeof words)[]) {
      const page = await courtside(browser, request, match.fixtureId, NARROW);
      await page.context().addCookies([{ name: "seazn_locale", value: language, url: new URL(page.url()).origin }]);
      await page.reload({ waitUntil: "load" });
      await onThePad(page);
      const keys = keysThatStay(page, boxes);
      await wordFits(page, "5:00");
      await keys.look("in play");
      pages.push({ language, page, keys });
    }
    const sizes: string[] = [];
    for (const [index, quarter] of (["Q1", "Q2", "Q3"] as const).entries()) {
      await whistle(request, match, quarter, QUARTER);
      for (const { language, page, keys } of pages) {
        await page.reload({ waitUntil: "load" });
        await onThePad(page);
        const word = words[language][index]!;
        const { font } = await wordFits(page, word);
        await keys.look(word);
        reachedAll(await expectInReach(page, `${language}: ${word}`, PLAY));
        await expectFits(page, `${language}: ${word}`);
        // The key beside it has more to say in a break than in play.
        const inside = await key(page, "clock").evaluate((el) => {
          const text = document.createRange();
          text.selectNodeContents(el);
          const [ink, box] = [text.getBoundingClientRect(), el.getBoundingClientRect()];
          return ink.left >= box.left && ink.right <= box.right && ink.top >= box.top - 0.5 && ink.bottom <= box.bottom + 0.5;
        });
        expect(inside, `${language}: the start key holds its words`).toBe(true);
        sizes.push(`${language} "${word}" ${font}`);
      }
    }
    for (const { language, keys } of pages) keys.verdict(`${named(NARROW)} ${language}`);
    console.log(`[phone-pad hockey words ${named(NARROW)}] ${sizes.length} words, one line each, 0 cut: ${sizes.join("; ")}`);
    expect(sizes).toHaveLength(12);

    function reachedAll(count: number) {
      expect(count).toBe(PLAY.length);
    }
  });

  test("a scorer who never starts the clock: only a first card has a time, and the word of the break goes with the next goal", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(16));
    const match = await seedMatch(request, `Phone hockey no clock ${TAG}-${projectTag()}`);
    const { home, away } = match.entrant;
    const page = await courtside(browser, request, match.fixtureId);
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    await key(page, "card-home").tap();
    await phoneOption(page, "green").tap();
    await phonePerson(page, match.people.home[1]!).tap();
    await answer(page, "tripping").tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    expect(await running(page, "home"), "nobody knows how much of it is left").toEqual(["#2"]);
    await key(page, "goal-away").tap();
    await phoneOption(page, "fg").tap();
    await answer(page, player(4)).tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await key(page, "period-end").tap();
    await phoneOption(page, "end").tap();
    await expect(digits(page)).toHaveText("Quarter-time");
    await key(page, "goal-home").tap();
    await phoneOption(page, "fg").tap();
    await asked(page).locator('[data-role="phone-follow-up-skip"]').tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await expect(clockWords(page), "somebody scored, so the break is over").toHaveText("2nd quarter");
    await expect(digits(page)).not.toHaveText("Quarter-time");
    await expect(refused(page)).toHaveCount(0);
    await expect.poll(async () => standing(await ledger(request, match.fixtureId)).map(({ type, payload }) => ({ type, payload })), { timeout: LANDS }).toEqual([
      { type: "core.start", payload: {} },
      { type: "hockey.suspension.start", payload: { by: home, class: "green", person: match.people.home[1], reason: "tripping", at: at("Q1", 0) } },
      { type: "hockey.goal", payload: { by: away, kind: "fg", person: match.people.away[4] } },
      { type: "hockey.period.advance", payload: { to: "Q2", at: expect.objectContaining({ period: "Q1" }) } },
      { type: "hockey.goal", payload: { by: home, kind: "fg" } },
    ]);
  });

  test("two scorers: one ends the quarter while the other gives a card, starts the next while the other records a goal, and gives a card while the other has More open", async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(24));
    const match = await seedMatch(request, `Phone hockey two ${TAG}-${projectTag()}`);
    const { home, away } = match.entrant;
    await post(request, match.fixtureId, "core.start", {});
    await clockTo(request, match, "Q1", 14 * 60, true);
    const [first, second] = [await openPad(browser, request, match), await openPad(browser, request, match)];
    const now = async () => standing(await ledger(request, match.fixtureId));

    await key(first, "card-home").tap();
    await phoneOption(first, "green").tap();
    await expect(phoneSheet(first)).toContainText("Who was carded?");
    await key(second, "period-end").tap();
    await phoneOption(second, "end").tap();
    await expect.poll(async () => types(await now()), { timeout: LANDS_MS }).toEqual(["core.start", "clock", "period.advance"]);
    await expect(digits(first), "premise: the first phone knows of it, under its question").toHaveText("Quarter-time", { timeout: LANDS_MS });
    await expect(phoneSheet(first), "and the question is still there").toContainText("Who was carded?");
    await phonePerson(first, match.people.home[2]!).tap();
    await answer(first, "hooking").tap();
    await expect(phoneSheet(first)).toHaveCount(0);
    // The quarter it was given in is over, so its two minutes start with the next.
    await expect.poll(async () => (await now()).at(-1), { timeout: LANDS }).toMatchObject({ type: "hockey.suspension.start", payload: { by: home, class: "green", person: match.people.home[2], reason: "hooking", at: at("Q2", 0) } });
    expect(await running(first, "home")).toEqual(["#3 2:00"]);

    await key(first, "goal-away").tap();
    await expect(phoneSheet(first)).toContainText("What kind of goal?");
    await key(second, "clock").tap();
    await expect(key(first, "clock"), "premise: the clock runs on the first phone").toContainText("Pause", { timeout: LANDS_MS });
    await phoneOption(first, "fg").tap();
    await answer(first, player(2)).tap();
    await expect(phoneSheet(first)).toHaveCount(0);
    // The goal key was pressed before anybody started the clock.
    await expect.poll(async () => (await now()).at(-1), { timeout: LANDS }).toMatchObject({ type: "hockey.goal", payload: { by: away, kind: "fg", person: match.people.away[2], at: at("Q2", 0) } });
    for (const page of [first, second]) {
      await expect(refused(page)).toHaveCount(0);
      await expect(score(page, "away")).toHaveText("1", { timeout: LANDS_MS });
    }
    expect(types(await now())).toEqual(["core.start", "clock", "period.advance", "suspension.start", "clock", "goal"]);

    // One has More open while the other gives a card. The list is short here, so there is room for one more row.
    await openPhoneMore(first);
    await phoneGuardGone(first);
    expect(await running(first, "away")).toEqual([]);
    const before = await rowPlaces(first);
    await key(second, "card-away").tap();
    await phoneOption(second, "yellow").tap();
    await phonePerson(second, match.people.away[4]!).tap();
    await answer(second, "dissent").tap();
    await expect(phoneSheet(second)).toHaveCount(0);
    console.log(`[phone-pad hockey two scorers] ${await expectRowsHeld(first, before, "away", "end-away-yellow-4")} rows of a short More held to their place`);
  });

  test("a card runs out: on the board no key moves, and in More its row stays, switched off, also when another scorer adds a card", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(12) + 60_000);
    const match = await seedMatch(request, `Phone hockey runs out ${TAG}-${projectTag()}`);
    const card = (side: Side, index: number, cls: string, elapsed: number) => post(request, match.fixtureId, "hockey.suspension.start", { by: match.entrant[side], class: cls, person: match.people[side][index], at: at("Q1", elapsed) });
    await post(request, match.fixtureId, "core.start", {});
    await card("home", 1, "green", 0);
    await card("away", 1, "green", 30);
    await card("away", 2, "yellow", 30);
    // Home's green card has twenty seconds left, and the away team's fifty.
    await clockTo(request, match, "Q1", 100, true);
    const page = await openPad(browser, request, match);
    const keys = keysThatStay(page, boxes);
    expect(await running(page, "home"), "premise: it still runs").toEqual([expect.stringMatching(/^#2 0:\d\d$/)]);
    await keys.look("both green cards run");
    await expect.poll(() => running(page, "home"), { timeout: 40_000, intervals: [100] }).toEqual([]);
    await keys.look("the first one is over");
    await expect(strength(page)).toHaveText("11 v 9");

    await openPhoneMore(page);
    await phoneGuardGone(page);
    const [over, next] = ["end-away-green-1", "end-away-yellow-2"];
    expect(await phoneMoreIds(page)).toContain(over);
    await expect(row(page, over), "premise: it still runs").toBeEnabled();
    const before = await rowPlaces(page);
    await expect(row(page, over), "its time is up").toBeDisabled({ timeout: 60_000 });
    await expect(row(page, next)).toBeEnabled();
    expect(await rowPlaces(page), "every row is where it was").toEqual(before);
    // Two minutes of green have gone since 0:30.
    await card("home", 3, "yellow", 150);
    console.log(`[phone-pad hockey runs out] ${await expectRowsHeld(page, before, "home", "end-home-yellow-3")} rows of a full More held to their place`);
    await dismissPhoneSheet(page);
    await expect.poll(() => running(page, "away")).toEqual([expect.stringMatching(/^#3 \d:\d\d$/)]);
    await keys.look("after More");
    keys.verdict("a card runs out");
  });

  test("Undo after each kind of entry: it is gone from the board and from the ledger", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(50));
    const match = await seedMatch(request, `Phone hockey undo ${TAG}-${projectTag()}`);
    const page = await courtside(browser, request, match.fixtureId);
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    const skip = () => asked(page).locator('[data-role="phone-follow-up-skip"]').tap();
    const counts = async () => types(standing(await ledger(request, match.fixtureId)));
    let taken = 0;
    /** One entry, that it is there, Undo, and that all is as before. */
    const back = async (what: string, type: string, record: () => Promise<void>) => {
      const before = await counts();
      await record();
      await expect(phoneSheet(page), what).toHaveCount(0);
      await expect.poll(counts, { timeout: LANDS, message: what }).toEqual([...before, type]);
      await expect(undo(page), what).toBeEnabled();
      await undo(page).tap();
      await expect.poll(counts, { timeout: LANDS, message: `${what}, taken back` }).toEqual(before);
      await expect(refused(page), what).toHaveCount(0);
      taken++;
    };
    await back("the clock", "clock", () => key(page, "clock").tap());
    await expect(key(page, "clock")).toContainText("Start");
    await key(page, "clock").tap();
    await expect(key(page, "clock")).toContainText("Pause");
    await expect.poll(counts, { timeout: LANDS_MS }).toEqual(["core.start", "clock"]);
    await back("a goal", "goal", async () => {
      await key(page, "goal-home").tap();
      await phoneOption(page, "stroke").tap();
      await skip();
    });
    await expect(score(page, "home")).toHaveText("0");
    await back("a card", "suspension.start", async () => {
      await key(page, "card-away").tap();
      await phoneOption(page, "yellow").tap();
      await phonePerson(page, match.people.away[1]!).tap();
      await skip();
    });
    expect(await running(page, "away")).toEqual([]);
    await back("a corner", "set_piece", () => key(page, "corner-home").tap());
    await back("a stroke", "set_piece", async () => {
      await openPhoneMore(page);
      await row(page, "stroke-away").tap();
      await phoneOption(page, "saved").tap();
      await skip();
    });
    await back("a shot", "shot", async () => {
      await openPhoneMore(page);
      await row(page, "shot-home").tap();
      await phoneOption(page, "missed").tap();
      if ((await asked(page).count()) > 0) await skip();
    });
    await back("a substitution", "core.lineup.substitution", async () => {
      await openPhoneMore(page);
      await row(page, "swap-away").tap();
      await phonePerson(page, match.people.away[4]!).tap();
      await phonePerson(page, match.people.away[6]!).tap();
    });
    await back("the end of a quarter", "period.advance", async () => {
      await key(page, "period-end").tap();
      await phoneOption(page, "end").tap();
      await expect(digits(page)).toHaveText("Quarter-time");
    });
    await expect(clockWords(page)).toHaveText("1st quarter");

    for (const quarter of ["Q1", "Q2", "Q3", "Q4"] as const) await whistle(request, match, quarter, QUARTER);
    await page.reload({ waitUntil: "load" });
    await onThePad(page);
    await key(page, "first-away").tap();
    await back("an attempt", "shootout.attempt", async () => {
      await expect(key(page, "missed")).toBeEnabled();
      await key(page, "missed").tap();
    });
    expect(await marksOf(page, "away"), "nobody has gone").toEqual(["next", "open", "open", "open", "open"]);
    expect(taken).toBe(9);
  });

  test("on the organiser's page: Back twice to a page that has the score, and a goal taken back in the history", async ({ page, request }) => {
    only(WIDEST);
    test.setTimeout(budget(18));
    const match = await seedMatch(request, `Phone hockey organiser ${TAG}-${projectTag()}`);
    const rows = async () => standing(await ledger(request, match.fixtureId));
    await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
    await expect(phoneDoor(page)).toHaveText("Start match", { timeout: 30_000 });
    await openPhonePad(page);
    await phoneStart(page).click();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    await key(page, "goal-home").click();
    await phoneOption(page, "fg").click();
    await answer(page, player(1)).click();
    await expect(phoneSheet(page)).toHaveCount(0);
    await expect.poll(async () => ofType(await rows(), "hockey.goal").map(withoutTime), { timeout: LANDS }).toEqual([{ by: match.entrant.home, kind: "fg", person: match.people.home[1] }]);
    const goal = (await rows()).at(-1)!;

    // Back is the first thing on the bar.
    const [back, details] = [(await phoneBack(page).boundingBox())!, (await phonePad(page).locator('[data-role="phone-details"]').boundingBox())!];
    expect(back.x, "at the left edge").toBeLessThan(12);
    expect(back.x + back.width, "before everything else").toBeLessThan(details.x);
    await phoneBackToStart(page);
    await expect(phoneBack(page), "here the start screen has a page behind it").toBeVisible();
    await phoneGuardGone(page);
    await phoneBack(page).click();
    await expect(phonePad(page)).toHaveCount(0);
    await expect(page.locator('[data-role="phone-pad-score"]')).toHaveText(/^1\D+0 Q1\s*$/);
    await expect(phoneDoor(page)).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Continue scoring, and the phone turned on its side and back: the same board, and nothing sent.
    await openPhonePad(page);
    if ((await phoneEnter(page).count()) > 0) await phoneEnter(page).click();
    await expect(board(page)).toBeVisible();
    const kept = await ledger(request, match.fixtureId);
    const size = viewport();
    await page.setViewportSize({ width: size.height, height: size.width });
    await expectNoHorizontalScroll(page);
    await page.setViewportSize(size);
    await openPhonePad(page);
    if ((await phoneEnter(page).count()) > 0) await phoneEnter(page).click();
    await expect(score(page, "home")).toHaveText("1");
    await expectInReach(page, "turned and turned back", PLAY);
    expect(await ledger(request, match.fixtureId)).toEqual(kept);

    // The history has the goal, and takes it back.
    await openPhoneActivity(page);
    const entry = phoneSheet(page).locator(`[data-role="v3-activity-row"][data-event-id="${goal.id}"]`);
    await expect(entry).toContainText("Liam Doyle");
    await expectNoScroll(page, "the history");
    await entry.locator('[data-role="v3-activity-void"]').click();
    await entry.locator('[data-role="v3-activity-void-confirm"]').click();
    await expect.poll(async () => types(await rows()), { timeout: LANDS_MS }).toEqual(["core.start"]);
    await dismissPhoneSheet(page);
    await expect(score(page, "home")).toHaveText("0");
    await closePhonePad(page);
    await expect(page.locator('[data-role="phone-pad-score"]')).toHaveText(/^0\D+0 Q1\s*$/);
  });

  test("on a scoring link: Back is the start screen and no further, the clock runs on, the match in words, and a card taken back on another phone", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(18));
    const match = await seedMatch(request, `Phone hockey link ${TAG}-${projectTag()}`);
    // The seed gives the competition and the division one name, and then nobody could tell which of the two a line says.
    const division = "Under 16 Girls";
    await withDb(async (sql) => sql`update divisions set name = ${division} where id = ${match.divisionId}`);
    await post(request, match.fixtureId, "core.start", {});
    await clockTo(request, match, "Q1", 60, true);
    const page = await openPad(browser, request, match);
    await key(page, "card-away").tap();
    await phoneOption(page, "yellow").tap();
    await phonePerson(page, match.people.away[1]!).tap();
    await answer(page, "time_wasting").tap();
    await expect.poll(async () => ofType(standing(await ledger(request, match.fixtureId)), "hockey.suspension.start").map(withoutTime), { timeout: LANDS }).toEqual([{ by: match.entrant.away, class: "yellow", person: match.people.away[1], reason: "time_wasting" }]);
    const before = await ledger(request, match.fixtureId);
    const seconds = async () => {
      const [minutes, rest] = (await digits(page).innerText()).split(":").map(Number);
      return minutes! * 60 + rest!;
    };
    const showed = await seconds();

    // The information: the match in the words the test made it with, its rules, and how much is recorded.
    const fixture = await apiJson<{ fixture_no: number; round_no: number }>(request, `/api/v1/fixtures/${match.fixtureId}`);
    const place = [match.label, division, `League · Round ${fixture.data!.round_no} · Match ${fixture.data!.fixture_no}`];
    await phoneGuardGone(page);
    await phoneBack(page).tap();
    await expect(phoneEnter(page)).toHaveText("Continue scoring");
    await expect(phoneBack(page), "nothing is behind a scoring link").toHaveCount(0);
    await expect(phonePad(page).locator('[data-role="phone-place"] p')).toHaveText(place);
    await expectNoScroll(page, "the start screen of a match that has begun");
    await phoneGuardGone(page);
    await page.waitForTimeout(2_000);
    await phoneEnter(page).tap();
    await expect(board(page)).toBeVisible();
    expect(await seconds(), "the clock did not wait").toBeGreaterThanOrEqual(showed + 2);
    expect(await ledger(request, match.fixtureId), "going there and back sends nothing").toEqual(before);
    await openPhoneDetails(page);
    await expect(phoneSheet(page).locator('[data-role="phone-place"] p')).toHaveText(place);
    await expect(phoneRules(page)).toContainText("4 quarters of 15 min");
    await expect(phoneSheet(page).locator('[data-role="v3-recording-chip"]')).toBeVisible();
    await expectNoScroll(page, "the match details");
    await dismissPhoneSheet(page);

    // The history. This phone's own Undo has the card, so the sheet offers no second way to it.
    const card = standing(before).at(-1)!;
    const line = (it: Page) => phoneSheet(it).locator(`[data-role="v3-activity-row"][data-event-id="${card.id}"]`);
    await openPhoneActivity(page);
    for (const part of [TEAMS.away, "Yellow card", "Nico Ferrolo"]) await expect(line(page)).toContainText(part);
    await expect(phoneSheet(page).getByTestId("device-void-mine")).toHaveCount(0);
    await dismissPhoneSheet(page);
    // The same link on another phone, which knows nothing of what was tapped here.
    const phone = await browser.newContext({ viewport: viewport(), hasTouch: true, isMobile: true, storageState: { cookies: [], origins: [] } });
    closeAfterTest(() => phone.close());
    const second = await phone.newPage();
    await second.goto(page.url(), { waitUntil: "load" });
    await onThePad(second);
    expect(await running(second, "away")).toEqual([expect.stringMatching(/^#2 4:\d\d$/)]);
    await expect(undo(second), "it was not recorded on this phone").toBeDisabled();
    await openPhoneActivity(second);
    await expect(phoneSheet(second).getByTestId("device-void-which")).toContainText(/yellow/i);
    await expect(phoneSheet(second).getByTestId("device-void-mine")).toContainText("Void my last entry");
    await phoneSheet(second).getByTestId("device-void-mine").tap();
    await expect.poll(async () => (await ledger(request, match.fixtureId)).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "core.void", payload: { event_id: card.id } });
    await dismissPhoneSheet(second);
    await expect.poll(() => running(second, "away")).toEqual([]);
  });

  test("a double tap is one entry: Goal asks once with nothing picked, a kind of goal names nobody, and one attempt", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(14) + 2 * HOLD_MS);
    const match = await seedMatch(request, `Phone hockey taps ${TAG}-${projectTag()}`);
    const page = await courtside(browser, request, match.fixtureId);
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    // Where on the Goal key a kind of goal comes up: the sheet is longer than the key, with a little space between its answers.
    await key(page, "goal-home").tap();
    await phoneGuardGone(page);
    const kinds = await phoneSheet(page).locator("[data-choice-option-id]").evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map(({ top, bottom }) => ({ top, bottom })));
    await dismissPhoneSheet(page);
    const goal = (await key(page, "goal-home").boundingBox())!;
    const both = kinds.map(({ top, bottom }) => [Math.max(top, goal.y), Math.min(bottom, goal.y + goal.height)] as const).toSorted(([a, b], [c, d]) => d - c - (b - a))[0]!;
    expect(both[1] - both[0], "premise: they lie on each other").toBeGreaterThan(10);
    const spot: [number, number] = [goal.x + goal.width / 2, (both[0] + both[1]) / 2];
    await phoneGuardGone(page);
    await expect(key(page, "goal-home")).toBeEnabled();
    for (let taps = 0; taps < 2; taps++) await page.touchscreen.tap(...spot);
    await expect(phoneSheet(page), "the second tap picked no kind").toContainText("What kind of goal?");
    await phoneGuardGone(page);
    await expect(phoneSheet(page)).toContainText("What kind of goal?");
    await expect(score(page, "home")).toHaveText("0");
    expect(await lies(page, spot, "data-choice-option-id"), "premise: the second tap fell where a kind of goal came up").not.toBeNull();
    const picked = await doubleTap(page, phoneOption(page, "pc"));
    await expect(asked(page), "the second tap named nobody").toContainText("Who scored?");
    await phoneGuardGone(page);
    await expect(asked(page)).toContainText("Who scored?");
    expect(await lies(page, picked, "data-answer"), "premise: the second tap fell on somebody's name").toMatch(/^player-\d+$/);
    await expect(score(page, "home")).toHaveText("1");
    await asked(page).locator('[data-role="phone-follow-up-skip"]').tap();
    await key(page, "clock").tap();
    // The pad sends in order: whatever else a tap left behind would be there before the clock.
    await expect.poll(async () => types(await ledger(request, match.fixtureId)), { timeout: LANDS }).toEqual(["core.start", "goal", "clock"]);
    expect(ofType(await ledger(request, match.fixtureId), "hockey.goal").map(withoutTime), "nobody is named").toEqual([{ by: match.entrant.home, kind: "pc" }]);

    const attempts = await seedMatch(request, `Phone hockey attempts ${TAG}-${projectTag()}`);
    await post(request, attempts.fixtureId, "core.start", {});
    for (const quarter of ["Q1", "Q2", "Q3", "Q4"] as const) await whistle(request, attempts, quarter, QUARTER);
    const shootout = await openPad(browser, request, attempts);
    await key(shootout, "first-home").tap();
    const pressed = await doubleTap(shootout, key(shootout, "scored"));
    await expect(kickRow(shootout, "home").locator('[data-role="phone-kick-score"]')).toHaveText("1");
    await expect(key(shootout, "missed"), "the keys come back, for the other team").toBeEnabled();
    expect(await lies(shootout, pressed, "data-key"), "premise: a second tap there is an attempt of the other team").toBe("scored");
    expect(await marksOf(shootout, "home")).toEqual(["scored", "open", "open", "open", "open"]);
    expect(await marksOf(shootout, "away"), "nobody has gone for them").toEqual(["next", "open", "open", "open", "open"]);
    await key(shootout, "missed").tap();
    await expect.poll(async () => ofType(await ledger(request, attempts.fixtureId), "hockey.shootout.attempt"), { timeout: LANDS }).toEqual([
      { by: attempts.entrant.home, scored: true },
      { by: attempts.entrant.away, scored: false },
    ]);
  });

  test("no line-up: a goal, a card, a stroke and an attempt name nobody and ask for nobody, and there is no substitution anywhere", async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(20));
    const match = await seedMatch(request, `Phone hockey no lineup ${TAG}-${projectTag()}`, { lineups: false });
    const { home, away } = match.entrant;
    const page = await courtside(browser, request, match.fixtureId);
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    await expectInReach(page, "no line-up", PLAY);
    await expectFits(page, "no line-up");
    for (const side of SIDES) await expect(column(page, side).locator('[data-role="phone-note"]')).toHaveText("No lineup submitted.");
    await openPhoneMore(page);
    expect(await phoneMoreIds(page), "a clock that never ran has nothing to correct").toEqual(["stroke-home", "stroke-away", "shot-home", "shot-away"]);
    await expect(phoneSheet(page)).not.toContainText("Substitution");
    await dismissPhoneSheet(page);
    await key(page, "goal-home").tap();
    await phoneOption(page, "fg").tap();
    await expect(phoneSheet(page), "there is nobody to ask for").toHaveCount(0);
    await expect(score(page, "home")).toHaveText("1");
    await key(page, "card-away").tap();
    await phoneOption(page, "green").tap();
    await expect(asked(page), "who it was is not asked").toContainText("What for?");
    await answer(page, "dissent").tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await openPhoneMore(page);
    await row(page, "stroke-away").tap();
    await phoneOption(page, "scored").tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    const detail = phonePad(page).locator('[data-role="phone-add-detail"]');
    await expect(detail, "nothing to add").toHaveCount(0);
    const sent = async () => (await ledger(request, match.fixtureId)).map(({ type, payload }) => ({ type, payload: withoutTime(payload) }));
    await expect.poll(sent, { timeout: LANDS }).toEqual([
      { type: "core.start", payload: {} },
      { type: "hockey.goal", payload: { by: home, kind: "fg" } },
      { type: "hockey.suspension.start", payload: { by: away, class: "green", reason: "dissent" } },
      { type: "hockey.set_piece", payload: { by: away, kind: "stroke", outcome: "scored" } },
    ]);
    // A scored stroke adds no goal by itself.
    await expect(score(page, "away")).toHaveText("0");

    await post(request, match.fixtureId, "hockey.goal", { by: away, kind: "stroke" });
    for (const quarter of ["Q1", "Q2", "Q3", "Q4"] as const) await whistle(request, match, quarter, QUARTER);
    await page.reload({ waitUntil: "load" });
    await onThePad(page);
    await key(page, "first-away").tap();
    await expect(key(page, "scored")).toBeEnabled();
    await expect(key(page, "taker"), "nobody to pick").toHaveCount(0);
    await key(page, "scored").tap();
    await expect(detail).toHaveCount(0);
    await expect.poll(async () => ofType(await ledger(request, match.fixtureId), "hockey.shootout.attempt"), { timeout: LANDS_MS }).toEqual([{ by: away, scored: true }]);
    await expect(refused(page)).toHaveCount(0);
  });

  test("no signal, then signal: the bar goes from the tick to the dot and back, and says how many wait", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(8) + 2 * LANDS);
    const match = await seedMatch(request, `Phone hockey signal ${TAG}-${projectTag()}`);
    await post(request, match.fixtureId, "core.start", {});
    const page = await openPad(browser, request, match);
    await expect.poll(() => saved(page)).toEqual({ tick: 1, dot: 0, words: "All saved" });
    await page.context().setOffline(true);
    // A clock and a corner ask nothing, so however slow this goes they are two entries that wait.
    await key(page, "clock").tap();
    await expect(key(page, "clock"), "it runs on the phone").toContainText("Pause");
    await key(page, "corner-home").tap();
    await expect.poll(() => saved(page), { timeout: LANDS_MS }).toEqual({ tick: 0, dot: 1, words: "Offline, 2 waiting" });
    await expectInReach(page, "no signal", PLAY);
    await expectFits(page, "no signal");
    expect(types(await ledger(request, match.fixtureId)), "premise: nothing got through").toEqual(["core.start"]);
    await page.context().setOffline(false);
    await expect.poll(async () => types(await ledger(request, match.fixtureId)), { timeout: LANDS }).toEqual(["core.start", "clock", "set_piece"]);
    await expect.poll(() => saved(page), { timeout: LANDS_MS }).toEqual({ tick: 1, dot: 0, words: "All saved" });
  });

  test(`every control the pad has at 1280 is a key, a More row or behind a button of the bar at ${named(NARROW)}`, async ({ browser, page, request }) => {
    only(WIDEST);
    test.setTimeout(budget(30));
    await page.setViewportSize(NARROW);
    const { cookies, origins } = await page.context().storageState();
    const desk = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState: { cookies, origins } });
    closeAfterTest(() => desk.close());
    const wide = await desk.newPage();
    const pad = wide.getByTestId("score-pad");
    const shown = (rows: Locator, attribute: string | null) =>
      rows.evaluateAll((all, name) => all.filter((el) => (el as HTMLElement).offsetHeight > 0).map((el) => (name === null ? (el.textContent ?? "").trim() : el.getAttribute(name)!)), attribute);
    const both = (what: string) => SIDES.map((side) => `${what}-${side}`);

    /** The places that together do what a control of the wide pad does. A tile that is not named here has to have a key or a row of its own id. */
    const places: Record<string, string[]> = {
      ...Object.fromEntries(SIDES.flatMap((side) => [[`suspension-${side}`, [`card-${side}`]], [`sub-${side}`, [`swap-${side}`]], [`attempt-${side}`, [`first-${side}`, "scored", "missed", "retake"]]])),
      advance: ["period-end"],
      // It ends a card; the phone has a row for each card that can be ended.
      release: ["end-home-yellow-2"],
      "set-piece": [...both("corner"), ...both("stroke")],
      Shot: both("shot"),
      "the clock's button": ["clock"],
      "the time": ["More: clock"],
      "Take back": ["undo"],
    };

    let compared = 0;
    const report: string[] = [];
    /** `expected`: how many the wide pad has, so none of them can drop out of the comparison unseen. `hidden`: what the phone leaves out in this
     *  match, and why that lasts to its end. */
    const compare = async (state: string, match: Match, expected: number, hidden: Record<string, string>) => {
      const path = await fixturePath(request, match.fixtureId);
      await wide.goto(path, { waitUntil: "load" });
      await expect(pad.locator('[data-role="v3-scorebug"]')).toBeVisible({ timeout: 30_000 });
      const tiles = (await shown(pad.locator("[data-tile-id]"), "data-tile-id")).filter((id) => id !== "more");
      const others = await Promise.all(
        Object.entries({ "the clock's button": "v3-clock-toggle", "the time": "v3-clock-value", "Take back": "v3-ribbon-undo" }).map(async ([what, role]) => ((await pad.locator(`button[data-role="${role}"]`).count()) > 0 ? [what] : [])),
      );
      const recording = await pad.locator('[data-role="v3-recording-chip"]').count();
      const history = await wide.locator('[data-role="v3-activity"]').count();
      const moreTile = pad.locator('[data-tile-id="more"]');
      const actions: string[] = [];
      if ((await moreTile.count()) > 0) {
        await moreTile.click();
        const list = pad.locator('[data-role="v3-sheet"]');
        await expect(list).toBeVisible();
        actions.push(...(await shown(list.locator("button"), null)).filter((text) => text !== "Cancel"));
      }

      await page.goto(path, { waitUntil: "load" });
      await openPhonePad(page);
      if ((await phoneEnter(page).count()) > 0) await phoneEnter(page).click();
      await expect(board(page)).toBeVisible({ timeout: 30_000 });
      await phoneGuardGone(page);
      const here = await shown(phonePad(page).locator("[data-key]"), "data-key");
      if (here.includes("first-home")) {
        // Who goes first is asked before there is an attempt to record.
        await key(page, "first-home").click();
        await expect(key(page, "scored")).toBeVisible();
        here.push(...(await shown(phonePad(page).locator("[data-key]"), "data-key")));
      }
      await openPhoneDetails(page);
      const recordingHere = await phoneSheet(page).locator('[data-role="v3-recording-chip"]').count();
      await openPhoneActivity(page);
      const historyHere = await phoneSheet(page).locator('[data-role="v3-activity"]').count();
      await dismissPhoneSheet(page);
      await openPhoneMore(page);
      const rows = await phoneMoreIds(page);
      here.push(...rows, ...rows.map((id) => `More: ${id}`));

      const controls = [...tiles, ...actions, ...others.flat()];
      const missing = controls.filter((id) => !(places[id] ?? [id]).every((place) => here.includes(place)));
      expect(missing.toSorted(), `${state}: not on the phone`).toEqual(Object.keys(hidden).toSorted());
      expect([recordingHere, historyHere], `${state}: the recording level and the history`).toEqual([recording, history]);
      const count = controls.length + recording + history;
      expect(count, `${state}: controls of the wide pad`).toBe(expected);
      compared += count;
      const why = Object.entries(hidden).map(([what, reason]) => `${what} (${reason})`);
      report.push(`${state}: ${count} (${tiles.length} tiles, ${actions.length} More actions), hidden ${why.length === 0 ? "none" : why.join(", ")}`);
    };

    // The questions about the goalkeeper are no control of their own: the wide pad asks them after an entry, and the phone does not.
    const INJURED = Object.fromEntries(both("retire").map((id) => [id, "a player who does not come back is a substitution or a card on the phone"]));
    const full = await seedMatch(request, `Phone hockey controls ${TAG}`);
    await post(request, full.fixtureId, "core.start", {});
    await clockTo(request, full, "Q1", 60, true);
    await post(request, full.fixtureId, "hockey.suspension.start", { by: full.entrant.home, class: "yellow", person: full.people.home[2], at: at("Q1", 61) });
    // Two goals, two cards, two substitutions, two injuries, the end of the period, the end of a card and the set pieces; Shot in More; the
    // clock's button, the time, Take back, the recording level and the history.
    await compare("a match with everything", full, 11 + 1 + 5, INJURED);
    for (const quarter of ["Q1", "Q2", "Q3", "Q4"] as const) await whistle(request, full, quarter, QUARTER);
    // An attempt and a card for each team. The clock is gone.
    await compare("its shoot-out", full, 4 + 0 + 3, {});

    const bare = await seedMatch(request, `Phone hockey controls bare ${TAG}`, { lineups: false });
    await post(request, bare.fixtureId, "core.start", {});
    await clockTo(request, bare, "Q1", 60, true);
    // Nobody to call injured, and no card to end.
    await compare("no line-up", bare, 8 + 1 + 5, Object.fromEntries(both("sub").map((id) => [id, "the team gave no line-up"])));

    console.log(`[phone-pad controls, hockey ${named(NARROW)}] ${compared} controls compared, 0 missing without a reason. ${report.join("; ")}`);
    expect(report).toHaveLength(3);
  });
});

test("from 768 up field hockey has no phone pad: the start and the pad are the page's own, and a card in a break starts with the next quarter there too", async ({ browser, page, request }) => {
  test.skip(PHONE(), "a phone has the phone pad");
  test.setTimeout(budget(10));
  const match = await seedMatch(request, `Tablet hockey ${TAG}-${projectTag()}`);
  const link = await courtside(browser, request, match.fixtureId);
  await expect(link.getByTestId("score-start-match")).toBeVisible({ timeout: 30_000 });
  await expect(phonePad(link)).toHaveCount(0);
  await post(request, match.fixtureId, "core.start", {});
  await clockTo(request, match, "Q1", 60);
  await whistle(request, match, "Q1", QUARTER);
  await link.reload({ waitUntil: "load" });
  await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
  for (const where of [link, page]) {
    expect(isPhoneWidth(where)).toBe(false);
    for (const side of SIDES) await expect(where.locator(`[data-role="pad-v3"] [data-tile-id="goal-${side}"]`)).toBeVisible({ timeout: 30_000 });
    await expect(phonePad(where)).toHaveCount(0);
    await expect(phoneDoor(where)).toHaveCount(0);
    await expectNoHorizontalScroll(where);
  }
  // Two goals, two cards, two substitutions, two injuries, the end of the period, the set pieces and More.
  await assertV3PadHoldsAtThisWidth(page, "hockey v3 pad", 11);

  const pad = page.locator('[data-role="pad-v3"]');
  await pad.locator('[data-tile-id="suspension-away"]').click();
  for (const step of ["Yellow card", "Dissent", "Confirm"]) await pad.locator('[data-role="v3-sheet"]').getByRole("button", { name: step, exact: true }).click();
  await pad.getByRole("button", { name: /^Nobody/ }).click();
  await pad.getByRole("button", { name: SQUADS.away[1]! }).click();
  await expect
    .poll(async () => ofType(standing(await ledger(request, match.fixtureId)), "hockey.suspension.start"), { timeout: LANDS })
    .toEqual([expect.objectContaining({ by: match.entrant.away, class: "yellow", person: match.people.away[1], reason: "dissent", at: at("Q2", 0) })]);
});
