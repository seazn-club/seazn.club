import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, fixturePath, overflowingIn, seedRosteredFixture, TAG } from "../helpers";
import {
  closePhonePad,
  dismissPhoneSheet,
  isPhoneWidth,
  openPhoneActivity,
  openPhoneDetails,
  openPhoneMore,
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
  type KeyBox,
} from "../helpers/phone-pad";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";
import { HUMAN_FASTEST_REPEAT_MS } from "../../src/components/v2/scorepad/use-pad-pipeline";
import { DEFAULT_SPORT_PALETTE, SPORT_PALETTES } from "../../src/components/v2/scorepad/v3/sport-theme";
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
  rulesOf,
  SHORT,
  viewport,
  type Entry,
} from "./_phone-pad-kit";
import { expectDisplayFace, expectPainted, projectTag } from "./_shared";

// The phone layout of the scoring pad with badminton: two halves, each of them the button that gives its side the rally
// (docs/superpowers/specs/2026-12-21-phone-pad-app-layout-design.md, section 7). phone-pad-cricket.spec.ts has the innings board.
// What the board says is worked out here from the BWF laws, never read from the pad or the engine.
// Badminton only: it is the one sport with two halves on its phone board today.

type Side = "home" | "away";
const SIDES: readonly Side[] = ["home", "away"];
const other = (side: Side): Side => (side === "home" ? "away" : "home");

const BOARD = { ...DEFAULT_SPORT_PALETTE, ...SPORT_PALETTES.badminton };

interface Match {
  fixtureId: string;
  divisionId: string;
  /** What the match calls each side: on the sanction keys, and in the result. */
  name: Record<Side, string>;
  entrant: Record<Side, string>;
  /** The people of each side, in the order of their lineup, and their names. */
  people: Record<Side, string[]>;
  names: Record<Side, string[]>;
}

const SINGLES: Record<Side, string[]> = { home: ["Priya Raman"], away: ["Sophie Clarke"] };
const DOUBLES: Record<Side, string[]> = { home: ["Priya Raman", "Anita Desai"], away: ["Sophie Clarke", "Hannah Boyd"] };

async function seedMatch(request: APIRequestContext, label: string, names: Record<Side, string[]>, variantKey: "bwf-3x15" | "short"): Promise<Match> {
  const slots = (side: Side) => names[side].map((fullName, index) => ({ fullName, ...(names[side].length > 1 ? { pairOrder: index + 1 } : {}) }));
  const seeded = await seedRosteredFixture(request, { label, sportKey: "badminton", variantKey, entrantKind: names.home.length > 1 ? "pair" : "individual", home: slots("home"), away: slots("away") });
  const ids = (side: Side) => names[side].map((name) => seeded.personIds[name]!);
  return {
    fixtureId: seeded.fixtureId,
    divisionId: seeded.divisionId,
    // What the page calls an entry of people: their names, whatever the entry itself was named.
    name: { home: names.home.join(" / "), away: names.away.join(" / ") },
    entrant: { home: seeded.homeEntrantId, away: seeded.awayEntrantId },
    people: { home: ids("home"), away: ids("away") },
    names,
  };
}

const board = (page: Page): Locator => phonePad(page).locator('[data-role="phone-board"]');
const points = (page: Page, side: Side): Locator => half(page, side).locator('[data-role="phone-points"]');
const SANCTION: Record<Side, string> = { home: "sanction-home", away: "sanction-away" };
const KEYS = [SANCTION.home, SANCTION.away, "setScore"];
/** Once a game has a rally in it, it takes no Set score. */
const KEYS_IN_A_GAME = [SANCTION.home, SANCTION.away];

/** Everything the board says about the score, from one reading of the page. */
interface Said {
  line: string;
  tally: string;
  points: [string, string];
  games: [string[], string[]];
  serving: [string | null, string | null];
}
const said = (page: Page): Promise<Said> =>
  phonePad(page).evaluate((pad) => {
    const text = (el: Element | null | undefined) => el?.textContent ?? null;
    const halves = ["home", "away"].map((side) => pad.querySelector(`[data-half="${side}"]`)!);
    const both = <T,>(read: (el: Element) => T) => halves.map(read) as [T, T];
    return {
      line: [...pad.querySelectorAll('[data-role="phone-board"] p:first-of-type > span')].map(text).join(" | "),
      tally: text(pad.querySelector('[data-role="phone-tally"]')?.lastChild as Element | null) ?? "",
      points: both((el) => text(el.querySelector('[data-role="phone-points"]')) ?? ""),
      games: both((el) => [...el.querySelectorAll('[data-role="phone-period"]')].map((box) => text(box) ?? "")),
      serving: both((el) => text(el.querySelector('[data-role="phone-serving"]'))),
    };
  });

/**
 * A scorer's own paper, kept beside the pad. From the Laws of Badminton: a game is won at the target by two clear points, and at the
 * cap by one; the side that wins a rally serves next, and the side that won a game serves first in the next (Law 7); an even score
 * serves from the right court and an odd one from the left (Laws 10 and 11); the interval is when a side first has half the target,
 * rounded up (Law 16).
 */
