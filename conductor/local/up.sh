#!/usr/bin/env bash
# Bring up the local stack (gateway :7780, engine :8888/:43594), building what's missing.
# Idempotent: anything already listening is left alone. Logs: conductor/runs/server/*.log
#
#   conductor/local/up.sh            # start
#   conductor/local/up.sh --rebuild  # re-pack content and rebuild the webclient first
#   conductor/local/up.sh --instance 1   # an isolated second stack (see below); stop it with down.sh --instance 1
#
#   conductor/local/up.sh --instance 6 --fast        # ... on a clock that runs as fast as the computer can
#
# --instance <n> (1..9) starts a separate stack for worker bots that must not share spots, shop
# stock or NPCs with the shared one: gateway 7780+n*10000, engine web 8888+n*10000 (from 6 on:
# +(n-5)*1000), management web+10, node 43594+n, its own player saves, sqlite database and logs in conductor/runs/server-<n>/.
# The shared stack's saves and database are never opened. Point a worker at it with
# `load.ts <worker> <source> --instance <n>`. Same flags and tick rate as the shared stack.
#
# --owner <name> claims the instance, so agents don't collide (claims.ts; down.sh removes the claim):
#   conductor/local/up.sh --instance auto --owner me   # the lowest of 1..9 that nobody claims and nothing answers on
#   conductor/local/up.sh --instance 3 --owner me      # refused if claimed by another, or answering with no claim
#   conductor/local/up.sh --list                       # instance, ports, up or down, owner
#   ... --owner me --dry-run                           # only say which instance it would take
#
# --fast [<n>] (with --instance): the real server's 400 ms tick on a virtual clock that all of the
# stack's processes, its clients and its runs share, at most <n> times real time (default: no limit).
# No tick is ever lost to a slow computer. Same start for a worker (load.ts, run-task.ts find the
# clock by themselves). See conductor/docs/fast-clock.md.
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)

REBUILD=false
INSTANCE=0
FAST=""
OWNER=""
DRY_RUN=false
LIST=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --rebuild) REBUILD=true ;;
    --instance) [[ $# -ge 2 ]] || { echo "--instance needs a value" >&2; exit 2; }; shift; INSTANCE="$1" ;;
    --instance=*) INSTANCE="${1#--instance=}" ;;
    --owner) [[ $# -ge 2 && -n "$2" ]] || { echo "--owner needs a value" >&2; exit 2; }; shift; OWNER="$1" ;;
    --owner=?*) OWNER="${1#--owner=}" ;;
    --dry-run) DRY_RUN=true ;;
    --list) LIST=true ;;
    --fast) FAST=max; if [[ "${2:-}" =~ ^[0-9.]+$ ]]; then FAST="$2"; shift; fi ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done
[[ "$DRY_RUN" == false || -n "$OWNER" ]] || { echo "--dry-run needs --owner" >&2; exit 2; }
[[ "$INSTANCE" != auto || -n "$OWNER" ]] || { echo "--instance auto needs --owner <name>" >&2; exit 2; }
CLAIMS="$ROOT/conductor/local/claims.ts"
CLAIM=""
if [[ "$LIST" == true || -n "$OWNER" ]]; then
  # claims.ts needs the root packages, which a new worktree lacks.
  [[ -d "$ROOT/node_modules" ]] || (cd "$ROOT" && bun install >&2)
fi
[[ "$LIST" == false ]] || exec bun "$CLAIMS" list
if [[ -n "$OWNER" ]]; then
  [[ -z "$FAST" || "$INSTANCE" != 0 ]] || { echo "--fast needs --instance <1..9>: the shared stack keeps real time" >&2; exit 2; }
  dry=()
  [[ "$DRY_RUN" == false ]] || dry=(--dry-run)
  taken=$(bun "$CLAIMS" take "$INSTANCE" "$OWNER" ${dry[@]+"${dry[@]}"})
  read -r INSTANCE CLAIM <<< "$taken"
  if [[ "$DRY_RUN" == true ]]; then echo "would take instance $INSTANCE for $OWNER"; exit 0; fi
  echo "instance $INSTANCE is claimed by $OWNER (stop it with: down.sh --instance $INSTANCE)"
