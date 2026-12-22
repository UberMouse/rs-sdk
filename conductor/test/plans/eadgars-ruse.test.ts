// The Eadgar's Ruse plan's choice of the next step: the story stage comes from the quest journal, the errands from what the
// pack holds, and a step runs only in its own region (south of the stronghold, the prison, Eadgar's cave, the plateau).
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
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
    /** A hit taken this tick. */
    hit?: boolean;
    dialogOpen?: boolean;
    last?: { phase: string; status: string };
    fire?: boolean;
}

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
        // the supplies bank has been run
        runs: (name: string) => (name === 'supplies' ? 1 : 0),
        x: o.x,
        z: o.z,
        last: o.last ?? null,
        lastFailed: (name: string) => o.last?.phase === name && o.last.status !== 'done',
        free: 28 - Object.keys(held).length,
        floor: o.level ?? 0,
        level: () => 57,
        journalSays: (_id: string, re: RegExp) => (o.journal === undefined ? undefined : re.test(o.journal)),
        journalAge: () => (o.journal === undefined ? undefined : (o.journalAge ?? 0)),
        hp: { current: 90, max: 93 },
        state: {
            equipment: [],
            inventory: Object.entries(held).map(([name, n], slot) => ({ slot, id: slot, name, count: n })),
            tick: 100,
            player: {
                worldX: o.x,
                worldZ: o.z,
                level: o.level ?? 0,
                combat: { inCombat: o.inCombat ?? false, lastDamageTick: o.hit ? 100 : -1 },
            },
            recentDialogs: [],
            gameMessages: [],
            nearbyNpcs: [],
            nearbyLocs: o.fire ? [{ name: 'Fire', distance: 2 }] : [],
            groundItems: [],
            dialog: { isOpen: o.dialogOpen ?? false, options: [] },
            interface: { isOpen: false },
            modalOpen: false,
            skills: [{ name: 'Prayer', level: 84, baseLevel: 84, xp: 0 }],
        },
    } as unknown as PlanView;
};

const phase = (name: string) => plan.phases.find(p => p.name === name)!;
const active = (o: Opts) => plan.phases.filter(p => p.when?.(view(o))).map(p => p.name);

// Prison (level 0 inside), Eadgar's cave (level 2), the south side, the plateau.
const SOUTH = { x: 2897, z: 3426 };
const CAVE = { x: 2890, z: 10086, level: 2 };
const PLATEAU = { x: 2893, z: 3671 };
const HELD = { 'Pestle and mortar': 1, Tinderbox: 1, 'Willow logs': 2, Swordfish: 4 };

const J = {
    started: 'I have to speak to Sanfew',
    parrot: 'I got the parrot Eadgar wanted',
    plan: 'Mad Eadgar has a plan',
    hid: 'I hid the parrot under the rack',
    potionPlan: 'Eadgar needs a fake human to give the Troll Cook',
    potion: 'I made the Troll potion and gave it to Mad Eadgar',
    fakeMan: "I got Eadgar's fake man",
    storeroom: "I've unlocked the storeroom",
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
        // after a beat that moves the stage, or when it is old
        expect(read.when!(view({ ...SOUTH, journal: J.started, journalAge: 2 }))).toBe(false);
        expect(read.when!(view({ ...SOUTH, journal: J.started, journalAge: 6 }))).toBe(true);
        const after = { phase: 'eadgar-1', status: 'done' };
        expect(read.when!(view({ ...SOUTH, journal: J.started, journalAge: 1, last: after }))).toBe(true);
        expect(read.when!(view({ ...SOUTH, journalAge: 2, inCombat: true, hit: true }))).toBe(false);
        // the flag outlasts the fight: with no attacker and no fresh hit it holds nothing back
        expect(read.when!(view({ ...SOUTH, journalAge: 2, inCombat: true }))).toBe(true);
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
});

const RUNES = { 'Law rune': 1, 'Air rune': 3, 'Water rune': 1 };

