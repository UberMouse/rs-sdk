#!/usr/bin/env bash
# Table test for durable-state-resume.sh. The hook runs on EVERY compact/resume, so silence
# without state matters as much as the content with it.
#
# Usage: .claude/hooks/durable-state-resume.selftest.sh   (exit 0 = all rows pass)

set -u
HOOK="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/durable-state-resume.sh"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
fail=0

# row <name> <cwd> <session_id> <source> <expect: "silent" | grep -E pattern> [<must-not-match>]
row() {
  local name=$1 cwd=$2 sid=$3 src=$4 expect=$5 reject=${6:-}
  local out
  out=$(jq -n --arg cwd "$cwd" --arg sid "$sid" --arg src "$src" \
    '{cwd: $cwd, session_id: $sid, source: $src}' | bash "$HOOK" 2>&1)
  local ok=1
  if [[ "$expect" == silent ]]; then
    [[ -z "$out" ]] || ok=0
  else
    grep -qE -- "$expect" <<<"$out" || ok=0
  fi
  if [[ -n "$reject" ]] && grep -qE -- "$reject" <<<"$out"; then ok=0; fi
  if (( ok )); then
    printf 'ok   %s\n' "$name"
  else
    printf 'FAIL %s\n---\n%s\n---\n' "$name" "$out"
    fail=1
  fi
}

# No state -> silent.
mkdir -p "$WORK/none"
row "no state is silent" "$WORK/none" s1 compact silent

# Conductor run owned by s1.
C="$WORK/cond"
mkdir -p "$C/.durable-state" "$C/.claude/skills/conductor"
touch "$C/.claude/skills/conductor/SKILL.md"
jq -n '{skill:"conductor", sessionId:"s1", phase:"run", goal:"get conductor1 to 30 woodcutting",
  bot:"conductor1",
  standingInstructions:["use the local server only"],
  invariants:["Only one controller per bot."],
  tasks:[{id:"T1",title:"chop",status:"done"},{id:"T2",title:"bank",status:"in-progress"},{id:"T3",title:"fish",status:"pending"}],
  inFlight:[{kind:"agent",id:"a1",what:"run woodcutting task"}],
  openGate:{kind:"script-approval", doc:"/abs/conductor/tasks/fish.ts", taskId:"T3"},
  notes:["client runs headless"]}' > "$C/.durable-state/state.json"

row "owner skill pointer" "$C" s1 compact 'follow \.claude/skills/conductor/SKILL\.md §Resuming'
row "in-progress outranks pending" "$C" s1 compact 'next task: T2 bank \[in-progress\]'
row "standing instructions named, not printed" "$C" s1 compact '`standingInstructions` in the state file \(1\)' 'use the local server only'
row "invariants named, not printed" "$C" s1 compact '`invariants` in the state file \(1\)' 'Only one controller per bot'
row "says where to see what the person is owed" "$C" s1 compact '^Owed to the person: '
row "state file named" "$C" s1 compact "read the state file $C/\.durable-state/state\.json"
row "in-flight listed" "$C" s1 compact 'agent a1: run woodcutting task'
row "gate advice on compact" "$C" s1 compact 'OPEN GATE: script-approval on /abs/conductor/tasks/fish\.ts \(task T3\)'
row "gate advice says when" "$C" s1 compact 'each open gate: .*re-launch it only if'
row "gate advice on resume" "$C" s1 resume 'did not survive the resume'
row "unknown keys listed" "$C" s1 compact 'other keys .*: bot'
row "foreign session on compact" "$C" s2 compact 'not yours to resume' 'Durable state'
row "foreign session on resume" "$C" s2 resume 'only if it is your own run' 'Durable state'

# A rules file with a reading order is the only order after a compaction; a new process gets the skill's.
printf '# Rules\n\n## After a compaction, in this order\n1. This file.\n' > "$C/rules.md"
jq --arg f "$C/rules.md" '.workingRules = $f' "$C/.durable-state/state.json" > "$C/.durable-state/s.new" &&
  mv "$C/.durable-state/s.new" "$C/.durable-state/state.json"
row "rules file on compact" "$C" s1 compact "read $C/rules\.md: its section" '§Resuming'
row "rules file on compact names nothing else to read" "$C" s1 compact 'agent a1: run woodcutting task' 'OWED|other keys|read them|Read state\.json|`invariants`'
row "the skill on resume" "$C" s1 resume 'conductor/SKILL\.md §Resuming'
row "the rules file is still to be read on resume" "$C" s1 resume 'read them; they are not printed here'
printf '# Rules\n\nNo order here.\n' > "$C/rules.md"
row "a rules file without the heading -> the skill" "$C" s1 compact 'conductor/SKILL\.md §Resuming' 'whole reading order'
rm "$C/rules.md"
row "a missing rules file -> the skill" "$C" s1 compact 'conductor/SKILL\.md §Resuming'
row "and the rules it can find are to be read" "$C" s1 compact 'read them; they are not printed here'

