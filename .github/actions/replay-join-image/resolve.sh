#!/usr/bin/env bash
# The replay join action's first step (action.yml): decides whether to run, and names the image. Reads JOIN_APP, WEB_APP
# and TAG; writes skip, app and image to $GITHUB_OUTPUT. An empty JOIN_APP is a notice and skip=true (the join stays OFF
# and the web deploy goes ahead); anything malformed is an ::error:: and exit 1. Executed by
# apps/web/src/server/relay/__tests__/replay-join-ci-wiring.test.ts.
set -euo pipefail
: "${GITHUB_OUTPUT:?GITHUB_OUTPUT is not set}"
app="$(printf '%s' "${JOIN_APP:-}" | tr -d '[:space:]')"
if [ -z "$app" ]; then
  echo "::notice::No replay join app is named for this deployment (its *_REPLAY_JOIN_APP variable is unset), so the join image was not built, pushed or staged. The replay join stays OFF; the web deploy goes ahead."
  echo "skip=true" >> "$GITHUB_OUTPUT"
  exit 0
fi
if ! printf '%s' "$app" | grep -Eq '^[a-z0-9][a-z0-9-]*$'; then
  echo "::error::the replay join app name '$app' is not a Fly app name (lowercase letters, digits and hyphens)"
  exit 1
fi
if [ -z "${WEB_APP:-}" ]; then
  echo "::error::no web app to stage the replay join secrets on"
  exit 1
fi
if [ "$app" = "$WEB_APP" ] || printf '%s' "$app" | grep -Eq '^seazn-relay(-|$)'; then
  echo "::error::the replay join app must be an app of its own, not the web app or the relay's ('$app'): the relay's daily sweep would list the join Machines"
  exit 1
fi
if ! printf '%s' "${TAG:-}" | grep -Eq '^[0-9a-f]{40}$'; then
  echo "::error::the image tag must be a full commit sha, got '${TAG:-}'"
  exit 1
fi
{
  echo "skip=false"
  echo "app=$app"
  echo "image=registry.fly.io/$app:$TAG"
} >> "$GITHUB_OUTPUT"
