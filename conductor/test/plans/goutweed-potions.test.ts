// The goutweed-potions plan's choice of leg from what the bank, the pack and the position hold.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import type { ActionResult, BotAction, BotWorldState } from '../../../sdk/types';
import { TimelineDriver } from '../../core/drivers/timeline';
import { ticks } from '../../core/op';
import type { Phase, PlanDef, PlanView } from '../../lib/plan';
import { defineTask, type EndedRun, type TaskResult } from '../../lib/task';
import { shopLayouts } from '../../lib/shop-stock';
import { xpForLevel } from '../../lib/xp';
import plan from '../../plans/goutweed-potions';
import { shoppingCoins, xpInHand } from '../../plans/lib/goutweed-brewing';
import { midTrip } from '../../plans/lib/goutweed-trips';
import beforeSlayer, { leftToSlayer, SLAYER_HERB_XP } from '../../plans/goutweed-potions-slayer';
import morttonTemple from '../../plans/mortton-temple';
import { simulatePlan, type SimulatePlanOptions } from '../simulate';
import { type World, world } from '../world';

const HOME = { x: 2945, z: 3368 };
const DRAGON_ROOM = { x: 2906, z: 9803 };
const STOREROOM = { x: 2858, z: 10074 };
const SNAPE_SPAWNS = { x: 2907, z: 3296 };

interface Setup {
    at?: { x: number; z: number };
    held?: Record<string, number>;
    bank?: Record<string, number> | null;
    level?: number;
    xp?: number;
    hp?: number;
    prayerPoints?: number;
    magicOn?: boolean;
    last?: { phase: string; status?: string; code?: string };
    free?: number;
    attacked?: boolean;
    unf?: number[];
    /** Plague City done: Ardougne Teleport, so Aemad's Vials and the gnome grocers. */
    elena?: boolean;
    /** What the run has counted so far. */
    counted?: Record<string, number>;
    /** Herbi Flax's diary read. */
    diary?: boolean;
    worn?: string[];
    slayer?: number;
    crafting?: number;
    keep?: number;
    /** Names of the NPCs in sight. */
    npcs?: string[];
    /** Runs of phases that ended done. */
    done?: Record<string, number>;
    /** Ticks since Aemad's shop was last seen open. */
    aemadAgo?: number;
}

/** Banked unless a test says otherwise: the supplies the plan's legs ask for. */
const SUPPLIES: Record<string, number> = { 'Law rune': 100, 'Water rune': 100, 'Fire rune': 100, Coins: 5000 };

const AEMAD_TITLES = [
    ...shopLayouts()
        .find(l => l.name === 'adventurershop')!
        .titles.keys(),
];

/** A view with only what the plan reads. */
function view({
    at = HOME,
    held = {},
    bank = {},
    level = 70,
    xp,
    hp = 99,
    prayerPoints = 43,
    magicOn = false,
    last,
    free,
    attacked = false,
    unf = [],
    elena = true,
    counted = {},
    diary = false,
    worn = [],
    slayer = 99,
    crafting = 80,
    keep = 0,
    npcs = [],
    done = {},
    aemadAgo,
}: Setup = {}): PlanView {
    const inventory = [
        ...Object.entries(held).flatMap(([name, count]) =>
            Array.from({ length: name.endsWith('rune') || name === 'Coins' ? 1 : count }, () => ({ name, id: -1 })),
        ),
        ...unf.map(id => ({ name: 'Unfinished potion', id })),
    ];
    const room = free ?? 28 - inventory.length;
    const activePrayers = Array.from({ length: 15 }, (_, i) => magicOn && i === 12);
    return {
        floor: 0,
        free: room,
        full: room <= 0,
        hp: { current: hp, max: 99 },
        state: {
            tick: 100,
            inventory,
            skills: [
                { name: 'Herblore', baseLevel: level, experience: xp ?? xpForLevel(level) },
                { name: 'Prayer', level: 43 },
            ],
            prayers: { activePrayers, prayerPoints, prayerLevel: 43 },
            player: {
                worldX: at.x,
                worldZ: at.z,
                level: 0,
                combat: { inCombat: attacked, lastDamageTick: attacked ? 100 : -1 },
            },
            nearbyNpcs: npcs.map(name => ({ name })),
            equipment: worn.map(name => ({ name })),
            nearbyPlayers: [],
        },
        inv: (n: string) => held[n] ?? 0,
        worn: (n: string) => worn.filter(w => w === n).length,
        purse: { need: 0, keep },
        bank: (n: string) => (bank === null ? undefined : (bank[n] ?? SUPPLIES[n] ?? 0)),
        level: (skill: string) =>
            skill === 'Magic' ? 99 : skill === 'Slayer' ? slayer : skill === 'Crafting' ? crafting : level,
        count: (name: string) => counted[name] ?? 0,
        timesDone: (name: string) => done[name] ?? 0,
        said: () => false,
        shelf: (shop: string) =>
            aemadAgo !== undefined && AEMAD_TITLES.includes(shop) ? { count: 0, ago: aemadAgo } : undefined,
        quest: () => (diary ? 'started' : 'none'),
        questDone: (id: string) => id !== 'elena' || elena,
        within: (s: { x: number; z: number; radius?: number }) =>
            Math.max(Math.abs(at.x - s.x), Math.abs(at.z - s.z)) <= (s.radius ?? 0),
        last: last ? { status: 'done', reason: '', ...last } : null,
        lastDone: (...names: string[]) => !!last && (last.status ?? 'done') === 'done' && names.includes(last.phase),
        lastFailed: (...names: string[]) => !!last && last.status === 'failed' && names.includes(last.phase),
    } as unknown as PlanView;
}
const slayer = (v: PlanView, level: number): PlanView => ({
    ...v,
    level: (s: string) => (s === 'Slayer' ? level : v.level(s)),
});
const stops = (v: PlanView) => beforeSlayer.until!(v);
const next = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
/** What the visit to Jatix asks for. */
const order = (v: PlanView) =>
    (plan.phases.find(p => p.name === 'buy')!.params as (v: PlanView) => { buy: object[] })(v).buy;
const STOCK = { 'Law rune': 30, 'Water rune': 30, 'Fire rune': 30, Swordfish: 6 };

describe('goutweed-potions: choosing a leg at the bank', () => {
    test('looks in the bank first, and puts in whatever it holds', () => {
        expect(next(view({ bank: null }))).toBe('stash');
        expect(next(view({ held: { Herb: 19 } }))).toBe('stash');
        expect(next(view({ held: { 'Prayer potion(3)': 9 } }))).toBe('stash');
    });

    test('with nothing banked to work on, restocks and goes back for goutweed', () => {
        expect(next(view())).toBe('restock');
        expect(next(view({ held: STOCK }))).toBe('to-trollheim');
    });

    test('brews a batch once nine potions can be made, buying vials and newts first', () => {
        const bank = { 'Ranarr weed': 9, 'Snape grass': 9, 'Vial of water': 9 };
        expect(next(view({ bank }))).toBe('batch-snape');
        expect(next(view({ bank: { ...bank, 'Vial of water': 0 } }))).toBe('ardougne-kit');
        expect(next(view({ elena: false, bank: { ...bank, 'Snape grass': 10, 'Vial of water': 0 } }))).toBe('vial-kit');
        expect(next(view({ bank: { 'Guam leaf': 9, 'Vial of water': 9 } }))).toBe('vial-kit');
        expect(next(view({ bank: { 'Guam leaf': 9, 'Vial of water': 9, 'Eye of newt': 9 } }))).toBe('batch-newt');
        expect(next(view({ bank: { 'Ranarr weed': 8, 'Snape grass': 9, 'Vial of water': 9 } }))).toBe('restock');
    });

    test('a potion above the Herblore level asks for no supplies', () => {
        const bank = { Lantadyme: 30, Kwuarm: 30, Avantoe: 30 };
        expect(next(view({ level: 49, bank }))).toBe('restock');
        expect(next(view({ level: 60, bank }))).toBe('scale-kit');
        expect(next(view({ level: 50, bank }))).toBe('grass-kit');
    });

    test('goes for grass at 27 herbs short and for scales at 22, scales first', () => {
        expect(next(view({ bank: { 'Ranarr weed': 26 } }))).toBe('restock');
        expect(next(view({ bank: { 'Ranarr weed': 27 } }))).toBe('grass-kit');
        expect(next(view({ bank: { 'Ranarr weed': 27, 'Snape grass': 1 } }))).toBe('restock');
        expect(next(view({ bank: { Kwuarm: 21 } }))).toBe('restock');
        expect(next(view({ bank: { Kwuarm: 22, 'Ranarr weed': 27 } }))).toBe('scale-kit');
    });

    test('no prayer points left: the altar before the scales, and no altar while no trip needs them', () => {
        expect(next(view({ prayerPoints: 0, bank: { Kwuarm: 22 } }))).toBe('recharge');
        expect(next(view({ prayerPoints: 1, bank: { Kwuarm: 22 } }))).toBe('scale-kit');
        expect(next(view({ prayerPoints: 0, bank: { Kwuarm: 21 } }))).toBe('restock');
    });

    test('once the banked herbs reach 99, any shortfall is fetched and any batch brewed', () => {
        const xp = xpForLevel(99) - 2000;
        expect(next(view({ level: 98, xp, bank: { 'Ranarr weed': 2 } }))).toBe('grass-kit');
        expect(next(view({ level: 98, xp, bank: { 'Ranarr weed': 2, 'Snape grass': 1, 'Vial of water': 1 } }))).toBe(
            'batch-snape',
        );
    });

    test('without Ardougne Teleport a Harralander counts towards 99 only as far as the banked Chocolate dust', () => {
        const at = { level: 98, xp: xpForLevel(99) - 10_000, elena: false };
        const bank = { Harralander: 73, 'Ranarr weed': 2, 'Vial of water': 9 };
        expect(next(view({ ...at, bank }))).toBe('restock');
        expect(next(view({ ...at, bank: { ...bank, 'Chocolate dust': 2 } }))).toBe('restock');
        expect(next(view({ ...at, bank: { ...bank, 'Chocolate dust': 4 } }))).toBe('batch-chocolate');
    });

    test('grimy herbs in the bank are withdrawn to be cleaned; unground scales to be ground', () => {
        expect(next(view({ bank: { Herb: 5 } }))).toBe('grimy');
        expect(next(view({ bank: { 'Blue dragon scale': 5, 'Pestle and mortar': 1 } }))).toBe('grind');
    });

    test('tops HP up before any trip', () => {
        expect(next(view({ hp: 70, held: { Swordfish: 4 } }))).toBe('eat');
    });

    test('a pack with only a kebab is no food for the walks', () => {
        expect(next(view({ hp: 70, held: { Kebab: 4 } }))).not.toBe('eat');
    });

    test('brews what the pack holds before anything else', () => {
        expect(next(view({ held: { 'Ranarr weed': 9, 'Vial of water': 9, 'Snape grass': 9 } }))).toBe('brew');
        expect(next(view({ unf: [99], held: { 'Snape grass': 1 } }))).toBe('brew');
    });
});

