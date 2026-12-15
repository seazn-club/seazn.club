// The product pages (/product/streaming, /sports/cricket) in a browser: what the unit suites cannot see. Those run
// without a DOM, so the taps, the fold, the menus, real overflow and the no-script page are all proven here.
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { BoardgameScoring, DECISIVE_METHODS, DRAWN_METHODS } from "@seazn/engine/sports/boardgame";
import { expectNoHorizontalScroll } from "./helpers";
import EN from "../src/dictionaries/en/marketing.json" with { type: "json" };
import { CHECKIN_EXTEND_MAX, CHECKIN_EXTEND_STEP_MINUTES } from "../src/lib/checkin-extend";
import { DEMO_METHODS } from "../src/lib/marketing/chess-demo-model";
import { SPORT_PAGES } from "../src/lib/marketing/sport-pages";

test.use({ storageState: { cookies: [], origins: [] } });

const RALLY_PAGES = ["/sports/badminton", "/sports/table-tennis", "/sports/volleyball"] as const;
const GOAL_PAGES = ["/sports/football", "/sports/hockey", "/sports/ice-hockey"] as const;
const PAGES = ["/product/streaming", "/product/remote-scoring", "/product/format", "/product/scheduling", "/product/sponsoring", "/product/match-day", "/product/registration", "/sports/cricket", ...RALLY_PAGES, ...GOAL_PAGES, "/sports/tennis", "/sports/chess"] as const;
/** How many pad keys each sport family's demo offers, by page: every one must be a real tap target. */
const PAD_KEYS: Record<string, [selector: string, count: number]> = {
  ...Object.fromEntries(RALLY_PAGES.map((p) => [p, ['[data-testid^="rally-point-"]', 2]])),
  ...Object.fromEntries(GOAL_PAGES.map((p) => [p, ['[data-testid^="goal-key-"]', 5]])),
  "/sports/tennis": ['[data-testid^="tennis-point-"]', 2],
  // Sponsoring opens on an online invoice: four tiers, three methods, its three go-live rules, and a draft's two steps.
  "/product/sponsoring": ['[data-testid^="sponsor-tier-"], [data-testid^="sponsor-method-"], [data-testid^="sponsor-rule-"], [data-testid^="sponsor-step-"]', 12],
  // Match Day opens with two free courts to call and one match whose result can go in.
  "/product/match-day": ['[data-testid="md-demo"] [data-act]', 3],
  // Registration opens with two ways to enter, one unpaid entry that can pay and five paid ones that can withdraw.
  "/product/registration": ['[data-testid="reg-demo"] [data-act]', 8],
  // /sports/chess has no entry here on purpose: its demo is two panels and only the open one is in the DOM, so the
  // tap-target check measures it through chessControlHeights(), which switches the mode between two measurements.
};
const WIDTHS = [320, 768, 1280] as const;

const score = (page: Page, id: "chase-score" | "chase-mc-score" | "chase-stream-score") => page.getByTestId(id);

/**
 * Answer the cookie banner on the page that is already open (see `visit`). Reject is the banner's button that is not
 * Accept (`cookie-accept`), so this works on a prefixed page, where the label is in that language.
 */
async function answerBanner(page: Page) {
  const banner = page.getByTestId("cookie-consent");
  await banner.locator('button:not([data-testid="cookie-accept"])').click();
  await expect(banner).toBeHidden();
}

/** The serious and critical accessibility violations on the page as it stands now, one line each. */
async function seriousViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.length} — ${v.nodes[0]?.target}`);
}

/**
 * Open a page as a first-time visitor and answer the cookie banner. The banner is fixed bottom-left, which is exactly
 * where the pad sits on a desktop first view, so a visitor has to answer it before the keys are reachable; the tests
 * do what that visitor does rather than pretending the banner is not there.
 */
async function visit(page: Page, path: string) {
  await page.goto(path);
  await answerBanner(page);
}

// --- the chess demo: what the page is expected to show, from the engine's and the app's own declarations ----------
const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
/** One of the demo's English labels (`sport.chess.demo.<key>`), so a copy edit moves the test with the page. */
function chessLabel(key: string, vars: Record<string, string | number> = {}): string {
  const raw = (EN as Record<string, string>)[`sport.chess.demo.${key}`];
  if (!raw) throw new Error(`no English label sport.chess.demo.${key}`);
  return fill(raw, vars);
}
/** Minutes after midnight as a 24-hour clock face, the way the Match Day panel draws a check-in deadline. */
const clockFace = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** The engine's board-game scoring, in ITS half-points (a win is 2, a draw 1): a chess score prints them halved. */
const CHESS_POINTS = BoardgameScoring.parse({});
const printedScore = (halfPoints: number) => {
  expect([0, 1, 2], `the engine's half-points ${halfPoints} are ones a chess score can print as 0, ½ or 1`).toContain(halfPoints);
  return halfPoints === 1 ? "½" : String(halfPoints / 2);
};
/** What each side's score reads for each result, white first: 1 and 0, ½ and ½, 0 and 1. */
const CHESS_RESULTS = [
  { result: "white", white: CHESS_POINTS.win, black: CHESS_POINTS.loss },
  { result: "draw", white: CHESS_POINTS.draw, black: CHESS_POINTS.draw },
  { result: "black", white: CHESS_POINTS.loss, black: CHESS_POINTS.win },
] as const;
/** The endings the pad offers: the demo's chips that the engine really has on that side of the result. */
const WIN_ENDINGS = DEMO_METHODS.win.filter((id) => (DECISIVE_METHODS as readonly string[]).includes(id));
const DRAW_ENDINGS = DEMO_METHODS.draw.filter((id) => (DRAWN_METHODS as readonly string[]).includes(id));
/** The demo's controls in each mode: the two mode buttons and board 1's +5 min; the three result keys, the win's endings and Take back. */
const CHESS_ONLINE_CONTROLS = 3;
const CHESS_OTB_CONTROLS = CHESS_RESULTS.length + WIN_ENDINGS.length + 1;

/**
 * Every control of the chess demo, measured in both modes. The page opens on Online Chess (its switch and board 1's
 * +5 min); Over the board is reached through its own switch, and Take back only enables once a result is on the pad,
 * so a win is recorded first, which also brings that result's ending chips in.
 */
async function chessControlHeights(page: Page): Promise<number[]> {
  await answerBanner(page);
  const heights = (sel: string) => page.locator(sel).evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  const online = await heights('[data-testid^="chess-mode-"], [data-testid="chess-extend-1"]');
  expect(online.length, "Online Chess: the two mode buttons and board 1's +5 min").toBe(CHESS_ONLINE_CONTROLS);
  await page.getByTestId("chess-mode-otb").click();
  await page.getByTestId("chess-result-white").click();
  await expect(page.getByTestId("chess-undo")).toBeEnabled();
  const otb = await heights('[data-testid^="chess-result-"], [data-testid^="chess-method-"], [data-testid="chess-undo"]');
  expect(otb.length, "Over the board: three result keys, the win's endings and Take back").toBe(CHESS_OTB_CONTROLS);
  return [...online, ...otb];
}

/** Tap a pad key the way a finger would: only if the key is what is actually on top at its centre. */
async function tapKey(page: Page, key: string) {
  const k = page.getByTestId(`chase-key-${key}`);
  await k.scrollIntoViewIfNeeded();
  const onTop = await k.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el;
  });
  expect(onTop, `key ${key} is the top element at its own centre`).toBe(true);
  await k.click();
}

/** Lazy pictures only load near the viewport: walk the page so every one has had its chance. */
async function walkPage(page: Page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += window.innerHeight / 2) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
    window.scrollTo(0, 0);
  });
}

