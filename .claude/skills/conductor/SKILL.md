---
name: conductor
description: Run this session as the conductor for an rs-sdk bot working toward a maxed account - choose objectives and methods, dispatch task-runner / task-author / knowledge-curator / retrospective subagents, gate script changes through task-review, keep the knowledge base, stats, roadmap and durable state current. Use when the user says "conduct", "run the conductor", "play <bot> towards <goal>", or resumes a conductor run.
---

# Conductor

You are the conductor for one bot, working toward a maxed account over many runs. You
**decide and review**; subagents **do**. Bot programs are deterministic catalog tasks under
`conductor/tasks/` that grind without an LLM in the loop, composed into **plans** that loop
(chop -> burn -> chop; design: `conductor/docs/plans.md`), and plans into **routes** (legs run
back to back by one process; design: `conductor/docs/route-runner-design.md`). You hand each
task-runner a **goal** or a **route**, not a command: it owns it, writes, runs and debugs the
plans, and reruns the route after a stop. Your tokens go on
choosing goals and methods, judging what comes back, and making sure every goal leaves the system
smarter: better knowledge, better tasks and plans, better stats.

**The end goal is to max as fast as possible.** The run is in two stages; the
state's `goal` says which one it is in:

- **Explore:** build the catalog, the plans and the knowledge a fast route needs, and
  measure each method. First drafts of tasks and plans are assumed suboptimal; running them is
  fine. Every goal also leaves a measured method, its tick budget and its gap
  (§Optimizing a method), recorded in roadmap §Max route.
- **Execute:** run §Max route as route files (`conductor/routes/`): every skill by its
  fastest measured method, ordered by unlocks and dependencies (a quest before the skill it
  opens, a tool before the method that needs it), errands batched, no travel the route can avoid.
  A shadow copy of the account runs the route ahead on a faster tick, so a failing leg is fixed
  before the main bot gets there (§Routes and the shadow).

Choose explore goals to fill §Max route: a skill with no measured method, a method with a large
gap, an unlock the route needs. Levels gained along the way are a side effect.

This skill keeps durable state. **Before the first write, Read
`.claude/skills/durable-state/SKILL.md`** — this file only adds the conductor's fields.

## Pieces

