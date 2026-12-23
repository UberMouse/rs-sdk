# Refactor round 5: halve the conductor (spec)

Expands `refactor-r5-design.md`. Tasks run in order; each lands on `main` before the next starts.

## Global rules

- Behaviour-preserving. `run-task.ts` CLI and `RESULT <json>` stay as they are.
- Hands off, never edit: `conductor/lib/plan.ts`, `conductor/run-task.ts`, `conductor/lib/route.ts`,
  `conductor/lib/slayer/*`, `conductor/lib/spot.ts`, `conductor/lib/area.ts`, `conductor/tasks/bank.ts`,
  `conductor/tasks/slayer-master.ts`, slayer/magic/superheat/herblore/eadgars-ruse plans, troll-stronghold,
  death-plateau, ernest-the-chicken, goblin-diplomacy, jungle-potion, romeo-juliet, witchs-potion, shilo-village,
  plan-view, the telemetry/setup-quality layer, `conductor/tools/plan-equiv.ts`, `mcp/`. If a deletion forces an edit
  in one of these (an import), stop and report instead.
- Gates per task, each as `kx-build-slot --label <what> -- <cmd>`: `bun test conductor` (never with `wiki`),
  `bun run verify:conductor`, and only the touched itests via `bun run test:integration <one filter>` (one at a time,
  never the full suite; check `ss -ltn` for the stack, start nothing).
- oxfmt/oxlint clean (`bun run fmt`). Commits use a pathspec and end with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Report net lines (`git diff --shortstat <task parent>..HEAD`) and, for a quest slice, the plan-equiv output.
- Generated wiki pages are never edited; knowledge goes in `learnings/` per the `knowledge` skill.
- Quest-slice recipe (Tasks 4-8): per plan, rewrite on `questSteps` per `docs/refactor-r4-design.md`, copying the
  style of the plans already converted (`git log --oneline -- conductor/plans | grep -i questSteps`; e.g. grand-tree,
  dragon-slayer, shilo-village). Phase order, names, params, fails and every predicate stay the same in effect.
  Proof, per plan: `bun conductor/tools/plan-equiv.ts --base <BASE> <plan file>` prints 0 differences at the default
  case count and with `--cases 20000` (BASE = the commit before the slice; record both counts in the commit body), the
  plan's tests pass, and a manual read-only audit of every phase's `when` against the old file (plan-equiv misses a
  conjunct dropped on both sides), stating any structural difference (a renamed or merged phase) in the commit body.
  One plan per commit. If a plan needs a step kind or condition twice that the layer lacks, extend
  `conductor/plans/lib/quest-steps.ts` with tests in the same slice; no new lib code that fewer than two plans use.
  Net lines of the plan must fall; if a plan does not shrink, leave it unconverted and say so.

## Task 1 - Delete landed spec docs

**Files:** `conductor/docs/*-spec.md`, `.claude/skills/sdd-loop/SKILL.md`,
`conductor/test/integration/smoke/combat-calibration.itest.ts`, other referrers.
Delete every `conductor/docs/*-spec.md` except `route-runner-spec.md`, `refactor-r4-spec.md`, `refactor-r5-spec.md`
(also the `world-index-*-survey.md`/`-audit.md` files stay unless they are only a spec's input and nothing links
them; do not guess, leave them). Fix every reference: `grep -rIn` for each deleted basename (exclude `.git`,
`node_modules`, `runs`, `worktrees`); a link becomes plain text naming the design doc or is dropped. The sdd-loop skill
cites `interruptible-tasks-spec.md` as its model: point it at `refactor-r4-spec.md`.

### Acceptance criteria

- [ ] Only the three named spec files remain; no dangling reference to a deleted file (grep shows none).
- [ ] `bun run verify:conductor` and `bun test conductor` green. Net lines reported (docs).

## Task 2 - Retire the old quest layer

**Files:** `conductor/plans/gertrudes-cat.ts`, delete `conductor/lib/quest.ts`, `conductor/test/lib/quest.test.ts`,
`conductor/docs/quest-layer.md`, `conductor/tasks/journal.ts`, `conductor/test/tasks/journal.test.ts`,
`conductor/test/integration/smoke/journal.itest.ts`; fix references (`docs/plans.md` "Quests" section and the journal
task paragraph, `docs/plan-primitives.md`, `conductor/roadmap.md` line mentioning the layer, `actions/dismiss.ts`
comment, `.claude/` agents/skills, `conductor/README.md`, the catalog test at `test/lib/catalog.test.ts` that names the
`journal` task) and regenerate the catalog shape fixture (find it under `conductor/test`; the command is in its test
or in `conductor/README.md`).
Convert gertrudes-cat to `questSteps`. gertrudes-cat is the one plan on `defineQuest`, which interleaves
`journal` phases: the journal-read steps vanish with the layer, so the conversion must express the quest's steps and
their stage predicates directly (the quest-tab progress through `progressFlags`/`begun`/`started` as other quest-steps
plans do). plan-equiv cannot compare journal phases; compare the _non-journal_ phases (names, params, fails, `when`
outcome over the corpus) and state in the commit body exactly what differs structurally (the removed journal phases
and what, if anything, replaced their effect). Keep `journal-memory.ts` and the runtime's `v.journalAge`/journal event
plumbing untouched unless it is only reachable through the deleted task, in which case report it, do not delete it.

