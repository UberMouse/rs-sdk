// The ghasts' bow hunt when no arrow comes back (other players about): the trip to Lowe's, played on a scripted world.
import { describe, expect, test } from 'bun:test';
import { MAX_SHOP_ACTION_QUANTITY } from '../../../sdk/action-quantity';
import { type Fill, type Intent, isIntent, type ItemSpec, pattern, toFill, toTake } from '../../lib/intents';
import { planView } from '../../lib/plan/view';
import { costAt } from '../../lib/shop-stock';
import { bareLine } from '../../lib/shops';
import { levelForXp, MAX_XP, xpForLevel } from '../../lib/xp';
import prayer, { canHunt } from '../../plans/ghast-prayer';
import ranged from '../../plans/ghast-ranged';
import { arrowCoins, arrowsToGo } from '../../plans/lib/arrow-trip';
import {
    IRON_ARROW as IRON,
    MAGIC_SHORTBOW,
    MITHRIL_ARROW,
    STARTER_BOW,
    STEEL_ARROW as STEEL,
} from '../../plans/lib/named';
import part5 from '../../routes/ironman-5-ranged-prayer';
import part8 from '../../routes/ironman-8-slayer';
import { world } from '../world';

type Bag = Record<string, number>;
const SWAMP = { x: 3462, z: 3382 };
const CANIFIS = { x: 3512, z: 3480 };
const VARROCK = { x: 3254, z: 3420 };
const LUMBRIDGE = { x: 3222, z: 3218 };
const SHOP = "Lowe's Archery Emporium";
const FULL: Bag = { [IRON]: 1500, [STEEL]: 1000 };
/** With the bow in hand. */
const KIT = { 'Silver sickle(b)': 1, 'Druid pouch': 1 };

interface Sim {
    plan: typeof ranged;
    at: { x: number; z: number };
    xp: number;
    prayer: number;
    /** Pack and quiver. */
    held: Bag;
    bank: Bag;
    shelf: Bag;
    /** What the later legs need. */
    keep: number;
    /** Of ten arrows shot, those picked up again. */
    back: number;
    last: { phase: string; status: 'done' | 'failed' } | null;
    ran: string[];
    shot: number;
    /** In hand. */
    bow?: string;
}
/** On the hunt at Ranged 86 with 30 arrows, the last of them. */
const dryAt86 = (over: Partial<Sim> = {}): Sim => ({
    plan: ranged,
    at: SWAMP,
    xp: xpForLevel(86),
    prayer: xpForLevel(80),
    held: { ...KIT, Tuna: 6, [STEEL]: 30 },
    bank: { Tuna: 200, Coins: 120_000 },
    shelf: { ...FULL },
    keep: 0,
    back: 0,
    last: null,
    ran: [],
    shot: 0,
    bow: MAGIC_SHORTBOW,
    ...over,
});

const view = (s: Sim, counted: string[] = []) => {
    let w = world()
        .player({ at: s.at, hp: 67, maxHp: 67 })
        .quests({ druidspirit: 'done', zanaris: 'done' })
        .skill('Attack', 80)
        .skill('Strength', 80)
        .skill('Defence', 86)
        .skill('Hitpoints', 67)
        .skill('Slayer', 1)
        .skill('Prayer', levelForXp(s.prayer), s.prayer)
        .skill('Ranged', levelForXp(s.xp), s.xp)
        .equipment(...(s.bow ? [{ name: s.bow, id: 861 }] : []));
    // a bow without the option is an unstrung one
    const wield = { options: [{ text: 'Wield', opIndex: 2 }] };
    for (const [name, count] of Object.entries(s.held))
        w = w.inv(name, count, { id: 2000, ...(/shortbow/i.test(name) && wield) });
    return planView(w.build(), {
        def: s.plan,
        summaries: new Map(s.plan.phases.map(p => [p.name, { runs: s.ran.filter(r => r === p.name).length }])),
        last: s.last as Parameters<typeof planView>[1]['last'],
        bank: new Map(Object.entries(s.bank)),
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
        counted: new Map(counted.map(name => [name, 1])),
        purse: { need: 0, keep: s.keep },
    });
};
const add = (bag: Bag, item: string, n: number) => {
    bag[item] = (bag[item] ?? 0) + n;
    if (bag[item] <= 0) delete bag[item];
};

