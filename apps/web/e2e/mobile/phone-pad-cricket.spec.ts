import { test, expect, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";
import { apiJson, expectNoHorizontalScroll, fixturePath, overflowingIn, seedRosteredFixture, setDivisionConfigSql, TAG } from "../helpers";
import {
  answerBowler,
  answerOpeners,
  dismissPhoneSheet,
  isPhoneWidth,
  keyBoxes,
  openPhoneMenu,
  openPhoneMore,
  openPhonePad,
  phoneGuardGone,
  phoneKey,
  phoneKeys,
  phoneOption,
  phonePad,
  phonePerson,
  phoneQuestion,
  phoneSheet,
  phoneStart,
  startWithToss,
  type KeyBox,
} from "../helpers/phone-pad";
import { DOUBLE_TAP_MS } from "../../src/components/v2/scorepad/v3/phone/tap-guard";
import { POLL_MS } from "../../src/components/v2/scorepad/use-fixture-stream";
import { HUMAN_FASTEST_REPEAT_MS } from "../../src/components/v2/scorepad/use-pad-pipeline";
import { DEFAULT_SPORT_PALETTE as BOARD } from "../../src/components/v2/scorepad/v3/sport-theme";
import { expectDisplayFace, expectPainted, projectTag, projectViewport } from "./_shared";

// The phone layout of the scoring pad, proven with cricket in a real browser at every width this directory runs at
// (docs/superpowers/specs/2026-12-21-phone-pad-app-layout-design.md). On the courtside link, signed out, with touch: that is how a
// scorer meets it. phone-pad-console.spec.ts has what only the organiser's fixture page does.
// Cricket: the only sport with a phone board today.

const viewport = () => projectViewport()!;
const PHONE = () => viewport().width < 768;

/** The shortest screen the pad takes the phone layout on is 440; this one is a small phone with the browser's bars shown. */
const SHORT = { width: 320, height: 460 };
/** The same for a phone of the size most people have. */
const MEDIUM_SHORT = { width: 390, height: 664 };

/** What the approved mockup draws and the sport's board does not name: a sheet, and an outline that is not an answer's. */
const MOCKUP = { sheet: "#241650", outline: "#b7aede" };
/** Its run figures, by the height of the screen. */
const runFigure = (height: number) => (height >= 740 ? 50 : height > 540 ? 42 : 38);

/** What one tap may cost: the pad's own pause after a sheet, the request, and the reads that follow it. Cricket sends a ball at once, so
 *  no hold is in it. A run's budget is counted from its taps, never a flat number beside them. */
const TAP_MS = DOUBLE_TAP_MS + 2_700;
const LANDS_MS = 20_000;
const budget = (taps: number) => Math.max(90_000, 60_000 + taps * TAP_MS);

interface Entry {
  id: string;
  type: string;
  payload: Record<string, unknown>;
}
async function ledger(request: APIRequestContext, fixtureId: string): Promise<Entry[]> {
  const read = await apiJson<Entry[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`);
  expect(read.status, JSON.stringify(read.error)).toBe(200);
  return read.data!;
}

async function post(request: APIRequestContext, fixtureId: string, type: string, payload: object): Promise<void> {
  const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`);
  const sent = await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: state.data!.last_seq, type, payload });
  expect(sent.status, `${type}: ${JSON.stringify(sent.error)}`).toBeLessThan(300);
}

interface Match {
  fixtureId: string;
  divisionId: string;
  homeId: string;
  awayId: string;
  /** The people of each side, in the order of their lineup. */
  home: string[];
  away: string[];
}

const HOME = ["Priya Raman", "Anita Desai", "Meera Nair", "Kavya Iyer"];
const AWAY = ["Sophie Clarke", "Hannah Boyd", "Ella Marsh", "Grace Holt"];

async function seedMatch(request: APIRequestContext, label: string, names: { home: string[]; away: string[] } = { home: HOME, away: AWAY }): Promise<Match> {
  const slots = (people: string[]) => people.map((fullName) => ({ fullName }));
  const seeded = await seedRosteredFixture(request, { label, sportKey: "cricket", variantKey: "t20", home: slots(names.home), away: slots(names.away) });
  return {
    fixtureId: seeded.fixtureId,
    divisionId: seeded.divisionId,
    homeId: seeded.homeEntrantId,
    awayId: seeded.awayEntrantId,
    home: names.home.map((name) => seeded.personIds[name]!),
    away: names.away.map((name) => seeded.personIds[name]!),
  };
}

/** An over that cost 13 and a single of the next one, with a name of 43 characters on each side: the match detail has all its parts.
 *  The over: 4, a wide with a run on it, a dot, 1, two byes, out, 4. */
async function seedAnOver(request: APIRequestContext, label: string): Promise<{ match: Match; names: { home: string[]; away: string[] } }> {
  const long = (start: string) => `${start} `.padEnd(43, "Featherstonehaugh-Konstantinopoulos-Marr");
  const names = { home: [long("Alexandria"), "Anita Desai", "Meera Nair", "Kavya Iyer"], away: [long("Dominiquea"), "Hannah Boyd", "Ella Marsh"] };
  const match = await seedMatch(request, label, names);
  const [a, b, c] = match.home as [string, string, string];
  const [f, g] = match.away as [string, string];
  const bowl = (over: number, ballInOver: number, [striker, nonStriker]: [string, string], bowler: string, rest: object) => post(request, match.fixtureId, "cricket.ball", { over, ballInOver, striker, nonStriker, bowler, ...rest });
  await post(request, match.fixtureId, "core.start", {});
  await bowl(0, 1, [a, b], f, { runs: { bat: 4 }, boundary: 4 });
  await bowl(0, 2, [a, b], f, { runs: { bat: 0, extras: { kind: "wide", runs: 2 } } });
  await bowl(0, 2, [b, a], f, { runs: { bat: 0 } });
  await bowl(0, 3, [b, a], f, { runs: { bat: 1 } });
  await bowl(0, 4, [a, b], f, { runs: { bat: 0, extras: { kind: "bye", runs: 2 } } });
  await bowl(0, 5, [a, b], f, { runs: { bat: 0 }, wicket: { kind: "bowled", out: a, bowlerCredited: true, incoming: c } });
  await bowl(0, 6, [c, b], f, { runs: { bat: 4 }, boundary: 4 });
  await bowl(1, 1, [b, c], g, { runs: { bat: 1 } });
  return { match, names };
}

/** Open the match's courtside link on a phone of its own: signed out, touch, and the size asked for. Closed by the test's end. */
async function courtside(browser: Browser, request: APIRequestContext, fixtureId: string, size = viewport()): Promise<Page> {
  const link = await apiJson<{ secret: string }>(request, `/api/v1/fixtures/${fixtureId}/device-links`, "POST", { label: "Court 1" });
  expect(link.status, JSON.stringify(link.error)).toBeLessThan(300);
  const phone = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, storageState: { cookies: [], origins: [] } });
  opened.push(() => phone.close());
  const page = await phone.newPage();
  await page.goto(`/score/${link.data!.secret}`, { waitUntil: "load" });
  return page;
}
const opened: (() => Promise<void>)[] = [];
test.afterEach(async () => {
  for (const close of opened.splice(0)) await close();
});

const board = (page: Page): Locator => phonePad(page).locator('[data-role="phone-board"]');

/** The page is the pad and nothing else: it cannot be scrolled down or sideways. */
async function expectNoScroll(page: Page, where: string): Promise<void> {
  const at = await page.evaluate(() => ({
    tall: document.documentElement.scrollHeight - window.innerHeight,
    wide: document.documentElement.scrollWidth - window.innerWidth,
    width: window.innerWidth,
  }));
  expect(at, where).toEqual({ tall: 0, wide: 0, width: page.viewportSize()!.width });
}

