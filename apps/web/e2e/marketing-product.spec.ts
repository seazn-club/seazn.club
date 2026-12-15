// The product pages (/product/streaming, /sports/cricket) in a browser: what the unit suites cannot see. Those run
// without a DOM, so the taps, the fold, the menus, real overflow and the no-script page are all proven here.
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { BoardgameScoring } from "@seazn/engine/sports/boardgame";
import { expectNoHorizontalScroll } from "./helpers";
import EN from "../src/dictionaries/en/marketing.json" with { type: "json" };
import { CHECKIN_EXTEND_MAX, CHECKIN_EXTEND_STEP_MINUTES } from "../src/lib/checkin-extend";
import { OPERA_GAME } from "../src/lib/marketing/chess-demo-game";
import { STEPS, moveText } from "../src/lib/marketing/chess-demo-model";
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
  // /sports/chess has no entry here on purpose: its demo is four beats and only the open one is in the DOM, so the
  // tap-target check measures it through chessControlHeights(), which walks the beats and measures each as it opens.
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
/** The four players of the demo's round, as the page names them (page.tsx CHESS_PLAYERS): the board it follows, then the other board. */
const CHESS_NAMES = { white: "Neha Patel", black: "Arjun Nair", others: ["Isha Rao", "Rohan Das"] } as const;
/** The standings the demo's result lands in, worked out here from the engine's points: the other board drew, White won the demo's game
 *  (it ended in mate on the odd, White, ply). Points high to low, ties keep seed order, ranks are competition ranks. */
function expectedStandings() {
  const seed = [
    { name: CHESS_NAMES.others[0], points: CHESS_POINTS.draw },
    { name: CHESS_NAMES.others[1], points: CHESS_POINTS.draw },
    { name: CHESS_NAMES.white, points: CHESS_POINTS.win },
    { name: CHESS_NAMES.black, points: CHESS_POINTS.loss },
  ];
  return [...seed].sort((a, b) => b.points - a.points).map((x) => ({ ...x, rank: 1 + seed.filter((y) => y.points > x.points).length }));
}
/** The controls each beat puts on the page, besides the four step buttons and the link under the card: every one is a tap target. */
const CHESS_BEAT_CONTROLS: Record<number, string[]> = {
  1: ["chess-checkin-black", "chess-extend", "chess-next"],
  2: ["chess-back", "chess-forward", "chess-seek", "chess-next"],
  3: ["chess-next"],
  4: ["chess-replay"],
};
const CHESS_BEATS = Object.keys(CHESS_BEAT_CONTROLS).map(Number);
/** Controls measured across the walk: per beat, the step buttons, that beat's own, and the link to the over-the-board section. */
const CHESS_CONTROL_COUNT = CHESS_BEATS.reduce((n, b) => n + STEPS.length + CHESS_BEAT_CONTROLS[b]!.length + 1, 0);

