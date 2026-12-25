// The end of a fight with prayers on (lib/owed-prayers.ts): the clicks are sent and nothing waits for them, the runs after it see
// them through, and a protection against what attacks the bot stays up.
import { describe, expect, test } from 'bun:test';
import { z as zod } from 'zod/v4';
import type { BotWorldState } from '../../../sdk/types';
import { prayerActive, PRAYERS, prayerIndex } from '../../actions/prayer';
import { walkTo } from '../../actions/walk';
import { ticks as passTicks } from '../../core/op';
import { TimelineDriver } from '../../core/drivers/timeline';
import { PROTECTION_OFF_PHASE } from '../../lib/plan/own-prayers';
import { definePlan, phase, type Phase, type PlanView } from '../../lib/plan';
import { defineTask } from '../../lib/task';
import combat from '../../tasks/combat';
import prayer from '../../tasks/prayer';
import { consume, type React, walking } from '../react';
import { simulate, simulatePlan, type SimulatePlanOptions } from '../simulate';
import { world } from '../world';

const MELEE = 'Protect from Melee';
const MAGIC = 'Protect from Magic';
const STRENGTH = 'Ultimate Strength';
const REFLEXES = 'Incredible Reflexes';
const isProtect = (index: number) => PRAYERS[index]!.startsWith('Protect');
/** On the public server a click shows after 1 or 2 ticks, now and then later. */
const LAGS = [1, 2, 3];
const isOn = (s: BotWorldState, name: string) => prayerActive(s, prayerIndex(name)!);
const { worldX: x, worldZ: z } = world().build().player!;
/** The tick the first fight is ended on, with its target still on the bot. */
const ENDS = 20;

/** A flick's clicks land up to 3 ticks late, its on behind its off. */
const straddled = (_: number, what: string) => (/flick on/.test(what) ? 3 : /flick off/.test(what) ? 2 : 1);

/** What is done to a prayer click, by its number: a server that is late, or that drops it (a player held by a script). */
interface Clicks {
    lag?: (n: number, what: string, tick: number) => number;
    drop?: (n: number, what: string) => boolean;
}
interface Sent {
    tick: number;
    what: string;
}
/** A server's prayer clicks: each flips its prayer a tick later, and a protection on has the others off. `sent` gets every send with its tick. */
function server(sent: Sent[], { lag = () => 1, drop = () => false }: Clicks = {}): React {
    let n = 0;
    return walking((action, state) => {
        sent.push({ tick: state.tick, what: action.reason });
        if (action.type !== 'togglePrayer') return consume(action, state);
        const click = ++n;
        const from = state.tick + lag(click, action.reason, state.tick);
        if (drop(click, action.reason)) return undefined;
        return s => {
            const index = action.prayerIndex;
            const lands = s.tick >= from;
            const on = lands && !s.prayers.activePrayers[index];
            const activePrayers = s.prayers.activePrayers.map(
                (v, i) =>
                    // Out of points the server has every one off.
                    s.prayers.prayerPoints > 0 &&
                    (i === index && lands ? on : v && !(on && isProtect(index) && isProtect(i))),
            );
            return { ...s, prayers: { ...s.prayers, activePrayers } };
        };
    });
}

interface World {
    foe?: string;
    /** The tick from which nothing attacks the bot. */
    quiet?: number;
    /** Attacked from the first tick, not the second. */
    hot?: boolean;
    /** Every tick, by its number. */
    also?: (s: BotWorldState, i: number) => BotWorldState;
    on?: string[];
}
/** A monster on the bot from the second tick, hitting it every tick. */
const fight = ({ foe = 'Hill giant', quiet = 400, hot = false, also = s => s, on = [] }: World = {}) =>
    world()
        .player({ hp: 60, maxHp: 60, combatLevel: 60 })
        .inv('Swordfish', 5, { id: 373, options: [{ text: 'Eat', opIndex: 1 }] })
        .series(200, (w, i) => {
            const hit = (hot || i > 0) && i < quiet;
            const base = w.player({ inCombat: hit, lastDamageTick: hit ? i : -1 });
            return i < quiet
                ? base.npc(foe, x + 1, z, { index: 7, options: ['Attack'], attacking: hit, combatLevel: 28 })
                : base;
        })
        .map((s, i) =>
            also(
                {
                    ...s,
                    prayers: {
                        activePrayers: PRAYERS.map(p => on.includes(p)),
                        prayerPoints: 60,
                        prayerLevel: 60,
                    },
                },
                i,
            ),
        );

