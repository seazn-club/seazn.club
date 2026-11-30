#!/usr/bin/env bash
# The replay join action's existence check (action.yml): asks the Fly Machines API whether APP exists, and never creates
# it. 200 passes; 404 and every other answer are an ::error:: and exit 1. The token reaches curl on stdin (`-H @-`), never
# on its command line. Executed by apps/web/src/server/relay/__tests__/replay-join-ci-wiring.test.ts.
set -euo pipefail
: "${APP:?APP is not set}"
if [ -z "${FLY_API_TOKEN:-}" ]; then
  echo "::error::the FLY_API_TOKEN secret is empty, so the replay join image cannot be pushed to '$APP'"
  exit 1
fi
case "$FLY_API_TOKEN" in
  FlyV1\ *) auth="Authorization: $FLY_API_TOKEN" ;;
  *) auth="Authorization: Bearer $FLY_API_TOKEN" ;;
esac
status="$(printf '%s\n' "$auth" | curl -sS -o /dev/null -w '%{http_code}' --retry 3 --retry-all-errors --max-time 30 \
  -H @- "https://api.machines.dev/v1/apps/$APP")" || {
  echo "::error::the Fly Machines API did not answer whether the replay join app '$APP' exists"
  exit 1
}
case "$status" in
  200) echo "Fly app '$APP' exists" ;;
  404)
    echo "::error::the replay join app '$APP' does not exist, or FLY_API_TOKEN cannot see it. Create it once with 'fly apps create $APP --org <org>' (CI never creates it), or unset the variable to leave the join OFF. An app-scoped token cannot see another app; use an org token."
    exit 1
    ;;
  *)
    echo "::error::the Fly Machines API answered $status for the replay join app '$APP' (401 or 403: FLY_API_TOKEN cannot read it; an org token can)"
    exit 1
    ;;
esac
