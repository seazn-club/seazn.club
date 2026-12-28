// What phone-pad-hockey.spec.ts and phone-pad-icehockey.spec.ts share: a match of a sport played in periods, with penalties that run out and a
// shoot-out, and the walks that are the same on both boards. What the board and the ledger must say comes from the spec that calls, by its own
// rulebook. What every phone pad shares is `_phone-pad-kit.ts`. Not a spec, as `_shared.ts` here is not.
import { test, expect, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";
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
  phonePad,
  phonePerson,
  phoneRules,
  phoneSheet,
  phoneStart,
  type KeyBox,
} from "../helpers/phone-pad";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";
import { HUMAN_FASTEST_REPEAT_MS } from "../../src/components/v2/scorepad/use-pad-pipeline";
import {
  asked,
  at,
  BAR,
  board,
  boxes,
  clockWords,
  closeAfterTest,
  column,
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
  named,
  NARROW,
  ofType,
  onThePad,
  openPad,
  post,
  result,
  saved,
  score,
  SIDES,
  standing,
  tapsWaitForTheGlass,
  viewport,
  withoutTime,
  type Entry,
  type Side,
} from "./_phone-pad-kit";
import { assertV3PadHoldsAtThisWidth, projectTag } from "./_shared";

// What each width runs. The stages of a match, with every key measured, run on all five. The rest runs in the projects of 390 and 430: a test about
// the narrowest phone opens a page of that size itself (`NARROW`), and says so in its title.
export const COMMONEST = 390;
export const WIDEST = 430;
export const only = (width: number) => test.skip(viewport().width !== width, `one project is enough: ${width}`);

/** The same key again and meant so. Two taps any closer are one double press to the pad, and a quick machine makes them. */
export const again = (page: Page) => page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);

/** An entry with a question still open waits on the phone for as long as this at most. */
export const LANDS = HOLD_MS + LANDS_MS;

export interface PeriodSport {
  key: "hockey" | "icehockey";
  variantKey: string;
  /** The position of the first of a squad. */
  keeper: string;
  teams: Record<Side, string>;
  /** The last `bench` of a squad are on the bench. */
  squads: Record<Side, string[]>;
  bench: number;
  /** In seconds. */
  period: number;
  overtime?: number;
  /** The whistles of a match that stays level: what comes after which. */
  next: Readonly<Record<string, string>>;
}

export interface Match {
  sport: PeriodSport;
  fixtureId: string;
  divisionId: string;
  label: string;
  entrant: Record<Side, string>;
  /** Everybody's id, in the order of the squad. The shirts are 1 and up in the same order. */
  people: Record<Side, string[]>;
}

export async function seedMatch(request: APIRequestContext, sport: PeriodSport, label: string, { lineups = true }: { lineups?: boolean } = {}): Promise<Match> {
  const slots = (side: Side) =>
    sport.squads[side].map((fullName, index, all) => ({ fullName, squadNumber: index + 1, ...(index === 0 ? { positionKey: sport.keeper } : {}), ...(index >= all.length - sport.bench ? { slot: "bench" as const } : {}) }));
  const seeded = await seedRosteredFixture(request, { label, sportKey: sport.key, variantKey: sport.variantKey, home: slots("home"), away: slots("away"), skipLineups: !lineups });
  const entrant = { home: seeded.homeEntrantId, away: seeded.awayEntrantId };
  await withDb(async (sql) => {
    for (const side of SIDES) await sql`update entrants set display_name = ${sport.teams[side]} where id = ${entrant[side]}`;
  });
  const people = (side: Side) => sport.squads[side].map((name) => seeded.personIds[name]!);
  return { sport, fixtureId: seeded.fixtureId, divisionId: seeded.divisionId, label, entrant, people: { home: people("home"), away: people("away") } };
}

/** `period`: "Q1", "P1", "OT". `elapsed`: the seconds played in it, whichever way the board counts. */
export const clockTo = (request: APIRequestContext, match: Match, period: string, elapsed: number, running = false) =>
  post(request, match.fixtureId, `${match.sport.key}.clock`, { at: at(period, elapsed), running });
/** The end of a period, `elapsed` seconds into it. */
export async function whistle(request: APIRequestContext, match: Match, period: string, elapsed: number): Promise<void> {
  const to = match.sport.next[period];
  expect(to, `rig: what comes after ${period}`).toBeDefined();
  await post(request, match.fixtureId, `${match.sport.key}.period.advance`, { to, at: at(period, elapsed) });
}
/** Level all the way to the shoot-out, every period and the overtime played to its end. */
export async function whistleToShootout(request: APIRequestContext, match: Match): Promise<void> {
  const { next, period: full, overtime = full } = match.sport;
  for (const period of Object.keys(next)) await whistle(request, match, period, period === "OT" ? overtime : full);
}

export const types = (entries: readonly Entry[]): string[] => entries.map(({ type }) => type.replace(/^(?!core\.)[a-z]+\./, ""));

/** What counts in a match's ledger, and that an entry has got there. */
export function recorder(request: APIRequestContext, match: Match) {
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
  return { now, lands };
}

