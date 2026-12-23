# @seazn/cron-worker

The Cloudflare Worker that fires Seazn's scheduled jobs: it POSTs the app's `/api/cron/*` routes with `x-cron-secret`.
The one place a job is declared is `src/schedule.ts`; `wrangler.json` mirrors its triggers (pinned by `test/drift.test.ts`).
Deploys are `wrangler deploy --env stg|prod` from `.github/workflows/{stg,prod}.yml`. Never run one by hand.

## The work gate (owner decisions 2026-12-02 and 2026-12-03)

stg's Fly machine runs with `min_machines_running = 0`, so every call to the app wakes it. The five FAST jobs
(`stream-tick`, `external-play-close`, `external-play`, `external-play-premint`, `email-outbox`) therefore carry a **gate**: before a scheduled
firing calls the app for one of them, the Worker asks the database whether that job may have work. The question is ONE call,
`POST {SUPABASE_URL}/rest/v1/rpc/cron_gate`, answered by one read-only function, `seazn_club.cron_gate()`
(`db/migration/deltas/V570__stream_cron_gate.sql`, last redefined by V601), with one boolean per job:

```json
{"stream-tick": false, "external-play": false, "external-play-close": false, "external-play-premint": false, "email-outbox": false}
```

`true` = call the app; `false` = do not. One call per pass is shared by every gated job in it. The hourly, daily and weekly
jobs are never gated, and neither is a manual `POST /run?job=`.

Both envs' fast trigger is now `* * * * *` (stg's was `*/5`). The gate is what makes that safe for stg.

### Switches and secrets

| Name | Kind | Meaning |
| --- | --- | --- |
| `GATE` | var in `wrangler.json` | `"true"` turns the gate on. stg and prod are both `"true"` (prod on trial from 2026-12-07). On stg it lets the machine sleep; prod is always up, so there it saves idle calls and runs the every-firing gated rows every 30 s while there is work. Anything but the exact string `true` is off: no gate call, no second pass. |
| `SUPABASE_URL` | **secret** | The project URL, `https://<ref>.supabase.co`. |
| `SUPABASE_SERVICE_KEY` | **secret** | The project's `service_role` key: the only role the function is granted to. A legacy JWT key is sent as `apikey` and as the bearer; an `sb_secret_` key as `apikey` only (it is not a JWT). |
| `GATE_SCHEMA` | optional var | The schema the function lives in (`Content-Profile` / `Accept-Profile`). Default `seazn_club` (the app's `DB_SCHEMA` default). |

Secrets are set out of band, never in this repo: `wrangler secret put SUPABASE_URL --env stg` (and the key); a later
`wrangler deploy` leaves them in place. **Until they are set the gate is "unknown" and stg runs on its old cadence (below), so
deploying before setting them is safe.**

### One-time steps per Supabase project (stg, then prod) — before `GATE` does any good

1. **Apply V570** (the normal deploy migration). It creates `seazn_club.cron_gate()`, revokes execute from `public` and from
   every other grantee (`anon` and `authenticated` included), and grants execute (and USAGE on the schema, nothing on any table) to `service_role` alone.
2. **Add `seazn_club` to "Exposed schemas"** (Dashboard, Settings, API). PostgREST can only call a function of an exposed schema,
   and Supabase exposes `public` only by default. Nothing in the repo shows the setting either way (the app reads its tables over
   direct Postgres; Supabase is used for Storage and Realtime only), so this is unverified: until it is done the call answers
   406 (`PGRST106`) and the gate is "unknown" (fail open, below). Exposing the schema exposes NO table: every table in it is
   RLS-forced with grants to `app_user` only, and `anon`/`authenticated`/`service_role` hold none.
3. Set the two secrets, then let the deploy carry `GATE`.

### What the function may say

Each arm is the route's own candidate predicate or a SUPERSET of it: a key may say "maybe work", never "no work" when there is
some. The route re-judges every candidate, so a false open costs one idle call; a false closed would strand work. Where an arm is
looser than the route, its comment in the migration says what it leaves out. It is held two ways, in two places:

- **`apps/web/src/server/__tests__/cron-gate-migration.test.ts`**, which CI's `smoke-db` job runs (it has a Postgres; this
  package's CI steps have none). Against the app's own declarations (the state lists are imported or read out of `apps/web`,
  never typed; the statement each arm mirrors is still there); and against a real database (for every arm a row that alone opens
  its job's key and a twin that does not; sweeps over the schema's own CHECK universes and over every sport; an empty database
  answers all-false; the owner guard; the grants). Every case runs in a rolled-back transaction in a sandbox schema of empty
  copies of the tables, so it is safe on a database other suites are using.
- **`test/gate-sql.test.ts`**, here, with no database and no `apps/web` import: the NEWEST definition's shape (it reads the
  highest `V<n>__stream_cron_gate*.sql`, and fails if a still-newer delta redefines the function; SECURITY DEFINER, STABLE,
  `search_path` pinned empty, every table schema-qualified, no write, execute for `service_role` only) and its keys against
  `GATE_KEYS` and the schedule.

