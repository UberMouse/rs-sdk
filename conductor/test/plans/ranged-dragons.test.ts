// The ranged-dragons phase choice: the best bow and arrows held, the bank before Lowe's, no walk back with nothing to shoot.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { type ItemSpec, pattern } from '../../lib/intents';
import { countItems, heldCount } from '../../lib/items';
import type { PlanView } from '../../lib/plan';
import { BLUE_DRAGONS_WAY } from '../../lib/way';
import babies from '../../plans/baby-blues-prayer';
import { fishToLeave } from '../../plans/lib/past-dragons';
import prayer99 from '../../plans/prayer-99';
import plan from '../../plans/ranged-dragons';
import { PRAYERS, prayerIndex } from '../../actions/prayer';
import { consume, type React, walking } from '../react';
import { simulatePlan } from '../simulate';
import { world } from '../world';

interface Held {
    items?: Record<string, number>;
    ranged?: number;
    z?: number;
    runs?: Record<string, number>;
    free?: number;
    last?: string;
    banked?: Record<string, number>;
    /** The bows in `items` are unstrung: no Wield option. */
    unstrung?: boolean;
    hp?: number;
    points?: number;
    prayer?: number;
    max?: number;
    shield?: boolean;
}
const view = ({
    items = {},
    ranged = 80,
    z = 9768,
    runs = {},
    free = 10,
    last,
    unstrung,
    banked = {},
    hp = 60,
    points = 60,
    prayer = 89,
    max = 88,
    shield = false,
}: Held): PlanView => {
    const state = {
        player: { worldX: 2898, worldZ: z, level: 0, hp, maxHp: max, combat: { inCombat: false } },
        prayers: { prayerPoints: points, prayerLevel: prayer, activePrayers: [] },
        equipment: [],
        inventory: Object.entries(items).map(([name, n], slot) => ({
            slot,
            name,
            count: n,
            optionsWithIndex: /bow$/i.test(name) && !unstrung ? [{ text: 'Wield', opIndex: 2 }] : [],
        })),
    };
    const able = { level: (skill: string) => (skill === 'Prayer' ? prayer : ranged), questDone: () => true };
    return {
        ...able,
        state,
        hp: { current: hp, max },
        worn: () => (shield ? 1 : 0),
        inv: (item: ItemSpec) => countItems(state as unknown as BotWorldState, pattern(item, able)),
        held: (item: ItemSpec) => heldCount(state as unknown as BotWorldState, pattern(item, able)),
        bank: (item: ItemSpec) =>
            Object.entries(banked).reduce((n, [name, c]) => n + (pattern(item, able).test(name) ? c : 0), 0),
        runs: (name: string) => runs[name] ?? 0,
        free,
        last: last ? { phase: last, status: 'done', reason: '' } : null,
    } as unknown as PlanView;
};
const phaseNames = (v: PlanView) => plan.phases.filter(p => !p.when || p.when(v)).map(p => p.name);
const FOOD = { Swordfish: 12, 'Dusty key': 1 };

/** The bow and the arrows the fight that applies is given. */
const shoots = (v: PlanView) => {
    expect(phaseNames(v)).toEqual(['fight']);
    const { params } = plan.phases.find(p => p.name === 'fight')!;
    const { weapon, ammo, loot } = (params as (v: PlanView) => { weapon: string; ammo: string; loot: string[] })(v);
    expect(loot).toEqual([ammo]);
    return [weapon, ammo];
};

