// The witchs-potion plan from the real account: quest started, bow worn, no meat, no tail. Burnt meat comes from a
// cow's Raw beef cooked, then cooked again; the rat and the cow are shot with the bow, not fought in melee.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/witchs-potion';

const view = (held: string[] = [], quest = 'started'): PlanView =>
    ({
        quest: () => quest,
        runs: () => 0,
        last: null,
        state: { player: { level: 0 }, equipment: [] },
        inv: (item: string | RegExp) =>
            held.filter(h => (typeof item === 'string' ? h.toLowerCase() === item.toLowerCase() : item.test(h))).length,
    }) as unknown as PlanView;

/** The phase the plan would pick: the first whose `when` holds. */
const pickPhase = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const TAIL = "Rat's tail";

describe('witchs-potion: the chain from the real account', () => {
    test('with nothing held it shoots a rat first, then a cow, cooks, burns, then the rest', () => {
        expect(pickPhase(view())).toBe('rat');
        expect(pickPhase(view([TAIL]))).toBe('cow');
        expect(pickPhase(view([TAIL, 'Raw beef']))).toBe('cook');
        expect(pickPhase(view([TAIL, 'Cooked meat']))).toBe('burn');
        expect(pickPhase(view([TAIL, 'Burnt meat']))).toBe('onion');
        expect(pickPhase(view([TAIL, 'Burnt meat', 'Onion']))).toBe('newt');
        expect(pickPhase(view([TAIL, 'Burnt meat', 'Onion', 'Eye of newt']))).toBe('give');
    });

    test('an unstarted quest is started first', () => {
        expect(pickPhase(view([], 'none'))).toBe('start');
    });

    test('the fights use the bow and its arrows, and the plan declares them in its kit', () => {
        for (const name of ['rat', 'cow']) {
            const p = plan.phases.find(x => x.name === name)!;
            expect(p.params).toMatchObject({ skill: 'Ranged', weapon: 'Magic shortbow', ammo: 'Iron arrow' });
        }
        expect(plan.kit?.map(k => k.item)).toEqual(['Magic shortbow', 'Iron arrow', 'Coins']);
    });
});
