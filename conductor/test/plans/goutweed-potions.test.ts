// The goutweed-potions plan's choice of leg from what the bank, the pack and the position hold.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { xpForLevel } from '../../lib/xp';
import plan from '../../plans/goutweed-potions';

const HOME = { x: 2945, z: 3368 };
const DRAGON_ROOM = { x: 2906, z: 9803 };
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
}

/** A view with only what the plan reads. */
function view({
    at = HOME,
    held = {},
    bank = {},
    level = 70,
    xp,
    hp = 99,
    prayerPoints = 40,
    magicOn = false,
    last,
    free,
    attacked = false,
    unf = [],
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
            nearbyPlayers: [],
        },
        inv: (n: string) => held[n] ?? 0,
        bank: (n: string) => (bank === null ? undefined : (bank[n] ?? 0)),
        level: () => level,
        count: () => 0,
        questDone: () => true,
        within: (s: { x: number; z: number; radius?: number }) =>
            Math.max(Math.abs(at.x - s.x), Math.abs(at.z - s.z)) <= (s.radius ?? 0),
        last: last ? { status: 'done', reason: '', ...last } : null,
        lastDone: (...names: string[]) => !!last && (last.status ?? 'done') === 'done' && names.includes(last.phase),
        lastFailed: (...names: string[]) => !!last && last.status === 'failed' && names.includes(last.phase),
    } as unknown as PlanView;
}
const next = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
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
        expect(next(view({ bank: { ...bank, 'Vial of water': 0 } }))).toBe('vial-kit');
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

    test('no prayer points left leaves the scales and carries on', () => {
        expect(next(view({ prayerPoints: 0, bank: { Kwuarm: 22 } }))).toBe('restock');
    });

    test('once the banked herbs reach 99, any shortfall is fetched and any batch brewed', () => {
        const xp = xpForLevel(99) - 2000;
        expect(next(view({ level: 98, xp, bank: { 'Ranarr weed': 2 } }))).toBe('grass-kit');
        expect(next(view({ level: 98, xp, bank: { 'Ranarr weed': 2, 'Snape grass': 1, 'Vial of water': 1 } }))).toBe(
            'batch-snape',
        );
    });

    test('a Harralander counts towards 99 only as far as the banked Chocolate dust brews it', () => {
        const at = { level: 98, xp: xpForLevel(99) - 10_000 };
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

    test('buys vials after the vial kit and fills them', () => {
        expect(next(view({ last: { phase: 'vial-kit' }, held: { Coins: 400 } }))).toBe('buy');
        expect(next(view({ held: { Vial: 12, Coins: 300 } }))).toBe('fill');
    });

    test('a visit buys Vials and tops up to 13 newts; with Vials banked it is for newts alone', () => {
        const buy = plan.phases.find(p => p.name === 'buy')!.params as (v: PlanView) => { buy: unknown[] };
        const items = (bank: Record<string, number>) =>
            (buy(view({ bank: { 'Pestle and mortar': 1, ...bank } })).buy as { item: string; count: number }[]).map(
                b => [b.item, b.count],
            );
        expect(items({})).toEqual([
            ['Eye of newt', 13],
            ['Vial', 13],
        ]);
        expect(items({ 'Eye of newt': 13 })).toEqual([['Vial', 26]]);
        expect(items({ 'Vial of water': 18 })).toEqual([['Eye of newt', 26]]);
    });

    test('pays up to 12 for a Vial, whose price rises as the stock runs down', () => {
        const buy = plan.phases.find(p => p.name === 'buy')!.params as (v: PlanView) => {
            buy: { item: string; maxUnitPrice: number }[];
        };
        expect(buy(view()).buy.find(b => b.item === 'Vial')?.maxUnitPrice).toBe(12);
    });

    test('a failed scales run is tried again, and the run teleports out by itself', () => {
        const scales = plan.phases.find(p => p.name === 'scales')!;
        expect([scales.onFail, scales.maxFails]).toEqual(['retry', 3]);
        expect(next(view({ held: kit, last: { phase: 'scales', status: 'failed' } }))).toBe('scales');
        expect((scales.params as (v: PlanView) => { leaveBy: string })(view()).leaveBy).toBe('falador');
    });

    test('refuses to run with no prayer points only at home, so a restart away from it gets out first', () => {
        const points = plan.requires!['prayer points left (recharge at an altar first)']!;
        expect(points(view({ prayerPoints: 0 }))).toBeFalse();
        expect(points(view({ prayerPoints: 1 }))).toBeTrue();
        expect(points(view({ prayerPoints: 0, at: DRAGON_ROOM }))).toBeTrue();
        const north = view({ prayerPoints: 0, at: { x: 2865, z: 10088 } });
        expect(points(north)).toBeTrue();
        expect(points(view({ prayerPoints: 0, at: { x: 2890, z: 3679 } }))).toBeTrue();
    });

    test('a scale kit is no walk in without prayer points', () => {
        expect(next(view({ held: kit, prayerPoints: 0 }))).not.toBe('scales');
    });
});
