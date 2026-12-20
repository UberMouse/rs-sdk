// The restless-ghost plan's start from west of Lumbridge: the walker's route from the Wizards' Tower dies at the river,
// so a first phase walks out of the tower door and along the road (the first run from Draynor-west failed in `urhney`).
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/restless-ghost';

/** A view at (x, z) holding these items (patterns are tested against the names). */
const view = (x: number, z: number, held: string[] = [], floor = 0, wornAmulet = false): PlanView =>
    ({
        x,
        z,
        floor,
        state: { equipment: wornAmulet ? [{ name: 'Ghostspeak amulet', count: 1 }] : [] },
        inv: (item: string | RegExp) =>
            held.filter(h => (typeof item === 'string' ? h.toLowerCase() === item.toLowerCase() : item.test(h))).length,
    }) as unknown as PlanView;

const toLumbridge = plan.phases.find(p => p.name === 'to-lumbridge')!;

describe('restless-ghost start', () => {
    test('the plan starts with the leg out of the Wizards Tower, by the door, to Lumbridge', () => {
        expect(plan.phases[0]).toBe(toLumbridge);
        expect(toLumbridge.task.name).toBe('travel');
        expect(toLumbridge.params).toMatchObject({ waypoints: [{ x: 3109, z: 3168 }], to: { x: 3244 } });
    });

    test('it applies from the tower and from Draynor, before the amulet', () => {
        expect(toLumbridge.when!(view(3104, 3163))).toBe(true);
        expect(toLumbridge.when!(view(3090, 3250))).toBe(true);
    });

    test('it does not apply from Lumbridge, underground, or once past the amulet or holding the skull', () => {
        expect(toLumbridge.when!(view(3222, 3218))).toBe(false);
        expect(toLumbridge.when!(view(3120, 9567, [], 0))).toBe(false);
        expect(toLumbridge.when!(view(3104, 3163, ['Ghostspeak amulet']))).toBe(false);
        expect(toLumbridge.when!(view(3104, 3163, [], 0, true))).toBe(false);
        expect(toLumbridge.when!(view(3104, 3163, ['Skull']))).toBe(false);
        expect(toLumbridge.when!(view(3104, 3163, [], 1))).toBe(false);
    });
});