// ---- What is on the board and in the sheets

/** Goals and cards ask by the place in the squad. */
export const player = (index: number) => `player-${index}`;
/** The two lines of running cards in a team's column. What is only read out is left out. */
export const running = (page: Page, side: Side): Promise<string[]> =>
  column(page, side)
    .locator('[data-role="phone-running"] p')
    .evaluateAll((lines) => lines.map((line) => [...line.querySelectorAll("span")].filter((el) => el.children.length === 0 && !el.classList.contains("sr-only")).map((el) => el.textContent).join(" ").trim()).filter((words) => words !== ""));
export const strength = (page: Page): Locator => phonePad(page).locator('[data-role="phone-clock-beside"]');
export const row = (page: Page, id: string): Locator => phoneSheet(page).locator(`[data-more="${id}"]`);
export const sentence = (page: Page): Locator => phoneSheet(page).getByTestId("pad-sheet-context-line");
export const refused = (page: Page): Locator => phonePad(page).locator('[data-role="v3-rejection"]');
export const kicksCount = (page: Page): Locator => phonePad(page).locator('[data-role="phone-kicks-count"]');
export const minutesStepper = (page: Page): Locator => asked(page).locator('[data-role="phone-follow-up-stepper"]');
export const sheetGone = (page: Page, why?: string) => expect(phoneSheet(page), why).toHaveCount(0);
/** The way out of a question without an answer: *Don't know*, *No reason*. */
export const skip = (page: Page) => asked(page).locator('[data-role="phone-follow-up-skip"]').tap();

/** The rows of More, in order, and how far down the screen each of them is, once the sheet has finished sliding in. */
export const rowPlaces = (page: Page): Promise<[string, number][]> =>
  phoneSheet(page).evaluate(async (sheet) => {
    await Promise.all(sheet.getAnimations().map((slide) => slide.finished));
    return [...sheet.querySelectorAll("[data-more]")].map((el): [string, number] => [el.getAttribute("data-more")!, Math.round(el.getBoundingClientRect().top)]);
  });
/** Another scorer's card has reached this phone while More is open, and nothing in the list has moved from under the thumb: a tap already on its way meets
 *  the row it was meant for. `side` had no card running. The card's own row is there when More is opened again. Gives the number of rows. */
export async function expectRowsHeld(page: Page, before: [string, number][], side: Side, added: string): Promise<number> {
  expect(before.length, "premise: there were rows").toBeGreaterThan(0);
  expect(before.map(([id]) => id), "premise: the card is new").not.toContain(added);
  await expect.poll(() => running(page, side), { message: "the other scorer's card is on the board under More", timeout: LANDS_MS }).toHaveLength(1);
  expect((await rowPlaces(page)).filter(([id]) => id !== added), "every row is where it was").toEqual(before);
  await dismissPhoneSheet(page);
  await openPhoneMore(page);
  await expect(row(page, added), "the row of that card").toBeEnabled();
  return before.length;
}

// The keys of the shoot-out, which are the same on both boards. In play each sport has its own.
export const WHO_FIRST = [...BAR, "first-home", "first-away", "undo", "more"];
export const FIRST_ATTEMPT = [...BAR, "taker", "scored", "missed", "undo", "other-first", "retake", "more"];
export const ATTEMPT = [...BAR, "taker", "scored", "missed", "undo", "retake", "more"];
export const OVER = [...BAR, "undo"];

