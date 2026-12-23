# Directory redesign, steps 2 to 8: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every player, club, team, official and venue its own page, with paged lists, one merge screen, one squad editor and whole-venue hours and closures.

**Architecture:** Next.js server pages under `/o/[orgSlug]/directory/*`, each using `requireOrgPage`, reading org-scoped usecases through `withTenant`. List state lives in the query string. New writes take the org from the path (`/api/v1/orgs/[id]/…`, `requireOrgAuth`), never from the cookie.

**Tech Stack:** Next.js (read `node_modules/next/dist/docs/` first), TypeScript 7, Postgres with row security, Tailwind, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-directory-redesign-design.md`. Code map, with file and line for every name used here: `docs/superpowers/plans/2026-12-22-directory-code-map.md`. Mocks (layout only): `~/seazn-artifacts/2026-12-21_directory-redesign-v2/index.html`.

**Paths:** `S/` = `apps/web/src/`, `U/` = `S/server/usecases/`, `API/` = `S/app/api/v1/`, `V2/` = `S/components/v2/`, `DIR/` = `S/app/o/[orgSlug]/directory/`.

## Global constraints

- Branch `feat/directory-redesign`, one PR. Starts after step 1 (PR #1436) merges, rebased onto `main`.
- Not in scope: closure reasons, a venue-level hours table, near-name matching, deleting a player, renaming or deleting a team, club admin accounts, `/import`, public club pages, plan changes, changes to `listPersons` or `GET /api/v1/persons`.
- No job possible today loses its screen. No page shows something the product does not record.
- Viewers without edit rights see every page without its actions (`canEdit` from the page helper).
- "Today" and every calendar day use the organisation's zone (`resolveVenueTz`).
- Screens hold at 320, 768 and 1280 with no sideways page scroll; touch targets are at least 44 px. One DOM per page, never a second phone tree.
- Every string in `en`, `es`, `fr`, `nl`, then `npm run i18n:gen-keys`. Help is English only.
- Every new route is added to `S/server/api-v1/openapi.ts` and `S/server/api-v1/key-scopes.ts` (same scope as its nearest neighbour), then `npm run openapi:gen` is committed.
- Migrations go in `db/migration/deltas/` with the next free number at the time of the rebase. V593 is already used by two other pushed branches.
- Happy-path tests for new work, run by file. No full suite, `tsc`, build or e2e run locally except through `seazn-env.sh`. No screenshots in the repo.
- Each task: Opus `implementer`, then Opus `reviewer`; screens go to `~/seazn-artifacts/2026-12-22_directory-redesign/`.
- Test commands, from `apps/web` with the `seazn-env` label's variables loaded:
  - unit: `npx vitest run --reporter=json --outputFile=<file> <paths>` (no `--`); pass means `numFailedTests` 0, `numTotalTests` above 0
  - browser: `PLAYWRIGHT_BASE=$SMOKE_BASE npx playwright test <specs> --workers=3`, after `seazn-env.sh rebuild`

## Review focus

1. **An id from another organisation in the address** (`/o/a/directory/venues/<b's venue>`): 404, never a blank or foreign page. Tasks 3, 6, 8, 10.
2. **Two tabs editing one venue's hours and closures**: saving hours leaves closures untouched, and the reverse. Task 9.
3. **Closing a range that already holds a special opening**: refused until the organiser confirms, and nothing is half-written. Task 9.
4. **A merged player's old address**: opens the player that was kept. Task 3.
5. **An organisation set to a zone where it is already tomorrow**: "today" on the venue page and "free on" follow the organisation's day. Tasks 7, 9.

---

### Task 1: Path addresses for the four sections

**Files:** create `DIR/layout.tsx`, `DIR/players/page.tsx`, `DIR/clubs/page.tsx`, `DIR/officials/page.tsx`, `DIR/venues/page.tsx`; modify `DIR/page.tsx`, `S/lib/routes.ts`, `S/lib/players-list.ts`, `S/components/use-org-paths.ts`, `S/app/{people,players,clubs}/page.tsx`, `V2/players-filter-bar.tsx`, `V2/officials-panel.tsx`, `V2/schedule-board.tsx`, `V2/shared/court-multi-picker.tsx`; test `S/lib/__tests__/directory-routes.test.ts`.

