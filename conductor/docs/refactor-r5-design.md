# Refactor round 5: halve the conductor (design)

Goal: roughly half the conductor code, and a codebase a new reader can follow. Scouting showed dedup inside the
runtime, tasks and tools is mostly spent (rounds 1-4). What is left is, in order of size:

1. **Two quest layers.** `lib/quest.ts` (`defineQuest`, the `journal` task) predates the quest-step layer
   (`plans/lib/quest-steps.ts`, round 4). `gertrudes-cat.ts` is its only user. Convert it, delete `lib/quest.ts`,
   `tasks/journal.ts`, their tests, smoke and `docs/quest-layer.md`. The runtime's `journal-memory.ts` stays.
2. **Unused features.** `tasks/herd.ts` (no plan uses it) and `tools/combat-ledger.ts` go with their tests, smoke,
   catalog entries and doc mentions.
3. **Dead docs.** Landed `*-spec.md` files are history git keeps. Keep `route-runner-spec.md` (in flight),
   `refactor-r4-spec.md` (the recipe) and this round's spec.
4. **Quest plans on `questSteps`.** About 40 plans still hand-write phases. Round 4 measured 35-55% per plan. They
   convert in slices of about four, each proven by `plan-equiv --base <commit before the slice>` (0 differences at the
   default and at `--cases 20000`) plus a read-only audit, because plan-equiv cannot see a conjunct dropped from both
   sides' shared predicate. The R4 recipe (`refactor-r4-design.md`, `refactor-r4-spec.md` Task 2) applies unchanged;
   a slice that extends `quest-steps.ts` is serialised with the others.
5. **One architecture page** (`docs/ARCHITECTURE.md`, at most ~200 lines): run flow, where each concept lives, the
   layers, tools, the route runner (linked, not described). `conductor/README.md` points at it and drops what it duplicates.
6. **Unexport** exports used only inside their own file, only if a lint rule or script makes it mechanical.

## Decisions

- Behaviour never changes: no engine, task or plan semantics are "improved" in a conversion.
- Every task lands on `main` as its own fast-forward from a rebased branch; another sdd (the route runner) lands in
  parallel, so rebase before each merge.
- Hands off (other agents are editing): `lib/plan.ts`, `run-task.ts`, `lib/route.ts`, `lib/slayer/*`, `lib/spot.ts`,
  `lib/area.ts`, `tasks/bank.ts`, `tasks/slayer-master.ts`, slayer, magic, superheat, herblore and eadgars-ruse plans,
  troll-stronghold, death-plateau, ernest-the-chicken, goblin-diplomacy, jungle-potion, romeo-juliet, witchs-potion,
  shilo-village, plan-view, the telemetry/setup-quality layer, plan-equiv.
- Slice (e) (witchs-house, murder-mystery, dwarf-cannon, observatory) waits for another agent's quest-proof branch to land.

## Success measure

Net lines removed from `conductor/` (code, tests, docs counted separately) per task, reported with the plan-equiv
evidence per slice.
