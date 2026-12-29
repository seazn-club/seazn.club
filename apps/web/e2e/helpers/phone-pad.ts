import { expect, type Locator, type Page } from "@playwright/test";
import { DOUBLE_TAP_MS } from "../../src/components/v2/scorepad/v3/phone/tap-guard";
import { V3_SKIN_CASES } from "../v3-skin-catalog";

// How a spec reaches the phone pad (components/v2/scorepad/v3/phone): the full-screen layout a sport with a `phoneBoard` takes below
// `md`. Only how to get at a control is here; what must be true of it is each spec's own.

/** Tailwind's `md`. From here up the page keeps the pad it has always had. */
export const PHONE_PAD_BELOW = 768;

/** For `scanPadContrast`: the pad's own box, and what proves the scan met the pad. */
export const PHONE_PAD_SCOPE = '[data-role="phone-pad"]';
export const PHONE_PAD_MARKER = '[data-role="phone-board"]';

/** A page, or the frame that a page draws the pad in ("Phone view", open-phone-view.spec.ts). */
export type Screen = Pick<Page, "locator">;
export const phonePad = (page: Screen): Locator => page.locator('[data-role="phone-pad"]');
/** The button of the organiser's fixture page that opens the pad. A courtside link has none: there the pad is the page. */
export const phoneDoor = (page: Page): Locator => page.getByTestId("phone-pad-open");
export const phoneKeys = (page: Page): Locator => phonePad(page).locator('[data-role="phone-keys"]');
/** A key by the id of its tile (`run4`, `wide`, `wicket`), or `undo` and `more`. */
export const phoneKey = (page: Page, id: string): Locator => phoneKeys(page).locator(`[data-key="${id}"]`);
/** A key wherever it is on the pad. A board with a clock and two columns (football) has most of its keys on the board, by these ids:
 *  `goal-home`, `yellow-home`, `red-home`, `sub-home`, `clock`. */
export const phoneBoardKey = (page: Screen, id: string): Locator => phonePad(page).locator(`[data-key="${id}"]`);
/** A board of two halves (badminton): a half is the button that gives its side the point. */
export const phoneHalf = (page: Page, side: "home" | "away"): Locator => phonePad(page).locator(`${PHONE_PAD_MARKER} [data-half="${side}"]`);
/** That board's Undo: beside the words that say what was last recorded, not among the keys. */
export const phoneLineUndo = (page: Page): Locator => phonePad(page).locator('[data-role="phone-last"] [data-key="undo"]');
export const phoneSheet = (page: Screen): Locator => phonePad(page).locator('[data-role="phone-sheet"]');
export const phoneQuestion = (page: Page): Locator => phonePad(page).locator('[data-role="phone-question"]');
/** The tiles listed in More, once it is open. A tile the pad gives no key to is here. */
export const phoneMoreIds = (page: Page): Promise<string[]> =>
  phoneSheet(page)
    .locator("[data-more]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-more")!));
/** An answer of a guided sheet (an extra's runs, how a batter was out). */
export const phoneOption = (page: Screen, id: string): Locator => phoneSheet(page).locator(`[data-choice-option-id="${id}"]`);
/** A person offered by a question or by a step of a sheet. */
export const phonePerson = (page: Page, personId: string): Locator => phoneSheet(page).locator(`[data-candidate-id="${personId}"]`);
/** Back, on the bar: from the pad to the match's start screen, and from there to where the scorer came from, if anywhere. */
export const phoneBack = (page: Screen): Locator => phonePad(page).locator('[data-role="phone-back"]');
/** The start screen's way to the pad, once the match has started: "Continue scoring", or "View match" after the result. */
export const phoneEnter = (page: Screen): Locator => phonePad(page).locator('[data-role="phone-enter"]');
export const phoneStart = (page: Screen): Locator => phonePad(page).locator('[data-role="phone-start-match"]');
/** The rules the match is played to, in words: before the Start, and among the match details. */
export const phoneRules = (page: Page): Locator => phonePad(page).locator('[data-role="phone-rules"]');
export const phoneStartAnswers = (page: Page): Locator => phonePad(page).locator('[data-role="phone-start-answer"]');

/** Every cricket tile that bowls a ball (`buildTiles`, skins/cricket.tsx), for a pad that must have none of them. */
export const CRICKET_BALL_TILES = [
  "run0", "run1", "run2", "run3", "run4", "run6", "wide", "wicket", "extra-noball", "extra-bye", "extra-legbye", "extra-penalty",
] as const;

/** Is this page wide enough for the pad it has always had? */
export const isPhoneWidth = (page: Page): boolean => (page.viewportSize()?.width ?? PHONE_PAD_BELOW) < PHONE_PAD_BELOW;
/** Is this sport scored on the phone pad at this width? The catalogue says which sports have one. */
export const onPhonePad = (page: Page, sportKey: string): boolean => isPhoneWidth(page) && V3_SKIN_CASES.some((skin) => skin.key === sportKey && skin.phonePad === true);

/** Taps by coordinate, and hit tests, land on whatever is there, and just after a sheet or a panel comes up that is the guard. Locator taps wait for
 *  it by themselves. Of the whole page: the panels of the wider pad and the toss at Start have one too. */
export async function phoneGuardGone(page: Screen): Promise<void> {
  await expect(page.locator('[data-role="phone-tap-guard"]')).toHaveCount(0);
}
/** The same on a page whose clock is stopped, where the guard never goes and no press on the panel counts. Runs the clock on just far enough, leaves it
 *  stopped, and returns by how much it moved: far less than a hold. */
