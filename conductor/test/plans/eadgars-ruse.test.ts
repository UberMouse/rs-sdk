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
        timesDone: (name: string) => (name === 'supplies' && !o.restarted ? 1 : 0),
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
            prayers: { activePrayers: [], prayerPoints: 84, prayerLevel: 84 },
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
        const drawers = {
            name: 'Kitchen Drawers',
            x: 2852,
            z: 10049,
            options: ['Search'],
            optionsWithIndex: [{ text: 'Search' }],
        };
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
        return p(view({ ...SOUTH, held, bank: banked, journal: J.started }));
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
            // the kinds of logs share one total
            .filter(w => !fish.includes(w) && (!/logs$/i.test(w.item) || w.item === 'Logs'))
            .filter(w => !['Ranarr weed', 'Unfinished potion', 'Troll potion'].includes(w.item))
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

test('eadgars-ruse: a walk that failed is made again, as no other phase takes its place, but not on low Hitpoints', () => {
    for (const name of ['to-cave', 'to-rack', 'to-kitchen', 'to-store', 'to-secret-door', 'walk-out', 'supplies'])
        expect([name, phase(name).maxFails]).toEqual([name, 3]);
    // the supplies walk is the one that starts with no food held
    for (const name of ['to-cave', 'supplies']) {
        const onFail = phase(name).onFail as (r: { code?: string }, v: PlanView) => string;
        expect(onFail({}, view(PLATEAU))).toBe('retry');
        expect(onFail({ code: 'low-hp' }, view(PLATEAU))).toBe('fail');
    }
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
    // Past the errands, in Lumbridge: the Climbing boots, and the coins are gone.
    const o = { journal: J.potionPlan, journalAge: 0, held: { 'Pestle and mortar': 1, Tinderbox: 1, Swordfish: 3 } };
    const names = (held: Record<string, number>, x: number, z: number, level = 0) =>
        active({ ...o, held: { ...o.held, ...held }, x, z, level, barefoot: true });

    test('the supplies once more, then new boots from Tenzing, then the rocks', () => {
        const dead = { ...o, x: 3222, z: 3218, restarted: true, barefoot: true };
        expect(next(dead)).toBe('supplies');
        const all = { ...o.held, 'Climbing boots': 1, Coins: 30, 'Willow logs': 1, Swordfish: 3 };
        expect(next({ ...dead, held: all })).not.toBe('supplies');
        // the shops' coins, the thistle's log and food are fetched with the boots at hand too
        for (const gone of ['Coins', 'Willow logs', 'Swordfish']) {
            const held = Object.fromEntries(Object.entries(all).filter(([item]) => item !== gone));
            expect([gone, next({ ...dead, held })]).toEqual([gone, 'supplies']);
        }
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

    test('with the food eaten it turns round for more, but not on the mountain with the parrot handed in', () => {
        const held = { ...HELD, Swordfish: 0, 'Unfinished potion': 1, 'Drunk parrot': 1, Grain: 10, 'Raw chicken': 5 };
        const at = (journal: string, x: number, z: number) => next({ journal, journalAge: 0, held, x, z });
        expect(at(J.started, 2857, 3609)).toBe('supplies');
        expect(at(J.hid, 2857, 3609)).toBe('rocks-1');
        // supplied in this run, past the parrot: it goes on, the Goutweed for Sanfew in the pack
        expect(at(J.hid, 2897, 3531)).not.toBe('supplies');
        const fresh = { journal: J.hid, journalAge: 0, held, x: 2897, z: 3531, restarted: true };
        expect(next(fresh)).toBe('supplies');
        const { depositAllExcept } = (phase('supplies').params as (v: PlanView) => { depositAllExcept: string[] })(
            view(fresh),
        );
        expect(depositAllExcept).toEqual(
            expect.arrayContaining(['Goutweed', 'Fake man', 'Storeroom key', 'Dirty robe']),
        );
    });

    test('drawn to the plateau by a troll there is a way back to the storeroom', () => {
        expect(next({ journal: J.storeroom, journalAge: 0, held: HELD, ...PLATEAU })).toBe('to-store');
    });

    test('the supplies of a late death: boots kept or taken, more food, no grain or chickens', () => {
        const params = (held: Record<string, number>, journal: string) =>
            (phase('supplies').params as (v: PlanView) => Bank)(
                view({ ...o, journal, held, x: 3222, z: 3218, restarted: true, barefoot: true }),
            );
        type Bank = { depositAllExcept: string[]; withdraw: { item?: string; fill?: unknown; count?: number }[] };
        const items = (b: Bank) => b.withdraw.map(w => w.item);
        const late = params({}, J.fakeMan);
        expect(items(late)).toEqual(expect.arrayContaining(['Climbing boots', 'Coins']));
        expect(items(late)).not.toContain('Grain');
        expect(late.withdraw.find(w => w.fill)?.count).toBe(10);
        // `held` counts the pack too: boots a death left there are not banked
        expect(params({ 'Climbing boots': 1 }, J.fakeMan).depositAllExcept).toContain('Climbing boots');
        const early = params({}, J.started);
        expect(items(early)).toContain('Grain');
        expect(early.withdraw.find(w => w.fill)?.count).toBe(3);
    });

    test('barefoot at the bank in Ardougne, the errands done, there is a way back to the hut', () => {
        const errands = { 'Unfinished potion': 1, 'Drunk parrot': 1, Coins: 300, Grain: 10, 'Raw chicken': 5 };
        const back = { ...o, held: { ...HELD, ...errands }, journal: J.parrot, barefoot: true };
        expect(next({ ...back, x: 2654, z: 3284 })).toBe('to-burthorpe-n');
        expect(next({ ...back, x: 2897, z: 3531 })).toBe('to-hut');
        const door = { ...back, x: 2825, z: 3556 };
        expect(next(door)).toBe('hut-door');
        expect(next({ ...door, last: { phase: 'hut-door', status: 'done' } })).toBe('into-hut');
    });

    test('new boots come before the chickens in the yard', () => {
        const errands = { 'Unfinished potion': 1, 'Drunk parrot': 1, Coins: 900, 'Willow logs': 2 };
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

describe('eadgars-ruse: a death took what Eadgar gives again', () => {
    const kit = { ...HELD, 'Unfinished potion': 1, Grain: 10, 'Raw chicken': 5 };
    const KITCHEN = { x: 2844, z: 10057, level: 1 };
    const lost = { held: kit, journal: J.parrot, journalAge: 0 };
    const fake = { held: kit, journal: J.fakeMan, journalAge: 0 };

    test('the Drunk parrot before it is hidden', () => {
        expect(next({ ...lost, ...CAVE })).toBe('parrot-back');
        expect(next({ ...lost, ...PLATEAU })).toBe('cave-in');
        expect(next({ ...lost, held: { ...kit, 'Drunk parrot': 1 }, ...CAVE })).toBe('to-rack');
        // hidden, it is nobody's to lose
        expect(next({ ...lost, journal: J.hid, ...CAVE })).toBe('eadgar-3');
    });

    test('he gives none while one lies in the bank: that one is fetched', () => {
        expect(next({ ...lost, bank: { 'Drunk parrot': 1 }, ...SOUTH })).toBe('supplies');
        const late = { ...lost, journal: J.hid, bank: { 'Drunk parrot': 1 }, ...SOUTH };
        expect(next(late)).not.toBe('supplies');
    });

    test('the Fake man before the cook has it', () => {
        expect(next({ ...fake, ...CAVE })).toBe('fake-man-back');
        expect(next({ ...fake, ...KITCHEN })).toBe('to-cave');
        expect(next({ ...fake, held: { ...kit, 'Fake man': 1 }, ...KITCHEN })).toBe('burntmeat-2');
        const told = 'The Troll Cook told me the key to the storeroom is in a drawer';
        expect(next({ ...fake, journal: told, ...KITCHEN })).not.toBe('to-cave');
    });

    // quest_eadgar.rs2: after the parrot his menu has no "No thanks" until its "More".
    const PLANS = ['look', 'sound', 'smell', 'taste'].map(k => `How are we going to make it ${k} like a human?`);
    const ANYTHING = ['Why do you live so close to the trolls?', 'What do you have to offer?', 'No thanks, Eadgar.'];
    test.each([
        ['parrot-back', [[...PLANS, 'More'], ANYTHING]],
        ['fake-man-back', [ANYTHING]],
    ])('%s answers his menus to the end', async (name, menus) => {
        const r = await simulate(talkTask, {
            params: phase(name).params as { npc: string; choices: string[] },
            timeline: world()
                .player({ at: { x: 2890, z: 10085, level: 2 } })
                .npcBeside('Eadgar', { options: ['Talk-to'] })
                .series(60),
            react: dialogScript([[], ...menus.flatMap(m => [m, []]), null]).react,
        });
        expect(r.result).toMatchObject({ status: 'done' });
    });
});

test('eadgars-ruse: with the Goutweed in the pack a restart without food goes to Sanfew, not to the bank', () => {
    const held = { 'Pestle and mortar': 1, Tinderbox: 1, Goutweed: 1 };
    const o = { journal: J.storeroom, journalAge: 0, ...SOUTH, level: 1, restarted: true };
    expect(next({ ...o, held })).toBe('sanfew-end');
    expect(next({ ...o, held: { ...held, Goutweed: 0 } })).toBe('supplies');
});

describe('eadgars-ruse: a restart does not go to the bank for what the plan has just used up', () => {
    const TOOLS = { 'Pestle and mortar': 1, Tinderbox: 1, Swordfish: 4 };

    test('the last log is the fire the thistle dries on', () => {
        const held = { ...TOOLS, Knife: 1, Coins: 200, 'Unfinished potion': 1, 'Troll thistle': 1 };
        const o = { held, journal: J.potionPlan, journalAge: 0, restarted: true };
        expect(next({ ...o, ...PLATEAU, fire: true })).toBe('dry');
        expect(next({ ...o, ...PLATEAU })).toBe('supplies');
        // somebody's fire elsewhere dries nothing
        expect(next({ ...o, ...SOUTH, fire: true })).toBe('supplies');
    });

    test('the coins are spent once the fruit, the vodka and the vial are bought', () => {
        const bought = { Vodka: 1, 'Vial of water': 1, Coins: 5 };
        const o = { journal: J.started, journalAge: 0, x: 2614, z: 3293, restarted: true };
        const held = { ...TOOLS, 'Willow logs': 2, ...bought };
        expect(next({ ...o, held: { ...held, 'Pineapple chunks': 1 } })).toBe('pete');
        expect(next({ ...o, held: { ...held, Knife: 1, Pineapple: 1 } })).toBe('chunks');
        // one of the three still to buy
        for (const gone of ['Vodka', 'Vial of water'])
            expect(next({ ...o, held: { ...held, 'Pineapple chunks': 1, [gone]: 0 } })).toBe('supplies');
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

test('a thistle not dried is held to the fire again: while it burns, no other step applies', () => {
    expect(plan.phases.find(p => p.name === 'dry')).toMatchObject({ onFail: 'retry', maxFails: 3 });
});

/** What the bank visit takes: the entries in their order, up to the total they share. */
const taken = (o: Opts) => {
    const bank = { ...o.bank };
    const { withdraw } = (phase('supplies').params as (v: PlanView) => Record<string, unknown>)(view(o)) as {
        withdraw: { item: string; fillTo?: { items: string[]; count: number } }[];
    };
    const got: string[] = [];
    for (const { item, fillTo } of withdraw.filter(w => /logs$/i.test(w.item)))
        for (; got.length < fillTo!.count && (bank[item] ?? 0) > 0; bank[item]!--) got.push(item);
    return got;
};
const lacks = (o: Opts) => plan.lacks!(view(o)).join();
/** What the fire is made of with one log of `kind` held. */
const burns = (kind: string) =>
    (phase('burn').params as (v: PlanView) => { logs: string })(view({ ...PLATEAU, held: { [kind]: 1 } })).logs;

describe("eadgars-ruse logs: one for Eadgar's fake man and one for the fire, of any kind", () => {
    const BANK = { x: 2616, z: 3332 };
    const NONE = { Logs: 0, 'Oak logs': 0, 'Willow logs': 0, 'Maple logs': 0, 'Yew logs': 0, 'Magic logs': 0 };
    const tools = { 'Pestle and mortar': 1, Tinderbox: 1, Swordfish: 4, 'Climbing boots': 1 };
    const wants = 'I still need to bring him:|Logs|5 raw chickens';
    const plannedFor = `${J.hid} a fake human to give the Troll Cook. ${wants}`;
    test('two of the cheapest kind, or of two kinds, and the fire takes the one Eadgar left', () => {
        const o = { ...BANK, quest: 'none' as const, restarted: true };
        expect(taken({ ...o, bank: { ...NONE, Logs: 14 } })).toEqual(['Logs', 'Logs']);
        expect(taken({ ...o, bank: { ...NONE, Logs: 1, 'Willow logs': 1 } })).toEqual(['Logs', 'Willow logs']);
        expect(taken({ ...o, bank: { ...NONE, 'Willow logs': 2 } })).toEqual(['Willow logs', 'Willow logs']);
        expect(burns('Willow logs')).toBe('Willow logs');
        expect(burns('Logs')).toBe('Logs');
    });

    test('a death before the fire: back to the bank for as many as are still due, though it was there in this run', () => {
        const o = { ...BANK, held: { ...tools, 'Unfinished potion': 1 }, bank: { ...NONE, Logs: 12 }, journalAge: 0 };
        expect(next({ ...o, journal: plannedFor })).toBe('supplies');
        expect(taken({ ...o, journal: plannedFor })).toEqual(['Logs', 'Logs']);
        // he has his
        expect(next({ ...o, journal: J.potionPlan })).toBe('supplies');
        expect(taken({ ...o, journal: J.potionPlan })).toEqual(['Logs']);
    });

    test('no visit while the fire is about to show, nor for a thistle that is dry', () => {
        const held = { ...tools, 'Unfinished potion': 1, 'Troll thistle': 1 };
        const o = { ...PLATEAU, held, bank: NONE, journal: J.potionPlan, journalAge: 0 };
        const burnt = { ...o, last: { phase: 'burn', status: 'done' } };
        expect(next(burnt)).not.toBe('supplies');
        expect(lacks(burnt)).toBe('');
        expect(lacks({ ...o, held: { ...held, 'Dried thistle': 1 } })).toBe('');
    });

    test('none of any kind in pack or bank ends the plan by name, once the journal is read', () => {
        const o = { ...BANK, held: tools, bank: NONE, journal: plannedFor, journalAge: 0 };
        expect(lacks(o)).toMatch(/^2 more of any logs/);
        expect(lacks({ ...o, bank: { ...NONE, 'Oak logs': 1 } })).toMatch(/^1 more of any logs/);
        expect(lacks({ ...o, bank: { ...NONE, 'Oak logs': 2 } })).toBe('');
        expect(lacks({ ...o, journal: undefined })).toBe('');
        // too dear a kind for the bot to burn is none
        expect(lacks({ ...o, bank: { ...NONE, 'Magic logs': 5 } })).toMatch(/^2 more/);
    });
});