/** The word or the time in the clock's place is one line, and is not cut. */
export async function wordFits(page: Page, shows: string): Promise<{ font: string; left: number }> {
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
export async function sheetFits(page: Page, where: string): Promise<void> {
  await phoneGuardGone(page);
  await expectNoScroll(page, where);
  const { clipped } = await overflowingIn(page, '[data-role="phone-sheet"]', "*", `${where}: no sheet`);
  expect(clipped, where).toEqual([]);
}

/** Every button of the open sheet is a finger wide and high, also those the list has to be scrolled to. */
async function expectAnswersTall(page: Page, when: string): Promise<number> {
  const all = await phoneSheet(page)
    .locator("button")
    .evaluateAll((buttons) => buttons.map((el) => ({ says: (el.textContent ?? "").trim(), width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height })));
  expect(all.length, `${when}: the sheet has buttons`).toBeGreaterThan(0);
  expect(all.filter(({ width, height }) => width < 44 || height < 44), `${when}: too small for a finger`).toEqual([]);
  return all.length;
}

/** Looks at the board and at the sheets of a match as it is played, and counts what it looked at. */
export function inspector(page: Page) {
  const seen = { stages: 0, sheets: 0, reached: 0, answers: 0 };
  return {
    seen,
    async look(when: string, ids: readonly string[]): Promise<void> {
      seen.reached += await expectInReach(page, when, ids);
      await expectFits(page, when);
      seen.stages++;
    },
    async sheet(when: string): Promise<void> {
      await sheetFits(page, when);
      seen.answers += await expectAnswersTall(page, when);
      seen.sheets++;
    },
  };
}

// ---- The walks both sports take

/** The shoot-out by hand, from "Which team goes first?" to its end. Home scores three of three and the away team none of three, one attempt is taken again,
 *  and the last one is taken back and given again. `over`, `reopened`: what the board says of the match then. */
export async function shootoutByHand(
  { page, request, match, where, look, sheet }: { page: Page; request: APIRequestContext; match: Match; where: string } & Pick<ReturnType<typeof inspector>, "look" | "sheet">,
  { over, reopened = async () => {} }: { over: () => Promise<void>; reopened?: () => Promise<void> },
): Promise<void> {
  const { now, lands } = recorder(request, match);
  const type = `${match.sport.key}.shootout.attempt`;
  await expect(phonePad(page)).toContainText("Which team goes first?");
  await look("who goes first", WHO_FIRST);
  await key(page, "first-home").tap();
  await expect(kicksCount(page)).toHaveText("Attempt 1 of 5");
  await look("before the first attempt", FIRST_ATTEMPT);
  const last = keysThatStay(page, async (it) => (await boxes(it)).filter(({ id }) => id === "retake" || id === "more"));
  await last.look("before the first attempt");

  /** `known`: who takes it is on the key already. */
  const attempt = async (index: number, end: "scored" | "missed" | "retake", known = false) => {
    await expect(key(page, end), "the keys rest after an attempt, and come back").toBeEnabled();
    const side: Side = (await kickRow(page, "home").locator('[data-mark="next"]').count()) > 0 ? "home" : "away";
    if (!known) {
      await expect(key(page, "taker"), "every attempt asks again").toContainText("Optional");
      await key(page, "taker").tap();
      await sheet("who is taking it");
      await phonePerson(page, match.people[side][index]!).tap();
      await sheetGone(page);
    }
    await expect(key(page, "taker")).toContainText(match.sport.squads[side][index]!);
    await key(page, end).tap();
    await lands(type, { by: match.entrant[side], person: match.people[side][index], scored: end === "scored", ...(end === "retake" ? { void: true } : {}) });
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
    await over();
    await lands(type, { by: match.entrant.away, person: match.people.away[0], scored: false });
    await expect(undo(page)).toBeEnabled();
    await look(when, OVER);
  };
  await isOver("the match is over");
  const deciding = (await now()).at(-1)!;
  await undo(page).tap();
  await expect(result(page)).toHaveCount(0);
  await reopened();
  await expect.poll(async () => (await ledger(request, match.fixtureId)).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "core.void", payload: { event_id: deciding.id } });
  await expect(key(page, "missed")).toBeEnabled();
  await look("the deciding attempt was taken back", ATTEMPT);
  await keys.look("the deciding attempt was taken back");
  await attempt(0, "missed", true);
  await isOver("the match is over again");
  keys.verdict(`${where} the shoot-out`);
  last.verdict(`${where} Retake and More`);
}

type Keys = ReturnType<typeof keysThatStay>;

/** The stages of a match on pages of these sizes: every key in reach, none moved, nothing scrolls. The match goes on by itself, through the API. */
export async function stageSweep(browser: Browser, request: APIRequestContext, match: Match, sizes: readonly { width: number; height: number }[]) {
  const pages: { where: string; page: Page; play: Keys; attempts: Keys; last: Keys }[] = [];
  for (const size of sizes) {
    const page = await courtside(browser, request, match.fixtureId, size);
    const rowOf = async (it: Page): Promise<KeyBox[]> => (await boxes(it)).filter(({ id }) => id === "retake" || id === "more");
    pages.push({ where: named(size), page, play: keysThatStay(page, boxes), attempts: keysThatStay(page, boxes), last: keysThatStay(page, rowOf) });
  }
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
  return {
    each,
    /** The clock's place, and both columns full: two cards with their time, and one more. */
    full: (shows: string, words: string, marks: readonly string[], players: string) => async (page: Page) => {
      least = Math.min(least, (await wordFits(page, shows)).left);
      await expect(clockWords(page)).toHaveText(words);
      for (const side of SIDES) {
        expect(await running(page, side), `${shows}, ${words}, ${side}`).toEqual(marks);
        marked++;
      }
      await expect(strength(page)).toHaveText(players);
    },
    /** The shoot-out with nobody named: both teams score all five, then the away team, which goes first now, scores and home misses. `extra`: what the
     *  attempts after the fifth are called. */
    async shootout({ extra, over, first = async () => {} }: { extra: string; over: (page: Page) => Promise<void>; first?: (page: Page) => Promise<void> }): Promise<void> {
      const attempt = (side: Side, scored: boolean) => post(request, match.fixtureId, `${match.sport.key}.shootout.attempt`, { by: match.entrant[side], scored });
      await each("who goes first", WHO_FIRST, async (page) => expect(phonePad(page)).toContainText("Which team goes first?"), null);
      await each("the first attempt", FIRST_ATTEMPT, async (page) => {
        await key(page, "first-home").tap();
        await expect(kicksCount(page)).toHaveText("Attempt 1 of 5");
        await phoneGuardGone(page);
        await first(page);
      }, null);
      await attempt("home", true);
      await each("the second attempt", ATTEMPT, async (page) => expect.poll(() => marksOf(page, "home")).toEqual(["scored", "open", "open", "open", "open"]), "attempts");
      for (const side of ["away", "home", "away", "home", "away", "home", "away", "home", "away"] as const) await attempt(side, true);
      await each(extra, ATTEMPT, async (page) => expect(kicksCount(page)).toHaveText(extra), "attempts");
      await attempt("away", true);
      await attempt("home", false);
      await each("the result", OVER, over, null);
    },
    /** `expected`: the stages a page goes through, and those of them with both columns full. */
    verdict(expected: { stages: number; full: number }): void {
      for (const { where, play, attempts, last } of pages) {
        play.verdict(`${where} play`);
        attempts.verdict(`${where} attempts`);
        last.verdict(`${where} Retake and More`);
      }
      console.log(`[phone-pad ${match.sport.key} ${projectTag()}] ${stages} stages at ${pages.map(({ where }) => where).join(" and ")}: ${reached} controls in reach, 0 too small or covered; ${marked} full columns; the clock's place has at least ${least.toFixed(1)}px left`);
      expect([stages, marked]).toEqual([expected.stages * sizes.length, expected.full * SIDES.length * sizes.length]);
    },
  };
}

