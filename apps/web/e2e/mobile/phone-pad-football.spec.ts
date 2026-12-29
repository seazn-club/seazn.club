import { test, expect, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";
import { apiJson, expectNoHorizontalScroll, fixturePath, overflowingIn, seedRosteredFixture, setDivisionConfigSql, TAG, withDb } from "../helpers";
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
import { HUMAN_FASTEST_REPEAT_MS } from "../../src/components/v2/scorepad/use-pad-pipeline";
import {
  budget,
  closeAfterTest,
  closeOpened,
  courtside,
  expectNoScroll,
  keysThatStay,
  LANDS_MS,
  ledger,
  MEDIUM_SHORT,
  PHONE,
  post,
  SHORT,
  viewport,
  type Entry,
} from "./_phone-pad-kit";
import { assertV3PadHoldsAtThisWidth, projectTag } from "./_shared";

// The phone layout of the scoring pad with football: the clock over a column for each team, and the board of the shoot-out
// (docs/superpowers/specs/2026-12-21-phone-pad-app-layout-design.md). phone-pad-cricket.spec.ts has the innings board and
// phone-pad-badminton.spec.ts the two halves. What the board and the ledger must say is worked out here from the Laws of the Game.
// Football only: it is the one sport with a clock's board today.
//
// What each width runs. The stages of a match, with every key measured, run on all five. The rest runs in the projects of 390 and 430, whose
// CI jobs have the time for it: a test about the narrowest phone opens a page of that size itself (`NARROW`), and says so in its title.

type Side = "home" | "away";
const SIDES: readonly Side[] = ["home", "away"];
const COMMONEST = 390;
const WIDEST = 430;
const only = (width: number) => test.skip(viewport().width !== width, `one project is enough: ${width}`);
/** The sizes of the projects `mobile-320` and `mobile-14`. The pad goes by the window it is in, and by nothing else of a project. */
const NARROW = { width: 320, height: 568 };
const COMMON = { width: COMMONEST, height: 844 };
const named = ({ width, height }: { width: number; height: number }) => `${width}x${height}`;

/** An entry with a question still open waits on the phone for as long as this at most. */
const LANDS = HOLD_MS + LANDS_MS;

const TEAMS: Record<Side, string> = { home: "Westbrook FC", away: "Harbour Town" };
const SQUADS: Record<Side, string[]> = {
  home: ["Marcus Silva", "Tom Hughes", "Ollie Reid", "Dan Kaya", "Sam Porter", "Jude Mensah", "Leo Grant"],
  away: ["Rui Costa", "Alex Novak", "Finn Walsh", "Theo Marsh", "Kit Barlow", "Oli Webb", "Ned Shaw"],
};
/** The last ones of a squad are on the bench. With nobody left there the Sub key goes. */
const BENCH = 2;

interface Match {
  fixtureId: string;
  divisionId: string;
  label: string;
  entrant: Record<Side, string>;
  /** Everybody's id, by name. */
  id: Record<string, string>;
}

/** Extra time of two fifteens, then three kicks each: enough for a shoot-out to end before its last kick. */
const TO_KICKS = { shootout: true, shootoutAttempts: 3, extraTime: { enabled: true, halfMinutes: 15 } };
const NO_EXTRA_TIME = { ...TO_KICKS, extraTime: { enabled: false, halfMinutes: 15 } };

async function seedMatch(request: APIRequestContext, label: string, { rules = {}, lineups = true, squads = SQUADS, teams = TEAMS }: { rules?: object; lineups?: boolean; squads?: typeof SQUADS; teams?: typeof TEAMS } = {}): Promise<Match> {
  const slots = (side: Side) =>
    squads[side].map((fullName, index) => ({ fullName, squadNumber: index + 2, positionKey: index === 0 ? "GK" : "FW", ...(index >= squads[side].length - BENCH ? { slot: "bench" as const } : {}) }));
  const seeded = await seedRosteredFixture(request, { label, sportKey: "football", variantKey: "11-a-side", home: slots("home"), away: slots("away"), skipLineups: !lineups });
  const entrant = { home: seeded.homeEntrantId, away: seeded.awayEntrantId };
  await withDb(async (sql) => {
    for (const side of SIDES) await sql`update entrants set display_name = ${teams[side]} where id = ${entrant[side]}`;
  });
  // Before the first entry: a match keeps the rules it began with.
  const division = await apiJson<{ config: object }>(request, `/api/v1/divisions/${seeded.divisionId}`);
  await setDivisionConfigSql(seeded.divisionId, { ...division.data!.config, ...rules });
  return { fixtureId: seeded.fixtureId, divisionId: seeded.divisionId, label, entrant, id: seeded.personIds };
}

const at = (period: string, elapsed: number) => ({ period, elapsed });
const clockTo = (request: APIRequestContext, match: Match, period: string, elapsed: number, running = false) =>
  post(request, match.fixtureId, "football.clock", { at: at(period, elapsed), running });
/** Goalless to the end of normal time, and straight to the kicks. */
async function toKicks(request: APIRequestContext, match: Match): Promise<void> {
  await post(request, match.fixtureId, "core.start", {});
  for (const phase of ["HT", "FT"]) await post(request, match.fixtureId, "football.period", { phase });
}

const board = (page: Page): Locator => phonePad(page).locator('[data-role="phone-board"]');
const key = (page: Page, id: string): Locator => phonePad(page).locator(`[data-key="${id}"]`);
const column = (page: Page, side: Side): Locator => phonePad(page).locator(`[data-role="phone-column"][data-side="${side}"]`);
const score = (page: Page, side: Side): Locator => column(page, side).locator('[data-role="phone-score"]');
const digits = (page: Page): Locator => phonePad(page).locator('[data-role="phone-clock-digits"]');
const clockWords = (page: Page): Locator => phonePad(page).locator('[data-role="phone-clock-words"]');
const result = (page: Page): Locator => phonePad(page).locator('[data-role="phone-result"]');
/** The question that opens by itself after a goal or a card, and its answers. */
const asked = (page: Page): Locator => phoneSheet(page).locator('[data-role="phone-follow-up"]');
const answer = (page: Page, id: string): Locator => asked(page).locator(`[data-answer="${id}"]`);
const answers = (page: Page): Promise<string[]> => asked(page).locator("[data-answer]").evaluateAll((all) => all.map((el) => el.getAttribute("data-answer")!));
const kickRow = (page: Page, side: Side): Locator => phonePad(page).locator(`[data-role="phone-kick-row"][data-side="${side}"]`);
const marksOf = (page: Page, side: Side): Promise<string[]> => kickRow(page, side).locator("[data-mark]").evaluateAll((all) => all.map((el) => el.getAttribute("data-mark")!));

/** What still counts: neither a taking back nor what one took back. */
function standing(entries: readonly Entry[]): Entry[] {
  const gone = new Set(entries.filter(({ type }) => type === "core.void").map(({ payload }) => payload.event_id));
  return entries.filter(({ id, type }) => type !== "core.void" && !gone.has(id));
}
const ofType = (entries: readonly Entry[], type: string) => entries.filter((entry) => entry.type === type).map(({ payload }) => payload);
const withoutTime = (payload: Entry["payload"]) => Object.fromEntries(Object.entries(payload).filter(([field]) => field !== "at"));
const types = (entries: readonly Entry[]): string[] => entries.map(({ type }) => type.replace("football.", ""));

const BAR = ["phone-back", "phone-details", "phone-activity"];
const COLUMN = (side: Side, sub = true): string[] => [`goal-${side}`, `yellow-${side}`, `red-${side}`, ...(sub ? [`sub-${side}`] : [])];
const FOOT = ["undo", "period-end", "more"];
const PLAY = [...BAR, "clock", ...COLUMN("home"), ...COLUMN("away"), ...FOOT];
const PLAY_NO_LINEUP = [...BAR, "clock", ...COLUMN("home", false), ...COLUMN("away", false), ...FOOT];
const WHO_FIRST = [...BAR, "first-home", "first-away", "undo", "more"];
const FIRST_KICK = [...BAR, "taker", "scored", "missed", "undo", "other-first", "more"];
const KICK = [...BAR, "taker", "scored", "missed", "undo", "more"];
const OVER = [...BAR, "undo"];
/** Not a key of the sheet that is open: a question has a More of its own. */
const CONTROLS = ["[data-key]", ...BAR.map((role) => `[data-role="${role}"]`)].map((what) => `${what}:not([data-role="phone-sheet"] *)`).join(", ");

/** Every key, and the three buttons of the bar. */
const boxes = (page: Page): Promise<KeyBox[]> =>
  phonePad(page)
    .locator(CONTROLS)
    .evaluateAll((all) =>
      all.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { id: el.getAttribute("data-key") ?? el.getAttribute("data-role")!, x, y, width, height };
      }),
    );