| Key | True when any of |
| --- | --- |
| `stream-tick` | a session is in an active state; a YouTube broadcast is open and not backed off; the output input of a Seazn session is not yet both locked and discovered; a replay row is due |
| `external-play` | a bridge row is not finished (or a finished one still owes its strays); a room is open or its camera evidence unread; an arbiter watch is not removed; a parked room exists; a playable fixture of an online-play boardgame division **with both entrants set** (a real pairing), whatever the division's status, whether or not it has a start time, and whether its round is open or not yet opened (V571) |
| `external-play-close` | a board of an opened round is past its OWN check-in (its batch of a staggered round and every extension counted) and not for longer than 30 minutes, and is still the no-show job's: a playable fixture with both entrants set, of a started online-play boardgame division, with no game on file, not waiting for an extra game (V601), not on hold for the organiser, and without the no-show already in its ledger (V598); or an extra game of a drawn knockout is past its own limit and not for longer than 30 minutes (`ready_by`, or 5 minutes later when both players were ready), and its board still waits (V601); or a table still owed: a closed board of a league, group or Swiss stage whose no-show is not taken back, is not older than 30 minutes, and is not in the stored table yet (`fixture_external_play.table_settled_at` is null). The numbers are `window.ts`'s, copied into the SQL and held to it by the test above |
| `external-play-premint` | the pre-mint pass's own candidate rule (V571): a playable fixture of an online-play boardgame division that is not completed and has started (or the fixture is paired), whose camera policy is not `off` (stage, then division, then competition), that is not an unseated Swiss bye shell, whose round has never been opened, whose division has a live package that is paid or frozen, and at least one of whose two sides has no room yet |
| `email-outbox` | a `queued` row is due or past its expiry; a `sending` row's lease lapsed |

The function runs as its OWNER (the migrating role: a superuser locally and in CI, `BYPASSRLS` on Supabase), because every table
it reads is RLS-forced. An owner that could do neither would read every table as empty and answer all-false for ever, so the
function **refuses** (SQLSTATE 42501) when its owner can do neither; the Worker sees a non-2xx and fails open.

### Fail open, at the old cadence

A call that errors, times out (5 s), answers non-2xx, answers a body that is not a JSON object, or answers an object WITHOUT a
boolean for a job's key is **unknown** for that job, never closed; so is a Worker with no Supabase URL or key. An unknown gate
runs the job on the cadence its env's fast trigger had before the gate (`LEGACY_FAST_EVERY_MIN`: stg every 5 minutes, prod
every minute), first pass only. A Supabase blip, a schema not yet exposed, or a Worker newer than its migration can neither
strand work nor turn stg's minute trigger into a minute-by-minute wake-up.

**A gate that cannot answer is not silent.** Every `gate` log line with state `unknown` carries `level: "warn"` (written with
`console.warn`, so Workers Logs can filter on it), and the first slot of the hour raises ONE Sentry event for it: job
`cron-worker-gate`, a degraded report named `gate-unknown:<way>` (`http_406`, `http_401`, `timeout`, `network`, `not_object`,
`missing_key:<job>`, `unconfigured`), the status in the `http_status` tag. It carries no URL, key or response body. It is one
event an hour for the whole pass (not one per job), and none when the gate answers, whatever it answers.

### The hourly floor

The first pass of the `:00` firing runs every gated row due, without asking the gate (no subrequest). It bounds whatever the
function does not see: the outbox's hook redrive, recipient scrub and retention purge, the presence retention prune, the camera
evidence's 2-minute delay. Housekeeping is therefore at most an hour late, never skipped. One extra stg wake-up an hour.

### 30 s cadence

Cloudflare cron is one minute at best. A FAST firing of an env whose gate is on runs its gated **every-firing** rows twice,
the second 30 s after the firing began (wall-clock sleep, no CPU), and asks the gate again before it. `external-play` is a
`minuteMod` row (every fifth minute) and runs in the first pass only, so it never fires twice in its minute. A first pass that
took 50 s or longer (the second pass would start inside the next firing) skips it (log `second-pass-skipped` with `elapsedMs`);
one that took 30 s or longer starts the second pass at once, one that took less waits out the rest of the 30 s. A Worker with no
Supabase URL or key skips the second pass and its sleep altogether (`second-pass-skipped`, `reason: "gate-unconfigured"`, at
`warn`): an unknown gate never runs a row in the second pass, so the wait could only hold the invocation open.

