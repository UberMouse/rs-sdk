# Interruptible, composable, testable tasks

A task's steps are generators that hand every wait and send back to the engine, so interrupts, stops and timeouts are
handled in one place, and task and action logic runs against scripted world states in `bun test`. The pattern to write
to is in `.claude/agents/task-author.md`, with `tasks/woodcutting.ts` as the reference. `sdk/` is upstream, so the ops
live in `conductor/` and `bot.*` stays as it is for MCP and `bots/*` scripts.

### Why generators

Everything that looks concurrent in this domain is a predicate over the same per-tick state
(`s => arrived(s) || died(s)`), so the whole stack can be a pure function from (params, state
sequence) to command sequence. Generators give: deep cancellation (`gen.return()` propagates
through every `yield*` and runs `finally`), synchronous tests that feed a thousand ticks in
milliseconds, and exact replay of recorded runs. Typed results come from the same `yield*` trick
Effect uses.

### `conductor/core/`: commands, ops, interpreter

```ts
type Op<T> = Generator<Command, T, unknown>;

// Commands an op yields; only the interpreter touches the SDK.
type Command =
  | { type: 'send'; action: BotAction }                       // -> ActionResult
  | { type: 'wait'; until: (s: BotWorldState) => boolean;
      ticks: number; label: string }                          // -> WaitResult
  | { type: 'scan'; radius?: number }                         // -> NearbyLoc[] (async extended scan)
  | { type: 'send-all'; actions: BotAction[]; midTick? }     // -> ActionResult[]
  | { type: 'log' | 'screenshot'; ... };

type WaitResult = { kind: 'met' | 'timeout'; state: BotWorldState };

// typed helpers, used with yield*
function* wait(label: string, until: Pred, ticks: number): Op<WaitResult> { ... }
function* send(action: BotAction): Op<ActionResult> { ... }
function* ticks(n: number): Op<BotWorldState> { ... }
```

- **Time is ticks.** Waits take tick budgets; ops read `state.tick`. Wall clock is only for the
  engine's watchdog and `minutes:` stops, via an injected `now()`.
- **Reads go through the snapshot** passed in the op's context (`ctx.state()`), never
  `sdk.get*()`; the extended scan is a command.
- **Interpreter** (`interpret(op, driver, guards)`) runs one op: forwards `send`/`scan`
  to the driver; for `wait`, re-checks on every tick, in order: guards → the wait's own
  predicate → its tick budget. When a guard fires:
    - `abort`: `op.return()` (its `finally` may yield cleanup sends, run uninterruptibly with a
      small tick cap), then the guard's own op runs, then the engine re-selects a step.
    - `suspend`: the guard's op runs, then the same wait resumes (for level-up dialogs).
- `uninterruptible(op)` marks a short critical section that cannot be resumed, which only `critical`
  guards (death, wilderness) preempt.

**Drivers** (`conductor/core/drivers/`):

- `LiveDriver(sdk)`: sends via `sdk.send*` (one switch over `BotAction`), ticks from
  `sdk.onStateUpdate`, scans via `sdk.scanNearbyLocs`, `findPath` via the SDK. Optionally records
  every tick (see Replay).
- A game client replaced in the middle of a run changes nothing of the run's clock: `pinOf` reads every state through
  `lib/client-clock.ts`, which lets a new client's ticks (they count from 0) go on from the last one by the time that passed.
  Code that listens to the SDK itself sees the client's own ticks; what it tells a run goes through `pinnedStates`.
- `TimelineDriver(states, opts)`: tests. Each `wait` advances through a scripted list of tick
  states; every `send` is recorded and answered (default success, or scripted per action). `opts.react` turns a
  send into a state change.

### `conductor/actions/`: the action library

Generator ops in `conductor/actions/`, most ported from `sdk/actions.ts`.

- Results are tagged unions per op (`{ ok: true, ... } | { ok: false, reason: 'cant-reach' |
'felled-by-other' | 'timeout' | ... }`), not `success` + free text, so tasks branch on reasons.
- Ops wait only for their own effect. No threat checks inside an op: guards handle that.
- Side effects inside waits become explicit loops (`burnLogs`' dialog click becomes
  `while (!xp) { const w = yield* wait(...); if (dialogOpen(w.state)) yield* send(click) }`).
