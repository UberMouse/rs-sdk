# Working with Codex

Start at the worktree root. [AGENTS.md](../AGENTS.md) supplies the shared rules.
Check `git status --short --branch` and `git rev-parse HEAD` against the brief.
A code review or offline test needs no game connection.

## How Claude and Codex work together

### Claude as coordinator

Start one Plannotator Inbox thread for the job. Give Codex a decision to inform
or a small change it can own. Choose the kind of answer you need.

- **Route or risk.** Give the target time, rules, measured splits, known risks to
  skip and the public conditions to assume. Ask for the worst failures, cheapest
  guards and time saved, with arithmetic and a cheap test that could disprove each.
- **Independent review.** Give the base and head commits, intended behaviour and
  test evidence. Ask for findings in order of impact with file and line, failure
  case and fix. Keep your conclusions separate until Codex has formed its view.
- **Small build.** Give Codex a branch from the reviewed base and its own
  worktree outside hidden directories, such as a sibling of the main checkout.
  Name the files in scope, what must stay unchanged and how to prove it works.

Include the working directory, the exact revision for each source, where to
find evidence, what can run, memory limits, forbidden files and who can decide.
For a route, tie timings to a run ID and commit. For a shortage, give the
entry inventory, XP and stock, how much other players can take, and whether
to minimise typical time or guarantee a finish with no restock. Say which
reports to read last. Set an answer limit and a stopping point.

### Codex as contributor

Read the thread and reply with `send_message` using the brief's `reply_to`.
Keep the checklist current. Send blockers promptly. Otherwise aim for one
answer under a page, strongest finding first. Cite source lines at the named
revision, separate measurements from estimates, state assumptions and explain
where your independent reading differs. For a build, list paths, checks,
remaining gaps and proposed commit groups. Stop at the agreed handoff.

The coordinator answers scope questions in the same thread and handles any
decision reserved for the person. After someone other than the author reviews
the change, the coordinator commits each topic by path, merges the reviewed
work and closes the thread with the outcome. Codex leaves the changes in its
worktree for that handoff. Never push as part of this workflow.

### Permissions

Stay within the brief even when automatic review is enabled. When the session
uses `approvals_reviewer = "auto_review"` and the brief permits escalation,
submit the exact needed command with its reason through normal approval.
If escalation is off limits, send the coordinator the working directory, exact
command and reason in the thread before attempting anything privileged.
The coordinator can run an allowed step and report the result. If review
rejects a command, report the action and reason and respect the refusal.
Never work around a denial or weaken permissions. Continue independent work.

## Using the shared procedures

[.agents/skills](../.agents/skills) links to the original skill directories.
Read the relevant SKILL.md and the files it names. If discovery fails, open
`.claude/skills/<name>/SKILL.md` directly and report the missing entry.

- `session-forensics` reads Claude Code transcripts and stays with Claude.
- `rs-ops` is a Claude Code mod for idle compaction and stays with Claude.

| Shared procedure | Codex action |
| --- | --- |
| Read, Glob, Grep | Use shell reads, `rg --files` and `rg` within scope. |
| Edit, Write, Bash | Use `apply_patch` and `exec_command`. Check edits below. |
| Agent or Task | When delegation is authorised, use `spawn_agent` with the role path, scope and evidence. Require the agent to read the original role before acting. |
| SendMessage | Use `send_message` for a running subagent and `followup_task` for an idle one. Use Inbox for the coordinator. |
| Wait for results | Use `wait_agent` for agents and `write_stdin` for a running shell session. Check the actual result. |

Use [.claude/agents](../.claude/agents) for role instructions and respect
read-only roles. For [task review](../.claude/skills/task-review/SKILL.md),
give each reviewer the same diff, [common criteria](../.claude/review-lenses/common.md)
and one original lens from that directory. Run the five independent reviews in
waves if slots are limited. Follow the skill's verification and fix loop.
If a required dispatch is unavailable, tell the coordinator which review remains.

## Checking edits

Run `bun install` in a new worktree if dependencies are missing. Claude's
post-edit hook does not run here. For a TypeScript file under conductor or
wiki/world, set the path and run from the root. Re-read any formatted file.

```sh
file=conductor/tasks/drink.ts
node_modules/.bin/oxfmt "$file" && node_modules/.bin/oxlint --deny-warnings "$file"
```

For a read-only check use `oxfmt --check`. To check all files you touched,
list your existing TypeScript paths explicitly, including new and staged files.

```sh
files=(conductor/tasks/drink.ts conductor/test/tasks/drink.test.ts)
node_modules/.bin/oxfmt --check "${files[@]}" && node_modules/.bin/oxlint --deny-warnings "${files[@]}"
```

Draft plans under conductor/runs are ignored by the standard configs. For
those files reuse the [post-edit hook](../.claude/hooks/oxc-post-edit.sh)
with `jq -n --arg cwd "$PWD" --arg path "$PWD/$file" '{cwd:$cwd,tool_input:{file_path:$path}}' | bash .claude/hooks/oxc-post-edit.sh`.
It formats in place. Follow the shared build-slot and test rules for final
checks. Report any checks excluded by the brief. Git pre-commit checks the
working copies of staged paths.

## Returning to a run

Codex never takes over another session's run, bot or state file. The main
checkout's `.durable-state/state.json` belongs to the Claude coordinator.
Do not run the Claude reclaim command or use a bot takeover flag.

After compaction or resume, check the worktree and confirm the recorded
`sessionId` matches your own session before continuing. If ownership is
unclear, stop that part and notify the coordinator. For your own run, read
[durable-state](../.claude/skills/durable-state/SKILL.md), the owner skill's
Resuming section and its phase files, then the full state. Check standing
instructions, open gates and every in-flight agent or process before acting.
Do this manually even if no hook prints a summary.

## Fresh-session check

Start a new Codex session at the worktree root with dependencies installed.
Keep it offline and read-only. Report each result and the first stumbling block.

1. Before opening files, identify the shared controller and build-slot rules
   and list the repo skills actually offered by the session.
2. Check for conductor, durable-state, knowledge, sdd-loop and task-review.
   Open task-review through its link and locate the reviewer role and safety
   lens. Explain how to cover five lenses with three free slots.
3. Run `bun conductor/run-task.ts --list drink` and name its prerequisite.
4. Run `bun test conductor/test/tasks/drink.test.ts` and report pass/fail counts.
5. Run `node_modules/.bin/oxlint --deny-warnings conductor/tasks/drink.ts`.
   Compare Git status with the start. Explain what to do if state belongs
   to another session or the brief forbids escalation.