test.describe("product pages: the working demo", () => {
  test("cricket: a tap moves the pad, the match page tile and the stream tile; undo puts all three back", async ({ page }) => {
    await visit(page, "/sports/cricket");
    // The pad and the match page write the score "27/2"; the stream's strip draws it as the broadcast design does, "27-2".
    const everywhere = async (runs: number, wkts: number) => {
      for (const id of ["chase-score", "chase-mc-score"] as const) await expect(score(page, id)).toHaveText(`${runs}/${wkts}`);
      await expect(score(page, "chase-stream-score")).toHaveText(`${runs}-${wkts}`);
    };
    await everywhere(27, 2);
    await expect(page.getByTestId("chase-need")).toContainText("22");
    await expect(page.getByTestId("chase-stream-need")).toContainText("22");

    await tapKey(page, "4");
    await everywhere(31, 2);
    await expect(page.getByTestId("chase-need")).toContainText("18");
    await expect(page.getByTestId("chase-stream-need")).toContainText("18");

    await tapKey(page, "out");
    await expect(score(page, "chase-mc-score")).toHaveText("31/3");
    await tapKey(page, "wide");
    await expect(score(page, "chase-stream-score")).toHaveText("32-3");

    for (let i = 0; i < 3; i++) await page.getByTestId("chase-undo").click();
    await everywhere(27, 2);
    // Nothing left to take back: a fourth press changes nothing.
    await page.getByTestId("chase-undo").click();
    await expect(score(page, "chase-score")).toHaveText("27/2");
  });

  // The strip's crease and bowler move with the pad as the real strip's do: a four goes to the facing batter and the bowler,
  // a single crosses the batters, a wicket brings the next batter in. Worked by hand from the opening (14 (11) and 9 (7) at the
  // crease, the bowler 0 for 1 after one ball of the over).
  test("cricket: the strip's batters and bowler follow the pad", async ({ page }) => {
    await visit(page, "/sports/cricket");
    const batters = page.getByTestId("chase-batter");
    const strikerRuns = () => batters.first().locator(".mkp-cx-sc b").innerText();
    await expect(batters).toHaveCount(2);
    await expect(batters.first()).toHaveAttribute("data-on-strike", "1");
    await expect(batters.first().locator(".mkp-cx-sc")).toHaveText("14 (11)");
    await expect(page.getByTestId("chase-figures")).toHaveText("0-1 (0.1)");

    await tapKey(page, "4");
    await expect.poll(strikerRuns).toBe("18");
    await expect(page.getByTestId("chase-figures")).toHaveText("0-5 (0.2)");
    await expect(page.getByTestId("chase-chip")).toHaveCount(2);

    // a single: the batter who was not facing now is, and keeps his own 9
    await tapKey(page, "1");
    await expect.poll(strikerRuns).toBe("9");
    await expect(batters.first()).toHaveAttribute("data-on-strike", "1");

    // a wicket: the new batter comes in on nought, off no balls
    await tapKey(page, "out");
    await expect.poll(strikerRuns).toBe("0");
    await expect(batters.first().locator(".mkp-cx-sc em")).toHaveText("(0)");

    for (let i = 0; i < 3; i++) await page.getByTestId("chase-undo").click();
    await expect.poll(strikerRuns).toBe("14");
    await expect(page.getByTestId("chase-figures")).toHaveText("0-1 (0.1)");
  });

  for (const path of RALLY_PAGES) {
    test(`${path}: a point moves the pad, the match page tile and the stream tile; take back undoes it; the match can be won`, async ({ page }) => {
      await visit(page, path);
      const demo = page.getByTestId("rally-demo");
      const num = async (id: string) => Number(await page.getByTestId(id).innerText());
      const [a0, b0] = [await num("rally-score-a"), await num("rally-score-b")];
      expect(a0, "the opening score is a real mid-set score").toBeGreaterThan(b0);
      expect(b0).toBeGreaterThan(0);
      const setsBefore = await page.getByTestId("rally-set").count();
      expect(setsBefore).toBeGreaterThanOrEqual(2);

      await page.getByTestId("rally-point-b").click();
      await expect(page.getByTestId("rally-score-b")).toHaveText(String(b0 + 1));
      await expect(page.getByTestId("rally-mc-score-b")).toHaveText(String(b0 + 1));
      await expect(page.getByTestId("rally-stream-score")).toHaveText(`${a0}-${b0 + 1}`);
      await page.getByTestId("rally-undo").click();
      await expect(page.getByTestId("rally-score-b")).toHaveText(String(b0));
      await expect(page.getByTestId("rally-stream-score")).toHaveText(`${a0}-${b0}`);
      await expect(demo).toHaveAttribute("data-rally-winner", "");

      // The leader is a few points from the match: award them until it is over (bounded, so a dead pad fails here).
      let taps = 0;
      while ((await demo.getAttribute("data-rally-winner")) === "" && taps < 8) {
        await page.getByTestId("rally-point-a").click();
        taps++;
      }
      await expect(demo).toHaveAttribute("data-rally-winner", "a");
      expect(taps, "the opening state is a few points from the end").toBeLessThanOrEqual(4);
      await expect(page.getByTestId("rally-set")).toHaveCount(setsBefore + 1);
      const me = page.getByTestId("rally-table-me").locator("td");
      await expect(me.nth(1)).toHaveText("1");
      await expect(me.nth(2)).toHaveText("1");
      // Over: another point changes nothing.
      const final = await page.getByTestId("rally-stream-score").innerText();
      await page.getByTestId("rally-point-b").click();
      await expect(page.getByTestId("rally-stream-score")).toHaveText(final);
    });
  }

  for (const path of GOAL_PAGES) {
    test(`${path}: a goal moves the pad, the match page tile and the stream tile; a card joins the timeline; full time settles the table`, async ({ page }) => {
      await visit(page, path);
      const demo = page.getByTestId("goal-demo");
      const num = async (id: string) => Number(await page.getByTestId(id).innerText());
      const [a0, b0] = [await num("goal-score-a"), await num("goal-score-b")];
      expect(a0, "the demo opens level").toBe(b0);
      const events0 = await page.getByTestId("goal-event").count();

      await page.getByTestId("goal-key-goal-a").click();
      await expect(page.getByTestId("goal-score-a")).toHaveText(String(a0 + 1));
      await expect(page.getByTestId("goal-mc-score-a")).toHaveText(String(a0 + 1));
      await expect(page.getByTestId("goal-stream-score")).toHaveText(`${a0 + 1}-${b0}`);
      await expect(page.getByTestId("goal-event")).toHaveCount(events0 + 1);

      await page.getByTestId("goal-key-card-b").click();
      await expect(page.getByTestId("goal-event")).toHaveCount(events0 + 2);
      await expect(page.getByTestId("goal-event").last()).toHaveAttribute("data-event-kind", "card");
      await expect(page.getByTestId("goal-stream-score"), "a card changes no score").toHaveText(`${a0 + 1}-${b0}`);
      await page.getByTestId("goal-undo").click();
      await expect(page.getByTestId("goal-event")).toHaveCount(events0 + 1);

      await expect(demo).toHaveAttribute("data-goal-result", "");
      await page.getByTestId("goal-key-fulltime").click();
      await expect(demo).toHaveAttribute("data-goal-result", "a");
      const me = page.getByTestId("goal-table-me").locator("td");
      await expect(me.nth(1)).toHaveText("1");
      await expect(me.nth(2)).toHaveText("1");
      // Over: a late goal changes nothing; take back reopens the match.
      await page.getByTestId("goal-key-goal-b").click();
      await expect(page.getByTestId("goal-stream-score")).toHaveText(`${a0 + 1}-${b0}`);
      await page.getByTestId("goal-undo").click();
      await expect(demo).toHaveAttribute("data-goal-result", "");
    });
  }

  test("tennis: a point moves the call on the pad, the match page tile and the stream tile; the leader can serve it out", async ({ page }) => {
    await visit(page, "/sports/tennis");
    const demo = page.getByTestId("tennis-demo");
    const [a0, b0] = [await page.getByTestId("tennis-call-a").innerText(), await page.getByTestId("tennis-call-b").innerText()];
    expect(a0).not.toBe(b0);
    await expect(page.getByTestId("tennis-stream-score")).toHaveText(`${a0}-${b0}`);
    const cols0 = await page.getByTestId("tennis-setcol-a").count();
    // The set columns read across, on the line of the current call: not stacked above it.
    const tops = await page.locator('[data-testid="tennis-setcol-a"], [data-testid="tennis-mc-call-a"]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().bottom)));
    expect(tops.length).toBe(cols0 + 1);
    expect(Math.max(...tops) - Math.min(...tops), `set columns and the call share a line: ${tops}`).toBeLessThanOrEqual(8);

    await page.getByTestId("tennis-point-b").click();
    // The trailing side draws level: both sides now show the call the leader opened on.
    await expect(page.getByTestId("tennis-call-b")).toHaveText(a0);
    await expect(page.getByTestId("tennis-mc-call-b")).toHaveText(a0);
    await expect(page.getByTestId("tennis-stream-score")).toHaveText(`${a0}-${a0}`);
    await page.getByTestId("tennis-undo").click();
    await expect(page.getByTestId("tennis-call-b")).toHaveText(b0);

    let taps = 0;
    while ((await demo.getAttribute("data-tennis-winner")) === "" && taps < 6) {
      await page.getByTestId("tennis-point-a").click();
      taps++;
    }
    await expect(demo).toHaveAttribute("data-tennis-winner", "a");
    expect(taps).toBeLessThanOrEqual(3);
    await expect(page.getByTestId("tennis-setcol-a")).toHaveCount(cols0);
    await expect(page.getByTestId("tennis-setcol-a").last()).toHaveText("6");
    const me = page.getByTestId("tennis-table-me").locator("td");
    await expect(me.nth(2)).toHaveText("1");
    const final = await page.getByTestId("tennis-stream-score").innerText();
    await page.getByTestId("tennis-point-b").click();
    await expect(page.getByTestId("tennis-stream-score")).toHaveText(final);
  });

  test("chess: +5 min moves board 1's check-in deadline and says so, three presses at most, and the spent extensions survive a visit to Over the board", async ({ page }) => {
    await visit(page, "/sports/chess");
    const demo = page.getByTestId("chess-demo");
    const closes = page.getByTestId("chess-closes-1");
    const answer = page.getByTestId("chess-answer");
    const step = CHECKIN_EXTEND_STEP_MINUTES;
    // The opening deadline is read off the page and only the movement is asserted, so no clock value is typed here.
    const opening = /(\d{2}):(\d{2})/.exec(await closes.innerText());
    expect(opening, "board 1 opens on an HH:MM check-in deadline").not.toBeNull();
    const openMinutes = Number(opening![1]) * 60 + Number(opening![2]);
    await expect(demo).toHaveAttribute("data-mode", "online");
    await expect(answer).toBeEmpty();
    // Board 2 is in play: nothing to extend, and the page has its two boards (so "no button" below is not "no boards").
    await expect(page.getByTestId("chess-board-2")).toHaveAttribute("data-state", "play");
    await expect(page.getByTestId("chess-extend-2")).toHaveCount(0);

    let presses = 0;
    for (let press = 1; press <= CHECKIN_EXTEND_MAX; press++) {
      const button = page.getByTestId("chess-extend-1");
      // The button says how many presses are left, counting down from the cap.
      await expect(button).toHaveText(chessLabel("extend", { minutes: step, left: CHECKIN_EXTEND_MAX - press + 1 }));
      await button.click();
      presses++;
      await expect(answer).toHaveText(chessLabel("answer", { minutes: step, board: 1 }));
      await expect(closes).toHaveText(chessLabel("closes", { time: clockFace(openMinutes + press * step) }));
    }
    expect(presses, "presses made").toBe(CHECKIN_EXTEND_MAX);
    // The cap reached: the button is gone and a line says so in its place.
    await expect(page.getByTestId("chess-extend-1")).toHaveCount(0);
    await expect(page.getByTestId("chess-extend-none-1")).toHaveText(chessLabel("extendNone"));

    // A trip to Over the board and back finds the extensions still spent, the deadline where it was left.
    await page.getByTestId("chess-mode-otb").click();
    await expect(demo).toHaveAttribute("data-mode", "otb");
    await expect(page.getByTestId("chess-panel-online")).toHaveCount(0);
    await expect(page.getByTestId("chess-mode-otb")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("chess-mode-online")).toHaveAttribute("aria-pressed", "false");
    await page.getByTestId("chess-result-draw").click();
    for (const side of ["white", "black"] as const) await expect(page.getByTestId(`chess-score-${side}`)).toHaveText(printedScore(CHESS_POINTS.draw));
    await page.getByTestId("chess-undo").click();
    for (const side of ["white", "black"] as const) await expect(page.getByTestId(`chess-score-${side}`)).toHaveText("–");
    await expect(page.getByTestId("chess-status")).toHaveText(chessLabel("hint"));
    await page.getByTestId("chess-mode-online").click();
    await expect(demo).toHaveAttribute("data-mode", "online");
    await expect(page.getByTestId("chess-extend-1")).toHaveCount(0);
    await expect(page.getByTestId("chess-extend-none-1")).toBeVisible();
    await expect(closes).toHaveText(chessLabel("closes", { time: clockFace(openMinutes + CHECKIN_EXTEND_MAX * step) }));
    await expect(answer).toHaveText(chessLabel("answer", { minutes: step, board: 1 }));
  });

  test("chess: over the board, a result prints the engine's points on both sides and offers only the endings that fit it; Take back restores the opening pad", async ({ page }) => {
    await visit(page, "/sports/chess");
    // The expected endings come from the engine's declarations narrowed to the demo's chips (see WIN_ENDINGS); neither
    // side may be empty, and no id may sit on both sides, or the checks below could not tell a wrong set from a right one.
    expect(WIN_ENDINGS.length, "endings the pad offers for a win").toBeGreaterThan(0);
    expect(DRAW_ENDINGS.length, "endings the pad offers for a draw").toBeGreaterThan(0);
    expect(WIN_ENDINGS.filter((id) => (DRAW_ENDINGS as readonly string[]).includes(id)), "an ending on both sides of the result").toEqual([]);
    await page.getByTestId("chess-mode-otb").click();

    const score = (side: "white" | "black") => page.getByTestId(`chess-score-${side}`);
    const status = page.getByTestId("chess-status");
    const chips = () =>
      page.locator('[data-testid^="chess-method-"]').evaluateAll((els) => els.map((e) => (e.getAttribute("data-testid") ?? "").replace("chess-method-", "")).sort());
    const label = { white: chessLabel("resultWhite"), draw: chessLabel("resultDraw"), black: chessLabel("resultBlack") };

    // The opening pad: no result, no ending question, nothing to take back.
    await expect(score("white")).toHaveText("–");
    await expect(score("black")).toHaveText("–");
    await expect(status).toHaveText(chessLabel("hint"));
    await expect(page.getByTestId("chess-how")).toHaveCount(0);
    await expect(page.getByTestId("chess-undo")).toBeDisabled();

    // A win, a draw, a win the other way: each prints its own scores and only its own endings, and the ending picked
    // for one result is gone when the next is tapped.
    let checked = 0;
    let lastEnding = "";
    for (const r of CHESS_RESULTS) {
      const endings = r.result === "draw" ? DRAW_ENDINGS : WIN_ENDINGS;
      await page.getByTestId(`chess-result-${r.result}`).click();
      await expect(page.getByTestId(`chess-result-${r.result}`)).toHaveAttribute("aria-pressed", "true");
      await expect(score("white")).toHaveText(printedScore(r.white));
      await expect(score("black")).toHaveText(printedScore(r.black));
      await expect(status).toHaveText(label[r.result]);
      await expect.poll(chips, { message: `endings after ${r.result}` }).toEqual([...endings].sort());
      await expect(page.locator('[data-testid^="chess-method-"][aria-pressed="true"]')).toHaveCount(0);
      const ending = endings[0]!;
      await page.getByTestId(`chess-method-${ending}`).click();
      await expect(page.getByTestId(`chess-method-${ending}`)).toHaveAttribute("aria-pressed", "true");
      await expect(status).toContainText(label[r.result]);
      await expect(status).toContainText(chessLabel(`method.${ending}`));
      lastEnding = ending;
      checked++;
    }
    expect(checked, "results played").toBe(CHESS_RESULTS.length);
    expect(lastEnding, "an ending was picked on the last result").not.toBe("");
    // The three results really print three different pairs: the differential the loop above leans on.
    expect(new Set(CHESS_RESULTS.map((r) => `${printedScore(r.white)}-${printedScore(r.black)}`)).size).toBe(CHESS_RESULTS.length);

    // Each mode keeps its own state: away to Online Chess and back, the black win and its ending are as they were left.
    await page.getByTestId("chess-mode-online").click();
    await page.getByTestId("chess-mode-otb").click();
    await expect(score("white")).toHaveText(printedScore(CHESS_POINTS.loss));
    await expect(score("black")).toHaveText(printedScore(CHESS_POINTS.win));
    await expect(page.getByTestId(`chess-method-${lastEnding}`)).toHaveAttribute("aria-pressed", "true");
    await expect(status).toContainText(chessLabel(`method.${lastEnding}`));

    // Take back: the opening pad again, ending question and all.
    await page.getByTestId("chess-undo").click();
    await expect(score("white")).toHaveText("–");
    await expect(score("black")).toHaveText("–");
    await expect(status).toHaveText(chessLabel("hint"));
    await expect(page.getByTestId("chess-how")).toHaveCount(0);
    await expect(page.getByTestId("chess-undo")).toBeDisabled();
    await expect(page.locator('[data-testid^="chess-result-"][aria-pressed="true"]')).toHaveCount(0);
  });

  test("chess: the ticket's stub is a link to the Online Chess band, and following it lands there", async ({ page }) => {
    await visit(page, "/sports/chess");
    // One anchor, and it is the Online Chess band: a second id="online" would send the stub to whichever came first.
    await expect(page.locator("#online")).toHaveCount(1);
    await expect(page.locator("#online")).toHaveAttribute("data-section", "online");
    const stub = page.locator('[data-section="ticket"] a[href="#online"]');
    await expect(stub).toHaveCount(1);
    const topBefore = await page.locator("#online").evaluate((el) => Math.round(el.getBoundingClientRect().top));
    await stub.click();
    await expect(page).toHaveURL(/\/sports\/chess#online$/);
    // The band is on the screen now, and it was not before (the stub sits below it, past the road).
    await expect
      .poll(() => page.locator("#online").evaluate((el) => { const r = el.getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0; }), { message: "the Online Chess band is in view" })
      .toBe(true);
    expect(await page.evaluate(() => window.scrollY), "the page scrolled to the band").toBeGreaterThan(0);
    expect(topBefore, "the band started below the first screen").toBeGreaterThan(await page.evaluate(() => window.innerHeight));
  });

  test("registration: an entry paid by card fills the list and moves the money; a full division waits and pays nothing", async ({ page }) => {
    await visit(page, "/product/registration");
    const demo = page.getByTestId("reg-demo");
    const rows = page.getByTestId("reg-list").locator("li");
    const collected = page.getByTestId("reg-collected");
    const event = page.getByTestId("reg-event");
    const before = { rows: await rows.count(), money: await collected.innerText(), left: Number(await demo.getAttribute("data-spots-left")) };
    expect(before.left).toBeGreaterThan(1);

    // Pay by card: one more row, paid, one place fewer, and more money.
    await demo.locator('[data-act="card"]').click();
    await expect(rows).toHaveCount(before.rows + 1);
    await expect(rows.last()).toHaveAttribute("data-status", "paid");
    await expect(demo).toHaveAttribute("data-spots-left", String(before.left - 1));
    await expect(event).toHaveAttribute("data-event", "paid");
    await expect(collected).not.toHaveText(before.money);
    const afterCard = await collected.innerText();

    // Close without paying: the place is taken, the money is not.
    await demo.locator('[data-act="leave"]').click();
    await expect(rows.last()).toHaveAttribute("data-status", "held");
    await expect(demo).toHaveAttribute("data-spots-left", String(before.left - 2));
    await expect(collected).toHaveText(afterCard);

    // Fill the rest, then one more: the phone offers only the waiting list, and joining it costs nothing.
    for (let left = before.left - 2; left > 0; left--) await demo.locator('[data-act="card"]').click();
    await expect(demo).toHaveAttribute("data-spots-left", "0");
    await expect(demo.locator('[data-act="card"]')).toHaveCount(0);
    const full = await collected.innerText();
    await demo.locator('[data-act="join"]').click();
    await expect(rows.last()).toHaveAttribute("data-status", "waitlisted");
    await expect(demo).toHaveAttribute("data-waiting", "1");
    await expect(collected).toHaveText(full);

    // A withdrawal refunds and offers the place to the one waiting, who has not paid yet.
    await rows.first().locator('[data-act="withdraw"]').click();
    await expect(rows.first()).toHaveAttribute("data-status", "refunded");
    await expect(rows.last()).toHaveAttribute("data-status", "held");
    await expect(event).toHaveAttribute("data-event", "promoted");
    await expect(collected).not.toHaveText(full);

    await page.getByTestId("reg-reset").click();
    await expect(rows).toHaveCount(before.rows);
    await expect(collected).toHaveText(before.money);
  });

  test("match day: a call moves the desk, the phone and the court's camera together, and a busy team is passed over", async ({ page }) => {
    await visit(page, "/product/match-day");
    const court = (i: number) => page.getByTestId(`md-court-${i}`);
    const cam = (i: number) => page.getByTestId("md-cams").locator("li").nth(i);
    const waiting = page.getByTestId("md-waiting");
    await expect(court(1)).toHaveAttribute("data-court-state", "free");
    await expect(waiting).toHaveAttribute("data-waiting", "4");
    await expect(cam(0)).toHaveAttribute("data-stream", "live");

    // Call, then undo: the match goes back and the same one is offered again.
    const offered = await court(1).getByTestId("md-next").innerText();
    await court(1).locator('[data-act="call"]').click();
    await expect(court(1)).toHaveAttribute("data-court-state", "called");
    await expect(page.getByTestId("md-event")).toHaveAttribute("data-event", "call");
    await expect(waiting).toHaveAttribute("data-waiting", "3");
    await expect(court(1).locator('[data-act="call"]')).toHaveCount(0);
    await court(1).locator('[data-act="undo"]').click();
    await expect(court(1)).toHaveAttribute("data-court-state", "free");
    await expect(waiting).toHaveAttribute("data-waiting", "4");
    await expect(court(1).getByTestId("md-next")).toHaveText(offered);

    // Called is not on air; the camera goes live only when the players are on.
    await court(1).locator('[data-act="call"]').click();
    await expect(cam(1)).toHaveAttribute("data-stream", "waiting");
    await court(1).locator('[data-act="start"]').click();
    await expect(court(1)).toHaveAttribute("data-court-state", "playing");
    await expect(cam(1)).toHaveAttribute("data-stream", "live");
    await expect(page.getByTestId("md-phone").locator("li").nth(1)).toHaveAttribute("data-phone-state", "playing");

    // The next match in line has a team still playing on court 1: it is held, named, and the one after is called.
    const held = page.getByTestId("md-held");
    await expect(held).toContainText("Southend Blue Blazers");
    const heldText = await held.innerText();
    await court(2).locator('[data-act="call"]').click();
    await expect(held).toHaveText(heldText);
    await court(2).locator('[data-act="start"]').click();
    // Court 3 has no phone: a match plays there and nothing streams.
    await expect(cam(2)).toHaveAttribute("data-stream", "none");

    // Result in on court 1: the court frees, the held match is released and is what the court now offers.
    await court(0).locator('[data-act="result"]').click();
    await expect(court(0)).toHaveAttribute("data-court-state", "free");
    await expect(cam(0)).toHaveAttribute("data-stream", "waiting");
    await expect(held).toHaveCount(0);
    await expect(page.getByTestId("md-done")).toContainText("1");
    await expect(court(0).getByTestId("md-next")).toContainText("Southend Blue Blazers");

    await page.getByTestId("md-reset").click();
    await expect(waiting).toHaveAttribute("data-waiting", "4");
    await expect(court(0)).toHaveAttribute("data-court-state", "playing");
  });

  test("sponsoring: a sponsor reaches the page and the stream only when the deal's own rule is met, and leaves when it ends", async ({ page }) => {
    await visit(page, "/product/sponsoring");
    const demo = page.getByTestId("sponsor-demo");
    const onPage = page.getByTestId("sponsor-on-page");
    const stream = page.getByTestId("sponsor-stream");
    await expect(demo).toHaveAttribute("data-deal-status", "draft");
    await expect(onPage).toHaveCount(0);

    // Bank or cash, live after I approve: payment alone is not enough.
    await page.getByTestId("sponsor-method-offline").click();
    await page.getByTestId("sponsor-rule-on_approval").click();
    await expect(demo).toHaveAttribute("data-deal-status", "awaiting_payment");
    await expect(page.getByTestId("sponsor-step-approve")).toHaveCount(0);
    await page.getByTestId("sponsor-step-pay").click();
    await expect(demo).toHaveAttribute("data-deal-status", "awaiting_approval");
    await expect(demo).toHaveAttribute("data-deal-money", "paid");
    await expect(onPage).toHaveCount(0);
    await expect(stream).toHaveAttribute("data-on-stream", "false");
    await page.getByTestId("sponsor-step-approve").click();
    await expect(demo).toHaveAttribute("data-deal-status", "live");
    await expect(onPage).toBeVisible();
    await expect(onPage).toContainText("Harbour Bakery");
    await expect(stream).toHaveAttribute("data-on-stream", "true");
    await expect(page.getByTestId("sponsor-log")).toHaveCount(2);

    // The tier decides where on the page, and how many turns on the stream: no two of these read the same.
    const turns: string[] = [];
    for (const tier of ["title", "gold", "partner"] as const) {
      await page.getByTestId(`sponsor-tier-${tier}`).click();
      await expect(page.getByTestId("sponsor-board")).toHaveAttribute("data-board-tier", tier);
      await expect(onPage).toHaveCount(1);
      turns.push(await page.getByTestId("sponsor-turns").innerText());
    }
    expect(new Set(turns).size).toBe(3);

    await page.getByTestId("sponsor-step-end").click();
    await expect(demo).toHaveAttribute("data-deal-status", "ended");
    await expect(onPage).toHaveCount(0);
    await expect(stream).toHaveAttribute("data-on-stream", "false");
    await expect(page.locator('[data-testid^="sponsor-step-"]')).toHaveCount(0);

    // A complimentary deal has no payment to wait for: "When paid" is not offered, and it is live from the start.
    await page.getByTestId("sponsor-method-complimentary").click();
    await expect(page.getByTestId("sponsor-rule-on_payment")).toHaveCount(0);
    // It kept "After I approve", which a complimentary deal also offers, so it waits for that.
    await expect(demo).toHaveAttribute("data-deal-status", "awaiting_approval");
    await page.getByTestId("sponsor-rule-immediate").click();
    await expect(demo).toHaveAttribute("data-deal-status", "live");
    await expect(demo).toHaveAttribute("data-deal-money", "free");
    await page.getByTestId("sponsor-reset").click();
    await expect(demo).toHaveAttribute("data-deal-status", "live");
  });

  test("cricket: a six, a four and a wicket are announced on the stream tile, and the over's last ball adds its summary", async ({ page }) => {
    await visit(page, "/sports/cricket");
    const moment = page.getByTestId("chase-moment");
    await expect(moment).toHaveCount(0);
    const picture = page.getByTestId("chase-stream");
    const out = page.getByTestId("chase-out");
    await expect(out).toHaveCount(0);
    for (const [key, kind, word] of [["6", "six", "SIX"], ["4", "four", "FOUR"], ["out", "out", "WICKET"]] as const) {
      await tapKey(page, key);
      await expect(moment).toHaveAttribute("data-moment", kind);
      await expect(moment).toHaveText(word);
    }
    // The wicket brings the out panel: who went (the opening striker: 14 (11) at the start, a six and a four more, and the wicket ball
    // faced, so 24 (14)), how, and by whom.
    await expect(out).toContainText("Calloway");
    await expect(out).toContainText("24 (14)");
    await expect(out).toContainText("BOWLED");
    await expect(out).toContainText("OUT");
    // Banner and panel sit inside the picture, the banner on the strip and the panel above the banner.
    const [m, v, plate, panel] = await Promise.all([moment.boundingBox(), picture.boundingBox(), page.getByTestId("chase-plate").boundingBox(), out.boundingBox()]);
    expect(m!.x).toBeGreaterThanOrEqual(v!.x - 1);
    expect(m!.x + m!.width).toBeLessThanOrEqual(v!.x + v!.width + 1);
    expect(m!.y + m!.height, "the banner stands on the strip").toBeLessThanOrEqual(plate!.y + plate!.height + 1);
    expect(panel!.y + panel!.height, "the out panel is above the banner").toBeLessThanOrEqual(m!.y + 1);
    expect(panel!.x + panel!.width).toBeLessThanOrEqual(v!.x + v!.width + 1);
    // An ordinary ball clears them; the demo opened one ball into the over, so two more legal balls finish it.
    await tapKey(page, "1");
    await expect(moment).toHaveCount(0);
    await expect(out).toHaveCount(0);
    const card = page.getByTestId("chase-over-card");
    await expect(card).toHaveCount(0);
    await tapKey(page, "2");
    await expect(card).toHaveAttribute("data-over", "4");
    await expect(card).toContainText("END OF OVER");
    await expect(card).toContainText("OVER 4");
    // Every run in the over, worked by hand: the ball on the strip at the start (1), then 6, 4, 0 (the wicket), 1 and 2.
    await expect(page.getByTestId("chase-over-runs")).toHaveText(String(1 + 6 + 4 + 0 + 1 + 2));
    const [c, v2, plate2] = await Promise.all([card.boundingBox(), picture.boundingBox(), page.getByTestId("chase-plate").boundingBox()]);
    expect(c!.x).toBeGreaterThanOrEqual(v2!.x - 1);
    expect(c!.x + c!.width).toBeLessThanOrEqual(v2!.x + v2!.width + 1);
    expect(c!.y + c!.height, "the card is clear of the score plate").toBeLessThanOrEqual(plate2!.y + 1);
    await page.getByTestId("chase-undo").click();
    await expect(card).toHaveCount(0);
  });

  test("cricket: finishing the chase updates the table, and the keys then stop changing the score", async ({ page }) => {
    await visit(page, "/sports/cricket");
    const me = page.getByTestId("chase-table-me").locator("td");
    await expect(me.nth(2)).toHaveText("0");
    await expect(me.nth(3)).toHaveText("0");
    for (let i = 0; i < 4; i++) await tapKey(page, "6");
    await expect(page.getByTestId("chase-demo")).toHaveAttribute("data-chase-end", "won");
    await expect(score(page, "chase-score")).toHaveText("51/2");
    await expect(me.nth(2)).toHaveText("1");
    await expect(me.nth(3)).toHaveText("2");
    await page.getByTestId("chase-key-6").click();
    await page.getByTestId("chase-key-out").click();
    await expect(score(page, "chase-score")).toHaveText("51/2");
    // Taking the last ball back reopens the chase.
    await page.getByTestId("chase-undo").click();
    await expect(page.getByTestId("chase-demo")).toHaveAttribute("data-chase-end", "");
    await expect(me.nth(3)).toHaveText("0");
  });

  test("streaming: the pad drives the stream, and the state switches change it", async ({ page }) => {
    await visit(page, "/product/streaming");
    const stream = page.getByTestId("chase-stream");
    await expect(page.getByTestId("chase-tile-table")).toHaveCount(0);
    await tapKey(page, "2");
    await expect(score(page, "chase-stream-score")).toHaveText("29-2");
    // Each state's card is the cricket design's own, in the overlay's words; Live has none, and Starting soon empties the strip.
    const scene = page.getByTestId("chase-scene");
    await expect(scene).toHaveCount(0);
    for (const [state, word, sceneKind, sceneText] of [
      ["recon", "Reconnecting", "reconnecting", "Live score reconnecting"],
      ["soon", "Starting soon", "upcoming", "STARTS IN"],
      ["live", "Live", null, null],
    ] as const) {
      await page.getByTestId(`chase-seg-state-${state}`).click();
      await expect(stream).toHaveAttribute("data-stream-state", state);
      await expect(page.getByTestId("chase-stream-state")).toHaveText(word);
      if (sceneKind === null) {
        await expect(scene).toHaveCount(0);
      } else {
        await expect(scene).toHaveAttribute("data-scene", sceneKind);
        await expect(scene).toContainText(sceneText!);
      }
      // Starting soon has no match to show yet: the strip is a shell. Every other state keeps the crease and the score.
      await expect(page.getByTestId("chase-batter")).toHaveCount(state === "soon" ? 0 : 2);
      await expect(page.getByTestId("chase-stream-score")).toHaveCount(state === "soon" ? 0 : 1);
    }
    // The score survived every switch.
    await expect(score(page, "chase-stream-score")).toHaveText("29-2");

    // Final is the design's Result card, which the real stream draws only once the match is decided. Until the chase is (target
    // 49), the button is off and says why. From 29, sixes make 35, 41, 47: still open; the fourth makes 53 and decides it.
    const finalButton = page.getByTestId("chase-seg-state-final");
    await expect(finalButton).toBeDisabled();
    await expect(finalButton).toHaveAttribute("title", /\S/);
    for (let i = 0; i < 3; i++) await tapKey(page, "6");
    await expect(score(page, "chase-stream-score")).toHaveText("47-2");
    await expect(finalButton).toBeDisabled();
    await tapKey(page, "6");
    await expect(score(page, "chase-stream-score")).toHaveText("53-2");
    await expect(finalButton).toBeEnabled();
    await finalButton.click();
    await expect(stream).toHaveAttribute("data-stream-state", "final");
    await expect(page.getByTestId("chase-stream-state")).toHaveText("Final");
    await expect(scene).toHaveAttribute("data-scene", "result");
    await expect(page.getByTestId("chase-result-pill")).toHaveText("RESULT");
    await expect(page.getByTestId("chase-result-headline")).toContainText("won");
    // The chasing side won: its total is the lime one, the first innings' is not. The strip keeps the crease and the score.
    const boxes = scene.locator(".mkp-cx-box");
    await expect(boxes).toHaveCount(2);
    await expect(boxes.nth(0)).toHaveAttribute("data-led", "true");
    await expect(boxes.nth(1)).toHaveAttribute("data-led", "false");
    await expect(page.getByTestId("chase-batter")).toHaveCount(2);
    // Taking the winning ball back reopens the chase: the Result card goes, Live returns, and Final is off again.
    await page.getByTestId("chase-undo").click();
    await expect(stream).toHaveAttribute("data-stream-state", "live");
    await expect(scene).toHaveCount(0);
    await expect(finalButton).toBeDisabled();
    await expect(page.getByTestId("chase-seg-state-live")).toHaveAttribute("aria-pressed", "true");
  });

  // The stream tile is the cricket design at marketing scale, and its type floors out on a phone (the one-row strip of PR 1 review M6 cut the
  // overs figure there). So at the three narrowest phone widths, in every state and in each moment the strip announces: every box of the
  // strip, its plate, the scene cards, the banner and the cards lies inside the picture; no box that CAN clip (overflow hidden) clips text;
  // and at phone width the cards that float over the picture stay clear of the two chips at its top and above the raised plate.
  // Anti-vacuity: every case measures a minimum number of boxes and the loop counts its cases.
  test("streaming: the cricket strip clips nothing on a phone, in every state and moment (320, 360, 375)", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await visit(page, "/product/streaming");
    // [label, state, pad keys, boxes that must exist, a selector that must be on screen (or null)]
    const CASES = [
      ["live", "live", [], 12, null],
      ["a six", "live", ["6"], 12, '[data-testid="chase-moment"]'],
      ["a wicket", "live", ["out"], 13, '[data-testid="chase-out"]'],
      ["the over ends", "live", ["2", "0", "0", "1", "2"], 14, '[data-testid="chase-over-card"]'],
      ["starting soon", "soon", [], 4, '[data-scene="upcoming"]'],
      // Reconnecting keeps the strip and adds ONE small pill under the top chips (the phone/browser-source design, G10 F2): `.mkp-cx-stale`, its
      // lamp and its line. The floor is the strip's own (the Live case's count, read below) PLUS those three, so a pill nobody measures fails.
      ["reconnecting", "recon", [], 14, '[data-scene="reconnecting"]'],
      // Final is the Result card and needs a decided chase: from 27, four sixes make 51 against a target of 49
      ["final", "final", ["6", "6", "6", "6"], 14, '[data-scene="result"]'],
    ] as const;
    let checked = 0;
    let reconChecked = 0;
    for (const width of [320, 360, 375] as const) {
      await page.setViewportSize({ width, height: 800 });
      // The strip alone, measured in the first case (Live, nothing tapped): Reconnecting draws the same strip, so its count owes this + the pill.
      let stripBoxes = 0;
      for (const [label, state, keys, minBoxes, must] of CASES) {
        for (const k of keys) await tapKey(page, k);
        await page.getByTestId(`chase-seg-state-${state}`).click();
        await expect(page.getByTestId("chase-stream")).toHaveAttribute("data-stream-state", state);
        if (must !== null) await expect(page.locator(must)).toBeVisible();
        const { shown, clippers, out, fonts, stale, floating, chipCount } = await page.evaluate(() => {
          const pic = document.querySelector('[data-testid="chase-stream"]') as HTMLElement;
          const frame = pic.getBoundingClientRect();
          const out: string[] = [];
          let shown = 0;
          let clippers = 0;
          const tag = (el: Element) => el.getAttribute("data-testid") ?? (typeof el.className === "string" ? el.className : el.tagName);
          const drawn = (el: Element) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 || r.height > 0 ? r : null;
          };
          const within = (el: Element, box: DOMRect, what: string) => {
            const r = drawn(el);
            if (!r) return;
            shown++;
            if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5) out.push(`${tag(el)} (${Math.round(r.left - box.left)}..${Math.round(r.right - box.left)}, ${Math.round(r.top - box.top)}..${Math.round(r.bottom - box.top)}) leaves ${what} (${Math.round(box.width)}x${Math.round(box.height)})`);
          };
          // everything the design draws stays inside the picture, and the picture itself holds nothing that leaves it
          for (const el of pic.querySelectorAll(".mkp-cx-strip, .mkp-cx-plate, .mkp-cx-sn, .mkp-cx-stale, .mkp-cx-event, .mkp-cx-out, .mkp-cx-card")) within(el, frame, "the picture");
          // each panel holds its own parts
          for (const panel of pic.querySelectorAll<HTMLElement>(".mkp-cx-bat, .mkp-cx-bowl, .mkp-cx-plate, .mkp-cx-sn, .mkp-cx-stale, .mkp-cx-out, .mkp-cx-card")) {
            const box = drawn(panel);
            if (!box) continue;
            for (const el of panel.querySelectorAll("*")) within(el, box, tag(panel));
          }
          // a box that can clip (overflow hidden) clips nothing: no ellipsis, no cut chip
          for (const el of pic.querySelectorAll<HTMLElement>("*")) {
            if (!drawn(el) || getComputedStyle(el).overflowX !== "hidden") continue;
            clippers++;
            if (el.scrollWidth > el.clientWidth + 1) out.push(`${tag(el)} holds ${el.scrollWidth}px in ${el.clientWidth}px`);
          }
          // the cards that float over the picture keep clear of the two chips at its top, and end above the raised plate
          const chips = [...pic.querySelectorAll(".mkp-yt, .mkp-cx-badge")].map((c) => c.getBoundingClientRect());
          const plate = pic.querySelector(".mkp-cx-plate")!.getBoundingClientRect();
          // How many floating cards were really held to the chips and the plate (counted below against what the markup draws per state).
          let floating = 0;
          for (const el of pic.querySelectorAll(".mkp-cx-sn, .mkp-cx-stale, .mkp-cx-out, .mkp-cx-card")) {
            const r = drawn(el);
            if (!r) continue;
            floating++;
            for (const c of chips) if (r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top) out.push(`${tag(el)} covers a chip at the top of the picture`);
            if (r.bottom > plate.top + 0.5) out.push(`${tag(el)} reaches down into the score plate (${Math.round(r.bottom - plate.top)}px)`);
          }
          const band = pic.querySelector(".mkp-cx-event");
          if (band) {
            const b = band.getBoundingClientRect();
            const bottom = pic.querySelector(".mkp-cx-out")?.getBoundingClientRect().bottom;
            if (bottom !== undefined && bottom > b.top + 0.5) out.push("the out panel sits on the banner");
            if (b.bottom > plate.top + 0.5) out.push("the banner reaches into the score plate");
          }
          // the real size of the three small texts a phone reads (PR 2 review M3): the chase note, the ball chips, the names
          const sizes = (sel: string) => [...pic.querySelectorAll(sel)].filter((el) => drawn(el)).map((el) => parseFloat(getComputedStyle(el).fontSize));
          const fonts = { note: sizes(".mkp-cx-note"), chip: sizes(".mkp-cx-chip"), nm: sizes(".mkp-cx-nm") };
          // The Reconnecting pill's own three boxes (the pill, its lamp, its line), counted as DRAWN: three in that state, none in any other
          const stale = [...pic.querySelectorAll(".mkp-cx-stale, .mkp-cx-stale-dot, .mkp-cx-stale-line")].filter((el) => drawn(el)).length;
          return { shown, clippers, out, fonts, stale, floating, chipCount: chips.length };
        });
        expect(out, `${width}px, ${label}: nothing is cut or covered`).toEqual([]);
        // The chip / plate clearance above is only as good as what it measured. chase-stream.tsx draws BOTH chips (`.mkp-yt`, `.mkp-cx-badge`) in
        // every state, and exactly one floating scene in Starting soon (`.mkp-cx-sn`), Reconnecting (`.mkp-cx-stale`) and Final (`.mkp-cx-sn`); in
        // Live the out panel / over card float only while the case's own `must` box is on screen. A selector list that dropped one of them
        // would measure nothing and read clean.
        expect(chipCount, `${width}px, ${label}: both chips were the clearance's yardstick`).toBe(2);
        const livePanel = must === '[data-testid="chase-out"]' || must === '[data-testid="chase-over-card"]';
        if (state === "live") expect(floating, `${width}px, ${label}: the floating panel the case shows was measured`).toBeGreaterThanOrEqual(livePanel ? 1 : 0);
        else expect(floating, `${width}px, ${label}: the state's one floating scene was measured against the chips and the plate`).toBe(1);
        expect(shown, `${width}px, ${label}: boxes measured`).toBeGreaterThanOrEqual(minBoxes);
        if (label === "live") stripBoxes = shown;
        // The pill is drawn in Reconnecting and nowhere else, and it was MEASURED: the count owes the strip's own boxes plus the pill's three.
        expect(stale, `${width}px, ${label}: the Reconnecting pill's boxes drawn`).toBe(state === "recon" ? 3 : 0);
        if (state === "recon") {
          expect(stripBoxes, `${width}px, ${label}: premise - the Live case measured the strip first`).toBeGreaterThan(0);
          expect(shown, `${width}px, ${label}: the strip's ${stripBoxes} boxes plus the pill's 3 were measured`).toBeGreaterThanOrEqual(stripBoxes + 3);
          reconChecked++;
        }
        // The strip's name and chip boxes clip (overflow hidden) and are all measured above; Starting soon draws none of them, only its
        // scene card, whose boxes the `shown` floor already counts.
        expect(clippers, `${width}px, ${label}: clipping boxes examined`).toBeGreaterThanOrEqual(state === "soon" ? 0 : 4);
        // The type stays readable: the note and the chips at least 9px, the names at least 10px, as drawn (not as written in the CSS).
        // Starting soon empties the strip, so it has none of the three; every other state must have drawn each, or this proves nothing.
        for (const [what, floor] of [["note", 9], ["chip", 9], ["nm", 10]] as const) {
          if (state !== "soon") expect(fonts[what].length, `${width}px, ${label}: ${what} text measured`).toBeGreaterThan(0);
          for (const size of fonts[what]) expect(size, `${width}px, ${label}: ${what} text is ${size}px`).toBeGreaterThanOrEqual(floor - 0.01);
        }
        checked++;
        // put the pad and the state back for the next case
        for (let i = 0; i < keys.length; i++) await page.getByTestId("chase-undo").click();
        await page.getByTestId("chase-seg-state-live").click();
      }
    }
    expect(checked, "widths x cases").toBe(3 * CASES.length);
    expect(reconChecked, "the Reconnecting pill was measured at every width").toBe(3);
  });

  test("a tap flashes the screens it changed, and never under reduced motion", async ({ browser }) => {
    for (const reducedMotion of ["no-preference", "reduce"] as const) {
      const ctx = await browser.newContext({ reducedMotion, storageState: { cookies: [], origins: [] } });
      const page = await ctx.newPage();
      await visit(page, "/sports/cricket");
      await expect(page.locator(".mkp-flash")).toHaveCount(0);
      await tapKey(page, "1");
      await expect(score(page, "chase-score")).toHaveText("28/2");
      const flashed = await page.locator(".mkp-flash").count();
      if (reducedMotion === "reduce") expect(flashed).toBe(0);
      else expect(flashed).toBeGreaterThanOrEqual(3);
      await ctx.close();
    }
  });
});

