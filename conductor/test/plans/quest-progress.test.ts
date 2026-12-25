// Every plan that declares a `progress` signature (the watchdog's stall check) reads an empty world without throwing, and one
// whose until reads a quest moves with the quest tab: a signature that stands still ends a plan that gets on.
import { describe, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { PlanDef } from '../../lib/plan';
import { viewOf } from '../view';
import { world } from '../world';

const dir = join(import.meta.dir, '../../plans');
const loaded = await Promise.all(
    readdirSync(dir)
        .filter(f => f.endsWith('.ts'))
        .map(async f => [f, ((await import(join(dir, f))) as { default: PlanDef }).default] as const),
);

describe('plans declaring a progress signature', () => {
    test.each(loaded.filter(([, plan]) => plan?.progress))('%s', (_file, plan) => {
        const v = viewOf(plan, world().levels({}, 40));
        const [none, started] = (['none', 'started'] as const).map(tab => plan.progress!({ ...v, quest: () => tab }));
        expect(['string', 'number']).toContain(typeof none);
        // a quest plan returns its stage
        if (/\bquest\(/.test(String(plan.until))) expect(started).not.toBe(none!);
    });
});
