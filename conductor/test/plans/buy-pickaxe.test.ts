// buy-pickaxe: the Rune one, else the Adamant one beside it, and what the platebody loop then mines with.
import { describe, expect, test } from 'bun:test';
import { toTake } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';
import plan, { GOOD_PICK } from '../../plans/buy-pickaxe';
import { ended } from '../view';
import { planView } from '../../lib/plan/view';
import { world } from '../world';

const view = (o: { held?: [string, number][]; bank?: Record<string, number>; coins?: number; asked?: boolean }) =>
    planView(
        (o.held ?? [])
            .reduce(
                (w, [name, id]) => w.inv(name, 1, { id }),
                world()
                    .player({ at: { x: 2998, z: 9844 } })
                    .skill('Mining', 60),
            )
            .inv('Coins', o.coins ?? 40_000, { id: 995 })
            .build(),
        {
            def: plan,
            summaries: new Map(plan.phases.map(p => [p.name, ended(p.name === 'rune' ? 1 : 0)])),
            counted: new Map(o.asked ? [['rune', 1]] : []),
            last: null,
            bank: new Map(Object.entries({ Coins: 60_000, ...o.bank })),
            journal: { text: () => null, age: () => null } as never,
            slayer: undefined,
        },
    );
const next = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const ADAMANT: [string, number] = ['Adamant pickaxe', 1271];
const RUNE: [string, number] = ['Rune pickaxe', 1275];

describe('buy-pickaxe', () => {
    test('asks for the Rune one first, with its coins from the bank', () => {
        expect(next(view({}))).toBe('rune');
        expect(next(view({ coins: 100 }))).toBe('coins');
        expect(plan.until!(view({ held: [RUNE] }))).toBe(true);
    });
    test('with the Rune one sold, the Adamant one, and no second one for an account that has it', () => {
        expect(next(view({ asked: true }))).toBe('adamant');
        expect(plan.until!(view({ asked: true }))).toBe(false);
        expect(plan.until!(view({ asked: true, held: [ADAMANT] }))).toBe(true);
        expect(plan.until!(view({ asked: true, bank: { 'Adamant pickaxe': 1 } }))).toBe(true);
    });
    test('a walk to him that failed does not settle for the Adamant one', () => {
        const v = view({ held: [ADAMANT], asked: false });
        expect(v.runs('rune')).toBe(1);
        expect([plan.until!(v), next(v)]).toEqual([false, 'rune']);
    });
    test('an account with the Adamant one still asks for the Rune one', () => {
        const v = view({ held: [ADAMANT] });
        expect([plan.until!(v), next(v)]).toEqual([false, 'rune']);
    });
    test('the mining plans take the Rune one of the two, and nothing slower', () => {
        expect(toTake(GOOD_PICK, view({ bank: { 'Rune pickaxe': 1, 'Adamant pickaxe': 1 } }))).toBe('Rune pickaxe');
        expect(toTake(GOOD_PICK, view({ bank: { 'Adamant pickaxe': 1 } }))).toBe('Adamant pickaxe');
        expect(toTake(GOOD_PICK, view({ bank: { 'Steel pickaxe': 1 } }))).toBeUndefined();
    });
});
