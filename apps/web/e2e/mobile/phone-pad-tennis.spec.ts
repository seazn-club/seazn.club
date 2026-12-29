import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, fixturePath, overflowingIn, seedRosteredFixture, TAG } from "../helpers";
import {
  closePhonePad,
  dismissPhoneSheet,
  isPhoneWidth,
  openPhoneActivity,
  openPhoneDetails,
  openPhonePad,
  phoneDoor,
  phoneGuardGone,
  phoneHalf as half,
  phoneKey,
  phoneKeys,
  phoneLineUndo as undo,
  phoneOption,
  phonePad,
  phonePerson,
  phoneRules,
  phoneSheet,
  phoneStart,
  phoneStartAnswers,
} from "../helpers/phone-pad";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";
import { HUMAN_FASTEST_REPEAT_MS } from "../../src/components/v2/scorepad/use-pad-pipeline";
import { budget, closeAfterTest, closeOpened, courtside, expectNoScroll, keysThatStay, LANDS_MS, ledger, MEDIUM_SHORT, PHONE, post, SHORT, viewport, type Entry } from "./_phone-pad-kit";
import { board, boxes, expectFits, expectInReach } from "./_phone-pad-halves-kit";
import { projectTag } from "./_shared";

// The phone layout of the scoring pad with tennis: two halves, each of them the button that gives its side the point, with the games, the server and
// what the next point can decide (docs/superpowers/specs/2026-12-21-phone-pad-app-layout-design.md). phone-pad-badminton.spec.ts has the other sport
// with two halves. What the board and the ledger must say is worked out here from the ITF Rules of Tennis 2026, never read from the pad or the engine.
// Tennis only: a game, a set and a tie-break are nobody else's.

type Side = "home" | "away";
const SIDES: readonly Side[] = ["home", "away"];
const other = (side: Side): Side => (side === "home" ? "away" : "home");
const only = (width: number) => test.skip(viewport().width !== width, `one project is enough: ${width}`);
/** A point waits on the phone for as long as this at most, for a scorer who wants to add how it was won. */
const LANDS = HOLD_MS + LANDS_MS;

interface Match {
  fixtureId: string;
  /** What the match calls each side. */
  name: Record<Side, string>;
  entrant: Record<Side, string>;
  /** The people of each side, in the order in which they serve. */
  people: Record<Side, string[]>;
  names: Record<Side, string[]>;
}

const SINGLES: Record<Side, string[]> = { home: ["Mara Lindqvist"], away: ["Ines Carvalho"] };
const DOUBLES: Record<Side, string[]> = { home: ["Mara Lindqvist", "Tola Okafor"], away: ["Ines Carvalho", "Petra Moreau"] };

async function seedMatch(request: APIRequestContext, label: string, names: Record<Side, string[]>): Promise<Match> {
  const pair = names.home.length > 1;
  const slots = (side: Side) => names[side].map((fullName, index) => ({ fullName, ...(pair ? { pairOrder: index + 1 } : {}) }));
  // A pair plays No-Ad games and a match tie-break to 10 in place of the third set.
  const seeded = await seedRosteredFixture(request, { label, sportKey: "tennis", variantKey: pair ? "doubles-noad-mtb10" : "tour", entrantKind: pair ? "pair" : "individual", home: slots("home"), away: slots("away") });
  const ids = (side: Side) => names[side].map((name) => seeded.personIds[name]!);
  return {
    fixtureId: seeded.fixtureId,
    name: { home: names.home.join(" / "), away: names.away.join(" / ") },
    entrant: { home: seeded.homeEntrantId, away: seeded.awayEntrantId },
    people: { home: ids("home"), away: ids("away") },
    names,
  };
}

const KEYS = ["sanction", "interruption", "gameAward", "setScore"];
/** Once a set has a point in it, it takes no Set score. */
const KEYS_IN_A_SET = ["sanction", "interruption", "gameAward"];
/** And in a tie-break no game can be awarded. */
const KEYS_IN_A_TIEBREAK = ["sanction", "interruption"];

/** Everything the board says about the score, from one reading of the page. */
interface Said {
  /** The line over the halves: the set, the middle place, the ends. */
  line: [string, string, string];
  tally: string;
  points: [string, string];
  /** Finished sets, and the games of the one under way. In a match tie-break there are no games. */
  sets: [string[], string[]];
  games: [string | null, string | null];
  serving: [string | null, string | null];
  call: [string | null, string | null];
}
const said = (page: Page): Promise<Said> =>
  phonePad(page).evaluate((pad) => {
    const text = (el: Element | null | undefined) => el?.textContent ?? null;
    const halves = ["home", "away"].map((side) => pad.querySelector(`[data-half="${side}"]`)!);
    const both = <T,>(read: (el: Element) => T) => halves.map(read) as [T, T];
    const line = [...pad.querySelectorAll('[data-role="phone-board"] p:first-of-type > span')].map(text);
    return {
      line: [line[0] ?? "", line[1] ?? "", line[2] ?? ""],
      tally: text(pad.querySelector('[data-role="phone-tally"]')?.lastChild as Element | null) ?? "",
      points: both((el) => text(el.querySelector('[data-role="phone-points"]')) ?? ""),
      sets: both((el) => [...el.querySelectorAll('[data-role="phone-period"]')].map((box) => text(box) ?? "")),
      games: both((el) => text(el.querySelector('[data-role="phone-count"] > span:last-child'))),
      serving: both((el) => text(el.querySelector('[data-role="phone-serving"]'))),
      call: both((el) => text(el.querySelector('[data-role="phone-call"] > span'))),
    };
  });

/**
 * A scorer's own paper, kept beside the pad. From the ITF Rules of Tennis 2026: a game is 15, 30, 40 and two clear points, or one after deuce where
 * No-Ad is played (Rule 5(a), Appendix VI); a set is six games and two clear, with a tie-break to seven at six all (Rule 6); a match is two sets, for
 * a pair here with a match tie-break to ten for the third (Appendix VI). The serve goes over after every game, and in a tie-break after the first
 * point and then after every second (Rules 5(b) and 14). It comes from the right at an even number of points (Rule 17). The ends change after the
 * first, third and every later odd game of a set, after a set of an odd number of games, and after every six points of a tie-break (Rule 10).
 */
