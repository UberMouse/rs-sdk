// The dangerous ways of a plan (lib/way.ts): the prayer goes on in the stretch and off behind it, the bot eats up before it
// without stopping, and stops to eat only at its gate.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import type { BotWorldState } from '../../../sdk/types';
import { collisionPaths } from '../../actions/paths';
import { prayerActive, PRAYERS, prayerIndex } from '../../actions/prayer';
import { send as sendOp, ticks } from '../../core/op';
import { chebyshev } from '../../lib/connectors';
import { executeTask } from '../../lib/engine';
import type { OwedPrayer } from '../../lib/owed-prayers';
import type { Box } from '../../lib/shunned';
import { defineTask } from '../../lib/task';
import {
    BLACK_DRAGONS_WAY,
    BLUE_DRAGONS_WAY as WAY,
    ICE_PLATEAU_WAY,
    THROWER_TROLLS_WAY,
    topUpFood,
    type Way,
    wayHp,
    wayPrayerAt,
    wayProtected,
    wayShort,
} from '../../lib/way';
import { TimelineDriver } from '../../core/drivers/timeline';
import { consume, type React } from '../react';
import { world } from '../world';

const MAGIC = prayerIndex('Protect from Magic')!;
const MELEE = prayerIndex('Protect from Melee')!;
const MISSILES = prayerIndex('Protect from Missiles')!;
const EAT = [{ text: 'Eat', opIndex: 1 }];
/** In by the approach (x 2950 to 2930), the gate and the zone, and out of it to the south. */
const IN = [
    ...Array.from({ length: 11 }, (_, i) => ({ x: 2950 - 2 * i, z: 9800 })),
    { x: 2928, z: 9802 },
    { x: 2926, z: 9802 },
    ...Array.from({ length: 12 }, (_, i) => ({ x: 2922 - 2 * i, z: 9803 })),
    ...Array.from({ length: 10 }, (_, i) => ({ x: 2893, z: 9788 - 2 * i })),
];
/** Past the Thrower Trolls into the pocket, and on there: in the zone from tick 3 to 21. */
const TO_POCKET = [
    ...Array.from({ length: 3 }, (_, i) => ({ x: 2838 + 2 * i, z: 3597 })),
    ...Array.from({ length: 16 }, (_, i) => ({ x: 2844 + 2 * i, z: 3604 })),
    ...Array.from({ length: 3 }, (_, i) => ({ x: 2874, z: 3600 - 3 * i })),
    ...Array.from({ length: 20 }, () => ({ x: 2873, z: 3586 })),
];
interface Trip {
    way?: Way;
    /** The prayers the walk's task keeps for its fight, and the ticks it clicks the first of them on. */
    keeps?: string[];
    clicksAt?: number[];
    /** Its Hitpoints on each tick, less what it eats, of `max`. */
    hp?: number | ((tick: number) => number);
    max?: number;
    points?: number;
    on?: number[];
    /** The ticks those of `on` show off: between the off and the on of a flick sent before the walk. */
    offAt?: number[];
    food?: string;
    count?: number;
    worn?: string;
    path?: { x: number; z: number }[];
    /** The Prayer level. */
    level?: number;
    /** What runs along with the bot and hits it all the way, up to a tick. */
    chased?: { by: string; until: number };
    /** What the runs before left on or on its way off. */
    owed?: OwedPrayer[];
    /** The process has just started: what is on was found on. */
    restarted?: boolean;
    /** What a send does; default as the server. */
    react?: React;
    /** The ticks the client refuses a bite on. */
    refused?: number[];
}
const trip = ({
    hp = 99,
    max = 99,
    points = 78,
    on = [],
    offAt = [],
    food = 'Swordfish',
    count = 0,
    worn,
    path = IN,
    level = 89,
    chased,
}: Trip): BotWorldState[] =>
    path.map((at, tick) => {
        let w = world()
            .tick(tick)
            .player({ at, hp: typeof hp === 'number' ? hp : hp(tick), maxHp: max })
            .inv(food, count, {
                options: EAT,
                ...(food === 'Swordfish' && { id: 373 }),
                ...(food === 'Kebab' && { id: 1971 }),
            });
        if (worn) w = w.equipment({ name: worn, id: 1540 });
        if (chased && tick < chased.until)
            w = w
                .player({ inCombat: true, lastDamageTick: tick })
                .npc(chased.by, at.x, at.z - 1, { index: 9, options: ['Attack'], attacking: true, combatLevel: 172 });
        return {
            ...w.build(),
            prayers: {
                activePrayers: PRAYERS.map((_, i) => on.includes(i) && !offAt.includes(tick)),
                prayerPoints: points,
                prayerLevel: level,
            },
        };
    });