type Also = NonNullable<World['also']>;
/** 3 HP a tick from the tenth on, a bite back for each fish eaten. */
const hitsHard: Also = (s, i) => {
    const eaten = 5 - s.inventory.filter(q => q.name === 'Swordfish').length;
    return { ...s, player: { ...s.player!, hp: Math.max(1, 60 - Math.max(0, i - 10) * 3 + eaten * 14) } };
};
/** Low on HP from the fight's end on. */
const lowFrom: Also = (s, i) => ({ ...s, player: { ...s.player!, hp: i < ENDS ? 60 : 20 } });
const lowSoon: Also = (s, i) => ({ ...s, player: { ...s.player!, hp: i < 1 ? 60 : 20 } });
const noPoints =
    (from: number): Also =>
    (s, i) =>
        i < from ? s : { ...s, prayers: { ...s.prayers, prayerPoints: 0 } };

/** A mage casts at the bot from four tiles off as well. */
const mage: Also = (st, i) =>
    i === 0
        ? st
        : world(st)
              .npc('Infernal Mage', x + 4, z, {
                  index: 8,
                  options: ['Attack'],
                  attacking: true,
                  combatLevel: 66,
              })
              .build();
/** A poison hits it every five ticks. */
const poisoned: Also = (st, i) =>
    i < 2
        ? st
        : world(st)
              .player({ inCombat: true, lastDamageTick: i - (i % 5) })
              .message('You have been poisoned!')
              .build();

const params = (prayers: string[], flicked: boolean, foe = 'Hill giant') => ({
    target: foe,
    skill: 'Attack' as const,
    food: ['Swordfish'],
    area: { x, z, radius: 10 },
    prayers,
    ...(flicked && { flick: prayers[0] as typeof MELEE }),
});
/** Leaves on foot, whatever attacks the bot. */
const leave = defineTask({
    name: 'leave',
    description: 'test',
    params: zod.object({}),
    startInCombat: () => true,
    handsOver: () => true,
    keepGoingWithoutFood: () => true,
    steps: [
        {
            name: 'walk',
            when: () => true,
            *run(ctx) {
                yield* walkTo(ctx, x + 40, z, 0);
                return { done: 'left' };
            },
        },
    ],
});
const stand = (n: number) =>
    defineTask({
        name: 'stand',
        description: 'test',
        params: zod.object({}),
        startInCombat: () => true,
        handsOver: () => true,
        steps: [
            {
                name: 'stand',
                when: () => true,
                *run() {
                    yield* passTicks(n);
                    return { done: 'stood' };
                },
            },
        ],
    });
/** May not start in a fight. */
const peaceful = defineTask({
    name: 'peaceful',
    description: 'test',
    params: zod.object({}),
    steps: [{ name: 'stand', when: () => true, run: () => ({ done: 'stood' }) }],
});
const once = (name: string) => (v: PlanView) => v.runs(name) === 0;
const first = (prayers: string[], flicked = true, foe?: string) =>
    phase(combat, params(prayers, flicked, foe), {
        name: 'first',
        when: once('first'),
        until: v => v.state.tick >= ENDS,
    });
const ran = (name: string) => (v: PlanView) => v.runs(name) > 0;
const since = (n: number) => (v: PlanView) => v.state.tick >= n;
/** As `first`, its prayers left on for the next fight. */
const handing = phase(
    combat,
    { ...params([MELEE, STRENGTH], false), keepPrayersOn: 'next-fight' as const },
    {
        name: 'first',
        when: once('first'),
        until: v => v.state.tick >= ENDS,
    },
);
const next = (task: Phase['task'], name = 'next', p: object = {}) => phase(task, p, { name, when: once(name) });

/** Plays the phases once each on `w`; `shown` are the states by tick. */
async function play(
    phases: Phase[],
    w: World = {},
    clicks: Clicks = {},
    plan: object = {},
    opts: Partial<SimulatePlanOptions> = {},
) {
    const sent: Sent[] = [];
    const shown: BotWorldState[] = [];
    const react = server(sent, clicks);
    class Watched extends TimelineDriver {
        override async nextTick() {
            const s = await super.nextTick();
            shown[s.tick] = s;
            return s;
        }
    }
    const driver = new Watched(fight(w), { react });
    const last = phases.at(-1)!.name;
    const r = await simulatePlan(definePlan({ name: 'test-plan', phases, until: v => v.runs(last) > 0, ...plan }), {
        driver,
        ...opts,
    });
    const starts = r.events.flatMap(e => (e.type === 'phase-start' ? [[e.phase, e.tick] as [string, number]] : []));
    return {
        ...r,
        sent,
        shown,
        starts,
        names: r.runs.map(q => q.phase),
        clicks: (name: string) => sent.filter(c => c.what === `${name} off`).map(c => c.tick),
        /** On at the end, three ticks after the plan's own. */
        async left() {
            for (let i = 0; i < 6; i++) await driver.nextTick();
            return PRAYERS.filter(p => isOn(driver.state(), p));
        },
    };
}