class Paper {
  private closed: { games: [number, number]; tiebreak?: [number, number]; decider?: true }[] = [];
  private games: [number, number] = [0, 0];
  private points: [number, number] = [0, 0];
  constructor(private readonly pair: boolean, private readonly servesFirst: Side = "home") {}

  private static readonly AT: Record<Side, 0 | 1> = { home: 0, away: 1 };
  copy(): Paper {
    const same = new Paper(this.pair, this.servesFirst);
    same.closed = this.closed.map((set) => ({ ...set }));
    [same.games, same.points] = [[...this.games], [...this.points]];
    return same;
  }
  setsOf(side: Side): number {
    return this.closed.filter(({ games }) => games[Paper.AT[side]] > games[Paper.AT[other(side)]]).length;
  }
  get over(): boolean {
    return SIDES.some((side) => this.setsOf(side) === 2);
  }
  /** What is being played: a game, or one of the two tie-breaks. */
  private get kind(): "game" | "tiebreak" | "match" {
    if (this.pair && this.setsOf("home") === 1 && this.setsOf("away") === 1) return "match";
    return this.games[0] === 6 && this.games[1] === 6 ? "tiebreak" : "game";
  }
  point(side: Side): this {
    const [me, them] = [Paper.AT[side], Paper.AT[other(side)]];
    this.points[me]++;
    const { kind } = this;
    const [mine, theirs] = [this.points[me], this.points[them]];
    const target = { game: 4, tiebreak: 7, match: 10 }[kind];
    if (mine < target || (mine - theirs < 2 && !(kind === "game" && this.pair))) return this;
    const ended = this.points;
    this.points = [0, 0];
    if (kind === "match") this.closed.push({ games: ended, decider: true });
    else this.game(side, kind === "tiebreak" ? ended : undefined);
    return this;
  }
  /** A whole game: the last point of one, or one the scorer awards. */
  game(side: Side, tiebreak?: [number, number]): this {
    this.points = [0, 0];
    const me = Paper.AT[side];
    this.games[me]++;
    const [mine, theirs] = [this.games[me], this.games[1 - me]!];
    if (tiebreak !== undefined || (mine >= 6 && mine - theirs >= 2)) this.set(this.games, tiebreak);
    return this;
  }
  set(games: [number, number], tiebreak?: [number, number]): this {
    this.closed.push({ games, ...(tiebreak === undefined ? {} : { tiebreak }) });
    this.games = [0, 0];
    return this;
  }
  private get server(): Side {
    const before = this.closed.reduce((sum, { games: [a, b] }) => sum + a + b, 0) + this.games[0] + this.games[1];
    const first = before % 2 === 0 ? this.servesFirst : other(this.servesFirst);
    const played = this.points[0] + this.points[1];
    return this.kind === "game" || Math.floor((played + 1) / 2) % 2 === 0 ? first : other(first);
  }
  /** What this side would win with the next point: the match, the set, or the other side's service game. */
  private callOf(side: Side): string | null {
    const next = this.copy().point(side);
    if (next.over) return "Match point";
    if (next.closed.length > this.closed.length) return "Set point";
    const won = next.games[Paper.AT[side]] > this.games[Paper.AT[side]];
    return won && this.kind === "game" && this.server !== side ? "Break point" : null;
  }
  /** What the pad has to say while the match goes on. */
  get says(): Said {
    const { kind, server } = this;
    const [a, b] = this.points;
    const [games, played] = [this.games[0] + this.games[1], a + b];
    const deuce = kind === "game" && a === b && a >= 3;
    const deciding = deuce && this.pair;
    const last = this.closed.at(-1);
    const ends = kind !== "game" && played > 0 ? played % 6 === 0 : games > 0 ? games % 2 === 1 : last !== undefined && (last.games[0] + last.games[1]) % 2 === 1;
    const shown = (mine: number, theirs: number) => (kind !== "game" ? String(mine) : mine > 3 && mine > theirs ? "AD" : ["0", "15", "30", "40"][Math.min(mine, 3)]!);
    const both = <T,>(read: (side: Side) => T) => SIDES.map(read) as [T, T];
    return {
      line: [`Set ${this.closed.length + 1} of 3`, deciding ? "Deciding point" : deuce ? "Deuce" : { game: "", tiebreak: "Tie-break", match: "Match tie-break" }[kind], ends ? "Ends changed" : ""],
      tally: `${this.setsOf("home")}:${this.setsOf("away")}`,
      points: [shown(a, b), shown(b, a)],
      sets: [this.closed.map((set) => String(set.games[0])), this.closed.map((set) => String(set.games[1]))],
      games: kind === "match" ? [null, null] : [String(this.games[0]), String(this.games[1])],
      serving: both((side) => (server !== side ? null : deciding ? "Serving" : played % 2 === 0 ? "Serving, right" : "Serving, left")),
      call: both((side) => this.callOf(side)),
    };
  }
  /** The final board: a figure for every set, the loser's points of a tie-break in brackets, and last the sets won. */
  get final(): [string[], string[]] {
    return SIDES.map((side) => {
      const me = Paper.AT[side];
      const set = ({ games, tiebreak }: (typeof this.closed)[number]) => `${games[me]}${tiebreak !== undefined && games[me] < games[1 - me]! ? `(${tiebreak[me]})` : ""}`;
      return [...this.closed.map(set), String(this.setsOf(side))];
    }) as [string[], string[]];
  }
  /** As a result is written, the top side's games first. */
  get result(): string {
    return this.closed.map(({ games: [a, b], tiebreak, decider }) => (decider ? `[${a}–${b}]` : `${a}–${b}${tiebreak === undefined ? "" : `(${Math.min(...tiebreak)})`}`)).join(" ");
  }
}