- Each op file header records `ported from sdk/actions.ts <method> @ <upstream sha>`;
  `git log <sha>..HEAD -- sdk/actions*.ts` lists what changed upstream since.

### Task contract (`conductor/lib/task.ts`)

```ts
defineTask({
  name, description, params,
  memory: () => ({ noTreeSince: null as number | null }),   // typed, per run
  preflight(ctx) { ... },                                    // pure over ctx.state()
  steps: [
    { name: 'chop', when: ctx => true, *run(ctx) { ... yield* chop(ctx, tree) ... } },
  ],
  allow: ['dialog'],          // replaces memory.expectDialog: guards this task handles itself
});
```

- `allowGuards(params)` is `allow` per params (non-critical guards only), applied to the run's
  guards, to the settle after a stop and to the run-start stray-choice check. `onEnd(ctx)` is a
  best-effort cleanup op run once on any end (done, fail, stop, watchdog, error), after the fight
  settles and the low-HP eat before leaving, under no guards and no stops; throws are logged. It
  must be a no-op with nothing to undo, undo only what the run did, and not close a dialog the run
  leaves open. Prayers go through its `prayers` (`lib/owed-prayers.ts`): the off click is sent and not
  waited for, the plan's next runs see it land under their own guards, and a protection prayer
  against what still attacks the bot stays on until nothing does or the next fight takes it over.

- `run` becomes `*run(ctx): Op<Outcome>`. `when` must be pure. The engine evaluates every
  step's `when` each loop (cheap) so it can reset per-step **streak counters**
  (`ctx.streak('chopFails')`) automatically when that step stops applying, which removes the
  "reset the counter inside `when`" pattern.
- `TaskContext` loses `bot` and `sdk`: tasks reach the game only through `conductor/actions` and
  core commands. That is the type-level enforcement that keeps agent-written tasks testable.
- `INTERRUPTS` become guards: `{ name, when, policy: 'abort' | 'suspend', *run }`. Death and
  wilderness: abort + fail. Low HP: abort, eat/regen, re-select. Dialog: suspend, dismiss,
  resume. Under attack while skilling (woodcutting/mining today): abort + task-specific handling,
  as built a task's own guard: `guards: [underAttackGuard]` on the task def, checked after the
  shared guards (`interface`, `player-fight` and `retaliate` are shared too, `lib/interrupts.ts`). Under an abort guard's handler only critical, higher-ranked and suspend guards
  stay on, so a task guard never cuts short the low-HP eat.
  Low HP is `urgent`: no dialog or interface guard (`yieldsToUrgent`) runs under it (a level-up box
  must not delay the eat or the give-up) while a prayer guard goes on, it fires inside a suspend
  guard's handler, and a failed run that leaves the bot in danger waits for no tick-rate measurement
  or screenshot before its result, as the epilogue follows it. With no food it closes boxes itself,
  as none of them lets health regenerate.
### Diagnostics