export type Language = "en" | "es" | "fr" | "nl";
/** What a break shows: in the clock's place, in the line under it, and on the start key. Only what the sport has a word for has to be given. */
export interface BreakWords {
  digits: string;
  words?: string;
  start?: string;
}

/** Whether the words of a key are inside it. */
const inkInside = (what: Locator): Promise<boolean> =>
  what.evaluate((el) => {
    const text = document.createRange();
    text.selectNodeContents(el);
    const [ink, box] = [text.getBoundingClientRect(), el.getBoundingClientRect()];
    return ink.left >= box.left && ink.right <= box.right && ink.top >= box.top - 0.5 && ink.bottom <= box.bottom + 0.5;
  });

/** Whether no word is cut and no line left out, where the lines stand closer than the font is high. */
const linesInside = (what: Locator): Promise<boolean> =>
  what.evaluate((el) => {
    const text = document.createRange();
    text.selectNodeContents(el);
    const box = el.getBoundingClientRect();
    const lines = [...text.getClientRects()];
    return lines.length > 0 && lines.every(({ left, right, top, bottom }) => left >= box.left - 0.5 && right <= box.right + 0.5 && (top + bottom) / 2 > box.top && (top + bottom) / 2 < box.bottom);
  });

/** Each break in four languages on the narrowest phone: its words are whole, and no key moves. `playing`: what the clock shows 300 seconds into the match. */
export async function breaksInFourLanguages(
  browser: Browser,
  request: APIRequestContext,
  match: Match,
  { play, playing, breaks }: { play: readonly string[]; playing: string; breaks: readonly { after: string; shows: Record<Language, BreakWords> }[] },
): Promise<void> {
  const { fixtureId, sport } = match;
  await post(request, fixtureId, "core.start", {});
  await clockTo(request, match, Object.keys(sport.next)[0]!, 300);
  const pages: { language: Language; page: Page; keys: Keys }[] = [];
  for (const language of ["en", "es", "fr", "nl"] as const) {
    const page = await courtside(browser, request, fixtureId, NARROW);
    await page.context().addCookies([{ name: "seazn_locale", value: language, url: new URL(page.url()).origin }]);
    await page.reload({ waitUntil: "load" });
    await onThePad(page);
    const keys = keysThatStay(page, boxes);
    await wordFits(page, playing);
    await keys.look("in play");
    pages.push({ language, page, keys });
  }
  const sizes: string[] = [];
  for (const { after, shows } of breaks) {
    await whistle(request, match, after, sport.period);
    for (const { language, page, keys } of pages) {
      await page.reload({ waitUntil: "load" });
      await onThePad(page);
      const { digits: big, words, start } = shows[language];
      const where = `${language}: ${[big, words, start].filter(Boolean).join(", ")}`;
      const { font } = await wordFits(page, big);
      await keys.look(where);
      expect(await expectInReach(page, where, play)).toBe(play.length);
      await expectFits(page, where);
      if (words !== undefined) {
        await expect(clockWords(page)).toHaveText(words);
        expect(await linesInside(clockWords(page)), `${where}: the words under the clock are whole`).toBe(true);
      }
      // The key beside it has more to say in a break than in play.
      if (start !== undefined) await expect(key(page, "clock")).toContainText(start);
      expect(await inkInside(key(page, "clock")), `${where}: the start key holds its words`).toBe(true);
      sizes.push(`${where} (${font})`);
    }
  }
  for (const { language, keys } of pages) keys.verdict(`${named(NARROW)} ${language}`);
  console.log(`[phone-pad ${sport.key} words ${named(NARROW)}] ${sizes.length} breaks, one line each, 0 cut: ${sizes.join("; ")}`);
  expect(sizes).toHaveLength(4 * breaks.length);
}