const sides = (letters: string): Side[] => [...letters].map((letter) => (letter === "H" ? "home" : "away"));
const types = (entries: readonly Entry[]): string[] => entries.map(({ type }) => type.replace("tennis.", ""));
const lastLine = (page: Page): Locator => phonePad(page).locator('[data-role="phone-last"] [aria-live="polite"]');
const addDetail = (page: Page): Locator => phonePad(page).locator('[data-role="phone-add-detail"]');
/** The question about a point, in the place of the keys. */
const question = (page: Page): Locator => phonePad(page).locator('[data-role="phone-answers"]');
const answer = (page: Page, id: string): Locator => question(page).locator(`[data-answer="${id}"]`);
const answers = (page: Page): Promise<string[]> => question(page).locator("[data-answer]").evaluateAll((all) => all.map((el) => el.getAttribute("data-answer")!));
/** What is asked stands above the answers, the first of them has the focus, and the board is as open as without a question. */
async function expectAsked(page: Page, title: string, ids: readonly string[]): Promise<void> {
  await expect(lastLine(page)).toHaveText(title);
  await expect(question(page)).toHaveAttribute("aria-label", title);
  expect(await answers(page), title).toEqual(ids);
  await expect(answer(page, ids[0]!)).toBeFocused();
  await expect(phoneKeys(page)).toHaveCount(0);
  await expect(phoneSheet(page)).toHaveCount(0);
  for (const side of SIDES) await expect(half(page, side)).toBeEnabled();
  await expectFits(page, title);
}
/** It is over: the keys are back, and no focus is lost. */
async function expectAnswered(page: Page, why: string): Promise<void> {
  await expect(question(page), why).toHaveCount(0);
  await expect(phoneKeys(page)).toBeVisible();
  await expect(undo(page)).toBeFocused();
}
const card = (page: Page, side: Side): Locator => half(page, side).locator('[data-role="phone-card"]');
const result = (page: Page): Locator => phonePad(page).locator('[data-role="phone-result"]');
const confirm = (page: Page): Locator => phoneSheet(page).getByTestId("pad-sheet-confirm");
const finalBoard = (page: Page): Promise<string[][]> =>
  phonePad(page).evaluate((pad) => ["home", "away"].map((side) => [...pad.querySelectorAll(`[data-half="${side}"] [data-role="phone-final-box"]`)].map((box) => box.textContent ?? "")));

/** One step of the Set score sheet: a number for each side at once, and one Confirm. */
async function twoNumbers(page: Page, what: "Games" | "Tie-break points", match: Match, [home, away]: readonly [number, number], look?: (where: string) => Promise<void>): Promise<void> {
  await expect(phoneSheet(page).getByRole("spinbutton")).toHaveCount(2);
  await expect(confirm(page)).toHaveCount(1);
  for (const [side, value] of [["home", home], ["away", away]] as const) {
    const field = phoneSheet(page).getByRole("spinbutton", { name: `${what} — ${match.name[side]}`, exact: true });
    await expect(async () => {
      await field.fill(String(value));
      await expect(field).toHaveValue(String(value), { timeout: 1_000 });
    }).toPass({ timeout: LANDS_MS });
  }
  await look?.(`${what} of Set score`);
  await confirm(page).tap();
}

test.afterEach(closeOpened);