const react: React = (a, s) => {
    if (a.type !== 'togglePrayer') {
        const eaten = consume(a, s);
        return (
            eaten &&
            (st => {
                const now = eaten(st);
                if (now === st) return st;
                return { ...now, player: { ...now.player!, hp: Math.min(now.player!.maxHp, now.player!.hp + 14) } };
            })
        );
    }
    return st => {
        const flip = !st.prayers.activePrayers[a.prayerIndex];
        const activePrayers = st.prayers.activePrayers.map((v, n) =>
            n === a.prayerIndex ? flip : v && !(flip && n >= 12),
        );
        return { ...st, prayers: { ...st.prayers, activePrayers } };
    };
};
/** `react` with its prayer clicks landing `lag` ticks later. */
const late =
    (lag: number): React =>
    (a, s) => {
        const now = react(a, s);
        return now && a.type === 'togglePrayer' ? st => (st.tick < s.tick + lag ? { ...st } : now(st)) : now;
    };
/** Magic's clicks are lost, all others land. */
const noMagic: React = (a, s) => (a.type === 'togglePrayer' && a.prayerIndex === MAGIC ? undefined : react(a, s));
/** A server that takes no prayer click. */
const deaf: React = (a, s) => (a.type === 'togglePrayer' ? undefined : consume(a, s));
const go = async (t: Trip, length = (t.path ?? IN).length - 1) => {
    const steps: number[] = [];
    const walk = defineTask({
        name: 'walk',
        description: 'test',
        params: z.object({ prayers: z.array(z.string()).optional() }),
        startInCombat: () => true,
        allowWilderness: () => true,
        steps: [
            {
                name: 'walk',
                when: () => true,
                *run(ctx) {
                    steps.push(ctx.state().tick);
                    for (const at of t.clicksAt ?? []) {
                        yield* ticks(at - ctx.state().tick);
                        const index = prayerIndex(t.keeps![0]!)!;
                        yield* sendOp({ type: 'togglePrayer', prayerIndex: index, reason: 'task' });
                    }
                    yield* ticks(length - ctx.state().tick);
                    return { done: 'there' };
                },
            },
        ],
    });
    const shown: BotWorldState[] = [];
    class Watched extends TimelineDriver {
        override async nextTick() {
            const s = await super.nextTick();
            shown.push(s);
            return s;
        }
    }
    const driver: TimelineDriver = new Watched(trip(t), {
        react: t.react ?? react,
        respond: a =>
            a.type === 'useInventoryItem' && t.refused?.includes(driver.state().tick)
                ? { success: false, message: 'no such item' }
                : undefined,
    });
    const sent: { tick: number; what: string }[] = [];
    const send = driver.send.bind(driver);
    driver.send = a => {
        sent.push({ tick: driver.state().tick, what: a.reason ?? a.type });
        return send(a);
    };
    const result = await executeTask(walk, {
        driver,
        sinks: { event: () => {}, print: () => {}, screenshot: async () => null },
        botName: 'test',
        runId: 'test',
        logFile: '',
        rawParams: t.keeps ? { prayers: t.keeps } : {},
        stops: [],
        ways: [t.way ?? WAY],
        ...(t.owed && { owedPrayers: t.owed, prayersGoOn: true }),
        ...(t.restarted && { runStart: { pending: true } }),
    });
    if (t.owed) for (let i = 0; i < 4; i++) await driver.nextTick();
    return { sent, shown, result, steps, prayers: driver.state().prayers.activePrayers };
};
const clicks = (r: Awaited<ReturnType<typeof go>>) => r.sent.filter(s => s.what.startsWith('Protect'));

