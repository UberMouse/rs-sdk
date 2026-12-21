// The dusty-key plan's cell door: unlocked once, and left again by the same key once Velrak has given the Dusty key.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/dusty-key';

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
    test('with the Jail key the door is opened first, then Velrak is talked to', () => {
        expect(names(view(2931, 9691, ['Jail key']))).toEqual(['door']);
        expect(names(view(2932, 9686, ['Jail key'], { door: 1 }))).toEqual(['velrak']);
    });

    test('with the Dusty key still inside the cell the Jail key leaves through the door', () => {
        expect(names(view(2932, 9686, ['Jail key', 'Dusty key'], { door: 1 }))).toEqual(['leave-cell']);
    });

    test('the plan is done once the Dusty key is held outside the cell, not before', () => {
        expect(plan.until!(view(2932, 9686, ['Dusty key']))).toBe(false);
        expect(plan.until!(view(2931, 9691, ['Dusty key']))).toBe(true);
    });
});
