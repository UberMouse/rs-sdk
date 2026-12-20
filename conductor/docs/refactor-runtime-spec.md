# Runtime refactor spec (conductor lib, tasks, actions)

Expands `conductor/docs/refactor-runtime-design.md` (approved; its "Conductor decisions and scheduling" are binding) into ordered slices. Behaviour-preserving: no observable change.

## Status (resume from here)

- S1: dispatched (branch rt-s1, worktree .claude/worktrees/rt-s1)
- S2: dispatched (rt-s2)
- S3: dispatched (rt-s3)
- S4: dispatched (rt-s4)
- S5: HOLD (tasks/combat.ts; wait for conductor message)
- S6: HOLD (lib/slayer-plan.ts; wait for conductor message)
- S7: HOLD (actions/walk.ts; wait for conductor message)
- S8: pending (after S1)
- S9: WAITS for plans refactor S1 (`planView` in lib/plan.ts)
- S10: WAITS for S2-S7
- S11: WAITS for tests/tools refactor slice 9 (lib/run-logs.ts)
- S12: last
- S13: skipped (decision)

## Global rules (bind every slice)

- Worktree off local main: first `git fetch /home/taylorl/code/rs-sdk main && git rebase FETCH_HEAD`, then `bun install`. One commit per slice (fix commits may follow), landed ff-only.
- Formatting/lint: `bun run verify:conductor` must pass (oxfmt, oxlint warnings denied, tsc).
- Tests: run each touched test file on its own, `bun test conductor/test/<file>`, one at a time. NEVER `bun test conductor`, `bun test wiki` or both whole (10+ GB); never the integration suite.
- Byte-identical observables: every send action including its reason string, every step/preflight fail/done reason, log/wait labels tests assert, `--list` doc strings, `run-task.ts` CLI and `RESULT <json>`.
- Same number and order of driver reads on decision paths (ctx.state(), ctx.distanceTo(), ctx.inventoryFull(), stepTicksLeft(), now(); see core/drivers/replay.ts header): pass already-read state into helpers. Any new replay divergence is a blocker.
- Equivalence evidence: replay corpus before and after per affected task, diff empty: `for f in $(ls -t conductor/runs/*/*-<task>.ticks.ndjson.gz | head -N); do bun conductor/tools/replay.ts $f; done` (runs dir is in the main checkout; gitignored). Capture the output on the pre-change tree first, then compare. A slice that cannot show this does not land.
- Never edit files outside the slice's list except to update imports/references. No `Date.now()` in game logic. Knowledge in `learnings/`, not comments. Do not touch `mcp/`, the server, or drive bots.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; never `--no-verify`.
- Other orchestrators and task authors land on main concurrently: expect rebases, keep their changes.

## Task S1 — dead code and comment fixes

**Files:** conductor/lib/task.ts, conductor/lib/engine.ts, conductor/test/core/fake-game.ts, .claude/agents/task-author.md, conductor/tasks/combat.ts (comment only), history comments at lib/eat-step.ts:26-31, tasks/agility.ts:58, actions/mine.ts:1-2, actions/smith.ts:28, tasks/smithing.ts:375, lib/walk-graph.ts:110 (lines approximate).
Delete `TaskDef.isComplete` (lib/task.ts, its call in engine.ts, the use in fake-game.ts as a step, the mention in task-author.md). Move the misplaced doc comment at tasks/combat.ts:79 onto `MAX_RESPAWN_WAIT_TICKS`. Rewrite the listed history comments to state the current why, no history wording. Keep tasks/herd.ts.
### Acceptance criteria
- [ ] No `isComplete` left in conductor/ or .claude/agents.
- [ ] Comment fixes as listed; no code change besides the isComplete removal.
- [ ] Tests: test/engine/engine.test.ts, contract.test.ts, test/lib/eat-step.test.ts, and every test using fake-game, each on its own, pass; replay 5 woodcutting + 5 agility empty diff.

## Task S2 — skill-menu op (D1)

**Files:** new conductor/actions/skill-menu.ts; actions/fletch.ts, spin.ts, pottery.ts.
Extract the make-menu flow (~3x85 lines; fletch.ts:77-165, spin.ts:62-184, pottery.ts `shape` 96-182): close stale menu, open, wait for menu or refusal (cant-reach/not-allowed/members), resolve product and list available, pick Make-X / batch button, click, wait first XP, batch-progress loop, finally close menu. Ops become thin specs. Per-op params: open method (interactLoc / useItemOnLoc / useItemOnItem), refusal patterns, menu/close wait ticks, exact closeModal reason, click reason builders, quantity button (Make X + count dialog / Make 5/10 batch / none), batch-stop level, message texts. Exports and signatures of fletch/spin/pottery unchanged.
### Acceptance criteria
- [ ] The three ops share one implementation; no per-op copy of the flow remains.
- [ ] All reason strings, messages, and driver read order identical.
- [ ] Tests: actions fletch/spin/pottery tests and tasks fletching/spinning/crafting tests pass individually; replay 10 newest each of fletching, spinning, crafting (and any pottery task) empty diff. Net lines negative (~-110).

## Task S3 — gather op (D2)

**Files:** new conductor/actions/gather.ts; actions/chop.ts, mine.ts, pick.ts.
Extract "interact loc then wait for item gained or loc gone" (chop.ts:23-34, mine.ts:28-49, pick.ts:26-37); mine's low-watermark is an option. chop/mine/pick keep files and exports.
### Acceptance criteria
- [ ] One shared implementation; identical observables.
- [ ] Tests: chop/mine/pick action tests, woodcutting/mining/pick task tests individually; replay 10 each empty diff.

