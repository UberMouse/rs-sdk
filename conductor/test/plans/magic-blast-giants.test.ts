// The magic-blast-giants phase choice: what to cast with the runes held, what to buy, and when to give up.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { prayerActive, prayerIndex } from '../../actions/prayer';
import { leastFood } from '../../lib/food';
import { countItems } from '../../lib/items';
import type { PlanView } from '../../lib/plan';
import type { EndedRun } from '../../lib/task';
import { xpForLevel } from '../../lib/xp';
import { type Fill, type ItemSpec, pattern, toFill } from '../../lib/intents';
import plan, { elementShort, MAGIC_COINS, magicPaid, spellFor } from '../../plans/magic-blast-giants';
import combatTask from '../../tasks/combat';
import { type React, walking } from '../react';
import { simulate, simulatePlan } from '../simulate';
import { world } from '../world';

// 9834 is the dungeon, 3434 the surface by Zaff, 3402 Aubury's counter.
const view = (
    items: Record<string, number>,
    magic: number,
    {
        ran = { 'bank-east': 1 } as Record<string, number>,
        at = { x: 3107, z: 9834 },
        staff = 'Staff of air' as string | null,
        counted = [] as string[],
        combat = 47,
        coins = 10_000,
        protect = false,
    } = {},
): PlanView => {
    const state = {
        player: { combatLevel: combat, worldX: at.x, worldZ: at.z, level: 0 },
        equipment: staff ? [{ name: staff }] : [],
        inventory: Object.entries(items).map(([name, n], slot) => ({ slot, name, count: n, optionsWithIndex: [] })),
        skills: [{ name: 'Magic', experience: xpForLevel(magic), baseLevel: magic, level: magic }],
        prayers: { activePrayers: Array.from({ length: 15 }, (_, i) => protect && i === 14), prayerPoints: 0 },
    };
    return {
        state,
        combatLevel: combat,
        coins,
        inv: (item: ItemSpec) => countItems(state as unknown as BotWorldState, pattern(item)),
        level: () => magic,
        free: 10,
        bank: () => undefined,
        runs: (phase: string) => ran[phase] ?? 0,
        count: (name: string) => counted.filter(c => c === name).length,
        within: (s: { x: number; z: number; radius?: number }) =>
            Math.max(Math.abs(at.x - s.x), Math.abs(at.z - s.z)) <= (s.radius ?? 0),
    } as unknown as PlanView;
};
/** `v` with these in the bank. */
const banking = (v: PlanView, bank: Record<string, number>): PlanView => ({
    ...v,
    bank: item => bank[String(item)] ?? 0,
});
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const phase = (name: string) => plan.phases.find(p => p.name === name)!;
const east = { at: { x: 3200, z: 3434 } };
const counter = { at: { x: 3253, z: 3402 } };
const visited = { ran: { 'bank-east': 1, 'to-giants': 1 } };
const params = (name: string, v: PlanView) =>
    (phase(name).params as (v: PlanView) => Record<string, unknown>)(
        Object.assign(v, { state: { ...v.state, prayers: { prayerPoints: 0 } } }),
    );

const admits = (combat: number) => Object.values(plan.requires!).every(r => r(view({}, 1, { combat })));

const spellWith = (items: Record<string, number>, magic: number, staff?: string) =>
    spellFor(view(items, magic, { staff: staff ?? null }));

const protectAt = (prayer: number, points = prayer) =>
    (phase('cast').params as (v: PlanView) => object)(
        Object.assign(view({ 'Death rune': 9 }, 41), {
            level: () => prayer,
            state: { ...view({}, 41).state, prayers: { prayerPoints: points } },
        }),
    );

const fireShort = (air: number, staff: string | null = null) =>
    elementShort(view({ 'Mind rune': 100, 'Air rune': air }, 13, { staff })).fire;

