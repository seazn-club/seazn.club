import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { apiJson, seedRosteredFixture, TAG, type RosteredFixture } from "./helpers";
import { dismissPhoneSheet, isPhoneWidth, openPhoneActivity, phoneGuardGone, phoneHalf, phoneLineUndo, phonePad, phoneSheet } from "./helpers/phone-pad";
import { HOLD_MS } from "../src/components/v2/scorepad/queue";
import { DOUBLE_SUBMIT_WINDOW_MS } from "../src/components/v2/scorepad/use-pad-pipeline";
import {
  HIT_TARGET_FLOOR_PX,
  consentedAnonymousState,
  floorViolationLines,
  hitTargetFloorReport,
  measureHitTargets,
  measureOverflowPx,
} from "./scorepad-a11y-kit";

// R8 / register item #675 — AMENDING a row the hold window cut short.
//
// WHY THIS CANNOT BE PROVED ANYWHERE ELSE. `partial-amend.test.ts` (vitest)
// proves the amendment's SHAPE against the real engine and the real skin: that
// a `core.void` plus a re-append carries the attribution into the derived
// state, does not double-count, and clears the badge. It cannot prove the two
// things this file exists for, because apps/web vitest is `environment: "node"`
// with no DOM:
//
//  1. THAT THE BADGE IS REACHABLE AT ALL. R7 shipped this exact badge as a
//     label past a green suite. A `partialBadge()` that returns "amend" and a
//     button a thumb can actually land on are different claims, and only a
//     browser settles the second — AGENTS.md failure class 2 in as many words.
//  2. THAT THE HOLD REALLY DRAINS UNANSWERED AND THE ROW REALLY COMES BACK
//     PARTIAL. The whole defect starts with a timer nothing in a node
//     environment runs.
//
// Every test runs on a phone and at 768. A phone has the full-screen pad (components/v2/scorepad/v3/phone): the activity list is
// behind a button of its bar, the question about a point is a sheet that opens from the line under the board, and Undo is on that line. From 768 up
// all three are on the page.
//
// WHY THE DEVICE LINK AND NOT THE CONSOLE, which is not a detail. The pad
// mounts its OWN `<ActivityPanel>` only where nothing else does — `/score/
// [token]`, the handed device a courtside scorer holds. The organiser console
// passes `hideActivity` and renders the panel one level out (`fixture-console.
// tsx`), so it wires no `onAmend` and its badge stays the R7 label. Found by
// running the first draft of this file against the console and watching the
// badge come back a `<span>`: the amend does not reach that surface, and
// closing it needs the same upward handoff R7-46 built for `isPartial`
// (`onPartialResolver`). Recorded in the task report as owed, not papered over
// here — this file proves the surface the feature actually ships on.
//
// THE TIMING IS DERIVED, NEVER TYPED. Two constants govern this file and both
// are imported: `HOLD_MS` (env-tunable — `NEXT_PUBLIC_SCOREPAD_HOLD_MS` — and
// BAKED INTO THE BROWSER BUNDLE at build time, so this process's value is only
// right when the server under test was built with the same env) and
// `DOUBLE_SUBMIT_WINDOW_MS`, which silently swallows a second identical tap
// (#699: it presents as "Expected: 2, Received: 1", never as an error).
//
// A blown budget here will report itself as a DATA defect — the runner prints
// whichever `expect.poll` was in flight above the timeout line (AGENTS.md,
// failure class 20). `test.setTimeout` is therefore DERIVED from the hold too,
// so moving `HOLD_MS` moves the budget with it.
test.describe.configure({ mode: "parallel" });

/** Two full hold windows (the drain, then the reopened dock) plus room for the
 *  seeding, the page load and the ledger polls. Expressed against the constant
 *  so a doubled `HOLD_MS` cannot turn this file into a phantom data defect. */
const BUDGET_MS = Math.max(180_000, 90_000 + 4 * HOLD_MS);

/** Long enough for the hold to release ON ITS OWN — never a dismiss, which is
 *  an immediate flush and would prove the opposite of what this file needs. */
