# Route runner

A **route** is a list of legs that one process runs back to back, so the bot does not stand between goals
(`conductor/lib/route.ts`, `run-task.ts --route`). The routes are in `conductor/routes/`.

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
      prep: [ { name: 'bank-kit', task: 'bank', params: {...}, until: v => v.inv('Dragon longsword') > 0 } ] },
  ],
});
```

- `plan` names a promoted plan; a `draft` path form is allowed for a leg under debug (promotion stays the
  conductor's, as today). `task` + `params` form runs one catalog task as a leg (an errand).
- `until` must be a goal that stays true after the leg: level, `bank(...) >=`, `questDone`, worn/held item that the
  next legs do not consume. A leg whose plan `until` is an inventory count (the former `magic-guild-natures` ended on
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
    - With `--go-on` an earner whose turn comes while an earlier leg lacks only coins earns the least sum that lets one such leg go, and
      `EARN_MARGIN` more (`v.purse.upTo`), and stays open, on a retry too. Once a sum is earned, none is earned for that leg again in the process. `topsUp: <leg>` names
      the later leg that pays the same coins: while that one can still come, the earner is not played for its own goal with a leg put off.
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

Further flags (`lib/run-cli.ts`): `--retry`, `--go-on [--looked]` (put a failed leg off and play on), `--takeover`, and `--not-ironman`, `--any-client`, `--any-gateway`, `--any-xp-rate` to run without a guard.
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
   route's end (however it ended, a refusal too) the bot is left, so a spot it may be attacked
   in gets it logged out (`ended: 'logged out'` in the RESULT's `epilogue`; `lib/exposure.ts`), and its client has to
   be started again with the next run.
6. Stop and report on: `failed`, `stuck`, `error`, a leg `maxTicks` cap, route-level `--until` stop, `requires-unmet`,
   `leg-incomplete`, a prep failure, a death, SIGTERM. Never skips a failed leg. The same leg failing the same way twice
   in a row (across processes) stops `repeat-failure`, and a rerun of it unchanged is refused.

Total stdout stays: each leg ends with `LEG <json>` (never `RESULT`), the last line is one `RESULT <json>`:

```
{ task: 'route:<name>', status: 'done'|'failed'|'stuck'|'error'|'stopped', bot, tickMs,
  stop: { kind: <RouteStopKind, lib/route.ts>,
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

## Leg saves

- **`before-<leg>` saves.** `run-task --route` keeps the account's save at every leg boundary
  as `conductor/runs/<bot>/saves/<stamp>-before-<leg>.sav` (an export, no logout, via `RouteDeps.saveBefore`;
  `tools/lib/leg-saves.ts`), the latest per leg only, never in the committed library. A failed save is a RESULT warning,
  and the route takes no further boundary saves (a hung engine would cost its fetch timeout at every boundary); a kill
  during the save stops the route before the leg. A leg being resumed or retried keeps its save: when it has one and no
  LATER leg has a save as new, it was entered and not finished since, so the save is its true predecessor and is not
  replaced (nothing is exported); once a later leg is saved, a fresh pass takes a new save and prunes the old, so the
  dir stays bounded. `save.ts` does not count `before-*` files (like the `pre-` backups) as newer snapshots in
  `restore`'s `--force` check, lists them apart, and refuses `before-` as a snapshot label.
  Restart a leg from its real predecessor state with `load.ts <worker> <that path>`. It prints `SAVE before-<leg> <path>`.

## Measuring the 2x

`tools/pace.ts` prints three numbers, always reported together: **work** (the legs' game ticks, in 400 ms hours),
**idle** (ticks with no `run-task` on the bot, converted at the runs' tick length) and **wall** hours, with the tick
length. Only work and idle count as faster: a shorter tick halves wall time with no change of method.

A route that resumes at the first unmet leg assumes its `until` goals stay true; the linter flags an `until` on the pack.