/** Two kebabs and two fish. */
const pack = (hp: number) =>
    world()
        .player({ hp, maxHp: 99 })
        .inv('Kebab', 2, { id: 1971, options: EAT })
        .inv('Swordfish', 2, { id: 373, options: EAT })
        .build();

const bites = async (t: Trip) => (await go(t)).sent.filter(s => s.what.startsWith('Eat')).length;

describe('the prayer of a way', () => {
    test('goes on in the first tick inside and off in the first behind it, with the walk left alone', async () => {
        const r = await go({});
        expect(clicks(r)).toEqual([
            { tick: 13, what: 'Protect from Magic on' },
            { tick: 25, what: 'Protect from Magic off' },
        ]);
        expect(r.steps).toEqual([0]);
        expect(r.prayers[MAGIC]).toBe(false);
        expect(r.result.prayersLeftOn).toBeUndefined();
    });

    test('on the way out it stays on while the bot stands inside the gate', async () => {
        const inside = Array.from({ length: 5 }, () => ({ x: 2923, z: 9803 }));
        const out = [{ x: 2890, z: 9786 }, { x: 2892, z: 9789 }, { x: 2910, z: 9797 }, ...inside, { x: 2924, z: 9803 }];
        const path = [...out, { x: 2926, z: 9803 }, { x: 2928, z: 9803 }];
        expect(clicks(await go({ path }))).toEqual([
            { tick: 1, what: 'Protect from Magic on' },
            { tick: 8, what: 'Protect from Magic off' },
        ]);
    });

    /** Out of the hounds' passage by the zone, which the bot is in from tick 10 to 25. */
    const OUT = [
        ...Array.from({ length: 10 }, (_, i) => ({ x: 2893, z: 9770 + 2 * i })),
        ...Array.from({ length: 16 }, (_, i) => ({ x: 2893 + 2 * i, z: 9803 })),
        ...Array.from({ length: 14 }, (_, i) => ({ x: 2926 + 2 * i, z: 9803 })),
    ];
    /** Past the Thrower Trolls: in their reach from tick 4 to 19. */
    const TROLLS = [
        ...Array.from({ length: 4 }, (_, i) => ({ x: 2835 + 2 * i, z: 3597 })),
        ...Array.from({ length: 16 }, (_, i) => ({ x: 2844 + 2 * i, z: 3604 })),
        ...Array.from({ length: 12 }, () => ({ x: 2873, z: 3586 })),
    ];
    /** Between the black dragons, out of the Hellhounds' room: in their reach from tick 2 to 11. */
    const AMONG_DRAGONS = [
        ...[2849, 2847, 2845, 2843, 2841].map(x => ({ x, z: 9827 })),
        ...[2839, 2837].map(x => ({ x, z: x + 6986 })),
        ...[9821, 9819, 9817].map(south => ({ x: 2836, z: south })),
        ...[2838, 2840].map(x => ({ x, z: 9816 })),
        ...Array.from({ length: 12 }, (_, i) => ({ x: 2842 + 2 * i, z: 9812 })),
    ];
    const LAGS = [1, 2, 3];
    /** Melee as a fight before leaves it up, and as a process that starts again finds it. */
    const shield: OwedPrayer = { name: 'Protect from Melee', at: -5, offs: 0, mixed: true, shields: true };
    const found: OwedPrayer = { name: 'Protect from Melee', at: -3, offs: 0, found: true, attackedAt: 0 };

    test('goes on straight over one an earlier fight left up or a start found on, however late the clicks land', async () => {
        const out: unknown[] = [];
        for (const lag of LAGS)
            for (const [path, by, way, index, from, to] of [
                [OUT, 'Black demon', WAY, MAGIC, 10, 25],
                [TROLLS, 'Thrower Troll', THROWER_TROLLS_WAY, MISSILES, 4, 19],
                [AMONG_DRAGONS, 'Black dragon', BLACK_DRAGONS_WAY, MAGIC, 2, 11],
            ] as const)
                for (const owed of [shield, found])
                    for (const until of [from + 4, 99]) {
                        const r = await go({
                            path: [...path],
                            way,
                            chased: { by, until },
                            on: [MELEE],
                            owed: [owed],
                            react: late(lag),
                        });
                        const bare = r.shown.filter(s => s.tick >= from && s.tick <= to && !prayerActive(s, index));
                        const left = r.prayers.some(Boolean);
                        if (bare.length > lag || left)
                            out.push([lag, by, owed.found ?? false, until, bare.length, left]);
                    }
        expect(out).toEqual([]);
    });

    test('clicked in a corner of the stretch and landing behind it: neither it nor the one it replaced stays on', async () => {
        const out: unknown[] = [];
        for (const lag of LAGS)
            for (const inside of [1, 2, 3, 4])
                for (const owed of [shield, found])
                    for (let until = 8; until < 16; until++) {
                        const path = [
                            ...Array.from({ length: 10 }, (_, i) => ({ x: 2893, z: 9770 + 2 * i })),
                            ...Array.from({ length: inside }, () => ({ x: 2893, z: 9790 })),
                            ...Array.from({ length: 30 }, () => ({ x: 2893, z: 9780 })),
                        ];
                        const chased = { by: 'Black demon', until };
                        const r = await go({ path, chased, on: [MELEE], owed: [owed], react: late(lag) });
                        const left = PRAYERS.filter((_, i) => r.prayers[i]);
                        // The way's click has it off: no click of its own, which would switch it on again.
                        const back = r.shown.filter(s => s.tick >= 10 + lag && prayerActive(s, MELEE)).length;
                        if (left.length + back > 0) out.push([lag, inside, owed.found ?? false, until, left, back]);
                    }
        expect(out).toEqual([]);
    });

    test('one the fight beside the stretch flicked last is not clicked against while the flick lands', async () => {
        // Out of the pocket, whose fight flicks the stretch's own prayer: in the zone from tick 1.
        const path = [
            { x: 2873, z: 3591 },
            ...Array.from({ length: 15 }, (_, i) => ({ x: 2873 - 2 * i, z: 3600 })),
            ...Array.from({ length: 10 }, () => ({ x: 2840, z: 3597 })),
        ];
        const flicked: OwedPrayer = { name: 'Protect from Missiles', at: 0, offs: 0, mixed: true, shields: true };
        for (const lag of LAGS)
            for (const off of [1, 2])
                for (const until of [1, 99]) {
                    const r = await go({
                        path,
                        way: THROWER_TROLLS_WAY,
                        chased: { by: 'Thrower Troll', until },
                        on: [MISSILES],
                        offAt: [off],
                        owed: [flicked],
                        react: late(lag),
                    });
                    const bare = r.shown.filter(s => s.tick >= 1 && s.tick <= 15 && !prayerActive(s, MISSILES));
                    expect([lag, off, until, bare.map(s => s.tick)]).toEqual([lag, off, until, [off]]);
                    expect(r.prayers.some(Boolean)).toBe(false);
                }
    });

    test('its click has another off that a flick was still switching on: that one is not clicked on again', async () => {
        const path = [
            { x: 2873, z: 3591 },
            ...Array.from({ length: 15 }, (_, i) => ({ x: 2873 - 2 * i, z: 3600 })),
            ...Array.from({ length: 10 }, () => ({ x: 2840, z: 3597 })),
        ];
        const owed: OwedPrayer[] = [{ name: 'Protect from Melee', at: 0, offs: 0, mixed: true, shields: true }];
        for (const lag of LAGS)
            for (const until of [1, 2]) {
                const chased = { by: 'Black demon', until };
                const r = await go({ path, way: THROWER_TROLLS_WAY, chased, on: [MELEE], owed, react: late(lag) });
                const sent = clicks(r).map(c => c.what);
                expect([lag, until, sent]).toEqual([
                    lag,
                    until,
                    ['Protect from Missiles on', 'Protect from Missiles off'],
                ]);
            }
    });

    test('a process that starts again in the stretch leaves its prayer on, and goes straight over another', async () => {
        const path = [...Array.from({ length: 12 }, () => ({ x: 2905, z: 9801 })), ...IN.slice(26)];
        for (const lag of LAGS)
            for (const until of [0, 99])
                for (const on of [MAGIC, MELEE]) {
                    const owed: OwedPrayer[] = [{ name: PRAYERS[on]!, at: -3, offs: 0, found: true, attackedAt: 0 }];
                    const chased = { by: 'Blue dragon', until };
                    const r = await go({ path, chased, on: [on], owed, restarted: true, react: late(lag) });
                    const bare = r.shown.filter(s => s.tick < 12 && !prayerActive(s, MAGIC)).length;
                    // `shown` begins with tick 1: the click of the first tick shows there at the earliest.
                    expect([lag, until, PRAYERS[on], bare]).toEqual([
                        lag,
                        until,
                        PRAYERS[on],
                        on === MAGIC ? 0 : lag - 1,
                    ]);
                }
    });

    describe('that does not come', () => {
        for (const [why, how] of [
            ['too few points for it', { points: 3 }],
            ['its clicks are lost', { react: noMagic }],
        ] as const)
            test(`${why}: the cover brought along stays while it stops what attacks, and goes off after that`, async () => {
                for (const owed of [shield, found]) {
                    const chased = { by: 'Black demon', until: 24 };
                    const r = await go({ path: OUT, chased, on: [MELEE], owed: [owed], ...how });
                    const off = clicks(r).filter(c => c.what === 'Protect from Melee off');
                    expect([owed.found ?? false, off.length]).toEqual([owed.found ?? false, 1]);
                    expect(off[0]!.tick).toBeGreaterThanOrEqual(24);
                    expect(r.prayers.some(Boolean)).toBe(false);
                }
            });

        test('a cover that stops nothing there goes off at once', async () => {
            const chased = { by: 'Infernal Mage', until: 30 };
            const r = await go({ path: OUT, chased, on: [MELEE], owed: [shield], points: 3 });
            expect(clicks(r)[0]).toEqual({ tick: 0, what: 'Protect from Melee off' });
        });
    });

    test('one a fight left on and a corner of the stretch took over goes off by one click', async () => {
        const path = [
            { x: 2873, z: 3591 },
            { x: 2873, z: 3592 },
            ...Array.from({ length: 20 }, () => ({ x: 2873, z: 3586 })),
        ];
        const owed: OwedPrayer[] = [{ name: 'Protect from Missiles', at: 0, offs: 0, mixed: true, shields: true }];
        for (const lag of LAGS) {
            const chased = { by: 'Thrower Troll', until: 1 };
            const r = await go({ path, way: THROWER_TROLLS_WAY, chased, on: [MISSILES], owed, react: late(lag) });
            expect([lag, clicks(r).map(c => c.what)]).toEqual([lag, ['Protect from Missiles off']]);
            expect(r.prayers.some(Boolean)).toBe(false);
        }
    });

    test('is not clicked with the shield worn, nor beside another protection', async () => {
        expect(clicks(await go({ worn: 'Dragonfire shield' }))).toEqual([]);
        expect(clicks(await go({ on: [MELEE] }))).toEqual([]);
    });

    test('a run that starts inside with it on takes it over and has it off behind it', async () => {
        const r = await go({ on: [MAGIC], path: IN.slice(18) });
        expect(clicks(r).map(c => c.what)).toEqual(['Protect from Magic off']);
    });

    test('a click that never lands is sent three times, no more', async () => {
        const path = Array.from({ length: 40 }, () => ({ x: 2905, z: 9802 }));
        expect(clicks(await go({ path, react: deaf })).map(c => c.tick)).toEqual([0, 3, 6]);
    });

    test('one a phase keeps on elsewhere is left alone', async () => {
        expect(clicks(await go({ on: [MAGIC], path: IN.slice(26) }))).toEqual([]);
    });

    test('a run that ends in the stretch names it as left on, one that ends just out of it has it off', async () => {
        expect((await go({ path: IN.slice(13, 18) }, 4)).result.prayersLeftOn).toEqual(['Protect from Magic']);
        // The click of the last tick is waited for.
        const r = await go({ path: [...IN.slice(13, 18), { x: 2965, z: 3378 }] }, 5);
        expect(r.prayers[MAGIC]).toBe(false);
        expect(r.result.prayersLeftOn).toBeUndefined();
    });
});

