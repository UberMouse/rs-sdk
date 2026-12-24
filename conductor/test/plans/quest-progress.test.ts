// Every plan in conductor/plans/ that declares a `progress` signature (the watchdog's stall check) reads an empty view
// without throwing, and one whose until reads a quest moves when the quest tab changes.
import { describe, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { PlanDef, PlanView } from '../../lib/plan';

/** A view with an empty world and the quest tab at `tab`. */
const view = (tab: 'none' | 'started', phaseNames: ReadonlySet<string>): PlanView =>
    ({
        state: {
            tick: 0,
            player: { worldX: 3200, worldZ: 3200, level: 0, combat: { inCombat: false } },
            dialog: { isOpen: false },
            inventory: [],
            equipment: [],
            skills: [],
            recentDialogs: [],
            gameMessages: [],
            nearbyNpcs: [],
            nearbyLocs: [],
            groundItems: [],
        },
        quest: () => tab,
        questDone: () => false,
        journalSays: () => false,
        journalText: () => undefined,
        bank: () => undefined,
        level: () => 1,
        full: false,
        free: 28,
        hp: { current: 10, max: 10 },
        worn: () => 0,
        npcs: () => 0,
        within: () => false,
        x: 3200,
        z: 3200,
        floor: 0,
        inv: () => 0,
        held: () => 0,
        // as the real view: a phase the plan does not have is an error
        count: () => 0,
        shelf: () => undefined,
        runs: (name: string) => {
            if (!phaseNames.has(name)) throw new Error(`no phase "${name}"`);
            return 0;
        },
        timesDone: (name: string) => {
            if (!phaseNames.has(name)) throw new Error(`no phase "${name}"`);
            return 0;
        },
        last: null,
        coins: 0,
    }) as unknown as PlanView;

const dir = join(import.meta.dir, '../../plans');
const files = readdirSync(dir).filter(f => f.endsWith('.ts'));
const loaded = await Promise.all(
    files.map(async f => [f, ((await import(join(dir, f))) as { default: PlanDef }).default] as const),
);
const declaring = loaded.filter(([, plan]) => plan?.progress !== undefined);

describe('plans declaring a progress signature', () => {
    test('the directory is read', () => {
        expect(declaring.length).toBeGreaterThanOrEqual(24);
    });
    test.each(declaring.map(([f, p]) => [f, p] as const))('%s', (_file, plan) => {
        const names = new Set(plan.phases.map(ph => ph.name));
        const none = plan.progress!(view('none', names));
        const started = plan.progress!(view('started', names));
        expect(typeof none === 'string' || typeof none === 'number').toBe(true);
        // a quest plan returns its stage
        if (/\bquest\(/.test(String(plan.until))) expect(started).not.toBe(none);
    });
});
