# Directory redesign: design

Status: APPROVED by the owner (2026-12-22). Re-checked against `origin/main` b3d8c88489, which includes PR #1431: nothing in it contradicts this design. Sentences marked **(corrected 12-22)** were changed after approval because the code disproved them; the owner sees them with the plan.
Mocks (layout only; the build uses the house theme): `~/seazn-artifacts/2026-12-21_directory-redesign-v2/index.html`.

## Why

An organiser with a large club cannot reach most of their own players: the Players tab loads the oldest 200 and searches only those. Everyday jobs are also slow. Closing a six-court hall for one day takes 24 to 30 clicks, nothing shows what a player has played in, and a false duplicate can never be dismissed.

## Goals

- Any player, club, official or venue can be found by search, and each has its own address.
- One way to merge, one team editor, one place for court hours.
- Close every court for a day in about three clicks.
- Everything works at 320, 768 and 1280.

## Not goals

Closure reasons, a venue-level hours table, near-name duplicate matching, deleting a player, club admin accounts or invites, changes to `/import`, public club pages, or a change to the public API's existing paging.

This fails if a page shows something the product does not record, or if any job possible today loses its screen.

## Approaches considered

- A, rail and panes: fast on a desk, but squeezes the player table and becomes B on a phone.
- **B, a page per thing: chosen (owner, 2026-12-21, "apply rec").** Includes C's summary at the top of venue pages and A's time chips for hours on phones.
- C, receipts everywhere: still needs A or B underneath.

## Addresses

All under `/o/[orgSlug]/directory`, using `requireOrgPage`, so the address decides the org and a non-member gets a 404.

| Address | Page |
|---|---|
| `/directory` | landing (last step); until then, Players |
| `/directory/players`, `/players/[personId]`, `/players/duplicates` | list, player, duplicates review |
| `/directory/clubs`, `/clubs/[clubId]`, `/directory/teams/[teamId]` | lists, club, team |
| `/directory/officials`, `/officials/[officialId]` | list, official |
| `/directory/venues`, `/venues/[venueId]`, plus `/hours` and `/closures` | list, venue and its tabs |

- Addresses use ids. The names in the mock addresses are illustrative; persons, officials and venues have no guaranteed slug.
- `?tab=` and `/clubs/[id]` redirect to the new pages. `/clubs/[id]` finds the club's own org with `requireResourcePageAuth("club", id)`; today it uses the session's org, so a club in another of the user's orgs gives a 404.
- List state (search, filters, sort, page, page size) lives in the query, so Back returns to the same place.
- No breadcrumb bar under `/directory` (owner, 2026-11-23). Detail pages have one back link to their list.

## Players

**List (step 1, its own PR, on `feat/directory-players-list`).** Server search on name and player ID, filters for club and "added in the last 30 days", name order, 25/50/100 a page with a total. Everyone listed today stays listed, officials included: unlinking an official's login, revoking a claim invite and changing consent happen only here. Step 5 moves those actions to the official page and only then takes out of this list the people who have an official page. Coaches, staff and the person left behind when an official is deleted stay **(corrected 12-22)**. Step 1 keeps `?tab=players`; the path address comes with step 2. The "possible duplicates" filter comes with step 3. The mock's sport filter is dropped: a person has no single sport.

`listPersons` and `GET /api/v1/persons` do not change. The entrant form and squad editor also use them.

**Player page (step 2).** New organiser reads by person: teams and clubs (`team_members`, then `teams.club_id`), divisions entered, matches played, next match. Matches played come from the query inside `careerMatchesByDivision` (`usecases/player-stats.ts`), which also handles bench rows, walkovers and empty abandons. It returns counts today, so it is split: one function returns the matches and the count is taken from it **(corrected 12-22)**. `appearance-rule-one-reader.test.ts` allows two readers; do not add a third. The next-match query needs an exemption entry there. Existing public reads mask names and hide drafts, so they are not reused as they are. Actions: rename, edit birth date, gender and ID, replace photo, consent, invite or unlink, merge with another player. The edit and photo routes already exist. A club is shown as derived from teams; there is no direct membership or "since" date. The page lists recent matches and shows no season or career totals, because totals are the paid career stats (`stats.player.career`). The totals in the mock are dropped.

**Duplicates (step 3).** The review page is the only merge screen; a player page opens it with that player kept, and the organiser searches there for the other record, whatever its name, as they can today **(corrected 12-22)**. Suggested pairs stay exact-name, same lane. Merge, undo and history reuse what exists. "Not the same person" writes a new org-scoped table with row security, forced, holding each pair once in a fixed order, and the candidate query skips those pairs. Merging a person removes nothing from the table; a dismissed pair can be restored from the same page.

## Clubs and teams (step 4)

- Clubs, Teams and "Teams without a club" as tabs of one paged list with server search on name and short name.
- Club page tabs: Overview, Teams, Members, Entries, Contacts. Members is read-only and derived from the club's squads, so a person in two teams appears once. Contacts uses today's `club_contacts`.
- The existing `TeamSquadEditor` is the only squad editor, on the team page for club and standalone teams alike.

## Officials (step 5)

- Paged list with filters: role, not invited, and free on a date. There is no "no role" filter: every screen and route requires at least one role. "Free" means no blocked date in `official_availability` and fewer matches that day than `max_per_day`.
- Tick several officials to set roles or invite. Several roles per official are open to every plan today (V319), and this work changes no plan. The owner ruled on 2026-09-04 that this should be a Pro feature again; that is separate work, and the bulk write goes through one server function so a check can be added there.
- Official page: roles, daily limit (the API accepts it today, no screen edits it), upcoming assignments linked to their schedule, blocked dates, and a warning where a blocked date has an assignment. The assignments read is new, keyed on the official.
- An organiser can add and remove blocked dates; the route exists.
- Login invite, unlink and consent for the official's person record, moved here from the Players list.

## Venues (step 6)

- Venue page: today's opening map, hour groups in words, this week's closures; tabs Courts, Hours, Closures.
- "Today" uses the organisation's timezone. Venues have none.
- Hours: one shared week written to every court that follows it, plus per-court exceptions. "Follows" is worked out by comparing hours, not stored. Several ranges a day and quarter-hour steps stay. A new court added on the venue page is offered the shared week; one added from a court picker is not, and shows as having no hours set **(corrected 12-22)**.
- Closures: today, tomorrow, this weekend or a range; all courts by default. One date holds one rule per court. Before overwriting an existing special opening, the form says so.
- New bulk write, all courts in one transaction or none. Hours and closures are separate writes, because today's calendar save replaces both and two editors would overwrite each other.
- Phones use time chips instead of painting.
- From `feat/match-day-c6`, reuse the action menu, archived switch, strings and tests. The collapsible panels are dropped.

## Landing page and menu (step 7)

One search over all four sections, grouped. Counts per section. Needs attention: possible duplicates, courts with no hours set (the scheduler treats these as open all day, so the page says that, not "Closed all day" **(corrected 12-22)**), official invites not accepted. The Directory nav link becomes a menu of the four sections; its counts load when it opens, so no other page pays for them.

## Finish (step 8)

Redirects, internal links, help, blog and marketing copy, four languages. No help-page redirects.

## Delivery

Step 1 ships alone, because it repairs a live defect. Steps 2 to 8 are one branch (`feat/directory-redesign`) and one PR. Each step gets an Opus implementer and reviewer, happy-path tests, its own walkthrough and screenshots at three widths; then a whole-branch review and one full CI e2e.

Viewers without edit rights see every page without its actions.

## Left to the builder

Component boundaries, query shapes, whether search needs an index (measure first), exact copy, and the order of work inside a step.
