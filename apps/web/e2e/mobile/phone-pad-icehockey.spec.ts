import { test, expect, type Locator, type Page } from "@playwright/test";
import {
  dismissPhoneSheet,
  openPhoneActivity,
  openPhoneMore,
  openPhonePad,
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
  tapsWaitForTheGlass,
  viewport,
  withoutTime,
  type Side,
} from "./_phone-pad-kit";
import {
  again,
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
  sheetFits,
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
import { fixturePath } from "../helpers";
import { projectTag } from "./_shared";

// The phone layout of the scoring pad with ice hockey: a clock that counts down over a column for each team, a goal that is saved at its tap and asked about
// after, penalties with their minutes, an overtime, and the board of the shoot-out. What the board and the ledger must say is worked out here from the IIHF
// Official Rule Book: three periods of 20 minutes, a minor of 2 minutes that a goal of the team with more players ends, a major of 5 and a misconduct of 10
// that no goal ends, five minutes of overtime with three skaters, and a winner of the shoot-out who has one goal more. The ledger keeps the seconds PLAYED,
// and the board shows the seconds LEFT.
// What field hockey has too is one function for both (`_phone-pad-period-kit.ts`), and so is what each width runs.

/** A period, in seconds, and the overtime of a league. */
const PERIOD = 20 * 60;
const OVERTIME = 5 * 60;
const ICE: PeriodSport = {
  key: "icehockey",
  variantKey: "iihf",
  keeper: "G",
  // The away team's name has 43 characters, everywhere in this file.
  teams: { home: "Riverside IHC", away: "Northgate and District Veterans Hockey Club" },
  squads: {
    home: ["Peter Hale", "Liam Doyle", "Joost Banks", "Carl Reidy", "Kwame Osei", "Toby Bellwood", "Marco Ortizo", "Nils Fagerlo"],
    away: ["Jan Brandtner", "Nico Ferrolo", "Ken Itomura", "Dario Costello", "Milan Novakic", "Rafa Vegano", "Lukas Holmby", "Otto Raitala"],
  },
  bench: 2,
  period: PERIOD,
  overtime: OVERTIME,
  next: { P1: "P2", P2: "P3", P3: "FT", OT: "FT" },
};
const TEAMS = ICE.teams;
const SQUADS = ICE.squads;

const COLUMN = (side: Side): string[] => [`goal-${side}`, `card-${side}`];
const PLAY = [...BAR, "clock", ...COLUMN("home"), ...COLUMN("away"), "undo", "period-end", "more"];

const goalSwitch = (page: Page, id: string): Locator => asked(page).locator(`[data-switch="${id}"]`);
/** The row that records the goal of a scored penalty shot. */
const addGoal = (page: Page): Locator => asked(page).locator('[data-role="phone-follow-up-adds"]');
/** The first half of that line. The other half counts the attempts. */
const kicksTitle = (page: Page): Locator => phonePad(page).locator('[data-role="phone-kicks-title"] > :first-child');
const resultNote = (page: Page): Locator => phonePad(page).locator('[data-role="phone-result-note"]');
/** The time of the *Correct the clock* sheet, and its key that takes a minute off it. */
const corrected = (page: Page): Locator => phoneSheet(page).locator('[data-role="phone-clock-corrected"]');
const minuteLess = (page: Page): Locator => phoneSheet(page).locator('[data-step="-60"]');
const clockDone = (page: Page): Locator => phoneSheet(page).locator('[data-role="phone-clock-done"]');
const seconds = (face: string): number => {
  const [minutes, rest] = face.trim().split(":").map(Number);
  return minutes! * 60 + rest!;
};

test.afterEach(closeOpened);

test.describe("on a phone", () => {
  test.beforeEach(() => {
    test.skip(!PHONE(), "from 768 up the pad has no phone layout");
  });

  for (const [size, project] of [[COMMON, COMMONEST], [NARROW, WIDEST]] as const) {
    const where = named(size);
    test(`a whole match on a scoring link at ${where}: a power play, a goal at 4 v 4, a penalty in the intermission, a line change, a penalty shot, an own goal, overtime without a goal, the shoot-out, and the last attempt taken back`, async ({ browser, request }) => {
      only(project);
      test.setTimeout(budget(100));
      const match = await seedMatch(request, ICE, labelled("ice hockey"));
      const { home, away } = match.entrant;
      const { people } = match;
      const page = await courtside(browser, request, match.fixtureId, size);
      const { now, lands } = recorder(request, match);
      const { look, sheet, seen } = inspector(page);
      const gone = () => sheetGone(page);

      await expect(phoneStart(page)).toBeVisible({ timeout: 30_000 });
      await expectNoScroll(page, "the start screen");
      await expect(phoneBack(page), "a scoring link has nothing behind it").toHaveCount(0);
      await phoneStart(page).tap();
      await expect(phoneStartAnswers(page), "ice hockey asks nothing before it starts").toHaveCount(0);
      await expect(board(page)).toBeVisible({ timeout: 30_000 });
      expect(types(await now())).toEqual(["core.start"]);
      await expect(clockWords(page)).toHaveText("1st period");
      await expect(digits(page), "all of it is left").toHaveText("20:00");
      await expect(undo(page), "a start is not this scorer's to take back").toBeDisabled();
      const play = keysThatStay(page, boxes);
      await look("before the clock runs", PLAY);
      await play.look("before the clock runs");

      await key(page, "clock").tap();
      await expect(key(page, "clock")).toContainText("Pause");
      await lands("icehockey.clock", { running: true }, "P1");
      await look("the clock runs", PLAY);
      await play.look("the clock runs");

      // A penalty counts from its class on: the team is one short before anybody is named.
      await key(page, "card-away").tap();
      await expect(phoneSheet(page)).toContainText("Which penalty?");
      await sheet("which penalty");
      await expect(strength(page)).toHaveCount(0);
      await phoneOption(page, "minor").tap();
      await expect(asked(page)).toContainText("Who was penalised?");
      await expect(strength(page)).toHaveText("5 v 4");
      await sheet("who was penalised");
      await play.look("under the question");
      expect(await answers(page), "the ice first, then the bench").toEqual(SQUADS.away.map((_, index) => player(index)));
      await answer(page, player(2)).tap();
      await expect(asked(page)).toContainText("What for?");
      await expect(minutesStepper(page)).toContainText("2 min");
      await sheet("what for, with the minutes");
      await answer(page, "tripping").tap();
      await gone();
      await lands("icehockey.suspension.start", { by: away, class: "minor", person: people.away[2], reason: "tripping" }, "P1");
      await expect.poll(() => running(page, "away")).toEqual([expect.stringMatching(/^2 min #3 1:\d\d$/)]);
      await play.look("a power play");

      // The goal of the team with more players: saved at its tap, a power play by itself, two assists, and the penalty is over.
      await key(page, "goal-home").tap();
      await expect(asked(page)).toContainText("Who scored?");
      await expect(score(page, "home"), "it is saved before anybody is named").toHaveText("1");
      await expect(goalSwitch(page, "pp")).toHaveAttribute("aria-checked", "true");
      for (const other of ["sh", "ps", "emptyNet"]) await expect(goalSwitch(page, other), other).toHaveAttribute("aria-checked", "false");
      await sheet("who scored");
      expect(await answers(page)).toEqual([...SQUADS.home.map((_, index) => player(index)), "own-goal"]);
      await answer(page, player(1)).tap();
      await expect(asked(page)).toContainText("First assist?");
      await sheet("first assist");
      expect(await answers(page), "not the scorer").toEqual([0, 2, 3, 4, 5, 6, 7].map(player));
      await answer(page, player(3)).tap();
      await expect(asked(page)).toContainText("Second assist?");
      await expect(asked(page)).toContainText(`${SQUADS.home[1]} scored, first assist ${SQUADS.home[3]}.`);
      await sheet("second assist");
      expect(await answers(page), "neither of the two").toEqual([0, 2, 4, 5, 6, 7].map(player));
      await answer(page, player(4)).tap();
      await gone();
      await lands("icehockey.goal", { by: home, kind: "pp", person: people.home[1], assists: [people.home[3], people.home[4]] }, "P1");
      await expect.poll(() => running(page, "away"), { message: "a goal of the team with more players ends it" }).toEqual([]);
      await expect(strength(page)).toHaveCount(0);
      await play.look("the power play is over");

      // One penalty each, and a goal at 4 v 4: no power play, and both stay.
      for (const [side, index] of [["home", 3], ["away", 4]] as const) {
        await key(page, `card-${side}`).tap();
        await phoneOption(page, "minor").tap();
        await answer(page, player(index)).tap();
        await expect(asked(page)).toContainText("What for?");
        await skip(page);
        await gone();
        await lands("icehockey.suspension.start", { by: match.entrant[side], class: "minor", person: people[side][index] }, "P1");
      }
      await expect(strength(page)).toHaveText("4 v 4");
      await key(page, "goal-away").tap();
      await expect(asked(page)).toContainText("Who scored?");
      for (const kind of ["pp", "sh"]) await expect(goalSwitch(page, kind), `${kind}, with even teams`).toHaveAttribute("aria-checked", "false");
      await skip(page);
      await gone();
      await lands("icehockey.goal", { by: away }, "P1");
      for (const side of SIDES) await expect(score(page, side)).toHaveText("1");
      expect([await running(page, "home"), await running(page, "away")], "neither is over").toEqual([[expect.stringMatching(/^2 min #4 1:\d\d$/)], [expect.stringMatching(/^2 min #5 1:\d\d$/)]]);
      await play.look("4 v 4, after a goal");

      // Three minutes less on the clock are three minutes more played, and both penalties are over.
      await openPhoneMore(page);
      await row(page, "clock").tap();
      await sheet("correct the clock");
      const before = seconds(await corrected(page).innerText());
      for (let step = 0; step < 3; step++) await minuteLess(page).tap();
      const left = seconds(await corrected(page).innerText());
      expect(before - left, "the sheet counts what is left").toBeGreaterThanOrEqual(3 * 60);
      await clockDone(page).tap();
      await gone();
      await lands("icehockey.clock", { running: true }, "P1");
      const { elapsed } = ofType(await now(), "icehockey.clock").at(-1)!.at as { elapsed: number };
      expect(elapsed - (PERIOD - left), "the ledger has the seconds played").toBeGreaterThanOrEqual(0);
      expect(elapsed - (PERIOD - left), "and no more than the clock ran on meanwhile").toBeLessThan(30);
      for (const side of SIDES) await expect.poll(() => running(page, side)).toEqual([]);
      await expect(strength(page), "both teams are complete").toHaveCount(0);
      await play.look("the penalties are over");

      // The end of a period, and a penalty in the intermission: its time starts with the next period.
      await expect(key(page, "period-end")).toContainText("End P1");
      await key(page, "period-end").tap();
      await expect(phoneSheet(page)).toContainText("End the 1st period?");
      await expect(sentence(page)).toHaveText([/^1st period · \d+:\d\d$/, "1–1", /^\d+:\d\d is left on the clock\.$/, "The intermission comes next."]);
      await sheet("the end of a period");
      await phoneOption(page, "end").tap();
      await gone();
      await lands("icehockey.period.advance", { to: "P2" }, "P1");
      await wordFits(page, "20:00");
      await expect(clockWords(page)).toHaveText("Intermission");
      await expect(key(page, "clock")).toContainText("Start 2nd period");
      await look("the intermission", PLAY);
      await play.look("the intermission");
      await key(page, "card-away").tap();
      await expect(phoneSheet(page)).toContainText("Its time starts with the 2nd period.");
      await sheet("which penalty, in the intermission");
      await phoneOption(page, "minor").tap();
      await answer(page, player(7)).tap();
      await answer(page, "hooking").tap();
      await gone();
      await lands("icehockey.suspension.start", { by: away, class: "minor", person: people.away[7], reason: "hooking" }, at("P2", 0));
      await expect.poll(() => running(page, "away")).toEqual(["2 min #8 2:00"]);
      await play.look("a penalty in the intermission");
      await key(page, "clock").tap();
      await expect(key(page, "clock")).toContainText("Pause");
      await expect(clockWords(page)).toHaveText("2nd period");
      await lands("icehockey.clock", { running: true }, "P2");

      await openPhoneMore(page);
      await row(page, "swap-home").tap();
      await expect(phoneSheet(page)).toContainText("Coming off");
      await sheet("who comes off");
      await phonePerson(page, people.home[2]!).tap();
      await expect(phoneSheet(page)).toContainText("Going on");
      await sheet("who goes on");
      await phonePerson(page, people.home[6]!).tap();
      await gone();
      await expect.poll(async () => (await now()).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "core.lineup.substitution", payload: { side: home, off: people.home[2], on: { personId: people.home[6] } } });

      await openPhoneMore(page);
      await expect(row(page, "end-away-minor-7")).toContainText(`End early: #8 ${SQUADS.away[7]}`);
      await expect(row(page, "end-away-minor-7")).toContainText(`Minor, ${TEAMS.away}`);
      await row(page, "end-away-minor-7").scrollIntoViewIfNeeded();
      await sheet("More with a penalty to end");
      await row(page, "end-away-minor-7").tap();
      await gone();
      await lands("icehockey.suspension.end", { by: away, class: "minor", person: people.away[7] }, "P2");
      expect(await running(page, "away")).toEqual([]);

      // A penalty shot that went in is one entry, and its goal another, of the same second.
      await openPhoneMore(page);
      await row(page, "penalty-shot-away").tap();
      await expect(phoneSheet(page)).toContainText("How did it end?");
      await sheet("how a penalty shot ended");
      await phoneOption(page, "scored").tap();
      await expect(asked(page)).toContainText("Who took it?");
      await sheet("who took it");
      await answer(page, player(4)).tap();
      await expect(asked(page)).toContainText("Add the goal too?");
      await expect(asked(page)).toContainText("A penalty shot adds no goal by itself.");
      await expect(score(page, "away")).toHaveText("1");
      await sheet("add the goal too");
      await addGoal(page).tap();
      await gone();
      await expect(score(page, "away")).toHaveText("2");
      await expect.poll(async () => types(await now()).slice(-2), { timeout: LANDS }).toEqual(["set_piece", "goal"]);
      const [shot, goal] = (await now()).slice(-2).map(({ payload }) => payload);
      expect(shot).toEqual({ by: away, kind: "ps", outcome: "scored", person: people.away[4], at: { period: "P2", elapsed: expect.any(Number) } });
      expect(goal, "by the same player, at the time of the shot").toEqual({ by: away, kind: "ps", person: people.away[4], at: shot!.at });

      // An own goal is the defender's, and counts for the team whose key was tapped.
      await key(page, "goal-home").tap();
      await expect(answer(page, "own-goal")).toContainText(`Own goal, by ${TEAMS.away}`);
      await answer(page, "own-goal").tap();
      await expect(asked(page)).toContainText("Who put it in?");
      await expect(asked(page)).toContainText(`The goal counts for ${TEAMS.home}.`);
      await sheet("who put it in");
      await answer(page, player(2)).tap();
      await gone();
      for (const side of SIDES) await expect(score(page, side)).toHaveText("2");
      await lands("icehockey.goal", { by: away, kind: "og", person: people.away[2] }, "P2");

      await expect(key(page, "period-end")).toContainText("End P2");
      await key(page, "period-end").tap();
      await phoneOption(page, "end").tap();
      await gone();
      await lands("icehockey.period.advance", { to: "P3" }, "P2");
      await expect(clockWords(page)).toHaveText("Intermission");
      await expect(key(page, "clock")).toContainText("Start 3rd period");
      await play.look("the second intermission");
      await key(page, "clock").tap();
      await expect(key(page, "clock")).toContainText("Pause");
      await lands("icehockey.clock", { running: true }, "P3");

      // The third period ends level, so overtime is next, on a clock of its own.
      await expect(key(page, "period-end")).toContainText("Full time");
      await key(page, "period-end").tap();
      await expect(phoneSheet(page)).toContainText("End the 3rd period?");
      await expect(sentence(page).last()).toHaveText("The score is level, 2–2. Overtime comes next.");
      await sheet("the end of the third period");
      await phoneOption(page, "end").tap();
      await gone();
      await lands("icehockey.period.advance", { to: "FT" }, "P3");
      await wordFits(page, "5:00");
      await expect(clockWords(page)).toHaveText("Overtime");
      await expect(key(page, "clock")).toContainText("Start overtime");
      await look("before overtime", PLAY);
      await play.look("before overtime");
      await key(page, "clock").tap();
      await expect(key(page, "clock")).toContainText("Pause");
      await lands("icehockey.clock", { running: true }, "OT");
      await openPhoneMore(page);
      await row(page, "clock").tap();
      for (let step = 0; step < 5; step++) await minuteLess(page).tap();
      await expect(corrected(page)).toHaveText("0:00");
      await expect(minuteLess(page), "there is nothing left").toBeDisabled();
      await clockDone(page).tap();
      await gone();
      // The entry of its start looks the same but for the time, so the ledger is asked until the second one is there.
      const played = async () => (ofType(await now(), "icehockey.clock").at(-1)!.at as { elapsed: number }).elapsed;
      await expect.poll(played, { message: "all of it is played", timeout: LANDS }).toBeGreaterThanOrEqual(OVERTIME);
      await lands("icehockey.clock", { running: true }, "OT");
      await wordFits(page, "0:00");
      await play.look("overtime is over");
      await expect(key(page, "period-end")).toContainText("End overtime");
      await key(page, "period-end").tap();
      await expect(phoneSheet(page)).toContainText("End overtime?");
      await expect(sentence(page)).toHaveText(["Overtime · 0:00", "2–2", "No goal in overtime. The shoot-out comes next."]);
      await sheet("the end of overtime");
      play.verdict(`${where} play`);
      await phoneOption(page, "end").tap();
      await gone();
      await lands("icehockey.period.advance", { to: "FT" }, "OT");
      await expect(kicksTitle(page)).toHaveText("Shoot-out, match score 2–2");

      // Whoever wins the shoot-out has one goal more, whatever the attempts were.
      await shootoutByHand({ page, request, match, where, look, sheet }, {
        over: async () => {
          await expect(result(page)).toContainText(`${TEAMS.home} won 3–2 after the shoot-out`);
          await expect(resultNote(page)).toHaveText("Shoot-out 3–0");
          await expect(kicksTitle(page)).toHaveText("Shoot-out, match score 3–2");
        },
        reopened: () => expect(kicksTitle(page), "that goal is gone with the attempt").toHaveText("Shoot-out, match score 2–2"),
      });

      // All that counts, in order. Nobody ended the penalty of the power play: the goal did.
      expect(types(await now())).toEqual([
        "core.start", "clock", "suspension.start", "goal", "suspension.start", "suspension.start", "goal", "clock",
        "period.advance", "suspension.start", "clock", "core.lineup.substitution", "suspension.end", "set_piece", "goal", "goal",
        "period.advance", "clock", "period.advance", "clock", "clock", "period.advance",
        ...Array.from({ length: 7 }, () => "shootout.attempt"),
      ]);
      console.log(`[phone-pad ${projectTag()} ${where}] a whole match: ${seen.stages} stages and ${seen.sheets} sheets with ${seen.answers} buttons looked at, ${seen.reached} controls in reach, 0 too small or covered`);
      expect([seen.stages, seen.sheets]).toEqual([10, 24]);
    });
  }

  test("the seven penalties, a double minor that takes two goals to end, a bench minor, the goalkeeper's penalty, and a player who is injured", async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(36));
    const match = await seedMatch(request, ICE, labelled("ice hockey penalties"));
    const { home, away } = match.entrant;
    const { people } = match;
    await post(request, match.fixtureId, "core.start", {});
    // It runs: a goal in the very second of a penalty does not end it.
    await clockTo(request, match, "P1", 60, true);
    const page = await openPad(browser, request, match);
    const { lands, now } = recorder(request, match);
    const goalForHome = async (total: string) => {
      await key(page, "goal-home").tap();
      await expect(asked(page)).toContainText("Who scored?");
      await expect(goalSwitch(page, "pp")).toHaveAttribute("aria-checked", "true");
      await skip(page);
      await sheetGone(page);
      await lands("icehockey.goal", { by: home, kind: "pp" }, "P1");
      await expect(score(page, "home")).toHaveText(total);
    };

    await key(page, "card-away").tap();
    const classes = await phoneSheet(page).locator("[data-choice-option-id]").evaluateAll((all) => all.map((el) => [el.getAttribute("data-choice-option-id"), (el as HTMLElement).innerText.replaceAll(/\s+/g, " ").trim()]));
    expect(classes).toEqual([
      ["minor", "Minor · 2 min"],
      ["bench_minor", "Bench minor · 2 min"],
      ["double_minor", "Double minor · 4 min"],
      ["major", "Major · 5 min"],
      ["misconduct", "Misconduct · 10 min"],
      ["game_misconduct", "Game misconduct · Rest of match"],
      ["match", "Match penalty · 5 min"],
    ]);
    await phoneOption(page, "double_minor").tap();
    await answer(page, player(2)).tap();
    await skip(page);
    await sheetGone(page);
    await lands("icehockey.suspension.start", { by: away, class: "double_minor", person: people.away[2] }, "P1");
    await expect.poll(() => running(page, "away")).toEqual([expect.stringMatching(/^4 min #3 3:\d\d$/)]);
    // The first goal ends the first two minutes of it, and the other two begin.
    await goalForHome("1");
    await expect.poll(() => running(page, "away")).toEqual([expect.stringMatching(/^4 min #3 (2:00|1:\d\d)$/)]);
    await expect(strength(page), "still one short").toHaveText("5 v 4");
    await openPhoneMore(page);
    await expect(row(page, "end-away-double_minor-2")).toContainText("Double minor");
    await dismissPhoneSheet(page);
    await expect.poll(() => running(page, "away"), { message: "the clock has gone on since that goal" }).toEqual([expect.stringMatching(/^4 min #3 1:\d\d$/)]);
    await goalForHome("2");
    await expect.poll(() => running(page, "away")).toEqual([]);
    await expect(strength(page)).toHaveCount(0);

    // Nobody got a bench minor, so the question is who serves it, and that is never the goalkeeper.
    await key(page, "card-home").tap();
    await phoneOption(page, "bench_minor").tap();
    await expect(asked(page)).toContainText("Who serves it?");
    expect(await answers(page)).toEqual([1, 2, 3, 4, 5, 6, 7].map(player));
    await answer(page, player(6)).tap();
    await expect(asked(page)).toContainText("What for?");
    await answer(page, "too_many_men").tap();
    await sheetGone(page);
    await lands("icehockey.suspension.start", { by: home, class: "bench_minor", servedBy: people.home[6], reason: "too_many_men" }, "P1");
    await expect(strength(page)).toHaveText("4 v 5");
    // The goalkeeper's own is served by somebody else.
    await key(page, "card-away").tap();
    await phoneOption(page, "minor").tap();
    await answer(page, player(0)).tap();
    await expect(asked(page)).toContainText("Who serves it?");
    expect(await answers(page), "not himself").toEqual([1, 2, 3, 4, 5, 6, 7].map(player));
    await answer(page, player(4)).tap();
    await expect(asked(page)).toContainText("What for?");
    await skip(page);
    await sheetGone(page);
    await lands("icehockey.suspension.start", { by: away, class: "minor", person: people.away[0], servedBy: people.away[4] }, "P1");
    await expect(strength(page)).toHaveText("4 v 4");

    // An injured player goes off and nobody comes on, and he is nobody's to swap any more.
    await openPhoneMore(page);
    await row(page, "injured-away").tap();
    await expect(phoneSheet(page)).toContainText("Who is injured and can't be replaced?");
    await sheetFits(page, "who is injured");
    await phonePerson(page, people.away[5]!).tap();
    await sheetGone(page);
    await expect.poll(async () => (await now()).at(-1), { timeout: LANDS }).toMatchObject({ type: "core.lineup.retirement", payload: { side: away, personId: people.away[5], reason: "injured" } });
    await openPhoneMore(page);
    await row(page, "swap-away").tap();
    await expect(phoneSheet(page)).toContainText("Coming off");
    await expect(phoneSheet(page).locator("[data-candidate-id]")).toHaveCount(5);
    await expect(phonePerson(page, people.away[5]!)).toHaveCount(0);
    await expect(refused(page)).toHaveCount(0);

    // The wrong name: Undo takes it back, and he can be picked again.
    await dismissPhoneSheet(page);
    await sheetGone(page);
    await undo(page).tap();
    await expect.poll(async () => (await now()).at(-1)!.type, { timeout: LANDS }).toBe("icehockey.suspension.start");
    await openPhoneMore(page);
    await row(page, "injured-away").tap();
    await expect(phonePerson(page, people.away[5]!)).toBeVisible();
    await expect(refused(page)).toHaveCount(0);
  });

  test("every stage of a match with three penalties on each side: each key in reach, none of them moves, nothing scrolls, and who may not shoot is told", async ({ browser, request }) => {
    // The two short screens in the projects that have the time.
    const short = { [COMMONEST]: MEDIUM_SHORT, [WIDEST]: SHORT }[viewport().width];
    const sizes = [viewport(), ...(short === undefined ? [] : [short])];
    test.setTimeout(budget(16 * sizes.length + 20));
    const match = await seedMatch(request, ICE, labelled("ice hockey stages"));
    const { people } = match;
    const send = (type: string, payload: object) => post(request, match.fixtureId, type, payload);
    await send("core.start", {});
    /** With ten seconds of the period to go, so 3:50 and 4:50 are left for what comes after it. The third is for ten minutes, and nobody is short for it. */
    const penalties = async (period: string) => {
      for (const side of SIDES) for (const [index, cls] of [[1, "double_minor"], [2, "match"], [3, "misconduct"]] as const) await send("icehockey.suspension.start", { by: match.entrant[side], class: cls, person: people[side][index], at: at(period, PERIOD - 10) });
    };
    await penalties("P1");
    await clockTo(request, match, "P1", PERIOD + 120);
    const { each, full, shootout, verdict } = await stageSweep(browser, request, match, sizes);
    const inPlay = (shows: string, words: string) => full(shows, words, ["4 min #2 3:50", "Match #3 4:50 +1"], "3 v 3");
    // The period has gone two minutes over. The clock stands at nothing left, and a penalty does not run in those.
    await each("past the end of a period", PLAY, inPlay("0:00", "1st period"), "play");
    await whistle(request, match, "P1", PERIOD + 120);
    await each("the intermission", PLAY, inPlay("20:00", "Intermission"), "play");
    // Those penalties are over by the third period, and there are six more before overtime.
    await whistle(request, match, "P2", PERIOD);
    await penalties("P3");
    await whistle(request, match, "P3", PERIOD);
    await each("before overtime", PLAY, inPlay("5:00", "Overtime"), "play");
    await whistle(request, match, "OT", OVERTIME);
    let told = 0;
    await shootout({
      extra: "Extra attempts",
      // Ten minutes are not over after ten seconds and an overtime. The double minor is, and a match penalty has sent its player off.
      first: async (page) => {
        await key(page, "taker").tap();
        await expect(phonePerson(page, people.home[3]!)).toContainText("May not shoot");
        await expect(phoneSheet(page).getByText("May not shoot")).toHaveCount(1);
        await expect(phonePerson(page, people.home[1]!)).toBeEnabled();
        await expect(phonePerson(page, people.home[2]!)).toHaveCount(0);
        await dismissPhoneSheet(page);
        told++;
      },
      // The team that went second goes first after five each.
      over: async (page) => {
        await expect(result(page)).toContainText(`${TEAMS.away} won 1–0 after the shoot-out`);
        await expect(resultNote(page)).toHaveText("Shoot-out 6–5");
      },
    });
    verdict({ stages: 8, full: 3 });
    expect(told).toBe(sizes.length);
  });

  test(`the words of each break in four languages at ${named(NARROW)}: none is cut, and no key moves`, async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(4 * 4 * 2));
    const match = await seedMatch(request, ICE, labelled("ice hockey words"));
    await breaksInFourLanguages(browser, request, match, {
      play: PLAY,
      playing: "15:00",
      breaks: [
        {
          after: "P1",
          shows: {
            en: { digits: "20:00", words: "Intermission", start: "Start 2nd period" },
            es: { digits: "20:00", words: "Descanso", start: "Iniciar el 2.º periodo" },
            fr: { digits: "20:00", words: "Entracte", start: "Démarrer la 2e période" },
            nl: { digits: "20:00", words: "Pauze", start: "Start 2e periode" },
          },
        },
        {
          after: "P2",
          shows: {
            en: { digits: "20:00", words: "Intermission", start: "Start 3rd period" },
            es: { digits: "20:00", words: "Descanso", start: "Iniciar el 3.er periodo" },
            fr: { digits: "20:00", words: "Entracte", start: "Démarrer la 3e période" },
            nl: { digits: "20:00", words: "Pauze", start: "Start 3e periode" },
          },
        },
        {
          after: "P3",
          shows: {
            en: { digits: "5:00", words: "Overtime", start: "Start overtime" },
            es: { digits: "5:00", words: "Prórroga", start: "Iniciar la prórroga" },
            fr: { digits: "5:00", words: "Prolongation", start: "Démarrer la prolongation" },
            nl: { digits: "5:00", words: "Verlenging", start: "Start verlenging" },
          },
        },
      ],
    });
  });

  test("a scorer who never starts the clock: a penalty has no time left to show, no goal is a power play by itself, and the intermission goes with the next goal", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(18));
    const match = await seedMatch(request, ICE, labelled("ice hockey no clock"));
    const { home, away } = match.entrant;
    const page = await courtside(browser, request, match.fixtureId);
    const { now } = recorder(request, match);
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    await key(page, "card-home").tap();
    await phoneOption(page, "minor").tap();
    await answer(page, player(1)).tap();
    await answer(page, "tripping").tap();
    await sheetGone(page);
    await expect.poll(() => running(page, "home"), { message: "nobody knows how much of it is left" }).toEqual(["2 min #2"]);
    await expect(strength(page)).toHaveText("4 v 5");
    await key(page, "goal-away").tap();
    await expect(goalSwitch(page, "pp")).toHaveAttribute("aria-checked", "false");
    await answer(page, player(4)).tap();
    await expect(asked(page)).toContainText("First assist?");
    await skip(page);
    await sheetGone(page);
    await key(page, "period-end").tap();
    await phoneOption(page, "end").tap();
    await expect(clockWords(page)).toHaveText("Intermission");
    await key(page, "goal-home").tap();
    await skip(page);
    await sheetGone(page);
    await expect(clockWords(page), "somebody scored, so the intermission is over").toHaveText("2nd period");
    await expect(refused(page)).toHaveCount(0);
    await expect.poll(async () => (await now()).map(({ type, payload }) => ({ type, payload })), { timeout: LANDS }).toEqual([
      { type: "core.start", payload: {} },
      { type: "icehockey.suspension.start", payload: { by: home, class: "minor", person: match.people.home[1], reason: "tripping", at: at("P1", 0) } },
      { type: "icehockey.goal", payload: { by: away, person: match.people.away[4] } },
      { type: "icehockey.period.advance", payload: { to: "P2", at: expect.objectContaining({ period: "P1" }) } },
      { type: "icehockey.goal", payload: { by: home } },
    ]);
  });

  test("Correct the clock: eight minutes less on the phone are eight minutes played in the ledger and on a page at 768, and it cannot go back before the last entry", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(18));
    const match = await seedMatch(request, ICE, labelled("ice hockey corrects"));
    await post(request, match.fixtureId, "core.start", {});
    await clockTo(request, match, "P1", 0);
    const page = await openPad(browser, request, match);
    const wide = await courtside(browser, request, match.fixtureId, { width: 768, height: 1024 });
    const value = wide.locator('[data-role="v3-clock-value"]');
    await expect(value).toHaveText("0:00", { timeout: 30_000 });
    await expect(digits(page)).toHaveText("20:00");

    await openPhoneMore(page);
    await row(page, "clock").tap();
    await expect(phoneSheet(page).locator('[data-step="60"]'), "a period has no more than 20 minutes").toBeDisabled();
    for (let step = 0; step < 8; step++) await minuteLess(page).tap();
    await expect(corrected(page)).toHaveText("12:00");
    await clockDone(page).tap();
    await sheetGone(page);
    await expect(digits(page)).toHaveText("12:00");
    await recorder(request, match).lands("icehockey.clock", { running: false }, at("P1", 8 * 60));
    await expect(value, "that page counts up").toHaveText("8:00", { timeout: LANDS_MS });

    await openPhoneMore(page);
    await row(page, "clock").tap();
    await expect(phoneSheet(page)).toContainText("Can't show more time left than at the last event (12:00).");
    await expect(phoneSheet(page).locator('[data-step="60"]')).toBeDisabled();
    await expect(minuteLess(page)).toBeEnabled();
    await dismissPhoneSheet(page);
    await key(page, "clock").tap();
    await expect(digits(page), "and it runs down").toHaveText(/^11:5\d$/);
  });

  test("two scorers: one ends the period while the other gives a penalty, stops the clock while the other names a scorer, and gives a penalty while the other has More open", async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(30) + LANDS);
    const match = await seedMatch(request, ICE, labelled("ice hockey two"));
    const { home, away } = match.entrant;
    await post(request, match.fixtureId, "core.start", {});
    await clockTo(request, match, "P1", 19 * 60, true);
    const [first, second] = [await openPad(browser, request, match), await openPad(browser, request, match)];
    const { now } = recorder(request, match);

    await key(first, "card-home").tap();
    await expect(phoneSheet(first)).toContainText("Which penalty?");
    await key(second, "period-end").tap();
    await phoneOption(second, "end").tap();
    await expect.poll(async () => types(await now()), { timeout: LANDS_MS }).toEqual(["core.start", "clock", "period.advance"]);
    await expect(clockWords(first), "premise: the first phone knows of it, under its question").toHaveText("Intermission", { timeout: LANDS_MS });
    await expect(phoneSheet(first), "and the question is still there").toContainText("Which penalty?");
    await phoneOption(first, "minor").tap();
    await answer(first, player(2)).tap();
    await answer(first, "hooking").tap();
    await sheetGone(first);
    // The period its key was pressed in is over, so its two minutes start with the next.
    await expect.poll(async () => (await now()).at(-1), { timeout: LANDS }).toMatchObject({ type: "icehockey.suspension.start", payload: { by: home, class: "minor", person: match.people.home[2], reason: "hooking", at: at("P2", 0) } });
    await expect.poll(() => running(first, "home")).toEqual(["2 min #3 2:00"]);

    // A goal whose scorer nobody has named yet has gone out by itself when the other scorer stops the clock: it stands as it is.
    await key(second, "clock").tap();
    await expect(digits(first), "premise: some of the period is played").toHaveText(/^19:\d\d$/, { timeout: LANDS_MS });
    await key(first, "goal-away").tap();
    await expect(asked(first)).toContainText("Who scored?");
    await expect.poll(async () => types(await now()).at(-1), { timeout: LANDS }).toBe("goal");
    await expect(asked(first), "premise: the question is open still").toContainText("Who scored?");
    await key(second, "clock").tap();
    await expect(key(second, "clock")).toContainText("Resume");
    await sheetGone(first, "there is nothing to add to it any more");
    for (const page of [first, second]) {
      await expect(refused(page)).toHaveCount(0);
      await expect(score(page, "away")).toHaveText("1", { timeout: LANDS_MS });
      await expect.poll(() => running(page, "home"), { message: "a power play ended the penalty" }).toEqual([]);
    }
    await expect.poll(async () => types(await now()), { timeout: LANDS_MS }).toEqual(["core.start", "clock", "period.advance", "suspension.start", "clock", "goal", "clock"]);
    expect(ofType(await now(), "icehockey.goal").map(withoutTime)).toEqual([{ by: away, kind: "pp" }]);

    // One has More open while the other gives a penalty.
    await openPhoneMore(first);
    await phoneGuardGone(first);
    expect(await running(first, "away")).toEqual([]);
    const before = await rowPlaces(first);
    await key(second, "card-away").tap();
    await phoneOption(second, "minor").tap();
    await answer(second, player(4)).tap();
    await answer(second, "roughing").tap();
    await sheetGone(second);
    console.log(`[phone-pad icehockey two scorers] ${await expectRowsHeld(first, before, "away", "end-away-minor-4")} rows of More held to their place`);
  });

  test("a penalty runs out: on the board no key moves, and in More its row stays, switched off, also when another scorer adds one", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(12) + 60_000);
    const match = await seedMatch(request, ICE, labelled("ice hockey runs out"));
    await cardsRunOut(browser, request, match, { two: "minor", five: "major", mark: (shirt, time) => new RegExp(`^${shirt === 3 ? 5 : 2} min #${shirt} ${time}$`), left: "5 v 3" });
  });

  test("Undo after each kind of entry: it is gone from the board and from the ledger", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(58));
    const match = await seedMatch(request, ICE, labelled("ice hockey undo"));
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
      await skip(page);
    });
    await expect(score(page, "home")).toHaveText("0");
    await back("a penalty", "suspension.start", async () => {
      await key(page, "card-away").tap();
      await phoneOption(page, "minor").tap();
      await answer(page, player(1)).tap();
      await skip(page);
    });
    expect(await running(page, "away")).toEqual([]);
    await back("a penalty shot", "set_piece", async () => {
      await openPhoneMore(page);
      await row(page, "penalty-shot-away").tap();
      await phoneOption(page, "saved").tap();
      await skip(page);
    });
    // One tap recorded the goal beside the shot, and each goes with an Undo of its own, the goal first.
    await back("a penalty shot and its goal", ["set_piece", "goal"], async () => {
      await openPhoneMore(page);
      await row(page, "penalty-shot-home").tap();
      await phoneOption(page, "scored").tap();
      await skip(page);
      await addGoal(page).tap();
      await expect(asked(page), "nobody was named for the shot").toContainText("Who scored?");
      await skip(page);
    });
    await expect(score(page, "home")).toHaveText("0");
    await back("a shot", "shot", async () => {
      await openPhoneMore(page);
      await row(page, "shot-home").tap();
      await phoneOption(page, "missed").tap();
      await skip(page);
    });
    await back("a line change", "core.lineup.substitution", async () => {
      await openPhoneMore(page);
      await row(page, "swap-away").tap();
      await phonePerson(page, match.people.away[4]!).tap();
      await phonePerson(page, match.people.away[6]!).tap();
    });
    await back("the end of a period", "period.advance", async () => {
      await key(page, "period-end").tap();
      await phoneOption(page, "end").tap();
      await expect(clockWords(page)).toHaveText("Intermission");
    });
    await expect(clockWords(page)).toHaveText("1st period");

    await whistleToShootout(request, match);
    await page.reload({ waitUntil: "load" });
    await onThePad(page);
    await key(page, "first-away").tap();
    await back("an attempt", "shootout.attempt", async () => {
      await expect(key(page, "missed")).toBeEnabled();
      await key(page, "missed").tap();
    });
    expect(await marksOf(page, "away"), "nobody has gone").toEqual(["next", "open", "open", "open", "open"]);
    expect(done.taken).toBe(10);
  });

  test("on the organiser's page: Back twice to a page that has the score, and a goal taken back in the history", async ({ page, request }) => {
    only(WIDEST);
    test.setTimeout(budget(18));
    const match = await seedMatch(request, ICE, labelled("ice hockey organiser"));
    await organiserWalk(page, request, match, {
      goal: async () => {
        await key(page, "goal-home").click();
        await answer(page, player(1)).click();
        await expect(asked(page)).toContainText("First assist?");
        await asked(page).locator('[data-role="phone-follow-up-skip"]').click();
      },
      payload: { by: match.entrant.home, person: match.people.home[1] },
      play: PLAY,
      tag: "P1",
    });
  });

  test(`two scorers record the goal of one penalty shot at ${named(NARROW)}: one goal counts, and the phone that left its own out says so`, async ({ browser, request }) => {
    only(NARROW.width);
    test.setTimeout(budget(10) + LANDS);
    const match = await seedMatch(request, ICE, labelled("ice hockey one goal"));
    const { home, away } = match.entrant;
    await post(request, match.fixtureId, "core.start", {});
    await clockTo(request, match, "P1", 5 * 60, true);
    const [first, second] = [await openPad(browser, request, match), await openPad(browser, request, match)];
    const { now } = recorder(request, match);
    const goals = async () => ofType(await now(), "icehockey.goal").map(withoutTime);

    await openPhoneMore(first);
    await row(first, "penalty-shot-away").tap();
    await phoneOption(first, "scored").tap();
    await answer(first, player(4)).tap();
    await expect(asked(first)).toContainText("Add the goal too?");
    await expect.poll(async () => types(await now()).at(-1), { timeout: LANDS }).toBe("set_piece");
    // The first phone has no signal, so it still asks when the other scorer has recorded the goal.
    await first.context().setOffline(true);
    await key(second, "goal-away").tap();
    await skip(second);
    await expect.poll(goals, { message: "premise: theirs is in the ledger", timeout: LANDS }).toEqual([{ by: away }]);
    const places = await boxes(first);
    await addGoal(first).tap();
    await sheetGone(first);
    await first.context().setOffline(false);
    await expect(refused(first)).toContainText("The goal was already recorded.", { timeout: LANDS });
    expect(await boxes(first), "the words move no key").toEqual(places);
    for (const page of [first, second]) await expect(score(page, "away")).toHaveText("1", { timeout: LANDS_MS });
    expect(await goals()).toEqual([{ by: away }]);
    // The next goal is another one.
    await phonePad(first).getByTestId("pad-rejection-dismiss").tap();
    await expect(refused(first)).toHaveCount(0);
    await key(first, "goal-home").tap();
    await skip(first);
    await expect.poll(goals, { timeout: LANDS }).toEqual([{ by: away }, { by: home }]);
  });

  test(`Activity at ${named(NARROW)}: one entry has no fade, and with twelve one box scrolls under a whole Close, for the keyboard too`, async ({ page, request }) => {
    only(NARROW.width);
    test.setTimeout(budget(4));
    const match = await seedMatch(request, ICE, labelled("ice hockey activity"));
    await post(request, match.fixtureId, "core.start", {});
    // The organiser may void every entry, so each row has a key of its own.
    await tapsWaitForTheGlass(page);
    await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
    await openPhonePad(page);
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    const looks = () =>
      phoneSheet(page).evaluate((sheet) => {
        const scrolls = [sheet, ...sheet.querySelectorAll<HTMLElement>("*")].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY));
        const box = scrolls[0]!;
        const close = [...sheet.querySelectorAll("button")].find((button) => button.textContent === "Close")!;
        const foot = close.closest(".phone-foot")!;
        const { left, right, top, bottom } = close.getBoundingClientRect();
        const spots = [left + 12, (left + right) / 2, right - 12].flatMap((x) => [top + 4, (top + bottom) / 2, bottom - 4].map((y): [number, number] => [x, y]));
        const rows = [...sheet.querySelectorAll('[data-role="v3-activity-row"]')];
        const focused = document.activeElement!;
        const spot = focused.getBoundingClientRect();
        return {
          sheet: {
            boxes: scrolls.length,
            rows: rows.length,
            more: box.scrollHeight - box.scrollTop - box.clientHeight > 2,
            fades: getComputedStyle(foot, "::before").content !== "none",
            closeFree: spots.filter(([x, y]) => close.contains(document.elementFromPoint(x, y))).length,
            lastAboveClose: rows.at(-1)!.getBoundingClientRect().bottom <= foot.getBoundingClientRect().top,
          },
          on: focused === close ? "close" : focused === box ? "list" : focused.getAttribute("data-role"),
          focusedWhole: spot.top >= box.getBoundingClientRect().top && spot.bottom <= foot.getBoundingClientRect().top,
        };
      });
    const sheet = async () => (await looks()).sheet;
    const whole = { boxes: 1, closeFree: 9 };
    await openPhoneActivity(page);
    await phoneGuardGone(page);
    await expect.poll(sheet).toEqual({ ...whole, rows: 1, more: false, fades: false, lastAboveClose: true });
    await phoneSheet(page).getByRole("button", { name: "Close" }).click();
    await sheetGone(page);

    for (let n = 1; n <= 11; n++) await post(request, match.fixtureId, "icehockey.shot", { by: match.entrant[SIDES[n % 2]!], outcome: "missed", at: at("P1", n * 60) });
    await openPhoneActivity(page);
    await phoneGuardGone(page);
    await expect.poll(sheet, { message: "the entries of the other page are read", timeout: LANDS_MS }).toEqual({ ...whole, rows: 12, more: true, fades: true, lastAboveClose: false });

    // The keyboard: to the list, through every key in it, and on to Close. None is behind the row of Close, which stays whole.
    for (let n = 0; n < 6 && (await looks()).on !== "list"; n++) await page.keyboard.press("Tab");
    expect((await looks()).on, "Tab comes to the list").toBe("list");
    const keys = phoneSheet(page).locator('[data-role="v3-activity-row"] button');
    const all = await keys.count();
    expect(all, "premise: the rows have keys").toBeGreaterThanOrEqual(11);
    for (let n = 1; n <= all; n++) {
      await page.keyboard.press("Tab");
      const now = await looks();
      expect(now.on, `Tab ${n}`).toBe("v3-activity-void");
      expect(now.focusedWhole, `the key of Tab ${n} is whole above Close`).toBe(true);
      expect(now.sheet.closeFree, `Close at Tab ${n}`).toBe(9);
    }
    await page.keyboard.press("Tab");
    expect((await looks()).on, "and Close is next").toBe("close");
    await phoneSheet(page).locator('[role="group"]').press("End");
    await expect.poll(sheet, { message: "at its end" }).toEqual({ ...whole, rows: 12, more: false, fades: false, lastAboveClose: true });

    // Void opens its second key on a line of its own under the row. That is never behind Close either, wherever in the list the row is, and the second
    // half of a double tap on Void does not press it.
    const list = phoneSheet(page).locator('[role="group"]');
    const confirm = phoneSheet(page).locator('[data-role="v3-activity-void-confirm"]');
    const tops = [0, 25, 50, 75, 10_000];
    for (const top of tops) {
      await list.evaluate((el, to) => void (el.scrollTop = to), top);
      // The lowest Void that is whole above the row of Close.
      const [x, y] = await list.evaluate((el): [number, number] => {
        const foot = el.querySelector(".phone-foot")!.getBoundingClientRect().top;
        const { left, right, top: from, bottom } = [...el.querySelectorAll('[data-role="v3-activity-void"]')].map((key) => key.getBoundingClientRect()).filter((key) => key.bottom <= foot).at(-1)!;
        return [(left + right) / 2, (from + bottom) / 2];
      });
      // The organiser's page of this project has no touch screen. A double click is the same two presses.
      await page.mouse.click(x, y);
      await page.mouse.click(x, y);
      await expect(confirm, `from ${top}`).toHaveCount(1);
      await phoneGuardGone(page);
      const free = await confirm.evaluate((key) => {
        const { left, right, top: from, bottom } = key.getBoundingClientRect();
        return [[left + 4, from + 4], [(left + right) / 2, (from + bottom) / 2], [right - 4, bottom - 4]].filter(([px, py]) => key.contains(document.elementFromPoint(px!, py!))).length;
      });
      expect(free, `the confirm key from ${top} is whole above Close`).toBe(3);
      await phoneSheet(page).locator('[data-role="v3-activity-void-cancel"]').click();
      await expect(confirm).toHaveCount(0);
    }
    expect(ofType(await ledger(request, match.fixtureId), "core.void"), "and nothing was voided").toEqual([]);
    console.log(`[phone-pad icehockey activity] ${all} keys, each whole above Close, and a confirm key at ${tops.length} places`);
  });

  test("on a scoring link: Back is the start screen and no further, the clock runs down meanwhile, the match in words, and a penalty taken back on another phone", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(18));
    const match = await seedMatch(request, ICE, labelled("ice hockey link"));
    await scoringLinkWalk(browser, request, match, {
      card: async (page) => {
        await key(page, "card-away").tap();
        await phoneOption(page, "major").tap();
        await answer(page, player(1)).tap();
        await answer(page, "boarding").tap();
      },
      payload: { by: match.entrant.away, class: "major", person: match.people.away[1], reason: "boarding" },
      counts: "down",
      rules: "3 periods of 20 min",
      called: "Major",
      mark: /^5 min #2 4:\d\d$/,
    });
  });

  test("a double tap is one entry: Penalty asks once with nothing picked, a penalty and a goal name nobody, and one attempt", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(24) + 2 * HOLD_MS);
    const match = await seedMatch(request, ICE, labelled("ice hockey taps"));
    const page = await courtside(browser, request, match.fixtureId);
    const { now } = recorder(request, match);
    const twice = async (spot: [number, number]) => {
      for (let taps = 0; taps < 2; taps++) await page.touchscreen.tap(...spot);
    };
    /** The question is the same after the pause that swallows a second tap, and that tap fell on one of its answers. */
    const stillAsks = async (question: string, spot: [number, number], what: string) => {
      await expect(phoneSheet(page)).toContainText(question);
      await phoneGuardGone(page);
      await expect(phoneSheet(page), "the second tap answered nothing").toContainText(question);
      expect(await lies(page, spot, what), "premise: it fell where an answer came up").not.toBeNull();
    };
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });

    const onPenalty = await spotUnderBoth(page, "card-away", "[data-choice-option-id]", () => key(page, "card-away").tap(), () => dismissPhoneSheet(page));
    await twice(onPenalty);
    await stillAsks("Which penalty?", onPenalty, "data-choice-option-id");
    await expect(strength(page), "no penalty is given").toHaveCount(0);
    await stillAsks("Who was penalised?", await doubleTap(page, phoneOption(page, "minor")), "data-answer");
    for (const next of ["Who serves it?", "What for?"]) {
      await skip(page);
      await expect(asked(page)).toContainText(next);
    }
    await skip(page);
    await sheetGone(page);

    // A goal is saved at the first tap, and the second one is no second goal and names nobody.
    const onGoal = await spotUnderBoth(page, "goal-home", "[data-answer]", () => key(page, "goal-home").tap(), async () => {
      await asked(page).locator('[data-role="phone-follow-up-undo"]').tap();
      await sheetGone(page);
      await expect(score(page, "home")).toHaveText("0");
    });
    await twice(onGoal);
    await stillAsks("Who scored?", onGoal, "data-answer");
    await expect(score(page, "home")).toHaveText("1");
    await skip(page);
    await sheetGone(page);
    await key(page, "clock").tap();
    // The pad sends in order: whatever else a tap left behind would be there before the clock.
    await expect.poll(async () => types(await now()), { timeout: LANDS }).toEqual(["core.start", "suspension.start", "goal", "clock"]);
    expect((await now()).slice(1, 3).map(({ payload }) => withoutTime(payload)), "nobody is named").toEqual([{ by: match.entrant.away, class: "minor" }, { by: match.entrant.home }]);

    await doubleTapOnAttempt(browser, request, await seedMatch(request, ICE, labelled("ice hockey attempts")));
  });

  test("no line-up: a goal, a penalty, a penalty shot and an attempt name nobody and ask for nobody, and nobody goes off anywhere", async ({ browser, request }) => {
    only(WIDEST);
    test.setTimeout(budget(26) + LANDS);
    const match = await seedMatch(request, ICE, labelled("ice hockey no lineup"), { lineups: false });
    const { home, away } = match.entrant;
    const page = await courtside(browser, request, match.fixtureId);
    const { now } = recorder(request, match);
    const sent = async () => (await now()).map(({ type, payload }) => ({ type, payload: withoutTime(payload) }));
    await phoneStart(page).tap();
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    await expectInReach(page, "no line-up", PLAY);
    await expectFits(page, "no line-up");
    for (const side of SIDES) await expect(column(page, side).locator('[data-role="phone-note"]').filter({ visible: true })).toHaveText("No lineup submitted.");
    await openPhoneMore(page);
    expect(await phoneMoreIds(page), "a clock that never ran has nothing to correct").toEqual([...both("penalty-shot"), ...both("shot")]);
    for (const what of ["Line change", "Injured"]) await expect(phoneSheet(page)).not.toContainText(what);
    await dismissPhoneSheet(page);

    // Nothing opens after a goal. What there is to say about it without a name is behind *Add detail*.
    await key(page, "goal-home").tap();
    await sheetGone(page, "there is nobody to ask for");
    await expect(score(page, "home")).toHaveText("1");
    await phonePad(page).locator('[data-role="phone-add-detail"]').tap();
    await goalSwitch(page, "emptyNet").tap();
    await expect(goalSwitch(page, "emptyNet")).toHaveAttribute("aria-checked", "true");
    await again(page);
    await skip(page);
    await sheetGone(page);
    await expect.poll(sent, { timeout: LANDS }).toEqual([{ type: "core.start", payload: {} }, { type: "icehockey.goal", payload: { by: home, emptyNet: true } }]);

    await key(page, "card-away").tap();
    await phoneOption(page, "minor").tap();
    await expect(asked(page), "who it was is not asked").toContainText("What for?");
    await answer(page, "tripping").tap();
    await sheetGone(page);
    await openPhoneMore(page);
    await row(page, "penalty-shot-away").tap();
    await phoneOption(page, "scored").tap();
    await expect(asked(page), "nor who took it").toContainText("Add the goal too?");
    await addGoal(page).tap();
    await sheetGone(page);
    await expect(score(page, "away")).toHaveText("1");
    await expect.poll(async () => (await sent()).slice(2), { timeout: LANDS }).toEqual([
      { type: "icehockey.suspension.start", payload: { by: away, class: "minor", reason: "tripping" } },
      { type: "icehockey.set_piece", payload: { by: away, kind: "ps", outcome: "scored" } },
      { type: "icehockey.goal", payload: { by: away, kind: "ps" } },
    ]);

    await whistleToShootout(request, match);
    await attemptOfNobody(page, request, match);
  });

  test("no signal, then signal: the bar goes from the tick to the dot and back, and says how many wait", async ({ browser, request }) => {
    only(COMMONEST);
    test.setTimeout(budget(8) + 2 * LANDS);
    const match = await seedMatch(request, ICE, labelled("ice hockey signal"));
    await signalWalk(browser, request, match, {
      play: PLAY,
      second: async (page) => {
        await again(page);
        await key(page, "clock").tap();
        await expect(key(page, "clock"), "and stops on it").toContainText("Resume");
      },
      adds: "clock",
    });
  });

  test(`every control the pad has at 1280 is a key, a More row or behind a button of the bar at ${named(NARROW)}`, async ({ browser, page, request }) => {
    only(WIDEST);
    test.setTimeout(budget(30));
    const { compare, verdict } = await controlCheck(browser, page, request, ICE, {
      ...Object.fromEntries(SIDES.map((side) => [`retire-${side}`, [`injured-${side}`]])),
      // It ends a penalty; the phone has a row for each one that can be ended.
      release: ["end-home-major-2"],
      "set-piece": both("penalty-shot"),
    });

    // The questions about the goalkeeper are no control of their own: the wide pad asks them after an entry, and the phone does not.
    const full = await seedMatch(request, ICE, labelled("ice hockey controls"));
    await post(request, full.fixtureId, "core.start", {});
    await clockTo(request, full, "P1", 60, true);
    await post(request, full.fixtureId, "icehockey.suspension.start", { by: full.entrant.home, class: "major", person: full.people.home[2], at: at("P1", 61) });
    // Two goals, two penalties, two line changes, two injuries, the end of the period, the end of a penalty and the penalty shot; Shot in More; the
    // clock's button, the time, Take back, the recording level and the history.
    await compare("a match with everything", full, 11 + 1 + 5, {});
    await whistleToShootout(request, full);
    // An attempt and a penalty for each team. The clock is gone.
    await compare("its shoot-out", full, 4 + 0 + 3, {});

    const bare = await seedMatch(request, ICE, labelled("ice hockey controls bare"), { lineups: false });
    await post(request, bare.fixtureId, "core.start", {});
    await clockTo(request, bare, "P1", 60, true);
    // Nobody to call injured, and no penalty to end.
    await compare("no line-up", bare, 8 + 1 + 5, Object.fromEntries(both("sub").map((id) => [id, "the team gave no line-up"])));

    verdict(3);
  });
});

test("from 768 up ice hockey has no phone pad: the start and the pad are the page's own, and a penalty in the intermission starts with the next period there too", async ({ browser, page, request }) => {
  test.skip(PHONE(), "a phone has the phone pad");
  test.setTimeout(budget(10));
  const match = await seedMatch(request, ICE, labelled("ice hockey tablet"));
  // Two goals, two penalties, two line changes, two injuries, the end of the period, the penalty shot and More.
  await noPhonePadFrom768(browser, page, request, match, { tiles: 11, steps: ["Minor", "Tripping", "Confirm"], payload: { class: "minor", reason: "tripping" } });
});
