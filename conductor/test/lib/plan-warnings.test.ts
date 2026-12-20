import { describe, expect, test } from 'bun:test';
import { definePlan, phase, type PlanDef, type Predicate } from '../../lib/plan';
import { itemsAssumed, planWarnings } from '../../lib/plan-warnings';
import bankTask from '../../tasks/bank';
import combat from '../../tasks/combat';
import miningTask from '../../tasks/mining';

const area = { x: 3185, z: 3436, radius: 5 };
const withdraw = (...items: string[]) => ({ area, withdraw: items.map(item => ({ item, count: 1 })) });
const clear = { area, depositAllExcept: ['Bronze pickaxe'] };
const mine = { rock: 'copper', onFull: 'stop' } as const;
const plan = (def: Partial<PlanDef> & Pick<PlanDef, 'phases'>) => definePlan({ name: 'warn-test', ...def });

describe('planWarnings: assumed items', () => {
    test('a bank withdraw with no needs is flagged, naming the item', () => {
        const w = planWarnings(plan({ phases: [phase(bankTask, withdraw('Rune scimitar'), { name: 'gear' })] }));
        expect(w).toHaveLength(1);
        expect(w[0]).toStartWith('assumed-items: no needs; Rune scimitar');
    });

    test('a wielded weapon counts, and Coins never do', () => {
        const p = phase(combat, { target: 'Man', area, weapon: 'Steel scimitar' }, { name: 'fight' });
        expect(planWarnings(plan({ phases: [p] }))[0]).toContain('Steel scimitar');
        expect(itemsAssumed({ withdraw: [{ item: 'Coins' }, { item: 'Pot' }], equip: ['^Silverlight$'] })).toEqual([
            'Pot',
            'Silverlight',
        ]);
    });

    test('needs naming the item, by name or pattern, clears it; needs that miss it still warn', () => {
        const phases = [phase(bankTask, withdraw('Rune scimitar'), { name: 'gear' })];
        expect(planWarnings(plan({ phases, needs: [{ item: 'rune scimitar' }] }))).toEqual([]);
        expect(planWarnings(plan({ phases, needs: [{ item: /scimitar$/i }] }))).toEqual([]);
        expect(planWarnings(plan({ phases, needs: [{ item: 'Pot' }] }))[0]).toStartWith(
            'assumed-items: needs does not name Rune scimitar',
        );
    });

    test('bankNeeds naming the item, by name or pattern, clears it', () => {
        const phases = [phase(bankTask, withdraw('Rune scimitar'), { name: 'gear' })];
        expect(planWarnings(plan({ phases, bankNeeds: [{ item: 'Rune scimitar' }] }))).toEqual([]);
        expect(planWarnings(plan({ phases, bankNeeds: [{ item: /scimitar$/i }] }))).toEqual([]);
        expect(planWarnings(plan({ phases, bankNeeds: [{ item: 'Pot' }] }))[0]).toStartWith(
            'assumed-items: needs does not name Rune scimitar',
        );
    });

    test('a phase that obtains the item clears it, before or after the withdraw', () => {
        const gear = phase(bankTask, withdraw('Shears'), { name: 'gear' });
        const buy = phase(bankTask, withdraw('Pot'), { name: 'buy', obtains: ['shears'] });
        expect(planWarnings(plan({ phases: [gear, buy] })).join()).not.toContain('Shears');
        expect(planWarnings(plan({ phases: [buy, gear] })).join()).not.toContain('Shears');
        expect(planWarnings(plan({ phases: [gear] }))[0]).toContain('Shears');
    });

    test('a requires label naming a banked item clears it, as needs cannot see the bank', () => {
        const phases = [phase(bankTask, withdraw('Air talisman'), { name: 'gear' })];
        expect(planWarnings(plan({ phases, requires: { 'Air talisman banked': () => true } }))).toEqual([]);
    });

    test('an item an earlier phase already names is not assumed by the later one', () => {
        const phases = [
            phase(bankTask, { area, deposit: [{ item: 'Pot' }] }, { name: 'stash' }),
            phase(bankTask, withdraw('Pot'), { name: 'fetch' }),
        ];
        expect(planWarnings(plan({ phases }))).toEqual([]);
    });
});

const mining = (name: string, when?: Predicate) => phase(miningTask, mine, { name, ...(when && { when }) });

describe('planWarnings: dirty pack', () => {
    const startOnlyBank = phase(bankTask, clear, { name: 'bank-1', when: v => v.runs('bank-1') === 0 });

    test('a gather phase that stops on a full pack, with nothing clearing the pack before it', () => {
        const w = planWarnings(plan({ phases: [mining('mine')] }));
        expect(w).toHaveLength(1);
        expect(w[0]).toStartWith('dirty-pack: phase "mine" (mining, onFull stop)');
    });

    test('a bank phase with depositAllExcept before it is not enough when it runs once', () => {
        const w = planWarnings(plan({ phases: [startOnlyBank, mining('mine')] }));
        expect(w).toHaveLength(1);
        expect(w[0]).toContain('cleared only by "bank-1", which runs once');
    });

    test('an ungated clear before it, or a free-slots when, is clean', () => {
        const always = phase(bankTask, clear, { name: 'bank-1' });
        expect(planWarnings(plan({ phases: [always, mining('mine')] }))).toEqual([]);
        const freeGated = phase(bankTask, clear, { name: 'bank-junk', when: v => v.free < 20 });
        expect(planWarnings(plan({ phases: [startOnlyBank, freeGated, mining('mine')] }))).toEqual([]);
        expect(planWarnings(plan({ phases: [mining('mine', v => v.free >= 20)] }))).toEqual([]);
    });

    test('a clear after the gather phase does not count, and a drop-on-full miner is no gatherer', () => {
        expect(planWarnings(plan({ phases: [mining('mine'), startOnlyBank] }))).toHaveLength(1);
        const dropper = phase(miningTask, { rock: 'copper', onFull: 'drop' }, { name: 'mine' });
        expect(planWarnings(plan({ phases: [dropper] }))).toEqual([]);
    });
});
