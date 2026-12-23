// The restless-ghost plan's start from west of Lumbridge: the walker's route from the Wizards' Tower dies at the river,
// so a first phase walks out of the tower door and along the road (the first run from Draynor-west failed in `urhney`).
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/restless-ghost';
import talk from '../../tasks/talk';
import { dialogScript } from '../dialog-script';
import { simulate } from '../simulate';
import { world } from '../world';
import { resumed } from './resumed';

/** A view at (x, z) holding these items (patterns are tested against the names). */
const view = (x: number, z: number, held: string[] = [], floor = 0, wornAmulet = false): PlanView =>
    ({
        x,
        z,
        floor,
        state: { equipment: wornAmulet ? [{ name: 'Ghostspeak amulet', count: 1 }] : [] },
        inv: (item: string | RegExp) =>
            held.filter(h => (typeof item === 'string' ? h.toLowerCase() === item.toLowerCase() : item.test(h))).length,
    }) as unknown as PlanView;

const toLumbridge = plan.phases.find(p => p.name === 'to-lumbridge')!;

describe('restless-ghost start', () => {
    test('the plan starts with the leg out of the Wizards Tower, by the door, to Lumbridge', () => {
        expect(plan.phases[0]).toBe(toLumbridge);
        expect(toLumbridge.task.name).toBe('travel');
        expect(toLumbridge.params).toMatchObject({ waypoints: [{ x: 3109, z: 3168 }], to: { x: 3244 } });
    });

    test('it applies from the tower and from Draynor, before the amulet', () => {
        expect(toLumbridge.when!(view(3104, 3163))).toBe(true);
        expect(toLumbridge.when!(view(3090, 3250))).toBe(true);
    });

    test('it does not apply from Lumbridge, underground, or once past the amulet or holding the skull', () => {
        expect(toLumbridge.when!(view(3222, 3218))).toBe(false);
        expect(toLumbridge.when!(view(3120, 9567, [], 0))).toBe(false);
        expect(toLumbridge.when!(view(3104, 3163, ['Ghostspeak amulet']))).toBe(false);
        expect(toLumbridge.when!(view(3104, 3163, [], 0, true))).toBe(false);
        expect(toLumbridge.when!(view(3104, 3163, ['Skull']))).toBe(false);
        expect(toLumbridge.when!(view(3104, 3163, [], 1))).toBe(false);
    });
});

// Begun again: run counts are gone, the quest journal (priest_journal.rs2) is not.
describe('restless-ghost begun again', () => {
    const SENT = 'I should find Father Urhney who is an expert on ghosts.';
    const AMULET = 'He gave me an Amulet of Ghostspeak to talk to the ghost. I should talk to the Ghost';
    const TOLD = 'he told me he could not rest in peace because an evil wizard had stolen his skull.';
    const FOUND = `I found Father Urhney in the swamp south of Lumbridge. ${AMULET}`;
    const CHAPEL = { x: 3244, z: 3206 };
    const TOWER = { x: 3115, z: 9560 };
    const WORN = ['Ghostspeak amulet'];

    test.each([
        ['nothing read yet', CHAPEL, [], undefined, 'journal-read'],
        ['Father Aereck has sent it on', CHAPEL, [], SENT, 'urhney'],
        ['a death took the amulet', CHAPEL, [], FOUND, 'urhney-again'],
        ['a death took the amulet after the ghost was heard', CHAPEL, [], `${FOUND} ${TOLD}`, 'urhney-again'],
        ['the ghost has not been heard', CHAPEL, WORN, AMULET, 'open-coffin'],
        ['the skull is next', CHAPEL, WORN, TOLD, 'fetch-skull'],
        ['the skull is next, at the tower', TOWER, WORN, TOLD, 'fetch-skull'],
    ])('%s', (_name, at, worn, journal, next) => {
        expect(resumed(plan, { quest: 'priest', at, worn, journal })).toBe(next);
    });

    test('the journal is read past a level-up box, and after a first talk that failed', () => {
        expect(resumed(plan, { quest: 'priest', at: CHAPEL, levelUp: true })).toBe('journal-read');
        expect(resumed(plan, { quest: 'priest', at: CHAPEL, failed: 'aerick' })).toBe('journal-read');
        expect(resumed(plan, { quest: 'priest', at: CHAPEL, failed: 'aerick', journal: FOUND })).toBe('urhney-again');
    });
});

/** What comes after `failed`, at the chapel. */
const next = (failed: string, worn: string[] = [], ran: string[] = []) =>
    resumed(plan, { quest: 'priest', at: { x: 3244, z: 3206 }, journal: 'unread', failed, worn, ran });

describe('restless-ghost after a talk that failed', () => {
    test('what comes after it is tried once, as the talk may have been held at an earlier run', () => {
        expect(next('aerick')).toBe('urhney');
        expect(next('ghost-talk', ['Ghostspeak amulet'])).toBe('fetch-skull');
    });

    test('that failing too, the talk is held again; one that was held is not', () => {
        expect(next('urhney')).toBe('aerick');
        expect(next('urhney', [], ['aerick'])).toBe('urhney');
        expect(next('fetch-skull', ['Ghostspeak amulet'])).toBe('open-coffin');
        expect(next('fetch-skull', ['Ghostspeak amulet'], ['ghost-talk'])).toBe('fetch-skull');
    });
});

// father_urhney.rs2: the menu differs once the amulet is lost, and a talk answers its choices in order.
describe('restless-ghost Father Urhney', () => {
    const FRIENDLY = "Well, that's friendly.";
    const HOUSE = "I've come to repossess your house.";
    test.each([
        [
            'urhney',
            [
                [FRIENDLY, 'Father Aereck sent me to talk to you.', HOUSE],
                ["He's got a ghost haunting his graveyard.", 'You mean he gets himself into lots of problems?'],
            ],
        ],
        ['urhney-again', [[FRIENDLY, "I've lost the amulet.", HOUSE]]],
    ])('%s answers his menus', async (name, menus) => {
        const r = await simulate(talk, {
            params: plan.phases.find(p => p.name === name)!.params as { npc: string; choices: string[] },
            timeline: world()
                .player({ at: { x: 3235, z: 3152 } })
                .npcBeside('Father Urhney', { options: ['Talk-to'] })
                .series(60),
            react: dialogScript([[], ...menus.flatMap(m => [m, []]), null]).react,
        });
        expect(r.result).toMatchObject({ status: 'done' });
    });
});