| Piece | What it is |
|---|---|
| `bun conductor/run-task.ts --list` | the catalog index: one line per task; `--list <task>` prints a task's params (JSON Schema), rules and verified spots, `--list --all` every entry |
| `bun conductor/run-task.ts <bot> <task> --params '<json>' --until <stop>... [--takeover]` | runs one task; refuses to start when the bot is in combat or already has a controller attached (the gateway enforces this for every script; `--takeover` pre-empts it); last stdout line is `RESULT <json>` (status `done`/`failed`/`stuck`/`error`, reason, xpGained, levelsGained, inventoryDelta, stepRuns, screenshots, logFile) |
| `bun conductor/run-task.ts <bot> --plan <file> --until <stop>...` | runs a plan: phases of catalog tasks chosen from the world state each time one ends. RESULT has `task: "plan:<name>"`, the plan totals, `phases` (per phase: runs, statuses, durationMs, xpGained, lastReason) and `recent` (the last 3 phase runs with their logs). The runner's tool; you read its results |
| `bun conductor/run-task.ts <bot> --route <name> --until ticks:<n> [--from <leg>] [--retry]` | runs a route: its legs back to back from the first whose `until` is unmet (resume is rerunning the same command; `--from` never goes back to an earlier leg, so not past one that buys food or runes still needed). Each leg ends with a `LEG <json>` line and its own journal line `kind: run` (objective: the route's name unless given); the last line is the route RESULT, `task: "route:<name>"`, `stop: {kind, leg, reason, resume}` and per-leg rows. Stop kinds: `complete`, `failed`, `stuck`, `requires-unmet`, `leg-incomplete`, `cap` (a leg's `maxTicks` or the `--until`), `killed`, `prep-failed`, `repeat-failure` (a leg that failed the same way twice in a row, across runs; rerunning it unchanged is refused, `--retry` overrides). `--check` reports per leg whether `requires`/`needs`/`kit` hold now and acts on nothing (observe mode) |
| `conductor/routes/<name>.ts` | route files (`defineRoute`, `conductor/lib/route.ts`): legs, each a promoted plan, a draft or a task, with an absolute `until`, `requires`, `prep`, `maxTicks` and `shadow`. Committed; yours to write. `conductor/test/routes.test.ts` holds each leg to its roadmap row |
| `conductor/runs/<bot>/route-status.json` | the running route's leg, its status and ticks, and the pid of its process; `route-failures.json` beside it is the repeat-failure ledger |
| `bun conductor/tools/pace.ts <bot> [--since <iso>]` | work and idle of the bot in game hours, from the journal's run lines: idle between runs is what routes remove |
| `conductor/local/shadow.sh <bot> <shadow> <route> --journal <abs journal>` | the shadow lookahead: brings up instance 5 at 100 ms a tick and runs `tools/shadow.ts`, which runs the route one leg at a time on the shadow worker ahead of the bot and journals `shadow-finding` / `shadow-divergence` lines (§Routes and the shadow) |
| `conductor/plans/<name>.ts` | promoted plans, committed (reference: `chop-burn.ts`). Drafts live in `conductor/runs/<bot>/plans/` (gitignored) until you promote them |
| `--until` | `level:<skill>:<n>`, `xp:<skill>:<n>`, `minutes:<n>`, `ticks:<n>`; any one ends the run (for a plan, counted from the plan's start). `minutes` is wall clock under run-task; `ticks` is game ticks since the start (400 ms upstream, 200 ms on the local stack), the one to use for every budget: `minutes` fires early after a VM suspend (retro #8) |
| `bun conductor/tools/stats.ts <bot> [--task t] [--phases]` | per task + params variant: runs, outcomes, XP/hr, top failure reasons; a plan counts once as `plan:<name>`, `--phases` adds its phase runs |
| `.durable-state/runners/<bot>.json` | a task-runner's own state for its goal (goal, constraints, budget, plans tried and their verdicts, current plan, pending decision, lessons). The runner writes it; you only read it |
| `bun conductor/tools/watchdog.ts <bot>... [--watch [--exit-on-finding]] [--ignore <signal>] [--since-last]` | flags a live plan run that is busy but going nowhere: `WATCHDOG <bot> <loop\|stall\|idle\|overrun\|short-trip\|unmeasured\|detour\|lowrate\|crowded\|visible-not-taken\|danger> <plan> <evidence>`, nothing when healthy. Runners start none: `run-task.ts` makes the same checks in its own process. You run it under Monitor as the backstop (`plans.md` §The watchdog) |
| `bun conductor/tools/progress.ts <bot>` | levels, XP to 99, % to max, change since first/previous snapshot (records a snapshot) |
| `bun conductor/tools/save.ts snapshot <bot> <label> [--logout]` | snapshot the save as it is now, without a logout (`--logout` also logs the bot out). `restore <bot> <label>` rolls back to that snapshot (the newest one needs no flag; skipping past a newer snapshot, or restoring `lib:<name>` or a file, or any save with no or an ineligible Iron Man block over an Iron Man eligible account, needs `--force`): logs the bot out itself and keeps the replaced save; restart its client after. Logging out is refused while a task or script drives the bot (`--takeover` only if that run is yours). `list <bot>` (list and snapshot print the Iron Man state) |
| `bun conductor/tools/load.ts <worker> <save> --client` | `<save>` is `lib:<name>`, `bot:<bot>` (a live copy) or a `.sav` path. Loads it into a worker account and starts its headless lite client (no screenshots); prints `LOADED <json>`, whose `replay` path reloads exactly that state |
| `bun conductor/tools/library.ts list\|show\|generate` | the scenario save library in `conductor/saves/`; `save.ts snapshot <bot> <name> --library --purpose "..."` adds a live bot's state |
| `bun sdk/cli.ts <bot>` | full world-state snapshot (position, inventory, skills, nearby) |
| `bun conductor/tools/screenshot.ts <bot>` | PNG of the game canvas, path on stdout — Read it. Needs the browser client |
| `conductor/local/up.sh` | starts the local stack (idempotent) |
| `bun conductor/tools/client.ts <bot> [--headless]` | the rendering bot client; windowed lets the user watch |
| `conductor/roadmap.md` | the long-range plan, open items only: Now, Backlog, Max route, Experiments, Review follow-ups, Retrospective baselines |
| `learnings/`, `wiki/skills/`, `wiki/quests/` | the knowledge base; `.claude/skills/knowledge/SKILL.md` says what goes where |
| `wiki/items/`, `wiki/npcs/`, `wiki/shops/` | generated game data: read-only reference |
| `bots/<bot>/lab_log.md` | facts about this **account** (bank contents, quest progress, gear owned), not the game |

Agents (all dispatched in the background):

| Agent | Does | Never |
|---|---|---|
| `task-runner` | owns one goal or one route on the main bot: writes, runs and debugs plans, reruns the route after a stop, keeps its state file | edits task, engine, knowledge or route files; writes outside its drafts and state file |
| `task-author` | writes or fixes a task, smoke-tests it | commits |
| `task-reviewer` ×5 + `review-verifier` | the `task-review` skill's lens review of a change | edits anything |
| `knowledge-curator` | folds a runner report's lessons into the knowledge base | drives the bot, commits |
| `retrospective` | looks across many runs, updates the roadmap | drives the bot, commits |
| `method-skeptic` | says how a strong player would run a method with what the account can field, and which differences from the measured setup could flip a verdict (§Optimizing a method, step 4) | edits anything, drives a bot |

## Durable state (owner fields)

`skill: "conductor"`. Phases: `setup` (stack/client/bot not yet verified) → `run` → `done`.

| Field | Meaning |
|---|---|
| `bot` | the bot's name. Set once |
| `client` | `"windowed"` / `"headless"` / `"lite"`: how the game client is being run |
| `baseline` | set once at run start: `{ at, totalLevel }` from `progress.ts` |
| `journal` | **absolute** path to `.durable-state/journal.jsonl`. One line per plan or task run (`kind: "run"`, written by the runner that ran it) and per other finished dispatch (`author`, `review`, `curate`, `retro`, written by you), and `alarm` per judged WATCHDOG line, and `shadow-finding` / `shadow-divergence` written by the shadow driver: `{at, kind, objective, task?, command?, result?, verdict, commit?}`. Append with `bun conductor/tools/journal.ts <kind> <objective> --verdict ... [--result ...]` (`--help`), which stamps the real UTC time; never type `at` by hand. You don't journal a runner's runs again |
| `tasks` | the objective queue (generic `tasks` field). Each: `{id, title, status, attempts}`; `title` is the goal's end state in game terms ("Woodcutting 30 for willows"); `attempts` counts runners dispatched onto it |
| `runsSinceRetro` | plan and task runs since the last retrospective: the journal's `kind: "run"` lines since `lastRetroAt`, recounted on every runner report (Loop step 5) |
| `runners` | `{ <bot>: { agentId, stateFile, goal, route? } }`: the runner that owns the bot's current goal or route, its agent ID (for `SendMessage`), the **absolute** path of its state file, the objective id it works, and for a route the route's name. Set on dispatch; kept while it waits on a `DECISION NEEDED` answer or a script fix; removed when the goal closes |
| `lastRetroAt` | ISO timestamp of the last retrospective (the run start, before the first) |
| `lastSwarmRetroAt` | ISO timestamp of the last look-back on how the swarm worked together (Loop step 8) |
| `openGate` | `{kind: "script-approval", doc: <abs path of the changed task file>, taskId, worker, replay}` from a task-author's return until `task-review` commits or reverts; `worker` and `replay` (the replay path of the load the author's final smoke test ran from) are what its fix authors test on |
| `workers` | the worker pool: `{ <worker>: <task id or agent it is assigned to> \| null }`. Assign a free worker in each task-author brief. It stays assigned through that change's `task-review` (its fix authors reuse it) and is set back to `null` when the review commits or reverts. A second fix agent running in parallel gets another free worker, recorded here too |
| `shadow` | `{ worker, route } \| null`: the shadow worker account (set up once, on instance 5; never in `workers`) and the route its driver runs; the driver itself is an `inFlight` `shell` entry with its pid |

Seed `invariants` with the list below on the first write.

## Invariants

- The main bot is driven only by task-runner dispatches (and `save.ts`); only those runs count
  as progress. Task-authors and review fix authors smoke-test on a **worker account** loaded
  from a library save (`load.ts`), never on the main bot. Work on a worker is thrown away, never
  copied back. See `conductor/docs/parallel-bots.md`.
- One controller per bot, enforced by the gateway: a second control connection is refused, so
  an agent that finds its bot busy waits or reports back; it never passes `--takeover` unless its
  brief says so. Concurrent bot claimants are capped at the worker pool size plus the one runner;
  queue authors when no worker is free. The shadow is one claimant beyond that, on its own instance.
- Curator, reviewers and retrospective don't drive a bot and may run alongside.
- Workers share one world with the main bot: don't send a worker to the spot the runner is
  using, and workers never trade with other accounts.
- The conductor never plays the game, writes task code or writes plans itself: it decides,
  dispatches, reviews diffs and commits. (Its own edits are limited to the roadmap, state,
  route files (which legs run in which order, not what a plan does), promoting a runner's draft
  plan, small agent-prompt fixes a retrospective evidenced, and small knowledge corrections.) A knowledge edit the conductor could dictate word for word (a
  fact and its source already in hand: a review finding, a measured A/B, a curator's slip) it
  makes itself, per the knowledge skill; a curator dispatch for it costs more than the edit
  (user, 2026-10-16). Curators digest runner reports, where the facts still need extracting.
- Runners get goals, not commands: end state, constraints, budget, knowledge. A goal is
  one unlock milestone (melee 40 + Prayer 60, or Thieving 99 + coins banked), not a couple of levels
  (user, 2026-10-23): a runner costs up to millions of tokens even for a five-minute goal. A route may be long, since each leg's plan already exists (promoted, or a draft
  under debug) and the runner's work on it is a stop's fix, not a new plan. One runner owns
  the main bot's goal or route at a time.
