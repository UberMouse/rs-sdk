// The errands around the Knight's Sword of a fresh account: smithing-15 before the superheat loop, back-east and sword-pie
// after it.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { readRecording, StateDecoder } from '../../core/drivers/recording';
import backEast from '../../plans/back-east';
import shellTrip from '../../plans/shell-trip';
import ksPrep from '../../plans/ks-prep';
import knightsSword, { BARS } from '../../plans/knights-sword';
import stallSword from '../../plans/knights-sword-stall';
import swordPie from '../../plans/sword-pie';
import smithing15 from '../../plans/smithing-15';
import { inEast, onIsland } from '../../plans/lib/sail';
import route from '../../routes/skill-smithing';
import { simulatePlan } from '../simulate';
import { next, paramsOf, type Past, viewOf } from '../view';
import { type World, world } from '../world';

const at = (x: number, z: number, levels: Record<string, number> = {}): World =>
    world()
        .player({ at: { x, z } })
        .levels({ Smithing: 60, Mining: 60, ...levels })
        .inv('Adamant pickaxe', 1, { id: 1271 });
const DISH = { id: 2313 };
const FLOUR = { id: 1933 };
const SHELL = { id: 2315 };
const DOUGH = { id: 1953 };

const bronze = (w: World) => next(smithing15, viewOf(smithing15, w));
const miner = (mining = 1, smithing = 1) =>
    at(2980, 3240, { Smithing: smithing, Mining: mining }).inv('Hammer', 1, { id: 2347 });

describe('smithing-15', () => {
    test('the cakes go only when a round of ore does not fit', () => {
        expect(bronze(miner().inv('Cake', 3, { id: 1891 }))).toBe('mine-tin');
        expect(bronze(miner().inv('Cake', 12, { id: 1891 }))).toBe('spare');
    });

    test('a stack of runes is one slot to drop, cakes one each', () => {
        const w = miner().inv('Air rune', 51, { id: 556 }).inv('Cake', 12, { id: 1891 });
        expect(paramsOf(smithing15, 'spare', viewOf(smithing15, w)).drop).toEqual([
            { item: '^Air rune$', count: 1 },
            { item: '^Cake$', count: 12 },
        ]);
    });

    test('with tin over and the pack full of gifts: the gifts go, then the bars, then the copper', () => {
        const over = miner(31, 8).inv('Tin ore', 9, { id: 438 }).inv('Bronze bar', 5, { id: 2349 });
        const gifts = ['Tinderbox', 'Bucket', 'Pot', 'Shortbow', 'Bronze axe', 'Wooden shield', 'Bronze sword'];
        expect(bronze(gifts.reduce((w, name, i) => w.inv(name, 1, { id: 9000 + i }), over))).toBe('spare');
        expect(bronze(over)).toBe('drop-bronze');
        expect(bronze(miner(31, 8).inv('Tin ore', 9, { id: 438 }))).toBe('mine-copper');
    });

    test('the Hammer first, while there are coins for it', () => {
        expect(bronze(at(2980, 3240, { Smithing: 1, Mining: 1 }))).toBe('hammer');
    });

    test('the bronze is dropped once the ore is smelted, and that ends it', () => {
        const bars = miner(40, 17).inv('Bronze bar', 9, { id: 2349 });
        expect(bronze(bars)).toBe('drop-bronze');
        expect(smithing15.until!(viewOf(smithing15, bars))).toBe(false);
        expect(smithing15.until!(viewOf(smithing15, miner(40, 17)))).toBe(true);
    });
});

const east = (w: World, past: Past = {}) =>
    next(backEast, viewOf(backEast, w, { bank: { Coins: 5_000, 'Iron bar': 10 }, ...past }));
const yanille = () => at(2612, 3092);
const shopper = () => yanille().inv('Coins', 500, { id: 995 }).inv('Iron bar', 2, { id: 2351 });

