// The magic-blast-giants phase choice: Wind Strike below Magic 41, Wind Blast from there, each with its own runes.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { leastFood } from '../../lib/food';
import { countItems } from '../../lib/items';
import type { PlanView } from '../../lib/plan';
import { xpForLevel } from '../../lib/xp';
import { type Fill, type ItemSpec, pattern, toFill } from '../../lib/intents';
import plan from '../../plans/magic-blast-giants';
import combatTask from '../../tasks/combat';
import { simulate } from '../simulate';
import { world } from '../world';

// 9834 is the dungeon, 3434 the surface by Zaff.
const view = (
    items: Record<string, number>,
    magic: number,
    { ran = ['bank-east'], z = 9834, staff = true, combat = 47 } = {},
): PlanView => {
    const state = {
        player: { combatLevel: combat, worldX: 3107, worldZ: z, level: 0 },
        equipment: staff ? [{ name: 'Staff of air' }] : [],
        inventory: Object.entries(items).map(([name, n], slot) => ({ slot, name, count: n, optionsWithIndex: [] })),
    };
    return {
        state,
        combatLevel: combat,
        inv: (item: ItemSpec) => countItems(state as unknown as BotWorldState, pattern(item)),
        level: () => magic,
        free: 10,
        runs: (phase: string) => (ran.includes(phase) ? 1 : 0),
    } as unknown as PlanView;
};
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const phase = (name: string) => plan.phases.find(p => p.name === name)!;
const surface = { z: 3434 };

const admits = (combat: number) => Object.values(plan.requires!).every(r => r(view({}, 1, { combat })));