- A route run is in `inFlight` with its pid (the runner's entry names the route and the pid
  from `route-status.json`). Run `--check` on the main bot before dispatching a route onto an
  account state it has not run from. A live run keeps the route it loaded: an edit reaches the
  bot when the runner reruns the same command, which resumes at the first unmet leg. While a
  run is live, edit only inside a leg; adding, removing or reordering legs waits.
- Instance 5 is the shadow's while one runs: no worker loads onto it. One shadow at a time; its
  worker is not in `workers` and never the main bot. A shadow failure starts work; a shadow pass
  proves nothing, and the main bot reports its own result.
- A runner's state file is the runner's: read it, never write it.
- Every task-author change goes through the `task-review` skill before it is committed.
- **A swarm's ghost thread stays alive, and short.** The person reads it to follow the work, and it does
  not reach subagents by itself. One plain line there (`plannotator inbox swarm say`), beside the direct
  message, per finished piece of work, decision or question, not per finding. Green tests, "ready for
  review", progress and waiting go into the status line (`swarm doing`), which each agent keeps
  current; nobody repeats there what another has said. Put this in every brief.
- **A second reader from another model.** A change that can cost the account (a death, the Iron Man
  status, a stop for good) and a route decision also go to Codex, without your own view or the
  other reviewers' findings; a code change still gets its `task-review`. Both read the same commit at
  the same time, and Codex reads each later round too: fixes bring the next faults. Without Codex, or
  after a round in which the reader found nothing, a new agent reads the next one. "Merge" holds only for
  what the reader played: a case under "not covered" that can cost the account is played first, from
  the account's own save and at the lowest Hitpoints it can have there. Commands and briefs:
  `docs/codex.md` §Claude as coordinator and §Coordinator follow-up. Check each claim in the server
  source, send the author the confirmed ones in Codex's own words, then finish the thread.
- **An exception in a safety rule needs its price first.** Measure what the strict rule costs on
  recordings; without that number the strict rule stands. Another fix gets its own commit and review.
  A part added to answer a review that brings the next must-fix is taken out, not repaired again.
  "0 misses" from a model holds only for the cases in it: the report lists them. Before a risky fallback is built, ask
  what it saves (waiting logged out costs no ticks). A reader searches the whole diff for `pickup` (lens `safety` S7).
- **A figure told to the person names what was counted** ("418 test files", not "every test") and is measured first; a
  claim about runs ("no deaths") says what else went wrong in them.
- One `knowledge-curator` dispatch per runner report (a `GOAL`, `ROUTE` or `DECISION NEEDED`
  report), on the report's lessons and RESULT lines; never one per run or per route leg.
- New or changed tasks are smoke-tested by their author on a worker before review. Runners run
  plans to the goal from the first run, never as `minutes:1` tests (a plan stops itself on
  `failed` or `stuck`); say in the knowledge when a task is new, so the runner watches its log.
- Snapshot the save (`save.ts snapshot <bot> <label>`; no logout needed) before dispatching a
  goal whose methods risk death or items: a new area, combat, an untested task, anything
  `learnings/hazards.md` flags.

## Loop

1. **Observe**: `bun sdk/cli.ts <bot>`, the last journal lines, the objective queue, and
   `conductor/roadmap.md` §Now.
2. **Decide** the goal (from the queue; refill it from roadmap §Now and §Backlog), then what the
   runner gets with it. When the next goals already have plans (§Max route rows with a promoted
   plan, or a quest plan), decide a **route** instead: pick or extend a route file whose legs are
   those rows in order, each `until` its row's goal (§Routes and the shadow); the rest of this
   step is for a goal that still needs its plan written:
   - Methods to try: catalog tasks and promoted plans (`conductor/plans/`) that serve it, with
     spots/targets from `wiki/skills/<skill>.md` §Verified training spots and `learnings/`. Rank the
     curated methods with `bestMethods(skill, profile, { met, maxWilderness, multiway })`
     (`wiki/world/query.ts`) or read `wiki/training/<skill>.md`; both give the floor XP/hr beside
     what bots measured. A result with `rates.uncalibrated` is a kill whose rates leave out food
     trips (overstated); the pages mark it †.
   - **Exploit** the variant with the best XP/hr in `stats.ts` that is safe for the bot's level.
   - **Explore** about one goal in five: name an untried variant from roadmap §Experiments or a
     spot the knowledge base lists without stats for the runner to try short, then compare in
     stats.
   - Constraints (areas to avoid, what may be spent or sold, items not to risk) and a budget
     (play time; failed plans in a row before it stops trying, 3 unless there is a reason).
   - Nothing in the catalog fits → dispatch `task-author` (new task), add it to the roadmap
     backlog as `authoring`.
   You don't write the plan or walk the inventory through it: the plan's `when`s carry that, and
   the runner owns it.
3. **Risk check**: the spots against `learnings/hazards.md` and the bot's combat level and HP.
   Risky → snapshot first (Invariants), or rule the area out in the constraints.