/** A card of 2 minutes for each team and one of 5 for the away team run out: on the board no key moves, and in More the row of one that is over stays, switched off,
 *  also when another scorer adds a card. `mark`: a card as a column shows it. `left`: the strength when home's is over. */
export async function cardsRunOut(
  browser: Browser,
  request: APIRequestContext,
  match: Match,
  { two, five, mark, left }: { two: string; five: string; mark: (shirt: number, time: string) => RegExp; left: string },
): Promise<void> {
  const period = Object.keys(match.sport.next)[0]!;
  const card = (side: Side, index: number, cls: string, elapsed: number) =>
    post(request, match.fixtureId, `${match.sport.key}.suspension.start`, { by: match.entrant[side], class: cls, person: match.people[side][index], at: at(period, elapsed) });
  await post(request, match.fixtureId, "core.start", {});
  await card("home", 1, two, 0);
  await card("away", 1, two, 30);
  await card("away", 2, five, 30);
  // Home's two minutes have twenty seconds left, and the away team's fifty.
  await clockTo(request, match, period, 100, true);
  const page = await openPad(browser, request, match);
  const keys = keysThatStay(page, boxes);
  expect(await running(page, "home"), "premise: it still runs").toEqual([expect.stringMatching(mark(2, "0:\\d\\d"))]);
  await keys.look("both short ones run");
  await expect.poll(() => running(page, "home"), { timeout: 40_000, intervals: [100] }).toEqual([]);
  await keys.look("the first one is over");
  await expect(strength(page)).toHaveText(left);

  await openPhoneMore(page);
  await phoneGuardGone(page);
  const [over, next] = [`end-away-${two}-1`, `end-away-${five}-2`];
  expect(await phoneMoreIds(page)).toContain(over);
  await expect(row(page, over), "premise: it still runs").toBeEnabled();
  const before = await rowPlaces(page);
  await expect(row(page, over), "its time is up").toBeDisabled({ timeout: 60_000 });
  await expect(row(page, next)).toBeEnabled();
  expect(await rowPlaces(page), "every row is where it was").toEqual(before);
  // Two minutes have gone since 0:30.
  await card("home", 3, five, 150);
  console.log(`[phone-pad ${match.sport.key} runs out] ${await expectRowsHeld(page, before, "home", `end-home-${five}-3`)} rows of a full More held to their place`);
  await dismissPhoneSheet(page);
  await expect.poll(() => running(page, "away")).toEqual([expect.stringMatching(mark(3, "\\d:\\d\\d"))]);
  await keys.look("after More");
  keys.verdict("a card runs out");
}

/** One entry after another, each taken back: that it is there, Undo, and that all is as before. `taken` counts them. */
export function takesBack(page: Page, request: APIRequestContext, match: Match) {
  const { now } = recorder(request, match);
  const counts = async () => types(await now());
  const done = { taken: 0 };
  const back = async (what: string, added: string | readonly string[], record: () => Promise<void>) => {
    const entries = [added].flat();
    const before = await counts();
    await record();
    await sheetGone(page, what);
    await expect.poll(counts, { timeout: LANDS, message: what }).toEqual([...before, ...entries]);
    // One Undo for each entry, the newest first.
    for (let left = entries.length - 1; left >= 0; left--) {
      await expect(undo(page), what).toBeEnabled();
      await undo(page).tap();
      await expect.poll(counts, { timeout: LANDS, message: `${what}, taken back` }).toEqual([...before, ...entries.slice(0, left)]);
      await expect(refused(page), what).toHaveCount(0);
      done.taken++;
      await again(page);
    }
  };
  return { back, counts, done };
}

/** The organiser's own page: Back twice to a page that has the score, the phone turned and turned back, and home's goal taken back in the history. `goal`: gives it,
 *  by the player with shirt 2. `tag`: what the page calls the first period. */
