// The record route to Slayer 99 (conductor/routes/skill-slayer.ts): it lints clean, an account goes from leg to leg by what the
// legs give, and what a later leg eats, spends or uses up sends no restart back to an earlier one.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { PlanResult } from '../lib/plan';
import { COINS_PREP, type Leg, type LegSpec, taskLegPlan } from '../lib/route';
import { holdings } from '../lib/route-coins';
import { waitsFor } from '../lib/route-needs';
import { nextLeg } from '../lib/route-start';
import { routeView } from '../lib/route-view';
import { lintRoute, loadRoute, loadRoutePlans } from '../lib/run-cli';
import { KEPT_COINS, KIT_RUNES, runesWanted } from '../plans/slayer-kit';
import { NO_QUEST, type Shape } from '../rehearse/game';
import { playAtShelves, type ShelfOpts } from '../rehearse/shelf-route';
import { shelfRule, Shelves } from '../rehearse/shelves';
import { type World, world } from './world';

const { def: route } = await loadRoute('skill-slayer');
const leg = (name: string): Leg => route.legs.find(l => l.name === name)!;
const AFTER_DAGGER = ['dusty-key', 'slayer-food', 'slayer-passes', 'slayer-supplies', 'dramen-staff', 'slayer-99'];
type Bank = Record<string, number>;
const legAt = (w: World, bank: Bank = {}) =>
    nextLeg(route.legs, routeView(w.build(), new Map(Object.entries(bank)))).pending[0]?.name;

const fresh = world().levels({ Hitpoints: 10 }, 1).quests({});
/** As the opening leaves it (c6fresh2's save before fly-85). */
const opened = fresh.levels({ Attack: 92, Strength: 84, Hitpoints: 31, Prayer: 47, Thieving: 99 });
const fished = opened.levels({ Fishing: 85, Cooking: 79, Woodcutting: 36 });
const FISH: Bank = { Swordfish: 50, Tuna: 50, Trout: 70, Salmon: 44, Harpoon: 1 };
const magic = fished.levels({ Magic: 66 });
const RUNES: Bank = { 'Law rune': 50, 'Air rune': 150 };
const SCIMITAR: Bank = { 'Mithril scimitar': 1 };

const purse = (coins: number) => routeView(magic.build(), new Map(Object.entries({ ...SCIMITAR, Coins: coins })));

