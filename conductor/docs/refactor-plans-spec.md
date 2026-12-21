# Spec: behaviour-preserving refactor of conductor/plans/

Expands the approved design `conductor/docs/refactor-plans-design.md` (read it in full: it holds the
findings, helper signatures, slice table and the conductor's decisions) into ordered tasks. Each
`## Task N —` is one unit of subagent work, implemented in its own worktree, reviewed for spec
compliance and quality, then landed on `main`. S1 then S2 run serially; S3-S14 run in parallel
(at most 4 at once, disjoint files; S4 before S14).

## Global rules (apply to every task)

- **Behaviour is preserved.** Phase names and order, tasks, parsed params, onFail/maxFails/settle/
  obtains and plan-level fields stay identical; a predicate changes only by swapping in a shared
  helper with identical semantics (design 1a TRAP: copy each variant exactly, never merge onto
  `v.said`/`v.within`/`v.lastDone`). No new helpers in `conductor/plans/lib/` after Task 2: a
  helper a plan needs and lib lacks stays in the plan file.
- **Every migration slice proves equivalence** with the Task 1 oracle:
  `bun conductor/tools/plan-equiv.ts --base <merge-base> <files>` = 0 differences, plus
  `bun conductor/tools/replay.ts <one .ticks.ndjson.gz per touched plan that has recordings>` = no
  divergence. A slice the oracle cannot prove equal does not land (drop that file from the slice
  and report it).
- **Helper imports** in plans use the `@conductor/plans/lib/...` alias, never relative paths
  (run-task copies only the plan file for the viewer).
- **Do not touch** `conductor/lib/slayer-plan.ts`, any `slayer-*` plan, or `mcp/`. No server changes.
  Files on the HOLD list (design, last section) are skipped until the conductor clears them.
- **Formatting and lint**: oxfmt + oxlint; finish with `bun run verify:conductor`. When
  `wiki/world/methods.ts` changes, run `bun run world` and commit the regenerated paths with it.
- **Tests**: run each needed test file on its own, one at a time (`bun test <file>`). NEVER
  `bun test conductor`, `bun test wiki` or both, never the integration suite. Every slice runs
  `bun test conductor/test/plans.test.ts conductor/test/plans/quest-progress.test.ts` (as separate
  invocations) plus the extra tests listed in its task.
- Unit tests in `conductor/test/**/*.test.ts`; no `Date.now()` in game logic; comments explain
  why, not what; game knowledge goes in `learnings/`, not comments.
- `run-task.ts` CLI and the `RESULT <json>` line stay unchanged.
- Worktree setup: `git fetch /home/taylorl/code/rs-sdk main && git rebase FETCH_HEAD`, then
  `bun install`. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`;
  never `--no-verify`.
- A live bot run imports `conductor/` from the main checkout at process start: keep lib/plan.ts
  edits mechanical.

## Migration slice recipe (Tasks 5-14)

For each listed plan: replace local view helpers (px, pz, lvl, started, has, near, said, heard,
food, ...) by imports from `@conductor/plans/lib/view` only where semantics are identical to the
exact variant in that file (else keep the local one); replace repeated `phase(...)` shapes by
`@conductor/plans/lib/phases` builders; quest plans use `questPlan` from `lib/quest-plan`
(requires/until/progress exactly as before). Keep `dadWon`-style `.code` texts and anything a unit
test greps in the plan file. Target line reductions are in the design's slice table; they are
goals, not criteria; equivalence is the criterion. Acceptance for each slice:

- [ ] `plan-equiv` against the merge base = 0 differences for every touched plan (output pasted in the commit body or report)
- [ ] replay on recordings where they exist: no divergence (state which plans had none)
- [ ] `bun run verify:conductor` and the slice's tests pass
- [ ] only the listed files changed (plus `wiki/` for Task 4)
- [ ] net line count reduced (report `git diff --stat`)

## Task 1 — Plan equivalence oracle (S1)

**Files:** `conductor/lib/plan.ts` (runPlan `view` closure, ~lines 716-795), new
`conductor/lib/plan-equiv.ts`, `conductor/tools/plan-equiv.ts`,
`conductor/test/lib/plan-equiv.test.ts`.

Implement design section 3 S1 in full: lift the `view` closure into an exported `planView(s, ctx)`
(ctx: def, summaries/runs, last, bank counts, journal, slayer) and make runPlan call it, a purely
mechanical extraction. Oracle: structure comparison, behaviour comparison over the corpus
(recordings, variations, synthetic literals; seeded RNG), base version loaded via `git show
<ref>:conductor/plans/X.ts` into git-ignored `conductor/runs/plan-equiv/<sha>/X.ts`; tool CLI
`plan-equiv.ts --base <ref> <files...>` prints differences and a final summary line, exits non-zero
on any difference.

### Acceptance criteria

- [ ] runPlan behaviour unchanged (`bun test conductor/test/lib/plan.test.ts`, `conductor/test/lib/quest.test.ts` pass)
- [ ] oracle flags: a flipped `when`, a reordered phase, a param change, a dropped `level` (unit tests prove each)
- [ ] `plan-equiv --base HEAD` over all 102 plans = 0 differences
- [ ] `test/lib/plan-equiv.test.ts` passes; verify:conductor passes
- [ ] out of scope: any change to plans

## Task 2 — Shared helpers, lint, docs (S2)

**Files:** new `conductor/plans/lib/view.ts`, `phases.ts`, `quest-plan.ts`; `conductor/lib/plan-lint.ts`;
`conductor/test/plans.test.ts`; new `conductor/test/plans/helpers.test.ts`; `conductor/docs/plans.md`;
`conductor/test/tools/plan-view/source.test.ts` if needed.

Implement design 2a-2c and 2e exactly (signatures as in the design). View helpers read `v.state`
exactly like the replaced code, no new defaults. Builders return `phase(task, params, opts)`, no
hidden onFail/maxFails. Add builder names to PHASE_CALLS; lint plans/lib modules against each
importing plan's phase names; lint rule that plans import helpers only via `@conductor/plans/lib/`.
Add a "Plan helpers" section to docs/plans.md. waterfall.ts is Task 3's.

### Acceptance criteria

- [ ] each builder equals a hand-written `phase(...)` by `canonical(planParams)` (test); each view helper matches the original variant on mocked states incl. partial mocks without x/floor
- [ ] plan-lint changes tested; `bun test conductor/test/plans.test.ts` passes
- [ ] `plan-equiv --base <merge-base>` over all plans = 0 differences (no plan changed)
- [ ] docs section present; verify:conductor passes
- [ ] out of scope: migrating any plan

## Task 3 — Waterfall family (S3)

**Files:** new `conductor/plans/lib/waterfall.ts` (a design-2d `waterfallPlan`; this is the one
lib file after Task 2 that is added), `waterfall-quest.ts`, `waterfall-armour.ts`, and the test
`bun test conductor/test/plans.test.ts` additions if lint needs them. Both plans become thin
calls; phase order exact. Extra check: replays from runs/conductor4 waterfall recordings.

### Acceptance criteria

- [ ] migration slice recipe acceptance (equiv 0 for both plans, replay where recordings exist)
- [ ] armour prep phases spliced immediately before `unequip`; both plans ~20-100 lines

## Task 4 — Delete dead plans (S4)

**Files:** delete `fm-99.ts`, `agility-52.ts`, `chop-fletch.ts`, `knight-thieve.ts`,
`ranged-magic-chickens.ts` (in `conductor/plans/`) and edit their references in the same commit
(grep first: roadmap.md, wiki/skills/*.md, wiki/world/methods.ts, learnings/thieving.md, tests),
then `bun run world` and commit regenerated wiki paths. Keep `conductor/saves/ranged-magic-chickens.json`.
Keep chop-burn, lost-city-law-rune, karamja-home, magic-blast-giants, herblore-finish, iron-bulk.
Method-linked references must still resolve (`bun test conductor/test/plans.test.ts`).

### Acceptance criteria

- [ ] the five plans deleted, no dangling references (grep clean outside history/run logs), method links resolve
- [ ] `bun run world` regenerated and committed in the same commit; verify:conductor passes
- [ ] other plans untouched

## Task 5 — fremennik-trials (S5)

**Files:** `conductor/plans/fremennik-trials.ts`. Equiv only (its `box` defaults level 0: pass 0 explicitly; ledger helpers). Follow the slice recipe.

## Task 6 — tourist-trap, digsite (S6)

**Files:** `tourist-trap.ts`, `digsite.ts`. Digsite replays. Follow the slice recipe.

## Task 7 — grand-tree (S7; dragon-slayer HELD)

**Files:** `grand-tree.ts`. `dragon-slayer.ts` is on HOLD: skip it. Follow the slice recipe.

## Task 8 — biohazard (S8; troll-stronghold HELD)

**Files:** `biohazard.ts`. `troll-stronghold.ts` is on HOLD. Extra tests: `conductor/test/plans/outcome-branches.test.ts` (keep dadWon `.code` text in the plan file). Follow the slice recipe.

## Task 9 — shilo-village, nature-spirit, temple-of-ikov (S9)

**Files:** those three plans. Equiv only. Follow the slice recipe.

## Task 10 — big-chompy-bird-hunting, plague-city, holy-grail (S10)

**Files:** those three plans. Holy-grail replays. Follow the slice recipe.

## Task 11 — elemental-workshop, prince-ali-rescue, dwarf-cannon, scorpion-catcher (S11; ernest-the-chicken HELD)

**Files:** those four plans. Extra tests: `conductor/test/plans/elemental-workshop.test.ts`, EW replays. Follow the slice recipe.

## Task 12 — priest-in-peril, witchs-house, merlins-crystal, murder-mystery, clock-tower (S12; death-plateau HELD)

**Files:** those five plans. Extra: outcome-branches (clock-tower); PiP and Merlin replays. Follow the slice recipe.

## Task 13 — remaining small quest plans (S13)

**Files:** every other quest plan in `conductor/plans/` not named in Tasks 3, 5-12, not on the HOLD list (romeo-juliet, goblin-diplomacy, jungle-potion, eadgars-ruse, watchtower, any herb/herblore/druid/flax/crafting plan), not gertrudes-cat, not slayer-*. Extra tests: `conductor/test/plans/restless-ghost.test.ts`, outcome-branches (monks-friend). The implementer lists the files at the start of its report. Follow the slice recipe.

## Task 14 — non-quest plans (S14)

**Files:** non-quest plans not slayer-_, not on the HOLD list (ranged-prep, ranged-dragons, earth-runecraft_, herb/herblore/druid/flax/crafting), not chop-burn's tested shape, not the plans Task 4 deleted, not the waterfall pair. Extra tests: `conductor/test/lib/plan.test.ts` (chop-burn), run-watchdog test. Follow the slice recipe (builders for prep scaffolding; `questPlan` does not apply).

## Out of scope for this spec

Merging said/heard/near/lastIs onto `v.said`/`v.within`/`v.lastDone`; the defineQuest migration; the v.inv-vs-v.held axe bug; place() names; any change to lib/slayer-plan.ts; story-order sugar; held files (a follow-up pass after the conductor clears them).