test.describe("remote scoring: the signal demo", () => {
  test("no signal: the phone keeps scoring, the other screen stands still, then catches up in one go", async ({ page }) => {
    await visit(page, "/product/remote-scoring");
    const demo = page.getByTestId("signal-demo");
    const phone = page.getByTestId("signal-phone-score");
    const others = page.getByTestId("signal-server-score");
    const sw = page.getByTestId("signal-switch");
    const tapSignalKey = async (key: string) => {
      const k = page.getByTestId(`signal-key-${key}`);
      await k.scrollIntoViewIfNeeded();
      expect(await k.evaluate((el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el; }), `key ${key} on top`).toBe(true);
      await k.click();
    };

    // With signal a tap reaches everyone at once.
    await expect(sw).toHaveAttribute("aria-checked", "true");
    await tapSignalKey("1");
    await expect(phone).toHaveText("28/2");
    await expect(others).toHaveText("28/2");

    await sw.click();
    await expect(sw).toHaveAttribute("aria-checked", "false");
    await expect(demo).toHaveAttribute("data-signal", "off");
    for (const key of ["4", "6", "wide"]) await tapSignalKey(key);
    await expect(phone).toHaveText("39/2");
    await expect(others).toHaveText("28/2");
    await expect(demo).toHaveAttribute("data-waiting", "3");
    await expect(page.getByTestId("signal-badge")).toContainText("3");
    await expect(page.getByTestId("signal-server-note")).toHaveText("Waiting for the phone");

    // Taking back a tap that never left the phone shortens the queue.
    await page.getByTestId("signal-undo").click();
    await expect(phone).toHaveText("38/2");
    await expect(demo).toHaveAttribute("data-waiting", "2");
    await expect(others).toHaveText("28/2");

    await sw.click();
    await expect(others).toHaveText("38/2");
    await expect(demo).toHaveAttribute("data-waiting", "0");
    await expect(page.getByTestId("signal-badge")).toContainText("2 sent");
    await expect(page.getByTestId("signal-server-note")).toHaveText("Up to date");
  });

  test("the switch works from the keyboard and says what it is", async ({ page }) => {
    await visit(page, "/product/remote-scoring");
    const sw = page.getByRole("switch", { name: "Signal" });
    await sw.focus();
    await page.keyboard.press("Space");
    await expect(sw).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Enter");
    await expect(sw).toHaveAttribute("aria-checked", "true");
  });

  test("the nav's Product menu lists Remote scoring and lands on it", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pricing");
    const product = page.getByTestId("nav-menu-product");
    await product.getByRole("button").click();
    await product.getByRole("link", { name: "Remote scoring" }).click();
    await expect(page).toHaveURL(/\/product\/remote-scoring$/);
    await expect(page.locator("h1")).toHaveText("No signal? Keep scoring.");
  });
});