const DRAIN_MS = HOLD_MS + 5_000;

const PHONE_320 = { width: 320, height: 720 };
const PHONE_390 = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };

const pad = (page: Page) => (isPhoneWidth(page) ? phonePad(page) : page.locator('[data-role="pad-v3"]'));
const half = (page: Page, side: "home" | "away") =>
  isPhoneWidth(page) ? phoneHalf(page, side) : pad(page).locator(`button[data-role="v3-scorebug-half"][data-side="${side}"]`);
/** The question about a point. On a phone it is the only sheet with these words on it. */
const detailDock = (page: Page) => (isPhoneWidth(page) ? phoneSheet(page).filter({ hasText: "Which player won it?" }) : pad(page).locator('[data-role="v3-dock"]'));
const activity = (page: Page) => pad(page).locator('[data-role="v3-activity"]');
const takeBack = (page: Page) => (isPhoneWidth(page) ? phoneLineUndo(page) : pad(page).getByRole("button", { name: "Take back", exact: true }));

/** The badge, in EITHER state — the label R7 shipped and the R8 control carry
 *  the same `data-role` deliberately, so this locator cannot silently start
 *  matching only the state a test hopes for. `data-amendable` tells them apart
 *  and is asserted explicitly rather than selected on. */
function partialBadge(page: Page) {
  return activity(page).locator('[data-role="v3-activity-partial"]');
}

/** A ledger row as `GET /fixtures/{id}/events` serves it. `replaces_event_id` is R56's link: set on a Correct's
 *  replacement only, naming the event it replaces. */
type LedgerRow = {
  id: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  voids_event_id: string | null;
  replaces_event_id: string | null;
};

async function ledger(
  request: APIRequestContext,
  fixtureId: string,
): Promise<LedgerRow[]> {
  const res = await apiJson<LedgerRow[]>(
    request,
    `/api/v1/fixtures/${fixtureId}/events?since_seq=0`,
  );
  expect(res.status, `ledger read failed: ${JSON.stringify(res.error)}`).toBe(200);
  return res.data ?? [];
}

const ralliesOf = async (request: APIRequestContext, fixtureId: string) =>
  (await ledger(request, fixtureId)).filter((e) => e.type === "badminton.rally");

interface Pair {
  fx: RosteredFixture;
  secret: string;
  homeFirst: string;
  homeSecond: string;
}

/** A doubles pair on a handed device — the only badminton shape that opens a
 *  scorer dock at all (a singles tap is stamped complete at tap time, so it can
 *  never be partial). `pairOrder` runs the OTHER WAY from the array order, the
 *  same trap the sibling badminton spec sets. */
async function seedPair(request: APIRequestContext, label: string): Promise<Pair> {
  const homeFirst = `V3 Amend ${label} HomeA ${TAG}`;
  const homeSecond = `V3 Amend ${label} HomeB ${TAG}`;
  const fx = await seedRosteredFixture(request, {
    label: `V3 Amend ${label} ${TAG}`,
    sportKey: "badminton",
    variantKey: "bwf",
    entrantKind: "pair",
    home: [
      { fullName: homeSecond, pairOrder: 2 },
      { fullName: homeFirst, pairOrder: 1 },
    ],
    away: [
      { fullName: `V3 Amend ${label} AwayB ${TAG}`, pairOrder: 2 },
      { fullName: `V3 Amend ${label} AwayA ${TAG}`, pairOrder: 1 },
    ],
    emitCoreStart: true,
  });
  const minted = await apiJson<{ secret: string }>(
    request,
    `/api/v1/fixtures/${fx.fixtureId}/device-links`,
    "POST",
    { label: `V3 Amend ${label} ${TAG}` },
  );
  expect(minted.status, `mint device link: ${JSON.stringify(minted.error)}`).toBe(201);
  return { fx, secret: minted.data!.secret, homeFirst, homeSecond };
}

/** The token is the ONLY credential on this surface, so the context must start
 *  with no storage state — a bare `browser.newContext()` inherits the authed
 *  one. Same reasoning `scorepad-offline.spec.ts` records. */
