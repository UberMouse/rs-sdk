#!/usr/bin/env bash
# Big tests, typechecks and replays: one at a time on this machine, a second one beside it while 7 GB are available.
# First come, first served; ONETEST_FIRST=1 goes to the front: only for a check that holds up a landing.
# Not for rehearsals or bots (about 1 GB each). Use: onetest.sh <label> <command...>; a whole check: check.ts, which
# takes one place for all its steps. Never wrap it in a timeout: that loses the place.
# One queue for every checkout, so its folder is in a fixed place. Inside a command that holds it, or a build slot (which
# is taken after the queue, never before), it runs at once. ONETEST_FOR=<pid>: with that process gone the wait ends.
# All that the command starts may take ONETEST_MEMORY together (a systemd size, `none` for no limit): over it the kernel
# kills the biggest of its processes. No limit where systemd-run does not work.
label=$1; shift
# Said to the command either way: a check.ts that is not told it has its turn would queue itself again and again.
if [ -n "$RS_ONETEST_HELD" ] || [ -n "$KX_BUILD_SLOT_HELD" ]; then RS_ONETEST_HELD=1 exec "$@"; fi
dir=${RS_ONETEST_DIR:-${XDG_RUNTIME_DIR:-/tmp}/rs-onetest}
queue="$dir/onetest.queue"; mkdir -p "$queue"
exec 9>>"$dir/onetest.lock" 8>>"$dir/onetest2.lock"
ticket="$queue/$([ -n "$ONETEST_FIRST" ] && echo 0 || echo 1)-$(date +%s%N).$$"
echo "$label" >"$ticket"
trap 'rm -f "$ticket"' EXIT
trap 'exit 143' INT TERM HUP
at_front() {
    local t
    for t in "$queue"/*; do
        [ "$t" = "$ticket" ] && return 0
        kill -0 "${t##*.}" 2>/dev/null && return 1
        rm -f "$t"
    done
    return 0
}
while :; do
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
# Short of memory, the machine kills this before a bot (as lib/oom-scores.ts has it); a score only goes up.
{ [ "$(cat /proc/$$/oom_score_adj)" -ge 800 ] || echo 800 >/proc/$$/oom_score_adj; } 2>/dev/null
run=(nice "$@")
max=${ONETEST_MEMORY:-7000M}
if [ "$max" != none ]; then
    scope=(systemd-run --user --scope --quiet --collect --slice-inherit --expand-environment=no
        -p "MemoryMax=$max" -p MemorySwapMax=0 -p OOMPolicy=continue --)
    if "${scope[@]}" true 2>/dev/null; then run=("${scope[@]}" "${run[@]}"); else
        echo "onetest: no memory limit, systemd-run with MemoryMax=$max does not work here" >&2
    fi
fi
if command -v kx-build-slot >/dev/null; then kx-build-slot --label "$label" -- "${run[@]}"; else "${run[@]}"; fi
