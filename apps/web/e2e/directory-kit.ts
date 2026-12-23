import { expect, type Page, type Locator } from "@playwright/test";
import {
  TAG,
  apiJson,
  invalidateOrgEntitlements,
  loginUi,
  setEntitlementOverrideSql,
} from "./helpers";

// Shared kit for the /directory walkthrough specs (e2e/walkthrough/directory-*).
//
// This file lives at `e2e/` and NOT at `e2e/walkthrough/`, deliberately: the
// walkthrough project's testMatch is `/[\\/]e2e[\\/]walkthrough[\\/]/`, which
// matches ANY file in that folder rather than only its specs, so a helper
// dropped there is selected as a spec and Playwright rejects the whole run
// with `test file "X" should not import test file "helpers.ts"`. It also
// carries no `.spec.ts`/`.test.ts` suffix, so Playwright's default testMatch
// (`**/*.@(spec|test).?(c|m)[jt]s?(x)`) leaves it alone in every project.
//
// Its unit test is at `src/__tests__/directory-kit.test.ts`, not beside it:
// vitest.config.ts excludes `e2e/**` outright, and a `*.test.ts` under
// `testDir: "./e2e"` is picked up by the Playwright `parallel` project's
// default testMatch — measured, both of them. See that test's header.
//
/** A per-call token, used to make a name or an email unique.
 *
 *  (These specs do not share an org with every other spec in the leg: `freshOrg` below exists precisely so they do not.)
 *
 *  What actually needs the entropy: `TAG` is per-PROCESS (helpers.ts), so it
 *  separates one Playwright WORKER from another but gives every call inside a
 *  worker the same value. And the identifiers this seeds are not all org
 *  scoped — `freshOrg` mints `delivered+dir-<label>-<stamp>@resend.dev`, and an email
 *  is unique across the whole database, not within an org. So the random tail
 *  is what keeps two calls in one process, and two specs in one run, apart.
 *
 *  Eight base36 characters, not four. Four is 36^4 = 1.68M values, which
 *  sounds ample and is not: 200 draws hit a birthday collision 1.235% of the
 *  time (measured, 20k trials), so this function's own "200 calls, 200
 *  distinct values" test reddened about one run in 81 — a spurious red on
 *  somebody's unrelated PR. Eight is 2.8e12; the same 20k trials now collide
 *  zero times, as does a flat 2M-draw sample. The four characters this costs
 *  in a name buy the collision guarantee the paragraph above actually claims;
 *  nothing asserts on a name's length. Do not trim this back to make a name
 *  prettier.
 *
 *  "Eight" is the ceiling, not a guarantee: `Math.random().toString(36)`
 *  returns a SHORT expansion for an exact binary fraction (0.5 -> "0.i", so
 *  the tail is one character), and 23 of 5,000,000 measured tails came back
 *  under eight, the shortest being six. That is a 4.6e-6 event leaving a
 *  still-ample 2.2e9 space, so it is a footnote rather than a flaw — but the
 *  slice length is an upper bound, and anything that ever needs a
 *  FIXED-WIDTH id must pad rather than assume this returns eight. */
export function stamp(): string {
  return `${TAG}-${Math.random().toString(36).slice(2, 10)}`;
}

/** `stamp()` behind a human-readable label. Delegates rather than repeating
 *  the expression: while the two computed it independently, no test of
 *  `uniqueName` could witness a change to `stamp` — replacing `stamp`'s body
 *  with `return TAG` left the whole suite green, because the only caller that
 *  the unit tests reach was not a caller at all. */
export function uniqueName(label: string): string {
  return `${label} ${stamp()}`;
}

/** A venue in the Directory's list. */
export const venueRow = (page: Page, name: string): Locator =>
  page.getByTestId("venue-row").filter({ has: page.getByRole("link", { name, exact: true }) });

/** A court on the Courts tab of its venue's page. */
export const courtRow = (page: Page, name: string): Locator =>
  page.getByTestId("court-row").filter({ has: page.getByRole("heading", { name, exact: true }) });

/** Opens a row's ⋯ menu and chooses from it. `testId` is the menu's own, `court-menu` or `venue-menu`. */
export async function chooseAction(row: Page | Locator, testId: string, item: string): Promise<void> {
  await row.getByTestId(`${testId}-toggle`).click();
  await row.getByTestId(`${testId}-item-${item}`).click();
}

/**
 * A press just inside the top or the bottom edge of every one of `links` finds that link. A box says where a link is laid out, not that
 * nothing lies over it: a line drawn later takes the press and leaves the box 44px.
 */
