// The arrows bought for the ghasts, from the save a run's ranged-prep left: 85 Iron in the quiver, 600 Steel and 159
// Mithril banked, 21,239 coins held.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import type { InventoryItem } from '../../../sdk/types';
import { nextLeg } from '../../lib/route-start';
import { routeView } from '../../lib/route-view';
import plan, { GHAST_IRON } from '../../plans/ghast-arrows';
import part5 from '../../routes/ironman-5-ranged-prayer';
import { stateOfSave } from '../../tools/lib/save-view';

const IRON = 'Iron arrow';
const IN_QUIVER = 85;
const SHORT = GHAST_IRON - IN_QUIVER;
const save = stateOfSave(readFileSync(new URL('../fixtures/routes/ranged-prep-done.sav', import.meta.url)));

const ironHeld = (count: number): InventoryItem => ({ slot: 5, id: 884, name: IRON, count, optionsWithIndex: [] });
/** The save's account with more Iron in the pack or the bank; `opened`: after the bank visit that leaves only coins held. */
const account = ({ opened = true, pack = 0, bank = 0, runs = {} as Record<string, number>, visits = 0 } = {}) => {
    const banked = save.state.inventory.filter(i => opened && i.name !== 'Coins');
    const inventory = [...save.state.inventory.filter(i => !banked.includes(i)), ...(pack > 0 ? [ironHeld(pack)] : [])];
    return {
        ...routeView(
            { ...save.state, inventory },
            new Map([...save.bank, ...banked.map(i => [i.name, i.count] as const), [IRON, bank]]),
        ),
        runs: (phase: string) => runs[phase] ?? 0,
        count: (name: string) => (name === 'buy-iron-arrow' ? visits : 0),
    };
};
const next = (v: ReturnType<typeof account>) => nextLeg(part5.legs, v).pending[0]!.name;
const phaseOf = (v: ReturnType<typeof account>) => plan.phases.find(p => p.when?.(v) ?? true)!;

describe('ghast-arrows, from the account ranged-prep left', () => {
    test('it is the next leg, and buys at Lowe what the quiver and the bank are short of', () => {
        const left = account({ opened: false });
        expect(next(left)).toBe('ghast-arrows');
        expect(phaseOf(left).name).toBe('open');
        const v = account({ runs: { open: 1 } });
        const buy = phaseOf(v);
        expect(buy.name).toBe('buy-iron-arrow');
        expect(typeof buy.params === 'function' ? buy.params(v) : buy.params).toMatchObject({
            npc: 'Lowe',
            at: { x: 3232, z: 3423 },
            buy: [{ item: IRON, count: SHORT, minCount: 1 }],
            // what is there will do: an empty shelf is not waited at
            patience: 0,
        });
    });

    test('what was bought is banked, and Nature Spirit is next', () => {
        const after = { runs: { open: 1 }, visits: 1 };
        expect(phaseOf(account({ pack: SHORT, ...after })).name).toBe('stash');
        const banked = account({ bank: SHORT, ...after });
        expect(plan.until!(banked)).toBe(true);
        expect(next(banked)).toBe('nature-spirit');
    });

    test('an empty shelf ends the plan after one visit, and the route goes on', () => {
        const none = account({ runs: { open: 1 }, visits: 1 });
        expect(plan.until!(none)).toBe(true);
        expect(part5.legs.find(l => l.name === 'ghast-arrows')!.enough!(none)).toBe(true);
    });
});
