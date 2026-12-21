# Refactor design: conductor/plans/ (behaviour-preserving) — architect report, conductor-approved

## Summary

- 51 quest plans = 18,714 of 22,603 plan lines (1,327 phases, ~14 lines/phase); 51 non-quest plans = 3,889 lines.
- 5,111 lines are punctuation-only (oxfmt layout of 3-arg `phase(task, {params}, {opts})`); 4,896 lines are pre-`export default` local helpers; the waterfall pair is ~1,400 duplicated lines.
- Realistic: 22.6k -> ~11.5-12.5k plan lines (+~750 shared helper/oracle lines), behaviour unchanged.
- `tools/replay.ts` re-runs a single task's recording, not plan phase selection -> slice S1 builds a plan equivalence oracle. Recordings exist for ~60 of 102 plans; 36 (fremennik-trials, tourist-trap, biohazard, grand-tree, shilo-village, troll-stronghold, nature-spirit, ...) have none.
- Migrating quest plans to `defineQuest` (lib/quest.ts) changes behaviour (journal-read phases, story cursor): OUT of scope; helpers are built so a later migration can reuse them.

## 1. Findings

### 1a. Re-implemented view helpers (234 top-level helpers), semantics differ per variant

| helper                                                                                                                                                                                                                                                                         | copies      | variants                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ---------------------------------------------------------------------------------------------------- |
| started                                                                                                                                                                                                                                                                        | 37          | `=== 'started'` vs `!== 'none'`                                                                      |
| px/pz/lvl/pos                                                                                                                                                                                                                                                                  | 34/31/19/9  | all `v.state.player?.worldX ?? 0`                                                                    |
| food/foodN/FOODS                                                                                                                                                                                                                                                               | 18+         | name list summed, regex, count                                                                       |
| said                                                                                                                                                                                                                                                                           | 14          | 9 per-line `d.text.some(t => re.test(t))`; 4 joined `re.test(d.text.join(' '))`; 1 `pageText`        |
| near                                                                                                                                                                                                                                                                           | 14          | Chebyshev with level check (some default level=0), without, Manhattan box abs<=r both axes, npc-near |
| heard                                                                                                                                                                                                                                                                          | 13          | 12 exactly `said(v,re) \|\| v.state.gameMessages.some(m => re.test(m.text))`                         |
| n (count by regex)                                                                                                                                                                                                                                                             | 10          |                                                                                                      |
| has, box/within, lastIs, lastDone, hpFrac, inFight                                                                                                                                                                                                                             | 7,6,2,3,2,2 | fremennik `box` defaults level 0; waterfall `within` has no level check                              |
| Raw reads PlanView covers: 197 player worldX/Z/level reads in 68 files, 119 `last?.phase ===` in 22, 25 recentDialogs, 18 gameMessages, 39 dialog.isOpen, 36 nearbyNpcs.some, 11 hand-written Chebyshev.                                                                       |
| TRAP: `v.said` != local said/heard (it also matches the open dialog, drops player chat, matches per-line and joined); `v.within`, `v.lastDone` (throws on unknown name) differ in edge cases. Shared helpers copy each variant EXACTLY; merging onto view members is deferred. |

### 1b. Repeated phase shapes

talk 388, interact 559, travel 185, bank 109 (77 depositAllExcept, 93 upTo withdraws), shop 51, items equip 24. interact loc names: ^Ladder$ 57, ^Door$ 47, ^Staircase$ 19, ^Gate$ 10, ^Stairs$ 8, ^Trapdoor$ 3; options '^Climb-up$' 49, '^Climb-down$' 45, '^Open$' 72. talk {continue:true} 45 in 27 files. _-settle_ 20, _eat_ 18, _flee_ 7, fight/defend 34. Prep scaffolding in 34 quest plans (bank 52, buy 23, wear 18, restock 12, prep/withdraw/strip/unequip 9). 50 plans spread QUEST_TAB_REQUIRED, 50 declare progress; 48 have until = questDone (35 as `v => v.questDone(ID)`, 13 via local `done`); exceptions imp-catcher (holds amulet) and priest-in-peril (`done(v) && east(v)`).

### 1c. Near-identical variants