// --- the demo's game beat draws the PRODUCT's board (chessground); these read what it has drawn -------------------------------
const CG_ROLE: Record<string, string> = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
/** Where every piece stands in a FEN, as "e4 white pawn", sorted: what the board must show for that position. */
function fenPieces(fen: string): string[] {
  const out: string[] = [];
  for (const [r, rank] of fen.split(" ")[0]!.split("/").entries()) {
    let file = 0;
    for (const ch of rank) {
      if (/\d/.test(ch)) {
        file += Number(ch);
        continue;
      }
      out.push(`${"abcdefgh"[file]}${8 - r} ${ch === ch.toUpperCase() ? "white" : "black"} ${CG_ROLE[ch.toLowerCase()]}`);
      file++;
    }
  }
  return out.sort();
}
/** The board as the browser has it: every piece and highlighted square named by where chessground placed it (White at the bottom). */
async function drawnBoard(page: Page) {
  return page.locator('[data-testid="chess-board"] cg-board').evaluate((board) => {
    const size = board.getBoundingClientRect().width / 8;
    const square = (el: Element) => {
      const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec((el as HTMLElement).style.transform);
      return m ? `${"abcdefgh"[Math.round(Number(m[1]) / size)]}${8 - Math.round(Number(m[2]) / size)}` : "?";
    };
    const pieces = [...board.querySelectorAll("piece:not(.fading)")].map((el) => {
      const kinds = [...el.classList];
      const color = kinds.find((k) => k === "white" || k === "black");
      const role = kinds.find((k) => ["king", "queen", "rook", "bishop", "knight", "pawn"].includes(k));
      return `${square(el)} ${color} ${role}`;
    });
    const named = (css: string) => [...board.querySelectorAll(css)].map(square).sort();
    return { pieces: pieces.sort(), last: named("square.last-move"), check: named("square.check") };
  });
}
/** The board is on the page and shows the position after `n` plies: every piece where the game record puts it, the last move lit, the king in check marked. */
async function expectBoardAt(page: Page, n: number) {
  const fen = OPERA_GAME.fens[n]!;
  const move = n === 0 ? null : OPERA_GAME.plies[n - 1]!;
  const pieces = fenPieces(fen);
  const mover = fen.split(" ")[1] === "w" ? "white" : "black";
  const king = pieces.find((p) => p.endsWith(`${mover} king`))!.slice(0, 2);
  await expect
    .poll(() => drawnBoard(page), { message: `the board after ply ${n}` })
    .toEqual({ pieces, last: move ? [move.from, move.to].sort() : [], check: move && /[+#]$/.test(move.san) ? [king] : [] });
  await expect(page.getByTestId("room-board-surface")).toHaveAttribute("data-fen", fen);
}
/** The product's board has loaded (its chunk is lazy). */
const boardLoaded = (page: Page) => expect(page.locator('[data-testid="chess-board"] cg-board')).toBeVisible();

/** On a phone the stepper is the numbers alone: each name is visually hidden (a 1px clip, not display:none) yet still in the button's accessible name. */
async function expectStepperNumbersOnly(page: Page, where: string) {
  const labels = page.locator(".mkp-chess-steps button span");
  await expect(labels, `${where}: one name per step`).toHaveCount(STEPS.length);
  const names: string[] = [];
  for (const [i, n] of STEPS.entries()) {
    const label = labels.nth(i);
    await expect(label, `${where}: step ${n}'s name is still in the page`).toBeAttached();
    const box = await label.evaluate((e) => {
      const r = e.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    });
    expect(box.w <= 1 && box.h <= 1, `${where}: step ${n}'s name is visually hidden (${box.w}x${box.h})`).toBe(true);
    const number = page.getByTestId(`chess-step-${n}`).locator("i");
    await expect(number, `${where}: step ${n}'s number shows`).toBeVisible();
    const name = (await label.textContent())!.trim();
    names.push(name);
    // The accessible name carries the number and the name, so a screen reader still hears "2 Play".
    await expect(page.getByRole("button", { name: `${n} ${name}` }), `${where}: step ${n} is a button called "${n} ${name}"`).toHaveCount(1);
    const tap = await page.getByTestId(`chess-step-${n}`).evaluate((e) => {
      const r = e.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    });
    expect(Math.min(tap.w, tap.h), `${where}: step ${n} is a tap target`).toBeGreaterThanOrEqual(44);
  }
  expect(names.length, `${where}: names read`).toBe(STEPS.length);
}

/**
 * Walk the chess demo through its four beats the way a visitor does (check Arjun in, then Next, Next, Next), calling `at` once
 * the beat is on screen. The demo opens on beat 1, so `at(1)` runs before any tap.
 */
async function chessWalk(page: Page, at: (beat: number) => Promise<void>) {
  const demo = page.getByTestId("chess-demo");
  await expect(demo).toHaveAttribute("data-step", "1");
  await at(1);
  await page.getByTestId("chess-checkin-black").click();
  for (const beat of CHESS_BEATS.slice(1)) {
    await page.getByTestId("chess-next").click();
    await expect(demo).toHaveAttribute("data-step", String(beat));
    // The game beat's board is a lazy chunk: measure the beat with the board in it, not its reserved box.
    if (beat === 2) await boardLoaded(page);
    await at(beat);
  }
}

/** Every control of the chess demo, measured as the walk reaches it, and the page checked for sideways overflow at every beat. */
async function chessControlHeights(page: Page): Promise<number[]> {
  await answerBanner(page);
  const all: number[] = [];
  await chessWalk(page, async (beat) => {
    const ids = [...STEPS.map((n) => `chess-step-${n}`), ...CHESS_BEAT_CONTROLS[beat]!, "chess-otb-link"];
    const heights = await page.locator(ids.map((id) => `[data-testid="${id}"]`).join(", ")).evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
    expect(heights.length, `beat ${beat}: the step buttons, its own controls and the link`).toBe(ids.length);
    await expectNoHorizontalScroll(page);
    all.push(...heights);
  });
  return all;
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

  test("chess: check-in: Next waits for Arjun, and +5 min moves the deadline and says so, three presses at most", async ({ page }) => {
    await visit(page, "/sports/chess");
    const demo = page.getByTestId("chess-demo");
    const closes = page.getByTestId("chess-closes");
    const answer = page.getByTestId("chess-answer");
    const next = page.getByTestId("chess-next");
    const step = CHECKIN_EXTEND_STEP_MINUTES;
    // The opening deadline is read off the page and only the movement is asserted, so no clock value is typed here.
    const opening = /(\d{2}):(\d{2})/.exec(await closes.innerText());
    expect(opening, "board 1 opens on an HH:MM check-in deadline").not.toBeNull();
    const openMinutes = Number(opening![1]) * 60 + Number(opening![2]);
    await expect(demo).toHaveAttribute("data-step", "1");
    await expect(page.getByTestId("chess-camera")).toHaveText(chessLabel("camera"));
    await expect(answer).toBeEmpty();
    // Neha is in, Arjun is not: his chip says so, Next waits and says why.
    await expect(page.getByTestId("chess-chip-white")).toHaveText(chessLabel("here"));
    await expect(page.getByTestId("chess-chip-black")).toHaveText(chessLabel("missing"));
    await expect(next).toBeDisabled();
    await expect(page.getByTestId("chess-gate")).toHaveText(chessLabel("gate"));

    let presses = 0;
    for (let press = 1; press <= CHECKIN_EXTEND_MAX; press++) {
      const button = page.getByTestId("chess-extend");
      // The button says how many presses are left, counting down from the cap.
      await expect(button).toHaveText(chessLabel("extend", { minutes: step, left: CHECKIN_EXTEND_MAX - press + 1 }));
      await button.click();
      presses++;
      await expect(answer).toHaveText(chessLabel("answer", { minutes: step, board: 1 }));
      await expect(closes).toHaveText(chessLabel("closes", { time: clockFace(openMinutes + press * step) }));
    }
    expect(presses, "presses made").toBe(CHECKIN_EXTEND_MAX);
    // The cap reached: the button is gone and a line says so in its place; the gate has not moved.
    await expect(page.getByTestId("chess-extend")).toHaveCount(0);
    await expect(page.getByTestId("chess-extend-none")).toHaveText(chessLabel("extendNone"));
    await expect(next).toBeDisabled();
    // Focus was handed on when the last +5 min went: to the check-in it was waiting on, not dropped onto the page.
    await expect(page.getByTestId("chess-checkin-black")).toBeFocused();

    // Arjun checks in: his chip changes, the gate and the button go, Next opens, and focus moves to it.
    await page.getByTestId("chess-checkin-black").click();
    await expect(page.getByTestId("chess-chip-black")).toHaveText(chessLabel("here"));
    await expect(page.getByTestId("chess-checkin-black")).toHaveCount(0);
    await expect(page.getByTestId("chess-gate")).toHaveCount(0);
    await expect(page.getByTestId("chess-extend-none")).toHaveCount(0);
    await expect(next).toBeEnabled();
    await expect(next).toBeFocused();
    await expect(closes).toHaveText(chessLabel("closes", { time: clockFace(openMinutes + CHECKIN_EXTEND_MAX * step) }));
  });

  test("chess: the game is on the product's own board, and Back, Forward and the slider walk the Opera Game over it", async ({ page }) => {
    // Every ply is checked against the board: a Forward and a poll for each of 33 moves, so the clock is derived from the count.
    test.setTimeout(Math.max(60_000, OPERA_GAME.plies.length * 3_000));
    await visit(page, "/sports/chess");
    await page.getByTestId("chess-checkin-black").click();
    await page.getByTestId("chess-next").click();
    await expect(page.getByTestId("chess-demo")).toHaveAttribute("data-step", "2");
    const total = OPERA_GAME.plies.length;
    const board = page.getByTestId("chess-board");
    const ply = page.getByTestId("chess-ply");
    const seek = page.getByTestId("chess-seek");
    const back = page.getByTestId("chess-back");
    const forward = page.getByTestId("chess-forward");

    // The start: the product's board (the room's board, view-only), a whole position, nothing lit, Back has nowhere to go.
    await boardLoaded(page);
    await expect(board).toBeVisible();
    await expect(page.getByTestId("room-board-surface")).toHaveAttribute("data-view-only", "true");
    await expectBoardAt(page, 0);
    await expect(ply).toHaveText(chessLabel("start"));
    await expect(back).toHaveAttribute("aria-disabled", "true");
    // It looks like the product's board: its theme is applied (tan squares are a conic gradient), the pieces carry chessground's own sprites.
    await expect(page.locator('[data-testid="chess-board"] cg-board')).toHaveCSS("background-image", /conic-gradient/);
    await expect(page.locator('[data-testid="chess-board"] cg-board piece').first()).toHaveCSS("background-image", /url\(/);
    // View-only: a drag of the e-pawn does nothing, and a tap on it selects nothing.
    const e2 = await page.locator('[data-testid="chess-board"] cg-board piece.white.pawn').evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).sort((a, b) => a.left - b.left)[4]!);
    await page.mouse.move(e2.x + e2.width / 2, e2.y + e2.height / 2);
    await page.mouse.down();
    await page.mouse.move(e2.x + e2.width / 2, e2.y - e2.height * 1.5, { steps: 6 });
    await page.mouse.up();
    await expectBoardAt(page, 0);
    await expect(page.locator('[data-testid="chess-board"] cg-board square.selected')).toHaveCount(0);

    // One Forward is 1.e4: the board shows it, the move list marks it, and the board's name says so.
    await forward.click();
    await expect(ply).toHaveText(chessLabel("after", { move: moveText(1, OPERA_GAME.plies[0]!.san) }));
    await expectBoardAt(page, 1);
    await expect(page.locator('[data-testid="chess-moves"] [aria-current="true"]')).toHaveAttribute("data-ply", "1");
    await expect(board).toHaveAttribute("aria-label", new RegExp(chessLabel("after", { move: "1\\. e4" })));
    await expect(back).toHaveAttribute("aria-disabled", "false");

    // Every ply in turn, one Forward each: the board is the position after it, with its last move lit and a check marked.
    let seen = 1;
    for (let n = 2; n <= total; n++) {
      await forward.click();
      await expectBoardAt(page, n);
      seen++;
    }
    expect(seen, "plies checked against the board").toBe(total);

    // The mate: the slider is at the end, Black's king (e8) in check, Forward spent.
    await expect(seek).toHaveValue(String(total));
    await expect(ply).toHaveText(chessLabel("after", { move: moveText(total, OPERA_GAME.plies[total - 1]!.san) }));
    await expect(forward).toHaveAttribute("aria-disabled", "true");
    expect((await drawnBoard(page)).check, "the mated king is marked").toEqual(["e8"]);
    // A press past the last move changes nothing (the button is aria-disabled, so the tap is forced through like a finger's).
    await forward.click({ force: true });
    await expect(seek).toHaveValue(String(total));
    await expectBoardAt(page, total);

    // The slider jumps the board to any move, Back steps one at a time, and the keyboard moves the slider like a finger does.
    await seek.fill("17");
    await expectBoardAt(page, 17);
    await seek.fill(String(total));
    await expectBoardAt(page, total);
    await back.click();
    await expect(seek).toHaveValue(String(total - 1));
    await expectBoardAt(page, total - 1);
    await seek.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(seek).toHaveValue(String(total - 2));
    await page.keyboard.press("Home");
    await expect(ply).toHaveText(chessLabel("start"));
    await expectBoardAt(page, 0);
  });

  test("chess: the board's box is square before its chunk arrives, and does not move when the board lands", async ({ page }) => {
    await visit(page, "/sports/chess");
    // Hold every script back once the page is up, so the game beat's board shows its reserved box before chessground's chunk lands.
    let hold = false;
    await page.route(/\/_next\/static\/.*\.js/, async (route) => {
      if (hold) await new Promise((r) => setTimeout(r, 1_500));
      await route.continue();
    });
    await page.getByTestId("chess-checkin-black").click();
    hold = true;
    await page.getByTestId("chess-next").click();
    const box = page.getByTestId("chess-board");
    await expect(box).toBeVisible();
    const before = await box.boundingBox();
    const drawnAtFirst = await page.locator('[data-testid="chess-board"] cg-board').count();
    await boardLoaded(page);
    const after = await box.boundingBox();
    expect(before && after, "the board's box was measured both times").toBeTruthy();
    expect(Math.abs(before!.width - before!.height), "square before the board arrives").toBeLessThanOrEqual(1);
    expect(Math.abs(after!.width - before!.width), "same width before and after").toBeLessThanOrEqual(1);
    expect(Math.abs(after!.height - before!.height), "same height before and after").toBeLessThanOrEqual(1);
    // The held request is what makes this a test of the loading moment: the board had not been drawn yet.
    expect(drawnAtFirst, "the board was still loading at the first measurement").toBe(0);
  });

  test("chess: the whole journey: the moves are checked, the result lands in the standings with nobody tapping it, and Replay starts again", async ({ page }) => {
    await visit(page, "/sports/chess");
    const demo = page.getByTestId("chess-demo");
    const total = OPERA_GAME.plies.length;
    const step = (n: number) => page.getByTestId(`chess-step-${n}`);

    // Forward only through Next: with Arjun missing the later steps cannot be tapped either.
    for (const n of [2, 3, 4]) await expect(step(n)).toBeDisabled();
    await expect(step(1)).toHaveAttribute("aria-current", "step");

    await page.getByTestId("chess-checkin-black").click();
    await page.getByTestId("chess-next").click();
    await page.getByTestId("chess-next").click();
    await expect(demo).toHaveAttribute("data-step", "3");

    // Beat 3: every move checked, the line with the count, and the note that this is an illustration.
    await expect(page.getByTestId("chess-checks").locator("li")).toHaveCount(total);
    await expect(page.getByTestId("chess-validated")).toHaveText(chessLabel("validatedLine", { count: total }));
    await expect(page.getByTestId("chess-validated-chip")).toHaveText(chessLabel("validatedChip"));
    await expect(page.getByTestId("chess-illustration")).toHaveText(chessLabel("illustration"));
    await expect(page.getByTestId("chess-result")).toHaveCount(0);
    await expect(step(3)).toHaveAttribute("aria-current", "step");
    await expect(step(1)).toHaveAttribute("data-done", "");

    // A step already seen can be tapped back to; one ahead cannot.
    await step(2).click();
    await expect(demo).toHaveAttribute("data-step", "2");
    await expect(step(3)).toBeDisabled();
    await page.getByTestId("chess-next").click();
    await page.getByTestId("chess-next").click();
    await expect(demo).toHaveAttribute("data-step", "4");

    // Beat 4: no tap recorded it. Neha Patel won by mate on the last move, and the table is the engine's points, ranked.
    await expect(page.getByTestId("chess-result")).toContainText(chessLabel("won", { name: CHESS_NAMES.white }));
    await expect(page.getByTestId("chess-result")).toContainText(chessLabel("ending", { method: chessLabel("method.checkmate"), n: Math.ceil(total / 2) }));
    const rows = expectedStandings();
    expect(rows.length, "rows expected").toBe(4);
    expect(rows[0]!.name, "the winner leads").toBe(CHESS_NAMES.white);
    for (const [i, r] of rows.entries()) {
      await expect(page.getByTestId(`chess-row-${i}`)).toContainText(r.name);
      await expect(page.getByTestId(`chess-rank-${i}`)).toHaveText(String(r.rank));
      await expect(page.getByTestId(`chess-points-${i}`)).toHaveText(printedScore(r.points));
    }
    await expect(page.getByTestId("chess-row-0")).toHaveAttribute("data-mine", "");
    await expect(page.getByTestId("chess-up-0")).toBeVisible();
    await expect(page.getByTestId("chess-nobody")).toHaveText(chessLabel("nobody"));
    await expect(page.getByTestId("chess-status")).toContainText(chessLabel("won", { name: CHESS_NAMES.white }));
    await expect(page.getByTestId("chess-next")).toHaveCount(0);

    // Replay: the whole walk again from check-in, Arjun not here yet, the extensions given back, the board at the start.
    await page.getByTestId("chess-replay").click();
    await expect(demo).toHaveAttribute("data-step", "1");
    await expect(page.getByTestId("chess-chip-black")).toHaveText(chessLabel("missing"));
    await expect(page.getByTestId("chess-extend")).toHaveText(chessLabel("extend", { minutes: CHECKIN_EXTEND_STEP_MINUTES, left: CHECKIN_EXTEND_MAX }));
    await expect(page.getByTestId("chess-next")).toBeDisabled();
    await expect(page.getByTestId("chess-checkin-black")).toBeFocused();
    await page.getByTestId("chess-checkin-black").click();
    await page.getByTestId("chess-next").click();
    await expect(page.getByTestId("chess-ply")).toHaveText(chessLabel("start"));
  });

  test("chess: the stepper is numbers only on a phone and numbers with names from 480 up, and its states read apart", async ({ page }) => {
    await visit(page, "/sports/chess");
    const labels = page.locator(".mkp-chess-steps button span");
    const PHONES = [320, 360, 390, 430, 479];
    const WIDER = [480, 768, 1280];
    let checked = 0;
    for (const width of [...PHONES, ...WIDER]) {
      await page.setViewportSize({ width, height: 900 });
      if (PHONES.includes(width)) await expectStepperNumbersOnly(page, `${width}px`);
      else {
        for (const [i, n] of STEPS.entries()) await expect(labels.nth(i), `${width}px: step ${n}'s name shows`).toBeVisible();
      }
      await expectNoHorizontalScroll(page);
      checked++;
    }
    expect(checked, "widths checked").toBe(PHONES.length + WIDER.length);

    // The three states of a step button look different at a phone width: current, done (seen, can be tapped back to), not yet.
    await page.setViewportSize({ width: 320, height: 900 });
    await page.getByTestId("chess-checkin-black").click();
    await page.getByTestId("chess-next").click();
    await expect(page.getByTestId("chess-demo")).toHaveAttribute("data-step", "2");
    const look = (n: number) =>
      page.getByTestId(`chess-step-${n}`).evaluate((e) => {
        const c = getComputedStyle(e);
        return `${c.backgroundColor}|${c.borderTopColor}|${c.opacity}`;
      });
    const [done, current, notYet] = [await look(1), await look(2), await look(3)];
    expect(new Set([done, current, notYet]).size, `done ${done}, current ${current}, not yet ${notYet}`).toBe(3);
  });

  test("chess: the line under the card goes to the over-the-board section, and following it lands there", async ({ page }) => {
    await visit(page, "/sports/chess");
    // One anchor, and it is the over-the-board band.
    await expect(page.locator("#otb")).toHaveCount(1);
    await expect(page.locator("#otb")).toHaveAttribute("data-section", "otb");
    const link = page.getByTestId("chess-otb-link");
    await expect(link).toHaveAttribute("href", "#otb");
    await expect(link).toHaveText(chessLabel("contrast"));
    const topBefore = await page.locator("#otb").evaluate((el) => Math.round(el.getBoundingClientRect().top));
    await link.click();
    await expect(page).toHaveURL(/\/sports\/chess#otb$/);
    await expect
      .poll(() => page.locator("#otb").evaluate((el) => { const r = el.getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0; }), { message: "the over-the-board band is in view" })
      .toBe(true);
    expect(topBefore, "the band started below the first screen").toBeGreaterThan(await page.evaluate(() => window.innerHeight));
    // It lands clear of the 64px top bar (the band's scroll margin), not under it.
    await expect
      .poll(() => page.locator("#otb").evaluate((el) => Math.round(el.getBoundingClientRect().top)), { message: "the band settles 64px below the top of the screen" })
      .toBeGreaterThanOrEqual(63);
    expect(await page.locator("#otb").evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBeLessThanOrEqual(66);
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
        // Chess is walked through all four of its beats, and every beat was measured for sideways overflow as it opened
        // (chessControlHeights), the result with its table being the widest. The page is measured again below the demo.
        if (path === "/sports/chess") await expectNoHorizontalScroll(page);
        // Scheduling: six board cells, three matches waiting, three actions. Chess: the step buttons, each beat's own controls and the link, over its four beats. The other sports: their family's pad keys.
        const expected = path === "/product/format" ? 11 : path === "/product/scheduling" ? 12 : path === "/sports/chess" ? CHESS_CONTROL_COUNT : (PAD_KEYS[path]?.[1] ?? 8);
        expect(controls.length).toBe(expected);
        for (const h of controls) expect(h).toBeGreaterThanOrEqual(44);
      });
    }
  }

  for (const lang of ["fr", "nl", "es"] as const) {
    test(`${lang} at 320: the longer copy still fits`, async ({ page }) => {
      // One test walks every page, so its clock grows with the list: ~2.4 s a page measured locally, ~41 s in all against
      // the config's flat 60 s. Budget it from the list, never a flat number, so the next page cannot red it by length.
      // The chess page is walked through its beats as well: a few seconds a beat, counted from the demo's own step list.
      test.setTimeout(Math.max(60_000, PAGES.length * 6_000 + STEPS.length * 3_000));
      await page.setViewportSize({ width: 320, height: 800 });
      let checked = 0;
      for (const path of PAGES) {
        await page.goto(`/${lang}${path}`);
        await expect(page.locator("html")).toHaveAttribute("lang", lang);
        await walkPage(page);
        await expectNoHorizontalScroll(page);
        // No button label is clipped by its own box.
        const clippedNow = () =>
          page.locator(".mkp a.mkp-btn, .mkp button").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
        if (path === "/sports/chess") {
          // The demo shows one beat at a time: walk all four, so the longer words of every beat (step names, chips, the
          // result and its table) are in the scans, and scan each beat for overflow and clipped buttons.
          await answerBanner(page);
          let beats = 0;
          await chessWalk(page, async (beat) => {
            await expectNoHorizontalScroll(page);
            expect(await clippedNow(), `${lang}${path} beat ${beat}`).toEqual([]);
            // A phone shows the step NUMBERS only, so no name can break or clip: the names stay in the button for a screen reader.
            await expectStepperNumbersOnly(page, `${lang}${path} beat ${beat}`);
            beats++;
          });
          expect(beats, "beats walked").toBe(STEPS.length);
        }
        expect(await clippedNow(), `${lang}${path}`).toEqual([]);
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
        // is the opening beat: board 1 checking in, Arjun not here yet, +5 min on offer, Next waiting.
        const order = await page.locator("[data-section]").evaluateAll((els) => els.map((e) => e.getAttribute("data-section")));
        expect(order).toEqual(["hero", "demo", "road", "online", "otb", "ticket", "club", "questions", "closing"]);
        await expect(page.getByTestId("chess-demo")).toHaveAttribute("data-step", "1");
        await expect(page.getByTestId("chess-step-1")).toHaveAttribute("aria-current", "step");
        await expect(page.getByTestId("chess-extend")).toHaveText(chessLabel("extend", { minutes: CHECKIN_EXTEND_STEP_MINUTES, left: CHECKIN_EXTEND_MAX }));
        await expect(page.getByTestId("chess-closes")).toBeVisible();
        await expect(page.getByTestId("chess-chip-black")).toHaveText(chessLabel("missing"));
        await expect(page.getByTestId("chess-next")).toBeDisabled();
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
    await expect(page.getByTestId("chess-demo")).toHaveAttribute("data-step", "1");
  });

  for (const path of [...PAGES, "/sports"]) {
    test(`${path}: no serious accessibility violation`, async ({ page }) => {
      await page.goto(path);
      expect(await seriousViolations(page)).toEqual([]);
    });
  }

  test("/sports/chess: no serious accessibility violation on any beat, the result with its table shown last", async ({ page }) => {
    // The axe run above sees the opening beat only; the board, the checks and the standings are in the DOM only on their beat.
    await visit(page, "/sports/chess");
    const found: string[] = [];
    let beats = 0;
    await chessWalk(page, async (beat) => {
      // The moves checked fade in one after another: scan once every one has finished, so a half-faded chip is not read as low contrast.
      if (beat === 3) await page.waitForFunction(() => [...document.querySelectorAll(".mkp-chess-checks li")].every((e) => getComputedStyle(e).opacity === "1"));
      found.push(...(await seriousViolations(page)).map((v) => `beat ${beat}: ${v}`));
      beats++;
    });
    expect(beats, "beats scanned").toBe(STEPS.length);
    expect(found).toEqual([]);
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
