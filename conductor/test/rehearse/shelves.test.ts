// The rehearsal's shelves: what a rule makes of a shop, and legs played at them through the real shop task, plan runner and
// route runner.
import { describe, expect, test } from 'bun:test';
import { effectivePlan, type Leg } from '../../lib/route';
import { definePlan, phase } from '../../lib/plan';
import dragonDagger from '../../plans/buy-dragon-dagger';
import { owned } from '../../plans/lib/ironman';
import { NO_QUEST, type Shape } from '../../rehearse/game';
import { playAtShelves, type ShelfOpts } from '../../rehearse/shelf-route';
import { OTHERS_TAKE, shelfRule, Shelves } from '../../rehearse/shelves';
import unlocks from '../../routes/ironman-4-unlocks';
import items from '../../tasks/items';
import mining from '../../tasks/mining';
import shop from '../../tasks/shop';

const PESTLE = 'Pestle and mortar';
const JATIX = { npc: 'Jatix', at: { x: 2899, z: 3427, level: 0 } };
const shelves = (...rules: string[]) => new Shelves(rules.map(shelfRule));
const line = (s: Shelves, now: number, item = PESTLE) =>
    s.shows('jatix', 'Trade', [item], now)!.shopItems.find(i => i.name === item)!;
const order = (now: number, amount = 1, coins = 10_000, room = 28) => ({ amount, coins, room, now });

/** Whether the Pestle and the Vials are there under `rules`. */
const counts = (...rules: string[]) => [PESTLE, 'Vial'].map(i => line(shelves(...rules), 0, i).count > 0);

describe('a shelf', () => {
    test('is full, empty for good, or empty with one unit back now and then', () => {
        const base = line(shelves('full'), 0).count;
        expect(base).toBeGreaterThan(0);
        const [empty, trickle] = [shelves('empty'), shelves('trickle')];
        expect([0, 1e3, 1e6].map(now => line(empty, now).count)).toEqual([0, 0, 0]);
        expect(line(trickle, 0).count).toBe(0);
        // when a shelf of nobody else's has one back, and OTHERS_TAKE times that
        const own = shelves('full');
        const { slot } = line(own, 0);
        own.sell('jatix', 'Trade', slot, order(0, base));
        const each = [...Array(2_000).keys()].find(now => line(own, now).count === 1)!;
        expect(line(trickle, each * OTHERS_TAKE - 1).count).toBe(0);
        expect(line(trickle, each * OTHERS_TAKE).count).toBe(1);
        // the others come back too: it never fills up
        expect(line(trickle, 1e7).count).toBe(1);
    });

    test('sells as far as stock, coins and room go, dearer as it empties', () => {
        const s = shelves('full');
        const { slot, count } = line(s, 0);
        const one = s.sell('jatix', 'Trade', slot, order(0));
        expect(one).toMatchObject({ sold: 1, refused: null });
        expect(s.sell('jatix', 'Trade', slot, order(0, 1, one.paid - 1)).refused).toMatch(/enough coins/);
        expect(s.sell('jatix', 'Trade', slot, order(0, 1, 1e4, 0)).refused).toMatch(/inventory space/);
        const rest = s.sell('jatix', 'Trade', slot, order(0, count));
        expect(rest).toMatchObject({ sold: count - 1, refused: 'The shop has run out of stock.' });
        expect(rest.paid / rest.sold).toBeGreaterThanOrEqual(one.paid);
    });

    test('is chosen by item, by shopkeeper or by both, a later rule above an earlier one', () => {
        expect(counts('empty:Vial')).toEqual([true, false]);
        expect(counts('empty:Jatix/*')).toEqual([false, false]);
        expect(counts('empty:Zaff/*')).toEqual([true, true]);
        expect(counts('empty', 'full:jatix/vial')).toEqual([false, true]);
    });

    test('is of one store alone by its keeper, where many are called the same', () => {
        const s = new Shelves([shelfRule('empty:generalshopkeeper4/Hammer')]);
        const hammers = (keeper: string) =>
            s.shows(keeper, 'Trade', [], 0)!.shopItems.find(i => i.name === 'Hammer')!.count;
        expect(hammers('generalshopkeeper4')).toBe(0);
        expect(hammers('generalshopkeeper6')).toBeGreaterThan(0);
    });

    test('a rule that names nothing the game has is refused', () => {
        for (const bad of ['bare', 'empty:Vail', 'empty:Jatxi/Vial', 'empty:']) expect(() => shelfRule(bad)).toThrow();
    });
});

const start: Shape = { name: 'taverley', at: { x: 2895, z: 3427, level: 0 }, held: { coins: 1_000 } };
const buyPestle: Leg = {
    name: 'buy-pestle',
    task: shop,
    params: { ...JATIX, buy: [{ item: PESTLE, count: 1 }] },
    until: v => owned(v, PESTLE) > 0,
};
const play = (rules: string[], legs: Leg[], more: Partial<ShelfOpts> = {}) =>
    playAtShelves({
        route: { name: 'shelves', legs },
        start,
        shelves: shelves(...rules),
        plan: spec => effectivePlan(spec.plan as never, spec).def,
        facts: () => NO_QUEST,
        ...more,
    });

