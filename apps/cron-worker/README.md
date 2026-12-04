# @seazn/cron-worker

The Cloudflare Worker that fires Seazn's scheduled jobs: it POSTs the app's `/api/cron/*` routes with `x-cron-secret`.
The one place a job is declared is `src/schedule.ts`; `wrangler.json` mirrors its triggers (pinned by `test/drift.test.ts`).
Deploys are `wrangler deploy --env stg|prod` from `.github/workflows/{stg,prod}.yml`. Never run one by hand.

## The work gate (owner decisions 2026-12-02 and 2026-12-03)

stg's Fly machine runs with `min_machines_running = 0`, so every call to the app wakes it. The four FAST jobs
(`stream-tick`, `external-play`, `external-play-premint`, `email-outbox`) therefore carry a **gate**: before a scheduled
firing calls the app for one of them, the Worker asks the database whether that job may have work. The question is ONE call,
`POST {SUPABASE_URL}/rest/v1/rpc/cron_gate`, answered by one read-only function, `seazn_club.cron_gate()`
(`db/migration/deltas/V570__stream_cron_gate.sql`), with one boolean per job:

```json
{"stream-tick": false, "external-play": false, "external-play-premint": false, "email-outbox": false}
```

`true` = call the app; `false` = do not. One call per pass is shared by every gated job in it. The hourly, daily and weekly
jobs are never gated, and neither is a manual `POST /run?job=`.

Both envs' fast trigger is now `* * * * *` (stg's was `*/5`). The gate is what makes that safe for stg.

### Switches and secrets

| Name | Kind | Meaning |
| --- | --- | --- |
| `GATE` | var in `wrangler.json` | `"true"` turns the gate on. stg `"true"`, prod `"false"`: prod is always up, so its firings are exactly as before. Anything but the exact string `true` is off: no gate call, no second pass. |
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
- **`test/gate-sql.test.ts`**, here, with no database and no `apps/web` import: the migration's shape (SECURITY DEFINER, STABLE,
  `search_path` pinned empty, every table schema-qualified, no write, execute for `service_role` only) and its keys against
  `GATE_KEYS` and the schedule.

| Key | True when any of |
| --- | --- |
| `stream-tick` | a session is in an active state; a YouTube broadcast is open and not backed off; the output input of a Seazn session is not yet both locked and discovered; a replay row is due |
| `external-play` | a bridge row is not finished (or a finished one still owes its strays); a room is open or its camera evidence unread; an arbiter watch is not removed; a parked room exists; a playable fixture of an online-play boardgame division that is not completed |
| `external-play-premint` | a playable fixture of an online-play boardgame division that is not completed |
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

### Subrequests (Free plan: 50 per invocation)

One gate call per pass, so at most 2 per invocation. Worst case at a fifth minute, with everything open and every POST failing:
2 gate calls + 7 POSTs + 7 Sentry events = 16 (it was 32 with eleven probes). `test/gate-run.test.ts` pins the arithmetic from the table.

### Known limits

- With the app's `SEAZN_HOSTED_REPLAY` off, a Seazn session's input is never marked discovered, so `stream-tick` stays true
  while one exists: the function cannot see the app's flag. No harm, but no savings meanwhile.
- An online-chess division with a playable fixture keeps `external-play` true, completed or not (the sweep's no-show and mint
  retry ask no division status), and `external-play-premint` true while it is not completed (the pre-mint pass's own rule).
- A YouTube broadcast on a revoked connection keeps `stream-tick` true until the daily pass purges it (at most a day).

### Tests

`pnpm --filter @seazn/cron-worker test` needs no database, which is what CI's `gates` job and the stg and prod deploys have. The
only check that EXECUTES the SQL is `apps/web/src/server/__tests__/cron-gate-migration.test.ts`: run it from `apps/web` with
`DATABASE_URL` (a superuser, with `db:apply` and `sync:sports` done: see the `seazn-local-env` skill). It skips without
`DATABASE_URL`, as every DB suite there does; CI's `smoke-db` job sets one.
