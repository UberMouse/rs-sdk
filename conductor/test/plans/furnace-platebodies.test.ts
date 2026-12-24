// Smithing 99 at the furnace: which phase runs for a pack, a bank and a position, so that a restart anywhere goes on from there.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { MAX_XP } from '../../lib/xp';
import plan, { hammerCoins } from '../../plans/furnace-platebodies';
import { barsShort, platesLeft } from '../../plans/lib/ironman';
import { next, paramsOf as paramsAt, viewOf } from '../view';
import { world } from '../world';

const MINE = { x: 2604, z: 3235 };
const FURNACE = { x: 2600, z: 3310 };
const YANILLE = { x: 2612, z: 3093 };
const ANVIL = { x: 2613, z: 3081 };

interface Opts {
    inv?: Record<string, number>;
    bank?: Record<string, number>;
    at?: { x: number; z: number };
    /** Smithing XP short of 99. */
    short?: number;
}
function view({ inv = {}, bank = {}, at = MINE, short = 500_000 }: Opts): PlanView {
    const w = world()
        .player({ at })
        .levels({}, 90)
        .skill('Smithing', short <= 0 ? 99 : 90, MAX_XP - short);
    return viewOf(plan, w.pack(inv).equipment({ name: 'Rune pickaxe', id: 1275 }), { bank: { Hammer: 1, ...bank } });
}
const phaseOf = (o: Opts) => next(plan, view(o));
const paramsOf = (name: string, o: Opts) => paramsAt(plan, name, view(o));

describe('the bars Smithing 99 takes', () => {
    test('whole platebodies, the bars held or banked taken off', () => {
        // a platebody of new bars pays 4,687.5, of bars already made 3,125
        expect(platesLeft(view({ short: 4_687 }))).toBe(1);
        expect(platesLeft(view({ short: 4_688 }))).toBe(2);
        expect(barsShort(view({ short: 4_687, inv: { 'Iron bar': 3 } }))).toBe(7);
        expect(barsShort(view({ short: 3_125, bank: { 'Iron bar': 5 } }))).toBe(0);
        expect(barsShort(view({ short: 0 }))).toBe(0);
    });
});

describe('furnace-platebodies', () => {
    test('a trip: rocks, furnace, bank, rocks', () => {
        expect(phaseOf({})).toBe('mine');
        expect(phaseOf({ inv: { 'Iron ore': 27 } })).toBe('mine');
        expect(phaseOf({ inv: { 'Iron ore': 28 } })).toBe('to-furnace');
        expect(phaseOf({ inv: { 'Iron ore': 27, 'Uncut sapphire': 1 } })).toBe('to-furnace');
        expect(phaseOf({ inv: { 'Iron ore': 28 }, at: FURNACE })).toBe('smelt');
        expect(phaseOf({ inv: { 'Iron ore': 3, 'Iron bar': 9 }, at: FURNACE })).toBe('smelt');
        expect(phaseOf({ inv: { 'Iron bar': 14 }, at: FURNACE })).toBe('bank-bars');
        expect(phaseOf({ at: FURNACE })).toBe('to-mine');
    });
    test('what the pack brought is banked first', () => {
        expect(phaseOf({ inv: { 'Nature rune': 3, Coins: 9_000 } })).toBe('kit');
        expect(phaseOf({ inv: { 'Uncut ruby': 1 } })).toBe('mine');
    });
    test('the last trip mines two ores a bar still missing', () => {
        expect(paramsOf('mine', { short: 4_000, bank: { 'Iron bar': 2 } })).toMatchObject({ count: 6 });
        expect(phaseOf({ short: 4_000, bank: { 'Iron bar': 2 }, inv: { 'Iron ore': 6 } })).toBe('to-furnace');
    });
    test('with the bars made it forges at Yanille, Hammer first', () => {
        const made = { short: 20_000, bank: { 'Iron bar': 40 } };
        expect(phaseOf({ ...made, at: YANILLE })).toBe('load-bars');
        const loaded = { short: 20_000, bank: { 'Iron bar': 15 }, inv: { Hammer: 1, 'Iron bar': 25 } };
        expect(phaseOf({ ...loaded, at: YANILLE })).toBe('to-anvil');
        expect(phaseOf({ ...loaded, at: ANVIL })).toBe('smith');
        const forged = { ...made, inv: { Hammer: 1, 'Iron platebody': 5 }, at: ANVIL };
        expect(phaseOf(forged)).toBe('load-bars');
    });
    test('a Hammer no bank holds is bought on the way', () => {
        const none = { short: 20_000, bank: { 'Iron bar': 40, Hammer: 0 } };
        expect(hammerCoins(view(none))).toBe(10);
        expect(hammerCoins(view({}))).toBe(0);
        expect(phaseOf({ ...none, bank: { ...none.bank, Coins: 90 } })).toBe('hammer-coins');
        expect(phaseOf({ ...none, inv: { Coins: 10 } })).toBe('buy-hammer');
        // all the coins there are
        expect(phaseOf({ ...none, inv: { Coins: 1 } })).toBe('buy-hammer');
    });
    test('it ends at Smithing 99', () => {
        expect(plan.until!(view({ short: 0 }))).toBe(true);
        expect(plan.until!(view({}))).toBe(false);
    });
});

/** A pickaxe in the pack, not worn. */
const packed = (pick: string, levels: Record<string, number>) =>
    world()
        .player({ at: MINE })
        .levels({ Smithing: 84, Mining: 60, Attack: 1, ...levels })
        .inv(pick, 1, { id: 1271 });
const past = { bank: { 'Iron bar': 0, Hammer: 1 } };

const atAttack = (attack: number, ore = 0) => {
    const w = packed('Adamant pickaxe', { Attack: attack });
    return next(plan, viewOf(plan, ore > 0 ? w.inv('Iron ore', ore, { id: 440 }) : w, past));
};

const starts = (pick: string, mining: number) =>
    Object.values(plan.requires!).every(ok => ok(viewOf(plan, packed(pick, { Mining: mining }), past)));

describe('an account made for Smithing alone', () => {
    test('at Attack 1 the pickaxe stays in the pack and a load is 27 ore', () => {
        expect(atAttack(40)).toBe('wield-pickaxe');
        expect(atAttack(1)).toBe('mine');
        expect(atAttack(1, 26)).toBe('mine');
        expect(atAttack(1, 27)).toBe('to-furnace');
    });

    test('Mining 39 does with the Adamant pickaxe, not with the Rune one', () => {
        expect(starts('Adamant pickaxe', 39)).toBe(true);
        expect(starts('Adamant pickaxe', 30)).toBe(false);
        expect(starts('Rune pickaxe', 39)).toBe(false);
        expect(starts('Rune pickaxe', 41)).toBe(true);
    });
});
