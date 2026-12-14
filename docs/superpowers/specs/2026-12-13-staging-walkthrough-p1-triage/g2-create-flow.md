# P1 triage, group 2: create competition and division wizard

Base: worktree `p1-triage` at 403115e49a (origin/main 87a254e8ae plus one docs commit). Read-only; nothing was run or driven.
The worktree has no `node_modules`, so engine files were read from `seazn.club-worktrees/p0-triage/node_modules/@seazn/engine` (12.0.0, matches `^12.0.0`). "engine:" paths below are relative to its `dist/`.
App paths are relative to `apps/web/src/` unless they start with `db/`, `docs/` or `scripts/`.

## Counts

| Verdict | Count | Rows |
|---|---|---|
| CONFIRMED | 12 | 33 34 35 38 46 47 48 290 313 315 334 340 |
| BY-DESIGN | 4 | 37 45 172 173 |
| NEEDS-BROWSER | 1 | 36 |
| NOT-REPRODUCED | 0 | |
| ALREADY-FIXED | 0 | |

## Duplicates and links

- #48 and #313 are the same defect. One fix.
- #315, #334 and #36 are one chain: the browser creates the division in several calls, the button gives no progress, the user leaves or retries.
- #46 drives the numbers in #48, #313 and #172 (90-minute football default).
- #37 and #173 are both about how publishing is presented.

## Rows

### #33 Template cards do not name the sport: CONFIRMED
- Evidence: `components/v2/template-gallery.tsx:348-384` renders name, description, stage chain and entrant count only; the detail sheet (`:568-665`) has no sport either. `server/templates/catalog/swiss11.json` is `boardgame/classical`; `dictionaries/en/ui.json:2627` says "Swiss — 11 rounds". A sport select exists only for the any-sport template (`:282-295`). `PatchDivision` (`server/api-v1/schemas/divisions.ts:186`) has no `sport_key`, so the sport cannot be changed afterwards.
- Root cause: the card never reads `division.sportKey`, and fixed-sport templates take no sport override.
- Fix: show the sport label on the card and sheet (`sportLabel`, `any` gets its own word). Changing it is a second step (override in `resolveTemplate` and the create body).
- Size: S to show, M to change. Layout: yes (small). Engine: no. Migration: no.
- Owner: show only, or also allow changing? Names like "T20 Super 8" do not survive a sport change.

### #34 "Ends on" not pre-filled in the template dialog: CONFIRMED
- Evidence: template sheet `template-gallery.tsx:593` uses `onChange={setStartsOn}`; blank form `components/v2/competition-wizard.tsx:120-123` uses `pickStart` with `endsOnAfterStartChange` (`lib/new-competition-form.ts`).
- Root cause: the follow-the-start rule was wired into the blank form only. (The blank form also fills Ends on only after Starts on is picked.)
- Fix: use the same `pickStart` in `TemplateDetailSheet`.
- Size: S. Layout: no. Engine: no. Migration: no.

### #35 Year box accepts six digits: CONFIRMED
- Evidence: `components/v2/shared/datetime-field.tsx:233-245` passes no default `max`, and neither form passes one (`competition-wizard.tsx:313`). Server `server/api-v1/schemas/competitions.ts:43,48` is `z.iso.date()`: four-digit years only, with no upper bound, so 9999 is accepted. Six-digit entry itself is native date-input behaviour (not driven here).
- Extra: the date order check compares strings (`lib/new-competition-form.ts`, `createBlocker`), so "122026-..." reads as earlier than "2026-..." and shows the wrong "ends before it starts" message.
- Root cause: no upper bound on the input or in the schema.
- Fix: default `max` on the date input in `DateTimeField`, plus a schema refine on create and patch. Check the digit limit in a browser.
- Size: S. Layout: no. Engine: no. Migration: no.
- Owner: what counts as too far in the future (for example 5 years)?

### #36 "Creating…" for over ten seconds, no redirect: NEEDS-BROWSER
- Evidence: a redirect on success does exist (`components/v2/division-builder.tsx:826-827`). Before it run `POST divisions` (`:782`), `POST stages` (`:807`) and `PUT schedule-settings` (up to two tries, `:810-822`). `busy` is cleared only on error, the label stays "Creating…" throughout (`:1653`), and there is no `loading.tsx` anywhere under `app/`, so the old page stays up while the Fixtures tab renders on the server.
- Root cause: unknown for the delay (server calls or destination render); the code gives no progress signal in either case.
- Fix (after timing it on a real server): name the phase on the button and add a loading state for the division route.
- Size: S. Layout: yes (loading state). Engine: no. Migration: no.
- To settle: time the three calls and the destination render on a running server.