**Produces:**
- `type DirectorySection = "players" | "clubs" | "officials" | "venues"`
- `routes.orgDirectory(org, section?: DirectorySection)` returns `/o/${org}/directory/${section}`
- `routes.directoryPlayer(org, id)`, `directoryDuplicates(org, opts?: { keep?: string; with?: string; q?: string })`, `directoryClub(org, id, tab?)`, `directoryTeam(org, id)`, `directoryOfficial(org, id)`, `directoryVenue(org, id, tab?: "hours" | "closures")`
- `playersHref(org, {})` returns `/o/${org}/directory/players` with no query

- [ ] Write the failing test: each builder returns the address in the spec's table; `playersHref("x", { q: "ann", page: 2 })` is `/o/x/directory/players?q=ann&page=2`.
- [ ] Run it; expect failures on the missing builders.
- [ ] Move each tab's body from `DIR/page.tsx` to its own page unchanged. The layout holds the heading and the section nav, keeping the scrollable `<nav>` classes that `tab-strips-scrollable.test.ts` checks. Each page passes its own `tail` to `requireOrgPage`.
- [ ] `DIR/page.tsx` redirects: `?tab=<section>` to that section with the other parameters kept, and anything else to Players.
- [ ] `players-filter-bar.tsx` compares pathnames exactly, not by `startsWith`: `/directory/players/<id>` is a different page and must win over a pending search.
- [ ] Update the unit tests that pin `?tab=` (map section F lists them) and the specs that open it. Keep one e2e assertion that `?tab=venues` still arrives.
- [ ] Run the unit tests touched, plus `directory-players-list`, `clubs`, `officials-directory` and `venues` specs; expect all pass. Commit.

### Task 2: What a player has done (reads)

**Files:** create `U/person-page.ts`, `U/__tests__/person-page.test.ts`; modify `U/player-stats.ts`, `S/server/__tests__/appearance-rule-one-reader.test.ts`.

**Produces:**
- in `player-stats.ts`: `interface PlayedFixture { id: string; division_id: string; sport_key: string; variant_key: string }` and `playedFixtures(db: Queryable, owner: MatchesOwner, divisionIds: readonly string[]): Promise<PlayedFixture[]>`. `careerMatchesByDivision` keeps its signature and counts these.
- in `person-page.ts`: `personPage(auth: AuthCtx, personId: string): Promise<PersonPage>`, where `PersonPage = { teams: { id; name; club: { id; name } | null; squad_number: number | null; is_captain: boolean }[]; entries: { competition: { slug; name }; division: { slug; name }; entrant: { id; name } }[]; matchCount: number; recent: PersonMatch[]; next: PersonMatch | null }` and `PersonMatch = { fixtureId; competitionSlug; divisionSlug; divisionName; scheduledAt: string | null; opponent: string | null; result: string | null }`. `recent` holds the latest 10.

- [ ] Write failing database tests: a player in two teams of one club lists both; a match won on court counts, a walkover does not; an unused substitute does not count; a draft competition's match is listed (this is the organiser's own view); `next` is the soonest scheduled match; `matchCount` equals the sum of `careerMatchesByDivision` for the same person.
- [ ] Run; expect failures on the missing module.
- [ ] Move the query out of `careerMatchesByDivision` into `playedFixtures`. In the one-reader test, replace that function's name in `READERS` with `playedFixtures`; the count stays two. Add one `EXEMPT` entry for the next-match query, with the reason that it reads scheduled matches and credits nothing.
- [ ] Run the new test, `appearance-rule-one-reader` and the existing player-stats tests; expect all pass. Commit.

### Task 3: Player page

**Files:** create `DIR/players/[personId]/page.tsx`, `V2/player-page/{header,activity,edit-dialog}.tsx` with unit tests beside them, `apps/web/e2e/directory-player-page.spec.ts`; modify `V2/persons-panel.tsx`, `V2/person-form.tsx`.

