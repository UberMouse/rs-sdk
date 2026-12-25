# Conductor

An Opus conductor session works a bot toward a maxed account over many runs. It picks
objectives and methods; subagents run tasks, write and review them, and keep the knowledge base
current; the tasks themselves are deterministic programs that grind without an LLM in the loop.

```
conductor (Claude Code session, .claude/skills/conductor)
 ├─ task-runner          owns a goal or a route: writes and runs plans, debugs them (world vs script)
 ├─ knowledge-curator    once per runner report: folds what it taught into learnings/ + wiki/
 ├─ task-author          writes/fixes tasks, smoke-tests them
 │    └─ task-review     5 lens reviewers + verifier -> fix -> commit or revert
 └─ retrospective        every 10 runs: outcomes + agent transcripts -> roadmap, proposals
       │
       ▼
 bun conductor/run-task.ts <bot> --route <name> --until ticks:<n>         →  LEG <json> per leg, RESULT <json>
 bun conductor/run-task.ts <bot> --plan <file> --until <stop>              →  RESULT <json>
 bun conductor/run-task.ts <bot> <task> --params '<json>' --until <stop>   →  RESULT <json>
```

The flow from `run-task` down to the SDK, what each concept is and where it lives:
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). A run's recording (`conductor/runs/<bot>/<runId>.ticks.ndjson.gz`,
about 47 KiB a minute) lets `bun conductor/tools/replay.ts <file>` re-run the current task code on it and print the
first command that differs. The reference task is `conductor/tasks/woodcutting.ts`; the authoring rules are in
`.claude/agents/task-author.md`.

### Tests

| Layer                                                                                                                                                                      | Where                         | Run                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| Unit: ops, interpreter, engine, tasks on scripted worlds (`simulate` in `test/simulate.ts`, `world()` builders and captured fixtures in `test/world.ts`, `test/fixtures/`) | `conductor/test/`             | `bun test conductor` (no server)                                                                     |
| Integration: ops, one smoke run per task and the replay of a recorded run, against the real local engine, one fresh bot each                                               | `conductor/test/integration/` | `bun run test:integration [filter]` (needs the local stack; `RS_ITEST_INSTANCE=<n>` for an instance) |

How to write a test, the helpers there are and the rules: [`test/README.md`](test/README.md).

A new task (or a new or rewritten step in one; contract T8 in
`.claude/review-lenses/contract.md`) has both: unit tests for its success, failure and guard
scenarios, and a smoke test. Any changed task needs its smoke test to pass. `bun conductor/tools/capture-state.ts <bot> --name <fixture>` records a fixture from a
(throwaway) bot's live state.