describe('a fight that ends with something on the bot', () => {
    for (const flicked of [true, false])
        test(`${flicked ? 'flicked' : 'held'}: the off clicks and the way out leave in the tick it ends on`, async () => {
            const r = await play([first([STRENGTH, REFLEXES], flicked), next(leave)]);
            expect(r.starts).toEqual([
                ['first', 0],
                ['next', ENDS],
            ]);
            expect(r.clicks(STRENGTH)).toEqual([ENDS]);
            expect(r.clicks(REFLEXES)).toEqual([ENDS]);
            expect(r.shown[ENDS + 1]!.player!.worldX).toBeGreaterThan(r.shown[ENDS]!.player!.worldX);
            expect(isOn(r.shown[ENDS + 1]!, STRENGTH)).toBe(false);
            expect(await r.left()).toEqual([]);
        });

    test('its hits change the world every tick: the next phase still starts at once, and eats on its way', async () => {
        const r = await play([first([STRENGTH]), next(leave)], { also: hitsHard });
        expect(r.starts[1]).toEqual(['next', ENDS]);
        const bite = r.sent.find(c => /swordfish/i.test(c.what) && c.tick >= ENDS);
        expect(bite!.tick).toBeLessThanOrEqual(ENDS + 2);
    });

    test('a click the server drops is sent again on the way, until it takes, and never twice within its landing', async () => {
        // The click on is the first: the two offs after it are lost.
        const lost = new Set<number>();
        const r = await play(
            [first([STRENGTH], false), next(leave)],
            {},
            { drop: n => (n === 2 || n === 3) && !!lost.add(n) },
        );
        expect(lost.size).toBe(2);
        const [a, b, c, ...more] = r.clicks(STRENGTH);
        expect([a, b! - a!, c! - b!]).toEqual([ENDS, 3, 3]);
        expect(more).toEqual([]);
        // It walked on through all of them.
        const at = (t: number) => r.shown[t]!.player!.worldX;
        for (let t = ENDS + 1; t < ENDS + 7; t++) expect(at(t)).toBeGreaterThan(at(t - 1));
        expect(await r.left()).toEqual([]);
    });

    test('a click that is only late is not undone by the one sent for it: seen off for good', async () => {
        for (const late of [2, 3, 4, 5]) {
            const r = await play([first([STRENGTH], false), next(leave)], {}, { lag: n => (n === 2 ? late : 1) });
            expect([late, await r.left()]).toEqual([late, []]);
        }
        // The one sent for it later still: on again by it, long after it was seen off.
        const r = await play(
            [first([STRENGTH], false), next(leave)],
            {},
            { lag: n => (n === 2 ? 4 : n === 3 ? 5 : 1) },
        );
        expect(isOn(r.shown[ENDS + 5]!, STRENGTH)).toBe(false);
        expect(isOn(r.shown[ENDS + 8]!, STRENGTH)).toBe(true);
        expect(await r.left()).toEqual([]);
    });

    test("a flick's clicks still landing are counted in: one toggle more, whatever the state shows", async () => {
        // Ends in every tick around a flick, the clicks landing two ticks after they are sent.
        for (const until of [18, 19, 20, 21, 22]) {
            const fightOn = phase(combat, params([STRENGTH, REFLEXES], true), {
                name: 'first',
                when: once('first'),
                until: v => v.state.tick >= until,
            });
            const r = await play([fightOn, next(leave)], {}, { lag: () => 2 });
            expect([until, r.clicks(STRENGTH), r.clicks(REFLEXES)]).toEqual([until, [until], [until]]);
            expect([until, await r.left()]).toEqual([until, []]);
        }
    });

    test('with no Prayer points left nothing is clicked: the server has them off', async () => {
        const r = await play([first([STRENGTH], false), next(leave)], { also: noPoints(ENDS) });
        expect(r.clicks(STRENGTH)).toEqual([]);
    });

    test('an open bank is not closed for a click that is due again', async () => {
        const bank = { ...world().build().bank, isOpen: true };
        const also = (s: BotWorldState, i: number) => (i > ENDS && i < ENDS + 10 ? { ...s, bank } : s);
        const r = await play(
            [first([STRENGTH], false), next(stand(20))],
            { also, quiet: ENDS + 1 },
            { drop: n => n === 2 },
        );
        expect(r.clicks(STRENGTH)).toEqual([ENDS, ENDS + 10]);
        expect(await r.left()).toEqual([]);
    });

    test('the plan ends there: it waits until they are off, its guards on', async () => {
        const r = await play([first([STRENGTH, REFLEXES])], {}, { drop: n => n === 200 });
        expect(r.names).toEqual(['first', PROTECTION_OFF_PHASE]);
        expect(PRAYERS.filter(p => isOn(r.driver.state(), p))).toEqual([]);
    });

    test('a run of its own waits for them the same way, and eats when low', async () => {
        const sent: Sent[] = [];
        const r = await simulate(combat, {
            params: params([STRENGTH, REFLEXES], true),
            timeline: fight({ also: lowFrom }),
            react: server(sent, { drop: () => false }),
            externalStop: s => (s.tick >= ENDS ? { reason: 'stopped', code: 'test' } : null),
        });
        expect(r.result.status).toBe('stuck');
        expect(r.result.prayersOwed).toBeUndefined();
        expect(PRAYERS.filter(p => isOn(r.driver.state(), p))).toEqual([]);
        expect(sent.some(c => c.tick >= ENDS && /swordfish/i.test(c.what))).toBe(true);
    });

    test.each([
        ['under attack', {}, 'under-attack'],
        ['for its params', { of: 1 }, 'invalid-params'],
    ])(
        'a run refused at its start (%s) with none after it sees them off too, and eats when low',
        async (_, p, code) => {
            const sent: Sent[] = [];
            const r = await simulate(peaceful, {
                params: p,
                timeline: fight({ on: [STRENGTH, REFLEXES], hot: true, also: lowSoon }),
                react: server(sent, { drop: n => n === 1 }),
                owedPrayers: [STRENGTH, REFLEXES].map(name => ({ name, at: 0, offs: 0 })),
            });
            expect(r.result.code).toBe(code);
            expect(PRAYERS.filter(q => isOn(r.driver.state(), q))).toEqual([]);
            expect(sent.some(c => /swordfish/i.test(c.what))).toBe(true);
        },
    );
});