async function openDeviceLink(page: Page, secret: string): Promise<void> {
  await page.goto(`/score/${secret}`);
  await expect(half(page, "home"), "the pad must render on the device link").toBeEnabled({ timeout: 20_000 });
}

/** The two points figures, home first. */
const points = (page: Page): Promise<string[]> =>
  pad(page).locator(isPhoneWidth(page) ? '[data-role="phone-points"]' : '[data-role="v3-scorebug-half"] .app-display.font-bold').allTextContents();

/** Who serves: said in one place, and only when the reader can actually name a server. While an amendment is open the client's own
 *  ledger holds the rally AND its replacement, so the reader refuses, and it comes back the moment the amendment settles. */
const serving = (page: Page) => pad(page).locator(isPhoneWidth(page) ? '[data-role="phone-serving"]' : '[data-strip-item-id="server"]');

/** Tap a rally and let the time to say who won it run out, unanswered: the defect's own starting state, and the one thing no unit
 *  test can produce. */
async function rallyWithDrainedDock(page: Page, side: "home" | "away" = "home"): Promise<void> {
  // Up while the rally can still be answered for: the question itself, and on a phone the button that opens it.
  const asking = isPhoneWidth(page) ? pad(page).locator('[data-role="phone-add-detail"]') : detailDock(page);
  await half(page, side).click();
  await expect(asking, "a pair's rally can still be answered for").toBeVisible({ timeout: 20_000 });
  await expect(asking, "the hold must drain on its own, unanswered").not.toBeVisible({ timeout: DRAIN_MS });
  await page.waitForTimeout(DOUBLE_SUBMIT_WINDOW_MS + 60);
}

/** The list of entries: on a phone it is a sheet, which also has to be closed again. */
async function openEntries(page: Page): Promise<void> {
  if (isPhoneWidth(page)) await openPhoneActivity(page);
}
async function closeEntries(page: Page): Promise<void> {
  if (!isPhoneWidth(page)) return;
  await dismissPhoneSheet(page);
  await expect(phoneSheet(page)).toHaveCount(0);
  await phoneGuardGone(page);
}

// ---------------------------------------------------------------------------
// The round trip, at 320 — the width the ruling was composed for
// ---------------------------------------------------------------------------

