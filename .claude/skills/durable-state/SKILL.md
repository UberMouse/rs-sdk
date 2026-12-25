---
name: durable-state
description: Keep a run's state in a per-worktree JSON file (`.durable-state/state.json`) that survives compaction, a resumed session and handoff, re-surfaced by a SessionStart hook. Use for long or multi-step runs (a conductor session driving bots), anything with background agents/monitors/game clients in flight, when the user says "track this", "keep state", "remember where we are", "hand off", or before a `/compact`. Other skills (conductor) mix it in and add their own fields; it also works standalone.
---

# Durable state

A **mixin**, not a workflow. It gives any run one file that says where the run is, what is still
running, and what the user told you, so that after a compaction or a resume you re-orient from
disk instead of from a lossy summary.

Why it exists: after a `/compact` + "carry on", conductors that kept their state only in context
forgot their procedure, dispatched agents without their templates, and ended turns with nothing
running. A file plus a hook that points back at it fixed that; prose reminders did not.

## When to use

- A run long enough that it may compact, or that may be resumed in a new session.
- Anything with work **in flight**: background agents, monitors, game clients, open human gates.
- The user asks you to track something across the session, or asks for a handoff.
- A skill you are running says to load this one.

Not for facts git already records (commits, diffs), facts a bot's `lab_log.md` records (game
observations), or scratch that only matters this turn.

## The file

`<worktree>/.durable-state/state.json`, at the **worktree root** (the session's cwd, which is
what the hook receives). It is gitignored: it never enters a PR. Companion files an owner skill
needs (the conductor's `journal.jsonl`) live in the same directory.

**It is the single source.** No HANDOFF.md / PROGRESS.md / STATE.md beside it. The file records
*where* the run is; git records *what* it did.

**One owner per file.** `skill` names the skill whose §Resuming governs the run. Standalone use
sets `"skill": "durable-state"`. Before writing, check for an existing file: if another skill
owns it and its `phase` is not `done`, don't take it over — put your extra state under a
top-level key you name and leave `skill` alone.

## Generic fields

Every field is optional except `skill`. The hook ignores keys it doesn't know, and lists them on
resume so you know to read them.

| Field | Meaning |
|---|---|
| `skill` | owner skill name (a directory under `.claude/skills/`) |
| `sessionId` | the session that owns the run, `$CLAUDE_CODE_SESSION_ID`: written on the first write, and rewritten with your own id on every resume or handoff (the owner is whoever resumed). The `rs-ops` mod's autocompact treats only this session as the conductor (*Autocompact*, below) |
| `phase` | owner-defined string. **`done` is reserved**: the run is finished |
| `goal` | one line: what the run is for |
| `standingInstructions` | the user's instructions that outlive one turn, **verbatim**, never paraphrased |
| `invariants` | rules of the owner skill that drift after compaction; the hook only says which files hold them, so read them from disk on every resume |
| `workingRules` | absolute path of the run's short rules file. Its section `## After a compaction` is then the one reading order after a `compact`: the hook and the autocompact summary both point there, and nothing else lists files to read |
| `loop` | ≤4 lines: the repeating procedure you are executing |
| `tasks` | `[{id, title, status, …owner fields}]`, `status` ∈ `pending` / `in-progress` / `done` / `blocked-needs-human` / `skipped` |
| `inFlight` | `[{kind: "agent"\|"monitor"\|"shell"\|"gate", id, what}]`: everything running that will notify you. Use these three keys: the hook prints `kind id: what` |
| `openGate` | `null` or `{kind, doc, taskId?}`: a human-input surface left open (e.g. a script change awaiting approval). Several at once: a list of those objects |
| `notes` | `[string]`: facts worth surviving a compaction that fit nowhere else. One line each, newest last; the hook prints only the newest that fit its output budget. At each retrospective, move finished `tasks`, dead `workers` and notes older than the last one to `state-archive.json` beside this file |

Owner skills add their own fields as further top-level keys, and say what they mean.

## Write discipline

1. **Write it before the first thing that can outlive the turn** (a background dispatch, a gate,
   the first task), not at the end.
2. **Rewrite it on every transition**: a task dispatched / done / failed; an agent, monitor or
   gate started or finished; a standing instruction from the user; a phase change. Stale state is
   worse than none: the resume trusts it.
3. **Write atomically**, so a crash never leaves half a file:
   ```bash
   S=.durable-state/state.json
   jq '.phase = "run"' "$S" > "$S.tmp" && mv "$S.tmp" "$S"
   ```
   The first write:
   `S=.durable-state/state.json; mkdir -p .durable-state && [ -f "$S" ] || jq -n --arg sid "$CLAUDE_CODE_SESSION_ID" '{skill: "<owner>", sessionId: $sid}' > "$S"`.
   **One transition, one write, no turn of its own.** Every turn re-reads the whole
   conversation, so a turn spent only on a state write is the most expensive bookkeeping there
   is. Fold everything one transition changes (`inFlight`, `tasks`, owner fields) into a single
   `jq` program, and send it in the same message as that turn's other tool calls (the journal
   line, a progress check, the next dispatch). The one ordering limit: an `inFlight` entry needs
   the agent ID its dispatch returns, so it goes in the write that follows the dispatch, together
   with whatever else that turn does. Don't read the file back to check a write you just made:
   the `jq` exit status says whether it landed, and your context already holds the state. Read it
   on resume, or when another agent may have changed it.