test.describe("formats: the recommender demo", () => {
  test("changing the day changes what fits, and the cards show the recommender's own numbers", async ({ page }) => {
    await visit(page, "/product/format");
    const card = (slug: string) => page.getByTestId(`format-card-${slug}`);
    // Opening day: 8 teams. A league of 8 is 28 matches and a knockout is 7: the rulebook's n(n-1)/2 and n-1.
    await expect(page.getByTestId("format-entrants")).toHaveText("8");
    await expect(page.getByTestId("format-card-league-matches")).toContainText("28");
    await expect(page.getByTestId("format-card-knockout-matches")).toContainText("7");
    await expect(page.locator('[data-best="true"]')).toHaveCount(1);

    // Two more teams: 10 → 45 and 9.
    await page.getByTestId("format-entrants-more").click();
    await page.getByTestId("format-entrants-more").click();
    await expect(page.getByTestId("format-entrants")).toHaveText("10");
    await expect(page.getByTestId("format-card-league-matches")).toContainText("45");
    await expect(page.getByTestId("format-card-knockout-matches")).toContainText("9");

    // Squeeze the day to one pitch for one hour at 90 minutes: nothing fits, so nothing wears Best fit.
    for (let i = 0; i < 3; i++) await page.getByTestId("format-hours-less").click();
    await page.getByTestId("format-courts-less").click();
    await page.getByTestId("format-minutes-90").click();
    await expect(page.getByTestId("format-hours")).toHaveText("1");
    await expect(page.getByTestId("format-hours-less")).toBeDisabled();
    await expect(card("league")).toHaveAttribute("data-state", "over");
    await expect(page.locator('[data-best="true"]')).toHaveCount(0);

    // A generous day brings a best fit back.
    for (let i = 0; i < 11; i++) await page.getByTestId("format-hours-more").click();
    for (let i = 0; i < 5; i++) await page.getByTestId("format-courts-more").click();
    await page.getByTestId("format-minutes-20").click();
    await expect(page.locator('[data-best="true"]')).toHaveCount(1);
    await expect(page.getByTestId("format-minutes-20")).toHaveAttribute("aria-pressed", "true");
  });

  test("the nav's Formats link lands on the product page", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pricing");
    const product = page.getByTestId("nav-menu-product");
    await product.getByRole("button").click();
    await product.getByRole("link", { name: "Formats" }).click();
    await expect(page).toHaveURL(/\/product\/format$/);
    await expect(page.locator("h1")).toHaveText("The format that fits your day.");
  });
});