describe('goutweed-potions: trips', () => {
    const kit = { 'Law rune': 1, 'Water rune': 1, 'Dusty key': 1, Swordfish: 4 };

    test('walks in to the scales once kitted, not under the HP line', () => {
        expect(next(view({ held: kit }))).toBe('scales');
        expect(next(view({ held: kit, hp: 70 }))).toBe('eat');
    });

    test('in the dragon room gathers, and teleports out when done, unsafe or failed', () => {
        const room = { at: DRAGON_ROOM, held: kit, magicOn: true, attacked: true };
        expect(next(view(room))).toBe('scales');
        expect(next(view({ ...room, held: { ...kit, 'Blue dragon scale': 22 } }))).toBe('leave-dragons');
        expect(next(view({ ...room, hp: 40 }))).toBe('leave-dragons');
        expect(next(view({ ...room, last: { phase: 'scales' } }))).toBe('leave-dragons');
        expect(next(view({ ...room, last: { phase: 'scales', status: 'failed' } }))).toBe('leave-dragons');
    });

    test('Protect from Magic goes off once outside', () => {
        expect(next(view({ magicOn: true, at: { x: 2965, z: 3378 } }))).toBe('prayer-off');
    });

    test('gathers at the spawns after the grass kit, and on a restart that holds grass', () => {
        expect(next(view({ last: { phase: 'grass-kit' } }))).toBe('grass');
        expect(next(view({ at: SNAPE_SPAWNS, held: { 'Snape grass': 3 } }))).toBe('grass');
        expect(next(view({ last: { phase: 'grass' }, held: { 'Snape grass': 28 } }))).toBe('stash');
    });

    test('keeps the goutweed trip: steal, swap, walk in', () => {
        expect(next(view({ at: { x: 2865, z: 10088 } }))).toBe('steal');
        expect(next(view({ at: { x: 2965, z: 3378 }, held: { Goutweed: 19 } }))).toBe('exchange');
        expect(next(view({ at: { x: 2890, z: 3679 }, held: STOCK }))).toBe('walk-in');
    });

    test('a visit for newts and empty Vials, where Ardougne cannot be reached', () => {
        const buy = plan.phases.find(p => p.name === 'buy')!.params as (v: PlanView) => { buy: unknown[] };
        const items = (bank: Record<string, number>, elena = false) =>
            (
                buy(view({ elena, bank: { 'Pestle and mortar': 1, ...bank } })).buy as { item: string; count: number }[]
            ).map(b => [b.item, b.count]);
        expect(items({})).toEqual([
            ['Eye of newt', 13],
            ['Vial', 13],
        ]);
        expect(items({ 'Eye of newt': 13 })).toEqual([['Vial', 26]]);
        expect(items({ 'Vial of water': 18 })).toEqual([['Eye of newt', 26]]);
        expect(items({}, true)).toEqual([['Eye of newt', 26]]);
    });

    test('goes to Ardougne for chocolate at 20 Harralander short, with the kit and the teleport', () => {
        const bank = { Harralander: 20, 'Ranarr weed': 2, 'Pestle and mortar': 1 };
        expect(next(view({ bank: { ...bank, Harralander: 19 } }))).toBe('restock');
        expect(next(view({ bank }))).toBe('ardougne-kit');
        expect(next(view({ bank: { ...bank, 'Chocolate bar': 1 } }))).toBe('grind');
        const held = { 'Law rune': 4, 'Water rune': 4, Coins: 5000 };
        expect(next(view({ bank, held, last: { phase: 'ardougne-kit' } }))).toBe('to-ardougne');
    });

    test('in Ardougne buys Vials round the South bank until enough, then walks to the gnomes and teleports home', () => {
        const at = { x: 2662, z: 3305 };
        const held = { 'Law rune': 2, 'Water rune': 2, 'Air rune': 3, Coins: 5000 };
        const short = { Harralander: 25, 'Vial of water': 0, 'Pestle and mortar': 1 };
        const tele = { phase: 'to-ardougne' };
        expect(next(view({ at, held, bank: short, last: tele }))).toBe('aemad');
        const full = { ...held, 'Vial of water': 25 };
        expect(next(view({ at, held: full, bank: short, free: 0, last: { phase: 'aemad' } }))).toBe('ardougne-bank');
        expect(next(view({ at, held: full, bank: short, last: { phase: 'aemad', status: 'failed' } }))).toBe(
            'ardougne-bank',
        );
        const enough = { Harralander: 25, 'Vial of water': 500, 'Pestle and mortar': 1 };
        expect(next(view({ at, held, bank: enough, last: { phase: 'ardougne-bank' } }))).toBe('to-gnomes');
        const gnomes = { x: 2448, z: 3509 };
        expect(next(view({ at: gnomes, held, bank: enough, last: { phase: 'to-gnomes' } }))).toBe('hudo');
        expect(next(view({ at: gnomes, held, bank: enough, last: { phase: 'hudo' } }))).toBe('to-funch');
        expect(next(view({ at: gnomes, held, bank: enough, last: { phase: 'to-funch' } }))).toBe('funch');
        expect(next(view({ at: gnomes, held, bank: enough, last: { phase: 'funch' } }))).toBe('from-west');
        // a restart out west with nothing to do there goes home
        expect(next(view({ at, held, bank: { 'Vial of water': 500 } }))).toBe('from-west');
        // ended there by another leg, its runes banked
        expect(next(view({ at, held: {}, bank: { 'Vial of water': 500, 'Law rune': 9 } }))).toBe('walk-from-west');
    });

    test('buys no more Vials than the way to 99 takes', () => {
        const at = { x: 2662, z: 3305 };
        const held = { 'Law rune': 2, 'Water rune': 2, 'Air rune': 3, Coins: 5000 };
        // c6fresh1 before its first herb, which took 337
        const start = { at, held, level: 80, xp: 355_812 };
        expect(next(view({ ...start, bank: { 'Vial of water': 338 } }))).toBe('aemad');
        expect(next(view({ ...start, bank: { 'Vial of water': 339 } }))).toBe('from-west');
    });

    test('near 99 a batch brews with the Vials there are, when no more are wanted', () => {
        const near = { level: 98, xp: xpForLevel(99) - 7000 };
        const bank = { 'Ranarr weed': 9, 'Snape grass': 9, 'Vial of water': 5 };
        expect(next(view({ ...near, bank }))).toBe('batch-snape');
    });

    test('goes to Ardougne only with runes for both casts and Coins, else buys empty Vials', () => {
        const bank = { 'Ranarr weed': 9, 'Snape grass': 9 };
        const stock = { 'Law rune': 3, 'Water rune': 10, Coins: 5000 };
        expect(next(view({ bank: { ...bank, ...stock } }))).toBe('ardougne-kit');
        expect(next(view({ bank: { ...bank, ...stock, 'Law rune': 2 } }))).toBe('vial-kit');
        const last = { phase: 'ardougne-kit' };
        expect(next(view({ bank, held: stock, last }))).toBe('to-ardougne');
        expect(next(view({ bank, held: { ...stock, 'Water rune': 2 }, last }))).not.toBe('to-ardougne');
    });

    test('with too few Coins for Vials makes no trip west', () => {
        const bank = { 'Ranarr weed': 9, 'Snape grass': 9, Coins: 10 };
        expect(next(view({ bank }))).not.toBe('ardougne-kit');
    });

    test('does without Ardougne after three casts that never worked, before the plan limit ends it', () => {
        const bank = { 'Ranarr weed': 9, 'Snape grass': 9 };
        expect(next(view({ bank, counted: { 'no-ardougne': 3 } }))).toBe('vial-kit');
        expect(next(view({ bank, counted: { 'no-ardougne': 3, 'ardougne-cast': 1 } }))).toBe('ardougne-kit');
        expect(next(view({ bank, counted: { 'no-aemad': 3, 'ardougne-cast': 1 } }))).toBe('vial-kit');
        for (const name of ['to-ardougne', 'aemad']) {
            expect(plan.phases.find(p => p.name === name)!.maxFails).toBeGreaterThan(3);
        }
    });

    test('buys Water runes from Betty when under 10 are left', () => {
        const bank = { 'Water rune': 9, Coins: 5000 };
        expect(next(view({ bank }))).toBe('rune-kit');
        expect(next(view({ bank: { ...bank, 'Water rune': 10 } }))).toBe('restock');
        expect(next(view({ bank, held: { Coins: 1000 }, last: { phase: 'rune-kit' } }))).toBe('runes');
    });

    test('ends at the bank, naming the runes, when Law runes run out', () => {
        for (const [laws, dead] of [
            [2, true],
            [3, false],
        ] as const)
            expect(plan.deadEnds!['no-laws']!(view({ bank: { ...SUPPLIES, 'Law rune': laws } }))).toBe(dead);
        const law =
            plan.requires![
                'Law runes for the trips (3 held or banked; none sold on the way, buy with plan guild-laws-herblore)'
            ]!;
        const out = { 'Law rune': 2, 'Water rune': 50, Coins: 5000 };
        expect(law(view({ bank: out }))).toBe(false);
        // with a batch still to brew, it brews first
        expect(law(view({ bank: { ...out, 'Ranarr weed': 9, 'Snape grass': 9, 'Vial of water': 9 } }))).toBe(true);
    });

    test('teleports back from Sanfew after the swap, with the runes for it', () => {
        const at = { x: 2897, z: 3427 };
        const held = { Herb: 22, 'Law rune': 3, 'Water rune': 1 };
        const bank = { 'Law rune': 40, 'Water rune': 20 };
        expect(next(view({ at, held, bank, last: { phase: 'exchange' } }))).toBe('exchange-home');
        expect(next(view({ at, held, bank: { 'Law rune': 40, 'Water rune': 0 }, last: { phase: 'exchange' } }))).toBe(
            'stash',
        );
        expect(next(view({ at, held: { Herb: 22 }, last: { phase: 'exchange' } }))).toBe('stash');
    });

    test('goes for wine no more in a run on which other players got it on two trips', () => {
        const bank = { ...SUPPLIES, 'Dwarf weed': 15 };
        const trip = {
            level: 72,
            bank,
            held: { 'Law rune': 10, 'Water rune': 2 },
            last: { phase: 'wine', status: 'failed' },
        };
        expect(next(view({ ...trip, counted: { outraced: 1 } }))).toBe('wine');
        expect(next(view({ ...trip, counted: { outraced: 2 } }))).not.toBe('wine');
        expect(next(view({ level: 72, bank, counted: { outraced: 1 } }))).toBe('wine-kit');
        expect(next(view({ level: 72, bank, counted: { outraced: 2 } }))).not.toBe('wine-kit');
        const counts = plan.phases.find(p => p.name === 'wine')!.counts!;
        expect(counts({ code: 'outraced' } as EndedRun, view())).toEqual(['outraced']);
        expect(counts({ code: 'attacked' } as EndedRun, view())).toEqual([]);
    });

    test('camps the Chaos Temple for wine at 15 dwarf weed short, from level 72', () => {
        const bank = { 'Dwarf weed': 15, 'Vial of water': 9 };
        expect(next(view({ level: 72, bank }))).toBe('wine-kit');
        expect(next(view({ level: 71, bank }))).toBe('restock');
        expect(next(view({ level: 72, bank: { ...bank, 'Dwarf weed': 14 } }))).toBe('restock');
        const held = { 'Law rune': 16, 'Water rune': 1 };
        expect(next(view({ level: 72, bank, held, last: { phase: 'wine-kit' } }))).toBe('wine');
        const wine = plan.phases.find(p => p.name === 'wine')!.params as (v: PlanView) => {
            items: { count: number }[];
        };
        expect(wine(view({ level: 72, bank, held })).items[0]!.count).toBe(15);
        expect(next(view({ level: 72, bank: { ...bank, 'Wine of zamorak': 15 } }))).toBe('batch-wine');
    });

    test('buys vials after the vial kit and fills them', () => {
        expect(next(view({ last: { phase: 'vial-kit' }, held: { Coins: 400 } }))).toBe('buy');
        expect(next(view({ held: { Vial: 12, Coins: 300 } }))).toBe('fill');
    });

    describe('a shelf others emptied', () => {
        const COUNTER = { x: 2899, z: 3427 };
        const guam = { 'Guam leaf': 9, 'Vial of water': 9, 'Pestle and mortar': 1 };

        test('a visit has to bring what the next batch lacks, no less', () => {
            expect(order(view({ bank: guam, held: { Coins: 500 } }))).toMatchObject([
                { item: 'Eye of newt', minCount: 9 },
            ]);
            // the last coins buy what they can
            expect(order(view({ bank: guam, held: { Coins: 60 } }))).toMatchObject([{ minCount: 3 }]);
            const some = view({ bank: { ...guam, 'Eye of newt': 4 }, held: { 'Eye of newt': 2, Coins: 500 } });
            expect(order(some)).toMatchObject([{ item: 'Eye of newt', minCount: 3 }]);
        });

        test('a restart at the counter counts what is held already', () => {
            const back = { at: COUNTER, bank: guam };
            // all nine: nothing to ask for
            expect(next(view({ ...back, held: { Coins: 400, 'Eye of newt': 9 } }))).toBe('stash');
            expect(next(view({ ...back, held: { Coins: 400, 'Eye of newt': 8 } }))).toBe('buy');
            const noVials = { elena: false, at: COUNTER, bank: { 'Ranarr weed': 9, 'Snape grass': 10 } };
            const five = view({ ...noVials, held: { Coins: 400, Vial: 5 } });
            expect(next(five)).toBe('buy');
            expect(order(five).at(-1)).toMatchObject({ item: 'Vial', minCount: 4 });
            expect(next(view({ ...noVials, held: { Coins: 400, Vial: 9 } }))).toBe('fill');
        });

        test('short of it the plan ends by name, and only for want of stock', () => {
            const { counts } = plan.phases.find(p => p.name === 'buy')!;
            const ended = (status: string, soldOut: object[]) =>
                counts!({ status, inventoryDelta: {}, diagnostics: { soldOut } } as unknown as TaskResult, view());
            const lack = { shop: 'Jatix', item: 'Eye of newt', short: 9, each: 20 };
            expect(ended('failed', [lack])).toEqual(['bare-Jatix-Eye of newt']);
            expect(ended('failed', [])).toEqual([]);
            const newtsBare = { 'bare-Jatix-Eye of newt': 1, 'bare-Betty-Eye of newt': 1 };
            const herbs = view({ at: COUNTER, bank: guam, held: { Coins: 400 }, counted: newtsBare });
            expect(next(herbs)).toBe('restock');
            expect(plan.deadEnds!['shelf-short']!(herbs)).toBe(false);
            const noVials = { 'bare-Aemad-Vial of water': 1, 'bare-Jatix-Vial': 1, 'no-razmire': 1 };
            const ranarr = { 'Ranarr weed': 9, 'Snape grass': 9, 'Pestle and mortar': 1 };
            const short = view({ at: COUNTER, bank: ranarr, held: { Coins: 400 }, counted: noVials });
            expect(next(short)).toBe('shelf-short');
            expect(plan.deadEnds!['shelf-short']!(short)).toBe(true);
            expect(beforeSlayer.deadEnds).toEqual(plan.deadEnds!);
        });

        test('back at his counter it asks before it goes to the bank', () => {
            const back = { at: COUNTER, bank: guam, held: { Coins: 400, 'Eye of newt': 2 } };
            expect(next(view(back))).toBe('buy');
            expect(next(view({ ...back, held: { 'Eye of newt': 2 } }))).toBe('stash');
            expect(next(view({ ...back, last: { phase: 'exchange' } }))).toBe('stash');
        });
    });

    test('pays up to 12 for a Vial, whose price rises as the stock runs down', () => {
        const buy = plan.phases.find(p => p.name === 'buy')!.params as (v: PlanView) => {
            buy: { item: string; maxUnitPrice: number }[];
        };
        expect(buy(view({ elena: false })).buy.find(b => b.item === 'Vial')?.maxUnitPrice).toBe(12);
    });

    test('a failed scales run is tried again, and the run teleports out by itself', () => {
        const scales = plan.phases.find(p => p.name === 'scales')!;
        expect([scales.onFail, scales.maxFails]).toEqual(['retry', 3]);
        expect(next(view({ held: kit, last: { phase: 'scales', status: 'failed' } }))).toBe('scales');
        expect((scales.params as (v: PlanView) => { leaveBy: string })(view()).leaveBy).toBe('falador');
    });

    test('a scale kit is no walk in without prayer points', () => {
        expect(next(view({ held: kit, prayerPoints: 0 }))).not.toBe('scales');
    });
});