/** Which controls there are, that each is a finger wide and high, and that nine taps on it, near every edge and in the middle, all meet it. */
async function expectInReach(page: Page, where: string, ids: readonly string[]): Promise<number> {
  await phoneGuardGone(page);
  const found = await phonePad(page)
    .locator(CONTROLS)
    .evaluateAll((all) =>
      all.map((el) => {
        const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
        const xs = [left + 12, (left + right) / 2, right - 12];
        const ys = [top + 8, (top + bottom) / 2, bottom - 8];
        const missed = ys.flatMap((y) => xs.filter((x) => document.elementFromPoint(x, y)?.closest("button") !== el));
        return { id: el.getAttribute("data-key") ?? el.getAttribute("data-role")!, small: width < 44 || height < 44, missed: missed.length };
      }),
    );
  expect(found.map(({ id }) => id), where).toEqual(ids);
  expect(found.filter(({ small, missed }) => small || missed > 0), where).toEqual([]);
  return found.length;
}

/** All of the pad is on the screen at once: nothing in it scrolls, and nothing is past an edge. */
async function expectFits(page: Page, where: string): Promise<void> {
  await expectNoScroll(page, where);
  const seen = await board(page).evaluate((el) => {
    const pad = el.closest('[data-role="phone-pad"]')!;
    const parts = [...pad.querySelectorAll("[data-key], [data-key] *, [data-role]")];
    const outside = parts.filter((part) => {
      const r = part.getBoundingClientRect();
      if (r.width === 0 || part.classList.contains("sr-only")) return false;
      return r.left < -0.5 || r.right > window.innerWidth + 0.5 || r.top < -0.5 || r.bottom > window.innerHeight + 0.5;
    });
    const scrolls = [el, el.parentElement!].map((box) => box.scrollHeight - box.clientHeight).filter((more) => more > 1);
    return { parts: parts.length > 0, scrolls, outside: outside.map((part) => part.outerHTML.slice(0, 80)) };
  });
  expect(seen, where).toEqual({ parts: true, scrolls: [], outside: [] });
}

/** What the bar shows of what is not saved yet: the tick or the dot, and the words beside it. A screen reader has words of its own. */
const saved = (page: Page): Promise<{ tick: number; dot: number; words: string }> =>
  phonePad(page)
    .locator('[data-role="v3-queue-status"]')
    .evaluate((el) => ({ tick: el.querySelectorAll("svg").length, dot: el.querySelectorAll(".rounded-full").length, words: el.querySelector<HTMLElement>(":scope > span:nth-of-type(2)")?.innerText ?? "" }));

const middle = async (what: Locator): Promise<[number, number]> => {
  const { x, y, width, height } = (await what.boundingBox())!;
  return [x + width / 2, y + height / 2];
};
/** The bounce of a finger: two taps on one spot with nothing between them. Gives the spot. */
async function doubleTap(page: Page, what: Locator): Promise<[number, number]> {
  await expect(what).toBeEnabled();
  await phoneGuardGone(page);
  const spot = await middle(what);
  await page.touchscreen.tap(...spot);
  await page.touchscreen.tap(...spot);
  return spot;
}
/** What a tap on this spot would meet now: the value `attribute` has there, or null. */
const lies = (page: Page, [x, y]: [number, number], attribute: string): Promise<string | null> =>
  page.evaluate(([px, py, name]) => document.elementFromPoint(px, py)?.closest(`[${name}]`)?.getAttribute(name) ?? null, [x, y, attribute] as const);

/** The pad of a match that has started, on a phone of its own. A finished match opens on its start screen. */
async function openPad(browser: Browser, request: APIRequestContext, match: Match, size = viewport()): Promise<Page> {
  const page = await courtside(browser, request, match.fixtureId, size);
  await onThePad(page);
  return page;
}
async function onThePad(page: Page): Promise<void> {
  await expect(board(page).or(phoneEnter(page)).first()).toBeVisible({ timeout: 30_000 });
  if ((await phoneEnter(page).count()) > 0) await phoneEnter(page).tap();
  await expect(board(page)).toBeVisible();
  await phoneGuardGone(page);
}

test.afterEach(closeOpened);