**Consumes:** Task 1 routes, `personPage`. **Produces:** `PersonForm` accepts `initial?: PersonDraft & { external_ref: string | null }` and then shows the ID field.

- [ ] Write the failing browser test: open a player from the list, see their team, division, match count, one recent and the next match; change birth date, gender and ID; reload and see them; Back returns to the same list page and search.
- [ ] Build the page: name, photo, teams with club, divisions, recent matches, next match, consent, and `InviteClaim`. "Merge with another player" links to `directoryDuplicates(org, { keep: id })`. Show no season or career totals. Editing uses `PATCH /persons/[id]` and the photo route.
- [ ] A merged player's id redirects to the player that was kept (`persons.merged_into`). Another org's id gives 404. Test both.
- [ ] Each row's name links to the page. The row's own controls stay until Task 4.
- [ ] Run the new spec, `person-rename-directory`, `entrant-rename` and the new unit tests; expect all pass. Capture the screens. Commit.

### Task 4: Duplicates: "Not the same person" and one merge screen

**Files:** create `db/migration/deltas/V<next>__person_distinct_pairs.sql`, `U/person-distinct.ts`, `API/orgs/[id]/persons/distinct-pairs/route.ts`, `DIR/players/duplicates/page.tsx`, `apps/web/e2e/directory-duplicates.spec.ts`, `U/__tests__/person-distinct.test.ts`; modify `U/person-duplicates.ts`, `V2/duplicates-panel.tsx`, `V2/persons-panel.tsx`, `DIR/players/page.tsx`.

**Produces:**
- table `person_distinct_pairs (org_id, person_low, person_high, created_by, created_at)`, primary key `(org_id, person_low, person_high)`, check `person_low < person_high`, both persons `on delete cascade`, row security enabled and forced, modelled on V349 lines 45 to 50
- `markDistinct(auth, a: string, b: string): Promise<void>` (repeat calls are fine), `restorePair(auth, a, b): Promise<void>`, `listDistinctPairs(auth): Promise<{ a: PersonRow; b: PersonRow; created_at: string }[]>`
- `countDuplicateCandidates(auth): Promise<number>`, sharing its condition with `listDuplicateCandidates`
- route: `POST` and `DELETE` with body `{ person_a: uuid, person_b: uuid }`

- [ ] Write failing database tests: a dismissed pair leaves the candidates and the count, whichever order the ids come in; restoring brings it back; a third namesake still pairs with both; a person of another org is refused with 404.
- [ ] Run; expect failure on the missing table. Add the migration, usecase and route. Run again with `rls-coverage`, `openapi-coverage` and `key-scopes`; expect all pass.
- [ ] Build the page: suggested pairs with Review and "Not the same person", the dismissed pairs with Restore, and the merge history with Undo. `?keep=<id>` pins one player and shows a server search (`q`, using `listPersonsForConsole`) to choose the other; `&with=<id>` opens the comparison. After a merge, a message names who was kept and offers Undo.
- [ ] Remove the duplicates box, the merge picker and the row controls from the list; a row is then name, club and status. Add a "possible duplicates" count that links to the page. The list no longer runs the duplicates query on each search.
- [ ] Browser test: dismiss a pair, restore it, merge it, undo it; then merge two players with different names, starting from a player page.
- [ ] Run it with `person-merge` and the `directory-player-identity` walkthrough, both moved to the new page; expect all pass. Capture the screens. Commit.

### Task 5: Clubs and teams lists

**Files:** create `U/clubs-teams-list.ts` with its test, `S/lib/clubs-list.ts`; modify `DIR/clubs/page.tsx`, `V2/clubs-teams-list.tsx`. Reuse `V2/players-pager.tsx`, renamed `V2/list-pager.tsx` and taking an `hrefOf(page, per)` prop.

**Produces:** `listClubsForConsole(auth, q: ConsoleListQuery): Promise<ConsoleListPage<ClubWithMeta>>` and `listTeamsForConsole(auth, q: ConsoleListQuery & { unattached: boolean }): Promise<ConsoleListPage<TeamListRow>>`, with `ConsoleListQuery = { q: string; page: number; per: number }` and `ConsoleListPage<T> = { items: T[]; total: number; page: number; pages: number }`. State: `?show=clubs|teams|unattached&q=&page=&per=`.