One Sentry event per hour per job holds across the two passes: both share the firing's scheduled time, so at the first slot of the
hour a job that fails in both reports the first failure only.

**Closing boards.** `external-play-close` is what the 30 s are for: a board whose check-in ended 15 s ago or more (`NO_SHOW_CLOSE_AFTER_MS`:
a check-in pressed in the last second is saved first) is closed by the next pass, so within about 45 s. It runs the sweep's no-show job and its extra-game time limit and nothing else, for at most 25 s a pass
(`NO_SHOW_CLOSE_BUDGET_MS`), and the next pass goes on with the boards it did not reach (`deferred` in its report, not a
failure). It holds a lock of its own, so a pass that meets one still working answers `skipped` (not a failure either), and the
five-minute `external-play` never does because of it. After its last board the pass stores each stage's table once, and tells the division's
pages once. That sweep still closes no-shows too: it is the safety net, and the only
closer of a board that has been past its check-in for more than 30 minutes.

The same pass settles the time limit of an extra game (a drawn online knockout goes on with one, and its players press ready for it): the player who was
ready wins, or the organiser is asked. Those boards go first and share the 25 s.

### Subrequests (Free plan: 50 per invocation)

One gate call per pass, so at most 2 per invocation. Worst case at a fifth minute, with everything open and every POST failing:
2 gate calls + 9 POSTs + 9 Sentry events = 20 (it was 32 with eleven probes). `test/gate-run.test.ts` pins the arithmetic from the table.

### Known limits

- With the app's `SEAZN_HOSTED_REPLAY` off, a Seazn session's input is never marked discovered, so `stream-tick` stays true
  while one exists: the function cannot see the app's flag. No harm, but no savings meanwhile.
- An online-chess division with a PAIRED playable fixture keeps `external-play` true, completed or not (the sweep's no-show and
  mint retry ask no division status), and whether or not the board has a start time or its round is open: an open round (say
  Swiss round 1 with real boards) keeps it true so the sweep keeps looking at it. A TBD-vs-TBD placeholder (no entrants, the
  "Awaiting draw" rows a Swiss stage keeps for its future rounds) does NOT: the app can neither score, finish, mint nor rule a
  no-show on it (V570 counted it, which held the gate open for a whole tournament). `external-play-premint` is the pre-mint
  pass's own rule (premint.ts `premintBoardWhere`, repeated conjunct for conjunct) and is NOT "both entrants set": the pass
  deliberately makes an unadopted room for a placeholder of a started division, so such a placeholder keeps the pre-mint key true
  until both of its sides have a room, and not after. The function cannot see the pre-mint's env flag, the club's offer, a
  billing freeze, the open check-in window or the call cap, so those keep it a superset. **Known limit:** where
  `EXTERNAL_PLAY_PREMINT` is off (or the club is not offered online chess, or its competition is billing-frozen), the key stays
  true for any started, paid-or-frozen, camera-on board of an unopened round that has a side with no room (a placeholder
  included), because SQL cannot see the flag; the job answers `disabled` (or defers the row) on every firing, one idle call a
  minute, until the round is opened or the rooms exist.
- **Known limit: a placeholder's pre-minted room.** The room the pre-mint pass makes for a placeholder stays unended until the
  sweep's teardown ends it (the board left the pre-mint's set, or its round was opened and played out), and an unended room
  (`fixture_video_meetings.ended_at is null`) is its own `external-play` arm. So while such a room exists `external-play`
  stays true through the ROOM arm, not through the board arm above, even though the placeholder itself no longer counts. This
  only happens where `EXTERNAL_PLAY_PREMINT` is on, and ends when the room does.
- `external-play-close` can be true with nothing to close yet: a board BOTH players came to while its game is still owed, or one the check-in line
  is holding for a player, is not judged until 5 minutes after its check-in (about ten idle calls), and a board that cannot be closed at all
  (the engine refuses the forfeit) keeps the key open for the 30 minutes and no longer (about sixty). The function cannot see the line's holds.
  An extra game past its limit is the same while a press that came in time is still being checked, or a create is still on its way (a minute at most).
- A YouTube broadcast on a revoked connection keeps `stream-tick` true until the daily pass purges it (at most a day).

### Tests

`pnpm --filter @seazn/cron-worker test` needs no database, which is what CI's `gates` job and the stg and prod deploys have. The
only check that EXECUTES the SQL is `apps/web/src/server/__tests__/cron-gate-migration.test.ts`: run it from `apps/web` with
`DATABASE_URL` (a superuser, with `db:apply` and `sync:sports` done: see the `seazn-local-env` skill). It skips without
`DATABASE_URL`, as every DB suite there does; CI's `smoke-db` job sets one.