class Paper {
  private games: [number, number][] = [[0, 0]];
  private server: Side | null = null;
  constructor(private readonly target: number, private readonly cap: number) {}
  private static readonly AT: Record<Side, 0 | 1> = { home: 0, away: 1 };
  private get now(): [number, number] {
    return this.games.at(-1)!;
  }
  private won([a, b]: [number, number]): boolean {
    const high = Math.max(a, b);
    return (high >= this.target && Math.abs(a - b) >= 2) || high === this.cap;
  }
  get finished(): [number, number][] {
    return this.games.filter((game) => this.won(game));
  }
  get over(): boolean {
    return SIDES.some((side) => this.gamesOf(side) === 2);
  }
  gamesOf(side: Side): number {
    return this.finished.filter((game) => game[Paper.AT[side]] > game[Paper.AT[other(side)]]).length;
  }
  copy(): Paper {
    const same = new Paper(this.target, this.cap);
    same.games = this.games.map(([a, b]) => [a, b]);
    same.server = this.server;
    return same;
  }
  rally(side: Side): this {
    if (this.won(this.now)) this.games.push([0, 0]);
    this.now[Paper.AT[side]]++;
    this.server = side;
    return this;
  }
  /** What the pad has to say now. */
  get says(): Said {
    const between = this.won(this.now) && !this.over;
    const [a, b] = between ? [0, 0] : this.now;
    const game = this.games.length + (between ? 1 : 0);
    const mark = Math.ceil(this.target / 2);
    const high = Math.max(a, b);
    const justReached = high === mark && a !== b && (a === mark ? "home" : "away") === this.server;
    const level = a === b && a >= this.target - 1;
    const right = this.over ? "" : high < mark ? `Interval at ${mark}` : justReached ? "Interval" : level ? (a === this.cap - 1 ? "Golden point" : "Setting") : "";
    const shown = this.over ? this.finished.slice(0, -1) : this.finished;
    const court = (score: number) => (score % 2 === 0 ? "Serving, right" : "Serving, left");
    return {
      line: [`Game ${game} of 3`, ...(right === "" ? [] : [right])].join(" | "),
      tally: `${this.gamesOf("home")}:${this.gamesOf("away")}`,
      points: [String(a), String(b)],
      games: [shown.map(([x]) => String(x)), shown.map(([, y]) => String(y))],
      serving: [this.server === "home" && !this.over ? court(a) : null, this.server === "away" && !this.over ? court(b) : null],
    };
  }
}

/** Where both halves, Undo and the row of keys are. The keys in the row share its width, so they are wider while one is away. */
const boxes = (page: Page): Promise<KeyBox[]> =>
  phonePad(page)
    .locator('[data-half], [data-role="phone-last"] [data-key], [data-role="phone-key-row"]')
    .evaluateAll((all) =>
      all.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { id: el.getAttribute("data-half") ?? el.getAttribute("data-key") ?? "row", x, y, width, height };
      }),
    );

/** Nine taps a side, near every edge and in the middle, would all give that side the point; and every key is a finger wide and high. */
async function expectInReach(page: Page, where: string, keys = KEYS): Promise<number> {
  await phoneGuardGone(page);
  const found = await phonePad(page)
    .locator('[data-half], [data-role="phone-last"] [data-key], [data-role="phone-keys"] [data-key]')
    .evaluateAll((all) =>
      all.map((el) => {
        const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
        const xs = [left + 12, (left + right) / 2, right - 12];
        const ys = [top + 8, (top + bottom) / 2, bottom - 8];
        const missed = ys.flatMap((y) => xs.filter((x) => document.elementFromPoint(x, y)?.closest("button") !== el));
        return { id: el.getAttribute("data-half") ?? el.getAttribute("data-key"), small: width < 44 || height < 44, missed: missed.length };
      }),
    );
  expect(found.map(({ id }) => id), where).toEqual(["home", "away", "undo", ...keys]);
  expect(found.filter(({ small, missed }) => small || missed > 0), where).toEqual([]);
  return found.length * 9;
}

/** The board and the keys are all on the screen at once: nothing in the pad scrolls, and nothing is past an edge. */
async function expectFits(page: Page, where: string): Promise<void> {
  await expectNoScroll(page, where);
  const at = await board(page).evaluate((el) => {
    const pad = el.closest('[data-role="phone-pad"]')!;
    const frame = el.parentElement!;
    const outside = [...pad.querySelectorAll("[data-half], [data-half] *, [data-key], [data-role='phone-result']")].filter((part) => {
      const r = part.getBoundingClientRect();
      if (r.width === 0 || part.classList.contains("sr-only")) return false;
      return r.left < -0.5 || r.right > window.innerWidth + 0.5 || r.top < -0.5 || r.bottom > window.innerHeight + 0.5;
    });
    // A half is a box with its own edges: its figures and its games may not run over them.
    const over = [...pad.querySelectorAll<HTMLElement>("[data-half]")].flatMap((it) => {
      const box = it.getBoundingClientRect();
      return [...it.querySelectorAll('[data-role="phone-points"], [data-role="phone-period"], [data-role="phone-serving"]')]
        .filter((part) => { const r = part.getBoundingClientRect(); return r.left < box.left || r.right > box.right + 0.5 || r.bottom > box.bottom + 0.5; })
        .map((part) => part.getAttribute("data-role"));
    });
    return { scrolls: frame.scrollHeight - frame.clientHeight, outside: outside.map((part) => part.outerHTML.slice(0, 80)), over };
  });
  expect(at, where).toEqual({ scrolls: 0, outside: [], over: [] });
}

const types = (entries: readonly Entry[]): string[] => entries.map(({ type }) => type.replace("badminton.", ""));
const rallies = (entries: readonly Entry[]): Entry[] => entries.filter(({ type }) => type === "badminton.rally");

