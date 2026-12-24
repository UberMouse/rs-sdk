# Route runner and shadow lookahead

A **route** is a list of legs that one process runs back to back, so the bot does not stand between goals
(`conductor/lib/route.ts`, `run-task.ts --route`). A **shadow** is a faster copy of the account that runs the same route
ahead, so a plan fails there first (`tools/shadow.ts`, `lib/shadow.ts`, `local/shadow.sh`). The routes are in
`conductor/routes/`.

## A. Route runner

### A layer over plans

Each leg is one unchanged `runPlan` call with its own log, watchdog and floor check. The route layer adds selection,
resume, stop verdicts, the route RESULT and a journal line per leg, and adds nothing to `PlanDef`. A plan may go on
after a phase that failed; a leg that failed stops the route (with `--go-on` it is put off), as a skipped leg is a
missing level later.

### Route file (`conductor/routes/<name>.ts`)

```ts
export default defineRoute({
  name: 'ironman',
  legs: [
    { name: 'prayer-99', plan: 'prayer-99',                       // conductor/plans/<plan>.ts, or {task, params}
      until: v => v.level('Prayer') >= 99,                         // PlanView predicate, ABSOLUTE goal
      requires: { 'Attack 60+': v => v.level('Attack') >= 60 },    // route-level gate, checked before the leg starts
      maxTicks: 60_000,                                            // game ticks for this leg (becomes a ticks: stop)
      prep: [ { name: 'bank-kit', task: 'bank', params: {...}, until: v => v.inv('Dragon longsword') > 0 } ],
      shadow: 'full' },                                            // 'full' | { capTicks } | 'skip' (section B)
  ],
});
```

