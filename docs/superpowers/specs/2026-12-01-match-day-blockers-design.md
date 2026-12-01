# Match Day: show what is blocking a match or a court

## Intent

On stg (2026-12-01), a free court on Southend Premier League's Match Day showed
four waiting matches, none of which could start. The busy rule was working as
built. Six matches in another competition, `tes011`, had been started in July to
November and never finished, so their players and courts were still taken.

The screen could not show that. It said "ashokchesslinked is in another match":
no competition, no match, no date, no link. It named one blocker when there were
three. Two of the three were team matches, where the player's name is not in the
match title.

An organiser must be able to see every match that is blocking them, how old it
is, and open it.

## Goals

1. A blocked candidate says how many matches block it and how old the oldest is.
2. Every blocking match can be listed and opened.
3. A court "in use" by another competition offers the same list.
4. An archived division or competition no longer blocks players or courts.

## Non-goals

- No automatic release of a quiet match. A long chess game or a multi-day match
  can be quiet and still live.
- No new "end match" action. The match console already has Abandon.
- No "Stuck match" rows under "Needs you" (option C). It can be added later.
- No change to starting a match from the scoring pad, even though stg shows two
  matches in play on one court.
- No change to the Match Day code surfaces (volunteers).

## Who counts as a blocker

Unchanged rule: a match in play, or called with the call still holding, anywhere
in the organisation, that shares a person or an entrant with the candidate, or
that holds the court.

New exclusion: matches whose division is archived (`divisions.archived_at`) or
whose competition is archived (`competitions.status = 'archived'`). This applies
to every read of "who is held": the player-busy judge, the court-busy check in a
call, and the board's court holders. One shared SQL predicate, not three copies.

## Approaches considered

| | Layout | Trade-off | Verdict |
|---|---|---|---|
| A | Every blocker listed inline | No taps, but one stuck match repeats under every player it blocks | Rejected |
| B | One summary line that expands | Short list, detail one tap away | **Picked by owner** |
| C | B plus a "Stuck match" row per match under "Needs you" | Warns earlier, more work | Later if needed |

## Blocked candidate

Collapsed:

    R3  ashokchesslinked v f
        In 3 unfinished matches · oldest 14 Jul                [Show]

Expanded:

    Tes011 · teasrsd #1 · No court · ashokchesslinked        Open
      Last scored 3 Nov
    Tes011 · tes #1 · Pitch 1 · ashokchesslinked, playing for B   Open
      Last scored 19 Jul

- One row per blocking match, not per person. A row names every one of this
  candidate's people held by that match.
- "playing for X" appears only when the entrant's name differs from the
  person's name.
- When the entrant itself is the match (a side with no roster), the row shows the
  entrant's name.
- Order: oldest activity first, then match id, so the order never moves between
  polls.
- With one blocker the line still carries the count and date:
  "In 1 unfinished match · since 14 Jul".
- "Activity" is the latest score event. A match with no score event uses its call
  time (called) or kick-off (in play). With none of those, the row shows no date.
- Date format: a time ("Last scored 14:02") when the activity is today in the
  organisation's zone, otherwise a day and month, with the year when it is not
  this year. A called match reads "Called 14:02".
- When every blocker was active today, the summary says "In 1 unfinished match ·
  active today" in place of "oldest …".
- **Show** is a real button with `aria-expanded`. Its state survives a poll.

## Court in use elsewhere

The court's panel keeps "In use: Tes011" and gains the same Show control and
rows for every match holding that court. Rows omit the court name and the person
part, and name the two sides instead. The court list row is unchanged.

## Open

Links to the match console (`routes.fixture`) of the blocking match, where
Abandon and normal finishing already live. Same tab, as Match Day's other match
links; the browser's back returns to Match Day.

## Who sees it

Editors only (`isEditorRole`, the gate "Needs you" already uses). View-only
members and API keys get an empty blocker list from the server, not a hidden one
in the page, and see today's text. Both reads that carry blockers must strip it:
the Match Day view and the court's candidate list. The strip lives beside
`matchDayForReader`.

Match Day code responses keep their current strict shape and gain no field. Other
competitions' names must not reach a code holder through any new data.

## Wire shape

A new list of blockers on the blocked candidate and on a court that is
`in_use_elsewhere`. Each blocker: fixture id, competition name, division name,
match number, court name or null, console path, held kind (playing or called),
activity time or null with its kind (scored, called, started), both side names,
and for a candidate the held people with the entrant each plays for. The
existing `person_name`, `court_name` and `in_use_by` stay.

OpenAPI is regenerated.

## Copy and help

- All new strings in all four dictionaries; regenerate i18n keys. Plurals use the
  dictionary's plural forms.
- `content/help/scheduling/match-day.md` explains why a match cannot start, how
  to find the blocker, and that it must be finished or abandoned. It also says
  archiving the division or competition frees its players and courts.

## UI bar

Verified at 1280, 768 and 320 with long competition, division and player names,
and no horizontal page scroll. Show and Open are real tap targets on phones.

## Tests

- Unit: the busy judge returns every blocker; the ordering; one row per match
  with several held people; the entrant-only side; each date fallback.
- Database: an archived division and an archived competition block neither a
  player nor a court, through the view, the candidate list and the call itself.
  The same setup unarchived blocks all three.
- Database: a viewer and an API key get no blocker data from either read; a code
  response has no new field.
- Walkthrough: a stuck match in a second competition blocks a candidate; Show,
  Open, Abandon, return; the candidate becomes callable. Covers one team blocker
  and the stuck-court case.
- Each new guard is mutated once.

## Left to the builder

Component split, where the shared predicate lives (read
`apps/web/src/server/MODULARIZATION.md` first), exact wording, and the read
shape for activity times, which must stay one batched query per poll with no
query per blocker.