for (const viewport of [PHONE_320, TABLET]) test(`badminton v3 device link at ${viewport.width}: a drained dock leaves a tappable Partial badge that amends the rally`, async ({
  browser,
  request,
}) => {
  test.setTimeout(BUDGET_MS);
  const { fx, secret, homeFirst, homeSecond } = await seedPair(request, `${viewport.width}`);
  const ctx = await browser.newContext({ storageState: await consentedAnonymousState(), viewport });
  try {
    const page = await ctx.newPage();
    // 320 FIRST. The scorer is holding a phone at a venue, and the activity row
    // is the tightest space in the pad — it already carries #seq, a caption, a
    // provenance line and Void.
    await openDeviceLink(page, secret);
    // Assert the SEED, not a downstream effect racing something else's own
    // dismissal — see task-2-report.md, Step 7: `expectNoCookieBanner` here
    // raced this file's own `openDeviceLink`'s reactive Accept-click (and,
    // under load, the SSR-visible pad winning against the hydration-gated
    // banner), so it passed in both the seeded and unseeded states. The
    // consent keys are deterministic context state — read them directly.
    const { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } = await import("../src/lib/consent");
    const seeded = await page.evaluate(
      ([k, v]) => ({ choice: localStorage.getItem(k), version: localStorage.getItem(v) }),
      [CONSENT_KEY, CONSENT_VERSION_KEY],
    );
    expect(
      seeded,
      "the anonymous context did not carry seeded consent, so the banner will mount and race this spec",
    ).toEqual({ choice: "rejected", version: COOKIE_POLICY_VERSION });
    await rallyWithDrainedDock(page);

    // The defect: the rally is on the ledger carrying `wonBy` and nothing else.
    await expect.poll(async () => (await ralliesOf(request, fx.fixtureId)).length, { timeout: 60_000 }).toBe(1);
    const settled = (await ralliesOf(request, fx.fixtureId))[0]!;
    expect(settled.payload.wonBy).toBe(fx.homeEntrantId);
    expect(settled.payload.scorer, "the hold drained unanswered, so no scorer was recorded").toBeUndefined();

    // The score the amendment must never disturb, read BEFORE it starts.
    const settledScore = await points(page);
    expect(settledScore, "one rally to Home").toEqual(["1", "0"]);
    await expect(serving(page), "and the serve context that follows from it").toHaveCount(1);

    // R8 — the badge is a CONTROL, not the label R7 shipped.
    await openEntries(page);
    const badge = partialBadge(page);
    await expect(badge, "a drained dock must leave the row labelled partial").toBeVisible({ timeout: 20_000 });
    await expect(badge, "the badge must be the affordance, not a second row action").toHaveAttribute(
      "data-amendable",
      "true",
    );
    expect(await badge.evaluate((n) => n.tagName), "it must be a real button, not a styled span").toBe("BUTTON");
    await expect(badge, "an interactive badge needs an accessible name that says what the tap DOES").toHaveAttribute(
      "aria-label",
      /Tap to add it now/,
    );

    // ONE control gained, not two: Void is still the row's only other action.
    await expect(
      activity(page).locator('[data-role="v3-activity-row"]').first().getByRole("button"),
      "the row may carry exactly the amend badge and Void — a 320px row cannot afford a third",
    ).toHaveCount(2);

    // The 44px floor, through the repo's OWN measurement (`boundingBox`, which
    // the kit's header names as the right primitive for this gate) over every
    // operable target on the pad (on a phone, in the open menu) — never a bespoke re-derivation from a class.
    const report = hitTargetFloorReport(await measureHitTargets(isPhoneWidth(page) ? phoneSheet(page) : pad(page)), HIT_TARGET_FLOOR_PX);
    expect(report.operable.length, "the floor gate must have measured something").toBeGreaterThan(0);
    expect(floorViolationLines(report), "every operable target must clear 44px").toEqual([]);

    // …and the new control must not have widened the page.
    expect(await measureOverflowPx(page), "no horizontal page scroll at 320").toBe(0);

    // THE AMENDMENT. Tapping the badge reopens THAT event's own question (on a phone, in place of the menu).
    await badge.click();
    const dock = detailDock(page);
    await expect(dock, "tapping Partial must ask the rally's own question again").toBeVisible({ timeout: 20_000 });
    await expect(dock).toContainText("Which player won it?");
    // Both partners offered, and the LOSING pair never is — the reopened dock is
    // the production one, built by the skin from the re-appended payload, not a
    // second dock written for amendments.
    await expect(dock.getByRole("button", { name: homeFirst, exact: true })).toBeVisible();
    await expect(dock.getByRole("button", { name: homeSecond, exact: true })).toBeVisible();
    // The chips wrap rather than overflow at 320 — the dock is a chip row.
    expect(await measureOverflowPx(page), "the reopened dock must wrap, not overflow, at 320").toBe(0);

    // THE SCORE MUST NOT MOVE WHILE THE AMENDMENT IS OPEN, and this pins the
    // submit ORDER in `handleAmend` (pad-host.tsx). Enqueue the void first and
    // it acks while the replacement is still held: the server's fold — original
    // gone, replacement not yet sent — wins through `serverOverride` and the
    // scorebug read 0—0 for the whole reopened window before snapping back.
    // Measured in a browser, invisible to every node test, and the exact "the
    // point I am fixing just vanished" moment the ruling exists to prevent.
    // Compared against the string read BEFORE the amendment rather than a
    // literal, so it cannot rot into pinning a bug.
    expect(await points(page), "the score must not dip while the reopened question is waiting for an answer").toEqual(settledScore);

    // The SECOND partner deliberately: picking the first would also be satisfied
    // by an implementation that always stamped `pairOrder: 1`.
    await dock.getByRole("button", { name: homeSecond, exact: true }).click();
    await dock.getByRole("button", { name: "Send now", exact: true }).click();

    // THE ASSERTION THIS FILE EXISTS FOR. Append-only: the ledger now carries
    // the original rally UNCHANGED, a `core.void` naming it, and a SECOND rally
    // that carries the scorer. Never an edit in place.
    // Polled on BOTH counts together, never on the rally count alone. Since R55
    // the two are ONE write — the void and the replacement land in the same
    // transaction, so no read can catch one without the other — but this is
    // the terminal state, so wait for the terminal state.
    await expect
      .poll(
        async () => {
          const rows = await ledger(request, fx.fixtureId);
          return {
            rallies: rows.filter((e) => e.type === "badminton.rally").length,
            voids: rows.filter((e) => e.type === "core.void").length,
          };
        },
        { timeout: 60_000 },
      )
      .toEqual({ rallies: 2, voids: 1 });
    const all = await ledger(request, fx.fixtureId);
    const rallies = all.filter((e) => e.type === "badminton.rally");
    const original = rallies.find((r) => r.id === settled.id);
    expect(original, "the original event must still be in the ledger").toBeDefined();
    expect(original!.payload, "the original must NEVER be rewritten in place").toEqual(settled.payload);

    const voids = all.filter((e) => e.type === "core.void");
    expect(voids.length, "exactly one void, naming the original").toBe(1);
    expect(voids[0]!.voids_event_id, "the void names the original").toBe(settled.id);

    const replacement = rallies.find((r) => r.id !== settled.id)!;
    // R55: one write — the void, then the replacement right behind it, in the same transaction.
    expect(replacement.seq, "the replacement sits immediately after its void: ONE write").toBe(voids[0]!.seq + 1);
    // R56: the replacement names the event it replaces.
    expect(replacement.replaces_event_id, "the replacement links to the original").toBe(settled.id);
    expect(replacement.payload.wonBy, "the correction keeps the side that won").toBe(fx.homeEntrantId);
    expect(
      replacement.payload.scorer,
      "the amended detail must reach the SUBMITTED follow-up, not just a local copy",
    ).toBe(fx.personIds[homeSecond]!);
    expect(replacement.seq, "append-only: the correction lands AFTER the original").toBeGreaterThan(settled.seq);

    // …and the badge is gone: the superseded row is voided, and the row that
    // replaced it is complete. `isPartialDockAnswer` re-runs against the payload.
    if (isPhoneWidth(page)) await phoneGuardGone(page);
    await openEntries(page);
    await expect(activity(page).locator('[data-role="v3-activity-row"]').first()).toBeVisible();
    await expect(partialBadge(page), "a row that has been completed must no longer read Partial").toHaveCount(0, {
      timeout: 20_000,
    });

    // …and the score is exactly what it was: a correction that adds a name must
    // not move a single point. Proved AFTER A RELOAD too, which throws away
    // every optimistic envelope and replays the ledger the server actually
    // holds — the one reading that can see an append-only correction folding
    // wrong.
    await page.reload();
    await expect(pad(page), "the pad must come back after a reload").toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => points(page), { timeout: 30_000 }).toEqual(settledScore);
    // The serve context comes back too — it refuses only WHILE an amendment is
    // in flight, and a lingering refusal would mean the correction folded into a
    // ledger the reader cannot make sense of.
    await expect(serving(page), "the serve context must survive the correction").toHaveCount(1, { timeout: 20_000 });
    await openEntries(page);
    await expect(activity(page).locator('[data-role="v3-activity-row"]').first()).toBeVisible();
    await expect(
      partialBadge(page),
      "and the badge stays gone on a clean replay, not just in the optimistic fold",
    ).toHaveCount(0, { timeout: 20_000 });
  } finally {
    await ctx.close();
  }
});

