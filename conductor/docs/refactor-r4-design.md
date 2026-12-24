# Quest-step layer (refactor round 4)

`conductor/plans/lib/quest-steps.ts`. A quest plan becomes an ordered table of steps that reads like the quest guide
and compiles to the `Phase` list a plan hand-writes. The engine (`lib/plan.ts`) is untouched: `questSteps(id, def)` is
`questPlan` over the compiled phases, and a step is built through the `lib/phases.ts` builder it replaces, so the
phase (name, params, `onFail`/`maxFails`, `when` outcome) is that builder's.

## What it removes

Counted over the largest plans (fremennik-trials 918 lines, tourist-trap 627, biohazard, digsite):

- the stage predicate re-spelled per phase (`bones(v) === 8 && heard(...)`, `inHouse(v, 2) && !waterDone(v) && ...`);
- the same phase repeated under `-b`/`-c` names, and the talk-then-tick pair per ledger step;
- `v =>`, `lib.has(v, ...)`, `'^...$'` and `at(x, z, t, l)` noise, and `{ maxFails: 4 }` on half the phases;
- the pass-through helpers each plan declares (`n`, `started`, `loc2`, `use2`, `talkStep`).

## The shape

```ts
export default questSteps(ID, {
    name: 'fremennik-trials',
    fails: { retry: 3 },      // onFail/maxFails of a step that sets none
    dialog: true,             // opens with dialog('dialog', dialogOpen, { onFail: 'continue' })
    flags: { maze: mazeDone, seerkey: 'Seers\' key', lyre: 'Enchanted lyre' },   // progress = progressFlags
    steps: [ ... ],
});
```

A step is `kind(name, ...arguments, when?, options?)`. `when` is an `If`: a condition function, an item name (held),
`'!name'` (not held), or a list of those (all). A plain object in its place is the options: `if` (the same `If`), `skip: n`
(`F(n)`: continue, `n` failures end the plan), `retry: n` (tried again at once, `n` failures end the plan), `once` (the first one does), `until`, `settle`, `obtains`, and the
kind's own keys (`on` the loc's tile, `ch` dialog choices, `p` more task params, `tol`, `at`, `expect`, `wait`).
Spots are tuples, `[x, z, tolerance = 1, level?]` as `at()` takes them; tiles `[x, z, level?]`. Naming rule below. A step sets one of `skip`, `retry` and `once`; the
positional `when` and `if` are one or the other, and options go in the `when` slot or after it, not both (each throws).

| kind                                                                        | names it takes                        | treatment                                                                                                                                                                    |
| --------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `talk`, `who`                                                               | NPC                                   | anchored and regex-escaped (`'Silver sickle(b)'` matches literally); a leading `^` keeps a real pattern; a RegExp is used as its source, unanchored (`/experimental anvil/`) |
| `use`, `mix`, `op`, `up`/`down`, `open`, `search`, `stairs`, `item`, `drop` | loc, item, option                     | same                                                                                                                                                                         |
| `eat`, `wear`, `buy`, `bank`, `get`, `fight`, `go`                          | food, gear, ware, ground item, target | verbatim (task params are plain names or patterns the plan writes)                                                                                                           |
| `ch` (dialog choices)                                                       | text                                  | never anchored (the talk task matches them as patterns)                                                                                                                      |
| `held`, `lacks`, item-name `if`, `'!name'`                                  | item                                  | the view's exact name match                                                                                                                                                  |

### Stages: declare the condition once

`stage(cond, ...steps)` leads the `when` of every phase inside with `cond` (nesting: outermost first), then the step's
own `if`. A ledger (a stack of one item, one dropped per finished step) is a stage per count:

```ts
const B = ledger('Bones'); // B.is(n): v.inv('Bones') === n, B.count.ge(3)...
B.at(5, ...steps); // stage B.is(5), `ask` and `tick` bound to Bones
B.when(5, begun(ID), ...steps); // the same plus a condition
```

`all`, `any` and `not` take conditions and item names alike (`any('Knife', all('Rune axe', not('Bones')))`).

`inv(item)`/`stack(re)`/`total(...)` give a `Count` (`.is .ge .le .some .none`); `held lacks worn said unsaid heard floor
inBox within begun started just all any not` are the conditions. They are the `lib/view.ts` helpers curried, with no
semantic of their own: `said` is `heardPage`, `floor(n)` is `lvl(v) === n`.

