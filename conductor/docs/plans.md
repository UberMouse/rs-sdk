# Plans: composing catalog tasks

A plan runs several catalog tasks as one dispatch that loops: chop -> burn -> chop, fish -> cook ->
thieve, mine -> bank -> smelt -> smith, fight -> bank -> fight. `conductor/lib/plan.ts` says what a plan is,
`conductor/lib/plan/` runs it, `run-task.ts --plan` starts it. The task-runner
(`.claude/agents/task-runner.md`) writes plans as TypeScript and runs them unreviewed; the conductor promotes the
ones that worked into `conductor/plans/`. A plan stays small enough to read like data: a list of phases, each a
catalog task with params and a few pure predicates. Each phase is a whole `executeTask` run.

The open-ended tasks (combat, thieving) never end `done` on their own, so their phase needs an `until`: without one,
`thieving` that runs out of food fails the run on the low-HP guard.

## The model

A plan is an ordered list of **phases**. A phase is one catalog task with params, plus:

- `when(v)`: whether the phase may start. Default: always.
- `until(v)`: optional; ends the phase `done` early. Checked at every tick of the phase.
- `onFail`: what a `failed` or `stuck` phase means for the plan. Default the plan's `defaults.onFail`, else `'fail'`. A death always ends the plan, whatever this says.

The runner does what the engine does with steps, one level up:

1. Check each phase's `when` in order; the first that holds runs. None holds: the plan ends
   `failed` (`no phase applies (last: <phase> <status>: <reason>)`, the last part once a phase has
   run), and the plan log's `select` event shows what each phase's `when` and `until` answered
   and what they read off the view (`reads`, by phase: `{ "inv('Logs')": 0 }`; the plan's own
   `until`'s in `planReads`), the last phase run, and the inventory, free slots and known bank
   counts.
2. Run it as a normal `executeTask`: its own preflight, memory, guards, watchdog, step budget and
   leftover-modal close.
3. It ends `done` (by itself or by its `until`), or `failed` or `stuck` with `onFail` deciding
   `continue` or `retry`: the runner settles the world (below), then back to 1. A `failed` or
   `stuck` run: apply its `onFail`. It ends `error`: the plan ends `error` (a bug, not the world).

**The settle.** A task can end before the move or pickup it caused is published, so after a phase run
the plan goes on from, the runner reads states (at most `PHASE_SETTLE_READS`, 5) until two in a row
have the same idle signature (XP, inventory, position; HP is not part of it), then selects. The first
read is compared with the run's end state, so a boundary costs 1 to 5 ticks. It is on by default;
`definePlan({ settle: false })` turns it off for the plan and a phase's `settle` overrides the plan's
after that phase's runs. A `settle` log event (`phase`, `reads`, `changed`) is written when the settle
read more than once or saw a change. Under tick-end publishing (`BotWorldState.tickEnd`) there is none after a run
that ended `done` by itself in one of the tasks of `ENDS_SETTLED` (`lib/plan/settle.ts`: bank, shop, items, pick, pickup,
...), unless `settle` is `true`. The settle is skipped when the plan is ending (a `fail`
decision, a plan stop or `until`, a death, an error), when no `nextTick` was given, and when
`settle` is `false`.

**The way out of a bank.** No plan names it. The runner notes the first walk click of the phase run that follows a done
`bank` run, and hands it to that bank phase's next run as `walkOut`, which goes out in the same tick as the last bank
click (`lib/plan/walk-out.ts`). It holds while the same phase follows with the same params and walks. A miss (another
phase or params, or a first action that is neither a walk click nor a click near the tile) costs one wrong step, and the
phase must then follow twice before the tile is used again. Any walk click from that phase keeps the tile, so a phase
that picks its destination from state can be walked the wrong way for up to `RELEARN_AFTER` (10) trips. After a bank run
that ended done and sent the walk-out click, the settle leaves position out, so it does not wait for the bot to stop. A
plan's own `walkOut` is never replaced.

A phase's `when` is checked only at step 1, between phase runs, never during one: a phase without its own `until` keeps running past the level or count at which a later phase's `when` would hold. Put an `until` on an open-ended training phase when a later stage starts at a level. [v 2026-10-23 conductor3 local]

The plan's own `until` is likewise read between phase runs, and a banked count (`v.bank('Coins')`) only changes when a bank phase has opened the bank. `knight-coins` (until: bank Coins >= 100k) therefore ran 5 loops and ended at bank +165k: its thieving phase ends only when the food is gone, so the goal is seen at the next restock. A plan that must stop near a coin goal needs an `until` on the thieving phase (e.g. on carried plus banked coins), and a bank phase first that opens the bank, so coins banked before the run count (`knight-coins` `check-bank`). [v 2026-12-21 conductor4 local]

Choosing from state and not from a position in a list is what makes a plan resume: after a
restart, or a dispatch onto a half-full inventory, the first applicable phase is still the right
one.

A death is the exception: it ends the plan `failed` (`<phase>: died ...`) whatever the phase's
`onFail` and `maxFails` say, whether the death guard ended a phase run or a respawn is seen between
two runs.

The ordering rule that falls out is **consumers above producers**, so the inventory drains before
it refills.

## The API

```ts
// conductor/plans/chop-burn.ts (drafted as conductor/runs/<bot>/plans/chop-burn.ts)
import { definePlan, phase } from '@conductor/lib/plan';
import firemaking from '@conductor/tasks/firemaking';
import woodcutting from '@conductor/tasks/woodcutting';

export default definePlan({
    name: 'chop-burn',
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    phases: [
        phase(
            firemaking,
            { logs: 'Logs', area: { x: 3230, z: 3240, radius: 6 } },
            {
                when: v => v.full && v.inv('Logs') > 0,
            },
        ),
        phase(woodcutting, { tree: 'tree', onFull: 'stop', area: { x: 3195, z: 3220, radius: 12 } }),
    ],
});
```

- `phase(task, params, opts?)` takes the task's default export, so `params` is type-checked
  against `z.input<typeof task.params>`. `opts` is `PhaseOptions` (`lib/plan.ts`, each
field documented there), mostly `{ name?, when?, until?, onFail?, maxFails?, settle? }`; `name` defaults to the task's name and must be unique in the plan when a task appears
  twice (two bank phases).
- `definePlan({ name, description?, phases, until?, requires?, defaults?, settle?, needs?,
needsUnless?, bankNeeds?, kit?, method?, ... })` (every field is documented on `PlanDef` in `lib/plan.ts`). The plan's own `until(v)` ends the whole plan `done`. `requires` maps what the plan needs throughout to a predicate
  (`'combat level 5+'` above: the walk between the spots passes Giant spiders that attack lower
  levels): each is checked before every phase choice, and one that does not hold ends the plan
  `failed` with `plan requires <key>`. A `when` on every phase would refuse the same, but only as
  `no phase applies`. `combatAtLeast(n)` and `levelAtLeast(skill, n)` build such an entry to spread
  in: `requires: { ...combatAtLeast(5), ...levelAtLeast('smithing', 30) }`.
- `carry` (a phase option) lists item actions the phase's run does while it walks, at no ticks of their own: identifying
  herbs, a herb into water, a secondary into an unfinished potion, strings on bows, arrow parts. Build it with
  `cleaning()`, `mixes(pairs)` and `brewing(pairs)` of `tasks/herblore.ts` or `stringing(product, logs)` and
  `assembling(product)` of `tasks/fletching.ts`: `{ name: 'to-bank', carry: cleaning() }`. Any task that walks takes
  them (`actions/held-queue.ts`, stepped only by `walk/legs.ts` `awaitLeg`, so never while a door, a booth or an NPC is
  being reached: a use cancels that interaction). A `bank` phase works what is left standing before it opens the bank;
  another task leaves the rest in the pack, so keep a phase that works them for a walk that was too short. When the game
  takes nothing three times running the queue stops with a log line and the walk goes on, the items still held.
  Three recipe kinds go further than an instant item action: `cast` (High Alchemy: `alching(ids)`, and
  Superheat Item: `heatingIron()`, of `tasks/spell-items.ts`) is sent only where the walk's next click comes after the cast's delay (a cast does not
  stop a path already clicked) and no map square's edge comes in it (`castMeetsEdge`; learnings/walking.md); `make` (glassblowing: `blowing()` of
  `tasks/crafting.ts`) opens the menu and takes Make 10, which any walk click or held action cancels, so the queue
  holds its other actions while it runs and starts it again after a click; `drop` clears the product. Every walk clicks
  as far along its route as one leg goes (`legEnd`, `walk/plane.ts`), so few clicks land on a cast or a make.
  `mining` also sends a carried cast itself, on the run to the next rock.
- `defaults: { onFail?, maxFails? }` gives every phase that sets none of its own that `onFail` and
  `maxFails`; a phase's own option wins.
- A phase's params are parsed up front (see "Params up front" under the safety rails).
- `needs` (optional, with `needsUnless`) declares the items a plan expects held when it starts and does not
  fetch: `[{ item: 'Pot' }, { item: 'Nails', count: 12 }, { item: /pickaxe$/i, label: 'pickaxe' }]` (a name
  or pattern as `v.inv` takes; unlike `v.inv`, worn items count). Checked once at the start, before any phase: a short one ends the
  plan `failed` with `plan needs 1 Pot (held 0), 12 Nails (held 0)`, which is what a runner reads (`--list` lists
  tasks only, not plans; the RESULT's reason carries it). It is not `requires`, as the plan consumes the items. A plan is
  restart-safe and resumed mid-quest with some needs already used, so `needsUnless(v)` skips the check when it holds, e.g.
  `v => v.quest(ID) !== 'none'`. The `start` event lists the need labels.
- `lacks(v)` (optional) names what the plan is short of and no phase of it can fetch, each with where it comes from:
  checked before every phase choice, and any ends the plan `failed` with `plan needs <a>, <b>`. For a quest plan that a
  death set back: `needsUnless` skips its needs by then, and a `bank` phase names one missing item at a time.
- `bankNeeds` (optional, a `PlanNeed[]` as `needs`) declares the items a plan expects to find in the bank (gear a `bank`
  phase withdraws that nothing in the plan obtains), counted over the pack, what is worn and the bank. The bank is not
  known until a phase has opened it, so the plan checks it at the first selection after the bank has been seen open
  (its first bank phase), once, before any later phase is chosen: a short one ends the plan `failed` with
  `plan needs 1 Rune scimitar (held 0, bank 0)`. A plan that never opens the bank is never checked. `needsUnless` skips it
  too. An entry marked `optional: true` (what a whole run takes and a route should bank first: runes, potions) never ends
  the plan: short, it is one `warning` event and result `warnings` entry, `short for the whole run: ...`, and the plan goes
  on. Where an item can be bought from default shop stock, add the errand phase instead of declaring a need; a phase that
  gets or makes an item its params do not name says so with `obtains: ['Shears']` so `assumed-items` (plan-lint) is satisfied.
  A phase that takes an item only when it is there (armour worn if banked, one bow of several) says so with
  `optionalItems: ['Mithril platebody']`, and `assumed-items` asks for no declaration of it.
- A gathering phase's `area` holds every tile of a spot it holds any of (`tools/lib/area-spots.ts`, run over every
  promoted plan by `test/area-spots.test.ts`); a spot left partly outside on purpose is named on the phase with why:
  `leftOut: [{ site: 'fishing-spot:draynor-fishing:0', reason: 'dark wizards attack at the northern tiles' }]`.
- `alerts` (optional, `Record<string, Predicate>`) says something loudly without ending the plan (a supply run dry): the
  first time a predicate holds, at a selection, its key is printed as `WARNING: ...`, emitted as a `warning` event and
  listed in the result's `warnings`, once a run.
- `ways` (optional) names the dangerous stretches its walks may go through (`lib/way.ts`: what hits, the prayer that stops
  it, the tiles, the Hitpoints). Every phase run then prays through them, in or out, eats up on the run before them, and
  stops at the gate to eat only under the least Hitpoints. The Slayer plans take theirs from the spots' `way`.