describe('back-east', () => {
    test('bank, shop, sink, dough and shell, for each', () => {
        const past = { ran: ['pack'] };
        expect(east(yanille())).toBe('pack');
        expect(east(shopper(), past)).toBe('shop-frenita');
        const bought = shopper().inv('Pie dish', 3, DISH).inv('Pot of flour', 3, FLOUR);
        expect(east(bought.inv('Jug', 1, { id: 1935 }), past)).toBe('fill-jug');
        expect(east(bought.inv('Jug of water', 1, { id: 1937 }), past)).toBe('dough');
        const second = shopper().inv('Pie shell', 1, SHELL).inv('Pie dish', 1, DISH);
        expect(east(second.inv('Pastry dough', 1, DOUGH).inv('Jug', 1, { id: 1935 }), past)).toBe('shell');
    });

    test('the second round asks Frenita only for what is missing', () => {
        const w = shopper().inv('Pie shell', 1, SHELL).inv('Pot of flour', 1, FLOUR).inv('Jug', 1, { id: 1935 });
        expect(paramsOf(backEast, 'shop-frenita', viewOf(backEast, w)).buy).toMatchObject([
            { item: 'Pie dish', count: 2 },
            { item: 'Pot of flour', count: 1 },
        ]);
    });

    test('with its shells to the market for food, then the ship', () => {
        expect(east(shopper().inv('Pie shell', 3, SHELL))).toBe('to-market');
        const ardougne = at(2660, 3305).inv('Coins', 400, { id: 995 }).inv('Pie shell', 2, SHELL);
        expect(east(ardougne.inv('Cake', 5, { id: 1891 }))).toBe('sail-brimhaven');
        // a restart past Yanille does not go back for a shell
        expect(east(at(2660, 3305).inv('Cake', 5, { id: 1891 }).inv('Coins', 400, { id: 995 }))).toBe('sail-brimhaven');
    });

    test("from the loop's rocks, between Yanille and Ardougne: to Yanille, or on when packed", () => {
        expect(east(at(2631, 3142))).toBe('pack');
        expect(east(at(2631, 3199))).toBe('pack');
        expect(east(at(2631, 3142).inv('Pie shell', 3, SHELL))).toBe('to-market');
    });

    test('a dish sold out: it waits by the counter and asks again', () => {
        const last = { phase: 'shop-frenita', status: 'failed', reason: 'sold out' } as const;
        expect(east(shopper(), { failed: ['shop-frenita'], last })).toBe('shop-frenita-refill');
    });
});

const trip = (w: World) => next(shellTrip, viewOf(shellTrip, w, { bank: {} }));
const purse = (x: number, z: number) => at(x, z).inv('Coins', 400, { id: 995 }).inv('Iron bar', 2, { id: 2351 });
const cakes = (w: World) => w.inv('Cake', 6, { id: 1891 });
describe('shell-trip', () => {
    test('west without a shell, whatever food is held, and east with them', () => {
        expect(trip(purse(3020, 3300))).toBe('sail-musa');
        expect(trip(purse(2772, 3228))).toBe('sail-ardougne');
        expect(trip(cakes(purse(2683, 3271)))).toBe('to-frenita');
        expect(trip(cakes(purse(2566, 3098)))).toBe('shop-frenita');
        const full = cakes(purse(2566, 3098)).inv('Pie shell', 3, SHELL);
        expect(trip(full)).toBe('to-harbour');
        expect(trip(cakes(purse(2683, 3271)).inv('Pie shell', 3, SHELL))).toBe('sail-brimhaven');
    });
});

/** The quest's journal once Thurgo has eaten his pie, as a run that goes on with the quest reads it first. */
const FED = [
    'I told the Squire I would help him to replace the sword he had lost. It could only be made by an Imcando dwarf.',
    "I found an Imcando dwarf named Thurgo thanks to information provided by Reldo. He wasn't very talkative",
    'until I gave him a Redberry pie, which he gobbled up. He will help me now I have gained his trust through pie.',
].join(' ');
const ladder = (hp: number) =>
    at(3009, 3150).player({ hp, maxHp: 45 }).quests({ squire: 'started' }).inv('Cake', 3, { id: 1891 });