### Acceptance criteria

- [ ] gertrudes-cat on `questSteps`; its plan test passes; plan-equiv/predicate comparison evidence in the commit body.
- [ ] The listed files are deleted; `grep -rn "lib/quest'\|tasks/journal\|defineQuest\|quest-layer"` finds no live reference.
- [ ] Catalog shape fixture regenerated; `bun test conductor` and `bun run verify:conductor` green.
- [ ] Net lines reported, split code/tests/docs.

## Task 3 - Retire herd and combat-ledger

**Files:** delete `conductor/tasks/herd.ts`, `conductor/test/tasks/herd.test.ts`,
`conductor/test/integration/smoke/herd.itest.ts`, `conductor/tools/combat-ledger.ts`,
`conductor/test/tools/combat-ledger.test.ts`; edit `conductor/docs/world-index.md`, comments in `wiki/world/methods.ts`,
`wiki/world/model/method.ts`, `wiki/world/README.md`, and anything under `.claude/`, `CLAUDE.md`,
`conductor/README.md`, `conductor/docs/task-catalog.md`, catalog fixtures that names them.
`combat-calibration.itest.ts` imports combat-ledger: delete the smoke too when it cannot stand without it, and
report it plainly. First grep that no plan, task, lib or tool uses either (`herd` and `combat-ledger`/`combatLedger`
symbols); regenerate the catalog shape fixture if the catalog entry set changes. wiki/world edits are comment-only
(no generated page changes; if `wiki/world/build.ts --check` would differ, stop and report).

### Acceptance criteria

- [ ] Files deleted, no live reference left (grep), docs updated.
- [ ] `bun test conductor`, `bun run verify:conductor` green; net lines reported, split code/tests/docs.

## Task 4 - Quest slice (a): elemental-workshop, holy-grail, merlins-crystal, scorpion-catcher

**Files:** those four plans and `conductor/plans/lib/quest-steps.ts` if extended (with tests).

### Acceptance criteria

- [ ] Quest-slice recipe satisfied for each plan; net lines per plan reported.

## Task 5 - Quest slice (b): prince-ali-rescue, priest-in-peril, clock-tower, fight-arena

Same as Task 4.

## Task 6 - Quest slice (c): lost-city, pirates-treasure, tree-gnome-village, demon-slayer, vampire-slayer, monks-friend, sea-slug

Same as Task 4. Seven plans: split into two dispatches if one implementer comes back partial.

## Task 7 - Quest slice (d): fishing-contest, tribal-totem, knights-sword, hazeel-cult, cooks-assistant, restless-ghost, imp-catcher, sheep-shearer, dorics-quest, rune-mysteries

Same as Task 4. Ten small plans: dispatch as two halves.

## Task 8 - Quest slice (e): witchs-house, murder-mystery, dwarf-cannon, observatory

Same as Task 4. Starts only after the conductor reports another agent's quest-proof branch has landed on `main`.

## Task 9 - ARCHITECTURE.md

**Files:** `conductor/docs/ARCHITECTURE.md` (new, at most ~200 lines), `conductor/README.md`.
One page for a reader new to the repo: how a bot run flows (run-task -> plan -> phases -> tasks -> steps -> actions
-> SDK), where each concept lives (file paths), the quest-step layer, `plans/lib` builders, the telemetry and lint
layers, the tools, the route runner (link `route-runner-design.md`, do not describe it). Every path must exist (verify
by script). Point `conductor/README.md` at it and remove what it now duplicates; keep README's how-to-run material.

### Acceptance criteria

- [ ] At most ~200 lines; every referenced path exists; README links it and shrank; no deleted-file mentions.

## Task 10 - Unexport file-local exports (conditional)

If an oxlint rule or a short script can find exports of `conductor/` files imported nowhere else (tests included)
mechanically, unexport them in files nobody else is editing (not the hands-off list; skip any file changed on `main` in
the last day by someone else). If the tooling does not exist or the diff touches more than ~40 files, report and skip.

### Acceptance criteria

- [ ] `bun run verify:conductor`, `bun test conductor` green; or a one-paragraph skip reason.

## Out of scope

Behaviour changes, engine edits, `mcp/`, wiki generated pages, the route runner, the hands-off list.
