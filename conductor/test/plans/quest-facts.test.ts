// The conditions and steps the quest plans share (plans/lib/quest-facts.ts, quest-moves.ts), on scripted worlds.
import { describe, expect, test } from 'bun:test';
import type { Phase, PlanView } from '../../lib/plan';
import { lies, praying, seesLoc, seesNpc } from '../../plans/lib/quest-facts';
import { betweenPages, eatUp, prayOff, prayOn } from '../../plans/lib/quest-moves';
import { planView } from '../../lib/plan/view';
import { type World, world } from '../world';

const MELEE = 'Protect from Melee';
const def = { name: 'facts', phases: [] };
const view = (w: World): PlanView => planView(w.build(), { def, summaries: new Map() } as never);
const wearing = (...on: number[]) =>
    world({
        ...world().build(),
        prayers: {
            activePrayers: Array.from({ length: 15 }, (_, i) => on.includes(i)),
            prayerPoints: 9,
            prayerLevel: 43,
        },
    });
const phaseOf = (step: (c: never) => Phase[]) => step({ stage: [] } as never)[0]!;

describe('what is in view', () => {
    const guard = view(world().npc('Jail guard', 3225, 3218));
    test('an NPC by its whole name, as far off as asked, and passing the rest', () => {
        expect(seesNpc('jail Guard')(guard)).toBe(true);
        expect(seesNpc('guard')(guard)).toBe(false);
        expect(seesNpc(/guard/i, 3)(guard)).toBe(true);
        expect(seesNpc(/guard/i, 2)(guard)).toBe(false);
        expect(seesNpc('Jail guard', 3, n => n.inCombat)(guard)).toBe(false);
    });
    test('a loc on its own tile that offers the option', () => {
        const chest = view(world().loc('Chest', 3224, 3220, { options: ['Open'] }));
        expect(seesLoc('Chest', { at: [3224, 3220], offers: 'open' })(chest)).toBe(true);
        expect(seesLoc('Chest', { at: [3225, 3220] })(chest)).toBe(false);
        expect(seesLoc('Chest', { offers: 'Search' })(chest)).toBe(false);
        expect(seesLoc('Chest', { within: 1 })(chest)).toBe(false);
    });
    test('nothing lies on bare ground', () => expect(lies('Bones')(guard)).toBe(false));
});

describe('prayers', () => {
    test('one that does not exist is refused as the plan loads', () => {
        expect(() => praying('Protect from Rain')).toThrow('No prayer called');
    });
    test('switched on only while off, and off only while one of them is on', () => {
        const on = phaseOf(prayOn('on', MELEE));
        const off = phaseOf(prayOff('off', [MELEE, 'Ultimate Strength']));
        expect([on.when!(view(wearing())), off.when!(view(wearing()))]).toEqual([true, false]);
        expect([on.when!(view(wearing(14))), off.when!(view(wearing(14)))]).toEqual([false, true]);
        expect(off.when!(view(wearing(10)))).toBe(true);
    });
});

const fed = (hp: number, maxHp: number) => view(world().player({ hp, maxHp }).inv('Shrimps', 2));

test('eats the first kind held to the floor, however low the account is by nature', () => {
    const eat = phaseOf(eatUp('eat', ['Swordfish', 'Shrimps'], 72, 80, []));
    expect(eat.when!(fed(71, 90))).toBe(true);
    expect(eat.when!(fed(72, 90))).toBe(false);
    expect(eat.when!(fed(40, 40))).toBe(false);
    expect((eat.params as unknown as (v: PlanView) => unknown)(fed(40, 90))).toEqual({ food: 'Shrimps', to: 80 / 90 });
    expect((eat.params as unknown as (v: PlanView) => unknown)(fed(30, 40))).toEqual({ food: 'Shrimps', to: 1 });
});

test('between two pages one of the two steps waits, by turns', () => {
    const [a, b] = betweenPages('gap', 5, []).map(s => phaseOf(s as never));
    const at = (tick: number) => [a!, b!].map(p => p.when!(view(world({ ...world().build(), tick }))));
    expect([at(0), at(4), at(8)]).toEqual([
        [true, false],
        [false, true],
        [true, false],
    ]);
});
