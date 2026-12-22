# Spec: route runner and shadow lookahead

Expands the approved design `conductor/docs/route-runner-design.md` (committed 88e05bd08) into ordered
tasks. The design is part of every task's input: an implementer reads the sections the task names
(they are cited) before coding, and a decision recorded there is not reopened. Tasks are ordered
primitives-first; a task may use anything an earlier one landed. Tasks 1-8 are the route runner; 9-11
are the shadow, started only after the route runner is landed and smoke-tested.

## Global rules (apply to every task)

- **`sdk/` and `server/` are upstream.** Never edit them. No server, engine or content change:
  env/config only (`NODE_TICKRATE` is an env var `up.sh` already passes).
- **Do not touch** `mcp/`, `conductor/plans/*quest*` files, `conductor/tasks/magic-guild-natures.ts`
  or the magic plans (`conductor/plans/magic-*.ts`): other sessions own them. Reference plans by name.
- **Every task leaves `bun conductor/run-task.ts` working** with the CLI, `RESULT <json>` last line
  and exit codes of the `--task`/`--plan` paths unchanged.
- **Formatting and lint**: `conductor/` is oxfmt + oxlint (warnings denied). Finish with
  `kx-build-slot --label verify -- bun run verify:conductor` and
  `kx-build-slot --label test -- bun test conductor` (never with `wiki`, one run at a time).
- **Unit tests** live in `conductor/test/**/*.test.ts` (bun:test), never call `process.exit`, need
  no server. Integration smokes live in `conductor/test/integration/smoke/*.itest.ts`, run one
  filter at a time (`bun run test:integration <filter>`), never the full suite, against the shared
  local stack from the main checkout (engine `:8888`, gateway `:7780`). Never drive a conductor bot
  or a worker another session holds: use fixture bots the harness makes.
- **Game time is ticks.** New logic never calls `Date.now()` for game decisions; stops are `ticks:`
  never minutes; time comes from `state.tick` or an injected clock. Wall clock is allowed only for
  idle-gap and journal-stamp bookkeeping (and says so).
- **Knowledge in `learnings/`**, not in comments or prompts. Comments explain why, at the density of
  the surrounding code.
- Edit `conductor/README.md` and docs only where a task names them.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Task 1 — Pace report

**Files:** `conductor/tools/pace.ts`, `conductor/test/tools/pace.test.ts`.

