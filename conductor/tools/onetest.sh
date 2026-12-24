#!/usr/bin/env bash
# Tests, type checks and replays, as many at a time as this machine has room for. A job waits in one queue, first come,
# first served, and the first of it starts whatever the memory, but one that needs 3 GB or more, which stands in no queue
# and waits for its room; ONETEST_FIRST=1 goes to the front: only for a check that
# holds up a landing. Any job, first or not, starts beside the queue as soon as what it needs (ONETEST_NEED, in MB; a
# guess without it) leaves 3 GB available, at most four together, and a
# second one only with 3 cores idle over the last ten seconds.
# Not for rehearsals or bots (about 1 GB each). Use: onetest.sh <label> <command...>; a check: check.ts, which queues
# by itself. Never wrap it in a timeout: that loses the place.
# One queue for every checkout, older copies of this script too, so its folder is in a fixed place. Inside a command that
# holds it, or a build slot (taken after the queue, never before), it runs at once. ONETEST_FOR=<pid>: with that process
# gone the wait ends.
# All that the command starts may take ONETEST_MEMORY together (a systemd size, `none` for no limit): over it the kernel
# kills the biggest of its processes. No limit where systemd-run does not work.
# In braces: bash reads a script as it goes, and an edit of this file would break those that wait in it.
{
label=$1; shift
# Said to the command either way: a check.ts that is not told it has its turn would queue itself again and again.
if [ -n "$RS_ONETEST_HELD" ] || [ -n "$KX_BUILD_SLOT_HELD" ]; then RS_ONETEST_HELD=1 exec "$@"; fi
dir=${RS_ONETEST_DIR:-${XDG_RUNTIME_DIR:-/tmp}/rs-onetest}
queue="$dir/onetest.queue"; mkdir -p "$queue"
exec 9>>"$dir/onetest.lock"
ticket="$queue/$([ -n "$ONETEST_FIRST" ] && echo 0 || echo 1)-$(date +%s%N).$$"
beside="$dir/beside"; mkdir -p "$beside"
trap 'rm -f "$ticket" "$beside/$$"' EXIT
case "$*" in *typecheck.ts*) guess=1700 ;; *) guess=2500 ;; esac
need=${ONETEST_NEED:-$guess}
proc=${RS_ONETEST_PROC:-/proc}
[ "$need" -ge 3000 ] || echo "$label" >"$ticket"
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
# Under a lock: two that look at once would both count the same room. In $beside each job is a file by its pid: when it
# started, its need, and the control group it runs in once it does. What it has not taken yet of its need is not free, and
# one that started within ten seconds has a core that still looks idle.
room_beside() {
    local f since his group now idle young=0 running=0
    exec 7>>"$dir/beside.lock"
    flock -n 7 || return 1
    available
    cores_idle
    for f in "$beside"/*; do
        [ -e "$f" ] || continue
        if ! kill -0 "${f##*/}" 2>/dev/null; then rm -f "$f"; continue; fi
        running=$((running + 1)) since=0 his=0 group='' now=0
        { read -r since his; read -r group; } <"$f"
        [ $((EPOCHSECONDS - since)) -ge 10 ] || young=$((young + 1))
        if [ -n "$group" ]; then { read -r now <"/sys/fs/cgroup$group/memory.current"; } 2>/dev/null; fi
        now=$((now / 1048576))
        [ "$now" -ge "$his" ] || free=$((free - his + now))
    done
    [ $((free - need)) -ge 3000 ] && [ "$running" -lt 4 ] || return 1
    [ "$running" -eq 0 ] || [ $((idle - young)) -ge 3 ] || return 1
    echo "$EPOCHSECONDS $need" >"$beside/$$"
}
while :; do
    if [ -n "$ONETEST_FOR" ] && ! kill -0 "$ONETEST_FOR" 2>/dev/null; then exit 143; fi
    if [ "$need" -lt 3000 ] && at_front && flock -n 9; then break; fi
    if room_beside; then exec 7>&-; break; fi
    exec 7>&-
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
