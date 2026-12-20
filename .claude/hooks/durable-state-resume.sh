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
# MAIN checkout, so it cannot be used to find state. No state file (or no/garbled payload) ->
# print nothing, exit 0: a SessionStart hook must never get in the way of a session that keeps
# no state.
#
# Output size: the harness shows only a 2 KB preview of a hook output over about 10 KB, which hid
# everything after the first fields once a run's `notes` grew. So the summary prints every other
# field first, then as many of the newest notes as fit under OUTPUT_BUDGET.

OUTPUT_BUDGET=8000
NOTE_MAX_CHARS=600

hook_input=$(cat)
cwd=$(jq -r '.cwd // ""' <<<"$hook_input" 2>/dev/null) || exit 0
[[ -n "$cwd" && -d "$cwd" ]] || exit 0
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
while :; do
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
  done < <(git -C "$cwd" worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p')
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

out=$(printf 'You are running the %s skill. Before any other tool call: follow .claude/skills/%s/SKILL.md §Resuming (Read it unless its full text is attached above) and every file it names for your phase, then Read %s in full.' \
  "$skill" "$skill" "$state")
if [[ -n "$found_elsewhere" ]]; then
  out+=$'\n'"Your run's state is not under the shell's directory ($cwd): it was found by this session's id. Work from $root, and keep the shell there (use a subshell for a cd elsewhere)."
fi
if [[ -z "$owner" ]]; then
  out+=$'\n\n''This run has no owning session recorded (no sessionId), and other sessions may share this worktree: claim it per .claude/skills/durable-state/SKILL.md §Resuming step 2 only if it is yours.'
fi

# The summary is a convenience; the pointer above is the load-bearing part. Only fields that are
# present are printed, and a field of an unexpected shape costs that field, never the summary.
# Shapes seen in real runs: `openGate` as an object or a list; `inFlight` entries as {kind, id,
# what} (the schema) or {agent|agentId, task|note, ...}.
if ! jq -e 'type == "object"' "$state" >/dev/null 2>&1; then
  printf '%s\n\nstate.json did not parse — Read it directly before continuing.\n' "$out"
  exit 0
fi
summary=$(jq -r --arg gate_advice "$gate_advice" '
  def known: ["skill","sessionId","phase","goal","tasks","openGate","inFlight",
              "standingInstructions","invariants","loop","notes"];
  def str: if type == "string" then . elif . == null then "" else tojson end;
  # Empty markers (null, false, "", "none") are no entry; anything else is one or a list of them.
  def list: (if type == "array" then . else [.] end) | map(select(. != null and . != false and . != "" and . != "none"));
  def field($name; f): try f catch "  (\($name) has an unexpected shape: Read state.json for it)";
  "Durable state (from state.json):",
  field("phase"; "  phase: \(.phase // "unknown" | str)"),
  field("goal"; if .goal then "  goal: \(.goal | str)" else empty end),
  field("tasks";
    (.tasks // [] | if type == "array" then map(select(type == "object")) else error("shape") end) as $tasks |
    ([$tasks[] | select(.status == "in-progress")] + [$tasks[] | select(.status == "pending")] | first) as $next |
    if ($tasks | length) == 0 then empty
    elif $next then "  next task: \($next.id | str) \($next.title // "" | str) [\($next.status)]"
    else "  next task: none pending" end),
  field("openGate"; .openGate | list[] |
    if type == "object" then
      "  OPEN GATE: \(.kind // "?" | str) on \(.doc // "?" | str)" + (if .taskId then " (task \(.taskId | str))" else "" end) + " — \($gate_advice)"
    else "  OPEN GATE: \(str) — \($gate_advice)" end),
  field("inFlight"; (.inFlight | list) as $f |
    if ($f | length) > 0 then
      "  in flight before the boundary (check each is still alive; a notification that says an agent completed but is waiting on its own background work means it is still running):",
      ($f[] | if type == "object" then
        "    - \(.kind // .agent // .type // "?" | str) \(.id // .agentId // .taskId // "?" | str): \(.what // .task // .note // .description // "" | str)"
      else "    - \(str)" end)
    else empty end),
  field("standingInstructions"; (.standingInstructions | list) as $s |
    if ($s | length) > 0 then "  standing user instructions (verbatim):", ($s[] | "    > \(str)") else empty end),
  field("loop"; if .loop then "  loop: \(.loop | str)" else empty end),
  ([keys[] | select(. as $k | known | index($k) | not)] as $other |
   if ($other | length) > 0 then "  other keys (Read state.json for them): \($other | join(", "))" else empty end),
  field("invariants"; (.invariants | list) as $i |
    if ($i | length) > 0 then "", "Invariants of the \(.skill // "owner" | str) skill:", ($i[] | "  - \(str)") else empty end)
' "$state" 2>/dev/null) || summary='state.json did not parse — Read it directly before continuing.'
out+=$'\n\n'"$summary"

# Notes last, newest first into the budget, printed oldest to newest.
mapfile -t notes < <(jq -r --argjson max "$NOTE_MAX_CHARS" '
  (.notes // []) | if type == "array" then . else [.] end | .[] |
  (if type == "string" then . else tojson end) | gsub("\n"; " ") |
  if length > $max then .[0:$max] + "… (cut; full note in state.json)" else . end
' "$state" 2>/dev/null)
# The harness limit is in bytes, and ${#var} counts characters under a UTF-8 locale.
byte_length() {
  local LC_ALL=C
  printf '%s' "${#1}"
}
if (( ${#notes[@]} > 0 )); then
  kept=()
  used=$(( $(byte_length "$out") + 200 ))
  for (( i = ${#notes[@]} - 1; i >= 0; i-- )); do
    line="    - ${notes[i]}"
    line_bytes=$(byte_length "$line")
    (( used + line_bytes + 1 > OUTPUT_BUDGET )) && break
    kept=("$line" "${kept[@]}")
    used=$(( used + line_bytes + 1 ))
  done
  omitted=$(( ${#notes[@]} - ${#kept[@]} ))
  if (( ${#kept[@]} == 0 )); then
    out+=$'\n'"  notes: all ${#notes[@]} are in state.json (the summary above already fills this output's budget)"
  elif (( omitted > 0 )); then
    out+=$'\n'"  notes (newest ${#kept[@]} of ${#notes[@]}; the $omitted older ones are in state.json):"
  else
    out+=$'\n'"  notes:"
  fi
  for line in "${kept[@]}"; do out+=$'\n'"$line"; done
fi

printf '%s\n' "$out"
exit 0
