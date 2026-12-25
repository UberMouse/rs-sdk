import { expect, test } from 'bun:test';
import { prayersNow } from '../../lib/attack-prayers';
import type { PlanDef } from '../../lib/plan';
import { few } from '../../plans/lib/few';
import { foodShort, moreFood } from '../../plans/lib/meals';
import { topUp } from '../../plans/lib/phases';
import { viewOf } from '../view';
import { world } from '../world';

const holding = (items: Record<string, number>) =>
    viewOf({ phases: [] } as unknown as PlanDef, world().pack(items).build());

test('what fits its number stays, a stack being one slot', () => {
    expect(few(holding({ Coins: 3000, Swordfish: 1 }), ['Coins', 'Swordfish', 'Rope'])).toEqual({
        keep: ['Coins', 'Swordfish', 'Rope'],
        take: [],
    });
});
test('of what is too much all goes in and the right number comes out, before the rest', () => {
    expect(few(holding({ Swordfish: 3 }), ['Swordfish', 'Rope'], {}, [topUp('Coins', 5)])).toEqual({
        keep: ['Rope'],
        take: [topUp('Swordfish', 1), topUp('Coins', 5)],
    });
    expect(few(holding({ Swordfish: 3 }), ['Swordfish'], { Swordfish: 3 }).keep).toEqual(['Swordfish']);
});

const withBank = (pack: Record<string, number>, bank: Record<string, number> | null) =>
    viewOf({ phases: [] } as unknown as PlanDef, world().pack(pack).build(), { bank });
const askedOf = (pack: Record<string, number>, bank: Record<string, number> | null) =>
    foodShort(withBank(pack, bank), 84, 'the quest');
test('food is told short in the Hitpoints it heals, pack and bank together, once the bank was seen', () => {
    expect(askedOf({ Trout: 5 }, { Trout: 7 })).toEqual([]);
    expect(askedOf({ Trout: 5 }, { Trout: 3 })).toEqual([
        'food that heals 28 Hitpoints more for the quest (pack and bank heal 56 of 84)',
    ]);
    expect(askedOf({ Lobster: 7 }, {})).toEqual([]);
    expect(askedOf({}, null)).toEqual([]);
    expect(([null, {}, { Trout: 1 }] as (Record<string, number> | null)[]).map(b => moreFood(withBank({}, b)))).toEqual(
        [true, false, true],
    );
});
const prayedAt = (level: number, prayerPoints: number) => {
    const state = world().levels({ Prayer: level }, 70).build();
    state.prayers = { ...state.prayers, prayerPoints, prayerLevel: level };
    const v = viewOf({ phases: [] } as unknown as PlanDef, state);
    return prayersNow(v, ['Protect from Melee', 'Ultimate Strength'], 'Protect from Melee');
};
test('a prayer is asked for with the level and a point for it, the flick only with its own', () => {
    expect(prayedAt(43, 1)).toEqual({
        prayers: ['Protect from Melee', 'Ultimate Strength'],
        flick: 'Protect from Melee',
    });
    expect(prayedAt(42, 9)).toEqual({ prayers: ['Ultimate Strength'] });
    expect(prayedAt(43, 0)).toEqual({ prayers: [] });
});