/** Every key is a finger wide and high, and a tap in its middle meets the key and not something over it. */
async function expectKeysInReach(page: Page, where: string): Promise<number> {
  await phoneGuardGone(page);
  const keys = await phoneKeys(page)
    .locator("[data-key]")
    .evaluateAll((all) =>
      all.map((key) => {
        const { x, y, width, height } = key.getBoundingClientRect();
        const met = document.elementFromPoint(x + width / 2, y + height / 2);
        return { id: key.getAttribute("data-key"), small: width < 44 || height < 44, missed: met === null || !(met === key || key.contains(met)) };
      }),
    );
  expect(keys.length, `${where}: there are keys`).toBeGreaterThan(0);
  expect(keys.filter(({ small, missed }) => small || missed), where).toEqual([]);
  return keys.length;
}

/** Remembers where the keys were first, and holds them to it at every later look. */
function keysThatStay(page: Page) {
  let first: KeyBox[] | null = null;
  let looks = 0;
  let comparisons = 0;
  const moved: string[] = [];
  return {
    async look(when: string): Promise<void> {
      const now = await keyBoxes(page);
      looks++;
      first ??= now;
      expect(now.map(({ id }) => id), `${when}: the same keys in the same order`).toEqual(first.map(({ id }) => id));
      for (const [index, box] of now.entries()) {
        for (const side of ["x", "y", "width", "height"] as const) {
          comparisons++;
          const by = box[side] - first[index]![side];
          if (Math.abs(by) > 0.5) moved.push(`${when}: ${box.id} ${side} by ${by.toFixed(1)}px`);
        }
      }
    },
    verdict(where: string): void {
      console.log(`[phone-pad ${projectTag()} ${where}] ${looks} looks at the keys, ${comparisons} comparisons, ${moved.length} moved`);
      expect(comparisons, "rig: something was compared").toBeGreaterThan(0);
      expect(moved).toEqual([]);
    },
  };
}

