// The banked-herbs Herblore plan: what it does first at a launch beside monsters, how it leaves the dungeon, and when it
// recharges before a scale trip.
import { describe, expect, test } from 'bun:test';
import { prayerIndex } from '../../actions/prayer';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/herblore-from-bank';
import { world } from '../world';

const SLAYER_TOWER = { x: 3418, z: 3571 };
const CORRIDOR = { x: 2925, z: 9820 };
const PEN = { x: 2906, z: 9803 };
const BANK = { x: 2947, z: 3367 };
const RUNES = { 'Law rune': 8, 'Air rune': 24, 'Water rune': 8 };
const KIT = { ...RUNES, Swordfish: 8, 'Dusty key': 1 };
/** Banked stock that leaves only the scale leg to do. */
const SCALING = { Coins: 500, Lantadyme: 100, 'Vial of water': 200 };

interface Opts {
    at?: { x: number; z: number };
    inv?: Record<string, number>;
    bank?: Record<string, number>;
    attacked?: boolean;
    active?: string[];
    points?: number;
    prayerLevel?: number;
    last?: { phase: string; status: 'done' | 'failed' };
}

function view(o: Opts): PlanView {
    const at = o.at ?? BANK;
    const inv = o.inv ?? {};
    let w = world().player({ at, inCombat: !!o.attacked });
    for (const [name, count] of Object.entries(inv)) w = w.inv(name, count, { id: 1 });
    if (o.attacked) w = w.npc('Crawling Hand', at.x + 1, at.z, { attacking: true });
    const state = w.build();
    const activePrayers = Array<boolean>(15).fill(false);
    for (const name of o.active ?? []) activePrayers[prayerIndex(name)!] = true;
    state.prayers = { activePrayers, prayerPoints: o.points ?? 99, prayerLevel: o.prayerLevel ?? 99 };
    return {
        state,
        x: at.x,
        z: at.z,
        free: 14,
        coins: inv.Coins ?? 0,
        inv: (n: string) => inv[n] ?? 0,
        bank: (n: string) => (o.bank ? (o.bank[n] ?? (n === 'Coins' ? undefined : 0)) : undefined),
        level: () => o.prayerLevel ?? 99,
        last: o.last ? { ...o.last, reason: '' } : null,
    } as unknown as PlanView;
}
const first = (v: PlanView) => plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
const params = (name: string, v: PlanView) =>
    (plan.phases.find(p => p.name === name)!.params as (v: PlanView) => object)(v);

const launch: Opts = {
    at: SLAYER_TOWER,
    inv: { ...RUNES, Swordfish: 9 },
    attacked: true,
    active: ['Protect from Melee', 'Ultimate Strength'],
};

describe('herblore-from-bank: launch', () => {
    test('beside a monster with prayers on, it teleports before switching any prayer off', () => {
        expect(first(view(launch))).toBe('teleport-in');
        expect(first(view({ ...launch, last: { phase: 'teleport-in', status: 'failed' } }))).toBe('teleport-in');
    });

    test('once landed, every active prayer goes off and teleport-in is not chosen again', () => {
        const landed = view({
            ...launch,
            at: { x: 2965, z: 3378 },
            last: { phase: 'teleport-in', status: 'done' },
        });
        expect(first(landed)).toBe('pray-off');
        expect(params('pray-off', landed)).toEqual({ off: ['Ultimate Strength', 'Protect from Melee'] });
    });

    test('under attack near Falador still teleports: the bank would refuse to start', () => {
        expect(first(view({ ...launch, at: { x: 2990, z: 3400 } }))).toBe('teleport-in');
    });

    test('after any other phase it never teleports in again', () => {
        const v = view({ ...launch, active: [], last: { phase: 'open', status: 'done' } });
        expect(first(v)).not.toBe('teleport-in');
    });
});

describe('herblore-from-bank: underground', () => {
    const after = { phase: 'scales', status: 'done' } as const;

    test('in the corridor short of food for the trip, it teleports out, or walks without the runes', () => {
        const short = { at: CORRIDOR, bank: SCALING, last: after, inv: { ...KIT, Swordfish: 2 } };
        expect(first(view(short))).toBe('teleport-out');
        expect(first(view({ ...short, inv: { Swordfish: 2 } }))).toBe('walk-out');
    });

    test('in the pen with no food or no prayer points, it leaves', () => {
        const noFood = { at: PEN, bank: SCALING, last: after, inv: { ...RUNES }, active: ['Protect from Magic'] };
        expect(first(view(noFood))).toBe('teleport-out');
        expect(first(view({ at: PEN, bank: SCALING, last: after, inv: KIT, points: 0 }))).toBe('teleport-out');
    });

    test('a restart underground with the bank not yet seen leaves rather than walking to open it', () => {
        expect(first(view({ at: CORRIDOR, inv: {}, last: after }))).toBe('walk-out');
    });
});

describe('herblore-from-bank: recharge', () => {
    const trip = { bank: SCALING, inv: KIT, last: { phase: 'open', status: 'done' } } as const;

    test('short of prayer for a protected stay, it recharges at the altar first', () => {
        expect(first(view({ ...trip, points: 89 }))).toBe('recharge');
        expect(first(view({ ...trip, points: 90 }))).toBe('to-pen');
    });

    test('a Prayer level under 90 recharges only when below full', () => {
        expect(first(view({ ...trip, prayerLevel: 60, points: 60 }))).toBe('to-pen');
        expect(first(view({ ...trip, prayerLevel: 60, points: 59 }))).toBe('recharge');
    });
});
