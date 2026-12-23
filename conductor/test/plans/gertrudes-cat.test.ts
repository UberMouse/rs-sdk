// The gertrudes-cat plan through the quest's stages: which phase each picks, from held items, the floor, the dialog
// history and this run's phase runs (the quest tab shows only none/started/done).
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/gertrudes-cat';

interface World {
    quest?: 'none' | 'started' | 'done';
    held?: readonly string[];
    floor?: number;
    /** Dialog pages seen, one line each. */
    pages?: readonly string[];
    runs?: Record<string, number>;
    last?: { phase: string; status: 'done' | 'failed' };
    /** Gertrude reads reachable (her door open). */
    open?: boolean;
}

const names = new Set(plan.phases.map(p => p.name));
const view = (w: World): PlanView =>
    ({
        quest: () => w.quest ?? 'none',
        questDone: () => w.quest === 'done',
        inv: (item: string | RegExp) =>
            (w.held ?? []).filter(h => (typeof item === 'string' ? h === item : item.test(h))).length,
        timesDone: (name: string) => w.runs?.[name] ?? 0,
        runs: (name: string) => {
            if (!names.has(name)) throw new Error(`no phase "${name}"`);
            return w.runs?.[name] ?? 0;
        },
        last: w.last ?? null,
        state: {
            player: { level: w.floor ?? 0 },
            nearbyNpcs: w.open ? [{ name: 'Gertrude', reachable: true }] : [],
            recentDialogs: (w.pages ?? []).map(t => ({ text: [t] })),
            gameMessages: [],
        },
    }) as unknown as PlanView;

/** The phase the plan would pick: the first whose `when` holds. */
const pick = (w: World) => plan.phases.find(p => !p.when || p.when(view(w)))?.name;

const KIT = ['Raw sardine', 'Bucket of milk'];
const FED = { quest: 'started', held: ['Bucket'] } as const;
const CRATES = [0, 1, 2, 3, 4, 5].map(i => `crate-${i}`);
const searched = (n: number) => Object.fromEntries(CRATES.slice(0, n).map(c => [c, 1]));

describe('gertrudes-cat: the story from the start save', () => {
    test('before the quest: leaves, season, the door, Gertrude', () => {
        expect(pick({ held: KIT })).toBe('leaves');
        expect(pick({ held: [...KIT, 'Doogle leaves'] })).toBe('season');
        expect(pick({ held: ['Bucket of milk', 'Seasoned sardine'] })).toBe('open-door');
        expect(pick({ held: ['Bucket of milk', 'Seasoned sardine'], open: true })).toBe('start');
    });

    test('started: pay the boy, then upstairs to feed the milk and the sardine', () => {
        const pack = ['Bucket of milk', 'Seasoned sardine'];
        expect(pick({ quest: 'started', held: pack })).toBe('pay');
        const paid = { quest: 'started', held: pack, pages: ['You give the lad 100 coins.'] } as const;
        expect(pick(paid)).toBe('climb-up');
        expect(pick({ ...paid, floor: 1 })).toBe('feed-milk');
        expect(pick({ quest: 'started', held: ['Bucket', 'Seasoned sardine'], floor: 1 })).toBe('feed-sardine');
    });

    test('a talk to the boy once paid reads as paid: his answer then has no choices', () => {
        const pages = ["Weren't you listening? I saw the flea bag"];
        expect(pick({ quest: 'started', held: ['Bucket of milk', 'Seasoned sardine'], pages })).toBe('climb-up');
    });

    test('milk fed and back on the ground floor (a restart): up again for the sardine', () => {
        expect(pick({ quest: 'started', held: ['Bucket', 'Seasoned sardine'] })).toBe('climb-up');
    });

    test('sardine fed: down, then each crate once until the kitten is held', () => {
        expect(pick({ ...FED, floor: 1 })).toBe('climb-down');
        expect(pick(FED)).toBe('crate-0');
        expect(pick({ ...FED, runs: searched(3) })).toBe('crate-3');
        // A failed search (onFail continue) is not searched again.
        expect(pick({ ...FED, runs: searched(1), last: { phase: 'crate-0', status: 'failed' } })).toBe('crate-1');
        const crate = plan.phases.find(p => p.name === 'crate-0')!;
        expect({ onFail: crate.onFail, maxFails: crate.maxFails }).toEqual({ onFail: 'continue', maxFails: 8 });
    });

    test('kitten found: up and return it, then down, the door and Gertrude', () => {
        const kitten = { quest: 'started', held: ['Bucket', "Fluffs' kitten"], runs: searched(2) } as const;
        expect(pick(kitten)).toBe('climb-up-2');
        expect(pick({ ...kitten, floor: 1 })).toBe('return-kitten');
        const back = { ...FED, runs: { ...searched(2), 'return-kitten': 1 } };
        expect(pick({ ...back, floor: 1 })).toBe('climb-down-2');
        expect(pick(back)).toBe('open-door-2');
        expect(pick({ ...back, open: true })).toBe('finish');
        expect(pick({ ...back, open: true, last: { phase: 'finish', status: 'done' } })).toBe('complete');
    });

    test('every crate searched with no kitten held: it went back already (a restart past the return)', () => {
        expect(pick({ ...FED, runs: searched(6), floor: 1 })).toBe('climb-down-2');
        expect(pick({ ...FED, runs: searched(6), open: true })).toBe('finish');
    });

    test('the plan keeps the quest defaults: a failed run is retried, 3 in a row end it', () => {
        expect(plan.defaults).toEqual({ onFail: 'retry', maxFails: 3 });
        expect(plan.until?.(view({ quest: 'done' }))).toBe(true);
    });
});
