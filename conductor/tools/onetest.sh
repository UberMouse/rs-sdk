#!/usr/bin/env bash
# Tests, type checks and replays, as many at a time as this machine has room for: public bots play on it, and a job never
# starts unless its need (ONETEST_NEED, in MB; a guess without it) leaves 3 GB available. Jobs wait in one queue, first
# come, first served; ONETEST_FIRST=1 goes to the front: only for a check that holds up a landing. The first of the queue
# has a place of its own; any other starts beside it as soon as there is room for it, at most four together, and a second
# one only with 3 cores idle over the last ten seconds. The first says once a minute what it waits for. After ten minutes
# it starts when it leaves 2 GB, and for five minutes of every fifteen nobody else may take the room it waits for.
# Not for rehearsals or bots (about 1 GB each). Use: onetest.sh <label> <command...>; a check: check.ts, which queues
# by itself. Never wrap it in a timeout: that loses the place.
# One queue for every checkout, older copies of this script too, so its folder is in a fixed place. Inside a command that
# holds it, or a build slot (taken after the queue, never before), it runs at once. ONETEST_FOR=<pid>: with that process
# gone the wait ends.
# All that the command starts may take ONETEST_MEMORY together (a systemd size, `none` for no limit): over it the kernel
# kills the biggest of its processes. No limit where systemd-run does not work.
# No job starts with less than ONETEST_DISK MB (10 GB without it; 0 or `none`: no limit) free on the disk of this repo;
# those that run go on. It names the biggest folders of the scratch directory (RS_SCRATCH_DIR, or those of the sessions).
# A caller that says a refusal itself names a file in ONETEST_REFUSED: the reason is written there and nothing is printed.
# In braces: bash reads a script as it goes, and an edit of this file would break those that wait in it.
{
label=$1; shift
refused=$ONETEST_REFUSED
unset ONETEST_REFUSED
# Tests keep a third to half less when bun is told of less memory (lib/test-shard.ts HEAP). Not for a type check.
case "$*" in *'bun test'* | *test-shard.ts*) export BUN_JSC_forceRAMSize=${BUN_JSC_forceRAMSize:-500000000} ;; esac
# A type check or a test run that crashes writes no dump: one is up to several GB, and they filled the disk.
ulimit -c 0
# Said to the command either way: a check.ts that is not told it has its turn would queue itself again and again.
if [ -n "$RS_ONETEST_HELD" ] || [ -n "$KX_BUILD_SLOT_HELD" ]; then RS_ONETEST_HELD=1 exec "$@"; fi
disk_room() {
    local min=${ONETEST_DISK:-10240} free='' s out
    [ "$min" != none ] && [ "$min" -gt 0 ] || return 0
    { read -r _; read -r _ _ _ free _; } < <(df -Pk "$(dirname "$0")" 2>/dev/null)
    [ -n "$free" ] && [ $((free / 1024)) -lt "$min" ] || return 0
    local why="$((free / 1024)) MB free on the disk of the repo, a job needs $min (ONETEST_DISK)"
    if [ -n "$refused" ]; then echo "$why" >"$refused"; return 1; fi
    echo "onetest: $label does not start: $why" >&2
    if [ -n "$RS_SCRATCH_DIR" ]; then s=("$RS_SCRATCH_DIR"/*/); else s=("/tmp/claude-$UID"/s/*/scratchpad/*/); fi
    [ -d "${s[0]}" ] || return 1
    out=$(timeout 5 du -sk -- "${s[@]}" 2>/dev/null)
    # a part of the folders would name the wrong ones
    if [ $? -eq 124 ]; then echo "onetest: the scratch folders are too big to size in 5 s" >&2; return 1; fi
    echo "onetest: the biggest scratch folders (see tools/worktree.ts done):" >&2
    sort -rn <<<"$out" | head -3 | while read -r size name; do echo "  $((size / 1024)) MB  $name" >&2; done
    return 1
}
disk_room || exit 75
dir=${RS_ONETEST_DIR:-${XDG_RUNTIME_DIR:-/tmp}/rs-onetest}
queue="$dir/onetest.queue" beside="$dir/beside"; mkdir -p "$queue" "$beside"
exec 9>>"$dir/onetest.lock"
# What the first of the queue needs is in $dir/waits, for the others to see.
stop_holding() {
    local waits=''
    { read -r waits _ <"$dir/waits"; } 2>/dev/null
    [ "$waits" != "$$" ] || rm -f "$dir/waits"
}
ticket="$queue/$([ -n "$ONETEST_FIRST" ] && echo 0 || echo 1)-$(date +%s%N).$$"
# before the ticket is there: killed right after, it would leave it behind
trap 'rm -f "$ticket" "$beside/$$"; stop_holding' EXIT
trap 'exit 143' INT TERM HUP
echo "$label" >"$ticket"
# measured: typecheck.ts 1,681 at most in 38 runs; tsc itself is the older compiler
case "$*" in *typecheck.ts*) guess=1700 ;; *tsc\ *) guess=2900 ;; *) guess=2500 ;; esac
# A `bun test` that names its files takes what the biggest of them did, and some more for each other one (41 such jobs:
# 1,130 MB foretold and 1,190 taken on average). One that no check has run yet counts 1,400.
figures=${RS_TEST_FIGURES_DIR:-$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/../.durable-state/test-figures}
if [ -z "$ONETEST_NEED" ] && [ -d "$figures" ]; then
    most=0 files=0 tests=''
    set -f
    # shellcheck disable=SC2048 # the words of a `bash -c '...'` too
    for word in $*; do
        case "$word" in
            test) tests=1 ;;
            *.test.ts)
                word=${word#"$PWD/"}; word=${word#./}; word=${word//\//__}; peak=1400
                if [ -e "$figures/$word.json" ]; then
                    peak=$(<"$figures/$word.json"); peak=${peak##*\"peakMb\":}; peak=${peak%%[!0-9]*}
                fi
                files=$((files + 1)); [ "${peak:-1400}" -le "$most" ] || most=${peak:-1400} ;;
        esac
    done
    set +f
    if [ -n "$tests" ] && [ "$files" -gt 0 ]; then
        most=$((most + 200)); more=$((100 * (files - 1)))
        if [ "$most" -lt 2500 ] && [ $((most + more)) -gt 2500 ]; then most=2500 more=0; elif [ "$most" -ge 2500 ]; then more=0; fi
        guess=$((most + more))
    fi
fi
need=${ONETEST_NEED:-$guess}
proc=${RS_ONETEST_PROC:-/proc}
at_front() {
    local t
    for t in "$queue"/*; do
        [ "$t" = "$ticket" ] && return 0
        kill -0 "${t##*.}" 2>/dev/null && return 1
        rm -f "$t"
    done
    return 0
}
available() {
    local name value _
    while read -r name value _; do
        if [ "$name" = MemAvailable: ]; then free=$((value / 1024)); return; fi
    done <"$proc/meminfo"
    free=0
}
# How many cores were idle over the last ten seconds or more, in $idle; 0 while nobody knows. What each waiting job saw is
# in $dir/cpu, so that not every one of them has to look for ten seconds first.
cores_idle() {
    local now=${EPOCHREALTIME/[.,]/} ticks at was then_at='' then_ticks rows=''
    read -r _ _ _ _ ticks _ <"$proc/stat"
    if [ -e "$dir/cpu" ]; then
        while read -r at was; do
            [ $((now - at)) -lt 30000000 ] || continue
            rows+="$at $was"$'\n'
            [ $((now - at)) -lt 10000000 ] || { then_at=$at then_ticks=$was; }
        done <"$dir/cpu"
    fi
    printf '%s%s %s\n' "$rows" "$now" "$ticks" >"$dir/cpu"
    # a hundred ticks a second
    if [ -n "$then_at" ]; then idle=$(((ticks - then_ticks) * 10000 / (now - then_at))); else idle=0; fi
}
# Under a lock: two that look at once would both count the same room. room <MB to leave> takes the room for this job if
# it is there. In $beside each job that runs is a file by its pid: when it started, its need, and the control group it runs
# in once it does; $dir/front holds the pid of the first of the queue. What a job has not taken yet of its need is not
# free, and one that started within ten seconds has a core that still looks idle.
room() {
    local leave=$1 f since his group now idle young=0 running=0 front='' waits='' his_need=0 held=''
    exec 7>>"$dir/beside.lock"
    flock -n 7 || return 1
    available
    cores_idle
    theirs=0
    { read -r front <"$dir/front"; } 2>/dev/null
    for f in "$beside"/*; do
        [ -e "$f" ] || continue
        if ! kill -0 "${f##*/}" 2>/dev/null; then rm -f "$f"; continue; fi
        since=0 his=0 group='' now=0
        { read -r since his; read -r group; } <"$f"
        theirs=$((theirs + his))
        [ "${f##*/}" = "$front" ] || running=$((running + 1))
        [ $((EPOCHSECONDS - since)) -ge 10 ] || young=$((young + 1))
        if [ -n "$group" ]; then { read -r now <"/sys/fs/cgroup$group/memory.current"; } 2>/dev/null; fi
        now=$((now / 1048576))
        [ "$now" -ge "$his" ] || free=$((free - his + now))
    done
    if [ -n "$at_front" ]; then
        [ $((free - need)) -ge "$leave" ] || return 1
        echo "$$" >"$dir/front"
    else
        # the first of the queue is not overtaken when there is room for it, nor after it has waited long
        { read -r waits his_need held <"$dir/waits"; } 2>/dev/null
        if [ -n "$waits" ] && [ "$waits" != "$$" ] && kill -0 "$waits" 2>/dev/null; then
            if [ -n "$held" ] || [ $((free - his_need)) -ge 3000 ]; then free=$((free - his_need)); fi
        fi
        [ $((free - need)) -ge "$leave" ] && [ "$running" -lt 4 ] || return 1
        [ "$running" -eq 0 ] || [ $((idle - young)) -ge 3 ] || return 1
    fi
    echo "$EPOCHSECONDS $need" >"$beside/$$"
}
patience=${RS_ONETEST_PATIENCE:-600}
front_since='' said=0 mine='' theirs=0
# The first of the queue, with its lock: takes its room, or says what it waits for.
front_room() {
    local waited leave=3000
    : "${front_since:=$EPOCHSECONDS}"
    waited=$((EPOCHSECONDS - front_since))
    [ "$waited" -lt "$patience" ] || leave=2000
    if room "$leave"; then return 0; fi
    # two thirds of the time others may pass, or a job too big for this machine would stop them all; and all of it when
    # the memory is with bots and servers, so that the end of the jobs beside would not make the room
    if [ $((waited % (patience * 3 / 2))) -ge "$patience" ] && [ $((free + theirs - need)) -ge 2000 ]; then mine=' held'; else mine=''; fi
    if [ $((EPOCHSECONDS - said)) -ge 60 ]; then
        said=$EPOCHSECONDS
        echo "onetest: $label is the first of the queue and waits for memory: $((free > 0 ? free : 0)) MB free, it needs $need and must leave $leave ($((waited / 60)) min so far)" >&2
    fi
    return 1
}
while :; do
    if [ -n "$ONETEST_FOR" ] && ! kill -0 "$ONETEST_FOR" 2>/dev/null; then exit 143; fi
    at_front=''
    if at_front; then
        at_front=1
        echo "$$ $need$mine" >"$dir/waits"
    fi
    if [ -n "$at_front" ] && flock -n 9; then
        if front_room; then exec 7>&-; stop_holding; break; fi
        # not kept while it waits: one with ONETEST_FIRST may come before it
        flock -u 9
    else
        at_front=''
        if room 3000; then exec 7>&-; stop_holding; break; fi
    fi
    exec 7>&-
    sleep 1