describe("goutweed-potions: Slayer's drops", () => {
    test('a trip goes on where it stands among the dragons and in the storeroom', () => {
        const kit = { 'Law rune': 1, 'Water rune': 1, 'Dusty key': 1, Swordfish: 4 };
        const under = (s: Setup, eadgar = true) =>
            midTrip({ ...view({ bank: null, ...s }), questDone: id => id !== 'eadgar' || eadgar });
        const trip = { ...kit, 'Blue dragon scale': 3 };
        const room = { at: DRAGON_ROOM, held: trip, magicOn: true };
        expect(under(room)).toBe(true);
        // whatever the bank holds, a trip is finished first
        for (const bank of [{ Kwuarm: 0 }, { Kwuarm: 5000 }])
            expect(leftToSlayer(slayer(view({ ...room, bank }), 1))).toBe(false);
        expect(leftToSlayer(slayer(view({ bank: { Kwuarm: 5000 } }), 1))).toBe(true);
        expect(leftToSlayer(slayer(view(room), 2))).toBe(true);
        // hurt too: the plan casts home at once
        expect(under({ ...room, hp: 40 })).toBe(true);
        expect(next(view({ ...room, bank: null }))).toBe('scales');
        expect(under({ ...room, held: kit })).toBe(true);
        expect(under({ ...room, held: { 'Dusty key': 1 } })).toBe(false);
        expect(under({ ...room, held: { ...trip, 'Law rune': 0 } })).toBe(false);
        expect(under({ at: STOREROOM, held: { Goutweed: 5 } })).toBe(true);
        // the Generals' room is upstairs: a restart there casts home
        expect(under({ at: { x: 2837, z: 10090 }, held: kit })).toBe(false);
        expect(under({ held: trip })).toBe(false);
        // Eadgar's Ruse itself, and Velrak's cell for the key
        expect(under({ at: STOREROOM, held: { Goutweed: 1 } }, false)).toBe(false);
    });

    test("a Slayer pack that holds a scale kit's items is banked, not walked to the dragons", () => {
        const kit = { 'Law rune': 24, 'Water rune': 157, 'Dusty key': 1, Swordfish: 12 };
        expect(next(view({ held: { ...kit, 'Dramen staff': 1, 'Chaos rune': 1 } }))).toBe('stash');
    });

    const near = { level: 98, xp: xpForLevel(99) - 3000 };

    test('White berries, Limpwurt roots and horn dust are brewed when banked', () => {
        const stock = { 'Vial of water': 9 };
        for (const [leaf, drop, batch] of [
            ['Cadantine', 'White berries', 'batch-berries'],
            ['Tarromin', 'Limpwurt root', 'batch-roots'],
            ['Marrentill', 'Unicorn horn dust', 'batch-horn'],
        ] as const) {
            expect(next(view({ bank: { ...stock, [leaf]: 9, [drop]: 9 } }))).toBe(batch);
            // too few for a batch, but enough for 99
            expect(next(view({ ...near, bank: { ...stock, [leaf]: 5, [drop]: 4 } }))).toBe(batch);
        }
    });

    test('a leaf without its drop counts for nothing and is not waited for', () => {
        expect(next(view({ ...near, bank: { Tarromin: 100, Marrentill: 138 } }))).toBe('restock');
    });
});

const before = (setup: Setup) => next(slayer(view(setup), 1));

describe('goutweed-potions: Kwuarm for the Super strength of Slayer', () => {
    test('16 stay banked until Slayer is 99, for the scale trip and the batch alike', () => {
        expect(before({ bank: { Kwuarm: 37 } })).toBe('restock');
        expect(before({ bank: { Kwuarm: 38 } })).toBe('scale-kit');
        const dust = { 'Dragon scale dust': 30, 'Vial of water': 30 };
        expect(before({ bank: { Kwuarm: 24, ...dust } })).toBe('restock');
        expect(before({ bank: { Kwuarm: 25, ...dust } })).toBe('batch-scale');
        expect(next(view({ bank: { Kwuarm: 9, ...dust } }))).toBe('batch-scale');
    });

    test('near 99 they are brewed too', () => {
        const xp = xpForLevel(99) - 3000;
        const bank = { Kwuarm: 2, 'Dragon scale dust': 2, 'Vial of water': 2 };
        expect(before({ level: 98, xp, bank })).toBe('batch-scale');
    });
});

describe('goutweed-potions-slayer: stops where the drops take over', () => {
    const goal = xpForLevel(99) - SLAYER_HERB_XP;

    test('counts the banked leaves, and ends only at the bank with the pack put away', () => {
        const at = { level: 96, xp: goal - 6000 };
        expect(stops(view(at))).toBe(false);
        // two Kwuarm for two Weapon poisons at 3,437 XP
        const bank = { Kwuarm: 2 };
        expect(stops(view({ ...at, bank }))).toBe(true);
        expect(stops(view({ ...at, bank, held: { Herb: 5 } }))).toBe(false);
        expect(stops(view({ ...at, bank, at: DRAGON_ROOM }))).toBe(false);
        expect(stops(view({ ...at, bank: null }))).toBe(false);
    });

    test('its leg stays met away from the bank, and once Slayer has begun', () => {
        expect(leftToSlayer(slayer(view({ level: 97, xp: goal, at: DRAGON_ROOM }), 1))).toBe(true);
        expect(leftToSlayer(slayer(view({ level: 83, xp: goal - 1 }), 1))).toBe(false);
        expect(leftToSlayer(slayer(view({ level: 83, xp: goal - 1 }), 2))).toBe(true);
    });
});

const wearing = (v: PlanView, ...names: string[]) => {
    (v.state as { equipment: unknown }).equipment = names.map(name => ({ name }));
    (v as { worn: unknown }).worn = (n: string) => (names.includes(n) ? 1 : 0);
    return v;
};
const worth = (b: Record<string, number>, diary = true) => xpInHand(view({ bank: b, diary, xp: 0 }));
const cadantines = (cadantine: number) => ({ Cadantine: cadantine, 'Vial of water': 9 });

describe('goutweed-potions: White berries', () => {
    test('cadantine short of 22 waits; 22 at Super defence level takes the food kit', () => {
        expect(next(view({ level: 72, bank: cadantines(21) }))).toBe('restock');
        expect(next(view({ level: 72, bank: cadantines(22) }))).toBe('berry-kit');
        expect(next(view({ level: 65, bank: cadantines(40) }))).toBe('restock');
        expect(next(view({ level: 72, bank: { ...cadantines(22), 'White berries': 22 } }))).toBe('batch-berries');
    });

    test('once finishing, 6 cadantine pay for the trip and count towards 99; 5 do not', () => {
        const xp = xpForLevel(99) - 20_000;
        expect(next(view({ level: 98, xp, bank: cadantines(6) }))).toBe('berry-kit');
        expect(next(view({ level: 98, xp, bank: cadantines(5) }))).toBe('restock');
    });

    test('after the kit goes picking; in the Wilderness picks whatever else is due; out of it walks on to Edgeville', () => {
        const held = { Swordfish: 8 };
        expect(next(view({ level: 72, bank: cadantines(22), held, last: { phase: 'berry-kit' } }))).toBe('berries');
        expect(next(view({ level: 72, at: { x: 3214, z: 3809 }, held, magicOn: true }))).toBe('berries');
        expect(next(view({ level: 72, at: { x: 3101, z: 3519 }, held: { 'White berries': 20 } }))).toBe('berries-out');
        expect(next(view({ level: 72, at: { x: 3094, z: 3494 }, held: { 'White berries': 20 } }))).toBe('stash');
    });

    const picking = plan.phases.find(p => p.name === 'berries')!;
    const params = picking.params as (v: PlanView) => { count: number; atRisk: string[] };
    const SPAWN = { x: 3214, z: 3809 };

    test('picks as many as the cadantine lacks, and once finishing no more than 99 takes', () => {
        const bank = { Cadantine: 16, 'White berries': 3 };
        expect(params(view({ level: 72, bank, held: { 'White berries': 2 } })).count).toBe(13);
        const xp = xpForLevel(99) - 20_000;
        expect(params(view({ level: 98, xp, bank: cadantines(20) })).count).toBe(6);
    });

    test('a restart among the spawns, the bank unseen, fills the pack', () => {
        const held = { 'White berries': 5, Swordfish: 3 };
        expect(params(view({ level: 72, at: SPAWN, bank: null, held })).count).toBe(25);
    });

    test('Slayer gear comes off and is banked before the trip; only the staff and a Law rune go along', () => {
        const bank = cadantines(22);
        expect(next(wearing(view({ level: 72, bank }), 'Staff of air', 'Rune platebody'))).toBe('berry-strip');
        expect(next(view({ level: 72, bank, held: { 'Rune platebody': 1 } }))).toBe('stash');
        const ready = wearing(view({ level: 72, bank }), 'Staff of air');
        expect(next(ready)).toBe('berry-kit');
        expect(params(ready).atRisk).toEqual(['Staff of air', 'Law rune']);
        // already out there: nothing worn may refuse the way out
        const out = wearing(view({ level: 72, at: SPAWN }), 'Staff of air', 'Rune platebody');
        expect(params(out).atRisk).toEqual(['Staff of air', 'Rune platebody', 'Law rune']);
    });

    test('unidentified herbs in the bank are cleaned before the trip is judged', () => {
        expect(next(view({ level: 97, bank: { Herb: 40, ...cadantines(22) } }))).toBe('grimy');
    });

    test('a restart in the Wilderness without prayer points still walks out', () => {
        expect(next(view({ level: 72, at: SPAWN, prayerPoints: 0 }))).toBe('berries');
    });

    test('a trip needs 75 prayer points, or all a lower level has: the altar first', () => {
        const bank = cadantines(22);
        const prayers = (prayerPoints: number, prayerLevel: number) => {
            const v = view({ level: 72, bank, prayerPoints });
            v.state.prayers.prayerLevel = prayerLevel;
            return next(v);
        };
        expect(prayers(26, 99)).toBe('recharge');
        expect(prayers(75, 99)).toBe('berry-kit');
        expect(prayers(42, 43)).toBe('recharge');
        expect(prayers(43, 43)).toBe('berry-kit');
    });

    test('the armour taken off is put back on before the next trolls, a piece at a time', () => {
        const armour = { 'Adamant full helm': 1, 'Mithril platebody': 1 };
        const bare = (s: Setup = {}) => wearing(view({ bank: armour, ...s }), 'Staff of air');
        expect(next(bare())).toBe('rearm-kit');
        // not for a trip that would strip it again
        expect(next(bare({ level: 72, bank: { ...armour, ...cadantines(22) } }))).toBe('berry-kit');
        const kit = bare({ bank: {}, held: armour, last: { phase: 'rearm-kit' } });
        expect(next(kit)).toBe('rearm');
        const rearm = plan.phases.find(p => p.name === 'rearm')!;
        expect((rearm.params as (v: PlanView) => unknown)(kit)).toEqual({ equip: ['^Adamant full helm$'] });
        const half = wearing(
            view({ held: { 'Mithril platebody': 1 }, last: { phase: 'rearm' } }),
            'Staff of air',
            'Adamant full helm',
        );
        expect(next(half)).toBe('rearm');
        expect((rearm.params as (v: PlanView) => unknown)(half)).toEqual({ equip: ['^Mithril platebody$'] });
        // stripped off for the berries it is banked, and better gear stays on
        expect(next(bare({ held: armour, last: { phase: 'berry-strip' } }))).toBe('stash');
        expect(next(wearing(view({ bank: armour }), 'Staff of air', 'Rune platebody'))).toBe('restock');
    });

    test('armour that cannot be worn is banked and left off', () => {
        const armour = { 'Mithril platebody': 1 };
        const rearm = plan.phases.find(p => p.name === 'rearm')!;
        expect(rearm.counts!({ status: 'failed' } as unknown as TaskResult, view())).toEqual(['no-armour']);
        expect(next(view({ held: armour, last: { phase: 'rearm', status: 'failed' } }))).toBe('stash');
        expect(next(view({ bank: armour, counted: { 'no-armour': 1 } }))).toBe('restock');
    });

    test('does without berries after two trips that brought none, before the plan limit ends it', () => {
        const ended = (status: string, got: number) =>
            picking.counts!({ status, inventoryDelta: { 'White berries': got } } as unknown as TaskResult, view());
        expect(ended('failed', 0)).toEqual(['no-berries']);
        expect(ended('failed', 4)).toEqual([]);
        expect(ended('done', 20)).toEqual([]);
        expect(picking.maxFails).toBeGreaterThan(2);
        const bank = cadantines(22);
        expect(next(view({ level: 72, bank, counted: { 'no-berries': 1 } }))).toBe('berry-kit');
        expect(next(view({ level: 72, bank, counted: { 'no-berries': 2 } }))).toBe('restock');
    });
});

describe('goutweed-potions: the Snape grass of Plague City', () => {
    const bank = { 'Ranarr weed': 9, 'Snape grass': 9, 'Vial of water': 9 };
    test('one stays banked until the quest is done, but not when it would cost a trip near 99', () => {
        expect(next(view({ bank, elena: false }))).toBe('restock');
        expect(next(view({ bank: { ...bank, 'Snape grass': 10 }, elena: false }))).toBe('batch-snape');
        expect(next(view({ bank }))).toBe('batch-snape');
        expect(next(view({ bank, elena: false, level: 98, xp: xpForLevel(99) - 1000 }))).toBe('batch-snape');
    });
});

