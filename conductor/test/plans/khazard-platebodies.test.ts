// The Khazard loop: which phase runs for a pack and a position, so that a restart anywhere goes on from there.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { MAX_XP } from '../../lib/xp';
import plan, { loadFor } from '../../plans/khazard-platebodies';
import { withIntents } from '../stock';

const ROCKS = { x: 2630, z: 3139 };
const ANVIL = { x: 2613, z: 3081 };
const ROAD = { x: 2621, z: 3110 };
const BANK = { x: 2612, z: 3093 };
const SLOTS = 28;
const STACKS = ['Nature rune', 'Coins'];

interface Opts {
    /** Over the kit: pickaxe, hammer and 700 natures. 0 takes an item out. */
    inv?: Record<string, number>;
    /** Over 10 Iron bars, nine of them spare. */
    bank?: Record<string, number>;
    /** The bank has not been seen. */
    unseen?: boolean;
    worn?: string[];
    at?: { x: number; z: number };
    /** Looks at the Guild's staves, and whether the leg may still wait logged out. */
    asked?: number;
    waitsOut?: boolean;
    /** XP short of 99. */
    short?: { Magic?: number; Smithing?: number; Slayer?: number };
}
function view({
    inv = {},
    bank = {},
    worn = ['Staff of fire'],
    at = ROCKS,
    short = {},
    unseen = false,
    asked = 0,
    waitsOut = false,
}: Opts): PlanView {
    const pack = Object.entries({ 'Rune pickaxe': 1, Hammer: 1, 'Nature rune': 700, ...inv }).filter(([, n]) => n > 0);
    const slots = pack.reduce((n, [name, count]) => n + (STACKS.includes(name) ? 1 : count), 0);
    const left = { Magic: 500_000, Smithing: 500_000, ...short };
    const held = (n: string) => pack.find(([name]) => name === n)?.[1] ?? 0;
    return {
        state: {
            player: { worldX: at.x, worldZ: at.z, level: 0 },
            inventory: pack.map(([name, count]) => ({ name, count })),
            equipment: worn.map(name => ({ name })),
            skills: Object.entries(left).map(([name, n]) => ({ name, experience: MAX_XP - n })),
            groundItems: [],
        },
        waitsOut,
        runs: () => asked,
        count: () => asked,
        inv: withIntents(held),
        held: withIntents(n => held(n) + (worn.includes(n) ? 1 : 0)),
        questDone: () => false,
        worn: (n: string) => (worn.includes(n) ? 1 : 0),
        bank: unseen ? () => undefined : withIntents(n => ({ 'Iron bar': 10, ...bank })[n] ?? 0),
        level: (s: string) => ((left as Record<string, number>)[s] === 0 ? 99 : 90),
        x: at.x,
        z: at.z,
        within: (a: { x: number; z: number; radius: number }) =>
            Math.max(Math.abs(a.x - at.x), Math.abs(a.z - at.z)) <= a.radius,
        coins: held('Coins'),
        full: slots >= SLOTS,
        free: SLOTS - slots,
    } as unknown as PlanView;
}
const phaseOf = (o: Opts) => {
    const v = view(o);
    return plan.phases.find(p => !p.when || p.when(v))?.name;
};
const paramsOf = (name: string, o: Opts) => {
    const p = plan.phases.find(ph => ph.name === name)!.params;
    return typeof p === 'function' ? p(view(o)) : p;
};
const dead = (o: Opts) => plan.deadEnds!['no-natures']!(view(o));
const noStaff = (o: Opts) => plan.deadEnds!['no-staff']!(view(o));
const starts = (o: Opts) => Object.values(plan.requires!).every(r => r(view(o)));

