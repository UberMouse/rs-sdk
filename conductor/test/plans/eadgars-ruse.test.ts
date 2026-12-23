// The Eadgar's Ruse plan's choice of the next step: the story stage comes from the quest journal, the errands from what the
// pack holds, and a step runs only in its own region (south of the stronghold, the prison, Eadgar's cave, the plateau).
import talkTask from '../../tasks/talk';
import { dialogScript } from '../dialog-script';
import { simulate } from '../simulate';
import { world } from '../world';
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
    bank?: Record<string, number>;
    quest?: 'none' | 'started' | 'done';
    inCombat?: boolean;
    /** A hit taken this tick. */
    hit?: boolean;
    dialogOpen?: boolean;
    last?: { phase: string; status: string };
    fire?: boolean;
    /** The plan has just started: nothing has run. */
    restarted?: boolean;
    /** The Climbing boots are gone. */
    barefoot?: boolean;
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
        // the route comes with the Climbing boots worn
        held: (item: string | RegExp) => (item === 'Climbing boots' && !o.barefoot ? 1 : count(item)),
        inv: count,
        bank: (item: string) => o.bank?.[item],
        // the supplies bank has been run
        runs: (name: string) => (name === 'supplies' && !o.restarted ? 1 : 0),
        timesDone: () => 0,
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
        const o = { held, journal: J.started, journalAge: 0, x: 2818, z: 3561 };
        expect(active(o)).toContain('junk-pack');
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
        withdraw: { item: string; count: number; upTo?: boolean; fillTo?: unknown; fill?: unknown }[];
    }
    const params = (held: Record<string, number> = {}, banked: Record<string, number> = {}) => {
        const p = phase('supplies').params as (v: PlanView) => Supplies;
        return p(view({ ...SOUTH, held, bank: banked }));
    };

    test('what the errands done have no more use for stays in the bank, so the fish fit', () => {
        const done = { 'Drunk parrot': 1, 'Unfinished potion': 1, Grain: 10, 'Raw chicken': 5 };
        const { withdraw, depositAllExcept } = params(done);
        const spent = ['Coins', 'Knife', 'Vial of water', 'Ranarr weed', 'Herb'];
        expect(withdraw.map(w => w.item).filter(i => spent.includes(i))).toEqual([]);
        expect(depositAllExcept).not.toContain('Coins');
        expect(params({ 'Drunk parrot': 1 }).withdraw.map(w => w.item)).toContain('Coins');
        expect(params({ 'Unfinished potion': 1 }).withdraw.map(w => w.item)).toContain('Knife');
    });

    test('with every errand banked, all of it and three fish fit', () => {
        const ends = { 'Drunk parrot': 1, 'Vial of water': 1, Grain: 10, 'Raw chicken': 5 };
        const { withdraw } = params({ 'Pestle and mortar': 1, Tinderbox: 1 }, ends);
        const stacks = /rune$|^Coins$/;
        const fish = withdraw.filter(w => w.fill);
        expect(fish.map(w => w.count)).toEqual([3]);
        const slots = withdraw
            .filter(w => !fish.includes(w) && !['Ranarr weed', 'Unfinished potion', 'Troll potion'].includes(w.item))
            .reduce((n, w) => n + (stacks.test(w.item) ? 1 : w.count), 2 + 3);
        expect(slots).toBe(28);
    });

    test('a banked grimy Ranarr is taken, and no other herb', () => {
        expect(params().withdraw.find(w => w.item === 'Herb')).toMatchObject({ ids: [207], count: 1 });
    });

    test('every take only tops up what is held', () => {
        expect(params().withdraw.filter(w => !w.fill && (!w.upTo || !w.fillTo))).toEqual([]);
    });

    test('what an errand has made or been given is kept in the pack', () => {
        const made = ['Vial of water', 'Unfinished potion', 'Troll potion', 'Alco-chunks', 'Drunk parrot', 'Grain'];
        const { depositAllExcept } = params();
        expect(made.filter(item => !depositAllExcept.includes(item))).toEqual([]);
    });
});

/** At the druids, holding one unidentified herb: a Ranarr (id 207) or another. */
const holdingHerb = (id: number) => {
    const v = view({
        x: 2562,
        z: 3357,
        held: { ...HELD, Herb: 1, 'Vial of water': 1, 'Drunk parrot': 1 },
        journal: J.started,
    });
    (v.state.inventory.find(i => i.name === 'Herb') as { id: number }).id = id;
    return v;
};

describe('eadgars-ruse herbs from the druids', () => {
    test('the druids are killed on, with no herb cleaned or banked, until one is a Ranarr', () => {
        const picks = (v: PlanView) => ['druids', 'identify', 'junk-herbs'].filter(n => phase(n).when!(v));
        expect(picks(holdingHerb(215))).toEqual(['druids']);
        expect(picks(holdingHerb(207))).toEqual(['identify']);
        expect(phase('druids').until!(holdingHerb(215))).toBe(false);
        expect(phase('druids').until!(holdingHerb(207))).toBe(true);
    });
});