describe('a protection prayer at the end of a fight', () => {
    test('stays up while the giant is on the bot, whatever comes next, and goes off once nothing is', async () => {
        const r = await play([first([MELEE, STRENGTH]), next(stand(6)), next(leave, 'then')], { quiet: 40 });
        // The boost goes off at once.
        expect(r.clicks(STRENGTH)).toEqual([ENDS]);
        for (let t = ENDS; t < 40; t++) expect([t, isOn(r.shown[t]!, MELEE)]).toEqual([t, true]);
        expect(r.clicks(MELEE)).toHaveLength(1);
        expect(r.clicks(MELEE)[0]).toBeGreaterThanOrEqual(40);
        expect(await r.left()).toEqual([]);
    });

    test('the next fight takes it over: never off between them, and its own to switch off', async () => {
        const second = phase(combat, params([MELEE, STRENGTH], true), {
            name: 'second',
            when: once('second'),
            until: v => v.state.tick >= 50,
        });
        const r = await play([first([MELEE, STRENGTH]), next(stand(2)), second, next(leave, 'then')], { quiet: 51 });
        for (let t = 5; t < 51; t++) expect([t, isOn(r.shown[t]!, MELEE)]).toEqual([t, true]);
        expect(r.clicks(MELEE)).toHaveLength(1);
        expect(await r.left()).toEqual([]);
    });

    test('nothing attacks at the end: off at once, as before', async () => {
        const r = await play([first([MELEE]), next(stand(3))], { quiet: ENDS - 12 });
        expect(r.clicks(MELEE)[0]!).toBeLessThanOrEqual(ENDS);
        expect(await r.left()).toEqual([]);
    });

    test('one that does not work against what attacks goes off at once', async () => {
        const r = await play([first([MAGIC]), next(leave)]);
        expect(r.clicks(MAGIC)).toEqual([ENDS]);
        expect(await r.left()).toEqual([]);
    });

    test('of several attackers it need stop only one', async () => {
        const r = await play([first([MELEE]), next(stand(15))], { also: mage });
        expect(r.names).toEqual(['first', 'next', PROTECTION_OFF_PHASE]);
        for (let t = ENDS; t < ENDS + 15; t++) expect([t, isOn(r.shown[t]!, MELEE)]).toEqual([t, true]);
        expect(await r.left()).toEqual([]);
    });

    test('a poison is no attacker: off at once', async () => {
        const r = await play([first([MELEE]), next(stand(10))], { quiet: 2, also: poisoned });
        expect(r.clicks(MELEE)[0]!).toBeLessThanOrEqual(ENDS);
        expect(await r.left()).toEqual([]);
    });

    test('its points run out on the way: off by itself, and nothing is clicked on again', async () => {
        const r = await play([first([MELEE]), next(stand(20))], { also: noPoints(ENDS + 5) });
        expect(r.sent.filter(c => c.tick > ENDS + 5 && c.what.startsWith(MELEE))).toEqual([]);
    });

    test('switched on by a `prayer` phase it is the plan’s: nothing switches it off', async () => {
        const on = next(prayer, 'on', { on: [MELEE], handOver: true });
        const r = await play([first([MELEE]), on, next(stand(8), 'then')], { quiet: ENDS + 4 });
        expect(await r.left()).toEqual([MELEE]);
        expect(isOn(r.shown[ENDS + 10]!, MELEE)).toBe(true);
    });
});