test('with no staff at the Guild it ends once the waits logged out are used up, the bars held forged first', () => {
    const none = { worn: [], asked: 1 };
    expect(phaseOf(none)).toBe('dead-end');
    expect(noStaff(none)).toBe(true);
    expect(noStaff({ ...none, waitsOut: true })).toBe(false);
    expect(noStaff({ ...none, asked: 0 })).toBe(false);
    expect(noStaff({ ...none, bank: { 'Staff of fire': 1 } })).toBe(false);
    expect(noStaff({ ...none, inv: { 'Iron bar': 25 } })).toBe(false);
});

describe('khazard-platebodies: a loop', () => {
    test('mines, casts what the run is too short for, and goes by the bank with coins', () => {
        expect(phaseOf({})).toBe('mine');
        const full = { 'Iron ore': 9, 'Iron bar': 15, Coins: 1680 };
        expect(phaseOf({ inv: full })).toBe('cast');
        expect(paramsOf('cast', { inv: full })).toMatchObject({ count: 3 });
        const load = { 'Iron ore': 6, 'Iron bar': 18, Coins: 1680 };
        expect(phaseOf({ inv: load })).toBe('to-bank');
        expect(phaseOf({ inv: load, at: ROAD })).toBe('to-bank');
        expect(phaseOf({ inv: load, at: BANK })).toBe('swap');
        expect(paramsOf('swap', { inv: load, at: BANK })).toEqual({
            area: expect.anything(),
            deposit: [{ item: 'Coins' }],
            withdraw: [{ item: 'Iron bar', count: 1, upTo: true }],
        });
        expect(phaseOf({ inv: { 'Iron ore': 1, 'Iron bar': 24 }, at: BANK })).toBe('to-anvil');
    });
    test('with no coins yet it mines all 25 and goes straight to the anvil', () => {
        expect(paramsOf('mine', { inv: { 'Iron ore': 4 } })).toMatchObject({ count: 21 });
        expect(phaseOf({ inv: { 'Iron ore': 6, 'Iron bar': 18 } })).toBe('mine');
        expect(phaseOf({ inv: { 'Iron ore': 6, 'Iron bar': 19 } })).toBe('to-anvil');
    });
    test('a gem in the last slot is dropped for the ore, the coins never', () => {
        const stuck = { inv: { 'Iron ore': 5, 'Iron bar': 18, Coins: 1680, 'Uncut emerald': 1 } };
        expect(phaseOf(stuck)).toBe('last-ore');
        expect(paramsOf('last-ore', stuck)).toMatchObject({ count: 1, makeRoom: ['^uncut '] });
    });
    test('at the anvil it casts the rest, then smiths, then goes back', () => {
        expect(phaseOf({ inv: { 'Iron ore': 2, 'Iron bar': 23 }, at: ANVIL })).toBe('cast-rest');
        expect(phaseOf({ inv: { 'Iron bar': 25 }, at: ANVIL })).toBe('smith');
        expect(phaseOf({ inv: { 'Iron platebody': 5 }, at: ANVIL })).toBe('to-mine');
    });
    test('a platebody still held when the pack is full is alched, for the last ore has no other slot', () => {
        const full = { 'Iron platebody': 2, 'Iron ore': 4, 'Iron bar': 19 };
        expect(phaseOf({ inv: full })).toBe('alch-rest');
        expect(phaseOf({ inv: { ...full, 'Iron platebody': 1, 'Iron bar': 18, 'Iron ore': 5, Coins: 336 } })).toBe(
            'alch-rest',
        );
    });
    test('the way out goes round by the side the load ended on, and straight on from the road', () => {
        const load = { 'Iron ore': 6, 'Iron bar': 19 };
        const first = (at: { x: number; z: number }) =>
            (paramsOf('to-anvil', { inv: load, at }) as { waypoints: { x: number; z: number }[] }).waypoints[0];
        expect(first({ x: 2627, z: 3141 })).toEqual({ x: 2621, z: 3131 });
        expect(first({ x: 2637, z: 3138 })).toEqual({ x: 2620, z: 3114 });
        expect(first(ROAD)).toBeUndefined();
    });
});