- [ ] Write failing tests: search matches name and short name, `%` literally; 60 teams page as 25, 25, 10; `unattached` returns only teams with no club; another org's teams never appear (the view does not apply row security, so the query filters on `org_id` itself).
- [ ] Implement, then switch the page. Adding a club or team, logos and the plan-limit messages stay as they are.
- [ ] Run the unit tests, `clubs` and `directory-clubs-import-limits`; expect all pass. Commit.

### Task 6: Club page and team page

**Files:** create `DIR/clubs/[clubId]/page.tsx`, `DIR/teams/[teamId]/page.tsx`, `V2/club-hub/{members,contacts}-tab.tsx`, `apps/web/e2e/directory-club-team.spec.ts`; modify `S/app/clubs/[id]/page.tsx`, `V2/club-hub/{overview,teams}-tab.tsx`, `V2/clubs-teams-list.tsx`, `U/clubs.ts`.

**Produces:** `listClubMembers(auth, clubId: string): Promise<{ person_id: string; full_name: string; teams: { id: string; name: string }[] }[]>`.

- [ ] Write failing tests: a person in two of the club's teams is one member with two teams; members of another club's team are absent.
- [ ] Club tabs: Overview, Teams, Members (read-only), Entries, Contacts. The contacts block moves out of Overview unchanged.
- [ ] The team page mounts `TeamSquadPanel`, the logo control and the "belongs to club" control. The Teams tab and the clubs list link to it and no longer mount the squad editor, so it has one mount.
- [ ] The squad editor finds people by server search instead of loading the oldest 2,000: create `GET /orgs/[id]/persons/search?q=`, returning at most 20 `{ id, full_name, external_ref }`.
- [ ] `/clubs/[id]` uses `requireResourcePageAuth("club", id)` and redirects to the club in its own org, keeping the tab. Test with a user in two orgs.
- [ ] Browser test: club to team, find a player who is the 2,001st added, save the squad, and see them under Members. Run with `clubs` and `team-squad`; expect all pass. Capture the screens. Commit.

### Task 7: Officials list and bulk actions

**Files:** create `U/officials-console.ts` with its test, `S/lib/officials-list.ts`, `API/orgs/[id]/officials/{roles,invites}/route.ts`; modify `DIR/officials/page.tsx`, `V2/officials-directory-panel.tsx`.

**Produces:**
- `listOfficialsPage(auth, q: ConsoleListQuery & { role: string | null; notInvited: boolean; freeOn: string | null }): Promise<ConsoleListPage<OfficialConsoleRow>>`
- `setOfficialsRoles(auth, officialIds: string[], roleKeys: string[], mode: "add" | "replace"): Promise<number>`: 1 to 100 officials, at least one role, one transaction. This is the one function where a later plan check goes.
- `inviteOfficials(auth, officialIds: string[], origin: string): Promise<{ sent: string[]; skipped: { id: string; reason: "no_email" | "linked" | "pending" }[] }>`, at most 50, using each official's saved email

"Free on" a date means no `official_availability` row that day, and fewer distinct matches that day than `max_per_day` (no limit when null). Matches count when the official's response is accepted or pending and the match is not cancelled. The day is the organisation's.

- [ ] Write failing tests: a blocked date excludes; a limit of 2 with two matches excludes and with one does not; a declined match does not count; a match at 23:30 UTC counts on the next day for an org in Kolkata; add mode keeps existing roles; an unknown id changes nobody.
- [ ] Implement and build the list: search, three filters, tick boxes, and an action bar with Set roles and Invite. The invite result says who was skipped and why.
- [ ] Run the tests with `officials-directory` and `directory-officials-roles`; expect all pass. Commit.

### Task 8: Official page

**Files:** create `DIR/officials/[officialId]/page.tsx`, `V2/official-page.tsx`, `apps/web/e2e/directory-official-page.spec.ts`; modify `U/officials-console.ts`, `U/persons.ts`, `V2/officials-directory-panel.tsx`.

