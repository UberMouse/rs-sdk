# Refactor round 4: a declarative quest-step layer (spec)

Expands the ask "make quest plans read like the quest guide, at least 40% shorter". Quest plans are the bulk of
`conductor/plans` (about 12k of 18k lines): each is a hand-ordered list of phases whose `when` predicates are
re-derived stage conditions (items held, floor, tile, dialog, `v.quest`). The layer sits on `PlanDef`/phase; the
engine (`conductor/lib/plan.ts`) is unchanged.

## Global rules

- Engine, tasks, `conductor/lib/*`, `server/`, `mcp/` are not touched. New code lives in `conductor/plans/lib/`.
- HOLD list, never touch: `ranged-dragons.ts`, anything `slayer*`, `herblore-*`, `eadgars-ruse*`, `troll-stronghold.ts`,
  `magic-guild-natures.ts`. Skip a plan changed by someone else in the last hour (`git log -1 --format=%cr -- <file>`).
- A migrated plan must be behaviour-identical: `bun conductor/tools/plan-equiv.ts --base <BASE> <plan file>` prints 0
  differences (BASE = the commit before the slice; record the case count in the commit body). Phase order, names,
  params and every predicate stay the same in effect, so equivalence is the proof; do not "improve" behaviour.
- Verification, each wrapped as `kx-build-slot --label <what> -- <cmd>`: `bun run verify:conductor`,
  `bun test conductor/test/plans/<touched plan>` and `bun test conductor/test/lib` style filters for touched files. Never
  `bun test conductor wiki`, never the full integration suite.
- oxfmt/oxlint clean. Comments only where the game rule is non-obvious (quest guide facts stay as the plan's header).
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Pathspec commits only.
- Net line reduction counts the plan file plus any new lib code it needs; a lib addition must pay for itself across plans.

## Task 1 - Design and implement the quest-step layer

**Files:** `conductor/docs/refactor-r4-design.md` (new), `conductor/plans/lib/quest-steps.ts` (new),
`conductor/test/plans/lib/quest-steps.test.ts` (new; follow where lib tests sit now).

First read `conductor/plans/lib/{phases,quest-plan,view}.ts`, `conductor/docs/plans.md`, and the phase lists of
`fremennik-trials.ts` and `tourist-trap.ts` (the first two migration targets) plus `digsite.ts` and `biohazard.ts` for
variety. Write the design doc (short, with a worked before/after of ten phases from a real plan) then implement it.
Required shape: an ordered table of steps read top to bottom like the quest guide; each step compiles to the
phases/`when` predicates the engine already runs (`PlanDef.phases` of `Phase`). Cover at least: talk with choices, get an
item (pickup/loot/buy/bank), use A on B, go to / climb, fight, plus a raw-phase escape hatch so no plan is forced.
A step's stage condition is declared once (held item, quest-tab state, floor/box, a ledger count) and shared by the
steps of one stage instead of re-spelled per phase; the compiler emits exactly the predicate a hand-written phase would
have had (conjunction in the same operand order is not required, equal outcomes are). `questPlan` stays the entry;
add `questSteps(id, {...})` or equivalent that returns a `PlanDef`. Also add a `progress` helper if flags dominate.
Design for the real corpus: look at what the largest plans repeat (stage predicates, spot constants, idle rails like
drop-junk or eat, `dialog` first phase) and fold those into the layer, not just the builders that already exist.

### Acceptance criteria

- [ ] Design doc committed with the before/after and the list of step kinds and what each compiles to.
- [ ] Unit tests: each step kind compiles to the same `Phase` (name, params, onFail/maxFails, `when` outcomes over a few
      views) as the `lib/phases.ts` builder call it replaces; the stage condition is shared.
- [ ] No change under `conductor/lib/`; `bun run verify:conductor` clean.
- [ ] Out of scope: migrating any plan.

## Task 2 - Migrate fremennik-trials and tourist-trap (go/no-go)

**Files:** `conductor/plans/fremennik-trials.ts`, `conductor/plans/tourist-trap.ts`, the layer if a gap shows (extend it
in this task, with tests), their plan tests.

Rewrite both on the layer. Measure: lines before/after of the two plan files plus lib additions. Run plan-equiv for each
against the pre-task commit: 0 differences. Commit one plan per commit. In the commit body and in your report give net
lines per plan and the percent. Go/no-go: if the two plans are not at least about 30% shorter net of lib growth, or the
result is not clearly more readable, say so plainly in the report (do not force it).

### Acceptance criteria

- [ ] plan-equiv 0 differences for both; existing plan tests for them pass.
- [ ] Net-line numbers reported per plan; readability judged in the report with an example step table excerpt.

## Task 3+ - Slices (only if Task 2 passes the gate)

Largest first, 2-3 plans per slice, from: dragon-slayer, grand-tree, digsite, biohazard, temple-of-ikov, shilo-village,
big-chompy-bird-hunting, nature-spirit, plague-city, elemental-workshop, holy-grail, death-plateau, then the smaller quest
plans. Same acceptance as Task 2. Extend the layer when two or more plans need the same missing step kind.

## Out of scope for this spec

Non-quest plans, engine changes, behaviour improvements, hold-list files.
