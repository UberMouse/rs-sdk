#!/usr/bin/env bash
# SessionStart (matcher `compact|resume`): re-orient any session that keeps durable state
# (`.claude/skills/durable-state/SKILL.md`) after compaction or a resumed session.
#
# Ported from kawaka (minus its kx-ops registry and `.plan-impl/` legacy location). The harness
# re-attaches an invoked skill only on some compaction boundaries, truncated, and never the files
# a skill tells the model to Read; conductors that lost those drifted. So on every compact/resume
# we print a pointer back to the owner skill's §Resuming plus a summary of
# `<worktree>/.durable-state/state.json`.
#
# Finding the state: the payload's `cwd` is the shell's directory, which drifts (a conductor that
# ran `cd .durable-state && jq ...` or `cd <author worktree>` left it there, and this hook then
# printed nothing at half of a run's compactions). So look in `cwd` and its parents up to its
# git worktree root, and when that finds nothing, or a run another session owns, look in every
# worktree of the repo for the run whose `sessionId` is this session. CLAUDE_PROJECT_DIR is the
# MAIN checkout, so its state is no sign of whose run it is; it serves only as the place to search from
# by session id when `cwd` is gone (a removed worktree). No state file (or no/garbled payload) ->
# print nothing, exit 0: a SessionStart hook must never get in the way of a session that keeps
# no state.
#
# Output size: the harness shows only a 2 KB preview of a hook output over about 10 KB, and a long
# run's instructions, invariants and notes are far bigger. So this prints at most OUTPUT_BUDGET bytes
# whatever the file holds: first the state file, open gates and work in flight (long entries cut),
# then which files hold the rules and where to see what the person is owed (never their text), then
# what else fits, the newest notes last. After a compaction with a rules file that holds the reading order,
# it names nothing else to read: that file says it all.
#
# Subagents: this event fires when a subagent compacts too, with the main session's `session_id`,
# `cwd` and `transcript_path`. Only `agent_id` tells it apart (tried on 2.1.354: absent from the main
# session at startup, resume and compact; `agent_type` alone also marks a session started with
# `--agent`). The run is not a subagent's to resume, so it gets nothing.

OUTPUT_BUDGET=8000
NOTE_MAX_CHARS=600

hook_input=$(cat)
cwd=$(jq -r '.cwd // ""' <<<"$hook_input" 2>/dev/null) || exit 0
agent_id=$(jq -r '.agent_id // "" | strings' <<<"$hook_input" 2>/dev/null)
[[ -z "$agent_id" ]] || exit 0
gone=""
if ! [[ -n "$cwd" && -d "$cwd" ]]; then
  gone="${cwd:-unknown}"
  cwd="${CLAUDE_PROJECT_DIR:-}"
  [[ -n "$cwd" && -d "$cwd" ]] || exit 0
fi
# Physical paths on both sides of the walk-up: git prints the worktree root resolved, and a cwd
# spelled through a symlink would never meet it and walk on into the main checkout's state.
cwd=$(cd "$cwd" 2>/dev/null && pwd -P) || exit 0
session_id=$(jq -r '.session_id // ""' <<<"$hook_input" 2>/dev/null)
source=$(jq -r '.source // ""' <<<"$hook_input" 2>/dev/null)

# The sessionId a state file names: "" when it names none, "?" when the file is not an object.
owner_of() {
  jq -r 'if type == "object" then (.sessionId | if type == "string" then . else "" end)
         else error("not an object") end' "$1" 2>/dev/null || printf '?'
}

# cwd and its parents up to (and including) cwd's git worktree root; just cwd outside git.
state=""
top=$(git -C "$cwd" rev-parse --show-toplevel 2>/dev/null) && top=$(cd "$top" && pwd -P) || top="$cwd"
dir="$cwd"
while [[ -z "$gone" ]]; do
  if [[ -f "$dir/.durable-state/state.json" ]]; then
    state="$dir/.durable-state/state.json"
    break
  fi
  # cwd may be the .durable-state directory itself.
  if [[ "$(basename "$dir")" == .durable-state && -f "$dir/state.json" ]]; then
    state="$dir/state.json"
    break
  fi
  [[ "$dir" == "$top" || "$dir" == / || "$dir" == . ]] && break
  dir=$(dirname "$dir")
done

