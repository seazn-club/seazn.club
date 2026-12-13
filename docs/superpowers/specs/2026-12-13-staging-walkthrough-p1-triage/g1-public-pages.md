# P1 triage, group 1: public pages

Tree: `/Users/ashokhein/github/seazn.club-worktrees/p1-triage` (read only, nothing run or edited).
Paths below are relative to `apps/web/src/` unless they start with `db/`, `docs/` or `apps/`.
All verdicts come from reading code. None was checked in a browser or against staging data.

| Row | Verdict | Size | Layout change |
|---|---|---|---|
| #141 | BY-DESIGN | M | yes (competition settings) |
| #142 | BY-DESIGN | M | no (fewer cards, same layout) |
| #143 | CONFIRMED (partly); Idea, out of plan scope | L | yes |
| #236 | BY-DESIGN | S | yes (start dialog) |
| #237 | BY-DESIGN | S | no (copy) |
| #238 | BY-DESIGN (same cause as #141) | M | yes (sponsor sheet) |
| #239 | CONFIRMED (partly) | M | yes |
| #240 | CONFIRMED | M | no |
| #241 | NEEDS-BROWSER | S | no |

## #141 Organization sponsor attached to the event, very large image: BY-DESIGN
Evidence:
- `server/usecases/sponsors.ts:575-581`: the public resolver takes every active org row with `competition_id is null` plus this competition's rows.
- `components/sponsors/add-deal-sheet.tsx:143`: a new deal's scope defaults to `""`, the whole organisation.
- `docs/superpowers/specs/2026-11-01-sponsor-deals-design.md:62`: a sponsor with no deal shows as a Partner for the whole organisation.
- `app/(public)/live/[orgSlug]/[competitionSlug]/page.tsx:173-174,238,408-410` and `components/public-site/sponsors-board.tsx:159-160,204-209`: a Title row draws a 4:5 poster, 220px wide at md and 300px at lg.
- No per-competition opt-out found (grep for hide/show sponsors flags: no hits).

Root cause: an org-wide sponsor appears on every competition of the org, including new ones, and a competition cannot decline it.
Note: a large poster means the row's tier is `title`, which today comes from a Title deal (or a tier kept from before, or set through the API). Which one applied on staging cannot be read from code.
Smallest fix: a per-competition "show organisation sponsors" switch, filtered inside `resolveSponsors` (one place, its 8 call sites pass the competition id). Needs a column.
Owner question: may a competition hide an org-wide sponsor that paid for the whole organisation?

## #142 TBD cards fill Upcoming: BY-DESIGN (deliberate, the report asks to change it)
Evidence:
- `server/public-site/competition-hub.ts:918-938`: every fixture becomes a card; only stored void lines are skipped.
- `server/public-site/competition-hub.ts:543-544`: comment says the Upcoming count includes the unfilled slot, pinned by a test.
- `components/public-site/matches-hub/match-card.tsx:162-176`: unfilled sides get the "owner-approved mock's waiting look".
- `components/public-site/schedule.tsx:335,340-341`: the division Schedule lists them too, as the slot label or "TBD".

Root cause: placeholder fixtures are bucketed `upcoming` like any other scheduled match.
Smallest fix: drop cards with an unfilled side from the Upcoming chip and the Next-up rail only, keep them in the Knockout tab; the chip counts, including the paged round counts, need the same predicate.
Owner question: hide every unknown-side match, or keep those that already have a time and court? Apply to the division Schedule too?

## #143 Venue, date and time, contact, rules on the public page: CONFIRMED (partly)
Evidence:
- `components/public-site/matches-hub/info-tab.tsx:256-271`: dates and venues are already shown.
- `components/public-site/matches-hub/info-tab.tsx:301-353`: division prose and per-stage format lines (only stages that differ).
- `server/public-site/competition-hub.ts:934`: venues are derived from fixtures, not from a competition field.
- No contact column found under `db/migration`.

Root cause: a competition has no contact or own venue field, so only what fixtures and prose carry is shown.
Smallest fix: none in this batch; the plan lists #143 and #38 as Idea backlog (`docs/superpowers/specs/2026-12-13-staging-walkthrough-p1-design.md`).
Owner question: none beyond confirming it stays out of scope.

## #236 Public competition missing from the org hub: BY-DESIGN
Evidence:
- `server/public-site/data.ts:625-633`: the hub lists `visibility = 'public' and status <> 'draft'`, with no limit.
- `lib/competition-listing.ts:1-23`: owner decision 2026-09-27, a draft is unlisted until published.
- `server/usecases/schedule/publish.ts:524-527`: starting a division promotes only `published` to `live`; a draft stays draft.
- `components/v2/start-confirm-dialog.tsx:129-136`: the start dialog says it is not listed and links to settings.

