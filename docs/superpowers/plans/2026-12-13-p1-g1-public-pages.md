# P1 Group 1 (Public Pages) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Public pages stop showing stale matches as live, say that a draft is not listed, hide sponsors after their "Show until" date, and let a visitor filter the event page by team.

**Architecture:** One SQL column (`live_stale`) on `public_fixtures_v` and one TS helper decide "live" everywhere. A nullable `sponsors.show_until` is filtered inside `resolveSponsors`. Team search filters the hub document on the client, with one extra query parameter for folded rounds.

**Tech Stack:** Next.js (`apps/web`), postgres.js, SQL deltas in `db/migration/deltas`, zod, vitest (node), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-p1-g1-public-pages-design.md`. Evidence: `docs/superpowers/specs/2026-12-13-staging-walkthrough-p1-triage/g1-public-pages.md`.

## Global Constraints

- Worktree from `origin/main`, branch `fix/p1-public-pages`; bring the spec and this plan onto it. One PR. No merge without the owner's go.
- Stale means: `status = 'in_play'` and `match_states.updated_at` older than 24 hours. A missing `match_states` row is not stale.
- Display only: nothing writes to fixtures, `match_states` or the score ledger.
- A stale match is filed under Results and reads "Not finished".
- `show_until` empty = no end. The sponsor shows through the whole of that date, in the organisation's timezone (`coalesce(timezone,'UTC')`). Existing rows stay empty.
- New strings in all 4 dictionaries, then `npm run i18n:gen-keys` and `npm run i18n:check`. Never hardcoded English.
- API schema change: `npm run openapi:gen`, commit the result.
- Migration numbers: next free at build time. Check `origin/main` AND `origin/feat/plan-limits-streaming`.
- Do not touch `division-builder.tsx`, `api/v1/format-preview/route.ts`, `lib/format-max-entrants.ts` (held by plan-limits PR 4).
- Tests: unit, E2E, smoke, regression. Scoped runs only: `cd <worktree>/apps/web && npx vitest run <paths> --reporter=json --outputFile=<file>`; judge by `numPassedTests`/`numTotalTests`. DB tests and builds through the `seazn-local-env` skill. Agents never run Playwright locally.
- Screens checked at 1280, 768, 320; no horizontal page scroll.
- Next.js here differs from training data: read `node_modules/next/dist/docs/` before changing route or page code.

Paths below are under `apps/web/src/` unless they start with `db/`, `scripts/` or `apps/`.

## Review Focus

1. A multi-day cricket match scored yesterday evening, resumed this morning: under 24 h it stays Live; after a longer break it returns to Live on the next score event. (Task 1)
2. Time passes with no write: the hub poll must not keep answering 304 with the old Live badge. The bucket is part of the document, so `hubDocEtag` changes; prove it. (Task 2)
3. A large division with folded rounds: header counts and chip totals agree with the filed matches when one is stale. (Task 2)
4. A sponsor whose date is today, viewed from a club in `Pacific/Auckland` and in `America/Los_Angeles`: shows until the club's midnight. (Task 4)
5. A shared `?team=` link for a team that was removed: the page shows all matches, not an empty list with no way out. (Task 6)

---

### Task 1: The stale-live rule, and the counts (#240)

**Files:**
- Create: `db/migration/deltas/V<next>__public_fixtures_live_stale.sql`, `lib/live-staleness.ts`
- Modify: `server/public-site/data.ts` (`listOrgHomeCompetitions` count, ~line 626; `liveNow`, ~line 757; `PublicFixture` and every `public_fixtures_v` select that feeds it), `server/public-site/discovery.ts:44` and the view behind `in_play_count` (latest in `db/migration/deltas/V580__w7a_americano_presence.sql:141`)
- Test: `lib/__tests__/live-staleness.test.ts`, `server/public-site/__tests__/live-stale.test.ts` (DB)

**Interfaces — Produces:**
- View column `public_fixtures_v.live_stale boolean`, appended last to the V499 definition: `f.status = 'in_play' and coalesce(m.updated_at < now() - interval '24 hours', false)`.
- `export function isLiveFixture(f: { status: string; live_stale?: boolean | null }): boolean`
- `PublicFixture.live_stale?: boolean`

- [ ] **Step 1: Write the failing tests**

```ts
it("is live only when in play and not stale", () => {
  expect(isLiveFixture({ status: "in_play" })).toBe(true);
  expect(isLiveFixture({ status: "in_play", live_stale: false })).toBe(true);
  expect(isLiveFixture({ status: "in_play", live_stale: true })).toBe(false);
  expect(isLiveFixture({ status: "scheduled", live_stale: false })).toBe(false);
});
```

DB test: seed three `in_play` fixtures with `match_states.updated_at` at now-23h, now-25h, and one with no `match_states` row. Assert `live_stale` is `false, true, false`; `listOrgHomeCompetitions(orgId)[0].in_play === 2`; after `update match_states set updated_at = now()` on the stale one the count is 3.

- [ ] **Step 2:** Run both; expect FAIL (no column, no module).
- [ ] **Step 3:** Write the delta (`create or replace view`, existing columns unchanged and in order), the helper, and add `and not f.live_stale` to the counts and `liveNow`.
- [ ] **Step 4:** `npm run db:apply` through the env skill, rerun; expect PASS.
- [ ] **Step 5:** Commit `fix(public): a match idle for 24 hours is not counted live`.

### Task 2: Event page, division rows and match page (#240)

**Files:**
- Modify: `server/public-site/competition-hub.ts` (`hubLiveness` ~163, `STATUS_LINE_KEYS`, callers ~498 and ~935), `lib/matches-hub.ts:59`, `lib/round-paging.ts:34` (`fixtureBucket`) and its callers, `components/public-site/schedule.tsx:298`, `bracket.tsx:174`, `results-matrix.tsx:53`, `server/public-site/match-centre.ts` (~985, ~1195), `server/public-site/public-player-matches.ts:144`, 4 × `dictionaries/*/public.json`
- Test: `server/public-site/__tests__/competition-hub.test.ts`, `lib/__tests__/matches-hub.test.ts`, `lib/__tests__/round-paging.test.ts`, `e2e/public-dashboards.spec.ts`

**Interfaces — Consumes:** `isLiveFixture`, `PublicFixture.live_stale`.
**Produces:** `hubLiveness(wireStatus: string, stale?: boolean): HubLiveness` — stale in-play gives `{ bucket: "completed", status: "other", live: false }`; `fixtureBucket(status: string, stale?: boolean)` — stale gives `"result"`; key `matchCentre.status.not_finished` ("Not finished").

- [ ] **Step 1: Failing tests**

```ts
expect(hubLiveness("in_play", true)).toEqual({ bucket: "completed", status: "other", live: false });
expect(hubLiveness("in_play", false)).toEqual({ bucket: "live", status: "in_play", live: true });
expect(fixtureBucket("in_play", true)).toBe("result");
```

Also: a hub document built from one stale fixture has that match under `completed` with status line `matchCentre.status.not_finished`, its score lines still present, and a different `hubDocEtag` from the same document built fresh. A stale match inside a folded round is counted in `result`, not `live`.

- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Thread `live_stale` through; replace each `status === "in_play"` listed above with `isLiveFixture(...)`. Leave the pad, TV, overlay, match-day board and listener logic (`use-live-fixture.ts`) alone.
- [ ] **Step 4:** Rerun; expect PASS. Then `/usr/bin/grep -a -rn '"in_play"' components/public-site server/public-site` and record in the PR body why each remaining hit is not a live badge.
- [ ] **Step 5:** Add the E2E case (seeded stale match: no Live pill, "Not finished" under Results; it fails without Task 1).
- [ ] **Step 6:** Commit `fix(public): file stale matches under Results as "Not finished"`.

### Task 3: "Draft · not listed" (#237)

**Files:**
- Modify: `components/v2/competition-settings.tsx` (status select), `components/ui/status-chip.tsx` (competition draft only; division chips unchanged), 4 × `dictionaries/*/ui.json`
- Test: `components/ui/__tests__/status-chip.test.tsx` (new file), existing competition-settings test

**Interfaces — Produces:** key `compset.status.draftNotListed` = "Draft · not listed".

The helper `compset.draftUnlisted` already says people with the link can see it; leave it.

- [ ] **Step 1:** Failing tests: a competition in `draft` renders `compset.status.draftNotListed`; a division in `draft` still renders `chip.draft`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement. Check the longer chip at 320.
- [ ] **Step 4:** Run; expect PASS. Grep e2e for the old label and update.
- [ ] **Step 5:** Commit `fix(console): say a draft competition is not listed`.

### Task 4: `show_until` in data and API (#141, #238)

**Files:**
- Create: `db/migration/deltas/V<next>__sponsor_show_until.sql`, `lib/sponsor-show-until.ts`
- Modify: `server/usecases/sponsors.ts` (`SponsorRow`, `COLS`, `CreateSponsorInput`, `createSponsor` insert, `resolveSponsors` where clause), `server/api-v1/schemas/sponsors.ts` (`Sponsor`, `CreateSponsor`), generated OpenAPI
- Test: `lib/__tests__/sponsor-show-until.test.ts`, `server/usecases/__tests__/sponsors-show-until.test.ts` (DB), `scripts/smoke/suites/sponsors.ts`

**Interfaces — Produces:**
- Column `sponsors.show_until date null`
- `SponsorRow.show_until: string | null` (`YYYY-MM-DD`; cast `::text` if the driver returns a Date)
- `export function showUntilPassed(showUntil: string | null, timeZone: string, now: Date): boolean`
- Inputs: `show_until: z.iso.date().nullish()` (PATCH gets it through `patchOf`)

- [ ] **Step 1: Failing tests**

```ts
const at = new Date("2026-12-14T11:30:00Z"); // Auckland: 15 Dec 00:30; LA: 14 Dec 03:30
expect(showUntilPassed("2026-12-14", "Pacific/Auckland", at)).toBe(true);
expect(showUntilPassed("2026-12-14", "America/Los_Angeles", at)).toBe(false);
expect(showUntilPassed(null, "UTC", at)).toBe(false);
```

DB test: `resolveSponsors` keeps rows with `show_until` null, today and tomorrow, drops yesterday, for both `onStream` settings; a dropped row does not hide a same-name row that is still current. PATCH `{ show_until: null }` clears it; a PATCH naming only `name` leaves it.

- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement. Filter in SQL, before the name dedupe:
  `and (show_until is null or show_until >= (now() at time zone coalesce((select timezone from organizations where id = ${orgId}), 'UTC'))::date)`
- [ ] **Step 4:** `/usr/bin/grep -a -rn 'from sponsors' server app` — any public read that bypasses `resolveSponsors` gets the same filter. Run tests and `npm run openapi:gen`; expect PASS.
- [ ] **Step 5:** Add the smoke step (past-dated sponsor absent from the public event page). Commit `fix(sponsors): hide a sponsor after its "Show until" date`.

### Task 5: The field and the "Ended" chip (#141, #238)

**Files:**
- Modify: `components/org-sponsors.tsx` (`SponsorItem`, `Draft`, `draftOf`, add and edit forms, `sponsorEditPatch`), `components/sponsors/sponsor-sheet.tsx` (details list), `components/sponsors/sponsor-list.tsx` (row chip), 4 × `dictionaries/*/ui.json`
- Test: existing `org-sponsors` and `sponsor-list` tests, `e2e/sponsors-hub.spec.ts`

**Interfaces — Consumes:** `SponsorRow.show_until`, `showUntilPassed`.
**Produces:** keys `sponsors.showUntil` ("Show until"), `sponsors.showUntilHint` ("Leave empty to keep showing this sponsor."), `sponsors.showUntilEnded` ("Ended"); `Draft.showUntil: string`; `sponsorEditPatch` sends `show_until` only when changed, `null` when cleared.

- [ ] **Step 1:** Failing tests: `sponsorEditPatch` unchanged date → no `show_until` key; cleared → `null`; changed → the new string. A row with a past date renders the "Ended" chip; an archived row keeps only "Archived".
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement with a native `<input type="date">`, for every sponsor with or without a deal. A deal's own end date is untouched.
- [ ] **Step 4:** Run; expect PASS. E2E: set a past date, see "Ended" in the console and no poster on the public page.
- [ ] **Step 5:** Commit `feat(sponsors): "Show until" date on a sponsor`.

### Task 6: Team search on the event page (#239)

**Files:**
- Create: `components/public-site/matches-hub/team-search.tsx`, `lib/hub-team-filter.ts`
- Modify: `components/public-site/matches-hub/matches-tab.tsx`, `competition-landing.tsx` (seed from `?team=`), 4 × `dictionaries/*/public.json`
- Test: `lib/__tests__/hub-team-filter.test.ts`, matches-tab test, `e2e/public-dashboards.spec.ts`

**Interfaces — Produces:**
- `teamOptions(teams: readonly TeamCardT[], divisionSlug: string | null): { entrantId: string; label: string }[]` — sorted by name; label adds the division name only when two options share a name.
- `matchHasTeam(match: HubMatchT, entrantId: string): boolean` — either `header.sides[i].entrantId`.
- URL: `?team=<entrantId>` via `useSearchParam` / `writeSearchParam` (`use-tab-param.ts`).
- Keys `matchesHub.findTeam` ("Find your team…"), `matchesHub.teamNoMatches` ("No matches here for {name}.").

"Players" means individual and pair entrants; team-sheet members are not searchable.

- [ ] **Step 1:** Failing tests: `matchHasTeam` true for home, true for away, false otherwise; `teamOptions` honours the division; an unknown `team` renders every match; a chosen team with nothing in the current bucket renders `matchesHub.teamNoMatches` with the search still shown.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Follow the team search box in `components/public-site/paged-schedule.tsx` (~354) for behaviour and look. Place it under the chip rails, 44px high. Status chip totals stay unfiltered, as with the division chips.
- [ ] **Step 4:** Run; expect PASS. E2E at 1280 and 320: pick a team, see only its matches, reload the URL, clear.
- [ ] **Step 5:** Commit `feat(public): find your team on the event page`.

### Task 7: Team search in folded rounds (#239)

**Files:**
- Modify: `lib/hub-round-paging.ts`, `app/(public)/live/[orgSlug]/[competitionSlug]/[divisionSlug]/hub-rounds/route.ts`, `components/public-site/matches-hub/hub-rounds.tsx`, `matches-tab.tsx`
- Test: `lib/__tests__/hub-round-paging.test.ts`, the route's test in `[divisionSlug]/__tests__/`

**Interfaces — Consumes:** `matchHasTeam`.
**Produces:** `hubEntrantMatches(doc, divisionSlug: string, entrantId: string): HubMatchT[]`; route accepts `?entrant=<id>` as well as `?key=`.

- [ ] **Step 1:** Failing tests: `hubEntrantMatches` returns the team's matches from every round, excluding bracket ids; `?entrant=` answers 200 with them; neither parameter answers 400.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** When a team is chosen in a paged division, list its matches by day (filtered to the status chip) in place of the folded rounds. Keep `publicPollRateLimit` and `PUBLIC_CACHE_CONTROL`.
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Commit `feat(public): team search covers large divisions`.

### Task 8: Hide unknown matches that have no time (#142)

Owner ruling 2026-12-13: hide only unknown matches without a time.

**Files:**
- Modify: `server/public-site/competition-hub.ts` (card build, ~935), `lib/hub-round-paging.ts` (`hubBucketTotals`) and the folded-round counts that feed it, `components/public-site/matches-hub/overview-tab.tsx` (next-up list), `matches-tab.tsx`
- Test: `lib/__tests__/matches-hub.test.ts`, `server/public-site/__tests__/competition-hub.test.ts`, `e2e/public-dashboards.spec.ts`

**Interfaces - Produces:** `hiddenFromUpcoming(match: { bucket: MatchBucket; scheduledAt: string | null; unknownSide: boolean }): boolean` in `lib/matches-hub.ts`, true only for `upcoming` + no `scheduledAt` + at least one unfilled side. A bye is not an unfilled side (`byeSides`).

- [ ] **Step 1:** Failing tests: unknown + no time is hidden; unknown + time is shown; both sides known + no time is shown; a bye is shown; the Upcoming chip count equals the number of listed matches, also with a folded round; the Knockout tab still has every match.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Apply the one predicate to the Matches tab Upcoming list, the next-up list and the counts. Do not drop matches from the document the Knockout tab reads. Division schedule pages are unchanged. If Upcoming becomes empty, the existing empty-bucket fallback must still pick a filter. Update the test that pins the old count (`competition-hub.ts` ~543 comment).
- [ ] **Step 4:** Run; expect PASS. Add one E2E assertion.
- [ ] **Step 5:** Commit `fix(public): hide untimed matches with unknown sides from Upcoming`.

### Task 9: Docs, screens and PR

**Files:** `apps/web/content/help/sharing/sponsors.md`, `visibility.md`, affected `content/blog` pages

- [ ] **Step 1:** Load `.claude/skills/docs-follow-product/SKILL.md`; document "Not finished" after 24 hours, "Show until", team search, and the "Draft · not listed" label.
- [ ] **Step 2:** Screenshots of the event page, sponsor form and status chip at 1280, 768, 320; serve on local :8765 for the owner's sign-off.
- [ ] **Step 3:** Dispatch CI e2e for the touched specs: `gh workflow run e2e.yml --ref fix/p1-public-pages -f specs="<files>"`.
- [ ] **Step 4:** Open the PR with a "Found, not fixed" section. Do not merge.
