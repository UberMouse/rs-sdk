// buy-dragon-dagger: what it draws and where, from Lost City's end in Zanaris and from anywhere else.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/buy-dragon-dagger';
import { STARTER_ARROWS } from '../../plans/ranged-prep';
import { type World, world } from '../world';

const viewOf = (w: World, last: PlanView['last'] = null, asked = false, waitsOut = false) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: p.name === 'buy' ? 1 : 0 }])),
        counted: new Map(asked ? [['buy', 1]] : []),
        last,
        bank: null,
        journal: { text: () => null, age: () => null } as never,
        slayer: undefined,
        ...(waitsOut && { waitsOut }),
    });
const next = (w: World, last: PlanView['last'] = null) => {
    const v = viewOf(w, last);
    const p = plan.phases.find(q => !q.when || q.when(v));
    return { name: p?.name, params: (typeof p?.params === 'function' ? p.params(v) : p?.params) as never };
};
const COINS = { id: 995 };
const questEnd = world()
    .skill('Ranged', 1)
    .skill('Attack', 84)
    .skill('Strength', 84)
    .skill('Defence', 84)
    .skill('Magic', 66)
    .player({ at: { x: 3221, z: 9590 } })
    .equipment({ name: 'Dramen staff', id: 772 })
    .inv('Dramen staff', 2, { id: 772 });
const taken = (params: { withdraw: { item: string; count: number }[] }) =>
    Object.fromEntries(params.withdraw.map(w => [w.item, w.count]));

describe('buy-dragon-dagger', () => {
    test("from Lost City's end it draws the kit at the Zanaris bank, and leaves the worn staff on", () => {
        const { name, params } = next(questEnd);
        expect(name).toBe('bank-kit');
        expect(params).toMatchObject({ area: { x: 3153, z: 9578 }, depositAllExcept: [] });
        expect(taken(params)).toMatchObject({ Coins: 30_300, Diamond: 1, Shortbow: 1, 'Iron arrow': STARTER_ARROWS });
        expect(taken(params)).not.toHaveProperty('Dramen staff');
    });

    test('above ground it takes the staff at whatever bank is nearest', () => {
        const { name, params } = next(
            world()
                .skill('Ranged', 1)
                .skill('Attack', 84)
                .skill('Strength', 84)
                .skill('Defence', 84)
                .skill('Magic', 66)
                .player({ at: { x: 3222, z: 3218 } }),
        );
        expect(name).toBe('bank-kit');
        expect(params).not.toHaveProperty('area');
        expect(taken(params)).toHaveProperty('Dramen staff');
    });

    test('the Diamond pays the door, Jakut is next, and the plan ends with the dagger worn', () => {
        const kit = questEnd.inv('Coins', 30_300, COINS);
        expect(next(kit.inv('Diamond', 1, { id: 1601 })).name).toBe('pay-door');
        const inside = kit.player({ at: { x: 3238, z: 9558 } });
        expect(next(inside).name).toBe('buy');
        // a Diamond too many: never a second one paid from inside, and only one is carried to the door
        expect(next(inside.inv('Diamond', 1, { id: 1601 })).name).toBe('buy');
        expect(next(kit.inv('Diamond', 2, { id: 1601 })).name).toBe('bank-kit');
        // paid and not let through: no other Diamond is fetched, the plan ends
        const unclear = { phase: 'pay-door', status: 'failed', reason: 'interact: timed out' } as const;
        expect(next(kit, unclear).name).toBeUndefined();
        expect(next(kit.inv('Diamond', 1, { id: 1601 }), unclear).name).toBe('pay-door');
        // in there with what a full shelf asks: the bank is behind the door, and another Diamond
        expect(next(questEnd.inv('Coins', 30_000, COINS).player({ at: { x: 3238, z: 9558 } })).name).toBe('buy');
        expect(plan.needsUnless!(viewOf(inside))).toBe(true);
        expect(next(questEnd.inv('Dragon dagger', 1, { id: 1215 })).name).toBe('wield-dagger');
        // before the door, coins and no Diamond: the bank is asked, and says so when it has none
        expect(next(kit).name).toBe('bank-kit');
        expect(plan.needsUnless!(viewOf(kit))).toBe(false);
        expect(plan.until!(viewOf(questEnd.equipment({ name: 'Dragon dagger', id: 1215 })))).toBe(true);
    });

    test('with no dagger after the waits for one it takes the longsword beside it, when the coins are held', () => {
        const inside = (coins: number) => questEnd.inv('Coins', coins, COINS).player({ at: { x: 3238, z: 9558 } });
        const pick = (w: World, waitsOut = false) => {
            // the runner passes over the phase that failed last
            const v = viewOf(w, null, true, waitsOut);
            return plan.phases.find(p => p.name !== 'buy' && p.when?.(v))?.name;
        };
        expect(pick(inside(101_000))).toBe('longsword');
        expect(pick(inside(101_000), true)).toBeUndefined();
        // the walk to Jakut failed: his shelf was not seen, and 100,000 coins are not spent on a guess
        const failed = viewOf(inside(101_000));
        expect(plan.phases.find(p => p.name !== 'buy' && p.when?.(failed))).toBeUndefined();
        expect(pick(inside(30_300))).toBeUndefined();
        const bought = questEnd.inv('Dragon longsword', 1, { id: 1305 });
        expect(next(bought).name).toBe('wield-dagger');
        expect(plan.until!(viewOf(questEnd.equipment({ name: 'Dragon longsword', id: 1305 })))).toBe(true);
    });
});
