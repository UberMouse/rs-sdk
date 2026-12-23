// The teleport runes visit buys what the store has and ends after one buy, however short.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan, { TELEPORT_VISIT, teleportRunesDone } from '../../plans/guild-runes-teleport';
import { TELEPORT_KIT } from '../../lib/teleport-kit';

const view = (held: Record<string, number>, bought: number): PlanView =>
    ({
        inv: (item: string) => held[item] ?? 0,
        bank: (item: string) => (item === 'Coins' ? 0 : (held[`banked ${item}`] ?? 0)),
        runs: (phase: string) => (phase === 'buy' ? bought : 0),
        coins: held.Coins ?? 0,
    }) as unknown as PlanView;

describe('guild-runes-teleport', () => {
    test('it buys every rune of the teleport kit', () => {
        expect(Object.keys(TELEPORT_VISIT).sort()).toEqual([...TELEPORT_KIT].sort());
    });

    test('a short store ends the visit after one buy', () => {
        expect(plan.until!(view({ 'Law rune': 12 }, 0))).toBe(false);
        expect(plan.until!(view({ 'Law rune': 12 }, 1))).toBe(true);
    });

    test('with no coins the plan runs out of work in the store, where its leg says that is enough', () => {
        const broke = { ...view({}, 0), purse: { need: 0, keep: 0 }, within: () => true, state: { inventory: [] } };
        expect(plan.phases.filter(p => p.when!(broke as unknown as PlanView)).map(p => p.name)).toEqual([]);
    });

    test('each entry settles for what arrives', () => {
        const params = plan.phases.find(p => p.name === 'buy')!.params as (v: PlanView) => unknown;
        const made = params(view({}, 0));
        for (const entry of (made as { buy: { minCount?: number }[] }).buy) expect(entry.minCount).toBe(0);
    });
});

describe('teleportRunesDone', () => {
    interface Account {
        magic?: number;
        agility?: number;
        fletching?: number;
        laws?: number;
        at?: [number, number];
        /** Quests begun, and those done. */
        begun?: string[];
        done?: string[];
    }
    const account = (a: Account): PlanView =>
        ({
            inv: () => 0,
            bank: (item: string) => (item === 'Law rune' ? (a.laws ?? 0) : 0),
            level: (skill: string) =>
                ({ Magic: a.magic ?? 66, Agility: a.agility ?? 99, Fletching: a.fletching })[skill] ?? 1,
            quest: (q: string) => (a.done?.includes(q) ? 'done' : a.begun?.includes(q) ? 'started' : 'none'),
            questDone: (q: string) => a.done?.includes(q) ?? false,
            within: () => false,
            x: a.at?.[0] ?? 3253,
            z: a.at?.[1] ?? 3420,
            floor: 0,
        }) as unknown as PlanView;
    const due = (a: Account) => !teleportRunesDone(account(a));

    test('due from Magic 66, before the Agility course or after it, while no Law rune is owned', () => {
        const all = [1, 17, 66].flatMap(magic =>
            [1, 50, 99].flatMap(agility => [0, 5].map(laws => ({ magic, agility, laws }))),
        );
        expect(all.filter(due)).toEqual([
            { magic: 66, agility: 1, laws: 0 },
            { magic: 66, agility: 99, laws: 0 },
        ]);
    });

    test('a restart in the middle of a quest, or on the course, does not walk back for them', () => {
        for (const q of ['runemysteries', 'priestperil', 'druid', 'junglepotion', 'squire', 'elemental_workshop']) {
            expect(due({ begun: [q] })).toBe(false);
            expect(due({ done: [q] })).toBe(true);
        }
        // Agility 99, and not yet out of the course's compound
        expect(due({ at: [2998, 3933] })).toBe(false);
    });

    test("past Merlin's Crystal, or once the logs and arrows have begun, the visit pays no more", () => {
        for (const late of [{ begun: ['arthur'] }, { done: ['arthur'] }, { fletching: 2 }]) {
            expect(due(late)).toBe(false);
        }
    });
});