test.describe("on a phone", () => {
  test.beforeEach(() => {
    test.skip(!PHONE(), "from 768 up the pad has no phone layout");
  });

  for (const short of [false, true]) {
    test(`singles on a scoring link, from Start to the last point and back${short ? ", on a screen 460 high" : ""}`, async ({ browser, request }) => {
      test.skip(short && viewport().width !== SHORT.width, "the extra short screen is the narrowest phone's");
      const size = short ? SHORT : viewport();
      const where = `${size.width}x${size.height}`;
      test.setTimeout(budget(50));
      const match = await seedMatch(request, `Phone tennis ${where} ${TAG}`, SINGLES);
      const { entrant, name, people } = match;
      const page = await courtside(browser, request, match.fixtureId, size);
      const rows = () => ledger(request, match.fixtureId);
      const lands = (message: string, entry: Record<string, unknown>) => expect.poll(async () => (await rows()).at(-1), { message, timeout: LANDS }).toMatchObject(entry);

      // The away player won the toss, so a board that takes home for the server says it in the first line.
      await expect(phoneStart(page)).toBeVisible({ timeout: 30_000 });
      await expect(phoneRules(page)).toBeVisible();
      await expectNoScroll(page, "the start screen");
      await phoneStart(page).tap();
      await expect(phonePad(page).getByText("Who serves first?")).toBeVisible();
      await expect(phoneStartAnswers(page)).toHaveText([name.home, name.away]);
      await expectNoScroll(page, "who serves first");
      await phoneStartAnswers(page).nth(1).tap();
      await expect(half(page, "home")).toBeEnabled({ timeout: 30_000 });
      expect((await rows()).map(({ type, payload }) => [type, payload])).toEqual([["tennis.toss", { serving: entrant.away }], ["core.start", {}]]);

      let paper = new Paper(false, "away");
      let checked = 0;
      const agrees = async (when: string) => {
        await expect.poll(() => said(page), { message: `${where}, ${when}`, timeout: LANDS }).toEqual(paper.says);
        checked++;
      };
      await agrees("before the first point");
      await expect(undo(page), "a start is not this scorer's to take back").toBeDisabled();
      await expectInReach(page, "before the first point", KEYS);
      await expectFits(page, "before the first point");

      // Set score. 9-3 is no set, so it is refused and nothing goes out; 7-6 asks for the tie-break.
      await phoneKey(page, "setScore").tap();
      await expect(phoneSheet(page)).toHaveAttribute("aria-label", "Set score");
      await twoNumbers(page, "Games", match, [9, 3], (at) => expectNoScroll(page, at));
      await expect(phoneSheet(page)).toHaveCount(0);
      await expect(phonePad(page).locator('[data-role="v3-rejection"]')).toBeVisible();
      await phonePad(page).getByTestId("pad-rejection-dismiss").tap();
      await agrees("after a set score nobody can have");
      await phoneGuardGone(page);
      await phoneKey(page, "setScore").tap();
      await twoNumbers(page, "Games", match, [7, 6]);
      await twoNumbers(page, "Tie-break points", match, [7, 5], (at) => expectNoScroll(page, at));
      await expect(phoneSheet(page)).toHaveCount(0);
      await expect(lastLine(page)).toHaveText("Set score: 7–6(5)");
      paper.set([7, 6], [7, 5]);
      await agrees("after a set as four numbers");
      await lands("the set, and nothing of the refused one", { type: "tennis.set_summary", payload: { home: 7, away: 6, tb: { home: 7, away: 5 } } });
      expect(types(await rows())).toEqual(["toss", "core.start", "set_summary"]);
      await expectInReach(page, "between the sets", KEYS);

      const stay = keysThatStay(page, boxes);
      await stay.look("before the first point of the second set");
      const played: Side[] = [];
      /** One point: the board is right at once, nothing on the pad moves, and the next tap is one a person could make. */
      const point = async (side: Side, says?: string) => {
        await phoneGuardGone(page);
        await half(page, side).tap();
        paper.point(side);
        played.push(side);
        await agrees(`point ${played.length} of the second set`);
        if (says !== undefined) await expect(lastLine(page)).toHaveText(says);
        if (!paper.over) await stay.look(`after point ${played.length}`);
        await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
      };

      // A game through deuce. The advantage is taken back: it never left the phone.
      for (const side of sides("HAHAHA")) await point(side);
      expect(paper.says, "premise: deuce").toMatchObject({ line: ["Set 2 of 3", "Deuce", "Ends changed"], points: ["40", "40"], serving: ["Serving, right", null], call: [null, null] });
      await expectInReach(page, "at deuce", KEYS_IN_A_SET);
      const deuce = paper.copy();
      await point("away", `Point: ${name.away}`);
      expect(paper.says, "premise: break point").toMatchObject({ line: ["Set 2 of 3", "", "Ends changed"], points: ["40", "AD"], serving: ["Serving, left", null], call: [null, "Break point"] });
      await expectFits(page, "at a break point");
      await undo(page).tap();
      paper = deuce.copy();
      played.pop();
      await agrees("Undo of the advantage");
      await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
      await point("home");
      await point("home", `Game: ${name.home}`);
      expect(paper.says, "premise: a game").toMatchObject({ points: ["0", "0"], games: ["1", "0"], serving: [null, "Serving, right"] });

      // Her first point is an ace, said afterwards.
      await point("away");
      await addDetail(page).tap();
      // She serves, so it can be an ace and no double fault.
      await expectAsked(page, "How was the point won?", ["ace", "winner", "ue"]);
      await answer(page, "ace").tap();
      await expectAnswered(page, "in singles nobody else is asked for");
      await expect(lastLine(page)).toHaveText(`Ace: ${name.away}`);
      await agrees("after the ace");
      await lands("the ace", { type: "tennis.point", payload: { by: entrant.away, server: people.away[0], scorer: people.away[0], meta: { kind: "ace" } } });

      // A point penalty: the pad says what to tap, and the tap is the point.
      await phoneGuardGone(page);
      await phoneKey(page, "sanction").tap();
      await stay.look("under the violation's sheet");
      for (const covered of SIDES) await expect(half(page, covered), "a half under a sheet takes no taps").toBeDisabled();
      await phoneOption(page, "away").tap();
      await expect(phoneSheet(page).locator('[data-choice-option-id="default"]'), "a default ends the match: the organiser's").toHaveCount(0);
      await phoneOption(page, "point_penalty").tap();
      await expect(phoneSheet(page)).toContainText(`Point penalty · ${name.away}`);
      await expectNoScroll(page, "the violation's check");
      await phoneOption(page, "record").tap();
      await expect(phoneSheet(page)).toHaveCount(0);
      await expect(lastLine(page)).toHaveText(`Tap the point to ${name.home}`);
      await expect(card(page, "away")).toHaveText("Point penalty");
      await expect(card(page, "home")).toHaveCount(0);
      await agrees("the penalty itself is no point");
      await lands("the penalty", { type: "tennis.sanction", payload: { by: entrant.away, level: "point_penalty", person: people.away[0] } });
      await point("home");

      // A game awarded.
      await phoneGuardGone(page);
      await phoneKey(page, "gameAward").tap();
      await phoneOption(page, "home").tap();
      await expect(phoneSheet(page)).toContainText(`Game to ${name.home}`);
      await expectNoScroll(page, "the award's check");
      await phoneOption(page, "record").tap();
      paper.game("home");
      await agrees("after the awarded game");
      await expect(lastLine(page)).toHaveText(`Game awarded: ${name.home}`);
      await lands("the award", { type: "tennis.game.award", payload: { winner: entrant.home } });

      // Another phone goes on to 5-4 and 40-0. This one follows, and cannot take back what is not its own.
      for (const side of sides("AAHHHAA")) {
        await post(request, match.fixtureId, "tennis.game.award", { winner: entrant[side] });
        paper.game(side);
      }
      for (const side of sides("HHH")) {
        await post(request, match.fixtureId, "tennis.point", { by: entrant[side] });
        paper.point(side);
      }
      expect(paper.says, "premise: one point from the end").toMatchObject({ tally: "1:0", points: ["40", "0"], games: ["5", "4"], call: ["Match point", null] });
      await agrees("another phone's games");
      await expect(undo(page)).toBeDisabled();
      const matchPoint = paper.copy();
      const isOver = async () => {
        await expect(result(page)).toHaveText(`${name.home} won 7–6(5) 6–4`);
        expect(paper.result, "premise: as the paper has it").toBe("7–6(5) 6–4");
        expect(await finalBoard(page)).toEqual(paper.final);
        await expect(half(page, "home").locator('[data-role="phone-serving"]')).toHaveText("Won");
        for (const side of SIDES) await expect(half(page, side)).toBeDisabled();
        await expect(phoneKeys(page)).toHaveCount(0);
        await expect(undo(page)).toBeEnabled();
        await expectFits(page, "the match is over");
      };
      await half(page, "home").tap();
      paper.point("home");
      await isOver();
      await undo(page).tap();
      paper = matchPoint.copy();
      await agrees("Undo of the winning point");
      await expect(result(page)).toHaveCount(0);
      await expectInReach(page, "after Undo of the winning point", KEYS_IN_A_SET);
      await stay.look("after Undo of the winning point");
      await half(page, "home").tap();
      paper.point("home");
      await isOver();

      // What went out, whole. The two points that were taken back while they waited are not there.
      await expect.poll(async () => (await rows()).length, { timeout: LANDS }).toBe(3 + played.length + 2 + 7 + 3 + 1);
      const all = await rows();
      expect(types(all)).toEqual(["toss", "core.start", "set_summary", ...Array(9).fill("point"), "sanction", "point", ...Array(8).fill("game.award"), ...Array(4).fill("point")]);
      expect(all.filter(({ type }) => type === "tennis.point").map(({ payload }) => payload.by)).toEqual([...played, ...sides("HHHH")].map((side) => entrant[side]));
      console.log(`[phone-pad ${projectTag()} ${where}] ${checked} boards agree with the scorer's paper, ${all.length} entries`);
      stay.verdict(where);
    });
  }

  test("doubles on the organiser's page: who won the point, who serves, two interruptions, a deciding point, a tie-break and a match tie-break", async ({ page, request }) => {
    test.setTimeout(budget(60) + 2 * HOLD_MS);
    const match = await seedMatch(request, `Phone tennis pair ${TAG}-${projectTag()}`, DOUBLES);
    const { entrant, name, names, people } = match;
    const rows = () => ledger(request, match.fixtureId);
    const lands = (message: string, entry: Record<string, unknown>) => expect.poll(async () => (await rows()).at(-1), { message, timeout: LANDS }).toEqual(expect.objectContaining(entry));
    await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
    await expect(phoneDoor(page)).toHaveText("Start match", { timeout: 30_000 });
    await expectNoHorizontalScroll(page);
    await openPhonePad(page);
    await phoneStart(page).click();
    await phoneStartAnswers(page).nth(0).click();
    await expect(half(page, "home")).toBeEnabled({ timeout: 30_000 });

    const paper = new Paper(true);
    const agrees = (when: string) => expect.poll(() => said(page), { message: when, timeout: LANDS }).toEqual(paper.says);
    const server = (side: Side) => half(page, side).locator('[data-role="phone-server"]');
    let tapped = 0;
    const point = async (side: Side) => {
      await phoneGuardGone(page);
      await half(page, side).click();
      tapped++;
      paper.point(side);
      await agrees(`a point for ${side}`);
      await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
    };
    /** What another phone records. */
    const elsewhere = async (letters: string) => {
      // After this phone's own last point, which would otherwise count for the game that follows.
      await expect.poll(async () => (await rows()).filter(({ type }) => type === "tennis.point").length, { message: "this phone's points are in", timeout: LANDS }).toBe(tapped);
      for (const side of sides(letters)) {
        await post(request, match.fixtureId, "tennis.game.award", { winner: entrant[side] });
        paper.game(side);
      }
      await agrees(`another phone's games: ${letters}`);
    };
    await agrees("before the first point");
    for (const side of SIDES) await expect(half(page, side).locator('[data-role="phone-half-names"]')).toHaveText(names[side].join(" / "));
    await expect(server("home")).toHaveText(`${names.home[0]} serves`);
    await expectFits(page, "before the first point");

    // The first point: her partner won it.
    await point("home");
    await expect(phoneKeys(page), "a point opens nothing by itself").toBeVisible();
    await expect(question(page)).toHaveCount(0);
    await addDetail(page).click();
    await answer(page, "winner").click();
    await expectAsked(page, "Who won the point?", people.home.map((id) => `scorer:${id}`));
    await answer(page, `scorer:${people.home[1]}`).click();
    await expectAnswered(page, "both questions are answered");
    await expect(lastLine(page)).toHaveText(`Winner: ${names.home[1]}`);
    await lands("the winner", { type: "tennis.point", payload: { by: entrant.home, server: people.home[0], scorer: people.home[1], meta: { kind: "winner" } } });

    // An interruption nobody timed and nobody is charged with, and a medical one.
    await phoneGuardGone(page);
    await phoneKey(page, "interruption").click();
    await phoneOption(page, "heat").click();
    await phoneOption(page, "none").click();
    await expect(phoneSheet(page).getByRole("spinbutton")).toHaveValue("0");
    await expectNoScroll(page, "how long");
    await confirm(page).click();
    await expect(lastLine(page)).toHaveText("Heat rule");
    await lands("no side, no player and no time", { type: "tennis.interruption", payload: { kind: "heat" } });
    await phoneGuardGone(page);
    await phoneKey(page, "interruption").click();
    await phoneOption(page, "medical").click();
    await phoneOption(page, "away").click();
    await expect(phoneSheet(page).locator("[data-candidate-id]"), "which of the two").toHaveCount(2);
    await phonePerson(page, people.away[1]!).click();
    for (let minute = 0; minute < 3; minute++) await phoneSheet(page).getByRole("button", { name: "Increase How long (minutes)?", exact: true }).click();
    await confirm(page).click();
    await expect(lastLine(page)).toHaveText(`Medical time-out: ${names.away[1]} · 3 min`);
    await lands("three minutes, for one of them", { type: "tennis.interruption", payload: { kind: "medical", by: entrant.away, person: people.away[1], duration: 180 } });

    // 40-40: with No-Ad the next point is the game, and the receivers choose the side of the court.
    for (const side of sides("AHAHA")) await point(side);
    expect(paper.says, "premise: the deciding point").toMatchObject({ line: ["Set 1 of 3", "Deciding point", ""], points: ["40", "40"], serving: ["Serving", null], call: [null, "Break point"] });
    await point("away");
    await expect(lastLine(page)).toHaveText(`Game: ${name.away}`);
    await expect(server("away"), "the first of the other pair").toHaveText(`${names.away[0]} serves`);
    await elsewhere("H");
    await expect(server("home"), "the partner has the third game").toHaveText(`${names.home[1]} serves`);

    // Six all. In a tie-break a point says who won it and not who of the two served.
    await elsewhere("AHAHAHAHAH");
    expect(paper.says, "premise: six all").toMatchObject({ line: ["Set 1 of 3", "Tie-break", ""], games: ["6", "6"], points: ["0", "0"] });
    await expectInReach(page, "in the tie-break", KEYS_IN_A_TIEBREAK);
    await point("home");
    await expect(server("home")).toHaveCount(0);
    await expect(server("away")).toHaveCount(0);
    await expect(addDetail(page), "premise: it still waits on the phone").toBeVisible();
    await addDetail(page).click();
    await answer(page, "ace").click();
    await expectAnswered(page, "an ace is its server's, so nobody is asked for");
    await lands("no server", { type: "tennis.point", payload: { by: entrant.home, meta: { kind: "ace" } } });
    await openPhoneActivity(page);
    await expect(phoneSheet(page).locator('[data-role="v3-activity"]')).toBeVisible();
    // The seven points of the first game but the one whose winner was named, and not the ace: nobody has to say who of a pair served it.
    await expect(phoneSheet(page).getByText("Partial"), "only a point with nothing said about it is partial").toHaveCount(6);
    await dismissPhoneSheet(page);
    // To 6-5, with the set to be won and lost: the board at every point, also where the ends change.
    for (const side of sides("AHAHAHAHAH")) await point(side);
    expect(paper.says, "premise: set point").toMatchObject({ points: ["6", "5"], call: ["Set point", null] });
    await point("home");
    await expect(lastLine(page)).toHaveText(`Set 1: ${name.home}`);
    expect(paper.says, "premise: 7-6, thirteen games").toMatchObject({ line: ["Set 2 of 3", "", "Ends changed"], sets: [["7"], ["6"]], games: ["0", "0"] });

    // The second set goes to the others, so a match tie-break decides.
    await expect.poll(async () => (await rows()).filter(({ type }) => type === "tennis.point").length, { timeout: LANDS }).toBe(tapped);
    expect(tapped, "a game of seven points and a tie-break of twelve").toBe(7 + 12);
    await post(request, match.fixtureId, "tennis.set_summary", { home: 4, away: 6 });
    paper.set([4, 6]);
    for (const side of sides("HAHAHAHAHAHAHH")) {
      await post(request, match.fixtureId, "tennis.point", { by: entrant[side] });
      paper.point(side);
    }
    expect(paper.says, "premise: 8-6 in it").toMatchObject({ line: ["Set 3 of 3", "Match tie-break", ""], tally: "1:1", points: ["8", "6"], sets: [["7", "4"], ["6", "6"]], games: [null, null] });
    await agrees("another phone's match tie-break");
    await point("home");
    expect(paper.says.call, "premise: match point").toEqual(["Match point", null]);
    await expectFits(page, "at match point");
    await half(page, "home").click();
    paper.point("home");
    await expect(result(page)).toHaveText(`${name.home} won 7–6(5) 4–6 [10–6]`);
    expect(paper.result, "premise: as the paper has it").toBe("7–6(5) 4–6 [10–6]");
    expect(await finalBoard(page)).toEqual(paper.final);
    await expectFits(page, "the match is over");

    // The page behind it says the same.
    await closePhonePad(page);
    await expect(phoneDoor(page)).toHaveText("View score", { timeout: LANDS });
    await expectNoHorizontalScroll(page);
  });

  test("a pair with names of 43 characters: whole where one is picked, and nothing runs off the screen anywhere", async ({ browser, request }) => {
    test.setTimeout(budget(24));
    const LONG = 43;
    const people = (starts: string[]) => starts.map((start) => `${start} `.padEnd(LONG, "Featherstonehaugh Konstantinopoulos Marr"));
    const names = { home: people(["Alexandria", "Bernadette"]), away: people(["Dominiquea", "Evangeline"]) };
    for (const name of [...names.home, ...names.away]) expect(name, "premise: a long name").toHaveLength(LONG);
    const match = await seedMatch(request, `Phone tennis long names ${TAG}-${projectTag()}`, names);
    const page = await courtside(browser, request, match.fixtureId);

    const places: string[] = [];
    const expectInside = async (where: string) => {
      places.push(where);
      await expectNoScroll(page, where);
      const { clipped } = await overflowingIn(page, '[data-role="phone-pad"]', "*", `${where}: no pad`);
      expect(clipped, where).toEqual([]);
    };
    /** Every letter of a name is on the screen: no ellipsis and no cut line. */
    const expectWhole = async (name: Locator, where: string) => {
      await expect(name, where).toBeVisible();
      expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), where).toBe(true);
    };

    await phoneStart(page).tap();
    for (const [index, side] of SIDES.entries()) await expectWhole(phoneStartAnswers(page).nth(index), `who serves first: ${side}`);
    await expectInside("who serves first");
    await phoneStartAnswers(page).nth(0).tap();
    await expect(half(page, "home")).toBeEnabled({ timeout: 30_000 });
    await phoneKey(page, "setScore").tap();
    for (const side of SIDES) await expectWhole(phoneSheet(page).getByText(`Games — ${match.name[side]}`, { exact: true }), `whose games: ${side}`);
    await twoNumbers(page, "Games", match, [6, 7], expectInside);
    await twoNumbers(page, "Tie-break points", match, [5, 7], expectInside);
    await expect(phonePad(page).locator('[data-role="phone-tally"]')).toContainText("0:1");
    await phoneGuardGone(page);

    await half(page, "home").tap();
    await expectWhole(half(page, "away").locator('[data-role="phone-serving"]'), "which side serves");
    await expectInside("the board");
    await expectFits(page, "the board");
    await expectInReach(page, "the board with long names", KEYS_IN_A_SET);
    await addDetail(page).tap();
    await answer(page, "winner").tap();
    for (const [index, person] of match.people.home.entries()) await expectWhole(answer(page, `scorer:${person}`).getByText(names.home[index]!, { exact: true }), "who won the point");
    await expectInside("who won the point");
    await phonePad(page).locator('[data-role="phone-follow-up-skip"]').tap();
    await expect(question(page), "Don't know closes it").toHaveCount(0);

    await phoneKey(page, "sanction").tap();
    for (const side of SIDES) await expectWhole(phoneOption(page, side), "whose violation");
    await expectInside("whose violation");
    await phoneOption(page, "away").tap();
    await phoneOption(page, "warning").tap();
    for (const [index, person] of match.people.away.entries()) await expectWhole(phonePerson(page, person).getByText(names.away[index]!, { exact: true }), "which of the two");
    await expectInside("which of the two");
    await phonePerson(page, match.people.away[1]!).tap();
    await expectInside("the violation's check");
    await phoneOption(page, "record").tap();
    await expect(card(page, "away")).toHaveText("Warning");
    await expectInside("a card on the board");
    await phoneGuardGone(page);
    await phoneKey(page, "gameAward").tap();
    await phoneOption(page, "home").tap();
    await expectInside("the award's check");
    await dismissPhoneSheet(page);
    await openPhoneDetails(page);
    await expectInside("the match details");
    await openPhoneActivity(page);
    await expectInside("the activity");
    await dismissPhoneSheet(page);

    await expect.poll(async () => types(await ledger(request, match.fixtureId)), { timeout: LANDS }).toEqual(["toss", "core.start", "set_summary", "point", "sanction"]);
    for (let game = 0; game < 6; game++) await post(request, match.fixtureId, "tennis.game.award", { winner: match.entrant.away });
    await expect(result(page)).toHaveText(`${match.name.away} won 6–7(5) 0–6`, { timeout: LANDS });
    await expectWhole(result(page), "who won");
    await expectInside("the match is over");
    await expectFits(page, "the match is over");
    console.log(`[phone-pad ${projectTag()}] long names: ${places.length} screens, 0 cut`);
    expect(places, "every screen was looked at").toHaveLength(13);
  });

  test("the fullest board: both halves, their figures and every key on the screen at once, and nothing on the pad scrolls", async ({ browser, request }) => {
    // The two sizes with 500 are phones with the bars of the browser shown, under the height where the points go beside the rest of the half.
    const sizes = [viewport(), ...[SHORT, { width: 320, height: 500 }, { width: 360, height: 500 }, MEDIUM_SHORT].filter(({ width }) => width === viewport().width)];
    test.setTimeout(budget(40 + 10 * sizes.length));
    // A match point at 5-4 in the third set of three, after two tie-breaks, with a violation on each side.
    const match = await seedMatch(request, `Phone tennis fit ${TAG}-${projectTag()}`, SINGLES);
    await post(request, match.fixtureId, "core.start", {});
    await post(request, match.fixtureId, "tennis.set_summary", { home: 7, away: 6, tb: { home: 7, away: 5 } });
    await post(request, match.fixtureId, "tennis.set_summary", { home: 6, away: 7, tb: { home: 3, away: 7 } });
    const paper = new Paper(false).set([7, 6], [7, 5]).set([6, 7], [3, 7]);
    for (const side of sides("HAHAHAHAH")) {
      await post(request, match.fixtureId, "tennis.game.award", { winner: match.entrant[side] });
      paper.game(side);
    }
    for (const side of sides("AHAHAHH")) {
      await post(request, match.fixtureId, "tennis.point", { by: match.entrant[side] });
      paper.point(side);
    }
    for (const side of SIDES) await post(request, match.fixtureId, "tennis.sanction", { by: match.entrant[side], level: "warning", person: match.people[side][0] });
    expect(paper.says, "premise: an advantage that is a match point, on the other's serve").toMatchObject({ points: ["AD", "40"], call: ["Match point", null], sets: [["7", "6"], ["6", "7"]] });

    let spots = 0;
    for (const size of sizes) {
      const where = `${size.width}x${size.height}`;
      const page = await courtside(browser, request, match.fixtureId, size);
      await expect(half(page, "home")).toBeEnabled({ timeout: 30_000 });
      expect(await said(page), where).toEqual(paper.says);
      for (const side of SIDES) await expect(card(page, side)).toBeVisible();
      await expectFits(page, where);
      spots += await expectInReach(page, where, KEYS_IN_A_SET);
      // The big figures share a half with everything else on it.
      const met = await board(page).evaluate((el) =>
        [...el.querySelectorAll("[data-half]")].flatMap((it) => {
          const a = it.querySelector('[data-role="phone-points"]')!.getBoundingClientRect();
          return [...it.querySelectorAll('[data-role="phone-half-names"], [data-role="phone-serving"], [data-role="phone-card"], [data-role="phone-period"], [data-role="phone-count"], [data-role="phone-call"] > span')]
            .filter((part) => { const b = part.getBoundingClientRect(); return b.width > 0 && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5; })
            .map((part) => part.getAttribute("data-role") ?? "phone-call");
        }),
      );
      expect(met, `${where}: the points lie over nothing`).toEqual([]);
      const [upper, lower] = [(await half(page, "home").boundingBox())!, (await half(page, "away").boundingBox())!];
      expect(Math.abs(upper.height - lower.height), "the halves are the same size").toBeLessThan(1);
      expect(upper.width, "and as wide as the screen but for its margins").toBeGreaterThan(size.width - 30);
      // The match point is played, and taken back before it leaves the phone.
      await half(page, "home").tap();
      await expect(result(page)).toHaveText(`${match.name.home} won 7–6(5) 6–7(3) 6–4`);
      await expectFits(page, `${where}, the match is over`);
      await undo(page).tap();
      await expect.poll(() => said(page), { message: `${where}, after Undo`, timeout: LANDS }).toEqual(paper.says);
    }
    expect((await ledger(request, match.fixtureId)).filter(({ type }) => type === "tennis.point"), "nothing of that went out").toHaveLength(7);
    console.log(`[phone-pad ${projectTag()}] tennis's fullest board fits at ${sizes.map(({ width, height }) => `${width}x${height}`).join(", ")}; ${spots} points of the halves and keys in reach`);
    expect(spots).toBe(6 * 9 * sizes.length);
  });

  test("every control the pad has at 1280 is a half, a key or behind a button of the bar here", async ({ browser, page, request }) => {
    only(320);
    test.setTimeout(budget(30));
    const match = await seedMatch(request, `Phone tennis controls ${TAG}`, SINGLES);
    const path = await fixturePath(request, match.fixtureId);
    const { cookies, origins } = await page.context().storageState();
    const desk = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState: { cookies, origins } });
    closeAfterTest(() => desk.close());
    const wide = await desk.newPage();
    const pad = wide.getByTestId("score-pad");
    const shown = (rows: Locator, attribute: string) => rows.evaluateAll((all, name) => all.filter((el) => (el as HTMLElement).offsetHeight > 0).map((el) => el.getAttribute(name)!), attribute);
    /** One key stands for the wide pad's two tiles: its sheet asks for the side. Any other tile has a key of its own id. A More tile would be missing
     *  here: the wide pad has one only while its list has something in it, and the phone has none. */
    const places: Record<string, string> = { "sanction-home": "sanction", "sanction-away": "sanction", "gameAward-home": "gameAward", "gameAward-away": "gameAward" };

    const report: string[] = [];
    const compare = async (state: string, expected: number) => {
      await wide.goto(path, { waitUntil: "load" });
      await expect(pad.locator('[data-role="v3-scorebug"]')).toBeVisible({ timeout: 30_000 });
      const tiles = await shown(pad.locator("[data-tile-id]"), "data-tile-id");
      const pointHalves = await pad.locator('[data-role="v3-scorebug"] .grid > button').count();
      const takesBack = await pad.locator('[data-role="v3-ribbon-undo"]').count();

      await page.goto(path, { waitUntil: "load" });
      await openPhonePad(page);
      await expect(board(page)).toBeVisible({ timeout: 30_000 });
      await phoneGuardGone(page);
      const keys = await shown(phonePad(page).locator("[data-key]"), "data-key");
      expect(tiles.filter((id) => !keys.includes(places[id] ?? id)), `${state}: not on the phone`).toEqual([]);
      expect(await board(page).locator("[data-half]:enabled").count(), `${state}: halves that take a tap`).toBe(pointHalves);
      if (takesBack > 0) expect(keys, state).toContain("undo");
      await openPhoneDetails(page);
      await expect(phoneSheet(page).locator('[data-role="v3-recording-chip"]'), `${state}: the recording level`).toHaveCount(await pad.locator('[data-role="v3-recording-chip"]').count());
      await openPhoneActivity(page);
      await expect(phoneSheet(page).locator('[data-role="v3-activity"]'), `${state}: the history`).toHaveCount(await wide.locator('[data-role="v3-activity"]').count());
      expect(tiles, `${state}: tiles of the wide pad`).toHaveLength(expected);
      report.push(`${state}: ${tiles.length} tiles, ${pointHalves} halves`);
    };
    await post(request, match.fixtureId, "core.start", {});
    // A violation and an awarded game for each side, the interruption, and the set score.
    await compare("before the first point", 6);
    await post(request, match.fixtureId, "tennis.point", { by: match.entrant.home });
    await compare("in a set", 5);
    for (const side of sides("HAHAHAHAHAHA")) await post(request, match.fixtureId, "tennis.game.award", { winner: match.entrant[side] });
    await compare("in a tie-break", 3);
    console.log(`[phone-pad controls, tennis] 0 missing: ${report.join("; ")}`);
    expect(report).toHaveLength(3);
  });
});