describe('goutweed-potions: Serum 207', () => {
    const bank = { Tarromin: 20, Ashes: 12, 'Vial of water': 20 };
    const SERUM = 'Serum 207 (3)';
    const VARROCK = { x: 3213, z: 3424 };

    test('brews Tarromin with banked Ashes, and only once the diary is read', () => {
        expect(next(view({ bank, diary: true }))).toBe('batch-ashes');
        expect(next(view({ bank }))).toBe('restock');
        expect(next(view({ bank, diary: true, level: 14 }))).toBe('restock');
        const held = { Tarromin: 9, Ashes: 9, 'Vial of water': 9 };
        const brew = plan.phases.find(p => p.name === 'brew')!;
        expect(brew.when!(view({ held, diary: true }))).toBe(true);
        expect(brew.when!(view({ held }))).toBe(false);
    });

    test('counts no Tarromin twice where Limpwurt roots take some, nor any without the Ashes', () => {
        expect(worth(bank)).toBe(12 * 1250);
        expect(worth({ ...bank, 'Limpwurt root': 15 })).toBe(20 * 1250);
        expect(worth({ Tarromin: 20 })).toBe(0);
        expect(worth(bank, false)).toBe(0);
    });

    test('takes the Diary to the Apothecary once a serum is made, and comes home', () => {
        const due = { Diary: 1, [SERUM]: 9 };
        expect(next(view({ bank: due }))).toBe('diary-kit');
        expect(next(view({ bank: { Diary: 1 } }))).toBe('restock');
        const held = { 'Law rune': 2, 'Water rune': 1, 'Fire rune': 1, Diary: 1 };
        expect(next(view({ bank: due, held, last: { phase: 'diary-kit' } }))).toBe('to-varrock');
        expect(next(view({ at: VARROCK, bank: due, held }))).toBe('diary-trade');
        const { Diary: _, ...runes } = held;
        expect(next(view({ at: VARROCK, bank: due, held: runes }))).toBe('diary-home');
    });

    test('gives the trade up after two failures, and banks the Diary again', () => {
        const counted = { 'no-trade': 2 };
        const held = { 'Law rune': 1, 'Water rune': 1, Diary: 1 };
        expect(next(view({ at: VARROCK, held, counted }))).toBe('diary-home');
        expect(next(view({ held, counted }))).toBe('stash');
        expect(next(view({ bank: { Diary: 1, [SERUM]: 9 }, counted }))).toBe('restock');
    });

    test('a restart in Varrock, the bank unseen, still trades', () => {
        const held = { 'Law rune': 1, 'Water rune': 1, Diary: 1 };
        expect(next(view({ at: VARROCK, bank: null, held }))).toBe('diary-trade');
    });
});

const ended = (blades: number, code?: string, status = 'done') =>
    ({
        status,
        reason: '',
        xpGained: {},
        inventoryDelta: blades ? { 'Snape grass': blades } : {},
        ...(code && { code }),
    }) as EndedRun;

const phaseOf = (name: string) => plan.phases.find(p => p.name === name)!;

const counts = (name: string, r: EndedRun, v: PlanView) => phaseOf(name).counts!(r, v);
const paramsOf = (name: string, v: PlanView) =>
    (phaseOf(name).params as (v: PlanView) => { items: { count: number }[]; maxGapTicks: number })(v);

const gapOf = (b: Record<string, number>, level = 70) => paramsOf('grass', view({ bank: b, level })).maxGapTicks;

describe('goutweed-potions: Snape grass others take', () => {
    const GUILD = { x: 2917, z: 3274 };
    const VARROCK = { x: 3213, z: 3424 };
    const APRON = 'Brown apron';
    const leaves = { Avantoe: 10, 'Ranarr weed': 20 };
    /**
     * Plays the plan's choices from the bank until it goes for goutweed again. `outside` and `inside` are the blades each
     * trip gets, nothing past the lists' ends; `restart` drops what a process forgets after every phase.
     */
    const play = (
        o: Setup & { outside: number[]; inside?: number[]; apron?: number; restart?: boolean },
    ): { ran: string[]; bank: Record<string, number>; counted: Record<string, number>; laws: number } => {
        const outside = [...o.outside];
        const inside = [...(o.inside ?? [])];
        const bank: Record<string, number> = { ...SUPPLIES, 'Vial of water': 0, ...o.bank };
        let counted: Record<string, number> = { ...o.counted };
        let held: Record<string, number> = {};
        let worn: string[] = [];
        let at = HOME;
        let last: Setup['last'];
        const ran: string[] = [];
        const give = (item: string, n: number) => void (held[item] = (held[item] ?? 0) + n);
        for (let i = 0; i < 60; i++) {
            const v = view({ ...o, at, bank, held: { ...held }, worn, counted, ...(last && { last }) });
            const name = next(v)!;
            if (['restock', 'to-trollheim', 'ardougne-kit', 'batch-snape'].includes(name))
                return {
                    ran,
                    bank,
                    counted,
                    laws: SUPPLIES['Law rune']! - bank['Law rune']! - (held['Law rune'] ?? 0),
                };
            ran.push(name);
            let r = ended(0);
            const pick = (list: number[]) => {
                const { items } = paramsOf(name, v);
                const n = Math.min(list.shift() ?? 0, items[0]!.count - (held['Snape grass'] ?? 0));
                const full = n === items[0]!.count - (held['Snape grass'] ?? 0);
                if (n) give('Snape grass', n);
                r = ended(n, full ? undefined : 'slow');
            };
            if (name === 'grass') {
                at = SNAPE_SPAWNS;
                pick(outside);
            } else if (name === 'guild-wear') {
                delete held[APRON];
                worn = [APRON];
            } else if (name === 'guild-grass') {
                at = GUILD;
                pick(inside);
            } else if (name === 'to-thessalia') {
                at = VARROCK;
                give('Law rune', -1);
            } else if (name === 'diary-home') {
                at = HOME;
                give('Law rune', -1);
            } else if (name === 'apron') {
                if (o.apron === 0) r = ended(0, undefined, 'failed');
                else {
                    give(APRON, 1);
                    r = { ...r, inventoryDelta: { [APRON]: 1 } };
                }
            } else {
                // a visit to the bank
                at = HOME;
                const params = phaseOf(name).params;
                const p = (typeof params === 'function' ? params(v) : params) as {
                    depositAllExcept: string[];
                    withdraw?: { item: string; count: number }[];
                };
                for (const [item, n] of Object.entries(held))
                    if (!p.depositAllExcept.includes(item)) {
                        bank[item] = (bank[item] ?? 0) + n;
                        delete held[item];
                    }
                for (const w of p.withdraw ?? []) {
                    const n = Math.min(w.count - (held[w.item] ?? 0), bank[w.item] ?? 0);
                    if (n <= 0) continue;
                    bank[w.item]! -= n;
                    give(w.item, n);
                }
            }
            for (const c of phaseOf(name).counts?.(r, v) ?? []) counted[c] = (counted[c] ?? 0) + 1;
            last = { phase: name, status: r.status, ...(r.code && { code: r.code }) };
            if (o.restart) {
                last = undefined;
                counted = Object.fromEntries(Object.entries(counted).filter(([c]) => plan.keptCounts!.includes(c)));
            }
            held = Object.fromEntries(Object.entries(held).filter(([, n]) => n > 0));
        }
        throw new Error(`goes round: ${ran.join(' ')}`);
    };

    test('alone: one trip outside, a full pack, no apron', () => {
        const r = play({ bank: leaves, outside: [28] });
        expect(r.ran).toEqual(['grass-kit', 'grass', 'stash']);
        expect(r.bank['Snape grass']).toBe(28);
        expect(r.counted).toEqual({});
    });

    test('two rivals: the apron after the first poor trip, then outside and on to the Guild', () => {
        const r = play({ bank: leaves, outside: [1, 2], inside: [28] });
        expect(r.ran).toEqual([
            'grass-kit',
            'grass',
            'stash',
            'apron-kit',
            'to-thessalia',
            'apron',
            'diary-home',
            'stash',
            'grass-kit',
            'grass',
            'guild-wear',
            'guild-grass',
            'stash',
        ]);
        expect(r.bank['Snape grass']).toBe(29);
        expect(r.counted).toEqual({ 'poor-grass-late': 1 });
        expect(r.laws).toBe(2);
    });

    test('bare for ever, the Guild taken too: two trips, then goutweed without', () => {
        const r = play({ bank: leaves, outside: [] });
        expect(r.ran.filter(n => n === 'grass')).toHaveLength(2);
        expect(r.ran.filter(n => n === 'guild-grass')).toHaveLength(1);
        expect(r.counted).toEqual({ 'poor-grass-late': 2 });
    });

    test('without the Guild (Crafting, a sold-out apron, coins of the next leg) it is two trips outside', () => {
        for (const o of [{ crafting: 39 }, { apron: 0 }, { keep: 4998 }]) {
            const r = play({ bank: leaves, outside: [], ...o });
            expect(r.ran.filter(n => n === 'grass')).toHaveLength(2);
            expect(r.ran).not.toContain('guild-grass');
            expect(r.counted['poor-grass-late']).toBe(2);
        }
        expect(play({ bank: leaves, outside: [], keep: 4998 }).ran).not.toContain('apron-kit');
    });

    test('few Law runes stay for the trolls: Thessalia is walked to', () => {
        const r = play({ bank: { ...leaves, 'Law rune': 39 }, outside: [], inside: [28] });
        expect(r.ran).toContain('apron');
        expect(r.ran).not.toContain('to-thessalia');
    });

    test('the leg after Slayer looks once more, and no oftener', () => {
        const late = play({ bank: leaves, outside: [], counted: { 'poor-grass': 2 }, crafting: 1 });
        expect(late.ran.filter(n => n === 'grass')).toHaveLength(1);
        const early = play({ bank: leaves, outside: [], counted: { 'poor-grass': 2 }, slayer: 1 });
        expect(early.ran).toEqual([]);
        expect(play({ bank: leaves, outside: [], slayer: 1, crafting: 1 }).counted).toEqual({ 'poor-grass': 2 });
    });

    test('a restart after any phase still comes to an end, the poor trips kept', () => {
        expect(plan.keptCounts).toEqual(['poor-grass', 'poor-grass-late', 'razmire-cured']);
        expect(beforeSlayer.keptCounts).toEqual(plan.keptCounts!);
        const counted = { 'poor-grass-late': 2 };
        expect(next(view({ bank: leaves, counted }))).toBe('restock');
        // among the spawns with some held it goes on, inside the Guild too, and home once it does without
        const held = { 'Snape grass': 4 };
        expect(next(view({ at: SNAPE_SPAWNS, held, bank: null }))).toBe('grass');
        expect(next(view({ at: SNAPE_SPAWNS, held, bank: null, counted }))).toBe('stash');
        const inside = { at: GUILD, held, worn: [APRON], bank: null };
        expect(next(view(inside))).toBe('guild-grass');
        expect(next(view({ ...inside, counted }))).toBe('stash');
        expect(paramsOf('guild-grass', view(inside)).items[0]!.count).toBe(28);
    });

    test('the leaves without grass count for nothing towards 99, those with some do', () => {
        const xp = (b: Record<string, number>, poor: number) =>
            xpInHand(view({ bank: b, counted: { 'poor-grass-late': poor }, xp: 0 }));
        expect(xp(leaves, 1)).toBe(10 * 2812 + 20 * 2187);
        expect(xp(leaves, 2)).toBe(0);
        expect(xp({ ...leaves, 'Snape grass': 4 }, 2)).toBe(4 * 2812);
        expect(xp({ ...leaves, 'Snape grass': 14 }, 2)).toBe(10 * 2812 + 4 * 2187);
        // short of 99 without them the goutweed goes on; what grass there is is brewed once the rest reaches it
        const near = { level: 98, xp: xpForLevel(99) - 20_000, counted: { 'poor-grass-late': 2 } };
        expect(next(view({ ...near, bank: leaves }))).toBe('restock');
        const last = { ...leaves, 'Snape grass': 8, 'Vial of water': 9 };
        expect(next(view({ ...near, bank: last }))).toBe('batch-snape');
    });

    test('a blade is worth what goutweed takes for its potion', () => {
        expect(gapOf({ Avantoe: 27 })).toBe(132);
        expect(gapOf(leaves)).toBe(100);
        expect(gapOf({ 'Ranarr weed': 27 }, 45)).toBe(100);
    });

    test('a trip is poor under five blades when it was given up or failed', () => {
        const v = view({ at: SNAPE_SPAWNS, bank: leaves, last: { phase: 'grass-kit' } });
        expect(counts('grass', ended(4, 'slow'), v)).toEqual(['poor-grass-late']);
        expect(counts('grass', ended(5, 'slow'), v)).toEqual([]);
        expect(counts('grass', ended(2), v)).toEqual([]);
        expect(counts('grass', ended(0, undefined, 'failed'), v)).toEqual(['poor-grass-late']);
        // with the apron along, in the pack or worn, the Guild comes first
        const last = { phase: 'grass-kit' };
        for (const o of [{ held: { [APRON]: 1 } }, { worn: [APRON] }]) {
            expect(counts('grass', ended(1, 'slow'), view({ at: SNAPE_SPAWNS, bank: leaves, last, ...o }))).toEqual([]);
            const shut = view({ at: SNAPE_SPAWNS, bank: leaves, last, crafting: 39, ...o });
            expect(counts('grass', ended(1, 'slow'), shut)).toEqual(['poor-grass-late']);
        }
        // what was got outside counts in the Guild
        const held = { 'Snape grass': 3 };
        const guild = view({ at: GUILD, held, worn: [APRON], bank: leaves, last: { phase: 'guild-wear' } });
        expect(counts('guild-grass', ended(2, 'slow'), guild)).toEqual([]);
        expect(counts('guild-grass', ended(1, 'slow'), guild)).toEqual(['poor-grass-late']);
        expect(phaseOf('grass').maxFails).toBeGreaterThan(2);
    });

    test('the armour is back on before the bank, or fetched from it', () => {
        const last = { phase: 'guild-grass' };
        const body = 'Rune platebody';
        const held = { 'Snape grass': 20, [body]: 1 };
        expect(next(view({ at: GUILD, held, worn: [APRON], bank: leaves, last }))).toBe('apron-off');
        const on = view({ worn: [APRON], bank: { [body]: 1 } });
        expect(next(on)).toBe('rearm-kit');
    });
});