### #37 Visibility and status read as five words: BY-DESIGN
- Evidence: two separate columns, `db/migration/v2-engine/tables/V207__competitions.sql` (`visibility` private/unlisted/public, `status` draft/published/live/completed/archived). The note shows only for a public draft (`lib/competition-listing.ts:87-88`), in the Start confirm (`components/v2/start-confirm-dialog.tsx:134`) and, as its own hint, in settings (`components/v2/competition-settings.tsx:421`, owner decision 2026-09-27).
- Root cause: audience and lifecycle are modelled separately on purpose, and new competitions start as draft even when Public is picked.
- Fix if wanted: a Draft, Published, Live, Finished stepper for status only, keeping "Who can see this" separate. Smallest step: reword the note to "Public once you publish".
- Size: S (wording), M (stepper). Layout: yes for the stepper. Engine: no. Migration: no.
- Owner: stepper, or wording only?

### #38 Venue, address, map link, contact: CONFIRMED (feature does not exist)
- Evidence: `competitions` has no such columns (V207 and later alters). Org-level `venues` already has `name` and `address` (`db/migration/deltas/V367__venues_and_courts.sql`). City and country were removed from the settings form by owner ruling 2026-11-11 (`competition-settings.tsx:10-12`).
- Root cause: never built.
- Fix: competition venue (reuse `venues`, or new fields) plus map URL and contact, shown in settings and on the public page, 4 locales.
- Size: L. Layout: yes. Engine: no. Migration: yes (or extend the `discovery` jsonb and skip it).
- Owner: which fields, and are contact name and phone public?

### #45 Badminton defaults to 3×15 before 4 Jan 2027: BY-DESIGN
- Evidence: owner ruling D2, `docs/superpowers/specs/2026-10-28-format-matrix-w2e-design.md:142` ("default from the day W2e ships, with no date check"); `lib/preferred-variant.ts:9-25` table and pick; hint ends 2027-01-04 (`lib/variant-label-keys.ts:97`).
- Root cause: deliberate.
- Fix if reversed: in the builder, preselect `bwf` when the competition starts before 2027-01-04.
- Size: S. Layout: no. Engine: no. Migration: no.
- Owner: reverse D2? The gap closes in 22 days (from 2026-12-13) and never affects events dated after it.

### #46 Planner assumes 90-minute matches: CONFIRMED
- Evidence: football's first variant is 11-a-side (`app/o/[orgSlug]/c/[compSlug]/d/new/page.tsx:105-106` orders by name), mapped to 90 in `lib/match-length.ts:43`. The variant and match length are on the Rules step, after Format (`lib/division-builder/model.ts:12`). The plan box shows the minutes in a note (`ui.json:9144`) but has no input for them (`division-builder.tsx:1232-1270`). 16 teams, league, 2 pitches: 120 matches / 2 × 90 = 90 hr, as reported.
- Root cause: the estimate uses a default the organiser cannot change on the step where it is used.
- Fix: a "Match length" box in the plan fieldset, bound to the existing `matchMinutes` state.
- Size: S. Layout: yes (fourth box). Engine: no. Migration: no.

### #47 No five-a-side option: CONFIRMED (in part)
- Evidence: engine: `sports/football/football.js:2365-2384` has 11-a-side, youth, small-sided (`teamSize 7`, 2×20) and mini-soccer (7, 4×10). The scoreboard prints `{size}-a-side` (`ui.json:6317`, `scorepad/v3/skins/football.tsx:477`), so "7-a-side" is accurate for that preset. Team size 5 to 11 and half length 5 to 60 are editable on the Rules step (`lib/match-rules/football.ts:21-31,72-81`). `halves` is 2 or 4 only (engine `football.js:64`), so one 12-minute period is impossible.
- Root cause: no 5 or 6 preset, the label "Small-sided" hides that it means 7, and the engine has no single-period match.
- Fix: add 5-a-side and 6-a-side presets and rename small-sided to say 7. Single period needs engine work.
- Size: M (presets), L (single period). Layout: no. Engine: yes (release and bump, `sync:sports`). Migration: no.
- Owner: which presets and lengths; is a single period needed?