describe('the black dragons, which walks go round', () => {
    /** A bot that a restart finds between them, on its way out to their south. */
    const path = [
        ...[9824, 9822, 9820, 9818, 9816, 9814].map(south => ({ x: 2836, z: south })),
        ...Array.from({ length: 8 }, (_, i) => ({ x: 2838 + 2 * i, z: 9812 })),
    ];
    const among = { way: BLACK_DRAGONS_WAY, path, hp: 60, count: 6, restarted: true };

    test('one that stands among them prays from the first tick until it is out, and eats nothing for it', async () => {
        for (const lag of [1, 2, 3]) {
            const r = await go({ ...among, react: late(lag) });
            expect(clicks(r)).toEqual([
                { tick: 0, what: 'Protect from Magic on' },
                { tick: 6, what: 'Protect from Magic off' },
            ]);
            expect(r.sent.filter(s => s.what.startsWith('Eat'))).toEqual([]);
            expect(wayPrayerAt(trip(among)[0]!)).toBe(MAGIC);
        }
    });

    test('a single point is enough: nothing turns it back, so it walks out with what it has', async () => {
        expect(clicks(await go({ ...among, points: 1 }))[0]).toEqual({ tick: 0, what: 'Protect from Magic on' });
    });

    test('not without a point, nor with the shield, and nowhere is it asked to eat for them', async () => {
        for (const t of [{ points: 0 }, { worn: 'Dragonfire shield' }])
            expect(clicks(await go({ ...among, ...t }))).toEqual([]);
        for (const at of [path[0]!, { x: 2850, z: 9829 }, { x: 2927, z: 9803 }, { x: 2945, z: 3368 }])
            expect(wayShort(trip({ hp: 10, points: 0, path: [at] })[0]!, BLACK_DRAGONS_WAY)).toBe(0);
    });
});