fi
[[ "$INSTANCE" =~ ^[0-9]$ ]] || { echo "--instance must be 0..9, got '$INSTANCE'" >&2; exit 2; }
[[ -z "$FAST" || "$INSTANCE" != 0 ]] || { echo "--fast needs --instance <1..9>: the shared stack keeps real time" >&2; exit 2; }

OFFSET=$((INSTANCE <= 5 ? INSTANCE * 10000 : (INSTANCE - 5) * 1000)) # lib/instance.ts has the same scheme
GW_PORT=$((7780 + OFFSET))
WEB_PORT=$((8888 + OFFSET))
MGMT_PORT=$((WEB_PORT + 10))
NODE_PORT=$((43594 + INSTANCE))
HISCORES_PORT=$((8889 + OFFSET))
if [[ "$INSTANCE" == 0 ]]; then
  LOGS="$ROOT/conductor/runs/server"
  ENGINE_CWD="$ROOT/server/engine"
else
  LOGS="$ROOT/conductor/runs/server-$INSTANCE"
  ENGINE_CWD="$LOGS/engine"
fi
mkdir -p "$LOGS"

listening() { ss -ltn "sport = :$1" | grep -q LISTEN; }

# A start that fails with nothing left running gives back the claim it made.
release_failed_claim() {
  local code=$?
  if [[ $code -ne 0 && "$CLAIM" == new ]] && ! listening $GW_PORT && ! listening $WEB_PORT; then
    bun "$CLAIMS" release "$INSTANCE" || true
  fi
}
trap release_failed_claim EXIT

# Always install: a merge that bumps a dependency (e.g. the runescript compiler) otherwise leaves
# a stale node_modules that fails the content pack. A no-op install takes milliseconds.
(cd "$ROOT" && bun install)
for d in gateway webclient engine; do
  (cd "$ROOT/server/$d" && bun install)
done
if [[ "$REBUILD" == true || ! -d "$ROOT/server/webclient/out/bot" ]]; then
  echo "building webclient..."
  (cd "$ROOT/server/webclient" && bun run build) > "$LOGS/webclient-build.log" 2>&1
fi
if [[ "$REBUILD" == true || ! -d "$ROOT/server/engine/data/pack" ]]; then
  echo "packing content..."
  (cd "$ROOT/server/engine" && BUILD_VERIFY=false bun run build) > "$LOGS/engine-build.log" 2>&1
fi