// ---------------------------------------------------------------------------
// THE CRITICAL from fix round 1, driven the way a scorer hits it
// ---------------------------------------------------------------------------

for (const viewport of [PHONE_390, TABLET]) test(`badminton v3 device link at ${viewport.width}: taking back an amendment mid-hold leaves the original event intact`, async ({
  browser,
  request,
}) => {
  test.setTimeout(BUDGET_MS);
  const { fx, secret } = await seedPair(request, `Cancel ${viewport.width}`);
  const ctx = await browser.newContext({ storageState: await consentedAnonymousState(), viewport });
  try {
    const page = await ctx.newPage();
    await openDeviceLink(page, secret);
    await rallyWithDrainedDock(page, "home");
    await expect.poll(async () => (await ralliesOf(request, fx.fixtureId)).length, { timeout: 60_000 }).toBe(1);
    const settled = (await ralliesOf(request, fx.fixtureId))[0]!;
    const settledScore = await points(page);

    // Open the amendment, then change your mind — which is exactly what someone
    // does after tapping Partial by mistake: close the question, and take back
    // what is still held.
    await openEntries(page);
    await partialBadge(page).click();
    await expect(detailDock(page), "the amendment must be open before we cancel it").toBeVisible({ timeout: 20_000 });
    await closeEntries(page);
    // Still held: on a phone closing the list closed the question with it, and the button that asks it again is what is left.
    const asking = isPhoneWidth(page) ? pad(page).locator('[data-role="phone-add-detail"]') : detailDock(page);
    await expect(asking, "premise: there is something held to take back").toBeVisible();
    await takeBack(page).click();
    await expect(asking, "take-back closes the question").not.toBeVisible({ timeout: 20_000 });

    // ROUND 1 SHIPPED THE OPPOSITE OF THIS. The void was enqueued as a sibling
    // of the held replacement, so take-back dropped the replacement and left the
    // void to drain ALONE — the original struck through with nothing in its
    // place and the score a point down, the pad deleting the very event the
    // scorer opened the amend to repair. Settled for real: nothing may arrive.
    // Read only once the hold has run out: a take-back that did nothing leaves the ledger as it was until then.
    await page.waitForTimeout(DRAIN_MS);
    const all = await ledger(request, fx.fixtureId);
    expect(
      all.filter((e) => e.type === "core.void"),
      "a cancelled amendment must write NO void — the original event was never replaced",
    ).toEqual([]);
    const rallies = all.filter((e) => e.type === "badminton.rally");
    expect(rallies.length, "and no duplicate rally either").toBe(1);
    expect(rallies[0]!.id, "the original event is untouched").toBe(settled.id);
    expect(rallies[0]!.payload, "…payload and all").toEqual(settled.payload);

    // On screen: the score never moved, and the row is offering its repair again.
    expect(await points(page), "the score must be exactly where it was").toEqual(settledScore);
    // The serve context is the sharpest signal a stranded void leaves behind: a
    // `core.void` left in the durable queue folds out the original on the client,
    // and `setBasedServeContext` then refuses — permanently, and across a reload,
    // because the queue is IndexedDB. That is exactly how the round-1 defect
    // presented when this test first ran against it.
    await expect(serving(page), "a cancelled amendment must leave NOTHING behind").toHaveCount(1, { timeout: 20_000 });
    await openEntries(page);
    await expect(
      partialBadge(page),
      "the row is still incomplete, so the amendment is still on offer",
    ).toHaveAttribute("data-amendable", "true", { timeout: 20_000 });
  } finally {
    await ctx.close();
  }
});

