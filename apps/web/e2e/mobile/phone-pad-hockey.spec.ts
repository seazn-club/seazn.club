import { test, expect } from "@playwright/test";
import {
  dismissPhoneSheet,
  openPhoneMore,
  phoneBack,
  phoneGuardGone,
  phoneLineUndo as undo,
  phoneMoreIds,
  phoneOption,
  phonePad,
  phonePerson,
  phoneSheet,
  phoneStart,
  phoneStartAnswers,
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
  score,
  SHORT,
  SIDES,
  viewport,
  withoutTime,
  type Side,
} from "./_phone-pad-kit";
import {
  attemptOfNobody,
  both,
  breaksInFourLanguages,
  cardsRunOut,
  clockTo,
  COMMONEST,
  controlCheck,
  doubleTapOnAttempt,
  expectRowsHeld,
  inspector,
  labelled,
  LANDS,
  minutesStepper,
  noPhonePadFrom768,
  only,
  organiserWalk,
  player,
  recorder,
  refused,
  row,
  rowPlaces,
  running,
  scoringLinkWalk,
  seedMatch,
  sentence,
  sheetGone,
  shootoutByHand,
  signalWalk,
  skip,
  spotUnderBoth,
  stageSweep,
  strength,
  takesBack,
  types,
  whistle,
  whistleToShootout,
  WIDEST,
  wordFits,
  type PeriodSport,
} from "./_phone-pad-period-kit";
import { projectTag } from "./_shared";

// The phone layout of the scoring pad with field hockey: the clock over a column for each team, cards that run out, three breaks, and the
// board of the shoot-out. What the board and the ledger must say is worked out here from the FIH Rules of Hockey: four quarters of 15
// minutes, a green card for 2 minutes, a yellow for 5, a red for good, and a shoot-out of five attempts each and then one by one.
// Field hockey only: phone-pad-football.spec.ts has the same board with football, and phone-pad-icehockey.spec.ts with ice hockey, whose walks
// are the same functions (`_phone-pad-period-kit.ts`).

/** A quarter, in seconds. */
const QUARTER = 15 * 60;
const HOCKEY: PeriodSport = {
  key: "hockey",
  variantKey: "fih-shootout",
  keeper: "GK",
  // The away team's name has 43 characters, everywhere in this file.
  teams: { home: "Riverside HC", away: "Westbridge and District Masters Hockey Club" },
  squads: {
    home: ["Peter Hale", "Liam Doyle", "Joost Banks", "Carl Reidy", "Kwame Osei", "Toby Bellwood", "Marco Ortizo"],
    away: ["Jan Brandtner", "Nico Ferrolo", "Ken Itomura", "Dario Costello", "Milan Novakic", "Rafa Vegano", "Lukas Holmby"],
  },
  bench: 2,
  period: QUARTER,
  next: { Q1: "Q2", Q2: "Q3", Q3: "Q4", Q4: "FT" },
};
const TEAMS = HOCKEY.teams;
const SQUADS = HOCKEY.squads;