describe('skill-slayer', () => {
    test('every leg plan loads and the route lints clean', async () => {
        const { plans, errors } = await loadRoutePlans(route);
        expect(errors).toEqual([]);
        expect(lintRoute(route, plans, { live: true }).errors).toEqual([]);
    }, 120_000);

    test('no leg stands in for one the route has not', () => {
        const names = new Set(route.legs.map(l => l.name));
        const named = route.legs.flatMap(l => [l.standIn, l.insteadOf]).filter(n => n !== undefined);
        expect(named.filter(n => !names.has(n))).toEqual([]);
    });

    test('each leg follows from what the one before gives', () => {
        expect(legAt(opened)).toBe('fly-85');
        expect(legAt(fished.levels({ Woodcutting: 33 }))).toBe('woodcutting-36');
        expect(legAt(fished)).toBe('mithril-scimitar');
        expect(legAt(magic, { ...FISH, ...SCIMITAR })).toBe('guild-runes-teleport');
        const runes = { ...FISH, ...SCIMITAR, ...RUNES };
        expect(legAt(magic, runes)).toBe('opening-coins');
        expect(legAt(magic, { ...runes, Coins: 65_000 })).toBe('crafting-31');
        expect(legAt(magic.levels({ Crafting: 31 }), { ...runes, Coins: 65_000 })).toBe('merlins-crystal');
    });

    test('the fish eaten and the coins spent send no restart back', () => {
        const eaten = { ...SCIMITAR, 'Law rune': 3, Coins: 900 };
        const crafted = magic.levels({ Crafting: 31 });
        expect(legAt(crafted.quests({ arthur: 'started' }), eaten)).toBe('merlins-crystal');
        expect(legAt(crafted.quests({ arthur: 'done' }), { ...eaten, Excalibur: 1 })).toBe('holy-grail');
    });

    test('Slayer 99 ends it, the melee levels short of 99', () => {
        const done = magic
            .levels({ Crafting: 31, Defence: 90, Slayer: 99 })
            .quests({ arthur: 'done', grail: 'done', zanaris: 'done' });
        expect(legAt(done, { 'Dragon dagger': 1, 'Dramen staff': 2, ...SCIMITAR })).toBeUndefined();
    });

    test('the dagger holds up all that comes after it, and the block waits for the Grail and the coins before it', async () => {
        const { plans } = await loadRoutePlans(route);
        const from = {
            plan: (l: LegSpec) => (l.task ? taskLegPlan(l) : plans.get(l)!.def),
            source: (l: LegSpec) =>
                l.plan ? readFileSync(`${import.meta.dir}/../plans/${l.plan}.ts`, 'utf8') : undefined,
        };
        // slyrec3's purse before the leg
        const why = (name: string, blocked: string, v = purse(64_884)) => {
            const open = route.legs.slice(route.legs.indexOf(leg(blocked)));
            return waitsFor(leg(name), leg(blocked), from, holdings(open, leg(name), v));
        };
        expect(why('slayer-supplies', 'slayer-passes')).toBeNull();
        expect(AFTER_DAGGER.filter(l => why(l, 'buy-dragon-dagger') === null)).toEqual([]);
        expect(AFTER_DAGGER.filter(l => why(l, 'holy-grail') === null)).toEqual([]);
        expect(why('merlins-crystal', 'opening-coins', purse(0))).not.toBeNull();
    });

    test('at 99 a restart plays nothing, whatever else is owned or done', () => {
        const only99 = fresh.levels({ Slayer: 99 });
        expect(route.legs.filter(l => !l.until(routeView(only99.build(), new Map()))).map(l => l.name)).toEqual([]);
    });
});

const RECORD: Bank = { ...SCIMITAR, 'Law rune': 37, 'Air rune': 99, Coins: 64_884 };
const crafted = magic.levels({ Crafting: 31 });
/** Whether the leg's prep that fishes is due. */
const fishes = (name: string, w: World, bank: Bank) =>
    !leg(name)
        .prep!.find(p => p.name === 'quest-fish')!
        .until(routeView(w.build(), new Map(Object.entries(bank))));

describe('the food of the quests', () => {
    test('is looked for before each, and only what is missing of what is still to come', () => {
        const before = crafted;
        const between = crafted.quests({ arthur: 'done' });
        const tree = crafted.quests({ arthur: 'done', grail: 'done' });
        expect(fishes('merlins-crystal', before, { ...RECORD, Swordfish: 51 })).toBe(false);
        expect(fishes('merlins-crystal', before, { ...RECORD, Swordfish: 34 })).toBe(true);
        expect(fishes('holy-grail', between, { ...RECORD, Swordfish: 27 })).toBe(false);
        expect(fishes('holy-grail', between, { ...RECORD, Swordfish: 26 })).toBe(true);
        expect(fishes('lost-city', tree, { ...RECORD, Swordfish: 22 })).toBe(false);
        // Tuna heals too little for the Tree spirit
        expect(fishes('lost-city', tree, { ...RECORD, Swordfish: 21, Tuna: 59 })).toBe(true);
    });

    test('is caught again after a death at the tree, but never in the middle of the trip', () => {
        const begun = crafted.quests({ arthur: 'done', grail: 'done', zanaris: 'started' });
        expect(fishes('lost-city', begun.player({ at: { x: 3222, z: 3218 } }), RECORD)).toBe(true);
        expect(fishes('lost-city', begun.player({ at: { x: 2860, z: 9736 } }), RECORD)).toBe(false);
        expect(fishes('lost-city', begun.inv('Dramen branch', 1, { id: 771 }), RECORD)).toBe(false);
    });
});