describe('khazard-platebodies: the spare bars', () => {
    const none = { 'Iron bar': 1 };
    test('with only the bar the next part takes, the first load goes to the bank, one bar a later loop', () => {
        // 500,000 XP are 22 loops
        expect(paramsOf('mine', { bank: none })).toMatchObject({ count: 21 });
        const load = { 'Iron ore': 5, 'Iron bar': 16 };
        expect(phaseOf({ inv: load, bank: none })).toBe('to-bank');
        expect(phaseOf({ inv: load, bank: none, at: BANK })).toBe('cast-rest');
        const cast = { 'Iron bar': 21 };
        expect(phaseOf({ inv: cast, bank: none, at: BANK })).toBe('swap');
        const { depositAllExcept } = paramsOf('swap', { inv: cast, bank: none, at: BANK }) as {
            depositAllExcept: unknown[];
        };
        expect(depositAllExcept).not.toContain('Iron bar');
        expect(phaseOf({ bank: { 'Iron bar': 22 }, at: BANK })).toBe('to-mine');
    });
    test('none left with few loops to go: 24, straight to the anvil with the coins, and the bars over stay', () => {
        const few = { bank: none, short: { Smithing: 90_000 } };
        const load = { 'Iron ore': 6, 'Iron bar': 18, Coins: 1680 };
        expect(phaseOf({ ...few, inv: load })).toBe('to-anvil');
        expect(phaseOf({ ...few, inv: { 'Iron bar': 24, Coins: 1680 }, at: ANVIL })).toBe('smith');
        const over = { 'Iron bar': 4, 'Iron platebody': 4, Coins: 1680 };
        expect(phaseOf({ ...few, inv: over, at: ANVIL })).toBe('to-mine');
        expect(paramsOf('mine', { ...few, inv: { 'Iron bar': 4, Coins: 3024 } })).toMatchObject({ count: 20 });
    });
    test('a bank not seen yet is looked into, and its last bar never taken', () => {
        const o = { inv: { 'Iron ore': 6, 'Iron bar': 18, Coins: 1680 }, unseen: true };
        expect(phaseOf(o)).toBe('to-bank');
        expect(paramsOf('swap', o)).toMatchObject({ deposit: [{ item: 'Coins' }], withdraw: [] });
        // seen now: with spares it takes one, with Dunstan's alone it goes on
        const seen = { 'Iron ore': 1, 'Iron bar': 23 };
        expect(phaseOf({ inv: seen, at: BANK })).toBe('swap');
        expect(paramsOf('swap', { inv: seen, at: BANK })).toMatchObject({ deposit: [], withdraw: [{ count: 1 }] });
        expect(phaseOf({ inv: seen, at: BANK, bank: none, short: { Smithing: 90_000 } })).toBe('to-anvil');
    });
    test('the load that took the last spare is forged, and the next one restocks', () => {
        for (const Smithing of [500_000, 140_000]) {
            const o = { bank: none, short: { Smithing } };
            expect(phaseOf({ ...o, inv: { 'Iron ore': 1, 'Iron bar': 24 }, at: BANK })).toBe('to-anvil');
            expect(phaseOf({ ...o, inv: { 'Iron bar': 25 }, at: ANVIL })).toBe('smith');
        }
    });
    test('with the runes spent no bar is fetched for bars that make no platebody more', () => {
        const spent = { 'Nature rune': 0, 'Iron bar': 23, 'Iron ore': 1, Coins: 1680 };
        expect(phaseOf({ inv: spent })).toBe('to-anvil');
    });
    test('a load that needs no bar keeps off the bank, coins held or not', () => {
        const last = { short: { Magic: 0, Smithing: 7_000 }, inv: { 'Iron ore': 4, 'Iron bar': 6, Coins: 1680 } };
        expect(phaseOf(last)).toBe('to-anvil');
    });
});