test.describe("on a phone", () => {
  test.beforeEach(() => {
    test.skip(!PHONE(), "from 768 up the pad has no phone layout");
  });

  for (const [size, project] of [[COMMON, COMMONEST], [NARROW, WIDEST]] as const) {
    const where = named(size);
    test(`a whole match on a scoring link at ${where}: goals, cards, a substitution, added time, extra time, the kicks, and the last one taken back`, async ({ browser, request }) => {
      only(project);
      test.setTimeout(budget(50));
      const match = await seedMatch(request, `Phone football ${TAG}-${projectTag()}`, { rules: TO_KICKS });
      const [keeper, hughes, reid, kaya, , mensah] = SQUADS.home.map((name) => match.id[name]!);
      const [costa, novak] = SQUADS.away.map((name) => match.id[name]!);
      const { home, away } = match.entrant;
      const page = await courtside(browser, request, match.fixtureId, size);
      const now = async () => standing(await ledger(request, match.fixtureId));
      /** The newest entry that counts, once it is there. `at` is the clock's own second, so of that only the period is held to. */
      const lands = (type: string, payload: object, period?: string) =>
        expect
          .poll(async () => {
            const last = (await now()).at(-1)!;
            const { at: when, ...rest } = last.payload as { at?: { period: string } };
            return { type: last.type, payload: rest, period: when?.period };
          }, { timeout: LANDS_MS })
          .toEqual({ type, payload, period });
      let reached = 0;
      let stages = 0;
      const look = async (when: string, ids: readonly string[]) => {
        reached += await expectInReach(page, when, ids);
        await expectFits(page, when);
        stages++;
      };

      await expect(phoneStart(page)).toBeVisible({ timeout: 30_000 });
      await expectNoScroll(page, "the start screen");
      await expect(phoneBack(page), "a scoring link has nothing behind it").toHaveCount(0);
      await phoneStart(page).tap();
      await expect(phoneStartAnswers(page), "football asks nothing before it starts").toHaveCount(0);
      await expect(board(page)).toBeVisible({ timeout: 30_000 });
      expect(types(await now())).toEqual(["core.start"]);
      await expect(clockWords(page)).toHaveText("First half");
      await expect(digits(page)).toHaveText("0:00");
      await expect(undo(page), "a start is not this scorer's to take back").toBeDisabled();
      const play = keysThatStay(page, boxes);
      await look("before the clock runs", PLAY);
      await play.look("before the clock runs");

      await key(page, "clock").tap();
      await expect(key(page, "clock")).toContainText("Pause");
      await lands("football.clock", { running: true }, "H1");
      await look("the clock runs", PLAY);
      await play.look("the clock runs");

      // A goal, who scored it and who gave him the ball.
      await key(page, "goal-home").tap();
      await expect(score(page, "home")).toHaveText("1");
      await expect(asked(page)).toContainText("Who scored?");
      await expectNoScroll(page, "who scored");
      await play.look("under the question");
      expect((await answers(page)).toSorted(), "everybody on the pitch, and an own goal").toEqual([...SQUADS.home.slice(0, -BENCH).map((name) => match.id[name]!), "own-goal"].toSorted());
      await answer(page, hughes!).tap();
      await expect(asked(page)).toContainText("Who assisted?");
      await expect(answer(page, hughes!), "nobody assists himself").toHaveCount(0);
      await answer(page, reid!).tap();
      await expect(phoneSheet(page)).toHaveCount(0);
      await lands("football.goal", { by: home, scorer: hughes, assist: reid }, "H1");

      // An own goal: it is the home defender's, and it counts for the other team.
      await key(page, "goal-away").tap();
      await expect(asked(page)).toContainText("Who scored?");
      await answer(page, "own-goal").tap();
      await expect(asked(page)).toContainText("Who put it in?");
      await answer(page, kaya!).tap();
      await expect(phoneSheet(page)).toHaveCount(0);
      await expect(score(page, "home")).toHaveText("1");
      await expect(score(page, "away")).toHaveText("1");
      await lands("football.goal", { by: home, ownGoal: true, scorer: kaya }, "H1");
      await look("one goal each", PLAY);
      await play.look("one goal each");

      // Two cautions to one player: the second sends him off (Law 12).
      const caution = async (reason: string, tag: string | null) => {
        await key(page, "yellow-home").tap();
        const him = phonePerson(page, reid!);
        if (tag === null) await expect(him).not.toContainText("sent off");
        else await expect(him).toContainText(tag);
        await expectNoScroll(page, "who the card is for");
        await him.tap();
        await expect(asked(page)).toContainText("What was the offence?");
        await expectNoScroll(page, "what it was for");
        await answer(page, reason).tap();
        await expect(phoneSheet(page)).toHaveCount(0);
      };
      const marks = column(page, "home").locator('[data-role="phone-marks"]');
      await caution("dissent", null);
      await lands("football.card", { by: home, color: "yellow", person: reid, reason: "dissent" }, "H1");
      await expect(marks).toContainText("Yellow card, 1");
      await caution("unsporting_behaviour", "Second yellow, sent off");
      await lands("football.card", { by: home, color: "second_yellow", person: reid, reason: "unsporting_behaviour" }, "H1");
      await expect(marks).toContainText("Red card, 1");
      await expect(marks, "the first one stands").toContainText("Yellow card, 1");

      // A substitution. He who was sent off is neither to be taken off nor to come on.
      await key(page, "sub-home").tap();
      await expect(phonePerson(page, kaya!)).toBeVisible();
      await expect(phonePerson(page, reid!)).toHaveCount(0);
      await phonePerson(page, kaya!).tap();
      await expect(phonePerson(page, mensah!)).toBeEnabled();
      await expect(phoneSheet(page).locator("[data-candidate-id]:enabled"), "the bench, and nobody else").toHaveCount(BENCH);
      await phonePerson(page, mensah!).tap();
      await expect(phoneSheet(page)).toHaveCount(0);
      await lands("football.sub", { by: home, off: kaya, on: mensah }, "H1");
      await look("after the substitution", PLAY);
      await play.look("after the substitution");

      /** The key that ends the period: what it is called, what it says will be recorded, and that it is. */
      const whistle = async (phase: string, called: string, period: string, added: number) => {
        await expect(key(page, "period-end")).toContainText(called);
        await key(page, "period-end").tap();
        const summary = phoneSheet(page).getByTestId("pad-sheet-summary");
        await expect(summary).toBeVisible();
        if (added === 0) await expect(summary).not.toContainText("added");
        else await expect(summary).toContainText(`${added} added minutes`);
        await expectNoScroll(page, `${called}: the sheet`);
        await phoneSheet(page).getByTestId("pad-sheet-confirm").tap();
        await expect(phoneSheet(page)).toHaveCount(0);
        await lands("football.period", { phase, ...(added === 0 ? {} : { addedMinutes: added }) }, period);
      };
      const playOn = async (words: string, period: string) => {
        await key(page, "clock").tap();
        await expect(clockWords(page)).toHaveText(words);
        await lands("football.clock", { running: true }, period);
      };

      // Two minutes and ten seconds into the added time.
      await clockTo(request, match, "H1", 45 * 60 + 130);
      await page.reload({ waitUntil: "load" });
      await onThePad(page);
      await expect(digits(page)).toHaveText("45+2:10");
      await play.look("in added time");
      await whistle("HT", "Half-time", "H1", 2);
      await expect(clockWords(page)).toHaveText("Half-time");
      await expect(digits(page)).toHaveText("45:00");
      await look("half-time", PLAY);
      await play.look("half-time");
      await playOn("Second half", "H2");
      await whistle("FT", "Full-time", "H2", 0);
      await look("level after ninety minutes", PLAY);
      await play.look("level after ninety minutes");
      await expect(digits(page)).toHaveText("90:00");
      await playOn("Extra time — first half", "ET_H1");
      await whistle("ET_HT", "Extra time — half-time", "ET_H1", 0);
      await playOn("Extra time — second half", "ET_H2");
      await look("extra time", PLAY);
      await play.look("extra time");
      await whistle("ET_FT", "End of extra time", "ET_H2", 0);
      play.verdict(`${where} the match`);

      // The kicks (Law 10). Three each, and it ends as soon as one team cannot be caught: 2-0 after four.
      await expect(phonePad(page)).toContainText("Who kicks first?");
      await look("who kicks first", WHO_FIRST);
      await key(page, "first-home").tap();
      await expect(key(page, "scored")).toBeEnabled();
      await look("the first kick", FIRST_KICK);
      // The bottom row gives *Other team first* away after the first kick, so from there on the rest is compared.
      const count = phonePad(page).locator('[data-role="phone-kicks-count"]');
      await expect(count).toHaveText("Kick 1 of 3");
      const kicks = keysThatStay(page, boxes);
      const kick = async (person: string, how: "scored" | "missed") => {
        await key(page, "taker").tap();
        await phonePerson(page, person).tap();
        await expect(phoneSheet(page)).toHaveCount(0);
        await expect(key(page, "taker")).toContainText("Change");
        await key(page, how).tap();
      };
      await kick(hughes!, "scored");
      await lands("football.shootout.kick", { by: home, person: hughes, scored: true });
      await expect(key(page, "missed"), "the keys rest, and are the other team's after that").toBeEnabled();
      await look("the second kick", KICK);
      await kicks.look("the second kick");
      await kick(costa!, "missed");
      await lands("football.shootout.kick", { by: away, person: costa, scored: false });
      await expect(count).toHaveText("Kick 2 of 3");
      await kicks.look("the third kick");
      await kick(keeper!, "scored");
      await lands("football.shootout.kick", { by: home, person: keeper, scored: true });
      expect(await marksOf(page, "home")).toEqual(["scored", "scored", "open"]);
      expect(await marksOf(page, "away")).toEqual(["missed", "next", "open"]);
      await expect(key(page, "missed")).toBeEnabled();
      await kicks.look("the fourth kick");
      await kick(novak!, "missed");

      const isOver = async (when: string) => {
        await expect(result(page), when).toHaveText(`${TEAMS.home} won 2–0 on penalties`);
        await lands("football.shootout.kick", { by: away, person: novak, scored: false });
        await expect(undo(page)).toBeEnabled();
        await look(when, OVER);
      };
      await isOver("the match is over");
      const deciding = (await now()).at(-1)!;
      await undo(page).tap();
      await expect(result(page)).toHaveCount(0);
      await expect.poll(async () => (await ledger(request, match.fixtureId)).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "core.void", payload: { event_id: deciding.id } });
      await expect(key(page, "taker"), "the kick has its taker back").toContainText("Alex Novak");
      await expect(key(page, "missed")).toBeEnabled();
      await look("the deciding kick was taken back", KICK);
      await kicks.look("the deciding kick was taken back");
      await key(page, "missed").tap();
      await isOver("the match is over again");
      kicks.verdict(`${where} the kicks`);

      // All that counts, in order.
      expect(types(await now())).toEqual([
        "core.start", "clock", "goal", "goal", "card", "card", "sub", "clock",
        "period", "clock", "period", "clock", "period", "clock", "period",
        "shootout.kick", "shootout.kick", "shootout.kick", "shootout.kick",
      ]);
      console.log(`[phone-pad ${projectTag()} ${where}] a whole match: ${stages} stages looked at, ${reached} controls in reach, 0 too small or covered`);
      expect(stages).toBe(13);
    });
  }

  test("every stage of a match: each key in reach, none of them moves, nothing scrolls, and the longest time fits its place", async ({ browser, request }) => {
    // The two short screens in the projects that have the time.
    const short = { [COMMONEST]: MEDIUM_SHORT, [WIDEST]: SHORT }[viewport().width];
    const sizes = [viewport(), ...(short === undefined ? [] : [short])];
    test.setTimeout(budget(10 * sizes.length + 14));
    const match = await seedMatch(request, `Phone stages ${TAG}-${projectTag()}`, { rules: { ...TO_KICKS, sinBinMinutes: 10 } });
    const person = (name: string) => match.id[name]!;
    const { home, away } = match.entrant;
    const send = (type: string, payload: object) => post(request, match.fixtureId, type, payload);

    await send("core.start", {});
    // Every mark a column can have, on both sides, in the order of the match.
    const by = (side: Side, index: number) => ({ by: match.entrant[side], person: person(SQUADS[side][index]!) });
    for (const side of SIDES) await send("football.goal", { by: match.entrant[side], at: at("H1", 600) });
    for (const side of SIDES) await send("football.card", { ...by(side, 1), color: "yellow", at: at("H1", 700) });
    for (const side of SIDES) await send("football.card", { ...by(side, 2), color: "red", at: at("H1", 800) });
    for (const side of SIDES) await send("football.sinbin.start", { ...by(side, 3), at: at("H1", 2700) });

    const pages: { where: string; page: Page; play: ReturnType<typeof keysThatStay>; kicks: ReturnType<typeof keysThatStay> }[] = [];
    let reached = 0;
    let stages = 0;
    let least = Infinity;
    /** The same look at every size, after the page has read the match again. */
    const each = async (stage: string, ids: readonly string[], ready: (page: Page) => Promise<void>, stay: "play" | "kicks" | null) => {
      for (const it of pages) {
        if (stages >= sizes.length) await it.page.reload({ waitUntil: "load" });
        await onThePad(it.page);
        const where = `${it.where}, ${stage}`;
        await ready(it.page);
        reached += await expectInReach(it.page, where, ids);
        await expectFits(it.page, where);
        if (stay !== null) await it[stay].look(where);
        stages++;
      }
    };
    /** The time is one line in its own place, and there is a little left at the end for a font drawn wider than here. */
    const time = (shows: string, words: string) => async (page: Page) => {
      await expect(digits(page)).toHaveText(shows);
      await expect(clockWords(page)).toHaveText(words);
      const fit = await digits(page).evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        return { scroll: el.scrollWidth, client: el.clientWidth, left: el.clientWidth - text.getBoundingClientRect().width };
      });
      expect(fit.scroll, `${shows} in its place`).toBeLessThanOrEqual(fit.client);
      least = Math.min(least, fit.left);
    };

    await clockTo(request, match, "H1", 45 * 60 + 130);
    for (const size of sizes) {
      const page = await courtside(browser, request, match.fixtureId, size);
      pages.push({ where: named(size), page, play: keysThatStay(page, boxes), kicks: keysThatStay(page, boxes) });
    }
    await each("added time", PLAY, time("45+2:10", "First half"), "play");
    await send("football.period", { phase: "HT", addedMinutes: 2, at: at("H1", 45 * 60 + 130) });
    await each("half-time", PLAY, time("45:00", "Half-time"), "play");
    await send("football.period", { phase: "FT" });
    await send("football.period", { phase: "ET_HT" });
    // The break lasts until the clock of the next period has run.
    await clockTo(request, match, "ET_H2", 0, true);
    await clockTo(request, match, "ET_H2", 25 * 60);
    await each("the end of extra time", PLAY, time("120+10:00", "Extra time — second half"), "play");
    await send("football.period", { phase: "ET_FT" });
    await each("who kicks first", WHO_FIRST, async (page) => expect(phonePad(page)).toContainText("Who kicks first?"), null);
    const kick = (by: string, scored: boolean) => send("football.shootout.kick", { by, scored });
    await kick(home, true);
    await each("the second kick", KICK, async (page) => expect.poll(() => marksOf(page, "home")).toEqual(["scored", "open", "open"]), "kicks");
    for (const by of [away, home, away, home, away]) await kick(by, true);
    await each("sudden death", KICK, async (page) => expect(phonePad(page).locator('[data-role="phone-kicks-count"]')).toHaveText("Sudden death"), "kicks");
    await kick(home, true);
    await kick(away, false);
    // On a match that is over nothing is this phone's own, but Undo keeps its place.
    await each("the result", OVER, async (page) => expect(result(page)).toHaveText(`${TEAMS.home} won 4–3 on penalties`), null);

    for (const { where, play, kicks } of pages) {
      play.verdict(`${where} play`);
      kicks.verdict(`${where} kicks`);
    }
    console.log(`[phone-pad ${projectTag()}] ${stages} stages at ${pages.map(({ where }) => where).join(" and ")}: ${reached} controls in reach, 0 too small or covered; the time has at least ${least.toFixed(1)}px left`);
    expect(stages).toBe(7 * sizes.length);
  });

  test("on the organiser's page: Back twice to a page that has the score, the result and its Undo, and a goal taken back in the history", async ({ page, request }) => {
    only(WIDEST);
    test.setTimeout(budget(24));
    const match = await seedMatch(request, `Phone organiser ${TAG}-${projectTag()}`);
    const rows = () => ledger(request, match.fixtureId);
    await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
    await expect(phoneDoor(page)).toHaveText("Start match", { timeout: 30_000 });
    await openPhonePad(page);
    await phoneStart(page).click();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    await key(page, "goal-home").click();
    await answer(page, match.id["Tom Hughes"]!).click();
    await expect(asked(page)).toContainText("Who assisted?");
    await asked(page).getByRole("button", { name: "No assist", exact: true }).click();
    await expect(phoneSheet(page)).toHaveCount(0);
    // `standing`: an answer that comes after the hold is saved as a goal in the place of the first one.
    await expect.poll(async () => ofType(standing(await rows()), "football.goal"), { timeout: LANDS_MS }).toMatchObject([{ by: match.entrant.home, scorer: match.id["Tom Hughes"] }]);
    const goal = standing(await rows()).at(-1)!;
    expect(goal.payload, "nobody assisted").not.toHaveProperty("assist");

    // Back is the first thing on the bar.
    const [back, details] = [(await phoneBack(page).boundingBox())!, (await phonePad(page).locator('[data-role="phone-details"]').boundingBox())!];
    expect(back.x, "at the left edge").toBeLessThan(12);
    expect(back.x + back.width, "before everything else").toBeLessThan(details.x);
    await phoneBackToStart(page);
    await expect(phoneBack(page), "here the start screen has a page behind it").toBeVisible();
    await expectInTheStart(page);
    await phoneGuardGone(page);
    await phoneBack(page).click();
    await expect(phonePad(page)).toHaveCount(0);
    await expect(page.locator('[data-role="phone-pad-score"]')).toHaveText(/^1\D+0\s*$/);
    await expect(phoneDoor(page)).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Both whistles: 1-0 is a result, and there is nothing after ninety minutes to play for.
    await openPhonePad(page);
    if ((await phoneEnter(page).count()) > 0) await phoneEnter(page).click();
    await expect(board(page)).toBeVisible();
    for (const phase of ["Half-time", "Full-time"]) {
      await expect(key(page, "period-end")).toContainText(phase);
      await key(page, "period-end").click();
      await phoneSheet(page).getByTestId("pad-sheet-confirm").click();
      await expect(phoneSheet(page)).toHaveCount(0);
    }
    await expect(result(page)).toHaveText(`${TEAMS.home} won`);
    await expect.poll(async () => types(standing(await rows())), { timeout: LANDS_MS }).toEqual(["core.start", "goal", "period", "period"]);
    await expectInReach(page, "the match is over", OVER);
    await expectFits(page, "the match is over");
    await undo(page).click();
    await expect(result(page)).toHaveCount(0);
    await expect(key(page, "period-end")).toContainText("Full-time");
    await expect.poll(async () => types(standing(await rows())), { timeout: LANDS_MS }).toEqual(["core.start", "goal", "period"]);

    // The history has the goal, and takes it back.
    await openPhoneActivity(page);
    const row = phoneSheet(page).locator(`[data-role="v3-activity-row"][data-event-id="${goal.id}"]`);
    await expect(row).toContainText("Tom Hughes");
    await expectNoScroll(page, "the history");
    await row.locator('[data-role="v3-activity-void"]').click();
    await row.locator('[data-role="v3-activity-void-confirm"]').click();
    await expect.poll(async () => types(standing(await rows())), { timeout: LANDS_MS }).toEqual(["core.start", "period"]);
    await dismissPhoneSheet(page);
    await expect(score(page, "home")).toHaveText("0");
    await closePhonePad(page);
    await expect(page.locator('[data-role="phone-pad-score"]')).toHaveText(/^0\D+0\s*$/);
  });

  test("on a scoring link: Back is the start screen and no further, the match in words, and the last entry taken back on another phone", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(18));
    const match = await seedMatch(request, `Phone link ${TAG}-${projectTag()}`);
    // The seed gives the competition and the division one name, and then nobody could tell which of the two a line says.
    const division = "Under 14 Girls";
    await withDb(async (sql) => sql`update divisions set name = ${division} where id = ${match.divisionId}`);
    const page = await courtside(browser, request, match.fixtureId);
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    await key(page, "goal-away").tap();
    await answer(page, match.id["Alex Novak"]!).tap();
    await answer(page, match.id["Finn Walsh"]!).tap();
    // The whole of it, so nothing is still on its way when the ledger is kept to compare with.
    await expect
      .poll(async () => ofType(standing(await ledger(request, match.fixtureId)), "football.goal"), { timeout: LANDS_MS })
      .toMatchObject([{ by: match.entrant.away, scorer: match.id["Alex Novak"], assist: match.id["Finn Walsh"] }]);
    const before = await ledger(request, match.fixtureId);

    await phoneGuardGone(page);
    await phoneBack(page).tap();
    await expect(phoneEnter(page)).toHaveText("Continue scoring");
    await expect(phoneBack(page), "nothing is behind a scoring link").toHaveCount(0);
    await expectInTheStart(page);
    await phoneGuardGone(page);
    await phoneEnter(page).tap();
    await expect(score(page, "away")).toHaveText("1");
    expect(await ledger(request, match.fixtureId), "going there and back sends nothing").toEqual(before);

    // The information: the match in the words the test made it with, its rules, and how much is recorded.
    const fixture = await apiJson<{ fixture_no: number; round_no: number }>(request, `/api/v1/fixtures/${match.fixtureId}`);
    await openPhoneDetails(page);
    await expect(phoneSheet(page).locator('[data-role="phone-place"] p')).toHaveText([
      match.label,
      division,
      `League · Round ${fixture.data!.round_no} · Match ${fixture.data!.fixture_no}`,
    ]);
    // Law 7: two halves of 45 minutes.
    await expect(phoneRules(page)).toContainText("2 halves of 45 min");
    await expect(phoneSheet(page).locator('[data-role="v3-recording-chip"]')).toBeVisible();
    await expectNoScroll(page, "the match details");
    await dismissPhoneSheet(page);

    // The history. This phone's own Undo has the goal, so the sheet offers no second way to it.
    const goal = standing(before).at(-1)!;
    await openPhoneActivity(page);
    await expect(phoneSheet(page).locator(`[data-role="v3-activity-row"][data-event-id="${goal.id}"]`)).toContainText("Alex Novak");
    await expect(phoneSheet(page).getByTestId("device-void-mine")).toHaveCount(0);
    await dismissPhoneSheet(page);
    // The same link on another phone, which knows nothing of what was tapped here.
    const phone = await browser.newContext({ viewport: viewport(), hasTouch: true, isMobile: true, storageState: { cookies: [], origins: [] } });
    closeAfterTest(() => phone.close());
    const second = await phone.newPage();
    await second.goto(page.url(), { waitUntil: "load" });
    await onThePad(second);
    await expect(score(second, "away")).toHaveText("1");
    await expect(undo(second), "it was not recorded on this phone").toBeDisabled();
    await openPhoneActivity(second);
    await expect(phoneSheet(second).getByTestId("device-void-which")).toContainText("Goal");
    await expect(phoneSheet(second).getByTestId("device-void-mine")).toContainText("Void my last entry");
    await phoneSheet(second).getByTestId("device-void-mine").tap();
    await expect.poll(async () => (await ledger(request, match.fixtureId)).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "core.void", payload: { event_id: goal.id } });
    await dismissPhoneSheet(second);
    await expect(score(second, "away")).toHaveText("0");
  });

  test("a double tap is one entry: a goal with nobody named, still one after a reload, and one kick", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(14) + 2 * HOLD_MS);
    const match = await seedMatch(request, `Phone taps ${TAG}-${projectTag()}`);
    const page = await courtside(browser, request, match.fixtureId);
    // Started here, so the goal waits on this phone for its scorer.
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    const spot = await doubleTap(page, key(page, "goal-home"));
    await expect(asked(page), "the second tap named nobody").toContainText("Who scored?");
    await expect(score(page, "home")).toHaveText("1");
    await phoneGuardGone(page);
    await expect(asked(page)).toContainText("Who scored?");
    expect(Object.values(match.id), "premise: the second tap fell where somebody's name came up").toContain(await lies(page, spot, "data-answer"));
    expect(types(await ledger(request, match.fixtureId)), "premise: the goal is still on the phone").toEqual(["core.start"]);
    await page.reload({ waitUntil: "load" });
    await onThePad(page);
    await expect(score(page, "home")).toHaveText("1");
    await expect.poll(async () => types(await ledger(request, match.fixtureId)), { timeout: LANDS }).toEqual(["core.start", "goal"]);
    expect(ofType(await ledger(request, match.fixtureId), "football.goal").map(withoutTime), "the team's, and nothing else of it is known").toEqual([{ by: match.entrant.home }]);
    await expect(asked(page), "it is not asked again").toHaveCount(0);
    await expect(phoneSheet(page)).toHaveCount(0);
    // The pad sends in order: whatever else a tap left behind would be there before this one.
    await key(page, "clock").tap();
    await expect.poll(async () => types(await ledger(request, match.fixtureId)), { timeout: LANDS }).toEqual(["core.start", "goal", "clock"]);

    const kicks = await seedMatch(request, `Phone kicks ${TAG}-${projectTag()}`, { rules: NO_EXTRA_TIME });
    await toKicks(request, kicks);
    const shootout = await openPad(browser, request, kicks);
    await key(shootout, "first-home").tap();
    const kicked = await doubleTap(shootout, key(shootout, "scored"));
    await expect(kickRow(shootout, "home").locator('[data-role="phone-kick-score"]')).toHaveText("1");
    await expect(key(shootout, "missed"), "the keys come back, for the other team").toBeEnabled();
    expect(await lies(shootout, kicked, "data-key"), "premise: a second tap there is a kick of the other team").toBe("scored");
    expect(await marksOf(shootout, "home")).toEqual(["scored", "open", "open"]);
    expect(await marksOf(shootout, "away"), "nobody has kicked for them").toEqual(["next", "open", "open"]);
    await key(shootout, "missed").tap();
    await expect.poll(async () => ofType(await ledger(request, kicks.fixtureId), "football.shootout.kick"), { timeout: LANDS }).toEqual([
      { by: kicks.entrant.home, scored: true },
      { by: kicks.entrant.away, scored: false },
    ]);
  });

  test("no line-up: goals, a yellow and a red all count, two quick goals are two, and there is no substitution anywhere", async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(14) + 2 * HOLD_MS);
    const match = await seedMatch(request, `Phone no lineup ${TAG}-${projectTag()}`, { lineups: false });
    const { home, away } = match.entrant;
    const page = await courtside(browser, request, match.fixtureId);
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    await expectInReach(page, "no line-up", PLAY_NO_LINEUP);
    await expectFits(page, "no line-up");
    for (const side of SIDES) await expect(column(page, side).locator('[data-role="phone-note"]')).toHaveText("No lineup submitted.");
    await openPhoneMore(page);
    const more = await phoneMoreIds(page);
    expect(more.length, "premise: More has rows").toBeGreaterThan(0);
    expect(more.filter((id) => id.startsWith("sub"))).toEqual([]);
    await expect(phoneSheet(page)).not.toContainText("Sub");
    await dismissPhoneSheet(page);
    await phoneGuardGone(page);

    // As fast as a person means it.
    const spot = await middle(key(page, "goal-home"));
    await page.touchscreen.tap(...spot);
    await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
    await page.touchscreen.tap(...spot);
    await expect(score(page, "home")).toHaveText("2");
    await expect(phoneSheet(page), "there is nobody to ask for").toHaveCount(0);
    await expect(phonePad(page).locator('[data-role="v3-rejection"]')).toHaveCount(0);

    // A card asks what it was for, and nothing else.
    await key(page, "yellow-away").tap();
    await expect(phoneSheet(page).locator("[data-candidate-id]")).toHaveCount(0);
    await phoneOption(page, "dissent").tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await key(page, "red-home").tap();
    await phoneOption(page, "none").tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await expect(column(page, "away").locator('[data-role="phone-marks"]')).toContainText("Yellow card, 1");
    await expect(column(page, "home").locator('[data-role="phone-marks"]')).toContainText("Red card, 1");
    const sent = async () => (await ledger(request, match.fixtureId)).map(({ type, payload }) => ({ type, payload: withoutTime(payload) }));
    await expect.poll(sent, { timeout: LANDS }).toEqual([
      { type: "core.start", payload: {} },
      { type: "football.goal", payload: { by: home } },
      { type: "football.goal", payload: { by: home } },
      { type: "football.card", payload: { by: away, color: "yellow", reason: "dissent" } },
      { type: "football.card", payload: { by: home, color: "red" } },
    ]);
  });

  test("no signal, then signal: the bar goes from the tick to the dot and back, and says so in words", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(8) + 2 * LANDS);
    const match = await seedMatch(request, `Phone signal ${TAG}-${projectTag()}`);
    await post(request, match.fixtureId, "core.start", {});
    const page = await openPad(browser, request, match);
    await expect.poll(() => saved(page)).toEqual({ tick: 1, dot: 0, words: "All saved" });
    await page.context().setOffline(true);
    // The clock asks nothing, so however slow this goes it is one entry that waits.
    await key(page, "clock").tap();
    await expect(key(page, "clock"), "it runs on the phone").toContainText("Pause");
    await expect.poll(() => saved(page), { timeout: LANDS_MS }).toEqual({ tick: 0, dot: 1, words: "Offline, 1 waiting" });
    await expectInReach(page, "no signal", PLAY);
    await expectFits(page, "no signal");
    expect(types(await ledger(request, match.fixtureId)), "premise: nothing got through").toEqual(["core.start"]);
    await page.context().setOffline(false);
    await expect.poll(async () => types(await ledger(request, match.fixtureId)), { timeout: LANDS }).toEqual(["core.start", "clock"]);
    await expect.poll(() => saved(page), { timeout: LANDS_MS }).toEqual({ tick: 1, dot: 0, words: "All saved" });
  });

  test("beside another scorer: a goal that lost its place in the ledger twice goes out by itself, once, and the other's goal stays on this phone", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(6) + 2 * LANDS);
    const match = await seedMatch(request, `Phone race ${TAG}-${projectTag()}`);
    await post(request, match.fixtureId, "core.start", {});
    await clockTo(request, match, "H1", 5 * 60);
    const page = await openPad(browser, request, match);
    // An entry of the other scorer gets in before each of this phone's first two tries, as it does on a slow network: a goal, then the clock.
    // The refusals are the server's own.
    const at = { period: "H1", elapsed: 5 * 60 };
    const ahead: [string, object][] = [["football.goal", { by: match.entrant.away, at }], ["football.clock", { at, running: false }]];
    const tries: number[] = [];
    await page.route(/\/events$/, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const other = ahead.shift();
      if (other !== undefined) await post(request, match.fixtureId, ...other);
      const answer = await route.fetch();
      tries.push(answer.status());
      await route.fulfill({ response: answer });
    });
    await key(page, "goal-home").tap();
    await asked(page).locator('[data-role="phone-follow-up-skip"]').tap();
    // Nobody touches the phone from here on.
    await expect.poll(() => tries, { message: "refused twice, then in the ledger", timeout: LANDS }).toEqual([409, 409, 201]);
    await expect.poll(() => saved(page)).toEqual({ tick: 1, dot: 0, words: "All saved" });
    await expect(phonePad(page).locator('[data-role="v3-rejection"]')).toHaveCount(0);
    const entries = await ledger(request, match.fixtureId);
    expect(types(entries)).toEqual(["core.start", "clock", "goal", "clock", "goal"]);
    expect(ofType(entries, "football.goal").map(withoutTime)).toEqual([{ by: match.entrant.away }, { by: match.entrant.home }]);

    // The list has both of the other scorer's entries, and nothing was loaded again for it.
    await openPhoneActivity(page);
    const listed = phoneSheet(page).locator('[data-role="v3-activity-row"]');
    await expect.poll(() => listed.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-event-id"))), { timeout: LANDS_MS }).toEqual(entries.map(({ id }) => id).reverse());
    await dismissPhoneSheet(page);
    // With an entry of its own waiting the phone works the score out by itself, and the other's goal counts then too.
    await expect(score(page, "home")).toHaveText("1");
    await expect(score(page, "away")).toHaveText("1");
    await page.unrouteAll(); // the route above sends for the page, and has a signal of its own
    await page.context().setOffline(true);
    await key(page, "clock").tap();
    await expect.poll(() => saved(page), { timeout: LANDS_MS }).toEqual({ tick: 0, dot: 1, words: "Offline, 1 waiting" });
    await expect(score(page, "home")).toHaveText("1");
    await expect(score(page, "away")).toHaveText("1");
    await page.context().setOffline(false);
    await expect.poll(() => saved(page), { timeout: LANDS }).toEqual({ tick: 1, dot: 0, words: "All saved" });
    expect(types(await ledger(request, match.fixtureId))).toEqual(["core.start", "clock", "goal", "clock", "goal", "clock"]);
  });

  test(`names of 43 characters at ${named(NARROW)}: read in full where one is picked, and nothing runs off the screen anywhere`, async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(24));
    const LONG = 43;
    const long = (start: string) => `${start} `.padEnd(LONG, "Featherstonehaugh Konstantinopoulos Marr");
    const teams = { home: long("Westbrook"), away: long("Harbour") };
    const squads = { home: ["Alexandria", "Bernadette", "Clementine", "Dorotheaea", "Eleonoraaa"].map(long), away: ["Evangeline", "Franceschi", "Georgianna", "Henriettaa", "Isabellaaa"].map(long) };
    for (const name of [...Object.values(teams), ...squads.home, ...squads.away]) expect(name, "premise: a long name").toHaveLength(LONG);
    const match = await seedMatch(request, `Phone long names ${TAG}`, { rules: NO_EXTRA_TIME, teams, squads });
    const [keeper, second, third, reserve] = squads.home;
    const id = (name: string | undefined) => match.id[name!]!;
    const page = await courtside(browser, request, match.fixtureId, NARROW);

    let places = 0;
    const expectInside = async (where: string) => {
      places++;
      await phoneGuardGone(page);
      await expectNoScroll(page, where);
      const { clipped } = await overflowingIn(page, '[data-role="phone-pad"]', "*", `${where}: no pad`);
      expect(clipped, where).toEqual([]);
    };
    /** Every letter of the name is on the screen: no ellipsis and no cut line, on the control or on anything in it. The name is in a box of its
     *  own there, and when that one cuts it the control's own sizes do not change. */
    let names = 0;
    const expectWhole = async (at: Locator, name: string, where: string) => {
      names++;
      await at.scrollIntoViewIfNeeded();
      await expect(at, where).toBeVisible();
      await expect(at, where).toContainText(name);
      const cut = await at.evaluate((el) =>
        [el, ...el.querySelectorAll("*")]
          .filter((part) => part.closest(".sr-only") === null && (part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1) && part.clientWidth > 0)
          .map((part) => `${part.scrollWidth}x${part.scrollHeight} in ${part.clientWidth}x${part.clientHeight}: ${part.textContent}`),
      );
      expect(cut, where).toEqual([]);
    };

    await expect(phoneStart(page)).toBeVisible({ timeout: 30_000 });
    await expect(phonePad(page).getByRole("heading", { level: 1 })).toHaveText(`${teams.home} vs ${teams.away}`, { useInnerText: true });
    for (const side of SIDES) await expectWhole(phonePad(page).getByRole("heading", { level: 1 }), teams[side], "both teams on the start screen");
    await expectInside("the start screen");
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    await expectInside("the board");
    await expectInReach(page, "the board with long names", PLAY);
    await expectFits(page, "the board with long names");
    for (const side of SIDES) await expect(column(page, side), "all of it is read out").toHaveAttribute("aria-label", teams[side]);

    await key(page, "goal-home").tap();
    for (const name of [keeper!, second!, third!]) await expectWhole(answer(page, id(name)), name, "who scored");
    await expectInside("who scored");
    await answer(page, id(second)).tap();
    await expect(asked(page)).toContainText("Who assisted?");
    await expectInside("who assisted");
    await answer(page, id(third)).tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await key(page, "yellow-home").tap();
    for (const name of [keeper!, second!, third!, reserve!]) await expectWhole(phonePerson(page, id(name)), name, "who the card is for");
    await expectInside("who the card is for");
    await phonePerson(page, id(second)).tap();
    await expect(asked(page)).toContainText("What was the offence?");
    await expectInside("what it was for");
    await answer(page, "dissent").tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await key(page, "sub-home").tap();
    await expectWhole(phonePerson(page, id(second)), second!, "who goes off");
    await expectInside("who goes off");
    await phonePerson(page, id(third)).tap();
    await expectWhole(phonePerson(page, id(reserve)), reserve!, "who comes on");
    await expectInside("who comes on");
    await phonePerson(page, id(reserve)).tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await openPhoneMore(page);
    await expectInside("More");
    await openPhoneDetails(page);
    await expectInside("the match details");
    await openPhoneActivity(page);
    await expectInside("the history");
    await dismissPhoneSheet(page);

    // The kicks.
    await expect.poll(async () => types(standing(await ledger(request, match.fixtureId))), { timeout: LANDS }).toEqual(["core.start", "goal", "card", "sub"]);
    await post(request, match.fixtureId, "football.goal", { by: match.entrant.away });
    for (const phase of ["HT", "FT"]) await post(request, match.fixtureId, "football.period", { phase });
    await page.reload({ waitUntil: "load" });
    await onThePad(page);
    for (const side of SIDES) await expectWhole(key(page, `first-${side}`), teams[side], "who kicks first");
    await expectInside("who kicks first");
    await key(page, "first-home").tap();
    await key(page, "taker").tap();
    await expectWhole(phonePerson(page, id(second)), second!, "who takes it");
    await expectInside("who takes it");
    await phonePerson(page, id(second)).tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await expectInside("the first kick");
    await expectInReach(page, "the first kick with long names", FIRST_KICK);
    await expectFits(page, "the first kick with long names");
    await key(page, "scored").tap();
    await expect.poll(async () => ofType(await ledger(request, match.fixtureId), "football.shootout.kick").length, { timeout: LANDS }).toBe(1);
    for (const [side, scored] of [["away", false], ["home", true], ["away", false]] as const) await post(request, match.fixtureId, "football.shootout.kick", { by: match.entrant[side], scored });
    await page.reload({ waitUntil: "load" });
    await onThePad(page);
    await expect(result(page)).toHaveText(`${teams.home} won 2–0 on penalties`);
    await expectWhole(result(page), teams.home, "who won");
    await expectInside("the match is over");
    await expectFits(page, "the match is over");
    console.log(`[phone-pad ${projectTag()} ${named(NARROW)}] long names: ${names} read in full, ${places} screens, 0 cut`);
    expect([names, places], "every name and every screen was looked at").toEqual([15, 15]);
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
      ...Object.fromEntries(SIDES.flatMap((side) => [[`card-${side}`, [`yellow-${side}`, `red-${side}`]], [`kick-${side}`, [`first-${side}`, "scored", "missed"]]])),
      period: ["period-end"],
      penalty: both("penalty"),
      "Sin bin": both("bin"),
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
      await expect(board(page)).toBeVisible({ timeout: 30_000 });
      await phoneGuardGone(page);
      const here = await shown(phonePad(page).locator("[data-key]"), "data-key");
      if (here.includes("first-home")) {
        // Who kicks first is asked before there is a kick to record.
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

    const full = await seedMatch(request, `Phone controls ${TAG}`, { rules: { ...NO_EXTRA_TIME, sinBinMinutes: 10 } });
    const binned = full.id["Dan Kaya"]!;
    places["Sin bin return"] = [`back-${binned}-home`];
    await post(request, full.fixtureId, "core.start", {});
    await clockTo(request, full, "H1", 60, true);
    await post(request, full.fixtureId, "football.sinbin.start", { by: full.entrant.home, person: binned, at: at("H1", 61) });
    // Two goals, cards, substitutions and injuries, the end of the period and the missed penalty; three actions in More; the clock's button, the
    // time, Take back, the recording level and the history.
    await compare("a match with everything", full, 10 + 3 + 5, {});
    for (const phase of ["HT", "FT"]) await post(request, full.fixtureId, "football.period", { phase });
    // A kick and a card for each team. The clock is gone.
    await compare("its shoot-out", full, 4 + 0 + 3, {});

    const bare = await seedMatch(request, `Phone controls bare ${TAG}`, { lineups: false });
    await post(request, bare.fixtureId, "core.start", {});
    await clockTo(request, bare, "H1", 60, true);
    const noBin = "the match's rules have no sin bin";
    const noLineup = "the team gave no line-up";
    // Nobody to call injured.
    await compare("no line-up and no sin bin", bare, 8 + 3 + 5, { "Sin bin": noBin, "Sin bin return": noBin, "sub-home": noLineup, "sub-away": noLineup });

    console.log(`[phone-pad controls, football ${named(NARROW)}] ${compared} controls compared, 0 missing without a reason. ${report.join("; ")}`);
    expect(report).toHaveLength(3);
  });
});