// ---- played at the shelves other players leave, through the real route runner, shop task and waits ----
const LEVELS = {
    Fishing: 85,
    Cooking: 79,
    Magic: 66,
    Attack: 92,
    Strength: 84,
    Hitpoints: 53,
    Thieving: 99,
    Slayer: 1,
};
const played = async (rules: string[], names: string[], start: Omit<Shape, 'name'>, more: Partial<ShelfOpts> = {}) => {
    const { plans } = await loadRoutePlans(route);
    return playAtShelves({
        route: { ...route, legs: names.map(leg) },
        start: { name: 'here', levels: LEVELS, ...start },
        shelves: new Shelves(rules.map(shelfRule)),
        plan: spec => plans.get(spec)!.def,
        source: spec => plans.get(spec)?.source,
        facts: () => NO_QUEST,
        ...more,
    });
};
/** A run the model does not play, as it would have ended. */
const ended = (row: string, status: 'done' | 'failed', deadEnd?: string): PlanResult =>
    ({
        task: `plan:${row}`,
        runId: row,
        status,
        reason: deadEnd ?? 'played',
        ...(deadEnd && { deadEnd }),
        xpGained: {},
        phases: [],
        recent: [],
    }) as unknown as PlanResult;
/** The catch itself is not modelled: with a Harpoon in hand the leg is over. */
const untilHarpoon: ShelfOpts['instead'] = async (name, _run, game, play) => {
    const r = await play();
    if ((game.held.get('harpoon') ?? 0) + (game.bank.get('harpoon') ?? 0) === 0) return r;
    game.bank.set('swordfish', 60);
    game.bank.set('tuna', 60);
    return ended(name, 'done');
};
const instead: ShelfOpts['instead'] = async (name, _run, _game, play) =>
    AFTER_DAGGER.includes(name.split('/')[0]!) ? Promise.reject(new Error(`${name} was played`)) : play();

/** Behind the paid door no process can read the bank. */
const unread: ShelfOpts['unread'] = s => s.player!.worldX >= 3238;
/** The block as it ends without a Rope, and with one. */
const block: ShelfOpts['instead'] = async (name, _run, game, play) => {
    if (!name.startsWith('slayer-99')) return play();
    const rope = (game.held.get('rope') ?? 0) + (game.bank.get('rope') ?? 0) > 0;
    if (rope) game.levels.Slayer = 99;
    return ended(name, rope ? 'done' : 'failed', rope ? undefined : 'no-kit');
};