const COLUMN = (side: Side): string[] => [`goal-${side}`, `card-${side}`, `corner-${side}`];
const PLAY = [...BAR, "clock", ...COLUMN("home"), ...COLUMN("away"), "undo", "period-end", "more"];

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
      const match = await seedMatch(request, HOCKEY, labelled("hockey"));
      const { home, away } = match.entrant;
      const page = await courtside(browser, request, match.fixtureId, size);
      const { now, lands } = recorder(request, match);
      const { look, sheet, seen } = inspector(page);
      const gone = () => sheetGone(page);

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
      await expect(minutesStepper(page), "only a yellow has a time to choose").toHaveCount(0);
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
      await expect(minutesStepper(page)).toContainText("5 min");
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
      await shootoutByHand({ page, request, match, where, look, sheet }, { over: () => expect(result(page)).toHaveText(`${TEAMS.home} won 3–0 in the shoot-out`) });

      // All that counts, in order.
      expect(types(await now())).toEqual([
        "core.start", "clock", "goal", "goal", "suspension.start", "clock",
        "period.advance", "suspension.start", "clock", "set_piece", "core.lineup.substitution", "suspension.end",
        "period.advance", "clock", "period.advance", "clock", "period.advance",
        ...Array.from({ length: 7 }, () => "shootout.attempt"),
      ]);
      console.log(`[phone-pad ${projectTag()} ${where}] a whole match: ${seen.stages} stages and ${seen.sheets} sheets with ${seen.answers} buttons looked at, ${seen.reached} controls in reach, 0 too small or covered`);
      expect([seen.stages, seen.sheets]).toEqual([9, 21]);
    });
  }

  test("every stage of a match with three cards on each side: each key in reach, none of them moves, nothing scrolls, and the longest word fits its place", async ({ browser, request }) => {
    // The two short screens in the projects that have the time.
    const short = { [COMMONEST]: MEDIUM_SHORT, [WIDEST]: SHORT }[viewport().width];
    const sizes = [viewport(), ...(short === undefined ? [] : [short])];
    test.setTimeout(budget(14 * sizes.length + 20));
    const match = await seedMatch(request, HOCKEY, labelled("hockey stages"));
    const send = (type: string, payload: object) => post(request, match.fixtureId, type, payload);
    await send("core.start", {});
    /** Three yellows for each team with ten seconds of the quarter to go: five minutes, so 4:50 of each is left for the next one. */
    const cards = async (period: string) => {
      for (const side of SIDES) for (const index of [1, 2, 3]) await send("hockey.suspension.start", { by: match.entrant[side], class: "yellow", person: match.people[side][index], at: at(period, QUARTER - 10) });
    };
    await cards("Q1");

    await clockTo(request, match, "Q1", 17 * 60 + 5);
    const { each, full, shootout, verdict } = await stageSweep(browser, request, match, sizes);
    const inPlay = (shows: string, words: string) => full(shows, words, ["#2 4:50", "#3 4:50 +1"], "8 v 8");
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
    // The team that went second goes first after five each.
    await shootout({ extra: "Sudden death", over: (page) => expect(result(page)).toHaveText(`${TEAMS.away} won 6–5 in the shoot-out`) });
    verdict({ stages: 8, full: 3 });
  });

  test(`the word of each break in four languages at ${named(NARROW)}: one line, not cut, and no key moves`, async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(4 * 4 * 2));
    const match = await seedMatch(request, HOCKEY, labelled("hockey words"));
    await breaksInFourLanguages(browser, request, match, {
      play: PLAY,
      playing: "5:00",
      breaks: [
        { after: "Q1", shows: { en: { digits: "Quarter-time" }, es: { digits: "Fin del 1.er cuarto" }, fr: { digits: "Fin du 1er quart" }, nl: { digits: "Einde eerste kwart" } } },
        { after: "Q2", shows: { en: { digits: "Half-time" }, es: { digits: "Descanso" }, fr: { digits: "Mi-temps" }, nl: { digits: "Rust" } } },
        { after: "Q3", shows: { en: { digits: "Three-quarter-time" }, es: { digits: "Fin del 3.er cuarto" }, fr: { digits: "Fin du 3e quart" }, nl: { digits: "Einde derde kwart" } } },
      ],
    });
  });

  test("a scorer who never starts the clock: only a first card has a time, and the word of the break goes with the next goal", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(16));
    const match = await seedMatch(request, HOCKEY, labelled("hockey no clock"));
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
    const { now } = recorder(request, match);
    await expect.poll(async () => (await now()).map(({ type, payload }) => ({ type, payload })), { timeout: LANDS }).toEqual([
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
    const match = await seedMatch(request, HOCKEY, labelled("hockey two"));
    const { home, away } = match.entrant;
    await post(request, match.fixtureId, "core.start", {});
    await clockTo(request, match, "Q1", 14 * 60, true);
    const [first, second] = [await openPad(browser, request, match), await openPad(browser, request, match)];
    const { now } = recorder(request, match);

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
    const match = await seedMatch(request, HOCKEY, labelled("hockey runs out"));
    await cardsRunOut(browser, request, match, { two: "green", five: "yellow", mark: (shirt, time) => new RegExp(`^#${shirt} ${time}$`), left: "11 v 9" });
  });

  test("Undo after each kind of entry: it is gone from the board and from the ledger", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(50));
    const match = await seedMatch(request, HOCKEY, labelled("hockey undo"));
    const page = await courtside(browser, request, match.fixtureId);
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    const { back, counts, done } = takesBack(page, request, match);
    await back("the clock", "clock", () => key(page, "clock").tap());
    await expect(key(page, "clock")).toContainText("Start");
    await key(page, "clock").tap();
    await expect(key(page, "clock")).toContainText("Pause");
    await expect.poll(counts, { timeout: LANDS_MS }).toEqual(["core.start", "clock"]);
    await back("a goal", "goal", async () => {
      await key(page, "goal-home").tap();
      await phoneOption(page, "stroke").tap();
      await skip(page);
    });
    await expect(score(page, "home")).toHaveText("0");
    await back("a card", "suspension.start", async () => {
      await key(page, "card-away").tap();
      await phoneOption(page, "yellow").tap();
      await phonePerson(page, match.people.away[1]!).tap();
      await skip(page);
    });
    expect(await running(page, "away")).toEqual([]);
    await back("a corner", "set_piece", () => key(page, "corner-home").tap());
    await back("a stroke", "set_piece", async () => {
      await openPhoneMore(page);
      await row(page, "stroke-away").tap();
      await phoneOption(page, "saved").tap();
      await skip(page);
    });
    await back("a shot", "shot", async () => {
      await openPhoneMore(page);
      await row(page, "shot-home").tap();
      await phoneOption(page, "missed").tap();
      if ((await asked(page).count()) > 0) await skip(page);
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

    await whistleToShootout(request, match);
    await page.reload({ waitUntil: "load" });
    await onThePad(page);
    await key(page, "first-away").tap();
    await back("an attempt", "shootout.attempt", async () => {
      await expect(key(page, "missed")).toBeEnabled();
      await key(page, "missed").tap();
    });
    expect(await marksOf(page, "away"), "nobody has gone").toEqual(["next", "open", "open", "open", "open"]);
    expect(done.taken).toBe(9);
  });

  test("on the organiser's page: Back twice to a page that has the score, and a goal taken back in the history", async ({ page, request }) => {
    only(WIDEST);
    test.setTimeout(budget(18));
    const match = await seedMatch(request, HOCKEY, labelled("hockey organiser"));
    await organiserWalk(page, request, match, {
      goal: async () => {
        await key(page, "goal-home").click();
        await phoneOption(page, "fg").click();
        await answer(page, player(1)).click();
      },
      payload: { by: match.entrant.home, kind: "fg", person: match.people.home[1] },
      play: PLAY,
      tag: "Q1",
    });
  });

  test("on a scoring link: Back is the start screen and no further, the clock runs on, the match in words, and a card taken back on another phone", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(18));
    const match = await seedMatch(request, HOCKEY, labelled("hockey link"));
    await scoringLinkWalk(browser, request, match, {
      card: async (page) => {
        await key(page, "card-away").tap();
        await phoneOption(page, "yellow").tap();
        await phonePerson(page, match.people.away[1]!).tap();
        await answer(page, "time_wasting").tap();
      },
      payload: { by: match.entrant.away, class: "yellow", person: match.people.away[1], reason: "time_wasting" },
      counts: "up",
      rules: "4 quarters of 15 min",
      called: "Yellow card",
      mark: /^#2 4:\d\d$/,
    });
  });

  test("a double tap is one entry: Goal asks once with nothing picked, a kind of goal names nobody, and one attempt", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(14) + 2 * HOLD_MS);
    const match = await seedMatch(request, HOCKEY, labelled("hockey taps"));
    const page = await courtside(browser, request, match.fixtureId);
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    const spot = await spotUnderBoth(page, "goal-home", "[data-choice-option-id]", () => key(page, "goal-home").tap(), () => dismissPhoneSheet(page));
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

    const attempts = await seedMatch(request, HOCKEY, labelled("hockey attempts"));
    await doubleTapOnAttempt(browser, request, attempts);
  });

  test("no line-up: a goal, a card, a stroke and an attempt name nobody and ask for nobody, and there is no substitution anywhere", async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(20));
    const match = await seedMatch(request, HOCKEY, labelled("hockey no lineup"), { lineups: false });
    const { home, away } = match.entrant;
    const page = await courtside(browser, request, match.fixtureId);
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    await expectInReach(page, "no line-up", PLAY);
    await expectFits(page, "no line-up");
    for (const side of SIDES) await expect(column(page, side).locator('[data-role="phone-note"]').filter({ visible: true })).toHaveText("No lineup submitted.");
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
    await expect(phonePad(page).locator('[data-role="phone-add-detail"]'), "nothing to add").toHaveCount(0);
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
    await whistleToShootout(request, match);
    await attemptOfNobody(page, request, match);
  });

  test("no signal, then signal: the bar goes from the tick to the dot and back, and says how many wait", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(8) + 2 * LANDS);
    const match = await seedMatch(request, HOCKEY, labelled("hockey signal"));
    await signalWalk(browser, request, match, { play: PLAY, second: (page) => key(page, "corner-home").tap(), adds: "set_piece" });
  });

  test(`every control the pad has at 1280 is a key, a More row or behind a button of the bar at ${named(NARROW)}`, async ({ browser, page, request }) => {
    only(WIDEST);
    test.setTimeout(budget(30));
    const { compare, verdict } = await controlCheck(browser, page, request, HOCKEY, {
      // It ends a card; the phone has a row for each card that can be ended.
      release: ["end-home-yellow-2"],
      "set-piece": [...both("corner"), ...both("stroke")],
    });

    // The questions about the goalkeeper are no control of their own: the wide pad asks them after an entry, and the phone does not.
    const INJURED = Object.fromEntries(both("retire").map((id) => [id, "a player who does not come back is a substitution or a card on the phone"]));
    const full = await seedMatch(request, HOCKEY, labelled("hockey controls"));
    await post(request, full.fixtureId, "core.start", {});
    await clockTo(request, full, "Q1", 60, true);
    await post(request, full.fixtureId, "hockey.suspension.start", { by: full.entrant.home, class: "yellow", person: full.people.home[2], at: at("Q1", 61) });
    // Two goals, two cards, two substitutions, two injuries, the end of the period, the end of a card and the set pieces; Shot in More; the
    // clock's button, the time, Take back, the recording level and the history.
    await compare("a match with everything", full, 11 + 1 + 5, INJURED);
    await whistleToShootout(request, full);
    // An attempt and a card for each team. The clock is gone.
    await compare("its shoot-out", full, 4 + 0 + 3, {});

    const bare = await seedMatch(request, HOCKEY, labelled("hockey controls bare"), { lineups: false });
    await post(request, bare.fixtureId, "core.start", {});
    await clockTo(request, bare, "Q1", 60, true);
    // Nobody to call injured, and no card to end.
    await compare("no line-up", bare, 8 + 1 + 5, Object.fromEntries(both("sub").map((id) => [id, "the team gave no line-up"])));

    verdict(3);
  });
});

test("from 768 up field hockey has no phone pad: the start and the pad are the page's own, and a card in a break starts with the next quarter there too", async ({ browser, page, request }) => {
  test.skip(PHONE(), "a phone has the phone pad");
  test.setTimeout(budget(10));
  const match = await seedMatch(request, HOCKEY, labelled("hockey tablet"));
  // Two goals, two cards, two substitutions, two injuries, the end of the period, the set pieces and More.
  await noPhonePadFrom768(browser, page, request, match, { tiles: 11, steps: ["Yellow card", "Dissent", "Confirm"], payload: { class: "yellow", reason: "dissent" } });
});