describe('ranged-dragons: what applies', () => {
    test('the best bow with the best arrows is what fights', () => {
        const items = { ...FOOD, 'Magic shortbow': 1, 'Willow shortbow': 1, 'Iron arrow': 300 };
        expect(shoots(view({ items }))).toEqual(['Magic shortbow', 'Iron arrow']);
        expect(
            shoots(view({ items: { ...FOOD, 'Willow shortbow': 1, 'Steel arrow': 100, 'Iron arrow': 300 } })),
        ).toEqual(['Willow shortbow', 'Steel arrow']);
        // a Shortbow shoots nothing over Iron, whatever else is held
        const plain = { ...FOOD, Shortbow: 1, 'Iron arrow': 300 };
        expect(shoots(view({ items: { ...plain, 'Steel arrow': 100 } }))).toEqual(['Shortbow', 'Iron arrow']);
        expect(phaseNames(view({ items: { ...FOOD, Shortbow: 1, 'Steel arrow': 100 } }))).toEqual(['leave']);
    });

    test("an unstrung bow (the strung one's name, no Wield option) is not a bow held", () => {
        const items = { ...FOOD, 'Magic shortbow': 1, 'Iron arrow': 300 };
        expect(phaseNames(view({ items, unstrung: true }))).not.toContain('fight');
        expect(phaseNames(view({ items }))).toContain('fight');
    });

    test('a bow the Ranged level cannot wield is not named, the next one is', () => {
        const items = { ...FOOD, 'Magic shortbow': 1, 'Willow shortbow': 1, 'Iron arrow': 300 };
        expect(shoots(view({ items, ranged: 49 }))).toEqual(['Willow shortbow', 'Iron arrow']);
    });

    test('the fight flicks no prayer: the loop has no recharge', () => {
        const { params } = plan.phases.find(p => p.name === 'fight')!;
        const v = view({ items: { ...FOOD, 'Magic shortbow': 1, 'Iron arrow': 300 } });
        expect((params as (v: PlanView) => object)(v)).not.toHaveProperty('flick');
    });

    test('with no arrows left underground the bot leaves, and nothing fights', () => {
        expect(phaseNames(view({ items: { ...FOOD, 'Willow shortbow': 1 } }))).toEqual(['leave']);
    });

    test('on the surface the bank is visited first, and Lowe only when it had nothing', () => {
        const top = { z: 3370 };
        expect(phaseNames(view({ ...top, items: { ...FOOD } }))).toEqual(['restock']);
        const afterBank = view({ ...top, items: { ...FOOD }, runs: { restock: 1 } });
        expect(phaseNames(afterBank)).toEqual(['restock', 'lowes']);
        expect(phaseNames(view({ ...top, items: { ...FOOD, 'Magic shortbow': 1 }, runs: { restock: 1 } }))).toContain(
            'lowes-arrows',
        );
    });

    test('with a bow, arrows and food on the surface it walks down, and with no arrows it buys at Lowe again', () => {
        const top = { z: 3370 };
        expect(phaseNames(view({ ...top, items: { ...FOOD, 'Willow shortbow': 1, 'Iron arrow': 300 } }))).toEqual([
            'to-dragons',
        ]);
        // Lowe's buy is no longer once per run (the revision dropped the runs guard, 800 arrows a visit): with a
        // bow and no arrows after a bank visit it applies again, and nothing walks down.
        const none = phaseNames(
            view({
                ...top,
                items: { ...FOOD, 'Willow shortbow': 1 },
                runs: { restock: 3, 'lowes-arrows': 1 },
                last: 'lowes-arrows',
            }),
        );
        expect(none).toEqual(['lowes-arrows']);
    });

    test('a later restock applies after a fight, and none repeats back to back with nothing fetched', () => {
        const top = { z: 3370, items: { ...FOOD, 'Willow shortbow': 1 } };
        expect(phaseNames(view({ ...top, runs: { restock: 4, fight: 4 }, last: 'leave' }))).toContain('restock');
        expect(phaseNames(view({ ...top, runs: { restock: 4 }, last: 'fight' }))).toContain('restock');
        expect(phaseNames(view({ ...top, runs: { restock: 4 }, last: 'restock' }))).not.toContain('restock');
        expect(phaseNames(view({ ...top, runs: { restock: 4, lowes: 1 }, last: 'lowes' }))).not.toContain('restock');
    });

    test('the food eaten ends the fight done, so only one trip of arrows running out counts towards the limit', () => {
        const fight = plan.phases.find(p => p.name === 'fight')!;
        const items = { 'Dusty key': 1, 'Magic shortbow': 1, 'Iron arrow': 300 };
        expect(fight.until!(view({ items: { ...items, Tuna: 4 } }))).toBe(false);
        expect(fight.until!(view({ items: { ...items, Tuna: 3 } }))).toBe(true);
        expect(phaseNames(view({ items }))).toEqual(['leave']);
        expect(fight.maxFails).toBeGreaterThan(6);
    });

    test('a better bow in the bank is fetched from the surface, and changes no fight before', () => {
        const items = { ...FOOD, Shortbow: 1, 'Iron arrow': 300, 'Steel arrow': 300 };
        const banked = { 'Magic shortbow': 1 };
        expect(shoots(view({ items, banked }))).toEqual(['Shortbow', 'Iron arrow']);
        expect(phaseNames(view({ items, banked, z: 3370 }))).toContain('restock');
        expect(phaseNames(view({ items, banked, z: 3370, ranged: 49 }))).not.toContain('restock');
    });

    test('at Ranged 99 no fight applies', () => {
        expect(phaseNames(view({ items: { ...FOOD, 'Magic shortbow': 1, 'Iron arrow': 300 }, ranged: 99 }))).toEqual(
            [],
        );
    });
});

