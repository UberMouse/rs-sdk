#!/usr/bin/env bash
# Big tests, typechecks and replays: one at a time on this machine, a second one beside it while 7 GB are available.
# First come, first served; ONETEST_FIRST=1 goes to the front: only for a check that holds up a landing.
# Not for rehearsals or bots (about 1 GB each). Use: onetest.sh <label> <command...>
# One queue for every checkout, so its locks are in a fixed place. Inside a command that holds it, or a build slot (which
# is taken after the queue, never before), it runs at once.
label=$1; shift
if [ -n "$RS_ONETEST_HELD" ] || [ -n "$KX_BUILD_SLOT_HELD" ]; then exec "$@"; fi
locks=${XDG_RUNTIME_DIR:-/tmp}
exec 9>>"$locks/rs-onetest.lock" 8>>"$locks/rs-onetest2.lock"
queue="$locks/rs-onetest.queue"; mkdir -p "$queue"
ticket="$queue/$([ -n "$ONETEST_FIRST" ] && echo 0 || echo 1)-$(date +%s%N).$$"
echo "$label" >"$ticket"
trap 'rm -f "$ticket"' EXIT
trap 'exit 143' TERM INT HUP
at_front() {
    local t
    for t in "$queue"/*; do
        [ "$t" = "$ticket" ] && return 0
        # a waiter that was killed leaves its ticket
        kill -0 "${t##*.}" 2>/dev/null && return 1
        rm -f "$t"
    done
    return 0
}
while :; do
    # ONETEST_FOR: the process that waits for this one (tools/lib/one-test.ts); with it gone nobody wants the result
    if [ -n "$ONETEST_FOR" ] && ! kill -0 "$ONETEST_FOR" 2>/dev/null; then exit 143; fi
    if at_front; then
        if flock -n 9; then break; fi
        free=$(awk '/MemAvailable/ {print int($2 / 1024)}' /proc/meminfo)
        if [ "$free" -ge 7000 ] && flock -n 8; then break; fi
    fi
    sleep 1
done
rm -f "$ticket"
export RS_ONETEST_HELD=1
if command -v kx-build-slot >/dev/null; then
    kx-build-slot --label "$label" -- nice "$@"
else
    nice "$@"
fi