export async function organiserWalk(page: Page, request: APIRequestContext, match: Match, { goal, payload, play, tag }: { goal: () => Promise<void>; payload: object; play: readonly string[]; tag: string }): Promise<void> {
  const { now } = recorder(request, match);
  await tapsWaitForTheGlass(page);
  await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
  await expect(phoneDoor(page)).toHaveText("Start match", { timeout: 30_000 });
  await openPhonePad(page);
  await phoneStart(page).click();
  await expect(board(page)).toBeVisible({ timeout: 30_000 });
  await goal();
  await sheetGone(page);
  await expect.poll(async () => ofType(await now(), `${match.sport.key}.goal`).map(withoutTime), { timeout: LANDS }).toEqual([payload]);
  const entry = (await now()).at(-1)!;

  // Back is the first thing on the bar.
  const [back, details] = [(await phoneBack(page).boundingBox())!, (await phonePad(page).locator('[data-role="phone-details"]').boundingBox())!];
  expect(back.x, "at the left edge").toBeLessThan(12);
  expect(back.x + back.width, "before everything else").toBeLessThan(details.x);
  await phoneBackToStart(page);
  await expect(phoneBack(page), "here the start screen has a page behind it").toBeVisible();
  await phoneGuardGone(page);
  await phoneBack(page).click();
  await expect(phonePad(page)).toHaveCount(0);
  const line = page.locator('[data-role="phone-pad-score"]');
  await expect(line).toHaveText(new RegExp(`^1\\D+0 ${tag}\\s*$`));
  await expect(phoneDoor(page)).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Continue scoring, and the phone turned on its side and back: the same board, and nothing sent.
  const resume = async () => {
    await openPhonePad(page);
    if ((await phoneEnter(page).count()) > 0) await phoneEnter(page).click();
  };
  await resume();
  await expect(board(page)).toBeVisible();
  const kept = await ledger(request, match.fixtureId);
  const size = viewport();
  await page.setViewportSize({ width: size.height, height: size.width });
  await expectNoHorizontalScroll(page);
  await page.setViewportSize(size);
  await resume();
  await expect(score(page, "home")).toHaveText("1");
  await expectInReach(page, "turned and turned back", play);
  expect(await ledger(request, match.fixtureId)).toEqual(kept);

  // The history has the goal, and takes it back.
  await openPhoneActivity(page);
  const listed = phoneSheet(page).locator(`[data-role="v3-activity-row"][data-event-id="${entry.id}"]`);
  await expect(listed).toContainText(match.sport.squads.home[1]!);
  await expectNoScroll(page, "the history");
  await listed.locator('[data-role="v3-activity-void"]').click();
  await listed.locator('[data-role="v3-activity-void-confirm"]').click();
  await expect.poll(async () => types(await now()), { timeout: LANDS_MS }).toEqual(["core.start"]);
  await dismissPhoneSheet(page);
  await expect(score(page, "home")).toHaveText("0");
  await closePhonePad(page);
  await expect(line).toHaveText(new RegExp(`^0\\D+0 ${tag}\\s*$`));
}

/** A scoring link: Back is the start screen and no further, the clock runs on, the match in words, and the card of the away team's shirt 2 taken back on another phone.
 *  `card`: gives it. `called`: what the history and the button call it. `mark`: how its column shows it. */
export async function scoringLinkWalk(
  browser: Browser,
  request: APIRequestContext,
  match: Match,
  { card, payload, counts, rules, called, mark }: { card: (page: Page) => Promise<void>; payload: object; counts: "up" | "down"; rules: string; called: string; mark: RegExp },
): Promise<void> {
  const type = `${match.sport.key}.suspension.start`;
  // The seed gives the competition and the division one name, and then nobody could tell which of the two a line says.
  const division = "Under 16 Girls";
  await withDb(async (sql) => sql`update divisions set name = ${division} where id = ${match.divisionId}`);
  await post(request, match.fixtureId, "core.start", {});
  await clockTo(request, match, Object.keys(match.sport.next)[0]!, 60, true);
  const page = await openPad(browser, request, match);
  await card(page);
  await expect.poll(async () => ofType(standing(await ledger(request, match.fixtureId)), type).map(withoutTime), { timeout: LANDS }).toEqual([payload]);
  const before = await ledger(request, match.fixtureId);
  /** The seconds played, or their negative where the clock counts down: more is later either way. */
  const played = async () => {
    const [minutes, rest] = (await digits(page).innerText()).split(":").map(Number);
    return (counts === "up" ? 1 : -1) * (minutes! * 60 + rest!);
  };
  const showed = await played();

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
  expect(await played(), "the clock did not wait").toBeGreaterThanOrEqual(showed + 2);
  expect(await ledger(request, match.fixtureId), "going there and back sends nothing").toEqual(before);
  await openPhoneDetails(page);
  await expect(phoneSheet(page).locator('[data-role="phone-place"] p')).toHaveText(place);
  await expect(phoneRules(page)).toContainText(rules);
  await expect(phoneSheet(page).locator('[data-role="v3-recording-chip"]')).toBeVisible();
  await expectNoScroll(page, "the match details");
  await dismissPhoneSheet(page);

  // The history. This phone's own Undo has the card, so the sheet offers no second way to it.
  const entry = standing(before).at(-1)!;
  const line = (it: Page) => phoneSheet(it).locator(`[data-role="v3-activity-row"][data-event-id="${entry.id}"]`);
  await openPhoneActivity(page);
  for (const part of [match.sport.teams.away, called, match.sport.squads.away[1]!]) await expect(line(page)).toContainText(part);
  await expect(phoneSheet(page).getByTestId("device-void-mine")).toHaveCount(0);
  await dismissPhoneSheet(page);
  // The same link on another phone, which knows nothing of what was tapped here.
  const phone = await browser.newContext({ viewport: viewport(), hasTouch: true, isMobile: true, storageState: { cookies: [], origins: [] } });
  closeAfterTest(() => phone.close());
  const second = await phone.newPage();
  await tapsWaitForTheGlass(second);
  await second.goto(page.url(), { waitUntil: "load" });
  await onThePad(second);
  expect(await running(second, "away")).toEqual([expect.stringMatching(mark)]);
  await expect(undo(second), "it was not recorded on this phone").toBeDisabled();
  await openPhoneActivity(second);
  await expect(phoneSheet(second).getByTestId("device-void-which")).toContainText(called, { ignoreCase: true });
  await expect(phoneSheet(second).getByTestId("device-void-mine")).toContainText("Void my last entry");
  await phoneSheet(second).getByTestId("device-void-mine").tap();
  await expect.poll(async () => (await ledger(request, match.fixtureId)).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "core.void", payload: { event_id: entry.id } });
  await dismissPhoneSheet(second);
  // The page took it back, and the pad under it reads the match by itself, a few seconds later where no message comes.
  await expect.poll(() => running(second, "away"), { timeout: LANDS_MS }).toEqual([]);
}

