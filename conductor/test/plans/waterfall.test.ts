// The Waterfall plans from the conductor5 route state (an Iron Man holding Trout and Salmon, not Swordfish; gear bought
// by waterfall-armour, then worn by waterfall-quest): the food they withdraw, the stop of the armour plan and the gear
// the quest plan needs.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import armour from '../../plans/waterfall-armour';
import quest from '../../plans/waterfall-quest';

const GEAR = ['Mithril scimitar', 'Adamant full helm', 'Mithril platebody', 'Mithril platelegs'];

/** A view holding these items, with the quest `done` or not. */
const view = (held: string[], done = false): PlanView =>
    ({
        questDone: () => done,
        quest: () => (done ? 'done' : 'none'),
        inv: (item: string | RegExp) =>
            held.filter(h => (typeof item === 'string' ? h.toLowerCase() === item.toLowerCase() : item.test(h))).length,
        state: { equipment: [] },
    }) as unknown as PlanView;

const phaseOf = (plan: typeof armour, name: string) => plan.phases.find(p => p.name === name)!;

/** A view in combat in the Waterfall dungeon at (2566, worldZ). */
const fighting = (worldZ: number) =>
    ({
        state: {
            tick: 1,
            player: { worldX: 2566, worldZ, combat: { inCombat: true, lastDamageTick: 1 } },
            nearbyNpcs: [],
            gameMessages: [],
        },
    }) as unknown as PlanView;

describe('waterfall-armour', () => {
    test('ends once the four pieces are held, not at the quest', () => {
        expect(armour.until!(view(GEAR.slice(0, 3)))).toBe(false);
        expect(armour.until!(view(GEAR))).toBe(true);
        expect(armour.until!(view([], true))).toBe(true);
    });

    test('banks at the nearest bank, so Ardougne (Thieving 99) does not walk to Falador', () => {
        expect(phaseOf(armour, 'prep-bank').params).not.toHaveProperty('area');
    });
});

describe('waterfall-quest', () => {
    test('needs the armour plan gear in the bank', () => {
        expect(quest.bankNeeds!.map(n => n.item)).toEqual(GEAR);
    });

    test('bank-start takes the cooked fish a Trout and Salmon bank holds, up to 18 in all', () => {
        const withdraw = (phaseOf(quest, 'bank-start').params as { withdraw: { item: string; fillTo?: unknown }[] })
            .withdraw;
        expect(withdraw.map(w => w.item)).toEqual(expect.arrayContaining(['Rope', 'Salmon', 'Trout', 'Swordfish']));
        for (const w of withdraw.filter(x => x.item !== 'Rope' && x.item !== 'Coins')) {
            // Not toMatchObject: Bun writes its asymmetric matchers into the object it checks, here the shared plan.
            const fillTo = w.fillTo as { count: number; items: string[] };
            expect(fillTo.count).toBe(18);
            expect(fillTo.items).toEqual(expect.arrayContaining(['Salmon', 'Trout']));
        }
    });

    test('the room made for the chalice reward drops 6 of one kind of cooked fish, exactly named', () => {
        expect(phaseOf(quest, 'make-room-salmon').params).toMatchObject({ drop: [{ item: '^Salmon$', count: 6 }] });
        expect(phaseOf(quest, 'make-room-trout').params).toMatchObject({ drop: [{ item: '^Trout$', count: 6 }] });
    });

    test('a fight in Golrie cellar is waited out on both sides of the gate, and its dialog is finished', () => {
        const names = quest.phases.map(p => p.name);
        for (const n of ['cellar-fight', 'cellar-wait', 'golrie-fight', 'golrie-wait']) expect(names).toContain(n);
        expect(names.indexOf('golrie-settle')).toBeLessThan(names.indexOf('golrie'));
        expect(names.indexOf('golrie-dialog')).toBeLessThan(names.indexOf('golrie'));
        expect(phaseOf(quest, 'golrie-settle').task.name).toBe('wait');
        expect(phaseOf(quest, 'golrie-dialog').params).toMatchObject({ continue: true });
    });

    test('a locked door is gone through under attack, ahead of waiting the fight out', () => {
        const names = quest.phases.map(p => p.name);
        for (const n of ['door1', 'door2']) {
            expect(names.indexOf(n)).toBeLessThan(names.indexOf('dungeon-fight'));
            expect(phaseOf(quest, n).task.name).toBe('interact');
            expect(phaseOf(quest, n).params).toMatchObject({
                escape: true,
                expect: 'you open the door and walk through',
                use: { item: '^A key$' },
            });
        }
    });

    test('past the second door a flag still up starts no flee back to the Fire giants', () => {
        expect(phaseOf(quest, 'giant-fight').when!(fighting(9895))).toBe(true);
        expect(phaseOf(quest, 'giant-fight').when!(fighting(9902))).toBe(false);
    });
});
