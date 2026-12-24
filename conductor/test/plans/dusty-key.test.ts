// The dusty-key plan's cell door: unlocked once, and left again by the same key once Velrak has given the Dusty key.
import { describe, expect, test } from 'bun:test';
import { type Intent, toWield } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';
import { routeView } from '../../lib/route-view';
import plan from '../../plans/dusty-key';
import interact from '../../tasks/interact';
import { simulate } from '../simulate';
import { world } from '../world';

const view = (x: number, z: number, items: string[], runs: Record<string, number> = {}): PlanView =>
    ({
        x,
        z,
        floor: 0,
        state: { player: { worldX: x, worldZ: z } },
        inv: (n: string) => items.filter(i => i === n).length,
        runs: (n: string) => runs[n] ?? 0,
    }) as unknown as PlanView;
const names = (v: PlanView) => plan.phases.filter(p => !p.when || p.when(v)).map(p => p.name);

describe('dusty-key: the cell door', () => {
    test('with the Jail key the door is opened first, then Velrak is talked to, by the side the bot is on', () => {
        // whatever ran before: a door use that failed is made again, and a restart inside talks to him
        for (const door of [0, 1]) {
            expect(names(view(2931, 9691, ['Jail key'], { door }))).toEqual(['door']);
            expect(names(view(2932, 9686, ['Jail key'], { door }))).toEqual(['velrak']);
        }
    });

    test('with the Dusty key still inside the cell the Jail key leaves through the door', () => {
        expect(names(view(2932, 9686, ['Jail key', 'Dusty key'], { door: 1 }))).toEqual(['leave-cell']);
    });

    test('the plan is done once the Dusty key is held outside the cell, not before', () => {
        expect(plan.until!(view(2932, 9686, ['Dusty key']))).toBe(false);
        expect(plan.until!(view(2931, 9691, ['Dusty key']))).toBe(true);
    });
});

describe('dusty-key: the Jailer weapon', () => {
    const jailer = plan.phases.find(p => p.name === 'jailer')!;
    const weapon = (...held: string[]) => {
        const w = held.reduce(
            (sum, name, i) => sum.inv(name, 1, { id: 10 + i }),
            world().skill('Attack', 85).skill('Strength', 85).quests({ zanaris: 'done' }),
        );
        const v = routeView(w.build(), null);
        const { weapon: intent } = (jailer.params as (v: PlanView) => { weapon?: Intent })(v);
        return intent && toWield(intent, v);
    };

    test('the best weapon held or worn, and none named when none is', () => {
        expect(weapon('Adamant longsword', 'Dragon longsword')).toBe('Dragon longsword');
        expect(weapon('Adamant longsword', 'Mithril scimitar')).toBe('Mithril scimitar');
        expect(weapon('Bronze sword')).toBe('Bronze sword');
        expect(weapon('Rune pickaxe', 'Dramen staff')).toBeUndefined();
    });
});

describe('dusty-key: leaving the cell with Velrak facing the bot', () => {
    const params = plan.phases.find(p => p.name === 'leave-cell')!.params as Record<string, unknown>;
    // the state right after the talk: Velrak beside the bot, facing it, and the fight's combat flag not yet gone
    const cell = world()
        .player({ at: { x: 2931, z: 9689 }, inCombat: true })
        .inv('Jail key', 1, { id: 1591 })
        .inv('Dusty key', 1, { id: 1590 })
        .loc('Door', 2931, 9690, { options: ['Open'] })
        .npcBeside('Velrak the explorer', { attacking: true, inCombat: true });
    const run = (p: Record<string, unknown>) => simulate(interact, { params: p, timeline: cell.series(40) });

    test('the door use is sent at once, with no refused start to wait through', async () => {
        const r = await run(params);
        expect(r.sends[0]).toBe('use Jail key on Door');
    });

    test('without `escape` the run would be refused', async () => {
        const r = await run({ ...params, escape: false });
        expect(r.result.reason).toStartWith('in combat at (2931,9689)');
        expect(r.sends).toEqual([]);
    });
});
