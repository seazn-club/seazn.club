# Replay join image

The Fly Machine that joins a match's recording parts into one replay (`apps/web/src/server/relay/recording-join-fly.ts`)
runs this image, named by `REPLAY_JOIN_IMAGE`, in its own Fly app, `REPLAY_JOIN_APP`, so the relay's daily orphan sweep never
sees a join Machine. The Machine's `init.entrypoint` is the job script, so the image has no entrypoint of its own. With
either secret unset on the web app, the join is OFF and each recording part becomes its own replay
(`replayJoinConfig` in `apps/web/src/server/relay/config.ts`).

The build fails if the curl, ffmpeg or `timeout` the job relies on is missing, so a green build is the check; a changed apt
pin is a change to the Dockerfile, not a drift.

## CI builds and pushes it

- **Pull request** touching `docker/replay-join/**`, `.github/workflows/replay-join-image.yml` or
  `.github/actions/replay-join-image/**`: `replay-join-image.yml` builds the image for linux/amd64 and pushes nothing. It is
  not a required check, since it runs only when those paths change.
- **Deploy**: `stg.yml` (push to main) and `prod.yml` (a `v*.*.*` tag) run the composite action
  `.github/actions/replay-join-image` inside their deploy job, just before "Deploy the pushed image". It checks the join
  app exists, builds and pushes `registry.fly.io/<join app>:<commit sha>` (never `latest`), then stages
  `REPLAY_JOIN_IMAGE=registry.fly.io/<join app>:<commit sha>` and `REPLAY_JOIN_APP=<join app>` on the web app with
  `flyctl secrets set --stage`. The web deploy that follows applies them; nothing restarts the web app on its own.
- **Manual**: running `replay-join-image.yml` by hand (workflow_dispatch) does the same for staging only, and stages the two
  secrets on the staging web app without deploying it. The next `stg.yml` deploy applies them.

The join app's name comes from a GitHub Actions variable per deployment:

| Deployment | Variable                  | Web app (from)                  | Suggested join app       |
| ---------- | ------------------------- | ------------------------------- | ------------------------ |
| Staging    | `STAGING_REPLAY_JOIN_APP` | `seazn-club-stg` (fly.stg.toml) | `seazn-replay-join-stg`  |
| Production | `PROD_REPLAY_JOIN_APP`    | `seazn-club-prod` (fly.toml)    | `seazn-replay-join-prod` |

The join app names are suggestions, not decided. With the variable unset the step skips with a notice and the web deploy
goes ahead, the join OFF. Set to an app that does not exist, the step fails with a message naming it and the web deploy does
not run. Once set, any failure of the step blocks that web deploy, a transient Fly API or registry error and an apt pin
that drifted included: re-run the deploy, or unset the variable to deploy without the join. CI never creates a Fly app and sets no secret but those two. The join app must be its own: CI refuses the web app's
name and any `seazn-relay*` name.

The steps use the `FLY_API_TOKEN` repository secret (not `FLY_TOKEN`, which deploys the web app), which must be able to read
the join app, push to its registry (`registry.fly.io/<join app>`) and set the web app's secrets. An org token
(`fly tokens create org`) can; an app-scoped deploy token cannot, since it sees only its own app.

## The owner's one-off steps, per deployment

1. Create the join app once: `fly apps create <join app> --org <org>`. It runs no service, only API-created Machines.
2. Set the variable: `gh variable set STAGING_REPLAY_JOIN_APP --body <join app>` (or `PROD_REPLAY_JOIN_APP`).

The next deploy (or, for staging, a manual run of `replay-join-image.yml` followed by a deploy) then turns the join on.

`REPLAY_JOIN_REGION` is optional and CI does not set it: unset, the join runs in `lhr`, the runner's default region. To
choose another, set it on the web app yourself (`fly secrets set --stage REPLAY_JOIN_REGION=<region> --app <web app>`).

## Building by hand

`docker build --platform linux/amd64 -t registry.fly.io/<join app>:<tag> docker/replay-join`, then `fly auth docker` and
`docker push`. CI is the normal path; a hand-pushed tag must still be staged on the web app to be used.
