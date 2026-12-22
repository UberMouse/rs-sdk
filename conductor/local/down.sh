#!/usr/bin/env bash
# Stop one isolated instance started by `up.sh --instance <n>`: only the processes listening on that
# instance's gateway, web and management ports (and a fast stack's clients). Its saves and database stay in
# conductor/runs/server-<n>/ for the next up; a claim on the instance (up.sh --owner) is removed. The shared stack (instance 0) is never touched.
#
#   conductor/local/down.sh --instance 1
set -euo pipefail
INSTANCE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --instance) [[ $# -ge 2 ]] || { echo "--instance needs a value" >&2; exit 2; }; shift; INSTANCE="$1" ;;
    --instance=*) INSTANCE="${1#--instance=}" ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done
[[ "$INSTANCE" =~ ^[1-9]$ ]] || { echo "usage: down.sh --instance <1..9> (the shared stack is not stopped from here)" >&2; exit 2; }

OFFSET=$((INSTANCE <= 5 ? INSTANCE * 10000 : (INSTANCE - 5) * 1000)) # as in up.sh
WEB=$((8888 + OFFSET))
PORTS=($((7780 + OFFSET)) "$WEB" $((WEB + 10)) $((8889 + OFFSET)) $((43594 + INSTANCE)))
pids=()
for port in "${PORTS[@]}"; do
  while read -r pid; do
    [[ -n "$pid" ]] && pids+=("$pid")
  done < <(ss -ltnpH "sport = :$port" | grep -o 'pid=[0-9]*' | cut -d= -f2)
done
# On a fast stack (up.sh --fast) the engine needs game ticks to log its players out and save them, and with no run on
# it gets none; `clock.ts shutdown` gives them until it has exited, then ends the frozen clients.
CLOCK=("$(dirname "${BASH_SOURCE[0]}")/clock/clock.ts" shutdown "$INSTANCE")
fast=false
[[ -e "/dev/shm/rs-sdk-clock-$INSTANCE" ]] && fast=true
release_claim() {
  bun "$(dirname "${BASH_SOURCE[0]}")/claims.ts" release "$INSTANCE" ||
    echo "could not remove the claim on instance $INSTANCE" >&2
}
if [[ ${#pids[@]} -eq 0 ]]; then
  [[ "$fast" == true ]] && bun "${CLOCK[@]}"
  release_claim
  echo "instance $INSTANCE is not running"
  exit 0
fi
uniq_pids=($(printf '%s\n' "${pids[@]}" | sort -u))
clock_pid=""
if [[ "$fast" == true ]]; then bun "${CLOCK[@]}" & clock_pid=$!; fi
kill "${uniq_pids[@]}" 2>/dev/null || true
for _ in $(seq 1 20); do
  alive=false
  for pid in "${uniq_pids[@]}"; do kill -0 "$pid" 2>/dev/null && alive=true; done
  [[ "$alive" == false ]] && break
  sleep 0.5
done
for pid in "${uniq_pids[@]}"; do kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null || true; done
if [[ -n "$clock_pid" ]] && ! wait "$clock_pid"; then
  echo "clock.ts shutdown failed: players who were logged in may not be saved" >&2
fi
release_claim
echo "instance $INSTANCE stopped (pids ${uniq_pids[*]})"