waterfall-quest.ts (721) vs waterfall-armour.ts (787): 102 changed of 1,508. Armour = quest + different GEAR list/gearHeld, a prepOn/bought gate and 5 prep phases (prep-bank, buy-helm/body/legs/scimitar) inserted just before `unequip`, different make-room `when`, extra conjunct on unequip, extra progress flags, bankNeeds Coins 12,400 with needsUnless. Other pairs differ too much (knight-thieve/-bankfood, thieving-40/99, earth-runecraft/-28, superheat-banked/-mine, fm-99/fm-wc-99, agility-52/-99, chop-burn/willow-burn, fish-cook-bank/lure-cook-bank). Slayer plans already thin; leave them (slayer-chaeldar is live).

### 1e. Tooling constraints

- `lintPlan(def, source)` parses only the plan file: phase names in lastIs/lastDone/runs inside a shared module aren't lint-checked; PHASE_CALLS (lib/plan-lint.ts:8) lists checked helper names.
- run-task.ts copies only the plan file to runs/<bot>/<runId>.plan.ts for the viewer: helper imports must use the `@conductor/plans/lib/...` alias, never relative.
- Unit tests use partial PlanView mocks (test/plans/outcome-branches.test.ts, quest-progress.test.ts, test/lib/troll-stronghold.test.ts, test/plans/elemental-workshop.test.ts, restless-ghost.test.ts), some without x/floor: helpers read `v.state.player` exactly as the originals.
- canonical() sorts keys; planParams(def) compares parsed params: key order and schema defaults don't matter, a present/absent `level: 0` does.

## 2. Target design

### 2a. conductor/plans/lib/view.ts

View-first `(v, ...)`, read `v.state` exactly as replaced code, no new defaults: px, pz, lvl, box(v,x0,x1,z0,z1,level?), near(v,x,z,r,level?), has(v,item), count(v,re); saidLine (per-line), saidPage (joined), heard (saidLine || game message), heardPage; lastIs(v,...names), lastDone(v,name) (non-throwing like originals); foodCount(v,names), hpFrac, inFight, dialogOpen. `level` never defaults (fremennik passes 0 explicitly).

### 2b. conductor/plans/lib/phases.ts

Builders return `phase(task, params, opts)` (params stay type-checked); signature `(name, …target, when, opts?, extraParams?)`; opts pass through, NO hidden onFail/maxFails defaults (explicit presets e.g. `F = n => ({onFail:'continue', maxFails:n})`). at(x,z,tol=1,level?), tile(x,z,level?); talkTo(name, who, when, opts?, extra?), dialog(name, when, opts?, extra?) (= talk {continue:true,...extra}); ladderUp, ladderDown, stairs(name, '^Staircase$'|'^Stairs$', option, at, …), openLoc(name, loc, at, when, opts?, tile?), search(name, loc, tile, at, expect, when, opts?); talkUse(name, items[], onLoc, tile?, at, when, opts?), interactUse(name, item, loc, at, when, opts?, extra?); walk(name, to, when, opts?, extra), flee, eat(name, foodRe, when, opts?); bankAt(name, area, {keep?, take?}, when, opts?) with one(...items)/upTo(item,n); buy(name, npc, at, items, when, opts?); wear(name, gear, when, opts?); unequipAll(name, when, opts?).

### 2c. conductor/plans/lib/quest-plan.ts

questPlan(id, def) = definePlan({...def, requires: {...QUEST_TAB_REQUIRED, ...def.requires}, until: def.until ?? (v => v.questDone(id))}); optional progressFlags(v, id, [['rope', pred], …]) producing exactly `[v.quest(id), …(p ? tag : '')].join('|')`, only where progress already has that form.

### 2d. conductor/plans/lib/waterfall.ts

waterfallPlan({name, gear, bankNeeds, needsUnless?, progressExtra, makeRoomWhen, prep?: Phase[], unequipExtra?}); phase order exact (prep spliced immediately before `unequip`). Both waterfall plans become ~20 lines.

### 2e. Lint/test plumbing

