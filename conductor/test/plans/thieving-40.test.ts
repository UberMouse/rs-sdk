// thieving-40: a `net` run a scorpion breaks up walks off before it is tried again (no other task starts under attack).
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { definePlan } from '../../lib/plan';
import type { PlanView } from '../../lib/plan';
import thieving40 from '../../plans/thieving-40';
import { consume, walking } from '../react';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const RIVER = { x: 3268, z: 3148 };
/** A combat level 3 bot netting at the river, a scorpion on it. */
const attacked = world()
    .player({ at: RIVER, inCombat: true, combatLevel: 3 })
    .inv('Small fishing net', 1)
    .npc('Scorpion', RIVER.x + 1, RIVER.z, { index: 7, combatLevel: 14, attacking: true });

const netRuns = (timeline: BotWorldState[]) => {
    const walk = walking();
    const net = thieving40.phases.find(p => p.name === 'net')!;
    return simulatePlan(
        definePlan({
            name: 'test-plan',
            // Without net's `when` (it needs an earlier bank run).
            phases: [thieving40.phases[0]!, { ...net, when: undefined }],
            until: v => v.runs('net') >= 2,
        }),
        {
            timeline,
            // The scorpion is left behind a few tiles north of the river.
            react: (action, state) => {
                const move = walk(action, state) ?? consume(action, state);
                return (
                    move &&
                    (s => {
                        const next = move(s);
                        return next.player!.worldZ < RIVER.z + 10
                            ? next
                            : world(next).player({ inCombat: false }).build();
                    })
                );
            },
        },
    );
};

const selects = (r: Awaited<ReturnType<typeof netRuns>>) => r.events.filter(e => e.type === 'select').map(e => e.phase);

describe('thieving-40: a scorpion at the river', () => {
    test('a failed flee is tried again while still attacked', () => {
        const flee = thieving40.phases.find(p => p.name === 'flee-scorpion')!;
        const last = { phase: 'flee-scorpion', status: 'failed' };
        expect(flee.when!({ last, state: attacked.build() } as unknown as PlanView)).toBe(true);
    });

    test('a net run broken up by it is followed by the walk off, then net again', async () => {
        const calm = world().player({ at: RIVER, combatLevel: 3 }).skill('Fishing', 20).inv('Small fishing net', 1);
        const r = await netRuns(attacked.skill('Fishing', 20).series(20, (w, i) => (i < 5 ? calm : w)));
        expect(selects(r)).toEqual(['net', 'flee-scorpion', 'net']);
        expect(r.runs.map(x => x.result.status).slice(0, 2)).toEqual(['failed', 'done']);
        expect(r.runs[2]!.result.reason).not.toContain('in combat');
    });

    test('a net run refused from the start is left to the runner, which disengages', async () => {
        const r = await netRuns(attacked.series(1));
        expect(r.runs.map(x => x.phase).slice(0, 3)).toEqual(['net', 'escape-attack', 'net']);
        expect(selects(r)).not.toContain('flee-scorpion');
    });
});

describe('thieving-40: the fish it has no use for', () => {
    test('every held Raw anchovies is dropped before anything else is done, and the cooking drops its burnt', async () => {
        const held = world()
            .player({ at: RIVER })
            .inv('Small fishing net', 1)
            .inv('Raw anchovies', 1, { id: 321 })
            .inv('Raw anchovies', 1, { id: 321 });
        const drop = thieving40.phases.find(p => p.name === 'drop-anchovies')!;
        const r = await simulatePlan(
            definePlan({ name: 'test-plan', phases: [drop], until: v => v.inv('Raw anchovies') === 0 }),
            { timeline: held.series(1) },
        );
        expect(r.runs.map(x => x.result.status)).toEqual(['done']);
        expect(thieving40.phases.find(p => p.name === 'cooking')!.params).toMatchObject({ dropBurnt: true });
    });
});
