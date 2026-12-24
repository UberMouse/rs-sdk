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
import { simulate, simulatePlan } from '../simulate';
import { world } from '../world';

const MELEE = 'Protect from Melee';
const MAGIC = 'Protect from Magic';
const STRENGTH = 'Ultimate Strength';
const REFLEXES = 'Incredible Reflexes';
const isOn = (s: BotWorldState, name: string) => prayerActive(s, prayerIndex(name)!);
const { worldX: x, worldZ: z } = world().build().player!;
/** The tick the first fight is ended on, with its target still on the bot. */
const ENDS = 20;

/** What is done to a prayer click, by its number: a server that is late, or that drops it (a player held by a script). */
interface Clicks {
    lag?: (n: number) => number;
    drop?: (n: number) => boolean;
}
interface Sent {
    tick: number;
    what: string;
}
/** A server's prayer clicks: each flips its prayer a tick later. `sent` gets every send with its tick. */
function server(sent: Sent[], { lag = () => 1, drop = () => false }: Clicks = {}): React {
    let n = 0;
    return walking((action, state) => {
        sent.push({ tick: state.tick, what: action.reason });
        if (action.type !== 'togglePrayer') return consume(action, state);
        const click = ++n;
        const from = state.tick + lag(click);
        if (drop(click)) return undefined;
        return s => {
            const activePrayers = s.prayers.activePrayers.map(
                (v, i) =>
                    // Out of points the server has every one off.
                    s.prayers.prayerPoints > 0 && (i === action.prayerIndex && s.tick >= from ? !v : v),
            );
            return { ...s, prayers: { ...s.prayers, activePrayers } };
        };
    });
}

interface World {
    foe?: string;
    /** The tick from which nothing attacks the bot. */
    quiet?: number;
    /** Every tick, by its number. */
    also?: (s: BotWorldState, i: number) => BotWorldState;
    on?: string[];
}
/** A monster on the bot from the second tick, hitting it every tick. */
const fight = ({ foe = 'Hill giant', quiet = 400, also = s => s, on = [] }: World = {}) =>
    world()
        .player({ hp: 60, maxHp: 60, combatLevel: 60 })
        .inv('Swordfish', 5, { id: 373, options: [{ text: 'Eat', opIndex: 1 }] })
        .series(200, (w, i) => {
            const hit = i > 0 && i < quiet;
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
const once = (name: string) => (v: PlanView) => v.runs(name) === 0;
const first = (prayers: string[], flicked = true, foe?: string) =>
    phase(combat, params(prayers, flicked, foe), {
        name: 'first',
        when: once('first'),
        until: v => v.state.tick >= ENDS,
    });
const next = (task: Phase['task'], name = 'next', p: object = {}) => phase(task, p, { name, when: once(name) });

/** Plays the phases once each on `w`; `shown` are the states by tick. */
async function play(phases: Phase[], w: World = {}, clicks: Clicks = {}, plan: object = {}) {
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
    test('a boost it left on goes off; a protection may be what the plan goes on under, and stays', async () => {
        const r = await play([next(leave), next(stand(3), 'then')], { on: [MELEE, STRENGTH], quiet: 8 });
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
