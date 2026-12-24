// What the three plans play first after a death to another player: Lumbridge, 1 Hitpoint, nothing to eat (plans/lib/after-death.ts).
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import goutweed from '../../plans/goutweed-potions';
import lostCity from '../../plans/lost-city';
import recut from '../../plans/recut-dramen';
import { world } from '../world';

interface At {
    hp?: number;
    x?: number;
    held?: string[];
    bank?: Record<string, number> | null;
    quest?: 'done' | 'started';
}
const LEVELS = ['Herblore', 'Slayer', 'Magic', 'Prayer', 'Crafting', 'Hitpoints', 'Defence', 'Woodcutting', 'Fishing'];
const EAT = [{ text: 'Eat', opIndex: 1 }];

describe.each([
    ['lost-city', lostCity, 'started'],
    ['recut-dramen', recut, 'done'],
    ['goutweed-potions', goutweed, 'done'],
] as const)('%s', (_name, plan, zanaris) => {
    const next = ({ hp = 1, x = 3221, held = ['Knife'], bank = { Swordfish: 40 } }: At = {}) => {
        const start = LEVELS.reduce((w, k) => w.skill(k, 90, 6_000_000), world())
            .player({ at: { x, z: 3218 }, hp, maxHp: 99 })
            .quests({ zanaris });
        const state = held.reduce(
            (w, name, i) => w.inv(name, 1, { id: 10 + i, options: name === 'Shark' ? EAT : [] }),
            start,
        );
        const v = planView(state.build(), {
            def: plan,
            summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
            last: null,
            bank: bank && new Map(Object.entries(bank)),
            slayer: undefined,
            journal: { text: () => undefined, age: () => undefined },
        });
        return plan.phases.find(p => !p.when || p.when(v))?.name;
    };

    test('to the nearest bank, whether or not it was seen', () => {
        expect(next()).toBe('to-heal');
        expect(next({ bank: null })).toBe('to-heal');
        expect(next({ held: ['Dramen staff'] })).toBe('to-heal');
    });

    test('not in health, with food held or none banked, nor from anywhere else', () => {
        for (const at of [{ hp: 30 }, { held: ['Shark'] }, { bank: { Logs: 1 } }, { x: 3300 }])
            expect(next(at)).not.toBe('to-heal');
    });
});