export async function runClockPastGuard(page: Page): Promise<number> {
  const ran = DOUBLE_TAP_MS + 100;
  await page.clock.runFor(ran);
  await phoneGuardGone(page);
  return ran;
}

/** The organiser's fixture page at a phone width: open the pad over it. Above `md` the pad is on the page already. */
export async function openPhonePad(page: Page): Promise<void> {
  if (!isPhoneWidth(page)) return;
  await expect(phoneDoor(page).or(phonePad(page)).first()).toBeVisible({ timeout: 30_000 });
  // A reload can come back to the open pad (`?pad=open`). The page arrives with its button all the same, and the pad takes its place a
  // moment later, under a press already on its way: so each try looks again whether there is anything to press.
  await expect(async () => {
    if ((await phonePad(page).count()) === 0) await phoneDoor(page).click({ timeout: 2_000 });
    await expect(phonePad(page)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

/** From the pad of a match that has started, one Back: its start screen. */
export async function phoneBackToStart(page: Screen): Promise<void> {
  await phoneBack(page).click();
  await expect(phoneEnter(page)).toBeVisible();
}
/** All the way out of such a match, from its pad or its start screen. */
export async function phoneBackOut(page: Screen): Promise<void> {
  if ((await phoneEnter(page).count()) === 0) await phoneBackToStart(page);
  await phoneBack(page).click();
}

export async function closePhonePad(page: Page): Promise<void> {
  if ((await phonePad(page).count()) === 0) return;
  // Before the match has started there is only the start screen.
  if ((await phoneStart(page).count()) > 0) await phoneBack(page).click();
  else await phoneBackOut(page);
  await expect(phonePad(page)).toHaveCount(0);
  // The page takes no tap for a moment after the pad has gone (`ClosedPadGuard`): what a spec looks for under a point is the guard until then.
  await expect(page.locator('[data-role="phone-tap-guard"]')).toHaveCount(0);
}

/** Start match with a toss. `about` is read once the first question is answered, so a spec can see whom the second one names. */
export async function startWithToss(page: Page, winner: "home" | "away", elected: "bat" | "bowl"): Promise<void> {
  await phoneStart(page).click();
  const answers = phoneStartAnswers(page);
  await expect(answers).toHaveCount(2);
  await answers.nth(winner === "home" ? 0 : 1).click();
  await expect(phonePad(page).locator('[data-role="phone-start-about"]'), "the second question names the side that won").toBeVisible();
  await answers.nth(elected === "bat" ? 0 : 1).click();
  await expect(answers).toHaveCount(0, { timeout: 30_000 });
}

/** Name the openers in the question that asks for them, whoever it had marked. */
export async function answerOpeners(page: Page, striker: string, nonStriker: string): Promise<void> {
  const question = phoneQuestion(page);
  await expect(question.locator('[data-role="phone-question-slot"]')).toHaveCount(2, { timeout: 30_000 });
  for (const [slot, id] of [["striker", striker], ["nonStriker", nonStriker]] as const) {
    const end = question.locator(`[data-slot-id="${slot}"]`);
    await end.click();
    await expect(end).toHaveAttribute("aria-pressed", "true");
    const person = phonePerson(page, id);
    if ((await person.getAttribute("aria-pressed")) !== "true") await person.click();
    await expect(person).toHaveAttribute("aria-pressed", "true");
  }
  await question.locator('[data-role="phone-question-confirm"]').click();
  await expect(question.locator('[data-role="phone-question-slot"]')).toHaveCount(0);
}

/** Name the bowler in the question that asks for one: one tap, and the question is gone. */
export async function answerBowler(page: Page, bowler: string): Promise<void> {
  await expect(phoneQuestion(page)).toBeVisible({ timeout: 30_000 });
  await phonePerson(page, bowler).click();
  await expect(phoneQuestion(page)).toHaveCount(0);
}

/** Open More: from its key, or from the question that covers the keys, which has a More of its own. */
export async function openPhoneMore(page: Page): Promise<void> {
  if ((await phoneQuestion(page).count()) > 0) await phoneSheet(page).locator('[data-key="more"]').click();
  else await phoneKey(page, "more").click();
  await expect(phoneSheet(page)).toHaveAttribute("aria-label", "More actions");
}

/** The two buttons at the right of the bar. They work over any sheet. */
export async function openPhoneDetails(page: Page): Promise<void> {
  await phonePad(page).locator('[data-role="phone-details"][aria-label="Match details"]').click();
  await expect(phoneSheet(page)).toHaveAttribute("aria-label", "Match details");
}
export async function openPhoneActivity(page: Page): Promise<void> {
  await phonePad(page).locator('[data-role="phone-activity"][aria-label="Activity"]').click();
  await expect(phoneSheet(page)).toHaveAttribute("aria-label", "Activity");
}

/** Tap beside the sheet that is open. A question stays: it has to be answered. */
export async function dismissPhoneSheet(page: Page): Promise<void> {
  await phoneGuardGone(page);
  await phonePad(page).locator('[data-role="phone-sheet-outside"]').click({ position: { x: 5, y: 5 } });
}

export interface KeyBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
/** Where every key is right now, from one reading of the page. */
export const keyBoxes = (page: Page): Promise<KeyBox[]> =>
  phoneKeys(page)
    .locator("[data-key]")
    .evaluateAll((keys) =>
      keys.map((key) => {
        const { x, y, width, height } = key.getBoundingClientRect();
        return { id: key.getAttribute("data-key")!, x, y, width, height };
      }),
    );
