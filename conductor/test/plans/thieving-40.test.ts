// thieving-40: a `net` run a scorpion breaks up walks off before it is tried again (no other task starts under attack).
import { describe, expect, test } from 'bun:test';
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

describe('thieving-40: a scorpion at the river', () => {
    test('a failed flee is tried again while still attacked', () => {
        const flee = thieving40.phases.find(p => p.name === 'flee-scorpion')!;
        const last = { phase: 'flee-scorpion', status: 'failed' };
        expect(flee.when!({ last, state: attacked.build() } as unknown as PlanView)).toBe(true);
    });

    test('the failed net run is followed by the walk off, then net again', async () => {
        const walk = walking();
        const net = thieving40.phases.find(p => p.name === 'net')!;
        const r = await simulatePlan(
            definePlan({
                name: 'test-plan',
                // Without net's `when` (it needs an earlier bank run).
                phases: [thieving40.phases[0]!, { ...net, when: undefined }],
                until: v => v.runs('net') >= 2,
            }),
            {
                timeline: attacked.series(1),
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
        expect(r.events.filter(e => e.type === 'select').map(e => e.phase)).toEqual(['net', 'flee-scorpion', 'net']);
        expect(r.runs.map(x => x.result.status).slice(0, 2)).toEqual(['failed', 'done']);
        expect(r.runs[2]!.result.reason).not.toContain('in combat');
    });
});
