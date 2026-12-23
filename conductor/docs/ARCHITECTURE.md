# Conductor architecture

One page for a reader new to the repo. How to run things is in [`../README.md`](../README.md); this says
what the pieces are and where they live. Paths are relative to the repo root.

## How a run flows

```
bun conductor/run-task.ts <bot> --plan <file> | <task> --params '<json>'     conductor/run-task.ts
   │  argument parsing, --until stops, --takeover                              conductor/lib/run-cli.ts
   ▼
plan      definePlan({ name, requires, phases })                              conductor/lib/plan.ts, conductor/plans/*.ts
   │  after every phase the first phase whose `when` holds runs next
   ▼
phase     phase(task, params, { when, until, onFail })                        conductor/lib/plan/runner.ts
   │  one whole task run
   ▼
task      defineTask({ params, guards, preflight, steps })                    conductor/lib/task.ts, conductor/tasks/*.ts
   │  the engine runs the first step whose `when` passes                      conductor/lib/engine.ts
   ▼
step      a generator that yield*s ops                                        conductor/actions/*.ts
   │  ops yield commands (send, wait, ticks, log)                             conductor/core/op.ts
   ▼
interpreter  runs each command against a Driver                               conductor/core/interpret.ts
   ▼
driver    LiveDriver -> SDK -> gateway -> game; TimelineDriver in unit tests  conductor/core/drivers/
```

A single task run skips the plan and phase levels. A route (`conductor/routes/*.ts`) sits above plans:
legs run back to back toward absolute goals; see [`route-runner-design.md`](route-runner-design.md).