const descent = (hp: number) =>
    next(stallSword, viewOf(stallSword, ladder(hp), { bank: { 'Iron bar': 2 }, journal: FED }));
const begun = (x: number, z: number, hp = 43) => at(x, z).player({ hp, maxHp: 43 }).quests({ squire: 'started' });
/** In Lumbridge after a death in the cave, the bars banked and the pie handed over. */
const died = (coins = 0) => {
    const w = begun(3222, 3219).inv('Cake', 1, { id: 1891 });
    return coins > 0 ? w.inv('Coins', coins, { id: 995 }) : w;
};
const sword = (w: World, bank: Record<string, number> = {}) =>
    next(stallSword, viewOf(stallSword, w, { bank: { 'Iron bar': 2, ...bank }, journal: FED }));

describe('knights-sword-stall', () => {
    test('hurt, it eats its cakes before it goes down', () => {
        expect(descent(20)).toBe('eat-before-descent');
        expect(descent(40)).toBe('enter-dungeon');
    });

    // magread2, 2026-12-24T19-26: two cakes left after a death, none banked, and the kit wanted four
    test("after a death it eats what a bank holds, else kebabs on a Man's coins", () => {
        expect(sword(died(), { Cake: 5 })).toBe('food-bank');
        expect(sword(died(), { Sardine: 11 })).toBe('food-bank');
        expect(sword(died(), { Sardine: 1 })).toBe('food-coins');
        expect(sword(died())).toBe('food-coins');
        expect(sword(died(40))).toBe('food-kebabs');
        const fed = begun(3273, 3180).inv('Coins', 18, { id: 995 }).inv('Kebab', 12, { id: 1971 });
        expect(sword(fed)).toBe('enter-dungeon');
        // cut off at the seller's, with the coins for the rest and the gate
        const half = begun(3273, 3180).inv('Coins', 25, { id: 995 }).inv('Kebab', 5, { id: 1971 });
        expect(sword(half)).toBe('food-kebabs');
    });

    test('what it takes from the bank is no more than a trip, and fits', () => {
        const v = viewOf(stallSword, died(), { bank: { Cake: 9, Sardine: 11 } });
        expect(paramsOf(stallSword, 'food-bank', v).withdraw).toEqual([{ item: 'Cake', count: 4, upTo: true }]);
    });

    test('five pieces of the stall are enough, whatever they are', () => {
        for (const [item, id] of [
            ['Bread', 2309],
            ['Cake', 1891],
            ['Chocolate slice', 1901],
        ] as const)
            expect(sword(begun(3009, 3150, 31).inv(item, 5, { id }))).toBe('enter-dungeon');
    });

    test('in the cave it mines on while Hitpoints and food see it out, and leaves under that', () => {
        const cave = (hp: number, held: number) => sword(begun(3049, 9567, hp).inv('Cake', held, { id: 1891 }));
        expect(cave(30, 0)).toBe('mine-blurite');
        expect(cave(20, 1)).toBe('mine-blurite');
        expect([cave(25, 0), cave(12, 1)]).toEqual(['leave-cave', 'leave-cave']);
        const { until } = stallSword.phases.find(p => p.name === 'mine-blurite')!;
        expect(until!(viewOf(stallSword, begun(3049, 9567, 25)))).toBe(true);
        // with the ore in hand the way out is the quest's own
        expect(sword(begun(3049, 9567, 10).inv('Blurite ore', 1, { id: 668 }))).toBe('exit-dungeon');
    });
});

const pie = (w: World) => next(swordPie, viewOf(swordPie, w));
const sarim = (cooking = 1, bars = 2) => {
    const w = at(3014, 3215, { Cooking: cooking }).inv('Coins', 300, { id: 995 }).inv('Pie shell', 1, SHELL);
    return bars > 0 ? w.inv('Iron bar', bars, { id: 2351 }) : w;
};
const bought = (w: World) => paramsOf(swordPie, 'shop-sardines', viewOf(swordPie, w)).buy;
const dropped = (w: World) => paramsOf(swordPie, 'room', viewOf(swordPie, w)).drop;
/** No bars, three shells and this many cakes. */
const barless = (n: number) => sarim(1, 0).inv('Pie shell', 3, SHELL).inv('Cake', n, { id: 1891 });
const RAW = { id: 327 };
const UNCOOKED = { id: 2321 };