describe('magic-blast-giants', () => {
    test('the spell is the strongest the runes and level allow, Mind to fall back on', () => {
        const all = { 'Mind rune': 100, 'Chaos rune': 50, 'Death rune': 50, 'Fire rune': 300, 'Air rune': 300 };
        expect(spellWith(all, 1)).toBe('Wind Strike');
        expect(spellWith(all, 13)).toBe('Fire Strike');
        expect(spellWith(all, 35)).toBe('Fire Bolt');
        expect(spellWith(all, 41)).toBe('Wind Blast');
        expect(spellWith({ 'Mind rune': 100, 'Fire rune': 300, 'Air rune': 200 }, 60)).toBe('Fire Strike');
        expect(spellWith({ 'Mind rune': 100, 'Fire rune': 300 }, 60, 'Staff of air')).toBe('Fire Strike');
        expect(spellWith({ 'Mind rune': 100, 'Air rune': 200 }, 60, 'Staff of fire')).toBe('Fire Strike');
        expect(spellWith({ 'Mind rune': 100 }, 60, 'Staff of air')).toBe('Wind Strike');
        expect(spellWith({ 'Chaos rune': 100 }, 20, 'Staff of air')).toBe('Wind Bolt');
        expect(spellWith({ 'Death rune': 100 }, 40, 'Staff of air')).toBeNull();
    });

    test('each spell has its phase, cast with the held staff that suits it', () => {
        const pack = { 'Mind rune': 100, 'Fire rune': 300, Salmon: 8 };
        expect(first(view(pack, 13))).toBe('fire-strike');
        expect(first(view({ 'Death rune': 90, Salmon: 8 }, 41))).toBe('cast');
        expect(first(view({ 'Mind rune': 100, Salmon: 8 }, 1))).toBe('strike');
        expect(params('cast', view({ 'Death rune': 90 }, 41))).toMatchObject({ weapon: 'Staff of air' });
        const both = view({ 'Mind rune': 9, 'Air rune': 30, 'Staff of fire': 1 }, 13);
        expect(params('fire-strike', both)).toMatchObject({ spell: 'Fire Strike', weapon: 'Staff of fire' });
    });

    test('a staff the next spell wants is wielded above ground', () => {
        const pack = { 'Staff of air': 1, 'Mind rune': 100, Salmon: 8 };
        expect(first(view(pack, 1, { ...east, staff: null }))).toBe('wield-staff');
    });

    test('underground a spell that wants the other staff is taken up at once: combat wields it', () => {
        const pack = { 'Mind rune': 100, 'Air rune': 30, 'Staff of fire': 1, Salmon: 8 };
        expect(first(view(pack, 13))).toBe('fire-strike');
    });

    test('a combat phase ends when another spell is the best', () => {
        const pack = { 'Mind rune': 100, 'Fire rune': 300, Salmon: 8 };
        expect(phase('strike').until!(view(pack, 12))).toBe(false);
        expect(phase('strike').until!(view(pack, 13))).toBe(true);
    });

    test('low on food or out of runes underground it leaves the giants', () => {
        expect(first(view({ 'Mind rune': 100, Salmon: 2 }, 1))).toBe('leave-giants');
        expect(first(view({ Salmon: 8 }, 41))).toBe('leave-giants');
        expect(phase('leave-giants').params).toMatchObject({ flee: true, to: { level: 0 } });
    });

    test('once out with runes, low on food it restocks and then goes back', () => {
        const at = { ...visited, at: { x: 3100, z: 3490 } };
        expect(first(view({ 'Death rune': 120 }, 41, at))).toBe('restock');
        expect(first(view({ 'Death rune': 120, Salmon: 8 }, 41, at))).toBe('to-giants');
    });

    test('from Prayer 43 the combat phases flick Protect from Melee, below it they pray nothing', () => {
        expect(protectAt(43)).toMatchObject({ prayers: ['Protect from Melee'], flick: 'Protect from Melee' });
        expect(protectAt(42)).not.toHaveProperty('prayers');
        expect(protectAt(43, 0)).not.toHaveProperty('prayers');
    });

    test('Protect from Melee stays on from one spell to the next and on the way out, and goes off above ground', () => {
        const bolts = { 'Death rune': 100, 'Chaos rune': 100, 'Mind rune': 100, Salmon: 8 };
        expect(first(view(bolts, 20, { protect: true }))).toBe('wind-bolt');
        expect(first(view(bolts, 45, { protect: true }))).toBe('cast');
        expect(first(view(bolts, 66, { protect: true }))).toBe('leave-giants');
        expect(first(view({ ...bolts, Salmon: 1 }, 40, { protect: true }))).toBe('leave-giants');
        expect(first(view({ Salmon: 8 }, 40, { protect: true }))).toBe('leave-giants');
        expect(first(view(bolts, 40, { ...east, protect: true }))).toBe('protect-off');
    });

    test('at 66 it walks out, and the plan is met only once out', () => {
        const pack = { 'Death rune': 60, Salmon: 8 };
        expect(phase('cast').until!(view(pack, 66))).toBe(true);
        expect(first(view(pack, 66))).toBe('leave-giants');
        expect(plan.until!(view(pack, 66))).toBe(false);
        expect(plan.until!(view(pack, 66, east))).toBe(true);
    });

    test('Zaff first, then Aubury: Death, Chaos, Mind, then the elements, whatever is there', () => {
        expect(first(view({ Salmon: 8 }, 1, { ...east, staff: null }))).toBe('zaff');
        const ran = { ran: { 'bank-east': 1, zaff: 1 } };
        expect(first(view({ Salmon: 8 }, 1, { ...east, ...ran }))).toBe('buy-death');
        const order = plan.phases.map(p => p.name);
        expect(order.filter(n => n.startsWith('buy-'))).toEqual([
            'buy-death',
            'buy-chaos',
            'buy-mind',
            'buy-air',
            'buy-fire',
        ]);
        for (const name of order.filter(n => n.startsWith('buy-'))) {
            const [buy] = params(name, view({}, 1)).buy as { minCount: number }[];
            expect(buy!.minCount).toBe(0);
            expect(phase(name).onFail).toBe('continue');
        }
    });

    test('a rare rune over its cap is not asked for again: each ask buys one at that price', () => {
        const counted = phase('buy-death').counts!({ code: 'price-stop' } as unknown as EndedRun, view({}, 1, counter));
        const later = { ...counter, ran: { 'bank-east': 1, zaff: 1, await: 3 }, counted };
        expect(first(view({ Salmon: 8 }, 1, later))).toBe('buy-chaos');
    });

    test('Fire runes are bought only for the casts the air held pays for', () => {
        expect(fireShort(0)).toBe(0);
        expect(fireShort(20)).toBe(30);
        expect(fireShort(0, 'Staff of air')).toBe(300);
    });

    test('a rune is asked for once a round', () => {
        const at = { ...counter, ran: { 'bank-east': 1, zaff: 1 } };
        expect(first(view({ Salmon: 8 }, 1, { ...at, counted: ['buy-death@0'] }))).toBe('buy-chaos');
        const again = { ...counter, ran: { 'bank-east': 1, zaff: 1, 'to-giants': 1 } };
        expect(first(view({ Salmon: 8 }, 1, { ...again, counted: ['buy-death@0'] }))).toBe('buy-death');
    });

    const asked = ['buy-death@0', 'buy-chaos@0', 'buy-mind@0', 'buy-air@0', 'buy-fire@0'];
    const at = { ...counter, ran: { 'bank-east': 1, zaff: 1 }, counted: asked };

    test('too few runes to be worth the walk: it ends at the counter, one round asked', () => {
        expect(first(view({ Salmon: 8 }, 1, at))).toBe('runes-short');
        expect(first(view({ 'Mind rune': 10, Salmon: 8 }, 1, at))).toBe('runes-short');
        expect(first(view({ 'Mind rune': 60, 'Fire rune': 200, Salmon: 8 }, 13, at))).toBe('to-giants');
    });

    test('the runes held count only for the casts their elements and staffs allow', () => {
        const pack = { 'Mind rune': 300, 'Air rune': 3, Salmon: 8 };
        expect(first(view(pack, 13, { ...at, staff: 'Staff of fire' }))).toBe('runes-short');
        expect(first(view({ 'Mind rune': 60, Salmon: 8 }, 13, at))).toBe('runes-short');
    });

    test('a trip is at hand at the counter and food is short: it restocks, though the shelf is still short', () => {
        expect(first(view({ 'Mind rune': 60, 'Fire rune': 200, Salmon: 2 }, 13, at))).toBe('restock');
    });

    test('a rare rune counts only once the Mind casts reach its level', () => {
        const hoard = { 'Death rune': 94, 'Mind rune': 1, Salmon: 8 };
        expect(first(view(hoard, 30, at))).toBe('runes-short');
        expect(first(view(hoard, 41, at))).toBe('to-giants');
        const enough = { 'Death rune': 94, 'Mind rune': 80, 'Fire rune': 240, Salmon: 8 };
        expect(first(view(enough, 30, at))).toBe('to-giants');
    });

    test('a Fire Strike is paid for with the one staff worn: both staffs held do not make it free', () => {
        const pack = { 'Mind rune': 60, 'Staff of fire': 1, 'Air rune': 3, Salmon: 8 };
        expect(plan.deadEnds!['runes-short']!(view(pack, 13, at))).toBe(true);
        expect(plan.deadEnds!['runes-short']!(view({ ...pack, 'Mind rune': 300 }, 13, at))).toBe(false);
    });

    test("it walks only for a trip's worth, else it is at its dead end", () => {
        expect(first(view({ 'Mind rune': 200, Salmon: 8 }, 1, at))).toBe('to-giants');
        for (const n of [1, 10]) {
            const few = view({ 'Mind rune': n, Salmon: 8 }, 1, at);
            expect(first(few)).toBe('runes-short');
            expect(plan.deadEnds!['runes-short']!(few)).toBe(true);
        }
        const none = view({ Salmon: 8 }, 1, at);
        expect(first(none)).toBe('runes-short');
        expect(plan.deadEnds!['runes-short']!(none)).toBe(true);
        expect(plan.deadEnds!['runes-short']!(view({ 'Mind rune': 200 }, 1, at))).toBe(false);
    });

    // mPfVqXgFu, 2026-12-23: Mind, Chaos and Death all bare on the public server, asked for again after every wait there.
    test('a restart at the counter buys before anything else, one round, and ends again when all is bare', () => {
        const back = { ...counter, ran: {}, coins: 16_057 };
        const order = asked.slice(0, 3).map((_, n) => {
            const v = view({ Salmon: 8 }, 1, { ...back, counted: asked.slice(0, n) });
            return first(v);
        });
        expect(order).toEqual(['buy-death', 'buy-chaos', 'buy-mind']);
        expect(first(view({ Salmon: 8 }, 1, { ...back, counted: asked }))).toBe('runes-short');
        expect(first(view({ Salmon: 8 }, 1, { ...back, counted: asked, staff: null }))).toBe('runes-short');
        // what came in while it was away is enough for a trip
        const some = view({ 'Mind rune': 60, 'Fire rune': 200, Salmon: 8 }, 13, { ...back, counted: asked });
        expect(first(some)).toBe('to-giants');
        // without its food, or anywhere else, the bank comes first
        expect(first(view({}, 1, back))).toBe('bank-east');
        expect(first(view({ Salmon: 8 }, 1, { ran: {}, at: { x: 3253, z: 3420 } }))).toBe('bank-east');
    });

    test('a restart with the coins partly spent does not go to make them up again', () => {
        const away = { at: { x: 2660, z: 3300 }, staff: null, coins: 9_000 };
        expect(magicPaid(view({}, 1, { ...counter, staff: null, coins: 9_000 }))).toBe(true);
        expect(magicPaid(view({ 'Mind rune': 3 }, 13, away))).toBe(true);
        expect(magicPaid(view({ 'Mind rune': 240 }, 1, away))).toBe(true);
        // the 15 every new account starts with
        expect(magicPaid(view({ 'Mind rune': 15 }, 1, away))).toBe(false);
        expect(magicPaid(view({}, 1, { ...away, staff: 'Staff of air' }))).toBe(true);
        expect(magicPaid(view({ 'Air rune': 30 }, 1, away))).toBe(false);
        // the coins all in runes, those the bank holds too
        const spent = { ...away, staff: 'Staff of air', coins: 0 };
        const runes = { 'Mind rune': 200, 'Fire rune': 600 };
        expect(magicPaid(view(runes, 30, spent))).toBe(true);
        expect(magicPaid(banking(view({}, 30, { ...spent, staff: null }), { ...runes, 'Staff of air': 1 }))).toBe(true);
    });

    test('a staff kept through a death, or banked, with nothing to cast or to buy it with is not paid', () => {
        const broke = { at: { x: 2660, z: 3300 }, coins: 0 };
        expect(magicPaid(view({}, 30, broke))).toBe(false);
        expect(magicPaid(banking(view({}, 30, { ...broke, staff: null }), { 'Staff of air': 1 }))).toBe(false);
        expect(magicPaid(view({ 'Chaos rune': 1 }, 30, { ...broke, staff: null }))).toBe(false);
        expect(magicPaid(view({ 'Mind rune': 16 }, 1, { ...broke, staff: null }))).toBe(false);
        expect(magicPaid(view({}, 1, { ...counter, staff: null, coins: 0 }))).toBe(false);
        expect(magicPaid(banking(view({}, 30, broke), { Coins: 5_000 }))).toBe(true);
    });

    test('with no coins and no runes it is at its dead end at once', () => {
        expect(first(view({ Salmon: 8 }, 1, { ...at, coins: 0 }))).toBe('runes-short');
    });

    test('a failed visit to Zaff does not end the leg', () => {
        expect(phase('zaff').onFail).toBe('continue');
        expect(phase('zaff').maxFails).toBeGreaterThan(1);
    });

    test('a fight that gives up on a giant is run again, not skipped', () => {
        for (const name of ['strike', 'fire-strike', 'cast']) {
            expect(phase(name).onFail).toBe('retry');
            expect(phase(name).maxFails).toBeGreaterThan(1);
        }
    });

    test('the bank is asked for the coins and the food', () => {
        expect(plan.bankNeeds).toEqual([
            { item: 'Coins', count: MAGIC_COINS, optional: true },
            { item: leastFood(7), count: 4 },
        ]);
    });

    test('other fish make up what the bank is short of, Trout kept for last', () => {
        const fills = (phase('restock').params as { withdraw: Fill[] }).withdraw;
        const takes = (bank: Record<string, number>) =>
            fills.map(f =>
                toFill(f, { held: () => 0, bank: n => bank[n] ?? 0, level: () => 99, questDone: () => true }),
            );
        expect(takes({ Trout: 40, Salmon: 8, Tuna: 30 })[0]).toEqual([
            { item: 'Salmon', count: 8 },
            { item: 'Tuna', count: 8 },
        ]);
        expect(takes({ Trout: 14 })).toEqual([[], [{ item: 'Trout', count: 4 }]]);
    });

    test('it needs combat 23, the least the combat task takes a level-28 giant at', () => {
        expect(admits(22)).toBe(false);
        expect(admits(23)).toBe(true);
    });

    test('few coins go to Mind runes, not the rare ones', () => {
        const ran = { ran: { 'bank-east': 1, zaff: 1 } };
        expect(first(view({ Salmon: 8 }, 1, { ...east, ...ran, coins: 5_000 }))).toBe('buy-mind');
    });

    test('the coins are asked for only until runes or a staff are held', () => {
        expect(plan.needsUnless!(view({ Coins: 9000 }, 1))).toBe(true);
        expect(plan.needsUnless!(view({ Coins: 9000 }, 1, { staff: null }))).toBe(false);
    });
});