done
rm -f "$ticket"
# the disk may have filled while it waited
disk_room || exit 75
export RS_ONETEST_HELD=1
# Short of memory, the machine kills this before a bot (as lib/oom-scores.ts has it); a score only goes up.
{ [ "$(cat /proc/$$/oom_score_adj)" -ge 800 ] || echo 800 >/proc/$$/oom_score_adj; } 2>/dev/null
run=(nice "$@")
max=${ONETEST_MEMORY:-7000M}
if [ "$max" != none ]; then
    scope=(systemd-run --user --scope --quiet --collect --slice-inherit --expand-environment=no
        -p "MemoryMax=$max" -p MemorySwapMax=0 -p OOMPolicy=continue --)
    if "${scope[@]}" true 2>/dev/null; then
        # shellcheck disable=SC2016
        [ ! -e "$beside/$$" ] || run=(bash -c 'g=$(</proc/self/cgroup); echo "${g##*::}" >>"$0"; exec "$@"' "$beside/$$" "${run[@]}")
        run=("${scope[@]}" "${run[@]}")
    else
        echo "onetest: no memory limit, systemd-run with MemoryMax=$max does not work here" >&2
    fi
fi
if command -v kx-build-slot >/dev/null; then kx-build-slot --label "$label" -- "${run[@]}"; else "${run[@]}"; fi
exit
}