describe('khazard-platebodies: a restart', () => {
    test.each([
        ['on the way out', { inv: { 'Iron ore': 3, 'Iron bar': 22 }, at: ROAD }, 'to-anvil'],
        ['with part of the load forged', { inv: { 'Iron bar': 10, 'Iron platebody': 3 }, at: ANVIL }, 'smith'],
        ['with coins at the anvil', { inv: { 'Iron bar': 24, Coins: 1680 }, at: ANVIL }, 'smith'],
        ['on the way back', { inv: { 'Iron platebody': 2, Coins: 1008 }, at: ROAD }, 'to-mine'],
        ['with part of a load mined', { inv: { 'Iron ore': 2, 'Iron bar': 6 } }, 'mine'],
        ['with the staff in the pack', { inv: { 'Staff of fire': 1 }, worn: [] }, 'wield-fire'],
    ] as [string, Opts, string][])('%s goes on from there', (_, o, name) => expect(phaseOf(o)).toBe(name));

    test('gear lost to a death, or a pack with other things in it, goes by the bank', () => {
        expect(phaseOf({ inv: { 'Rune pickaxe': 0 }, bank: { 'Rune pickaxe': 1 } })).toBe('fetch');
        expect(phaseOf({ inv: { Hammer: 0 }, bank: { Hammer: 1 } })).toBe('fetch');
        expect(phaseOf({ worn: [], bank: { 'Staff of fire': 1 }, at: BANK })).toBe('fetch');
        expect(phaseOf({ inv: { 'Law rune': 150 } })).toBe('fetch');
        // coins are no clutter: they go into the bank with the first load
        expect(phaseOf({ inv: { Coins: 8437 } })).toBe('mine');
    });
});

describe('khazard-platebodies: one Hammer', () => {
    test('a second bank visit takes only the tools that are not held', () => {
        // wielding the staff put the bow in the pack, so the bank is opened again (c6fresh1, 2026-12-23)
        const o: Opts = { inv: { 'Magic shortbow': 1 }, bank: { Hammer: 1 }, at: BANK };
        expect(phaseOf(o)).toBe('fetch');
        const names = (paramsOf('fetch', o) as { withdraw: object[] }).withdraw.flatMap(w =>
            'item' in w ? w.item : [],
        );
        expect(names).toEqual(['Nature rune']);
        const none = paramsOf('fetch', { inv: { Hammer: 0 }, bank: { Hammer: 2 }, at: BANK });
        expect(none).toMatchObject({
            withdraw: [{ best: 'pickaxe' }, { item: 'Hammer', count: 1, upTo: true }, { item: 'Nature rune' }],
        });
    });

    test('a spare one is dropped, and its slot takes the last ore', () => {
        const stuck = { Hammer: 2, 'Iron ore': 5, 'Iron bar': 19 };
        expect(phaseOf({ inv: stuck })).toBe('drop-spare-hammer');
        expect(paramsOf('drop-spare-hammer', { inv: stuck })).toEqual({ drop: [{ item: '^Hammer$', count: 1 }] });
        expect(phaseOf({ inv: { ...stuck, Hammer: 1 } })).toBe('mine');
    });
});

