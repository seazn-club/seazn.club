# W7b PR 2 — ladder player self-serve (app-only)

Branch `feat/w7b-ladder-selfserve`, cut from `4ee45875fe` (PR 1 merged). No engine release. Next migration: V608.
Sources: design spec §5.9 and §6.5; rulebook rows RB7-D7..D18, D26, D31; owner approval 2026-12-27 (screen option A).

## Owner-approved choices (2026-12-27)

- A "Ladders" tab on `/me`, mobile-first. Mockups: `~/seazn-artifacts/2026-12-27_ladder-player-screens_w7b02/`.
- Accepting gives 14 days to play. "Reply by <date>" means the end of that day in the competition's time zone.
- Reminders: 1 day before the reply date, 2 days before the play date.
- Singles: the player. Pair: either linked player. Team: the captain if one is set, otherwise organiser only.
- No Decline, no withdrawing a sent challenge. No-show and injury are the organiser's to record.
- Organiser queue: disputed results, and matches not played within the play window.
- A player needs a linked account. Unlinked players stay organiser-driven. No anonymous path.
- Email only.

## Design calls made while planning

- A reported result is a **proposal** stored on the challenge. Nothing is scored until it is confirmed (RB7-D3: the order replays confirmed results only). Confirming writes the score events.
- A report is checked at once by folding it through the real scoring path, so a confirm cannot fail on an invalid score.
- The server, not the browser, turns a typed final score into score events (one table per sport). A player never posts raw events.
- A player cannot challenge before the division has started: scoring is closed until then, so the result could not be reported.
- A dispute sends the organiser one email. The queue alone would only be seen if they looked.
- The organiser can confirm the reported result from the queue, or enter a different one in the console as today.

## Tasks

1. **Final score per sport.** Pure `apps/web/src/lib/ladder/final-score.ts`: what to ask for (totals, sets, boards, winner) and the events that produce it, for all 11 sports. Proven by folding through the real engine.
2. **Player API** `/api/v1/me/ladder/*` + V608: read my ladders; challenge; accept; report; confirm; dispute; organiser confirm.
3. **Deadlines** cron `ladder-deadlines` (hourly): 48h auto-confirm, reply walkover, reminders.
4. **Emails** via the outbox: challenged, result reported, disputed (organiser), deadline near.
5. **Screens:** `/me` Ladders tab and the organiser queue on the ladder console. 4 locales.
6. Help, blog, reference model row, walkthrough, review, one full CI e2e, PR.

## Exit checks

Each task: its own happy-path tests, scoped runs only. Before push also run the guard tests named in the PR 1 lessons (import cycle, API call paths, overlay callers, scripts, bench, matrix ladder and selector tests).