- Teleports on walks are the route's to allow: `spells: true` on a route lets every walk of every leg and prep cast a
  spellbook teleport whose runes the pack holds and that saves 40 run ticks or more. Without them it goes by the nearest bank
  for the runes of that one cast, when that saves 50 all told and there is a free slot for each (`fetchWay` in
  `actions/walk/hops.ts`): all of them or none, and what the cast did not spend goes back (`fetchHop`). A plan run by itself walks. What refuses:
    - a leg's, a plan's or a phase's `spells: false`: quest steps that leaving undoes, a walk back to a dropped pile, a plan that
      counts its own casts. In doubt refuse, and open it once a cast there has been played;
    - the walker itself: an item in the pack that a teleport destroys, the Wilderness above level 20, a fight under way;
    - a leg's `spells: { keep: [forHerblore] }`: the runes a later leg casts, computed from that leg's own needs
      (`plans/lib/ironman.ts`). A walk casts only while pack and bank hold that much after it; with no bank record the pack alone
      counts.

    A phase param `spells: true` and the `teleport` task are the plan's own casts: no refusal and no `keep` holds them back, and
    the walk goes on foot without the runes. Bank phases of a plan keep `TELEPORT_KIT` (`lib/teleport-kit.ts`) or take the banked
    runes along (`takeRunes`, `runeKit` in `plans/lib/rune-kit.ts`), except before a stretch they must not be carried into (a tomb
    that refuses runes, the Wilderness, where a death drops them). `test/route-casts.test.ts` lists every cast of the route.

- `kit` (optional, the same entries as `needs`) declares the tools and coins the plan's tasks refuse to start
  without: `[{ item: /^(bronze|iron|steel|black|mithril) axe$/i, label: 'axe' }, { item: 'Knife' }, { item: 'Coins', count: 200 }]`.
  Resolved at the start, before `needs` and the first phase: when one is held short of its count (pack plus worn)
  the runner runs the `bank` task (nearest bank, its `kit` param) as a phase run named `kit` (in the events and
  the recent runs, not in the phase summaries), which withdraws what is missing, depositing other pack items one
  name at a time to make room (never a kit item or a `needs` item), and then reads the state again for `needs`. A
  bank without it ends the plan `failed` with `plan kit: operate: kit: bank holds 0 <pattern>, need 1 more (held 0)`.
  A kit held at the start runs nothing; it is not re-checked mid-run (a tool lost later is the plan's phases'
  to fetch). A kit entry is satisfied by the pack or worn, but `bank` deposits only the pack: a worn pickaxe stays worn,
  so a kit asking the bank for an Adamant pickaxe fails while one is equipped (unequip it first). [v 2026-12-21 conductor4 local]
  A `bank` phase's `depositAllExcept` keeps the pack's kit items implicitly, so `depositAllExcept: []`
  keeps the axe, knife and coins. No kit is implied: a plan that needs no knife declares none, or it would cost a
  pack slot. A name in the list has no number: a pack an earlier leg filled with it stays full, and the plan ends or goes
  round for good. `few` (`plans/lib/few.ts`) banks all of what is too much and fetches the right number back; food is left out of the
  list and taken as `meals(n)`, of any kind (`plans/lib/meals.ts`); a quest's item with an ordinary one's name (a sheep's
  Bones) is left out and withdrawn by `ids`. What a leg needs of food is told in the Hitpoints it heals, the measure its
  steps count in: `lacks` with `foodShort`, not a number of pieces in `bankNeeds`. A fight takes its prayers from
  `prayersNow` (`lib/attack-prayers.ts`): `combat` refuses one the level or the last point is missing for, and the second refusal
  ends the plan where the bot stands; so look at the points, with an altar on the way, before going in. `planWarnings` (`lib/plan-warnings.ts`) warns `kit-assumed` for a phase whose task needs a tool (axe, pickaxe,
  knife, tinderbox, hammer, coins to buy) that no `kit`/`needs` entry or earlier phase (a bank withdraw, pickup or
  shop purchase) obtains (nor a phase anywhere that earns coins, nor a bank phase anywhere that withdraws a tool
  `bankNeeds` names); `unsupplied-item` for a skilling product (burnt/cooked/raw food, logs, ore, bars...)
  a phase uses as an input or the plan source waits on (`has(v, 'Burnt meat')`, never tested as missing) that no
  phase obtains and no `needs`/`bankNeeds`/`kit`/`obtains` names (lib/plan-supply.ts); `weapon-vs-style` for a
  combat phase whose weapon, ammo or kit weapon cannot train its `skill` (Ranged without weapon and ammo, bolts
  from a bow, a thrown weapon for a melee skill); `conductor/test/plans.test.ts` prints the promoted plans' warnings and fails only
  on a plan that declares a kit and still warns `kit-assumed`, and on a plan a route runs that warns `kit-assumed` or
  `assumed-items`.