describe('khazard-platebodies: a Hammer or Staff of fire no bank holds', () => {
    const GUILD = { x: 2595, z: 3088 };
    test('the staff is bought at the Guild, with coins from the bank first', () => {
        const lost = { worn: [], bank: { Coins: 50_000 }, at: BANK };
        expect(phaseOf(lost)).toBe('fetch');
        expect(paramsOf('fetch', lost)).toMatchObject({
            withdraw: expect.arrayContaining([{ item: 'Coins', count: 2000, upTo: true }]),
            depositAllExcept: expect.arrayContaining(['Coins']),
        });
        const paid = { ...lost, inv: { Coins: 2000 } };
        expect(phaseOf(paid)).toBe('to-guild');
        expect(phaseOf({ ...paid, at: GUILD })).toBe('buy-staff');
        // bought: put on, and the change goes along to the mine
        const bought = { inv: { 'Staff of fire': 1, Coins: 500 }, worn: [], at: GUILD };
        expect(phaseOf(bought)).toBe('wield-fire');
        expect(phaseOf({ ...bought, inv: { Coins: 500 }, worn: ['Staff of fire'] })).toBe('to-mine');
    });
    test('with nothing but Magic left on the route it waits little for the staff: it is asked for again and again', () => {
        const at = { worn: [], inv: { Coins: 2000 }, bank: {}, at: GUILD };
        const patience = (short: Opts['short']) =>
            (paramsOf('buy-staff', { ...at, short }) as { patience: number }).patience;
        expect([patience({}), patience({ Slayer: 0 }), patience({ Smithing: 0 })]).toEqual([1_050, 1_050, 1_050]);
        expect(patience({ Slayer: 0, Smithing: 0 })).toBe(100);
    });
    test('the hammer is bought by the mine', () => {
        const lost = { inv: { Hammer: 0 }, bank: { Coins: 50_000 }, at: BANK };
        expect(phaseOf(lost)).toBe('fetch');
        expect(phaseOf({ ...lost, inv: { Hammer: 0, Coins: 10 } })).toBe('buy-hammer');
        // from the Guild's floor 1 a spot with no floor led upstairs
        expect(paramsOf('buy-hammer', lost)).toMatchObject({ at: { level: 0 } });
    });
    test('the plan starts with coins for one, and refuses without', () => {
        expect(starts({})).toBe(true);
        expect(starts({ inv: { Hammer: 0 }, worn: [] })).toBe(false);
        expect(starts({ inv: { Hammer: 0 }, worn: [], bank: { Coins: 2000 } })).toBe(true);
        expect(starts({ inv: { 'Rune pickaxe': 0 }, bank: { Coins: 90_000 } })).toBe(false);
    });
});

describe('khazard-platebodies: runes', () => {
    test('banked natures are fetched; with none anywhere it forges the bars held and stops', () => {
        expect(phaseOf({ inv: { 'Nature rune': 0 }, bank: { 'Nature rune': 50 } })).toBe('fetch');
        for (const inv of [{}, { 'Iron ore': 25 }] as Record<string, number>[]) {
            const out = { inv: { 'Nature rune': 0, ...inv } };
            expect(phaseOf(out)).toBe('dead-end');
            expect(dead(out)).toBe(true);
        }
        expect(dead({})).toBe(false);
        expect(dead({ inv: { 'Nature rune': 0 }, bank: { 'Nature rune': 50 } })).toBe(false);
        expect(dead({ inv: { 'Nature rune': 0, 'Iron bar': 25 } })).toBe(false);
        expect(phaseOf({ inv: { 'Nature rune': 0, 'Iron bar': 25 } })).toBe('to-anvil');
        expect(phaseOf({ inv: { 'Nature rune': 0, 'Iron bar': 25 }, at: ANVIL })).toBe('smith');
        expect(phaseOf({ inv: { 'Nature rune': 0, 'Iron platebody': 5 }, at: ANVIL })).toBe('dead-end');
        // out in the middle of a load: the bars are forged, the ore is kept
        const mid = { 'Nature rune': 0, 'Iron ore': 5, 'Iron bar': 13 };
        expect(starts({ inv: mid })).toBe(true);
        expect(phaseOf({ inv: mid })).toBe('to-anvil');
        expect(phaseOf({ inv: mid, at: ANVIL })).toBe('smith');
    });
});

/** 500,000 Smithing XP is 108 platebodies: 540 bars, ten of them banked. */
const CASTS = 530;
const backWith = (natures: number, at = ROAD) => phaseOf({ inv: { 'Nature rune': natures, 'Iron platebody': 5 }, at });
test('khazard-platebodies: with no Nature rune anywhere it ends before it fetches its kit', () => {
    const none = { 'Nature rune': 0, Hammer: 0, 'Rune pickaxe': 0 };
    expect(phaseOf({ inv: none, worn: [], bank: { Hammer: 1, 'Rune pickaxe': 1, 'Staff of fire': 1 } })).toBe(
        'dead-end',
    );
});