# None found, or another session's: the run that names this session, in any worktree of the repo.
found_elsewhere=""
if [[ -n "$session_id" ]] && { [[ -z "$state" ]] || [[ "$(owner_of "$state")" != "$session_id" ]]; }; then
  while IFS= read -r wt; do
    candidate="$wt/.durable-state/state.json"
    [[ -f "$candidate" && "$candidate" != "$state" ]] || continue
    if [[ "$(owner_of "$candidate")" == "$session_id" ]] &&
      [[ "$(jq -r '.phase // ""' "$candidate" 2>/dev/null)" != "done" ]]; then
      state="$candidate"
      found_elsewhere=1
      break
    fi
  done < <([[ -z "$gone" ]] || printf '%s\n' "$cwd"
    git -C "$cwd" worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p')
fi
[[ -n "$state" ]] || exit 0
root=$(dirname "$(dirname "$state")")

# Point at the owner skill only if it exists in the run's worktree or beside this hook; anything
# else (missing, garbled, a path) gets the generic skill, whose §Resuming works for any owner.
hook_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
skill=$(jq -r '.skill // ""' "$state" 2>/dev/null)
if ! [[ "$skill" =~ ^[a-z0-9][a-z0-9-]*$ ]] ||
  ! [[ -f "$root/.claude/skills/$skill/SKILL.md" || -f "$hook_dir/../skills/$skill/SKILL.md" ]]; then
  skill=durable-state
fi

# A `resume` is a new process: every background task, gate included, died with the old one. A
# `compact` keeps the process, so a background gate may still be up.
if [[ "$source" == "compact" ]]; then
  gate_advice='check the matching inFlight gate entry / its background task first; re-launch it only if that task is gone.'
else
  gate_advice='the gate process did not survive the resume; re-launch it.'
fi

# Another session (a second terminal) may share the worktree; it must not resume the owner's run.
owner=$(owner_of "$state")
if [[ -n "$owner" && "$owner" != "?" && -n "$session_id" && "$owner" != "$session_id" ]]; then
  if [[ "$source" == "compact" ]]; then
    printf 'Durable-state note: another session owns the %s run in this worktree (%s names it in sessionId); it is not yours to resume.\n' \
      "$skill" "$state"
  else
    printf 'Durable-state note: another session owns the %s run in this worktree (%s names it in sessionId); resume it only if it is your own run under a new session id (a handoff), per .claude/skills/durable-state/SKILL.md §Resuming.\n' \
      "$skill" "$state"
  fi
  exit 0
fi

# One reading order after a compaction: the run's rules file has it, when `workingRules` names one that
# says so. A new process (`resume`) also has a stack, agents and a client to check: the skill's §Resuming.
has_order=false
rules=$(jq -r '.workingRules // "" | strings' "$state" 2>/dev/null)
if [[ "$source" == compact && "$rules" == /* && -f "$rules" ]] && grep -q '^## After a compaction' "$rules" 2>/dev/null; then
  has_order=true
  out=$(printf 'You are running the %s skill. Before any other tool call read %s: its section "After a compaction" is the whole reading order, so read nothing beyond it. The state file is %s.' \
    "$skill" "$rules" "$state")
else
  out=$(printf 'You are running the %s skill. Before any other tool call: follow .claude/skills/%s/SKILL.md §Resuming (Read it unless its full text is attached above) and every file it names for your phase, then read the state file %s with jq: every key but `notes` and finished `tasks`, then the newest 20 notes.' \
    "$skill" "$skill" "$state")
fi
if [[ -n "$gone" ]]; then
  out+=$'\n'"The shell's directory (${gone:0:300}) no longer exists; your run's state was found by this session's id. Work from $root, and keep the shell there."
elif [[ -n "$found_elsewhere" ]]; then
  out+=$'\n'"Your run's state is not under the shell's directory ($cwd): it was found by this session's id. Work from $root, and keep the shell there (use a subshell for a cd elsewhere)."
fi
if [[ -z "$owner" ]]; then
  out+=$'\n\n''This run has no owning session recorded (no sessionId), and other sessions may share this worktree: claim it per .claude/skills/durable-state/SKILL.md §Resuming step 2 only if it is yours.'
fi

# The summary is a convenience; the pointer above is the load-bearing part. Only fields that are
# present are printed, and a field of an unexpected shape costs that field, never the summary.
# Shapes seen in real runs: `openGate` as an object or a list; `inFlight` entries as {kind, id,
# what} (the schema) or {agent|agentId, task|note, ...}. An entry without one of these is printed as
# the JSON it is, and a map of names to objects is a list of its names.
if ! jq -e 'type == "object"' "$state" >/dev/null 2>&1; then
  printf '%s\n\nstate.json did not parse — Read it directly before continuing.\n' "$out"
  exit 0
fi
# The harness limit is in bytes, and ${#var} counts characters under a UTF-8 locale.
byte_length() {
  local LC_ALL=C
  printf '%s' "${#1}"
}
summary=$(jq -r --arg gate_advice "$gate_advice" --arg state "$state" --argjson note_max "$NOTE_MAX_CHARS" \
  --argjson has_order "$has_order" \
  --argjson budget "$(( OUTPUT_BUDGET - $(byte_length "$out") - 3 ))" '
  def known: ["skill","sessionId","phase","goal","tasks","openGate","inFlight",
              "standingInstructions","invariants","loop","notes","workingRules","leads","lastInboxMessage"];
  def str: if type == "string" then . elif . == null then "" else tojson end | gsub("\\s+"; " ");
  def cut($n): str | if length > $n then .[0:$n] + "…" else . end;
  def bytes: map(utf8bytelength + 1) | add // 0;
  # Empty markers (null, false, "", "none") are no entry; anything else is one or a list of them.
  def named: ["kind","agent","type","id","agentId","taskId","what","task","note","description","doc"];
  def list: (if type == "array" then .
             elif type == "object" and all(.[]; type == "object") and (keys - named == keys) then to_entries | map({(.key): .value})
             else [.] end) | map(select(. != null and . != false and . != "" and . != "none"));
  def field($name; f): try f catch "  (\($name) has an unexpected shape: Read state.json for it)";
  # The lines of a list within $room bytes: entries as long as they can all be, the shortest form
  # when there are many, and a count of those that still do not fit.
  def fitted($room; line):
    . as $all |
    (first((400, 280, 200, 150, 110, 80, 50, 25) as $n | [$all[] | {entry: ., n: $n} | line] | select(bytes <= $room))
     // ([$all[] | {entry: ., n: 25} | line] | reduce .[] as $l ({kept: [], used: 90};
          if .full or .used + ($l | utf8bytelength) + 1 > $room then .full = true
          else .kept += [$l] | .used += ($l | utf8bytelength) + 1 end) | .kept
         | . + ["    (\(($all | length) - length) more: read them in state.json)"]));
  def gate_line: .entry as $g | .n as $n |
    if ($g | type) == "object" and $g.kind != null and $g.doc != null then
      "  OPEN GATE: \($g.kind | cut($n)) on \($g.doc | cut($n))" + (if $g.taskId then " (task \($g.taskId | cut(40)))" else "" end)
    else "  OPEN GATE: \($g | cut($n + 40))" end;
  def flight_line: .entry as $f | .n as $n |
    (if ($f | type) == "object" then
       [$f.kind // $f.agent // $f.type, $f.id // $f.agentId // $f.taskId, $f.what // $f.task // $f.note // $f.description] else [null] end) as $shape |
    if all($shape[]; . != null) then "    - \($shape[0] | cut(40)) \($shape[1] | cut(60)): \($shape[2] | cut($n))"
    else "    - \($f | cut($n + 40))" end;

  ["Durable state (from state.json; entries ending in … are cut, the whole text is there):",
   field("phase"; "  phase: \(.phase // "unknown" | cut(100))"),
   field("goal"; if .goal then "  goal: \(.goal | cut(300))" else empty end)] as $top |
  (.openGate | list) as $gates |
  (.inFlight | list) as $flight |
  # Files that hold the rules, by name only; none when the rules file gives the whole reading order.
  (if $has_order then [] else ["Rules, on disk (read them; they are not printed here):",
   (if (.standingInstructions | list | length) > 0 then
     "  - the user\u0027s standing instructions, verbatim: `standingInstructions` in the state file (\(.standingInstructions | list | length))" else empty end),
   (if (.invariants | list | length) > 0 then
     "  - the \(.skill // "owner" | cut(40)) skill\u0027s invariants: `invariants` in the state file (\(.invariants | list | length))" else empty end),
   field("workingRules"; .workingRules | strings | select(. != "") | "  - working rules: \(cut(300))"),
   field("leads"; .leads | objects | .dir | strings | "  - the leads: \(cut(300))/README.md")]
   | if length == 1 then [] else . end end) as $rules |
  # No field of the schema says what the person is owed, so this names where it shows.
  ([if $has_order then empty else "Owed to the person: no field of the state file lists it. Look at tasks that are `blocked-needs-human`, at what the newest `standingInstructions` ask, at notes that say so (`jq -r \u0027.notes[] | strings | select(test(\"OWED\"))\u0027 <state file> | tail -5`) and at the Inbox"
     + (.lastInboxMessage | if type == "string" and . != "" then " (last message noted: \(cut(60)))." else "." end) end,
    field("tasks"; [.tasks // [] | arrays | .[] | objects | select(.status == "blocked-needs-human") | .id | cut(40)] |
      if length > 0 then "  waiting on them: \(join(", ") | cut(300))" else empty end)]) as $owed |
  ($gates | if length == 0 then [] else
      fitted(1200; gate_line) + ["  For each open gate: \($gate_advice)"] end) as $gate_lines |
  "  in flight before the boundary (check each is still alive; a notification that says an agent completed but is waiting on its own background work means it is still running):" as $flight_head |
  ($budget - (($top + $gate_lines + $rules + $owed + [$flight_head]) | bytes)) as $room |
  ($flight | if length == 0 then [] else [$flight_head] + fitted([$room, 4500] | min; flight_line) end) as $flight_lines |
  ($top + $gate_lines + $flight_lines + $rules + $owed) as $must |

  # From here on only what still fits.
  [field("tasks";
    (.tasks // [] | if type == "array" then map(select(type == "object")) else error("shape") end) as $tasks |
    ([$tasks[] | select(.status == "in-progress")] + [$tasks[] | select(.status == "pending")] | first) as $next |
    if ($tasks | length) == 0 then empty
    elif $next then "  next task: \($next.id | cut(60)) \($next.title // "" | cut(200)) [\($next.status)]"
    else "  next task: none pending" end),
   field("loop"; if .loop then "  loop: \(.loop | cut(500))" else empty end),
   ([keys[] | select(. as $k | known | index($k) | not)] as $other |
    if ($other | length) > 0 and ($has_order | not) then "  other keys (Read state.json for them): \($other | join(", ") | cut(500))" else empty end)] as $more |
  (reduce $more[] as $l ($must; if (bytes + ($l | utf8bytelength) + 1) <= $budget then . + [$l] else . end)) as $lines |

  # Notes last, newest first into the budget, printed oldest to newest.
  (.notes // [] | if type == "array" then . else [.] end) as $notes |
  ($budget - ($lines | bytes) - 90) as $room |
  (reduce ($notes[-60:] | reverse[]) as $note ({kept: [], used: 0};
    ("    - " + ($note | str | if length > $note_max then .[0:$note_max] + "… (cut; full note in state.json)" else . end)) as $l |
    if .full or .used + ($l | utf8bytelength) + 1 > $room then .full = true
    else .kept = [$l] + .kept | .used += ($l | utf8bytelength) + 1 end) | .kept) as $kept |
  $lines[],
  (if ($notes | length) == 0 then empty
   elif ($kept | length) == 0 then (if $room > 0 then "  notes: all \($notes | length) are in state.json" else empty end)
   elif ($kept | length) < ($notes | length) then
     "  notes (newest \($kept | length) of \($notes | length); the \(($notes | length) - ($kept | length)) older ones are in state.json):", $kept[]
   else "  notes:", $kept[] end)
' "$state" 2>/dev/null) || summary='state.json could not be summarised — read it directly before continuing.'
out+=$'\n\n'"$summary"

# Nothing above should reach this; whatever the file holds, the limit does. Cut at a line's end.
if (( $(byte_length "$out") + 1 > OUTPUT_BUDGET )); then
  out=$(LC_ALL=C; out=${out:0:OUTPUT_BUDGET-80}; printf '%s' "${out%$'\n'*}")
  out+=$'\n(cut here: the rest is in state.json)'
fi

printf '%s\n' "$out"
exit 0
