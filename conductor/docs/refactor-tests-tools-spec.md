# Refactor tests and tools: spec

Behaviour-preserving cleanup of duplicated test scaffolding and tool helpers in `conductor/` and
`wiki/world/`. Ten slices (S1-S10), each landed as its own commit on `main`.

## Global rules

- Behaviour-preserving: no runtime change. A live bot run imports `conductor/` from the main checkout.
- mcp/ out of scope; no server code changes; do not drive bots.
- Tests: run each touched test file on its own (`bun test <file>`), one at a time. Never `bun test conductor`
  or `bun test wiki` as a whole, never the integration suite. `bun run verify:conductor` must pass.
- Wiki slices: `bun run world`, then `git status --porcelain wiki/` and `git diff --exit-code wiki/` empty,
  and the build stdout report unchanged (capture before and after to a scratch file and diff).
- Every removed test title is mapped in the commit message (coverage map: removed title -> covering test).
  Commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never --no-verify.
- Every numeric expectation in a moved or rewritten test is kept exactly.

## Measured findings

- F1 under-attack guard (lib/interrupts.ts underAttackGuard) re-tested in full in tasks/mining.test.ts and
  tasks/woodcutting.test.ts (12 tests each); fishing 3, pick/spinning 1 each.
- F2 56 generic default-guard tests ("low HP mid-X aborts, eats, then X resumes", "a level-up dialog mid-X is
  cleared") across 27 task test files; engine/contract.test.ts covers guard semantics generically.
- F3 gathering-helper internals (lib/respawn.ts, lib/area-watch.ts, lib/streak.ts) re-tested through
  woodcutting, mining, fishing, pick, thieving.
- F4 90 send-failed/timeout tests across 35 test/actions files with the same 6-line shape.
- F5 helpers copied: `logged` x30, `run` x23, `at` x16, `refusal` x11, xp stop builders x5, levelUp x5, menu x5,
  walk x8, noRoute.
- F9 plan-log regex `-plan-.*\.ndjson$` x4 (lib/chain-hint.ts, lib/live-watchdog.ts, tools/watchdog.ts,
  tools/plan-view/store.ts); NDJSON parser x2 with different keep predicates (lib/run-watchdog.ts keeps
  typeof t number; tools/plan-view/store.ts keeps typeof type string; must stay distinct); /proc/<pid>/cmdline
  read x3 (lib/watchdog-pid.ts, lib/client.ts, tools/watchdog.ts); pid liveness in tools/plan-view/store.ts.
- F13 wiki/world/test/families.test.ts copies real rows; method.test.ts more; families.real.test.ts and
  combat-family.real.test.ts assert the copies match real data and re-run the hand-worked cases.
- F14 test/grid.ts exports `at` yet `at`/`tile` redefined in 8 files; `lineOf` x6; loadWorld() at module level
  in 14 files, readGameData() in 8, readConfigs('loc') in 3, uncached.
- F15 sources/dbrow-teleports.ts, npc-teleports.ts, curated-crossings.ts each declare
  {crossings, unstood: XMiss[], offLand: XOffLand[]}; build.ts three near-identical formatters.
- F16 wiki/world/tools/seed-areas.ts + its two tests: one-off, unused; keep the "Seeded by" comment in areas.ts.

## Target additions

conductor/test/simulate.ts + logged(r), taskLog(r); conductor/test/stops.ts (new) xp, levelUp, noRoute, refusal;
conductor/test/lib/under-attack.test.ts (new); conductor/test/tasks/guards.test.ts (new, describe.each per task);
conductor/test/actions/send-failed.test.ts (new, describe.each over ops); conductor/lib/run-logs.ts (new:
PLAN_LOG/TASK_LOG regex, parseNdjson(text, keep), readCmdline(pid), pidAlive); wiki/world/test/grid.ts + lineOf;
wiki/world/test/real.ts (new memoized realWorld(), gameData(), configs(kind));
wiki/world/sources/crossing-misses.ts (new Miss/OffLand/CrossingDerivation types).

## Task 1 - Shared test helpers (conductor)

Move `logged` (both variants: guard lines dropped or kept) into test/simulate.ts, xp/levelUp/noRoute/refusal into
test/stops.ts; replace the ~30 local copies (~35 files, -150). Same test count per file.

- [ ] no local copy of the helpers remains where a shared one fits; every touched test file passes.

## Task 2 - One under-attack suite

Move woodcutting's 12 under-attack tests into new test/lib/under-attack.test.ts (still run through woodcutting:
the long-fight case needs a resuming task); mining keeps 2 wiring tests ("auto-retaliate off fails naming the
attacker", "on: waits out, then mines again"); fishing/pick/spinning/crafting/fill unchanged. -250. Coverage map.

## Task 3 - Gathering-helper variants out of task files

Per task keep "area depleted with its noun", "outside-area warning names the tile", onFull drop/stop tests; remove
variants the lib tests cover; any variant with no lib counterpart moves into lib/respawn.test.ts or
lib/area-watch.test.ts. -200. Coverage map. (Same files as Task 2: do after it.)

## Task 4 - Default-guard wiring table

tasks/guards.test.ts describe.each rows {task, params, working: World, workSend, resumed: (r)=>...} for the 2
generic scenarios (low HP eats then resumes; level-up dialog cleared); move only generic-titled tests;
interaction cases stay (talk's "at low HP above the floor under attack the open dialog is answered", travel's
"low HP under attack with no food"). -400. Same assertions per row (reason, sends, eat sent, resumed send).

## Task 5 - Op send-failed/timeout table

actions/send-failed.test.ts describe.each over {op, make, world} asserting {ok:false, reason:'send-failed',
message} and ticksElapsed 0, plus a timeout row per op that has one; per-op files keep all other tests. -350.

## Task 6 - wiki/world test helpers

grid.ts `at` used everywhere, lineOf in grid.ts, test/real.ts memoized loaders used by the module-level loads.
~25 files, -200.

## Task 7 - Families/method fixtures onto real data (after Task 6)

Run families.test.ts cases on gameData(); delete copies at families.test.ts:13-351 and method.test.ts:28-144 that
have a real counterpart; delete the "rest on" describes (families.real:28-211, combat-family.real:70-108); drop
hand-worked duplicates in families.real:212-494 once in families.test; keep tiny inline fixtures only for error
paths real data cannot hit (row missing successchance -> ModelError). -700. Every numeric expectation kept.

## Task 8 - Crossing-derivation shape and formatter

Shared types in sources/crossing-misses.ts; one crossingSection(title, source, r, noun, extras) in build.ts
replacing the 3 formatters (exports stay as thin wrappers or tests updated). -90. build.test formatReport tests
pass, report diff and wiki diff empty.

## Task 9 - Shared run-log module

lib/run-logs.ts; point the 4 regex sites, the 2 parsers (each keeps its own predicate) and the 3 /proc readers at
it; no CLI changes. -70. lib/run-watchdog.test, live-watchdog.test, watchdog-pid.test, tools/plan-view/server.test
pass unchanged.

## Task 10 - Delete seed-areas

Delete wiki/world/tools/seed-areas.ts and its two tests. -227. typecheck passes, wiki diff empty.

## Out of scope

Retiring plan-view, dropping CLI options, thinning .real tests, deleting spec docs, mcp/.