describe('a process that ended in a fight and starts again', () => {
    test('a boost it left on goes off; a protection may be what the plan goes on under, and stays while attacked', async () => {
        const r = await play([next(leave), next(stand(3), 'then')], { on: [MELEE, STRENGTH] });
        expect(r.clicks(STRENGTH)).toEqual([0]);
        expect(await r.left()).toEqual([MELEE]);
    });

    test('a fight with them takes both over, and switches them off at its end', async () => {
        const again = phase(combat, params([MELEE, STRENGTH], true), {
            name: 'again',
            when: once('again'),
            until: v => v.state.tick >= ENDS,
        });
        const r = await play([again, next(leave)], { on: [MELEE, STRENGTH], quiet: 40 });
        expect(await r.left()).toEqual([]);
    });
});

/** The bot starts at 9 of 60 HP, and its first bites have it over the eat line. */
const nearlyDead: Also = (s, i) => ({ ...s, player: { ...s.player!, hp: i < 2 ? 9 : 45 } });
const bites = (sent: Sent[]) => sent.filter(c => /swordfish/i.test(c.what)).map(c => c.tick);

describe('a process killed in a fight, low on HP, that starts again', () => {
    for (const on of [[STRENGTH], [STRENGTH, REFLEXES], [MELEE, STRENGTH]])
        test(`with ${on.join(' and ')} on: the first tick is a bite, not a wait for clicks nobody made`, async () => {
            for (const task of [next(leave), first([MELEE, STRENGTH])]) {
                const r = await play(
                    [task, next(stand(12), 'then')],
                    { on, also: nearlyDead },
                    {},
                    {},
                    {
                        runStart: { pending: true },
                    },
                );
                expect(bites(r.sent)[0]).toBe(0);
                expect(await r.left()).not.toContain(STRENGTH);
            }
        });

    test('a run of its own bites first too, and switches the boost off after it', async () => {
        const sent: Sent[] = [];
        const r = await simulate(stand(12), {
            params: {},
            timeline: fight({ on: [STRENGTH], also: nearlyDead }),
            react: server(sent),
            runStart: { pending: true },
        });
        expect(bites(sent)[0]).toBe(0);
        expect(isOn(r.driver.state(), STRENGTH)).toBe(false);
    });
});

describe('a protection found on at the start of a plan with no fight', () => {
    test('goes off once nothing has attacked for some ticks, in the middle of a walk', async () => {
        const r = await play([next(leave), next(stand(3), 'then')], { on: [MELEE], quiet: 6 });
        expect(r.clicks(MELEE)).toHaveLength(1);
        expect(r.starts[1]![1]).toBeGreaterThan(r.clicks(MELEE)[0]!);
        expect(await r.left()).toEqual([]);
    });

    test('stays while something attacks', async () => {
        const r = await play([next(stand(60))], { on: [MELEE] });
        expect(r.sent.filter(c => c.tick < 60 && c.what.startsWith(MELEE))).toEqual([]);
        expect(isOn(r.shown[59]!, MELEE)).toBe(true);
    });
});

/** The first tick from `from` on with `name` off, or on. */
const firstTick = (r: Awaited<ReturnType<typeof play>>, name: string, on: boolean, from = 0) =>
    r.shown.findIndex((s, t) => !!s && t >= from && isOn(s, name) === on);

describe('a protection found on that does not work against what attacks', () => {
    test('goes off at once, however late the clicks land: against one none stops, and one that casts', async () => {
        for (const lag of LAGS)
            for (const foe of ['Aberrant specter', 'Infernal Mage']) {
                const r = await play([next(stand(30))], { foe, on: [MELEE] }, { lag: () => lag });
                expect([lag, foe, r.clicks(MELEE)]).toEqual([lag, foe, [1]]);
                expect([lag, foe, firstTick(r, MELEE, false)]).toEqual([lag, foe, 1 + lag]);
                expect(await r.left()).toEqual([]);
            }
    });

    test('one that works is left alone in the wait for a fight to end: it is the plan’s, no flick clicks it', async () => {
        const ends = defineTask({ ...stand(3), name: 'ends', handsOver: () => false });
        const r = await play([next(ends)], { foe: 'Black demon', on: [MELEE], quiet: 30 });
        expect(r.sent.filter(c => c.tick < 30 && c.what.startsWith(MELEE))).toEqual([]);
        expect(isOn(r.shown[29]!, MELEE)).toBe(true);
    });

    test('is not put back by an escape, nor left on by a plan that ends', async () => {
        /** Refused under attack: the plan disengages first. */
        const calm = defineTask({ ...stand(2), name: 'calm', startInCombat: () => false });
        const fled = await play([next(calm)], { foe: 'Infernal Mage', on: [MELEE], hot: true, quiet: 12 });
        expect(fled.sent.map(c => c.what)).toContain(`${MAGIC} on`);
        expect(fled.shown.flatMap((s, t) => (s && t > 12 && isOn(s, MELEE) ? [t] : []))).toEqual([]);
        expect(await fled.left()).toEqual([]);
        // One that works is the plan's, and stays.
        const kept = await play([next(calm)], { foe: 'Black demon', on: [MELEE], hot: true, quiet: 12 });
        expect(isOn(kept.shown[13]!, MELEE)).toBe(true);
        const over = await play(
            [next(stand(1))],
            { foe: 'Infernal Mage', on: [MELEE], hot: true },
            {},
            { until: () => true },
        );
        expect(await over.left()).toEqual([]);
    });

    test('stays while one of those that attack is stopped by it', async () => {
        const r = await play([next(stand(30))], { on: [MELEE], also: mage });
        expect(r.clicks(MELEE).filter(t => t < 30)).toEqual([]);
        expect(isOn(r.shown[29]!, MELEE)).toBe(true);
    });

    test('makes way for the one that works in the wait for a fight to end, with no tick lost to the off click', async () => {
        /** Ends in the fight, and leaves it to the engine to wait it out. */
        const ends = defineTask({ ...stand(3), name: 'ends', handsOver: () => false });
        for (const lag of LAGS) {
            const r = await play([next(ends)], { foe: 'Infernal Mage', on: [MELEE], quiet: 30 }, { lag: () => lag });
            const up = firstTick(r, MAGIC, true);
            expect([lag, up]).toEqual([lag, 3 + lag]);
            // Never off again while the mage is there, but for the tick a flick may straddle.
            const bare = r.shown.flatMap((s, t) => (s && t > up && t < 30 && !isOn(s, MAGIC) ? [t] : []));
            expect([lag, bare]).toEqual([lag, []]);
            expect(await r.left()).toEqual([]);
        }
    });
});

