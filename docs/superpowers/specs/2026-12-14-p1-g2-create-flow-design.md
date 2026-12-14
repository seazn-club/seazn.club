# P1 group 2: creating a competition and a division

Status: approved by the owner, 14 Dec 2026.
Evidence: `2026-12-13-staging-walkthrough-p1-triage/g2-create-flow.md` and `browser-checks.md`. The triage predates PR #1400, which changed the division builder and template gallery, so every file claim must be re-checked in the plan (checked so far on a964e234c3: create is still three separate calls).

## Why

A first-time organiser can end up with a division that has no format, or two with the same name, after a slow or interrupted "Create division". The planner also advises on an assumption they cannot change and does not say when a format will not fit their day.

Non-goals: venue, address and contact fields (#38, an idea); padel (#340, parked); the planner's 64-entrant limit (#290, already fixed by PR #1400); single-period football; the "Groups → Super groups → Knockout" format (group 3).

## Approaches to the half-made division (owner picked A)

- **A (picked).** Create the division and its format in one request and one transaction: both save or neither does.
- B. Keep the calls and warn before leaving. Smaller, but a reload or lost signal still leaves a half-made division.

## What changes

### Creating (#315, #334, #36, #313 chain)
- The create-division request accepts the stages; the server writes division and stages in one transaction, running the same checks and plan gates as the separate stages request. A refusal leaves nothing behind. For Online Chess, the paid-package row must exist before the stages are written, or the "rounds fit the package" check is silently skipped; that refusal gets its own test.
- Schedule settings stay a separate, non-blocking call, as today.
- The builder warns before leaving while the request is running.
- A second live division with the same name in one competition is refused on create and on rename, with a translated message on the name field; restoring an archived division whose name is taken brings it back with " (2)" added (owner, 14 Dec). Names are compared ignoring case and surrounding spaces (my call). Existing duplicates are left alone; the delete dialog shows when each was created. Creating takes the competition lock in shared mode, so the name check needs its own exclusive lock, with a concurrent-create test. The "name taken" message links to the existing division, for the case where the first create succeeded but its answer was lost.
- #36: the button says what it is doing and the division page has a loading state. Time it on a real server first.

### Dates (#34, #35)
- In the template dialog "Ends on" follows "Starts on", as in the blank form.
- No date more than 5 years ahead, on both forms and the server, with a translated message.

### Choosing a format (#33, #46, #48, #172)
- Template cards and the detail sheet name the sport. No switching.
- The planner gets a "Match length" box, filled from the sport's default.
- A format that needs more than the planner's hours says "over your N hours" on its card and on Review. It warns against the default 4 hours too (my call: the box is visible and editable). Builder and Review only: the Fixtures tab's Format dialog has no hours box, so no warning there (my call).
- For team sports League is always among the first five formats.

### Wording and presets (#37, #45, #47)
- A public competition still in draft says "Listed once you publish" everywhere a draft is described (owner, 14 Dec); a draft is already reachable by link, publishing only lists it. No publish button or stepper (#173 stays as designed).
- Badminton keeps 3×15 as the default; the note says plainly which scoring applies now, what changes on 4 Jan 2027, and how to pick 3×21.
- Football gains 5-a-side and 6-a-side presets, 2×20, and small-sided says it is 7-a-side. This is an engine release, then a version bump and `sync:sports` here.

## Constraints

- Strings in 4 locales; help, blog and marketing in the same change where they name these things.
- Unit, E2E, smoke and regression tests per task; screens at 1280, 768 and 320. No local full suite.
- OpenAPI regenerated for the create request. No database migration is expected (duplicate names are refused in code, under the competition's lock).

## Build order

1. One-request create and duplicate names (#315 #334 #36)
2. Dates and template sport (#34 #35 #33)
3. Planner and format picker (#46 #48 #172)
4. Wording (#37 #45)
5. Football presets: engine release, then bump (#47)

Left to the builder: request shape, where the name check lives, how the hours warning looks.