describe('the food of a way', () => {
    test('is eaten on the run, three ticks apart, up to its Hitpoints', async () => {
        const r = await go({ hp: 52, count: 10 });
        const eaten = r.sent.filter(s => s.what.startsWith('Eat'));
        expect(eaten.map(b => b.tick)).toEqual([0, 3]);
        expect(r.steps).toEqual([0]);
    });

    test('the fish the fight needs are left, unless the bot is under the least', async () => {
        expect(await bites({ hp: 65, count: 6 })).toBe(1);
        expect(await bites({ hp: 65, count: 5 })).toBe(0);
        expect(await bites({ hp: 55, count: 5 })).toBe(1);
    });

    test('a bot that cannot flick its fight behind it keeps more: that fight leaves at more', async () => {
        expect(await bites({ hp: 65, count: 8, level: 40 })).toBe(0);
        expect(await bites({ hp: 65, count: 11, level: 40 })).toBe(1);
    });

    test('bites the client refuses at the gate are tried again in later ticks', async () => {
        const gate = [{ x: 2970, z: 9800 }, { x: 2970, z: 9800 }, ...Array.from({ length: 20 }, () => IN[12]!)];
        const r = await go({ hp: 55, count: 5, path: gate, refused: [2, 3] });
        expect(r.sent.filter(s => s.what.startsWith('Eat')).map(s => s.tick)).toEqual([2, 3, 4]);
    });

    test('nothing is eaten by a hale bot', async () => {
        expect((await go({ hp: 85, count: 10 })).sent.filter(s => s.what.startsWith('Eat'))).toEqual([]);
    });

    test('without the points it asks for more, and holds the bot at the gate for it', async () => {
        const r = await go({
            hp: 55,
            points: 2,
            count: 10,
            path: [{ x: 2970, z: 9800 }, { x: 2970, z: 9800 }, ...IN.slice(11, 13), ...IN.slice(12)],
        });
        expect(clicks(r)).toEqual([]);
        expect(r.sent.filter(s => s.what.startsWith('Eat')).length).toBeGreaterThanOrEqual(3);
        expect(r.steps.length).toBeGreaterThan(1);
    });

    test('Hitpoints are asked for within the maximum', () => {
        const s = trip({ points: 2 })[0]!;
        expect(wayProtected(s, WAY)).toBe(false);
        expect(wayHp(s, WAY)).toBe(94);
        expect(wayHp({ ...s, player: { ...s.player!, maxHp: 50 } }, WAY)).toBe(47);
    });

    test('a kebab tops up, but a fish is eaten at low Hitpoints', () => {
        expect(topUpFood(pack(70))?.name).toBe('Kebab');
        expect(topUpFood(pack(40))?.name).toBe('Swordfish');
    });
});