/** Among the blue dragons of Taverley, whose fire Protect from Magic stops; `points` Prayer points left. */
const inStretch =
    (points = 60): Also =>
    s => ({
        ...s,
        player: { ...s.player!, worldX: 2905, worldZ: 9801 },
        nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, x: 2906, z: 9801 })),
        prayers: { ...s.prayers, prayerPoints: points },
    });
const others = (r: Awaited<ReturnType<typeof play>>, name: string, from: number) =>
    r.shown.flatMap((s, t) => (s && t >= from && isOn(s, name) ? [t] : []));
describe('a protection found on in a dangerous stretch', () => {
    test('that is not the stretch’s goes off at once, attacked or not: its last points are worth more', async () => {
        for (const lag of LAGS) {
            const r = await play([next(stand(20))], { on: [MELEE], quiet: 0, also: inStretch(3) }, { lag: () => lag });
            expect([lag, r.clicks(MELEE)]).toEqual([lag, [0]]);
            expect([lag, others(r, MELEE, lag)]).toEqual([lag, []]);
        }
    });

    test('is not put back over the stretch’s own by an escape from a monster it works against', async () => {
        /** Refused under attack: the plan disengages first. */
        const calm = defineTask({ ...stand(2), name: 'calm', startInCombat: () => false });
        for (const lag of LAGS) {
            const r = await play(
                [next(calm)],
                { foe: 'Hellhound', on: [MELEE], hot: true, quiet: 12, also: inStretch() },
                { lag: () => lag },
            );
            const up = firstTick(r, MAGIC, true);
            expect([lag, up > 0 && up <= 2 + lag, others(r, MELEE, up)]).toEqual([lag, true, []]);
            expect(r.shown.slice(up, 12).every(s => isOn(s, MAGIC))).toBe(true);
            expect(await r.left()).toEqual([]);
        }
    });
});

test('the last flick of a fight still landing: the wait for the fight to end neither clicks against it nor has it off', async () => {
    /** Ends at once in the fight, and leaves it to the engine to wait it out. */
    const ends = defineTask({ ...stand(1), name: 'ends', handsOver: () => false });
    const out: unknown[] = [];
    for (const lag of [1, 2])
        for (let until = 14; until < 20; until++) {
            const fightOn = phase(combat, params([MELEE], true, 'Black demon'), {
                name: 'first',
                when: once('first'),
                until: v => v.state.tick >= until,
            });
            // The last flick straddles a tick: its on lands behind its off.
            const straddles = (_: number, what: string, tick: number) =>
                lag + (/flick on/.test(what) && tick >= until - 2 && tick <= until ? 1 : 0);
            const r = await play([fightOn, next(ends)], { foe: 'Black demon', quiet: 40 }, { lag: straddles });
            const bare = r.shown.flatMap((s, t) => (s && t >= until && t < 40 && !isOn(s, MELEE) ? [t] : []));
            if (bare.length > 1 || (await r.left()).length > 0) out.push([lag, until, bare]);
        }
    expect(out).toEqual([]);
});

test('a fight that takes over what a start found on flicks it in its first tick: no click on it is still landing', async () => {
    for (const lag of LAGS) {
        const again = phase(combat, params([MELEE, STRENGTH], true), {
            name: 'again',
            when: once('again'),
            until: v => v.state.tick >= ENDS,
        });
        const r = await play([again, next(leave)], { on: [MELEE, STRENGTH], quiet: ENDS + 2 }, { lag: () => lag });
        expect([lag, r.sent.find(c => /flick on/.test(c.what))?.tick]).toEqual([lag, 0]);
        expect(await r.left()).toEqual([]);
    }
});

