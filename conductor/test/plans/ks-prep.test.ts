// ks-prep: the needle and thread bought for Elemental Workshop leave the flour and redberries their slots, on a pack
// that carries the teleport runes.
import { expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import { bareLine } from '../../lib/shops';
import { xpForLevel } from '../../lib/xp';
import plan from '../../plans/ks-prep';
import { type World, world } from '../world';

const view = (w: World, bank: ReadonlyMap<string, number> | null = null, counted: string[] = []) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
        last: null,
        bank,
        counted: new Map(counted.map(name => [name, 1])),
        journal: { text: () => undefined, age: () => undefined } as never,
        slayer: undefined,
    });
const picks = (w: World, counted: string[] = []) => {
    const v = view(w, null, counted);
    return plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
};
const mined = (w: World) => plan.phases.find(p => p.name === 'mine-iron')!.until!(view(w));

// The pack the fresh account came to Rimmington with (c6fresh1), the containers bought.
const RUNES = ['Law rune', 'Air rune', 'Earth rune', 'Water rune', 'Fire rune'];
const arrived = RUNES.reduce((w, rune, i) => w.inv(rune, 20, { id: 563 - i }), world())
    .player({ at: { x: 2946, z: 3205 } })
    .skill('Smithing', 15, xpForLevel(15))
    .inv('Bronze pickaxe')
    .inv('Coins', 97)
    .inv('Swordfish', 8, { id: 373 })
    .inv('Bucket')
    .inv('Jug', 1, { id: 1935 });
const tooled = arrived.inv('Needle').inv('Thread');
const atMine = (w: World, ore: number) =>
    w
        .inv('Bucket', 0)
        .inv('Jug', 0)
        .inv('Bucket of water', 1, { id: 1929 })
        .inv('Jug of water', 1, { id: 1937 })
        .inv('Clay', 1, { id: 434 })
        .inv('Iron ore', ore, { id: 440 });

test('the tools are bought beside the store, and not into a pack too full for them', () => {
    expect(picks(arrived)).toBe('shop-needle-thread');
    expect(picks(arrived.inv('Swordfish', 11, { id: 373 }))).not.toBe('shop-needle-thread');
});

test('mining stops with a slot each left for the flour and redberries, which are then bought', () => {
    expect(mined(atMine(tooled, 5))).toBe(false);
    expect(mined(atMine(tooled, 6))).toBe(true);
    expect(picks(atMine(tooled, 6))).toBe('shop-flour');
    expect(view(atMine(tooled, 6)).free).toBe(2);
    // without the tools the eight still fit
    expect(mined(atMine(arrived, 7))).toBe(false);
    expect(mined(atMine(arrived, 8))).toBe(true);
});

test('a batch that smelts into one bar is followed by another, which fills the slots the smelted ore left', () => {
    const short = tooled
        .inv('Bucket', 0)
        .inv('Jug', 0)
        .inv('Bucket of water', 1, { id: 1929 })
        .inv('Jug of water', 1, { id: 1937 })
        .inv('Clay', 1, { id: 434 })
        .inv('Pot of flour', 1, { id: 1933 })
        .inv('Redberries', 1, { id: 1951 })
        .inv('Iron bar', 1, { id: 2351 });
    expect(picks(short)).toBe('mine-iron');
    expect(mined(short.inv('Iron ore', 2, { id: 440 }))).toBe(false);
    const room = 28 - short.build().inventory.length;
    expect(mined(short.inv('Iron ore', room, { id: 440 }))).toBe(true);
});

const order = (name: string, w: World, bank: ReadonlyMap<string, number> | null = null, counted: string[] = []) => {
    const params = plan.phases.find(p => p.name === name)!.params as (v: unknown) => { buy: { item: string }[] };
    return params(view(w, bank, counted)).buy.map(b => b.item);
};

test('a purchase asks for what is missing alone, on its first try and on every later one', () => {
    const none = arrived.inv('Bucket', 0).inv('Jug', 0);
    expect(order('shop-containers', none)).toEqual(['Bucket', 'Jug']);
    expect(order('shop-containers', none.inv('Bucket'))).toEqual(['Jug']);
    expect(order('shop-containers', none.inv('Jug of water', 1, { id: 1937 }))).toEqual(['Bucket']);
    expect(order('shop-needle-thread', arrived.inv('Thread'))).toEqual(['Needle']);
    expect(order('shop-needle-thread', arrived, new Map([['Needle', 1]]))).toEqual(['Thread']);

    const ore = atMine(tooled, 6);
    expect(order('shop-flour', ore)).toEqual(['Pot of flour', 'Redberries']);
    // the flour was sold out: its next try leaves the berries alone, and the flour alone is still an errand
    const berries = ore.inv('Redberries', 1, { id: 1951 });
    expect(picks(berries)).toBe('shop-flour');
    expect(order('shop-flour', berries)).toEqual(['Pot of flour']);
    expect(picks(berries.inv('Pot of flour', 1, { id: 1933 }))).toBe('smelt-iron');
});

test('with Wydin out of redberries they are picked where they grow, and with none there he is asked again', () => {
    const ore = atMine(tooled, 6);
    const bare = [bareLine('Wydin', 'Redberries')];
    // the flour first: it is a purchase still, without the berries
    expect(picks(ore, bare)).toBe('shop-flour');
    expect(order('shop-flour', ore, null, bare)).toEqual(['Pot of flour']);
    const floured = ore.inv('Pot of flour', 1, { id: 1933 });
    expect(picks(floured, bare)).toBe('pick-berries');
    expect(picks(floured, [...bare, 'no-berries'])).toBe('shop-flour');
    expect(order('shop-flour', floured, null, [...bare, 'no-berries'])).toEqual(['Redberries']);
    const counts = plan.phases.find(p => p.name === 'pick-berries')!.counts!;
    const ended = (inventoryDelta: Record<string, number>) =>
        counts({ status: 'done', reason: '', xpGained: {}, inventoryDelta }, view(floured));
    expect(ended({ Redberries: 1 })).toEqual([]);
    expect(ended({})).toEqual(['no-berries']);
});