### Step kinds and what each compiles to

| step                                                     | compiles to                                                                                                              |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `talk(name, who, when?, { ch, p })`                      | `talkTo(name, who, when, opts, { choices: ch, ...p })`; `who(npc, spot, extra?)` builds `{ npc, at }`                    |
| `cont(name, when?, { ch })`                              | `dialog(name, when, opts, { choices: ch })`                                                                              |
| `ask(name, who, marker, ...)` (ledger stage)             | two phases: `tick-name` (`when` = stage and `said(marker)`) then `name` talk (stage and not said)                        |
| `tick(name, when?)` (ledger stage)                       | `phase(items, { drop: [{ item: '^Bones$', count: 1 }] })`, fails default `{ maxFails: 4 }` (set by `ledger(item, opts)`) |
| `use(name, item, loc, spot, when?, { on, ch, expect })`  | `interactUse(name, '^item$', '^loc$', at, when, opts, { tile })`                                                         |
| `mix(name, a, on, product?, when?, { at })`              | `combine(name, { use, on, product }, when, opts, { at })`                                                                |
| `op(name, loc, option, spot, when?, { on, ch, expect })` | `locOp` (`up`/`down` take the same `on`, `ch`, `expect`)                                                                 |
| `give(name, npc, item, spot, when?)`                     | `phase(interact, { target: 'npc', name, use: { item }, at })`: an item used on an NPC                                    |
| `up` / `down` / `open` / `search` / `stairs`             | `ladderUp` / `ladderDown` / `openLoc` / `searchPhase` / `stairs`                                                         |
| `item(name, it, option, ...)`, `eat`, `wear`, `drop`     | `itemOp`, `eat`, `wear`, `phase(items, { drop })`                                                                        |
| `go(name, to, when?, { tol, p })`, `flee`                | `walk`, `flee`; `to` is `{ x, z }` or `[x, z]`                                                                           |
| `fight(name, target, [x, z, r, level?], when?, { p })`   | `phase(combat, { target, area, ...p })`                                                                                  |
| `get(name, [x, z, r], items, when?, { wait })`           | `phase(pickup, { area, items, maxWaitTicks })`                                                                           |
| `buy`, `bank`                                            | `buy`, `bankAt`                                                                                                          |
| `rep(name, n, make)`                                     | `make(name)`, `make(name-b)`, `make(name-c)`: a done phase picked twice in a row ends the plan                           |
| `task(name, taskDef, params, when?)`                     | `phase(taskDef, params, ...)` with the stage and fails: any task                                                         |
| `raw(phase \| (ctx) => phases)`                          | a hand-written phase, as is (`staged(ctx, ...own)` is the stage's `when` for one built by a function)                    |

## Worked example: ten phases of fremennik-trials

Before (hand-written, formatted; 64 lines):

```ts
talkTo('brundt-finish', brundt, v => bones(v) === 4 && begun(v, ID), { maxFails: 6 }),
phase(items, { drop: [{ item: '^Bones$', count: 1 }] }, {
    name: 'tick-sigli-finish',
    when: v => bones(v) === 5 && heard(v, /honoured to speak out for you/i),
    maxFails: 4,
}),
talkTo('sigli-finish', sigli, v => bones(v) === 5 && !heard(v, /honoured to speak out for you/i), { maxFails: 4 }),
ladderDown('koschei-down', at(2667, 3694, 1, 1), v => lead(v) === 4 && lvl(v) === 1 && koscheiDone(v), F(6)),
ladderDown('koschei-down-b', at(2667, 3694, 1, 1), v => lead(v) === 4 && lvl(v) === 1 && koscheiDone(v), F(6)),
openLoc('olaf-door', '^Door$', at(2668, 3683),
    v => has(v, 'Enchanted lyre') && !box(v, 2655, 2666, 3680, 3686, 0), F(6), tile(2667, 3683)),
combine('olaf-string', { use: '^Golden wool$', on: '^Unstrung lyre$', product: '^Lyre$' },
    v => has(v, 'Golden wool') && has(v, 'Unstrung lyre'), { maxFails: 4 }),
interactUse('olaf-spin', '^Golden fleece$', '^Spinning wheel$', at(2712, 3471, 1, 1), v => has(v, 'Golden fleece'), { maxFails: 4 }),
locOp('olaf-branch', '^Swaying tree$', '^Cut-branch$', at(2738, 3638, 3),
    v => bones(v) === 2 && !has(v, 'Branch') && has(v, 'Rune axe'), { maxFails: 4 }),
talkTo('manni-drink', { npc: '^Manni the Reveller$', at: at(2660, 3673, 3) },
    v => bones(v) === 3 && has(v, 'Keg of beer') && !heard(v, /completed the Revellers' trial/i), F(4), { choices: ['^Yes$'] }),
```

After (`fails: { max: 4 }` on the plan; 29 lines):

```ts
B.when(4, begun(ID), talk('brundt-finish', brundtW, { max: 6 })),
B.at(5,
    tick('tick-sigli-finish', said(/honoured to speak out for you/i)),
    talk('sigli-finish', sigliW, unsaid(/honoured to speak out for you/i)),
),
L.when(4, [floor(1), said(koschei)], rep('koschei-down', 2, n => down(n, [2667, 3694, 1, 1], { skip: 6 }))),
open('olaf-door', 'Door', [2668, 3683], ['Enchanted lyre', not(inBox(2655, 2666, 3680, 3686, 0))], { on: [2667, 3683], skip: 6 }),
mix('olaf-string', 'Golden wool', 'Unstrung lyre', 'Lyre', ['Golden wool', 'Unstrung lyre']),
use('olaf-spin', 'Golden fleece', 'Spinning wheel', [2712, 3471, 1, 1], 'Golden fleece'),
B.at(2, op('olaf-branch', 'Swaying tree', 'Cut-branch', [2738, 3638, 3], ['!Branch', 'Rune axe'])),
B.at(3, talk('manni-drink', who('Manni the Reveller', [2660, 3673, 3]),
    ['Keg of beer', unsaid(/completed the Revellers' trial/i)], { ch: ['^Yes$'], skip: 4 })),
```

`conductor/test/plans/quest-steps.test.ts` compiles exactly this table and compares each phase with the hand-written
one (name, params, fail options, `when` over views, each phase live in at least one). Measured on it: 64 -> 29 lines (55%).

### Where the bigger saving is: shared stages

Peer's house is 20+ phases that each repeat `inHouse(v, 2) && !waterDone(v)` (and a `settle` pair per container). Written
once, with the pack items as `'!'` strings:

```ts
stage([inHouse2, not(waterDone)],
    use('peer-scales', '4/5ths full bucket', 'Chest', [2632, 3665, 1, 2], '4/5ths full bucket', { on: [2632, 3665, 2] }),
    mix('peer-pour-4', 'Full bucket', '2/3rds full jug', undefined, ['Full bucket', '2/3rds full jug']),
    use('peer-fill-2', 'Empty bucket', 'Tap', [2630, 3661, 1, 2], ['Empty bucket', '2/3rds full jug'], { on: [2629, 3661, 2] }),
    ...
)
```

the stage line carries the box and the leg, each step only what is its own. (The real plan's `peer-pour-*` read the leg
but not the box: they sit in an outer `stage(not(waterDone), ...)` with the box stage nested inside for the rest.)

## Expected savings (first draft, to be proven by Task 2)

- Phase section of fremennik-trials (about 640 of 918 lines): 45-55%, from the excerpt above and the 13 `talkStep`s
  becoming one `B.at(n, ask(...))` line each.
- Preamble (about 270 lines of item counts, spots and helper phases): 20-30%; `inv('...')` replaces each
  `const x = (v) => n(v, /^x$/)` one-for-one in length but the `loc2`/`use2`/`talkStep`/`settle` helpers go.
- Whole file: about 35-45%; tourist-trap similar. Honest risk: plans whose phases carry one-off predicates (`isClosed`,
  lag-settling `lastIs`) keep those as functions, so the floor is near 30% for them.

## Not covered (use `task` or `raw`)

`locate`, `combolock`, bank phases with `deposit`, a phase with its own `until`/`obtains` beyond the three passthrough
options, `talk`'s `use`. If two plans need one, it becomes a kind (Task 3+).
