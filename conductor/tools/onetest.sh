#!/usr/bin/env bash
# Big tests, typechecks and replays: one at a time on this machine, a second one beside it while 7 GB are available.
# Not for rehearsals or bots (about 1 GB each). Use: onetest.sh <label> <command...>
# One queue for every checkout, so its locks are in a fixed place; inside a command that holds it, it runs at once.
label=$1; shift
if [ -n "$RS_ONETEST_HELD" ]; then exec "$@"; fi
locks=${XDG_RUNTIME_DIR:-/tmp}
exec 9>>"$locks/rs-onetest.lock" 8>>"$locks/rs-onetest2.lock"
while :; do
    if flock -n 9; then break; fi
    free=$(awk '/MemAvailable/ {print int($2 / 1024)}' /proc/meminfo)
    if [ "$free" -ge 7000 ] && flock -n 8; then break; fi
    sleep 1
done
export RS_ONETEST_HELD=1
kx-build-slot --label "$label" -- nice "$@"
