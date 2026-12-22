// The Eadgar's Ruse plan's choice of the next step: the story stage comes from the quest journal, the errands from what the
// pack holds, and a step runs only in its own region (south of the stronghold, the prison, Eadgar's cave, the plateau).
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { prayerIndex } from '../../actions/prayer';
import plan from '../../plans/eadgars-ruse';

interface Opts {
    x: number;
    z: number;
    level?: number;
    journal?: string;
    journalAge?: number;
    held?: Record<string, number>;
    quest?: 'none' | 'started' | 'done';
    inCombat?: boolean;
    dialogOpen?: boolean;
    missiles?: boolean;
    last?: { phase: string; status: string };
}

const MISSILES = prayerIndex('Protect from Missiles') ?? -1;

const view = (o: Opts): PlanView => {
    const held = o.held ?? {};
    const count = (item: string | RegExp) =>
        Object.entries(held)
            .filter(([k]) => (typeof item === 'string' ? k === item : item.test(k)))
            .reduce((a, [, c]) => a + c, 0);
    return {
        quest: () => o.quest ?? 'started',
        questDone: () => o.quest === 'done',
        questStarted: () => (o.quest ?? 'started') !== 'none',
        held: count,
        inv: count,
        runs: () => 0,
        last: o.last ?? null,
        lastFailed: (name: string) => o.last?.phase === name && o.last.status !== 'done',
        free: 28 - Object.keys(held).length,
        floor: o.level ?? 0,
        level: () => 57,
        journalSays: (_id: string, re: RegExp) => (o.journal === undefined ? undefined : re.test(o.journal)),
        journalAge: () => (o.journal === undefined ? undefined : (o.journalAge ?? 0)),
        hp: { current: 90, max: 93 },
        state: {
            inventory: Object.entries(held).map(([name, n], slot) => ({ slot, id: slot, name, count: n })),
            tick: 1,
            player: {
                worldX: o.x,
                worldZ: o.z,
                level: o.level ?? 0,
                combat: { inCombat: o.inCombat ?? false, lastDamageTick: o.inCombat ? 1 : -1 },
            },
            recentDialogs: [],
            gameMessages: [],
            nearbyNpcs: [],
            groundItems: [],
            dialog: { isOpen: o.dialogOpen ?? false, options: [] },
            interface: { isOpen: false },
            modalOpen: false,
            skills: [{ name: 'Prayer', level: 84, baseLevel: 84, xp: 0 }],
            prayers: { activePrayers: Array.from({ length: 30 }, (_, i) => o.missiles === true && i === MISSILES) },
        },
    } as unknown as PlanView;
};

const phase = (name: string) => plan.phases.find(p => p.name === name)!;
const active = (o: Opts) => plan.phases.filter(p => p.when?.(view(o))).map(p => p.name);

// Prison (level 0 inside), Eadgar's cave (level 2), the south side, the plateau.
const SOUTH = { x: 2897, z: 3426 };
const CAVE = { x: 2890, z: 10086, level: 2 };
const PLATEAU = { x: 2893, z: 3671 };
const RIDGE_START = { x: 2911, z: 3683 };
const HELD = { 'Pestle and mortar': 1, Tinderbox: 1, 'Willow logs': 2, Swordfish: 4 };

const J = {
    started: 'I have to speak to Sanfew',
    parrot: 'I need to bring Eadgar a parrot from the Zoo',
    plan: 'Mad Eadgar has a plan',
    hid: 'I hid the parrot under the rack',
    potion: 'I made the Troll potion and gave it to Mad Eadgar',
    storeroom: 'I unlocked the storeroom',
};

describe('eadgars-ruse story stage', () => {
    test('the plan ends with the quest', () => {
        expect(plan.until!(view({ ...SOUTH, quest: 'done' }))).toBe(true);
        expect(plan.until!(view({ ...SOUTH, journal: J.started }))).toBe(false);
    });

    test('the journal is read when the quest is on, and not in a fight or mid-dialog', () => {
        const read = phase('journal-read');
        expect(read.when!(view({ ...SOUTH }))).toBe(true);
        expect(read.when!(view({ ...SOUTH, journal: J.started, journalAge: 0 }))).toBe(false);
        expect(read.when!(view({ ...SOUTH, journal: J.started, journalAge: 2 }))).toBe(true);
        expect(read.when!(view({ ...SOUTH, journalAge: 2, inCombat: true }))).toBe(false);
        expect(read.when!(view({ ...SOUTH, journalAge: 2, dialogOpen: true }))).toBe(false);
        expect(read.when!(view({ ...SOUTH, quest: 'none' }))).toBe(false);
    });

    test('Sanfew starts the quest, at his hut and not in the cave', () => {
        const held = { ...HELD, 'Unfinished potion': 1, Grain: 10, 'Raw chicken': 5, 'Drunk parrot': 1 };
        expect(active({ ...SOUTH, held, quest: 'none' })).toContain('sanfew-start');
        expect(active({ ...CAVE, held, quest: 'none' })).not.toContain('sanfew-start');
    });
});

