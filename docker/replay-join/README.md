# Replay join image

The Fly Machine that joins a match's recording parts into one replay (`apps/web/src/server/relay/recording-join-fly.ts`)
runs this image, named by `REPLAY_JOIN_IMAGE`, in its own Fly app, `REPLAY_JOIN_APP`, so the relay's daily orphan sweep never
sees a join Machine. The Machine's `init.entrypoint` is the job script, so the image has no entrypoint of its own. To release
it, an operator builds it (`docker build --platform linux/amd64 -t registry.fly.io/<REPLAY_JOIN_APP>:<tag> docker/replay-join`),
pushes it to that app's registry (`fly auth docker`, then `docker push`), creates the app once if it does not exist
(`fly apps create <REPLAY_JOIN_APP> --org <org>`; it runs no service, only API-created Machines), and sets
`REPLAY_JOIN_IMAGE=registry.fly.io/<REPLAY_JOIN_APP>:<tag>` and `REPLAY_JOIN_APP` in the web app's secrets. The build fails
if the curl, ffmpeg or `timeout` the job relies on is missing, so a green build is the check; a changed apt pin is a change to
the Dockerfile, not a drift. These steps are Task 9's deploy items: nothing in the repo runs them, and this recipe has not been
built.