/** The shop of that name in the game's configs, open with its whole stock, which tells how fast a line comes back. */
function shelf(w: World, name: string, lines: Record<number, { name: string; count: number; buyPrice: number }>) {
    const layout = shopLayouts().find(l => l.name === name)!;
    const stock = layout.stock.map(({ id, count }) => ({ id, count, name: `obj ${id}`, buyPrice: 1, ...lines[id] }));
    return w.shop(stock, {}, [...layout.titles.keys()][0]);
}

/** What Aemad's visit meets: a bare shelf, a quote over the plan's limit, or no Aemad in view. */
type Visit = 'bare' | 'dear' | 'absent';
interface Shops {
    aemad: Visit;
    /** On the other shelves; default none. */
    jatixVials?: number;
    jatixNewts?: number;
    bettyNewts?: number;
    razmire?: number;
    /** A counter whose every purchase another player gets first: the shelf shows stock, and nothing arrives. */
    outraced?: string;
    /** This account cured Razmire for good, on record. Else he trades for 200 ticks after its own dose. */
    cured?: boolean;
    /** What he looks like when the bot comes: well by another player's dose. */
    looksWell?: boolean;
    /** So many of the bot's clicks on him come to nothing, as another player's turns him Afflicted first. */
    turned?: number;
    /** So many talks with him are cut off after the first page. */
    cutOff?: number;
    /** So many talks wake him, and another player's click turns him Afflicted again before the next one. */
    undone?: number;
    /** The cast home from him fails each time. */
    noCastHome?: boolean;
    bank?: Record<string, number>;
    mortton?: boolean;
}
/** The stock lines of the four counters: [shop inventory, obj id, name, price]. */
const LINES = {
    Aemad: [['adventurershop', 227, 'Vial of water', 2]],
    Jatix: [
        ['herbloreshop', 221, 'Eye of newt', 3],
        ['herbloreshop', 229, 'Vial', 2],
    ],
    Betty: [['magicshop', 221, 'Eye of newt', 3]],
    'Razmire Keelgan': [['razmiregeneralstore', 227, 'Vial of water', 2]],
} as const;
const COUNTERS = Object.keys(LINES) as (keyof typeof LINES)[];
const MORTTON = { x: 3488, z: 3296 };

/**
 * The bank, the casts and the two shops of a Vial trip as a small world: the shop visits run the real shop task, the
 * other phases are stand-ins that move the bot and its items.
 */
class VialWorld extends TimelineDriver {
    private tick = 1;
    private at = HOME;
    private readonly pack: Record<string, number> = {};
    private readonly stored: Record<string, number> = {
        ...SUPPLIES,
        Coins: 66_000,
        'Ranarr weed': 9,
        'Snape grass': 10,
        'Pestle and mortar': 1,
        'Dusty key': 1,
        Swordfish: 300,
    };
    private bankOpen = false;
    /** Razmire as everyone sees him, the bot's dose, what he says, and what went wrong so far. */
    private well: boolean;
    private dosedTill = -1;
    private page: 'babble' | 'menu' | undefined;
    private turns = 0;
    private cuts = 0;
    private undoes = 0;
    brewed = 0;
    private trading: keyof typeof LINES | undefined;
    private shown: BotWorldState | undefined;
    /** A teleport pays XP, which the plan's rails take for progress. */
    private magicXp = 0;
    private readonly ids: string[] = [];
    readonly ran: string[] = [];
    private readonly stock: Record<string, number>;

    constructor(private readonly shops: Shops) {
        super([world().build()]);
        this.well = shops.looksWell ?? false;
        this.stock = {
            'Aemad/Vial of water': shops.aemad === 'dear' ? 500 : 0,
            'Jatix/Eye of newt': shops.jatixNewts ?? 0,
            'Jatix/Vial': shops.jatixVials ?? 0,
            'Betty/Eye of newt': shops.bettyNewts ?? 0,
            'Razmire Keelgan/Vial of water': shops.razmire ?? 0,
        };
        for (const [item, n] of Object.entries(shops.bank ?? {})) this.stored[item] = n;
    }
    get cured(): boolean {
        return !!this.shops.cured;
    }
    owned(item: string): number {
        return (this.pack[item] ?? 0) + (this.stored[item] ?? 0);
    }

    private idOf(name: string): number {
        // a purchase is known by the shelf's obj
        const sold = Object.values(LINES)
            .flat()
            .find(l => l[2] === name);
        if (sold) return sold[1];
        const at = this.ids.indexOf(name);
        return 40_000 + (at < 0 ? this.ids.push(name) - 1 : at);
    }

    override state(): BotWorldState {
        // the parent asks before this one's fields are there
        if (!this.pack) return super.state();
        if (this.shown?.tick === this.tick) return this.shown;
        let w = world()
            .tick(this.tick)
            .player({ at: this.at })
            .quests({ elena: 'done', ...(this.shops.mortton !== false && { mortton: 'done' as const }) });
        for (const skill of ['Slayer', 'Crafting', 'Attack', 'Strength', 'Ranged', 'Defence', 'Hitpoints'])
            w = w.skill(skill, 99, 0);
        w = w.skill('Magic', 99, this.magicXp);
        w = w.skill('Prayer', 43, xpForLevel(43)).skill('Herblore', 70, xpForLevel(70));
        for (const [name, count] of Object.entries(this.pack)) w = w.inv(name, count, { id: this.idOf(name) });
        w = w.equipment({ name: 'Staff of air', id: this.idOf('Staff of air') });
        for (const [index, npc] of COUNTERS.entries())
            if (npc.startsWith('Razmire')) {
                if (this.at.x !== MORTTON.x) continue;
                w = w.npc(this.well ? npc : 'Afflicted(Razmire)', this.at.x, this.at.z + 1, {
                    index: index + 1,
                    options: ['Talk-to', ...(this.well ? ['Trade-General-Store'] : [])],
                });
            } else if (!(npc === 'Aemad' && this.shops.aemad === 'absent'))
                w = w.npc(npc, this.at.x, this.at.z + 1, { index: index + 1, options: ['Talk-to', 'Trade'] });
        if (this.trading) {
            const lines = LINES[this.trading];
            const dear = this.trading === 'Aemad' && this.shops.aemad === 'dear';
            const stocked = lines.map(([, id, name, price]) => [
                id,
                { name, count: this.stock[`${this.trading}/${name}`]!, buyPrice: dear ? 16 : price },
            ]);
            w = shelf(w, lines[0][0], Object.fromEntries(stocked));
        }
        if (this.bankOpen)
            w = w.bank(Object.entries(this.stored).map(([name, count]) => ({ name, count, id: this.idOf(name) })));
        this.shown = w.build();
        if (this.page)
            this.shown = {
                ...this.shown,
                dialog: {
                    ...this.shown.dialog,
                    isOpen: true,
                    text: this.page === 'babble' ? "Afflicted(Razmire) wot's" : '',
                    options: (this.page === 'babble'
                        ? ['Click here to continue']
                        : ['Can I see the general store please?', 'Can I see the building store please?', 'Ok, thanks.']
                    ).map((text, index) => ({ index, text })),
                },
            };
        return this.shown;
    }

    /** A click on Razmire by the server's rule (razmire_keelgan.rs2). */
    private razmire(op: 'talk' | 'trade' | 'dose'): void {
        if (this.turns++ < (this.shops.turned ?? 0)) return void (this.well = false);
        if (op === 'dose') {
            const n = [1, 2, 3, 4].find(d => this.pack[`Serum 207 (${d})`])!;
            this.move(`Serum 207 (${n})`, 1, this.pack, {});
            const left = n > 1 ? `Serum 207 (${n - 1})` : 'Vial';
            this.pack[left] = (this.pack[left] ?? 0) + 1;
            this.dosedTill = this.tick + 200;
        }
        this.well = !!this.shops.cured || this.tick < this.dosedTill;
        if (this.well && op === 'trade') this.trading = 'Razmire Keelgan';
        else if (this.cuts++ >= (this.shops.cutOff ?? 0)) this.page = this.well ? 'menu' : 'babble';
    }

    override async nextTick(): Promise<BotWorldState> {
        this.tick++;
        return this.state();
    }

    override async send(action: BotAction): Promise<ActionResult> {
        const razmire = COUNTERS.indexOf('Razmire Keelgan') + 1;
        if (action.type === 'useItemOnNpc') this.razmire('dose');
        else if (action.type === 'clickDialogOption') {
            if (this.page === 'menu' && this.undoes++ < (this.shops.undone ?? 0)) this.well = false;
            this.page = undefined;
        } else if (action.type === 'interactNpc' && action.npcIndex === razmire)
            this.razmire(action.optionIndex === 1 ? 'talk' : 'trade');
        else if (action.type === 'interactNpc') this.trading = COUNTERS[action.npcIndex - 1];
        else if (action.type === 'closeShop' || action.type === 'closeModal') this.trading = undefined;
        else if (action.type === 'shopBuy' && this.trading) {
            const { name } = this.state().shop.shopItems.find(l => l.slot === action.slot)!;
            const line = `${this.trading}/${name}`;
            if (this.shops.outraced === this.trading) return { success: true, message: 'ok' };
            const free = 28 - this.state().inventory.length;
            const n = Math.min(action.amount, this.stock[line]!, free);
            this.stock[line]! -= n;
            this.pack[name] = (this.pack[name] ?? 0) + n;
            this.pack.Coins! -= 2 * n;
        }
        this.shown = undefined;
        return { success: true, message: 'ok' };
    }

    private move(item: string, n: number, from: Record<string, number>, to: Record<string, number>): void {
        const moved = Math.min(n, from[item] ?? 0);
        if (moved <= 0) return;
        to[item] = (to[item] ?? 0) + moved;
        from[item]! -= moved;
        if (!from[item]) delete from[item];
    }

    private act(name: string, p: Record<string, unknown>): void {
        if (name === 'to-ardougne' || name === 'from-west') {
            const casts = name === 'to-ardougne' ? 2 : 1;
            for (const rune of ['Law rune', 'Water rune']) this.move(rune, casts, this.pack, {});
            this.magicXp += 1525;
            this.at = name === 'to-ardougne' ? { x: 2614, z: 3293 } : HOME;
            return;
        }
        if (name === 'razmire-cast' || name === 'razmire-home') {
            for (const rune of ['Law rune', 'Water rune', 'Fire rune'])
                if (rune !== (name === 'razmire-cast' ? 'Water rune' : 'Fire rune')) this.move(rune, 1, this.pack, {});
            this.magicXp += 875;
            this.at = name === 'razmire-cast' ? { x: 3213, z: 3424 } : HOME;
            return;
        }
        if (name === 'to-razmire') return void (this.at = MORTTON);
        if (name === 'pour' || name === 'fill') {
            for (const [item, n] of Object.entries(this.pack))
                if (item === 'Vial' || item.endsWith('potion(3)')) {
                    this.pack['Vial of water'] = (this.pack['Vial of water'] ?? 0) + n;
                    delete this.pack[item];
                }
            return;
        }
        if (name === 'brew') {
            for (const [leaf, second, potion] of [
                ['Ranarr weed', 'Snape grass', 'Prayer potion(3)'],
                ['Guam leaf', 'Eye of newt', 'Attack potion(3)'],
                ['Tarromin', 'Ashes', 'Serum 207 (3)'],
            ] as const) {
                const n = Math.min(...[leaf, second, 'Vial of water'].map(i => this.pack[i] ?? 0));
                if (!n) continue;
                for (const i of [leaf, second, 'Vial of water']) this.move(i, n, this.pack, {});
                this.pack[potion] = (this.pack[potion] ?? 0) + n;
                if (leaf !== 'Tarromin') this.brewed += n;
            }
            return;
        }
        const { depositAllExcept: kept = [], withdraw = [] } = p as {
            depositAllExcept?: string[];
            withdraw?: { item: string; count: number; fillTo?: { items: string[] } }[];
        };
        this.at = HOME;
        for (const [item, n] of Object.entries(this.pack))
            if (!kept.includes(item)) this.move(item, n, this.pack, this.stored);
        for (const { item, count, fillTo } of withdraw) {
            const held = (fillTo?.items ?? [item]).reduce((n, i) => n + (this.pack[i] ?? 0), 0);
            this.move(item, count - held, this.stored, this.pack);
        }
        this.bankOpen = true;
    }

    /** A shop phase without its walk, any other with a stand-in for its task given the params the real one would get. */
    standIn(p: Phase): Phase {
        const params = (v: PlanView) => p.task.params.parse(typeof p.params === 'function' ? p.params(v) : p.params);
        if (['aemad', 'buy', 'runes', 'razmire', 'razmire-dose', 'razmire-wake'].includes(p.name)) {
            const real = (v: PlanView) =>
                (typeof p.params === 'function' ? p.params(v) : p.params) as Record<string, unknown>;
            return {
                ...p,
                params: (v: PlanView) => {
                    this.ran.push(p.name);
                    return { ...real(v), at: undefined };
                },
            } as Phase;
        }
        const task = defineTask({
            name: p.task.name,
            description: 'a stand-in',
            params: z.any(),
            steps: [
                {
                    name: 'act',
                    when: () => true,
                    run: function* (this: VialWorld, ctx: { params: unknown }) {
                        yield* ticks(1);
                        this.ran.push(p.name);
                        if (p.name === 'razmire-home' && this.shops.noCastHome) return { fail: 'no-cast' };
                        this.act(p.name, ctx.params as Record<string, unknown>);
                        yield* ticks(1);
                        this.bankOpen = false;
                        yield* ticks(1);
                        return { done: p.name };
                    }.bind(this),
                },
            ],
        });
        return { ...p, task, params, carry: undefined, obtains: undefined, keeps: undefined } as Phase;
    }
}