4. **Set-once fields are read back, never re-derived.** A value captured at the start of the run
   (a baseline XP snapshot, a base commit) is written once; a resume reads it.
5. **Absolute paths** for anything the hook prints: its reader cannot assume a cwd. Keep the
   shell at the worktree root, too: `cd` elsewhere only in a subshell (`(cd <dir> && …)`). The
   hook looks for the file from the shell's directory first (it falls back to searching every
   worktree for the run that names this session).
6. **`inFlight` is a claim.** Add an entry when you dispatch, remove it when its notification
   arrives. `[]` asserts "nothing is running". A missing or non-array `inFlight` means
   "unknown" — omit it if you aren't tracking background work. Autocompact reads it to decide
   whether an idle conductor is waiting on background work (*Autocompact*, below).
7. **`pending` means runnable.** A task blocked on the user is `blocked-needs-human`, and so is
   every task that depends on it, transitively.
8. **Write `phase: "done"` when the run finishes.** A finished run left at another phase makes
   the resume hook re-orient a session that has nothing left to do.

## Resuming — after compaction, a resume, or a handoff

The SessionStart hook `.claude/hooks/durable-state-resume.sh` (matcher `compact|resume`) finds
the file (the shell's directory and its parents up to the worktree root, else the run in any
worktree whose `sessionId` is this session) and prints a pointer to the owner skill's §Resuming,
then, in at most 8,000 characters, open gates and in-flight entries, which files hold the rules, where
to see what the person is owed, and what else fits (the newest notes last). It never prints the text of
`standingInstructions` or `invariants`. A subagent that compacts gets nothing.

After a `compact`, a rules file named by `workingRules` replaces steps 1 and 2; steps 3 to 5 hold as they are.

1. **Read the owner skill's §Resuming first**, and every file it names for the recorded phase.
   Whatever you remember about the procedure, re-read it.
2. Read the state file with `jq`, every key but `notes` and finished `tasks`, then the newest 20 notes: the hook's
   summary omits owner fields, and a long run's file is too big for one `Read`. `standingInstructions`
   are the user's words and still bind. Then re-claim it, since you are now the owner:
   `S=.durable-state/state.json; jq --arg sid "$CLAUDE_CODE_SESSION_ID" '.sessionId = $sid' "$S" > "$S.tmp" && mv "$S.tmp" "$S"`.
   Except after a `compact`, which keeps your session id: there a `sessionId` naming another
   session means the run is that session's, not yours: leave the file alone and do not resume it.
3. **Check every `inFlight` entry is still alive.** After a `compact` the process survived and
   background tasks may still be running; after a `resume` (a new process) every one of them,
   gates included, is gone. Drop dead entries; re-dispatch or resume what they were doing.
   Judge alive or dead from the live session, never from the summary:
   - A notification (or a re-attached task status) saying an agent *completed* but is waiting on
     its own background work is interim. The agent and its child process are still running.
   - A user message the summary quotes, such as "the system was restarted", happened when it
     happened, not now. A restart is real only if this SessionStart's source is `resume`, or a
     check run now shows the processes are gone (`ListAgents`, `pgrep`). A replacement
     dispatched for a live agent puts two drivers on one job, and stopping the old one with
     `TaskStop` kills its child run.
4. **Re-launch `openGate`** if it is set and its background task is gone.
5. Continue from the first `in-progress` task, then the first `pending` one.

For standalone use, this section *is* the §Resuming the hook points at.

**Handoff.** When the user asks for one, or says they will `/compact`: rewrite the file now and
give them its absolute path and the owner skill's path. That is the whole handoff.

### Autocompact

The `rs-ops` mod (`.claude/skills/rs-ops/README.md`) compacts an idle main session before its
context fills. Its rule 1 compacts a run of `skill` `conductor` or `sdd-loop`, not `done`, whose
`sessionId` is this session, when the main loop is idle over 25% context and `inFlight` holds
anything but a `gate` entry. The compaction is told to keep those entries verbatim,
stay under 12k characters, name the `workingRules` file as the only reading list, and point at
`standingInstructions` instead of copying them. So write
every instruction and every fact the run still needs to this file: the summary will not carry
them. Its summary opens with "Compacted by rs-ops autocompact (rule N,
X%)", and the SessionStart hook then re-surfaces the file as after any compaction: resume as
above. So keep `inFlight` current. A stale entry gets an idle conductor compacted early, and a
missing one keeps it from compacting until the 75% failsafe.

## Mixing it into a skill

A skill that keeps durable state:

1. Tells the reader to load this skill (`Read .claude/skills/durable-state/SKILL.md`) before
   its first write, and doesn't restate the generic contract.
2. Names its `skill` value, its `phase` values, and its owner fields with their meaning and
   when they are written.
3. Sets `invariants` for the rules its conductors drift on after compaction.
4. Has a **§Resuming** section (the hook points there) saying which files to Read for each
   phase, plus any owner-specific resume steps.