Steps never touch the SDK. Every wait is a game tick, and at every wait the engine runs the guards
(death, low HP, Wilderness, dialogs, leftover interfaces: `conductor/lib/interrupts.ts`), the `--until`
stops, the watchdog (`conductor/lib/watchdog.ts`) and the step's tick budget. A task therefore carries no
threat or timeout handling of its own. The run ends in one `TaskResult` printed as `RESULT <json>`; a plan
branches on its `code` (declared in the task's `outcomes`), never on the reason text. Design:
[`interruptible-tasks.md`](interruptible-tasks.md).

## Where things live

| Concept                                                              | Where                                                                                                                                                                                                            |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task contract (`defineTask`, `TaskResult`)                           | `conductor/lib/task.ts`                                                                                                                                                                                          |
| Engine: step selection, guards, stops, watchdog                      | `conductor/lib/engine.ts`, `conductor/lib/interrupts.ts`                                                                                                                                                         |
| Task catalog (what `--list` prints)                                  | `conductor/lib/catalog.ts`, tasks in `conductor/tasks/` (reference: `woodcutting.ts`)                                                                                                                            |
| Ops (what a step composes)                                           | `conductor/actions/`, walking in `conductor/actions/walk.ts` and `conductor/actions/walk/`                                                                                                                       |
| Op commands, interpreter, drivers                                    | `conductor/core/op.ts`, `conductor/core/interpret.ts`, `conductor/core/drivers/`                                                                                                                                 |
| What a plan is written against (`phase`, `definePlan`, the view `v`) | `conductor/lib/plan.ts`                                                                                                                                                                                          |
| What runs a plan                                                     | `conductor/lib/plan/runner.ts` (the loop), `select.ts` (which phase is next), `phase-run.ts` (one phase run), `rails.ts` (going nowhere), `kit.ts`, `settle.ts`, `view.ts`, `run.ts` (shared state), `result.ts` |
| Promoted plans                                                       | `conductor/plans/` (reference: `chop-burn.ts`); drafts in `conductor/runs/<bot>/plans/`                                                                                                                          |
| Plan builders and helpers                                            | `conductor/plans/lib/`                                                                                                                                                                                           |
| Quest ids and tab progress                                           | `conductor/lib/quests.ts`                                                                                                                                                                                        |
| Routes                                                               | `conductor/lib/route.ts`, `conductor/routes/`                                                                                                                                                                    |
| Slayer                                                               | `conductor/lib/slayer.ts`, `conductor/lib/slayer/`                                                                                                                                                               |
| Named places (banks, furnaces, ...)                                  | `conductor/lib/places.ts`, `conductor/docs/named-places.md`                                                                                                                                                      |
| World index the tasks read                                           | `wiki/world/`, [`world-index.md`](world-index.md)                                                                                                                                                                |
| Scripted-world tests                                                 | `conductor/test/simulate.ts`, `conductor/test/world.ts`; integration in `conductor/test/integration/`                                                                                                            |
| Local stack                                                          | `conductor/local/up.sh`                                                                                                                                                                                          |
| Scenario saves                                                       | `conductor/saves/`, [`parallel-bots.md`](parallel-bots.md)                                                                                                                                                       |

## Plan builders and the quest-step layer

`conductor/plans/lib/` holds what plans share so each states only what is its own:

- `phases.ts`: builders for the repeated phase shapes (`at`, `bankAt`, `buy`, `dialog`, ...), each returning
  `phase(task, params, opts)` with params type-checked against the task's schema.
- `view.ts`: predicate helpers (`px`, `pz`, `near`, ...) that plans had each re-declared.
- `quest-plan.ts`: `questPlan(id, def)`, which adds the quest-tab requirement and a done-when-the-quest-is
  `until`.
- `quest-steps.ts`: `questSteps`, a table of steps that compiles to the phase list a quest plan would write by
  hand. A stage condition (`stage(...)`, `ledger(...).at(...)`) is declared once and ANDed into the `when` of
  every phase inside it. Design: [`refactor-r4-design.md`](refactor-r4-design.md); usage in
  [`plans.md`](plans.md) (Quests); example `conductor/plans/gertrudes-cat.ts`. What it does not cover goes in a
  `task` or `raw` step. Most quest plans are written this way; `dorics-quest.ts`,
  `ernest-the-chicken.ts`, `goblin-diplomacy.ts`, `jungle-potion.ts`, `romeo-juliet.ts` and `witchs-potion.ts` in
  `conductor/plans/` are still hand-written phase lists under `questPlan`.
- `waterfall.ts`: the one quest body two plans share.

A quest's exact journal stage (when the quest tab is too coarse) comes from the `journal` task
(`conductor/tasks/journal.ts`), which reads the quest journal; a plan's predicates read it with
`v.journalSays` and `v.journalAge`, or, by the scripts' own stage names, with `stageIs` and `stageIn`
(`conductor/lib/quest-stage.ts`; example `conductor/plans/holy-grail.ts`).

## Telemetry

Everything a run records lands in `conductor/runs/<bot>/` (gitignored).

- Logs: a task's `<stamp>-<task>.ndjson`, a plan's `<stamp>-plan-<name>.ndjson` (names and parsers in
  `conductor/lib/run-logs.ts`); results carry the world delta from `conductor/lib/run-ledger.ts`.
- Recording: every run keeps `<runId>.ticks.ndjson.gz` (`conductor/core/drivers/recording.ts`), what the code
  observed and every command it sent. `conductor/tools/replay.ts` re-runs the current code on it
  (`conductor/core/drivers/replay.ts`) and prints the first command that differs.
- Watchdog: `conductor/lib/run-watchdog.ts` (loop, stall, idle, overrun) and `conductor/lib/run-efficiency.ts`
  analyse a plan's log; `conductor/lib/live-watchdog.ts` runs them inside `run-task --plan`,
  `conductor/tools/watchdog.ts` outside it.
- Tick rate: `conductor/lib/tick-rate.ts` measures the engine tick so every figure stays in 400 ms game time.

## Lint layers

- Code: oxfmt and oxlint (`.oxfmtrc.json`, `.oxlintrc.json`) plus `tsc`, all under `bun run verify:conductor`.
- Plans: `conductor/tools/lib/plan-lint.ts` holds the errors that fail the plan test;
  `conductor/lib/plan-warnings.ts`, `conductor/lib/plan-coverage.ts` and `conductor/lib/setup-audit.ts` hold
  warnings for a plan that only works from the state it was proven in. `conductor/tools/plan-lint.ts` prints
  them; `conductor/tools/plan-equiv.ts` (oracle `conductor/lib/plan-equiv.ts`) checks a refactored plan
  decides as its base did.
- Tasks and agents: `.claude/review-lenses/` (the `task-review` skill) and `.claude/agents/task-author.md`.

## Tools

`conductor/tools/`, each documented by `--help`; the ones a reader meets first:

| Tool                                | Does                                                                                     |
| ----------------------------------- | ---------------------------------------------------------------------------------------- |
| `client.ts`, `screenshot.ts`        | a watchable game client for a bot; a PNG of its canvas                                   |
| `stats.ts`, `progress.ts`           | XP/hr per method over every run; distance to a maxed account                             |
| `save.ts`, `load.ts`, `library.ts`  | snapshot and restore a bot's save; load one into a worker; the scenario library          |
| `replay.ts`, `capture-state.ts`     | replay a recorded run on current code; save live state as a test fixture                 |
| `watchdog.ts`, `watchdog-replay.ts` | check a plan's log for stuck runs; how often alarms were real                            |
| `plan-lint.ts`, `plan-equiv.ts`     | plan warnings; plan equivalence between two versions                                     |
| `plan-view.ts`                      | a page following the plan or task a bot runs (read-only; [`plan-view.md`](plan-view.md)) |
| `places.ts`, `journal.ts`           | names a plan may pass to `place()`; append a dispatch to the journal                     |

## Agents

The conductor session and its subagents (`.claude/skills/conductor`, `.claude/agents/`) choose goals and
write, review and run tasks and plans; the roadmap is `conductor/roadmap.md`. Knowledge goes in `learnings/`
and `wiki/` per `.claude/skills/knowledge`.