describe('eadgars-ruse regions', () => {
    const held = { ...HELD, 'Unfinished potion': 1, Grain: 10, 'Raw chicken': 5, 'Drunk parrot': 1 };

    test("Eadgar's talks run in the cave, not on the plateau", () => {
        const o = { held, journal: J.plan, journalAge: 0 };
        expect(active({ ...o, ...CAVE })).toContain('eadgar-2');
        expect(active({ ...o, ...PLATEAU })).not.toContain('eadgar-2');
    });

    test('the second talk with Eadgar asks nothing but "No thanks" (the plan text is read through)', () => {
        const talk = plan.phases.find(p => p.name === 'eadgar-2')!;
        expect((talk.params as { choices: string[] }).choices).toEqual(['No thanks']);
    });

    test('going back south from the cave, the way out is the cave exit', () => {
        const o = { held, journal: J.potion, journalAge: 0, ...CAVE };
        expect(active(o)).toContain('cave-out');
    });
});

/** The phase the runner would choose. */
const next = (o: Opts) => active(o)[0];

describe('eadgars-ruse next step', () => {
    test('with the parrot hidden, Eadgar is told of it in his cave', () => {
        const held = { ...HELD, 'Unfinished potion': 1, Grain: 10, 'Raw chicken': 5 };
        expect(next({ held, journal: J.hid, journalAge: 0, ...CAVE })).toBe('eadgar-3');
    });

    test("no druid in reach at the tower: its locked door is picked before the pack's junk is banked", () => {
        const held = { ...HELD, 'Drunk parrot': 1, 'Vial of water': 1 };
        const o = { held, journal: J.plan, journalAge: 0, x: 2566, z: 3356 };
        expect(next({ ...o, last: { phase: 'druids', status: 'failed' } })).toBe('druids-door');
        expect(next(o)).toBe('junk-herbs');
    });
});

describe('eadgars-ruse ridge', () => {
    const held = { ...HELD, 'Unfinished potion': 1, Grain: 10, 'Raw chicken': 5, 'Drunk parrot': 1 };
    const going = { held, journal: J.plan, journalAge: 0 };

    test('going to the cave, Protect from Missiles goes on at the ridge start and the crossing waits for it', () => {
        expect(active({ ...going, ...RIDGE_START })).toContain('ridge-on');
        expect(active({ ...going, ...RIDGE_START, missiles: true })).toContain('ridge-cross');
    });

    test('coming back, the crossing goes on through the pass cave while a thrower troll holds the bot in combat', () => {
        const back = { held, journal: J.potion, journalAge: 0, x: 2911, z: 3690 };
        expect(active({ ...back, missiles: true })).toContain('ridge-cross-r');
        expect(active({ ...back, missiles: true })).not.toContain('ridge-off-r');
        const cross = plan.phases.find(p => p.name === 'ridge-cross-r')!;
        expect((cross.params as { flee: boolean }).flee).toBe(true);
    });

    test('out of their reach, the prayer goes off', () => {
        const out = { held, journal: J.potion, journalAge: 0, x: 2897, z: 3560 };
        expect(active({ ...out, missiles: true })).toContain('ridge-off-r');
    });
});

describe('eadgars-ruse stronghold', () => {
    const held = { ...HELD, 'Fake man': 1 };
    const FAKE_MAN = "I got Eadgar's fake man";

    test('the kitchen is reached by the stairs from the prison floor, the storeroom by the stairs down', () => {
        const up = { held, journal: FAKE_MAN, journalAge: 0, x: 2823, z: 10050, level: 0 };
        expect(active(up)).toContain('stairs-up');
        const down = { held, journal: J.storeroom, journalAge: 0, x: 2852, z: 10050, level: 1 };
        expect(active(down)).toContain('stairs-down');
    });

    test('the drawers are opened once: they shut by themselves, and Open would close them', () => {
        const o = {
            held,
            journal: 'I should get the key to the storeroom',
            journalAge: 0,
            x: 2852,
            z: 10050,
            level: 1,
        };
        expect(
            active({ ...o, journal: 'The Troll Cook told me the key to the storeroom is in a fake bottom' }),
        ).toContain('drawers-open');
    });

    test('the storeroom door is opened again from the east side once it is unlocked', () => {
        const o = { held, journal: J.storeroom, journalAge: 0, x: 2870, z: 10085, level: 0 };
        expect(active(o)).toContain('storeroom-door');
        expect(active({ ...o, x: 2860 })).not.toContain('storeroom-door');
    });
});