describe('magic-blast-giants: a Body talisman a giant drops', () => {
    const AT = { x: 3107, z: 9834 };
    const GIANT = 7;
    const bare = world()
        .player({ at: AT })
        .skill('Magic', 41, xpForLevel(41))
        .equipment({ name: 'Staff of air', id: 1381 })
        .inv('Death rune', 120, { id: 560 })
        .inv('Salmon', 8, { id: 329 });
    const giant = bare.npc('Hill Giant', AT.x + 1, AT.z, { index: GIANT, options: ['Attack'] });

    test('the blast phase picks it up', async () => {
        const r = await simulate(combatTask, {
            params: params('cast', view({ 'Death rune': 120 }, 41)),
            timeline: giant.series(30, (w, i) => {
                // a cast pays its Magic xp as it leaves, then the bot fights the giant until it dies
                const cast = w.skill('Magic', 41, xpForLevel(41) + (i >= 1 ? 100 : 0));
                if (i < 6) return i >= 2 ? cast.fighting(GIANT) : cast;
                const dead = bare.tick(w.build().tick).skill('Magic', 41, xpForLevel(41) + 200);
                return i >= 12
                    ? dead.inv('Body talisman', 1, { id: 1446 })
                    : dead.ground('Body talisman', AT.x + 1, AT.z, 1, { id: 1446 });
            }),
        });
        expect(r.sends).toContain('take Body talisman');
    });
});