describe("a flick's clicks that land up to 3 ticks late, its on behind its off", () => {
    test('the wait for a fight to end does not click on what is only landing', async () => {
        const ends = defineTask({ ...stand(1), name: 'ends', handsOver: () => false });
        const r = await play([next(ends)], { foe: 'Black demon', quiet: 20 }, { lag: straddled });
        expect(r.sent.filter(c => c.what === `${MELEE} on`)).toHaveLength(1);
        expect(r.sent.filter(c => /flick/.test(c.what)).length).toBeGreaterThan(6);
        expect(await r.left()).toEqual([]);
    });

    test('one of two whose click on is lost is switched on again beside the other, flicked every 3 ticks', async () => {
        let ons = 0;
        const lost = (what: string) => what === `${STRENGTH} flick on` && ++ons === 2;
        const r = await play([first([MELEE, STRENGTH])], { foe: 'Black demon' }, { drop: (_, what) => lost(what) });
        const off = r.shown.flatMap((s, t) => (s && t > 5 && t <= ENDS && !isOn(s, STRENGTH) ? [t] : []));
        expect(off.length).toBeGreaterThan(0);
        expect(off.length).toBeLessThanOrEqual(5);
    });
});

describe('the clicks a fight leaves behind', () => {
    test('one it found on is still its own after a state between the off and the on of its flick', async () => {
        // The offs land a tick before the ons.
        const again = phase(combat, params([MELEE, STRENGTH], true), {
            name: 'again',
            when: once('again'),
            until: v => v.state.tick >= ENDS,
        });
        const r = await play(
            [again, next(leave)],
            { on: [MELEE, STRENGTH], quiet: ENDS + 2 },
            { lag: (_, what) => (/flick on/.test(what) ? 2 : 1) },
        );
        expect(await r.left()).toEqual([]);
    });

    test("a flick's on that lands long after the run's end is seen off", async () => {
        const out: unknown[] = [];
        // The flicks' ons are later than their offs, by more than any other click is.
        for (const prayers of [[STRENGTH], [STRENGTH, REFLEXES], [MELEE, STRENGTH]])
            for (const lag of [2, 3, 4, 5])
                for (let until = 14; until < 24; until++) {
                    const fightOn = phase(combat, params(prayers, true), {
                        name: 'first',
                        when: once('first'),
                        until: v => v.state.tick >= until,
                    });
                    const r = await play(
                        [fightOn, next(stand(20))],
                        { quiet: until + 1 },
                        { lag: (_, what) => (/flick on/.test(what) ? lag : 1) },
                    );
                    const left = await r.left();
                    if (left.length > 0) out.push([prayers.length, lag, until, left]);
                }
        expect(out).toEqual([]);
    });

    test('the click on of a protection, still in flight as a failed fight is escaped from, is not clicked against', async () => {
        const out: unknown[] = [];
        for (const low of [1, 2, 3, 4])
            for (const lag of [1, 2, 3]) {
                // Low with nothing to eat from tick `low` on: the fight fails with its first click on the way.
                const starving: Also = (s, i) => ({
                    ...s,
                    inventory: i < low ? s.inventory : [],
                    player: { ...s.player!, hp: i < low ? 60 : 15 },
                });
                const fails = phase(combat, params([MELEE], false), {
                    name: 'first',
                    when: once('first'),
                    onFail: 'continue',
                });
                const r = await play([fails, next(stand(3))], { quiet: 30, also: starving }, { lag: () => lag });
                const ons = r.sent.filter(c => c.what === `${MELEE} on`).map(c => c.tick);
                const off = r.shown.flatMap((s, t) =>
                    s && t >= ons[0]! + lag && t < 30 && !isOn(s, MELEE) ? [t] : [],
                );
                const left = await r.left();
                if (off.length + left.length > 0 || ons.length !== 1) out.push({ low, lag, ons, off, left });
            }
        expect(out).toEqual([]);
    });

    test('stamps of an earlier client hide nothing: the fight puts its missing protection on at once', async () => {
        const sent: Sent[] = [];
        await simulate(combat, {
            params: params([MELEE], true),
            timeline: fight(),
            react: server(sent),
            owedPrayers: [{ name: MELEE, at: 5000, offs: 0, shields: true }],
            externalStop: s => (s.tick >= ENDS ? { reason: 'stopped', code: 'test' } : null),
        });
        expect(sent.find(c => c.what === `${MELEE} on`)?.tick ?? Infinity).toBeLessThanOrEqual(3);
    });
});

