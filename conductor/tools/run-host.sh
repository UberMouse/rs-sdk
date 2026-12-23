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

cd "$root" || exit
while :; do
    from=$(($(wc -c < "$log" 2> /dev/null || echo 0) + 1))
    if [ -n "$looked" ]; then
        "$bun" conductor/tools/supervise.ts "$@" "$looked" >> "$dir/supervisor.out" 2>&1 < /dev/null
    else
        "$bun" conductor/tools/supervise.ts "$@" >> "$dir/supervisor.out" 2>&1 < /dev/null
    fi
    code=$?
    looked=
    # asked to stop, or ended for good by its own word (lib/run-alarm.ts OVER): the check ends the unit
    [ -e "$dir/host.stop" ] && exit
    tail -c "+$from" "$log" | grep -qE '^[^ ]+ (route complete|stopped for good \(|route stopped at its --until)' && exit
    say "the supervisor ended (exit $code): starting it again"
    sleep 5
done