const trollShort = (at: { x: number; z: number }, points: number) =>
    wayShort(trip({ hp: 50, points, path: [at] })[0]!, THROWER_TROLLS_WAY);

describe('a way on the surface, past the Thrower Trolls', () => {
    const trolls = { way: THROWER_TROLLS_WAY, path: TO_POCKET, points: 40 };

    test('is prayed through both ways, and nothing more is clicked in the pocket', async () => {
        const inside = await go(trolls);
        expect(clicks(inside).map(c => [c.what, c.tick])).toEqual([
            ['Protect from Missiles on', 3],
            ['Protect from Missiles off', 22],
        ]);
        const out = await go({ ...trolls, path: TO_POCKET.toReversed() });
        expect(clicks(out).map(c => c.what)).toEqual(['Protect from Missiles on', 'Protect from Missiles off']);
        expect(out.steps).toEqual([0]);
    });

    test("a fight's own click of the same prayer behind it is left alone, and one it has on when it comes in too", async () => {
        const fight = { ...trolls, keeps: ['Protect from Missiles'] };
        const r = await go({ ...fight, clicksAt: [24] });
        expect(r.sent.map(s => s.what)).toEqual(['Protect from Missiles on', 'Protect from Missiles off', 'task']);
        expect(r.prayers[MISSILES]).toBe(true);
        const chase = [...TO_POCKET.slice(-4), ...TO_POCKET.slice(19, 22), ...TO_POCKET.slice(-10)];
        const back = await go({ ...fight, path: chase, on: [MISSILES] });
        expect(back.sent).toEqual([]);
        expect(back.prayers[MISSILES]).toBe(true);
    });

    test('whoever protects the bot on it, a settle or an escape, prays against the rocks', () => {
        const [onIt] = trip({ points: 40, path: [{ x: 2860, z: 3604 }] });
        expect(wayPrayerAt(onIt!)).toBe(MISSILES);
        expect(wayPrayerAt(trip({ points: 40, path: [{ x: 2872, z: 3584 }] })[0]!)).toBeNull();
    });

    test('Hitpoints are asked for before it, not on it nor in the pocket', () => {
        expect(trollShort({ x: 2809, z: 3441 }, 40)).toBe(10);
        expect(trollShort({ x: 2809, z: 3441 }, 0)).toBe(40);
        expect(trollShort({ x: 2860, z: 3604 }, 0)).toBe(0);
        expect(trollShort({ x: 2872, z: 3584 }, 0)).toBe(0);
    });
});

