import { describe, expect, test } from 'bun:test';
import gemAmulet from '../../tasks/gem-amulet';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const JEWELRY = 4161;
const USE = 'use Gold bar on Furnace';
const MAKE = 'make a Diamond amulet';
const params = { gem: 'Diamond' } as const;
const IDS: Record<string, number> = { 'Gold bar': 2357, Diamond: 1601, 'Amulet mould': 1595, 'Diamond amulet': 1681 };
const hold = (w: World, item: string, count: number) => w.inv(item, count, { id: IDS[item] });
/** Al Kharid's furnace, a tile away, with what one Diamond amulet takes. */
const ready = (crafting = 70) => {
    const at = world()
        .skill('Crafting', crafting)
        .player({ at: { x: 3275, z: 3185 } })
        .loc('Furnace', 3274, 3184);
    return ['Gold bar', 'Diamond', 'Amulet mould'].reduce((w, item) => hold(w, item, 1), at);
};
/** The interface opens at tick 2 and the amulet is in the pack at tick 6. */
const crafting = (w: World, i: number) => {
    if (i < 2) return w;
    if (i < 4) return w.modal(JEWELRY);
    if (i < 6) return w;
    return hold(hold(hold(w, 'Gold bar', 0), 'Diamond', 0), 'Diamond amulet', 1);
};

describe('gem-amulet', () => {
    test('uses the bar on the furnace, clicks the amulet once and ends with it made', async () => {
        const r = await simulate(gemAmulet, { params, timeline: ready().series(12, crafting) });
        expect(r.result.reason).toBe('craft: made a Diamond amulet');
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([USE, MAKE]);
    });

    test("a ruby ring of perfect gold: that bar, the ring mould and the rings' column", async () => {
        const at = world()
            .skill('Crafting', 34)
            .player({ at: { x: 3275, z: 3185 } })
            .loc('Furnace', 3274, 3184)
            .inv("'perfect' gold bar", 2, { id: 2365 })
            .inv('Ruby', 2, { id: 1603 })
            .inv('Ring mould', 1, { id: 1592 });
        const r = await simulate(gemAmulet, {
            params: { gem: 'Ruby', product: 'ring', bar: 'perfect' },
            timeline: at.series(12, (w, i) =>
                i < 2 ? w : i < 4 ? w.modal(JEWELRY) : i < 6 ? w : w.inv("'perfect' gold bar", 1, { id: 2365 }),
            ),
        });
        expect(r.result.reason).toBe('craft: made a Ruby ring');
        const clicks = r.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'clickComponentWithOption'
                ? [[c.action.componentId, c.action.slot]]
                : [],
        );
        expect(clicks).toEqual([[4233, 3]]);
    });

    test('an interface that never opens fails the run after three tries', async () => {
        const r = await simulate(gemAmulet, { params, timeline: ready().series(200) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('3 tries in a row failed');
        expect(r.sends.filter(s => s === USE)).toHaveLength(3);
        expect(r.sends).not.toContain(MAKE);
    });

    test.each([
        ['Gold bar', 'no Gold bar in the inventory'],
        ['Diamond', 'no Diamond in the inventory'],
        ['Amulet mould', 'no Amulet mould in the inventory'],
    ])('refuses without the %s', async (item, reason) => {
        const r = await simulate(gemAmulet, { params, timeline: hold(ready(), item, 0).series(1) });
        expect(r.result.reason).toContain(reason);
        expect(r.sends).toEqual([]);
    });

    test('refuses under the Crafting level', async () => {
        const r = await simulate(gemAmulet, { params, timeline: ready(69).series(1) });
        expect(r.result.reason).toContain('needs crafting 70, bot has 69');
        expect(r.sends).toEqual([]);
    });
});

describe('gem-amulet: what stops it', () => {
    test('no furnace in reach', async () => {
        const bare = ['Gold bar', 'Diamond', 'Amulet mould'].reduce(
            (w, item) => hold(w, item, 1),
            world().skill('Crafting', 70),
        );
        const r = await simulate(gemAmulet, { params, timeline: bare.series(3) });
        expect(r.result.reason).toBe('craft: no furnace in reach');
        expect(r.sends).toEqual([]);
    });

    test('a click that makes nothing fails saying no amulet was made', async () => {
        const refused = ready().series(200, (w, i) =>
            i < 2 ? w : w.modal(JEWELRY).message('You need a Diamond to make this.'),
        );
        const r = await simulate(gemAmulet, { params, timeline: refused });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('no Diamond amulet made');
    });
});
