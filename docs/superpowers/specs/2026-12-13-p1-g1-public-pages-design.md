# P1 group 1: public pages (short design)

Date: 2026-12-13. Source rows and evidence:
`2026-12-13-staging-walkthrough-p1-triage/g1-public-pages.md`.

## Intent

Parents and players open the public pages. They should not see matches that
look live but are not, a "Draft" word that suggests privacy it does not give,
or an old sponsor offer, and they should be able to find their own team.

## Scope

| Row | Change | Decided by |
|---|---|---|
| #240 | Stop showing "Live" after 24 idle hours | owner |
| #237 | Draft wording says people with the link can see it | owner |
| #141, #238 | Sponsors get a "Show until" date | owner |
| #239 | Team search on the event page | owner |
| #142 | Hide untimed matches with unknown sides from Upcoming | owner |

Out of scope: #143 (idea), #236 (by design;
publishing is handled with group 2), #241 (not reproduced), following a team
with notifications, a per-event switch to hide organisation sponsors.

## Design

### #240 Stale live matches

- One rule in one place: a match counts as live only while its state is
  `in_play` AND `match_states.updated_at` is under 24 hours old.
- Every public "live" surface uses it: organisation hub card count, event page
  Live chip and count, division rows.
- Display only. Nothing is written to the match or the score ledger, and a new
  score event makes it live again.
- A stale match moves to Results labelled "Not finished" (proposal, not yet
  ruled by the owner).

### #237 Draft wording

- Copy only, 4 locales: the status label and its helper text say the event is
  not listed, and that anyone with the link can open it.
- Visibility and share links do not change.

### #141, #238 "Show until" date

- New nullable date on the sponsor. Empty means no end, as today.
- Shown in the sponsor form for every sponsor, with or without a deal.
- Public reads go through `resolveSponsors`
  (`server/usecases/sponsors.ts`), which hides a sponsor once the date has
  passed. It shows through the whole of that date.
- The Sponsors tab keeps the row and marks it "Ended".
- Existing sponsors stay empty, so nothing disappears on release.
- A deal's own end date is unchanged.

### #239 Team search

- Event page (`/live/{org}/{competition}`), Matches tab, above the match list,
  under the existing chips.
- Search box listing teams and players across the event's divisions. Choosing
  one shows only their matches and combines with the status and division chips.
- The choice is kept in the URL, so the link can be shared.
- Divisions that load by rounds reuse the existing per-entrant read.

### #142 Unknown matches

- Event page only: an upcoming match with an unfilled side and no time is left
  out of the Upcoming list, the next-up list and their counts.
- A timed one stays. The Knockout tab shows the full bracket.

## Approaches

| Question | A (picked) | B (dropped) |
|---|---|---|
| Sponsor end | Date on every sponsor; small migration | Require end date on org-wide deals; misses sponsors with no deal |
| Find a team | Search box; scales, shareable link | Team chips; long swipe for big events |

## Constraints

- All new strings in 4 locales. API schema change means OpenAPI regeneration.
- Migration number: next free one at build time (plan-limits PR 4 is unmerged
  and holds migrations of its own).
- Screens checked at 1280, 768 and 320 with no horizontal scroll.
- Help pages for sponsors and public pages updated in the same PR.
- Each row gets unit, E2E, smoke and regression coverage; scoped runs only.
- One PR for the group, from a worktree on `origin/main`. No merge without the
  owner's go.

## Left to the builder

Component layout inside the named places, the exact wording within the meaning
above, and where the single staleness rule lives.
