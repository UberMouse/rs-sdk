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
import plan, { midTrip, xpInHand } from '../../plans/goutweed-potions';
import beforeSlayer, { leftToSlayer, SLAYER_HERB_XP } from '../../plans/goutweed-potions-slayer';
import { simulatePlan } from '../simulate';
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
}

/** Banked unless a test says otherwise: the supplies the plan's legs ask for. */
const SUPPLIES: Record<string, number> = { 'Law rune': 100, 'Water rune': 100, 'Fire rune': 100, Coins: 5000 };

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
            nearbyNpcs: [],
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
                'Law runes for the trips (3 held or banked; none sold on the way, buy with plan magic-guild-law-air)'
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
                counts!({ status, diagnostics: { soldOut } } as unknown as TaskResult, view());
            const lack = { shop: 'Jatix', item: 'Eye of newt', short: 9, each: 20 };
            expect(ended('failed', [lack])).toEqual(['jatix-short']);
            expect(ended('failed', [])).toEqual([]);
            expect(ended('done', [lack])).toEqual([]);
            const short = view({ at: COUNTER, bank: guam, held: { Coins: 400 }, counted: { 'jatix-short': 1 } });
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

    test('Slayer gear comes off and is banked before the trip; only the staff goes along', () => {
        const bank = cadantines(22);
        expect(next(wearing(view({ level: 72, bank }), 'Staff of air', 'Rune platebody'))).toBe('berry-strip');
        expect(next(view({ level: 72, bank, held: { 'Rune platebody': 1 } }))).toBe('stash');
        const ready = wearing(view({ level: 72, bank }), 'Staff of air');
        expect(next(ready)).toBe('berry-kit');
        expect(params(ready).atRisk).toEqual(['Staff of air']);
        // already out there: nothing worn may refuse the way out
        const out = wearing(view({ level: 72, at: SPAWN }), 'Staff of air', 'Rune platebody');
        expect(params(out).atRisk).toEqual(['Staff of air', 'Rune platebody']);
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
        expect(plan.keptCounts).toEqual(['poor-grass', 'poor-grass-late']);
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

/**
 * The bank, the casts and the two shops of a Vial trip as a small world: the shop visits run the real shop task, the
 * other phases are stand-ins that move the bot and its items. Jatix has nothing left.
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
    private trading: string | undefined;
    private shown: BotWorldState | undefined;
    /** A teleport pays XP, which the plan's rails take for progress. */
    private magicXp = 0;
    private readonly ids: string[] = [];
    readonly ran: string[] = [];

    constructor(private readonly aemad: Visit) {
        super([world().build()]);
    }

    private idOf(name: string): number {
        const at = this.ids.indexOf(name);
        return 40_000 + (at < 0 ? this.ids.push(name) - 1 : at);
    }

    override state(): BotWorldState {
        // the parent asks before this one's fields are there
        if (!this.pack) return super.state();
        if (this.shown?.tick === this.tick) return this.shown;
        let w = world().tick(this.tick).player({ at: this.at }).quests({ elena: 'done' });
        for (const skill of ['Slayer', 'Crafting', 'Defence', 'Hitpoints']) w = w.skill(skill, 99, 0);
        w = w.skill('Magic', 99, this.magicXp);
        w = w.skill('Prayer', 43, xpForLevel(43)).skill('Herblore', 70, xpForLevel(70));
        for (const [name, count] of Object.entries(this.pack)) w = w.inv(name, count, { id: this.idOf(name) });
        w = w.equipment({ name: 'Staff of air', id: this.idOf('Staff of air') });
        for (const [index, npc] of ['Aemad', 'Jatix'].entries())
            if (npc !== 'Aemad' || this.aemad !== 'absent')
                w = w.npc(npc, this.at.x, this.at.z + 1, { index: index + 1, options: ['Talk-to', 'Trade'] });
        // over the plan's limit of 15 only where it is dear: the price is looked at before the shelf
        const vials = this.aemad === 'dear' ? { count: 500, buyPrice: 16 } : { count: 0, buyPrice: 2 };
        if (this.trading === 'Aemad') w = shelf(w, 'adventurershop', { 227: { name: 'Vial of water', ...vials } });
        if (this.trading === 'Jatix')
            w = shelf(w, 'herbloreshop', {
                221: { name: 'Eye of newt', count: 0, buyPrice: 3 },
                229: { name: 'Vial', count: 0, buyPrice: 2 },
            });
        if (this.bankOpen)
            w = w.bank(Object.entries(this.stored).map(([name, count]) => ({ name, count, id: this.idOf(name) })));
        return (this.shown = w.build());
    }

    override async nextTick(): Promise<BotWorldState> {
        this.tick++;
        return this.state();
    }

    override async send(action: BotAction): Promise<ActionResult> {
        if (action.type === 'interactNpc') this.trading = action.npcIndex === 1 ? 'Aemad' : 'Jatix';
        else if (action.type === 'closeShop' || action.type === 'closeModal') this.trading = undefined;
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
        const { depositAllExcept: kept = [], withdraw = [] } = p as {
            depositAllExcept?: string[];
            withdraw?: { item: string; count: number }[];
        };
        this.at = HOME;
        for (const [item, n] of Object.entries(this.pack))
            if (!kept.includes(item)) this.move(item, n, this.pack, this.stored);
        for (const { item, count } of withdraw) this.move(item, count - (this.pack[item] ?? 0), this.stored, this.pack);
        this.bankOpen = true;
    }

    /** A shop phase without its walk, any other with a stand-in for its task given the params the real one would get. */
    standIn(p: Phase): Phase {
        const params = (v: PlanView) => p.task.params.parse(typeof p.params === 'function' ? p.params(v) : p.params);
        if (p.name === 'aemad' || p.name === 'buy') {
            const real = p.params as (v: PlanView) => Record<string, unknown>;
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
async function playVials(aemad: Visit) {
    const w = new VialWorld(aemad);
    const def: PlanDef = { ...plan, requires: undefined, phases: plan.phases.map(p => w.standIn(p)) };
    const { result, runs } = await simulatePlan(def, { driver: w, waitsOut: true });
    /** How each visit to Aemad ended. */
    const reasons = runs.filter(r => r.phase === 'aemad').map(r => r.result.reason);
    return { ran: w.ran, result, reasons, visits: runs.filter(r => r.phase === 'aemad').map(r => r.result) };
}
const aemadVisits = (ran: string[]) => ran.filter(n => n === 'aemad').length;

describe('goutweed-potions: a shelf of Aemad that sells no Vials', () => {
    for (const [aemad, what, reason] of [
        ['bare', 'sold out', 'Vial of water is out of stock'],
        ['dear', 'dearer than the limit', 'above maxUnitPrice 15'],
    ] as const)
        test(`${what}: one visit, then Jatix, and the route hears of both shelves`, async () => {
            const { ran, result, reasons, visits } = await playVials(aemad);
            expect(reasons).toEqual([expect.stringContaining(reason)]);
            const { counts: countsOfVisit } = plan.phases.find(p => p.name === 'aemad')!;
            expect(countsOfVisit!(visits[0]!, view())).toEqual(['aemad-bare']);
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
            expect(result.soldOut?.map(l => `${l.item} at ${l.shop}`)).toEqual([
                'Vial of water at Aemad',
                'Eye of newt at Jatix',
                'Vial at Jatix',
            ]);
        });

    test('a visit that never reaches the counter keeps its three tries', async () => {
        const { ran } = await playVials('absent');
        expect(aemadVisits(ran)).toBe(3);
        expect(ran).toContain('buy');
    });

    test('a visit that bought some counts nothing, however short the shelf', () => {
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
        expect(after('failed', 0, [lack])).toEqual(['aemad-bare']);
        expect(after('failed', 0, [])).toEqual(['no-aemad']);
    });

    test('after one bare visit no walk back to him, and the gnome grocers are still gone to', () => {
        const counted = { 'aemad-bare': 1 };
        const west = { at: { x: 2662, z: 3305 }, held: { 'Law rune': 2, 'Water rune': 2, Coins: 5000 } };
        const short = { Harralander: 25, 'Vial of water': 0, 'Pestle and mortar': 1 };
        expect(next(view({ ...west, bank: short, counted, last: { phase: 'ardougne-bank' } }))).toBe('to-gnomes');
        expect(next(view({ ...west, bank: short, counted, last: { phase: 'to-ardougne' } }))).not.toBe('aemad');
        expect(next(view({ bank: short, counted }))).toBe('ardougne-kit');
    });
});