describe('khazard-platebodies: Natures short', () => {
    test('the platebodies are alched only with what the ore left to cast does not need', () => {
        expect(backWith(CASTS + 5)).toBe('to-mine');
        expect(backWith(CASTS + 4)).toBe('to-mine-dropping');
        // what the run had no time for
        expect(backWith(CASTS + 4, ROCKS)).toBe('drop-rest');
        expect(backWith(CASTS + 5, ROCKS)).toBe('mine');
    });
    test('with none to drop the way back and the rocks are the same', () => {
        expect(phaseOf({ inv: { 'Nature rune': 5 }, at: ROAD })).toBe('to-mine');
        expect(phaseOf({ inv: { 'Nature rune': 5 } })).toBe('mine');
    });
});

describe('khazard-platebodies: the end', () => {
    test('the last load is no more than Smithing needs, in whole platebodies', () => {
        expect(loadFor(view({}))).toBe(25);
        // Magic there already: 5 ore pay 4,687.5
        expect(loadFor(view({ short: { Magic: 0, Smithing: 4_000 } }))).toBe(5);
        expect(loadFor(view({ short: { Magic: 0, Smithing: 9_000 } }))).toBe(10);
        // Magic takes 12 casts, Smithing 5 ore
        expect(loadFor(view({ short: { Magic: 12 * 1325, Smithing: 4_000 } }))).toBe(12);
    });
    test('the load wanted does not move as it is cast', () => {
        const before = { short: { Magic: 12 * 1325, Smithing: 4_000 }, inv: { 'Iron ore': 12 } };
        const after = {
            short: { Magic: 9 * 1325, Smithing: 4_000 - 3 * 312.5 },
            inv: { 'Iron ore': 9, 'Iron bar': 3 },
        };
        expect(loadFor(view(before))).toBe(loadFor(view(after)));
    });
    test('Magic 99 first: it goes on to Smithing 99', () => {
        const short = { Magic: 0 };
        expect(phaseOf({ short })).toBe('mine');
        expect(phaseOf({ short, inv: { 'Iron bar': 25 }, at: ANVIL })).toBe('smith');
        expect(plan.until!(view({ short }))).toBe(false);
    });
    test('Smithing 99 first: only casts are left, the bars are dropped and never forged', () => {
        const short = { Smithing: 0 };
        expect(phaseOf({ short, inv: { 'Iron bar': 25 }, at: ANVIL })).toBe('to-mine');
        // the bars are no part of the load: it still mines
        expect(phaseOf({ short, inv: { 'Iron bar': 25 } })).toBe('last-ore');
        expect(paramsOf('last-ore', { short, inv: { 'Iron bar': 25 } })).toMatchObject({
            makeRoom: ['^Iron bar$', '^uncut '],
        });
        expect(phaseOf({ short, inv: { 'Iron ore': 5, 'Iron bar': 20 } })).toBe('cast-all');
        expect(phaseOf({ short: { Smithing: 0, Magic: 3 * 1325 }, inv: { 'Iron ore': 3 } })).toBe('cast-all');
    });
    test('it ends at both 99s, once the platebodies held are alched or the runes are out', () => {
        const short = { Magic: 0, Smithing: 0 };
        expect(phaseOf({ short, inv: { 'Iron platebody': 5 }, at: ANVIL })).toBe('alch-last');
        expect(plan.until!(view({ short, inv: { 'Iron platebody': 5 } }))).toBe(false);
        expect(plan.until!(view({ short }))).toBe(true);
        expect(plan.until!(view({ short, inv: { 'Iron platebody': 5, 'Nature rune': 0 } }))).toBe(true);
    });
});