/** What the wide pad has on the page and the phone behind a button of the bar: how many there are, with that sheet open. */
const inDetails = async (page: Page): Promise<number> => {
  await openPhoneDetails(page);
  return phoneSheet(page).locator('[data-role="v3-recording-chip"]').count();
};
const inActivity = async (page: Page): Promise<number> => {
  await openPhoneActivity(page);
  return phoneSheet(page).locator('[data-role="v3-activity"]').count();
};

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
      // The first game is 15-4, the second 15-1: both sides serve from both courts, and the lead changes hands.
      const FIRST = "HHAAAHHHHHAHHHHHHHH";
      const SECOND = "AHHHHHHHHHHHHHHH";
      test.setTimeout(budget(FIRST.length + SECOND.length + 12));
      const match = await seedMatch(request, `Phone singles ${where} ${TAG}`, SINGLES, "bwf-3x15");
      const page = await courtside(browser, request, match.fixtureId, size);
      const rows = () => ledger(request, match.fixtureId);

      await expect(phoneStart(page)).toBeVisible({ timeout: 30_000 });
      await expectNoScroll(page, "the start screen");
      const { bestOf, setTo, cap } = await rulesOf<{ bestOf: number; setTo: number; cap: number }>(request, match.divisionId);
      await expect(phoneRules(page)).toHaveText(`Best of ${bestOf}, ${setTo} points (cap ${cap})`);
      await phoneStart(page).tap();
      await expect(phoneStartAnswers(page), "badminton asks nothing before it starts").toHaveCount(0);
      await expect(half(page, "home")).toBeEnabled({ timeout: 30_000 });
      expect(types(await rows())).toEqual(["core.start"]);

      let paper = new Paper(15, 21);
      let checked = 0;
      const agrees = async (when: string) => {
        await expect.poll(() => said(page), { message: `${where}, ${when}`, timeout: LANDS_MS }).toEqual(paper.says);
        checked++;
      };
      await agrees("before the first rally");
      await expect(phoneKey(page, "setScore"), "a whole game can be entered while it has no rally").toBeEnabled();
      await expect(undo(page), "a start is not this scorer's to take back").toBeDisabled();
      await expectInReach(page, "before the first rally");
      await expectFits(page, "before the first rally");
      await expectPainted(phonePad(page), "background-color", BOARD.board, "the pad's ground");
      await expectPainted(points(page, "home"), "color", BOARD.led, "the points");
      await expectDisplayFace(points(page, "home"), "the points");
      const stay = keysThatStay(page, boxes);
      await stay.look("before the first rally");

      let sent = 1;
      /** One rally: the board is right at once, nothing on the pad moves, and the next tap is one a person could make. */
      const rally = async (side: Side) => {
        await half(page, side).tap();
        paper.rally(side);
        sent++;
        await agrees(`rally ${sent - 1}`);
        if (!paper.over) await stay.look(`after rally ${sent - 1}`);
        await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
      };
      const sides = (letters: string): Side[] => [...letters].map((letter) => (letter === "H" ? "home" : "away"));

      for (const [index, side] of sides(FIRST).entries()) {
        if (index === 5) {
          // In the middle of the game, 2-3: a warning to the away player. It costs nothing, and she still serves.
          await expect(phoneKey(page, "setScore"), "not in the middle of a game").toHaveCount(0);
          const row = phonePad(page).locator('[data-role="phone-key-row"]');
          await expect(row.getByRole("button"), "the two that are left share its width").toHaveCount(2);
          expect(
            await row.evaluate((el) => {
              const [first, last] = [el.firstElementChild!, el.lastElementChild!].map((key) => key.getBoundingClientRect());
              const { left, right } = el.getBoundingClientRect();
              return { left: Math.round(first!.left - left), right: Math.round(right - last!.right), widths: Math.round(first!.width - last!.width) };
            }),
            "from one edge to the other, in two equal parts",
          ).toEqual({ left: 0, right: 0, widths: 0 });
          await phoneKey(page, SANCTION.away).tap();
          await stay.look("under the sanction sheet");
          await expect(phoneSheet(page)).toHaveAttribute("aria-label", `Sanction ${match.name.away}`);
          for (const covered of SIDES) await expect(half(page, covered), "a half under a sheet takes no taps").toBeDisabled();
          await expectNoScroll(page, "the sanction sheet");
          await phoneOption(page, "warning").tap();
          sent++;
          await expect(phoneSheet(page)).toHaveCount(0);
          await expect(half(page, "away").locator('[data-role="phone-card"]')).toHaveText("Warning");
          await expect(half(page, "home").locator('[data-role="phone-card"]')).toHaveCount(0);
          await agrees("after the warning");
          await expect.poll(async () => (await rows()).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "badminton.sanction", payload: { by: match.entrant.away, level: "warning", person: match.people.away[0] } });
          await phoneGuardGone(page);
          await stay.look("after the warning");
        }
        // One rally short of the game: this is where Undo has to come back to.
        if (index === FIRST.length - 1) {
          const before = paper.copy();
          await rally(side);
          expect(paper.says.tally, "premise: the game is won").toBe("1:0");
          await expect(phoneKey(page, "setScore"), "the next game has no rally yet").toBeEnabled();
          await expect.poll(async () => (await rows()).length, { timeout: LANDS_MS }).toBe(sent);
          const won = (await rows()).at(-1)!;
          await undo(page).tap();
          sent++;
          paper = before;
          await agrees("Undo of the point that won the game");
          await expect.poll(async () => (await rows()).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "core.void", payload: { event_id: won.id } });
        }
        await rally(side);
      }
      expect(paper.says, "premise: between two games").toMatchObject({ line: "Game 2 of 3 | Interval at 8", tally: "1:0", points: ["0", "0"], games: [["15"], ["4"]], serving: ["Serving, right", null] });
      await expectInReach(page, "between the games");
      await expectFits(page, "between the games");

      const last = paper.copy();
      for (const side of sides(SECOND).slice(0, -1)) last.rally(side);
      for (const side of sides(SECOND)) await rally(side);

      /** The match is over: who won, nothing left to tap but Undo. */
      const isOver = async () => {
        await expect(phonePad(page).locator('[data-role="phone-result"]')).toHaveText(`${match.name.home} won`);
        for (const side of SIDES) await expect(half(page, side)).toBeDisabled();
        await expect(phoneKeys(page)).toHaveCount(0);
        await expect(undo(page)).toBeEnabled();
        await expectFits(page, "the match is over");
      };
      expect(paper.says, "premise: the match is won").toMatchObject({ tally: "2:0", points: ["15", "1"], games: [["15"], ["4"]] });
      await isOver();
      await expect.poll(async () => (await rows()).length, { timeout: LANDS_MS }).toBe(sent);
      const winning = (await rows()).at(-1)!;

      // Undo of the winning point: the match goes on, one rally before its end, and the pad is where it was.
      await undo(page).tap();
      sent++;
      paper = last;
      await agrees("Undo of the winning point");
      await expect.poll(async () => (await rows()).at(-1), { timeout: LANDS_MS }).toMatchObject({ type: "core.void", payload: { event_id: winning.id } });
      await expect(phonePad(page).locator('[data-role="phone-result"]')).toHaveCount(0);
      await stay.look("after Undo of the winning point");
      await expectInReach(page, "after Undo of the winning point", KEYS_IN_A_GAME);
      await rally("home");
      await isOver();
      await expect.poll(async () => (await rows()).length, { timeout: LANDS_MS }).toBe(sent);

      // What was sent, whole: who won each rally, who is credited, and who served it. Nobody can say who served the first.
      const all = await rows();
      const played = sides(FIRST + SECOND);
      const taken = [FIRST.length - 1, FIRST.length + SECOND.length - 1];
      const twice = played.flatMap((side, index) => (taken.includes(index) ? [index, index] : [index]));
      expect(rallies(all).map(({ payload }) => payload)).toEqual(
        twice.map((index) => ({
          wonBy: match.entrant[played[index]!],
          scorer: match.people[played[index]!][0],
          ...(index === 0 ? {} : { server: match.people[played[index - 1]!][0] }),
        })),
      );
      expect(types(all).filter((type) => type !== "rally")).toEqual(["core.start", "sanction", "core.void", "core.void"]);
      console.log(`[phone-pad ${projectTag()} ${where}] ${checked} boards agree with the scorer's paper, ${twice.length} rallies sent`);
      stay.verdict(where);
    });
  }

  test("doubles on the organiser's page: who won the point, a warning, a game undone, and the last point of a match another phone scored", async ({ page, request }) => {
    // This phone's own entries, and the 27 another phone makes while it looks on.
    test.setTimeout(budget(34 + 27) + 2 * HOLD_MS);
    const match = await seedMatch(request, `Phone doubles ${TAG}-${projectTag()}`, DOUBLES, "short");
    await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
    await expect(phoneDoor(page)).toHaveText("Start match", { timeout: 30_000 });
    await expectNoHorizontalScroll(page);
    await openPhonePad(page);
    await phoneStart(page).click();
    await expect(half(page, "home")).toBeEnabled({ timeout: 30_000 });
    const rows = () => ledger(request, match.fixtureId);
    /** A pair's point waits on the phone for its detail; the next tap, or the pause's end, sends it. */
    const LANDS = HOLD_MS + LANDS_MS;

    let paper = new Paper(11, 15);
    const agrees = (when: string) => expect.poll(() => said(page), { message: when, timeout: LANDS }).toEqual(paper.says);
    await agrees("before the first rally");
    for (const side of SIDES) await expect(half(page, side).locator('[data-role="phone-half-names"]')).toHaveText(match.names[side].join(" / "));
    const stay = keysThatStay(page, boxes);
    await stay.look("before the first rally");
    const rally = async (side: Side) => {
      await half(page, side).click();
      paper.rally(side);
      await agrees(`a point for ${side}`);
      await stay.look(`after a point for ${side}`);
      await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
    };
    const detail = phonePad(page).locator('[data-role="phone-add-detail"]');

    // The first point: the second partner won it. The board never asks; the button beside Undo does.
    await rally("home");
    await expect(phoneSheet(page), "a point opens nothing by itself").toHaveCount(0);
    await detail.click();
    await expect(phoneSheet(page)).toContainText("Which player won it?");
    await expectNoScroll(page, "the detail sheet");
    await expect(phoneSheet(page).getByRole("button", { name: match.names.away[0]!, exact: true }), "only the pair that won it").toHaveCount(0);
    await phoneSheet(page).getByRole("button", { name: match.names.home[1]!, exact: true }).click();
    await phoneSheet(page).getByRole("button", { name: "Send now", exact: true }).click();
    await expect(phoneSheet(page)).toHaveCount(0);
    await expect.poll(async () => rallies(await rows()).map(({ payload }) => payload), { timeout: LANDS }).toEqual([{ wonBy: match.entrant.home, scorer: match.people.home[1] }]);
    await phoneGuardGone(page);

    // Four more, and then a warning, to one of the two.
    for (const side of ["home", "away", "home", "home"] as const) await rally(side);
    await phoneKey(page, SANCTION.home).click();
    await phoneOption(page, "warning").click();
    await expect(phoneSheet(page)).toContainText("Who?");
    await expect(phoneSheet(page).locator("[data-candidate-id]")).toHaveCount(2);
    await expectNoScroll(page, "who the warning is for");
    await phonePerson(page, match.people.home[1]!).click();
    await expect(phoneSheet(page)).toHaveCount(0);
    await expect(half(page, "home").locator('[data-role="phone-card"]')).toHaveText("Warning");
    await agrees("after the warning");
    await expect.poll(async () => (await rows()).at(-1), { timeout: LANDS }).toMatchObject({ type: "badminton.sanction", payload: { by: match.entrant.home, level: "warning", person: match.people.home[1] } });

    // To the end of the game, 11-1. Undo while its last point still waits on the phone: it was never sent, so nothing is.
    for (let point = 4; point < 10; point++) await rally("home");
    const before = paper.copy();
    await rally("home");
    expect(paper.says, "premise: the game is won").toMatchObject({ tally: "1:0", points: ["0", "0"], games: [["11"], ["1"]] });
    await expect(detail, "premise: the point is still on the phone").toBeVisible();
    await undo(page).click();
    paper = before.copy();
    await agrees("Undo of a point that was not sent");
    await expect.poll(async () => rallies(await rows()).length, { timeout: LANDS }).toBe(11);
    // And once it has been sent, Undo is an entry of its own.
    await rally("home");
    await expect.poll(async () => rallies(await rows()).length, { timeout: LANDS }).toBe(12);
    const won = (await rows()).at(-1)!;
    await undo(page).click();
    paper = before.copy();
    await agrees("Undo of the point that won the game");
    await expect.poll(async () => (await rows()).at(-1), { timeout: LANDS }).toMatchObject({ type: "core.void", payload: { event_id: won.id } });
    await rally("home");
    await expect.poll(async () => rallies(await rows()).length, { timeout: LANDS }).toBe(13);

    // Another phone scores most of the second game, up to 13-14. This pad follows, and cannot take back what is not its own.
    const elsewhere: Side[] = [...Array.from({ length: 10 }, () => SIDES).flat(), "away", "home", "home", "away", "away", "home", "away"];
    for (const side of elsewhere) {
      await post(request, match.fixtureId, "badminton.rally", { wonBy: match.entrant[side] });
      paper.rally(side);
    }
    expect(paper.says.points, "premise: one rally from the end of it, past the setting").toEqual(["13", "14"]);
    await agrees("another phone's rallies");
    await expect(undo(page)).toBeDisabled();
    await rally("home");
    expect(paper.says.line, "premise: the cap is one point away").toBe("Game 2 of 3 | Golden point");
    const last = paper.copy();
    await half(page, "home").click();
    paper.rally("home");
    const isOver = async () => {
      await agrees("the match is over");
      await expect(phonePad(page).locator('[data-role="phone-result"]')).toHaveText(`${match.name.home} won`);
      for (const side of SIDES) await expect(half(page, side)).toBeDisabled();
      await expect(undo(page)).toBeEnabled();
      await expectFits(page, "the match is over");
    };
    expect(paper.says, "premise: 15-14 wins at the cap").toMatchObject({ tally: "2:0", points: ["15", "14"], games: [["11"], ["1"]] });
    await isOver();
    await undo(page).click();
    paper = last;
    await agrees("Undo of the winning point");
    await expect(phonePad(page).locator('[data-role="phone-result"]')).toHaveCount(0);
    await expectInReach(page, "after Undo of the winning point", KEYS_IN_A_GAME);
    await phoneGuardGone(page);
    await half(page, "home").click();
    paper.rally("home");
    await isOver();
    stay.verdict("doubles");

    // The page behind it says the same.
    await closePhonePad(page);
    await expect(phoneDoor(page)).toHaveText("View score", { timeout: LANDS });
    await expectNoHorizontalScroll(page);
  });

  test("two fast taps on a half are two points; the second tap of a double on a sheet that closes is none", async ({ browser, request }) => {
    test.setTimeout(budget(16));
    const match = await seedMatch(request, `Phone taps ${TAG}-${projectTag()}`, SINGLES, "bwf-3x15");
    await post(request, match.fixtureId, "core.start", {});
    const page = await courtside(browser, request, match.fixtureId);
    await expect(half(page, "home")).toBeEnabled({ timeout: 30_000 });
    await phoneGuardGone(page);
    const winners = async () => rallies(await ledger(request, match.fixtureId)).map(({ payload }) => (payload.wonBy === match.entrant.home ? "home" : "away"));
    const middle = async (what: Locator) => {
      const { x, y, width, height } = (await what.boundingBox())!;
      return [x + width / 2, y + height / 2] as const;
    };

    // As fast as a person means it. From the second on each is the same entry as the one before: same winner, same server.
    const upper = await middle(half(page, "home"));
    for (let tap = 0; tap < 4; tap++) {
      if (tap > 0) await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
      await page.touchscreen.tap(...upper);
    }
    await expect(points(page, "home")).toHaveText("4");
    await expect.poll(winners, { timeout: LANDS_MS }).toEqual(Array<Side>(4).fill("home"));
    // One for each side with nothing between them. The first of the two is again the entry of the last tap, so it waits as a person does.
    const lower = await middle(half(page, "away"));
    await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
    await page.touchscreen.tap(...upper);
    await page.touchscreen.tap(...lower);
    const five: Side[] = [...Array<Side>(5).fill("home"), "away"];
    await expect.poll(winners, { timeout: LANDS_MS }).toEqual(five);
    await expect(phonePad(page).locator('[data-role="v3-rejection"]')).toHaveCount(0);

    /** What a tap there gives once no sheet is open. */
    const under = ([x, y]: readonly [number, number]) => page.evaluate(([px, py]) => document.elementFromPoint(px!, py!)?.closest("[data-half]")?.getAttribute("data-half") ?? null, [x, y]);
    const cards = async () => (await ledger(request, match.fixtureId)).filter(({ type }) => type === "badminton.sanction").length;
    const doubleTap = async (spot: readonly [number, number], what: string) => {
      await page.touchscreen.tap(...spot);
      await page.touchscreen.tap(...spot);
      await expect(phoneSheet(page), what).toHaveCount(0);
      await phoneGuardGone(page);
      expect(await under(spot), `premise: a half lies where ${what} was tapped`).not.toBeNull();
    };

    // Beside the sheet, which closes it.
    await phoneKey(page, SANCTION.home).tap();
    await phoneGuardGone(page);
    const sheet = (await phoneSheet(page).boundingBox())!;
    const bar = (await phonePad(page).locator('[data-role="phone-sheet-outside"]').boundingBox())!;
    expect(sheet.y - bar.y, "premise: there is room to tap beside the sheet").toBeGreaterThan(60);
    await doubleTap([upper[0], (bar.y + 40 + sheet.y) / 2], "beside the sheet");

    // The answer that closes it: one warning, and no point.
    await phoneKey(page, SANCTION.home).tap();
    await phoneGuardGone(page);
    await doubleTap(await middle(phoneOption(page, "warning")), "the answer");

    // The board shows a point the moment it is tapped. Read before the next one, which is the away side's too: on its own a point
    // nobody meant would make the list below.
    await expect(points(page, "home"), "neither double tap gave a point").toHaveText("5");
    await expect(points(page, "away"), "neither double tap gave a point").toHaveText("1");

    // The halves are only shut for that moment. The pad sends in order, so once this point is in, all that came before it is too: a
    // second warning, say.
    await page.touchscreen.tap(...lower);
    await expect.poll(winners, { message: "the halves take points again", timeout: LANDS_MS }).toEqual([...five, "away"]);
    expect(await cards(), "one warning").toBe(1);
  });

  test("a pair with names of 43 characters: whole where one is picked, and nothing runs off the screen anywhere", async ({ browser, request }) => {
    test.setTimeout(budget(16));
    const LONG = 43;
    const people = (starts: string[]) => starts.map((start) => `${start} `.padEnd(LONG, "Featherstonehaugh Konstantinopoulos Marr"));
    const names = { home: people(["Alexandria", "Bernadette"]), away: people(["Dominiquea", "Evangeline"]) };
    for (const name of [...names.home, ...names.away]) expect(name, "premise: a long name").toHaveLength(LONG);
    const match = await seedMatch(request, `Phone long names ${TAG}-${projectTag()}`, names, "short");
    const page = await courtside(browser, request, match.fixtureId);

    let places = 0;
    const expectInside = async (where: string) => {
      places++;
      await expectNoScroll(page, where);
      const { clipped } = await overflowingIn(page, '[data-role="phone-pad"]', "*", `${where}: no pad`);
      expect(clipped, where).toEqual([]);
    };
    /** Every letter of a name is on the screen: no ellipsis and no cut line. */
    const expectWhole = async (name: Locator, where: string) => {
      await expect(name, where).toBeVisible();
      expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), where).toBe(true);
    };

    await expect(phoneStart(page)).toBeVisible({ timeout: 30_000 });
    const heading = phonePad(page).getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(`${match.name.home} vs ${match.name.away}`, { useInnerText: true });
    await expectWhole(heading, "both sides on the start screen");
    await expectInside("the start screen");
    await phoneStart(page).tap();
    await expect(half(page, "home")).toBeEnabled({ timeout: 30_000 });
    await half(page, "home").tap();
    await expect(half(page, "home").locator('[data-role="phone-serving"]')).toBeVisible();
    // On a half a name gives way to the serve, which is never cut, and each partner keeps a line.
    await expectWhole(half(page, "home").locator('[data-role="phone-serving"]'), "who serves");
    for (const side of SIDES) {
      const lines = half(page, side).locator('[data-role="phone-half-names"] > span');
      await expect(lines).toHaveCount(2);
      const [one, two] = [(await lines.nth(0).boundingBox())!, (await lines.nth(1).boundingBox())!];
      expect(two.y, `${side}: a line each`).toBeGreaterThanOrEqual(one.y + one.height - 0.5);
    }
    await expectInside("the board");
    await expectFits(page, "the board");
    await expectInReach(page, "the board with long names", KEYS_IN_A_GAME);

    await phonePad(page).locator('[data-role="phone-add-detail"]').tap();
    for (const name of names.home) await expectWhole(phoneSheet(page).getByRole("button", { name, exact: true }), "who won it");
    await expectInside("the detail sheet");
    await dismissPhoneSheet(page);
    await phoneKey(page, SANCTION.home).tap();
    await expect(phoneSheet(page), "all of the name is read out").toHaveAttribute("aria-label", `Sanction ${match.name.home}`);
    await expectInside("the sanction sheet");
    await phoneOption(page, "warning").tap();
    for (const [index, person] of match.people.home.entries()) await expectWhole(phonePerson(page, person).getByText(names.home[index]!, { exact: true }), "who the warning is for");
    await expectInside("who the warning is for");
    await phonePerson(page, match.people.home[0]!).tap();
    await expect(half(page, "home").locator('[data-role="phone-card"]')).toHaveText("Warning");
    await openPhoneDetails(page);
    await expectInside("the match details");
    await openPhoneActivity(page);
    await expectInside("the activity");
    await dismissPhoneSheet(page);

    // Three games as two numbers each, on this phone. Undo first: Set score is for a game with no rally in it.
    await expect.poll(async () => types(await ledger(request, match.fixtureId)), { timeout: HOLD_MS + LANDS_MS }).toEqual(["core.start", "rally", "sanction"]);
    await undo(page).tap();
    await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
    await undo(page).tap();
    await expect(points(page, "home")).toHaveText("0");
    await expect.poll(async () => types(await ledger(request, match.fixtureId)).slice(3), { timeout: LANDS_MS }).toEqual(["core.void", "core.void"]);
    const setScore = async (home: number, away: number, look = false) => {
      await phoneKey(page, "setScore").tap();
      for (const value of [home, away]) {
        const field = phoneSheet(page).getByRole("spinbutton");
        await expect(async () => {
          await field.fill(String(value));
          await expect(field).toHaveValue(String(value), { timeout: 1_000 });
        }).toPass({ timeout: LANDS_MS });
        if (look) await expectInside("the Set score sheet");
        await phoneSheet(page).getByTestId("pad-sheet-confirm").tap();
      }
      await expect(phoneSheet(page)).toHaveCount(0);
    };
    await setScore(11, 9, true);
    await expect(phonePad(page).locator('[data-role="phone-tally"]')).toContainText("1:0");
    await setScore(13, 15);
    await expect(phonePad(page).locator('[data-role="phone-tally"]')).toContainText("1:1");
    await expectInside("two games played");
    await setScore(15, 14);
    await expect(phonePad(page).locator('[data-role="phone-result"]')).toHaveText(`${match.name.home} won`, { timeout: LANDS_MS });
    await expectWhole(phonePad(page).locator('[data-role="phone-result"]'), "who won");
    await expectInside("the match is over");
    await expectFits(page, "the match is over");
    expect(places, "every screen was looked at").toBe(11);
    // The board shows the last one at once; it is sent after the pad's hold.
    await expect.poll(async () => (await ledger(request, match.fixtureId)).filter(({ type }) => type === "badminton.game.summary").map(({ payload }) => payload), { timeout: LANDS_MS }).toEqual([{ home: 11, away: 9 }, { home: 13, away: 15 }, { home: 15, away: 14 }]);
  });

  test("the fullest board: both halves, their figures and every key on the screen at once, and nothing on the pad scrolls", async ({ browser, request }) => {
    const sizes = [viewport(), ...[SHORT, MEDIUM_SHORT].filter(({ width }) => width === viewport().width)];
    // A deciding game, level one point from its end, with a warning on each side.
    const LEVEL = 10;
    test.setTimeout(budget(2 * LEVEL + 6 * sizes.length));
    const match = await seedMatch(request, `Phone fit ${TAG}-${projectTag()}`, DOUBLES, "short");
    await post(request, match.fixtureId, "core.start", {});
    await post(request, match.fixtureId, "badminton.game.summary", { home: 15, away: 14 });
    await post(request, match.fixtureId, "badminton.game.summary", { home: 13, away: 15 });
    for (let point = 0; point < LEVEL; point++) {
      for (const side of SIDES) await post(request, match.fixtureId, "badminton.rally", { wonBy: match.entrant[side] });
    }
    for (const side of SIDES) await post(request, match.fixtureId, "badminton.sanction", { by: match.entrant[side], level: "warning", person: match.people[side][0] });

    let taps = 0;
    for (const size of sizes) {
      const where = `${size.width}x${size.height}`;
      const page = await courtside(browser, request, match.fixtureId, size);
      await expect(half(page, "home")).toBeEnabled({ timeout: 30_000 });
      expect(await said(page), where).toEqual({
        line: "Game 3 of 3 | Setting",
        tally: "1:1",
        points: ["10", "10"],
        games: [["15", "13"], ["14", "15"]],
        // Away won the rally that levelled it, at an even score.
        serving: [null, "Serving, right"],
      });
      for (const side of SIDES) await expect(half(page, side).locator('[data-role="phone-card"]')).toBeVisible();
      await expectFits(page, where);
      taps += await expectInReach(page, where, KEYS_IN_A_GAME);
      const [upper, lower] = [(await half(page, "home").boundingBox())!, (await half(page, "away").boundingBox())!];
      expect(Math.abs(upper.height - lower.height), "the halves are the same size").toBeLessThan(1);
      expect(upper.width, "and as wide as the screen but for its margins").toBeGreaterThan(size.width - 30);
    }
    console.log(`[phone-pad ${projectTag()}] the fullest board fits at ${sizes.map(({ width, height }) => `${width}x${height}`).join(", ")}; ${taps} points of the halves and keys in reach`);
    expect(taps).toBe(5 * 9 * sizes.length);
  });

  test("the bar with no network, in the languages with the longest words for it: all of it whole, between the games and the two buttons", async ({ browser, request }) => {
    const words = { es: "Sin conexión, 3 por enviar", fr: "Hors ligne, 3 à envoyer", nl: "Offline, 3 te versturen" };
    test.setTimeout(budget(4 * Object.keys(words).length) + 3 * LANDS_MS);
    const match = await seedMatch(request, `Phone bar ${TAG}-${projectTag()}`, SINGLES, "bwf-3x15");
    await post(request, match.fixtureId, "core.start", {});
    const page = await courtside(browser, request, match.fixtureId);
    const status = phonePad(page).locator('[data-role="v3-queue-status"]');
    let taps = 0;
    for (const [locale, says] of Object.entries(words)) {
      await page.context().addCookies([{ name: "seazn_locale", value: locale, url: page.url() }]);
      await page.reload({ waitUntil: "load" });
      await expect(half(page, "home")).toBeEnabled({ timeout: 30_000 });
      await phoneGuardGone(page);
      await page.context().setOffline(true);
      for (let tap = 0; tap < 3; tap++, taps++) {
        await half(page, "home").tap();
        await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
      }
      await expect(status).toContainText(says, { timeout: LANDS_MS });
      const bar = await phonePad(page).evaluate((pad) => {
        const word = pad.querySelector('[data-role="v3-queue-status"] > span:nth-of-type(2)')!;
        const text = document.createRange();
        text.selectNodeContents(word);
        const parts = ["phone-back", "phone-tally", "", "phone-details", "phone-activity"].map((role) => (role === "" ? text : pad.querySelector(`[data-role="${role}"]`)!).getBoundingClientRect());
        return {
          overlaps: parts.slice(1).filter((part, at) => part.left < parts[at]!.right).length,
          outside: parts.filter(({ left, right, top, bottom }) => left < 0 || right > window.innerWidth || top < 0 || bottom > 48).length,
          small: [parts[0]!, parts[3]!, parts[4]!].filter(({ width, height }) => width < 44 || height < 44).length,
        };
      });
      expect(bar, `${locale}: the bar`).toEqual({ overlaps: 0, outside: 0, small: 0 });
      await page.context().setOffline(false);
      await expect.poll(async () => rallies(await ledger(request, match.fixtureId)).length, { timeout: 2 * LANDS_MS }).toBe(taps);
    }
    expect(taps).toBe(9);
  });

  test("every control the pad has at 1280 is a half, a key, a More row or behind a button of the bar here", async ({ browser, page, request }) => {
    test.skip(viewport().width !== 320, "one width is enough: the layout has one set of controls below 768");
    test.setTimeout(budget(30));
    const match = await seedMatch(request, `Phone controls ${TAG}`, SINGLES, "short");
    const path = await fixturePath(request, match.fixtureId);
    const { cookies, origins } = await page.context().storageState();
    const desk = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState: { cookies, origins } });
    closeAfterTest(() => desk.close());
    const wide = await desk.newPage();
    const pad = wide.getByTestId("score-pad");
    const shown = (rows: Locator, attribute: string | null) =>
      rows.evaluateAll((all, name) => all.filter((el) => (el as HTMLElement).offsetHeight > 0).map((el) => (name === null ? (el.textContent ?? "").trim() : el.getAttribute(name)!)), attribute);

    let compared = 0;
    const report: string[] = [];
    const compare = async (state: string) => {
      await wide.goto(path, { waitUntil: "load" });
      await expect(pad.locator('[data-role="v3-scorebug"]')).toBeVisible({ timeout: 30_000 });
      const tiles = (await shown(pad.locator("[data-tile-id]"), "data-tile-id")).filter((id) => id !== "more");
      const rallyHalves = await pad.locator('[data-role="v3-scorebug"] .grid > button').count();
      const takesBack = await pad.locator('[data-role="v3-ribbon-undo"]').count();
      const recording = await pad.locator('[data-role="v3-recording-chip"]').count();
      const history = await pad.locator('[data-role="v3-activity"]').count();
      const moreTile = pad.locator('[data-tile-id="more"]');
      const actions: string[] = [];
      if ((await moreTile.count()) > 0 && (await moreTile.isEnabled())) {
        await moreTile.click();
        const list = pad.locator('[data-role="v3-sheet"]');
        await expect(list).toBeVisible();
        actions.push(...(await shown(list.locator("button"), null)).filter((text) => text !== "Cancel"));
      }

      await page.goto(path, { waitUntil: "load" });
      await openPhonePad(page);
      await expect(board(page)).toBeVisible({ timeout: 30_000 });
      await phoneGuardGone(page);
      const keys = await shown(phonePad(page).locator("[data-key]"), "data-key");
      const halves = await board(page).locator("[data-half]:enabled").count();
      const recordingHere = await inDetails(page);
      const historyHere = await inActivity(page);
      await dismissPhoneSheet(page);
      let rows: string[] = [];
      if (keys.includes("more")) {
        await openPhoneMore(page);
        rows = await shown(phoneSheet(page).locator("button"), null);
      }
      const missing = [
        ...tiles.filter((id) => !keys.includes(id)),
        ...actions.filter((text) => !rows.includes(text)),
        ...(rallyHalves > halves ? ["a half"] : []),
        ...(takesBack > 0 && !keys.includes("undo") ? ["Take back"] : []),
        ...(recording > 0 && recordingHere === 0 ? ["the recording level"] : []),
        ...(history > 0 && historyHere === 0 ? ["the activity list"] : []),
      ];
      const count = tiles.length + actions.length + rallyHalves + (takesBack > 0 ? 1 : 0) + recording + history;
      compared += count;
      expect(count, `${state}: the wide pad has controls`).toBeGreaterThan(0);
      expect(missing, `${state}: not on the phone`).toEqual([]);
      expect(halves, `${state}: halves that take a tap`).toBe(rallyHalves);
      report.push(`${state}: ${count} (${tiles.length} tiles, ${rallyHalves} halves, ${actions.length} More actions)`);
    };

    await post(request, match.fixtureId, "core.start", {});
    await compare("before the first rally");
    await post(request, match.fixtureId, "badminton.rally", { wonBy: match.entrant.home });
    await compare("in a game");
    for (let point = 1; point < 11; point++) await post(request, match.fixtureId, "badminton.rally", { wonBy: match.entrant.home });
    await compare("between two games");
    // Once the match is over the wide page has no pad at all, so there is nothing to compare.
    console.log(`[phone-pad controls, badminton] ${compared} controls compared, 0 missing: ${report.join("; ")}`);
    expect(report).toHaveLength(3);
  });
});

test("from 768 up badminton has no phone pad: the start and the pad are the page's own", async ({ browser, page, request }) => {
  test.skip(PHONE(), "a phone has the phone pad");
  test.setTimeout(budget(4));
  const match = await seedMatch(request, `Tablet badminton ${TAG}-${projectTag()}`, SINGLES, "bwf-3x15");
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
});