describe('at an empty shelf', () => {
    const inside = {
        at: { x: 3240, z: 9560, level: 0 },
        held: { coins: 30_300 },
        worn: ['dramen_staff'],
        bank: { coins: 34_584, diamond: 1, swordfish: 27 },
    };

    test('the dagger is waited for past the paid door: no second Diamond, and nothing else is played', async () => {
        const legs = ['buy-dragon-dagger', ...AFTER_DAGGER];
        const bare = await played(['empty:Dragon dagger'], legs, inside, { unread, instead });
        expect(bare.end.stop.kind).toBe('put-off');
        expect(bare.waits.length).toBeGreaterThan(0);
        expect(bare.game.bank.get('diamond')).toBe(1);
        expect(bare.game.at.x).toBeGreaterThanOrEqual(3238);
    }, 60_000);

    test('the leg for it is tried in every process, closed by no failure, and buys from where it stood', async () => {
        const bare = await played(['empty:Dragon dagger'], ['buy-dragon-dagger'], inside, { unread });
        expect(bare.runs.length).toBe(bare.processes);
        const { at, held, worn, bank } = bare.game.shape('again');
        const later = await played(['full'], ['buy-dragon-dagger'], { at, held, worn, bank }, { unread });
        expect(later.end.stop.kind).toBe('complete');
        expect(later.game.bank.get('diamond')).toBe(1);
    }, 60_000);

    test('no Harpoon ends the catch as a sold-out shelf, with no Lobster fished', async () => {
        const start = {
            at: { x: 2812, z: 3441, level: 0 },
            held: {},
            bank: { coins: 20_024, trout: 74 },
            levels: { ...LEVELS, Magic: 1 },
            quests: { arthur: 'none', grail: 'none', zanaris: 'none' },
        } satisfies Omit<Shape, 'name'>;
        const r = await played(['empty:Harpoon'], ['slayer-fish'], start);
        expect(r.end.stop.kind).toBe('put-off');
        expect(r.runs.flatMap(x => x.soldOut.map(l => l.item))).toContain('Harpoon');
        expect(r.runs.flatMap(x => x.phases.map(p => p.phase))).not.toContain('cage');
        expect(r.game.held.has('lobster_pot')).toBe(false);
        expect(r.runs.filter(x => x.row === 'slayer-fish').length).toBeGreaterThanOrEqual(r.processes);
        const { at, held, worn, bank } = r.game.shape('again');
        const later = await played(
            ['full'],
            ['slayer-fish'],
            { ...start, at, held, worn, bank },
            { instead: untilHarpoon },
        );
        expect(later.end.stop.kind).toBe('complete');
    }, 60_000);

    test('a Kalphite task without its Rope is played again once a shelf has one, and never closed', async () => {
        const start = {
            at: { x: 2614, z: 3293, level: 0 },
            held: {},
            bank: { coins: 20_000, dramen_staff: 1, shantay_pass: 3 },
            worn: ['dragon_dagger'],
            levels: { ...LEVELS, Slayer: 40 },
        };
        const legs = ['slayer-supplies', 'slayer-99'];
        const bare = await played(['empty:Rope'], legs, start, { instead: block });
        expect(bare.end.stop.kind).toBe('put-off');
        const back = await played(['trickle:Rope'], legs, start, { instead: block, most: 400 });
        expect(back.end.stop.kind).toBe('complete');
    }, 60_000);
});

const v = (coins: number, slayer = 1) =>
    routeView(magic.levels({ Slayer: slayer }).build(), new Map(Object.entries({ Coins: coins, 'Law rune': 35 })));

describe('the shopping', () => {
    test('is what this block casts, and keeps coins back for a gem and the first fees', async () => {
        expect(runesWanted('Law rune', v(34_744))).toBe(KIT_RUNES['Law rune']);
        expect(runesWanted('Earth rune', v(34_744))).toBe(40);
        expect(runesWanted('Law rune', v(KEPT_COINS + 4_000))).toBe(45);
        expect(runesWanted('Law rune', v(KEPT_COINS))).toBe(35);
        expect(runesWanted('Law rune', v(34_744, 2))).toBe(0);
        const r = await played(['full'], ['slayer-supplies'], {
            at: { x: 2614, z: 3293, level: 0 },
            held: {},
            worn: ['dragon_dagger'],
            bank: { coins: 12_000, lawrune: 35, airrune: 93 },
        });
        const has = (obj: string) => (r.game.held.get(obj) ?? 0) + (r.game.bank.get(obj) ?? 0);
        expect(r.end.stop.kind).toBe('complete');
        expect([has('rope'), has('shantay_pass'), has('ball_of_wool')]).toEqual([20, 20, 0]);
        expect(has('coins')).toBeGreaterThanOrEqual(KEPT_COINS - 1_000);
    }, 60_000);

    test('a purse emptied in the middle of the block is filled a little before it goes on', () => {
        const last = leg('slayer-99');
        expect(last.coins).toBe(1_500);
        expect(last.prep!.some(p => p.name === COINS_PREP.name)).toBe(true);
    });
});