/** A bank visit: puts away what is not kept, then takes. */
function visit(s: Sim, keep: ItemSpec[], take: (Intent | Fill | { item: string; count: number })[]) {
    const v = view(s);
    for (const [item, n] of Object.entries(s.held))
        if (!keep.some(k => pattern(k, v).test(item))) {
            add(s.bank, item, n);
            delete s.held[item];
        }
    const best = (t: Intent) => [toTake(t, view(s))].flatMap(item => (item ? [{ item, count: 1 }] : []));
    for (const t of take)
        for (const { item, count } of isIntent(t) ? best(t) : 'fill' in t ? toFill(t, view(s)) : [t]) {
            const n = Math.min(count - (s.held[item] ?? 0), s.bank[item] ?? 0);
            if (n <= 0) continue;
            add(s.bank, item, -n);
            add(s.held, item, n);
        }
}
/** Buys as the shop task does: what the shelf and the coins give, a failure under `minCount`. */
function buys(s: Sim, { item, count, minCount }: { item: string; count: number; minCount: number }) {
    // more in one call is refused outright (validateActionQuantity)
    expect(count).toBeLessThanOrEqual(MAX_SHOP_ACTION_QUANTITY);
    let got = 0;
    for (; got < count && (s.shelf[item] ?? 0) > 0; got++) {
        const price = costAt(SHOP, item, 1, s.shelf[item]);
        if ((s.held.Coins ?? 0) < price) break;
        add(s.held, 'Coins', -price);
        add(s.held, item, 1);
        s.shelf[item]!--;
    }
    return got >= minCount;
}

/** One phase run; false where it failed. */
function run(s: Sim, name: string): boolean {
    const phase = s.plan.phases.find(p => p.name === name)!;
    // oxlint-disable-next-line typescript/no-explicit-any
    const params: any = typeof phase.params === 'function' ? phase.params(view(s)) : phase.params;
    switch (name) {
        case 'to-varrock':
        case 'to-bank':
        case 'to-barrier':
            s.at = { x: params.to.x, z: params.to.z };
            return true;
        case 'barrier':
            s.at = { x: 3440, z: 3485 };
            return true;
        case 'arrow-coins':
        case 'steel-coins':
            s.at = VARROCK;
            visit(s, params.depositAllExcept, params.withdraw);
            return true;
        case 'restock':
            visit(s, params.depositAllExcept, params.withdraw);
            return true;
        case 'lowe-iron':
        case 'lowe-steel':
        case 'lowe-shortbow':
            return params.buy.every((line: Parameters<typeof buys>[1]) => buys(s, line));
        case 'hunt-bow': {
            // till the pile is gone: what comes back is shot again
            const shots = s.held[params.ammo]!;
            delete s.held[params.ammo];
            add(s.held, params.ammo, Math.floor((shots * s.back) / 10));
            s.shot += shots;
            s.xp = Math.min(MAX_XP, s.xp + shots * 5.9 * levelForXp(s.xp));
            s.at = SWAMP;
            return true;
        }
        default:
            throw new Error(`no effect for ${name}`);
    }
}
/** The phase the plan runs now, or why it ends. */
function choose(s: Sim): { name: string } | { ends: string } {
    const v = view(s);
    if (s.plan.until!(v)) return { ends: 'done' };
    const unmet = Object.entries(s.plan.requires ?? {}).find(([, holds]) => !holds(v));
    if (unmet) return { ends: unmet[0] };
    const name = s.plan.phases.find(p => p.when?.(v) ?? true)?.name;
    return name ? { name } : { ends: 'no phase' };
}
/** Plays to the plan's end. `restart`: every phase is run by a new process, which remembers no run. `refills`: Lowe is full at each trip (`again`: from the second on). */
function play(s: Sim, { restart = false, refills = undefined as 'again' | 'each' | undefined } = {}): string {
    for (let i = 0; i < 200; i++) {
        const next = choose(s);
        if (
            'name' in next &&
            next.name === 'to-varrock' &&
            (refills === 'each' || (refills && s.ran.includes('to-varrock')))
        )
            s.shelf = { ...FULL };
        if ('ends' in next) return next.ends;
        const ok = run(s, next.name);
        s.ran.push(next.name);
        s.last = restart ? null : { phase: next.name, status: ok ? 'done' : 'failed' };
        if (!ok && s.plan.phases.find(p => p.name === next.name)!.maxFails === 1) return `failed ${next.name}`;
    }
    throw new Error(`no end: ${s.ran.slice(0, 40).join(', ')}`);
}
const TRIP = ['to-varrock', 'arrow-coins', 'lowe-iron', 'to-barrier', 'barrier', 'to-bank', 'restock'];
const count = (s: Sim, name: string) => s.ran.filter(r => r === name).length;