if [[ "$INSTANCE" != 0 ]]; then
  # The engine reads its content and writes its saves and database relative to its working directory,
  # and the engine has no setting for them. So an instance runs in a directory of its own: links to
  # what it needs from server/engine, except data/players and db.sqlite, which are its own.
  mkdir -p "$ENGINE_CWD/data/players"
  # An allowlist, not everything: the engine's test/ would otherwise be found by `bun test conductor`,
  # and a directory the shared engine creates at runtime (logs/) would be shared.
  for n in src prisma public view tools node_modules package.json tsconfig.json bun.lock; do
    [[ -e "$ROOT/server/engine/$n" ]] && ln -sfn "$ROOT/server/engine/$n" "$ENGINE_CWD/$n"
  done
  # The engine also reads ../content (map files, scripts) and ../webclient/out relative to its working
  # directory, i.e. from $LOGS. Without the content link it starts with an empty world: no collision,
  # so every walk is "Stuck" and doors never open. Replace an empty directory a previous start left.
  [[ -d "$LOGS/content" && ! -L "$LOGS/content" ]] && rm -rf "$LOGS/content"
  ln -sfn "$ROOT/server/content" "$LOGS/content"
  mkdir -p "$LOGS/webclient"
  ln -sfn "$ROOT/server/webclient/out" "$LOGS/webclient/out"
  for f in "$ROOT"/server/engine/data/*; do
    n=$(basename "$f")
    [[ "$n" != players && "$n" != market.sqlite* ]] && ln -sfn "$f" "$ENGINE_CWD/data/$n"
  done
fi
bun "$ROOT/conductor/local/migrate-sqlite.ts" "$ENGINE_CWD"

# On a virtual clock the engine and gateway run with a preload that replaces their time; their code is the same.
BUN_RUN=(bun run)
if [[ -n "$FAST" ]] && ! listening $WEB_PORT && ! listening $GW_PORT; then
  FAST_CLOCK=$(bun "$ROOT/conductor/local/clock/clock.ts" make "$INSTANCE" --speed "$FAST")
  # The tick stays the real server's. The web worker thread would carry game packets the clock cannot count.
  export FAST_CLOCK NODE_TICKRATE=400 WEB_TRANSPORT_WORKER=false
  BUN_RUN=(bun --preload "$ROOT/conductor/local/clock/preload.ts")
elif [[ -n "$FAST" ]]; then
  echo "instance $INSTANCE is already running: stop it first (down.sh --instance $INSTANCE), --fast needs a fresh start" >&2
  exit 1
elif [[ "$INSTANCE" != 0 && -e "/dev/shm/rs-sdk-clock-$INSTANCE" ]] && ! { listening $WEB_PORT && listening $GW_PORT; } &&
  bun "$ROOT/conductor/local/clock/clock.ts" live "$INSTANCE"; then
  echo "instance $INSTANCE is a fast stack with one half gone: stop it first (down.sh --instance $INSTANCE)" >&2
  exit 1
fi

if listening $GW_PORT; then echo "gateway already up"; else
  (cd "$ROOT/server/gateway" && CLOCK_ROLE=gateway AGENT_PORT=$GW_PORT WEB_MANAGEMENT_PORT=$MGMT_PORT nohup "${BUN_RUN[@]}" gateway.ts > "$LOGS/gateway.log" 2>&1 &)
  echo "gateway starting (log: $LOGS/gateway.log)"
fi
if listening $WEB_PORT; then echo "engine already up"; else
  # The Grand Exchange is off locally so that .sav files are the only save store: while the GE
  # database (GE_DATABASE, default data/market.sqlite) exists the engine loads a player from its
  # checkpoint row instead of the .sav, which would undo save.ts restores.
  # See conductor/docs/parallel-bots.md.
  market="${GE_DATABASE:-data/market.sqlite}"
  [[ "$market" = /* ]] || market="$ENGINE_CWD/$market"
  if [[ -e "$market" ]]; then
    echo "refusing to start the engine: $market exists and would override .sav files." >&2
    echo "retire it (engine down): for f in $market{,-wal,-shm}; do [ -e \"\$f\" ] && mv \"\$f\" \"\$f.retired\"; done" >&2
    exit 1
  fi
  # SAVE_ENDPOINTS: GET /save and POST /kick on the management port, for save.ts and load.ts.
  # WORLD_FEED: ws://localhost:8888/worldfeed, the read-only live world the plan viewer's 3D panel
  # (rs-world) streams. See conductor/docs/plan-view.md.
  # NODE_TICKRATE: the engine's tick length in ms. The user chose 2x speed locally on 2026-12-20 (200);
  # upstream runs 400, so every conductor figure is kept in 400 ms game time and each run logs `tickMs`
  # (conductor/lib/tick-rate.ts measures it from the gateway's /status). Override: NODE_TICKRATE=400 up.sh.
  # BUILD_LIVE_RELOAD=false: by default the engine watches server/content and reloads it into the running
  # world, so a merge or checkout in this folder leaves new scripts on old engine code (2026-12-23).
  # Rebuild and restart to take new content.
  (cd "$ENGINE_CWD" && CLOCK_ROLE=engine AGENT_PORT=$GW_PORT GATEWAY_URL="http://localhost:$GW_PORT" WEB_PORT=$WEB_PORT WEB_MANAGEMENT_PORT=$MGMT_PORT NODE_PORT=$NODE_PORT HISCORES_WEB_PORT=$HISCORES_PORT NODE_TICKRATE="${NODE_TICKRATE:-200}" GE_ENABLED=false SAVE_ENDPOINTS=true WORLD_FEED=true BUILD_LIVE_RELOAD=false nohup "${BUN_RUN[@]}" src/app.ts > "$LOGS/engine.log" 2>&1 &)
  echo "engine starting (log: $LOGS/engine.log)"
fi

for _ in $(seq 1 90); do
  listening $GW_PORT && listening $WEB_PORT && break
  sleep 1
done
if listening $GW_PORT && listening $WEB_PORT; then
  echo "up: game http://localhost:$WEB_PORT  gateway ws://localhost:$GW_PORT  world feed ws://localhost:$WEB_PORT/worldfeed  management http://localhost:$MGMT_PORT"
else
  echo "stack did not come up; see $LOGS" >&2
  exit 1
fi