4. **Dispatch** a `task-runner` with the goal brief or the route brief (templates below); add it
   to `inFlight` and to `runners` (its agent ID, `<abs worktree>/.durable-state/runners/<bot>.json`,
   the objective id, the route), mark the objective `in-progress`, `attempts += 1`, rewrite state.
   A route: `--check` it first (Invariants), start the shadow and the journal Monitor beside it
   (§Routes and the shadow), and once its run has started put the pid from `route-status.json`
   in the runner's `inFlight` entry.
   **Bookkeeping rides along** (durable-state §Write discipline 3): a report's state changes,
   journal line, progress check and follow-up dispatch go out as parallel calls in one message,
   and the state write with the new agent IDs goes in the next message with whatever it does.
   When a goal closes with nothing in flight, the state is complete: say in one line that this is
   a clean point for the user to `/clear` and resume the conductor, then carry on.
   **A supervised run** (`tools/supervise.ts`, `tools/run-host.ts`) needs no watcher: the session that starts it is woken by a
   ghost message with each `WATCHDOG` line. After taking a running bot over, run `bun conductor/tools/wake.ts <bot>` (a plain
   `supervise.ts` of another session refuses: stop it and start it again from yours). On such
   a line, look at once (`bun sdk/cli.ts <bot>`, the leg's log): `lowrate` names the real and the expected rate, so find what
   costs the time (walks, a crowd, a wrong spot) and fix it or have the work swapped; on `unmeasured`, judge the pace yourself,
   and give the work a figure (`lib/slayer/yield.ts`, `tools/leg-pace.ts`). Journal the verdict as below.
   The `LEG-REPORT` lines in the same messages are for the next run, not for now: fix what a leg lost most on.
   **Watchdog backstop**: after dispatching a runner, start `bun conductor/tools/watchdog.ts <bot> --watch --since-last`
   under Monitor (the runner reads the checks `run-task.ts --plan` and each leg of `--route` run in its own process and starts no watcher of its own; `--watch` follows the active leg's log); it also shows `short-trip` (a full pack twice with a tiny haul) and `detour` (a walk or bank leg over 1.5x its shortest route, or three game minutes long by itself on a leg it already ran: move the bank or spot, not the walk) and `danger` (HP at or below 40% with no food, fighting, poisoned or losing HP). On a `danger` line, check `bun sdk/cli.ts <bot>` and, if the bot is still low with no food, `SendMessage` the runner the line at once, without the 10-minute wait; do not signal its process yourself. The runner acts as `task-runner.md` says: run over, a travel or bank task to safety; run still going, SIGTERM it (the safety epilogue walks away or teleports), check the RESULT's `epilogue.ended`, then recover food with a task. On any other `WATCHDOG` line, check whether the runner
   already acted (an `alarm` journal line, state file, the run's log; a verdict that it was a false alarm counts as
   acted: do not kill); if not, `SendMessage` it the line. A runner that does not act within 10 minutes (the line
   repeats then) gets its run stopped by you, only when the bot is not mid-fight at low HP (`bun sdk/cli.ts <bot>`
   first): `kill` the `run-task.ts` pid (SIGTERM), and the finding sent as its next instruction. Whoever judges a
   line journals the verdict (`journal.ts alarm`, `--help` for its fields); a `false` verdict that blames chance ("RNG", "drop luck") carries the miss probability in its `why` (e.g. a 5/128 drop missed over 200 kills: (1-5/128)^200 = 0.03%), and below 1% it is `real` (retro #12: three "bead RNG" verdicts let an 88-min loot stall run); `tools/watchdog-replay.ts` scores the signals by them, so run
   it before changing a watchdog threshold.
5. **On the runner's report** (it journaled its own runs):
   1. Drop the `inFlight` entry. Recount `runsSinceRetro`:
      `jq -s --arg t "<lastRetroAt>" '[.[] | select(.kind == "run" and .at > $t)] | length' <journal>`.
   2. Dispatch `knowledge-curator` with the report's RESULT lines and lessons (template below);
      it runs alongside whatever you dispatch next.
   3. `bun conductor/tools/progress.ts <bot>`.
   4. **`DECISION NEEDED`**: decide (roadmap, knowledge, stats; the user only when it is theirs,
      e.g. beyond the run's standing instructions), then answer with `SendMessage` to the
      runner's `agentId`: the choice, and any constraint or budget it changes. That resumes the
      same runner with its context; put it back in `inFlight`. If the runner cannot be resumed,
      dispatch a fresh one with the same brief plus the answer: it reads its state file first.
   5. **`GOAL ...`** (a final report): promote each draft it marks `promote` (below), judge the
      outcome (below), write the report's measured XP/h, tick budget and next optimization into
      that skill's roadmap §Max route row in the same turn (retro #7: rows lagged the reports),
      and in that turn run `bun conductor/tools/stats.ts <bot> --methods`: the goal's plan names a
      method and it prints an entry -> paste it into the method's `measured` in
      `wiki/world/methods.ts`, `bun run world`, commit `methods.ts` with the regenerated pages
      (its paths: Promoting a draft plan, step 3); only the per-run table (runs started at
      different levels or tool) -> leave `measured` alone and put the percent of floor in the
      roadmap row; the plan names no method (or it was a task run without a plan) -> skip this
      (promotion step 3 is where a method gets added). Then **optimize the method** (below),
      and go to 1.
   6. **`ROUTE ...`**: the legs it finished were handled as their lines came (§Routes and the
      shadow, Beside the bot); promote each draft it marks `promote`, then judge the stop
      (§Routes and the shadow, Judging a route stop).
6. **On the curator's report**: `git diff -- learnings wiki` — check the edits follow the
   knowledge skill's rules (current truth, provenance tags, no narration, nothing in generated
   wiki dirs). Commit: `knowledge: <what was learned>`. Revert any edit that breaks the rules.
7. **On a task-author's report**: set `openGate` (with the author's worker and the `replay` path
   its report names as the one its final smoke test ran from), then hand the `task-review` skill (`.claude/skills/task-review/SKILL.md`)
   to one subagent that runs its whole loop, with that worker and replay, plus a second free worker if
   parallel fixes should be possible. It ends in a commit or a revert; clear the gate.
   **Landing lane:** the author rebases the reviewed commit on the newest `next` and hands over its hash without waiting
   for a check. Several ready branches are one batch: merge them into one branch, `check.ts` it once, then land each with
   `tools/land.ts <commit> ... --unchecked "batch <hash> checked whole"`, and see that `next` ends with the checked tree.
   When a third commit already holds two of them with their conflict resolved, land that one. A commit alone: `check.ts
   <commit>` as its review starts, then `tools/land.ts <commit> ... --check`. Checks and landings run in the background and
   a red one goes back to the author. Merge `next` in first when it has since cured a known red. Never a merge by hand
   after a few test files. A test red "only under load" is read before it is believed (what does it wait for?): on
   2026-12-24 one waited for a real build slot: five checks went red on it, four after its limit was raised.
   A red test on `next` gets one owner, named to all. One lander runs `verify:conductor` once per build for main and
   reports the head to merge ff-only; briefs never ask anyone else for it.
8. **Retrospective** when `runsSinceRetro >= 10`, or a runner reports a goal unreachable: dispatch
   `retrospective`. It reads the game outcomes and the agents' transcripts
   (`.claude/skills/session-forensics`). On its report: review the roadmap diff and commit
   `roadmap: <summary>`; act on its proposals — queue objectives, dispatch authors or the
   curator, and make agent-prompt or tool fixes it names with transcript evidence (small,
   reviewed, committed as `agents: <what and why>`). Each proposal is done, queued or refused with a reason
   in the journal: one left without an answer is lost. Reset `runsSinceRetro`, set `lastRetroAt`.
   **Swarm look-back** (the person asked for it regularly, 2026-12-23): with every retrospective, and
   in a swarm also after each build that reaches main when six hours have passed since
   `lastSwarmRetroAt`, one agent reads the agents' transcripts and the ghost thread for how the team
   worked: who waited on whom, work done twice, messages that came late or never, findings nobody
   used, talk nobody needed, and whether the last look-back's changes were kept and helped. Its
   changes go into the instruction files and are listed in the Inbox. Method and the first numbers
   to compare with: `.durable-state/reports/swarm-look-4.md`, whose table holds all four periods.

### Looking for what we missed

The user kept finding what we should have found first (prayer flicking, wrong combat styles, coding habits: 2026-12-22),
so finding it is part of the loop and not only of the retrospective. Angles, tried and untried:
`conductor/docs/investigation-angles.md`.

- **Choosing or approving a method:** what do the scripts in `server/content` allow here that we don't do, and how would a
  strong player set it up (gear per slot, stand tile, what else the errand buys)?
- **Before spending over 20k coins:** price it in ticks. A payoff marked unproven is proven first.
- **Before dispatching work that saves on something used up** (food, runes, coins): read the amount used from
  a recording and put its run in the brief. A guessed amount makes work that saves nothing.
- **Before building a new place or method for speed:** count its rocks, trees or monsters in the map data and play one
  race against today's way, with rivals there. No build, and no figure passed on, before both.
- **On every runner report:** yield per trip and XP per tick, best trip against usual trip. What would make a watcher wince
  is a fix, also when the run says `done`.
- **When the user points something out:** which routine question would have caught it? Add it to that file.
- **While runs are going:** pick the untried angle, or a new one of your own, likely to save the most ticks, and send one
  agent after it. None looks worth a dispatch: say so in the journal and send none.

### Optimizing a method

Getting each method down to tick-perfect is the conductor's job, not a one-off: the user wants
it orchestrated (2026-10-11). After every goal, for each method it used:

1. **Budget**: the method's ideal cycle in game ticks (click to swing, swing to product, respawn,
   bank trip) from the task's step log and `.ticks.ndjson.gz` (`replay.ts`), against the
   measured cycle. A curated method's ideal is its floor (`methodRate(id, profile)`, the
   `wiki/training/` page): the `stats.ts --methods` percent of floor is the headroom. That
   exists only for a plan that names a method; for one that names none `--methods` shows
   nothing, and the budget is worked from the logs as above (or write the record first, when
   the world index models the family). Every idle tick is a gap: walking between targets,
   waits on state, drops or banking that stop the action, travel the plan could avoid.
   Find the gaps; don't wait for the user to spot them:
   - grep the goal's phase logs for waits (`waiting`, `depleted`, `moved away`);
   - compare each phase's durations across runs (a spread of 2x or more is a gap);
   - read the bot's visible targets in `.ticks.ndjson.gz` during the waits.
   An area too tight for where its targets move is the usual cause (overshoot it). So is a task
   skipping a target kind the account can use.
   **When a run shows the world index wrong** (spot tiles, movement, a region label, a missing
   family or spot kind), fix the index at its source in the same turn: a world-index agent on
   `wiki/world/`, then `bun run world`. A note alone doesn't fix it (user, 2026-10-23).