describe('ranged-dragons: the way past the adult dragons', () => {
    const KIT = { 'Dusty key': 1, 'Magic shortbow': 1, 'Iron arrow': 300 };
    test('the fight leaves the fish that bring the eat line to what the way asks for, and one more', () => {
        // 60 under the prayer and 83 without, from 44, at 10 a Tuna and 14 a Swordfish
        expect(fishToLeave(view({ items: { ...KIT, Tuna: 9 } }))).toBe(3);
        expect(fishToLeave(view({ items: { ...KIT, Tuna: 9 }, points: 0 }))).toBe(5);
        expect(fishToLeave(view({ items: { ...KIT, Swordfish: 9 }, points: 0 }))).toBe(4);
        expect(fishToLeave(view({ items: { ...KIT, Trout: 9 }, points: 0 }))).toBeLessThan(8);
    });

    test("it eats before the walk out, on the babies' side only", () => {
        const items = { ...KIT, Tuna: 3 };
        expect(phaseNames(view({ items, hp: 44 }))).toEqual(['eat-up', 'leave']);
        expect(phaseNames(view({ items, hp: 60 }))).toEqual(['leave']);
        expect(phaseNames(view({ items, hp: 60, points: 0 }))).toEqual(['eat-up', 'leave']);
        expect(phaseNames(view({ items, hp: 44, z: 9800 }))).toEqual(['leave']);
        expect(phaseNames(view({ items: KIT, hp: 44 }))).toEqual(['leave']);
    });

    test('short of points it prays at the altar before the walk down, and only then', () => {
        const items = { ...FOOD, 'Magic shortbow': 1, 'Iron arrow': 300 };
        expect(phaseNames(view({ items, z: 3370, points: 11 }))).toEqual(['recharge', 'to-dragons']);
        expect(phaseNames(view({ items, z: 3370, points: 12 }))).toEqual(['to-dragons']);
        expect(phaseNames(view({ items: { ...FOOD }, z: 3370, points: 0 }))).not.toContain('recharge');
    });

    test('every plan that trains on the babies prays past the adults', () => {
        for (const p of [plan, prayer99, babies]) {
            // a failed walk out is tried again, not the plan's end among the adults
            expect(p.phases.find(q => q.name === 'leave')).toMatchObject({ onFail: 'retry', maxFails: 20 });
            expect(p.ways).toEqual([BLUE_DRAGONS_WAY]);
            expect(p.phases.findIndex(q => q.name === 'eat-up')).toBe(p.phases.findIndex(q => q.name === 'leave') - 1);
        }
    });

    test('a failed altar visit is tried again', () => {
        expect(plan.phases.find(p => p.name === 'recharge')).toMatchObject({ onFail: 'retry', maxFails: 4 });
    });

    test('the plans without an altar visit do not go in short of points, and leave while the way out can be prayed', () => {
        const items = { ...FOOD };
        for (const p of [prayer99, babies]) {
            const enters = Object.entries(p.requires!).find(([name]) => /prayer points/.test(name))![1];
            const top = (more: Held) => enters(view({ items, z: 3370, ...more }));
            expect(top({ points: 11 })).toBe(false);
            expect(top({ points: 12 })).toBe(true);
            expect(top({ points: 36, prayer: 36 })).toBe(false);
            expect(top({ points: 0, shield: true })).toBe(true);
            expect(enters(view({ items, points: 0 }))).toBe(true);
            const names = (points: number) =>
                p.phases.filter(q => q.when!(view({ items, points, prayer: 60 }))).map(q => q.name);
            expect(names(6).some(n => n.startsWith('fight-'))).toBe(true);
            expect(names(6)).not.toContain('leave');
            // the last count lib/way.ts still prays at
            expect(names(5)).toContain('leave');
            expect(names(5).some(n => n.startsWith('fight-'))).toBe(false);
        }
    });
});