describe('sword-pie', () => {
    test('the empty pots and jug go first, and the sardines leave a slot for the Redberry', () => {
        expect(pie(sarim().inv('Pot', 2, { id: 1931 }).inv('Jug', 1, { id: 1935 }))).toBe('spare');
        const tight = sarim().inv('Cake', 10, { id: 1891 });
        const buy = paramsOf(swordPie, 'shop-sardines', viewOf(swordPie, tight)).buy;
        expect(buy).toEqual([{ item: 'Raw sardine', count: 12 }]);
    });

    test('sardines and the Redberry, both to the range, and the pie put together there', () => {
        const berry = { id: 1951 };
        expect(pie(sarim())).toBe('shop-sardines');
        expect(pie(sarim().inv('Raw sardine', 14, RAW))).toBe('shop-berries');
        expect(pie(sarim(9).inv('Raw sardine', 4, RAW).inv('Redberries', 1, berry))).toBe('cook-sardines');
        expect(pie(sarim(24).inv('Raw sardine', 4, RAW).inv('Redberries', 1, berry))).toBe('cook-sardines');
        expect(pie(sarim(24).inv('Redberries', 1, berry))).toBe('berries');
        expect(pie(sarim(24).inv('Uncooked berry pie', 1, UNCOOKED))).toBe('cook-pie');
    });

    test('a burnt pie: the second shell, with the Cooking the first one left', () => {
        expect(pie(sarim(30))).toBe('shop-berries');
    });

    test('no bars brought: iron on the way to the furnace', () => {
        const none = sarim(30, 0).inv('Uncooked berry pie', 1, UNCOOKED);
        expect(pie(none)).toBe('mine-iron');
        expect(pie(none.inv('Iron ore', 6, { id: 440 }))).toBe('smelt-iron');
    });

    // run 3: no bar in the bank after a bare shelf, and the pack full of cakes and sardines at the rocks
    test('no bars brought: the pack keeps room for the ore', () => {
        expect(pie(barless(8))).toBe('room');
        expect(dropped(barless(8))).toEqual([{ item: '^Cake$', count: 3 }]);
        expect(pie(barless(5))).toBe('shop-sardines');
        expect(bought(barless(5))).toEqual([{ item: 'Raw sardine', count: 11 }]);
        const full = barless(8).inv('Raw sardine', 13, RAW).inv('Redberries', 1, { id: 1951 });
        expect(pie(full)).toBe('room');
        expect(dropped(full)).toEqual([
            { item: '^Cake$', count: 3 },
            { item: '^Raw sardine$', count: 2 },
        ]);
        expect(pie(barless(5).inv('Raw sardine', 9, RAW).inv('Redberries', 1, { id: 1951 }))).toBe('mine-iron');
    });

    /** The pack by item, the rest of it cakes. */
    type Pack = Record<string, number>;
    const IDS: Pack = { Coins: 995, 'Pie shell': 2315, Redberries: 1951, 'Raw sardine': 327, 'Iron bar': 2351 };
    const slots = (p: Pack) => Object.entries(p).reduce((n, [item, k]) => n + (item === 'Coins' ? 1 : k), 0);
    const packed = (p: Pack, cooking: number) =>
        Object.entries(p).reduce(
            (w, [item, n]) => (n > 0 ? w.inv(item, n, { id: IDS[item] ?? 1000 + item.length }) : w),
            world()
                .player({ at: { x: 3014, z: 3215 } })
                .levels({ Smithing: 60, Mining: 60, Cooking: cooking }),
        );
    /** Plays the plan on the pack alone: each phase does what it is for, and must find the slots for it. */
    const play = (p: Pack): string[] => {
        let cooking = 1;
        const add = (item: string, n: number) => (p[item] = Math.max(0, (p[item] ?? 0) + n));
        const ran: string[] = [];
        while (ran.length < 15) {
            const v = viewOf(swordPie, packed(p, cooking));
            if (swordPie.until!(v)) return ran;
            const phase = next(swordPie, v) ?? 'none';
            ran.push(phase);
            const params = () => paramsOf(swordPie, phase, v);
            if (phase === 'room')
                for (const d of params().drop as { item: string; count: number }[]) add(d.item.slice(1, -1), -d.count);
            else if (phase === 'shop-sardines') add('Raw sardine', (params().buy as [{ count: number }])[0].count);
            else if (phase === 'shop-berries') add('Redberries', 1);
            else if (phase === 'mine-iron') {
                expect(28 - slots(p)).toBeGreaterThanOrEqual(4);
                add('Iron ore', 6);
                p['Iron ore'] = Math.min(6, p['Iron ore']! + Math.min(0, 28 - slots(p)));
            } else if (phase === 'smelt-iron') {
                p['Iron ore'] = 0;
                add('Iron bar', 2);
            } else if (phase === 'cook-sardines') {
                p['Raw sardine'] = 0;
                cooking = 30;
            } else if (phase === 'berries') {
                for (const item of ['Pie shell', 'Redberries']) add(item, -1);
                add('Uncooked berry pie', 1);
            } else if (phase === 'cook-pie') {
                add('Uncooked berry pie', -1);
                add('Redberry pie', 1);
            } else break;
            expect(slots(p)).toBeLessThanOrEqual(28);
        }
        return [...ran, 'STUCK'];
    };

    test('any pack: every errand finds its slots, and none comes back', () => {
        const stuck: string[] = [];
        for (let free = 0; free <= 8; free++)
            for (const berry of [0, 1])
                for (const bars of [0, 2])
                    for (const sardines of [0, 1, 6]) {
                        const p: Pack = { 'Adamant pickaxe': 1, Coins: 300, 'Pie shell': 3 };
                        Object.assign(p, { Redberries: berry, 'Iron bar': bars, 'Raw sardine': sardines });
                        p['Cake'] = 28 - free - slots(p);
                        const ran = play(p);
                        const twice = ran.filter((x, i) => x !== 'room' && ran.indexOf(x) !== i);
                        if (ran.at(-1) === 'STUCK' || twice.length > 0 || p['Cake']! < 5)
                            stuck.push(`${free} free, ${berry} berry, ${bars} bars, ${sardines} raw: ${ran}`);
                    }
        expect(stuck).toEqual([]);
    });

    test('no shell and no pie is a dead end', () => {
        const ends = swordPie.deadEnds!['no-shell']!;
        expect(ends(viewOf(swordPie, at(3014, 3215)))).toBe(true);
        expect(ends(viewOf(swordPie, sarim()))).toBe(false);
        expect(pie(at(3014, 3215, { Cooking: 5 }).inv('Coins', 300, { id: 995 }))).toBeUndefined();
    });
});

