// What a pack slot is worth (lib/pack-worth.ts), and that nothing a leg of the route asks for is called worth nothing.
import { describe, expect, test } from 'bun:test';
import { REPO_ROOT } from '../../lib/env';
import { FIRE_RUNES_AHEAD, givenUp, junk, leastPiles, worthOfOne } from '../../lib/pack-worth';
import type { PlanDef, PlanView } from '../../lib/plan';
import { spareSlot } from '../../lib/plan/room';
import type { PlanRun } from '../../lib/plan/run';
import { type LegSpec, taskLegPlan } from '../../lib/route';
import { coinsAhead } from '../../lib/route-coins';
import { routeView } from '../../lib/route-view';
import { loadRoutePlans } from '../../lib/run-cli';
import { KEEP } from '../../lib/slayer/rules';
import { SLAYER_LOOT } from '../../lib/slayer/spots';
import { MAX_XP } from '../../lib/xp';
import { GUILD_LAWS, LAW_TRIPS, SLAYER_RUNES } from '../../plans/lib/ironman';
import route from '../../routes/ironman';
import { world } from '../world';

const at = (levels: Record<string, number>, pack: Record<string, number> = {}) => {
    let w = world('lumbridge');
    w = world({ ...w.build(), inventory: [] }).skill('Slayer', levels.Slayer ?? 90);
    for (const [skill, level] of Object.entries(levels)) w = w.skill(skill, level, level === 99 ? MAX_XP : undefined);
    for (const [i, [item, count]] of Object.entries(pack).entries()) w = w.inv(item, count, { id: 20_000 + i });
    return w.build();
};
const BLOCK = { Magic: 99, Smithing: 99, Herblore: 88 };
const seen = (bank: Record<string, number>, pack = {}, levels: Record<string, number> = BLOCK, ahead?: number) =>
    routeView(at(levels, pack), new Map(Object.entries({ Coins: 0, ...bank })), {
        need: 0,
        keep: 0,
        ...(ahead !== undefined && { ahead }),
    });
const unseen = (pack = {}) => routeView(at(BLOCK, pack), null);

describe('what one more of an item is worth', () => {
    test('Ashes: nothing past the leaves they are for, pack and bank together', () => {
        expect(worthOfOne(seen({ Ashes: 62, Tarromin: 11 }), 'Ashes')).toBe(0);
        expect(worthOfOne(seen({ Ashes: 9, Tarromin: 11 }, { Ashes: 2 }), 'Ashes')).toBe(0);
        expect(worthOfOne(seen({ Ashes: 9, Tarromin: 11 }, { Ashes: 1 }), 'Ashes')).toBeGreaterThan(0);
        // an unread herb may be one, and Mort'ton asks for two before there is any
        expect(worthOfOne(seen({ Ashes: 11, Tarromin: 11, Herb: 6 }), 'Ashes')).toBeGreaterThan(0);
        expect(worthOfOne(seen({ Ashes: 1 }), 'Ashes')).toBeGreaterThan(0);
        expect(worthOfOne(seen({ Tarromin: 60 }, {}, { ...BLOCK, Herblore: 99 }), 'Ashes')).toBe(0);
    });
    test('coins: what they cost to earn below what the route may still take, nothing above it or outside a route', () => {
        expect(worthOfOne(seen({ Coins: 54_999 }, {}, BLOCK, 55_000), 'Coins')).toBeGreaterThan(0);
        expect(worthOfOne(seen({ Coins: 54_000 }, { Coins: 1_000 }, BLOCK, 55_000), 'Coins')).toBe(0);
        expect(worthOfOne(seen({ Coins: 55_000 }), 'Coins')).toBeUndefined();
        expect(leastPiles(seen({ Coins: 1 }, {}, BLOCK, 55_000), ['Coins', 'Herb'])).toEqual({ Coins: 48 });
    });
    test('runes: nothing once no spell of the route takes them; Law, Air, Earth and Water are not judged', () => {
        for (const rune of ['Chaos rune', 'Death rune', 'Blood rune', 'Nature rune']) {
            expect(worthOfOne(seen({}, {}, BLOCK, 0), rune)).toBe(0);
            expect(worthOfOne(seen({}, {}, { ...BLOCK, Magic: 98 }), rune)).toBeUndefined();
            expect(worthOfOne(seen({}, {}, { ...BLOCK, Smithing: 98 }), rune)).toBeUndefined();
        }
        // alched with, as long as coins are short
        expect(worthOfOne(seen({}, {}, BLOCK, 100), 'Nature rune')).toBeUndefined();
        for (const rune of ['Law rune', 'Air rune', 'Earth rune', 'Water rune'])
            expect(worthOfOne(seen({ [rune]: 5_000 }), rune)).toBeUndefined();
        expect(worthOfOne(seen({ 'Fire rune': FIRE_RUNES_AHEAD }), 'Fire rune')).toBe(0);
        expect(worthOfOne(seen({ 'Fire rune': FIRE_RUNES_AHEAD - 1 }), 'Fire rune')).toBeGreaterThan(0);
        // the block, Herblore's trips, and one a Law altar trip with the visit's spares
        expect(FIRE_RUNES_AHEAD).toBeGreaterThanOrEqual(SLAYER_RUNES['Fire rune'] + GUILD_LAWS / 2 + LAW_TRIPS + 6);
    });
    test('with the bank unseen nothing that hangs on it is judged', () => {
        for (const item of ['Ashes', 'Coins', 'Fire rune']) expect(worthOfOne(unseen(), item)).toBeUndefined();
        expect(junk(unseen({ Ashes: 4 }))).not.toContain('Ashes');
    });
});