# Missing owner skill falls back to durable-state; no sessionId flags it.
U="$WORK/unowned"
mkdir -p "$U/.durable-state"
jq -n '{skill:"nonexistent", phase:"x"}' > "$U/.durable-state/state.json"
row "unknown skill -> generic" "$U" s1 resume 'follow \.claude/skills/durable-state/SKILL\.md'
row "no owner recorded" "$U" s1 resume 'no owning session recorded'

# Garbage in -> no crash, says so.
G="$WORK/garbage"
mkdir -p "$G/.durable-state"
printf '{not json' > "$G/.durable-state/state.json"
row "garbled state" "$G" s1 compact 'did not parse'

# Shapes seen in real runs: openGate as a list, inFlight entries keyed agent/task. Neither may cost
# the rest of the summary (a list-valued openGate once made the whole summary "did not parse").
L="$WORK/shapes"
mkdir -p "$L/.durable-state"
jq -n '{skill:"durable-state", sessionId:"s1", phase:"run",
  standingInstructions:["keep sonnet for subagents"],
  openGate:[{kind:"task-review", doc:"/abs/a.ts"},{kind:"task-review", doc:"/abs/b.ts"}],
  inFlight:[{agent:"task-runner", id:"a9", task:"qp32 goblin diplomacy"}, "a bare string entry"],
  tasks:"not a list"}' > "$L/.durable-state/state.json"
row "openGate list prints each gate" "$L" s1 compact 'OPEN GATE: task-review on /abs/b\.ts'
row "openGate list keeps the rest" "$L" s1 compact 'standingInstructions' 'did not parse|not be summarised'
row "inFlight agent/task keys" "$L" s1 compact 'task-runner a9: qp32 goblin diplomacy' 'null'
row "inFlight string entry" "$L" s1 compact '    - a bare string entry'
row "odd field shape is named, not fatal" "$L" s1 compact 'tasks has an unexpected shape'
row "interim notices explained" "$L" s1 compact 'waiting on its own background work means it is still running'

# A state file that is JSON but not an object.
A="$WORK/array"
mkdir -p "$A/.durable-state"
printf '[1,2]' > "$A/.durable-state/state.json"
row "non-object state" "$A" s1 compact 'did not parse'

# A drifted shell: inside .durable-state, or in a subdirectory of the worktree.
row "cwd is .durable-state" "$C/.durable-state" s1 compact 'next task: T2 bank'
R="$WORK/repo"
mkdir -p "$R/sub/dir"
git -C "$R" init -q
git -C "$R" -c user.name=t -c user.email=t@t commit -q --allow-empty -m init
mkdir -p "$R/.durable-state"
jq -n '{skill:"durable-state", sessionId:"s2", phase:"run", goal:"main checkout run"}' > "$R/.durable-state/state.json"
row "cwd in a subdirectory walks up" "$R/sub/dir" s2 compact 'goal: main checkout run'

# The session's own run in another worktree, while the shell sits in a checkout whose run is
# another session's (or that has none): found by session id.
git -C "$R" worktree add -q "$WORK/wt" 2>/dev/null
mkdir -p "$WORK/wt/.durable-state" "$WORK/other"
jq -n '{skill:"durable-state", sessionId:"s1", phase:"run", goal:"worktree run"}' > "$WORK/wt/.durable-state/state.json"
row "own run found in another worktree" "$R" s1 compact 'goal: worktree run' 'not yours'
row "found-by-id says where" "$R/sub" s1 compact 'found by this session.s id'
row "foreign run still refused when none is ours" "$R" s3 compact 'not yours to resume' 'Durable state'
jq '.phase = "done"' "$WORK/wt/.durable-state/state.json" > "$WORK/wt/s.tmp" && mv "$WORK/wt/s.tmp" "$WORK/wt/.durable-state/state.json"
row "a done run elsewhere is not resumed" "$R" s1 compact 'not yours to resume'