/** Where on a key an answer of the sheet that it opens comes up. The sheet is longer than the key, with a little space between its answers, so the middle of the key
 *  can be on none of them. `open`, `close`: open that sheet, and leave it with nothing recorded. */
export async function spotUnderBoth(page: Page, id: string, options: string, open: () => Promise<void>, close: () => Promise<void>): Promise<[number, number]> {
  await open();
  await expect(phoneSheet(page).locator(options).first()).toBeVisible();
  await phoneGuardGone(page);
  const rows = await phoneSheet(page).locator(options).evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map(({ top, bottom }) => ({ top, bottom })));
  await close();
  const box = (await key(page, id).boundingBox())!;
  const both = rows.map(({ top, bottom }) => [Math.max(top, box.y), Math.min(bottom, box.y + box.height)] as const).toSorted(([a, b], [c, d]) => d - c - (b - a))[0]!;
  expect(both[1] - both[0], "premise: they lie on each other").toBeGreaterThan(10);
  await phoneGuardGone(page);
  await expect(key(page, id)).toBeEnabled();
  return [box.x + box.width / 2, (both[0] + both[1]) / 2];
}

/** Two taps on *Scored* are one attempt: the second one is not the other team's. */
export async function doubleTapOnAttempt(browser: Browser, request: APIRequestContext, match: Match): Promise<void> {
  const type = `${match.sport.key}.shootout.attempt`;
  await post(request, match.fixtureId, "core.start", {});
  await whistleToShootout(request, match);
  const page = await openPad(browser, request, match);
  await key(page, "first-home").tap();
  const pressed = await doubleTap(page, key(page, "scored"));
  await expect(kickRow(page, "home").locator('[data-role="phone-kick-score"]')).toHaveText("1");
  await expect(key(page, "missed"), "the keys come back, for the other team").toBeEnabled();
  expect(await lies(page, pressed, "data-key"), "premise: a second tap there is an attempt of the other team").toBe("scored");
  expect(await marksOf(page, "home")).toEqual(["scored", "open", "open", "open", "open"]);
  expect(await marksOf(page, "away"), "nobody has gone for them").toEqual(["next", "open", "open", "open", "open"]);
  await key(page, "missed").tap();
  await expect.poll(async () => ofType(await ledger(request, match.fixtureId), type), { timeout: LANDS }).toEqual([
    { by: match.entrant.home, scored: true },
    { by: match.entrant.away, scored: false },
  ]);
}

/** No line-up, and the shoot-out has come: the away team goes first and scores, and there is nobody to pick for it, before or after. */
export async function attemptOfNobody(page: Page, request: APIRequestContext, match: Match): Promise<void> {
  await page.reload({ waitUntil: "load" });
  await onThePad(page);
  await key(page, "first-away").tap();
  await expect(key(page, "scored")).toBeEnabled();
  await expect(key(page, "taker"), "nobody to pick").toHaveCount(0);
  await key(page, "scored").tap();
  await expect(phonePad(page).locator('[data-role="phone-add-detail"]')).toHaveCount(0);
  await expect.poll(async () => ofType(await ledger(request, match.fixtureId), `${match.sport.key}.shootout.attempt`), { timeout: LANDS_MS }).toEqual([{ by: match.entrant.away, scored: true }]);
  await expect(refused(page)).toHaveCount(0);
}

/** No signal, then signal: the bar goes from the tick to the dot and back, and says how many wait. The first entry is the clock; `second` is another one that asks nothing,
 *  so however slow this goes they are two that wait. */
export async function signalWalk(browser: Browser, request: APIRequestContext, match: Match, { play, second, adds }: { play: readonly string[]; second: (page: Page) => Promise<void>; adds: string }): Promise<void> {
  await post(request, match.fixtureId, "core.start", {});
  const page = await openPad(browser, request, match);
  await expect.poll(() => saved(page)).toEqual({ tick: 1, dot: 0, words: "All saved" });
  await page.context().setOffline(true);
  await key(page, "clock").tap();
  await expect(key(page, "clock"), "it runs on the phone").toContainText("Pause");
  await second(page);
  await expect.poll(() => saved(page), { timeout: LANDS_MS }).toEqual({ tick: 0, dot: 1, words: "Offline, 2 waiting" });
  await expectInReach(page, "no signal", play);
  await expectFits(page, "no signal");
  expect(types(await ledger(request, match.fixtureId)), "premise: nothing got through").toEqual(["core.start"]);
  await page.context().setOffline(false);
  await expect.poll(async () => types(await ledger(request, match.fixtureId)), { timeout: LANDS }).toEqual(["core.start", "clock", adds]);
  await expect.poll(() => saved(page), { timeout: LANDS_MS }).toEqual({ tick: 1, dot: 0, words: "All saved" });
}

