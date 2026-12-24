// The record route to Slayer 99 (conductor/routes/skill-slayer.ts): it lints clean, an account goes from leg to leg by what the
// legs give, and what a later leg eats, spends or uses up sends no restart back to an earlier one.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { type Leg, type LegSpec, taskLegPlan } from '../lib/route';
import { holdings } from '../lib/route-coins';
import { waitsFor } from '../lib/route-needs';
import { nextLeg } from '../lib/route-start';
import { routeView } from '../lib/route-view';
import { lintRoute, loadRoute, loadRoutePlans } from '../lib/run-cli';
import { type World, world } from './world';

const { def: route } = await loadRoute('skill-slayer');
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

    test('an empty dagger shelf holds up nothing, and the block still waits for the Grail and the coins before it', async () => {
        const { plans } = await loadRoutePlans(route);
        const from = {
            plan: (l: LegSpec) => (l.task ? taskLegPlan(l) : plans.get(l)!.def),
            source: (l: LegSpec) =>
                l.plan ? readFileSync(`${import.meta.dir}/../plans/${l.plan}.ts`, 'utf8') : undefined,
        };
        const at = (name: string): Leg => route.legs.find(l => l.name === name)!;
        // slyrec3's purse before the leg
        const why = (leg: string, blocked: string, v = purse(64_884)) => {
            const open = route.legs.slice(route.legs.indexOf(at(blocked)));
            return waitsFor(at(leg), at(blocked), from, holdings(open, at(leg), v));
        };
        expect(why('slayer-supplies', 'slayer-passes')).toBeNull();
        const after = ['dusty-key', 'slayer-food', 'slayer-supplies', 'dramen-staff', 'slayer-99'];
        expect(after.filter(l => why(l, 'buy-dragon-dagger') !== null)).toEqual([]);
        expect(after.filter(l => why(l, 'holy-grail') === null)).toEqual([]);
        expect(why('merlins-crystal', 'opening-coins', purse(0))).not.toBeNull();
    });
});
