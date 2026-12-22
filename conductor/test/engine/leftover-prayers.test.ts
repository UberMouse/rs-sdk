import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import type { TimelineOptions } from '../../core/drivers/timeline';
import { LEFTOVER_PRAYERS_STEP, type RunStart } from '../../lib/engine';
import { definePlan, phase } from '../../lib/plan';
import prayer from '../../tasks/prayer';
import { simulate, simulatePlan } from '../simulate';
import { attackedFrom, world } from '../world';

const MELEE = 14;
const STRENGTH = 10;

const praying = (...active: number[]): BotWorldState => ({
    ...world().build(),
    prayers: {
        activePrayers: Array.from({ length: 15 }, (_, i) => active.includes(i)),
        prayerPoints: 51,
        prayerLevel: 99,
    },
});
const react: TimelineOptions['react'] = (action, state) => {
    if (action.type !== 'togglePrayer') return undefined;
    const next = !state.prayers.activePrayers[action.prayerIndex];
    return s => ({
        ...s,
        prayers: {
            ...s.prayers,
            activePrayers: s.prayers.activePrayers.map((v, i) => (i === action.prayerIndex ? next : v)),
        },
    });
};
const run = (runStart: RunStart | undefined, params: object, ...active: number[]) =>
    simulate(prayer, { params, timeline: [praying(...active)], react, ...(runStart && { runStart }) });

describe('prayers left on by a killed run', () => {
    test("are switched off before the process's first task acts, and once", async () => {
        const runStart = { pending: true };
        const r = await run(runStart, { on: ['Thick Skin'] }, STRENGTH, MELEE);
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual(['Ultimate Strength off', 'Protect from Melee off', 'Thick Skin on']);
        expect(r.result.stepRuns[LEFTOVER_PRAYERS_STEP]).toBe(1);
        expect(runStart.pending).toBe(false);
        const next = await run(runStart, { on: ['Thick Skin'] }, MELEE);
        expect(next.sends).toEqual(['Thick Skin on']);
    });

    test('under attack the protection stays until a run starts in the clear', async () => {
        const runStart = { pending: true };
        const attacked = attackedFrom(world(praying(STRENGTH, MELEE)), 3).build();
        const first = await simulate(prayer, { params: { on: ['Thick Skin'] }, timeline: [attacked], react, runStart });
        expect(first.sends).toEqual(['Ultimate Strength off', 'Thick Skin on']);
        expect(runStart.pending).toBe(true);
        const calm = await run(runStart, { on: ['Thick Skin'] }, MELEE);
        expect(calm.sends).toEqual(['Protect from Melee off', 'Thick Skin on']);
        expect(runStart.pending).toBe(false);
    });

    test('one the first task wants is switched on again by the task', async () => {
        const r = await run({ pending: true }, { on: ['Protect from Melee'] }, MELEE);
        expect(r.sends).toEqual(['Protect from Melee off', 'Protect from Melee on']);
        expect(r.driver.state().prayers.activePrayers[MELEE]).toBe(true);
    });

    test('a run that is not told it starts the process leaves them', async () => {
        const r = await run(undefined, { on: ['Thick Skin'] }, MELEE);
        expect(r.sends).toEqual(['Thick Skin on']);
    });

    test('a plan switches them off in its first phase only: a later phase keeps what an earlier one left on', async () => {
        const plan = definePlan({
            name: 'two-prayers',
            phases: [
                phase(prayer, { on: ['Thick Skin'] }, { name: 'first', when: v => !v.state.prayers.activePrayers[0] }),
                phase(
                    prayer,
                    { on: ['Burst of Strength'] },
                    { name: 'second', when: v => !v.state.prayers.activePrayers[1] },
                ),
            ],
        });
        const r = await simulatePlan(plan, { timeline: [praying(MELEE)], react, runStart: { pending: true } });
        expect(r.runs.map(x => x.phase)).toEqual(['first', 'second']);
        expect(r.runs.map(x => x.result.stepRuns[LEFTOVER_PRAYERS_STEP])).toEqual([1, undefined]);
        expect(r.driver.state().prayers.activePrayers.slice(0, 2)).toEqual([true, true]);
    });
});
