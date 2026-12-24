#!/bin/sh
# Keeps a run's gateway and supervisor alive, inside the unit tools/run-host.ts starts it in. Not for use by hand.
#   run-host.sh <bot> <bun> <gateway port> <--looked or ''> <supervise.ts arguments>...
# It stays this small because it is the one process here that nothing starts again (but the check, a minute later).
bot=$1 bun=$2 port=$3 looked=$4
shift 4
root=$(cd "$(dirname "$0")/../.." && pwd)
dir=$root/conductor/runs/$bot
log=$dir/supervise.log
say() { printf '%s host: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$*" >> "$log"; }

# short of memory, the kernel ends one of these before the bot that is to live; all it starts has the same score
if printf '%s' "$bot" | grep -qiE '^uberbot[0-9]+$'; then echo 300 > /proc/$$/oom_score_adj; fi

(
    cd "$root/server/gateway" || exit
    while :; do
        # the management address is off on purpose: the default is a local engine's, which knows nothing of this account
        AGENT_PORT=$port GATEWAY_HOSTNAME=127.0.0.1 ENGINE_MANAGEMENT_URL=http://127.0.0.1:1 \
            "$bun" gateway.ts >> "$dir/gateway.log" 2>&1 < /dev/null
        say "the gateway ended (exit $?): starting it again"
        sleep 1
    done
) &

echo $$ > "$dir/host.pid"
cd "$root" || exit
pause=5
# asked to stop: also while no supervisor ran
while [ ! -e "$dir/host.stop" ]; do
    from=$(($(wc -c < "$log" 2> /dev/null || echo 0) + 1))
    began=$(date +%s)
    # `--looked` is for the first start alone
    RS_RUN_HOST=1 "$bun" conductor/tools/supervise.ts "$@" ${looked:+"$looked"} >> "$dir/supervisor.out" 2>&1 < /dev/null
    code=$?
    looked=
    [ -e "$dir/host.stop" ] && exit
    # ended for good by its own word (lib/run-alarm.ts OVER): the check ends the unit
    tail -c "+$from" "$log" | grep -qE '^[^ ]+ (route complete|stopped for good \(|route stopped at its --until)' && exit
    # one that dies again and again waits longer each time: each start can be a login
    lived=$(($(date +%s) - began))
    if [ $lived -ge 600 ]; then pause=5; elif [ $lived -ge 60 ] && [ $pause -gt 60 ]; then pause=60; fi
    say "the supervisor ended (exit $code): starting it again in ${pause}s"
    sleep $pause
    pause=$((pause * 2))
    [ $pause -gt 600 ] && pause=600
done
