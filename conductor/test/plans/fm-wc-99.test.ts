// The ash sweep of fm-wc-99: which Ashes it takes, when it breaks the chop off, and when it goes to the bank.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import type { TaskResult } from '../../lib/task';
import plan, { FIRE_ASHES } from '../../plans/fm-wc-99';

const phaseOf = (name: string) => plan.phases.find(p => p.name === name)!;
const LINE = Array.from({ length: 25 }, (_, i) => `${3098 - i},3248`);

const at = (t: string) => t.split(',').map(Number) as [number, number];

interface Setup {
    /** Ashes on the first `ashes` tiles of the line. */
    ashes?: number;
    /** The burn the line was lit in, of `burns` so far. */
    litIn?: number;
    burns?: number;
    free?: number;
    held?: number;
    banked?: number;
    herblore?: number;
    last?: string;
    strangers?: number;
    /** A second pile on each of the first `doubled` tiles of the line. */
    doubled?: number;
}
function view(s: Setup = {}): PlanView {
    const {
        ashes = 0,
        litIn = 1,
        burns = 1,
        free = 18,
        held = 0,
        banked = 0,
        herblore = 3,
        last,
        strangers = 0,
        doubled = 0,
    } = s;
    const marks = new Set(
        phaseOf('burn-willow').counts!(
            { diagnostics: { litTiles: LINE } } as unknown as TaskResult,
            { runs: () => litIn } as unknown as PlanView,
        ),
    );
    const lying = [
        ...LINE.slice(0, ashes),
        ...Array.from({ length: strangers }, (_, i) => `${3098 - i},3250`),
        ...LINE.slice(0, doubled),
    ];
    return {
        free,
        full: free === 0,
        state: {
            player: { worldX: 3085, worldZ: 3235, level: 0 },
            groundItems: lying.map(t => ({ name: 'Ashes', x: at(t)[0], z: at(t)[1] })),
        },
        runs: (n: string) => (n === 'burn-willow' ? burns : 1),
        count: (n: string) => (marks.has(n) ? 1 : 0),
        level: (n: string) => (n === 'Herblore' ? herblore : 60),
        inv: (i: string | RegExp) => (i === 'Ashes' ? held : i instanceof RegExp ? 1 : 0),
        bank: () => banked,
        within: () => true,
        worn: () => 0,
        lastDone: (...n: string[]) => !!last && n.includes(last),
        lastFailed: () => false,
    } as unknown as PlanView;
}
const sweeps = (s: Setup) => phaseOf('sweep').when!(view(s));

describe('fm-wc-99: the ash sweep', () => {
    test('breaks the chop off once enough of its own Ashes lie, then takes the rest', () => {
        expect(phaseOf('chop-willow').until!(view({ ashes: 9 }))).toBe(false);
        expect(phaseOf('chop-willow').until!(view({ ashes: 10 }))).toBe(true);
        expect(sweeps({ ashes: 13 })).toBe(true);
        expect(sweeps({ ashes: 3 })).toBe(false);
        expect(sweeps({ ashes: 3, last: 'sweep' })).toBe(true);
        expect(sweeps({ ashes: 1, last: 'sweep' })).toBe(true);
        expect(sweeps({ ashes: 0, last: 'sweep' })).toBe(false);
    });

    test('takes only from tiles the last burn lit', () => {
        expect(sweeps({ strangers: 20 })).toBe(false);
        expect(sweeps({ ashes: 20, litIn: 1, burns: 2 })).toBe(false);
        const params = phaseOf('sweep').params as (v: PlanView) => { items: { tiles: unknown[]; count: number }[] };
        const [want] = params(view({ ashes: 14, strangers: 5 })).items;
        expect(want!.tiles).toHaveLength(14);
        expect(want!.tiles[0]).toEqual({ x: 3098, z: 3248 });
        expect(want!.count).toBe(14);
        // pickup refuses two on a tile: counted as lying, they would fail the sweep until it ended the plan
        expect(sweeps({ ashes: 1, doubled: 1, last: 'sweep' })).toBe(false);
        expect(sweeps({ ashes: 2, doubled: 1, last: 'sweep' })).toBe(true);
    });

    test('stops at the Ashes wanted, with no room for a sweep, and at Herblore 99', () => {
        expect(sweeps({ ashes: 20, banked: FIRE_ASHES })).toBe(false);
        expect(sweeps({ ashes: 20, free: 6 })).toBe(false);
        expect(sweeps({ ashes: 20, herblore: 99 })).toBe(false);
        const params = phaseOf('sweep').params as (v: PlanView) => { items: { count: number }[] };
        expect(params(view({ ashes: 20, banked: FIRE_ASHES - 4 })).items[0]!.count).toBe(4);
    });

    test('banks what it holds before the next burn or chop, and still sweeps when the last log took a slot', () => {
        const names = plan.phases.map(p => p.name);
        expect(phaseOf('bank-ashes').when!(view({ held: 16 }))).toBe(true);
        expect(phaseOf('bank-ashes').when!(view())).toBe(false);
        expect(sweeps({ ashes: 6, last: 'bank-ashes' })).toBe(true);
        expect(sweeps({ ashes: 5, last: 'bank-ashes' })).toBe(false);
        expect(names.indexOf('sweep')).toBeLessThan(names.indexOf('bank-ashes'));
        expect(names.indexOf('bank-ashes')).toBeLessThan(names.indexOf('burn-willow'));
        expect(sweeps({ ashes: 10, free: 5, last: 'chop-willow' })).toBe(true);
    });
});

const areaOf = (name: string, axe: number) => {
    const v = {
        inv: (i: string | RegExp) => (i === 'Adamant axe' ? axe : 0),
        worn: () => 0,
    } as unknown as PlanView;
    return (phaseOf(name).params as (v: PlanView) => { area: { x: number; z: number } })(v).area;
};
describe('fm-wc-99: where it plays', () => {
    test('an Adamant axe moves the willows and the fires to Seers', () => {
        expect(areaOf('chop-willow', 1)).toMatchObject({ x: 2711, z: 3509 });
        expect(areaOf('burn-willow', 1)).toMatchObject({ x: 2728, z: 3511 });
        expect(areaOf('chop-willow', 0)).toMatchObject({ x: 3085, z: 3232 });
        expect(areaOf('burn-willow', 0)).toMatchObject({ x: 3085, z: 3247 });
    });
});

const seers = (s: Setup & { willows?: number }) => {
    const v = view(s);
    return {
        ...v,
        inv: (i: string | RegExp) => (i === 'Adamant axe' ? 1 : i === 'Willow logs' ? (s.willows ?? 0) : v.inv(i)),
    } as PlanView;
};
describe('fm-wc-99: the Seers sweep', () => {
    test('comes after a burn, for the Ashes of the burn before', () => {
        const due = phaseOf('sweep').when!;
        // the marks are the first burn's, two burns have been made
        expect(due(seers({ ashes: 5, litIn: 1, burns: 2 }))).toBe(true);
        expect(due(seers({ ashes: 4, litIn: 1, burns: 2 }))).toBe(false);
        expect(due(seers({ ashes: 1, litIn: 1, burns: 2, last: 'sweep' }))).toBe(true);
        expect(due(seers({ ashes: 12, litIn: 1, burns: 2, willows: 3 }))).toBe(false);
        expect(due(seers({ ashes: 12, litIn: 1, burns: 3 }))).toBe(false);
    });
});