export async function expectPressedToTheEdges(links: Locator, where: string): Promise<void> {
  const asked = await links.evaluateAll((els) =>
    els.map((el) => {
      el.scrollIntoView({ block: "center", behavior: "instant" });
      const { left, width, top, bottom } = el.getBoundingClientRect();
      const found = [top + 1, bottom - 1].map((y) => el.contains(document.elementFromPoint(left + width / 2, y)));
      return { link: el.textContent, top: found[0], bottom: found[1] };
    }),
  );
  expect(asked.length, `${where}: links to press`).toBeGreaterThan(0);
  expect(asked.filter((link) => !link.top || !link.bottom), where).toEqual([]);
}

/** An official in the Directory's list. */
export const officialRow = (page: Page, name: string): Locator =>
  page.getByTestId("official-row").filter({ has: page.getByText(name, { exact: true }) });

/** Opens one of an official's dialogs from their row's menu, and answers with it. */
export async function openOfficial(page: Page, name: string, what: "invite" | "roles" | "marks"): Promise<Locator> {
  const row = officialRow(page, name);
  await waitForHydration(row);
  await chooseAction(row, "official-menu", what);
  return page.getByRole("dialog").filter({ has: page.getByTestId(`official-${what}`) });
}

/** Opens the dialog that adds an official, and answers with it. */
export async function openAddOfficial(page: Page): Promise<Locator> {
  const button = page.getByTestId("official-add");
  // Before the click: the button is in the server's markup, and until then nothing hears it.
  await waitForHydration(button);
  await button.click();
  return page.getByRole("dialog").filter({ has: page.getByTestId("official-add-form") });
}

/** Adds an official, with the default role unless `roles` picks others first, and follows the link to them: the list may be longer than a
 *  page. Answers with their row. */
export async function addOfficial(page: Page, name: string, roles?: (dialog: Locator) => Promise<void>): Promise<Locator> {
  const dialog = await openAddOfficial(page);
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await roles?.(dialog);
  await dialog.getByRole("button", { name: "Add official", exact: true }).click();
  await page.getByTestId("official-added").getByRole("link").click({ timeout: 20_000 });
  const row = officialRow(page, name);
  await expect(row).toBeVisible({ timeout: 20_000 });
  return row;
}