/** The start screen of a match that has begun: its two teams, and all of it on the screen. */
async function expectInTheStart(page: Page): Promise<void> {
  await expect(phonePad(page).getByRole("heading", { level: 1 })).toContainText(TEAMS.home);
  await expectNoScroll(page, "the start screen of a match that has begun");
}

test("from 768 up football has no phone pad: the start and the pad are the page's own", async ({ browser, page, request }) => {
  test.skip(PHONE(), "a phone has the phone pad");
  test.setTimeout(budget(4));
  const match = await seedMatch(request, `Tablet football ${TAG}-${projectTag()}`);
  const link = await courtside(browser, request, match.fixtureId);
  await expect(link.getByTestId("score-start-match")).toBeVisible({ timeout: 30_000 });
  await expect(phonePad(link)).toHaveCount(0);
  await post(request, match.fixtureId, "core.start", {});
  await link.reload({ waitUntil: "load" });
  await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
  for (const where of [link, page]) {
    expect(isPhoneWidth(where)).toBe(false);
    for (const side of SIDES) await expect(where.locator(`[data-role="pad-v3"] [data-tile-id="goal-${side}"]`)).toBeVisible({ timeout: 30_000 });
    await expect(phonePad(where)).toHaveCount(0);
    await expect(phoneDoor(where)).toHaveCount(0);
    await expectNoHorizontalScroll(where);
  }
  // Two goals, two cards, two substitutions, two injuries, the end of the period, the missed penalty and More.
  await assertV3PadHoldsAtThisWidth(page, "football v3 pad", 11);
});