// ---------------------------------------------------------------------------
// After a reload: kept on a phone, a known limit of the wide pad
// ---------------------------------------------------------------------------

for (const viewport of [PHONE_390, TABLET]) test(`badminton v3 device link at ${viewport.width}: after a RELOAD the scorer ${viewport === TABLET ? "can no longer" : "can still"} amend their own partial row`, async ({
  browser,
  request,
}) => {
  test.setTimeout(BUDGET_MS);
  const { fx, secret, homeSecond } = await seedPair(request, `Reload ${viewport.width}`);
  const ctx = await browser.newContext({ storageState: await consentedAnonymousState(), viewport });
  try {
    const page = await ctx.newPage();
    await openDeviceLink(page, secret);
    await rallyWithDrainedDock(page, "home");
    await expect.poll(async () => (await ralliesOf(request, fx.fixtureId)).length, { timeout: 60_000 }).toBe(1);

    // `canAmendRow` asks whether the row is this scorer's own. The wide pad knows only what it sent since it was opened
    // (`pipeline.ownEventIds`), so there a reload withdraws the repair, as it does Void. Pinned, so the day that changes this test says
    // so. The phone pad remembers its own entries on the phone (own-entries.ts), so there the repair is still on offer.
    await page.reload();
    await expect(half(page, "home"), "the pad must come back after a reload").toBeEnabled({ timeout: 20_000 });
    await openEntries(page);
    const badge = partialBadge(page);
    await expect(badge, "the row is still labelled partial").toBeVisible({ timeout: 20_000 });
    if (!isPhoneWidth(page)) {
      await expect(badge, "KNOWN: the wide pad's own entries do not survive a reload").not.toHaveAttribute("data-amendable", "true");
      expect(await badge.evaluate((n) => n.tagName), "and it degrades to the label, never a dead button").toBe("SPAN");
      return;
    }
    await expect(badge, "and still the scorer's to complete").toHaveAttribute("data-amendable", "true");
    await badge.click();
    await detailDock(page).getByRole("button", { name: homeSecond, exact: true }).click();
    await detailDock(page).getByRole("button", { name: "Send now", exact: true }).click();
    await expect
      .poll(async () => (await ralliesOf(request, fx.fixtureId)).at(-1)?.payload, { timeout: 60_000 })
      .toEqual({ wonBy: fx.homeEntrantId, scorer: fx.personIds[homeSecond]! });
  } finally {
    await ctx.close();
  }
});

