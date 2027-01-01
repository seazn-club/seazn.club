import type { Metadata } from "next";

export const metadata: Metadata = { title: "Changelog & versioning" };

// One entry per meaningful API change — newest first. Keep entries additive
// and dated; this page IS the versioning promise (v3/08 §3).
const ENTRIES: { date: string; title: string; lines: string[] }[] = [
  {
    date: "2027-01-01",
    title: "The public match summary holds no player ids",
    lines: [
      "Changed: `summary.detail` in GET /public/fixtures/{id} and in each match of GET /public/orgs/{orgSlug}/competitions/{slug}/divisions/{divisionSlug}/schedule no longer carries a player's id. A player's id goes out only where the player is named, by the division's name rules, as GET /public/fixtures/{id}/overlay already did.",
      "Removed from `summary.detail`: in field hockey and ice hockey, `person` and `servedBy` of `suspensions` and `discipline`, `person` and `assists` of `goalLog`, `person` and `goalkeeper` of `shots`, and `escalate`; in badminton, table tennis, volleyball and tennis, `person` of `sanctions`; in tennis, `persons` and the `person` of `interruptions`; in carrom, `breakerPerson` and `queenPerson` of each board and the `person` of `penalties`; in chess, `players` and `winnerPerson`. Football, cricket and the generic sport had none.",
      "To name the player a hockey card was for, read `match_centre.discipline`, in the same order as `summary.detail.discipline`. The lines of `match_centre.timeline` name their players, by the same rules.",
      "These land in v1 in place, with no new version. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-12-31",
    title: "The match timeline: the score at the end of a period, no clock entries, and who a card was for",
    lines: [
      "New: `match_centre.discipline` in GET /public/fixtures/{id}, for field hockey and ice hockey: who each card or penalty of `summary.detail.discipline` was for, in the same order. Each is `{ sideIndex, classKey, person }`, and `person` is null when it was given to the team or to somebody the public line-ups do not name. The list is absent when there is no card or penalty.",
      "Changed: `home` and `away` of the end-of-period line of `match_centre.timeline` (`text.key` is `timeline.period.end`) are the score of the match at that whistle. They were the goals of that period alone. The goals of each period are still in `match_centre.sets`.",
      "Changed: starting or stopping the match clock (`football.clock`, `hockey.clock`, `icehockey.clock`) is no longer a line of `match_centre.timeline`. It was a line with the key `timeline.generic.event`.",
      "Changed: the line of a field hockey card has the key `timeline.football.card` and the card in `colour`. It had `timeline.periodsport.suspension.start` and `class`, which ice hockey keeps.",
      "These land in v1 in place, with no new version. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-12-27",
    title: "The minute of a football or field hockey goal is the minute being played",
    lines: [
      "Changed: `minute` in GET /public/fixtures/{id}/overlay (in `scorers`, and in `derived` of a recent event) is the minute being played, as the scoring pad says it. A football goal at 23:10 is `24` and one at 47:05 of the first half is `45+3`. They were `23` and `45+2`. Field hockey counts the same way over the whole match.",
      "Changed: `marker` on a line of `match_centre.timeline` in GET /public/fixtures/{id} is that minute, `24'`. It was the period and the time in it, `H1 23:10`. The line for the end of a period, and every line in ice hockey, still says the period and the time in it.",
      "These land in v1 in place, with no new version. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-12-27",
    title: "The players of a ladder report their own results, and the organiser has a queue",
    lines: [
      "New: GET /stages/{id}/ladder/queue is what a ladder waits on its organiser for: `disputed` (the two players do not agree on the reported result), `nobody_to_answer` (nobody on the other side had an account to be asked about it), `no_reply` (not accepted by `reply_due_at`, and no walkover, because the player challenged was not told in time) and `overdue` (accepted, and not played by `play_due_at`, or its reported result could not be recorded).",
      "New: POST /stages/{id}/ladder/challenges/{fixtureId}/accept accepts a challenge for the player challenged. An API key needs the manage scope.",
      "New: POST /stages/{id}/ladder/challenges/{fixtureId}/confirm records the result a player reported, disputed or not. The body is `{ score }`, the score you were shown (`report.score`); 409 LADDER_REPORT_CHANGED when its reporter has changed it since, LADDER_NO_REPORT when none waits. An API key needs the manage scope.",
      "New, for the signed-in player and not for an API key: GET /me/ladder, and POST /me/ladder/challenges, then /accept, /report, /confirm and /dispute on /me/ladder/challenges/{fixtureId}. A reported result scores nothing until it is confirmed.",
      "New: the side that reported a result may change it until the other side has answered: POST /me/ladder/challenges/{fixtureId}/report `{ score, replaces }`, where `replaces` is the score that waits now. /confirm takes `{ score }` and /dispute `{ score, note? }`, the score the player was shown, and both are refused with 409 LADDER_REPORT_CHANGED when that is no longer the one that waits.",
      "New: a reported score may be changed three times on one challenge. A fourth change is 409 LADDER_REPORT_CHANGE_LIMIT and writes nothing; from the third on, `change_limit_reached` is true and `can.change` false in GET /me/ladder.",
      "New: a reported result that the other side neither confirms nor disputes counts by itself 48 hours after it was reported, if somebody on that side was asked about it (`report.counts_at` in GET /me/ladder).",
      "New: a challenge not accepted by `reply_due_at` is a walkover to the challenger, given by an hourly job as a `core.forfeit` with the reason `walkover`, if the player challenged was told a day or more before. Otherwise the organiser decides: `no_reply` in the queue, `organiser_decides` in GET /me/ladder.",
      "New: GET /fixtures/{id}/state carries `reported_span` for a match whose score came from a player's report: the first and the last seq of the reported events. It stays when the organiser corrects the match; `stands` is false once every scoring event of the report was taken back.",
      "Changed: `reply_due_at` of a ladder challenge is the last moment of the day the reply is due, in the club's time zone. It used to be that many times 24 hours after the challenge was sent.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-24",
    title: "Ice hockey: a goal ends a penalty only when the side scored against is short-handed",
    lines: [
      "Breaking for a client that sends engine_epoch: the minimum rises by one for ice hockey (4). A score write below it is 426 ENGINE_OUTDATED with { sport, required, got }, and nothing is written. The other sports are unchanged, field hockey (5) included, and so is a write that sends no engine_epoch.",
      "Changed: a timed icehockey.goal ends a minor or a bench minor only when the side that conceded has fewer skaters on the ice than the side that scored, and never when its kind is ps (a penalty shot). It used to end one at any strength. Equal penalties with the same game time (at), one on each side, are left out of that count and no goal ends them.",
      "Changed: a double minor is two minors in a row. A goal in the first ends that one and the second runs 2 minutes from the goal; a goal in the second ends the penalty. The player keeps all 4 penalty minutes. While the second minor a goal started is running, the penalty carries a new optional secondFrom: { period, elapsed } in summary.detail.suspensions of GET /fixtures/{id}/state, and its expiresAt has moved, there and in summary.detail.discipline[].expiresAt.",
      "Changed: icehockey.suspension.end for a double minor that a goal has ended, sent before its time was up, is 422 INVALID_EVENT, as it already was for a minor. A client on epoch 3 draws the old penalty box, so where a server has been set to admit it for a time, expect that refusal, a wrong box after a goal, and a match it can no longer open once a minor its own rule had already ended is released from the web app.",
      "Changed: icehockey.suspension.end for a minor that a goal no longer ends (a goal at even strength, for example) is accepted while the minor runs. It was 422 INVALID_EVENT.",
      "On a match scored before this change, the penalties in the box and the strength after a goal can read differently from the next event recorded on it. Results, tables, statistics and penalty minutes do not change.",
      "These land in v1 in place, with no new version. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-12-24",
    title: "A ladder's players: place, mark Away, cancel a challenge, leave and come back",
    lines: [
      "New: GET /stages/{id}/ladder is the ladder as its organiser works on it: the rungs, who each player may challenge and the code for those they may not, open challenges, who has left, and the settings in force.",
      "New: POST /stages/{id}/ladder/place `{ entrant_id, rung }` puts a player on a rung until they have a result there. POST /stages/{id}/ladder/away `{ entrant_id, away }` marks a player Away or back, and Away cancels their open challenges. POST /stages/{id}/ladder/challenges/{fixtureId}/cancel cancels a challenge with no result yet; its match becomes `cancelled`. An API key needs the manage scope for these three.",
      "Changed: a player who withdraws, is disqualified or is deleted leaves the ladder, before Start too. The players below move up, and their open challenges are cancelled with no result. They used to be walked over. The withdraw answer counts them in `challenges_cancelled`. A reinstated player joins on the bottom rung.",
      "Changed: GET /entrants/{id}/withdrawal-preview lists a ladder with `mode: challenges_cancelled` and `undo: bottom_rung`.",
      "Changed: POST /stages/{id}/challenges also refuses with LADDER_CHALLENGER_AWAY and LADDER_OPPONENT_AWAY, both 422.",
      "Refused: `ladder_away` in the config of a stage you create or replace is 400.",
      "Changed: PUT /divisions/{id}/stages keeps a ladder's order and its Away players when the slot stays a ladder.",
      "Changed: GET /public/orgs/{orgSlug}/competitions/{slug}/divisions/{divisionSlug}/schedule no longer lists a ladder's cancelled challenges.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-24",
    title: "A ladder limits its challenges, and says when a reply is due",
    lines: [
      "New: PATCH /stages/{id} on a ladder takes any of `challengeRange` (1 to 100, default 3), `maxOpenSent` and `maxOpenReceived` (1 to 10, default 1), `replyDays` (1 to 30, default 3), `playDays` (1 to 90, default 14) and `rematchCooldownDays` (0 to 90, default 7). The answer is `{ stage_id, settings }` with all six. The same keys go in the `config` of a ladder you create or replace, where `challengeRange` over 100 used to be accepted.",
      "New: once a ladder has its first challenge, a change of one of these is 409 LADDER_SETTINGS_LOCKED, on PATCH /stages/{id} and on PUT /divisions/{id}/stages. The same values again are accepted.",
      "Changed: POST /stages/{id}/challenges answers `reply_due_at` too, and refuses more, all 422: LADDER_CHALLENGE_ALREADY_OPEN (these two have one open), LADDER_CHALLENGE_SENT_LIMIT and LADDER_CHALLENGE_RECEIVED_LIMIT (`max`), LADDER_REMATCH_COOLDOWN (`until`, `days`), and LADDER_FINISHED on a ladder that is complete. By default a player has one open challenge sent and one received, and the same two wait 7 days after a result.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-24",
    title: "A ladder's order is the server's own",
    lines: [
      "Refused: `ladder_order` in the config of a stage you create or replace (POST and PUT /divisions/{id}/stages, and the `stages` of a new division) is 400. A ladder starts in the order of its seeds, and its results move it. You still read the order in the stage's config.",
      "Changed: GET /stages/{id}/standings of a ladder answers its rungs, top first, with every count and the points at 0. It used to rank the played matches by points and leave out whoever had not played.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-24",
    title: "A drawn online chess knockout game goes on to an extra game",
    lines: [
      "New: `config.extraGames` on a stage of an online chess division that needs a winner (`knockout`, `double_elim`, `page_playoff`, `stepladder`): `two` (a 5+3 game, then a 3+2 game if that is drawn too), `one` (a 3+2 game) or `none` (the organiser picks who wins). Such a stage created without it is now stored as `two`. On any other stage it is 400 RULE_NOT_SETTABLE. A stage stored before this has no value and plays no extra game.",
      "New: PUT /stages/{id}/rules takes `extraGames`, and its answer carries it (null on a stage without one). It locks with the stage's rules: online that is when a round of the stage is opened, before any result, and a later save is 409 STAGE_FORMAT_LOCKED.",
      "Changed: a new or changed `rules.tiebreakRungs` for a stage of an online division is 400 RULE_NOT_SETTABLE (`reason: online_division`), when the stage is created and on PUT /stages/{id}/rules. The stored list sent back unchanged is accepted. Over the board nothing changes.",
      "Changed: POST /fixtures/{id}/external-play/resolve can answer `status: next_game`. A `draw` on a knockout game that has an extra game to follow starts it, and `tiebreak_owed` is left for a match that waits for the organiser.",
      "New, for the match's two players and not for an API key: POST /fixtures/{id}/external-play/room/ready.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-23",
    title: "A player who signs themselves up, or joins a team, gives a date of birth",
    lines: [
      "Changed: POST /public/orgs/{orgSlug}/competitions/{slug}/register/join needs `player.dob` in every division, not only one with an age rule. A request without it is refused and joins nobody. A joiner under 18 needs `guardian_name` and `guardian_consent`, as before.",
      "Changed: POST /public/orgs/{orgSlug}/competitions/{slug}/register answers 422 for a `free_agent` entry that is the contact themselves and has no `dob`, on the player or on the contact. A free agent entered for somebody else, and a teammate a captain types in, still need one only where the division has an age rule.",
      "Changed: both answer 422 DOB_INVALID for a date of birth that gives an age under 4 or over 110, on any player of the request. A year typed as 15 (0015-06-01) used to pass for an adult's.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-23",
    title: "Hours and closures for a whole venue, and roles for many officials, in one request",
    lines: [
      "New: PUT /orgs/{id}/venues/{venueId}/hours gives several courts of a venue the same week: `{ court_ids, hours: [{ weekday, open_min, close_min }] }`. Up to 200 courts; minutes count from midnight, and weekday 0 is Sunday. It replaces those courts' weekly hours and leaves their dates alone. `hours` is required, and an empty list means open all day, every day.",
      "New: PUT /orgs/{id}/venues/{venueId}/dates closes those courts on every day from `from` to `to`, or opens them at other times: `{ court_ids, from, to, rule }`, where `rule` is `{ closed: true }` or `{ closed: false, open_min, close_min }`. Both days count, at most 366 of them. A court has one rule for a date, so a second write replaces the first. If it would change a special opening, it is 409 SPECIAL_OPENING_EXISTS { dates } and nothing is written; send `replace: true` to go ahead.",
      "New: DELETE on the same address, with `{ court_ids, from, to }`, takes the closures and special openings of those days away, so the weekly hours count again.",
      "All three answer `{ courts, strandedFixtureCount, newlyStrandedFixtureCount }`: the courts written, the unplayed matches on them outside the hours, and how many of those this request put there. No match is moved. If one of the courts is not an active court of the venue, it is 404 COURT_NOT_FOUND and no court is written. PUT /orgs/{id}/courts/{courtId}/calendar is unchanged.",
      "New: POST /orgs/{id}/officials/roles sets the roles of up to 100 officials: `{ official_ids, role_keys, mode }`. `add` keeps the roles they have and `replace` does not. The answer is `{ updated }`.",
      "An API key needs the manage scope for these four.",
      "New, for a signed-in user and not for an API key: GET /orgs/{id}/directory/summary (how many players, clubs, teams, officials and venues there are, and what waits for an editor), GET /orgs/{id}/persons/search (up to 20 people whose name or `external_ref` matches `q`), POST /orgs/{id}/officials/invites (up to 50 `official_ids`, answered with `sent`, `skipped` and `failed`), and POST and DELETE /orgs/{id}/persons/distinct-pairs (`person_a` and `person_b` are not the same person, or take that back). GET /persons/duplicates leaves such a pair out.",
      "Changed: POST /persons/merges/{id}/reverse works on a merge of any organisation you can edit, whichever one is open in your browser.",
      "Changed: PATCH /officials/{id} with a new `display_name` also changes the name on the matches they are already assigned to.",
      "Changed: PATCH /persons/{id} with a `consent` that names one of `public_name` and `public_photo` leaves the other as it is stored. It used to be cleared.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-22",
    title: "Online or over the board is fixed when a chess division is created",
    lines: [
      "Changed: PATCH /divisions/{id} answers 422 ONLINE_PLAY_LOCKED when `config.onlinePlay` names the other type, in both directions, and writes nothing. Sending the stored type again is accepted, so a whole `config` can still be sent back, and a `config` without `onlinePlay` keeps it. `null` and `off` both name over the board. To play the other way, create a new division.",
      "Removed: `online.refunded` from the response of PATCH /divisions/{id}. It said which credits a switch away from online play gave back, and that switch is gone. `online.capacityLoweredTo` stays.",
      "New, optional: `playMode` on a match in GET /public/orgs/{orgSlug}/competitions/{slug}/hub (`matches[]`): `online` or `over_the_board`. It is present on a chess division's matches only, and absent for every other sport (never null).",
      "New: `play_mode` on each entry of `divisions[]` in GET /public/orgs/{orgSlug}/competitions/{slug}/registration: `online` or `over_the_board` for chess, null for every other sport.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-21",
    title: "A competition hub's tables show shared places and late players",
    lines: [
      "Changed: GET /public/orgs/{orgSlug}/competitions/{slug}/hub: a row of `tables[].rows` still tied after every tie-break, in a stage still being played, carries `tied: true`, and its `rank` is the place the tied rows share. A Swiss table also lists a late entrant no round has paired yet (`rank` null, a `markers` entry of kind `joins`) and puts entrants who have left below the others.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-18",
    title: "An Auto-schedule run says which locked match is in the way",
    lines: [
      "New: a conflict in the response of POST /stages/{id}/schedule/auto can carry `blocked_by_lock`: `{ fixture_id, scheduled_at }`, the locked later-round match in the way of a left-out match (the one that starts first, where there are several), and the time it is locked at. A league plays its rounds in order, so no earlier-round match may start after it. It is set only on a match the run lists no row for, beside a round-order `details.kind` (`no_slot_round_barrier`, `round_order_day`, `round_order_same_day` or `round_order_end`) whose `details.other_fixture_id` is a locked later-round match.",
      "Changed: `metrics.placed` in the same response now counts a locked match that stays where it is but has no row in `assignments`, so `total - placed` is the number of matches the run could not place. A match the run reports in `solver.contradictory_pins` is not counted.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-18",
    title: "A stage can have its own match length",
    lines: [
      "New: `config.stageMatchMinutes` in PUT and GET /divisions/{id}/schedule-settings: a match length in minutes by stage id, from 1 to 1440. A stage with no entry plays at `config.matchMinutes`. An id that is not a stage of the division is dropped on save.",
      "A PUT replaces the whole config, so a PUT that omits `stageMatchMinutes` clears every stage's length. Read the settings and send them back with your change.",
      "Changed: a division that has never saved schedule settings now reads its sport's usual match length in `config.matchMinutes` (a 5-a-side football match is 40 minutes), not 30.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-16",
    title: "A division has no time zone of its own: the organisation's is the only one",
    lines: [
      "Changed: PUT /divisions/{id}/schedule-settings still accepts `tz`, and ignores it. It is no longer stored. A division's times are read in the organisation's time zone, else UTC. Set the organisation's with PATCH /orgs/{id} and `timezone`.",
      "Changed: `tz` in the response of GET and PUT /divisions/{id}/schedule-settings is the organisation's time zone, else UTC, whatever an older division had saved.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-15",
    title: "A database blip answers 503 TEMPORARILY_UNAVAILABLE, with a Retry-After",
    lines: [
      "Changed: a request that fails on a database error that clears by itself (a connection that dropped, timed out or was reset, a database restarting, too many connections, a transaction the database aborted for a retry) now answers 503 TEMPORARILY_UNAVAILABLE with a Retry-After header (seconds), where it answered 500 INTERNAL. Any other failure is still 500.",
      "A write that carries an idempotency_key (POST /fixtures/{id}/events) may be sent again unchanged after that many seconds: a write that did land is answered from the ledger, not applied twice. Do not resend a write that has no key.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-14",
    title: "Four templates move to version 2; a Swiss can size its rounds and pair round 1 in one call",
    lines: [
      "Changed: the competition templates super-groups, t20-super8, wc32 and swiss11 are now version 2. POST /competitions/from-template with template_version 1 for one of them answers 409 TEMPLATE_VERSION_RETIRED { live_version }. Send 2, or leave template_version out.",
      "Changed: super-groups and t20-super8 now draw the two qualifiers of one first group into different super groups. wc32 now seeds its knockout from the top 2 of each group, in the World Cup's round-of-16 order. swiss11's round count now follows the number of players, in place of 11 fixed rounds.",
      "New: a Swiss stage takes config.roundsAuto. While it has no matches, rounds is a placeholder, and the first draw stores the default for the field. Naming a count with PATCH /stages/{id} stores false.",
      "New: POST /stages/{id}/generate takes an optional pairRoundOne. On a Swiss stage with no matches, true creates its matches and pairs round 1 in the same call. Any other stage is generated as before.",
      "Changed, once, for stored stages: a knockout, stepladder, double elimination or page playoff with progression.timing \"on_complete\", not yet seeded and with no matches, whose one source is \"previous\" and whose previous stage is an unfinished group, league or Swiss, is now \"setup\". That stage's completion drafts a seed proposal to confirm instead of drawing. A division with auto_progress on is left as it was.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-14",
    title: "A competition date is at most five years ahead",
    lines: [
      "Changed: POST /competitions, PATCH /competitions/{id} and POST /competitions/from-template answer 422 DATE_TOO_FAR { field, max } for a `starts_on` or `ends_on` later than five years from today (UTC). `max` is the last day accepted.",
      "PATCH judges only a date it changes: a competition already dated further ahead can still be edited.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-14",
    title: "Create a division and its format in one request",
    lines: [
      "New: POST /competitions/{id}/divisions takes an optional `stages`, 1 to 20 stages in the shape of POST /divisions/{id}/stages. The division and its stages are written together, with the same checks and plan gates: a refusal writes neither.",
      "New: a plan gate or format rule the server raises on the format carries `part: \"format\"`. A schema refusal of `stages` names it in `issues[].path` instead, and an engine refusal carries neither.",
      "Changed: POST /competitions/{id}/divisions and PATCH /divisions/{id} answer 409 DIVISION_NAME_TAKEN { divisionId, slug, name } for a name a live division of the competition already has, ignoring case and surrounding spaces. Recasing a division's own name is allowed, and divisions that already share a name keep it.",
      "Changed: DELETE /divisions/{id}/archive restores a division whose name has since been taken as \"name (2)\".",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-14",
    title: "Working out a stage's draw writes its waiting matches",
    lines: [
      "Changed: POST /stages/{id}/seed-proposal, and the completion that drafts a proposal, now also write the stage's waiting matches (both seats TBD) when it has none. Calling POST /stages/{id}/generate first is no longer needed.",
      "New: on a frozen timetable that call answers 422 SCHEDULE_LOCKED, and nothing is written.",
      "Changed: matches that were drawn for different seeding rules answer 422 SEEDING_SLOTS_MISMATCH (it was 422 SEEDING_RULES_MISSING), on seed-proposal and on its confirm. Rebuild is refused on a stage with seeding rules. The error carries `restorable`: true means delete that stage (and any stage after it) and add it again; false means one of those stages is a kind Add stage does not offer, so undo the step that drew the matches instead.",
      "New: POST /stages/{id}/seed-proposal takes an optional `keep_same_slate`. True keeps a live draft that offers the same slate instead of replacing it.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-12",
    title: "A side with no saved lineup can save one after the match starts",
    lines: [
      "Changed: PUT /fixtures/{id}/lineups/{entrantId} is now accepted on a fixture in play, once for each side that has no saved lineup, while nothing but the start and a toss is on the fixture's events.",
      "Changed: the refusal is now 422 LINEUP_LOCKED (it was 422 ERROR) with a reason: status (the fixture is neither scheduled nor in play), has_saved_rows (this side already has a lineup) or play_recorded (something else is on the events).",
      "Sending a side's saved lineup again in play, the same rows, is answered as a success with what is stored, and nothing is written. Use it when the first answer was lost. Any difference is 422 LINEUP_LOCKED.",
      "A save on a fixture in play now sends the fixture's live update (state_changed, reason lineup). It writes no event, so read the lineups again.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-07",
    title: "Americano and mexicano: timed rounds, late arrivals and leavers, and named setup limits",
    lines: [
      "New: timed rounds. PATCH /stages/{id} with { matchLength: \"timed\", roundMinutes } on an americano or mexicano lets a scorer end a match in play with the event core.time_called on POST /fixtures/{id}/events. The score as recorded stands: the side ahead wins and a level score is a draw. Anywhere else it is 422 TIME_CALLED_NOT_OFFERED with a reason (not_americano, game_out, not_in_play, already_decided, not_timed). After a Time only a core.note, the core.finalize or a core.void of that Time is written; anything else is the same code with reason time_called. AMERICANO_TIMED_NOT_YET is gone.",
      "Breaking for a client that sends engine_epoch: the minimum rises by one for badminton (3), carrom (5), generic (5), table tennis (3) and tennis (5). A score write below it is 426 ENGINE_OUTDATED with { sport, required, got }, and nothing is written. The other sports are unchanged, and so is a write that sends no engine_epoch.",
      "Changed: once a mexicano's next round is drawn from a result, a device link's void of that result is 403 RESULT_CARRIED_FORWARD, as it already was for a Swiss. The organiser can still void it.",
      "Named setup limits at POST and PUT /divisions/{id}/stages, PATCH /stages/{id} and POST /competitions/from-template, nothing written: roundMinutes missing on a timed stage or out of 5-120 is 422 AMERICANO_ROUND_MINUTES_REQUIRED { min, max } (out of range was a 400); an americano's rounds out of 1-60 is 422 AMERICANO_ROUNDS_INVALID { min, max } (PUT takes back a stage already stored past 60 with its rounds unchanged); courtCount under 1 is 422 AMERICANO_NEEDS_COURT and above 8 is 422 AMERICANO_COURTS_INVALID; a sport with no points unit is 422 PAIR_FORMAT_NO_POINTS_UNIT (no sport offered today). More than 32 players before Start is 422 FORMAT_TOO_MANY_ENTRANTS { max, entrants }, counted in persons.",
      "New on PATCH /stages/{id} for these stages: rounds (beside another session key; an americano only, 422 MEXICANO_NO_ROUND_COUNT otherwise) and courtCount. Both move only until the rounds are drawn: 409 AMERICANO_ROUNDS_DRAWN and 409 AMERICANO_COURTS_DRAWN.",
      "Late arrivals: POST /divisions/{id}/entrants into a drawn session answers late_entry.format \"americano\" with mode, joined_before_round, sit_out_baseline and redrawn. A 33rd player is 422 AMERICANO_FIELD_CAP; after Start, an entrant that is not exactly one person is 422 AMERICANO_LATE_ENTRY_NEEDS_PERSON. An import's preview lists such file rows as error issues and its commit is refused with the same codes and rows. Approving, confirming, marking paid, waiving or promoting a registration is refused with the same two codes, with nothing confirmed; a promotion a withdrawal causes is never refused. While more than 32 are active, POST /stages/{id}/next-round is 422 AMERICANO_FIELD_CAP { players, max, round }: withdraw players until 32 are left, then draw the next round, which takes everyone active.",
      "Leavers: POST /entrants/{id}/withdraw on an americano or mexicano, and PATCH /entrants/{id} to withdrawn, now record the leave by round and draw the unplayed rounds again without the player. The withdraw cascade no longer voids all of their open matches: a court not yet started in a round they stayed for is a no-show, and a court in play is abandoned. PATCH back to registered or confirmed returns them from the next round that can still be drawn; for an entry the session cannot seat the reply carries americano_unseated: \"AMERICANO_LATE_ENTRY_NEEDS_PERSON\". Undo past such a redraw is 409 AMERICANO_REDRAW_NOT_UNDOABLE.",
      "Who an entry is: PATCH /entrants/{id} members, POST /entrants/{id}/roster/sync, an import row, POST /registrations/{id}/assign and a join link that would make a one-person entry of a drawn americano or mexicano another player, or two people, now draw the unplayed rounds again before Start; after Start they are 422 AMERICANO_ROSTER_LOCKED with nothing written. A claimed roster slot that matches an existing person keeps their seats and points, at any time.",
      "The pairs a draw makes: an americano or mexicano seats its players in kind \"pair\" entrants of its own, still listed by GET /divisions/{id}/entrants. While a court seats one, PATCH /entrants/{id} with members or status, DELETE /entrants/{id} and POST /entrants/{id}/withdraw on it are 422 AMERICANO_SESSION_PAIR { entrant_id }; change or withdraw the player's own entrant. A pair you entered is never refused, and a draw no longer takes it as a court's side.",
      "GET /stages/{id}/americano now has a typed response. New on it: settings_locked, planned_rounds, court_count, field_size, late_join_round and field_changes; on each court fixture_no, href, expunged, unreadable and walkover; on each table row pointsTenths, creditTenths and split. team1.score and team2.score are in the sport's own unit, and on a court in play they are the points so far.",
      "A court whose result cannot be read is named instead of being left out: POST /stages/{id}/complete and a mexicano's next draw are 422 STAGE_NOT_READY with reason americano_court_unreadable, fixture_id and round.",
      "POST /competitions/from-template now writes a template's slot length (matchMinutes and gapMinutes) to each new division's schedule_settings. It was declared and never applied.",
      "New, for every sport and format: POST /fixtures/{id}/events takes sides: { home, away }, the two entrants your screen shows. If the match has other entrants by then, or the same two the other way round, it is 409 FIXTURE_PLAYERS_CHANGED and nothing is written. A request without sides is never checked. GET /fixtures/{id}/state now carries home_entrant_id and away_entrant_id. A device link still open on the match a redraw moved it off gets the same 409 (it was 403); any other match stays 403.",
      "New, for every format: each match in GET /competitions/{id}/match-day has stage_kind, the kind of its stage.",
      "These land in v1 in place, with no new version.",
    ],
  },
  {
    date: "2026-12-03",
    title: "The public hub names each division's champion",
    lines: [
      "New, optional: title on each entry of data.divisions[] in GET /public/orgs/{orgSlug}/competitions/{slug}/hub. It is present only once the division's deciding stage has crowned its title, and absent before (never null): { kind: \"champion\", name, beat? } where beat is { name, round, walkover } for a knockout final (the beaten finalist, the final's round name, and whether the final was won by a walkover) and absent for a table champion; { kind: \"joint\", names: [first, second] } for joint winners; { kind: \"vacant\" } when both finalists withdrew. Names are the entrants' public display names, never ids.",
      "It is the division's title, not a bracket's: a Cup and Plate division carries the Cup's champion. A double elimination whose grand-final reset is still owed carries none. data.knockouts[].title is unchanged.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-02",
    title: "A double elimination refuses thirdPlace",
    lines: [
      "Refused: a double_elim stage written with a thirdPlace key in its config, true or false (POST /divisions/{id}/stages, PUT /divisions/{id}/stages, or its dry run with dry_run=1; the funnel's stage create asks the same gate), is now 422 DE_THIRD_PLACE_NOT_OFFERED, and nothing in the batch is written. thirdPlace is a knockout's setting: a double elimination plays no third-place match, because its bracket decides 3rd place, and the key was stored and read nowhere. A knockout keeps it. A stage that carries a byes or slotOrder key as well is refused DE_DRAW_OVERRIDE_NOT_OFFERED first.",
      "Unchanged: PATCH /stages/{id} with { thirdPlace } on a double elimination was already 422 STAGE_NOT_KNOCKOUT. The web app never sends thirdPlace on a double elimination.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-02",
    title: "A double elimination refuses byes and slotOrder; the public hub and match headers mark an \"if needed\" grand-final reset",
    lines: [
      "Refused: a double_elim stage written with a byes or slotOrder key in its config (POST /divisions/{id}/stages or PUT /divisions/{id}/stages) is now 422 DE_DRAW_OVERRIDE_NOT_OFFERED, and nothing in the batch is written. The two keys are a knockout's draw override: a double elimination draws from its seeds and reads neither, yet a slotOrder set on it, an empty list included, switched that draw off and laid the field out in sign-up order. A knockout keeps both keys.",
      "New, optional: ifNeeded: true on a match header in GET /public/orgs/{orgSlug}/competitions/{slug}/hub (data.matches[].header) and in GET /public/fixtures/{id} (data.match_centre.header). It is present only when true (never false) and only beside the status \"scheduled\", which it does not change. It marks a double elimination's grand-final reset that may never be played: the first grand final is unsettled, so nobody is seated. A client that does not read the field sees an ordinary scheduled match, as before.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-12-01",
    title: "A new double elimination is created with its grand-final reset on; PATCH /stages/{id} changes it until the first grand final has a result",
    lines: [
      "Changed: a double_elim stage created with no bracketReset (POST /divisions/{id}/stages, PUT /divisions/{id}/stages, or a template applied) is now stored with bracketReset: true, \"Reset if needed\": a second grand final is drawn, and is played when the losers' bracket champion wins the first. Send bracketReset: false for \"Single match\" (whoever wins the grand final is champion). Stages created before this have no value and stay a single match: the default is written when a stage is created, never applied when it is read. No other kind of stage gains the key.",
      "New: PATCH /stages/{id} with { bracketReset: boolean } changes it on a double elimination. Before Generate only the config changes. After it, turning the reset OFF removes the unplayed reset line, clears the grand final's two feeds into it and releases the time or court it held (answered once, in released_slot: { fixture_id }); turning it ON adds the line back, unscheduled and with nobody seated, wired to the grand final as Generate wires it (reset_fixture_id). The answer is { stage, changed, reset_fixture_id, released_slot }; the same value again writes nothing (changed: false).",
      "Refused, nothing written: 422 RESET_SETTING_LOCKED once the first grand final has a result, whatever value is sent (played, a walkover, joint winners, a vacant title, or the stage complete); 422 STAGE_NOT_DOUBLE_ELIM for any other kind of stage; 422 SCHEDULE_LOCKED when the division's timetable is frozen and the change would add or remove a line. A body with a second key, an unknown key or a non-boolean is 400.",
      "The change writes no history row and is not an Undo step: changing it back is the undo. Undo, Redo and restoring a save point keep a double elimination's lines in line with its setting afterwards.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-11-21",
    title: "Points adjustments on league, group and Swiss tables; a finished table keeps its qualification markers",
    lines: [
      "New: POST /stages/{id}/adjustments moves an entrant's table points by delta (a whole number, at most 999 either way, in the table's ranking unit: points, or matches won where the table ranks wins first; a half-point rule counts half-points) with a required reason. GET /stages/{id}/adjustments lists the stage's active adjustments, its unit and the entrants an adjustment can be made for. DELETE /stages/{id}/adjustments/{seq} undoes one. Only a started, not-finished league, group or Swiss stage takes one; every refusal is named (RR_ADJUST_*, 422, or 409 RR_ADJUST_ALREADY_UNDONE).",
      "Each active adjustment is printed under its table on every surface, and under the next stage's table when that stage carries the points over (\"carried from\" the stage it was made in). The hub's table carries them as adjustmentNotes (lead and body, in the organisation's language).",
      "The hub's qualification legend: legend.open is now nullable. A finished table shows no still-open status, so open is null there; a live table still has its text.",
      "POST /stages/{id}/seed-proposal/confirm: when a tie pick re-draws the first round and the request also edits a slot outside the tie, nothing is seated; the reply is 409 SEEDING_PROPOSAL_STALE with details { reason: \"redrawn\", reproposed: <the new draft's id> }. Review that draft and send the edits again.",
      "These land in v1 in place: no client outside the web app uses the API yet.",
    ],
  },
  {
    date: "2026-11-17",
    title: "Breaking: a league or group withdrawal under half played removes signed-off results too",
    lines: [
      "POST /entrants/{id}/withdraw (and PATCH /entrants/{id} to disqualified) on an entrant who has played under half of their league or group matches now removes every result they played, finalized ones included, and voids the rest. A finalized match used to be skipped and stay counted.",
      "The cascade report's skipped_finalized is renamed skipped_cancelled: it counts the entrant's cancelled matches, which are still left as they are.",
      "PATCH /entrants/{id} back to registered or confirmed (Reinstate) now reverses that league or group withdrawal: matches it voided and walkovers never played return to scheduled, and a result it removed is recorded again (signed off again if it was), so each match reads as it did before the withdrawal. A table already finished is not reopened.",
      "A departed entrant's row in a league or group table she left while it was running now ranks last; a table that had finished before she left keeps her where she finished.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-11-12",
    title: "Breaking: the public registration writes take a bot-check token in the cf-turnstile-response header",
    lines: [
      "POST /public/orgs/{orgSlug}/competitions/{slug}/register, POST .../register/join, POST /public/registrations/{id}/withdraw, POST /public/registrations/by-ref/{ref}/withdraw and POST /public/registrations/groups/{id}/resend are now checked by Cloudflare Turnstile on the hosted service. Send the page widget's token in the cf-turnstile-response request header (a header, not a body field: the bodies are strict). A token is single use and is minted for one action (register, join, resend or withdraw; both withdraw routes share withdraw).",
      "A missing, spent, expired, wrong-action or wrong-host token is refused 403 TURNSTILE_FAILED before the body is read. The check runs straight after the route's first per-IP rate limit, so a refused request still counts against that limit, and once the limit is spent the answer is 429 first. The 403 is new on these five routes and is documented on them in the OpenAPI spec.",
      "Reads (GET) are not checked, including the join preview. A server that does not run the check (local development, a test harness) accepts requests without the header.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-11-11",
    title: "Breaking: a sponsor deal's create and send-invoice answer invoice_url, not checkout_url; 50 invoice emails a day",
    lines: [
      "POST /orgs/{id}/sponsors/{sponsorId}/deals and POST /orgs/{id}/sponsor-deals/{dealId}/send-invoice answered { deal, checkout_url }, the deal's raw Stripe Checkout url. They now answer { deal, invoice_url }: the link to the deal's numbered invoice page, the exact link the invoice email carries. A sponsor is never sent a raw Checkout link; the invoice page's Pay by card is the only way to a Checkout session. A reader of checkout_url finds the field absent.",
      "invoice_url is a link for an online create (201) and for either send (200), an offline deal's included; it is null for an offline or complimentary create, because nothing is emailed. Every send mints a new token, so each answer's link differs from the last and an earlier one opens nothing.",
      "New: an offline deal's invoice can be sent. Send invoice on an offline deal answered 409 deal_not_invoiceable before; it now emails the invoice to the deal's billing email (422 no_billing_email when it has none). The 2026-11-10 entry below describes the API as it answered that day.",
      "New: an organisation can send at most 50 invoice emails in any 24 hours (an online create and both sends count). The 51st answers 429 invoice_send_limit, with nothing written or sent.",
      "Both paths are console-only (an API key gets 403), and this lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-11-10",
    title: "Breaking: sponsor orders become sponsor deals; /sponsor-orders is removed",
    lines: [
      "Removed: GET and POST /orgs/{id}/sponsor-orders, POST /orgs/{id}/sponsor-orders/{orderId}/refund and GET /orgs/{id}/sponsor-orders/{orderId}/evidence. Each now answers 404.",
      "A sponsorship is a deal on a sponsor: POST /orgs/{id}/sponsors/{sponsorId}/deals creates one (a package, a scope, payment online, offline or complimentary, and when it goes live), and answers { deal, checkout_url }. An online deal sends its invoice at once; the url is null for an offline or complimentary deal.",
      "The rest of the surface: GET /orgs/{id}/sponsor-deals (?sponsor_id= for one sponsor), GET /orgs/{id}/sponsor-deals/{dealId}, and POST /orgs/{id}/sponsor-deals/{dealId}/send-invoice, /mark-paid, /approve, /end and /refund, plus GET /orgs/{id}/sponsor-deals/{dealId}/evidence for the dispute evidence pack.",
      "sponsor_email is now the deal's billing email, where the invoice goes; a deal reports its money as payment_status (none, pending, paid, failed, refunded) and its life as deal_status, where an order had one status.",
      "Every sponsor-deals path, like the sponsor-orders paths before it, is console-only: an API key gets 403. This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-11-10",
    title: "Breaking: a cricket wicket can be voided only while it is the latest ball",
    lines: [
      "POST /fixtures/{id}/events with type core.void, naming a cricket.ball or cricket.superover.ball that carries a wicket while a later ball is still active, now answers 409 UNDO_WICKET_NOT_LATEST and writes nothing. Voiding an older wicket used to be accepted, and the fold then replayed the ledger without it: the over boundaries moved, the bowler rules were not re-checked, and the incoming batter kept batting because later balls name him.",
      "To go back past a wicket, void the entries after it first, newest first, then the wicket. A later ball that is itself voided does not count, and neither does a non-ball entry (a bowler change, a powerplay). Every other entry, and every other sport, keeps today's rule.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-11-09",
    title: "A page playoff the field cannot fill is refused up front; a frozen late entry says why it waits",
    lines: [
      "A league or Swiss that feeds a page playoff needs at least 4 active entrants, the page playoff's four seats. Below that, POST /divisions/{id}/start, POST /stages/{id}/rebuild and, before start, POST /stages/{id}/generate on the league or Swiss answer 422 PAGE_PLAYOFF_TOO_FEW with the bound in `min`.",
      "A knockout late entry placed while the division's schedule is frozen is left without a time and court, as before, and its answer now also carries `schedule_frozen: true` beside `scheduled: false`.",
    ],
  },
  {
    date: "2026-11-09",
    title: "A knockout format the field cannot play is refused up front",
    lines: [
      "A root knockout that feeds a plate needs at least 4 active entrants, and one that feeds a main draw needs enough to fill the cut. Below that, POST /divisions/{id}/start, POST /stages/{id}/generate and POST /stages/{id}/rebuild answer 422 KO_PLATE_TOO_FEW or QUALIFYING_MAIN_TOO_FEW with the bound in `min`. A bracket already drawn and started is left alone by start and generate; rebuild below the minimum is still refused after start.",
      "A rank cut from a knockout must cover whole finishing bands: each rank rule starts on 1st, 2nd, 3rd, 5th, 9th ... and ends on 1st, 2nd, 4th, 8th, 16th ... (1-2, 1-4, 3-8 and 5-8 are whole; 2-3, 4-5 and 1-3 are not). Where the source plays a third-place match (`thirdPlace: true`) 3rd and 4th are places of their own, so 1-3, 3-3 and 4-4 are whole there. Writing stages with any other rule answers 422 KO_CUT_NOT_WHOLE_ROUND with that rule in `from`, `to` and `width`; each rank rule is judged alone. Stages stored before this rule keep running.",
    ],
  },
  {
    date: "2026-11-08",
    title: "A correction inside a completed knockout reaches the stage it feeds",
    lines: [
      "When a voided or re-recorded result moves the qualifiers of a completed knockout, or their seed order, the next stage's seed proposal goes stale, a confirmed one included, and the knockout's placement is recomputed. If the next stage has not started (a result, live play or a Match Day call), its seats go back to TBD and its schedule stays, and a fresh draft is proposed once the source is decided again. If it has started, the bracket stands.",
      "POST /stages/{id}/seed-proposal and its confirm now answer 409 SEEDING_SOURCE_INCOMPLETE while a knockout source has an undecided match, even if that stage reads complete.",
    ],
  },
  {
    date: "2026-11-08",
    title: "A departed qualifier's knockout seat takes a lucky loser; table cuts close up",
    lines: [
      "POST /entrants/{id}/withdraw on a qualifier who holds a round-1 seat of a knockout fed by a knockout's rank cut, before that match has started (a score, live play, a result or a Match Day call), now seats a lucky loser in her place instead of walking the opponent over: the source's best loser below the cut — the latest knock-out round first, then seed, then a lot drawn with the destination stage's own seed. A loser by walkover, withdrawal or disqualification is never eligible. The report gains lucky_loser ({entrant_id, fixture_id}, or null when nobody was seated: no such seat, the match had started, or nobody was eligible — then the opponent walks over as before).",
      "Before the draw is confirmed, the seed proposal (POST /stages/{id}/seed-proposal) offers that lucky loser in the departed qualifier's rank; from a league or group source the next-ranked entrant now takes it, as a Swiss source already did. Only when nobody is left below the cut is her seat left empty.",
    ],
  },
  {
    date: "2026-11-02",
    title: "Breaking: PATCH /entrants/{id} to disqualified walks the entrant's open matches over",
    lines: [
      "PATCH /entrants/{id} with status disqualified, on an entrant still in the field, now runs the same fixture surgery as POST /entrants/{id}/withdraw: her played results stand, and her open matches are walked over to the opponent (or expunged from a table under 50% played). It used to be a plain status write that left them seated.",
      "The reply carries the surgery's report as cascade (policy, walkovers, voided, skipped_finalized, walked_over_held, left_to_organiser); left_to_organiser lists the matches still owed a settle or a void, such as an abandoned board.",
      "The rest of the same patch is written first: if it is refused (422), nothing else happens. A status change between withdrawn and disqualified, and status withdrawn itself, stay plain writes.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-29",
    title: "Breaking: the standings export prints what the public standings table prints",
    lines: [
      "GET /divisions/{id}/exports/standings (PDF and XLSX) now builds its columns and cells from the same selection as the public table. After Pts it prints the sport's derived columns the stage's tie-break order uses (cricket NRR, set-sport ratios and differences, carrom ratios, chess Buchholz Cut-1, Buchholz and Sonneborn-Berger, hockey field goals, tennis game ratio), in the public order, with the public header and text. Every derived value is a text cell.",
      "A metric nobody recorded for an entrant is now the text \u2014 where it was the number 0: a team that has not played shows \u2014 for goals for, goals against and goal difference, as the public table does. A recorded 0 and the counts (played, won, drawn, lost, points) stay numbers; a half-point (chess) table's Pts is text (1\u00bd), as it has been since 2026-10-28. A metric the sport declares with decimals prints as the public table does and is a text cell only where that text is not the plain number (3 under one decimal is 3.0, text; 12.5 stays numeric); no built-in sport declares one today.",
      "# now prints the row's stored place, as the public table does, where it used to print the row's position in the document. The engine's places run 1 to n and are distinct, so a table the engine ranked prints the same numbers; a stored table whose places are not 1 to n prints them as stored. Positions up to and including Pts do not move.",
      "Read the sheet by header text, treat \u2014 as no value, and do not assume Pts is the last column. The PDF's standings columns are also sized from their own content now.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-29",
    title: "Breaking: a cricket Test match's stage refuses minOversForResult",
    lines: [
      "minOversForResult (the fewest overs the chasing side must have faced before a DLS par may decide an abandoned match) is read only by a DLS par, and a Test match has no DLS. It is now settable only on the variants that can play DLS: t20, odi and hundred.",
      "PUT /stages/{id}/rules, and the rules of a stage written with POST or PUT /divisions/{id}/stages, on a cricket division whose variant is test refuse a body naming minOversForResult with 400 RULE_NOT_SETTABLE (error.field minOversForResult), and nothing is written. It was accepted (200) and never read, in the last release, v1.0.7-beta, too.",
      "The same body on a t20, odi or hundred division is unchanged, and a value already stored on a Test stage is left alone. No fold changed. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-29",
    title: "Breaking: a football lineup change is judged against who is on the pitch after football.sub",
    lines: [
      "POST /fixtures/{id}/events judges a football core.lineup.* event against football's own pitch, the one the scoring pad shows: a football.sub, a sending-off and a sin bin now count.",
      "A core.lineup.retirement naming the substitute a football.sub brought on is accepted (201, was 422 LINEUP_INVALID) and takes him off the pitch.",
      "One naming the player a football.sub took off, or a player sent off or serving a sin bin, is refused 422 LINEUP_INVALID (was 201, with no effect on the pitch), and nothing is written. POST /divisions/{id}/events/import judges each stream the same way (error.engineCode LINEUP_INVALID).",
      "Only a new write is judged this way. A replay of a ledger recorded before the change is not held to the new rule: a stored core.lineup.* event the new rule would refuse is judged on the squads the kernel had at write time (the team sheet plus earlier core.lineup.* events), which is how it was accepted. That keeps the usual case readable, but it does not make every mixed ledger replay as recorded: one API-only order (a football.sub, an accepted core.lineup.* event, a core.lineup.substitution naming the player the football.sub took off, then a goal by the incoming player) is refused on replay. Every other sport is unchanged. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-29",
    title: "Breaking: a cricket test-variant stage no longer accepts superOverStillTied",
    lines: [
      "superOverStillTied is what a tied super over does (another super over, or a tied match). A cricket test match is two innings a side and has no super over, so the key is now offered only on the t20, odi and hundred variants.",
      "PUT /stages/{id}/rules on a cricket test-variant stage whose rules carry superOverStillTied answers 400 RULE_NOT_SETTABLE with error.field superOverStillTied, and nothing is written. The same key on a t20, odi or hundred stage is unchanged.",
      "Leave the key out of a test stage's rules. The last release, v1.0.7-beta, accepted it there; a stored superOverStillTied on a test stage was never read and is left as it is.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-29",
    title: "Breaking: expected_seq above 2147483647 is a 400",
    lines: [
      "POST /fixtures/{id}/events compares expected_seq with the ledger's seq, a 32-bit integer in the database. A larger value used to reach that comparison and answer 500; it is now refused at the door.",
      "The answer is 400 VALIDATION with error.issues naming expected_seq, before any authorisation or database work. Send the seq of the last event you read.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a hockey or ice hockey shoot-out config no longer carries suddenDeath",
    lines: [
      "config.shootout.suddenDeath (a boolean, true in both presets) had no effect on any kick or result and is removed: GET /divisions/{id} stops returning it once the stored copies are migrated.",
      "POST /competitions/{id}/divisions, PATCH /divisions/{id}, POST and PUT /divisions/{id}/stages, PUT /stages/{id}/rules and PUT /fixtures/{id}/rules do not refuse a hockey or ice hockey config that still sends it: the key is dropped and the rest of the shoot-out is read as before.",
      "Stored copies are removed by the release's migration, which runs before the deploy. Until the new server is up, PATCH /divisions/{id} on a hockey or ice hockey division with a shoot-out answers 422 CONFIG_INVALID (issue path shootout); a retry succeeds after the deploy, and scoring is not affected. The fold epochs are now 5 (hockey) and 3 (ice hockey): a native scoring client still on the old epoch must update.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a hockey or ice hockey shoot-out attempt out of the federation's order is refused",
    lines: [
      "A shoot-out pair used to be opened by the side that took the first attempt, every time. Now hockey follows FIH Appendix 12 (§20c, §21b): series of five, and the side that opened a series defends the first attempt of the next. Ice hockey follows IIHF Rule 84.4 IX: the team that shot second in the first five opens the tie-break shots and every pair after them. The first series and the second attempt of each pair are unchanged; football is unchanged.",
      "POST /fixtures/{id}/events answers 422 INVALID_EVENT (message: attempts must alternate: expected \"<entrant id>\") for a hockey.shootout.attempt or icehockey.shootout.attempt out of that order, and nothing is written. POST /divisions/{id}/events/import still returns 200; that stream is rejected with error.code import.fold_rejected and error.engineCode INVALID_EVENT.",
      "Record the attempts in the order they were taken. A shoot-out already recorded in the old order still replays to its result.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: The Hundred's net run rate is printed per five-ball over",
    lines: [
      "A cricket table's net run rate is runs per over (ECB The Hundred Playing Conditions 2026, 16.9.4(a)), and an over on The Hundred is five balls (17.1). The division table, the hub table and the qualification what-if now print NRR per over of the division's own length: five balls on The Hundred (config.ballsPerOver 5), six anywhere else.",
      "A side that scored 120 off 100 balls and conceded 100 off 100 balls printed +1.200 and now prints +1.000. thehundred.com's explainer divides by balls faced (+0.200 here), so the printed figure reads five times it.",
      "Nothing on the wire changes: GET /stages/{id}/standings carries the ledger in balls (runs_for, balls_faced_eff, runs_against, balls_bowled_eff), and the order of a table does not move. A client that works NRR out itself divides by config.ballsPerOver, not by six.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a dismissal a no ball or a wide does not admit is refused",
    lines: [
      "A cricket.ball or cricket.superover.ball whose runs.extras.kind is noball or wide is now refused when its wicket.kind is not one the delivery admits: off a no ball only hitballtwice, obstructed and runout stand (ICC Playing Conditions 21.18); off a wide only hitwicket, obstructed, runout and stumped (22.9). Retired and timedout are refused on both. A wicket on a legal delivery is unchanged.",
      "POST /fixtures/{id}/events answers 422 INVALID_EVENT (message: \"bowled\" cannot dismiss on a no ball) and nothing is written. POST /divisions/{id}/events/import still returns 200; that stream is rejected with error.code import.fold_rejected and error.engineCode INVALID_EVENT.",
      "Send the delivery without a wicket when the batter was not out. A delivery already recorded with such a dismissal still replays and can be voided.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a cricket match decided by DLS or with revised overs credits the first side as the ICC does",
    lines: [
      "For a one-innings cricket match that Duckworth-Lewis-Stern decided, or that was played with revised overs, the first side's net run rate ledger is no longer its own innings (ICC Playing Conditions 16.10.7). Abandoned with a DLS result, it is credited Team 2's par score off the balls Team 2 faced; with DLS applied earlier, or revised overs, it is credited one run less than Team 2's final target off the overs allocated to Team 2. Team 2 is credited as played, an all-out innings at its full allocated overs.",
      "GET /stages/{id}/standings moves runs_for, balls_faced_eff and run_diff for such a match: 200 off 20 overs, with a chase revised to 160 off 15 overs, now reads 159 off 90 balls (+1.267 for the match, was +0.667). A table whose order NRR decides can reorder. Every other match, a two-innings match and a forfeit are unchanged.",
      "A stored standings snapshot keeps its old figures until the stage's table is next recomputed. No recorded match changes its result.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a set target below 5, or a tennis best of 1 with a match tie-break, is refused when written",
    lines: [
      "POST /competitions/{id}/divisions, PATCH /divisions/{id}, POST and PUT /divisions/{id}/stages, PUT /stages/{id}/rules and PUT /fixtures/{id}/rules refuse a volleyball or table tennis config whose setTo or finalSetTo is below 5 with 422 CONFIG_INVALID, and nothing is written. error.issues carries the sentence: \"A set must be played to at least 5 points.\"",
      "The same paths refuse a tennis config of best of 1 whose final set is a match tie-break (finalSet.matchTiebreakTo) the same way: \"A match tie-break replaces a deciding set; best of 1 has none.\" Best of 1 with a final-set tie-break (finalSet.tiebreakTo) is still accepted.",
      "POST /competitions/from-template refuses a template whose division or stage would be such a config with 422 TEMPLATE_INSTANTIATION_FAILED (divisionIndex, stageIndex, cause).",
      "A division or stage save that would leave an unstarted match's own format (PUT /fixtures/{id}/rules) one of these configs is refused 422 CONFIG_INVALID naming the match (error.fixture_id).",
      "Configs stored before this release still load and play: only a new write is judged. The release's migration counts stored configs that break either rule and, if it finds any, stops the deploy and names each one. This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a short-set tie-break ends at 5–4 (Fast4 and short-sets)",
    lines: [
      "A tennis set may carry its own tie-break margin, set.tiebreakWinBy (optional). Absent, a set tie-break plays to tiebreak.winBy as before; the match tie-break and a final-set tie-break (finalSet.tiebreakTo) always do, whatever set.tiebreakWinBy says.",
      "A Fast4 division created from this release on, and the new short-sets format (tie-break at 4-all), play ITF Appendix VI's short-set tie-break: first to 5 with a deciding point at 4–4. A tennis.point at 4–4 ends the set; a summary of 4–3 with tb 5–4 is accepted; a tb block of 6–4 or 6–5 is refused 422 INVALID_EVENT.",
      "Any tie-break played to a margin of one (set.tiebreakWinBy 1 or tiebreak.winBy 1) refuses a tb block or match tie-break summary past its target (8–7 to seven) with INVALID_EVENT, on POST /fixtures/{id}/events and events/import alike.",
      "Fast4 divisions created before this release keep the margin they played: the release's migration writes each one's own tiebreak.winBy (2 unless the organiser chose a margin of one) into set.tiebreakWinBy. Summaries recorded before the change still replay as recorded. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a tennis set score no set can reach is refused",
    lines: [
      "POST /fixtures/{id}/events refuses a tennis.set_summary in plain games whose score no set can reach under its tie-break (8–6 or 9–7 with the tie-break at 6-all, 5–3 in a Fast4 set) with 422 SET_SCORE_UNREACHABLE, and nothing is written.",
      "POST /divisions/{id}/events/import rejects such a stream the same way: error.code import.fold_rejected, error.engineCode SET_SCORE_UNREACHABLE, nothing written for its fixture.",
      "A summary whose score before its last game was already a finished set (7–0, 8–0, 9–3, in any set including an advantage set) was refused INVALID_EVENT and is now refused SET_SCORE_UNREACHABLE.",
      "Send the score that was played; a set that went to the tie-break is 7–6 (or 4–3 in Fast4) with its tb points. Summaries recorded before the change still replay as recorded.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a match-ending sanction must be followed by its ending",
    lines: [
      "After a badminton disqualification (black card) or a tennis default, POST /fixtures/{id}/events refuses every event but core.forfeit and core.abandon with 422 ENDING_SANCTION_PENDING, and nothing is written.",
      "POST /divisions/{id}/events/import rejects such a stream the same way: error.code import.fold_rejected, error.engineCode ENDING_SANCTION_PENDING, nothing written for its fixture.",
      "Send the ending, core.forfeit with by the sanctioned entrant and reason \"disqualified\", or void the sanction. Ledgers recorded before the change still replay as recorded. Every other sanction level and sport is unchanged.",
      "A device link or an official scorer may now send that ending itself (201, was 403), but only as the event right after the sanction, against the same side; after a volleyball expulsion or disqualification the same holds for core.forfeit with reason \"retired\". Every other forfeit from a scorer is still 403 FORBIDDEN.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a generic division's config no longer carries progressScore",
    lines: [
      "The generic sport's division config had a progressScore flag, carried over from the v1 stepladder import. Nothing ever read it, so it is removed: GET /divisions/{id} stops returning config.progressScore once the stored copies are migrated.",
      "POST /competitions/{id}/divisions and PATCH /divisions/{id} do not refuse a config that still sends it: the key is dropped and the rest of the config is read as before. Stored copies are removed by the release's migration, which runs before the deploy. The generic sport's fold epoch is now 4: a native scoring client still on epoch 3 must update.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a carrom adjustment may not exceed the game target",
    lines: [
      "A carrom.game.adjust is now refused when its delta is more than gameTo points either way: 25 by default, 29 for the club-29 variant, or the match's own game target. The scorer's app already offered exactly that range.",
      "POST /fixtures/{id}/events answers 422 ADJUST_OUT_OF_RANGE and nothing is written. POST /divisions/{id}/events/import still returns 200; that stream is rejected with error.code import.fold_rejected and error.engineCode ADJUST_OUT_OF_RANGE.",
      "A delta of 0 or a fraction, and a deduction that would take a score below zero, were already refused as INVALID_EVENT and still are. An adjustment already recorded still replays and can be voided.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a board-game result's method must agree with its winner",
    lines: [
      "A boardgame.result is now refused when its method contradicts its winner: checkmate, resign, time or illegal_move with a null or omitted winner, or agreement, stalemate, insufficient, repetition, fifty_move or dead_position with a winner named.",
      "POST /fixtures/{id}/events answers 422 RESULT_METHOD_CONTRADICTS_WINNER and nothing is written. POST /divisions/{id}/events/import still returns 200; that stream is rejected with error.code import.fold_rejected and error.engineCode RESULT_METHOD_CONTRADICTS_WINNER.",
      "adjudication is accepted with or without a winner, and a result with no method is unchanged. A contradicting result already recorded still replays and can be voided.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a cricket chase total may not pass the winning run",
    lines: [
      "A cricket.innings.summary for the chasing innings (the second of a one-innings match, the fourth of a two-innings match) is now refused when payload.runs is above the target minus 1 plus 7: a chase ends at the winning run, and the most the last ball adds from one run short is a no-ball hit for six.",
      "POST /fixtures/{id}/events answers 422 CHASE_OVERSHOOT (\"a chase ends at the winning run — check the total\") and nothing is written. POST /divisions/{id}/events/import still returns 200; that stream is rejected with error.code import.fold_rejected and error.engineCode CHASE_OVERSHOOT.",
      "The target is the other side's total plus 1, or a revised (DLS or confirmed) target. Earlier innings and ball-by-ball scoring are unchanged, and a chase total already recorded still replays and can be voided.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: a standings table with no results serves rank null",
    lines: [
      "GET /stages/{id}/standings and GET /public/orgs/{orgSlug}/competitions/{slug}/divisions/{divisionSlug}/standings now serve rank: null on every row of a table in which no result has counted yet (level: true on every row). Before, those rows carried the positions 1..n.",
      "Each table (a stage's, or one pool's) is judged on its own rows. A table with a counted result keeps rank 1..n, and an empty table is still an empty list. The schema's rank is now number or null, and still optional.",
      "A client that sorts by rank or prints it must handle null. A CDN or a browser may keep the previous public document for about 330 seconds after the deploy (s-maxage 30 plus stale-while-revalidate 300).",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: the standings export refuses a table with no results",
    lines: [
      "GET /divisions/{id}/exports/standings with no stored table now answers 404 STANDINGS_NOT_AVAILABLE (\"no standings yet\"), not 404 NOT_FOUND.",
      "A division whose stored tables are all empty, or have no counted result yet, now gets the same 404 instead of a document with no rows or with the seed order printed as ranks. If a later stage's table is empty, the export prints the newest stage table that has results.",
      "Chess and other half-point tables now print Pts as the public table does (\"1½\", not the stored 3); in XLSX that cell is text. Whole-point sports keep a numeric Pts cell.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-28",
    title: "Breaking: an imported hockey goal must record its type",
    lines: [
      "POST /divisions/{id}/events/import now rejects a stream whose hockey.goal has no payload.kind, as POST /fixtures/{id}/events does since 2026-10-27.",
      "The call still returns 200. That stream's result is rejected with error.code import.fold_rejected and error.engineCode GOAL_KIND_REQUIRED, and nothing is written for its fixture. Other streams in the call are judged on their own.",
      "Send kind: \"fg\" if the type is unknown. Ice hockey and every other sport are unchanged.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-10-27",
    title: "Breaking: a hockey goal must record its type",
    lines: [
      "POST /fixtures/{id}/events with type hockey.goal now requires payload.kind: fg (field goal), pc (penalty corner), stroke (penalty stroke) or og (own goal, credited to the other side).",
      "An untyped hockey goal is refused with 422 GOAL_KIND_REQUIRED (\"a goal in this sport must record its type\") and nothing is written. Send kind: \"fg\" if the type is unknown — what an untyped goal always counted as.",
      "Untyped goals already recorded still replay as field goals and can still be voided. Ice hockey and every other sport are unchanged.",
      "This lands in v1 in place: no client outside the web app uses the API yet. Details: docs/api-v1-breaking-changes.md.",
    ],
  },
  {
    date: "2026-07-11",
    title: "Scoped keys, pins and rate-limit headers",
    lines: [
      "Key scopes are now read / score / manage (existing write keys migrated to manage — nothing breaks).",
      "New optional competition pin on keys: a pinned key 403s outside its competition.",
      "Every response carries X-RateLimit-Limit / -Remaining / -Reset; the per-key budget is 60 rpm (300 rpm on Pro).",
      "Published spec now documents x-required-scope per operation; session-only endpoints left the public spec.",
    ],
  },
  {
    date: "2026-07-10",
    title: "Registration v2 references",
    lines: [
      "Public self-withdraw by reference number: POST /public/registrations/by-ref/{ref}/withdraw.",
    ],
  },
];

export default function ChangelogPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-bold tracking-tight text-slate-900">
        Changelog &amp; versioning
      </h1>
      <div className="mt-4 rounded-2xl bg-purple-50/60 p-5 text-sm leading-relaxed text-slate-700">
        <p className="font-semibold text-slate-900">The promise</p>
        <p className="mt-1">
          Additive changes (new endpoints, new optional fields) land in place and
          are announced here. Breaking changes are rare. Each one is listed here
          with its date, what changed and what to send instead.
        </p>
      </div>

      <ol className="mt-10 space-y-8 border-l-2 border-purple-100 pl-6">
        {ENTRIES.map((e) => (
          <li key={e.date + e.title} className="relative">
            <span
              aria-hidden
              className="absolute -left-[31px] top-1.5 h-2.5 w-2.5 rounded-full bg-purple-400 ring-4 ring-white"
            />
            <p className="font-mono text-xs uppercase tracking-wider text-slate-400">
              {e.date}
            </p>
            <h2 className="mt-1 font-semibold text-slate-900">{e.title}</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
              {e.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}