const tiles = (o: unknown): { x: number; z: number }[] => {
    if (typeof o !== 'object' || o === null) return [];
    const { x, z } = o as { x?: unknown; z?: unknown };
    return [...(typeof x === 'number' && typeof z === 'number' ? [{ x, z }] : []), ...Object.values(o).flatMap(tiles)];
};
const ring = (c: { x: number; z: number }, r: number) =>
    [-r, 0, r].flatMap(dx => [-r, 0, r].map(dz => ({ x: c.x + dx, z: c.z + dz })));
const shelled = (t: { x: number; z: number }) => at(t.x, t.z).inv('Pie shell', 2, SHELL).inv('Coins', 300, { id: 995 });

// Rimmington and the Falador furnace lie north of Karamja, west of x 2975.
describe('where the errands stand', () => {
    const stands = [swordPie, stallSword].flatMap(p => p.phases.flatMap(f => tiles(f.params)));
    const all = [...stands, ...ring({ x: 2980, z: 3240 }, 14), ...ring({ x: 2975, z: 3368 }, 5)];
    const legs = route.legs.slice(route.legs.findIndex(l => l.name === 'back-east'));
    const leg = (w: World) => legs.find(l => !l.until(viewOf(swordPie, w)))?.name;

    test('every tile of the pie and the sword is east of the water, and the route goes on with that leg', () => {
        expect(all.length).toBeGreaterThan(25);
        for (const t of all) {
            const v = viewOf(swordPie, shelled(t));
            expect([t, inEast(v), onIsland(v)]).toEqual([t, true, false]);
            expect([t, leg(shelled(t))]).toEqual([t, 'sword-prep']);
            expect([t, leg(shelled(t).quests({ squire: 'started' }))]).toEqual([t, 'knights-sword']);
        }
    });

    test('Karamja is not: both quays, the plantation and the way across', () => {
        for (const [x, z] of [
            [2954, 3147],
            [2956, 3158],
            [2925, 3179],
            [2905, 3192],
            [2850, 3200],
            [2772, 3234],
        ]) {
            const v = viewOf(swordPie, shelled({ x: x!, z: z! }));
            expect([x, z, inEast(v), onIsland(v)]).toEqual([x!, z!, false, true]);
        }
    });
});