### #48 and #313 No warning when a format exceeds the hours: CONFIRMED (duplicates)
- Evidence: `fits` is computed (`lib/division-builder/model.ts:73`) and used only for ordering (`:79`). Cards print only matches and "about N hr" (`components/v2/format-picker.tsx:258`); Review does the same (`division-builder.tsx:1531`). Knockout, 16 teams, 2 pitches, 90 min: 8 slots = 12 hr, as reported.
- Root cause: the fit result is never shown.
- Fix: an "over your N hours" line on cards and on Review when the time exceeds the plan hours. The same picker serves the Format dialog on the Fixtures tab.
- Size: S. Layout: yes (one line). Engine: no. Migration: no.
- Owner: warn against the untouched default of 4 hours too? A league played over weeks would always warn.

### #172 League folded behind "Show more" for football: BY-DESIGN
- Evidence: `rankTemplates` orders by time fit, then least overrun (`lib/division-builder/model.ts:68-91`); five cards are shown (`:63`, owner C9 R2). With 90-minute matches nothing fits 4 hours, and League overruns the most, so it sorts near the end.
- Root cause: deliberate ranking by time, not by sport.
- Fix if wanted: keep League among the five for team sports. #46 alone does not move it (still about 40 hr at 40 minutes).
- Size: S. Layout: no (order only). Engine: no. Migration: no.
- Owner: should sport outrank time fit?

### #173 Publishing is a small dropdown in settings: BY-DESIGN
- Evidence: a native select chip beside the title (`competition-settings.tsx:389-418`), per the owner's 2026-11-11 mock (`:5-7`). The competition page `app/o/[orgSlug]/c/[compSlug]/page.tsx` has no publish or status control.
- Root cause: status is treated as one more settings field, saved with the card.
- Fix if wanted: a "Publish" button on the competition page while draft, reusing the settings PATCH and its checks.
- Size: M. Layout: yes. Engine: no. Migration: no.
- Owner: add the button?

### #290 Planner entrants stop at 64 silently: CONFIRMED
- Evidence: `PLAN_BOUNDS.entrants.max = 64` (`division-builder.tsx:154`); typed 200 stays in the box while estimates read 64, then blur rewrites it to 64 with no message (`:1236-1242`). "Up to {max}" is the format's own maximum (`ui.json:9173`, `lib/format-max-entrants.ts:27`). Preview is also capped at 64 (`app/api/v1/format-preview/route.ts:7`).
- Root cause: a planner-only bound that is never stated.
- Fix: a hint under the box ("Estimates go up to 64; the division can take more"). Raising the bound means revisiting the format-max gates (`format-choice.ts`, `pickedMax` note).
- Size: S. Layout: yes (hint line). Engine: no. Migration: no.
- Owner: explain the limit, or raise it?

### #315 Leaving after "Create division" leaves no format stage: CONFIRMED (the 404 is NEEDS-BROWSER)
- Evidence: `division-builder.tsx:782` then `:807` are separate requests; no `beforeunload` guard in the builder. A reload or close between them means stages are never sent. In-app navigation does not abort the chain.
- Root cause: creation is not atomic and is orchestrated by the browser.
- 404: the division page has no explicit `notFound` for a stage-less division; the source of the 404 was not found by reading.
- Fix: smallest is a `beforeunload` guard while busy (pattern at `components/registration-hub-tabs-host.tsx:274`). Proper fix: accept stages in the create-division POST and write both in one transaction (OpenAPI regen).
- Size: S (guard), M (atomic). Layout: no. Engine: no. Migration: no.

### #334 Two divisions with the same name: CONFIRMED
- Evidence: no name check or idempotency key; only the slug is made unique (`server/usecases/divisions/create.ts:221-232`; `app/api/v1/competitions/[id]/divisions/route.ts`). The delete dialog asks only for the name (`components/v2/division-danger-zone.tsx:165`).
- Root cause: same chain as #315, plus duplicate names are allowed.
- Fix: refuse a duplicate live name in the same competition (409), and show a distinguishing detail (created time) in the delete dialog. #315's atomic create does not stop a manual retry on its own.
- Size: S. Layout: no (dialog text). Engine: no. Migration: no (a unique index would need one plus clean-up).
- Owner: should duplicate division names be refused?

### #340 No padel: CONFIRMED (feature does not exist)
- Evidence: engine `sports/index.js` `builtinModules` has 11 sports, no padel; `sports/nested/kernel.js:7` says padel lands there later as a preset. `scripts/sync-sports.ts:19-30` has no padel; `lib/match-length.ts:17` and `lib/venue.ts:28` hold unused padel entries.
- Root cause: never built.
- Fix: engine padel preset or module, then app names, palette, scoring pad, help, 4 locales.
- Size: L. Layout: yes. Engine: yes. Migration: no (`sync:sports`).
- Owner: is padel in scope now?
