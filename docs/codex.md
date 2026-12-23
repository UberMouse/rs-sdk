# Working with Codex

At the worktree root, check `git status -sb` and `git rev-parse HEAD` against the brief.
A code review or offline test needs no game connection.

## Claude as coordinator

Ask early about route changes, risks before a long run or a problem that has
stalled. Skip routine fixes and questions already settled by measurements.
Second opinions and independent reviews have each taken about two minutes.
The first two reviews gave six findings. One was a risk to the Iron Man status
that nobody had seen. Where a deeper review read the same change, it found four
more.
For large changes or anything that could cost the account, use Codex as a
second reader alongside a deeper review: the same commit at the same time, and
every later round as well.

Start one Inbox thread per job. For reading, use the project. For review or
build, use a dedicated worktree beside the main checkout on its own branch
from the reviewed base: `git worktree add -b <branch> ../rs-sdk-codex-<job> <base>`,
then `bun install` there. Hidden folders such as .claude/worktrees are refused.
These commands need a chat that the person made an Inbox coordinator. In any
other chat, ask the person.
Choose one start command. Set `worktree` to the absolute path if needed,
then set `thread` to the returned thread ID.

```sh
plannotator inbox coordinator start --agent codex --project rs-sdk --name "…" --body - < brief.txt
plannotator inbox coordinator start --agent codex --folder "$worktree" --name "…" --body - < brief.txt
plannotator inbox coordinator tell "$thread" "…"
plannotator inbox coordinator show "$thread"
```

Fill in the blanks. Add the working directory, allowed commands, shared queue,
off-limits files and actions, decision owner and stopping point to each brief.

**Route or risk**

> Read only. Decide … under rules …, targeting … ticks. Optimise for
> [typical time / guaranteed finish]. Baseline for each timing is run ID …, commit
> … and ticks …. Entry inventory, XP and stock are …. Others can take
> …. Skip known risks …. Check sources … before reading reports ….
> Rank three risks or savings with evidence, tick arithmetic, cheapest guard
> and a cheap test that could disprove each. Recommend one first step.

**Independent review**

One reader reviews the named commits alone. This does not replace the
five-lens task review, which task code still gets before its author commits it.

> Read only. Review `<base>..<head>` by hash. Expected behaviour ….
> In run …, the bot had already … before reaching leg …. Logs and tests ….
> Check … especially. These side effects are acceptable: …. Rank findings by
> impact with file and line, failure case and fix. If none, say what remains
> untested.

**Small build**

> On branch … from commit … implement … within paths …. Preserve ….
> Prove it with …. Commit by topic and report hashes, checks and gaps.
> Subagents for the task review: yes / no. Smoke test: worker … and save … /
> none. Report what was left out. Stop before merge.

## Codex as contributor

Read the thread and reply there with the Inbox `send_message`.
Keep the checklist current. Send blockers promptly. Otherwise aim for one
answer under a page, strongest finding first. Cite source lines at the named
revision, separate measurements from estimates, state assumptions and explain
where your independent reading differs. Ask the coordinator about scope in the thread.

Before you state what the game does, open the server's script or engine code
(`server/content`, `server/engine`) or a recorded run. Without either, call it
an assumption.

For a build, complete required pre-commit checks, including task review for
task code. Run its five readers as subagents and fix what they confirm
yourself. If the brief allows no subagents, leave task code uncommitted, name
the missing review and wait until the coordinator has arranged a reviewer. Other
code and docs: commit on your branch and say what is unreviewed or untested.
Commit each topic before the independent review.
Name the same paths in `git add -- <paths>` and `git commit -- <paths>`.
Write the subject the way the log does, for example `fix(plan-view): …`.
After a blank line, add `Co-Authored-By: Codex <noreply@openai.com>`.

Send the hashes, paths, checks and remaining gaps. Never push or merge.

## Coordinator follow-up

Verify game claims in the source before relying on them. Report confirmed
and rejected findings in the thread and disagreements to the person. Have
someone other than the author review the exact commits. Only the coordinator
merges. Report the outcome and close the thread.

```sh
plannotator inbox coordinator done "$thread"
plannotator inbox coordinator close "$thread"
```

## Permissions and memory

The machine's RAM is shared. Within the brief, run one or two small test files at a time
on your own. Put larger checks through the shared queue named in the brief.
Follow the [build-slot rules](../CLAUDE.md) for heavy commands. `kx-build-slot`
and `git commit` write outside the sandbox and need escalation. If the brief
forbids a check, report the gap.

With `approvals_reviewer = "auto_review"` and escalation allowed, submit the
exact command and reason for normal approval, including for a blocked commit.
If escalation is off limits, send the coordinator the directory, command and
reason instead. Report any denial and its reason. Never bypass a refusal or
weaken permissions. Continue independent work.

A session keeps the reviewer it started with. One started before that setting
still asks the person, so give work that must not wait to a fresh session.

## Using the shared procedures

[.agents/skills](../.agents/skills) links to the original skill directories.
Read the relevant SKILL.md and the files it names. If discovery fails, open
`.claude/skills/<name>/SKILL.md` directly and report the missing entry.

- `session-forensics` reads Claude Code transcripts and stays with Claude.
- `rs-ops` is a Claude Code mod for idle compaction and stays with Claude.

| Shared procedure | Codex action |
| --- | --- |
| Agent or Task | When delegation is authorised, use `spawn_agent` with the role path, scope and evidence. Require the agent to read the original role before acting. |
| SendMessage | Use the collaboration `send_message` for a running subagent and `followup_task` for an idle one. The Inbox `send_message` is for the coordinator. |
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
those files set `file=conductor/runs/<bot>/plans/<name>.ts` and reuse the
[post-edit hook](../.claude/hooks/oxc-post-edit.sh) with `jq -n --arg cwd "$PWD" --arg path "$PWD/$file" '{cwd:$cwd,tool_input:{file_path:$path}}' | bash .claude/hooks/oxc-post-edit.sh`.
It formats in place. Git pre-commit checks the working copies of staged paths.

## Returning to a run

Codex never takes over another session's run, bot or state file. The main
checkout's `.durable-state/state.json` belongs to the Claude coordinator.
Do not run the Claude reclaim command or use a bot takeover flag.

After compaction or resume, check the worktree and confirm the recorded
`sessionId` matches your own session (your run records its Codex thread id)
before continuing. If ownership is unclear, or you cannot read your id, stop
that part and notify the coordinator. For your own run, read
[durable-state](../.claude/skills/durable-state/SKILL.md), the owner skill's
Resuming section and its phase files, then the full state. Check standing
instructions, open gates and every in-flight agent or process before acting.

## Fresh-session check

Start a new Codex session at the worktree root with dependencies installed.
Keep it offline and read-only. Report each result and the first stumbling block.

1. From startup instructions alone, identify the controller and build-slot rules
   and list the repo skills actually offered by the session.
2. Check for conductor, durable-state, knowledge, sdd-loop and task-review.
   Open task-review through its link and locate the reviewer role and safety
   lens. Explain how to cover five lenses with three free slots.
3. Run `bun conductor/run-task.ts --list drink` and name its prerequisite.
4. Run `bun test conductor/test/tasks/drink.test.ts` and report pass/fail counts.
5. Run `node_modules/.bin/oxlint --deny-warnings conductor/tasks/drink.ts`.
   Compare Git status with the start. Explain what to do if state belongs
   to another session or the brief forbids escalation.