// magread1, 2026-12-24T20-13-09: an Ice warrior on it as the ore came. It stood at the rock for 89 ticks more, waiting for the
// end of a fight that has none, ate 13 pieces of food and lost 59 Hitpoints; then it rested in the cave with nothing to eat.
type State = ReturnType<World['build']>;
/** `s` some ticks away, changed. */
const altered = (s: State, by: number, change: (n: State) => void): State => {
    const n = JSON.parse(JSON.stringify(s)) as State;
    n.tick += by;
    change(n);
    return n;
};
/** `s` before the attack: no phase but a way out starts under one. */
const calm = (s: State) =>
    altered(s, -1, n => {
        n.player!.combat = { inCombat: false, targetIndex: -1, targetType: 'none', lastDamageTick: -1 };
        n.nearbyNpcs = [];
        n.combatEvents = [];
    });
/** `s` with the food gone. */
const bare = (s: State, by: number, hp: number, ore: boolean) =>
    altered(s, by, n => {
        n.player!.hp = hp;
        n.inventory = n.inventory.filter(i => /pickaxe/i.test(i.name) || (ore && i.name === 'Blurite ore'));
    });

/** `s` with the pickaxe, the ore if it is there, and three pieces of food. */
const three = (s: State) =>
    altered(s, 0, now => {
        const [slot] = now.inventory.filter(i => /pickaxe/i.test(i.name));
        now.inventory = [
            ...now.inventory.filter(i => /pickaxe|Blurite/i.test(i.name)),
            ...[10, 11, 12].map(n => ({ ...slot!, slot: n, id: 373, name: 'Swordfish' })),
        ];
    });

const holds = (s: State, item: string) => s.inventory.some(i => i.name === item);
/** The walks sent and the phases run on `timeline` and its last state for 30 ticks more. */
const play = async (plan: typeof stallSword, timeline: State[]) => {
    const { runs, driver } = await simulatePlan(plan, {
        timeline,
        bank: new Map([['Iron bar', 2]]),
        stops: [{ kind: 'ticks', ticks: timeline.length + 30 }],
    });
    const walks = driver.commands.flatMap(c => (c.type === 'send' && c.action.type === 'walkTo' ? [c.action] : []));
    return { phases: runs.map(r => r.phase), walks, runs };
};