describe('eadgars-ruse the ways there and back', () => {
    const held = { ...HELD, 'Unfinished potion': 1, Grain: 10, 'Raw chicken': 5, 'Drunk parrot': 1 };
    const south = { held: { ...held, Goutweed: 1 }, journal: J.storeroom, journalAge: 0 };
    const north = { held, journal: J.plan, journalAge: 0 };

    test('with the runes the way south is Falador Teleport, from the cave or the stronghold', () => {
        const o = { ...south, held: { ...south.held, ...RUNES } };
        expect(next({ ...o, ...CAVE })).toBe('tele-south');
        expect((phase('tele-south').params as { spells: boolean }).spells).toBe(true);
    });

    test('without them it walks out by the secret door and down the secret path', () => {
        expect(next({ ...south, ...CAVE })).toBe('walk-out');
        expect(active({ ...south, ...CAVE })).not.toContain('tele-south');
    });

    test('the way up goes by the secret door and through the stronghold to the cave', () => {
        expect(next({ ...north, x: 2827, z: 3645 })).toBe('secret-door');
        expect(next({ ...north, x: 2823, z: 10050 })).toBe('to-cave');
        expect(next({ ...north, ...PLATEAU })).toBe('cave-in');
    });

    test('no phase turns Protect from Missiles on: no thrower reaches that way', () => {
        expect(plan.phases.map(p => p.name).filter(n => /ridge|missiles|altar/.test(n))).toEqual([]);
    });
});

/** The phase the runner would choose. */
const next = (o: Opts) => active(o)[0];

describe('eadgars-ruse next step', () => {
    test('with the parrot hidden, Eadgar is told of it in his cave', () => {
        const held = { ...HELD, 'Unfinished potion': 1, Grain: 10, 'Raw chicken': 5 };
        expect(next({ held, journal: J.hid, journalAge: 0, ...CAVE })).toBe('eadgar-3');
    });

    test("the druids' locked door is picked from outside the tower, not from inside it", () => {
        const held = { ...HELD, 'Drunk parrot': 1, 'Vial of water': 1 };
        const o = { held, journal: J.plan, journalAge: 0, x: 2566, z: 3356 };
        expect(active(o)).toContain('druids-door');
        expect(active({ ...o, x: 2563 })).not.toContain('druids-door');
        expect(active({ ...o, x: 2563 })).toContain('druids');
        expect(active({ ...o, x: 2615, z: 3332 })).toContain('to-druids');
    });
});

describe('eadgars-ruse stronghold', () => {
    const held = { ...HELD, 'Fake man': 1 };

    test('the errands inside are walked to: the rack, the kitchen, the storeroom', () => {
        const done = { ...held, 'Unfinished potion': 1, Grain: 10, 'Raw chicken': 5 };
        const hide = { held: { ...done, 'Drunk parrot': 1 }, journal: J.parrot, journalAge: 0 };
        expect(active({ ...hide, ...CAVE })).toContain('to-rack');
        const cook = { held, journal: J.fakeMan, journalAge: 0, x: 2823, z: 10050, level: 0 };
        expect(next(cook)).toBe('to-kitchen');
        const down = { held, journal: J.storeroom, journalAge: 0, x: 2852, z: 10050, level: 1 };
        expect(active(down)).toContain('to-store');
    });

    test('shut drawers are opened, open ones are searched (a run started again finds no Open)', () => {
        const o = { held, journalAge: 0, x: 2852, z: 10050, level: 1 };
        const troll = { ...o, journal: 'The Troll Cook told me the key to the storeroom is in a fake bottom' };
        expect(active(troll)).toContain('drawers-open');
        const open = view(troll);
        const drawers = { name: 'Kitchen Drawers', x: 2852, z: 10049, optionsWithIndex: [{ text: 'Search' }] };
        (open.state as { nearbyLocs: unknown[] }).nearbyLocs = [drawers];
        expect(phase('drawers-open').when!(open)).toBe(false);
        expect(phase('drawers-search').when!(open)).toBe(true);
    });

    test('the storeroom door is opened from the east side once it is unlocked', () => {
        const o = { held, journal: J.storeroom, journalAge: 0, x: 2872, z: 10085, level: 0 };
        expect(next(o)).toBe('storeroom-door');
    });

    test('just through the door the bot walks to the landing, then the goutweed task takes the goutweed', () => {
        const o = { held, journal: J.storeroom, journalAge: 0, level: 0 };
        expect(next({ ...o, x: 2869, z: 10084 })).toBe('to-landing');
        expect(next({ ...o, x: 2865, z: 10088 })).toBe('crate');
        expect(phase('crate').params).toEqual({ count: 1 });
    });
});