describe('what goes first', () => {
    const FISH = ['Swordfish', 'Tuna', 'Kebab'];
    const pack = { Tuna: 2, Kebab: 1, Ashes: 1, Vial: 1, Swordfish: 1, 'Dusty key': 1 };
    test('the least worth: junk, a kebab, Ashes with a leaf to come, the weakest fish; a key never', () => {
        expect(givenUp(seen({ Ashes: 62, Tarromin: 11 }, pack), FISH)).toEqual([
            'Vial',
            'Ashes',
            'Kebab',
            'Tuna',
            'Swordfish',
        ]);
        expect(givenUp(seen({ Tarromin: 11 }, pack), FISH)).toEqual(['Vial', 'Kebab', 'Ashes', 'Tuna', 'Swordfish']);
    });
    test('Ashes are junk only when the bank has enough without the ones in the pack', () => {
        expect(junk(seen({ Ashes: 11, Tarromin: 11 }, { Ashes: 4 }))).toContain('Ashes');
        expect(junk(seen({ Ashes: 10, Tarromin: 11 }, { Ashes: 4 }))).not.toContain('Ashes');
    });
});

const { plans, errors } = await loadRoutePlans(route, REPO_ROOT);
const open = route.legs.filter(l => l.skip === undefined);
const legs = open.flatMap(leg =>
    [leg as LegSpec, ...(leg.prep ?? [])].map(spec => ({
        name: spec === leg ? leg.name : `${leg.name}/${spec.name}`,
        leg,
        def: (spec.task ? taskLegPlan(spec) : plans.get(spec)?.def) as PlanDef,
    })),
);
/** Every text a plan hands a task or states as a need, its functions asked on `v`. */
function asks(def: PlanDef, v: PlanView): Set<string> {
    const out = new Set<string>();
    const walk = (x: unknown, depth = 0): void => {
        if (depth > 8) return;
        if (typeof x === 'string') out.add(x.replace(/^\^|\$$/g, ''));
        else if (x instanceof RegExp) out.add(x.source.replace(/^\^|\$$/g, ''));
        else if (Array.isArray(x)) for (const y of x) walk(y, depth + 1);
        else if (x !== null && typeof x === 'object') for (const y of Object.values(x)) walk(y, depth + 1);
    };
    walk([def.needs, def.bankNeeds, def.kit]);
    for (const p of def.phases) {
        walk([p.obtains, p.keeps]);
        try {
            walk(typeof p.params === 'function' ? (p.params as (v: PlanView) => unknown)(v) : p.params);
        } catch {
            // Params that ask for a task or a place the view does not show name nothing here.
        }
    }
    return out;
}

