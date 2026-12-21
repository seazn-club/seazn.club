# Schedule and standings batch: design

Date: 2026-12-15. Branch: `feat/schedule-and-standings` (one branch, one pull request; owner, 2026-12-15).
Status: approved by the owner, 2026-12-15 ("approved and apply rec"). Every recommendation in "Decisions" is now a ruling.

Joins four sources:

1. The board redesign, `2026-12-06-schedule-board-redesign-design.md`. Approved; still the design of record for its sections 1 to 7.
2. The locked-match follow-up to pull request 1319 (plan only, 2026-11-26).
3. Walkthrough group G8, scheduling and match day: #93, #94, #95, #96, #97, #98, #100, #206.
4. Walkthrough group G7, standings and long lists: #122, #254, #278, #279, #283, #285, #286, #287, #288, #311, #346.

Every "today" below was read in the code at a7c70eb075. None of it was checked by using the screens.

## Goals

- An organiser sees what Auto-schedule will use before it runs, and cannot run it by accident.
- A match only ever lands on a court the organiser meant.
- Every time on every organiser screen is in the event's time zone.
- The standings table is true for chess and for long fields: honest ties, late players present, withdrawn players last.
- A 200-entrant division can be searched.

## Not in this batch

- index1's own groups (entrants and import, saving and speed, scoring flow).
- Sending schedules to players by email or message. Publishing sends nothing today.
- Any change inside `@seazn/engine`, which is a separate repository with its own release.

## Decisions (owner, 2026-12-15: the Recommendation column is the ruling, D1 to D10)

| # | Question | Recommendation | The other way |
|---|---|---|---|
| D1 | #206: no courts picked means every court in the organisation (owner ruling, P9 pass 3b). Chess landed on tennis courts. | Keep the ruling on the server. Auto-schedule asks for courts first when none are picked and the organisation has more than one venue. | Refuse to schedule until courts are picked, always |
| D2 | #93: which courts Match Day shows, and when an old match stops holding one | Show picked courts plus courts this competition's matches are on today. A match with no scoring for 24 hours no longer holds a court. | Leave the list; only add a "Release court" button |
| D3 | #95: where the time zone is asked, and whose it is | Replaced by the owner on 2026-12-15: the organisation's zone only, a division inherits it. Asked by a note on the landing page and the Schedule tab while none is set. | Ask while creating an organisation; a zone per division |
| D4 | #96: what "simple mode" is | ~~A short form shown while nothing is scheduled.~~ Dropped by the owner the same day: the confirmation shows the settings instead. Tabs drop from seven to three plus "More". | A separate simple/advanced switch |
| D5 | #100: what Publish says | Button "Publish schedule to players". Its dialog says who can see it and that no email or message is sent. | Build notifications (a new feature) |
| D6 | #286: tied players | Show "=1" for rows the engine marks as split only by lots. Order on screen is unchanged. Seeding into a later stage still uses the engine's order. **Amended by the owner, 2026-12-16:** "=1" shows only while a stage is still being played. Once the stage is COMPLETE (`stages.status = 'complete'`) every table shows the real places 1, 2, 3 that the lots or seeding gave, so the final table matches the champion and who qualified; the popup still says what set the order ("Tied with X, Y — order set by drawing of lots"). It holds on every surface that draws a shared place: organiser, public and embed tables, the hub (Table tab and Overview), TV, slideshow, print, CSV and PDF ("1 (shared)" while playing). A row an organiser pinned prints the rank it was pinned to. | Leave 1 to 16 |
| D7 | #254: walkovers at exactly half played | Keep the 50% rule. The withdraw dialog states the effect before you confirm: played 2 of 4, so 2 matches become walkovers. | Let the organiser choose; needs an engine release first |
| D8 | #311: a withdrawn team whose results were voided | Keep the row, last, greyed, labelled "Withdrawn". People look for it. | Remove the row |
| D9 | #278 and #279 on the Entrants tab | index1 builds that tab's search and paging, because it is already changing that list. This batch does standings and fixtures. | This batch does all three |
| D10 | Locked matches | Reproduce first. On this branch, only name the locked match that blocks the others. The placement fix is in the engine and follows as its own release. | Hold this branch for the engine release |
| D11 | Court picker | Venues that open in place, with one search box; heading "Pick courts". "Add court" is kept for creating a new court. | Venue list beside the chosen venue's courts |
| D12 | Whole-day move | Locked matches stay where they are; the dialog says how many. The help pages say so too (Task 4). | Move every match of the day, locked ones included |