/** Adds a venue from the Directory's list, which opens the venue's own page. Answers with the venue's id. */
export async function addVenue(page: Page, name: string): Promise<string> {
  const form = page.getByTestId("venue-add-form");
  const button = page.getByTestId("venue-add");
  // The first venue's form is open already.
  await waitForHydration(form.or(button));
  if (await button.isVisible()) await button.click();
  await form.getByRole("textbox", { name: "Venue name" }).fill(name);
  await form.getByRole("button", { name: "Add venue", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible({ timeout: 20_000 });
  return new URL(page.url()).pathname.split("/venues/")[1]!;
}

/** A venue's active courts with their hours and dates, as the server holds them. */
export async function readCourts(page: Page, orgId: string, venueId: string) {
  type Range = { weekday: number; open_min: number; close_min: number };
  type StoredCourt = { id: string; name: string; hours: Range[]; exceptions: { date: string; closed: boolean }[] };
  const { data } = await apiJson<{ id: string; courts: StoredCourt[] }[]>(page.request, `/api/v1/orgs/${orgId}/venues`);
  const venue = data?.find((v) => v.id === venueId);
  if (!venue) throw new Error(`readCourts: venue ${venueId} is not in the organisation's list`);
  return venue.courts;
}

/** Adds a court on its venue's Courts tab. Answers with its row. */
export async function addCourt(page: Page, name: string): Promise<Locator> {
  const form = page.getByTestId("court-add-form");
  await waitForHydration(form);
  await form.getByRole("textbox", { name: "Court name" }).fill(name);
  await form.getByRole("button", { name: "Add court", exact: true }).click();
  const row = courtRow(page, name);
  await expect(row).toBeVisible({ timeout: 15_000 });
  return row;
}

/**
 * A signed-in user with an org of its own.
 *
 * Every directory spec needs one. The walkthrough project's storageState is
 * e2e/.auth/pro.json — one PRO org shared with every other spec in the leg —
 * and the Players tab shows ONE PAGE of its people, 25 by default, in name
 * order (`listPersonsForConsole`, src/server/usecases/persons.ts). So in a
 * shared org a person a spec creates is usually on some other page, the totals
 * and the duplicate queue are everybody's, and a "no duplicate was suggested"
 * assertion passes for the wrong reason.
 *
 * A fresh org also arrives on the COMMUNITY plan for free: createOrgForUser
 * (lib/auth.ts:303) inserts plan_key 'community' and stamps the new
 * subscription onto the org, so the org is alone in its own billing group and
 * needs no splitOrgIntoOwnGroupSql call.
 *
 * The caller must set `test.use({ storageState: { cookies: [], origins: [] } })`
 * at FILE scope. A bare browser.newContext() inherits the owner session.
 *
 * DO NOT DROP THE `"/"` PASSED TO `loginUi`. It reads as a cosmetic default and
 * is load-bearing: `postAuthLanding` (src/lib/auth.ts) short-circuits on a safe
 * `next` — it resolves the user's orgs, returns that path, and never reaches
 * the auto-provisioning branch below it. Without a `next`, a brand-new user is
 * handed an org called "My organization" on the spot. That org is on the
 * community plan, where `orgs.max_owned` is 1
 * (db/migration/deltas/V112__entitlements_v2.sql:23), so the POST /api/orgs on
 * the next line 402s — on every run, for a reason nothing in this function
 * names. `loginUi`'s own docblock makes the same point ("a spec that skips it
 * quietly turns its player into an organiser").
 */
export async function freshOrg(page: Page, label: string): Promise<{ orgId: string; email: string }> {
  const s = stamp();
  const email = `delivered+dir-${label}-${s}@resend.dev`;
  await loginUi(page, email, "/");
  const created = await apiJson<{ id: string }>(page.request, "/api/orgs", "POST", {
    name: `${label} ${s}`,
  });
  const orgId = created.data?.id;
  if (!orgId) throw new Error(`freshOrg: POST /api/orgs returned no id (status ${created.status})`);
  return { orgId, email };
}

/**
 * Pre-dismiss the app-wide cookie-consent banner. Call once per page, after
 * `freshOrg` (the page must already be on the app origin for localStorage to
 * be writable) and before the first `goto`.
 *
 * EVERY spec on a blank `storageState` owes this. `cookie-consent.tsx` renders
 * `fixed bottom-4 left-4 right-20 z-40 … sm:left-6 sm:max-w-sm` — an overlay
 * that intercepts pointer events over any control in the LAST card on a page.
 * Measured on the Directory's officials, where it covers "Add official":
 *
 *     <div class="fixed bottom-4 left-4 right-20 z-40 …"> intercepts pointer events
 *       - retrying click action
 *
 * The click then retries for the whole timeout and the failure names the
 * BUTTON, not the banner — so it reads as a slow page rather than an occluded
 * one. A spec that passes without this is not safe, only lucky about where its
 * controls sit; adding a control to the bottom card breaks it later.
 *
 * Both keys are required: the version stamp must match COOKIE_POLICY_VERSION
 * or the re-prompt logic reopens the banner. "rejected" keeps analytics off,
 * matching auth.setup.ts, which captures the same pair into the shared
 * storageState that every OTHER spec inherits.
 */
export async function dismissConsent(page: Page): Promise<void> {
  const { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } = await import(
    "../src/lib/consent"
  );
  await page.evaluate(
    ([k, vk, v]) => {
      localStorage.setItem(k, "rejected");
      localStorage.setItem(vk, v);
    },
    [CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION] as const,
  );
}

/**
 * Block until React has HYDRATED the tree containing `target`.
 *
 * A navigation resolves before React attaches its handlers, so the first click
 * after one can land on server-rendered markup and be silently dropped — the
 * race `mobile.spec.ts:1738` and `scorepad-v3-cricket.spec.ts:635` both record.
 * It cannot be recovered afterwards: the click is simply gone.
 *
 * The usual defences do not work here. An `expect` on markup the SERVER
 * rendered (a count of chips, a row's presence) is satisfied before hydration,
 * so it gates nothing. `toBeEnabled()` is the same — a server-rendered button
 * is enabled. And the repo's poll-with-re-click idiom is only sound for an
 * IDEMPOTENT action: re-clicking a `aria-pressed` toggle undoes a click that
 * did land, so it cannot be used on a chip picker.
 *
 * So this waits on a signal the server cannot emit. `react-dom` stamps
 * `__reactFiber$…` / `__reactProps$…` onto every host node it renders or
 * hydrates; those keys exist only once the client bundle has run over that
 * node, and they are absent from the SSR HTML by construction. Pass a locator
 * INSIDE the client component you are about to drive — hydration is per-root
 * and per-boundary, so a hydrated header says nothing about a panel further
 * down the page.
 *
 * `.catch(() => false)` keeps a not-yet-attached element a retry rather than a
 * throw, so the poll's own message is what fails instead of an opaque
 * "element not found" from inside `evaluate`.
 */
export async function waitForHydration(
  target: Locator,
  opts: { timeout?: number } = {},
): Promise<void> {
  await expect
    .poll(
      () =>
        target
          .first()
          .evaluate((el) => Object.keys(el).some((k) => k.startsWith("__react")))
          .catch(() => false),
      {
        timeout: opts.timeout ?? 15_000,
        message: "React never hydrated the tree under this locator — a click here would be dropped",
      },
    )
    .toBe(true);
}

/**
 * The org's CURRENT effective limit for `key`.
 *
 * Never hardcode a limit in a spec: the plan catalog is re-valued independently
 * of this suite. Returns null for unlimited, a number otherwise, and THROWS
 * when the key is absent from the org's plan — getLimit resolves a missing
 * matrix row to 0 and refuses everything, so an absent row must fail loudly
 * here rather than surface as a confusing 402 several steps later.
 *
 * Read through the API, NOT raw SQL. GET /api/orgs/{id}/entitlements resolves
 * every value through lib/entitlements' own getLimit, so it agrees with
 * enforcement by construction. That route used to union overrides in raw SQL
 * itself, and its own header records what that cost: "no expires_at filter, no
 * comped_until degradation and no past_due grace -- and it coalesced int_value,
 * which silently demoted every staff 'unlimited' grant to the plan's number."
 * A hand-rolled query in this kit would reintroduce exactly that drift, and it
 * would drift silently, in the direction of a SMALLER cap.
 */
export async function liveLimit(page: Page, orgId: string, key: string): Promise<number | null> {
  const res = await apiJson<{
    plan_key: string;
    entitlements: Record<string, { limit?: number | null; enabled?: boolean }>;
  }>(page.request, `/api/orgs/${orgId}/entitlements`, "GET");
  const body = res.data;
  if (!body) throw new Error(`liveLimit: GET entitlements failed (status ${res.status})`);
  const row = body.entitlements[key];
  if (row === undefined) {
    throw new Error(
      `liveLimit: plan "${body.plan_key}" has no matrix row for "${key}" -- ` +
        `getLimit would resolve it to 0 and refuse everything`,
    );
  }
  if (!("limit" in row)) throw new Error(`liveLimit: "${key}" is a boolean feature, not a quota`);
  return row.limit ?? null;
}

/**
 * Set a deterministic cap, and DROP THE CACHED RESOLUTION AFTERWARDS.
 *
 * These two are re-exported together because using the first without the
 * second is a silent, passing-for-the-wrong-reason bug.
 * `setEntitlementOverrideSql` writes `org_entitlement_overrides` by raw SQL and
 * invalidates nothing, while `lib/entitlements.ts` caches every resolution for
 * `ENT_TTL_SECONDS = 300` (:23). So an override is observed only if it is
 * written BEFORE the key is first resolved for that org, or followed by
 * `invalidateOrgEntitlements(page.request, orgId)`.
 *
 * The trap is that `liveLimit` below IS a first resolution — the entitlements
 * route runs every value through `getLimit`, which warms the cache. The
 * sequence a spec reaches for naturally,
 *
 *     const cap = await liveLimit(page, orgId, key);   // <- warms the cache
 *     await setEntitlementOverrideSql(orgId, key, 2);  // <- invalidates nothing
 *     // ...drive the UI, assert the cap...            // <- still reads `cap`
 *
 * asserts the PLAN DEFAULT while appearing to test the override, for up to
 * five minutes. Either invalidate between lines 2 and 3, or set the override
 * before ever calling `liveLimit` for that key.
 *
 * And it will not fail here. `lib/cache.ts` is fail-open and `REDIS_URL` is
 * unset locally, so a spec that gets this wrong is green on this machine and
 * red only on a Redis-backed target. `helpers.ts:486-493` spells the same
 * obligation out on the sibling `setBoolEntitlementOverrideSql`.
 *
 * The write itself is org-scoped and cannot leak: `org_entitlement_overrides`
 * is PRIMARY KEY (org_id, feature_key)
 * (db/migration/deltas/V101__billing.sql:66-73).
 */
export { setEntitlementOverrideSql, invalidateOrgEntitlements };

/** RFC4180 quoting: a field containing a comma, quote, CR or LF is quoted and
 *  its own quotes doubled. Without this a club name with a comma shifts every
 *  later column and the importer plans the wrong entities silently.
 *
 *  `\r` belongs in the class as much as `\n` does: RFC4180's line break is
 *  CRLF, so a field carrying one is split by any reader that honours a bare CR
 *  — and a lone CR would sail through a `\n`-only test unquoted. Both branches
 *  are covered by the "quotes a field containing an embedded newline" case in
 *  src/__tests__/directory-kit.test.ts; deleting either character from the
 *  class reds it. */
function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** A participant sheet. `Club`/`Team`/`Player` are recognised header aliases
 *  (import-parse.ts HEADER_ALIASES: clubname/club, team/teamname, player/...). */
export function participantCsv(
  rows: ReadonlyArray<{ club: string; team: string; player: string }>,
): string {
  return [
    "Club,Team,Player",
    ...rows.map((r) => [r.club, r.team, r.player].map(csvCell).join(",")),
  ].join("\n");
}