describe('the blurite ore under attack', () => {
    const states = (() => {
        const dec = new StateDecoder();
        const file = join(import.meta.dir, '../fixtures/ore-under-attack.ticks.ndjson.gz');
        return readRecording(file).records.flatMap(r => (r.k === 'p' ? [dec.decode(r.d, r.x)] : []));
    })();
    test.each([
        ['knights-sword-stall', stallSword],
        ['knights-sword', knightsSword],
    ])('%s: the next click is the way out, not a wait or a bite', async (_name, plan) => {
        expect(holds(states[0]!, 'Blurite ore')).toBe(false);
        const { phases, walks, runs } = await play(plan, [calm(states[0]!), ...states]);
        expect(phases.slice(0, 2)).toEqual(['mine-blurite', 'exit-dungeon']);
        expect(runs[0]!.result.reason).not.toMatch(/still in combat|fight settled/);
        expect(walks[0]!.x).toBeLessThan(3049);
    });

    test('hit to under half its Hitpoints with nothing left to eat, it makes for the ladder and stands nowhere', async () => {
        const last = states.at(-1)!;
        const falling = [calm(bare(last, 0, 30, false)), bare(last, 1, 27, false), bare(last, 2, 19, false)];
        expect((await play(knightsSword, falling)).phases.slice(0, 2)).toEqual(['mine-blurite', 'leave-cave']);
        expect((await play(stallSword, falling)).phases.slice(0, 2)).toEqual(['mine-blurite', 'leave-cave']);
        // magread1, 20-13 to 20-18: three rests and three walks away from the ladder, then the leg failed at (2994,9574)
        const far = altered(bare(last, 0, 17, true), 0, n => Object.assign(n.player!, { worldX: 3022, worldZ: 9594 }));
        const quiet = altered(calm(far), -4, () => {});
        const hitAgain = altered(far, 1, n => {
            n.player!.hp = 12;
        });
        for (const plan of [knightsSword, stallSword])
            for (const timeline of [
                [quiet, far, hitAgain],
                [far, hitAgain],
            ])
                expect(new Set((await play(plan, timeline)).phases)).toEqual(new Set(['exit-dungeon']));
        for (const plan of [knightsSword, stallSword]) {
            const { phases, walks } = await play(plan, [bare(last, 0, 15, true)]);
            expect(phases[0]).toBe('exit-dungeon');
            expect(walks.length).toBeGreaterThan(0);
        }
    });

    // recfix1, 2026-12-24T20-52: a restart at the rock with 3 Swordfish ended the leg on its kit, and the next one too
    test('a restart in the cave short of the kit goes on with what it holds, attacked or not', async () => {
        const [before, last] = [calm(three(states[0]!)), three(states.at(-1)!)];
        expect((await play(knightsSword, [before])).phases[0]).toBe('mine-blurite');
        expect((await play(knightsSword, [calm(last)])).phases[0]).toBe('exit-dungeon');
        expect((await play(knightsSword, [last])).phases[0]).toBe('exit-dungeon');
    });
});

/** With `more` in the bank beside the bars, which holds no fish without it. */
const maxing = (w: World, more: Record<string, number> = {}) =>
    next(knightsSword, viewOf(knightsSword, w, { bank: { 'Iron bar': 2, ...more }, journal: FED }));
const FISHED = { Swordfish: 20 };
const fish = (w: World, n: number) => w.inv('Swordfish', n, { id: 373 });
const ore = (w: World) => w.inv('Blurite ore', 1, { id: 668 });

const kitOver = (w: World) => knightsSword.kitUnless!(viewOf(knightsSword, w));

/** What `dive-food` takes from the bank on `w`. */
const asks = (w: World) =>
    (paramsOf(knightsSword, 'dive-food', viewOf(knightsSword, w)) as { kit: { least: number }[] }).kit[0]!;

