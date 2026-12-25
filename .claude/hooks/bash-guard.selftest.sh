#!/usr/bin/env bash
# Table test for bash-guard.sh. The hook sees every Bash call of every session in this repo, so what must pass matters
# more than what must be refused: that table is the longer one.
#
# Usage: .claude/hooks/bash-guard.selftest.sh   (exit 0 = all rows pass; `-v` names each row)

set -u
HOOK="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/bash-guard.sh"
WORK=$(mktemp -d)
export RS_BASH_GUARD_DIR="$WORK/records" CLAUDE_PID=$$
fail=0 rows=0 verbose=${1:-}
children=()
cleanup() { [[ ${#children[@]} -eq 0 ]] || kill "${children[@]}" 2>/dev/null; rm -rf "$WORK"; }
trap cleanup EXIT

# A checkout with tests of its own, so that counts do not move with the real ones.
R="$WORK/repo"
mkdir -p "$R/conductor/tools" "$R/conductor/test/plans" "$R/conductor/test/pair" "$R/conductor/test/lib" "$R/sdk/test" "$WORK/elsewhere"
touch "$R/conductor/tools/onetest.sh" "$R/conductor/test/plans.test.ts" "$R/conductor/test/lib/walk.test.ts" \
  "$R/conductor/test/plans/"{a,b,c,d}.test.ts "$R/conductor/test/plans/helper.ts" "$R/conductor/test/pair/"{one,two}.test.ts \
  "$R/sdk/test/"{x,y,z}.test.ts "$WORK/elsewhere/"{a,b,c}.test.ts
git -C "$R" init -q && git -C "$R" add -A

payload() { # <command> [cwd] [agent] [session]
  jq -n --arg c "$1" --arg d "${2:-$R}" --arg a "${3:-}" --arg s "${4:-s1}" \
    '{session_id: $s, transcript_path: "/x.jsonl", cwd: $d, hook_event_name: "PreToolUse", tool_name: "Bash",
      tool_input: {command: $c, description: "d"}, tool_use_id: "t"} + (if $a == "" then {} else {agent_id: $a, agent_type: "claude"} end)'
}
report() { # <ok 0|1> <name> <output>
  rows=$((rows + 1))
  if (($1)); then [[ "$verbose" == -v ]] && printf 'ok   %s\n' "$2"
  else printf 'FAIL %s\n     got: %s\n' "$2" "${3:-nothing}"; fail=1; fi
  return 0
}
# passes <command> [cwd] [agent] [session]: no output, exit 0.
passes() {
  local out rc
  out=$(payload "$@" | "$HOOK" 2>&1); rc=$?
  report "$([[ -z $out && $rc -eq 0 ]] && echo 1 || echo 0)" "passes: ${1//$'\n'/⏎}" "rc=$rc $out"
}
# refused <what the message must name> <command> [cwd] [agent] [session]
refused() {
  local want=$1 out rc; shift
  out=$(payload "$@" | "$HOOK" 2>&1); rc=$?
  report "$([[ $rc -eq 0 ]] && jq -e --arg w "$want" '.hookSpecificOutput | .hookEventName == "PreToolUse" and .permissionDecision == "deny"
    and (.permissionDecisionReason | contains($w))' <<<"$out" >/dev/null 2>&1 && echo 1 || echo 0)" "refused: ${1//$'\n'/⏎}" "rc=$rc $out"
}
TYPES='onetest.sh typecheck bun conductor/tools/typecheck.ts'
TESTS='onetest.sh <label> bun test'
WAIT='TaskStop'

# --- pass: the right way, and text that only mentions a command ---
passes 'conductor/tools/onetest.sh typecheck bun conductor/tools/typecheck.ts'
passes 'cd conductor && ./tools/onetest.sh t bunx tsc --noEmit -p .'
passes "ONETEST_NEED=1500 conductor/tools/onetest.sh t bash -c 'node_modules/typescript7/bin/tsc --noEmit -p tsconfig.verify.json 2>&1 | head -30'"
passes 'O=conductor/tools/onetest.sh; $O t bunx tsc --noEmit'
passes 'bash conductor/tools/onetest.sh t bun test conductor/test/plans'
passes 'conductor/tools/onetest.sh t bun test conductor/test/plans/a.test.ts conductor/test/plans/b.test.ts conductor/test/plans/c.test.ts 2>&1 | tail -4'
passes 'setsid -f conductor/tools/onetest.sh t bun test conductor > /tmp/out 2>&1'
passes 'bun conductor/tools/check.ts HEAD'
passes 'bun conductor/tools/check.ts . --files conductor/test/plans/a.test.ts conductor/test/plans/b.test.ts conductor/test/plans/c.test.ts'
passes 'nice kx-build-slot --label tsc -- bun conductor/tools/typecheck.ts 2>&1 | tail -20'
passes 'git commit -m "fix: bare tsc is refused; bun test a b c too"'
passes "git commit -q -F - <<'EOF'
fix(hooks): don't run
tsc --noEmit
bun test conductor/test/plans
EOF"
passes 'git commit -m "$(cat <<'\''EOF'\''
don'\''t run (these
tsc --noEmit
bun test conductor
EOF
)"'
passes "cat > /tmp/x.sh <<E
#!/usr/bin/env bash
bunx tsc --noEmit && bun test conductor
while pgrep -f y; do sleep 60; done
E
chmod +x /tmp/x.sh"
passes "cat <<-X
	tsc
	X
echo after"
passes "python3 - <<'E'
import subprocess
subprocess.run(['bunx','tsc'])  # it's (unbalanced
E"
passes 'echo tsc; echo "bun test conductor"; printf "%s\n" "sleep 100"'
passes 'grep -rn tsc package.json conductor/tools | head'
passes 'grep -n "bun test conductor\|tsc --noEmit" CLAUDE.md'
passes 'rg "bun test a b c" .claude'
passes "awk '/tsc/ {print}' log.txt; sed -n 's/tsc/x/p' f"
passes 'man tsc; which tsc; command -v tsc; type tsc; ls -la node_modules/.bin/tsc'
passes 'cat /tmp/scratch/tsc.txt; tail -3 out/tsc/log; rm -f /tmp/tsc'
passes 'pgrep -af tsc; pkill -f "tsc --noEmit"; ps aux | grep tsc | grep -v grep'
passes 'echo hi # tsc --noEmit; bun test conductor'
passes "# don't: tsc
echo hi"
passes 'bunx tsc --version >/dev/null 2>&1 && echo there'
passes 'tsc --help; npx tsc -v'
passes 'tsc=1; TSC="bunx tsc"; echo $tsc'
passes 'bunx tsc-watch --help; bun run typecheck'
passes '[ -x node_modules/.bin/tsc ] && echo installed'
passes '[[ -e a && tsc != b || ( c > d ) ]] && echo x'
passes 'for t in tsc tsserver; do ls node_modules/.bin/$t; done'
passes 'plannotator inbox swarm say "Ran tsc; bun test conductor is green (sleep 60 between)" --as X'
passes 'x=(tsc "bun test conductor" $(ls)); echo ${#x}'
passes 'ssh host tsc; docker run image tsc'
passes 'trap "tsc" EXIT'

# --- pass: not understood, so not judged ---
passes 'case $x in tsc) echo a ;; *) tsc ;; esac'
passes 'check() { tsc; }; check'
passes 'ls conductor/*(N) && tsc'
passes "echo 'never closed; tsc"
passes 'echo "$(tsc"'
passes 'cat <<E
tsc'
passes 'cd "$SOMEWHERE" && bunx tsc --noEmit'
passes '$RUN tsc'
passes 'find . -name "*.test.ts" | xargs bun test'

# --- pass: outside a checkout of this repo, where the queue is not ---
passes 'bunx tsc --noEmit' "$WORK/elsewhere"
passes "cd $WORK/elsewhere && bunx tsc && bun test"
passes "(cd $WORK/elsewhere; bun test a.test.ts b.test.ts c.test.ts)"
passes 'tsc' /no/such/folder

passes "bun test --cwd $WORK/elsewhere"
passes "bun test --cwd=$WORK/elsewhere a.test.ts b.test.ts c.test.ts"
passes 'bun test --cwd "$SOMEWHERE" conductor'
passes "bunx tsc --noEmit -p $WORK/elsewhere"
passes "S=$WORK/elsewhere; bunx tsc --noEmit --module esnext \$S/a.test.ts \$S/b.test.ts"
passes "bunx tsc -p $WORK/elsewhere/tsconfig.json; bunx tsc $WORK/elsewhere/*.ts"
passes 'bunx tsc --noEmit -p $S; bunx tsc --noEmit $S/a.ts; bunx tsc --noEmit $FLAGS'

# --- pass: one or two test files, or a number nobody knows ---
passes 'bun test conductor/test/plans.test.ts'
passes 'bun test conductor/test/plans/a.test.ts conductor/test/plans/b.test.ts 2>&1 | grep -E "pass$|fail$|^\+|^-  " | head'
passes 'timeout 170 nice -n 15 bun test --timeout 60000 ./conductor/test/plans/a.test.ts -t "a b c d" > /tmp/t 2>&1; tail -4 /tmp/t'
passes 'bun test conductor/test/pair'
passes 'bun test ./conductor/test/pair/ conductor/test/pair/one.test.ts'
passes 'cd conductor && bun test test/pair test/pair/two.test.ts'
passes 'bun test walk.test'
passes 'bun test conductor/test/plans/a.test.ts conductor/test/plans/a.test.ts ./conductor/test/plans/a.test.ts conductor/test/plans/b.test.ts'
passes 'bun test ./conductor/test/plans/{a,b}.test.ts'
passes 'bun test conductor/test/pair/*.test.ts'
passes 'bun test conductor/test/*.test.ts'
passes "bun test $WORK/*/*.test.ts ../*/*.test.ts"
passes 'for t in a b c d; do bun test conductor/test/plans/$t.test.ts; done'
passes 'bun test $files; bun test "${f[@]}"; bun test $(git diff --name-only | grep test)'
passes 'bun test conductor/test/plans/a.test.ts; bun test conductor/test/plans/b.test.ts; bun test conductor/test/plans/c.test.ts'
passes 'bun test --changed; bun test --help; bun test conductor --shard=1/90'
passes 'bun test conductor/test/nothing-here'
passes 'bun run test:integration smoke/stall.itest'
passes 'test -f a && test -f b && bun run x a.test.ts b.test.ts c.test.ts'

# --- refused: tsc ---
refused "$TYPES" 'bunx tsc --noEmit -p conductor 2>&1 | head -20'
refused "$TYPES" 'tsc'
refused "$TYPES" "cd $R && bunx tsc --noEmit -p tsconfig.verify.json" "$WORK/elsewhere"
refused "$TYPES" "W=$R; cd \"\$W/conductor\" || exit 1; bunx tsc --noEmit -p ." /tmp
refused "$TYPES" 'bun install && nice -n 15 ./node_modules/.bin/tsc -p . > /tmp/tsc.txt; cut -c1-160 /tmp/tsc.txt'
refused "$TYPES" 'kx-build-slot --label t -- bun x tsc --noEmit'
refused "$TYPES" "timeout 120 bash -c 'cd conductor && npx tsc --noEmit'"
refused "$TYPES" 'if ! out=$(bunx tsc --noEmit 2>&1); then echo "$out"; fi'
refused "$TYPES" "cat > a.ts <<'E'
it's (text
E
bunx tsc --noEmit"

refused "$TYPES" "bunx tsc --noEmit --skipLibCheck --outDir \$O $WORK/elsewhere/a.test.ts conductor/test/plans/a.test.ts"
refused "$TYPES" "bunx tsc -p $R/conductor/tsconfig.json"
refused "$TYPES" 'bunx tsc --noEmit conductor/test/*.ts'

# --- refused: more than two test files ---
refused "$TESTS" 'bun test --cwd conductor test/plans'
refused "$TESTS" "bun test $R/conductor/test/plans/?.test.ts"
refused "$TESTS" 'bun test conductor/test/plans/a.test.ts conductor/test/plans/b.test.ts conductor/test/plans.test.ts 2>&1 | tail -4'
refused "$TESTS" 'bun test conductor/test/plans'
refused "$TESTS" 'cd conductor && timeout 110 nice bun test --timeout 60000 ./test/plans/'
refused "$TESTS" 'bun test'
refused "$TESTS" 'bun test -t "one name"'
refused "$TESTS" 'bun test sdk/test $more'
refused "$TESTS" 'bun test ./conductor/test/plans/{a,b,c}.test.ts'
refused "$TESTS" 'bun test conductor/test/plans/*.test.ts'
refused "$TESTS" 'kx-build-slot --label x -- bun test conductor > /tmp/suite.log 2>&1'

# --- waits ---
# A shell as Claude Code starts it, a child of this process; prints nothing, its pid in $shell.
start() {
  local quoted=${1//\'/\'\"\'\"\'}
  bash -c "true && eval '$quoted' < /dev/null && pwd -P >| /dev/null" >/dev/null 2>&1 &
  shell=$!; children+=("$shell")
  local i; for i in 1 2 3 4 5 6 7 8 9 10; do sleep 0.05; [[ -n $(pgrep -P "$shell") ]] && return; done
}
stop() { pkill -P "$shell" 2>/dev/null; kill "$shell" 2>/dev/null; wait "$shell" 2>/dev/null; }
LOOP="until grep -q 'it''s done' /no/file 2>/dev/null; do sleep 2; done; echo \"over\""

passes 'sleep 100'                    # let through, but it never began
sleep 1.6
passes 'sleep 101'
rm -rf "$RS_BASH_GUARD_DIR"

passes "$LOOP" "$R" agentA; start "$LOOP"
refused "$WAIT" 'sleep 60; tail -3 /tmp/log' "$R" agentA
refused 'Nothing of this command has run' 'git push; sleep 45' "$R" agentA
refused "$WAIT" 'for i in {1..31}; do curl -sf localhost && break; sleep 2; done' "$R" agentA
refused "$WAIT" 'for i in $(seq 1 34); do if grep -q x /tmp/log; then break; fi; sleep 5; done; tail /tmp/log' "$R" agentA
refused "$WAIT" 'for i in $(seq 1 9); do grep -q x /tmp/log && break; sleep 40; done' "$R" agentA
refused "$WAIT" 'for i in {1..30}; do sleep 4; done' "$R" agentA
refused "$WAIT" "timeout 170 bash -c 'while pgrep -f x >/dev/null; do sleep 3; done'; tail -3 /tmp/log" "$R" agentA
refused "$WAIT" 'S=/tmp; while kill -0 123 2>/dev/null; do sleep 15; done' "$R" agentA
refused "$WAIT" 'sleep 2m' "$R" agentA
# no wait
passes 'for i in {1..30}; do curl -sf localhost && break; sleep 2; done' "$R" agentA
passes 'for i in 1 2 3 4; do git push && break; sleep 15; done' "$R" agentA
passes 'sleep 5; ls' "$R" agentA
passes 'sleep 20; tail -3 /tmp/log; sleep 20; tail -3 /tmp/log' "$R" agentA
passes 'for f in a b c; do echo $f; sleep 1; done' "$R" agentA
passes 'timeout 10 bash -c "until curl -s localhost; do sleep 1; done"' "$R" agentA
passes 'ls | while read -r f; do echo "$f"; sleep 1; done' "$R" agentA
passes '(sleep 300; kill 123) & echo started' "$R" agentA
passes 'while true; do free -m >> /tmp/mem; sleep 60; done' "$R" agentA
passes 'setsid -f bash -c "sleep 600; rm -f /tmp/x"; echo started' "$R" agentA
passes 'sleep $LONG; echo "sleep 100"; grep "sleep 100" f' "$R" agentA
# another agent, the main session, another session: not theirs
passes 'sleep 61' "$R" agentB
passes 'sleep 62' "$R"
passes 'sleep 63' "$R" agentA s2
stop
passes 'sleep 64' "$R" agentA         # the earlier one was stopped
rm -rf "$RS_BASH_GUARD_DIR"

passes 'sleep 90' "$R"; start 'sleep 90'
refused "$WAIT" 'sleep 91' "$R"       # the main session's own
passes 'sleep 91' "$R" agentA
stop; rm -rf "$RS_BASH_GUARD_DIR"

# The wait is over and its command works on: no wait any more.
passes 'sleep 31; tail -f /dev/null' "$R" agentA; start 'sleep 31; tail -f /dev/null'
pkill -P "$shell" -x sleep; sleep 0.2
passes 'sleep 60' "$R" agentA
stop; rm -rf "$RS_BASH_GUARD_DIR"

# Two agents gave the same command: whose process it is cannot be told, so nobody is refused.
passes 'sleep 95' "$R" agentA; passes 'sleep 95' "$R" agentB; start 'sleep 95'
passes 'sleep 60' "$R" agentA
passes 'sleep 60' "$R" agentB
stop; rm -rf "$RS_BASH_GUARD_DIR"

# A process begun before the record is not from it.
start 'sleep 96'; sleep 0.2
passes 'sleep 96' "$R" agentA
sleep 1.6
passes 'sleep 60' "$R" agentA
stop

# Records: outside the repo, and those of a Claude process that is gone are swept.
touch "$RS_BASH_GUARD_DIR/999999999.s1.main.5"
passes 'sleep 97' "$R" agentC
report "$([[ ! -e "$RS_BASH_GUARD_DIR/999999999.s1.main.5" ]] && echo 1 || echo 0)" 'records of a gone process are swept' "$(ls "$RS_BASH_GUARD_DIR")"
report "$([[ -z $(git -C "$R" status --porcelain | grep -v '^A') ]] && echo 1 || echo 0)" 'nothing written into the repo' "$(git -C "$R" status --porcelain)"

report "$(grep -rqE 'sleep|97 ' "$RS_BASH_GUARD_DIR" && echo 0 || echo 1)" 'records hold no text of a command' "$(cat "$RS_BASH_GUARD_DIR"/*)"

# --- broken inputs and a broken machine: never fail closed ---
raw() { # <name> <input> [environment...]
  local name=$1 input=$2 out rc; shift 2
  out=$(printf '%s' "$input" | env "$@" "$HOOK" 2>/dev/null); rc=$?
  report "$([[ -z $out && $rc -eq 0 ]] && echo 1 || echo 0)" "$name" "rc=$rc $out"
}
TSC=$(payload 'bunx tsc --noEmit')
raw 'empty input' ''
raw 'no JSON' 'tsc sleep 100'
raw 'cut JSON' "${TSC:0:${#TSC}-40}"
raw 'a list' '["tsc"]'
raw 'no command' '{"tool_name":"Bash","tool_input":{"description":"tsc"}}'
raw 'a command that is no text' '{"tool_name":"Bash","cwd":"/","tool_input":{"command":["tsc"]}}'
raw 'another tool' "$(jq '.tool_name = "Monitor"' <<<"$TSC")"
raw 'no cwd' "$(jq 'del(.cwd)' <<<"$TSC")"
raw 'an endless command' "$(payload "tsc; echo $(printf 'x%.0s' {1..70000})")"
began=${EPOCHREALTIME/./}
raw 'a pattern over the whole disk' "$(payload 'bun test /*/*/*/*.test.ts /**/*/*/*/*/*.test.ts')"
report "$(((${EPOCHREALTIME/./} - began < 5000000)) && echo 1 || echo 0)" 'a pattern over the whole disk takes no time' "$((${EPOCHREALTIME/./} - began)) us"
raw 'more names than it counts' "$(payload "bun test $(printf 'n%s ' {1..9000})")"
raw 'deep brackets' "$(payload "$(printf '$(%.0s' {1..500}) tsc")"
raw 'no session id' "$(payload 'sleep 100' | jq 'del(.session_id)')"
raw 'records cannot be written' "$(payload 'sleep 100')" RS_BASH_GUARD_DIR=/proc/none
raw 'no Claude process' "$(payload 'sleep 100')" CLAUDE_PID=999999999
mkdir -p "$WORK/bare"
for tool in bash env cat tr cut git; do ln -s "$(command -v $tool)" "$WORK/bare/$tool"; done
raw 'no jq, no awk' "$TSC" PATH="$WORK/bare"
ln -s "$(command -v jq)" "$WORK/bare/jq"
raw 'no awk' "$TSC" PATH="$WORK/bare"
{ head -5 "$HOOK"; echo '<<<<<<< HEAD'; echo 'if ('; } >"$WORK/broken.sh"
printf '%s' "$TSC" | bash "$WORK/broken.sh" >/dev/null 2>&1; rc=$?
report "$([[ $rc -eq 0 ]] && echo 1 || echo 0)" 'a merge conflict in the hook does not refuse everything' "rc=$rc"
# Claude Code's stdin is a socket: /dev/stdin cannot be opened on one.
if command -v bun >/dev/null; then
  out=$(HOOK="$HOOK" INPUT="$TSC" bun -e 'const p = Bun.spawn([process.env.HOOK], { stdin: "pipe", stdout: "inherit" });
    p.stdin.write(process.env.INPUT); p.stdin.end(); await p.exited;')
  report "$([[ $out == *'"deny"'* ]] && echo 1 || echo 0)" 'reads a socket' "$out"
fi

if ((fail)); then printf '%s rows, some failed\n' "$rows"; else printf 'ok   all %s rows\n' "$rows"; fi
exit $fail
