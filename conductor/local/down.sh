#!/usr/bin/env bash
# Stop one isolated instance started by `up.sh --instance <n>`: only the processes listening on that
# instance's gateway, web and management ports. Its saves and database stay in
# conductor/runs/server-<n>/ for the next up. The shared stack (instance 0) is never touched.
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
[[ "$INSTANCE" =~ ^[1-5]$ ]] || { echo "usage: down.sh --instance <1..5> (the shared stack is not stopped from here)" >&2; exit 2; }

WEB=$((8888 + INSTANCE * 10000))
PORTS=($((7780 + INSTANCE * 10000)) "$WEB" $((WEB + 10)) $((8889 + INSTANCE * 10000)) $((43594 + INSTANCE)))
pids=()
for port in "${PORTS[@]}"; do
  while read -r pid; do
    [[ -n "$pid" ]] && pids+=("$pid")
  done < <(ss -ltnpH "sport = :$port" | grep -o 'pid=[0-9]*' | cut -d= -f2)
done
if [[ ${#pids[@]} -eq 0 ]]; then echo "instance $INSTANCE is not running"; exit 0; fi
uniq_pids=($(printf '%s\n' "${pids[@]}" | sort -u))
kill "${uniq_pids[@]}" 2>/dev/null || true
for _ in $(seq 1 20); do
  alive=false
  for pid in "${uniq_pids[@]}"; do kill -0 "$pid" 2>/dev/null && alive=true; done
  [[ "$alive" == false ]] && break
  sleep 0.5
done
for pid in "${uniq_pids[@]}"; do kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null || true; done
echo "instance $INSTANCE stopped (pids ${uniq_pids[*]})"