test("from 768 up tennis has no phone pad: the start and the pad are the page's own, and Set score asks for one number at a time", async ({ browser, page, request }) => {
  test.skip(PHONE(), "a phone has the phone pad");
  test.setTimeout(budget(8));
  const match = await seedMatch(request, `Tablet tennis ${TAG}-${projectTag()}`, SINGLES);
  const link = await courtside(browser, request, match.fixtureId);
  await expect(link.getByTestId("score-start-match")).toBeVisible({ timeout: 30_000 });
  await expect(phonePad(link)).toHaveCount(0);
  await post(request, match.fixtureId, "core.start", {});
  await link.reload({ waitUntil: "load" });
  await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
  for (const where of [link, page]) {
    expect(isPhoneWidth(where)).toBe(false);
    await expect(where.locator('[data-role="pad-v3"] [data-role="v3-scorebug"] .grid > button')).toHaveCount(2, { timeout: 30_000 });
    await expect(where.locator('[data-role="pad-v3"] [data-tile-id="setScore"]')).toBeVisible();
    await expect(phonePad(where)).toHaveCount(0);
    await expect(phoneDoor(where)).toHaveCount(0);
    await expectNoHorizontalScroll(where);
  }
  await link.locator('[data-tile-id="setScore"]').tap();
  const sheet = link.locator('[data-role="v3-sheet"]');
  for (const [title, value] of [[`Games — ${match.name.home}`, 7], [`Games — ${match.name.away}`, 6], [`Tie-break points — ${match.name.home}`, 7], [`Tie-break points — ${match.name.away}`, 5]] as const) {
    const field = sheet.getByRole("spinbutton");
    await expect(field).toHaveCount(1);
    await expect(field).toHaveAccessibleName(title);
    await field.fill(String(value));
    await sheet.getByTestId("pad-sheet-confirm").tap();
  }
  await expect.poll(async () => (await ledger(request, match.fixtureId)).at(-1), { timeout: LANDS }).toMatchObject({ type: "tennis.set_summary", payload: { home: 7, away: 6, tb: { home: 7, away: 5 } } });
});