/** What legs from Slayer on name and is worth no pickup here, and why none of them goes without. */
const WHY: Record<string, string> = {
    Ashes: 'herblore-99 brews no more of them than it has Tarromin leaves: 62 for 11',
    Coins: 'owned: all that the legs still to be done may take (`coinsAhead`), nothing here',
    'Fire rune': 'owned: more than the block, Herblore and the Law altar cast together (FIRE_RUNES_AHEAD)',
    'Nature rune':
        'its legs end at Magic and Smithing 99, which this account has, and rc-coins alchs only when coins are short',
    Vial: 'herblore-99 buys them full from a shop, or empty by the pack at Jatix',
};

describe("the route's legs against what is worth nothing", () => {
    test('every leg is read', () => {
        expect(errors).toEqual([]);
        expect(legs.length).toBeGreaterThan(80);
    });

    // An account that owns none of anything: a leg that names one of these gets it, whatever the level.
    const NONE = seen({}, {}, { Magic: 50, Smithing: 50, Herblore: 50 }, 1_000_000);
    const JUDGED = [...new Set([...Object.values(SLAYER_LOOT).flat(), 'Ashes', 'Vial', 'Jug', 'Shantay disclaimer'])];

    test('the pack rule of a plan never drops as junk what that plan speaks of', () => {
        const dropped: string[] = [];
        for (const { name, def } of legs) {
            const named = asks(def, NONE);
            for (const item of JUDGED.filter(i => named.has(i))) {
                // plenty banked: the case in which the item is worth nothing to anybody else
                const v = seen({ [item]: 500 }, { [item]: 1 });
                const gives = spareSlot({ def } as PlanRun, v);
                if (gives?.item === item && !(def.expendable ?? []).includes(item)) dropped.push(`${name}: ${item}`);
            }
        }
        expect(dropped).toEqual([]);
    });

    test('what the legs from Slayer on ask for and is judged worth nothing at the start of the block, each with why', () => {
        const from = route.legs.findIndex(l => l.name === 'slayer-99');
        const v = seen({ Ashes: 62, Tarromin: 11, 'Fire rune': 500 }, {}, BLOCK, 0);
        const asked = new Set<string>();
        for (const { def } of legs.filter(l => route.legs.indexOf(l.leg) >= from))
            for (const item of asks(def, v)) if (worthOfOne(v, item) === 0) asked.add(item);
        expect([...asked].toSorted()).toEqual(Object.keys(WHY).toSorted());
    });

    test("nothing of the Slayer restock's keep list is junk", () => {
        for (const v of [NONE, seen({ Ashes: 500 })]) for (const item of KEEP) expect(junk(v)).not.toContain(item);
    });

    test('the coins ahead are what the leg and the open legs after it may take', () => {
        const leg = route.legs.find(l => l.name === 'slayer-99')!;
        const v = seen({ Coins: 60_000 });
        const alone = coinsAhead([leg], leg, v);
        expect(alone).toBe(43_000);
        expect(coinsAhead(route.legs, leg, v)).toBeGreaterThan(alone);
        // one put off before it is still to be paid, one done is not
        const after = route.legs.slice(route.legs.indexOf(leg));
        const putOff = {
            ...route.legs[0]!,
            name: 'put-off',
            until: () => false,
            coins: 0,
            spends: 76_000,
            refills: undefined,
        };
        expect(coinsAhead([putOff, ...after], leg, v)).toBe(coinsAhead(after, leg, v) + 76_000);
        expect(coinsAhead([{ ...putOff, until: () => true }, ...after], leg, v)).toBe(coinsAhead(after, leg, v));
    });

    test('and are worked out for every leg, on an account with nothing and with the bank unseen', () => {
        for (const v of [NONE, routeView(at({}), null)])
            for (const leg of open) expect(coinsAhead(open, leg, v), leg.name).toBeGreaterThanOrEqual(0);
    });
});