## Design

### A. Board (from the approved redesign)

Sections 1 to 7 of the redesign, unchanged.

### B. Simple start, courts and publish

- **No form on the board (#96).** Owner, 2026-12-15, replacing D4's short form: the division builder's Schedule section and the Settings tab already hold start, match length and courts, so a third copy is not built. Auto-schedule is always inside Advanced. Its confirmation shows the start, match length and courts it will use.
- **Tabs (#96).** Board, Settings, Courts, then "More" holding Health, Constraints, Officials, History. Every `?tab=` address keeps working. Tab names are translated; five of them print an English id today.
- **Terms (#96).** "Re-flow unlocked" becomes "Re-plan unlocked matches"; "Freeze schedule" becomes "Lock the whole schedule". "Improve times" stays. Test ids do not change.
- **Court picking (#206, D1).** When none are picked and the organisation has more than one venue, the Auto-schedule confirmation asks for courts before it runs.
- **Add a court (#98).** "+ Add court" at the end of the board's court header and in the court picker. It opens the existing court form; the new court is picked for this division.
- **Opening day (#94).** First day with a match, then the division's start date, then the competition's start date, then today. Today the competition's date is skipped in day view.
- **Publish (#100, D5).** New label and dialog. Hidden and shown exactly when it is now.
- **Red button (#97).** Already fixed on main for Auto-schedule. "Allow locked matches to move?" stays red: it overrides a lock.

### C. Match Day courts (#93, D2)

The court list is the union of picked courts and the courts of this competition's matches today. A division that picked none adds no others. A match in play counts as holding a court only while it has scoring activity in the last 24 hours. A stale match is not changed or ended, and "in use elsewhere" names the competition that holds the court.

### D. Time zone (#95, D3)

Organisation, then UTC. A division has no zone of its own (owner, 2026-12-15). Added: the note while the organisation has none, History shown in the organisation's zone, and the division builder reading its typed start in that zone instead of the browser's.

### E. Match length

Section 3 of the redesign, plus one gap: a division with no saved settings uses 30 minutes whatever its sport. It will use the sport's usual length from `defaultMatchMinutes` (40 for 5-a-side). A saved length always wins.

### F. Standings

- Heading "Player" and tab "Players" when the division's entrants are individuals (#122).
- A late entrant in a Swiss has a row with 0 points and "Joins round N" (#285).
- Ties split only by lots read "=1" while the stage is played and the real places 1, 2, 3 once it is complete (#286, D6, amended 2026-12-16). The tooltip names up to 3, then counts: "Tied with 179 others on 0 points" (#287).
- Withdrawn entrants are last and greyed in every table, Swiss included (#288, #311, D8).
- "Not paired this round: 200", with the names folded (#283).
- A knockout or double elimination division shows Final places in its Standings tab, from the code the Fixtures tab and the public page already use (#346).
- The withdraw dialog says what will happen to this entrant's matches (#254, D7).

### G. Long lists (#278, #279)

Standings: search by name, 50 rows and "Show more". Organiser fixtures: round grouping for every format including chess, and a round filter beside the existing chips. A search looks at the whole list, not only the drawn rows.

## Risks

- One large pull request. Each task is reviewed as it lands; one full e2e run and one Opus review come at the end.
- Match length touches about 70 files. It is the last board step, so the rest is settled before it starts.
- D1 and C change which courts appear. An organisation with one venue sees no difference.