Design: "Measuring the 2x", T1. A read-only tool `bun conductor/tools/pace.ts <bot> [--since <iso>]`
that reads the bot's journal (`conductor/runs/<bot>/journal.jsonl`, see `lib/journal.ts`,
`lib/runs.ts`) and run results and prints: (1) work game hours (sum of run `durationMs` converted
with `gameHours` from `lib/tick-rate.ts`, each run at its own `tickMs`; a missing `tickMs` is 400),
(2) idle game hours (the wall gaps between one run's end and the next run's start, converted at the
bracketing runs' `tickMs`), (3) wall hours first run start to last run end, plus the per-boundary idle
list (largest first, with the two run names) and the tickMs mix (hours per tickMs). A pure
`paceReport(lines)` function does the arithmetic; the CLI only reads files and prints. Also print the
XP/progress distance only if `progress.ts` exposes it cheaply; otherwise omit it.

### Acceptance criteria

- [ ] `paceReport` is pure, takes parsed journal lines, returns structured numbers; the CLI prints them.
- [ ] A synthetic journal with runs at 400 ms and 200 ms ticks: work and idle hours are in 400 ms game
      hours, the tickMs mix is listed, an overlapping/negative gap counts as 0 idle.
- [ ] Runs with no `tickMs` are 400; non-`run` journal kinds are ignored; an empty journal prints zeros.
- [ ] Running it on `conductor4` (read-only) prints the three numbers and per-boundary idle (the
      implementer runs it once and pastes the output into its report).
- [ ] Out of scope: no changes to `journal.ts` formats.

## Task 2 — Tick measurement fix

**Files:** `conductor/lib/tick-rate.ts` (`measureTickMs`, `tickMsFromSamples`),
`conductor/test/lib/tick-rate.test.ts`.

Design: table row `lib/tick-rate.ts`, T2. Today the poll (50 ms) aliases against a 50 ms tick. Use the
counter delta over the elapsed window (first sample to last sample of one bot's counter), poll at
`min(50, tick/4)` ms where the tick is the running estimate (start at 50 ms polls and refine), round to
10 ms, with a floor of 25 ms. Keep the exports other code uses (`MeasureOptions`, `startTickRate`,
`knownTickRate`, `BASE_TICK_MS`, ...) and the "null on failure, never fail a run" behaviour.

### Acceptance criteria

- [ ] Scripted counters (injected `fetch`/`now`/`sleep`) at 50, 100, 200 and 400 ms measure within 10%
      of the true tick, including with a poll interval equal to the tick (the aliasing case).
- [ ] Still null when no bot is in game, the counter never advances, or the gateway fails.
- [ ] Existing tick-rate tests pass; any test whose expectation changed is explained in the report.
- [ ] Out of scope: the measurement window length, `/status` format.

## Task 3 — Plan end codes

**Files:** `conductor/lib/plan.ts`, `conductor/lib/plan/result.ts`, `conductor/lib/plan/kit.ts`,
`conductor/test/lib/plan*.test.ts`.

Design: T3. The plan ends `plan requires <key>`, `plan needs <list>` (start `needs` and `bankNeeds`),
and `plan kit: <why>` return `failed` with a reason only. Give each a `code` on the `PlanResult`
(`plan-requires`, `plan-needs`, `plan-kit`) through the existing `finish` path; check `TaskResult.code`
and the `Phase`/`last` surface (`plan.ts` ~line 81 and ~827) so the code reaches the plan result and
the journal line without renaming existing fields. Reason strings do not change.

### Acceptance criteria

- [ ] A plan that ends on each of requires / needs / bankNeeds / kit reports its code in the plan
      result (unit test per end, on scripted worlds).
- [ ] No reason string changed (existing tests pass untouched).
- [ ] Codes are documented in the `PlanResult`/`TaskResult` code type or list where other codes live.
- [ ] Out of scope: new end conditions.

## Task 4 — Route layer

**Files:** `conductor/lib/route.ts`, `conductor/routes/` (a `README.md`-free empty dir is not
tracked by git: add `conductor/routes/.gitkeep`), `conductor/README.md` (one line naming routes),
`conductor/test/lib/route.test.ts`.

Design: "A. Route runner" (all of it), T4. A pure module, no bot I/O of its own beyond injected
callbacks. Build:

- `defineRoute({name, legs})` and types: `RouteDef`, `Leg` with `name`, `plan` (promoted plan name) or
  `{task, params}` or `draft` (a path), `until` (a `PlanView` predicate, absolute goal), `requires`
  (record of predicates), `maxTicks`, `prep` (legs run before when pending, each with its own `until`),
  `shadow` (`'full' | {capTicks} | 'skip'`, carried only; used by Tasks 9-10), and `skip?: string`
  (**Assumption:** a leg with a `skip` reason is never run, is reported `skipped` with that reason, never
  stops the route and never counts as unmet; this is the herblore placeholder).
- `effectivePlan(def, leg)`: `{...def, until: v => def.until?.(v) || leg.until(v), requires:
{...def.requires, ...leg.requires}}` plus the leg's `maxTicks` as a `ticks:` stop.
- `nextLeg(legs, view, from?)`: the first leg whose `until` is unmet (legs before are `skipped: until
met`), `from` forces the start leg; returns the ordered pending list.
- `runRoute(route, deps)`: the orchestration loop the CLI will call, with every effect injected
  (`readView()`, `runLeg(leg) -> PlanResult`, `runPrep(prep)`, `appendJournal`, `epilogue`, `stops`):
  select, check `requires` (unmet -> stop `requires-unmet`, bot untouched), run prep only when the leg is
  pending and the prep `until` is unmet, run the leg, re-read the view, until met -> next, plan `done`
  but until unmet -> `leg-incomplete`, any non-done leg status -> stop with the matching kind, never skip
  a failed leg. Stop kinds: `complete | failed | stuck | requires-unmet | leg-incomplete | cap | killed
| prep-failed` (Task 8b adds `repeat-failure`). It returns a `RouteResult` shaped as the design's RESULT block (legs array with leg,
  plan, status, ticks, ticksIdle 0, runId, logFile, reason, xpGained, timeShare, floorCheck?; ticks,
  idleTicksBetweenLegs, watchdog).
- `routeWarnings(route)`: lint incl. `until` that reads only `inv`/`held` (warn), a `buy` phase in a leg's
  plan (`shadow-optimistic`), unknown plan names, params that do not parse. Reuse `planWarnings`.
- Bank handling: a helper that says whether any pending leg's `until`/`requires` reads the bank
  (`PlanView.bank()`), so the CLI opens the bank once first and hands the record to legs.

### Acceptance criteria

- [ ] Pure unit tests on scripted worlds: resume picks the first unmet leg and reports earlier ones
      `skipped: until met`; `--from` override; `requires-unmet` leaves the world untouched (no leg, no
      prep, no epilogue); a failed leg stops the route with kind `failed` and never runs the next;
      `leg-incomplete` when a plan ends `done` with the route until unmet; prep runs only when the leg
      is pending and its until is unmet; a `skip` leg is skipped with its reason and does not stop the
      route; `maxTicks` becomes a ticks stop and a hit cap is stop `cap`.
- [ ] The effective plan's until ends the plan `done` through the plan's own end (tested with a real
      `runPlan` on a scripted world, not a mock of it).
- [ ] The lint warns on an `inv`-only until and on a `buy` phase, and passes a clean route.
- [ ] `RouteResult` JSON shape matches the design block; `plan.ts` and `PlanDef` are not changed.
- [ ] Out of scope: the CLI, files, journal writing, any real route.

## Task 5 — `run-task.ts --route` and per-leg journal

**Files:** `conductor/run-task.ts` (extract `runPlanLeg`), `conductor/lib/run-cli.ts` (`--route`,
`--from`, `--check`; refuse `--params`/`--plan`/task combos), `conductor/lib/journal.ts`
(`appendRunLine` per leg), `conductor/test/run-task*.test.ts` and `conductor/test/lib/run-cli.test.ts`
where they exist, `conductor/test/integration/smoke/route.itest.ts`.

Design: "`run-task.ts <bot> --route`", "Code shape", T5. Extract the plan branch of `runJob`
(about 120 lines: runJob, plan log, `startLiveWatchdog`, `floorCheck`, `withEpilogue`, kill handling)
into `runPlanLeg(sdk, def, ctx)` returning a `PlanResult`; the existing `--plan` path calls it once
and its observable behaviour (log files, RESULT, journal line, exit code) is byte-for-byte as today.
`--route <file>` (a path or a name under `conductor/routes/`): load the route and every leg's plan,
lint (`routeWarnings`; refuse on errors before touching the bot), read state, open the bank once when
the route reads it, run `runRoute` with `runPlanLeg`/prep as deps, one controller connection, one tick
rate measurement, one safe-spot tracker and awake clock across legs; per-process singletons
(`resultLine`, `planLog`, `liveWatchdog`, `current`, `killPlan`) become per-leg values in a `RouteRun`
object, the signal path asks the route for the result so far. Each leg ends with a `LEG <json>` line
(never `RESULT`) and the last line is one `RESULT <json>` (the route RESULT); exit 0 only when every
leg is done/skipped, 1 otherwise. A leg end appends its journal line immediately
(`appendRunLine(result, journal)`, the same `kind: run` line `emit` writes today, `--objective` = the
route name, the command naming the leg). The safety epilogue runs after a leg only when it did not end
`done` or the bot is under attack. `--until <stop>` is a route-level stop. `--check` runs resume
selection and prints per leg whether `requires`/`needs`/`kit` hold on the current state, read-only
(observe the connection mode: no game action at all, no bank open either; a leg that reads the bank
is reported `bank unknown`).

### Acceptance criteria

- [ ] `--plan` and `--task` paths unchanged (existing run-task/run-cli tests pass; a test pins the
      extraction: same events from the same scripted run).
- [ ] Arg parsing tests: `--route` refuses `--params`, `--plan`, a task name; `--from` and `--check`
      only with `--route`.
- [ ] Smoke (`route.itest.ts`, fixture bot from a generated save, the harness's own account): a route of
      3 legs (two tiny real plans that reach their until quickly, one that fails by design) runs back to
      back with no LLM, writes one journal line per leg, stops on the failing leg with a route RESULT as
      the last stdout line, and a second run resumes at the failing leg and skips the done ones;
      SIGTERM mid-leg prints the route RESULT with legs so far; `--check` makes no game action
      (assert unchanged tick-visible state / no op sent).
- [ ] The journal line per leg is written at leg end, before the next leg starts (unit-tested through
      the injected `appendJournal`).
- [ ] Out of scope: telemetry changes (Task 6), status file (Task 7), a real route (Task 8).

## Task 6 — Route telemetry

**Files:** `conductor/lib/live-watchdog.ts` (leg-named DIGEST), `conductor/tools/stats.ts`,
`conductor/tools/watchdog.ts`, their tests (`conductor/test/lib/live-watchdog.test.ts`,
`conductor/test/tools/stats.test.ts`).

Design: T6, "Telemetry stays per leg". `DIGEST` lines carry the leg name when the plan runs as a route
leg (an optional `leg` field on the live watchdog's options; absent for `--plan`, output unchanged).
`stats.ts <bot>` shows a route run once (the `route:` task counts once, not per leg and not twice) with
per-leg rows under `--phases`; `watchdog.ts` reads leg plan logs as it reads plan logs (a leg log is a
plan log) and its `--watch` mode finds the active leg's log. `timeShare` and `floorCheck` are present
per leg in the route RESULT (verify Task 5 passes them through; fix here if it does not).

### Acceptance criteria

- [ ] A route run's digests carry the leg name (unit test); a plain plan run's digests are unchanged.
- [ ] `stats.ts` on a journal with `route:` and leg lines counts the route once and lists legs with
      `--phases` (unit test on a synthetic journal/log fixture).
- [ ] `watchdog.ts` scores a leg log like a plan log (existing watchdog tests pass).
- [ ] Out of scope: new watchdog signals.

## Task 7 — Route status file and boundary fingerprints

**Files:** `conductor/lib/route.ts` (write `conductor/runs/<bot>/route-status.json`),
`conductor/lib/fingerprint.ts`, `conductor/run-task.ts` only to pass the path in,
`conductor/test/lib/fingerprint.test.ts`, `conductor/test/lib/route.test.ts`.

Design: T7 and the "Re-sync" section's boundary fingerprint. At each leg start and end the route writes
`route-status.json` atomically (write temp, rename): route name, pid, leg index and name, leg status,
leg start/end tick, `tickMs`, `updatedAtTick`, and at a leg end a `fingerprint`. `fingerprint(view,
route, afterLegIndex)` holds only what later legs name: levels under later legs' `until`/`requires`
(extract the skill names the predicates read by evaluating them on a recording `PlanView` proxy), held
and worn items and bank counts of items later plans name in `kit`/`needs`/`bankNeeds`, and position.
`diffFingerprints(a, b)` returns the material differences (an item a later leg needs, a level under a
`requires`).

### Acceptance criteria

- [ ] Status file is updated atomically at each leg start and end (test: a reader never sees a partial
      file; the file after a scripted 3-leg run has the right leg index/status/ticks).
- [ ] A fingerprint contains no item or level no later leg names (unit test), and `diffFingerprints`
      reports a missing needed item and a level below a `requires` while ignoring irrelevant drift.
- [ ] The status write failing (read-only dir) is warned and never fails the route.
- [ ] Out of scope: the shadow reading it (Task 10).

## Task 8 — First route: `conductor4-finish`

**Files:** `conductor/routes/conductor4-finish.ts`, `conductor/test/routes.test.ts`.

Design: "Migration path" step 1, T10 (first half only). Legs in order, each a promoted plan in
`conductor/plans/` read for its real `until`/`needs`: `prayer-99` (Prayer >= 99), `magic-blast-giants`
(Magic >= 66), `magic-guild-natures` (the plan ends on `inv('Nature rune')`: give the route an `until`
on a persistent fact: natures banked + held >= the plan's NATURES constant, plus law and air runes if the
plan/roadmap say they are part of the leg; read the plan and `conductor/roadmap.md` Max route; do not
edit the plan), `iron-ore-bank-khazard` (banked Iron ore >= ORE), `superheat-banked-west` (Magic >= 99 and
Smithing >= 99), `slayer-chaeldar` (the Slayer level goal from `conductor/tools/progress.ts`/roadmap; the
plan has no until), `herblore` (placeholder leg with a `skip` reason such as `herblore plan not written
yet; Eadgar prerequisite per roadmap`, so the route skips it with a clear reason). `requires` and `prep`
only where a plan's own `requires` is not enough; give each leg a `maxTicks` and a comment-free but
descriptive `name`. `routes.test.ts`: every leg's plan exists and parses, every `until` evaluates on a
scripted view, the leg order/untils match the roadmap rows named in the route (a lint compares), the
route lints clean (`routeWarnings`), and the `skip` leg is skipped.

### Acceptance criteria

- [ ] `bun conductor/run-task.ts conductor4 --route conductor4-finish --check` (read-only; the
      implementer runs it once on the live account, which is read-only observe mode) prints per-leg
      status. Paste output; unmet `requires`/`needs` are reported, not fixed. Never run the route itself
      on conductor4 and never take over its bot.
- [ ] `routes.test.ts` passes as described above.
- [ ] No edit to any plan or `magic-guild-natures.ts`.
- [ ] Out of scope: running the route, shadow flags.

## Task 8b — Route stops on a repeated identical failure

**Files:** `conductor/lib/route.ts`, `conductor/lib/route-failures.ts`, `conductor/lib/run-cli.ts`,
`conductor/run-task.ts`, tests `route.test.ts`, `route-failures.test.ts`, `run-cli.test.ts`, smoke `route.itest.ts`.

Retro #10 (3): the task-runner reruns a failed route with the identical command (resume is idempotent), so a leg
that fails the same way every time failed 6 times in a row. The cap persists across processes:

- Ledger `conductor/runs/<bot>/route-failures.json` (atomic temp+rename, as route-status.json): route name, then row
  name (`<leg>`, `<leg>/<prep>` for a route prep), to `{leg, phase, reason, count, progressedRuns, planFingerprint, lastAt, lastRunId}`.
  `phase` is the plan end code (a prep gap: `plan-needs`, `plan-kit`, `plan-requires`), else the plan's last phase run;
  `reason` has its digit runs collapsed; `planFingerprint` hashes the leg's plan/draft/task file text and its route-file
  fields (task, params, maxTicks, `requires` keys, prep names) (`RouteDeps.fingerprintOf`, the CLI's `legFingerprint`,
  which throws, warned, when there is no file text); `lastAt` is wall clock, bookkeeping only.
- A run ending `failed`/`stuck`/`error` counts on from a record with the same phase, reason and fingerprint, else
  starts at 1; a run ending `done` clears its row; a kill or a cap never counts. The cap targets unproductive repeats
  (the witchs-potion case): a failing run that gained XP sets the count to 1. So that a leg gaining a little XP before
  each identical failure still ends, `progressedRuns` counts the identical failures that gained XP and progress never
  resets it (only `done`, another signature or fingerprint, or `--retry`). Count 2 (`REPEAT_FAILURES`), or
  `progressedRuns` 5 (`PROGRESS_CEILING`), stops the route `repeat-failure` (the run's status: `failed`, `stuck` or `error`), resume `do not rerun the same command unchanged
... or rerun with --retry`.
- At the start, the leg that would run (or a prep of it that would) with a record at count >= 2 and an unchanged
  fingerprint refuses the route `repeat-failure` before anything acts: no row, no journal line, the status file left
  as the last run's. The check is pure (`repeatFailureBlock`): the CLI runs it before the route's one bank open (an
  `until` that reads the bank is unknown then, and a blocked leg's is taken as unmet), runRoute again after. A blocked
  leg whose `requires` are unmet stops `requires-unmet` instead (the more actionable stop). `--retry` (only with
  `--route`, not with `--check`) skips the refusal, resets the record to count 0 and runs the leg.
- `--check` reports the blocked leg `blocked: 'repeat-failure'` with `failure: {leg, phase, reason, count}`, and
  fails the check when it is the next leg. A ledger that cannot be read is taken as empty; neither a bad read nor a
  failed write fails the route (RESULT `warnings`).

## Task 9 — Spike: tick-length ceilings (shadow)

**Files:** none committed except a table and findings in `conductor/docs/parallel-bots.md`.

Design: T0, "CPU cost". Start `NODE_TICKRATE=100 setsid -f bash conductor/local/up.sh --instance 5`
(from the main checkout, detached), run one lite client plus `run-task` on a `lib:` save doing a 5 minute
mining or fight task at 100 ms and at 50 ms; record engine cycle ms (`cycleStats`), `run-task` tick time,
`stateAge` p95, loadavg, forced logouts. Stop instance 5 when done and say so. Verify `/status` `tickMs`
honours the per-instance env. Pick the shadow tick (100 unless 50 holds the 50%-of-tick rule).

### Acceptance criteria

- [ ] A table in `parallel-bots.md`: tick, engine cycle p50/p95, run-task tick p95, stateAge p95, load,
      logouts, verdict, and the chosen shadow tick.
- [ ] Instance 5 is stopped afterwards (process ids you started only).
- [ ] Out of scope: any code.

## Task 10 — Shadow driver

**Files:** `conductor/tools/shadow.ts`, `conductor/lib/shadow.ts`, `conductor/local/shadow.sh`,
`conductor/test/tools/shadow.test.ts`, `conductor/lib/run-cli.ts` (`--shadow` flag),
`conductor/test/integration/smoke/shadow.itest.ts`.

Design: "B. Shadow lookahead" (all), T8. Pure `lib/shadow.ts` decision logic (sync at start and after a
fix, resync only at boundaries, lead cap N legs/K ticks, divergence compare via `diffFingerprints`,
finding construction with `trusted` from `stateAgeP95` and measured tickMs), `tools/shadow.ts` the loop
with injectable `load`/`save`/`runRoute`/`readStatus`/`journal` effects, `shadow.sh` (up.sh at the chosen
`NODE_TICKRATE`, `nice -n 10`, pause when loadavg > 14). `shadow-finding` and `shadow-divergence` become
journal kinds (add to `JOURNAL_KINDS` and the consumers that switch on it).

### Acceptance criteria

- [ ] With a fake route runner and fake load/save: re-sync only at boundaries, lead cap, divergence
      resync, a finding with the library save name `shadow-<route>-<leg>-<stamp>`, `trusted` false when
      stateAgeP95 >= tick/2 (unit tests).
- [ ] One integration smoke syncs a real save onto instance 5 and runs one short leg at the shadow tick;
      instance 5 stopped afterwards.
- [ ] Out of scope: the conductor skill text (Task 11).

## Task 11 — Conductor skill and agents

**Files:** `.claude/skills/conductor/SKILL.md`, `.claude/agents/task-runner.md`,
`conductor/docs/parallel-bots.md`, `conductor/README.md`.

Design: "Conductor skill changes", T9. Route as the loop unit, bookkeeping beside the bot, the
shadow-finding flow, new dispatch templates (task-runner `Route:`/`Resume:`; shadow-finding to
task-author with `Starting save`), instance 5 reserved and `NODE_TICKRATE`, no contradiction of an
existing Invariant.

### Acceptance criteria

- [ ] A dry dispatch brief written from the new template reads correctly (included in the report).
- [ ] Review through the `task-review` docs lens finds nothing meaningful.
- [ ] Out of scope: code.

## Out of scope for this spec

T11 fast-forward (design), running the route on conductor4, changing any plan, quest-layer files, MCP.