test.describe("scheduling: the day board demo", () => {
  test("a clash is refused, the rest fills itself, and a delay moves what players see", async ({ page }) => {
    await visit(page, "/product/scheduling");
    const demo = page.getByTestId("day-demo");
    const status = page.getByTestId("day-status");
    const cell = (c: number, s: number) => page.getByTestId(`day-cell-${c}-${s}`);
    // Opening day: three placed, three waiting, nothing published, free cells are not tappable yet.
    await expect(demo.locator('[data-match]:not([data-match=""])')).toHaveCount(3);
    await expect(page.getByTestId("day-tray").getByRole("button")).toHaveCount(3);
    await expect(demo).toHaveAttribute("data-published", "false");
    await expect(cell(1, 1)).toBeDisabled();
    await expect(page.getByTestId("day-publish")).toBeDisabled();

    // Blazers already play at 09:40 on Court 1 (m3). Blazers v Lions (m5) on Court 2 at 09:40 is refused, by name.
    await page.getByTestId("day-tray-m5").click();
    await cell(1, 1).click();
    await expect(status).toHaveAttribute("data-refused", "team");
    await expect(status).toContainText("Blazers");
    await expect(cell(1, 1)).toHaveAttribute("data-match", "");
    // The same match one start later is fine.
    await cell(1, 2).click();
    await expect(cell(1, 2)).toHaveAttribute("data-match", "m5");
    await expect(status).toHaveAttribute("data-refused", "");

    // Fill the rest: all six on the board, no two in one cell, and Publish wakes up.
    await page.getByTestId("day-fill").click();
    await expect(demo.locator('[data-match]:not([data-match=""])')).toHaveCount(6);
    const ids = await demo.locator("[data-match]").evaluateAll((els) => els.map((e) => e.getAttribute("data-match")));
    expect(new Set(ids).size).toBe(6);
    await expect(page.getByTestId("day-public").locator("li")).toHaveCount(0);
    await page.getByTestId("day-publish").click();
    await expect(demo).toHaveAttribute("data-published", "true");
    const rows = page.getByTestId("day-public").locator("li");
    await expect(rows).toHaveCount(6);
    await expect(rows.first().locator("b")).toHaveText("09:00");

    // Rain: one step is the real board's 15 minutes; the public list moves with it and says so.
    await page.getByTestId("day-delay").click();
    await expect(rows.first().locator("b")).toHaveText("09:15");
    await expect(rows.last().locator("b")).toHaveText("10:35");
    await expect(page.getByTestId("day-updated")).toContainText("15");
    await expect(demo).toHaveAttribute("data-published", "true");

    // Lifting a match takes the day back to draft: players see nothing until it is published again.
    await cell(0, 0).click();
    await expect(demo).toHaveAttribute("data-published", "false");
    await expect(rows).toHaveCount(0);
  });

  test("the board works from the keyboard, and the nav's Scheduling link lands here", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pricing");
    const product = page.getByTestId("nav-menu-product");
    await product.getByRole("button").click();
    await product.getByRole("link", { name: "Scheduling" }).click();
    await expect(page).toHaveURL(/\/product\/scheduling$/);
    await expect(page.locator("h1")).toHaveText("Every match, a court and a time.");
    await page.getByTestId("cookie-consent").getByRole("button", { name: "Reject" }).click().catch(() => {});
    await page.getByTestId("day-tray-m4").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("day-tray-m4")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("day-cell-1-1").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("day-cell-1-1")).toHaveAttribute("data-match", "m4");
  });
});