describe('the kit of knights-sword', () => {
    test('it leaves the cave with little left, and goes down again with its food', () => {
        expect(maxing(fish(begun(3049, 9567, 12), 1))).toBe('mine-blurite');
        expect(maxing(begun(3049, 9567, 25))).toBe('leave-cave');
        expect(maxing(begun(3009, 3150, 31), FISHED)).toBe('dive-food');
        expect(maxing(fish(begun(3009, 3150, 31), 5), FISHED)).toBe('dive-food');
        // what the way there ate is no reason to turn back
        expect(maxing(fish(begun(3009, 3150, 31), 6))).toBe('enter-dungeon');
    });

    // a second dive with 6 to 9 pieces left in the bank failed three times and put the leg off
    test('a bank with less than a full dive of food gives what it has, down to the least a dive begins with', () => {
        const prep = ksPrep.kit!.find(k => k.count === 8)!;
        expect([prep.least, asks(begun(3009, 3150, 20)).least]).toEqual([6, 6]);
        // with enough to live on it takes what there is, and wants nothing
        expect(asks(fish(begun(3009, 3150, 40), 5))).toMatchObject({ least: 1, optional: true });
        // FixRead, 2026-12-24: a bank with 4 fish ended a leg whose ore and portrait were made
        const start = knightsSword.kit!.find(k => k.count === 10)!;
        expect([start.least, start.optional]).toEqual([1, true]);
        // so the quest is not begun on less than a dive takes
        const need = knightsSword.bankNeeds!.find(n => n.count === 6)!;
        const asked = [at(2977, 3342), begun(2977, 3342)].map(w => need.when!(viewOf(knightsSword, w)));
        expect(asked).toEqual([true, false]);
        expect(maxing(fish(begun(3009, 3150, 31), 6))).toBe('enter-dungeon');
        // played: hurt, one of them was eaten here first, and the 5 left were too few to go down with
        expect(maxing(fish(begun(3009, 3150, 21), 7))).toBe('eat-before-descent');
        expect(maxing(fish(begun(3009, 3150, 21), 6))).toBe('enter-dungeon');
        // eaten by the bank's own guard: what it healed counts as well, and an empty bank is not asked again
        expect(maxing(fish(begun(3009, 3150, 35), 5))).toBe('enter-dungeon');
        expect(maxing(fish(begun(3009, 3150, 35), 5), { Tuna: 1 })).toBe('dive-food');
        // Salmon and Tuna are food too, more of them for the same Hitpoints
        const tuna = (n: number, hp: number) => maxing(begun(3009, 3150, hp).inv('Tuna', n, { id: 361 }), FISHED);
        expect([tuna(6, 43), tuna(7, 33), tuna(8, 31)]).toEqual(['dive-food', 'dive-food', 'enter-dungeon']);
    });

    test('a bank with too little fish for a dive, or none: kebabs, with coins from a Man', () => {
        const coins = (n: number) => fish(begun(3009, 3150, 31), 2).inv('Coins', n, { id: 995 });
        // 45 Hitpoints short: nine kebabs, three to spare, and the gate both ways
        expect([maxing(coins(31)), maxing(coins(32))]).toEqual(['food-coins', 'food-kebabs']);
        expect(maxing(coins(31), { Coins: 500 })).toBe('food-purse');
        expect(maxing(coins(32), { Swordfish: 3 })).toBe('food-kebabs');
        expect(maxing(coins(32), { Swordfish: 4 })).toBe('dive-food');
        const junk = begun(3009, 3150, 31).inv('Kebab', 12, { id: 1971 }).inv('Bucket', 10, { id: 1925 });
        expect(maxing(junk)).toBe('food-room');
        expect(maxing(begun(3009, 3150, 40).inv('Kebab', 13, { id: 1971 }))).toBe('enter-dungeon');
    });

    test('bars that a death took are asked for only of an account that cannot smelt iron', () => {
        const smith = begun(3222, 3218).skill('Mining', 40);
        const asked = [at(2977, 3342), smith.skill('Smithing', 14), smith.skill('Smithing', 15)].map(w =>
            BARS.when!(viewOf(knightsSword, w)),
        );
        expect(asked).toEqual([true, true, false]);
    });

    test('is fetched for the ore, and never once that is in the pack', () => {
        expect(kitOver(begun(3009, 3150))).toBe(false);
        expect(kitOver(ore(begun(3009, 3150)))).toBe(true);
        expect(maxing(ore(begun(3009, 3150)))).toBe('thurgo-ask');
    });
});