describe('eadgars-ruse errand faults', () => {
    const done = { ...HELD, 'Unfinished potion': 1, 'Drunk parrot': 1 };
    const full = Object.fromEntries(Array.from({ length: 23 }, (_, i) => [`Junk ${i}`, 1]));

    test('a full pack at the chickens is emptied of junk, grain or no grain', () => {
        const held = { ...done, Grain: 10, 'Raw chicken': 4, ...full };
        const o = { held, journal: J.started, journalAge: 0, x: 2818, z: 3561, quest: 'none' as const };
        expect(active(o)).toContain('junk-pack');
    });

    test('a herb too high to clean is banked', () => {
        const held = { ...HELD, Herb: 1, 'Drunk parrot': 1, 'Vial of water': 1 };
        const o = { held, journal: J.plan, journalAge: 0, ...SOUTH, last: { phase: 'identify', status: 'failed' } };
        expect(active(o)).toContain('identify-junk');
    });

    test('a dried thistle needs a fire: the log is lit again when the fire is gone', () => {
        const held = {
            ...HELD,
            'Unfinished potion': 1,
            Grain: 10,
            'Raw chicken': 5,
            'Troll thistle': 1,
            'Drunk parrot': 1,
        };
        const o = { held, journal: J.potionPlan, journalAge: 0, ...PLATEAU };
        expect(active(o)).toContain('burn');
        expect(active({ ...o, fire: true })).not.toContain('burn');
        expect(active({ ...o, fire: true })).toContain('dry');
    });
});

describe('eadgars-ruse supplies after a restart', () => {
    interface Supplies {
        depositAllExcept: string[];
        withdraw: { item: string; upTo?: boolean; fillTo?: unknown }[];
    }
    const params = () => {
        const p = phase('supplies').params;
        return (typeof p === 'function' ? p(view(SOUTH)) : p) as Supplies;
    };

    test('every take only tops up what is held', () => {
        expect(params().withdraw.filter(w => !w.upTo || !w.fillTo)).toEqual([]);
    });

    test('what an errand has made or been given is kept in the pack', () => {
        const made = ['Vial of water', 'Unfinished potion', 'Troll potion', 'Alco-chunks', 'Drunk parrot', 'Grain'];
        const { depositAllExcept } = params();
        expect(made.filter(item => !depositAllExcept.includes(item))).toEqual([]);
    });
});

// The test world is Herblore 57: a Kwuarm (id 213, level 54) it cleans, a Cadantine (215, level 65) it does not.
const holdingHerb = (id: number) => {
    const v = view({
        ...SOUTH,
        held: { ...HELD, Herb: 1, 'Vial of water': 1, 'Drunk parrot': 1 },
        journal: J.started,
    });
    (v.state.inventory.find(i => i.name === 'Herb') as { id: number }).id = id;
    return v;
};

describe('eadgars-ruse herbs from the druids', () => {
    test('a herb above the level is banked without the clean step being asked, which would refuse', () => {
        expect(phase('identify').when!(holdingHerb(215))).toBe(false);
        expect(phase('identify-junk').when!(holdingHerb(215))).toBe(true);
        expect(phase('identify').when!(holdingHerb(213))).toBe(true);
        expect(phase('identify-junk').when!(holdingHerb(213))).toBe(false);
    });
});