// ---------------------------------------------------------------------------
// The engine's own limit, on screen
// ---------------------------------------------------------------------------

for (const viewport of [PHONE_390, TABLET]) test(`badminton v3 device link at ${viewport.width}: a partial row that a later rally now sits after keeps the label and offers no amend`, async ({
  browser,
  request,
}) => {
  test.setTimeout(BUDGET_MS);
  const { fx, secret } = await seedPair(request, `Tail ${viewport.width}`);
  const ctx = await browser.newContext({ storageState: await consentedAnonymousState(), viewport });
  try {
    const page = await ctx.newPage();
    await openDeviceLink(page, secret);

    await rallyWithDrainedDock(page, "home");
    await openEntries(page);
    await expect(partialBadge(page)).toHaveAttribute("data-amendable", "true", { timeout: 20_000 });
    await closeEntries(page);

    // A second rally, to the OTHER side. The first row is now behind it in the
    // fold, so voiding and re-appending it would replay it out of sequence —
    // same points, different match (see `isNewestFoldingEvent`). The badge must
    // fall back to the R7 label rather than offer a correction that corrupts.
    await rallyWithDrainedDock(page, "away");
    await expect.poll(async () => (await ralliesOf(request, fx.fixtureId)).length, { timeout: 60_000 }).toBe(2);

    await openEntries(page);
    const badges = partialBadge(page);
    await expect(badges, "both drained rallies are still labelled partial").toHaveCount(2, { timeout: 20_000 });
    // Newest first (`orderedActivity`), so index 0 is the SECOND rally — the
    // tail, still amendable — and index 1 is the one now behind it.
    await expect(badges.nth(0), "the newest drained rally is still amendable").toHaveAttribute(
      "data-amendable",
      "true",
    );
    await expect(
      badges.nth(1),
      "a partial row with a live rally after it must not offer an out-of-sequence correction",
    ).not.toHaveAttribute("data-amendable", "true");
    expect(await badges.nth(1).evaluate((n) => n.tagName), "the refused one is the R7 label, not a dead button").toBe(
      "SPAN",
    );
  } finally {
    await ctx.close();
  }
});