/** Where the fight ends, and the way out from there past the three adults to the gate. */
const ROOM = { x: 2898, z: 9766 };
const PAST_THEM = [
    { x: 2893, z: 9788 },
    { x: 2907, z: 9796 },
    { x: 2923, z: 9803 },
];
const MAGIC = prayerIndex('Protect from Magic')!;
/** The most a breath does (dragon.rs2 `dragon_fire`). */
const BREATH = { bare: 50, prayed: 10 };
const FULL = 88;

interface WalkOut {
    hp: number;
    tuna: number;
    points: number;
    /** Ticks inside the stretch in which a breath lands. */
    breaths: number[];
}
/** The walk out, up to the gate (none is scripted), of a bot the fight has just left with that, and the Hitpoints it is down to at the lowest (0 or less: dead). */
const walkOut = async ({ hp, tuna, points, breaths }: WalkOut) => {
    const { zone } = BLUE_DRAGONS_WAY;
    let low = hp;
    let prayed = false;
    let burnt = 0;
    let inside = 0;
    let seen = -1;
    let walk = 0;
    const other: React = (a, s) => {
        if (a.type === 'togglePrayer') {
            if (a.prayerIndex === MAGIC) prayed = !prayed;
            return st => {
                const activePrayers = st.prayers.activePrayers.map((on, n) => (n === a.prayerIndex ? !on : on));
                return { ...st, prayers: { ...st.prayers, activePrayers } };
            };
        }
        const eaten = consume(a, s);
        return (
            eaten &&
            (st => {
                const now = eaten(st);
                return now === st
                    ? st
                    : world(now)
                          .player({ hp: Math.min(FULL, now.player!.hp + 10) })
                          .build();
            })
        );
    };
    const steps = walking(other, undefined, (_to, at) => PAST_THEM.filter(t => t.x > at.x || t.z > at.z));
    const react: React = (a, s) => {
        const effect = steps(a, s);
        if (a.type !== 'walkTo' || !effect) return effect;
        const mine = ++walk;
        return st => {
            const next = effect(st);
            if (mine !== walk || next === st) return next;
            const p = next.player!;
            const among =
                p.worldX >= zone.minX && p.worldX <= zone.maxX && p.worldZ >= zone.minZ && p.worldZ <= zone.maxZ;
            if (among && st.tick !== seen && breaths.includes(++inside)) burnt += prayed ? BREATH.prayed : BREATH.bare;
            seen = st.tick;
            low = Math.min(low, p.hp - burnt);
            return world(next)
                .player({ hp: p.hp - burnt })
                .build();
        };
    };
    const timeline = world()
        .player({ at: ROOM, hp, maxHp: FULL, combatLevel: 110 })
        .skill('Ranged', 80)
        .skill('Prayer', 89)
        .inv('Dusty key', 1, { id: 1590 })
        .inv('Tuna', tuna, { id: 361, options: [{ text: 'Eat', opIndex: 1 }] })
        .series(120, w => w)
        .map(s => ({
            ...s,
            prayers: { activePrayers: PRAYERS.map(() => false), prayerPoints: points, prayerLevel: 89 },
        }));
    const r = await simulatePlan(plan, { timeline, react, stops: [{ kind: 'ticks', ticks: 70 }] });
    return { low, inside, ran: r.runs.slice(0, 2).map(q => q.phase) };
};