describe('a leg that buys', () => {
    test('is over in one visit at a full shelf', async () => {
        const r = await play(['full'], [buyPestle]);
        expect(r.end.stop.kind).toBe('complete');
        expect(r.runs.map(x => x.status)).toEqual(['done']);
        expect(r.waits).toEqual([]);
        expect(r.game.held.get('pestle_and_mortar')).toBe(1);
        expect(r.game.held.get('coins')).toBeLessThan(1_000);
    });

    test('at a bare one waits logged out an ended number of times and is put off, the route going on', async () => {
        const drop: Leg = {
            name: 'drop-coins',
            task: items,
            params: { drop: [{ item: 'Coins', count: 1 }] },
            until: v => v.inv('Coins') < 1_000,
        };
        const r = await play([`empty:${PESTLE}`], [buyPestle, drop]);
        expect(r.end.stop.kind).toBe('put-off');
        expect(r.waits.length).toBeGreaterThan(0);
        expect(r.runs.filter(x => x.row === 'buy-pestle').every(x => x.soldOut[0]?.item === PESTLE)).toBe(true);
        expect(r.runs.find(x => x.row === 'drop-coins')?.status).toBe('done');
        // time passed outside the world too
        expect(r.game.clock).toBeGreaterThan(r.runs.reduce((n, x) => n + x.ticks, 0));
    });

    test('has the unit the others leave, once it is back', async () => {
        const tinderbox: Leg = {
            name: 'buy-tinderbox',
            task: shop,
            // back in 100 ticks at a shelf of its own: one in 2,000 is within a few waits
            params: { npc: 'Shop keeper', at: { x: 3212, z: 3247, level: 0 }, buy: [{ item: 'Tinderbox', count: 1 }] },
            until: v => owned(v, 'Tinderbox') > 0,
        };
        const r = await play(['trickle'], [tinderbox]);
        expect(r.runs[0]!.soldOut[0]?.item).toBe('Tinderbox');
        expect(r.waits.length).toBeGreaterThan(0);
        expect(r.end.stop.kind).toBe('complete');
    });
});

describe('the Dragon longsword', () => {
    test('is bought once Jakut has had his waits, though no process past the paid door can read the bank', async () => {
        const leg = unlocks.legs.find(l => l.name === 'buy-dragon-dagger')!;
        const inside: Shape = {
            name: 'past-the-door',
            at: { x: 3240, z: 9560, level: 0 },
            held: { coins: 101_000 },
            worn: ['dramen_staff'],
            levels: { Attack: 60 },
        };
        const r = await play(['empty:Dragon dagger'], [{ ...leg, prep: [], coins: undefined }], {
            start: inside,
            plan: () => dragonDagger,
            unread: s => s.player!.worldX >= 3238,
        });
        expect(r.waits.length).toBe(2);
        expect(r.end.stop.kind).toBe('complete');
        expect(r.game.held.get('coins')).toBeLessThan(2_000);
    });
});

test("a kit tool is the runner's to buy: at an empty shelf the plan ends for want of its kit, and says what was sold out", async () => {
    const plan = definePlan({
        name: 'swing',
        kit: [{ item: 'Bronze pickaxe' }],
        until: () => false,
        phases: [phase(items, { drop: [{ item: 'Coins', count: 1 }] }, { name: 'drop' })],
    });
    const leg: Leg = { name: 'swing', plan: plan as never, until: v => v.inv('Coins') < 900 };
    const at = (rule: string) => play([rule], [leg], { plan: () => plan, most: 1 });
    expect((await at('empty')).runs[0]).toMatchObject({
        code: 'plan-kit',
        soldOut: [{ shop: 'Bob', item: 'Bronze pickaxe', short: 1 }],
    });
    expect((await at('full')).runs[0]!.phases[0]).toMatchObject({ phase: 'drop', status: 'done' });
});

test('a recorded run does not hand over what a shop phase of the leg buys', async () => {
    const plan = definePlan({
        name: 'dig-and-buy',
        until: v => owned(v, PESTLE) > 0,
        phases: [
            phase(mining, { rock: 'clay' }, { name: 'dig', when: v => v.runs('dig') === 0 }),
            phase(shop, { ...JATIX, buy: [{ item: PESTLE, count: 1 }] }, { name: 'buy' }),
        ],
    });
    const leg: Leg = { name: 'dig-and-buy', plan: plan as never, until: v => owned(v, PESTLE) > 0 };
    const at = start.at!;
    // the record holds the purchase the runner made after the digging
    const learned = async () => (task: string) =>
        task === 'mining'
            ? {
                  loses: { coins: 10 },
                  gains: { pestle_and_mortar: 1, clay: 2 },
                  off: [],
                  on: [],
                  levels: {},
                  trains: false,
                  talks: false,
                  asks: false,
                  said: [],
                  fails: null,
                  at,
              }
            : null;
    const r = await play(['empty'], [leg], {
        start: { ...start, held: { coins: 1_000, bronze_pickaxe: 1 } },
        plan: () => plan,
        learned,
        most: 1,
    });
    expect(r.game.held.get('clay')).toBe(2);
    expect(r.game.held.get('pestle_and_mortar')).toBeUndefined();
    expect(r.runs[0]!.soldOut[0]?.item).toBe(PESTLE);
});