`TaskDef.diagnostics(ctx)` (optional) returns `{ diagnostics?, warnings? }`, read once as the run ends
(done, failed or stopped). They land in `TaskResult.diagnostics` and `TaskResult.warnings`, are absent
from the RESULT when empty, and each warning prints as a `warning:` line. A throwing hook is logged
(`diagnostics failed`) and never changes the status; invalid params never reach it. It is diagnostic
only, never a decision. Tasks working an `area` use `lib/area-watch.ts`: `trackIdle` wraps the idle
wait and counts its ticks, and ticks with a matching free target in view outside the area (sampled at
the wait's start and end), and `areaWatchReport` turns that into `idleTicks`, `seenOutsideAreaTicks`,
`nearestOutsideArea` and a `seenOutsideArea` warning past 10% of the idle ticks. The same watch marks the failure of a
wait with other players in view (`orOthers`), which a plan does act on (`docs/plans.md`, `onFail`).

### What acted: `ran` and `build`

A guard or wait that is wired up wrong does nothing and says nothing: the half-tick wait of 2026-12-23 was dropped by a
wrapper, and every run looked as before. So no method of `Driver` or `ActionContext` that a wrapper forwards is optional (a
driver that cannot answer says so: `robbed` gives `null`, a hold gives `false`), and each result counts by name what acted
(`TaskResult.ran`, `lib/ran.ts`; also in the recording's `end` record and per leg in a route's rows). A plan's sums its phase
runs' and its own. A missing name is a zero; no `ran` at all is a run from before it, or one that never got to its engine.

| Name                                     | Counted when                                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| `held` / `not held`                      | a beat waited for the middle of the tick / went out at once (a short tick, or too few seen)     |
| `robbed` / `robbed not known`            | an owner asked about knows of a theft / nothing keeps the thefts here                           |
| `refused:<reason>`                       | a send came back refused; `not-ours` (another player's item) and `not-bought` are the driver's  |
| `interrupt:<name>` / `… put off`         | a guard acted / held but waited (`Guard.waits`), once an episode                                |
| `teleport left out`                      | a walk had a better teleport and not its runes                                                  |
| `busy skipped` / `busy tried`            | combat's pick left a target in somebody's fight alone / tried it all the same (`lone`)          |
| `passed over`                            | an NPC refused several attacks and is left alone for a while                                    |
| `leave-cast skipped`                     | Slayer's way out left a teleport uncast because the bot stands where it lands                   |
| `lone-wait` / `crowded`                  | a failed phase run was not counted: its one target, or the spot, was somebody else's            |
| `combat-flag wait`                       | the plan waited out a leftover combat flag instead of ending                                    |
| `slot freed` / `escape` / `way out`      | a pack slot was made for a phase / a phase was refused under attack / a done plan left a fight  |

A task counts with `ctx.tally(name)`, a plan's predicate with `v.tally(name)` (once a selection, however often it is read).

The `start` and `result` events, the RESULT line and a recording's header also say on which `build` it ran (`lib/build.ts`):
the commit checked out as the process started, with ` dirty` when a tracked file other than an `.md` differs from it.

### Engine and `run-task.ts`

- `executeTask(def, { driver, sinks, now })`: pure of I/O. NDJSON log, progress printing and
  screenshots become injected sinks; tests pass in-memory ones.
- Stops, watchdog and guards are checked at every tick of every wait, not only between steps.
- The refused-action rail (`lib/refused.ts`) is checked with them: one refusal message ("I can't reach that!", "You
  have no reason to attack ...", a locked door) arriving `REFUSED_LIMIT` times with no XP and no inventory change ends
  the run `failed`, code `refused`, naming the message and the last target. Only refusal wordings count, so stuns,
  depleted rocks, fishing casts and "I'm already under attack!" never do. Combat also passes over an NPC refused
  `TARGET_REFUSALS` times while there is another (`tasks/combat/refusals.ts`).
- Step timeout is real cancellation (`op.return()`); `abandoned-step-error` disappears.
- `run-task.ts` builds `LiveDriver` from `runScript`'s `sdk` and the file sinks; the CLI and
  `RESULT <json>` contract don't change.

### Tests

`conductor/test/` with `bun:test`; added to `bun run test`. (`verify:conductor` is format,
lint, `tsc` and the world check, not the tests.)

- **State builders** (`conductor/test/world.ts`): `player({ at, hp })`, `inv('Logs', 3)`,
  `loc('Tree', x, z)`, `npc(...)`, `dialog(...)`, `ticks(n)`, built over a real captured base
  state (`bun conductor/tools/capture-state.ts <bot>` dumps a trimmed snapshot to
  `conductor/test/fixtures/`), not `as unknown as BotWorldState` casts.
- **Op tests**: drive an action op with `TimelineDriver`, assert commands and result.
- **Step/task tests**: `simulate(task, { params, timeline })` returns commands, step sequence,
  `TaskResult`.
- **Engine tests**: guards abort/suspend/resume, stops mid-wait, watchdog, step timeout
  cancellation, `finally` cleanup.

### Replay

`LiveDriver` records each tick to `conductor/runs/<bot>/<runId>.ticks.ndjson.gz`.
`bun conductor/tools/replay.ts <file>` re-runs the current task code against the recorded states
and reports the first command that differs from the recorded run. Replay is valid up to that
divergence (the world doesn't react to new decisions), so it answers "would the new code have
decided differently here", which is the question a failed run raises. A recording whose params hold a key
the task no longer has (dropped or renamed) ends `failed` at preflight naming the key.

A recording is about 47 KiB a minute of play gzipped (2.8 MB an hour; 1.0 MiB a minute before gzip), measured
2026-10-10 on a woodcutting run; replaying 2 minutes took 0.3 s. Full states are recorded, written as the top-level keys
that changed, in gzip members of 256 KiB, flushed every `RECORDING_FLUSH_MS` (5 s), so a live file is readable to
within that lag.

**What is recorded.** Full states, no projection: the delta already makes them small, and a
projection would have to prove the code reads nothing it drops. `conductor/core/drivers/recording.ts`
has the format: an NDJSON header (task, bot, runId, logFile, params, stops: everything
`executeTask` was given) and then, in the order the run's code could observe them:

- `p`: a state publication, as the top-level keys that changed (lossless).
- `c` / `r`: a command as issued (send, scan or screenshot, with the tick it was issued on) and
  its result (the `ActionResult`, the scanned locs, the screenshot path) or error.
- `e`: a tick request refused (the client stalled or disconnected).
- `end`: the run's result.

**Determinism.** Between two driver calls only a macrotask can change what task code sees: a
publication, a command settling, the stall timer. Each record therefore carries `n`, the
`state()`/`nextTick()`/`now()` calls the code made since the previous record, and `w`, the
`now()` values it read (so `minutes:` stops and the watchdog replay exactly).
`ReplayDriver` (`core/drivers/replay.ts`) delivers each event at the same call it reached the
live code, or, when the code was waiting for it, once the code goes idle (`setImmediate`, as a
websocket message arrives), and answers each command from its `r` record. A unit round trip over
a fake game that ticks on a timer and answers sends a macrotask later reproduces the whole
`TaskResult`, duration included. The real run above replays with no divergence, as do the
recordings of every smoke test in the integration suite (all nine tasks) and a 1.5-minute combat
run (24 commands, 13 level-up dialogs, 47.7 KiB a minute). `test/integration/replay/` keeps one
such check in the suite.

**Divergences** (`replay.ts` prints the first, with the tick and both sides): `different` (another
command where the recording sent one), `extra` (a command where it sent none), `missing` (it sent
one the replay never does: blocked while it waits, the replay runs on up to 25 ticks to tell a
late command, `tick`, from a missing one), `tick` (the same command on another tick) and `outcome`
(the same commands, another result). A recording without a result (a killed run) replays to its
end.

**Always on.** `run-task` records every run, next to its log, as
`conductor/runs/<bot>/<runId>.ticks.ndjson.gz`: at under 3 MB an hour of play it costs less than
the conductor's other output, and the failed run worth replaying is the one nobody planned to
record. Best effort: a failure to create or write the file prints one warning and turns recording
off; the run and its `RESULT` are unchanged. The file is closed (synchronously) at the end of the
run and in run-task's SIGINT/SIGTERM handler; a SIGKILLed run loses at most the last RECORDING_FLUSH_MS (5 s) or 256 KiB
buffered, whichever is less.

### Integration suite (`conductor/test/integration/`)

- `withFixtureBot(save, fn)`: unique name → temp `bots/<name>/bot.env` → `createSaveData` (from
  `sdk/test/utils/save-generator`) written by `conductor/tools/lib/saves.ts` `writeSave`, which asks the
  engine's management port which file it reads → `conductor/tools/lib/client.ts` `startLiteClient`
  (attached) → SDK → `fn` → stop the client, remove the bot dir.
- One atomic test per `conductor/actions` op (`sdk/test/PRINCIPLES.md` style: minimal inventory, exit on the observed
  effect) and one short smoke per task at its verified spot.
- `bun run test:integration [filter] [-j N]`: parallel, a table of pass/fail and time.

## Starting in combat

The engine refuses to start a run in combat. A task opts in with `startInCombat(params, state)`: `travel` with `flee`, and `combat` when something faces the bot and every such attacker is one of its targets or winnable (level no higher than the bot's, HP above the eat threshold). The fight step then fights the attacker first. `teleport` and `prayer` always opt in, and `pickup` when `wilderness` or `ignoreAttackers` is set.