**Checking a change.** Commit it and run `bun conductor/tools/check.ts <commit>` (`.` for uncommitted files). In a
worktree that is on the commit it uses the files there. From any other folder it takes a checkout of its own, one of five
kept in `<main checkout>-checks/` (`tools/lib/checkout.ts`; 240 MB of files each, packages linked from Bun's cache): one
check at a time, on the packages of its own lockfile, made again when it broke or holds a file git does not know. It runs
the tests the change reaches, the plan, engine and task tests whole once any source changed, the route tests the change
reaches (`--full-routes`: all). Format, lint and the type check of every file come first: a red one ends the check without
a test run. Then the rules (`RULES` in `tools/lib/check.ts`: the plan lint, the catalog, the tables over all plans, tasks and
legs; 14 files, some 20 seconds): a red one ends the check too, unless `--go-on` or `--again` asks for everything. The tests run in shards of about 25 seconds, a process for each file, and each shard waits by itself in the
machine's test queue (`tools/onetest.sh`: first come first served, and several side by side while there is room) with the
memory its files took last time (`.durable-state/test-figures/`, `tools/lib/test-shards.ts`). Past the rules every test
runs, whatever failed before it, and the exit code says whether any did. While building, `check.ts . --files --list` only names the tests that import
what you changed, with the seconds each takes, and `check.ts . --files` runs them
(with nothing uncommitted: of all this branch changed), always with the rules; it exits 2 when there is none to run. The answer is
kept in the main checkout's `.durable-state/checks/`, named by the files that matter:
nobody runs the same state twice, `check.ts --show <commit>` prints it, and a commit of learnings alone has it already.
A test that passed is not run again while all it depends on is the same (`tools/lib/kept.ts`, `.durable-state/test-kept/`):
of each module it loaded the top level and the functions it entered, every file it read, folder it listed, path it
looked for and environment variable it asked for, the lockfile, the installed packages and bun. So the merge of two checked branches runs what the merge changed, and an edit of a widely
used module the tests that enter what was edited. What the trace writes down was held against `strace` on some 90 test
files (24 Dec 2026): no read was missed. Not kept: a test that starts another program. Not seen: the clock, chance, a
server. So each check runs some kept passes again, about 20 seconds of them; one that fails twice is said
loudly, and no kept pass is used until the conductor has read why and removed `test-kept/WRONG`. Kept passes are for
changes and batches on their way to `next`. A new `main` and the real run always need `check.ts <commit> --full-routes --again`:
it uses none, watches nothing, compares with the last commit that had such a run (every test if none had) and sets
`RS_FULL_RUN`, by which a test that takes a sample takes all. A check and `land.ts` say so when what they made is not that.
It does not run the world check (`verify:conductor`), the integration tests or the engine's own tests, and says when a
change touches the server.

Any other heavy run (tests of more than 2 files, a typecheck, a replay) goes through
`conductor/tools/onetest.sh <label> <command...>`, the same queue, which also takes the build slot; `replay.ts` does so
itself. No job starts unless its need leaves 3 GB available, the first of the queue neither (after ten minutes there 2 GB
will do; it says once a minute what it waits for), and one that fits starts before its turn: say the need with `ONETEST_NEED=<MB>` (one bun test
process: 400 to 2,500; without it a `bun test` that names its files counts what they took in the last checks, a type check
1,700 and the rest 2,500), and it hardly waits. What it runs may take 7 GB of memory together (`ONETEST_MEMORY`); over it the kernel kills the biggest process, and
a check says which test files died. Without a working `systemd-run` there is no limit, and it says so.
No job starts with less than 10 GB free on the disk of the repository (`ONETEST_DISK=<MB>`, `none` for no limit); it names the
three biggest scratch folders. An agent's worktree: `bun conductor/tools/worktree.ts new <branch> <commit>` starts a branch
(never by `git reset --hard`) with its packages installed; `worktree.ts done <name> --scratch <your folder> [--remove]` keeps
its recordings and removes its source extracts.
Tests run with `BUN_JSC_forceRAMSize=500000000` (a check and `onetest.sh` set it): bun's engine lets its heap grow
with the machine's memory, and told of 0.5 GB a heavy test file holds a third to half less and takes up to a tenth
longer. Say another value to override it. A peak in `test-figures` measured under another value is dropped at the next
run.

A file passes only when bun counted tests in it and none failed. The web client's tests take game files from the local
server (`LITE_TEST_ORIGIN`, default `http://localhost:8888`); with none there the check is `NOT WHOLE` and counts them as
`skipped`. On `next`, uncommitted
files there included, every test runs until one such whole run is on record; what a branch passed does not stand for it. `--base` nearer than the one it finds makes no whole check.

Which tests a change reaches is worked out from the imports and from the paths a module names in its strings, programs
it starts included (`tools/lib/test-graph.ts`); no list is kept. A path put together only at run time from parts no
module writes down is missed: write it as one string or one `join()`. A new way of loading code wants a look with
`strace -f -e trace=openat bun test <file>` against what the graph says.

**Landing** (the conductor's): `bun conductor/tools/land.ts <commit> --objective <name> --verdict "<text>"` merges into
`next` in its worktree, writes the journal line and `.durable-state/next.json` (what `next` holds, and whether it is
checked). It refuses a commit without a verdict or a passed check. `--check` makes the check, of the commit and of its merge
with `next`, lands that merge and prints one line, one landing at a time; had `next` been moved by hand meanwhile, it is refused. Several ready commits go in with
`land.ts --batch <file>`, a line each of `{"commit", "objective", "verdict", "line"}`: one whole check of them all merged; the
commit a red test came with is found and left out, as is one in conflict, and the rest lands. `--unchecked "<why>"` is for a
batch merged by hand and checked right after, with `check.ts HEAD` in the worktree of `next`.

**A new `main`** is made only by `bun conductor/tools/land.ts --main <commit>`: it moves `main` and `staging` forward when that very
commit has a green `check.ts <commit> --full-routes --again` and every quest leg at its goal without a death on record, and names
all that is missing when not. `tools/quest-legs.ts`, run in a clean checkout of the commit, writes the legs to
`.durable-state/quest-legs/<commit>.json`. A changed `CLAUDE.md` or `AGENTS.md` also needs `--with-docs "<what the person agreed to>"`.
It never pushes.

`run-task` refuses to start when the bot is already in combat or another controller is attached
(`<bot> already has N controller(s) attached`); `--takeover` pre-empts the other controller. The
gateway enforces the same rule for every script: a second control connection is refused unless
it asks for takeover.

## Parallel testing: worker accounts and the save library

Only task-runner dispatches drive the main bot, and only their runs count as progress. Authors
and fix authors test in parallel on **worker accounts** (`WORKER=true` in their `bot.env`),
each loaded from a save in the scenario library. Design and rationale:
`docs/parallel-bots.md`.

```bash
bun conductor/tools/library.ts list                                  # scenario saves in conductor/saves/
bun conductor/tools/load.ts conductor1w1 lib:wc-lumbridge-1 --client --create  # load one into a worker, log it in
bun conductor/tools/load.ts conductor1w1 bot:conductor1 --client     # or a live copy of the main bot
bun conductor/tools/save.ts snapshot conductor1w1 my-scenario --library --purpose "..."  # file a new scenario
bun conductor/tools/library.ts generate <name> --spec '<json>' --purpose "..."          # or build one from a spec
```

Saves go through the engine's management port (web port + 10: `:8898` on the shared stack), served only when the engine runs with
`SAVE_ENDPOINTS=true` (`up.sh` sets it): `GET /save/<name>` exports a player's current save
without logging it out and says which file the engine reads; `POST /kick/<name>` logs a player
out server-side. MCP `execute_code` keeps a bot's control lease between calls until `disconnect_bot`.

## How it learns

| Loop                                                              | Where it lives                                                                                                                                                                          |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Game knowledge: spots, requirements, hazards, gear, SDK gotchas   | `learnings/`, `wiki/skills/`, `wiki/quests/` (rules: `.claude/skills/knowledge`)                                                                                                        |
| Which method is best                                              | `bun conductor/tools/stats.ts <bot>` over every run; `--methods` sets each curated method's plan runs beside its floor (`wiki/world/methods.ts`); explore/exploit in the conductor loop |
| How far from max, how fast                                        | `bun conductor/tools/progress.ts <bot>`                                                                                                                                                 |
| What was stocked and never used, XP past 99                       | `bun conductor/tools/supply-audit.ts <bot> [--root <checkout>]` (from its saves and recordings)                                                                                         |
| Work against idle between runs, in game hours                     | `bun conductor/tools/pace.ts <bot> [--since <iso>]` (from the journal's run lines)                                                                                                      |
| Names a plan may pass to `place()` (banks, furnaces, anvils, ...) | `bun conductor/tools/places.ts [kind] [text]`                                                                                                                                           |
| Journal a dispatch with a real UTC stamp                          | `bun conductor/tools/journal.ts <kind> <objective> --verdict ... [--result ...]` (see `--help`)                                                                                         |
| What to do next                                                   | `conductor/roadmap.md` (Now, Backlog, Max route, Experiments, Review follow-ups)                                                                                                          |
| Code quality                                                      | `.claude/skills/task-review` with lenses in `.claude/review-lenses/`                                                                                                                    |
| How the agents themselves work                                    | the retrospective reads transcripts via `.claude/skills/session-forensics`                                                                                                              |
| Undo a bad experiment                                             | `bun conductor/tools/save.ts snapshot <bot> <label>` before it, `restore <bot> <label>` after                                                                                           |
| How often watchdog alarms were real                               | `bun conductor/tools/watchdog-replay.ts <bot>... [--since <date>]` (verdicts from `journal.ts alarm`)                                                                                   |
| Would changed code decide differently on a past run               | `bun conductor/tools/replay.ts conductor/runs/<bot>/<runId>.ticks.ndjson.gz [--task-dir <dir>]`                                                                                         |

## Local stack

```bash
conductor/local/up.sh                              # gateway :7780 + engine :8888, builds on first run
conductor/local/up.sh --instance 1                 # an isolated stack (gateway :17780, engine :18888); stop: down.sh --instance 1
conductor/local/up.sh --instance auto --owner me   # claim and start a free one (never by number from memory)
conductor/local/up.sh --list                       # which instances are up, and whose
bun conductor/tools/client.ts conductor1           # Chrome window running the bot: watch it play
bun conductor/tools/client.ts conductor1 --headless
#   GPU is off by default (--gpu to opt in) and frames are capped (--fps=<n>, default 15/10):
#   on a VMware guest a GPU-accelerated window filled vmwgfx memory and stalled the desktop.
bun conductor/tools/screenshot.ts conductor1       # PNG of the game canvas (path on stdout)
```

Run the stack from the main checkout: its `server/engine` holds the database and player saves
(all gitignored). Worktrees share that server; `save.ts` and `load.ts` ask the engine where its
saves are, so they work from any checkout. A stack whose management port is not its web port + 10
is reached with `RS_MANAGEMENT_ORIGIN=http://host:port`.

The Grand Exchange is off locally (`GE_ENABLED=false`): while `data/market.sqlite` exists the
engine loads players from its checkpoints instead of their `.sav` files, so `up.sh` refuses to
start the engine until that file is retired.

On NixOS, `conductor/local/migrate-sqlite.ts` stands in for `bun run sqlite:migrate` (Prisma has
no engines for NixOS); `up.sh` runs it.

## Tick rate

`up.sh` runs the engine at `NODE_TICKRATE=200` (the user's 2x decision of 2026-12-20; upstream is 400, and
`NODE_TICKRATE=400 up.sh` restores it). The tick length is not fixed, so every figure is in 400 ms game time:

- `run-task.ts` measures it at the start of a run (`lib/tick-rate.ts`, `measureTickMs`: the gateway `/status` tick
  counters, until it is within 2.5%) and records `tickMs` in the RESULT, the task and plan log start events
  and the ticks file header. A log with no `tickMs` is a 400 ms run (everything before 2026-12-20 ~05:15Z). When it
  can't be measured the run records `tickMsUnknown` and no `tickMs`: a plan's own phase ticks then give it, and any
  other such run is left out of every rate. Logs before 2026-12-22 say `tickMsAssumed` with a guessed 400; they read the same way.
- `stats.ts` XP/hr (and `--methods`, so the `measured` figures and percent of floor) divide by game hours:
  tick count x 400 ms, i.e. wall duration x tickMs / 400. plan-view's XP/h likewise. The run-watchdog's thresholds
  (loop, stall, idle, overrun) are game time, scaled by the log's tickMs: 30 game minutes of stall is 15 wall minutes at 200 ms.
- `--until minutes:N` is wall-clock minutes (twice the game time at 200 ms). It follows the host clock, so a VM suspend or clock jump fires it early (`slayer-chaeldar` ended "reached 170 min" after ~870 game ticks, 2026-12-21): for a long run, use `ticks:N` or `xp:`/`level:` stops. [v 2026-12-21 conductor4 local] `--until ticks:N` counts game ticks
  from the run's start (150 = one 400 ms game minute): use it when the game time matters.
- The SDK's millisecond timeouts and the engine's `silent` windows (tick counts x 400 ms) are left alone: at 200 ms they
  only get more lenient.

## Tasks

```bash
bun conductor/run-task.ts --list            # index: one line per task
bun conductor/run-task.ts --list mining     # a task's description, rules, outcome codes, spots and params
bun conductor/run-task.ts conductor1 woodcutting --params '{"area":{"x":3195,"z":3220}}' --until minutes:1
```

Two flags let `run-task` do the runner's bookkeeping. `--objective <title> --journal <abs path>`
(given together, on a task or a plan run) make it append the run's mechanical journal line itself when
the run ends, whatever the status (a signal's RESULT included): kind `run`, the objective, `task`
(`plan:<name>` for a plan), `command`, `result` (`<runId> <status>: <reason>; +xp; <duration>`) and a
verdict `<status>: <reason>`; nothing for a run that never opened a log. The line is built by
`conductor/lib/journal.ts`, shared with `tools/journal.ts`. And a plain (non-plan) task run that follows
another plain run in `conductor/runs/<bot>/` that started within 30 minutes of it (a plan, or a plan's
phase runs, in between do not count; an older log does not either) carries `"hint": "2nd plain task run in a row: work that repeats belongs in a plan (--plan)"` in its
RESULT (`conductor/lib/chain-hint.ts`).

Run artifacts (NDJSON logs, screenshots, progress snapshots, save snapshots) land in
`conductor/runs/<bot>/` (gitignored). Conductor run state lives in `.durable-state/`
(gitignored, see `.claude/skills/durable-state`).

## Plans

A plan composes catalog tasks into one run that loops (chop -> burn -> chop): an ordered list of
phases, each a whole task run, chosen by pure predicates over a view of the world, so a plan resumes on any
inventory. Options, the `wait` task and quests (`questSteps`) are in `docs/plans.md`; the reference plan is
`conductor/plans/chop-burn.ts`.

```bash
bun conductor/run-task.ts conductor1 --plan conductor/plans/chop-burn.ts --until minutes:5
```

`--until` counts from the plan's start. The RESULT is a task result with `task: "plan:<name>"`,
per-phase totals (`phases`) and the last phase runs (`recent`); the plan logs to
`conductor/runs/<bot>/<stamp>-plan-<name>.ndjson` beside a copy of its source, and each phase run
has its own log and recording, so `replay.ts` works per phase. `stats.ts` counts a plan once as
`plan:<name>` (`--phases` adds its phase runs). A plan whose whole run is one training method's
cycle names it with `method` (a `wiki/world/methods.ts` id, whose record lists the plan back), so
`stats.ts --methods` sets its runs beside the method's floor.

`bun conductor/tools/rehearse.ts <quest plan>` rehearses a quest plan without a server: the real runner and engine on a
model of the game (`conductor/rehearse/`), once plain and once for each phase, with the plan killed after that phase and
started again; `--die` has the bot die at each of those kills, too. `--route <route> --saves <dir>` does the same for a route's legs, each from the save taken before it.
`--route <route> --saves <dir> --shelf empty:Harpoon` plays the legs that buy at shelves other players keep empty (or `trickle`: one unit in 20 is left), at the
shops' real stock, refill and prices and through the real route runner with its waits: how each leg ends, by which code, after how many ticks and waits (`rehearse/shelves.ts`).
`--check --root <main checkout>` holds the model against the plan's recorded runs, and a verdict on a plan is worth no
more than it: run it first. A new quest needs its generated `wiki/quest-facts/<quest>.json`, a plan that ends once the
quest is done, and only tasks the model plays; the tool's header has the details and what is not checked.

`bun conductor/tools/leg-starts.ts [--leg <regex>]` starts every leg of the Iron Man route from every place another leg, a stop or a death can leave the bot, and prints what goes wrong there and not from Lumbridge (`conductor/test/anywhere.ts`; a part of it is a test).

`conductor/test/upstairs-starts.test.ts` takes each plan phase that real runs began on an upper floor to its first act and compares it with the recorded one: a walk to the wrong floor shows as another staircase. `bun conductor/test/fixtures/make-upstairs-starts.ts <folder with runs>...` writes its starts anew.

`bun conductor/tools/resume-check.ts <plan> --root <main checkout>` starts a plan again at each phase boundary of its
recorded runs, with the client's dialog and message history and without, and prints where the first phase differs: a plan
that tells its stage only from what was said is lost after a restart. `readJournal` and `written` (`plans/lib/quest-steps.ts`)
are the cure, and `test/plans/quest-history.test.ts` asks for them.

`bun conductor/tools/plan-view.ts` serves a page (http://127.0.0.1:7790/) that follows the plan a
bot is running (its phases and their `when` answers, a timeline of phase runs, the open run's
steps, the live bot and the plan source), or a task run on its own, and shows past runs by
conductor session. Its World panel shows the bot in a live 3D view of the game (rs-world, over the
engine's world feed, which `local/up.sh` turns on). It is read-only and observes the bot without
taking control: [`docs/plan-view.md`](docs/plan-view.md).

A task-runner owns a goal and writes the plans for it as drafts in
`conductor/runs/<bot>/plans/<name>.ts`; the conductor promotes the ones that worked into
`conductor/plans/` and commits them with the runs' results. Plans import only
`@conductor/lib/plan` and `@conductor/tasks/<task>`, so promotion is a move. Design and
rationale: [`docs/plans.md`](docs/plans.md); the plan smoke test is
`bun run test:integration plan`.

## Routes

A route (`conductor/routes/<name>.ts`, `defineRoute` in `conductor/lib/route.ts`) runs legs (promoted plans, drafts or
single tasks) back to back toward absolute goals, resuming at the first leg whose `until` is unmet: design in
[`docs/route-runner-design.md`](docs/route-runner-design.md).

```bash
bun conductor/run-task.ts <bot> --route <name> --check     # per leg: requires, needs, kit now (no game action)
bun conductor/run-task.ts <bot> --route <name> --until ticks:<n> --objective <name> --journal <abs path>
```

One process, one controller connection: each leg ends with a `LEG <json>` line and its own journal line, the last line
is the route RESULT (`task: "route:<name>"`, `stop: {kind, leg, reason, resume}`, per-leg rows). Resume is rerunning the
same command. Stops are game time (`minutes:` is refused). `--from <leg>` starts at a leg. A leg that fails the same
way twice in a row, across runs, stops the route `repeat-failure` and is refused unchanged until its plan, task or route
entry changes, or `--retry` (ledger: `conductor/runs/<bot>/route-failures.json`). The route writes
`conductor/runs/<bot>/route-status.json` at each leg start and end (leg, status, ticks, pid; at a leg end, a fingerprint
of what later legs need).

`--go-on` is for a run nobody watches: a leg that fails is put off (a `PUT-OFF <json>` line) and the route plays on with
the later legs that need nothing it gives (an item owned in the count asked for is not needed) and draw on no stock it does (law and nature runes, the slayer and herblore fish; coins, unless the leg that failed states its `coins`, which it then earns itself, or it was to earn and the later one holds what it states; what else a leg states of this: `docs/route-runner-design.md`), trying it again
once, when nothing else can be played and a leg was done since. A new process runs the failed
legs again in route order, as the ledger allows. The route ends at once when a failed leg
leaves the bot logged out (check `epilogue.ended`, and start its client), poisoned, under attack or without a client,
and after 3 failed legs with none done between. Deaths are counted over the processes, in `conductor/runs/<bot>/deaths.json`
(leg, tile, what hit last, what was lost; each is a `DEATH <json>` line, and a ping of the supervisor's). A leg is tried again
after a death, but not after two in it with nothing gained between (XP in the skills its goal names; for a quest, a phase ended that had not before) nor after four in
all; a leg whose plan lists a lost thing that neither a kit shop nor its preps get back is not played either; a leg done before that got it is played again, and the others
go on. The fourth death since somebody looked ends the route, `deaths`. Looked means: the code changed (that also gives the legs
their tries back), a `route-reload` was made, or the route was started with `--looked`. What needs
what is read in `lib/route-needs.ts`; anything it does not know counts as needed (a quest missing from its `QUEST_FACTS`, say), so add
a new quest of the route there. The route ends `put-off` naming what is not done and what waits for it. It ends `reload`,
to be started again at once, when a put-off leg's plan file has changed or someone made
`conductor/runs/<bot>/route-reload` (for a fix in task or library code).

```bash
bun conductor/tools/supervise.ts <bot> --route <name>   # client and route, kept running
```

`tools/supervise.ts` runs a route with nobody there: it starts the bot's client and the route (`--go-on`) and starts them
again when either dies, or when the client publishes nothing for 20 s. Each stop is one line on its output and in
`conductor/runs/<bot>/supervise.log`. It waits for another controller to leave, never takes over, and one bot has one
supervisor. SIGTERM stops it and the route. Playtime runs while a bot stands logged in, so it logs the bot out before any
wait longer than 8 s, when the route is over and when it is stopped, and logs in again to go on.

`run-task.ts` itself sits out a dropped gateway line for up to 25 s and goes on in the same process (`GATEWAY_WAIT_MS`); past that
without new states it ends, however often the line came back.

For a run of days `tools/run-host.ts start <bot>` keeps the supervisor and a gateway running in a systemd unit of the user's and
sends a message when the run needs somebody (`docs/real-run.md`).

What a leg takes with the current code, from the `before-<leg>` saves an account's route runs left:

```bash
bun conductor/tools/leg-replay.ts <account> --worker <worker> --instance <n> [--changed] [--dry-run]
```

It prints ticks then and now per leg (marked where the client publish mode changed too), deaths, lowest HP, XP and the
commits since; its header says how `--changed` decides.

Where a run's ticks went that were not work, by class and leg, and the largest single losses with their run ids:

```bash
bun conductor/tools/overhead.ts <bot | plan log.ndjson> [--since <ISO>] [--until <ISO>] [--legs]
```

Its long trips, ranked by what the best way open at that moment (on foot or by any teleport) would have saved, with
where the runes were, which other legs stood where the trip ends, and which made the same trip. Run it after every route
run; its header says how to read a row:

```bash
bun conductor/tools/long-walks.ts <bot | runs folder> [--min <ticks>] [--to-leg <leg>] [--top <n>] [--json]
```