describe('eadgars-ruse grain and chickens from the bank', () => {
    const held = { ...HELD, 'Vial of water': 1, 'Drunk parrot': 1 };
    const o = { journal: J.started, journalAge: 0, x: 2616, z: 3332 };

    test('they are put back while the druids are still to be killed, and taken again after', () => {
        expect(next({ ...o, held: { ...held, Grain: 10, 'Raw chicken': 5 } })).toBe('junk-herbs');
        expect(next({ ...o, held })).toBe('to-druids');
        const bank = { Grain: 10, 'Raw chicken': 5 };
        expect(next({ ...o, held: { ...held, 'Unfinished potion': 1 }, bank })).toBe('junk-pack');
        expect(next({ ...o, held: { ...held, 'Unfinished potion': 1 }, bank: {} })).toBe('wheat-in');
    });
});

describe('eadgars-ruse chickens', () => {
    const held = { ...HELD, 'Unfinished potion': 1, 'Drunk parrot': 1, Grain: 10 };
    const o = { held, journal: J.started, journalAge: 0 };

    test('they come after Sanfew, in the yard the way up passes, before the stile is climbed', () => {
        expect(next({ ...o, ...SOUTH, quest: 'none' })).toBe('sanfew-start');
        // Sanfew is upstairs
        expect(next({ ...o, ...SOUTH, level: 1 })).toBe('to-burthorpe-n');
        expect(next({ ...o, x: 2897, z: 3531 })).toBe('to-stile');
        expect(next({ ...o, x: 2817, z: 3561 })).toBe('chickens');
        expect(next({ ...o, x: 2817, z: 3561, held: { ...held, 'Raw chicken': 5 } })).toBe('stile');
    });

    test('from the north side of the stile it is climbed back first', () => {
        expect(next({ ...o, x: 2817, z: 3564 })).toBe('chickens-stile');
    });
});

describe('eadgars-ruse after a death on the mountain', () => {
    // Past the errands, in Lumbridge: the Climbing boots, the coins and the food are gone.
    const o = { journal: J.potionPlan, journalAge: 0, held: { 'Pestle and mortar': 1, Tinderbox: 1 } };
    const names = (held: Record<string, number>, x: number, z: number, level = 0) =>
        active({ ...o, held: { ...o.held, ...held }, x, z, level, barefoot: true });

    test('the supplies once more, then new boots from Tenzing, then the rocks', () => {
        const dead = { ...o, x: 3222, z: 3218, restarted: true, barefoot: true };
        expect(next(dead)).toBe('supplies');
        expect(next({ ...dead, held: { ...o.held, 'Climbing boots': 1 } })).not.toBe('supplies');
        const potion = { 'Troll potion': 1, 'Dirty robe': 1 };
        expect(names({ ...potion, Coins: 100 }, 2897, 3531)).toContain('to-hut');
        expect(names({ ...potion, Coins: 100 }, 2818, 3555)).toContain('boots-buy');
        expect(names({ ...potion, 'Climbing boots': 1 }, 2897, 3531)).toContain('to-stile');
        expect(names({ ...potion, Coins: 100 }, 2857, 3609).filter(n => n.startsWith('rocks'))).toEqual([]);
        expect(names({ ...potion, 'Climbing boots': 1 }, 2857, 3609)).toContain('rocks-1');
        // on the yard's side already, as after the chickens: not over the stile without them
        expect(names({ ...potion, Coins: 100 }, 2817, 3561)).not.toContain('stile');
        expect(names({ ...potion, 'Climbing boots': 1 }, 2817, 3561)).toContain('stile');
    });

    test('new boots come before the chickens in the yard', () => {
        const errands = { 'Unfinished potion': 1, 'Drunk parrot': 1, Coins: 900 };
        const grain = { ...errands, Grain: 10 };
        expect(names(grain, 2897, 3531)).toContain('to-hut');
        expect(names(grain, 2897, 3531)).not.toContain('to-stile');
        expect(names({ ...grain, 'Climbing boots': 1 }, 2897, 3531)).toContain('to-stile');
        // the hut sells them while the pack still has the five slots the chickens take
        const first = (held: Record<string, number>, x: number, z: number) => names(held, x, z)[0];
        expect(first(grain, 2825, 3555)).toBe('hut-door');
        expect(first(grain, 2818, 3555)).toBe('boots-buy');
        expect(first(grain, 2817, 3561)).toBe('yard-to-hut');
        expect(first({ ...grain, 'Climbing boots': 1 }, 2817, 3561)).toBe('boots-wear');
        // bought into a pack short of room for the chickens, they are worn before the junk is banked
        const order = plan.phases.map(p => p.name);
        expect(order.indexOf('boots-wear')).toBeLessThan(order.indexOf('junk-pack'));
        expect(order.indexOf('boots-buy')).toBeLessThan(order.indexOf('junk-pack-coins'));
    });
});

// death_sherpa.rs2, after Death Plateau: the sale ends in "Was there anything else?" and the same menu.
test('eadgars-ruse: Tenzing sells the boots and the talk ends', async () => {
    const MENU = [
        'Can I buy some Climbing boots?',
        'What does a Sherpa do?',
        'How did you find out about the secret way?',
        'Nice place you have here.',
        'Nothing, thanks!',
    ];
    const r = await simulate(talkTask, {
        params: plan.phases.find(p => p.name === 'boots-buy')!.params as { npc: string; choices: string[] },
        timeline: world()
            .player({ at: { x: 2818, z: 3555 } })
            .npcBeside('Tenzing', { options: ['Talk-to'] })
            .series(60),
        react: dialogScript([[], MENU, [], ['OK, sounds good.', 'No, thanks.'], [], MENU, [], null]).react,
    });
    expect(r.result).toMatchObject({ status: 'done' });
});