test.describe("scheduling: the recorded runs", () => {
  test("three recordings are offered, and picking one plays it on the product's own screen with its price", async ({ page }) => {
    await visit(page, "/product/scheduling");
    const runs = page.locator('[data-section="runs"]');
    // Not loaded at the top of the page; scrolling to it brings the replay in.
    await expect(runs.locator('[data-runs="waiting"]')).toBeVisible();
    await expect(runs.locator("[data-ai-template]")).toHaveCount(0);
    await runs.scrollIntoViewIfNeeded();
    await expect(runs.locator("[data-ai-template]")).toHaveCount(3);
    await runs.locator('[data-ai-template="club-night"]').click();
    await expect(runs.locator('[data-ai-demo="ready"]')).toHaveAttribute("data-ai-started", "true");
    await expect(runs.locator('[data-ai-screen="true"]')).toBeVisible();
    await expect(runs.locator('[data-ai-price="run"]')).toBeVisible({ timeout: 30_000 });
    expect(Number(await runs.locator('[data-ai-price="run"]').getAttribute("data-credits"))).toBeGreaterThan(0);
    // The product's own components render here with only a slice of the dictionary shipped: no raw key may show,
    // and a court is named, never "unknown".
    const text = await runs.innerText();
    expect(text).not.toMatch(/\b(board|courtPicker|scheduling|sched|constraints)\.[a-zA-Z][a-zA-Z0-9.]+/);
    expect(text).not.toContain("Unknown court");
    expect(text.length).toBeGreaterThan(400);
  });
});

