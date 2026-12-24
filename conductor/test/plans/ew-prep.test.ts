// ew-prep: the pack has room for its ten coal, whatever the quest before left in it.
import { expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/ew-prep';
import { type World, world } from '../world';

const view = (w: World) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
        last: null,
        bank: null,
        journal: { text: () => undefined, age: () => undefined } as never,
        slayer: undefined,
    });
const picks = (w: World) => {
    const v = view(w);
    return plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
};
const kit = (fish: number) =>
    world()
        .player({ at: { x: 2946, z: 3205 } })
        .inv('Bronze pickaxe')
        .inv('Coins', 2_819)
        .inv('Hammer')
        .inv('Needle')
        .inv('Thread')
        .inv('Bucket')
        .inv('Swordfish', fish, { id: 373 });

test('one slot short of the coal, an empty goes; with none, a fish over the ten', () => {
    // c5time5 left the Knight's Sword so: 9 coal and a full pack ended the prep
    expect(picks(kit(11).inv('Pot').inv('Jug', 1, { id: 1935 }))).toBe('drop-jug');
    expect(picks(kit(11).inv('Pot'))).toBe('to-coal');
    expect(picks(kit(13))).toBe('drop-swordfish');
    expect(picks(kit(12))).toBe('to-coal');
});

test('begun again after a death took the scimitar, it looks for a blade in the bank once', () => {
    const dead = kit(10).quests({ elemental_workshop: 'started' });
    expect(picks(dead)).toBe('blade');
    expect(picks(dead.equipment({ name: 'Steel scimitar', id: 1325 }))).toBe('to-coal');
});

test('Rommik is asked for the one that is missing', () => {
    const buy = plan.phases.find(p => p.name === 'shop-needle-thread')!;
    const order = (w: World) => (buy.params as (v: unknown) => { buy: { item: string }[] })(view(w)).buy;
    const short = kit(8).inv('Thread', 0);
    expect(picks(short)).toBe('shop-needle-thread');
    expect(order(short).map(b => b.item)).toEqual(['Thread']);
});