export const both = (what: string): string[] => SIDES.map((side) => `${what}-${side}`);

/** Every control the pad has at 1280 against the phone's. `places`: the keys and rows that together do what a control of the wide pad does; what both sports have is here
 *  already, and a tile that is in neither has to have a key or a row of its own id. */
export async function controlCheck(browser: Browser, page: Page, request: APIRequestContext, sport: PeriodSport, own: Record<string, string[]>) {
  await page.setViewportSize(NARROW);
  const { cookies, origins } = await page.context().storageState();
  const desk = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState: { cookies, origins } });
  closeAfterTest(() => desk.close());
  const wide = await desk.newPage();
  const pad = wide.getByTestId("score-pad");
  const shown = (rows: Locator, attribute: string | null) =>
    rows.evaluateAll((all, name) => all.filter((el) => (el as HTMLElement).offsetHeight > 0).map((el) => (name === null ? (el.textContent ?? "").trim() : el.getAttribute(name)!)), attribute);

  const places: Record<string, string[]> = {
    ...Object.fromEntries(SIDES.flatMap((side) => [[`suspension-${side}`, [`card-${side}`]], [`sub-${side}`, [`swap-${side}`]], [`attempt-${side}`, [`first-${side}`, "scored", "missed", "retake"]]])),
    advance: ["period-end"],
    Shot: both("shot"),
    "the clock's button": ["clock"],
    "the time": ["More: clock"],
    "Take back": ["undo"],
    ...own,
  };

  let compared = 0;
  const report: string[] = [];
  return {
    /** `expected`: how many the wide pad has, so none of them can drop out of the comparison unseen. `hidden`: what the phone leaves out in this
     *  match, and why that lasts to its end. */
    async compare(state: string, match: Match, expected: number, hidden: Record<string, string>): Promise<void> {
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
      const rows = await shown(phoneSheet(page).locator("[data-more]"), "data-more");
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
    },
    verdict(states: number): void {
      console.log(`[phone-pad controls, ${sport.key} ${named(NARROW)}] ${compared} controls compared, 0 missing without a reason. ${report.join("; ")}`);
      expect(report).toHaveLength(states);
    },
  };
}

/** From 768 up there is no phone pad: the start and the pad are the page's own, with this many tiles, and a card in a break starts with the next period there too.
 *  `steps`: the wide sheet's buttons for that card, whose entry is `payload`. */
export async function noPhonePadFrom768(browser: Browser, page: Page, request: APIRequestContext, match: Match, { tiles, steps, payload }: { tiles: number; steps: readonly string[]; payload: object }): Promise<void> {
  const [first, second] = Object.keys(match.sport.next) as [string, string];
  const link = await courtside(browser, request, match.fixtureId);
  await expect(link.getByTestId("score-start-match")).toBeVisible({ timeout: 30_000 });
  await expect(phonePad(link)).toHaveCount(0);
  await post(request, match.fixtureId, "core.start", {});
  await clockTo(request, match, first, 60);
  await whistle(request, match, first, match.sport.period);
  await link.reload({ waitUntil: "load" });
  await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
  for (const where of [link, page]) {
    expect(isPhoneWidth(where)).toBe(false);
    for (const side of SIDES) await expect(where.locator(`[data-role="pad-v3"] [data-tile-id="goal-${side}"]`)).toBeVisible({ timeout: 30_000 });
    await expect(phonePad(where)).toHaveCount(0);
    await expect(phoneDoor(where)).toHaveCount(0);
    await expectNoHorizontalScroll(where);
  }
  await assertV3PadHoldsAtThisWidth(page, `${match.sport.key} v3 pad`, tiles);

  const pad = page.locator('[data-role="pad-v3"]');
  await pad.locator('[data-tile-id="suspension-away"]').click();
  for (const step of steps) await pad.locator('[data-role="v3-sheet"]').getByRole("button", { name: step, exact: true }).click();
  await pad.getByRole("button", { name: /^Nobody/ }).click();
  await pad.getByRole("button", { name: match.sport.squads.away[1]! }).click();
  await expect
    .poll(async () => ofType(standing(await ledger(request, match.fixtureId)), `${match.sport.key}.suspension.start`), { timeout: LANDS })
    .toEqual([expect.objectContaining({ by: match.entrant.away, person: match.people.away[1], ...payload, at: at(second, 0) })]);
}

/** A match's name, of this run and this project. */
export const labelled = (what: string) => `Phone ${what} ${TAG}-${projectTag()}`;