- `plan` names a promoted plan; a `draft` path form is allowed for a leg under debug (promotion stays the
  conductor's, as today). `task` + `params` form runs one catalog task as a leg (an errand).
- `until` must be a goal that stays true after the leg: level, `bank(...) >=`, `questDone`, worn/held item that the
  next legs do not consume. A leg whose plan `until` is an inventory count (`magic-guild-natures` ends on
  `inv('Nature rune') >= N`, which superheat then consumes) must be given a route `until` on a persistent fact (banked natures or a Magic level), or it re-runs
  on resume; the route linter warns when a leg's `until` reads `inv`/`held` only.
- The other leg fields (`skip`, `enough`, `waitFor`, `waits`, `wants`, `once`, `ifBare`, `deadEnds`, `standIn`,
  `restartsOnDeath`, and the route's `spells`) are documented on `Leg` and `RouteDef` in `lib/route.ts`.
- `prep` legs run, in order, only when the leg is pending and the prep's own `until` is unmet (buy a tool, one bank trip).
- `coins` states what a leg pays from its start (brews, both ways of a fare, tolls, and its purchases at an emptied shelf,
  six times the base price, where coming short stops the route), from the state where a restart may find part of it paid.
    - `defineRoute` then puts the prep `leg-coins` first (`COINS_PREP`; a leg that has to leave somewhere before lists it
      itself): while pack and bank hold less than the leg's coins plus those of the legs up to the next earner, it earns the
      difference from the nearest Man (up to 100) or the Knights of Ardougne. A death in a leg that `restartsOnDeath` asks again.
    - `refills: true` marks an earner (`knights-99`, `opening-coins`, `knight-coins`, `rc-coins`): the count of the legs before it ends there.
    - The plan reads both as `v.purse` (`{ need, keep }`, 0 outside a route). `spendable(v)` and `owedCoins(v, cost)`
      (`lib/purse.ts`) are what it may pay and what it lacks with the later legs' coins kept.
    - With `--go-on` a leg waits for a blocked earner only while it lacks its amount beside what the legs before it state;
      for one that only spends a stated amount it never waits over coins, as it earns what it lacks itself;
      `coins: 0` says a plan names coins but pays none.
- `spends` states what a leg takes at the most and goes on without: it buys with what is there, nothing is earned for it. A leg
  that shops states `coins` or `spends` (a test walks the ironman route for one with neither).
- What a put-off leg holds back (`lib/route-needs.ts`), where the reading of the plan says too much or too little:
    - `trains`: the skills it brings later legs, when its plan's goal does not name them (a quest's reward). A skill that only its
      `until` names holds nothing back.
    - An item only its `until` names, and that it can end without, is not what it brings.
    - Magic is asked of a leg only for a cast its plan cannot do without; a teleport it prefers is none.
    - `doesWithout`: items and skills a leg uses when it has them. `onlySaves`: what the leg brings only saves later ones ticks.
- `insteadOf` names the leg this one stands in for (`magic-to-66` for `magic-to-66-blast`): only one of the two is counted.
- The leg's effective plan is `{...def, until: def.until ?? leg.until, requires: {...def.requires, ...leg.requires}}`:
  a plan with its own `until` ends there and nowhere earlier (the phases past the leg's goal may be what gets the bot
  out of where it was reached; ending dusty-key on the key left it locked in Velrak's cell), so the leg's `until` is
  checked after it (unmet: `leg-incomplete`). Only a plan with no `until` is ended `done` by the leg's, through the
  plan's own end, so settle, epilogue-readiness and the result shape are the plan's.

### `run-task.ts <bot> --route <file> [--until <stop>]... [--objective ... --journal ...] [--from <leg>] [--check]`

Further flags (`lib/run-cli.ts`): `--retry`, `--go-on [--looked]` (put a failed leg off and play on), `--shadow` (with
`--journal`), `--takeover`, and `--not-ironman`, `--any-client`, `--any-gateway`, `--any-xp-rate` to run without a guard.
`RouteStopKind` in `lib/route.ts` lists every stop.

One process, one controller connection, one tick-rate measurement, one safe-spot tracker, shared awake clock.

1. Load route and every leg's plan; lint each (`planWarnings`, params parse); refuse on errors before touching the bot.
2. Read state. If any pending leg's `until` or `requires` reads the bank, run one `bank` open (the existing
   `bank` task, nearest bank) first so `bank()` is defined; the route keeps that bank record and hands it to legs.
   Where no bank is within reach (preflight refusal, a walk that fails, an open that fails: Karamja, mid Troll
   Stronghold) the route goes on with the bank unread, and opens it before the next leg that reads it (not from the
   tile it was refused on). A bot restarted while something attacks it is first got clear: a town teleport the pack
   can cast, else the end-of-run safety step (`lib/epilogue.ts`, never logging out), and the open tried once more. Any other failure of the open stops the route, and the `--until` ticks running out during
   it is a `cap`. While the bank is unread, a route predicate (leg `until`, `requires`, prep `until`) is decided only
   if it answers the same for an empty bank and for one holding a huge count of everything. One that does not is never
   guessed: the route opens the bank before it runs, skips or ends anything on it (after a leg or prep run too), and
   when that cannot be done stops `failed`, naming why the bank was not read and the predicate. `--from` does not
   override this. A restart, after a kill too, seldom needs the open: the bank of the last process is kept on disk and
   holds until somebody can have been at a bank since (`lib/bank-record.ts`).
3. **Resume rule (idempotent restart):** the next leg is the first whose `until` is unmet on the current state.
   Legs before it are reported `skipped: until met`. `--from` forces a start leg (conductor override).
4. For each pending leg: check route `requires` (unmet -> stop `requires-unmet`, bot untouched), run `prep`, run
   the leg with `runPlan` (own log `<stamp>-plan-<name>.ndjson`, own watchdog instance, own `floorCheck`, own
   `DIGEST`s, own `timeShare` in its PlanResult), then re-read state: until met -> next leg; plan `done` but
   until unmet -> `leg-incomplete` stop (the plan thinks it finished; a real finding). A plan with an `until` of its
   own that ran out of work ends `failed` (`plan-idle`, `ranOut`) instead: still a `leg-incomplete` stop, or `done` when
   the leg's until holds. Every other `plan-idle` end (a stall: stuck, looked, waited, no progress) stays a `failed` or
   `stuck` stop, whatever the until says.
5. Leg end -> journal line immediately (not at process end): the same `kind: run` line `emit` writes today,
   refactored into `appendRunLine(result, journal)`; `--objective` is the route name, the command names the leg.
   Safety epilogue runs after a leg only when it did not end `done` or the bot is under attack (the existing
   epilogue; a clean boundary costs nothing). After a `done` leg it never logs out: the next leg takes over. At the
   route's end (however it ended, a refusal too; not a `--shadow` leg) the bot is left, so a spot it may be attacked
   in gets it logged out (`ended: 'logged out'` in the RESULT's `epilogue`; `lib/exposure.ts`), and its client has to
   be started again with the next run.
6. Stop and report on: `failed`, `stuck`, `error`, a leg `maxTicks` cap, route-level `--until` stop, `requires-unmet`,
   `leg-incomplete`, a prep failure, a death, SIGTERM. Never skips a failed leg. The same leg failing the same way twice
   in a row (across processes) stops `repeat-failure`, and a rerun of it unchanged is refused (spec Task 8b).

Total stdout stays: each leg ends with `LEG <json>` (never `RESULT`), the last line is one `RESULT <json>`:

```
{ task: 'route:<name>', status: 'done'|'failed'|'stuck'|'error'|'stopped', bot, tickMs,
  stop: { kind: 'complete'|'failed'|'stuck'|'requires-unmet'|'leg-incomplete'|'cap'|'killed'|'prep-failed'|'repeat-failure',
          leg: '<name>'|null, reason, resume: 'rerun the same command' },
  legs: [ { leg, plan, status: 'done'|'skipped'|'failed'|..., ticks, ticksIdle: 0, runId, logFile, reason,
            xpGained, timeShare, floorCheck? } ],
  ticks, idleTicksBetweenLegs, watchdog: [...] }
```

Exit 0 only when every leg is done/skipped; 1 otherwise. `--check` runs steps 1-3 only and prints, per leg, whether
`requires`/`needs`/`kit` hold on the current state (read-only; this is the cheap "unproven plan" gate on the main account).

Telemetry stays per leg (timeShare, floorCheck, digests, watchdog findings go into each leg's plan result and the route
RESULT `watchdog` array); `DIGEST` lines carry the leg name. `watchdog.ts --watch` and `stats.ts` already key on plan
logs, so they keep working; `stats.ts` also learns `route:` so a route counts once.

### What the task-runner becomes

Owns a **route**, not a goal: starts `run-task.ts <bot> --route ...` in the background; on a non-complete stop it reads the
leg's plan log/screenshots (as it does today), fixes what is a draft or plan-level matter in its allowed paths, or hands back a
`DECISION NEEDED` when the fix is task code; then re-runs the identical command (resume is idempotent). It reports only at: route
complete, a stop it cannot fix, a leg-incomplete finding. Its brief carries the route file, budget (`--until ticks:N`), and
how many consecutive stops on one leg before it stops trying (3).

## B. Shadow lookahead

### Setup

- One reserved isolated instance, e.g. 5: `NODE_TICKRATE=<ms> setsid -f conductor/local/up.sh --instance 5`. Tick length is a
  parameter of the shadow (start at 100, measure, go to 50 only if the numbers in "CPU" below hold). `conductor/docs/parallel-bots.md`
  gets a line reserving it; instance 5 is not available to other workers while a shadow runs.
- One shadow worker account (`<main>s`) on that instance.
- `conductor/tools/shadow.ts` (the loop, a plain process, no LLM): read the route file and the main bot's route status file
  (`conductor/runs/<main>/route-status.json`, written by the route runner at each leg start/end: leg index, leg tick, `tickMs`).
  Then: `load.ts <shadow> bot:<main> --instance 5 --client` -> `run-task.ts <shadow> --route <file> --shadow` -> on each leg end,
  decide: continue, stop, or re-sync.

### Re-sync from the main save

The shadow is ahead; main is behind. The shadow's state is therefore a prediction of main's state at the same boundary.

- **Initial sync / after a fix:** `load.ts bot:<main>` (live export, no logout; the shadow starts from main's real inventory, bank, gear).
  The route's resume rule then starts the shadow at main's current leg and runs it too, at the faster tick, and on.
- **While ahead and passing:** no re-sync; the shadow continues from its own end state (so leg k+1 is proven from the state leg k
  actually leaves, not from a fresh save). When main finishes leg k it logs a **boundary fingerprint** (levels, held/worn
  items, bank counts of items later legs name, position) and `shadow.ts` compares it with the shadow's fingerprint at the same boundary:
  a material difference (an item a later leg needs, a level under a `requires`) is a `shadow-divergence` finding and the shadow re-syncs
  from main at its next leg boundary.
- **Re-sync is mandatory** when the shadow is behind main (it failed, the fix landed, main has passed or reached the leg): load main, rerun.
- **Never** while a leg is mid-run on the shadow (a kick mid-leg loses the leg's evidence); re-sync happens at boundaries only.
- Lead is capped: the shadow stops when it is N legs (default 2) or K game ticks ahead of main, so a mid-route fix is still
  relevant and CPU is not spent on legs whose plans will change anyway.

### Failures become author tasks

On any non-complete shadow stop `shadow.ts` does mechanically:

1. `save.ts snapshot <shadow> shadow-<route>-<leg>-<stamp> --library` (library save = the failing state, an input the task-author template
   already takes as `Starting save`);
2. a journal line `kind: shadow-finding` with leg, plan, stop kind, reason, runId, logFile, save name, the shadow's `tickMs`
   and `trusted` (see Evidence);
3. a notification for the conductor (the Monitor on the journal).

The conductor then dispatches the existing flow, but with the shadow's save as the author's worker start: `task-author`
(task code) or a plan fix, `task-review`, commit. Only after the commit does `shadow.ts` re-sync and retry the leg. The
conductor classifies the finding with a rule, not judgement: `requires-unmet`/`needs`/`kit` on shadow = a prep gap (add `prep`
leg or fix the earlier leg's `until`, route file edit); `failed`/`stuck` with a task `code` = task-author; shadow
`untrusted` (timing-sensitive, below) = re-run once on a 200 ms shadow before spending an author on it.

### Game behaviour that differs at a faster tickrate

The conductor's own tasks are tick-driven (the ops in `conductor/actions/` have no `Date.now`/`setTimeout`; the live driver
waits `nextTick()`). Wall-clock ms live in `sdk/actions.ts`, `sdk/index.ts`, `core/drivers/live.ts`, the lite client and
the engine. Grep results and risk at 50-100 ms (compared with 200 now):

| Site                                                                                                                                                                                    | Wall-clock use                                          | Risk at faster ticks                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sdk/actions.ts` `attack` 5000, `castSpell` 3000, `openBank` 10000 (poll 2000), `closeInterface` 5000, `waitForIdle` 10000, `SHOP_ACTION_DEADLINE_MS`, line ~959 `1500` ms pick-up wait | timeouts for an observed effect                         | Lenient in ticks (a 3 s cast wait is 60 ticks at 50 ms), so false timeouts get rarer; a real failure takes the same wall time but many more ticks. Low.                                                                                                                                                                       |
| `sdk/index.ts` `waitForTicks` safety `ticks*1000+5000` ms; `getStateAge`                                                                                                                | state staleness                                         | Fine for waits; `stateAge` is the real risk: if client-to-SDK latency approaches the tick, the bot acts on a state 1-2 ticks old. Medium.                                                                                                                                                                                     |
| `sdk/index.ts` ~1773/1815 `delayTicks * 600` ms pacing (observe-mode `say`)                                                                                                             | sleep in ms for chat pacing                             | At 50 ms this is 12 ticks, harmless. Low (observe mode only).                                                                                                                                                                                                                                                                 |
| `core/drivers/live.ts` `stallMs` vs `performance.now()`                                                                                                                                 | tick-stall detection in ms                              | More lenient in ticks. Low.                                                                                                                                                                                                                                                                                                   |
| `lib/run-cli.ts`, `run-task.ts` `minutes:` stops, `durationMs`                                                                                                                          | wall clock                                              | Already advised against (`ticks:`); route legs use `ticks:` only. Low.                                                                                                                                                                                                                                                        |
| Engine `World.TIMEOUT_NO_RESPONSE` 1000 ticks, `TIMEOUT_NO_CONNECTION` 500 ticks, `processLogouts` budget `min(50, tick/6)`                                                             | forced logout after N ticks without a response          | At 50 ms 1000 ticks is 50 s, 500 ticks is 25 s: a lite client that stalls (GC, CPU starvation, nice'd) is force-logged out, which ends the shadow run with a misleading reason. Medium; the shadow records "logged out for timeout" as `infra`, not a plan failure.                                                           |
| Lite client `TICK_MS = 20` setInterval (`server/webclient/src/lite/runner.ts`)                                                                                                          | client draw/overlay tick                                | Floor is 20 ms: engine tick must stay at 50 ms or slower (2.5 client ticks per game tick). Hard limit; below 50 ms is out.                                                                                                                                                                                                    |
| Engine cycle itself (`World.cycle`, `nextTick = max(nextTick, start - 2*tick)`)                                                                                                         | tick scheduler                                          | When the cycle exceeds the tick length the engine runs back to back and the real tick length is longer than nominal. Not wrong, just slower; the shadow records MEASURED `tickMs`.                                                                                                                                            |
| `lib/prayer-flick.ts`, tick-perfect methods, eat thresholds, `interrupts`                                                                                                               | reaction within a tick window                           | A flick needs the action to land in the right tick: more latency-sensitive at 50 ms than at 200 ms; prayer-99 (2-prayer flick) can fail or drain on the shadow and pass on main, or the reverse. Medium-high for flick/dodge legs: mark `shadow: {capTicks}` or `skip` for the flick portion, judged by the `trusted` metric. |

The shadow therefore records `stateAgeP95` (SDK `getStateAge` sampled per tick) and the measured tickMs; a finding is
`trusted` only when `stateAgeP95 < tick/2` over the failing window. An untrusted finding is retried once on a slower
shadow (restart instance 5 at 200) before an author is spent.

### As built (`tools/shadow.ts`, `lib/shadow.ts`, `local/shadow.sh`)

- `run-task --route --shadow` (needs an explicit `--journal`) runs **one leg** and stops `shadow-leg`, `stop.leg` naming where
  the next run starts, so the driver decides at every boundary and a load can never land mid-leg.
- `shadow: 'skip'` reports the leg `skipped: shadow skip`; the next leg runs from a state without its work, so a later
  `requires-unmet` there is expected, not a finding to act on.
- `shadow: {capTicks}` adds a `ticks:` stop. Ended there with its `until` met, the shadow goes on; unmet, the run stops
  `shadow-cap` (`stopped`, no finding, no save), and the shadow waits for main to pass the leg, then re-syncs.
- A finding does not park the shadow. It stays in the shadow's open
  list and the shadow goes on to the NEXT leg from a state that satisfies it: the shadow's own `before-<next>` save
  from an earlier pass, else main's, else its own current state when `run-task --route --from <next> --check` says the
  next leg's requires and needs hold; with none of the three it parks as before (waits for a fix, for main to reach the
  leg, or for main to pass it). Such a leg runs `--from <leg>` (the resume rule would pick the failed leg again), the
  shadow's state is _derived_ (boundaries are not compared with main's), and a later finding's journal line says where
  it started (`start`: `shadow-save`, `main-save` or `own-state`; absent after a sync from main). The lead caps still
  bound it. A commit since a finding that touches `conductor/` or `.claude/` (a knowledge commit is no fix) re-runs that
  leg from the shadow's own `before-<leg>` save (`reverify`, `load.ts <shadow> <path>`), and the shadow goes on from it;
  one that passes closes its finding. Main reaching or passing the leg drops it (main's own run is the evidence), and a
  resync from main clears the list. A retry failing the same leg, stop kind and reason (numbers collapsed) is not filed
  twice. Defaults: lead cap 2 legs or 18,000 game ticks, no new leg while loadavg(1m) > 14; a failed load is retried at
  a later boundary after 2, 4, then at most 8 polls.
- **`before-<leg>` saves.** `run-task --route` (main and shadow alike) keeps the account's save at every leg boundary
  as `conductor/runs/<bot>/saves/<stamp>-before-<leg>.sav` (an export, no logout, via `RouteDeps.saveBefore`;
  `tools/lib/leg-saves.ts`), the latest per leg only, never in the committed library. A failed save is a RESULT warning,
  and the route takes no further boundary saves (a hung engine would cost its fetch timeout at every boundary); a kill
  during the save stops the route before the leg. A leg being resumed or retried keeps its save: when it has one and no
  LATER leg has a save as new, it was entered and not finished since, so the save is its true predecessor and is not
  replaced (nothing is exported); once a later leg is saved, a fresh pass takes a new save and prunes the old, so the
  dir stays bounded. `save.ts` does not count `before-*` files (like the `pre-` backups) as newer snapshots in
  `restore`'s `--force` check, lists them apart, and refuses `before-` as a snapshot label.
  Restart a leg from its real predecessor state with `load.ts <worker> <that path>`. It prints `SAVE before-<leg> <path>`.
- **Stall digest.** A `cap`, `stuck` or `leg-incomplete` finding's journal line carries `digest`: the ground items in
  view at the end (name, count, distance, reachable), the pack and free slots, and the last loot/pickup lines of the
  leg's logs (`lib/stall-digest.ts`; the route RESULT carries the state half as `digest`). An item in view at distance 0
  for the whole stall (the imp-catcher's Yellow bead) shows at once.
- Main's status counts only while it is current: a leg in progress whose process is gone is no status, and a `complete`
  written before the driver started is a leftover of an earlier run (the driver waits for main to run the route again
  instead of exiting). Instance 5 only, unless `--allow-instance` (`SHADOW_ALLOW_INSTANCE=1` for `shadow.sh`).
- Main may play on any stack: `load.ts <shadow> bot:<main>` reads main's live save through main's own bot.env `SERVER`
  (an instance works too); `--instance` moves only the shadow, and main's `route-status.json` is in the main
  checkout's `conductor/runs/<main>/` whatever the stack. The driver refuses (exit 2) a main whose bot.env is on the
  shadow's instance, or a shadow bot.env without `WORKER=true`. `--route` takes a draft path too
  (`conductor/runs/<bot>/routes/...`), passed to the shadow's `run-task` absolute.
- `stateAgeP95` is the p95 of `max(0, getStateAge() - tickMs)` sampled once a tick: the state arrives once a tick, so a
  raw sample reads 0 to a tick on a healthy feed, and only the part past a tick says the client or `run-task` fell behind.
  A finding no leg ran for (a `requires` unmet) is `trusted`.

### Evidence that is imperfect by construction

- **RNG:** drop rolls, success rolls, NPC aggro/hit rolls differ run to run, so "same save, same plan" does not replay. The shadow proves
  structure (route, kit, banking, spot reach, quest gates, shop stock logic), not yield. Never copy shadow XP/h into `methods.ts`.
- **Shop stock / respawn timers:** tick-driven so they follow the faster clock consistently, but stock starts from the instance's
  state (a fresh instance has full shop stock; main may have bought it down). Shadow can pass a buy that main fails on stock; the
  route linter flags legs with `buy` phases as `shadow-optimistic`.
- **Other players:** the instance has none; main shares the world with other agents' workers at spots (rocks, trees, NPC claims).
  Shadow passes where main contends. It cannot find contention bugs; it also cannot be harmed by PvP/wilderness players.
- **Ground items and world drift:** a fresh instance's ground-item/loc state is clean; main's has dropped loot, depleted rocks.
- **Time-based world events** (if any wall-clock-seeded content exists) are out of scope: none found in the conductor code path.
- **Divergent account:** the shadow's boundary state is its own, not main's; handled by the fingerprint compare above.

None of these make a shadow PASS a proof; they make a shadow FAIL cheap and mostly real. The policy is asymmetric: a shadow
failure triggers work, a shadow pass lowers risk but main still reports its own result.

### CPU cost on 16 cores

A shadow is one engine, one lite client and one `run-task`: about 1.5 to 2 cores at 100 ms a tick. It runs at
`nice -n 10`, one at a time, and pauses over loadavg 14. The tick length was chosen in
[`parallel-bots.md`](parallel-bots.md), "Shadow tick spike".

## Measuring the 2x

`tools/pace.ts` prints three numbers, always reported together: **work** (the legs' game ticks, in 400 ms hours),
**idle** (ticks with no `run-task` on the bot, converted at the runs' tick length) and **wall** hours, with the tick
length. Only work and idle count as faster: a shorter tick halves wall time with no change of method. The shadow's ticks
are never counted.

A shadow cannot jump a leg to its end state (fast-forward is not built). A route that resumes at the first unmet leg
assumes its `until` goals stay true; the linter flags an `until` on the pack.