## Task S4 — preflight and conversation helpers (D4-D7)

**Files:** tasks/bank.ts, shop.ts, agility.ts, cooking.ts, firemaking.ts, fishing.ts, fletching.ts, mining.ts, runecraft.ts, thieving.ts, woodcutting.ts, talk.ts, slayer-master.ts, lib/spell-items.ts (and a lib/ home for the helpers, e.g. lib/preflight.ts).
D4 `refuseOverdraw(entries, s, verb)` (bank.ts:381-394, shop.ts:330-343). D5 `refuseSkillLevel(s, skill, need, what)` replacing skill-level preflights (teleport differs: leave). D6 `openConversation(ctx, npc, option, {noNpc, talkFails, failLimit, missingText})` (talk.ts:436-452, slayer-master.ts:282-298). D7 `stopWhenFullStep(noun, held, emptyFail)` (woodcutting.ts:137-144, mining.ts:266-273, fishing.ts:301-308).
### Acceptance criteria
- [ ] Each helper replaces all its listed copies; messages byte-identical.
- [ ] Preflight message assertions kept; one added per helper call site lacking one.
- [ ] Tests for the touched tasks individually; replay 3 per task, 5 for bank/shop/talk/slayer-master, empty diff.

## Task S5 — combat split (HELD)

Pure move: tasks/combat.ts (defineTask + steps; re-exports NO_FREE_REACHABLE, FINISHERS, SLAYER_TASK_COMPLETE, AFTER_WALK_TICKS, ATTACK_RETRY_TICKS, KILL_LOOT_WINDOW_TICKS, startsInCombat) + tasks/combat/{params,loot,targets,fight}.ts (subdir not listed as a task). `--list combat` identical, catalog lists 33 tasks. Tests combat.test.ts, combat-slayer.test.ts, test/plans/slayer.test.ts; replay 15 newest combat across bots. Start only when the conductor clears it.

## Task S6 — slayer-plan split (HELD)

Pure move: lib/slayer-plan.ts barrel + lib/slayer/{spots,predicates,phases}.ts (lib/slayer.ts stays). Plan snapshot (slayer-{chaeldar,vannaka,turael}: per phase {name, task.name, params, maxFails, onFail, when/until source}) identical and cross-checked against the newest runs/conductor4/*-plan-slayer-chaeldar.ndjson start event (163 phases). Tests test/plans/slayer.test.ts, test/lib/slayer.test.ts, test/plans.test.ts. Do not touch the NO_FREE_REACHABLE reason-text branching. HELD.

## Task S7 — walk split (HELD)

Pure move: actions/walk.ts entry (re-exports) + actions/walk/{hops.ts (route planning, the 3 module-level WeakMaps runAvoided/hopHistory/progressOf, crossHop, bankHop), plane.ts, doors.ts}. WeakMaps single instance in hops.ts. Tests test/actions/walk*.test.ts, locked-gate-paths, paths-diagonal, paths-occupied; replay 15 travel, 5 bank, 5 combat, 5 agility, 5 talk. HELD.

## Task S8 — run ledger (D3), after S1

**Files:** new lib/run-ledger.ts; lib/engine.ts (292-300, 498-560), lib/plan.ts (666-677, 820-925); test.
Extract the shared xp/level/inv-before, deltas, finalPos/hp/inCombat, noteTickRate, countsDelta bookkeeping. Keep TaskResult/PlanResult key order and conditional spreads exactly.
### Acceptance criteria
- [ ] Both engine and plan use run-ledger.
- [ ] New unit test pins one full TaskResult and one PlanResult deep-equal (fixture), written and passing on the pre-change tree first.
- [ ] Tests test/engine/*, test/lib/plan.test.ts, engine-diagnostics.test.ts individually; replay mixed 20 empty diff.

## Task S9 — runPlan decomposition (WAITS)

lib/plan.ts definePlan/phase/types + lib/plan/{view,settle,result,kit}.ts with an explicit PlanRun state object; plans import only @conductor/lib/plan (keep every export). Build on the plans refactor's exported `planView(s, ctx)`; do not extract twice. Plan snapshot identical.

## Task S10 — items + chebyshev helpers (D8) (WAITS for S2-S7)

lib/items.ts (exactName, countItems, countItemId, worn, carried, held; util.ts re-exports); chebyshev into util.ts (connectors.ts re-exports; wiki/world imports connectors). Replace ~22 inline Chebyshev copies. `tsc -p wiki/world` passes; replay 3 per touched task.

## Task S11 — tools-only libs to tools/lib/ (WAITS)

git mv capture, client, methods, plan-lint, replay, saves, watchdog-pid, watchdog-seen to conductor/tools/lib/; update imports and references (.claude/agents, skills, review-lenses, README, docs). After tests/tools slice 9 has landed.

## Task S12 — comment tightening (last)

Per directory (lib/, tasks/, actions/): delete comments restating code; keep game-source citations, measured figures, why-not-the-obvious; `// Ported from ... @ sha` headers reduced to the sha line; no history wording; `--list` doc strings untouched. ~-300..-600 lines.

## Out of scope

S13 naming; deleting tasks/herd.ts; lib/slayer-plan.ts reason-text branching; mcp/; server changes.