/** A click flips the prayer, as on the server. */
const server: React = action => {
    if (action.type !== 'togglePrayer') return undefined;
    const i = action.prayerIndex;
    return s => ({
        ...s,
        prayers: { ...s.prayers, activePrayers: s.prayers.activePrayers.map((v, k) => (k === i ? !v : v)) },
    });
};

describe('magic-blast-giants: out of food in the fight, the prayer on', () => {
    const AT = { x: 3107, z: 9834 };
    const MELEE = prayerIndex('Protect from Melee')!;
    test('the walk out takes the fight at once: nothing waited out and no swing between', async () => {
        const LOW = 20;
        const timeline = world()
            .player({ at: AT, hp: 31, maxHp: 31, combatLevel: 60 })
            .skill('Magic', 45, xpForLevel(45))
            .skill('Prayer', 47)
            .equipment({ name: 'Staff of air', id: 1381 })
            .inv('Death rune', 120, { id: 560 })
            .series(400, (w, i) =>
                w
                    .inv('Salmon', i < LOW ? 8 : 1, { id: 329, options: [{ text: 'Eat', opIndex: 1 }] })
                    .player({ inCombat: i > 0, lastDamageTick: i > 0 ? i : -1 })
                    .npc('Hill giant', AT.x + 1, AT.z, {
                        index: 7,
                        options: ['Attack'],
                        attacking: i > 0,
                        combatLevel: 28,
                    }),
            )
            .map(s => ({
                ...s,
                prayers: { activePrayers: Array.from({ length: 15 }, () => false), prayerPoints: 40, prayerLevel: 47 },
            }));
        const r = await simulatePlan(plan, { timeline, react: walking(server), stops: [{ kind: 'ticks', ticks: 80 }] });
        expect(r.runs.slice(0, 2).map(q => q.phase)).toEqual(['cast', 'leave-giants']);
        const [cast] = r.runs;
        // met on the tick the food is short, and ended without a settle
        expect(cast!.result.reason).toBe('until met');
        expect(JSON.stringify(cast!.events)).toContain('Protect from Melee stays on');
        const starts = r.events.filter(e => e.type === 'phase-start');
        expect(Number(starts[1]!.tick) - LOW).toBeLessThanOrEqual(5);
        const sent = r.driver.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
        const walk = sent.findIndex(a => a.type === 'walkTo');
        const lastCast = sent.findLastIndex(a => a.type === 'spellOnNpc');
        expect(walk).toBeGreaterThan(lastCast);
        expect(sent.filter(a => a.type === 'interactNpc')).toEqual([]);
        // the way out is prayed for, and the plan's end has it off
        expect(sent.slice(0, walk).some(a => a.reason === 'Protect from Melee off')).toBe(false);
        expect(prayerActive(r.driver.state(), MELEE)).toBe(false);
    });
});
