// The Elemental Workshop plan reads the puzzle (a varp the server never sends) from game messages and probes when a
// resumed run has none; its start needs name the tools.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/elemental-workshop';

interface Opts {
    messages?: string[];
    inv?: Record<string, number>;
    runs?: Record<string, number>;
    at?: [number, number];
}

/** A view in the workshop holding the ore (so the prep applies), with only what the predicates read. */
const view = (o: Opts = {}): PlanView => {
    const inv = { 'Elemental ore': 1, 'A stone bowl': 1, ...o.inv };
    const [worldX, worldZ] = o.at ?? [2716, 9886];
    const count = (n: string | RegExp) =>
        Object.entries(inv)
            .filter(([k]) => (typeof n === 'string' ? k.toLowerCase() === n.toLowerCase() : n.test(k)))
            .reduce((a, [, c]) => a + c, 0);
    return {
        state: {
            player: { worldX, worldZ, level: 0, combat: { inCombat: false } },
            inventory: [{ id: 2888, name: 'A stone bowl', count: inv['A stone bowl'] ?? 0 }],
            gameMessages: (o.messages ?? []).map(text => ({ text })),
            groundItems: [],
            nearbyNpcs: [],
        },
        inv: count,
        runs: (n: string) => o.runs?.[n] ?? 0,
        free: 10,
        hp: { current: 90, max: 90 },
        quest: () => 'started',
        questDone: () => false,
    } as unknown as PlanView;
};

const applies = (name: string, v: PlanView) => {
    const p = plan.phases.find(x => x.name === name);
    if (!p?.when) throw new Error(`no phase ${name}`);
    return p.when(v);
};
const firing = (v: PlanView) => plan.phases.filter(p => p.when?.(v)).map(p => p.name);

describe('elemental-workshop: puzzle state from the messages', () => {
    test('a fresh run starts with the right valve', () => {
        expect(firing(view())).toContain('valve-right');
    });

    test('a locked-off valve means the water already runs: the bellows are asked next', () => {
        const v = view({ messages: ['Now that the water wheel is running, the valve seems locked off.'] });
        expect(applies('valve-right', v)).toBe(false);
        expect(applies('bellows', v)).toBe(true);
    });

    test('mended bellows go to the air lever, whether this run mended them or found them so', () => {
        for (const m of [
            'You stitch the leather over the hole in the bellows.',
            'The bellows already look fixed to you.',
        ]) {
            const v = view({ messages: ['You hear the sound of a water wheel starting up.', m], runs: { bellows: 1 } });
            expect(applies('bellows', v)).toBe(false);
            expect(applies('air-lever', v)).toBe(true);
        }
    });

    test('bellows reported unmended without leather are not asked again', () => {
        const v = view({
            messages: [
                'You hear the sound of a water wheel starting up.',
                'You need a piece of leather, some thread and a needle to fix this.',
            ],
            runs: { bellows: 1 },
        });
        expect(applies('bellows', v)).toBe(false);
        expect(applies('air-lever', v)).toBe(false);
        expect(applies('leather', v)).toBe(true);
    });

    test('with air, water and a lit furnace the ore goes in', () => {
        const v = view({
            messages: [
                'You hear the sound of a water wheel starting up.',
                'The bellows pump air down the pipe.',
                'The furnace bursts in to life.',
            ],
        });
        expect(applies('smelt', v)).toBe(true);
    });
});

describe('elemental-workshop: start needs', () => {
    test('name the cutting blade, hammer, needle, thread and four coal', () => {
        const labels = (plan.needs ?? []).map(n => n.label ?? String(n.item));
        expect(labels).toEqual(['Knife or Bronze sword', 'Hammer', 'Needle', 'Thread', 'Coal']);
        expect(plan.needs?.at(-1)?.count).toBe(4);
    });

    test('are skipped once the key is cut or the workshop entered', () => {
        expect(plan.needsUnless?.(view({ at: [2710, 3490] }))).toBe(false);
        expect(plan.needsUnless?.(view())).toBe(true);
        expect(plan.needsUnless?.(view({ at: [2710, 3490], inv: { 'Battered key': 1 } }))).toBe(true);
    });
});

describe('elemental-workshop: defend', () => {
    test('fights with Strength even when Attack is 99', () => {
        const defend = plan.phases.find(p => p.name === 'defend');
        expect(defend?.params).toMatchObject({ skill: 'Strength', allowMaxed: true });
    });
});