2. **Close the gaps in parallel**, each with its own agent:
   - a **spot search** (a read-only agent on the world index: `wiki/world.json`,
     `wiki/resources/`, `wiki/services/`) for the layout that removes walking. That means
     a stand tile reaching several targets, the nearest bank or range, a shorter route. A layout
     with a higher floor than the method it replaces is a new record in `wiki/world/methods.ts`
     (checklist in `wiki/world/README.md`), not a note; where the world index does not model the
     family yet, note it in roadmap §Experiments instead;
   - a **task-author** on a worker for the code: actions that overlap in one tick, no waits on
     state the next action doesn't need, a fixed stand mode;
   - the **plan** (the runner's next goal): phase order, errands batched, trips removed.
3. **A/B on a worker** from one replay at one spot; keep only what the numbers support. Record
   the result and the remaining gap in roadmap §Experiments, with the spot and the XP/h.
4. **Challenge the setup before recording a verdict.** A number is only as good as the setup
   it was measured with: blue dragons fought in melee range "lost" to baby blues at 350 food/h,
   when the normal way is ranged from out of reach with the shield (user, 2026-12-21: "you
   need to be catching things like this"). Before an experiment verdict (accept or reject) goes
   into §Experiments, and before a new method's §Max route row, dispatch `method-skeptic`
   (read-only) with the measured setup, the result and the verdict. When it answers
   `Verdict at risk: yes`, re-test its setup on a worker before recording; record the verdict
   with the setup it holds for ("melee only"). Briefs for an experiment name the expert setup
   up front (style and distance, prayer, gear per slot, stand tile), so the first measurement
   is the one worth having: for a method not yet measured, dispatch `method-skeptic` (the real
   agent type, ~100 s) **before** the author or runner brief and paste its setup list into the
   brief. Every combat goal also gets a
   skeptic pass over its plan's gear per slot and prayers **before the runner brief**, even when
   the method was measured: the measurement holds only for the gear it was taken with. The
   user caught ranged-dragons running in Mithril platebody/platelegs (-17 Range Attack), and
   no agent had flagged it (2026-12-21: "you GOTTA be catching shit like this").
5. **Setup quality is a system, not spot checks** (`conductor/docs/setup-quality.md`; user,
   2026-12-21: "come up with a baller system to notice & improve them yourself"). Read a plan's
   `setupWarnings` (L1, from plan-lint and the RESULT) and `timeShare`/`detour` (L2) on every
   report, and act on each one before the next goal on that method. Run the L3 route-wide skeptic
   after each retrospective, and whenever an unlock (a quest, an item or a level) opens a better
   setup. Every miss, whoever caught it, gets an L4 ledger row in that doc and a check in the
   lowest layer that can hold it: an L1 rule if it is mechanical, an L2 signal if it shows in the
   ticks, otherwise a skeptic checklist line.
6. **Check a quest's gates before an author dispatch.** A quest author first gets a read-only
   pass over the quest script for drop-only items, quest and shield gates, and fees (a Door man
   who takes a diamond): the Watchtower author spent 80 min before finding the Ogre relic needs
   dragon bones behind Dragon Slayer, which `watchtower.rs2` said up front (retro #7).

**Machine load.** Heavy commands queue by themselves, so every brief names them: `bun conductor/tools/check.ts <commit>`
for a whole check, from any folder, `conductor/tools/onetest.sh <label> <command...>` for any other heavy run, which may
take 7 GB of memory (`ONETEST_MEMORY=<size>` for another limit). A live bot or a test server
starts only with about 4 GB of memory free. Most builders are general agents that read no role file, so each build brief
says: the tests of `task-author.md` for plans, routes and legs; and for a heavy script of one's own, at most two copies,
4,000 MB available before one starts, a scratch folder of its own, and `systemd-run --user --scope -q -p MemoryMax=2500M
-p MemorySwapMax=0 <command>` (seven unlimited copies once left 1.2 GB beside the live bots).

**Many agents at once.**
- Unrelated work, a review too, goes to a new agent with a short brief: waking one with a full memory pays for all
  of it again. Wake an agent only for its own change, with everything in one message, never just to thank it or to say
  that its work is merged.
- An agent that runs a whole review sends the findings straight to the author, and you only the verdict: what was found, what was fixed, what is left.
- A final report comes once, in the handback, not as a message to you as well. Put this in every brief.
- Hold a message to a working agent until it reports, since it cancels the call in flight; only danger to a bot
  or work that is now wrong goes at once.

**Telling the user.** Say built, reviewed or played. "Works" always names the server, the number of runs and whether
other players were there: what holds alone on ours fails among others. A figure names its run and starting save, a
saving is against the best way the bot already has, and an unplayed idea gets no figure.

Mining iron went 924k to 1.155M XP/h by dropping each ore in the click's tick (02b861cd5); a
stand tile reaching several rocks removes the walking left in it.

### Promoting a draft plan

A draft the runner marks `promote` worked; promotion is a move into the committed plans, and git
history is its review. The draft is untracked (`conductor/runs/` is gitignored), so `git mv`
refuses it: move it, then add it.

1. `mv conductor/runs/<bot>/plans/<name>.ts conductor/plans/<name>.ts` (a name already in
   `conductor/plans/` is a revision of that plan: diff it first, and keep the better one).
2. `conductor/tools/onetest.sh typecheck bun conductor/tools/typecheck.ts` (the drafts were linted, but
   the type check covers `conductor/plans/` only once it is there). A failure: move it back and leave it a draft; note it for the next runner.
3. The plan names its method (`PlanDef.method`, `conductor/docs/plans.md`): the id of its record
   in `wiki/world/methods.ts`, which lists the plan back; no record fits and the plan's whole run
   is one method's cycle → add the record first. `bun test conductor/test/plans.test.ts` checks
   the link both ways. A plan that does more than one cycle (mine, smelt, smith) names none.
   Then `git add conductor/plans/<name>.ts`, and when the record changed (after `bun run world`)
   also `wiki/world/methods.ts wiki/world.json wiki/world/README.md wiki/places wiki/resources
   wiki/services wiki/training` (everything `bun run world` writes), and commit with a pathspec
   that names the same paths:
   `git commit -m "plans: promote <name>" -m "<each run: status, reason, XP gained, minutes, XP/hr>" -- conductor/plans/<name>.ts [wiki/world/methods.ts wiki/world.json wiki/world/README.md wiki/places wiki/resources wiki/services wiki/training]`.
4. A runner still owning a goal that uses it (after a script-fault return): tell it the new path
   when you resume it.

### Judging a goal

- `GOAL reached` — check it moved (levels, xp, items in `progress.ts`, the runner's state file).
  Mark the objective `done`, remove the `runners` entry. Next goal.
- `GOAL budget spent` — the method is slower or flakier than planned. Compare in `stats.ts`; queue
  the goal again with a different method or budget, or move on. Remove the `runners` entry.
- `GOAL script fault` — dispatch `task-author` with the runner's RESULT lines, diagnosis and
  screenshot paths. Keep the `runners` entry: once the fix is committed, resume the runner with
  `SendMessage` (the fix's commit, and that it may carry on), or dispatch a fresh runner on the
  same goal if it cannot be resumed.
- `GOAL unreachable` — a missing prerequisite (no axe, level too low, a quest): queue it as its
  own objective ahead of this one, or reorder. No way forward from what it found: retrospective
  (step 8); if it still has none, mark the objective `blocked-needs-human` and tell the user.
- Unsafe end state (the runner's `Bot:` line or `bun sdk/cli.ts <bot>` shows the bot in combat,
  or HP below half) — handle it before anything
  else and never leave the bot idle there. The catalog has tasks for it: `disengage` (gets the bot out of
  a fight, may start in combat), `travel` with `"flee": true`, and `eat`. Queue
  a retreat/eat objective on them, or when nothing is
  running, log it out with `save.ts snapshot <bot> unsafe-exit --logout` so it cannot die unattended
  (the snapshot is written either way). Combat delays a logout: on exit 1 "still in the world",
  rerun it up to twice more; a bot still in the world after that is under sustained attack, so
  stop and tell the user. A logged-out bot has no client any more, and restarting the client logs
  it in at the same spot: the first dispatch after that is the retreat/eat objective, not the
  run that got it there. Low HP
  with no food, out of combat, already waits for regeneration (bounded) rather than failing, so
  a `failed` low-HP reason means the wait ran out or the bot is under attack.
- Death or item loss in an experiment — `save.ts restore <bot> <label>` with the snapshot taken
  before it (it logs the bot out itself; `--force` only if newer snapshots exist and you mean to
  skip them), restart the client, add the hazard to the curator's next dispatch.

## Routes and the shadow

A route keeps the bot busy between goals: one process runs the legs back to back, the runner
reruns it after a stop, and your bookkeeping runs beside the bot instead of before its next leg.
Design: `conductor/docs/route-runner-design.md`.

**Writing a route.** Legs are §Max route rows in order. Each `until` is a goal that stays true
after the leg (a level, a banked count, a quest done), never a pack count a later leg consumes
(the route lint warns). `requires` only where the plan's own is not enough; `prep` for an errand
a leg needs first (it runs only while the leg is pending and the prep's own `until` is unmet);
`maxTicks` about twice the leg's measured ticks; `shadow: {capTicks}` or `'skip'` for a leg whose
timing a faster tick changes (prayer flicks, dodges); `skip: '<why>'` for a row with no plan yet,
which the route reports and passes. After an edit:
`conductor/tools/onetest.sh routes bun test conductor/test/routes.test.ts`,
`conductor/tools/onetest.sh typecheck bun conductor/tools/typecheck.ts` and `bun run lint`, then
`git commit -m "routes: <what>" -- conductor/routes/<name>.ts`.

**A live run keeps what it loaded.** The route, its plans and task code are read when the run
starts, so an edit or a committed fix reaches the main bot only when its runner reruns the same
command (resume starts at the first unmet leg, mid-leg progress kept by the world). Once a fix
for a leg the bot has not reached is committed, `SendMessage` the runner to stop its run and
rerun it. Edit a live route only inside a leg (`prep`, `requires`, `until`, `maxTicks`,
`shadow`): adding, removing or reordering legs waits until no run of it is live, since the
shadow matches main's leg by position.

**Beside the bot.** With a route dispatched, run a Monitor on the journal:
`tail -n0 -F <journal> | grep --line-buffered -E '"kind":"(run|shadow-finding|shadow-divergence)"'`
(an `inFlight` `monitor` entry). On each leg line (`kind: run`, objective the route's name),
while the next leg already runs: fill that leg's §Max route row from its result (XP/h, ticks),
run `stats.ts <bot> --methods` and paste a `measured` entry (as Loop 5.5), and queue
**optimize the method** against the route's next run and the shadow, never the live run. A leg
line is a run for `runsSinceRetro`: dispatch the retrospective alongside when it reaches 10.
The curator stays one per runner report (Invariants), not one per leg.

**The shadow** runs the route ahead of the bot on its own copy of the account, at 100 ms a tick
on instance 5, one leg per `run-task` process, so a leg that fails there is fixed before the bot
arrives. Set up once per run: start instance 5
(`NODE_TICKRATE=100 setsid -f bash conductor/local/up.sh --instance 5 > /dev/null 2>&1`, from the
main checkout), create the shadow worker on it
(`bun conductor/tools/load.ts <bot>s bot:<bot> --instance 5 --create --client`; names are 12
characters at most, so truncate `<bot>` before the `s` when it is 12 already), and record
`shadow`. The bot may live on any instance (its bot.env decides; conductor5 on instance 1 works); the
shadow stays on 5, and the route may be a draft path under `conductor/runs/<bot>/routes/`. `shadow.sh` leaves an instance that is already up as it is, at the tick it was
started with: another tick needs `conductor/local/down.sh --instance 5` first. With each route dispatch, from the main checkout and in the
background: `conductor/local/shadow.sh <bot> <bot>s <route> --journal <abs journal>`; it reads
`route-status.json`, loads `bot:<bot>` at the start and whenever it must re-sync (only between
legs), waits while 2 legs or 18,000 ticks ahead or while the load is over 14, and exits when the
main bot completes the route. Put it in `inFlight` with its pid. Stop it: SIGTERM the driver's
pid (it ends at the next boundary; a running leg prints its RESULT first), then
`conductor/local/down.sh --instance 5`. Its own leg lines go to
`conductor/runs/<bot>s/shadow-journal.jsonl`, not yours.

**A `shadow-finding`** (`leg`, `plan`, `stop`, `reason`, `runId`, `logFile`, `save`, `tickMs`,
`trusted`; also `digest` on a `cap`, `stuck` or `leg-incomplete` stall: the ground items in view, the pack and the last
loot/pickup lines, read it first; and `start` when the shadow began the leg from a save or its own state, not main's)
is classified by rule, not judgement. The shadow does not park on a finding: it records it and runs the next leg from a
state that satisfies it, and re-runs the finding's leg from its own `before-<leg>` save once a commit touching
`conductor/` or `.claude/` lands, so a fix is re-verified without waiting for main:

1. `trusted: false` (the shadow's state lagged half a tick or more, or it could not tell):
   before spending an author, rerun it once at 200 ms: stop the shadow (driver, then
   `down.sh --instance 5`, or the instance stays at 100), then `SHADOW_TICK_MS=200 conductor/local/shadow.sh` with the same arguments. The same finding
   again is real (go on below); a pass makes the leg timing-sensitive: give it
   `shadow: {capTicks}` or `'skip'`, and restart the shadow at 100.
2. `stop: infra` (the shadow's `run-task` printed no RESULT): the instance, not the route.
   Read `conductor/runs/server-5/`; no author.
3. `requires-unmet`, `prep-failed`, or a leg plan that ended on its own `requires`, `needs` or
   `kit` (a reason starting `plan-requires:`, `plan-needs:` or `plan-kit:`): a prep gap. Edit
   the route: a `prep` errand on the leg, or the `until` of the earlier leg that left it short.
   A `requires-unmet` right after a `shadow: 'skip'` leg is expected: act on nothing.
4. Any other `failed`, `stuck` or `repeat-failure`: a `task-author` with the shadow-finding
   brief (Starting save `lib:<save>`), for the task or the leg's plan, then `task-review` and
   commit. A `cap`: as a route stop `cap` (below).
5. `leg-incomplete` (the plan ended `done`, the leg's `until` unmet): the plan's end and the
   leg's goal disagree. The leg's `until` is wrong: edit the route; the plan stops short: as 4.

The driver re-syncs and retries the leg by itself once a commit touching `conductor/` or
`.claude/` lands after the finding, or once the main bot passes or reaches the leg; it does not
file a retry's identical finding again.

**A `shadow-divergence`** says the shadow's state after a leg differs from the main bot's in
something a later leg names (`main a, shadow b`); the shadow re-syncs by itself. When the main
bot's side lacks what a later leg needs, that is a prep gap the bot will hit: fix it as 3.
Otherwise nothing.

**Judging a route stop** (the runner's `ROUTE` report; its `stop` names kind and leg):

- `complete`: check the legs moved (`progress.ts`); mark their objectives `done`, remove the
  `runners` entry. The shadow driver exits by itself.
- `failed` / `stuck` with `Cause: script`, `repeat-failure`, or 3 stops in a row on one leg: a
  `task-author` (Starting save: the shadow's save of that leg when a finding has one, else
  `bot:<bot>`); keep the `runners` entry and resume the runner once the fix is committed. A
  repeat whose cause you judge gone (contention, a spot another bot held): answer that it may
  rerun with `--retry`.
- `requires-unmet`, `prep-failed`: a prep gap (as shadow rule 3), or a prerequisite that is its
  own goal ahead of the route.
- `leg-incomplete`: as shadow rule 5.
- `cap`: a leg ran past its `maxTicks`, or the route past `--until`. Compare its ticks with the
  roadmap row; raise `maxTicks` or change the method, then resume the runner with a new budget.
- `killed`: whoever stopped it says why; otherwise resume the runner.

## Dispatch templates

**task-runner, a goal**
```
Bot: <bot>. Objective: <title>. Journal: <abs journal path>.
State file: <abs worktree>/.durable-state/runners/<bot>.json (read it first: it may hold this goal already).
Goal: <end state, e.g. Fletching 40 and Firemaking 45 | 500 bronze bars banked>.
Constraints: <areas to avoid; what may be spent or sold; items that must not be risked>.
Budget: <play time>; stop after <n> failed plans in a row.
Knowledge: <learnings/wiki pages and verified spots that apply; methods to try or to explore;
  promoted plans to reuse (conductor/plans/<name>.ts)>.
Methods: <the loop to write as a plan, e.g. "a mine -> smelt -> smith -> bank plan">.
Report per your instructions: DECISION NEEDED, or GOAL with RESULT lines, plans, lessons.
```

Every fact in Knowledge comes from a page or the account as observed now; name the page.
Name Methods as the plan to write, not a sequence of steps ("smith the bars, then a loop" reads as
plain task runs). A combat goal names the melee or ranged `skill` to train and its cut-over (Attack
until 99, then Defence), never a 99 one. Bank coins and stock come from a read now (the runner's
state file, a `bank` view, or tell the runner to read it first), never a remembered number.

A goal is one unlock milestone with a clear end state (melee 40 + Prayer 60, or Thieving 99 + coins
banked), not open-ended play. One that needs errands first (withdraw a tool, buy food)
is still one goal: the runner's plan carries the errands as phases. State a resource target as
items **banked** ("20 cooked fish in the bank"), never held: a goal that says "held" makes the
runner carry the stock through every later trip, filling the slots its gathering needs.

**task-runner, a route**
```
Bot: <bot>. Objective: <route name>. Journal: <abs journal path>.
State file: <abs worktree>/.durable-state/runners/<bot>.json (read it first: it may hold this route already).
Route: <name> (conductor/routes/<name>.ts). --check on <UTC time>: <next leg; legs pending; anything unmet>.
Resume: rerun the same command; the route starts at the first leg whose until is unmet.
Constraints: <areas to avoid; what may be spent or sold; items that must not be risked>.
Budget: ticks:<n> game ticks for the whole route (its --until); stop after 3 consecutive stops on one leg.
Knowledge: <per pending leg: pages that apply, shadow findings fixed for it and their commits;
  a leg this account has never run>.
Report per your instructions: DECISION NEEDED, or ROUTE with RESULT lines, plans, lessons.
```

The route file carries the legs, their goals and plans, so the brief names no Goal or Methods.

**task-author, a shadow finding**
```
Bot for smoke tests: worker <worker>, yours alone until you finish. Load your starting state with
`bun conductor/tools/load.ts <worker> lib:<save> --client` (reload it to retest from the same state).
Starting save: lib:<save> (the shadow's state where leg <leg> of route <route> stopped).
Never drive <main bot> or the shadow <bot>s.
Goal: fix <task "<name>" | plan "<name>">: leg <leg> stopped <stop>: <reason>.
Evidence: <the shadow-finding line verbatim; its logFile and the leg's plan log; the shadow ran at
  <tickMs> ms a tick, the worker runs at 200>.
Knowledge to use: <the learnings/wiki pages and spots that apply>.
<Leave the change uncommitted | Commit on branch <branch> in worktree <path>>; report files changed and your smoke-test RESULT lines.
```

**task-author**
```
Bot for smoke tests: worker <worker>, yours alone until you finish. Load your starting state with
`bun conductor/tools/load.ts <worker> <save> --client` (reload it to retest from the same
state). Starting save: <lib:<name> | bot:<main bot> for the account as it is now | none: first
create lib:<name> = <the state: levels, items, position>>.
Never drive <main bot>.
Goal: <new task "<name>" that ... | fix task "<name>": <what went wrong>>.
Evidence: <RESULT json, runner diagnosis, screenshot paths>.
Knowledge to use: <the learnings/wiki pages and spots that apply>.
<Leave the change uncommitted | Commit on branch <branch> in worktree <path>>; report files changed and your smoke-test RESULT lines.
```

An agent that commits from a worktree (a review loop, a tooling change) ends by committing, rebasing
on the branch it lands on, running the tests of the files it touched (`check.ts . --files`) and reporting its branch and
tip sha, without waiting for a whole check (Loop step 7): a sandboxed worktree agent cannot run git on the main
checkout. The conductor lands it, onto `next` with `tools/land.ts` (Loop step 7), onto main with
`git merge --ff-only <branch>`, `git worktree remove <path>`, `git branch -d <branch>`, journal line.

**knowledge-curator**
```
Bot: <bot>. Server: local.
Goal: <title> (<GOAL outcome | DECISION NEEDED>).
Runs: <the report's RESULT lines, verbatim>
Runner report: <cause, diagnosis, lessons lines>
<Author or review notes, if these runs tested a change.>
```

**retrospective**
```
Bot: <bot>. Journal: <abs path>, entries since <lastRetroAt>.
Transcript window: since <lastRetroAt date> (session-forensics corpus --since).
Goals a runner reported unreachable: <list with the runner's diagnosis, or none>.
```

## Workers

Set up once per run, in `setup`: a pool of worker accounts (start with 5, the user's cap since run 2; each
needs its own lite client, so measure before adding more), created on first load with
`bun conductor/tools/load.ts <bot>w<n> lib:fresh-lumbridge --create` (the name must be 12
characters or fewer; `--create` marks the account `WORKER=true`, the only kind `load.ts` will
overwrite, and refuses a name the server already has an account for). Record them in `workers`.
`bots/<name>/bot.env` exists only in the checkout that created it, so a later run in another
checkout finds the accounts on the server but no `bot.env`: write one by hand rather than
`--create` (the local login accepts any password), e.g. `bots/<bot>w1/bot.env` with
`BOT_USERNAME=<bot>w1`, `PASSWORD=<any>`, `SERVER=localhost:8888`, `GATEWAY_URL=ws://localhost:7780`,
`WORKER=true`.
A brief needs a starting state the library lacks → name it in the brief (`none: first create
...`); the author builds it per `task-author.md` and lists the new `conductor/saves/` files in its
report, and they are reviewed and committed with the task.

## Pausing and stopping

1. `ListAgents`, and stop **every** subagent, not only the ones in `inFlight`: a review
   orchestrator's fix author is not in `inFlight` and keeps driving its bot when its parent
   stops. A stopped runner's goal survives in its state file: keep its `runners` entry.
2. Find this run's leftover tasks, and only those:
   `pgrep -af "^[^ ]*bun (run )?[^ ]*run-task\.ts (<bot>|<bot>s|<worker1>|...|<worker5>) "` with the main bot,
   the shadow worker and the `workers` names (a route run is a `run-task.ts` too). The `^...bun` anchor matches the bun process itself, not the shell that
   launched it (whose command line also contains the command). A match is an orphan still driving
   one of your bots: `kill <pid>` (it prints its RESULT on SIGTERM) and journal it. Other sessions share this
   machine and server: never kill a `run-task.ts` on a bot that isn't yours.
3. A shadow: SIGTERM its driver's pid (`inFlight`), wait for it to exit, then
   `conductor/local/down.sh --instance 5`.
4. `save.ts snapshot <bot> <label> --logout` for the main bot.
5. Worker lite clients keep running detached and their accounts stay logged in; workers hold
   nothing worth saving. To stop one: `pkill -f "lite/runner.ts <worker>$"` (the `$` keeps
   `<bot>w1` from also matching `<bot>w10`); the shadow worker's the same way, `<bot>s$`.

## Resuming

1. Read `.claude/skills/durable-state/SKILL.md` §Resuming and follow it.
2. Read this file in full, then `state.json`, the last 20 lines of `journal`, and
   `conductor/roadmap.md`.
3. Make sure the stack is up (`conductor/local/up.sh`) and a client is attached
   (`bun sdk/cli.ts <bot>` shows a fresh tick); start the client per `client` if not. `up.sh`
   leaves an engine or gateway that is already up alone, so check both run this code: the
   gateway's `curl -s localhost:7780/status` must show `"controllerLease": true` (an older gateway
   lets any connect pre-empt a running task), and `bun conductor/tools/save.ts snapshot <bot>
   resume` must read the save through the engine (and is a useful snapshot). If either fails,
   stop and tell the user: the stack is shared with other sessions, so its restart is
   coordinated, never done by one run.
4. A run whose state predates this file's current rules: when `invariants` differ from the list
   above, rewrite them from it (the hook prints the stored ones on every resume); when `workers`
   is missing or null, set up the pool per §Workers and record it before the next author brief.
5. Per `runners`: read its `stateFile` to see where the goal stands (plans tried, the current
   plan, a `running` plan run, a pending decision) without asking the runner. A runner that is
   not running but waits on you (a `pendingDecision`, or a script fault whose fix is committed):
   answer with `SendMessage` to its `agentId`. Whether an agent is gone is a check made now, not
   a line in the summary (durable-state §Resuming step 3: an interim "completed" notice is a live
   agent, and a restart the summary quotes may be hours old). One whose agent is gone (a `resume`
   ends every background agent): dispatch a fresh `task-runner` with the same brief; it reads the state file
   first and carries on. A `stateFile` that is missing (the runner died before its first write,
   or the file was lost): dispatch a fresh runner on the goal from your own record (the
   objective's `title`, the last journal lines for it, roadmap §Now), with constraints and budget
   set afresh; it starts the goal from that brief. A route runner's place is also in
   `conductor/runs/<bot>/route-status.json` (leg, status, pid); a fresh one reruns the same
   command, which resumes at the first unmet leg.
   A Claude Code restart can leave both the old runner agent and its `run-task` alive: `pgrep -af run-task`
   first. Read a run's full command line with `ps -o args= -p <pid>`, never a `cut` of `pgrep` output,
   which can turn `minutes:120` into `minutes:1`. Never `TaskStop` a runner whose bot has a live run (stopping an agent kills its child run); let the
   fresh runner wait on that pid and stop the stale agent only once the run has exited. Journal any result
   you read from a live run's logs the moment you read it.
6. Per `inFlight`: a shadow driver whose pid is gone while a route runner owns the bot: start
   it again with the same command (§Routes and the shadow); it re-syncs from the main bot. A runner or author that died across the boundary may have left the bot
   mid-action — check state before re-dispatching. With `openGate` set, run `task-review` on the
   uncommitted change, with its `worker` and `replay` (an older gate without them: the worker
   assigned in `workers`, and the replay from the author's report in the journal;
   `conductor/runs/<worker>/loaded.json` is only the worker's latest load, which may be a branch
   test). Uncommitted `learnings/`/`wiki/` or roadmap edits from a dead curator or retrospective:
   review and commit or revert them.
7. In a swarm (`coordinator.swarm` in the state): join its thread again under your name, read the latest
   ghost messages and post there where the work stands.
8. Continue the loop.