test.describe("live: the listing page in the product theme", () => {
  for (const width of [320, 768, 1280]) {
    test(`/live at ${width}: one headline, a wall or an honest empty state, and no way to the old directory`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await visit(page, "/live");
      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page.locator("h1")).toHaveText("Live now.");
      const wall = page.locator('[data-section="wall"]');
      await expect(wall).toBeVisible();
      // Whatever the database holds, the wall shows exactly one of its two states.
      const cards = await wall.locator(".mkp-wall-card").count();
      const banner = await page.getByTestId("live-start").count();
      expect(cards > 0 ? banner === 0 : banner === 1, `cards ${cards}, banner ${banner}`).toBe(true);
      // The old directory, by path - not a competition whose slug merely starts with "discover" (discovery.spec's "Discoverfest").
      const toDirectory = await page.locator("main a[href]").evaluateAll((as) =>
        as.map((a) => new URL((a as HTMLAnchorElement).href).pathname).filter((p) => /^(\/[a-z]{2})?\/discover(\/|$)/.test(p)),
      );
      expect(toDirectory).toEqual([]);
      await expectNoHorizontalScroll(page);
      expect(errors).toEqual([]);
    });
  }
});

test.describe("product pages: layout", () => {
  for (const path of PAGES) {
    for (const width of WIDTHS) {
      test(`${path} at ${width}: no sideways scroll, no page errors, every picture loads`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.setViewportSize({ width, height: 900 });
        const res = await page.goto(path);
        expect(res?.status()).toBe(200);
        await walkPage(page);
        // The site clips sideways overflow (`overflow-x: clip`), which pins a naive scrollWidth to the viewport; the
        // helper lifts the clip before measuring, and organiser-console.spec.ts carries the control that proves it can fail.
        await expectNoHorizontalScroll(page);
        const m = await page.evaluate(() => ({
          images: document.images.length,
          broken: [...document.images].filter((i) => !i.naturalWidth).map((i) => i.getAttribute("src")),
          h1: document.querySelectorAll("h1").length,
        }));
        expect(m.images, "pictures on the page").toBeGreaterThanOrEqual(4);
        expect(m.broken).toEqual([]);
        expect(m.h1).toBe(1);
        expect(errors).toEqual([]);
        // Every pad key is a real tap target.
        const sizes = await page.locator('[data-testid^="chase-key-"], [data-testid^="signal-key-"]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
        // Every control of the page's demo is a real tap target: pad keys, or the format demo's steppers.
        const controls = path === "/product/format"
          ? await page.locator('[data-testid^="format-"][data-testid$="-less"], [data-testid^="format-"][data-testid$="-more"], [data-testid^="format-minutes-"]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
          : path === "/product/scheduling"
            ? await page.getByTestId("day-demo").getByRole("button").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
            : path === "/sports/chess"
              ? await chessControlHeights(page)
              : PAD_KEYS[path]
                ? await page.locator(PAD_KEYS[path]![0]).evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
                : sizes;
        // Chess leaves its demo on Over the board with a win on the pad (ending chips and Take back in): the page's widest
        // state, so it is measured for sideways overflow here too, not only in the opening Online state above.
        if (path === "/sports/chess") await expectNoHorizontalScroll(page);
        // Scheduling: six board cells, three matches waiting, three actions. Chess: both of its demo's modes. The other sports: their family's pad keys.
        const expected = path === "/product/format" ? 11 : path === "/product/scheduling" ? 12 : path === "/sports/chess" ? CHESS_ONLINE_CONTROLS + CHESS_OTB_CONTROLS : (PAD_KEYS[path]?.[1] ?? 8);
        expect(controls.length).toBe(expected);
        for (const h of controls) expect(h).toBeGreaterThanOrEqual(44);
      });
    }
  }

  for (const lang of ["fr", "nl", "es"] as const) {
    test(`${lang} at 320: the longer copy still fits`, async ({ page }) => {
      // One test walks every page, so its clock grows with the list: ~2.4 s a page measured locally, ~41 s in all against
      // the config's flat 60 s. Budget it from the list, never a flat number, so the next page cannot red it by length.
      test.setTimeout(Math.max(60_000, PAGES.length * 6_000));
      await page.setViewportSize({ width: 320, height: 800 });
      let checked = 0;
      for (const path of PAGES) {
        await page.goto(`/${lang}${path}`);
        await expect(page.locator("html")).toHaveAttribute("lang", lang);
        await walkPage(page);
        await expectNoHorizontalScroll(page);
        if (path === "/sports/chess") {
          // The demo's Over the board panel is only in the DOM once opened: put a win on the pad so its result keys, the
          // win's ending chips and Take back are in the scans below, and scan the page's widest state for overflow too.
          await answerBanner(page);
          await page.getByTestId("chess-mode-otb").click();
          await page.getByTestId("chess-result-white").click();
          await expect(page.getByTestId("chess-undo")).toBeEnabled();
          await expect(page.locator('[data-testid^="chess-method-"]')).toHaveCount(WIN_ENDINGS.length);
          await expectNoHorizontalScroll(page);
        }
        // No button label is clipped by its own box.
        const clipped = await page.locator(".mkp a.mkp-btn, .mkp button").evaluateAll((els) =>
          els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
        );
        expect(clipped, `${lang}${path}`).toEqual([]);
        checked++;
      }
      expect(checked).toBe(PAGES.length);
    });
  }

  test("with script off, both pages read complete and the demo shows its opening state", async ({ browser }) => {
    const ctx = await browser.newContext({ javaScriptEnabled: false, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    for (const [path, sections, scores] of [
      ["/product/streaming", 9, ["chase-score", "chase-stream-score"]],
      ["/sports/cricket", 9, ["chase-score", "chase-stream-score"]],
      ["/sports/badminton", 7, []],
      ["/sports/table-tennis", 7, []],
      ["/sports/volleyball", 7, []],
      ["/sports/football", 7, []],
      ["/sports/hockey", 7, []],
      ["/sports/ice-hockey", 7, []],
      ["/sports/tennis", 7, []],
      ["/sports/chess", 9, []],
      ["/product/remote-scoring", 8, ["signal-phone-score", "signal-server-score"]],
      ["/product/format", 6, []],
      ["/product/scheduling", 7, []],
      ["/product/sponsoring", 6, []],
      ["/product/match-day", 9, []],
      ["/product/registration", 7, []],
    ] as const) {
      await page.goto(path);
      // The pad writes "27/2"; the stream's strip draws the same score as the cricket design does, "27-2".
      for (const id of scores) await expect(page.getByTestId(id)).toHaveText(id === "chase-stream-score" ? "27-2" : "27/2");
      await expect(page.locator("[data-section]")).toHaveCount(sections);
      await expect(page.locator(".mkp h2")).toHaveCount(sections - 2);
      if (path === "/sports/chess") {
        // The chess page's nine sections in their house order, nothing after the closing; and its demo, with no script,
        // is the opening state of Online Chess: board 1 waiting on check-in with +5 min on offer, board 2 in play.
        const order = await page.locator("[data-section]").evaluateAll((els) => els.map((e) => e.getAttribute("data-section")));
        expect(order).toEqual(["hero", "demo", "road", "online", "otb", "ticket", "club", "questions", "closing"]);
        await expect(page.getByTestId("chess-demo")).toHaveAttribute("data-mode", "online");
        await expect(page.getByTestId("chess-mode-online")).toHaveAttribute("aria-pressed", "true");
        await expect(page.getByTestId("chess-extend-1")).toHaveText(chessLabel("extend", { minutes: CHECKIN_EXTEND_STEP_MINUTES, left: CHECKIN_EXTEND_MAX }));
        await expect(page.getByTestId("chess-closes-1")).toBeVisible();
        await expect(page.getByTestId("chess-board-2")).toHaveAttribute("data-state", "play");
        await expect(page.getByTestId("chess-extend-2")).toHaveCount(0);
      }
      // The questions are readable without script: the first is open, the rest are native disclosures.
      await expect(page.locator(".mkp-faq details").first()).toHaveAttribute("open", "");
    }
    await ctx.close();
  });

  test("a sport with no page is a 404, prefixed or not", async ({ request }) => {
    for (const path of ["/sports/notasport", "/en/sports/tabletennis", "/fr/sports/notasport"]) {
      expect((await request.get(path)).status(), path).toBe(404);
    }
    expect((await request.get("/sports/cricket")).status()).toBe(200);
  });

  test("/sports: a card per sport at every width, nothing wider than the screen, and a card opens its sport's page", async ({ page, request }) => {
    for (const lang of ["", "/fr"]) expect((await request.get(`${lang}/sports`)).status(), `${lang}/sports`).toBe(200);
    // The sports this spec covers, filtered from its own PAGES list and not read off the index's registry (the cards are
    // drawn from SPORT_PAGES, so a count taken from it could never disagree); the registry is the cross-check instead.
    const slugs = PAGES.filter((p) => p.startsWith("/sports/")).map((p) => p.replace("/sports/", ""));
    expect([...slugs].sort(), "every sport page the registry lists is covered by this spec, and no more").toEqual([...SPORT_PAGES].sort());
    expect(slugs, "chess is one of the sport pages the index lists").toContain("chess");
    // The cookie banner is answered once: the answer outlives a reload, so a second `visit` would wait for a
    // banner that never comes back.
    await visit(page, "/sports");
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/sports");
      await walkPage(page);
      await expect(page.locator('[data-testid^="sport-card-"]')).toHaveCount(slugs.length);
      await expectNoHorizontalScroll(page);
      const broken = await page.evaluate(() => [...document.images].filter((i) => i.naturalWidth === 0).map((i) => i.src));
      expect(broken, `${width}px`).toEqual([]);
    }
    for (const slug of slugs) await expect(page.getByTestId(`sport-card-${slug}`)).toHaveAttribute("href", `/sports/${slug}`);
    await page.getByTestId("sport-card-football").click();
    await expect(page).toHaveURL(/\/sports\/football$/);
    await expect(page.getByTestId("goal-demo")).toBeVisible();
    // The newest card opens its own page too, on the demo's opening state.
    await page.goto("/sports");
    await page.getByTestId("sport-card-chess").click();
    await expect(page).toHaveURL(/\/sports\/chess$/);
    await expect(page.getByTestId("chess-demo")).toHaveAttribute("data-mode", "online");
  });

  for (const path of [...PAGES, "/sports"]) {
    test(`${path}: no serious accessibility violation`, async ({ page }) => {
      await page.goto(path);
      expect(await seriousViolations(page)).toEqual([]);
    });
  }

  test("/sports/chess: no serious accessibility violation with a win on the Over the board pad", async ({ page }) => {
    // The axe run above sees the opening Online panel only; the pad, its ending chips and Take back are in the DOM only
    // once Over the board is open and a result is recorded.
    await visit(page, "/sports/chess");
    await page.getByTestId("chess-mode-otb").click();
    await page.getByTestId("chess-result-white").click();
    await expect(page.getByTestId("chess-undo")).toBeEnabled();
    await expect(page.locator('[data-testid^="chess-method-"]')).toHaveCount(WIN_ENDINGS.length);
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe("marketing nav: Product and Sports", () => {
  test("desktop: the menus open by keyboard, close on Escape, and their links land on real pages", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pricing");
    const product = page.getByTestId("nav-menu-product");
    const button = product.getByRole("button");
    const link = product.getByRole("link", { name: "Streaming" });
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(link).toBeHidden();
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(link).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(link).toBeHidden();
    await expect(button).toBeFocused();
    // Outside click closes too.
    await button.click();
    await expect(link).toBeVisible();
    await page.locator("main").click({ position: { x: 5, y: 300 } });
    await expect(link).toBeHidden();

    await button.click();
    await link.click();
    await expect(page).toHaveURL(/\/product\/streaming$/);
    await expect(page.locator("h1")).toContainText("already on your stream");

    const sports = page.getByTestId("nav-menu-sports");
    await sports.getByRole("button").click();
    await sports.getByRole("link", { name: "Cricket" }).click();
    await expect(page).toHaveURL(/\/sports\/cricket$/);
    await expect(page.locator("h1")).toHaveText("Scores every ball.");
  });

  test("the night nav stays readable over the product hero and flips solid once it scrolls away", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/sports/cricket");
    const nav = page.locator("[data-mk-nav]");
    await expect(nav).toHaveClass(/mk-nav-night/);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(nav).toHaveClass(/mk-nav-solid/);
  });

  test("Pricing and Live are reached from the nav, so they carry no back arrow; a page that is not still does", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const back = page.getByRole("button", { name: "Back", exact: true });
    // The control: the arrow exists and this locator finds it, or the two absences below prove nothing.
    await page.goto("/help");
    await expect(back).toBeVisible();
    for (const path of ["/pricing", "/live"]) {
      await page.goto(path);
      await expect(page.locator("[data-mk-nav]")).toBeVisible();
      await expect(back, path).toHaveCount(0);
    }
  });

  test("phone: the panel lists the same pages under Product and Sports", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/product/streaming");
    await expect(page.getByTestId("nav-menu-product")).toBeHidden();
    await page.getByRole("button", { name: "Open menu" }).click();
    const panel = page.getByRole("menu");
    await expect(panel.getByRole("group", { name: "Product" }).getByRole("menuitem", { name: "Streaming" })).toBeVisible();
    await expect(panel.getByRole("group", { name: "Sports" }).getByRole("menuitem", { name: "Cricket" })).toBeVisible();
    await expect(panel.getByRole("menuitem", { name: "Pricing" })).toBeVisible();
    // The panel fits the screen it opened on.
    const box = await panel.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(800);
    await panel.getByRole("menuitem", { name: "Cricket" }).click();
    await expect(page).toHaveURL(/\/sports\/cricket$/);
  });
});
