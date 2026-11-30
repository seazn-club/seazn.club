# The replay join job's image: REPLAY_JOIN_IMAGE (apps/web/src/server/relay/recording-join-fly.ts, JOIN_SCRIPT).
#
# What the job needs, and nothing else: POSIX sh, coreutils' `timeout` (the hard stop), curl 7.55 or later (`-H @-` reads
# headers from standard input, so a token never sits on a command line), and ffmpeg built with TLS and the concat demuxer
# (`-f concat -i pipe:0`). Same base as the relay image (seazn.club.compositor docker/Dockerfile): ubuntu:24.04 over apt.
# The Machine's own `init.entrypoint` is the job, so this image sets no ENTRYPOINT or CMD.
#
# Build and deploy: see README.md beside this file. CI builds it on a pull request (.github/workflows/replay-join-image.yml)
# and pushes and stages it on deploy (.github/actions/replay-join-image, from stg.yml and prod.yml).
FROM ubuntu:24.04

# Pinned to the release lines Ubuntu 24.04 ships (curl 8.5.0, ffmpeg 6.1.1, coreutils 9.4): the revision suffix is matched by
# `*`, so a security rebuild is taken and a new major line is refused (the build fails instead of drifting).
# ca-certificates is NOT pinned: its version is the CA bundle's date (a 2024 one at 24.04's release), and a CA security update moves it
# to a new year, so a pin would break the build on the first one. Taking the newest bundle is the point of the package.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates \
      coreutils=9.4-* \
      curl=8.5.0-* \
      ffmpeg=7:6.1.1-* \
 && rm -rf /var/lib/apt/lists/*

# The build proves what the job relies on, so a base change that loses one fails here and not on a match's replay: curl is at
# least 7.55, ffmpeg has the https protocol, the concat demuxer, the mp4 muxer and libx264 (the re-encode fallback), and
# `timeout` and `sh` exist.
RUN set -eu; \
    curl --version | head -n 1 | awk '{ split($2, v, "."); exit !(v[1] > 7 || (v[1] == 7 && v[2] >= 55)) }'; \
    ffmpeg -hide_banner -protocols 2>/dev/null | grep -qx '  https'; \
    ffmpeg -hide_banner -demuxers 2>/dev/null | grep -q ' concat '; \
    ffmpeg -hide_banner -muxers 2>/dev/null | grep -q ' mp4 '; \
    ffmpeg -hide_banner -encoders 2>/dev/null | grep -q 'libx264'; \
    command -v timeout sh >/dev/null

# The job writes only under mktemp's directory (umask 077); an unprivileged user owns it.
RUN useradd --system --uid 10002 --home /home/join --create-home --shell /usr/sbin/nologin join
USER join
WORKDIR /home/join