# The session's own directory is gone (a removed worktree): found by id from CLAUDE_PROJECT_DIR, and
# another session's run, or one without an owner, is not offered.
jq '.phase = "run"' "$WORK/wt/.durable-state/state.json" > "$WORK/s.tmp" && mv "$WORK/s.tmp" "$WORK/wt/.durable-state/state.json"
export CLAUDE_PROJECT_DIR="$R"
row "a removed cwd: own run found by id" "$WORK/removed" s1 compact 'goal: worktree run' 'not yours'
row "a removed cwd is said" "$WORK/removed" s1 resume "directory \\($WORK/removed\\) no longer exists"
row "a removed cwd: the main checkout's own run" "$WORK/removed" s2 compact 'goal: main checkout run'
row "a removed cwd: another session's run is not offered" "$WORK/removed" s7 compact silent
CLAUDE_PROJECT_DIR="$WORK/none" row "a removed cwd: no run there" "$WORK/removed" s1 compact silent
CLAUDE_PROJECT_DIR="" row "a removed cwd and no project" "$WORK/removed" s1 compact silent
unset CLAUDE_PROJECT_DIR

# Entries of keys the schema does not have: their JSON, never `?`.
K="$WORK/keys"
mkdir -p "$K/.durable-state"
jq -n '{skill:"durable-state", sessionId:"s1", phase:"run", inFlight:{runnerA:{pid:5}, runnerB:{pid:6}},
  openGate:{name:"look at the plan", at:"noon"}}' > "$K/.durable-state/state.json"
row "inFlight as a map: each name" "$K" s1 compact '    - \{"runnerB":\{"pid":6\}\}' '\?'
row "a gate of unknown keys" "$K" s1 compact 'OPEN GATE: \{"name":"look at the plan"'
jq '.inFlight = [{name:"fishing run", pid:7}, {kind:"agent", id:"a1", what:"x"}] | .openGate = null' "$K/.durable-state/state.json" > "$WORK/s.tmp" && mv "$WORK/s.tmp" "$K/.durable-state/state.json"
row "an entry of unknown keys" "$K" s1 compact '    - \{"name":"fishing run","pid":7\}' '\?'

# Notes go last and only the newest that fit: the harness shows a 2 KB preview of a big output.
N="$WORK/notes"
mkdir -p "$N/.durable-state"
jq -n '{skill:"durable-state", sessionId:"s1", phase:"run",
  standingInstructions:["the user rule"],
  notes:[range(0;60) | "note \(.) " + ("x" * 300)]}' > "$N/.durable-state/state.json"
row "newest note kept" "$N" s1 compact 'note 59 x' 'note 0 x'
row "older notes counted" "$N" s1 compact 'older ones are in state\.json'
size=$(jq -n --arg cwd "$N" '{cwd: $cwd, session_id: "s1", source: "compact"}' | bash "$HOOK" | wc -c)
if (( size <= 8000 )); then printf 'ok   output within budget (%s)\n' "$size"; else printf 'FAIL output over budget: %s\n' "$size"; fail=1; fi

# Review cases: a symlinked cwd must not walk past its worktree into the parent checkout's run;
# empty gate markers are no gate; the budget is in bytes.
ln -s "$R" "$WORK/repolink"
git -C "$R" worktree add -q "$R/nested" 2>/dev/null
jq '.phase = "run" | .sessionId = "s9"' "$R/.durable-state/state.json" > "$WORK/s.tmp" && mv "$WORK/s.tmp" "$R/.durable-state/state.json"
row "symlinked cwd stays in its worktree" "$WORK/repolink/nested" s5 compact silent
E="$WORK/emptygate"
mkdir -p "$E/.durable-state"
jq -n '{skill:"durable-state", sessionId:"s1", phase:"run", openGate:false, inFlight:["none"]}' > "$E/.durable-state/state.json"
row "false gate is no gate" "$E" s1 compact 'phase: run' 'OPEN GATE|in flight'
U8="$WORK/utf8"
mkdir -p "$U8/.durable-state"
jq -n '{skill:"durable-state", sessionId:"s1", phase:"run", notes:[range(0;40) | "中" * 600]}' > "$U8/.durable-state/state.json"
bytes=$(jq -n --arg cwd "$U8" '{cwd: $cwd, session_id: "s1", source: "compact"}' | LC_ALL=en_US.UTF-8 bash "$HOOK" | wc -c)
if (( bytes <= 8000 )); then printf 'ok   multibyte notes within budget (%s bytes)\n' "$bytes"; else printf 'FAIL multibyte notes over budget: %s bytes\n' "$bytes"; fail=1; fi