/** The whole plan on a VialWorld, until it ends by itself. */
async function playVials(
    shops: Visit | Shops,
    {
        until,
        w,
        needs,
        pace,
    }: { until?: (w: VialWorld) => boolean; w?: VialWorld; needs?: boolean; pace?: SimulatePlanOptions['pace'] } = {},
) {
    const driver = w ?? new VialWorld(typeof shops === 'string' ? { aemad: shops } : shops);
    const def: PlanDef = {
        ...plan,
        until: v => plan.until!(v) || (until?.(driver) ?? false),
        requires: undefined,
        ...(!needs && { bankNeeds: undefined }),
        phases: plan.phases.map(p => driver.standIn(p)),
    };
    const kept = driver.cured ? { 'razmire-cured': 1 } : {};
    const record = { kept: () => ({ spots: {}, crowds: {}, counts: kept }), write: () => undefined } as never;
    const { result, runs } = await simulatePlan(def, { driver, waitsOut: true, pace: pace ?? record });
    /** How each visit to Aemad ended. */
    const visits = runs.filter(r => r.phase === 'aemad').map(r => r.result);
    return { ran: driver.ran, result, w: driver, reasons: visits.map(r => r.reason), visits };
}
const lacks = (result: { soldOut?: readonly { item: string; shop: string }[] }) =>
    result.soldOut?.map(l => `${l.item} at ${l.shop}`);
const aemadVisits = (ran: string[]) => ran.filter(n => n === 'aemad').length;

describe('goutweed-potions: a shelf of Aemad that sells no Vials', () => {
    for (const [aemad, what, reason] of [
        ['bare', 'sold out', 'Vial of water is out of stock'],
        ['dear', 'dearer than the limit', 'above maxUnitPrice 15'],
    ] as const)
        test(`${what}: one visit, then Jatix, then Razmire, and the route hears of every shelf`, async () => {
            const { ran, result, reasons, visits } = await playVials({ aemad, cured: true });
            expect(reasons).toEqual([expect.stringContaining(reason)]);
            const { counts: countsOfVisit } = plan.phases.find(p => p.name === 'aemad')!;
            expect(countsOfVisit!(visits[0]!, view())).toEqual(['bare-Aemad-Vial of water']);
            expect(ran.slice(0, 7)).toEqual([
                'stash',
                'ardougne-kit',
                'to-ardougne',
                'aemad',
                'from-west',
                'vial-kit',
                'buy',
            ]);
            expect(aemadVisits(ran)).toBe(1);
            expect(ran.filter(n => n === 'razmire')).toHaveLength(1);
            expect(ran.at(-1)).toBe('shelf-short');
            expect(result.deadEnd).toBe('shelf-short');
            expect(lacks(result)?.toSorted()).toEqual([
                'Eye of newt at Jatix',
                'Vial at Jatix',
                'Vial of water at Aemad',
                'Vial of water at Razmire Keelgan',
            ]);
        });

    test('a visit that never reaches the counter keeps its three tries', async () => {
        const { ran } = await playVials('absent');
        expect(aemadVisits(ran)).toBe(3);
        expect(ran).toContain('buy');
    });

    test('a visit that bought a batch counts nothing, one that got a few of many settles it', () => {
        const aemadCounts = plan.phases.find(p => p.name === 'aemad')!.counts!;
        const lack = { shop: 'Aemad', item: 'Vial of water', short: 9, each: 30 };
        const after = (status: string, got: number, soldOut: object[]) =>
            aemadCounts(
                {
                    status,
                    inventoryDelta: got ? { 'Vial of water': got } : {},
                    diagnostics: { soldOut },
                } as unknown as TaskResult,
                view(),
            );
        expect(after('done', 15, [lack])).toEqual([]);
        expect(after('failed', 15, [lack])).toEqual([]);
        // what comes back, one in 30 ticks, is not stood for
        expect(after('done', 1, [lack])).toEqual(['bare-Aemad-Vial of water']);
        // all but one of three is as good as bare too
        expect(after('done', 2, [{ ...lack, short: 1 }])).toEqual(['bare-Aemad-Vial of water']);
        expect(after('failed', 0, [lack])).toEqual(['bare-Aemad-Vial of water']);
        expect(after('failed', 0, [])).toEqual(['no-aemad']);
    });

    test('after one bare visit no walk back to him, and the gnome grocers are still gone to', () => {
        const counted = { 'bare-Aemad-Vial of water': 1 };
        const west = { at: { x: 2662, z: 3305 }, held: { 'Law rune': 2, 'Water rune': 2, Coins: 5000 } };
        const short = { Harralander: 25, 'Vial of water': 0, 'Pestle and mortar': 1 };
        expect(next(view({ ...west, bank: short, counted, last: { phase: 'ardougne-bank' } }))).toBe('to-gnomes');
        expect(next(view({ ...west, bank: short, counted, last: { phase: 'to-ardougne' } }))).not.toBe('aemad');
        expect(next(view({ bank: short, counted }))).toBe('ardougne-kit');
        // nor home without the chocolate after a visit that failed
        expect(next(view({ ...west, bank: short, last: { phase: 'aemad', status: 'failed' } }))).toBe('to-gnomes');
    });
});

const pourKit = (v: PlanView) =>
    (phaseOf('pour-kit').params as (v: PlanView) => { withdraw: { item: string; count: number }[] })(v).withdraw;
/** What a visit that failed as `how` tells counts. */
const failedVisit = (name: string, v: PlanView, how: Partial<EndedRun>, got = {}) =>
    phaseOf(name).counts!(
        {
            ...ended(0, undefined, 'failed'),
            ...how,
            inventoryDelta: got,
        } as EndedRun,
        v,
    );
/** Leaves without a Vial, and potions a Slayer block to come wants. */
const boosts = (n: number) => ({ 'Ranarr weed': 9, 'Snape grass': 9, 'Weapon poison': 1, 'Super attack(3)': n });
const brewedOnce = (w: VialWorld) => w.brewed > 0;
const count = (ran: string[], name: string) => ran.filter(n => n === name).length;
/** The leg with so many potions to pour and no Vial. */
const potionsLeg = (n: number, counted = {}) =>
    next(view({ bank: { 'Ranarr weed': 9, 'Snape grass': 9, 'Prayer potion(3)': n }, counted }));
/** Aemad's and Jatix's Vials found gone. */
const NONE_BUT_RAZMIRE = { 'bare-Aemad-Vial of water': 1, 'bare-Jatix-Vial': 1 };
/** The leg with 5 Vials and what one serum takes, `left` potions short of 99. */
const serumLeg = (left: number, bank: Record<string, number>) =>
    next(
        view({
            level: 90,
            xp: xpForLevel(99) - left * 1900,
            counted: NONE_BUT_RAZMIRE,
            bank: { 'Ranarr weed': 9, 'Snape grass': 10, 'Vial of water': 5, Tarromin: 1, Ashes: 1, ...bank },
        }),
    );
/** The leg with one Vial of water and what a serum takes. */
const lastVialLeg = (bank: Record<string, number>, counted = {}) =>
    next(
        view({
            counted: { ...NONE_BUT_RAZMIRE, ...counted },
            bank: { 'Ranarr weed': 9, 'Snape grass': 10, 'Vial of water': 1, Tarromin: 1, Ashes: 1, ...bank },
        }),
    );
const home = (w: VialWorld) => w.ran.includes('razmire-home');

