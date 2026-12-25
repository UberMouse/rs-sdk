// What stopped quest and prep plans for good: taking gear off is refused without a slot for each piece, and a fight against
// what attacked went on to the next of the name until food and Prayer were gone.
import { describe, expect, test } from 'bun:test';
import { inArea } from '../../lib/area';
import type { PlanDef } from '../../lib/plan';
import dkPrep from '../../plans/dk-prep';
import eadgar from '../../plans/eadgars-ruse';
import workshop from '../../plans/elemental-workshop';
import stronghold from '../../plans/troll-stronghold';
import recut from '../../plans/recut-dramen';
import combat from '../../tasks/combat';
import { pickTarget } from '../../tasks/combat/targets';
import { resumed, resumedView } from './resumed';

/** The first step at the bookcase with `rest` beside the tools. */
const atBook = (rest: Record<string, number>) =>
    resumed(workshop, {
        quest: 'elemental_workshop',
        at: { x: 2714, z: 3482 },
        worn: ['Rune full helm', 'Rune chainbody', 'Rune platelegs', 'Rune scimitar'],
        held: { 'Battered book': 1, 'Bronze pickaxe': 1, Hammer: 1, Needle: 1, Thread: 1, Coal: 4, ...rest },
    });

/** In Zanaris with the staff and two pieces of armour on, and this many fish. */
const staffAndArmour = (fish: number) =>
    resumed(dkPrep, {
        quest: 'ikov',
        done: ['zanaris'],
        at: { x: 3190, z: 9560 },
        worn: ['Dramen staff', 'Rune chainbody', 'Rune platelegs'],
        held: { Swordfish: fish },
    });

describe('undressing with a full pack makes the room at a bank first, and only then', () => {
    const DRAYNOR = { x: 3092, z: 3243 };
    const ZANARIS = { x: 3190, z: 9560 };
    const DRESSED = ['Rune scimitar', 'Rune chainbody', 'Rune platelegs'];
    test.each([
        ['for the Entrana boat', recut, DRAYNOR, DRESSED, 'strip'],
        ['the staff in Zanaris', dkPrep, ZANARIS, ['Dramen staff'], 'staff'],
    ] as [string, PlanDef, { x: number; z: number }, string[], string][])('%s', (_, plan, at, worn, name) => {
        const pick = (fish: number) =>
            resumed(plan, { quest: 'ikov', done: ['zanaris'], at, worn, held: { Knife: 1, Swordfish: fish } });
        expect(pick(27)).toBe(`${name}-room`);
        expect(pick(24)).toBe(name === 'staff' ? 'strip-staff' : 'strip');
    });

    test('the staff comes off with all that is worn, so each piece needs its slot', () => {
        expect(staffAndArmour(27)).toBe('staff-room');
        expect(staffAndArmour(25)).toBe('strip-staff');
    });

    test('the blade that cuts the workshop key: fish is eaten, and without any a bank takes the rest', () => {
        expect(atBook({ Logs: 19 })).toBe('cut-bank');
        expect(atBook({ Swordfish: 19 })).toBe('cut-room');
        expect(atBook({ Logs: 9 })).toBe('unwield');
    });
});

test.each([
    ['defend', workshop, 'elemental_workshop', 'Fire elemental', { x: 2719, z: 9878 }],
    ['troll-defend', eadgar, 'eadgar', 'Mountain Troll', { x: 2890, z: 3675 }],
] as const)('%s leaves alone what does not attack, a moment after the last hit too', (name, plan, quest, npc, at) => {
    const target = (attacking: boolean) => {
        const npcAt = [{ name: npc, x: at.x + 1, z: at.z, attacking, options: ['Attack'] }];
        const v = resumedView(plan, { quest, at, inCombat: true, held: ['Swordfish'], npcAt });
        const { params } = plan.phases.find(p => p.name === name)!;
        return pickTarget(v.state, combat.params.parse(typeof params === 'function' ? params(v) : params)).target?.name;
    };
    expect(target(false)).toBeUndefined();
    expect(target(true)).toBe(npc);
});

// The Workshop asks for the combat flag alone, Eadgar's Ruse for a troll in a fight: neither says that one attacks the bot.
test.each([
    ['defend', workshop, 'elemental_workshop', 'Fire elemental', { x: 2719, z: 9878 }],
    ['troll-defend', eadgar, 'eadgar', 'Mountain Troll', { x: 2890, z: 3675 }],
] as const)(
    '%s behind a run that found nobody: the plan goes on, and an attacker is fought',
    (name, plan, quest, npc, at) => {
        const next = (attacking: boolean) => {
            const npcAt = [{ name: npc, x: at.x + 1, z: at.z, inCombat: true, options: ['Attack'], attacking }];
            const v = resumedView(plan, { quest, at, inCombat: true, held: ['Swordfish', 'Battered key'], npcAt });
            const last = { phase: name, status: 'done', reason: '', code: 'no-attackers' } as const;
            return plan.phases.find(p => !p.when || p.when({ ...v, last }))?.name;
        };
        const goesOn = next(false);
        expect(goesOn).toBeDefined();
        expect(goesOn).not.toBe(name);
        expect(next(true)).toBe(name);
    },
);

// The cave mouth as recorded: the fight walked back to the arena, the troll let go, three times, and the plan ended.
test.each([
    ['troll-defend', stronghold, 'troll', { x: 2905, z: 3641 }],
    ['troll-defend-door', stronghold, 'troll', { x: 2850, z: 3665 }],
    ['troll-defend', eadgar, 'eadgar', { x: 2890, z: 3650 }],
] as const)('%s fights where the bot stands, outside its area too', (name, plan, quest, at) => {
    const npcAt = [{ name: 'Mountain Troll', x: at.x + 1, z: at.z, attacking: true, inCombat: true }];
    const v = resumedView(plan, { quest, at, inCombat: true, points: 20, held: ['Swordfish'], npcAt });
    const { when, params } = plan.phases.find(p => p.name === name)!;
    expect(when?.(v)).toBe(true);
    expect(inArea(combat.params.parse(typeof params === 'function' ? params(v) : params).area, at)).toBe(true);
});