describe('magic-blast-giants', () => {
    test('the staff is wielded as soon as it is held, above ground too', () => {
        expect(first(view({ 'Staff of air': 1, 'Mind rune': 100, Salmon: 8 }, 1, { ...surface, staff: false }))).toBe(
            'wield-staff',
        );
    });

    test('below Magic 41 it strikes, from 41 it blasts', () => {
        const pack = { 'Mind rune': 100, 'Death rune': 120, Salmon: 8 };
        expect(first(view(pack, 1))).toBe('strike');
        expect(first(view(pack, 41))).toBe('cast');
    });

    test('the strike phase ends at 41, so the blast phase takes over', () => {
        expect(phase('strike').until!(view({ Salmon: 8 }, 40))).toBe(false);
        expect(phase('strike').until!(view({ Salmon: 8 }, 41))).toBe(true);
    });

    test('low on food underground it leaves the giants, striking or blasting', () => {
        const pack = { 'Mind rune': 100, 'Death rune': 120, Salmon: 2 };
        expect(first(view(pack, 1))).toBe('leave-giants');
        expect(first(view(pack, 41))).toBe('leave-giants');
        expect(phase('leave-giants').params).toMatchObject({ flee: true, to: { level: 0 } });
    });

    test('out of runes underground it leaves before going to the shop', () => {
        expect(first(view({ Salmon: 8 }, 41))).toBe('leave-giants');
        expect(first(view({ 'Death rune': 120, Salmon: 8 }, 20))).toBe('leave-giants');
    });

    test('once out, low on food it restocks and then goes back', () => {
        const pack = { 'Mind rune': 100, 'Death rune': 120 };
        for (const magic of [1, 41]) {
            const ran = { ...surface, ran: ['bank-east', 'aubury-death'] };
            expect(first(view(pack, magic, ran))).toBe('restock');
            expect(first(view({ ...pack, Salmon: 8 }, magic, ran))).toBe('to-giants');
        }
    });

    test('the combat phases end on low food, with some left for the walk out', () => {
        for (const [name, magic] of [
            ['strike', 1],
            ['cast', 41],
        ] as const) {
            expect(phase(name).until!(view({ Salmon: 1 }, magic))).toBe(true);
            expect(phase(name).until!(view({ Salmon: 2 }, magic))).toBe(false);
        }
    });

    test('from Prayer 43 both combat phases flick Protect from Melee, below it they pray nothing', () => {
        for (const name of ['strike', 'cast']) {
            const params = (prayer: number, points = prayer) =>
                (phase(name).params as (v: PlanView) => object)({
                    level: () => prayer,
                    state: { prayers: { prayerPoints: points } },
                } as unknown as PlanView);
            expect(params(43)).toMatchObject({ prayers: ['Protect from Melee'], flick: 'Protect from Melee' });
            expect(params(42)).not.toHaveProperty('prayers');
            expect(params(43, 0)).not.toHaveProperty('prayers');
        }
    });

    test('at 66 it walks out, and the plan is met only once out', () => {
        const pack = { 'Death rune': 60, Salmon: 8 };
        expect(phase('cast').until!(view(pack, 66))).toBe(true);
        expect(first(view(pack, 66))).toBe('leave-giants');
        expect(plan.until!(view(pack, 66))).toBe(false);
        expect(plan.until!(view(pack, 66, surface))).toBe(true);
    });

    test('other fish make up what the bank is short of, Trout kept for last', () => {
        const pack = { 'Mind rune': 100, 'Death rune': 120, Tuna: 8 };
        expect(first(view(pack, 41))).toBe('cast');
        const fills = (phase('restock').params as { withdraw: Fill[] }).withdraw;
        const takes = (bank: Record<string, number>) =>
            fills.map(f =>
                toFill(f, { held: () => 0, bank: n => bank[n] ?? 0, level: () => 99, questDone: () => true }),
            );
        expect(takes({ Trout: 40, Salmon: 8, Tuna: 30 })[0]).toEqual([
            { item: 'Salmon', count: 8 },
            { item: 'Tuna', count: 8 },
        ]);
        expect(takes({ Trout: 14 })).toEqual([[], [{ item: 'Trout', count: 4 }]]);
    });

    test('the staves come before any rune', () => {
        expect(first(view({ Coins: 12000, Salmon: 8 }, 1, { ...surface, staff: false }))).toBe('zaff');
    });

    test('below 41 it buys Mind runes, then Death runes ahead, then walks', () => {
        expect(first(view({ Salmon: 8 }, 1, surface))).toBe('aubury-mind');
        expect(first(view({ 'Mind rune': 150, Salmon: 8 }, 1, surface))).toBe('aubury-death');
        const ran = { ...surface, ran: ['bank-east', 'aubury-death'] };
        expect(first(view({ 'Mind rune': 150, Salmon: 8 }, 1, ran))).toBe('to-giants');
    });

    test('a start at 41 or more buys no Mind runes', () => {
        expect(first(view({ Salmon: 8 }, 41, surface))).toBe('aubury-death');
    });

    test('out of Mind runes below 41 it buys more, Death runes notwithstanding', () => {
        expect(first(view({ 'Death rune': 120, Salmon: 8 }, 20, surface))).toBe('aubury-mind');
    });

    test('a part fill that can still cast goes on to the giants; none left goes back to Aubury', () => {
        const ran = { ...surface, ran: ['bank-east', 'aubury-death'] };
        expect(first(view({ 'Death rune': 60, Salmon: 8 }, 41, ran))).toBe('to-giants');
        expect(first(view({ Salmon: 8 }, 41, ran))).toBe('aubury-death');
    });

    test('a failed rune order hands the turn on instead of ending the plan', () => {
        for (const name of ['aubury-mind', 'aubury-death']) {
            expect(phase(name).onFail).toBe('continue');
            expect(phase(name).maxFails).toBeGreaterThan(3);
        }
    });

    test('a fight that gives up on a giant is run again, not skipped', () => {
        for (const name of ['strike', 'cast']) {
            expect(phase(name).onFail).toBe('retry');
            expect(phase(name).maxFails).toBeGreaterThan(1);
        }
    });

    test('with the failed buy skipped and no runes, no other phase applies', () => {
        const v = view({ Salmon: 8 }, 41, { ...surface, ran: ['bank-east', 'aubury-death'] });
        expect(plan.phases.filter(p => p.name !== 'aubury-death' && (!p.when || p.when(v)))).toEqual([]);
    });

    test('the bank is asked for what the bank phase takes', () => {
        const take = (phase('bank-east').params as { withdraw: { item: string; count: number }[] }).withdraw;
        expect(plan.bankNeeds).toEqual([
            { item: 'Coins', count: take.find(t => t.item === 'Coins')!.count },
            { item: leastFood(7), count: 4 },
        ]);
    });

    test('it needs combat 23, the least the combat task takes a level-28 giant at', () => {
        expect(admits(22)).toBe(false);
        expect(admits(23)).toBe(true);
    });

    test('the 12k coins are asked for only until the staff is held: a restart goes on with what is left', () => {
        expect(plan.needsUnless!(view({ Coins: 9000 }, 1, surface))).toBe(true);
        expect(plan.needsUnless!(view({ Coins: 9000 }, 1, { ...surface, staff: false }))).toBe(false);
    });
});

describe('magic-blast-giants: a Body talisman a giant drops', () => {
    const AT = { x: 3107, z: 9834 };
    const GIANT = 7;
    const bare = world()
        .player({ at: AT })
        .skill('Magic', 41, xpForLevel(41))
        .equipment({ name: 'Staff of air', id: 1381 })
        .inv('Death rune', 120, { id: 560 })
        .inv('Salmon', 8, { id: 329 });
    const giant = bare.npc('Hill Giant', AT.x + 1, AT.z, { index: GIANT, options: ['Attack'] });

    test('the blast phase picks it up', async () => {
        const params = (phase('cast').params as (v: PlanView) => Record<string, unknown>)({
            level: () => 41,
            state: { prayers: { prayerPoints: 0 } },
        } as unknown as PlanView);
        const r = await simulate(combatTask, {
            params,
            timeline: giant.series(30, (w, i) => {
                // a cast pays its Magic xp as it leaves, then the bot fights the giant until it dies
                const cast = w.skill('Magic', 41, xpForLevel(41) + (i >= 1 ? 100 : 0));
                if (i < 6) return i >= 2 ? cast.fighting(GIANT) : cast;
                const dead = bare.tick(w.build().tick).skill('Magic', 41, xpForLevel(41) + 200);
                return i >= 12
                    ? dead.inv('Body talisman', 1, { id: 1446 })
                    : dead.ground('Body talisman', AT.x + 1, AT.z, 1, { id: 1446 });
            }),
        });
        expect(r.sends).toContain('take Body talisman');
    });
});