Root cause: the competition was still a draft (see #237), and a whole event can be run without ever publishing it.
Smallest fix: let the start dialog publish (button or checkbox in place of the "Publish in settings" link). Overlaps #37 and #173 in group 2.
Owner question: should starting a tournament publish a public draft automatically?

## #237 Draft is readable by anyone with the link: BY-DESIGN
Evidence:
- `lib/competition-listing.ts:6-13,74`: a draft behaves like `unlisted`, readable by link from creation, kept out of search.
- `server/public-site/data.ts:690-694`: the competition page reads it with no status filter.
- `dictionaries/en/ui.json:3514`: settings already say "Only people with the link can see it..."; rendered at `components/v2/competition-settings.tsx:214,427-433`.

Root cause: "Draft" controls listing only, while the word suggests nobody can see it.
Smallest fix: copy only, label the status so it says link access (4 locales).
Owner question: keep drafts link-readable and rename, or hide drafts from signed-out visitors (that changes share links, QR codes and early registration)?

## #238 Expired sponsor poster shown without choosing it: BY-DESIGN
Evidence:
- Scope: as #141 (`server/usecases/sponsors.ts:575-581`).
- `server/usecases/sponsors.ts:576`: the read checks status and archive only, no date.
- `server/usecases/sponsor-deals.ts:296-305,724`: a deal can carry an end date, enforced by the hourly sweep (`apps/cron-worker/src/schedule.ts:89-93`, route `app/api/cron/sponsor-deals/route.ts:20`).
- `components/sponsors/add-deal-sheet.tsx:147,222-223`: the end date is optional, empty by default, whole-organisation scope only; a competition-scoped deal ends with its competition.

Root cause: an org-wide deal with no end date (or a sponsor row with no deal) stays live until someone ends it, and the date printed in a poster image is not data.
Smallest fix: the #141 switch covers "picked per event"; make the end date prominent in the deal sheet. A date on a sponsor with no deal would be new schema.
Owner question: should an org-wide deal require an end date?

## #239 No find-my-team, no follow: CONFIRMED (partly)
Evidence, what exists on the division page:
- `components/public-site/schedule.tsx:473-478,535-552`: a team dropdown on the Schedule (divisions up to 200 matches).
- `components/public-site/paged-schedule.tsx:76-85,354`: a team search box above 200 matches (`lib/round-paging.ts`, `ROUND_PAGING_MIN_FIXTURES`).
- `components/public-site/schedule.tsx:576-582` and `components/public-site/matches-hub/teams-tab.tsx:281-285`: a per-team calendar link.

What is missing:
- The competition page (`components/public-site/matches-hub/*.tsx`) has no search or team filter (no input or select), only status and division chips. No follow feature found.

Root cause: team filtering was built on the division Schedule and not on the competition hub, which is the page parents are sent to.
Smallest fix: a team picker on the hub Matches tab (paged divisions can reuse the `rounds?entrant=` read), remembered in the URL.
Owner question: does "follow" mean a remembered filter or link, or notifications (a much larger job)?

## #240 Old event still shows "6 LIVE NOW": CONFIRMED
Evidence:
- `server/public-site/data.ts:627-630`: the count is every `in_play` fixture, with no age limit.
- `lib/public-site.ts:658-670`: any count above zero shows the live chip.
- `lib/matches-hub.ts:60`: `in_play` is bucketed live on the hub too.
- `app/api/cron/`: no job closes stale fixtures.

Root cause: a match left unfinished stays `in_play` forever, and every public surface treats that as live now.
Smallest fix: one display-side staleness rule (last activity from `match_states.updated_at`, `db/migration/v2-engine/tables/V217__match_states.sql:7`), applied to the hub count, hub live bucket and division row; write nothing to the score ledger.
Owner question: after how many idle hours, allowing for multi-day cricket? Only stop showing "Live", or actually close the match as the report suggests?

## #241 Clicking a match card did nothing: NEEDS-BROWSER
Evidence, code shows links everywhere:
- `components/public-site/matches-hub/match-card.tsx:250-269`: the whole hub card is a `<Link href={m.href}>`.
- `server/public-site/competition-hub.ts:952`: href is `{division}/fixtures/{id}`.
- `components/public-site/schedule.tsx:364-368`, `components/public-site/matches-hub/knockout-tab.tsx:543`, `components/public-site/bracket.tsx:180`: division rows and bracket cards are links.
- No overlay or click interceptor found in the hub card components.
- No `loading.tsx` anywhere under `app/`, so a slow first render of the match page shows nothing after a click. No e2e spec was found that clicks a hub card (narrow grep).

Root cause: not established; a slow navigation with no loading sign (#157) is a hypothesis, not a finding.
Smallest fix: reproduce first (click each card surface, watch console and network); if it is only slowness, add a loading state to the public match route.
Owner question: none.