- `method` (optional) is the id of the training method the plan runs, a record of
  `wiki/world/methods.ts` whose `plans` lists this plan back. `conductor/test/plans.test.ts` fails
  when the two disagree either way (a method world.json lacks, or one that doesn't list the plan; a
  method listing a plan that isn't promoted or names another method) and prints the promoted plans
  with no `method` as a to-do list. `stats.ts <bot> --methods` sets each method's plan runs beside
  its floor at the levels each run started on. A plan names a method only when its whole run IS
  that method's cycle: one that does more (the former iron-bulk mined, then smelted and smithed) names none, as
  its whole-run XP/hr measures another activity.

### The view (`v`)

Predicates get one read-only view and must be pure: no I/O, no clock, no state of their own. That
keeps every phase choice re-derivable from a run's recorded states.

| Member                                            | Meaning                                                                                                                                                                                                                                                                    |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v.state`                                         | the current `BotWorldState`, for anything below not covering it                                                                                                                                                                                                            |
| `v.inv(item)`                                     | inventory count; `item` is an exact name (case-insensitive) or a RegExp                                                                                                                                                                                                    |
| `v.full` / `v.free`                               | every slot used / free slots                                                                                                                                                                                                                                               |
| `v.bank(item)`                                    | bank count as last seen open during this plan; `undefined` before that                                                                                                                                                                                                     |
| `v.level(skill)`                                  | base level                                                                                                                                                                                                                                                                 |
| `v.hp`                                            | `{ current, max }`                                                                                                                                                                                                                                                         |
| `v.quest(id)`                                     | `'none'`, `'started'` or `'done'` from the quest tab (see below)                                                                                                                                                                                                           |
| `v.questDone(id)`                                 | the quest tab shows the quest green                                                                                                                                                                                                                                        |
| `v.runs(phase)`                                   | how often that phase was tried in this plan, failed runs too: for a bound on the tries, or for what is asked for once                                                                                                                                                      |
| `v.timesDone(phase)`                              | how often that phase ended `done` (`did(name)` in quest-steps): for "was it done?". The lint refuses `v.runs(x) > 0` and `ran(x).some` of a phase that is tried again after a failure                                                                                      |
| `v.last`                                          | the previous phase's `{ phase, status, reason, code?, endedBy? }`, or `null`; branch on `code` (an outcome the task declares, see `--list <task>`), never on `reason` text                                                                                                 |
| `v.x` / `v.z`                                     | the player's tile; `v.floor` its level (0 the surface); 0 with no player                                                                                                                                                                                                   |
| `v.within(spot)`                                  | at `spot` (`{ x, z, radius?, tolerance?, level? }`, an `area` or `at` param), Chebyshev; with neither `radius` nor `tolerance`, the exact tile                                                                                                                             |
| `v.held(item)`                                    | count in the pack plus worn; `v.worn(item)` worn only (`v.inv` is the pack only)                                                                                                                                                                                           |
| `v.npcs(name, within?)` / `v.locs(...)`           | nearby NPCs / locs of that name, at most `within` tiles away                                                                                                                                                                                                               |
| `v.ground(item, within?)`                         | ground piles of that name (piles, not the items stacked in them)                                                                                                                                                                                                           |
| `v.said(pattern, sinceTicks?)`                    | a recent dialog line or page, the open dialog or a game message matches; `sinceTicks` filters the recent pages and messages, never the open dialog                                                                                                                         |
| `v.lastDone(...names)` / `v.lastFailed(...names)` | the previous run ended `done` / `failed` or `stuck`, as one of `names` when given; an unknown name throws                                                                                                                                                                  |
| `v.combatLevel` / `v.coins`                       | the player's combat level; Coins in the pack                                                                                                                                                                                                                               |
| `v.questStarted(id)`                              | the quest tab shows the quest yellow                                                                                                                                                                                                                                       |
| `v.purse`                                         | the coins the route asks the plan to mind: `{ need, keep, ahead }`, its own leg's and the later legs' up to the next earner; 0 and 0 outside a route. `ahead` is all that the leg and the open legs after it may still take, unknown outside a route: coins over it are worth no pickup (lib/pack-worth.ts). Read it through `spendable(v)` and `owedCoins(v, cost)` (`lib/purse.ts`)                                                    |
| `v.slayer`                                        | the Slayer task as the game last said it in a state this plan run read: `{ name, key, count, left }` (`key` is the name lower-cased, `'hill giants'`), `null` once it said there is none (completion message, or the gem), `undefined` before it said anything (see below) |

`v.quest` and `v.questDone` take the id of `conductor/lib/quests.ts` (the content's `questlist:` name:
`imp`, `runemysteries`, `priest`, `fortress`, ...; an unknown id throws). Quest varps are not sent to the
client, so progress comes from the quest tab: the server colours each entry red, yellow or green at login
and on every progress change, and the client state carries those colours (`state.questTab`). That is three
states, not the stage number: a phase that needs the exact stage still chooses from the inventory and the
previous phase, and uses `questDone` for its `until`. A state with no quest tab (a client that predates it,
or before the login script ran) reads `'none'`, so `questDone` is false until the tab is seen; a quest plan
declares `requires: { ...QUEST_TAB_REQUIRED }` (from `lib/quests`) so it fails fast with a reason instead of
looping on such a state.

`v.bank` exists because "smelt once enough ore is banked" needs it and the state only shows the bank
while it is open: the runner keeps the last bank contents it saw in any phase. The client lists the bank
empty for the one tick before it reports it closed, so a single empty tick after a listed one is ignored
(two in a row are taken as an emptied bank). A bank emptied by a final withdraw-all and closed on the very
next tick therefore reads as its pre-withdraw contents until it is next opened.

`v.timesDone` gives one-shot steps without a program counter: `when: v => v.timesDone('withdraw') === 0` is
today's chain step "withdraw first". A one-shot chain ends through the plan's `until` (e.g.
`until: v => v.timesDone('burn') > 0`), since running out of applicable phases is a failure.

`runs()` and `timesDone()` counts are per run-task process and reset when the run is restarted, so a one-shot buy or withdraw phase gated on them fires again after a restart. Gate it on held state instead (coins, items held or banked); the former `tools-food` gated its axe purchase on Coins >= 200. [v 2026-10-23 conductor3 local]

### `onFail`

`'fail' | 'continue' | 'retry' | (r: TaskResult) => 'fail' | 'continue' | 'retry'`

`'continue'` goes back to selection with that phase skipped for the next selection, so a fallback
phase below it gets the turn. A phase that fails `continue` this many times in a row (`maxFails`,
default `defaults.maxFails`, else 3) fails the plan. A preflight refusal is a `failed` phase like
any other: preflight is never used as an implicit `when`, so a missing tinderbox fails loudly
rather than leaving the plan chopping forever. The same phase refused with the same reason twice in a
row (nothing in between fixed it) fails the plan at once, `<phase> refused at preflight twice in a row:
<reason>`, whatever `onFail` and `maxFails` say (`ranged-dragons` retried "no prayer points left" 10 times).

A phase that fails `continue` with no fallback phase whose `when` holds leaves nothing to select, so the plan ends `failed` with `no phase applies` after that one failure; give a `continue` phase a fallback (a restock, a travel phase). [v 2026-10-23 conductor3 local]

`'retry'` leaves the phase eligible at once, so it is the one to use for a slip-prone action (a rock
climb, a key pickup) that should simply be tried again: its failure stays out of the idle rail, and
`maxFails` consecutive failures fail the plan (`<phase> failed N times in a row: <reason>`), under
`'continue'` and `'retry'` alike. Only the phase's own success clears its count, so two phases that fail in turn end the
plan at the first one's limit. `maxFails` is not only for `'continue'`, but without an `onFail` it does nothing: the first
failure ends the plan. The plan lint refuses that. A phase meant to stop at its first failure says
`onFail: 'fail'` (`once` in quest-steps) and has its reason in `ONE_TRY` (`tools/lib/plan-lint.ts`): a fight whose `when` does
not look at food, Hitpoints and gear again, or a try that costs hundreds of ticks to fail again.
What the tries of a plan that a route plays cost at most is in `TRIES_DECIDED`; a route that takes up one of `TRIES_OFF_ROUTE`
needs its tries priced first. `lib/on-fail.ts` has the two in between: `retryUnhurt` (a fight: not after a try that ended low on
Hitpoints) and `retryStocked` (a shop: not at an empty shelf).

One failure is no count against a phase: a wait for a target that ran out with other players in view (the reason ends
`; other players were there`, `OTHERS_THERE` in `lib/lost.ts`; `combat`, `pickup` and `thieving` say it). Where it would
count towards the plan's end the phase is tried again, until `LOST_GIVE_UP_TICKS` (500) have passed since the first such
failure with no XP between. XP does not extend it for ever, as in a crowd a fault of the bot's own ends the same way: past
10 such retries and 1,500 ticks, both, since the last real gain they count (`CROWDED_RETRIES`, `CROWDED_TICKS` in
`lib/plan/rails.ts`). A real gain is 100 XP per level of the skill, over one run or several. A phase that `'continue'`s is left alone, as it has somewhere else to go. So
`respawnWaitTicks` and `maxWaitTicks` need no slack for rivals.

A phase with `lone: true` works on something the server has one of, or a few (a quest's boss, a pipe one player at a time
uses, a herb patch searched empty), so another player may have it. A run that got nowhere (failed with no code of its own,
or ended by its `until`, with no XP and the plan's `progress` unmoved) is no strike and not idle: after 2 ticks the plan
chooses again. That goes on for `LONE_WAIT_TICKS` (1,500) while another player was in view in the last
`LONE_RESPAWN_TICKS` (200), and for those 200 with nobody about, enough for a 100-tick respawn. Then the plan ends
`repeat-fail`: `<phase>: other players had it for N ticks (last: ...)`, or `it was gone for N ticks`. XP, progress, or 100
ticks of other phases start the wait anew, but such runs end the plan at `LONE_TOTAL_TICKS` (3,000) since the plan's
`progress` last changed, by whichever phase. A combat run the server refused for 500 ticks ("Someone else is fighting that.") waits on in the same way. A
failure that does not name another player ("You need a key") lets the phases below go first when the phase `'continue'`s;
with none that applies, it is tried again. A `lone` `fight` of `questSteps` also gives `combat` its `lone`: it attacks a
target that only shows as busy, every 4 ticks. What the server does at each such place:
[`learnings/shared-quest-state.md`](../../learnings/shared-quest-state.md).

### The `wait` task

`wait` (`conductor/tasks/wait.ts`, params `ticks` 1 to 1500 and `orFail`, default false) waits that
many game ticks and sends nothing; the shared guards still act at every tick. It ends `done` when the
ticks run out (`failed` with `orFail`), or earlier through its phase's `until`: an NPC arriving, a
respawn. Use it in place of a pickup of a never-held item as a timer. Its task sets `TaskDef.waits`,
so a run its phase's `until` ended stays out of the idle rail (what it waited on may not be in the
idle signature); `DEFAULT_MAX_WAITS` (50, `RunPlanOptions.maxWaits`) consecutive `until`-ended
waits, of any phase, reset by any run that is not one, fail the plan: `<phase> waited N times in a
row with its until met each time` when every counted run was one phase, else `waited N times in a
row across <a, b> with their untils met each time`.

## The runner's safety rails

A plan RESULT the runner ended or refused itself carries a `code`: `plan-requires`, `plan-needs`, `plan-kit`
(prep gaps), `plan-idle` (ran out of work with the `until` unmet, or kept running and got nowhere), `no-phase`,
`repeat-fail` (`maxFails`), `preflight`, `under-attack`, `old-trade`, `died` and `no-gain` (`PlanDef.noGain`,
`lib/gain-watch.ts`). A branch reads the code, never the reason.

- **A trade left open by a killed run** is declined before the plan's first choice, in a phase run named `old-trade`: the
  server holds what the bot had offered outside its pack. The plan chooses once those goods are back; if the trade does not
  close or they do not come back it ends `failed` (`old-trade`), nothing chosen. The engine does the same before any task
  run's preflight (`actions/decline-trade.ts`).
- **Refused under attack.** A phase (or the kit fetch) the engine will not start because the bot is under attack is not
  a failure of it: the runner runs `disengage` (the end-of-run safety step as a task) as a phase run named
  `escape-attack` and chooses again. If nothing applies, the refused phase runs though its `when` no longer holds, but
  only when the escape did no more than walk: the same inventory, HP above the eat line, the same floor, within 32 tiles;
  else the plan ends `no-phase`. In `disengage` the bot stands and fights only until it has been below the eat line
  or an attacker has outlevelled it; from then on it keeps walking. The refused run counts for nothing (`v.runs`, `v.last`, `onFail`, the rails). After `MAX_ESCAPES` (3) for one phase
  with no run of it starting, or a bot left poisoned, the plan ends `failed` (`under-attack`). A plan needs no phase
  that only waits out a fight so the next one may start. A phase that ran and failed, leaving the bot under attack and
  below the eat line, counts as any failure does; the runner disengages (eating until above the line or out of food)
  before the next choice.
- **A flee that arrives under fire.** `travel` with `flee` ends `done` with the attacker still on the bot when it can pray
  against it; with no prayer it waits 15 ticks, walks back to its tile included, and fails. Either way the runner
  disengages before the next choice, at any HP, unless the next phase takes the fight. Shot at (ranged or magic) it does
  so at once; a melee attacker is first waited out behind the prayer. A fail there with only weak melee on the bot is an ordinary failure.
- **A full pack.** A run that fails with the code `pack-full` (combat's wanted loot, `pickup`, `pick`, a `shop` run that
  traded nothing), or a `talk` or `interact` whose script said there is no room, has one slot freed in a phase run named
  `free-slot` and runs again, whatever its `when` says by then. A `talk` or `interact` (without `use`) for an item its
  `until` or `obtains` names and the bot lacks gets the slot before it starts: with a full pack a script may drop the item
  or give nothing. What goes, in order (`spareSlot` in lib/plan/room.ts): what is worth nothing to the route
  any more (`junk` in lib/pack-worth.ts: an empty Vial or Jug, Ashes when the bank alone has one for each Tarromin leaf), a bite of the weakest food of the
  account's stock or of food a phase eats (never the last one, nor Death Plateau's Trout), bones, then the plan's `expendable` items. Junk and bones the
  plan names in any param, predicate, need or `obtains` stay, as does food it names that no phase eats. Nothing else is
  ever given up, and a stack is never dropped. Once: a phase still short after it, or with nothing to give up, ends as it did and `onFail` decides. The
  run that found the pack full is in the phase's summary, but `v.last` and the rails do not see it. Combat whose `loot`
  names an item its `until`, `obtains` or the plan's needs do makes room by itself (`lootMakeRoom` `eat`, or `fail`
  without `food`); set `lootMakeRoom` only for something else. A step that needs several slots still needs a phase.
- **No progress.** A phase run is idle when it ends with total XP, inventory and position as they
  were when it started, or in an end state another phase run already reached since XP last rose (a
  plan's `progress`, when it has one, is part of that state, so a stocking loop that gains no XP and
  keeps returning to the same places is not idle while its count climbs); 3
  idle phases in a row (`maxIdlePhases` changes it) end the plan; a phase re-chosen that ends `done` at once, in the state it
  started in, right after it ended `done`, ends it at the first repeat. When every idle run ended
  `done` the phases ran out of work (`nothing left to do: <names> done (<last reason>)`): that is
  `done` for a plan without an `until` and `failed` (`; plan until not met`) for one with an `until`
  that does not hold (one that holds by then ends it `done`, `plan until met`). Any idle run that
  ended failed or stuck is a real stall: `failed` (`phases make no progress (...): <names>`). It catches two
  phases handing the turn back and forth (woodcutting `onFull: 'stop'` on an inventory full of
  something else ends at once; so does a consumer with nothing to consume), and two that undo each
  other (deposit then withdraw, walk there then back), each changing the state but the plan going
  nowhere.
  Two kinds of run do not count toward it: a failure that `onFail: 'retry'` retried, and a run of a
  `waits` task (the `wait` task) that its phase's `until` ended. They are bounded instead by
  `maxFails` and by `DEFAULT_MAX_WAITS` consecutive `until`-ended waits, of any phase.
- **A leftover combat flag.** Before a plan ends `plan-idle` or `no-phase` with the client's combat flag up and nothing
  attacking, the runner waits for the flag to drop (at most `COMBAT_FLAG_TICKS`; a `flag-wait` log event) and chooses
  again, once per XP gain. A plan's `inCombat` (`plans/lib/view.ts`) does not read the flag alone, and the plan lint
  refuses one that does; task steps still may.
- **Done with no progress.** The same phase ending `done` 8 times in a row (`DEFAULT_MAX_NO_PROGRESS_DONES`,
  option `maxNoProgressDones`), each leaving XP, position, non-Coins inventory and the quest tab unchanged, ends
  the plan `stuck`: `<phase> ended done N times in a row with no progress (last: <reason>)`. It catches a phase
  that "succeeds" without effect while Coins change each pass (the idle rail reads that as progress). A failed
  or retried run resets it; `until`-ended waits and looks neither count nor reset it.
- **Params up front.** Every phase's params are parsed against its task's schema before the plan
  acts, so a typo fails the plan in the first second, not after an hour of the first phase. A key the task's
  schema does not have ends the plan `error` at load, naming the phase and the key; there are no aliases for old names.
- **Done-at-once twice ends the plan.** A phase that ends done at once (no change), twice in a row from the same start state, ends the plan (see the idle rail above). Split a repeated action into distinct phases (`manhole-open`/`manhole-down`, `cell-door-a`/`-b`), vary the start tile of a retry, or give the phase an `until` on the position change. [v 2026-10-24 questw7 local]
- **Stale view after a cast, jump or pickup.** The next phase selection can read the pre-action inventory or loc view and re-pick the same phase (a spell cast wastes a 25-tick bloom; repeated jumps). Guard such a phase with `v.last` plus a short walking settle phase. An `items drop` of several named items fails preflight if one is absent: one phase per junk item. A `pickup` can fail "attacked while picking up" near monsters: two identical phases with `onFail: 'continue'`. [v 2026-10-24 questw1 local] A new plan gets the between-phase settle and `v.lastDone`/`v.lastFailed` instead of the `v.last` guard, and one phase with `onFail: 'retry'` instead of the two pickups.
- **A random-roll failure counts as idle.** A try that can fail without changing anything (a skill roll such as replacing a railing: no XP, same inventory and position) is an idle phase run, and 3 in a row end the plan. Follow each failure with a short `travel` nudge phase to a fresh tile (picked e.g. by `hp % 7`), so the state changes. [v 2026-10-24 questw7 local] A new plan uses `onFail: 'retry'` on the try instead, which stays out of the idle rail; `maxFails` (default 3) still ends the plan after that many failures in a row, so a roll that fails often needs a larger `maxFails`.
- **Dialog scenes that close and reopen count as idle.** A scene whose pages close and reopen between pages (an arrest, the King below the tree, a cutscene) shows the rail repeated no-change phases and ends the plan. Pair `talk continue` gap phases that alternate on the game tick, so the state differs between runs, and key a post-cutscene wait on the dialog tick of a line of the scene (Grand Tree: "headache", < 80 ticks). [v 2026-10-31 questw6 local] A new plan keys on `v.said(pattern, sinceTicks)` and puts the wait in a `wait` phase.
- **Quest-plan gotchas (Troll Stronghold proof).** (1) Position and inventory lag the end of an `interact` (it ends on "the loc is gone" before the bot moves): a gate on the new position or item needs "`v.last` was X and done" as an alternative, or the idle rail ends the plan. (2) Slip-prone obstacles (rock climbs at low Agility fail about 22%, a key pickup) get a `-b` duplicate phase with `onFail: 'continue'`; the default `onFail` ends the plan and `maxFails` alone does not retry. (3) A plain `talk continue` phase swallows a whole fight's dialog: gate a fight's end-of-fight dialog on the fight's `v.runs` count. (4) A `prayer` off phase must sit first in phase order or later phases pre-empt it; `combat` with `keepPrayersOn` leaves prayers on after the fight so one `prayer` phase can cover fight, pickup and stairs. (5) `interact` `at` needs tolerance >= 1. [v 2026-10-31 questw2 local] A new plan uses `v.x`/`v.z`/`v.within` and the settle (which waits for the move to be published) for (1), and `onFail: 'retry'` on one phase for (2).
- **Quest-plan gotchas (Witch's House, Demon Slayer proofs).** (1) An `interact` `at` within x/z tolerance on the wrong level never walks: give it `level` explicitly (the Varrock kitchen sink after Captain Rovin on level 2). (2) Combat's low-HP eat picks food by what it heals against the HP missing, kebabs last (`lib/food.ts`). (3) `wear` reports done if the bot only moved: gate on the item leaving the pack. (4) `combat` against a multi-form NPC reports failed after each form dies (it waits for the same name): `onFail: 'continue'`. [v 2026-11-01 questw4 local]
- **Timed waits (Big Chompy Bird Hunting proof).** A pickup-based timed wait must name an item never held (that plan uses Cannonball): one naming a held item finishes at once. A wait that always "fails" by design needs a large `maxFails`. [v 2026-11-01 questw3 local] A new plan uses the `wait` task with an `until`.
- **Quest-plan gotchas (Shilo Village proof).** (1) A spot the walker treats as disconnected (the waterfall exit bank (2928,2947)) needs a `travel` waypoint first ((2921,2997)). (2) Random-fail crossings that drop the bot on a bank with no route back need fallback phases, not just a `-b` duplicate. (3) Hostile mobs that block `interact` ("in combat ... handle the attacker first") need a capped `combat` phase ahead of it. [v 2026-11-01 questw5 local]

- **Way out at a stop.** A plan that would end `done` (an `--until` stop, its `until`) or `no-gain` while the bot is in a fight first runs the phase whose `atStop` holds, whatever its `when` says, for at most `WAY_OUT_TICKS` (500); the fight is not waited out first. The Slayer plan's `flee` declares it for a `toll` spot's zone. A bot low on HP with no food goes straight to the epilogue, as does a signal.
- **End-of-run epilogue.** A plan (or plain task) that ends, whatever its status (`done` included), while the bot is under attack, poisoned or standing where it may be attacked gets `lib/epilogue.ts` from run-task before the process exits, since the low-HP and death guards stop with the run. "May be attacked" (`lib/exposure.ts`) is: within reach of a monster that attacks on sight, near where an NPC attacked during the run, or in the Wilderness. Such a bot, when nothing takes it over (every plain and plan run, a signal, a route's end, a leg that did not end `done`), is **logged out** once it has had no hit for 16 ticks (`ended: 'logged out'`: its client exits and is started again with the next run); meanwhile it is walked clear and holds no fight there. After a `done` route leg with a next one there is no logout. For at most 60 s (20 s, `SIGNAL_EPILOGUE_TICKS` = 50 ticks, for a `done` route leg), plus up to 21 ticks for a logout the server still refuses (a killed run 32 more beside a foe, while it holds food or the next press is in sight), each pass: turn on the protection prayer against what is hitting it (Prayer level and points allowing; off again once safe); eat while HP is under the eat line, or under the run's `eatBelow` while hit; teleport (lumbridge/varrock/falador/camelot, if the Magic level and runes are held) when HP is low with no food, or fell by 15% of max or more after a walk leg; hold and defend when the only foe is the bot's own fight target and HP is above the eat line; else walk away from the attacker (toward the last tile the bot stood out of combat when that lies away from the fight, else directly away; never deeper into the Wilderness), ending the legs early once HP falls with the fight still on, then walk for the nearest bank, across floors, while still hit (also when low on HP). A leg is walked only where the ground pathfinder has a route, and breaks off when an eat is due. With no way to the bank it stands and defends. A run still hit with food held goes on up to as long again. With auto-retaliate off standing would not defend, so it teleports at once if it can and otherwise keeps walking (`retaliate off` among the actions). A poisoned bot (`lib/poison.ts`: the poison message, with no antipoison drunk or death since) gets it whatever its HP and food: it drinks a held antipoison and eats while HP is low; with neither food nor antipoison it walks to a bank within 60 tiles (teleporting nearer if need be), deposits what a full pack needs, and withdraws them; still poisoned at the end, it reports `poisoned`. It never attacks, does nothing when the bot is neither under attack nor poisoned (nor, to be left, exposed), and is skipped for a vanished client or a taken-over bot. Between legs it is also skipped, under attack or not, for a result with `holdsDialog: true` (a `done` run, or a plan that ended `done` with its last phase run, having ended holding its dialog open for the next phase, as combat's `stopOnDialog` does): any eat, walk or click would close or answer that dialog. A bot to be left holding one is first watched for 8 ticks (`HELD_DIALOG_WATCH_TICKS`): the dialog stays open unless it closes, a new hit lands, the bot is poisoned or the spot is one it may be attacked in, and only then does the epilogue run. The RESULT keeps the run's status, reason, `durationMs` and XP (these exclude the epilogue) and gains `epilogue: {actions, ended, cutShort?, hpBefore, hpAfter, maxHp, inCombat, ticks}`; the final `hp`/`inCombat`/`finalPos` are re-read after it. The NDJSON `result` event is written before the epilogue runs; the epilogue is in the RESULT line and a separate `epilogue` log event. `ended` is one of: `safe` (not under attack and no hit for `RECENT_HIT_TICKS` (10) at the last state read; a chaser outside attack reach that has not hit yet counts; for a bot to be left, nothing near says it may be attacked there), `logged out`, `exposed` (out of combat where it may be attacked, and no logout took), `poisoned` (not under attack but still poisoned: no antipoison was drunk), `timeout` (still under attack when the budget ran out), `died` (the bot died during it, or earlier in the run: the state shown is a respawn), `no player in state`, `out of time` (cancelled past the budget plus grace), `cut short` (aborted by something else; the reason is in `cutShort`). A cut-short epilogue (including a driver that throws mid-epilogue) keeps the actions done so far and `hpBefore`. The epilogue also runs for `stopped` runs (an `--until` stop mid-fight) and holds or defends up to its budget, deliberately. The first SIGTERM/SIGHUP (not SIGINT) kills the run, runs the epilogue capped at 50 ticks plus the logout wait (103 in all beside a foe), prints the RESULT with the `epilogue` and exits 143/129; a signal during the run's own epilogue cuts it and runs that capped one in its place. All of it is under one wall (107 ticks at the measured tick length plus 5 s, at most 48 s, then 1 s to hand back: 49 s at 400 ms), which closes the driver if the game stops ticking; the process exits at most 5 s after the RESULT. A second signal prints the RESULT at once and exits. It cannot set auto-retaliate (no op). Ranged or fire attackers (Elvarg's dragonfire) are not solved by walking: eating or teleporting is the defence. [v 2026-10-31 local]
- **Predicate errors.** A `when` or `until` that throws ends the plan `error`, naming the phase.
- **Combat between phases.** `executeTask` refuses to start in combat. A stop or `until` that lands
  in a fight (the bot attacked, or still fighting its own target) ends the phase after the engine
  settles the fight (at most 100 ticks); any phase that does not end done after the stop or `until`
  fired (a guard failing in the settle is the common case) ends the plan failed, whatever `onFail` says. Combat that starts in the gap between phases goes through the next phase's `onFail` like any
  refusal. The fight is not settled when, at the stop or at any tick of the wait, the plan's next phase can start in it (`lib/plan/fight-on.ts`: chosen on the view
  the next selection will read, its task's `startInCombat` asked with its params; a `travel` or `teleport` also while nothing attacks the bot); what the wait prayed with goes to that run. But the wait stays when that phase is a
  `travel`, `teleport` or `disengage` and the bot, above the eat line, fights nothing but its own target (unless the ended phase was
  a `combat` with a `spell`: the bot no longer hits back; or the bow it wears has nothing left to shoot), and when it is a
  `prayer`, `drink` or `wait`. So give a phase that must follow a fight at once a task that can start in combat; no
  parameter asks for it. The predicates, `params` and `counts` are therefore read again at such an end, once a tick (`counts` without `diagnostics` and
  `tickMs`): keep them free of side effects. A task
  with `handsOver` leaves the fight whatever comes next; a plan that ends after such a hand-over is covered by run-task's
  epilogue (`lib/epilogue.ts`).
- **The Wilderness is opted in per phase.** A phase that ends in the Wilderness (`travel` or `interact`
  with `wilderness: true`) leaves the bot there, and the Wilderness guard ends any later phase that has not
  opted in too, so the phase that follows (the next `interact`, the `travel` out) sets `wilderness: true`
  as well; each opted-in phase needs its own `minFood` food at its start.
- **One controller connection for the whole plan**, so nothing can take the bot between phases.

## The watchdog

`run-task.ts --plan` starts the same checks in its own process (`lib/live-watchdog.ts`, every 60 s on the plan's log): a
finding prints its `WATCHDOG` line once, goes to the plan log as a `watchdog` event and into the RESULT's `watchdog`
array. It also prints the check-in `DIGEST <bot>` block (as `--digest-every` below) every 10 game-minutes of the run's own
stdout (`run-task.ts --digest-every <game-min>` changes it, 0 turns it off), so a runner needs no second process. The
external tool below is for what needs another process: waking an agent mid-run (`--exit-on-finding`) and a crash of the run's
own process. A `--watch` run keeps a pidfile `conductor/runs/<bot>/.watchdog-<name>.pid` (`--as <name>`, default `default`) and
`watchdog.ts --stop <bot> [--as <name>]` signals only the pid that file names; never `pkill -f` a watchdog.

`bun conductor/tools/watchdog.ts <bot>... [--watch [--interval <s>] [--exit-on-finding]] [--ignore <signal>]...
[--since-last] [--json]` reads a live plan run's logs (read-only) and prints `WATCHDOG <bot> <signal> <plan>
<evidence>` for a run that is busy but not getting anywhere, nothing when healthy. Every line matches
`^WATCHDOG \S+ (loop|stall|idle|overrun|short-trip|unmeasured|detour|resting|lowrate|crowded|visible-not-taken|danger) \S+ .+$`. The signals (thresholds in `lib/run-watchdog.ts`;
a supervisor has six of its own: `login-note`, `login-refused`, `no-login`, `leg-barred` and `deaths-wait` (`real-run.md`), a route's `player-kill`, and `crashed`:
an error nobody caught ended the run, which starts again. Once an error, until a run has lasted 10 minutes):

- **loop**: the last phase runs repeat a cycle of at most 4 phases, 3 times over at least 2 minutes, with the
  plan's progress unmoved. The waterfall run's fish/bank loop fires at the third cycle.
  Or a round: in a plan with a `progress` of its own, 8 phase runs in a row over at least 500 ticks that each ended with
  a pack that phase had ended with before, the progress unchanged, whatever XP came in and in whatever order. Waits
  (`wait`, `hand-over`) and journal reads are left out. It is said once a round, and a restarted plan counts anew.
- **stall**: progress unmoved for 30 minutes; or, with no history needed, for 8 minutes while the running phase has
  run that long and gained XP only in skills that are not the goal's (`chicken` fighting while Thieving stands still).
  A phase with no XP at all is `idle`'s, not judged here. The 8-minute stall needs a goal with a measure that moves on
  the way: a goal skill, a banked goal item or a declared `progress`. A goal that is one event (`until: v =>
v.inv('Law rune') > 0`, a Slayer task done) reads the same until it is met, so a drop hunt gets only the 30-minute
  stall; plan-lint's `no-progress` warning asks such a plan to declare `progress` (kills, task left).
- **idle**: the running phase's task log shows the same step counts and XP for 6 minutes, or wrote nothing.
- **overrun**: the running phase has taken over 4x its longest earlier run (this plan run, or any plan log's
  runs of the same task and phase name) and at least 5 minutes, once there are 3 earlier runs: one quick run is luck,
  not a norm.
- **short-trip** (`lib/run-efficiency.ts`): the run progresses but wastefully. A gather phase ended with a full pack
  (`inventory full: N <items>` in its reason) twice running with hauls of at most 9 (under a third of the pack), and
  the trip around the second spent over twice its gather time elsewhere (walking to a hand-over or bank). A pack full
  of quest junk makes `priest-in-peril`'s essence loop do 3 ores a trip: flagged at the second trip. A chop-then-burn
  cycle at the spot has little overhead and is not flagged; a phase with no durations in its log is not judged.
  The same of a fighting plan: two trips running that took at least 6 food, brought half of it or more back uneaten and spent
  half their ticks or more on walking and banking, within one Slayer task. A leg that only travels makes no trips.
- **lowrate**, of a route leg or Slayer task (`lib/leg-pace.ts`): it has lost 600 ticks beyond 1.3 times what its expectation
  gives for the XP it made, walks, banking and earlier tries counted. The line has the real and the expected rate and where
  that figure is from: the kind's row in `lib/slayer/yield.ts` (the plan's average for a kind it swaps), or the middle one
  of the finished runs of the same route in `lib/leg-pace.json` (a leg of that name in another route is other work). Earlier tries
  count back to a loaded save, a login with less XP or a clock that went back. A quest or errand is held to its ticks as a whole. A Slayer leg is held as a whole too (13.6 XP a
  tick over all tasks and ways, 2,500 ticks lost). A slow stretch is said again at 4 and at 16 times that loss, and one that has won
  its limit back is over: the next is said by itself. On a leg no other signal judges the rate. And a `loop`,
  `stall`, `overrun` or `short-trip` it shows as is left out. At a third of the pace it comes some 1,100 ticks in, at half
  of it 1,800; under 1.3 times the expected time never.
- **unmeasured** (wakes nobody, it goes with the hourly reports): a leg or Slayer task has run 300 ticks and there is no figure to hold it to, so nobody would hear of it
  being slow. `tools/leg-pace.ts --list` names all such work; the same tool puts a finished run's figures in `leg-pace.json`.
- **lowrate**, of a plan by itself (`lib/run-rate.ts`): the plan names a `method` with a `measured` XP/h in wiki/world/methods.ts, and the
  running phase's XP/h in the method's skill (game ticks) stayed under 70% of it over two consecutive 5-game-minute
  windows. A phase that never gained the skill (bank, travel) is not rated. A method with no `measured` entry is not
  watched: seed one after a goal (`stats.ts --methods`).
- **crowded**: with `lowrate`, another player (the progress events' `players`, within 10 tiles) stood near the bot in at
  least half the samples of both windows. Says how many, never who: a finding is sent on,
  so it holds no player's name. The phase log has the names.
- **visible-not-taken** (`lib/loot-watch.ts`): a wanted ground item (combat's `loot` minus its `ammo`, a pickup
  phase's `items`) lay reachable within 1 tile of the bot for 20 ticks with none of its name entering the pack, and
  the bot not in combat. Read from the phase's `.ticks.ndjson.gz`, once per phase run, silent for a phase with no
  recording. Late live by tens of seconds: the recording is readable to within RECORDING_FLUSH_MS (5 s), but once read
  it is read again only after 32 KiB more compressed bytes (LOOT_REREAD_BYTES), and the watchdogs ask every 60 s.
- **danger** (`lib/danger-watch.ts`): the latest phase run's recording (running or ended) shows HP at or below 40% of
  max, no food in the pack (an item with an Eat option, `isFood` in `lib/interrupts.ts`), and the bot in combat,
  poisoned or with less HP than 10 ticks before, on 10 ticks of one episode (gaps up to 20 ticks tolerated; the episode
  ends after 20 ticks without danger, and it is reported only while still active). Names the latest HP, poison,
  position and tick count. An ended phase is judged too, but mostly not caught: the low-HP guard (`LOW_HP_FRACTION`
  0.5) ends a phase with no food above the 40% line, and only the run's wind-down is recorded after it, so it is found
  only if HP reached 40% for 10 ticks within that recording. Both watchdogs
  check it alone every 5 s besides their 60 s poll (and the live one at the run's end; `--json` has the 60 s poll only), so it alerts up to about 12 s
  after onset at 200 ms ticks (5 s recording flush, 10 ticks, 5 s): it cannot stop a fast kill, and the engine's low-HP
  guard is the defence. Poison is approximate: the game prints "You have been poisoned!" only on the not-poisoned to
  poisoned transition, so the signal assumes 100 ticks from it; strong poison lasts longer, and neither a cure nor the
  poison wearing off says so.
  Needs the phase's recording, so a plan run only.
- **resting** (`lib/rest-watch.ts`): the running phase has done nothing but stand on the low-HP guard for 200 ticks, out of any
  fight: with no food in the pack its HP come back a point a minute. Says its HP and how much food the bank holds. While it
  reports, that is no `detour` besides; a log gone silent is `idle` as ever.
- **detour** (`lib/detour.ts`, L2 of `docs/setup-quality.md`): the running `travel` or `bank` phase's leg, measured in
  game ticks (`tick` and `pos` on the phase-start and progress events), not wall time. The projection is the ticks
  spent plus the walker planner's estimate from where the bot stands (`lib/detour.ts`, at the bot's own levels
  and items). Flagged `over-route` when it passes 1.5x the estimate made at the start (plus 100 ticks), and `long`
  when it reaches 450 ticks (three game minutes) by itself on a leg the plan has already run (same task and
  destination as an earlier completed leg of the run; a first trip is setup, a repeat is the loop's cost): the route
  is the cost, so the plan's bank, spot or master is too far from where it works. The leg ends on arrival. XP on the way (an agility shortcut) is not work. A log from
  before the events carried ticks has no signal; with no estimate known only `long` applies, on the ticks spent. The estimate follows the bot's own levels, coins and objs.
  `tools/time-share.ts <bot>` runs it and the time share over finished plans' recordings.

**Time share.** A plan's RESULT carries `timeShare` (`work`, `travel`, `bank`, `idle` ticks, their `total` and `pct`;
`travelBound` when travel and bank are most of a plan of 300 ticks or more), each phase summary its `ticks` and
`timeShare`, and each phase-end its `ticks` (`lib/time-share.ts`). Work is a run that did its task's work; travel a
`travel` or `teleport` run; bank a `bank` or `shop` run and the kit fetch; idle a `wait`, a failed run that earned
nothing, and the ticks between phase runs. A plan naming its `method` is also held to the method's floor at the end:
`floorCheck` in the RESULT, a `warning` under 70% of it (`lib/floor-check.ts`).

**Progress** is a signature read at each selection, logged on the `select` event: `PlanDef.progress`
(`(v) => string | number`) when declared, else what the plan's `until` read (`planReads`). A signature not seen
at an earlier selection is a move, and so is XP in a skill the goal is a level of (`level('X')` in the reads, or a
`level`/`xp` stop). XP in other skills is not: a loop of XP-earning phases is still a loop. A quest plan declares
its stage (`questSteps` takes `flags`: the tab state and a tag per held stage item or condition; a hand-written one
like `waterfall-quest.ts` lists the quest items and place), as the quest varp is not published to the client. It sits on `select`, not `phase-end`, because
that is read from the settled state with no extra state read to put a replay out of step; the signature after a
phase run is the next select's. An old log with neither has no loop judgement unless its phase-ends carry XP.

`--exit-on-finding` (with `--watch`) is for an agent that cannot use Monitor: it prints the findings and an
evidence block (log paths, last phase runs, signatures) and exits 2, or exits 0 when every listed bot's run has ended with a result (or none appeared within 2 minutes), so a plain
background command wakes the agent. A run whose process died without a result, seen by this watcher (live to it, or its log written after the watcher started; a deliberate stop leaves the same log, so a run already dead at the first check is no run), is a crash: an `idle` line
(`process <pid> died without a result (last event <iso>)`, never ignorable) and exit 2. `--json` cannot be combined
with `--exit-on-finding` or `--since-last`. `--ignore` drops a signal judged a false alarm; `--since-last` skips a
finding another watcher reported in the last 10 minutes (seen-file `conductor/runs/<bot>/.watchdog-seen.json`).
`--digest-every <game-minutes>` (with `--exit-on-finding`) is the check-in for heuristics that miss new kinds of
waste: after that much game time with no finding (scaled by the log's `tickMs`), it prints `DIGEST <bot>` per live run
(the last 8 phase runs with duration, haul, XP and reason; the pack and free slots at the latest selection; time by
task over the window; XP per game-hour; progress) and exits 3. The reader judges whether it is the fastest way to the
goal and restarts the watcher.
Escalation: the runner's watchdog first, the conductor's (under Monitor) as the backstop.

**Host sleep.** A suspended VM stops the game and every timer, but the wall clock jumps on. A run's clock
(`lib/awake-clock.ts`: the driver's `now()` and the plan's between phases) leaves each sleep out, so `minutes:` stops,
durations and the overrun baseline count only time awake. run-task prints `run-task: the host slept <n>m ...` and writes a
`sleep` event to the plan and phase logs; the checks leave the slept time out of every span, and the external watcher
skips its first round after a wake.

**Verdicts and replay.** Whoever handles a `WATCHDOG` line journals the verdict: `bun conductor/tools/journal.ts alarm
<objective> --verdict real|false --field run=<plan run id> --field signal=<signal> --field why='<one line>'`.
`bun conductor/tools/watchdog-replay.ts <bot>... [--since <date>] [--until <date>] [--json]` re-runs the current checks
over finished plan logs, a check a minute as the live watchdog runs them, and prints each run's findings with their
verdict and a score per signal (runs fired in; judged real, false, not judged). Run it before and after changing a
threshold or a signal.

## Stops and the engine hooks

- `--until` applies to the plan: `minutes:` counts from the plan's start, `xp:` from the plan's
  starting XP. A plan stop ends the running phase and the plan `done`.
- Engine change: `ExecuteOptions.externalStop?: (s: BotWorldState) => string | null`, checked in
  `checkRun` beside the task's stops. The runner passes one closure that checks the plan stops and
  the phase's `until` and remembers which fired, so the engine needs no new result field to say why
  a phase stopped.
- Recording: when an external stop fires, the recording gets a `{ k: 'stop', tick, check, reason }`
  record: the stop fired on the `check`th externalStop call, on the state of `tick`. The replay
  gives the engine an externalStop that returns the recorded reason on that same call, so a phase
  cut short by `until` still replays to the same end without running past its recording.

## Results, logs and stats

- Each phase writes its own NDJSON log and `.ticks.ndjson.gz` recording as a task run does today,
  so `replay.ts` works per phase unchanged. Its header holds the params the task was given: computed ones worked out,
  with what the plan added (kit kept, loot, a bank's walk-out).
- The plan writes `conductor/runs/<bot>/<runId>-plan-<name>.ndjson`: the plan source path with the
  CLI's `pid` and Claude Code `session` (`source`), a `select` event per phase choice (the phase
  chosen, what each phase's `when` and `until` answered, the last phase run, inventory, free slots
  and known bank counts), each phase run's start (`phase-start`, naming its log) and end
  (`phase-end`, with the run's own `durationMs` and `xpGained`), and the plan's result. The plan viewer ([`plan-view.md`](plan-view.md)) reads it.
- The last stdout line stays `RESULT <json>`: a `TaskResult` with `task: "plan:<name>"`, the plan's
  totals (`xpGained`, `inventoryDelta`, `durationMs`, ...), `stepRuns` keyed by phase, and three
  extra fields: `phases`, one entry per phase `{ phase, task, runs, statuses, durationMs, xpGained,
lastReason }`, `recent`, the last 3 phase runs `{ phase, runId, logFile, status, reason }`, and
  `bankDelta`, the bank as last seen open less as first seen open (the bank changes only while
  open, so that is the plan's change to it; absent when the plan never saw the bank open).
  `run-task.ts` keeps the bank as last seen in `conductor/runs/<bot>/bank.json` (`lib/bank-record.ts`) and a route
  started next takes it instead of opening a bank first, if XP, pack and worn items are still as they were then.
  A plan that ends done after at least one phase reads `PLAN_SETTLE_TICKS` more states (`runPlan`'s optional
  `nextTick`) before building the result, so reward XP published after the `until` holds (a quest's lump)
  appears in the plan total but in no phase's `xpGained`.
  A route leg or prep with another run after it skips those reads (`runPlan`'s `handover`, set by `runRoute`) when its
  `until` already holds, so the next leg's first command goes out in the tick this one ends; late XP then counts in the
  next leg's total. A plan whose last phase is a `talk` or `interact` (a quest's hand-in) still reads them.
  The task-runner, the journal and `stats.ts` read it as they read any task's result; `params`
  holds each phase's task and parsed params (the same whether the plan ran or not), so `stats.ts`
  keys a plan as one method and its XP/hour compares with single tasks.
- `stats.ts <bot> --methods` reads a plan's whole runs per curated method (`method` above): the XP/hr
  of each skill the method trains over the plans' total run time, and beside it each run's floor at
  the base levels it started on (read from its first phase run's recording) and the best axe or
  pickaxe held at any of its phase runs' starts. The gap is the runs' XP over the XP their floors
  make in their hours (the floor printed is that, per hour); runs whose recording shows no start count
  in neither, and the report says how many. A `measured` entry for `wiki/world/methods.ts` is printed
  when every counted run started at the same levels and tool; otherwise a table of the runs, and
  `--since` narrowed to runs at one level gives one. A run that levels up trains above its start
  levels, so its floor understates.
- A plan killed by a signal (SIGINT, SIGTERM, SIGHUP) ends `error`, `killed by <signal>`, with its
  totals so far in the RESULT and the plan log, the cut phase run counted as `error`; so stats keeps
  its XP and runs although its phase runs (`partOf`) count only with `--phases`. A hard kill
  (SIGKILL, a crash) leaves the plan log without a result: stats then counts none of the plan, and
  its finished phase runs only with `--phases`.
- From the connection on every end sees to the bot first (`lib/live-run/kill.ts`): SIGTERM, SIGHUP, an error the
  run threw and one that nobody caught (a timer, a socket event, a promise nobody waits for) as well as its own. A SIGTERM or SIGHUP before that is kept until the run is connected (10 s at most), and
  nothing of the job is played. Not so SIGINT, which is out at once, a lost client or gateway (nothing to act through),
  and a route refused for its client's or gateway's settings, which never started.

## Quests

A quest is a story in a fixed order, and a plan has no notion of a stage: the quest tab shows only
none, started or done, and the client never sees the quest varp. A quest plan is written with
`questSteps` (`conductor/plans/lib/quest-steps.ts`): an ordered table of steps that compiles to the
phases a plan would hand-write, so `run-task.ts --plan`, the logs, the viewer and replay work as for
any plan. Each stage is a condition on what the world shows (held items, the floor, the position, the
dialog and message history, this run's phase runs), declared once on a `stage(...)` and ANDed into the
`when` of every step inside it. `conductor/plans/gertrudes-cat.ts` is a short worked example:

```ts
export default questSteps(ID, { // ID = 'fluffs', a key of QUESTS in lib/quests.ts
    name: 'gertrudes-cat',
    defaults: { onFail: 'retry', maxFails: 3 },
    steps: [
        stage(not(begun(ID)), mix('season', 'Doogle leaves', 'Raw sardine', SEASONED, `!${SEASONED}`), ...),
        stage(started(ID),
            talk('pay', who('^(Shilop|Wilough)$', [3217, 3432, 5]), [not(paid), MILK], { ch: [...] }),
            give('feed-milk', CAT, MILK, CAT_AT, [floor(1), paid, MILK]),
            // ...
        ),
    ],
});
```

**Steps.** A step is `kind(name, ...arguments, when?, options?)`; the kinds are the exported functions of
`quest-steps.ts` (`talk`, `use`, `mix`, `op`, `fight`, `go`, `get`, `buy`, `bank` and so on; `task` runs any catalog
task, `raw` takes a hand-written phase). `when` is a condition function, an item name (held), `'!name'` (not held) or a
list of those (all). An object in its place is the options: `if`, `until`, `settle`, `obtains`, `lone`, and at most one
of `skip: n` (go on; `n` failures end the plan), `retry: n` (try again at once), `retryUnhurt: n`, `once` (the first
failure ends the plan) and `bare`. Under a plan's `fails` a `fight` must say its own. A plain NPC, loc or item name in
a step is matched whole and regex-escaped; a leading `^` or a RegExp keeps a pattern. Spots are tuples
`[x, z, tolerance = 1, level?]`.

**Quest things in the bank.** A leg put off halfway has its pack banked by the next one, and most givers count the bank
too: they refuse a second one, and the plan asks for ever. `fromBank(begin, things, keep, when)` fetches each thing the
stage still wants, once a run: when the bank is known to hold it, or not yet looked into by a run that did not begin the quest.

**Room in the pack.** With a full pack a trade is refused, loot stays where it lies, and a script says "you take it" and gives
nothing. Neither `kit` nor `needs` counts slots, so a plan says once what it has yet to get:
`const room = roomFor({ ahead: [[slots, while], ...], keep })`. `room.steps(atBank)` goes after the steps that fetch from the
bank: whenever fewer slots are free than the rows that hold ask for, spare food (`food`, Swordfish unless the plan names more; `spare` stays) is dropped, else all but `keep` is banked.
`room.short` is for the ways out of where no bank is, and for steps that may not go on without room. `keep` names all the plan
needs later, or what a phase fetches again. `refitAll` is `refit` with the same care: done only when it holds what the bank has.

**Stages.** `stage(cond, ...steps)` puts `cond` in front of every step's `when` (outer stages first). A ledger is a stack
of one item with one dropped per finished step, so the count is the stage and a restart reads it back:
`const B = ledger('Bones'); B.at(5, ...steps)`, with `ask` and `tick` bound to the item. `rep(name, n, make)` repeats a
step under `name`, `name-b`, ... so a plan may run it twice in a row. `test/plans/quest-steps.test.ts` holds the
compiled phases against hand-written ones.

A death takes the pack, and the bank may have held one of a thing. `kitAgain(list, spec)` (`quest-steps.ts`) brings the kit
together again: each part says until when it is `due` and where the game gives it again (`from`: a `Shelf` of `lib/shelves.ts`, a
person, an errand of steps, or `never` with the reason). The plan spreads `steps(visit)` ahead of its own steps, `lacks` and
`missing` into its own and `needs` into `bankNeeds`. It banks what is neither kit nor `keep` when a slot is short, tells things of
one name apart by `ids`, and leaves the coins for all that is still to be paid (the shop task's `keepCoins`, at the server's prices).
An empty shelf is left for another shop, else waited for in the game until 3,000 ticks bring no piece; a leg back from waiting
logged out looks once. Then the plan ends naming the item and the reason.

A step with no evidence the game keeps (only the dialog history or this run's phase runs) is judged
again from scratch after a restart, so it must be harmless to repeat. `questSteps` puts the quest tab
among the plan's `requires` and ends the plan `done` when the tab shows the quest done.

**`observes` and the look cap.** A task marked `observes: true` only looks. Its runs do not become
`v.last`, leave `skip` and `prevDone` as they were, stay out of the idle rail and the `maxWaits`
count (one during which something changed clears the idle run). So
looks have a cap of their own: `maxIdlePhases` (3) in a row with no acting run between fail the
plan, `<phase> looked 3 times in a row with no acting run between`.

**In predicates.** `v.journalSays(id, pattern)` is true when the journal, as last seen open by the
plan run, matches, and `undefined` before it was seen; `v.journalAge(id)` is the number of acting
runs that ended since it was seen (0 right after a read), `undefined` before. Both throw on an
unknown quest id. Prefer `stageIs('grail', 'grail_finding_percival')` and `stageIn(quest, first, last)`
(`lib/quest-stage.ts`) to a pattern or an item count: they read the stage from the journal by the
generated map of every text it can print (`wiki/quest-facts/`), and hold only when every stage the
text fits is among those named. They are false while the journal is unread, so write steps on the
stages they are for, not on `not(stageIs(...))`, and open the plan with a `journal` phase whose
condition is `stageStale(quest, movers)`, `movers` being the phases that can move the stage.

**Computed params and counts.** `Phase.params` is raw params or a function `(v: PlanView) => params`, evaluated at the selection that
chose the phase; the task parses it when the phase starts, so a computed phase is checked by its tests, not by the plan's start-up
check (`planParams` shows it as `computed`). `Phase.counts: (result, view) => string[]` names counters to bump when a run of the phase
ends, whatever its status, and `v.count(name)` reads them: the plan's memory for what the runs of phases cannot say (a fight lost, a
task parked), instead of a one-tick `wait` phase per latch. Counters only grow: read "since" as one count above another.

**A spot other players hold.** `Phase.pace: view => PaceSpec` says what the phase's work at one spot should pay (the skill, the XP
and ticks of one kill, the target, the area). While the phase runs there the plan measures it, waits included, and
`v.outpaced(spec)` says when to leave: 600 ticks lost of the last 1,200 (what a reroll costs) with other players at the targets for
half of them, or 100 ticks without XP and every target taken, 200 if one now and then stood free (`lib/pace.ts`, where the thresholds are). It names
no monster and no server. What was measured is forgotten when the Slayer task changes, but that a spot was given up is kept for two
hours (wall clock), so the next task there is judged at once instead of being walked to; both survive a restart
(`runs/<bot>/pace.json`). The Slayer plans take another spot of the same task first (`bestSpot`; a slow one only if the kills left
cost more than the way), then a reroll if that beats the kills left; the reroll's log line has the tag `[slayer-crowded]`.

**Players at a spot far off.** `v.crowdAt(area)` says how many other players stood in an area over the last half hour, and how old the
last count is. It is there only on a server elsewhere, for the areas `tools/world-feed.ts` counts (`SLAYER_CROWD_AREAS`), and only while
the last count is under five minutes old (`lib/crowd-feed.ts`); otherwise it is undefined, and a plan must then decide as if it had not
asked. The Slayer plans read it before the walk alone: another room of the same monster (`bestSpot`), or a reroll, where the players
there cost `CROWD_MARGIN_TICKS` more than it (`sharedTaskTicks` in `slayer/yield.ts`: the spawns shared out evenly). Once a phase has
worked at the spot (`v.workedAt(spec)`) only `v.outpaced` counts. Another leg asks the same way: add its areas to those the program counts.

**The Slayer task** (`lib/slayer.ts`, `tasks/slayer-master.ts`). The client never sees the task varps, so the plan keeps a
memory of what the game says (the master's "Your new task is to kill N <Name>." page, the Enchanted gem's "assigned to kill
<name>; only N more to go", the "You've completed your task" message), fed every state a phase reads as the journals are.
A phase's params may be a function of the view (`phase(task, v => ({...}), opts)`), so one `fight` phase serves every task: it reads
the spot from `v.slayer?.key`, the melee skill from the levels (Attack to 99, then Strength, then Defence) and the protection prayer
from the monster's attack style, with `stopOnTaskComplete` ending the run on the completion message and `until: v => v.slayer === null` behind it; a `requires` entry that tests the key against the supported list ends the
plan on an assignment it has no phase for. Only lines said after the plan's first state count, so a plan started mid-task reads
`v.slayer === undefined` and runs `slayer-master` with `mode: 'check'` (the gem) first. The plan `slayer-chaeldar`
is built of those phases (`lib/slayer/phases.ts`, `rules.ts`; design in `docs/slayer-design.md`) from one table of spots (`lib/slayer/spots.ts`: monster, area, bank, food, the Dusty key or
quest a spot needs, a dungeon ladder the walker cannot plan into, which `Ladder` generalises with `down`/`up` locs, `footLevel` and `pastGate`; `carry` items the way in uses up, such as the Kalphite Lair's Rope and Shantay pass, withdrawn at the spot's bank); a task with no spot is replaced at Turael
(`slayer-master` with `reroll`), which takes only a task that is not one of his own kinds. The Slayer Tower tasks need the holy barrier,
which opens at Priest in Peril stage 61 (quest done is 60) while the client sees the tab green from 60: the plan talks to Drezel
once, passes the barrier, and a bot still outside after it takes the reroll path (`lib/slayer/phases.ts`, `towerPhases`).
Gear-gated tasks (banshees: Earmuffs, rockslugs: Bag of salt, cockatrice and basilisks: Mirror shield, turoth and kurask: Leaf-bladed
spear, aberrant specters: Nose peg) carry `gear` on their spot: the plan buys it once from the master's shop with the coins in the pack
(`buy-<item>`, `obtains`; a pack short of the price takes it from the master's bank first, `coins-<item>-<bank>`, when the bank holds
it or has not been seen yet), the combat phase wears or wields it (`wear`, `weapon`, `shield`, `finisher`), the restock keeps it and the
bot's own helm, shield and weapon in the pack (`KEEP`), and `regear-*` puts those back on once the task needs no such gear. A task whose
gear neither pack nor bank can pay for, whose buy or coin withdrawal just failed, or whose wield level (`Gear.wield`: Mirror shield Defence 20,
Leaf-bladed spear Attack 50) or Slayer level or combat floor the bot lacks, is rerolled like any other without a spot. A blue dragon
or hellhound task with no Dusty key runs the key errand (`key-jailer-*`, `key-cell`, `key-velrak`, the recipe of plans/scorpion-catcher.ts).
Every fight phase at a spot with no respawn wait ends the plan, with the reason, on a run that found no reachable target and gained no XP (a caged or absent spawn), instead of retrying it (`unreachable`); a spot with a respawn wait (bears, dragons) retries. Werewolves are a spot like the Tower's (`WEREWOLF_SPOTS`: the Canifis townsfolk, fought as `Man`, which turns into the Wolfman the task counts).

## Places by name

A plan names a bank, furnace, anvil, range, altar or other service by its name in the world index where it
would type coordinates (`conductor/lib/places.ts`):

```ts
import { place } from '@conductor/lib/places';

phase(firemaking, { logs: 'Logs', area: place('bank:varrock-east-bank').area(6) });
```

`place(name)` returns the stand tile of the site: `.at({ tolerance?, level? })` is a walk target (`x`, `z`, and
`level` above ground) and `.area(radius)` a task `area`; `.stand` is the tile itself and `.name` the display name. A name is
`<kind>:<area-slug>`, with no ordinal. It resolves when the plan module is imported, so an unknown name fails at
plan load with the five nearest names of its kind. A name several sites share (anvils, ranges, altars, rune
altar ruins, spinning wheels, water sources) needs `place(name, { near: { x, z } })` with `near` within 10 tiles
of the stand; the tool prints that text for each site.

Binding a plan to the index has a cost: a removed name, or a `near` more than 10 tiles from every stand, fails at plan
load; a stand that moves a tile or two after an index rebuild moves the plan's area with no error, which
`conductor/test/plan-places.test.ts` turns into a test failure.

Find names with `bun conductor/tools/places.ts [kind] [text]`: one line per place with the name, the `near`
hint when ambiguous, the stand `(x,z,level)` and the display name. Gathering and fighting areas (trees, hill
giants, baby blues) are not places and stay literal coordinates: a resource cluster's stand says nothing about
where a plan gathers, and fighting areas have no index record.

Replace a coordinate with a name only when the numbers are identical to the place's stand, or when the plan is
re-run live afterwards: a stand is where the index puts the bot, which can differ by a tile or two from a
hand-picked tile.

## Items by what they are for

A plan that needs a tool, not one particular tool, says so with an intent (`conductor/lib/intents.ts`) in place of a name:

```ts
const GOOD_AXE: Intent = { best: 'axe', where: { tier: { min: 6 } } };
```

- `best` names a family: a rule over the item data (`FAMILIES`: which items belong, what orders them, what using one
  asks for). The lists come out of the server's own files at load (`lib/item-props.ts`); `test/fixtures/item-families.txt`
  shows them, and a test fails when one changes.
- `where` restricts it by any item property: a value, or `{ min, max }`. `by` orders it by another property than the
  family's; `{ low: 'heals' }` puts the least first.
- It goes where a name goes: `v.held`, `v.inv`, `v.bank` (counting only what the account can use), `kit`, `needs` and
  `bankNeeds`, and the params of `bank` (`withdraw`, `depositAllExcept`, `kit`), `items` (`equip`) and `combat` (`weapon`).
- `resolve(intent, v)` says which item it means now, or why none serves. What is held serves: a plan makes no trip to
  upgrade, but a bank visit it makes anyway takes the better one and banks the pack's others of that family. A weapon is
  switched only for one 5% better (`margin`).
- `weapon` is ordered against the monster: `against('jailer', { rested: true })` (`plans/lib/weapon.ts`) puts the fewest
  ticks to kill first, at the account's own levels. `rested` is for a fight fought once or a slow respawn, where the
  special is ready each time.
- Worn gear serves too, so a `when` or `until` asks `v.held(intent)`: `v.inv` sees no worn axe, and the bank, content
  with it, brings no second one.

- `gear` is what is worn beside the weapon, one slot at a time: `wornAt('neck', 'firegiant')`, or `armourAt('body', ...)` for
  armour alone (no masks, quest clothes or Slayer gear). Ordered by how much sooner that monster dies with it on, then by
  Strength, then by the defence against how the monster hits; a piece of no help is never picked. `toWear(intent, v)` is
  the one owned that beats what is worn.
- Food is asked for by what a bite heals and how many the pack should hold: `{ fill: PLAIN_FOOD, count: 10 }` as a
  `withdraw` entry of `bank` (or an intent with a `count` in its `kit`) takes the first kind of the order until it runs
  out, then the next, and counts what is held of any of them. `leave: [{ item, count }]` keeps some banked. A `withdraw`
  fill never fails, short or not; a `kit` entry held and banked short of its count does. `lib/food.ts` has the intents:
  `PLAIN_FOOD` for an ordinary leg (Swordfish first, down to Salmon when there is nothing better; a stock for such legs
  counts the same kinds, `PLAIN_FOODS`), `foodOf(minHeal)` strongest first, `leastFood(minHeal)` weakest first, both of
  food sure to heal at least that; what is left out heals little (7) or, as a kebab, may heal nothing. `leastFood()` puts kebabs first, as nothing is sure of one.
- `BOW` is the bow that hits most in the time; `arrowsFor(v)` is an intent made from the one the account means: arrows it is
  strong enough for. A bank visit takes `[BOW, { fill: arrowsFor(v), count: 200 }]`; a task that owns its shots by name
  (`ghasts`, `combat`) gets one kind, `toKeep(arrowsFor(v), v)`, and is run again for the next (`plans/ghast-prayer.ts`).

A new family is one entry in `FAMILIES`. A leg that wants one item and no other says
why: `exact('Steel axe', 'the best Bob sells')`, in `plans/lib/named.ts` when several legs share it. `test/named-tiers.test.ts`
refuses a bare name on the route; the plans off it are in a list that only gets shorter.

## Where plans live

- **Drafts**: `conductor/runs/<bot>/plans/<name>.ts`, inside the gitignored run artifacts, next to
  the logs of the runs that used them. The task-runner writes them there (it gets the Write tool for
  that path only; it still never edits task or engine code) or reuses a promoted plan as it is.
- **Promoted**: `conductor/plans/<name>.ts`, committed. When a runner reports a draft that worked,
  the conductor moves it in (`mv` + `git add`: the draft is untracked, so `git mv` refuses it) and
  commits it with the runs' results in the message: git history is the plan's review.
- Imports go through a tsconfig path alias, `@conductor/lib/plan` and `@conductor/tasks/<task>`
  (Bun resolves tsconfig `paths`), so a plan reads the same in either place and promotion is a
  move. Shared helpers come from `@conductor/plans/lib/<module>` (see Plan helpers), never a relative
  path: run-task copies only the plan file beside the run's log for the viewer.
- Run: `bun conductor/run-task.ts <bot> --plan <path> [--until ...]`. The format and lint hook runs
  on drafts as on any conductor file.

## Plan helpers

`conductor/plans/lib/` holds what the plans used to re-declare one by one. A file in it is no plan:
everything that lists plans reads only the `.ts` files directly in `conductor/plans/`. A helper is
added only for a shape plans already repeat, and each copies one plan variant exactly, so swapping
it in changes no behaviour (`plan-equiv` proves it, see Equivalence oracle). A helper a plan needs
and the lib lacks stays in the plan file.

- **`view.ts`**: predicate helpers, view first (`near(v, x, z, r)`). They read `v.state` as the
  plans did, not the view's members (`v.x`, `v.within`, `v.said`, `v.lastDone`), whose edge cases
  differ. Where plans' variants differ, each has its own name:

    | helper                                    | what it is                                                                  | instead of                                                                                           |
    | ----------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
    | `px` `pz` `lvl`                           | the player's x, z, floor; 0 with no player                                  | the local `px`/`pz`/`lvl`/`level` (or via `pos(v)`) of the quest plans                               |
    | `started(v, id)`                          | quest tab yellow                                                            | `started` in 34 quest plans                                                                          |
    | `begun(v, id)`                            | quest tab yellow or green                                                   | `started` of fremennik-trials and merlins-crystal                                                    |
    | `box(v, x0, x1, z0, z1, level?)`          | inside the box; on `level` when given                                       | `box` of holy-grail, merlins-crystal; death-plateau, fremennik-trials pass `0`; waterfall `within`   |
    | `near(v, x, z, r, level?)`                | Chebyshev, reading px/pz (0, 0 with no player)                              | grand-tree, scorpion-catcher; ernest-the-chicken, fremennik-trials, nature-spirit pass `0`           |
    | `nearSpot(v, {x, z}, r, level?)`          | Chebyshev, false with no player, `p.level` unset is no floor                | cooks-assistant; goblin-diplomacy, prince-ali-rescue, romeo-juliet, knights-sword pass `0`; fm-wc-99 |
    | `has(v, item)` `hasId(v, id)`             | at least one by `v.inv` / by obj id                                         | `has` (by name: fremennik, waterfall; by id: clock-tower, demon-slayer, ...), `hasId`                |
    | `count(v, re)` `idCount(v, id)`           | pack count by name pattern / by obj id                                      | fremennik `n`; `idCount` of five plans                                                               |
    | `foodCount(v, names)` `wears(v, re)`      | summed `v.inv` of names / something worn matches                            | `food`/`foodN` over a name list; `worn` of temple-of-ikov, tourist-trap                              |
    | `saidLine(v, re)`                         | one line of a recent dialog page matches                                    | `said` of nine plans, `seen` of holy-grail, merlins-crystal                                          |
    | `saidPage(v, re)`                         | a recent page, lines joined by spaces, matches                              | `said` of biohazard, death-plateau, tourist-trap, troll-stronghold, big-chompy; fight-arena `seen`   |
    | `heard(v, re)` `heardPage(v, re)`         | the matching said, else a game message                                      | `heard` (by the plan's `said` variant); fremennik's `heard` is `heardPage`                           |
    | `lastIs(v, ...names)` `lastDone(v, name)` | previous run was one of names / was name and done; unknown names read false | waterfall pair, witchs-house                                                                         |
    | `ran(v, name)`                            | `v.runs(name) > 0`: tried, done or not (throws on an unknown name)          | clock-tower, sea-slug                                                                                |
    | `hpFrac`                                  | hp fraction                                                                 | waterfall                                                                                            |
    | `inCombat`                                | attacked, or in its own fight (`inFight`)                                   | the client's flag, up long after the last hit: the lint refuses it                                   |
    | `dialogOpen` `nearNpc` `nearLoc`          | dialog open; an NPC / loc nearby matches                                    | `dlg`; `nearNpc`, `nearLoc`                                                                          |

    No coordinate argument defaults a floor: a plan whose variant defaulted `level = 0` passes `0`.
    fremennik-trials' `heard` tests game messages before the page, which `heardPage` does in the
    other order: the same on any state with both lists and a pattern without the `g`/`y` flag.

- **`phases.ts`**: builders for the repeated phase shapes, `(name, ...target, when, opts?,
extra?)`, each `phase(task, params, { ...opts, name, when })` with params type-checked. They set
  no option you did not pass: `F(n)` is `{ onFail: 'continue', maxFails: n }`. `at(x, z, tol = 1,
level?)` and `tile(x, z, level?)` hold a floor only when given. Mind `at`'s tolerance default of 1, where the `at`
  schema's is 3: a bare `{ x, z }` migrates to `at(x, z, 3)`, not `at(x, z)`. `talkTo` (talk to `{ npc, at }`),
  `dialog` (talk `continue: true`), `talkUse` (talk's `use` on a loc); `locOp` (any loc option),
  `ladderUp`, `ladderDown`, `stairs`, `openLoc`, `search`, `interactUse`, `itemOp`, `eat`; `walk`,
  `flee` (travel `flee: true`); `bankAt(name, area, { keep, take })` with `one(...items)` and
  `upTo(item, n)`; `buy`; `wear`, `unequipAll`, `combine`. An omitted `at`, `tile`, `expect` or
  bank list is left out of the params, not set empty. The lint checks a builder's first argument
  names a phase of the plan, as it checks `lastDone('x')`.
- **`quest-plan.ts`**: `questPlan(id, def)` is `definePlan` with QUEST_TAB_REQUIRED ahead of the
  plan's `requires` and `until` defaulting to `v.questDone(id)`; `progressFlags(v, id, [[tag,
pred], ...])` is the `[v.quest(id), ...(pred(v) ? tag : '')].join('|')` progress most quests
  spell out.

The plan lint (`tools/lib/plan-lint.ts`) refuses a relative import in a plan, and `test/plans.test.ts`
lints each lib module against every plan that imports it, so a phase name a shared module uses is
checked against each of those plans. The plan viewer (`tools/plan-view/source.ts`) finds a builder-made phase by
the builder call naming it and shows its `when` argument and its options' `until` and `onFail`. Phases built inside a
plans/lib module (`waterfall.ts`) are not in the plan file run-task copies for the viewer, so its source panel
shows only the thin plan: the accepted cost of sharing a whole plan body.

### Purchases beside other players

Others buy from the same shelves, so a line can be short, dear or empty at any visit. `bun conductor/tools/rehearse.ts --route <route> --saves <dir> --shelf empty`
plays a route's buying legs at bare shelves.

- **The `shop` task waits at the counter.** Once everything else of the visit is bought, a sold-out line short of its `minCount` (else of
  its `count`) is waited for with the shop open and bought as it comes back, for `patience` ticks: 200 by default, at most 1,050, 0 for not
  at all. It waits for no line that the shop's own rate, or the rate units came back at so far, cannot fill in what is left. A full shelf costs no tick.
- **`minCount: 0` waits for nothing** and ends `done` with nothing bought. Give the least that is worth the walk.
- **`SCARCE`** (`plans/lib/phases.ts`) is the patience for a tool that is back in 400 to 500 ticks.
- **A purchase goes on to the next shop** (`shopping` in `plans/lib/shelves.ts`; `buy` for one item, `stockPlan` and the kit's purchases are built on it): the shop the
  plan names first, then the nearest that sells what is still missing, by the walk there and on to `onward`, before anything waits logged out. No failure of the phase, and with a full
  shelf it is the plain phase. The shops are the game's own (`lib/shops.ts` `sources`: default stock, not the Wilderness), of the keepers listed there with their scripts read; one
  not listed is not used. It goes only where `planWay` finds a way there and on, with the coins left over, and no further than the shelf's refill would take; it waits at a
  counter no longer than the walk to the next shop and on takes. Two other shops at most, then the plan's own once more if it filled up on the way. Never over White Wolf Mountain with under 60 Defence
  or 50 Hitpoints left (but for the way back with Shears), and never for a Harpoon or a Lobster pot (`plans/food-stock.ts` has its own way). No Bucket, Tinderbox, Harpoon or Redberries are picked up off a map spawn instead (`learnings/ironman.md`): every shop bare is the waits logged out, then the leg is put off. An order of several shops has
  to take off what it holds from `count` and `minCount` alike (fly-85's feathers). Give `params` as a function of the view that asks for what is missing. With no shop left all is as with one. For a purchase that has to stay at its shop write `phase(shop, ...)`.
- **`v.shelf(title, item)`** is a line as last seen (`count`, `ago`, and `each`, the ticks a unit took to come back between the last two
  visits), kept in `conductor/runs/<bot>/shelves.json` over restarts. `supplyCost(v, needs, shop)` prices an order by it: the client's own quote is always the full-shelf price.
- **A hit interrupts the wait**: the server shuts the shop with every hit of an NPC. The bot opens it again for the rest of the patience once nothing attacks it;
  after 60 ticks of attack the run fails as sold out, for the plan's `onFail`.
- **`v.robbed(owner)`** is true while an East Ardougne market owner remembers a theft from his stall (the Baker 1,500 ticks, anew at every login), also over
  restarts (`conductor/runs/<bot>/thefts.json`, from the messages of thefts and logins; a client the record does not know counts from its login): asked then, he sets the guards on the bot. The `shop` task and `openShop` refuse him by it, whatever the plan. `breadToHold` (`plans/lib/stall-bread.ts`)
  is bread from the Baker or, once he is out or was robbed, from the stall beside him.
- **The wait logged out** (`lib/restock.ts`, routes run by `tools/supervise.ts`): a leg or prep that ends with its `until` unmet, done, out of work or by the
  purchase that failed, while a shop line it wanted was empty or above its `maxUnitPrice`, ends the route `restock`. The supervisor logs the bot out for the time the shop takes
  to put back what was short (5 to 15 minutes) and starts the route again at that leg. It is no failure in the ledger. The next process plays the leg that waited first, before those the route had passed in front of it.
  The row (`conductor/runs/<bot>/restocks.json`) ends after the second wait in a row that brought nothing or the sixth in all, and begins anew once one brought a sixth of all that was short, its lines together;
  24 is the most for a leg until it is done. Then the leg goes its own way: `deadEnds`, put off, and a later run of it only looks. None where `enough` holds, in the Wilderness, or with the leg's quest
  under way unless the plan ended at the counter. Playtime stands still meanwhile, so while a leg has waits left (`v.waitsOut`) the runner holds a shop phase's `patience` to 100 ticks.
  With waits left or without, a phase that went short gets its `patience` once a plan run, not once a retry. A plan with a `wait` phase of its own at a counter reads `v.waitsOut` for it. `mayLogOut` on the plan forbids it where a logout loses something (Razmire's cure); its own waits are then kept as written. A line
  bought with `minCount: 0` is waited for when the plan ends `done`, at that counter or at a named dead end, not when it ends for want of any other work.
  **After a restart** the leg that was being played comes first, whatever stands in front of it: the same file keeps it (`playing`) from its start until it ends by itself (done, failed, put off, a death, a wait for a shelf).
  An earner played for another leg's coins keeps its sum there too: with that sum owned, its reason is gone and the choice is made afresh.
  A kill, a client that went and the route's own `--until` leave it there. `--from`, a goal met since and a bot standing as a death leaves it (at the respawn point, no more than 3 kinds of item on it) stand above it.
  A process that goes down in a leg (a crash, an error the leg threw, a client or a line that went) counts against the leg, unless that was played for 1,000 ticks and gained something after them (`lib/gain-watch.ts`; before, it may be a teleport's XP) or is then at a task that waits on purpose, which starts the count again. A signal and a new login for want of a gain do not count.
  After three in a row, the plan's text the same, the leg goes last: in each process it is played once every other leg that can be is, so it holds none up and is never refused; of several such legs the one that went down least often is played first. An end by itself clears the count.
  Protect Item could leave a dead bot a fourth kind of item, which the test for a death does not know; no plan switches it on.
  **Not from here**: a leg or prep that found no path, no connector or no bank to walk to, having done no phase, within 100 ticks and with the bot moved no more than 16 tiles, is put off without a failure in the ledger and is none of the three in a row that end the route. It comes again once another leg is done. A destination that is itself blocked is a wrong target, and fails as any.
  A leg passed at a dead end with a `standIn` (the later leg that does the rest) stays passed until that one has reached its goal, or for an hour until a process did nothing (so that the route cannot lock up); the stand-in, when nothing else is left to play, waits for it no more.
  A leg passed at a dead end without one, or one that `onlySaves`, is kept there too: the next process does not play it again (the RESULT warns which) until a leg has reached its goal, a process an hour later did nothing, its plan's text changes, or `--from` is given. One with `enough` is played again: the next leg may have used it up.
- `conductor/test/purchases.test.ts` plays every purchase of the Iron Man route at a full shelf, one unit short and empty. One that gets nothing has to be named there
  with what the route does without it.

## Goals: how the conductor and task-runners split the work

Plans let a runner carry far more than one command, so the split moves up a level.

**The conductor** sets goals and decides between them: what to train next, which methods to try,
what to spend, when to write or fix task code, when to run a retrospective. A goal it hands a runner
has:

- an end state: `Fletching 40 and Firemaking 45`, `500 bronze bars banked`, `250 coins for a steel
axe`;
- constraints: areas to avoid, what may be spent or sold, items that must not be risked;
- a budget: play time, and how many failed plans in a row before it stops trying;
- the starting knowledge: the learnings/wiki pages and spots that apply, and promoted plans to reuse.

**Goals stay modest for now**: a few plans' worth, such as a couple of levels in one or two skills or
one resource target, not hours of open-ended play. Task code is still the task-author's, so the
runner's debugging is bounded to what a plan controls: method, spot, params, phase order and
conditions. Lengthen goals once runners handle these reliably.

**The task-runner** owns the goal until it is reached. It picks the methods, writes and runs plans,
reads failures from the logs, screenshots and state, and changes its plan or params when the world
is at fault (a depleted area, a bad spot, stray items, a missing restock phase). It journals every
plan run (`journal.ts run ...`), so the run counts, stats and retrospectives keep working.

**The runner keeps durable state** in `.durable-state/runners/<bot>.json`, a companion file beside
the conductor's `state.json` (which the conductor owns, per the durable-state skill's one-owner
rule). It holds the goal, constraints and budget verbatim from the dispatch, the plans tried with
each one's verdict, the current plan path, a pending decision if one is open, and the lessons
collected for the curator. The runner writes it after every plan run and decision, and reads it
first on every turn: a resume via `SendMessage`, a compaction, or a fresh runner the conductor
dispatched onto the same goal because the old one was lost. The conductor's `state.json` records
the runner's agent ID and the path of its file, and the conductor reads the file on resume to see
where the goal stands without asking the runner.

It comes back to the conductor only when:

- the goal is reached, or its budget is spent;
- the fix is in task or engine code (a script fault: the conductor dispatches a task-author);
- a decision is outside the goal's constraints: spending or selling beyond them, a risky area, a
  quest or unlock, a different goal being the better use of time;
- the goal looks unreachable as set.

**Asking without ending.** For a decision, the runner leaves the bot safe (no plan running, out of
combat, at a bank or the spot), ends its turn with a `DECISION NEEDED` report (the question, the
options it sees, the evidence), and the conductor answers with `SendMessage` to that runner's agent
ID. That resumes the same runner with its context intact, so it carries on with the goal rather than
a fresh runner relearning it; the runner's state file covers the case where it cannot be resumed.

Consequences for the other loops:

- The knowledge-curator runs once per goal (or per decision report), on the runner's collected
  lessons and RESULT lines, not after every run.
- The retrospective still counts plan runs from the journal; "the same objective failing 3 times"
  becomes "a runner reporting the goal unreachable".
- The conductor skill's dispatch template becomes "Goal / constraints / budget / knowledge"; the
  numbered chains and the conductor's inventory walk-through go away (the plan's `when`s carry it).
  `.claude/agents/task-runner.md` gets the plan API, the debug loop, the return conditions and the
  decision report format.

## Tests

- Unit (`bun test conductor`, scripted worlds through `simulate`): phase selection order; `until`
  ending a phase and the plan going on; `until` waiting out combat; `onFail` fail, continue, retry, the
  function form and `maxFails`; the no-progress rail; params checked up front; plan `--until` across
  phases; `v.bank` remembered across phases; predicate exceptions.
- Plan lint (`lintPlan`, `conductor/tools/lib/plan-lint.ts`, which holds every rule; `conductor/test/plans.test.ts`
  runs it over every promoted plan). Among them: (1) params that fail their task's schema; (2) a phase name that is no phase of the
  plan, in `v.runs`/`lastDone`/`lastFailed` (and the helpers `ran`, `lastWas`, `lastIs`) arguments or
  compared with `.phase` by `===`/`!==`; (3) a RegExp literal that matches both `Bronze axe` and
  `Bronze pickaxe` (an unanchored `/axe$/i`), skipping one passed to `.replace`, `.replaceAll` or
  `.split`; (4) a phase name used twice (definePlan refuses it at load, so the tool reports the load failure as an error); (5) a failure reason matched by text (`.test`, `includes`, `match`, `matchAll`, `search`,
  `startsWith`, `endsWith`, `indexOf`, a literal `===`/`!==`), unless an earlier operand of the same `&&`
  chain tests `.code`. It cannot see a phase name inside an array literal
  (`['a', 'b'].includes(v.last?.phase ?? '')`), a name held in a variable or built by a template
  literal, `==`/`!=`, a `switch` on the phase, or a pattern built with `new RegExp(...)` or given as a
  string.
- Smoke (`conductor/test/integration/smoke/plan.itest.ts`): chop-burn on a worker, two full cycles.

### Equivalence oracle

A refactor that must leave plans unchanged proves it with `bun conductor/tools/plan-equiv.ts --base <ref>
[<plan file>...]` (no file: every plan). The version at `<ref>` is loaded from a copy of that whole commit (made once per
commit in `~/.cache/rs-sdk/plan-equiv`), so it runs on the helpers, shared files, task schemas and wiki facts of its own
time: a change in any of them shows, not only one in the plan file. `conductor/lib/plan-equiv.ts` compares the two:

- structure: each phase's parsed params, the phase order, and every other field of the plan and its phases as written;
- behaviour: every function of either version (`when`, `until`, `atStop`, `pace`, computed params, `requires`, `alerts`,
  `deadEnds`, `progress`, ...) on the same seeded corpus of views, a throw counted as an outcome, and those that judge a
  run (`onFail`, `counts`, `elsewhere`) on synthetic results.

`PHASE_FIELDS` and `PLAN_FIELDS` there say of each field how it is compared; a new field is a type error until it is named.
The corpus: states sampled from the plan's recordings in this checkout and the main one, `last` over every phase and
status, run counts, quest tab and dialog varied, and synthetic states from the item names and coordinates of the sources
and of what they read from `plans/lib` and `lib` (`conductor/lib/plan-literals.ts`). It prints one line per difference and
a summary line, and exits 1 on any. Zero differences is evidence, not proof: a predicate whose true region no case
reaches can still differ there, so a helper swap still needs its own unit test. It does not see what a task does once a
phase runs, nor the plan runner: replay recordings for those. A shop's computed params
are asked on 3 cases and its `counts` on 12 results only, as each looks up walks.

With `--decisions` it compares only what the runner would do on each case: whether the plan is over, which phase it
chooses, and that phase's params and fail rules. Use it when phases were reordered or re-expressed. After the random
cases it searches: it keeps the cases that showed something new and changes one or a few things about them, which is how
it gets deep into a quest. It names the phases no case had chosen; those are unproven, so run more seeds (`--seed N`)
and pin what is left with unit tests.