Add new phase-name helpers to PHASE_CALLS; test/plans.test.ts also lints each plans/lib/*.ts against every importing plan with that plan's phase names; lint rule: plans import helpers only via `@conductor/plans/lib/`; readdirSync(plans).filter(.ts) already skips lib/.

### 2f. Rejected: story-order sugar; defineQuest migration.

### 2g. Example (waterfall Golrie cellar, ~75 -> ~14 lines)

```ts
// ---- Golrie's cellar ----
openLoc('cell-door', '^Door$', at(2515, 9577), v => inCellar(v) && has(v, PEBBLE) && pz(v) >= 9576, { maxFails: 4 }),
ladderUp('cellar-up', at(2533, 9556), v => inCellar(v) && has(v, PEBBLE) && pz(v) < 9576, { maxFails: 4 }),
talkTo('golrie', { npc: '^Golrie$', at: at(2515, 9579, 2, 0) }, v => inCellar(v) && !has(v, PEBBLE) && has(v, KEY) && pz(v) >= 9576, { maxFails: 4 }),
talkUse('cell-key', ['^A key$'], '^Door$', tile(2515, 9575), at(2515, 9575, 1, 0), v => inCellar(v) && !has(v, PEBBLE) && has(v, KEY) && pz(v) < 9576, F(4)),
search('cellar-crate', '^Crate$', tile(2548, 9565), at(2548, 9566), 'key', v => inCellar(v) && !has(v, PEBBLE) && !has(v, KEY) && !lastIs(v, 'cellar-crate'), { maxFails: 4 }),
walk('key-settle', { x: 2545, z: 9566, level: 0 }, v => inCellar(v) && !has(v, KEY) && lastDone(v, 'cellar-crate'), { maxFails: 2 }, { tolerance: 1 }),
```

## 3. Slices

Rules for every migration slice: phase names, order, tasks, parsed params, onFail/maxFails/settle/obtains and plan-level fields identical; predicates change only by swapping in a helper with identical semantics; no new helpers in plans/lib after S2 (a missing one goes in the plan file).
Every slice runs: `bun run verify:conductor`; `bun test conductor/test/plans.test.ts conductor/test/plans/quest-progress.test.ts` + listed tests; `bun conductor/tools/plan-equiv.ts --base <merge-base> <files>` = 0 differences; `bun conductor/tools/replay.ts <one .ticks.ndjson.gz per touched plan where recordings exist>` = no divergence.

S1 Equivalence oracle (serial, first). lib/plan.ts: lift the `view` closure in runPlan (~lines 716-795) into exported `planView(s, ctx)` (ctx: def, summaries/runs, last, bank counts, journal, slayer), runPlan calls it. New lib/plan-equiv.ts, tools/plan-equiv.ts, test/lib/plan-equiv.test.ts. Base version via `git show <ref>:conductor/plans/X.ts` into git-ignored conductor/runs/plan-equiv/<sha>/X.ts. Structure: canonical(planParams(def)), each phase's name/onFail/maxFails/settle/obtains, plan name/description/needs/bankNeeds/kit/method/defaults/settle/requires keys. Behaviour: every phase when/until + plan requires/until/progress/needsUnless incl. whether each throws; function onFail on synthetic TaskResults. Corpus: (a) real states from every runs/_/_.ticks.ndjson.gz via readRecording; (b) variations: last ∈ {null} ∪ every phase × done/failed/stuck, runs ∈ {0,1,2}, quest tab none/started/done, dialog open/closed; (c) synthetic states from the plan source's literals (each item-name string in pack or worn; player on each {x,z,level} literal ± tolerance). Seeded RNG. ~+400 lines. Checks: bun test test/lib/plan.test.ts, test/lib/quest.test.ts, test/lib/plan-equiv.test.ts; oracle must flag a flipped when, a reordered phase, a param change, a dropped level; HEAD vs HEAD over all 102 plans = 0 differences. Risk medium-low (runner code imported by the live slayer-chaeldar process at start; mechanical extraction).
S2 Shared helpers + lint + docs (serial, after S1): plans/lib/view.ts, phases.ts, quest-plan.ts; lib/plan-lint.ts (PHASE_CALLS, alias-import rule); test/plans.test.ts (lint shared modules); new test/plans/helpers.test.ts (each builder vs a hand-written phase(...) by canonical(planParams); each view helper vs the original variant on mocked states); "Plan helpers" section in docs/plans.md. ~+350. Also test/tools/plan-view/source.test.ts.
S3-S14 (parallel after S2, disjoint files):

| slice                                                                                                                                                                                                                               | files                                                               | lines now -> expected | extra checks                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------ |
| S3 waterfall family                                                                                                                                                                                                                 | new plans/lib/waterfall.ts, waterfall-quest.ts, waterfall-armour.ts | 1,508 -> ~600         | replays from runs/conductor4 waterfall runs                                                                        |
| S4 delete dead plans                                                                                                                                                                                                                | see §4 + references                                                 | -~330                 | plans.test (method links)                                                                                          |
| S5 fremennik-trials                                                                                                                                                                                                                 | 1                                                                   | 1,255 -> ~650         | equiv only (box defaults level 0, ledger helpers)                                                                  |
| S6 tourist-trap, digsite                                                                                                                                                                                                            | 2                                                                   | 1,574 -> ~800         | digsite replays                                                                                                    |
| S7 grand-tree, dragon-slayer                                                                                                                                                                                                        | 2                                                                   | 1,414 -> ~700         | dragon-slayer replays                                                                                              |
| S8 troll-stronghold, biohazard                                                                                                                                                                                                      | 2                                                                   | 1,375 -> ~700         | test/lib/troll-stronghold.test.ts, test/plans/outcome-branches.test.ts (keep dadWon `.code` text in the plan file) |
| S9 shilo-village, nature-spirit, temple-of-ikov                                                                                                                                                                                     | 3                                                                   | 1,720 -> ~850         | equiv only                                                                                                         |
| S10 big-chompy-bird-hunting, plague-city, holy-grail                                                                                                                                                                                | 3                                                                   | 1,473 -> ~750         | holy-grail replays                                                                                                 |
| S11 ernest-the-chicken, elemental-workshop, prince-ali-rescue, dwarf-cannon, scorpion-catcher                                                                                                                                       | 5                                                                   | 1,998 -> ~1,000       | test/plans/elemental-workshop.test.ts, EW replays                                                                  |
| S12 priest-in-peril, witchs-house, death-plateau, merlins-crystal, murder-mystery, clock-tower                                                                                                                                      | 6                                                                   | 2,076 -> ~1,100       | outcome-branches (clock-tower); PiP, Merlin replays                                                                |
| S13 remaining 22 small quests (gertrudes-cat excluded)                                                                                                                                                                              | 22                                                                  | ~3,900 -> ~2,300      | test/plans/restless-ghost.test.ts, outcome-branches (monks-friend)                                                 |
| S14 non-quest plans (not slayer-*, not chop-burn's tested shape)                                                                                                                                                                    | ~40                                                                 | ~3,500 -> ~2,900      | test/lib/plan.test.ts (chop-burn), run-watchdog                                                                    |
| S4 before S14 (or drop deleted plans from S14's list).                                                                                                                                                                              |
| Deferred (behaviour changes): merging said/heard/near/lastIs onto v.said/v.within/v.lastDone; defineQuest migration; the v.inv-vs-v.held axe bug (roadmap.md:492); place() names for coordinates; any change to lib/slayer-plan.ts. |

## 4. Dead plans

Delete: fm-99 (superseded by fm-wc-99; refs roadmap.md:460,492,505, wiki/skills/firemaking.md); agility-52 (refs wiki/skills/agility.md:35, roadmap.md:471); chop-fletch (no refs); knight-thieve (superseded by knight-thieve-bankfood; refs methods.ts:311,315, wiki/training/thieving.md:48, learnings/thieving.md:58, roadmap.md:464-466); ranged-magic-chickens (no runs; methods.ts:661 note, wiki/training/* lines; keep conductor/saves/ranged-magic-chickens.json). Grep before deleting to confirm references; method-linked edits in wiki/world/methods.ts go in the same commit, then `bun run world`.
Keep: chop-burn (reference plan, tested), lost-city-law-rune, both waterfall plans (merged in S3).

## Conductor decisions

- Delete fm-99, agility-52, chop-fletch, knight-thieve, ranged-magic-chickens, editing their references in the same commit (grep first).
- Keep karamja-home, magic-blast-giants, herblore-finish, iron-bulk.
- Deferred items stay deferred.
- HOLD list (other agents are editing these right now; do not touch until the conductor messages you that they have landed): dragon-slayer, romeo-juliet, ernest-the-chicken, goblin-diplomacy, death-plateau, troll-stronghold, jungle-potion, eadgars-ruse, watchtower, ranged-prep, ranged-dragons, earth-runecraft*, any herb/herblore/druid plan, any flax/crafting plan, any slayer-* plan. Do everything else first; S7/S8/S11/S12 run without their held files and pick them up at the end.