test.describe("on a phone", () => {
  test.beforeEach(() => {
    test.skip(!PHONE(), "from 768 up the pad has no phone layout");
  });

  for (const short of [false, true]) {
    test(`an over from Start to the next bowler, ball by ball${short ? ", on a screen 460 high" : ""}`, async ({ browser, request }) => {
      test.skip(short && viewport().width !== SHORT.width, "the extra short screen is the narrowest phone's");
      const size = short ? SHORT : viewport();
      const where = `${size.width}x${size.height}`;
      test.setTimeout(budget(30));
      const match = await seedMatch(request, `Phone over ${where} ${TAG}`);
      const [a, b, c] = match.home as [string, string, string];
      const [f, g, h] = match.away as [string, string, string];
      const page = await courtside(browser, request, match.fixtureId, size);
      const rows = () => ledger(request, match.fixtureId);
      const types = async () => (await rows()).map((entry) => entry.type);

      await expect(phoneStart(page)).toBeVisible({ timeout: 30_000 });
      await expectNoScroll(page, "the start screen");
      await startWithToss(page, "home", "bat");
      await expect.poll(types, { timeout: LANDS_MS }).toEqual(["cricket.toss", "core.start"]);
      expect((await rows())[0]!.payload).toEqual({ wonBy: match.homeId, elected: "bat" });

      // The first two of the batting order are offered, the first of them on strike.
      const question = phoneQuestion(page);
      await expect(question).toBeVisible({ timeout: 30_000 });
      await expect(phonePerson(page, a)).toHaveAttribute("aria-pressed", "true");
      await expectNoScroll(page, "the openers' question");
      await question.locator('[data-role="phone-question-confirm"]').tap();
      await expect(question.locator("h2")).toHaveText("Innings 1: who bowls first?");
      await answerBowler(page, f);
      expect(await types(), "who is in is asked, not recorded").toHaveLength(2);

      await phoneGuardGone(page);
      const stay = keysThatStay(page);
      const keys = await expectKeysInReach(page, "before the first ball");
      expect(keys, "six runs, four extras, Wicket, Undo and More").toBe(13);
      await expectNoScroll(page, "before the first ball");
      await expectPainted(phonePad(page), "background-color", BOARD.board, "the pad's ground");
      await expectPainted(phoneKey(page, "run4"), "color", BOARD.led, "the 4 key");
      await expectDisplayFace(phoneKey(page, "run4"), "the 4 key");
      await expectDisplayFace(board(page).getByText("0/0", { exact: true }), "the score");
      expect(await phoneKey(page, "run0").evaluate((key) => getComputedStyle(key).fontSize), "the run figures").toBe(`${runFigure(size.height)}px`);

      /** Press one key and wait for what it sends. The keys are looked at before, at once, and after. */
      let sent = 2;
      const lands = async (what: string, press: () => Promise<void>, score: string): Promise<Entry> => {
        await stay.look(`before ${what}`);
        await press();
        await stay.look(`right after ${what}`);
        sent++;
        await expect.poll(async () => (await rows()).length, { timeout: LANDS_MS, message: what }).toBe(sent);
        await expect(board(page), `the score after ${what}`).toContainText(score);
        await stay.look(`after ${what}`);
        return (await rows()).at(-1)!;
      };
      const ball = (over: number, ballInOver: number, striker: string, nonStriker: string, bowler: string) => ({ over, ballInOver, striker, nonStriker, bowler });
      const key = (id: string) => () => phoneKey(page, id).tap();

      const dot = await lands("a dot ball", key("run0"), "0/0");
      expect(dot).toMatchObject({ type: "cricket.ball", payload: { ...ball(0, 1, a, b, f), runs: { bat: 0 } } });
      const one = await lands("a single", key("run1"), "1/0");
      expect(one.payload).toMatchObject({ ...ball(0, 2, a, b, f), runs: { bat: 1 } });
      // The single brought the other one to face.
      const four = await lands("a four", key("run4"), "5/0");
      expect(four.payload).toMatchObject({ ...ball(0, 3, b, a, f), runs: { bat: 4 }, boundary: 4 });

      // A wide, and one run on it: two to the score, no ball of the over, and the two have crossed once.
      const wide = await lands(
        "a wide with one run",
        async () => {
          await phoneKey(page, "wide").tap();
          await stay.look("under the wide sheet");
          await expectPainted(phoneSheet(page), "background-color", MOCKUP.sheet, "a sheet");
          await expectDisplayFace(phoneSheet(page).locator("h2"), "a sheet's title");
          await expectNoScroll(page, "the wide sheet");
          await phoneOption(page, "1").tap();
        },
        "7/0",
      );
      expect(wide.payload).toMatchObject({ ...ball(0, 4, b, a, f), runs: { bat: 0, extras: { kind: "wide", runs: 2 } } });

      // Out, caught: how, by whom, and who walks in. One entry at the end of it.
      const wicket = await lands(
        "a wicket",
        async () => {
          await phoneKey(page, "wicket").tap();
          await stay.look("under the wicket sheet");
          await phoneOption(page, "caught").tap();
          await expectPainted(phoneSheet(page).getByRole("button", { name: "Back", exact: true }), "border-top-color", MOCKUP.outline, "Back is no answer");
          await phonePerson(page, g).tap();
          await expect(phoneSheet(page)).toContainText("Who walks in?");
          await expectNoScroll(page, "the wicket sheet");
          expect(await types(), "nothing is sent until the last answer").toHaveLength(sent);
          await phonePerson(page, c).tap();
        },
        "7/1",
      );
      expect(wicket.payload).toMatchObject({ ...ball(0, 4, a, b, f), wicket: { kind: "caught", out: a, fielder: g, incoming: c } });
      await expect(board(page)).toContainText(HOME[2]!);

      // Undo twice: the wicket first, then the wide.
      const undone = await lands("an Undo", key("undo"), "7/0");
      expect(undone).toMatchObject({ type: "core.void", payload: { event_id: wicket.id } });
      await expect(board(page), "the batter who was out is back").toContainText(HOME[0]!);
      await expect(board(page)).not.toContainText(HOME[2]!);
      const again = await lands("a second Undo", key("undo"), "5/0");
      expect(again).toMatchObject({ type: "core.void", payload: { event_id: wide.id } });

      // A refused ball: the pad says so where the last ball was, the score goes back, and the keys stay.
      await page.route(
        /\/events$/,
        (route) =>
          route.request().method() === "POST"
            ? route.fulfill({ status: 422, json: { ok: false, error: { code: "VALIDATION", message: "refused by the test" } } })
            : route.continue(),
        { times: 1 },
      );
      await phoneKey(page, "run3").tap();
      const refusal = phonePad(page).locator('[data-role="v3-rejection"]');
      await expect(refusal).toHaveText("Not recorded — that action isn't valid here.");
      await stay.look("with a refusal shown");
      await expect(board(page)).toContainText("5/0");
      expect(await types(), "nothing was recorded").toHaveLength(sent);
      await expectNoScroll(page, "with a refusal shown");
      await phonePad(page).getByTestId("pad-rejection-dismiss").tap();
      await expect(refusal).toHaveCount(0);
      await stay.look("after the refusal is dismissed");

      // The rest of the over: the fourth, fifth and sixth ball that count, all faced by the one who hit the four.
      const two = await lands("two runs", key("run2"), "7/0");
      expect(two.payload).toMatchObject({ ...ball(0, 4, b, a, f), runs: { bat: 2 } });
      await lands("a dot ball after it", key("run0"), "7/0");
      const six = await lands("a six to end the over", key("run6"), "13/0");
      expect(six.payload).toMatchObject({ ...ball(0, 6, b, a, f), runs: { bat: 6 }, boundary: 6 });

      // The over is done: the next bowler is asked for, and the one who bowled it may not be picked.
      await expect(question.locator("h2")).toHaveText("Over 1 done. Who bowls next?");
      await expect(phonePerson(page, f)).toBeDisabled();
      await expect(phonePerson(page, f)).toContainText("Bowled the last over");
      expect(await phonePerson(page, f).locator("small").evaluate((note) => getComputedStyle(note).fontVariantNumeric), "figures beside a name line up").toBe("tabular-nums");
      await stay.look("under the bowler's question");
      await answerBowler(page, h);
      await phoneGuardGone(page);
      await stay.look("with the next bowler named");
      const next = await lands("the first ball of the next over", key("run1"), "14/0");
      expect(next.payload, "the two changed ends").toMatchObject({ ...ball(1, 1, a, b, h), runs: { bat: 1 } });

      await expectKeysInReach(page, "after the over");
      await expectNoScroll(page, "after the over");
      stay.verdict(where);
      await openPhoneMenu(page);
      await expectPainted(phoneSheet(page), "background-color", "#ffffff", "the Match menu keeps the house's light theme");
      expect(await types()).toEqual([
        "cricket.toss",
        "core.start",
        ...Array<string>(5).fill("cricket.ball"),
        "core.void",
        "core.void",
        ...Array<string>(4).fill("cricket.ball"),
      ]);
    });
  }

  test("two quick taps on a key are two balls, or one and a refusal in sight; at a person's pace they are always two", async ({ browser, request }) => {
    test.setTimeout(budget(8));
    const match = await seedMatch(request, `Phone quick ${TAG}-${projectTag()}`);
    const page = await courtside(browser, request, match.fixtureId);
    await startWithToss(page, "home", "bat");
    await answerOpeners(page, match.home[0]!, match.home[1]!);
    await answerBowler(page, match.away[0]!);
    await phoneGuardGone(page);
    const balls = async () => (await ledger(request, match.fixtureId)).filter(({ type }) => type === "cricket.ball").map(({ payload }) => (payload.runs as { bat: number }).bat);
    const at = async (id: string) => {
      const box = (await phoneKey(page, id).boundingBox())!;
      return [box.x + box.width / 2, box.y + box.height / 2] as const;
    };

    const one = await at("run1");
    await page.touchscreen.tap(...one);
    await page.touchscreen.tap(...one);
    const refused = phonePad(page).locator('[data-role="v3-rejection"]');
    let seen = "";
    await expect
      .poll(
        async () => {
          seen = `${(await balls()).length} balls, refusal ${(await refused.count()) > 0 ? "shown" : "not shown"}`;
          return seen;
        },
        { timeout: LANDS_MS },
      )
      .toMatch(/^2 balls, refusal not shown$|^1 balls, refusal shown$/);
    // Long enough for a tap still under way to land: the answer above is the final one.
    await page.waitForTimeout(2_000);
    const landed = (await balls()).length;
    expect(`${landed} balls, refusal ${(await refused.count()) > 0 ? "shown" : "not shown"}`).toBe(seen);
    console.log(`[phone-pad ${projectTag()}] two quick taps on 1: ${seen}`);

    // Two dot balls as fast as a person means them.
    const dot = await at("run0");
    await page.touchscreen.tap(...dot);
    await page.waitForTimeout(HUMAN_FASTEST_REPEAT_MS);
    await page.touchscreen.tap(...dot);
    await expect.poll(async () => (await balls()).slice(landed), { timeout: LANDS_MS }).toEqual([0, 0]);
  });

  test("a double tap on a step of the wicket sheet moves one step, and answers nothing else", async ({ browser, request }) => {
    test.setTimeout(budget(8));
    const match = await seedMatch(request, `Phone double ${TAG}-${projectTag()}`);
    const page = await courtside(browser, request, match.fixtureId);
    await startWithToss(page, "home", "bat");
    await answerOpeners(page, match.home[0]!, match.home[1]!);
    await answerBowler(page, match.away[0]!);
    await phoneKey(page, "wicket").tap();
    await phoneGuardGone(page);

    // Bowled asks one thing more: who walks in. Its names come up where the ways to be out were, under the second tap.
    const bowled = (await phoneOption(page, "bowled").boundingBox())!;
    const spot = [bowled.x + bowled.width / 2, bowled.y + bowled.height / 2] as const;
    await page.touchscreen.tap(...spot);
    await page.touchscreen.tap(...spot);
    await expect(phoneSheet(page)).toContainText("Who walks in?");
    await phoneGuardGone(page);
    await page.waitForTimeout(500);
    await expect(phoneSheet(page), "the second tap named nobody").toContainText("Who walks in?");
    expect((await ledger(request, match.fixtureId)).filter(({ type }) => type === "cricket.ball")).toEqual([]);
    await phonePerson(page, match.home[2]!).tap();
    await expect.poll(async () => (await ledger(request, match.fixtureId)).at(-1)?.payload.wicket, { timeout: LANDS_MS }).toMatchObject({ kind: "bowled", incoming: match.home[2] });
  });

  test("names of 43 characters: read in full where one is picked, and nothing runs off the screen anywhere", async ({ browser, request }) => {
    test.setTimeout(budget(12));
    const LONG = 43;
    const people = (starts: string[]) => starts.map((start) => `${start} `.padEnd(LONG, "Featherstonehaugh-Konstantinopoulos-Marr"));
    const names = { home: people(["Alexandria", "Bernadette", "Clementine"]), away: people(["Dominiquea", "Evangeline", "Fredericka"]) };
    const label = `${TAG} United Wanderers Of The Upper Valley`.padEnd(LONG, "s").slice(0, LONG - "Home ".length);
    for (const name of [...names.home, ...names.away, `Home ${label}`]) expect(name, "premise: a long name").toHaveLength(LONG);
    const match = await seedMatch(request, label, names);
    const page = await courtside(browser, request, match.fixtureId);

    let places = 0;
    const expectInside = async (where: string) => {
      places++;
      await expectNoScroll(page, where);
      const { clipped } = await overflowingIn(page, '[data-role="phone-pad"]', "*", `${where}: no pad`);
      expect(clipped, where).toEqual([]);
    };
    /** A name is on the screen with every letter of it: no ellipsis and no cut line. */
    const expectWhole = async (name: Locator, where: string) => {
      await expect(name, where).toBeVisible();
      expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), where).toBe(true);
    };

    await expect(phoneStart(page)).toBeVisible({ timeout: 30_000 });
    await expectWhole(phonePad(page).getByText(`Home ${label}`, { exact: true }), "the home side on the start screen");
    await expectInside("the start screen");
    await phoneStart(page).tap();
    await expectInside("who won the toss");
    await phonePad(page).locator('[data-role="phone-start-answer"]').first().tap();
    await expect(phonePad(page).locator('[data-role="phone-start-about"]')).toBeVisible();
    await expectInside("what they chose");
    await phonePad(page).locator('[data-role="phone-start-answer"]').first().tap();
    await expect(phoneQuestion(page)).toBeVisible({ timeout: 30_000 });
    await expectWhole(phonePerson(page, match.home[0]!).getByText(names.home[0]!, { exact: true }), "an opener");
    await expectInside("the openers' question");
    await answerOpeners(page, match.home[0]!, match.home[1]!);
    await expectWhole(phonePerson(page, match.away[0]!).getByText(names.away[0]!, { exact: true }), "a bowler");
    await expectInside("the bowler's question");
    await answerBowler(page, match.away[0]!);

    // On the board a name gives way to its figures, which are never cut.
    const figures = board(page).locator("li > span:last-child");
    await expect(figures).toHaveCount(3);
    for (const figure of await figures.all()) await expectWhole(figure, "the figures on the board");
    await expectInside("the board");
    await expectKeysInReach(page, "with long names");

    await phoneKey(page, "wicket").tap();
    await phoneOption(page, "caught").tap();
    await expectWhole(phonePerson(page, match.away[1]!).getByText(names.away[1]!, { exact: true }), "a fielder");
    await expectInside("the wicket sheet");
    await dismissPhoneSheet(page);
    await phonePad(page).locator('[data-role="phone-open-players"]').first().tap();
    await expect(phonePad(page).locator('[data-role="phone-players"]')).toBeVisible();
    await expectWhole(phonePad(page).locator('[data-role="phone-players"] li').first().locator("span").first(), "a batter in Players");
    await expectInside("the Players sheet");
    await dismissPhoneSheet(page);
    await openPhoneMenu(page);
    await expectInside("the Match menu");
    expect(places, "every screen was looked at").toBe(9);
  });

  test("the score, both batters and the bowler are in sight, and nothing on the pad scrolls", async ({ browser, request }) => {
    const sizes = [viewport(), ...[SHORT, MEDIUM_SHORT].filter(({ width }) => width === viewport().width)];
    test.setTimeout(budget(10 * sizes.length));
    // The fullest board there is: a chase with its line, a free hit due, and balls in the over.
    const match = await seedMatch(request, `Phone fit ${TAG}-${projectTag()}`);
    await post(request, match.fixtureId, "core.start", {});
    await post(request, match.fixtureId, "cricket.ball", { over: 0, ballInOver: 1, striker: match.home[0], nonStriker: match.home[1], bowler: match.away[0], runs: { bat: 6 } });
    await post(request, match.fixtureId, "cricket.innings.close", { reason: "other" });

    let checks = 0;
    for (const size of sizes) {
      const where = `${size.width}x${size.height}`;
      const page = await courtside(browser, request, match.fixtureId, size);
      // The balls are bowled on the first screen. The others open on the board they leave.
      if (size === sizes[0]) {
        await answerOpeners(page, match.away[0]!, match.away[1]!);
        await answerBowler(page, match.home[0]!);
        await phoneKey(page, "run1").tap();
        await phoneKey(page, "extra-noball").tap();
        await phoneOption(page, "bat:1").tap();
      }
      await expect(board(page)).toContainText("Free hit");
      await expect(board(page)).toContainText("Need ");
      await expect(phonePad(page).locator('[data-role="v3-queue-status"]')).toContainText("All saved", { timeout: LANDS_MS });

      const seen = await board(page).evaluate((el) => {
        const box = el.parentElement!.getBoundingClientRect();
        const inSight = (part: Element) => {
          const r = part.getBoundingClientRect();
          return r.height > 0 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.left >= -0.5 && r.right <= window.innerWidth + 0.5;
        };
        const keys = document.querySelector('[data-role="phone-keys"]')!;
        const people = [...el.querySelectorAll("li")];
        const score = [...el.querySelectorAll("span")].find((span) => /^\d+\/\d+$/.test(span.textContent ?? ""));
        return {
          boardScrolls: el.parentElement!.scrollHeight - el.parentElement!.clientHeight,
          keysScroll: keys.scrollHeight - keys.clientHeight,
          keysUnderTheEdge: Math.max(0, Math.round(keys.getBoundingClientRect().bottom - window.innerHeight)),
          score: score !== undefined && inSight(score),
          people: people.map((person) => inSight(person) && inSight(person.lastElementChild!)),
        };
      });
      expect(seen, where).toEqual({ boardScrolls: 0, keysScroll: 0, keysUnderTheEdge: 0, score: true, people: [true, true, true] });
      await expectNoScroll(page, where);
      checks += await expectKeysInReach(page, where);
    }
    console.log(`[phone-pad ${projectTag()}] board and keys fit at ${sizes.map(({ width, height }) => `${width}x${height}`).join(", ")}; ${checks} keys in reach`);
    expect(checks).toBe(13 * sizes.length);
  });

  test("Change, beside the bowler: before a ball it is a new pick, after one it is an entry with its reason", async ({ browser, request }) => {
    test.setTimeout(budget(14));
    // The smallest phone of the seven is too short for the button; its width is still checked, on a taller screen.
    const size = { width: viewport().width, height: Math.max(viewport().height, MEDIUM_SHORT.height) };
    const match = await seedMatch(request, `Phone change ${TAG}-${projectTag()}`);
    const [f, g, h] = match.away as [string, string, string];
    await post(request, match.fixtureId, "core.start", {});
    const rows = () => ledger(request, match.fixtureId);
    const page = await courtside(browser, request, match.fixtureId, size);
    await answerOpeners(page, match.home[0]!, match.home[1]!);
    await answerBowler(page, f);
    await phoneGuardGone(page);
    const stay = keysThatStay(page);
    await stay.look("with a bowler picked");

    const change = (name: string) => board(page).getByRole("button", { name: `Change bowler, ${name}`, exact: true });
    /** Every part of its 44px meets the button, and his name beside it still meets the one that opens Players. */
    const expectOnTop = async (name: string) => {
      const met = await change(name).evaluate((button) => {
        const { left, right, top, bottom } = button.getBoundingClientRect();
        const at = (x: number, y: number) => document.elementFromPoint(x, y)?.closest("button");
        const corners = [left + 1, (left + right) / 2, right - 1].flatMap((x) => [top + 1, (top + bottom) / 2, bottom - 1].map((y) => at(x, y) === button));
        const beside = button.previousElementSibling!.getBoundingClientRect();
        return { small: right - left < 44 || bottom - top < 44, corners, name: at((beside.left + beside.right) / 2, (beside.top + beside.bottom) / 2)?.getAttribute("data-role") };
      });
      expect(met).toEqual({ small: false, corners: Array(9).fill(true), name: "phone-open-players" });
    };

    // Nobody has bowled: the pad's own question again, which can be left without an answer.
    await expectOnTop(AWAY[0]!);
    await change(AWAY[0]!).tap();
    await expect(phoneSheet(page)).toHaveAttribute("aria-label", "Innings 1: who bowls first?");
    await expect(phonePerson(page, f), "who it is now is marked").toHaveAttribute("aria-current", "true");
    await stay.look("under the question");
    await phoneGuardGone(page);
    await phoneSheet(page).locator('[data-role="phone-question-close"]').tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await expect(change(AWAY[0]!)).toBeVisible();
    await phoneGuardGone(page);
    await change(AWAY[0]!).tap();
    await phonePerson(page, g).tap();
    await expect(phoneSheet(page)).toHaveCount(0);
    await expect(change(AWAY[1]!)).toBeVisible();
    await stay.look("with another bowler picked");
    expect((await rows()).map(({ type }) => type), "a pick is not an entry").toEqual(["core.start"]);
    await phoneKey(page, "run1").tap();
    await expect.poll(async () => (await rows()).length, { timeout: LANDS_MS }).toBe(2);
    expect((await rows())[1]).toMatchObject({ type: "cricket.ball", payload: { over: 0, ballInOver: 1, bowler: g } });
    await stay.look("after a ball");

    // One ball bowled: who completes the over, and why. One entry at the end of it.
    await expectOnTop(AWAY[1]!);
    await change(AWAY[1]!).tap();
    await expect(phoneSheet(page)).toHaveAttribute("aria-label", "Change bowler");
    await phonePerson(page, h).tap();
    expect(await rows(), "nothing is sent until the last answer").toHaveLength(2);
    await phoneOption(page, "incapacitated").tap();
    await expect.poll(async () => (await rows()).length, { timeout: LANDS_MS }).toBe(3);
    expect((await rows())[2]).toMatchObject({ type: "cricket.bowler.change", payload: { bowler: h, reason: "incapacitated" } });
    await expect(change(AWAY[2]!)).toBeVisible();
    await phoneGuardGone(page);
    await stay.look("after the change");
    await phoneKey(page, "run0").tap();
    await expect.poll(async () => (await rows()).length, { timeout: LANDS_MS }).toBe(4);
    expect((await rows())[3]).toMatchObject({ type: "cricket.ball", payload: { over: 0, ballInOver: 2, bowler: h } });

    await board(page).getByText(AWAY[2]!, { exact: true }).tap({ force: true });
    await expect(phonePad(page).locator('[data-role="phone-players"]'), "a tap on his name is still Players").toBeVisible();
    await stay.look("under Players");
    stay.verdict(`${size.width}x${size.height} change`);
  });

  test("the match detail: all of it on a tall screen, a part less at each step down, and never a scroll or a cut word", async ({ browser, request }) => {
    test.setTimeout(budget(40));
    const { match, names } = await seedAnOver(request, `Phone detail ${TAG}-${projectTag()}`);

    const width = viewport().width;
    const page = await courtside(browser, request, match.fixtureId, { width, height: 844 });
    const part = (role: string) => board(page).locator(`[data-role="${role}"]`);
    await expect(part("phone-previous").locator("p > span")).toHaveText([`Over 1, ${names.away[0]}`, "13 runs"], { timeout: 30_000 });
    await expect(part("phone-ball-before")).toHaveText(["4", "wd2", "·", "1", "b2", "W", "4"]);
    await expect(part("phone-ball")).toHaveText(["1"]);
    await expect(part("phone-fact")).toHaveText(["Partnership5 (2)", `Last wicket${names.home[0]}9/1`, "Extras4"]);

    const look = () =>
      board(page).evaluate((el) => {
        const box = el.parentElement!.getBoundingClientRect();
        const keys = document.querySelector('[data-role="phone-keys"]')!.getBoundingClientRect();
        const parts = ["phone-person-action", "phone-previous", "phone-facts"].flatMap((role) => [...el.querySelectorAll<HTMLElement>(`[data-role="${role}"]`)]);
        // Names may be cut short, with an ellipsis. No label and no figure may.
        const whole = [...el.querySelectorAll<HTMLElement>('[data-role="phone-person-action"] > span, [data-role="phone-previous"] p > span:last-child, [data-role="phone-fact"] dt, [data-role="phone-fact"] dd > span:last-child, li > span:last-child')];
        const seen = {
          shown: parts.map((it) => it.dataset.role!.replace("phone-", "")),
          scrolls: el.parentElement!.scrollHeight - el.parentElement!.clientHeight,
          outside: parts.filter((it) => { const r = it.getBoundingClientRect(); return r.bottom > box.bottom + 0.5 || r.left < 12 - 0.5 || r.right > window.innerWidth - 12 + 0.5; }).map((it) => it.dataset.role),
          // The words' own width against the room they have: a box rounds its widths, and an ellipsis takes half a pixel too much.
          cut: whole.filter((it) => {
            const words = document.createRange();
            words.selectNodeContents(it);
            const { width, right } = it.getBoundingClientRect();
            return words.getBoundingClientRect().width > width + 0.01 || right > it.parentElement!.getBoundingClientRect().right + 0.5;
          }).map((it) => it.textContent),
          keysUnderTheEdge: Math.max(0, Math.round(keys.bottom - window.innerHeight)),
        };
        return { seen, texts: whole.length };
      });
    const [CHANGE, PREVIOUS, FACTS] = ["person-action", "previous", "facts"];
    const LADDER: [height: number, shown: string[]][] = [
      [932, [CHANGE!, PREVIOUS!, FACTS!]],
      [844, [CHANGE!, PREVIOUS!, FACTS!]],
      [821, [CHANGE!, PREVIOUS!, FACTS!]],
      [820, [CHANGE!, PREVIOUS!]],
      [759, [CHANGE!, PREVIOUS!]],
      [758, [CHANGE!]],
      [740, [CHANGE!]],
      [739, [CHANGE!]],
      [664, [CHANGE!]],
      [655, [CHANGE!]],
      [654, []],
      [568, []],
    ];
    let looked = 0;
    for (const [height, shown] of LADDER) {
      await page.setViewportSize({ width, height });
      // Polled: the pad measures the new screen just after the page has it.
      await expect.poll(async () => (await look()).seen, { message: `${width}x${height}` }).toEqual({ shown, scrolls: 0, outside: [], cut: [], keysUnderTheEdge: 0 });
      await expectNoScroll(page, `${width}x${height}`);
      await expect(part("phone-ball"), `${height}: this over stays`).toHaveCount(1);
      looked += (await look()).texts;
    }

    // The longest words the four languages have for it.
    await page.setViewportSize({ width, height: 844 });
    for (const [locale, word] of [["es", "Cambiar"], ["fr", "Changer"], ["nl", "Wisselen"]] as const) {
      await page.context().addCookies([{ name: "seazn_locale", value: locale, url: page.url() }]);
      await page.reload({ waitUntil: "load" });
      await expect(part("phone-person-action"), locale).toHaveText(word, { timeout: 30_000 });
      const { seen, texts } = await look();
      expect(seen, `${locale} at ${width}`).toEqual({ shown: [CHANGE, PREVIOUS, FACTS], scrolls: 0, outside: [], cut: [], keysUnderTheEdge: 0 });
      looked += texts;
    }
    console.log(`[phone-pad ${projectTag()}] match detail at ${LADDER.length} heights and in 3 more languages, ${looked} texts whole`);
    expect(looked).toBeGreaterThan(100);
  });

  test("Players starts with the match detail where the board has no room for it, with the three picks in sight under it", async ({ browser, request }) => {
    test.setTimeout(budget(30));
    const { match, names } = await seedAnOver(request, `Phone players ${TAG}-${projectTag()}`);
    const width = viewport().width;
    const page = await courtside(browser, request, match.fixtureId, { width, height: MEDIUM_SHORT.height });
    const players = phonePad(page).locator('[data-role="phone-players"]');
    const detail = (role: string) => players.locator(`[data-role="${role}"]`);
    const openPlayers = async () => {
      await expect(phoneKeys(page)).toBeVisible({ timeout: 30_000 });
      await phoneGuardGone(page);
      // On the batters' names, below the score.
      await phonePad(page).locator('[data-role="phone-open-players"]').last().tap({ position: { x: 60, y: 12 } });
      await expect(players).toBeVisible();
      await phoneGuardGone(page);
    };
    await openPlayers();
    for (const role of ["phone-previous", "phone-facts"]) await expect(board(page).locator(`[data-role="${role}"]`), "premise: the board has no room").toHaveCount(0);

    await expect(detail("phone-previous").locator("p > span")).toHaveText([`Over 1, ${names.away[0]}`, "13 runs"]);
    await expect(detail("phone-ball-before")).toHaveText(["4", "wd2", "·", "1", "b2", "W", "4"]);
    await expect(detail("phone-fact")).toHaveText(["Partnership5 (2)", `Last wicket${names.home[0]}9/1`, "Extras4"]);
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.role), "the sheet has the focus, as ever").toBe("phone-sheet");

    /** The picks a finger can reach as the sheet opens, and what of the detail is cut, off the sheet or under something. */
    const look = () =>
      players.evaluate((sheet) => {
        const met = (part: Element) => {
          const { left, right, top, bottom } = part.getBoundingClientRect();
          return [top + 2, (top + bottom) / 2, bottom - 2].every((y) => part.contains(document.elementFromPoint((left + right) / 2, y)));
        };
        const all = (selector: string) => [...sheet.querySelectorAll<HTMLElement>(selector)];
        // Names may be cut short, with an ellipsis. No label and no figure may.
        const whole = all('[data-role="phone-previous"] p > span:last-child, [data-role="phone-ball-before"], [data-role="phone-fact"] dt, [data-role="phone-fact"] dd > span:last-child');
        return {
          texts: whole.length,
          seen: {
            scrolled: sheet.parentElement!.scrollTop,
            wide: sheet.scrollWidth - sheet.clientWidth,
            picks: all('[data-role="context-chip"][data-slot-kind="person"]').map(met),
            detail: all('[data-role="phone-previous"], [data-role="phone-fact"]').map(met),
            cut: whole.filter((it) => {
              const words = document.createRange();
              words.selectNodeContents(it);
              return words.getBoundingClientRect().width > it.getBoundingClientRect().width + 0.01;
            }).map((it) => it.textContent),
          },
        };
      });
    const ALL = { scrolled: 0, wide: 0, picks: [true, true, true], detail: Array(4).fill(true), cut: [] };
    let looked = 0;
    for (const height of [568, 664, 740, 844]) {
      await page.setViewportSize({ width, height });
      await expect.poll(async () => (await look()).seen, { message: `${width}x${height}` }).toEqual(ALL);
      await expectNoScroll(page, `${width}x${height}`);
      looked += (await look()).texts;
    }

    // A ball from somewhere else, while the sheet is open. Without the live channel the pad asks for it at its own pace.
    await page.setViewportSize({ width, height: MEDIUM_SHORT.height });
    await post(request, match.fixtureId, "cricket.ball", { over: 1, ballInOver: 2, striker: match.home[2], nonStriker: match.home[1], bowler: match.away[1], runs: { bat: 0, extras: { kind: "legbye", runs: 1 } } });
    await expect(detail("phone-fact")).toHaveText(["Partnership6 (3)", `Last wicket${names.home[0]}9/1`, "Extras5"], { timeout: POLL_MS + LANDS_MS });

    // The longest words the four languages have for it, on the lowest screen.
    await page.setViewportSize({ width, height: 568 });
    for (const [locale, word] of [["es", "Extras"], ["fr", "Extras"], ["nl", "Partnerschap"]] as const) {
      await page.context().addCookies([{ name: "seazn_locale", value: locale, url: page.url() }]);
      await page.reload({ waitUntil: "load" });
      await openPlayers();
      await expect(detail("phone-facts"), locale).toContainText(word);
      await expect.poll(async () => (await look()).seen, { message: `${locale} ${width}x568` }).toEqual(ALL);
      looked += (await look()).texts;
    }
    console.log(`[phone-pad ${projectTag()}] match detail in Players at 4 heights and in 3 more languages, ${looked} texts whole`);
    // The total, seven balls, and a label and a figure in each of the three boxes.
    expect(looked).toBe(7 * 14);
  });

  test("a notice of two lines and a refusal of several: the board makes room for them, never a scroll, and the keys stay", async ({ browser, request }) => {
    test.setTimeout(budget(60));
    // A chase, for its second line, with two people who bowl: one is relieved by the other in the first over, so neither may bowl the next.
    const match = await seedMatch(request, `Phone room ${TAG}-${projectTag()}`, { home: HOME.slice(0, 2), away: AWAY });
    const [a, b] = match.home as [string, string];
    const [f, g] = match.away as [string, string];
    const bowl = (over: number, ballInOver: number, [striker, nonStriker]: [string, string], bowler: string, bat: number) => post(request, match.fixtureId, "cricket.ball", { over, ballInOver, striker, nonStriker, bowler, runs: { bat } });
    await post(request, match.fixtureId, "core.start", {});
    await bowl(0, 1, [a, b], f, 6);
    await post(request, match.fixtureId, "cricket.innings.close", { reason: "other" });
    for (const ball of [1, 2, 3]) await bowl(0, ball, [f, g], a, 0);

    const width = viewport().width;
    const page = await courtside(browser, request, match.fixtureId, { width, height: 844 });
    const LOCALES = ["en", "es", "fr", "nl"] as const;
    const speak = async (locale: string) => {
      await page.context().addCookies([{ name: "seazn_locale", value: locale, url: page.url() }]);
      await page.reload({ waitUntil: "load" });
      await expect(phoneKeys(page)).toBeVisible({ timeout: 30_000 });
      await phoneGuardGone(page);
    };
    const refusal = phonePad(page).locator('[data-role="v3-rejection"]');
    const notice = board(page).locator('[data-role="phone-board-notice"]');
    /** What does not fit: the board over its box, words cut off, the keys under the edge. */
    const tooMuch = () =>
      board(page).evaluate((el) => {
        const box = el.parentElement!;
        const words = document.querySelectorAll<HTMLElement>('[data-role="v3-rejection"], [data-role="phone-board-notice"]');
        const keys = document.querySelector('[data-role="phone-keys"]')!.getBoundingClientRect();
        return {
          scrolls: box.scrollHeight - box.clientHeight,
          cut: [...words].filter((it) => it.scrollHeight > it.clientHeight).map((it) => it.textContent),
          keysUnderTheEdge: Math.max(0, Math.round(keys.bottom - window.innerHeight)),
        };
      });
    const NOTHING = { scrolls: 0, cut: [], keysUnderTheEdge: 0 };
    const tall = async (part: Locator, one: number) => ((await part.evaluate((el) => (el as HTMLElement).offsetHeight)) > one ? 1 : 0);
    let looked = 0;

    // The refusals are the words of real ones, answered here in the place of the server.
    let longLines = 0;
    const REFUSALS: [code: string, status: number, heights: number[]][] = [
      ["UNDO_WICKET_NOT_LATEST", 409, [844, 821, 759, 664, 655, 568]],
      ["ALREADY_DECIDED", 422, [844, 821, 759, 664, 655, 644]],
    ];
    for (const locale of LOCALES) {
      for (const [code, status, heights] of REFUSALS) {
        await page.setViewportSize({ width, height: 844 });
        await speak(locale);
        const keysAt = new Map<number, KeyBox[]>();
        for (const height of heights) {
          await page.setViewportSize({ width, height });
          await expect.poll(tooMuch, { message: `${locale} ${width}x${height} with no refusal` }).toEqual(NOTHING);
          keysAt.set(height, await keyBoxes(page));
        }
        await page.route(/\/events$/, (route) => (route.request().method() === "POST" ? route.fulfill({ status, json: { ok: false, error: { code, message: "refused by the test" } } }) : route.continue()), { times: 1 });
        await phoneKey(page, "run1").tap();
        await expect(refusal).toBeVisible({ timeout: LANDS_MS });
        for (const height of heights) {
          const where = `${locale} ${width}x${height} with ${code}`;
          const were = keysAt.get(height)!;
          const moved = async () => (await keyBoxes(page)).filter((key, i) => (["x", "y", "width", "height"] as const).some((side) => Math.abs(key[side] - were[i]![side]) > 0.5)).map(({ id }) => id);
          await page.setViewportSize({ width, height });
          await expect.poll(async () => ({ ...(await tooMuch()), moved: await moved() }), { message: where }).toEqual({ ...NOTHING, moved: [] });
          expect(were, `${where}: rig, all the keys were compared`).toHaveLength(13);
          looked++;
        }
        longLines += await tall(phonePad(page).locator('[data-role="phone-last"]'), 44);
      }
    }
    expect(longLines, "rig: a refusal took more than the line has").toBeGreaterThanOrEqual(LOCALES.length);

    await post(request, match.fixtureId, "cricket.bowler.change", { bowler: b, reason: "incapacitated" });
    for (const ball of [4, 5, 6]) await bowl(0, ball, [f, g], b, 0);
    let twoLines = 0;
    for (const locale of LOCALES) {
      await page.setViewportSize({ width, height: 844 });
      await speak(locale);
      await expect(notice, `${locale}: nobody may bowl`).toBeVisible({ timeout: 30_000 });
      await expect(phoneSheet(page), "and nobody is asked for").toHaveCount(0);
      // The ends and the middle of the three spans in which one line more was a scroll.
      for (const height of [832, 826, 821, 770, 764, 759, 666, 664, 659, 655]) {
        await page.setViewportSize({ width, height });
        await expect.poll(tooMuch, { message: `${locale} ${width}x${height} with nobody to bowl` }).toEqual(NOTHING);
        looked++;
      }
      twoLines += await tall(notice, 16);
    }
    console.log(`[phone-pad ${projectTag()}] ${looked} boards with a long notice or refusal, ${longLines} tall lines, ${twoLines} notices of two lines`);
    expect(looked).toBe(4 * 12 + 4 * 10);
    expect(twoLines, "rig: French needs two lines at every width").toBeGreaterThan(0);
  });

  test("a super over with a wicket: the batter named to walk in is the one who faces, though another was next", async ({ browser, request }) => {
    test.setTimeout(budget(14));
    const match = await seedMatch(request, `Phone super ${TAG}-${projectTag()}`);
    const division = await apiJson<{ config: Record<string, unknown> }>(request, `/api/v1/divisions/${match.divisionId}`);
    await setDivisionConfigSql(match.divisionId, { ...division.data!.config, superOver: true });
    // One run each: a tie, and the super over is due. The side that batted second opens it.
    const single = (striker: string, nonStriker: string, bowler: string) => ({ over: 0, ballInOver: 1, striker, nonStriker, bowler, runs: { bat: 1 } });
    await post(request, match.fixtureId, "core.start", {});
    await post(request, match.fixtureId, "cricket.ball", single(match.home[0]!, match.home[1]!, match.away[0]!));
    await post(request, match.fixtureId, "cricket.innings.close", { reason: "other" });
    await post(request, match.fixtureId, "cricket.ball", single(match.away[0]!, match.away[1]!, match.home[0]!));
    await post(request, match.fixtureId, "cricket.innings.close", { reason: "other" });
    const superBalls = async () => (await ledger(request, match.fixtureId)).filter(({ type }) => type === "cricket.superover.ball").map(({ payload }) => payload);
    expect(await superBalls(), "premise: no ball of it is in yet").toEqual([]);

    const page = await courtside(browser, request, match.fixtureId);
    const question = phoneQuestion(page);
    await expect(question.locator("h2")).toContainText("Super over", { timeout: 30_000 });
    const [striker, nonStriker, next, named] = match.away as [string, string, string, string];
    await answerOpeners(page, striker, nonStriker);
    await answerBowler(page, match.home[1]!);
    await phoneKey(page, "run4").tap();
    await expect.poll(async () => (await superBalls()).length, { timeout: LANDS_MS }).toBe(1);
    await expect(board(page).locator('[data-role="phone-ball"]'), "the chase ended on a first ball too, and it is not in this strip").toHaveText(["4"]);

    await phoneKey(page, "wicket").tap();
    await phoneOption(page, "bowled").tap();
    await expect(phonePerson(page, next), "premise: the third in the order is offered, and first").toBeVisible();
    expect(await phoneSheet(page).locator("[data-candidate-id]").first().getAttribute("data-candidate-id")).toBe(next);
    await phonePerson(page, named).tap();
    await expect.poll(async () => (await superBalls()).length, { timeout: LANDS_MS }).toBe(2);

    // The wicket's own answer is marked, and it goes in on Confirm.
    await expect(question.locator("h2")).toHaveText("Who walks in?");
    await expect(phonePerson(page, named)).toHaveAttribute("aria-pressed", "true");
    await expect(phoneSheet(page).locator(`[data-candidate-id="${striker}"]`), "who is out is not offered").toHaveCount(0);
    await question.locator('[data-role="phone-question-confirm"]').tap();
    await expect(question).toHaveCount(0);
    await expect(board(page).locator('li[aria-current="true"]')).toContainText(AWAY[3]!);
    await phoneKey(page, "run2").tap();
    await expect.poll(async () => (await superBalls()).length, { timeout: LANDS_MS }).toBe(3);
    const last = (await superBalls()).at(-1)!;
    expect(last).toMatchObject({ striker: named, nonStriker, bowler: match.home[1], runs: { bat: 2 } });
    await expect(board(page)).toContainText("6/1");
  });

  test("who walks in: the name can be changed until they face, and a retirement asks for one too", async ({ browser, request }) => {
    test.setTimeout(budget(18));
    const match = await seedMatch(request, `Phone incoming ${TAG}-${projectTag()}`, { home: [...HOME, "Ruth Adeyemi"], away: AWAY });
    const [one, two, three, four, five] = match.home as [string, string, string, string, string];
    const sent = async (type: string) => (await ledger(request, match.fixtureId)).filter((entry) => entry.type === type).map(({ payload }) => payload);
    const balls = async (count: number) => {
      await expect.poll(async () => (await sent("cricket.ball")).length, { timeout: LANDS_MS }).toBe(count);
      return (await sent("cricket.ball")).at(-1)!;
    };
    await post(request, match.fixtureId, "core.start", {});
    const page = await courtside(browser, request, match.fixtureId);
    await answerOpeners(page, one, two);
    await answerBowler(page, match.away[0]!);
    await phoneKey(page, "run0").tap();
    await balls(1);

    // Out: the fourth in the order is named, then the third instead, before the next ball.
    await phoneKey(page, "wicket").tap();
    await phoneOption(page, "bowled").tap();
    await phonePerson(page, four).tap();
    expect(await balls(2)).toMatchObject({ wicket: { out: one, incoming: four } });
    const facing = board(page).locator('li[aria-current="true"]');
    await expect(facing).toContainText(HOME[3]!);
    await phonePad(page).locator('[data-role="phone-open-players"]').first().tap();
    await phoneSheet(page).getByRole("button", { name: /^Striker: / }).tap();
    await phonePerson(page, three).tap();
    await dismissPhoneSheet(page);
    await expect(phoneSheet(page)).toHaveCount(0);
    await expect(facing).toContainText(HOME[2]!);
    await phoneKey(page, "run0").tap();
    expect(await balls(3), "the name picked last is the one who faced").toMatchObject({ striker: three, nonStriker: two });

    // Retired: who, why, and who walks in.
    await openPhoneMore(page);
    await phoneSheet(page).locator('[data-more="retire"]').tap();
    await phonePerson(page, two).tap();
    await phoneOption(page, "hurt").tap();
    await expect(phoneSheet(page)).toContainText("Who walks in?");
    const offered = await phoneSheet(page).locator("[data-candidate-id]").evaluateAll((all) => all.map((el) => el.getAttribute("data-candidate-id")));
    expect(offered, "nobody who is out or at the crease").toEqual([four, five]);
    await phonePerson(page, five).tap();
    await expect.poll(async () => (await sent("cricket.retire")).length, { timeout: LANDS_MS }).toBe(1);
    expect((await sent("cricket.retire"))[0]).toMatchObject({ person: two, reason: "hurt", incoming: five });
    await expect(board(page)).toContainText("Ruth Adeyemi");
  });

  test("every control the pad has at 1280 is a key, a More row or a row of the Match menu here", async ({ browser, page, request }) => {
    test.skip(viewport().width !== 320, "one width is enough: the layout has one set of controls below 768");
    test.setTimeout(budget(40));
    const match = await seedMatch(request, `Phone controls ${TAG}`);
    const [a, b] = match.home as [string, string];
    const [f] = match.away as [string];
    const path = await fixturePath(request, match.fixtureId);
    const { cookies, origins } = await page.context().storageState();
    const desk = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState: { cookies, origins } });
    opened.push(() => desk.close());
    const wide = await desk.newPage();

    const texts = (rows: Locator) => rows.evaluateAll((all) => all.filter((el) => (el as HTMLElement).offsetHeight > 0).map((el) => (el.textContent ?? "").trim()));
    const ids = (rows: Locator, attribute: string) => rows.evaluateAll((all, name) => all.filter((el) => (el as HTMLElement).offsetHeight > 0).map((el) => el.getAttribute(name)!), attribute);
    const pad = wide.getByTestId("score-pad");
    let compared = 0;
    const report: string[] = [];

    const compare = async (state: string, { byBall = true } = {}) => {
      await wide.goto(path, { waitUntil: "load" });
      await expect(pad.locator('[data-role="v3-scorebug"]')).toBeVisible({ timeout: 30_000 });
      const tiles = (await ids(pad.locator("[data-tile-id]"), "data-tile-id")).filter((id) => id !== "more");
      const takesBack = await pad.locator('[data-role="v3-ribbon-undo"]').count();
      const chips = await texts(pad.locator('[data-role="context-chip"]'));
      const recording = await pad.locator('[data-role="v3-recording-chip"]').count();
      const history = await pad.locator('[data-role="v3-activity"]').count();
      const moreTile = pad.locator('[data-tile-id="more"]');
      const actions: string[] = [];
      if ((await moreTile.count()) > 0 && (await moreTile.isEnabled())) {
        await moreTile.click();
        const list = pad.locator('[data-role="v3-sheet"]');
        await expect(list).toBeVisible();
        actions.push(...(await texts(list.locator("button"))).filter((text) => text !== "Cancel"));
      }

      await page.goto(path, { waitUntil: "load" });
      await openPhonePad(page);
      await expect(board(page)).toBeVisible({ timeout: 30_000 });
      await phoneGuardGone(page);
      // The whole pad, not the keys alone: once the match is over Undo is on the line that says what was last recorded.
      const keys = await ids(phonePad(page).locator("[data-key]"), "data-key");
      await openPhoneMore(page);
      const moreIds = await ids(phoneSheet(page).locator("[data-more]"), "data-more");
      const moreRows = await texts(phoneSheet(page).locator("button"));
      await openPhoneMenu(page);
      const menu = {
        recording: await phoneSheet(page).locator('[data-role="v3-recording-chip"]').count(),
        history: await phoneSheet(page).locator('[data-role="v3-activity"]').count(),
      };

      const missing = [
        ...tiles.filter((id) => !keys.includes(id) && !moreIds.includes(id)),
        ...actions.filter((text) => !moreRows.includes(text)),
        ...(takesBack > 0 && !keys.includes("undo") ? ["Take back"] : []),
        ...(recording > 0 && menu.recording === 0 ? ["the recording level"] : []),
        ...(history > 0 && menu.history === 0 ? ["the activity list"] : []),
      ];
      const count = tiles.length + actions.length + (takesBack > 0 ? 1 : 0) + recording + history;
      compared += count;
      expect(count, `${state}: the wide pad has controls`).toBeGreaterThan(0);
      expect(missing, `${state}: not on the phone`).toEqual([]);

      // The picks are controls too. On a phone they are answers to a question, or in the Players sheet.
      await dismissPhoneSheet(page);
      await expect(phoneSheet(page).and(page.locator('[aria-label="Match"]'))).toHaveCount(0);
      let picksCompared = 0;
      // An innings scored over by over uses nobody's name: the wide pad still shows its picks there, and the phone lists no players.
      if (!byBall) await expect(phonePad(page).locator('[data-role="phone-open-players"]')).toHaveCount(0);
      else if (chips.length > 0 && (await phoneQuestion(page).count()) === 0) {
        await phonePad(page).locator('[data-role="phone-open-players"]').first().click();
        const picks = await texts(phonePad(page).locator('[data-role="phone-players"] [data-role="context-chip"]'));
        expect(picks, `${state}: the picks`).toEqual(chips);
        picksCompared = chips.length;
        compared += picksCompared;
      }
      report.push(`${state}: ${count} (${tiles.length} tiles, ${actions.length} More actions), ${picksCompared} picks`);
    };

    const bowl = (ballInOver: number, runs: object) => post(request, match.fixtureId, "cricket.ball", { over: 0, ballInOver, striker: a, nonStriker: b, bowler: f, runs });
    await post(request, match.fixtureId, "core.start", {});
    await compare("before the first ball");
    await bowl(1, { bat: 0 });
    await compare("ball by ball");
    await bowl(2, { bat: 0, extras: { kind: "noball", runs: 1 } });
    await compare("a free hit due");
    for (const n of [2, 3, 4, 5, 6]) await bowl(n, { bat: 0 });
    await compare("the over done");
    await post(request, match.fixtureId, "cricket.innings.close", { reason: "other" });
    await compare("between innings");
    // One over of the chase: level with the no-ball's own run, and the innings still open.
    await post(request, match.fixtureId, "cricket.innings.summary", { runs: 1, wickets: 1, legalBalls: 6, partial: true });
    await compare("scored over by over", { byBall: false });
    await post(request, match.fixtureId, "cricket.innings.close", { reason: "other" });
    await compare("over, a tie");

    console.log(`[phone-pad controls] ${compared} controls compared, 0 missing: ${report.join("; ")}`);
    expect(report).toHaveLength(7);
  });
});

test("from 768 up there is no phone pad: the start and the pad are the page's own", async ({ browser, page, request }) => {
  test.skip(PHONE(), "a phone has the phone pad");
  test.setTimeout(budget(4));
  const match = await seedMatch(request, `Tablet pad ${TAG}-${projectTag()}`);
  const link = await courtside(browser, request, match.fixtureId);
  await expect(link.getByTestId("score-start-match")).toBeVisible({ timeout: 30_000 });
  await expect(phonePad(link)).toHaveCount(0);
  await post(request, match.fixtureId, "core.start", {});
  await link.reload({ waitUntil: "load" });
  await page.goto(await fixturePath(request, match.fixtureId), { waitUntil: "load" });
  for (const where of [link, page]) {
    expect(isPhoneWidth(where)).toBe(false);
    await expect(where.locator('[data-role="pad-v3"]')).toBeVisible({ timeout: 30_000 });
    await expect(where.locator('[data-role="pad-v3"] [data-tile-id="run1"]')).toBeVisible();
    await expect(phonePad(where)).toHaveCount(0);
    await expect(where.getByTestId("phone-pad-open")).toHaveCount(0);
    await expectNoHorizontalScroll(where);
  }
});
