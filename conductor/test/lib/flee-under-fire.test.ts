// A flee that arrives with a monster still shooting at the bot (tasks/travel.ts, lib/settle-protect.ts, lib/plan/escape.ts).
import { describe, expect, test } from 'bun:test';
import { definePlan, phase } from '../../lib/plan';
import { ESCAPE_PHASE } from '../../lib/plan/escape';
import { isAttacked } from '../../lib/interrupts';
import type { TaskDef } from '../../lib/task';
import travel from '../../tasks/travel';
import waitTask from '../../tasks/wait';
import { PvpDriver, type PvpOptions } from '../pvp';
import { simulate, simulatePlan } from '../simulate';

const LAGS = [1, 2, 3];
/** The Mountain Trolls' pocket below the Thrower Trolls, where a bot died of this (22 Swordfish eaten, 97 points unused). */
const POCKET = { x: 2872, z: 3585 };
const thrower = {
    name: 'Thrower Troll',
    at: { x: 2870, z: 3594 },
    style: 'ranged' as const,
    max: 14,
    range: 8,
    leash: 20,
};
const plan = definePlan({
    name: 'test-flee',
    until: v => v.runs('work') >= 1,
    phases: [
        phase(
            travel,
            { to: POCKET, tolerance: 2, flee: true },
            { name: 'in', when: v => isAttacked(v.state) || v.z > 3587, onFail: 'retry', maxFails: 40 },
        ),
        phase(waitTask, { ticks: 1 }, { name: 'work' }),
    ],
});
const play = async (o: PvpOptions, ticks = 400) => {
    const driver = new PvpDriver({
        at: { x: 2872, z: 3591 },
        monsters: [thrower],
        food: { name: 'Swordfish', id: 373, heals: 14, count: 22 },
        edit: s => ({ ...s, autoRetaliateEnabled: true }),
        ...o,
    });
    const r = await simulatePlan(plan, { driver, stops: [{ kind: 'ticks', ticks }] });
    const eaten = 22 - driver.state().inventory.filter(i => i.name === 'Swordfish').length;
    return { ...r, driver, eaten, ran: r.runs.map(x => x.phase) };
};

const show = (label: string, r: Awaited<ReturnType<typeof play>>) => {
    if (process.env.SHOW)
        console.log(
            `${label}: lowest ${r.driver.lowest}, eaten ${r.eaten}, hits ${r.driver.hits.length}, ` +
                `ticks ${r.driver.ticksElapsed}, died ${r.driver.diedAt}, ${r.result.reason}, ${r.ran.join()}`,
        );
};

describe('a flee that arrives under fire', () => {
    test('is got away from the thrower at once, behind the prayer, with no bite', async () => {
        for (const lag of LAGS) {
            const r = await play({ lag, points: 97 });
            show(`points, lag ${lag}`, r);
            expect(r.driver.diedAt).toBeNull();
            expect([lag, r.eaten, r.result.reason]).toEqual([lag, 0, 'plan until met']);
            expect(r.driver.lowest).toBeGreaterThan(50);
            expect(r.ran.slice(0, 2)).toEqual(['in', ESCAPE_PHASE]);
        }
    });

    test('without points it is got away as well', async () => {
        for (const lag of LAGS) {
            const r = await play({ lag, points: 0 });
            show(`no points, lag ${lag}`, r);
            expect(r.driver.diedAt).toBeNull();
            expect([lag, r.result.reason]).toEqual([lag, 'plan until met']);
            expect(r.eaten).toBeLessThan(4);
        }
    });

    test('without points it is got away from a hard melee hitter too, after the one wait', async () => {
        const troll = { ...thrower, name: 'Mountain Troll', style: 'melee' as const, max: 17, range: 1, leash: 6 };
        const r = await play({ lag: 1, points: 0, monsters: [{ ...troll, at: { x: 2874, z: 3586 } }] });
        show('melee, no points', r);
        expect(r.driver.diedAt).toBeNull();
        expect(r.result.reason).toBe('plan until met');
        expect(r.eaten).toBeLessThan(6);
        expect(r.ran.slice(0, 2)).toEqual(['in', ESCAPE_PHASE]);
    });

    test('dragged off the tile by auto-retaliate and walking back, it still ends', async () => {
        // no prayer against it: every blow draws the bot a step off, every walk back is another step
        const r = await simulate(travel as unknown as TaskDef, {
            driver: new PvpDriver({
                at: { x: 2872, z: 3589 },
                monsters: [thrower],
                points: 0,
                food: { name: 'Swordfish', id: 373, heals: 14, count: 22 },
                edit: s => ({ ...s, autoRetaliateEnabled: true }),
            }),
            params: { to: POCKET, tolerance: 0, flee: true },
            stops: [{ kind: 'ticks', ticks: 200 }],
        });
        expect(r.result.reason).toContain('still in combat');
    });
});
