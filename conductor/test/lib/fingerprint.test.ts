import { describe, expect, test } from 'bun:test';
import { diffFingerprints, fingerprint } from '../../lib/fingerprint';
import { definePlan, levelAtLeast, phase, type PlanDef, type PlanView } from '../../lib/plan';
import { predicateCalls } from '../../lib/predicate-reads';
import { defineRoute, type LegSpec, routeView, taskLegPlan } from '../../lib/route';
import bankTask from '../../tasks/bank';
import { world } from '../world';

const level = (skill: string, n: number) => (v: PlanView) => v.level(skill) >= n;

/** A smithing plan naming a hammer in its kit, bars in its needs, a rune in its bankNeeds and Smithing 20 required. */
const SMITH: PlanDef = definePlan({
    name: 'smith-plan',
    phases: [phase(bankTask, {})],
    requires: levelAtLeast('Smithing', 20),
    kit: [{ item: 'Hammer' }],
    needs: [{ item: 'Iron bar', count: 20 }],
    bankNeeds: [{ item: 'Iron bar', count: 100 }, { item: 'Nature rune' }],
});
const OTHER: PlanDef = definePlan({ name: 'other-plan', phases: [phase(bankTask, {})], kit: [{ item: 'Bronze axe' }] });

const ROUTE = defineRoute({
    name: 'r',
    legs: [
        // the leg the fingerprint is taken after: what it names is not a later leg's
        { name: 'mine', plan: 'other-plan', until: level('Mining', 30) },
        {
            name: 'smith',
            plan: 'smith-plan',
            until: level('Smithing', 40),
            requires: { 'Magic 10+': level('Magic', 10) },
            prep: [{ name: 'fish', task: bankTask, params: {}, until: v => v.level('Fishing') >= 5 }],
        },
        // a placeholder never runs, so what it names is not held
        { name: 'later', plan: 'other-plan', until: level('Attack', 50), skip: 'not written' },
    ],
});
const plans = (spec: LegSpec): PlanDef => (spec.task ? taskLegPlan(spec) : spec.plan === 'smith-plan' ? SMITH : OTHER);

const STATE = world()
    .player({ at: { x: 3200, z: 3200 } })
    .skill('Mining', 30)
    .skill('Smithing', 25)
    .skill('Magic', 12)
    .skill('Fishing', 3)
    .skill('Attack', 40)
    .skill('Woodcutting', 60)
    .inv('Iron bar', 20)
    .inv('Hammer')
    .inv('Logs')
    .equipment({ name: 'Bronze axe' });

const view = (w = STATE, bank: Record<string, number> | null = { 'Iron bar': 80, 'Nature rune': 3 }): PlanView =>
    routeView(w.build(), bank && new Map(Object.entries(bank)));

const magicLevel = (v: PlanView) => v.level('Magic');

describe('predicateCalls', () => {
    test('records the arguments of the view members a predicate calls, through helpers and both comparison sides', () => {
        const { reads, calls } = predicateCalls(v => magicLevel(v) >= 66 && (v.bank('Nature rune') ?? 0) > 0);
        expect([...reads].sort()).toEqual(['bank', 'level']);
        expect(calls).toContainEqual({ member: 'level', args: ['Magic'] });
        expect(calls).toContainEqual({ member: 'bank', args: ['Nature rune'] });
    });
});

describe('fingerprint', () => {
    test('holds only what later legs name: their levels, plan items, requires, and the position', () => {
        const fp = fingerprint(view(), ROUTE, 0, plans);
        expect(fp).toEqual({
            afterLeg: 'mine',
            // Smithing (until and plan requires), Magic (leg requires), Fishing (prep until); not Mining (the leg
            // ended), Attack (a skip leg) or Woodcutting (nothing reads it)
            levels: { Smithing: 25, Magic: 12, Fishing: 3 },
            // the smith plan's kit, needs and bankNeeds, the largest count of a name twice; not the Logs nobody
            // names, nor the Bronze axe only the ended leg and the skip leg name
            items: {
                Hammer: { need: 1, held: 1, worn: 0, bank: 0 },
                'Iron bar': { need: 100, held: 20, worn: 0, bank: 80 },
                'Nature rune': { need: 1, held: 0, worn: 0, bank: 3 },
            },
            requires: { 'smith: Magic 10+': true, 'smith: Smithing 20+': true },
            pos: { x: 3200, z: 3200, floor: 0 },
        });
    });

    test('after the last leg nothing is named, and a worn item counts as held', () => {
        const fp = fingerprint(view(), ROUTE, 2, plans);
        expect(fp).toMatchObject({ afterLeg: 'later', levels: {}, items: {}, requires: {} });
        const route = defineRoute({
            name: 'w',
            legs: [
                { name: 'a', plan: 'smith-plan', until: () => true },
                { name: 'b', plan: 'other-plan', until: () => false },
            ],
        });
        expect(fingerprint(view(), route, 0, plans).items).toEqual({
            'Bronze axe': { need: 1, held: 1, worn: 1, bank: 0 },
        });
    });

    test('a requires that throws (an unguarded bank read with the bank unknown) is null', () => {
        const route = defineRoute({
            name: 'b',
            legs: [
                { name: 'a', plan: 'other-plan', until: () => true },
                {
                    name: 'b',
                    plan: 'other-plan',
                    until: () => false,
                    requires: {
                        banked: v => {
                            const n = v.bank('Coins');
                            if (n === undefined) throw new Error('bank unknown');
                            return n > 0;
                        },
                    },
                },
            ],
        });
        expect(fingerprint(view(STATE, null), route, 0, plans).requires).toEqual({ 'b: banked': null });
    });
});

describe('diffFingerprints', () => {
    const main = fingerprint(view(), ROUTE, 0, plans);

    test('the same account, or drift no need or requires crosses, is no difference', () => {
        expect(diffFingerprints(main, main)).toEqual([]);
        // other levels, more bars than needed either way, unrelated items, another position
        const drift = STATE.player({ at: { x: 3100, z: 3300 } })
            .skill('Smithing', 22)
            .skill('Woodcutting', 1)
            .inv('Iron bar', 25)
            .inv('Logs', 0)
            .inv('Coins', 500);
        expect(diffFingerprints(main, fingerprint(view(drift), ROUTE, 0, plans))).toEqual([]);
    });

    test('a missing needed item and a level under a requires are reported', () => {
        const shadow = STATE.skill('Magic', 5).inv('Hammer', 0);
        expect(diffFingerprints(main, fingerprint(view(shadow), ROUTE, 0, plans))).toEqual([
            'item Hammer: a later leg needs 1, 1 on a, 0 on b',
            'requires smith: Magic 10+: holds on a, not on b',
        ]);
        // bars short of the 100 a later leg needs, counted with the bank when both sides know it
        const fewer = fingerprint(view(STATE, { 'Iron bar': 10, 'Nature rune': 3 }), ROUTE, 0, plans);
        expect(diffFingerprints(main, fewer)).toEqual(['item Iron bar: a later leg needs 100, 100 on a, 30 on b']);
    });

    test('an unknown bank on either side compares what is held alone', () => {
        const unknown = fingerprint(view(STATE, null), ROUTE, 0, plans);
        // Nature runes only banked: held 0 on both sides, so the unknown bank is no evidence of a missing rune
        expect(diffFingerprints(main, unknown)).toEqual([]);
    });

    test('fingerprints of different boundaries are refused', () => {
        expect(() => diffFingerprints(main, fingerprint(view(), ROUTE, 1, plans))).toThrow(/different boundaries/);
    });
});
