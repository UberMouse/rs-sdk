// herblore-edgeville: which phase each state picks (food, pack, banked leaves), and that the fight phase is the
// Wilderness-opted combat and stops with one food left.
import { describe, expect, test } from 'bun:test';
import { planParams, type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/herblore-edgeville';
import travel from '../../tasks/travel';
import { type World, world } from '../world';

const SURFACE = { x: 3094, z: 3491 };
const DUNGEON = { x: 3110, z: 9934 };
const noJournal = { text: () => null, age: () => null };
const viewOf = (w: World, bank: Record<string, number> | null = null, last: PlanView['last'] = null) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
        last,
        bank: bank && new Map(Object.entries(bank)),
        journal: noJournal as never,
        slayer: undefined,
    });
/** The phase the runner would start: the first whose `when` holds (and whose `until` does not). */
const picks = (v: PlanView) => plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
const at = (p: { x: number; z: number }) => world().player({ at: p });
const fed = (w: World, n: number) => w.inv('Swordfish', n, { id: 373 });
const LEAVES = { 'Guam leaf': 27, 'Vial of water': 9, 'Eye of newt': 9 };

describe('herblore-edgeville: phase choice', () => {
    test('underground with food and room it fights, with the Wilderness opt-in', () => {
        expect(picks(viewOf(fed(at(DUNGEON), 4)))).toBe('fight');
        const fight = plan.phases.find(p => p.name === 'fight')!;
        expect(planParams(plan).phases[plan.phases.indexOf(fight)]?.params).toMatchObject({
            wilderness: true,
            loot: ['Herb', 'Vial of water'],
        });
    });

    test('the fight leaves with food still held, and the to-bank trip passes its preflight on it', async () => {
        const fight = plan.phases.find(p => p.name === 'fight')!;
        expect(fight.until?.(viewOf(fed(at(DUNGEON), 3)))).toBe(false);
        expect(fight.until?.(viewOf(fed(at(DUNGEON), 2)))).toBe(true);
        expect(picks(viewOf(fed(at(DUNGEON), 2)))).toBe('to-bank');
        const toBank = plan.phases.find(p => p.name === 'to-bank')!;
        const params = planParams(plan).phases[plan.phases.indexOf(toBank)]?.params as Record<string, unknown>;
        expect(params.minFood).toBe(1);
        const parsed = travel.params.parse(params);
        const refusal = (n: number) =>
            travel.preflight?.({ params: parsed, state: () => fed(at(DUNGEON), n).build() } as never);
        expect(refusal(2)).toBeNull();
        expect(refusal(1)).toBeNull();
        // the way out of the Wilderness is not refused for lack of food
        expect(refusal(0)).toBeNull();
        const fightParams = planParams(plan).phases[plan.phases.indexOf(fight)]?.params as Record<string, unknown>;
        expect(fightParams.minFood).toBe(3);
    });

    test('a full pack underground walks to the bank', () => {
        let w = fed(at(DUNGEON), 4);
        for (let i = 0; i < 24; i++) w = w.inv('Herb', 24, { id: 199 });
        expect(picks(viewOf(w))).toBe('to-bank');
    });

    test('on the surface grimy herbs are cleaned, then the pack is banked', () => {
        const w = fed(at(SURFACE), 4).inv('Herb', 6, { id: 199 });
        expect(picks(viewOf(w))).toBe('clean');
        expect(picks(viewOf(w, null, { phase: 'clean', status: 'done' } as never))).toBe('bank');
    });

    test('27 banked leaves start the potion leg: a batch is withdrawn, and with Vials and newts held it is brewed', () => {
        expect(picks(viewOf(fed(at(SURFACE), 4), LEAVES))).toBe('batch');
        expect(picks(viewOf(fed(at(SURFACE), 4), { ...LEAVES, 'Guam leaf': 8 }))).toBe('bank');
        const held = at(SURFACE)
            .inv('Guam leaf', 9, { id: 249 })
            .inv('Vial of water', 9, { id: 227 })
            .inv('Eye of newt', 9, { id: 221 });
        expect(picks(viewOf(held, LEAVES))).toBe('brew');
    });

    test('with too few Vials or newts banked the leg buys them at Jatix', () => {
        const stocked = { 'Guam leaf': 27, 'Vial of water': 3, 'Eye of newt': 0 };
        const w = at(SURFACE).inv('Coins', 400, { id: 995 });
        expect(picks(viewOf(w, stocked, { phase: 'stash', status: 'done' } as never))).toBe('buy');
    });

    test('with no food held it banks', () => {
        expect(picks(viewOf(at(SURFACE)))).toBe('bank');
        expect(picks(viewOf(fed(at(SURFACE), 4), null, { phase: 'bank', status: 'done' } as never))).toBe('bank');
    });
});