/** The Ranged XP at which that many arrows are to go, as arrowsToGo reckons at 98. */
const lacking = (arrows: number): number => MAX_XP - arrows * 5 * 98;

describe('arrows when none come back', () => {
    test('dry in the middle of the leg: one trip fetches what the rest shoots, and the hunt ends at Ranged 99', () => {
        const s = dryAt86();
        expect(play(s)).toBe('done');
        expect(s.ran.filter(r => r !== 'barrier').slice(0, 7)).toEqual([
            'hunt-bow',
            ...TRIP.filter(r => r !== 'barrier'),
        ]);
        expect(count(s, 'lowe-iron')).toBe(1);
        expect(s.ran).not.toContain('lowe-steel');
        // what the measured XP an arrow asks for, and a tenth to a fifth over for worse luck
        const bought = FULL[IRON]! - s.shelf[IRON]!;
        const wanted = (xpForLevel(99) - xpForLevel(86)) / (5.9 * 92);
        expect(bought / wanted).toBeGreaterThan(1.1);
        expect(bought / wanted).toBeLessThan(1.25);
    });

    test('from Ranged 50 one shelf of Iron is not enough: it goes again', () => {
        const s = dryAt86({ xp: xpForLevel(50) });
        const first = arrowsToGo(view(s));
        expect(first).toBeGreaterThan(1500);
        expect(play(s, { refills: 'each' })).toBe('done');
        expect(count(s, 'lowe-iron')).toBe(2);
    });

    test("the coins pay for the order at an empty shelf's price, and the later legs' stay", () => {
        const s = dryAt86({ held: { ...KIT, Tuna: 6 } });
        const price = arrowCoins(view(s));
        expect(price).toBe(arrowsToGo(view(s)) * costAt(SHOP, IRON, 1, 1));
        s.at = VARROCK;
        run(s, 'arrow-coins');
        expect(s.held.Coins).toBe(price);
        expect(s.held).not.toHaveProperty('Tuna');
        // 5,000 free of 120,000: 500 Iron
        const kept = dryAt86({ held: { ...KIT }, keep: 115_000 });
        expect(arrowCoins(view(kept))).toBeLessThanOrEqual(5_000);
        play(kept);
        expect((kept.bank.Coins ?? 0) + (kept.held.Coins ?? 0)).toBeGreaterThanOrEqual(115_000);
    });

    test('dry and poor: what the coins pay for, and with next to none the plan ends at the bank as it did', () => {
        const s = dryAt86({ bank: { Tuna: 200, Coins: 1_000 } });
        const end = play(s);
        expect(end).toContain('or the coins for them at Lowe');
        expect(s.at).toEqual(CANIFIS);
        expect(count(s, 'lowe-iron')).toBe(1);
        // 1,000 coins are 190 Iron
        expect(s.shot).toBeGreaterThan(180);
        const none = dryAt86({ bank: { Tuna: 200 } });
        expect(play(none)).toContain('or the coins for them at Lowe');
        expect(none.ran).not.toContain('to-varrock');
        expect(arrowCoins(view(none))).toBe(0);
    });

    test.each([1500, 1000, 400, 120])(
        'a shelf of %d Iron, and few or many arrows to go: the leg ends at Ranged 99',
        iron => {
            for (const arrows of [60, 120, 180, 230, 300, 600]) {
                const s = dryAt86({ xp: lacking(arrows), held: { ...KIT }, shelf: { [IRON]: iron, [STEEL]: 1000 } });
                expect([arrows, play(s)]).toEqual([arrows, 'done']);
            }
        },
    );

    test('no Iron at all: 400 Steel at most and 15,000 coins for it, which the route is told of', () => {
        for (const [steel, least] of [
            [1000, 390],
            [250, 200],
        ] as const) {
            const s = dryAt86({ held: { ...KIT }, shelf: { [IRON]: 0, [STEEL]: steel } });
            const told = arrowCoins(view(s));
            for (const name of ['to-varrock', 'arrow-coins', 'lowe-iron', 'steel-coins', 'lowe-steel']) {
                expect(choose(s)).toEqual({ name });
                const ok = run(s, name);
                s.last = { phase: name, status: ok ? 'done' : 'failed' };
            }
            expect(s.held[STEEL]).toBeGreaterThanOrEqual(least);
            expect(s.held[STEEL]).toBeLessThanOrEqual(400);
            const spent = 120_000 - (s.bank.Coins ?? 0) - (s.held.Coins ?? 0);
            expect(spent).toBeLessThanOrEqual(Math.min(15_000, told));
        }
        // a small order: the Steel is the dearer
        const few = dryAt86({ xp: lacking(60), held: { ...KIT } });
        expect(arrowCoins(view(few))).toBe(100 * costAt(SHOP, STEEL, 1, 1));
    });

    test('few coins and part-sold shelves: it ends with what they paid for, never going round for nothing', () => {
        for (const coins of [300, 600, 1_000, 3_000, 8_000])
            for (const iron of [1500, 1000, 400, 120, 0])
                for (const steel of [1000, 50]) {
                    const s = dryAt86({
                        held: { ...KIT },
                        bank: { Tuna: 200, Coins: coins },
                        shelf: { [IRON]: iron, [STEEL]: steel },
                    });
                    expect(play(s)).toMatch(/^failed lowe-steel$|or the coins for them at Lowe/);
                    expect(count(s, 'to-varrock')).toBeLessThanOrEqual(4);
                }
    });

    test('no Iron on the shelf: Steel from the same counter', () => {
        const s = dryAt86({ shelf: { ...FULL, [IRON]: 0 } });
        expect(play(s, { refills: 'again' })).toBe('done');
        const at = s.ran.indexOf('lowe-iron');
        // more than 15,000 coins brought for the Iron: the rest is put back
        expect(s.ran.slice(at, at + 4)).toEqual(['lowe-iron', 'steel-coins', 'lowe-steel', 'to-barrier']);
        // a small order brings too few coins for Steel: they are fetched
        const few = dryAt86({ xp: lacking(60), held: { ...KIT }, shelf: { ...FULL, [IRON]: 0 } });
        expect(play(few)).toBe('done');
        const short = few.ran.indexOf('lowe-iron');
        expect(few.ran.slice(short, short + 4)).toEqual(['lowe-iron', 'steel-coins', 'lowe-steel', 'to-barrier']);
        expect(count(s, 'lowe-iron')).toBe(2);
    });

    test('a few of each on the shelf: they are bought, the route waits for more, and the bot stays till it has a hundred', () => {
        const s = dryAt86({ shelf: { [IRON]: 60, [STEEL]: 10 } });
        expect(play(s)).toBe('failed lowe-steel');
        expect(s.held).toMatchObject({ [IRON]: 60, [STEEL]: 10 });
        s.last = null;
        s.shelf = { [IRON]: 50 };
        expect(choose(s)).toEqual({ name: 'arrow-coins' });
        run(s, 'arrow-coins');
        expect(choose(s)).toEqual({ name: 'lowe-iron' });
        expect(run(s, 'lowe-iron')).toBe(false);
        // 120 now: worth the walk
        s.last = null;
        expect(choose(s)).toEqual({ name: 'to-barrier' });
    });

    test("Lowe sold out of both: the guild's shop is asked for the Steel that is still short", () => {
        const s = dryAt86({ held: { ...KIT }, shelf: { [IRON]: 0, [STEEL]: 60 } });
        for (const name of ['to-varrock', 'arrow-coins', 'lowe-iron', 'steel-coins', 'lowe-steel']) {
            expect(choose(s)).toEqual({ name });
            s.last = { phase: name, status: run(s, name) ? 'done' : 'failed' };
        }
        expect([s.last?.status, s.held[STEEL]]).toEqual(['failed', 60]);
        expect(choose(s)).toEqual({ name: 'lowe-steel' });
        const gone = [bareLine('Lowe', STEEL)];
        const steel = s.plan.phases.find(p => p.name === 'lowe-steel')!.params as (v: unknown) => unknown;
        expect(steel(view(s, gone))).toMatchObject({
            npc: 'Bow and Arrow salesman',
            buy: [{ item: STEEL, count: 340, minCount: 40 }],
        });
    });

    test('both shelves empty: the run ends with the failed purchase, which the route waits for', () => {
        const s = dryAt86({ shelf: {} });
        expect(play(s)).toBe('failed lowe-steel');
        // the process that comes back after the wait goes on in Varrock, with the Iron's coins first
        s.shelf = { ...FULL };
        s.last = null;
        expect(choose(s)).toEqual({ name: 'arrow-coins' });
        expect(play(s)).toBe('done');
    });

    test('a restart after any phase of the trip goes on with it, there and back', () => {
        const s = dryAt86();
        expect(play(s, { restart: true })).toBe('done');
        expect(count(s, 'lowe-iron')).toBe(1);
        // died on the way to Lowe's with the coins, or back with the arrows: again from Lumbridge
        for (const held of [KIT, { ...KIT, Coins: 1 }]) {
            const died = dryAt86({ at: LUMBRIDGE, held: { ...held } });
            expect(choose(died)).toEqual({ name: 'to-varrock' });
            expect(play(died)).toBe('done');
        }
    });

    test('nothing changes when arrows come back: no trip, and no coins asked for', () => {
        const s = dryAt86({
            xp: xpForLevel(50),
            back: 7,
            bank: { Tuna: 200, Coins: 120_000, [STEEL]: 600, [MITHRIL_ARROW]: 159 },
        });
        expect(arrowCoins(view(s))).toBe(0);
        expect(play(s)).toBe('done');
        for (const name of ['to-varrock', 'arrow-coins', 'lowe-iron', 'lowe-steel']) expect(s.ran).not.toContain(name);
    });

    test('ghast-prayer does the same below Ranged 99, for the Prayer that is left at most', () => {
        const s = dryAt86({ plan: prayer, held: { ...KIT } });
        expect(choose(s)).toEqual({ name: 'to-varrock' });
        const nearly = dryAt86({ plan: prayer, held: { ...KIT }, prayer: xpForLevel(98) });
        expect(arrowsToGo(view(nearly))).toBeLessThan(arrowsToGo(view(s)));
        // the Bone Yard's leg may count on it
        expect(canHunt(view(s))).toBe(true);
        expect(canHunt(view(dryAt86({ held: { ...KIT }, bank: { Tuna: 200 } })))).toBe(false);
    });
});

