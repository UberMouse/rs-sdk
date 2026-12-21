#!/usr/bin/env bash
# The shadow lookahead (conductor/docs/route-runner-design.md, section B): brings up the shadow's isolated instance at
# the shadow tick and runs the driver, conductor/tools/shadow.ts, in the foreground.
#
#   conductor/local/shadow.sh <main> <shadow> <route> --journal <abs path> [more tools/shadow.ts flags]
#
#   SHADOW_TICK_MS  the instance's NODE_TICKRATE when this starts it (default 100: lib/shadow.ts SHADOW_TICK_MS, which a
#                   unit test holds equal to the default below)
#   SHADOW_INSTANCE the instance (default 5, reserved for the shadow; 1..4 belong to workers and need
#                   SHADOW_ALLOW_INSTANCE=1). The instance is this script's to choose: an --instance among the
#                   tools/shadow.ts flags is refused, so the driver always loads onto the instance brought up here.
#
# The instance starts detached (setsid -f), so a killed caller does not take it down; one already up is left as it is,
# at the tick it was started with (conductor/local/down.sh --instance 5 first to change it). Everything runs under
# nice -n 10, the driver and what it spawns (the shadow's lite client via load.ts, its run-task) as well as the
# instance, so the main bots win a contended core. The driver holds at its next boundary while the 1-minute loadavg is
# over 14 (lib/shadow.ts loadPaused; --max-load to change it). Stop: SIGTERM the driver (its running leg prints its
# RESULT first), then down.sh --instance 5.
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
TICK=${SHADOW_TICK_MS:-100}
INSTANCE=${SHADOW_INSTANCE:-5}

if [[ $# -lt 3 ]]; then
  echo "usage: conductor/local/shadow.sh <main> <shadow> <route> --journal <abs path> [tools/shadow.ts flags]" >&2
  exit 2
fi
MAIN=$1 SHADOW=$2 ROUTE=$3
shift 3
ALLOW=()
if [[ "$INSTANCE" != 5 ]]; then
  if [[ ! "$INSTANCE" =~ ^[1-4]$ || "${SHADOW_ALLOW_INSTANCE:-}" != 1 ]]; then
    echo "shadow: SHADOW_INSTANCE=$INSTANCE: the shadow runs on instance 5 (1..4 only with SHADOW_ALLOW_INSTANCE=1)" >&2
    exit 2
  fi
  ALLOW=(--allow-instance)
fi
for a in "$@"; do
  case "$a" in
    --instance|--instance=*|--allow-instance) echo "shadow: set the instance with SHADOW_INSTANCE, not $a" >&2; exit 2 ;;
  esac
done

GW_PORT=$((7780 + INSTANCE * 10000))
WEB_PORT=$((8888 + INSTANCE * 10000))
listening() { ss -ltn "sport = :$1" | grep -q LISTEN; }

if listening "$GW_PORT" && listening "$WEB_PORT"; then
  echo "shadow: instance $INSTANCE already up (at the tick it was started with)"
else
  LOGS="$ROOT/conductor/runs/server-$INSTANCE"
  mkdir -p "$LOGS"
  echo "shadow: starting instance $INSTANCE at NODE_TICKRATE=$TICK (log: $LOGS/shadow-up.log)"
  NODE_TICKRATE=$TICK setsid -f nice -n 10 bash "$ROOT/conductor/local/up.sh" --instance "$INSTANCE" > "$LOGS/shadow-up.log" 2>&1
  # up.sh waits up to 90 s itself; detached, its wait is not ours
  for _ in $(seq 1 120); do
    listening "$GW_PORT" && listening "$WEB_PORT" && break
    sleep 1
  done
  if ! (listening "$GW_PORT" && listening "$WEB_PORT"); then
    echo "shadow: instance $INSTANCE did not come up; see $LOGS" >&2
    exit 1
  fi
fi

cd "$ROOT"
exec nice -n 10 bun conductor/tools/shadow.ts "$MAIN" "$SHADOW" --route "$ROUTE" --instance "$INSTANCE" "${ALLOW[@]}" "$@"