describe('ranged-dragons: the largest breaths on the walk out', () => {
    /** One each time a dragon can swing, the whole pass long. */
    const EVERY_SWING = [2, 6, 10, 14];
    test('under the prayer, from the eat line with the fish the fight leaves, all of them are lived through', async () => {
        const r = await walkOut({ hp: 44, tuna: 3, points: 60, breaths: EVERY_SWING });
        expect(r.ran).toEqual(['eat-up', 'leave']);
        expect(r.inside).toBeGreaterThan(14);
        expect(r.low).toBeGreaterThanOrEqual(20);
    });

    test('with no points left, one of 50 is', async () => {
        const r = await walkOut({ hp: 44, tuna: 5, points: 0, breaths: [6] });
        expect(r.ran).toEqual(['eat-up', 'leave']);
        expect(r.low).toBeGreaterThanOrEqual(30);
    });

    test('what the fight used to leave, the eat line and no fish, dies of that one', async () => {
        const r = await walkOut({ hp: 44, tuna: 0, points: 0, breaths: [6] });
        expect(r.low).toBeLessThanOrEqual(0);
    });
});

describe('ranged-dragons: the fight ends on the bite that leaves no more fish than the way out asks for', () => {
    test('with the baby still on the bot it eats up all the same before it walks', async () => {
        const [SHORT, OVER] = [12, 20];
        const timeline = world()
            .player({ at: ROOM, hp: 50, maxHp: FULL, combatLevel: 110 })
            .skill('Ranged', 80)
            .skill('Prayer', 89)
            .skill('Slayer', 80)
            .skill('Attack', 80)
            .skill('Strength', 80)
            .skill('Defence', 80)
            .skill('Magic', 80)
            .skill('Hitpoints', FULL)
            .inv('Dusty key', 1, { id: 1590 })
            .equipment({ name: 'Magic shortbow', id: 861 }, { name: 'Iron arrow', id: 884, count: 300 })
            .series(160, (w, i) => {
                const on = i > 0 && i < OVER;
                return w
                    .inv('Tuna', i < SHORT ? 4 : 3, { id: 361, options: [{ text: 'Eat', opIndex: 1 }] })
                    .player({ inCombat: on, lastDamageTick: on ? i : -1 })
                    .npc('Baby blue dragon', ROOM.x + 1, ROOM.z, {
                        index: 7,
                        options: ['Attack'],
                        attacking: on,
                        combatLevel: 48,
                    });
            })
            .map(s => ({
                ...s,
                prayers: { activePrayers: PRAYERS.map(() => false), prayerPoints: 60, prayerLevel: 89 },
            }));
        const r = await simulatePlan(plan, { timeline, react: walking(), stops: [{ kind: 'ticks', ticks: 60 }] });
        expect(r.runs.slice(0, 2).map(q => q.phase)).toEqual(['fight', 'eat-up']);
        expect(r.runs[0]!.result.reason).toStartWith('until met; fight settled');
    });
});
