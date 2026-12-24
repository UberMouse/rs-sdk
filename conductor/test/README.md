# Writing a test

`bun test <file>` needs no server. Whole-change checks, the queue for heavy runs and the integration tests' stack:
[`conductor/README.md`](../README.md), Tests.

## A scripted world

A world is one state a tick. The **timeline** says what the world does by itself, the **react** what the bot's sends do to it.

```ts
const wood = world().loc('Tree', 3224, 3218).pack({ 'Bronze axe': 1 }).levels({ Woodcutting: 15 });
const r = await simulate(woodcutting, {
    params: { tree: 'tree' },
    timeline: wood.series(20, (w, i) => (i === 5 ? w.inv('Logs', 1) : w)),
    react: walking(eating(3)),
});
expect(r.sends).toEqual(['Chop down Tree']);
expect(r.result.reason).toBe('...');
```

| Question                                             | Ask                                                                                                            |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| What does the bot see?                               | `world()` (`world.ts`): each call gives a new world. `world('<name>')` starts from a captured fixture          |
| What happens over time?                              | `.series(n, (w, i) => ...)`: tick `i` from 0; the last state repeats while the tick goes on                    |
| What do its sends do?                                | `react.ts`: `walking`, `eating`, `prayerClicks`, `bankReact`, `shopReact`, `smithyReact`; `consume` by default |
| How does a task or plan play it?                     | `simulate`, `simulatePlan` (`simulate.ts`): `result`, `sends`, `steps`, `events`, `runs`                       |
| What would a plan do next, with what params?         | `viewOf`, `next`, `paramsOf` (`view.ts`), without playing it                                                   |
| One op alone?                                        | `runOp` (`actions/harness.ts`)                                                                                 |
| Where can it walk?                                   | straight lines, or `paths.ts` for walls, routes of your own and none                                           |
| A keeper, a dice game, a lock, a shelf others empty? | `kebab-seller.ts`, `dice.ts`, `lock.ts`, `shop-counter.ts`; `fight-world.ts` for foes that move and hit        |
| The accounts of a whole route, leg by leg?           | `routes-chain.ts` (a recorded run), `anywhere.ts` (from any place), `route-supply.ts` (what it buys)           |

What surprises:

- A run is refused in combat: a fight starts a few ticks into the timeline (`attackedFrom`).
- Without `walking` the bot never moves, and a walk ends `stuck`. A walk takes a tick a leg at least; leave room for it.
- `consume` takes the food away and heals nothing; `eating(n)` heals.
- What guards log is in `r.events`, not in `r.driver.commands`.
- A simulated run waits for no clock (`no-wait.ts`). A test that sleeps is slow alone and red on a busy machine.

## Rules

1. **It can go red.** Break the code once and see it fail for the reason in its name. A test of a list asserts the list is not
   empty; a check that reports trouble in its answer has that answer asserted.
2. **It says what is wrong**: the exact `result.reason`, the sends in order; for a loop, the case as the message of `expect`.
3. **Cases that differ only in data are a table** (`test.each`), with the name of the case in the title.
4. **Set-up that costs is done once a file**: the world index, a route's plans, a recording. A search over the walk graph takes
   some 40 ms and up to 150: not one a case where one will do.
5. **A helper two files need goes here**, beside `world.ts`; one file's helper stays in that file.
6. **A test follows its file** (`lib/food.ts`, `test/lib/food.test.ts`); one of more than about 1,000 lines is a folder with a
   file a subject (`test/lib/plan/`).
7. A test that goes, goes with the name of the one that is red for the same fault.

## Integration tests

`integration/`: a fresh bot a test (`withFixtureBot`) on the real local engine. `smoke/` runs tasks through `runTask`;
`actions/` runs one op (`runLive`, `walkOnce` and `guardOn` in `integration/actions/live.ts`). They run side by side: take
ground no other one uses.