**Produces:** `officialPage(auth, officialId: string): Promise<{ official: OfficialConsoleRow; person: PersonRow | null; blackouts: { date: string; note: string | null }[]; assignments: OfficialAssignment[] }>`, `OfficialAssignment = { fixtureId; role_key; response; scheduledAt: string | null; day: string | null; competitionSlug; divisionSlug; divisionName; title: string; onBlockedDate: boolean }`, upcoming only.

- [ ] Write failing tests: assignments cover two competitions, soonest first; one on a blocked date is flagged and a declined one is not; `listPersonsForConsole` leaves out an official-lane person who has an `officials` row and keeps one whose official was deleted.
- [ ] Build the page: roles, matches per day (blank means no limit), assignments linking to their schedule, blocked dates with add and remove, a warning on a clash, marks, invite, unlink, consent and delete. Every action uses an existing route.
- [ ] Only when those controls work on this page, change `listPersonsForConsole`. Existing list tests that expect officials change with it.
- [ ] Browser test: set a daily limit, block a date that has a match and see the warning, invite, then unlink. Run with `official-marks-reports` and `directory-officials-roles`; expect all pass. Capture the screens. Commit.

### Task 9: Whole-venue hours and dates (writes)

**Files:** create `U/venue-calendar.ts` with its test, `S/lib/venue-hours.ts` with its test, `API/orgs/[id]/venues/[venueId]/{hours,dates}/route.ts`; modify `U/venues.ts` (export `strandedFixtureIdsFor`, `assertNoHoursOverlap`; add `getVenue`), `S/server/api-v1/schemas/org-admin.ts`.

**Produces:**
- `getVenue(auth, venueId: string): Promise<VenueWithCourts>`, 404 for another org
- `putVenueHours(auth, venueId, { court_ids: string[]; hours: CourtHoursRange[] }): Promise<{ courts: number; newlyStrandedFixtureCount: number }>`, touching only `court_hours`
- `putVenueDates(auth, venueId, { court_ids: string[]; from: string; to: string; rule: { closed: true } | { closed: false; open_min: number; close_min: number }; replace: boolean })`, same result type, touching only `court_exceptions`; at most 366 days. When it would change a date that holds a special opening and `replace` is false: 409 `SPECIAL_OPENING_EXISTS`, nothing written
- `clearVenueDates(auth, venueId, { court_ids; from; to })`, same result type
- `sharedWeek(courts: { id: string; created_at: string; hours: CourtHoursRange[] }[]): { hours: CourtHoursRange[]; followers: string[]; exceptions: string[] }`: the most common non-empty week among active courts; on a tie, the week of the earliest-created court. Courts with no hours are neither followers nor exceptions
- `hoursInWords(hours, labels, locale): string[]`: runs of equal days, starting on Monday, with several ranges a day

All courts of one call are written in one transaction, or none. Every court must belong to the venue and be active.

- [ ] Write failing tests: saving hours for six courts leaves their dates untouched, and the reverse; one foreign court id writes nothing; closing a range over a special opening gives 409 and writes nothing, then succeeds with `replace: true`; clearing removes only the range; the stranded count sums over courts; `sharedWeek` on a tie, with an empty court, and with one exception; words for Mon to Fri 09:00–22:00, Sat 09:00–12:00 and 14:00–18:00.
- [ ] Implement. `putCourtCalendar` and its route stay for API users, unchanged.
- [ ] Run the tests with the existing venues tests and the route coverage tests; expect all pass. Commit.

### Task 10: Venue list and venue page

**Files:** create `DIR/venues/[venueId]/{page.tsx,hours/page.tsx,closures/page.tsx}`, `V2/venue-page/{today-map,courts-tab,hours-tab,closures-tab,time-chips}.tsx`, `S/components/ui/action-menu.tsx`, `apps/web/e2e/directory-venue-page.spec.ts`, `apps/web/e2e/walkthrough/directory-close-hall.spec.ts`; modify `DIR/venues/page.tsx`, `V2/venues-panel.tsx`.

