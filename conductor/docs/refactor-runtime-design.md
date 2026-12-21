# Refactor design: conductor runtime (lib, tasks, actions) — architect report, conductor-approved

Measured on main at aeaee79b0: 32,960 lines (lib 12,641, tasks 10,401, actions 7,740, core 1,613, run-task 565); 6,250 comment lines, 1,918 blank, ~1,040 `--list` doc strings (agents read them: keep). Duplication is modest (~450 lines); realistic total 1.1-1.7k lines. The win is structural: split overgrown files, decompose runPlan/executeTask closures, move tools-only libs out of lib/.

## Duplications

- D1 make-menu flow ~3x85 lines: actions/fletch.ts:77-165, actions/spin.ts:62-184, actions/pottery.ts:96-182 (`shape`): close stale menu, open, wait for menu or refusal (cant-reach/not-allowed/members), resolve product + list available, pick Make-X/batch button, click, wait first XP, batch-progress loop, finally close menu. -> actions/skill-menu.ts, ops become thin specs. Per-op params: open method (interactLoc / useItemOnLoc / useItemOnItem), refusal patterns, menu/close wait ticks, exact closeModal reason ("close spinning menu", "close make menu", fletch's own), click reason builders, quantity button (Make X + count dialog / Make 5/10 batch / none), batch-stop level, message texts.
- D2 actions/chop.ts:23-34, mine.ts:28-49 (low-watermark), pick.ts:26-37: interact loc then wait for item gained or loc gone -> actions/gather.ts; chop/mine/pick keep files/exports; mine's low-watermark an option.
- D3 run-result ledger twice: lib/engine.ts:292-300 + 498-560, lib/plan.ts:666-677 + 820-925 (xp/level/inv before, deltas, finalPos/hp/inCombat, noteTickRate; countsDelta) -> lib/run-ledger.ts. Keep TaskResult/PlanResult key order and conditional spreads exactly.
- D4 overdraw preflight: tasks/bank.ts:381-394, tasks/shop.ts:330-343 -> refuseOverdraw(entries, s, verb).
- D5 skill-level preflight in agility, cooking, firemaking, fishing, fletching, mining, runecraft, thieving, woodcutting, spell-items (teleport differs: leave) -> refuseSkillLevel(s, skill, need, what).
- D6 conversation opening: tasks/talk.ts:436-452, tasks/slayer-master.ts:282-298 -> openConversation(ctx, npc, option, {noNpc, talkFails, failLimit, missingText}).
- D7 stop-full step: woodcutting.ts:137-144, mining.ts:266-273, fishing.ts:301-308 -> stopWhenFullStep(noun, held, emptyFail).
- D8 worn/carried/held copies (combat.ts:496-498, slayer-plan.ts:880-881, plan.ts:213-216, items.ts:244); Chebyshev inline 22x in 19 files + epilogue.ts:150, herd.ts:131; canonical `chebyshev` at lib/connectors.ts:135 -> lib/items.ts (exactName, countItems, countItemId, worn, carried, held; util.ts re-exports) and chebyshev into util.ts (connectors.ts re-exports; wiki/world imports connectors).
  Other: CrossResult declared twice (actions/course.ts:448, actions/cross.ts:64); misplaced doc comment tasks/combat.ts:79 (belongs on MAX_RESPAWN_WAIT_TICKS); history comments lib/eat-step.ts:26-31, tasks/agility.ts:58, actions/mine.ts:1-2, actions/smith.ts:28, tasks/smithing.ts:375, lib/walk-graph.ts:110; `// Ported from sdk/actions.ts X @ sha` headers: keep the sha line, trim narrative.
  Dead: `TaskDef.isComplete` (lib/task.ts:190-191, called lib/engine.ts:809-810; no task defines it; used by test/core/fake-game.ts:144, mentioned .claude/agents/task-author.md:92).
  Out of scope (behaviour change): lib/slayer-plan.ts:797 branching on reason text NO_FREE_REACHABLE.

## Target structure

actions/walk.ts entry (re-exports keep import paths) + actions/walk/{hops.ts (route planning, the 3 module-level WeakMaps runAvoided/hopHistory/progressOf, crossHop, bankHop), plane.ts (walkOnPlane, route, legs), doors.ts (awaitLeg, sendWalk and the Walk state live here, not in plane.ts, to avoid a cycle: openDoorBy/tryOpenDoor/openDoorAt/payTollAt/slashWebAt/tryOpen/walkBeside)}; actions/skill-menu.ts; actions/gather.ts; tasks/combat.ts (defineTask + steps; re-exports NO_FREE_REACHABLE, FINISHERS, SLAYER_TASK_COMPLETE, AFTER_WALK_TICKS, ATTACK_RETRY_TICKS, KILL_LOOT_WINDOW_TICKS, startsInCombat) + tasks/combat/{params,loot,targets,fight}.ts (subdir is not listed as a task); lib/slayer-plan.ts barrel + lib/slayer/{spots,predicates,phases}.ts (lib/slayer.ts stays); lib/run-ledger.ts; lib/plan.ts definePlan/phase/types + lib/plan/{view,settle,result,kit}.ts with an explicit PlanRun state object; lib/items.ts; tools/lib/ for the 8 tools-only modules (capture, client, methods, plan-lint, replay, saves, watchdog-pid, watchdog-seen).

## Rules for every slice

- Worktree; one commit per slice, ff-only onto main. `bun run verify:conductor`. Each touched test file on its own (`bun test conductor/test/<file>`); never `bun test conductor` / `bun test conductor wiki`; no integration suite.
- Byte-identical observables: every send action incl. its reason string, every step/preflight fail/done reason, log/wait labels tests assert.
- Same number and order of driver reads on decision paths (ctx.state(), ctx.distanceTo(), ctx.inventoryFull(), stepTicksLeft(), now(); core/drivers/replay.ts:1-8, 186-203): pass already-read state into helpers. Any new replay divergence is a blocker.
- Equivalence: replay corpus before/after per affected task (`for f in $(ls -t conductor/runs/*/*-<task>.ticks.ndjson.gz | head -N); do bun conductor/tools/replay.ts $f; done`), diff must be empty. Plan-side slices: plan snapshot (import plans/slayer-{chaeldar,vannaka,turael}.ts, print per phase {name, task.name, params, maxFails, onFail, when/until source}) diff empty, cross-checked against the newest runs/conductor4/*-plan-slayer-chaeldar.ndjson start event (163 phases).

## Slices

S1 dead code + comment fixes: delete isComplete (lib/task.ts, lib/engine.ts:809-810, test/core/fake-game.ts:144 as a step, task-author.md:92), fix combat.ts:79 comment, history comments. ~-15. Tests: test/engine/engine.test.ts, contract.test.ts, test/core fake-game users, test/lib/eat-step.test.ts; replay 5 woodcutting, 5 agility. (herd.ts deletion NOT approved: keep it.)
S2 skill-menu op (D1). ~-110. Tests: actions fletch/spin/pottery, tasks fletching/spinning/crafting; replay 10 newest each.
S3 gather op (D2). ~-30. Tests: chop/mine/pick actions, woodcutting/mining/pick tasks; replay 10 each.
S4 preflight + conversation helpers (D4-D7). ~-55. Tests: those tasks; replay 3 per task, 5 for bank/shop/talk/slayer-master; keep preflight message assertions, add one per helper call site lacking one.
S5 combat split (pure move). `--list combat` identical, catalog lists 33 tasks; tests combat.test.ts, combat-slayer.test.ts, test/plans/slayer.test.ts; replay 15 newest combat across bots.
S6 slayer-plan split (pure move). Plan snapshot identical; test/plans/slayer.test.ts, test/lib/slayer.test.ts, test/plans.test.ts.
S7 walk split (pure move; WeakMaps move with hops.ts, single instance). Tests test/actions/walk*.test.ts (9), locked-gate-paths, paths-diagonal, paths-occupied; replay 15 travel, 5 bank, 5 combat, 5 agility, 5 talk.
S8 run ledger (D3), after S1. ~-45. Tests test/engine/_, test/lib/plan.test.ts, engine-diagnostics.test.ts; replay mixed 20; add a unit test pinning one full TaskResult and one PlanResult deep-equal (fixture).
S9 runPlan decomposition into lib/plan/{view,settle,result,kit}.ts with PlanRun state; plans import only @conductor/lib/plan (keep every export). Tests test/lib/plan.test.ts, plan-lint, plan-warnings, quest, essence-mine-plan, test/plans/_, slayer plan snapshot.
S10 items + chebyshev helpers (D8), after S2-S7. ~-30. tsc -p wiki/world (in verify); replay 3 per touched task.
S11 tools-only libs to conductor/tools/lib/ (git mv; update imports in tools/, test/lib/*, and references in .claude/agents, skills, review-lenses, README, docs). After the tests/tools refactor's slice 9 (lib/run-logs.ts; edits watchdog-pid, client) has landed (check git log for it).
S12 comment tightening per directory (lib/, tasks/, actions/), last: delete comments restating code; keep game-source citations, measured figures, why-not-the-obvious; Ported-from headers to the sha line; no history wording. ~-300..-600.
S13 naming: skip.

## Conductor decisions and scheduling (binding)

- Keep tasks/herd.ts. Skip S13.
- HOLD (feature authors are editing these files now; wait for the conductor's message clearing them): S5 (tasks/combat.ts), S6 (lib/slayer-plan.ts), S7 (actions/walk.ts). S10 waits for them.
- S9 waits for the plans refactor's S1 to land: it lifts runPlan's view closure into an exported `planView(s, ctx)` in lib/plan.ts (check `git log --oneline -- conductor/lib/plan.ts` for "plan-equiv"/"planView"). Build S9 on top of that, reusing planView, not a second extraction.
- Run now: S1, S2, S3, S4 (parallel), then S8 after S1. At most 4 implementers at once.