describe('goutweed-potions: where the Vials come from', () => {
    const bare = { 'bare-Aemad-Vial of water': 1 };
    const noVials = { 'Ranarr weed': 9, 'Snape grass': 9 };
    const jatixBare = { ...bare, 'bare-Jatix-Vial': 1 };
    const cured = { ...jatixBare, 'razmire-cured': 1 };
    const allBare = { ...cured, 'bare-Razmire Keelgan-Vial of water': 1 };

    test("Aemad first, then the bot's own potions, Jatix, Razmire, and a small load last", () => {
        const some = { ...noVials, 'Prayer potion(3)': 9 };
        expect(next(view({ bank: some }))).toBe('ardougne-kit');
        expect(next(view({ bank: some, counted: bare }))).toBe('pour-kit');
        const few = { ...noVials, 'Prayer potion(3)': 8 };
        expect(next(view({ bank: few, counted: bare }))).toBe('vial-kit');
        expect(next(view({ bank: few, counted: cured }))).toBe('razmire-kit');
        expect(next(view({ bank: few, counted: allBare }))).toBe('pour-kit');
        // what is there is brewed
        expect(next(view({ bank: { ...noVials, 'Vial of water': 2 }, counted: allBare }))).toBe('batch-snape');
        expect(next(view({ bank: noVials, counted: allBare }))).toBe('shelf-short');
    });

    test('Aemad is asked again once his shelf may have filled up, later after each bare visit', () => {
        const two = { ...noVials, 'Vial of water': 2 };
        const at = (o: Setup) => next(view({ bank: two, counted: allBare, ...o }));
        expect(at({ aemadAgo: 899 })).toBe('batch-snape');
        expect(at({ aemadAgo: 900 })).toBe('ardougne-kit');
        const twice = { ...allBare, 'bare-Aemad-Vial of water': 2 };
        expect(at({ aemadAgo: 1799, counted: twice })).toBe('batch-snape');
        expect(at({ aemadAgo: 1800, counted: twice })).toBe('ardougne-kit');
        expect(at({ aemadAgo: 90_000, counted: { ...allBare, 'bare-Aemad-Vial of water': 3 } })).toBe('batch-snape');
        // not with two batches going round, nor with the last Law runes
        expect(at({ aemadAgo: 5000, bank: { ...two, 'Prayer potion(3)': 16 } })).toBe('pour-kit');
        expect(at({ aemadAgo: 5000, bank: { ...two, 'Law rune': 7 } })).toBe('batch-snape');
        // the visit has seen the shelf: home again
        const west = { at: { x: 2662, z: 3305 }, held: { 'Law rune': 2, 'Water rune': 2, Coins: 5000 } };
        expect(at({ ...west, counted: twice, aemadAgo: 5, last: { phase: 'aemad' } })).not.toBe('aemad');
        // the cast there has spent two of the last eight Laws
        const spent = { ...two, 'Law rune': 0 };
        const there = { ...west, held: { ...west.held, 'Law rune': 6 }, bank: spent, last: { phase: 'to-ardougne' } };
        expect(at({ ...there, aemadAgo: 950 })).toBe('aemad');
    });

    test('a batch takes no more leaves than there are Vials', () => {
        const batch = phaseOf('batch-snape').params as (v: PlanView) => { withdraw: { count: number }[] };
        const v = view({ bank: { ...noVials, 'Vial of water': 2 }, counted: allBare });
        expect(batch(v).withdraw.map(w => w.count)).toEqual([2, 2, 2, 2]);
    });

    test('pours only what no later leg wants', () => {
        const bank = {
            ...noVials,
            'Weapon poison': 3,
            'Serum 207 (3)': 9,
            'Antipoison(3)': 9,
            'Super attack(3)': 10,
            'Attack potion(3)': 20,
            'Energy potion(3)': 2,
        };
        const items = (level: number) =>
            Object.fromEntries(pourKit(view({ bank, counted: bare, slayer: level })).map(w => [w.item, w.count]));
        // before the block 17 of the Attack boost stay, the super ones first
        expect(items(1)).toEqual({ 'Energy potion(3)': 2, 'Weapon poison': 2, 'Attack potion(3)': 13 });
        expect(items(99)).toEqual({
            'Energy potion(3)': 2,
            'Weapon poison': 3,
            'Attack potion(3)': 20,
            'Super attack(3)': 10,
        });
        expect(pourKit(view({ bank: { 'Prayer potion(3)': 60 }, counted: bare }))[0]!.count).toBe(28);
    });

    test('a load is poured by the fountain; after a restart potions are banked and empties filled', () => {
        const held = { 'Prayer potion(3)': 28 };
        expect(next(view({ held, last: { phase: 'pour-kit' } }))).toBe('pour');
        expect(next(view({ held }))).toBe('stash');
        expect(next(view({ held: { Vial: 20, 'Vial of water': 8 } }))).toBe('fill');
        const area = (x: number) =>
            (phaseOf('fill').params as (v: PlanView) => { area: { x: number } })(view({ at: { x, z: 3381 } })).area.x;
        expect([area(2949), area(2899)]).toEqual([2949, 2891]);
        expect(phaseOf('pour').counts!(ended(0, undefined, 'failed'), view())).toEqual(['no-pour']);
        // the server took none of the sends: nothing was poured, though no empty Vial is left
        expect(phaseOf('pour').counts!(ended(0), view())).toEqual(['no-pour']);
        const poured = { ...ended(0), inventoryDelta: { 'Prayer potion(3)': -28, 'Vial of water': 28 } } as EndedRun;
        expect(phaseOf('pour').counts!(poured, view())).toEqual([]);
        const twice = { ...bare, 'no-pour': 2 };
        expect(next(view({ bank: { ...noVials, 'Prayer potion(3)': 9 }, counted: twice }))).toBe('vial-kit');
    });

    test('Razmire only for who cured him, with the runes for both casts and coins', () => {
        const at = (o: Setup) => next(view({ counted: cured, ...o, bank: { ...noVials, ...o.bank } }));
        expect(at({})).toBe('razmire-kit');
        // the quest alone is no cure
        expect(at({ counted: jatixBare })).toBe('shelf-short');
        expect(at({ bank: { 'Law rune': 7 } })).toBe('shelf-short');
        expect(at({ bank: { 'Fire rune': 2 } })).toBe('shelf-short');
        expect(at({ counted: { ...cured, 'no-razmire': 1 } })).toBe('shelf-short');
    });

    test('uncured he takes a serum: one held, or one made of a Vial, for a trip that pays', () => {
        const at = (bank: Record<string, number>, o: Setup = {}) =>
            next(view({ counted: jatixBare, ...o, bank: { ...noVials, ...bank } }));
        expect(at({ 'Serum 207 (1)': 1 })).toBe('razmire-kit');
        const five = { 'Vial of water': 5, Tarromin: 49, Ashes: 73 };
        expect(at(five)).toBe('serum-kit');
        expect(at({ ...five, 'Serum 207 (2)': 1 })).toBe('razmire-kit');
        for (const lack of ['Tarromin', 'Ashes']) expect(at({ ...five, [lack]: 0 })).toBe('batch-snape');
        // the serum's own Vial is there only once the potions are poured
        expect(at({ ...five, 'Vial of water': 0, 'Prayer potion(3)': 5 })).toBe('pour-kit');
        // his quest undone, no dose opens the shop
        const undone = view({ counted: jatixBare, bank: { ...noVials, 'Serum 207 (3)': 1 } });
        expect(next({ ...undone, questDone: id => id !== 'mortton' } as PlanView)).toBe('shelf-short');
        const kit = phaseOf('razmire-kit').params as (v: PlanView) => { withdraw: { item: string }[] };
        const doses = { 'Serum 207 (3)': 1, 'Serum 207 (2)': 1 };
        const taken = (counted: Record<string, number>) =>
            kit(view({ counted, bank: doses })).withdraw.map(w => w.item);
        expect(taken(jatixBare)).toContain('Serum 207 (2)');
        expect(taken(jatixBare)).not.toContain('Serum 207 (3)');
        expect(taken(cured)).not.toContain('Serum 207 (2)');
    });

    test('no trip for the last potions: with 5 Vials over 100 of them pay for it', () => {
        const bank = { ...noVials, 'Vial of water': 5, Tarromin: 1, Ashes: 1 };
        const legs = [120, 90].map(left =>
            next(view({ level: 90, xp: xpForLevel(99) - left * 1900, counted: jatixBare, bank })),
        );
        expect(legs).toEqual(['serum-kit', 'batch-snape']);
    });

    test('nor for the few Vials that the coins buy, and the Vial of the serum counts as spent', () => {
        expect(serumLeg(200, { Coins: 500 })).toBe('serum-kit');
        expect(serumLeg(200, { Coins: 15 })).toBe('batch-snape');
        // 12 coins' worth more Vials pay with the serum made, and not with one of them still to go into it
        const three = { Coins: 12 + 3 };
        expect(serumLeg(230, three)).toBe('batch-snape');
        expect(serumLeg(230, { ...three, 'Serum 207 (1)': 1 })).toBe('razmire-kit');
    });

    test('the last Vial is not made into a serum: he may have none, and nothing is left to brew in', () => {
        expect(lastVialLeg({})).not.toBe('serum-kit');
        expect(lastVialLeg({ 'Vial of water': 2 })).toBe('serum-kit');
        expect(lastVialLeg({ 'Prayer potion(3)': 1 })).toBe('serum-kit');
        // a potion that does not pour is no Vial
        expect(lastVialLeg({ 'Prayer potion(3)': 1 }, { 'no-pour': 2 })).not.toBe('serum-kit');
    });

    test('18 Vials go round by themselves: no trip to Aemad, whose shelf is asked with fewer', () => {
        expect([potionsLeg(18), potionsLeg(17)]).toEqual(['pour-kit', 'ardougne-kit']);
        expect(potionsLeg(17, jatixBare)).toBe('pour-kit');
        // none of them poured: he is asked
        expect(potionsLeg(18, { 'no-pour': 2 })).toBe('ardougne-kit');
    });

    test('beside him: the dose first, however he looks; then the shop, or a talk if someone turned him', () => {
        const held = { 'Law rune': 1, 'Water rune': 1, Coins: 500, 'Serum 207 (2)': 1 };
        const at = (phase: string, npc: string, counted = {}, o: Setup = {}) =>
            next(
                view({
                    at: MORTTON,
                    bank: null,
                    worn: ['Staff of air'],
                    held,
                    last: { phase },
                    done: { 'to-razmire': 1 },
                    npcs: [npc],
                    counted,
                    ...o,
                }),
            );
        const [up, ill] = ['Razmire Keelgan', 'Afflicted(Razmire)'];
        const dosed = { 'razmire-dosed-1': 1 };
        for (const npc of [up, ill]) expect(at('to-razmire', npc)).toBe('razmire-dose');
        expect(at('razmire-dose', up, dosed)).toBe('razmire');
        expect(at('razmire-dose', ill, dosed)).toBe('razmire-wake');
        expect(at('razmire-wake', up, dosed)).toBe('razmire');
        expect(at('to-razmire', up, { 'razmire-cured': 1 })).toBe('razmire');
        expect(at('to-razmire', ill, { 'razmire-cured': 1 })).toBe('razmire-wake');
        // tries are used up, the Vials are there, or no dose is held: home
        expect(at('razmire-wake', ill, { ...dosed, 'razmire-miss-1': 3 })).toBe('razmire-home');
        expect(at('razmire', up, dosed)).toBe('razmire-home');
        // the next trip has its own dose to give and its own tries
        const second = { done: { 'to-razmire': 2 } };
        const first = { ...dosed, 'razmire-miss-1': 2 };
        expect(at('to-razmire', up, first, second)).toBe('razmire-dose');
        const now = { ...first, 'razmire-dosed-2': 1 };
        expect(at('razmire-wake', ill, { ...now, 'razmire-miss-2': 2 }, second)).toBe('razmire-wake');
        expect(at('razmire-wake', ill, { ...now, 'razmire-miss-2': 3 }, second)).toBe('razmire-home');
        // an empty Vial, which the last dose leaves, is filled at home
        const last = { held: { ...held, 'Serum 207 (2)': 0, Vial: 1 } };
        expect(at('razmire-dose', up, dosed, last)).toBe('razmire');
        expect(at('razmire', up, dosed, { held: { ...last.held, 'Vial of water': 24 } })).toBe('razmire-home');
        expect(at('to-razmire', up, {}, { held: { ...held, 'Serum 207 (2)': 0 } })).toBe('razmire-home');
        const afterTrip = phaseOf('razmire-home').counts!;
        const run = {} as TaskResult;
        expect(afterTrip(run, view({ held, done: { 'to-razmire': 1 } }))).toEqual(['no-razmire']);
        expect(afterTrip(run, view({ held: { 'Vial of water': 23 }, done: { 'to-razmire': 1 } }))).toEqual([]);
        // the dose went in, though the talk after it was cut off
        const cut = { status: 'failed', inventoryDelta: { 'Serum 207 (2)': -1, 'Serum 207 (1)': 1 } };
        expect(
            phaseOf('razmire-dose').counts!(cut as unknown as TaskResult, view({ done: { 'to-razmire': 1 } })),
        ).toEqual(['razmire-dosed-1', 'razmire-miss-1']);
        // a death took the pack, and the serum with it
        const died = { status: 'failed', inventoryDelta: { 'Serum 207 (2)': -1 }, endedBy: 'interrupt:death' };
        const after = phaseOf('razmire-dose').counts!(died as unknown as TaskResult, view());
        expect(after).toEqual(['razmire-miss-0']);
    });

    test('no coins for him, and what comes first', () => {
        // no coins is a want of coins, not of stock
        const poor = view({ counted: jatixBare, bank: { ...noVials, Coins: 10 } });
        expect(next(poor)).not.toBe('shelf-short');
        // herbs and what they are brewed with first; the plan ends once 99 waits for the Vials alone
        const coinsFor = plan.requires!['Coins for Vials and Eye of newt']!;
        expect([next(poor), coinsFor(poor)]).toEqual(['restock', true]);
        const last = { counted: jatixBare, xp: xpForLevel(99) - 15_000 };
        expect(coinsFor(view({ ...last, bank: { ...noVials, Coins: 10 } }))).toBe(false);
        expect(coinsFor(view({ ...last, bank: { ...noVials, Coins: 10, 'Snape grass': 2 } }))).toBe(true);
        // with potions to pour none are needed
        const own = view({ counted: jatixBare, bank: { ...noVials, Coins: 0, 'Prayer potion(3)': 3 } });
        expect(next(own)).toBe('pour-kit');
        expect(plan.requires!['Coins for Vials and Eye of newt']!(own)).toBe(true);
    });

    test('played: a holy dose an earlier run gave him opens his shop, the quest unfinished', async () => {
        // the count mortton-temple's cure keeps, as a later process reads it from pace.json
        const cure = morttonTemple.phases.find(p => p.name === 'razmire-cure-holy')!;
        const [given] = cure.counts!(ended(0), view());
        expect(morttonTemple.keptCounts).toContain(given!);
        const kept = { spots: {}, crowds: {}, counts: { [given!]: 1 } };
        const { ran, w } = await playVials(
            { aemad: 'bare', mortton: false, cured: true, razmire: 5 },
            { until: brewedOnce, pace: { kept: () => kept, write: () => {} } },
        );
        expect(ran).toContain('razmire');
        expect(w.brewed).toBe(5);
    });

    test('a restart in Varrock or in the swamp goes home', () => {
        const held = { 'Law rune': 1, 'Water rune': 1, Coins: 500 };
        const worn = ['Staff of air'];
        expect(next(view({ at: { x: 3213, z: 3424 }, bank: null, held }))).toBe('diary-home');
        for (const at of [{ x: 3450, z: 3400 }, MORTTON]) {
            expect(next(view({ at, bank: null, worn, held }))).toBe('razmire-home');
            expect(next(view({ at, bank: null, worn, held: { ...held, 'Vial of water': 5 } }))).toBe('razmire-home');
            // without the cast it walks
            expect(next(view({ at, bank: null, held }))).toBe('stash');
            // with the empty Vial of his last dose, and no Law runes
            const empty = { 'Water rune': 1, Coins: 500, Vial: 1 };
            for (const vialsHeld of [0, 24])
                expect(next(view({ at, bank: null, worn, held: { ...empty, 'Vial of water': vialsHeld } }))).toBe(
                    'stash',
                );
        }
    });

    test('Eyes of newt come from Betty once Jatix has none, with Water runes when those are low', () => {
        const bank = { 'Guam leaf': 9, 'Vial of water': 9, 'Pestle and mortar': 1 };
        const counted = { 'bare-Jatix-Eye of newt': 1 };
        expect(next(view({ bank, counted }))).toBe('rune-kit');
        // the last coins still buy one
        expect(next(view({ bank: { ...bank, Coins: 15 }, counted }))).toBe('rune-kit');
        const buys = (o: Setup) =>
            (phaseOf('runes').params as (v: PlanView) => { buy: { item: string; minCount: number }[] })(
                view({ counted, held: { Coins: 1000 }, ...o }),
            ).buy.map(b => [b.item, b.minCount]);
        expect(buys({ bank })).toEqual([['Eye of newt', 9]]);
        expect(buys({ bank: { ...bank, 'Water rune': 5 } })).toEqual([
            ['Water rune', 10],
            ['Eye of newt', 9],
        ]);
        // both bare, or no coins: the leaves wait, and goutweed goes on
        expect(next(view({ bank, counted: { ...counted, 'bare-Betty-Eye of newt': 1 } }))).toBe('restock');
        const poor = view({ bank: { ...bank, Coins: 5 } });
        expect([next(poor), shoppingCoins(poor)]).toEqual(['restock', 100]);
        expect(plan.requires!['Coins for Vials and Eye of newt']!(poor)).toBe(true);
        expect(shoppingCoins(view({ bank: { ...bank, 'Eye of newt': 9 } }))).toBe(0);
        // his Vials are bought all the same
        const empties = order(view({ bank: { 'Pestle and mortar': 1 }, held: { Coins: 500 }, counted, elena: false }));
        expect(empties).toMatchObject([{ item: 'Vial' }]);
    });

    test('played: Jatix fills up what Aemad has not, and the batch is brewed', async () => {
        const { ran, w } = await playVials({ aemad: 'bare', jatixVials: 800 }, { until: brewedOnce });
        expect(ran.slice(-6)).toEqual(['vial-kit', 'buy', 'fill', 'stash', 'batch-snape', 'brew']);
        expect(w.brewed).toBe(9);
    });

    test("played: a shelf that runs out half way through Razmire's sale still brews what it gave", async () => {
        const { ran, w, result } = await playVials({ aemad: 'bare', cured: true, razmire: 5 }, { until: brewedOnce });
        expect(result.status).toBe('done');
        expect(w.brewed).toBe(5);
        expect(ran.filter(n => n === 'razmire')).toHaveLength(1);
    });

    test('played: with every shelf bare a few potions go round until all the leaves are brewed', async () => {
        const bank = { 'Prayer potion(3)': 3, 'Ranarr weed': 9, 'Snape grass': 10 };
        const { w, ran } = await playVials({ aemad: 'bare', bank }, { until: x => x.brewed >= 3 });
        expect(w.brewed).toBe(3);
        expect(ran).toContain('pour');
        expect(ran).not.toContain('shelf-short');
    });

    const FIVE = { 'Vial of water': 5, Tarromin: 49, Ashes: 73 };

    test('played: the quest done, Razmire never cured, 5 Vials: a serum, one trip, a full load', async () => {
        for (const looksWell of [true, false]) {
            const shops: Shops = { aemad: 'bare', looksWell, razmire: 100, bank: FIVE };
            const { ran, w } = await playVials(shops, { until: home });
            expect(ran.slice(ran.indexOf('serum-kit'))).toEqual([
                'serum-kit',
                'brew',
                'stash',
                'razmire-kit',
                'razmire-cast',
                'to-razmire',
                'razmire-dose',
                'razmire',
                'razmire-home',
            ]);
            expect([w.owned('Vial of water'), w.owned('Serum 207 (2)'), w.owned('Tarromin')]).toEqual([4 + 24, 1, 48]);
        }
    });

    test('played: cured for good he sells at once, or after a talk; no serum is made or taken', async () => {
        for (const looksWell of [true, false]) {
            const shops: Shops = { aemad: 'bare', cured: true, looksWell, razmire: 100, bank: FIVE };
            const { ran, w } = await playVials(shops, { until: home });
            expect(count(ran, 'razmire-wake')).toBe(looksWell ? 0 : 1);
            expect([count(ran, 'serum-kit'), count(ran, 'razmire-dose')]).toEqual([0, 0]);
            expect(w.owned('Vial of water')).toBeGreaterThan(5 + 20);
        }
    });

    test('played: turned Afflicted on the click, or a talk cut off once: he sells all the same', async () => {
        for (const fault of [{ turned: 1 }, { cutOff: 1 }])
            for (const isCured of [true, false]) {
                const { ran, w } = await playVials(
                    { aemad: 'bare', looksWell: !fault.cutOff, cured: isCured, razmire: 100, bank: FIVE, ...fault },
                    { until: home },
                );
                expect([fault, isCured, w.owned('Vial of water') > 25]).toEqual([fault, isCured, true]);
                expect(count(ran, 'to-razmire')).toBe(1);
            }
    });

    test("played: the last dose: he sells, and the empty Vial is not walked to a fountain from Mort'ton", async () => {
        const bank = { ...FIVE, 'Serum 207 (1)': 1 };
        const { ran, w } = await playVials({ aemad: 'bare', razmire: 100, bank }, { until: home });
        expect(ran.slice(ran.indexOf('to-razmire'))).toEqual(['to-razmire', 'razmire-dose', 'razmire', 'razmire-home']);
        expect([w.owned('Vial of water'), w.owned('Vial')]).toEqual([5 + 24, 1]);
    });

    test('played: the last dose, and the cast home fails: the bot walks to the bank, and the Vials are brewed', async () => {
        const bank = { ...FIVE, 'Serum 207 (1)': 1 };
        const { ran, w, result } = await playVials(
            { aemad: 'bare', razmire: 100, bank, noCastHome: true },
            { until: brewedOnce },
        );
        expect(ran.slice(ran.indexOf('razmire'))).toEqual(['razmire', 'razmire-home', 'stash', 'batch-snape', 'brew']);
        expect([result.status, w.brewed]).toEqual(['done', 9]);
    });

    test('played: talks that wake him and are undone: he sells after two, and after more the bot goes home', async () => {
        for (const isCured of [true, false])
            for (const [undone, sold] of [
                [2, true],
                [Infinity, false],
            ] as const) {
                // uncured, the first click is the dose, after which he is turned once
                const shops: Shops = { aemad: 'bare', cured: isCured, undone, razmire: 100, bank: FIVE };
                const { ran, w, result } = await playVials(shops, { until: home });
                expect([isCured, undone, result.status, ran.at(-1)]).toEqual([isCured, undone, 'done', 'razmire-home']);
                expect(w.owned('Vial of water') > 20).toBe(sold);
            }
    });

    test('played: he never sells: one trip, a few tries, and the 5 Vials are brewed', async () => {
        for (const isCured of [true, false]) {
            const shops: Shops = { aemad: 'bare', turned: Infinity, cured: isCured, razmire: 100, bank: FIVE };
            const { ran, w } = await playVials(shops, { until: brewedOnce });
            expect(count(ran, 'to-razmire')).toBe(1);
            expect(
                ['razmire', 'razmire-dose', 'razmire-wake'].reduce((n, p) => n + count(ran, p), 0),
            ).toBeLessThanOrEqual(6);
            expect(w.brewed).toBeGreaterThanOrEqual(4);
        }
    });

    test('played: no serum and no record, or his quest not done: no trip, the plan ends for want of stock', async () => {
        const ill = await playVials({ aemad: 'bare', looksWell: true, razmire: 100 });
        expect(ill.ran).not.toContain('to-razmire');
        expect(ill.result.deadEnd).toBe('shelf-short');
        const undone = await playVials({ aemad: 'bare', mortton: false, razmire: 100 });
        expect(undone.ran).not.toContain('razmire-kit');
        expect(undone.result.deadEnd).toBe('shelf-short');
    });

    test("played: Betty's Eyes of newt when Jatix has none", async () => {
        const bank = { 'Guam leaf': 9, 'Ranarr weed': 0, 'Vial of water': 9 };
        const { ran, w } = await playVials({ aemad: 'bare', bettyNewts: 300, bank }, { until: brewedOnce });
        expect(ran.slice(-5)).toEqual(['rune-kit', 'runes', 'stash', 'batch-newt', 'brew']);
        expect(w.brewed).toBe(9);
        const none = await playVials({ aemad: 'bare', bank }, { until: x => x.ran.includes('restock') });
        expect(none.result.status).toBe('done');
        expect(none.ran.filter(n => n === 'buy' || n === 'runes')).toEqual(['buy', 'runes']);
    });

    const guams = { 'Guam leaf': 9, 'Ranarr weed': 0, 'Vial of water': 9 };

    test('played: newts Jatix holds too many of, or others take off his counter, come from Betty', async () => {
        for (const jatix of [{ jatixNewts: 900 }, { jatixNewts: 300, outraced: 'Jatix' }]) {
            const { ran, w } = await playVials(
                { aemad: 'bare', bettyNewts: 300, bank: guams, ...jatix },
                { until: brewedOnce },
            );
            expect([ran.filter(n => n === 'buy').length, w.brewed]).toEqual([1, 9]);
        }
        const none = await playVials(
            { aemad: 'bare', bettyNewts: 300, outraced: 'Betty', bank: guams },
            { until: x => x.ran.includes('restock') },
        );
        expect([none.result.status, none.ran.filter(n => n === 'runes').length]).toEqual(['done', 1]);
    });

    test('a visit others spoiled counts its line as bare at once, one that failed otherwise at the second', () => {
        const newts = view({ bank: { 'Guam leaf': 9, 'Vial of water': 9 } });
        const timedOut = { diagnostics: { timedOut: true } };
        // the last one is told as sold out too, where the shelf was seen empty behind it
        for (const how of [{ code: 'overstocked' }, timedOut, { code: 'sold-out', ...timedOut }]) {
            expect(failedVisit('buy', newts, how)).toEqual(['bare-Jatix-Eye of newt']);
            expect(failedVisit('buy', view({ bank: noVials, counted: bare }), how)).toEqual(['bare-Jatix-Vial']);
            const atBetty = view({
                bank: { 'Guam leaf': 9, 'Vial of water': 9 },
                counted: { 'bare-Jatix-Eye of newt': 1 },
            });
            expect(failedVisit('runes', atBetty, how)).toEqual(['bare-Betty-Eye of newt']);
            // there for Water runes alone
            expect(failedVisit('runes', newts, how)).toEqual([]);
        }
        expect(failedVisit('buy', newts, timedOut, { 'Eye of newt': 20 })).toEqual([]);
        // neither: no shopkeeper, no slot for it, another line of the visit too dear
        for (const how of [{}, { code: 'pack-full' }, { diagnostics: { soldOut: [], ended: 'other' } }])
            expect(failedVisit('buy', newts, how)).toEqual(['missed-Jatix-Eye of newt']);
        const bank = { 'Guam leaf': 9, 'Vial of water': 9, 'Pestle and mortar': 1 };
        expect(next(view({ bank, counted: { 'missed-Jatix-Eye of newt': 1 } }))).toBe('vial-kit');
        expect(next(view({ bank, counted: { 'missed-Jatix-Eye of newt': 2 } }))).toBe('rune-kit');
    });

    test('a poor account pours its own potions, and is not ended for want of coins', async () => {
        const bank = { 'Prayer potion(3)': 9, Coins: 0 };
        const { w, result } = await playVials({ aemad: 'bare', bank }, { until: brewedOnce, needs: true });
        expect([result.status, w.brewed]).toEqual(['done', 9]);
    });

    test('with every shelf bare it ends only when nothing at all can be brewed', () => {
        const newtsBare = { ...allBare, 'bare-Jatix-Eye of newt': 1, 'bare-Betty-Eye of newt': 1 };
        const at = (bank: Record<string, number>, counted: Record<string, number> = newtsBare) =>
            next(view({ bank, counted }));
        // empty Vials in the bank are filled
        expect(at({ ...noVials, Vial: 3 })).toBe('pour-kit');
        expect(pourKit(view({ bank: { ...noVials, Vial: 3 }, counted: allBare }))).toMatchObject([{ item: 'Vial' }]);
        expect(at({ ...noVials, Vial: 3 }, { ...allBare, 'no-pour': 2 })).toBe('pour-kit');
        // the newts there are; without any goutweed goes on, as long as there are Vials
        const eight = { 'Guam leaf': 9, 'Eye of newt': 8, 'Vial of water': 9 };
        expect(at(eight)).toBe('batch-newt');
        expect(at({ ...eight, 'Eye of newt': 0 })).toBe('restock');
        // with a shelf left it is asked first
        expect(at(eight, allBare)).toBe('vial-kit');
        // an unfinished potion has its water
        expect(at({ ...noVials, 'Unfinished potion': 2 })).toBe('batch-snape');
        expect(at({ 'Unfinished potion': 2 }, allBare)).not.toBe('batch-snape');
        const items = (
            phaseOf('batch-snape').params as (v: PlanView) => { withdraw: { item: string; count: number }[] }
        )(view({ bank: { ...noVials, 'Unfinished potion': 2 }, counted: allBare })).withdraw;
        expect(items.map(w => [w.item, w.count])).toEqual([
            ['Unfinished potion', 2],
            ['Vial of water', 2],
            ['Snape grass', 2],
        ]);
        expect(at({ ...noVials, 'Unfinished potion': 2 }, { ...allBare, 'unf-none-snape': 1 })).toBe('shelf-short');
    });

    test('a choice without a Vial stays cheap: each question about the shelves is asked once', () => {
        let reads = 0;
        const v = view({ bank: noVials, counted: allBare, diary: true });
        const bank = v.bank.bind(v);
        next({ ...v, bank: n => (reads++, bank(n)) } as PlanView);
        // 418,280 when the pool was counted for every potion of every group
        expect(reads).toBeLessThan(30_000);
    });

    test('with every shop bare the last Vials go round: no serum is made of them, no boost kept', () => {
        const serum = { Tarromin: 4, Ashes: 4, 'Vial of water': 2 };
        const at = (o: Setup) => next(view({ diary: true, xp: xpForLevel(99) - 1000, ...o }));
        expect(at({ bank: serum, counted: allBare })).not.toBe('batch-ashes');
        expect(at({ bank: { ...serum, 'Vial of water': 27 }, counted: allBare })).toBe('batch-ashes');
        expect(at({ bank: { ...serum, 'Vial of water': 4 } })).toBe('batch-ashes');
        const poured = (n: number) => pourKit(view({ bank: boosts(n), counted: allBare, slayer: 1 }));
        expect(next(view({ bank: boosts(1), counted: allBare, slayer: 1 }))).toBe('pour-kit');
        expect(poured(1).map(w => w.item)).toEqual(['Weapon poison', 'Super attack(3)']);
        // a batch goes round, the rest is kept
        expect(poured(20)).toMatchObject([{ item: 'Super attack(3)', count: 9 }]);
        // while a shop may still sell some they stay
        expect(next(view({ bank: boosts(12), counted: bare, slayer: 1 }))).toBe('vial-kit');
    });

    test('played: banked empty Vials and a few newts are brewed before the plan ends', async () => {
        const empties = await playVials({ aemad: 'bare', bank: { Vial: 4 } }, { until: brewedOnce });
        expect(empties.ran).toContain('fill');
        expect(empties.w.brewed).toBe(4);
        const eight = await playVials({ aemad: 'bare', bank: { ...guams, 'Eye of newt': 8 } }, { until: brewedOnce });
        expect(eight.w.brewed).toBe(8);
    });

    test("Razmire's trip takes the runes of two casts and no stacks", () => {
        const kit = (
            phaseOf('razmire-kit').params as (v: PlanView) => { depositAllExcept: string[]; withdraw: object[] }
        )(view({ counted: cured }));
        expect(kit.depositAllExcept).toEqual([]);
        expect(kit.withdraw).toEqual([
            { item: 'Law rune', count: 2 },
            { item: 'Water rune', count: 1 },
            { item: 'Fire rune', count: 1 },
            { item: 'Coins', count: 500, upTo: true },
        ]);
    });

    const trips: [string, Shops][] = [
        ['to Jatix', { aemad: 'bare', jatixVials: 800 }],
        ['to Razmire', { aemad: 'bare', cured: true, razmire: 100 }],
        ['to Razmire with a serum', { aemad: 'bare', razmire: 100, bank: { 'Serum 207 (3)': 1 } }],
        ['to the fountain', { aemad: 'bare', bank: { 'Prayer potion(3)': 5, Vial: 7 } }],
        ['to Betty', { aemad: 'bare', bettyNewts: 300, bank: guams }],
    ];
    for (const [trip, shops] of trips)
        test(`played: a restart after any phase of the trip ${trip} still gets to the batch`, async () => {
            const whole = await playVials(shops, { until: brewedOnce });
            expect(whole.w.brewed).toBe(9);
            for (let cut = 1; cut < whole.ran.length; cut++) {
                const first = await playVials(shops, { until: w => w.ran.length >= cut });
                const { w } = await playVials(shops, { w: first.w, until: brewedOnce });
                expect([cut, whole.ran[cut - 1], w.brewed]).toEqual([cut, whole.ran[cut - 1], 9]);
            }
        });
});