**Consumes:** Task 9.

- [ ] Copy the action menu, archived switch, their strings and tests from `feat/match-day-c6` by file (`git show`), not by merging: that branch conflicts.
- [ ] List: venues with court count, hours in words and today's state, plus search and the archived switch.
- [ ] Venue page top: today's opening map, hours in words, this week's closures. A court with no hours rows reads "No hours set. Open all day.", which is how the scheduler treats it.
- [ ] Hours tab: edit the shared week once; per-court exceptions below, each with "Use the shared week". Quarter-hour steps and several ranges a day. On phones, time chips.
- [ ] Closures tab: Today, Tomorrow, This weekend or a range; all courts ticked; a special opening is the same form with times. When it overlaps a special opening, the form names the dates and asks before replacing. Upcoming dates list with Remove.
- [ ] Adding a court here offers the shared week, ticked. After each save, show how many matches now fall outside the hours, as today.
- [ ] Remove the old per-court calendar editor once the three tabs cover it: weekly hours, several ranges, closed dates, special openings, tags, rename, archive, restore, delete.
- [ ] Walkthrough: close every court of a six-court venue for today in at most three clicks from the venue page, then see it on the map and on the schedule board. Browser test: a shared week with one exception, and a new court.
- [ ] Run them with `venues`, `court-picker-venue-qualified` and `directory-venues-courts`; expect all pass. Capture the screens. Commit.

### Task 11: Landing page, search and menu

**Files:** create `U/directory-summary.ts` with its test, `API/orgs/[id]/directory/summary/route.ts`, `V2/directory-landing.tsx`, `S/components/directory-menu.tsx`; modify `DIR/page.tsx`, `S/components/nav.tsx`.

**Produces:** `directorySummary(auth): Promise<{ players: number; clubs: number; teams: number; officials: number; venues: number; attention: { duplicates: number; courtsWithoutHours: number; invitesPending: number } }>` and `searchDirectory(auth, q: string): Promise<{ section: DirectorySection | "teams"; items: { id: string; name: string }[]; total: number }[]>`, five per group.

- [ ] Write failing tests: each count equals its list's total for the same org; a search finds a player, a club, a team, an official and a venue sharing a word; archived venues and courts are not counted.
- [ ] Landing: search in `?q=`, grouped results linking to each page and to the full list; counts per section; Needs attention with only the lines above zero, each linking to the place to fix it.
- [ ] `/directory` shows the landing; `?tab=` still redirects.
- [ ] The nav link becomes a menu, following `S/components/help-menu`. It asks for counts only when opened, and works by keyboard. On phones it lists the four sections.
- [ ] Measure: on a database with 5,000 players, time the players list, search and summary queries (`explain analyze`). Add an index only for a query over 100 ms, and record the numbers in the PR.
- [ ] Run the tests with `navigation` and the nav unit tests; expect all pass. Capture the screens. Commit.

### Task 12: Links, help and marketing

- [ ] Point every internal link at the new addresses. `git grep -n "directory?tab="` outside redirects and their tests prints nothing.
- [ ] Follow the `docs-follow-product` skill. Update the 13 help pages the map lists, re-take the Directory pictures under `public/help/{directory,players}` and `public/help/scheduling/officials.webp`, and check marketing. Add one help page on closing courts and venue hours.
- [ ] Run the help sweeps against a real database, i18n parity and ESLint on changed files; expect all pass with 0 pending. Commit.

### Task 13: Before the PR merges

- [ ] Rebase onto `main`; renumber the migration if its number was taken.
- [ ] Rerun every spec named above on a fresh build, plus `e2e/mobile/organiser-console` and `setup-fixture`, which open the Directory.
- [ ] Whole-branch Opus review; fix what it finds.
- [ ] Open the PR with screens on the local server for the owner's per-screen approval, then one full CI browser run. Merge only when green and approved.

## Order

1, then 2 to 4 (players), 5 and 6 (clubs), 7 and 8 (officials), 9 and 10 (venues), 11 to 13. Tasks run one at a time: they share the routes, the four dictionaries, `openapi.ts` and `key-scopes.ts`.