/** The bites of a trip over the plateau, by tick. */
const eaten = async (t: Trip) => {
    const r = await go({ way: ICE_PLATEAU_WAY, count: 24, ...t });
    const at = r.sent.filter(s => s.what.startsWith('Eat')).map(s => s.tick);
    return { at, shown: r.shown, steps: r.steps, prayed: clicks(r).length };
};

describe('the ice plateau before the Wilderness course, which is only eaten for', () => {
    type Tile = { x: number; z: number };
    const DOOR = { x: 2998, z: 3915 };
    const EDGEVILLE = { x: 3094, z: 3492 };
    /** The run from `from` to `to` on the real map, two tiles a tick: its stretch from 60 tiles before the plateau to as far behind. */
    const run = (from: Tile, to: Tile): Tile[] => {
        const on: Tile[] = [];
        let at = from;
        for (let routes = 0; routes < 12 && chebyshev(at, to) > 2; routes++)
            for (const turn of collisionPaths.findPath({ ...at, level: 0 }, to, []).waypoints)
                while (at.x !== turn.x || at.z !== turn.z) {
                    at = { x: at.x + Math.sign(turn.x - at.x), z: at.z + Math.sign(turn.z - at.z) };
                    on.push(at);
                }
        const there = on.map(t => inBox(t, ICE_PLATEAU_WAY.zone));
        return on
            .slice(Math.max(0, there.indexOf(true) - 60), there.lastIndexOf(true) + 60)
            .filter((_, i) => i % 2 === 0);
    };
    const inBox = (t: Tile, b: Box) => t.x >= b.minX && t.x <= b.maxX && t.z >= b.minZ && t.z <= b.maxZ;
    const TO_COURSE = run(EDGEVILLE, DOOR);
    const HOME = run(DOOR, EDGEVILLE);
    const first = (path: Tile[]) => path.findIndex(t => inBox(t, ICE_PLATEAU_WAY.zone));
    const last = (path: Tile[]) => path.findLastIndex(t => inBox(t, ICE_PLATEAU_WAY.zone));
    test('the walks there and back lead through its boxes, and the door is clicked outside them', () => {
        const before = (path: Tile[]) =>
            path.slice(0, first(path)).filter(t => ICE_PLATEAU_WAY.approach.some(b => inBox(t, b))).length;
        // a bite takes 3 ticks
        expect(before(TO_COURSE)).toBeGreaterThanOrEqual(15);
        expect(before(HOME)).toBeGreaterThanOrEqual(9);
        expect(TO_COURSE.some(t => inBox(t, ICE_PLATEAU_WAY.gate!))).toBe(true);
        expect(last(TO_COURSE) - first(TO_COURSE)).toBeGreaterThan(35);
        for (const dx of [-3, 0, 3])
            for (const b of [ICE_PLATEAU_WAY.zone, ...ICE_PLATEAU_WAY.approach])
                expect(inBox({ x: DOOR.x + dx, z: DOOR.z }, b)).toBe(false);
    });

    test('it is full at the first tile there and back, eaten on the run and with no prayer', async () => {
        for (const path of [TO_COURSE, HOME])
            for (const [hp, max] of [
                [17, 32],
                [26, 32],
                [28, 50],
                [40, 59],
            ] as const) {
                const r = await eaten({ path, hp, max });
                expect(r.shown.find(s => s.tick === first(path))!.player!.hp).toBeGreaterThanOrEqual(
                    Math.floor(max * 0.95),
                );
                expect(r.at.every(t => t < first(path))).toBe(true);
                expect(r.steps).toEqual([0]);
                expect(r.prayed).toBe(0);
            }
    });

    test('on it, and in the field behind it, it eats at 20 and not at 21, wherever that is', async () => {
        for (const path of [TO_COURSE, HOME])
            for (const hit of [first(path) + 3, last(path) - 3]) {
                const falls = (to: number) => (tick: number) => (tick < hit ? 32 : to);
                expect((await eaten({ path, max: 32, hp: falls(21) })).at).toEqual([]);
                expect((await eaten({ path, max: 32, hp: falls(20) })).at).toEqual([hit]);
            }
        const field = last(TO_COURSE) + 3;
        const wolves = (to: number) => (tick: number) => (tick < field ? 32 : to);
        expect((await eaten({ path: TO_COURSE, max: 32, hp: wolves(21) })).at).toEqual([]);
        expect((await eaten({ path: TO_COURSE, max: 32, hp: wolves(20) })).at).toEqual([field]);
    });

    test('a bot whose full Hitpoints are 20 or fewer eats nothing over it while it is full, and one bite after a hit', async () => {
        for (const path of [TO_COURSE, HOME])
            for (const max of [20, 15]) {
                expect((await eaten({ path, hp: max, max })).at).toEqual([]);
                const hit = first(path) + 3;
                expect((await eaten({ path, max, hp: tick => (tick < hit ? max : max - 1) })).at).toEqual([hit]);
            }
    });

    test('the food the laps start with is kept, unless it would go in with less than the plateau may take', async () => {
        const bitten: number[] = [];
        for (const [count, hp] of [
            [6, 40],
            [5, 40],
            [5, 34],
        ] as const)
            bitten.push((await eaten({ path: TO_COURSE, max: 50, count, hp })).at.length);
        expect(bitten).toEqual([1, 0, 1]);
    });
});