# Whatever the file holds, at most 8,000 bytes, and the state file, the gates and the work in flight
# are still named. limit <name> <cwd> <pattern that must be there>...
limit() {
  local name=$1 cwd=$2 out size pattern; shift 2
  out=$(jq -n --arg cwd "$cwd" '{cwd: $cwd, session_id: "s1", source: "compact"}' | LC_ALL=en_US.UTF-8 bash "$HOOK" 2>&1)
  size=$(printf '%s\n' "$out" | wc -c)
  for pattern in "state file $cwd/.durable-state/state.json" "$@"; do
    grep -qF -- "$pattern" <<<"$out" || { printf 'FAIL %s: no "%s"\n%s\n' "$name" "$pattern" "$out"; fail=1; return; }
  done
  if (( size <= 8000 )); then printf 'ok   %s (%s bytes)\n' "$name" "$size"; else printf 'FAIL %s: %s bytes\n' "$name" "$size"; fail=1; fi
}
state_in() { mkdir -p "$WORK/$1/.durable-state"; jq -n "$2" > "$WORK/$1/.durable-state/state.json"; }
HUGE='{skill:"durable-state", sessionId:"s1", phase:"run", goal:("g" * 5000), loop:[range(0;50) | "l" * 200],
  workingRules:"/abs/rules.md", leads:{dir:"/abs/leads"}, lastInboxMessage:"msg_9",
  standingInstructions:[range(0;80) | "i" * 400], invariants:[range(0;40) | "v" * 400],
  tasks:[range(0;300) | {id:"T\(.)", title:("t" * 300), status:(if . == 7 then "blocked-needs-human" else "pending" end)}],
  openGate:[range(0;3) | {kind:"task-review", doc:"/abs/gate\(.).ts"}],
  inFlight:[range(0;30) | {kind:"agent", id:"agent-\(.)", what:("w" * 900)}],
  notes:[range(0;2000) | "n" * 400]}'
state_in huge "$HUGE"
limit "a huge state" "$WORK/huge" /abs/gate0.ts /abs/gate2.ts "agent agent-0:" "agent agent-29:" /abs/rules.md \
  /abs/leads/README.md "Owed to the person" "waiting on them: T7" msg_9
state_in wide "$HUGE | .inFlight |= map(.what = \"中\" * 900) | .goal = \"中\" * 5000 | .openGate |= map(.kind = \"門\" * 900)"
limit "the same in three-byte characters" "$WORK/wide" /abs/gate2.ts "agent agent-29:" "Owed to the person"
state_in many "$HUGE | .inFlight = [range(0;900) | {kind:\"agent\", id:\"agent-\\(.)\", what:\"w\"}] | .openGate = [range(0;400) | {kind:\"g\", doc:\"/abs/gate\\(.).ts\"}]"
limit "more entries than fit are counted" "$WORK/many" /abs/gate0.ts "agent agent-0:" "more: read them in state.json" "Owed to the person"
state_in odd "$HUGE | .inFlight = (\"x\" * 90000) | .openGate = {kind:(\"k\" * 90000)} | .phase = {a:(\"p\" * 90000)} | . + ([range(0;3000) | {key:\"key\\(.)\", value:1}] | from_entries)"
limit "one endless entry, thousands of keys" "$WORK/odd" "OPEN GATE: {\"kind\":\"kkk" "    - xxx" "Owed to the person"
state_in empty '{skill:"durable-state", sessionId:"s1"}'
limit "an almost empty state" "$WORK/empty" "phase: unknown"

# Subagents get nothing; the main session is never taken for one.
# from <name> <jq filter over the payload> <silent|printed>
from() {
  local name=$1 filter=$2 expect=$3 out
  out=$(jq -n --arg cwd "$C" '{cwd: $cwd, session_id: "s1", source: "compact", hook_event_name: "SessionStart"}' | jq "$filter" | bash "$HOOK" 2>&1)
  if [[ "$expect" == silent && -z "$out" ]] || [[ "$expect" == printed && "$out" == *"next task: T2 bank"* ]]; then printf 'ok   %s\n' "$name"
  else printf 'FAIL %s\n---\n%s\n---\n' "$name" "$out"; fail=1; fi
}
from "a subagent gets nothing" '.agent_id = "a9f723cab4891b255" | .agent_type = "general-purpose"' silent
from "the main session gets it" '.' printed
from "a main session started with --agent gets it" '.agent_type = "general-purpose"' printed
from "an empty agent_id is no subagent" '.agent_id = ""' printed
from "a null agent_id is no subagent" '.agent_id = null' printed
from "an agent_id of another type is no subagent" '.agent_id = {a: 1}' printed

# Garbled payload -> silent.
out=$(printf 'nope' | bash "$HOOK" 2>&1)
if [[ -z "$out" ]]; then printf 'ok   garbled payload is silent\n'; else printf 'FAIL garbled payload\n%s\n' "$out"; fail=1; fi

exit $fail