/** Ranged 40, and a death in the quest before took the Shortbow, the only bow it can draw. */
const bowLost = (over: Partial<Sim> = {}): Sim => {
    const s = dryAt86({
        at: LUMBRIDGE,
        xp: xpForLevel(40),
        held: { ...KIT },
        bank: { Tuna: 900, Coins: 123_566, [MAGIC_SHORTBOW]: 1, [STEEL]: 600, [IRON]: 25 },
        shelf: { ...FULL, [STARTER_BOW]: 4 },
        back: 8,
        ...over,
    });
    delete s.bow;
    return s;
};

describe('the only bow lost below Ranged 50', () => {
    test('one trip buys a Shortbow and Iron, Steel in the bank or not, and the hunt goes on to the Magic shortbow', () => {
        for (const at of [LUMBRIDGE, SWAMP, CANIFIS]) {
            const s = bowLost({ at });
            const told = arrowCoins(view(s));
            expect(play(s, { restart: true })).toBe('done');
            expect(s.ran.slice(0, 3)).toEqual(['to-varrock', 'arrow-coins', 'lowe-shortbow']);
            expect(count(s, 'lowe-shortbow')).toBe(1);
            expect(s.ran.indexOf('hunt-bow')).toBeGreaterThan(0);
            expect(123_566 - s.bank.Coins!).toBeLessThanOrEqual(told);
        }
        const bare = bowLost({ bank: { Tuna: 900, Coins: 5_000, [MAGIC_SHORTBOW]: 1 } });
        for (const name of ['to-varrock', 'arrow-coins', 'lowe-shortbow', 'to-barrier']) {
            expect(choose(bare)).toEqual({ name });
            expect(run(bare, name)).toBe(true);
        }
        expect(bare.held).toMatchObject({ [STARTER_BOW]: 1, [IRON]: 150 });
    });

    test("the later legs' coins stay, and with too few the leg can be played again once there is a bow", () => {
        const kept = bowLost({ keep: 120_000 });
        play(kept);
        expect((kept.bank.Coins ?? 0) + (kept.held.Coins ?? 0)).toBeGreaterThanOrEqual(120_000);
        const poor = bowLost({ at: CANIFIS, keep: 123_500 });
        expect(arrowCoins(view(poor))).toBe(0);
        expect(play(poor)).toContain('or the coins for them at Lowe');
        // the end the route's legs keep no failure of (Leg.wants)
        expect(Object.entries(ranged.deadEnds!).find(([, holds]) => holds(view(poor)))?.[0]).toBe('no-bow');
        for (const [legs, name] of [
            [part5.legs, 'ghast-ranged'],
            [part8.legs, 'ghast-prayer'],
        ] as const)
            expect(legs.find(l => l.name === name)!.wants).toContain('no-bow');
    });

    test('a shelf without the bow, or without Iron: what is there is bought, the rest is waited for, and it is done after', () => {
        for (const [bows, iron] of [
            [0, 1500],
            [4, 0],
            [0, 0],
        ]) {
            const s = bowLost({ shelf: { [STARTER_BOW]: bows!, [IRON]: iron! } });
            // a purchase that fails at a counter: lib/restock.ts waits for it, and its refusal lapses
            expect(play(s)).toBe('failed lowe-shortbow');
            s.shelf = { ...FULL, [STARTER_BOW]: 4 };
            s.last = null;
            expect(play(s)).toBe('done');
        }
    });

    test('a full pack with the coins in it is banked before the counter', () => {
        const s = bowLost({ at: { x: 3233, z: 3424 } });
        s.held = { ...KIT, Coins: 5_000, Tuna: 25 };
        expect(choose(s)).toEqual({ name: 'arrow-coins' });
        s.held = { ...KIT, Coins: 5_000, Tuna: 20 };
        expect(choose(s)).toEqual({ name: 'lowe-shortbow' });
    });

    test('no trip while a bow it can draw is owned, held or banked', () => {
        for (const over of [{ bow: STARTER_BOW }, { banked: 1 }]) {
            const s = bowLost({ held: { ...KIT, [IRON]: 170 } });
            if (over.bow) s.bow = over.bow;
            else s.bank[STARTER_BOW] = 1;
            expect(arrowCoins(view(s))).toBe(0);
            expect(choose(s)).toEqual({ name: 'to-barrier' });
        }
        const better = bowLost({ xp: xpForLevel(50) });
        expect(choose(better)).toEqual({ name: 'to-barrier' });
    });
});