test('the protection of a wait whose fight is taken goes off with one click, though the run prays the same one itself', async () => {
    const TROLL = 'Mountain Troll';
    for (const quiet of [3, 4, 5, 6]) {
        const sent: Sent[] = [];
        // From `quiet` on the troll is still the bot's target and faces it no more.
        const turned: Also = (s, i) =>
            i < quiet
                ? s
                : world(s)
                      .npc(TROLL, x + 1, z, { index: 7, options: ['Attack'], combatLevel: 28 })
                      .fighting(7)
                      .build();
        const { result } = await simulate(combat, {
            params: params([MELEE], false, TROLL),
            timeline: fight({ foe: TROLL, quiet, hot: true, also: turned }),
            react: server(sent),
            externalStop: () => 'over',
            handsOver: (_, waited) => waited >= quiet,
            prayersGoOn: true,
        });
        expect(result.reason).toContain('fight handed over after');
        const clicks = sent.map(c => c.what).filter(w => w.startsWith(MELEE) && !w.includes('flick'));
        expect(clicks, `quiet from ${quiet}`).toEqual([`${MELEE} on`, `${MELEE} off`]);
    }
});

test("a run that ends as the last one's off is landing sends no second", async () => {
    const sent: Sent[] = [];
    await simulate(combat, {
        params: params([STRENGTH], false),
        timeline: fight({ on: [STRENGTH] }),
        react: server(sent),
        owedPrayers: [{ name: STRENGTH, at: 0, offs: 1 }],
        externalStop: () => 'over',
        handsOver: () => true,
        prayersGoOn: true,
    });
    expect(sent.filter(c => c.what.startsWith(STRENGTH))).toEqual([]);
});

test('against one that no protection stops, a protection goes off at once', async () => {
    const r = await play([first([MELEE], true, 'Aberrant specter'), next(stand(15))], { foe: 'Aberrant specter' });
    expect(r.clicks(MELEE)).toEqual([ENDS]);
    // One the data does not know may be hitting in melee.
    const unknown = await play([first([MELEE], true, 'Nobody'), next(stand(15))], { foe: 'Nobody' });
    expect(isOn(unknown.shown[ENDS + 10]!, MELEE)).toBe(true);
});

test('what the last runs owe is given to each run and recorded with it', async () => {
    const given: unknown[] = [];
    const sent: Sent[] = [];
    await simulatePlan(
        definePlan({
            name: 'test-plan',
            phases: [first([STRENGTH], false), next(leave)],
            until: v => v.runs('next') > 0,
        }),
        {
            timeline: fight(),
            react: server(sent),
            phaseRun: (run, inputs) => {
                given.push([inputs?.owedPrayers, inputs?.prayersGoOn]);
                return run;
            },
        },
    );
    expect(given).toEqual([
        [undefined, true],
        [[{ name: STRENGTH, at: ENDS, offs: 1 }], true],
    ]);
});

describe('an end the epilogue follows, both prayers on', () => {
    /** Nothing has attacked for long: one that attacks on sight may stand there all the same. */
    const long = { quiet: ENDS - 12 };
    const both = [MELEE, STRENGTH];
    const taken = next(combat, 'taken', params(both, false));

    test.each([
        ['one that attacks on sight near it', long, true],
        ['attacked', {}, true],
        ['nothing near', long, false],
    ])('%s: the protection stays only where it is not safe, the boost never', async (_, w, unsafe) => {
        const r = await play([first(both)], w, {}, { until: since(ENDS) }, { unsafeEnd: () => unsafe });
        expect(r.result.prayersKept).toEqual(unsafe ? [MELEE] : undefined);
        expect(await r.left()).toEqual(unsafe ? [MELEE] : []);
        expect(r.clicks(MELEE)).toHaveLength(unsafe ? 0 : 1);
    });

    test('over before the fight the prayers were handed to: the same', async () => {
        const r = await play([handing, taken], {}, {}, { until: ran('first') }, { unsafeEnd: () => true });
        expect(r.result.prayersKept).toEqual([MELEE]);
        expect(await r.left()).toEqual([MELEE]);
    });

    test('a run of its own: the same, and it does not wait for the one that stays', async () => {
        for (const unsafe of [true, false]) {
            const sent: Sent[] = [];
            const { result, driver } = await simulate(combat, {
                params: params(both, false),
                timeline: fight(long),
                react: server(sent),
                externalStop: s => (s.tick >= ENDS ? 'stopped' : null),
                unsafeEnd: () => unsafe,
            });
            expect(result.prayersKept).toEqual(unsafe ? [MELEE] : undefined);
            expect(PRAYERS.filter(p => isOn(driver.state(), p))).toEqual(unsafe ? [MELEE] : []);
        }
    });

    test('with no epilogue to follow it goes off, attacked or not; one found on at the start stays the plan’s', async () => {
        const off = await play([handing, taken], {}, {}, { until: ran('first') });
        expect(await off.left()).toEqual([]);
        const found = await play([next(stand(3))], { on: [MELEE], hot: true }, {}, {}, { unsafeEnd: () => true });
        expect(found.result.prayersKept).toBeUndefined();
        expect(await found.left()).toEqual([MELEE]);
    });
});
