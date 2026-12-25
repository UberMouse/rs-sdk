// What a run that ends `done` in a fight does while the engine waits that fight out (lib/settle-protect.ts), and which
// prayers the plan's `disengage` may switch off.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { prayerActive, PRAYERS, prayerIndex } from '../../actions/prayer';
import { TimelineDriver } from '../../core/drivers/timeline';
import { ticks } from '../../core/op';
import { definePlan, phase } from '../../lib/plan';
import { NO_GAIN_AGAIN_TICKS, NO_GAIN_CODE, NO_GAIN_TICKS } from '../../lib/gain-watch';
import { prayerFlickGuard } from '../../lib/prayer-flick';
import { defineTask } from '../../lib/task';
import { ESCAPE_PHASE } from '../../lib/plan/escape';
import { PROTECTION_OFF_PHASE } from '../../lib/plan/own-prayers';
import { SETTLE_TICKS } from '../../lib/engine/finish';
import { MAX_UNSEEN_CLICKS } from '../../lib/settle-protect';
import disengageTask from '../../tasks/disengage';
import waitTask from '../../tasks/wait';
import { consume, type React, walking } from '../react';
import { simulate, simulatePlan } from '../simulate';
import { world } from '../world';

const MELEE = prayerIndex('Protect from Melee')!;
const MISSILES = prayerIndex('Protect from Missiles')!;
const EAT = [{ text: 'Eat', opIndex: 1 }];

const praying = (points: number, ...on: number[]): BotWorldState['prayers'] => ({
    activePrayers: PRAYERS.map((_, i) => on.includes(i)),
    prayerPoints: points,
    prayerLevel: 70,
});

const calm = world().player({ hp: 80, maxHp: 87 });
interface Fight {
    foe?: string;
    points?: number;
    on?: number[];
    /** The tick it ends on. */
    ends?: number;
    hp?: (tick: number) => number;
    food?: number;
    length?: number;
}
/** Calm on the first tick, attacked from the second. */
const fight = ({
    foe = 'Mountain Troll',
    points = 40,
    on = [],
    ends = 30,
    hp = () => 80,
    food = 0,
    length = 150,
}: Fight) =>
    calm
        .series(length, (w, i) => {
            const fighting = i > 0 && i < ends;
            const base = w
                .player({ hp: hp(i), inCombat: fighting, lastDamageTick: fighting ? i : -1 })
                .inv('Swordfish', food, { id: 373, options: EAT });
            return fighting ? base.npcBeside(foe, { attacking: true, index: 3 }) : base;
        })
        .map(s => ({ ...s, prayers: praying(points, ...on) }));

/** A click flips the prayer and the others of its group go off, as the server does it; a Swordfish heals 14. */
const server: React = (action, state) => {
    if (action.type !== 'togglePrayer') {
        const eaten = consume(action, state);
        return (
            eaten &&
            (s => {
                const now = eaten(s);
                return now === s ? s : { ...now, player: { ...now.player!, hp: now.player!.hp + 14 } };
            })
        );
    }
    const i = action.prayerIndex;
    return s => {
        const on = !s.prayers.activePrayers[i];
        const activePrayers = s.prayers.activePrayers.map((v, n) => (n === i ? on : v && !(on && n >= 12)));
        return { ...s, prayers: { ...s.prayers, activePrayers } };
    };
};
/** `server` with its prayer clicks landing `lag` ticks after they are sent. */
const late =
    (lag: number): React =>
    (a, state) => {
        const now = server(a, state);
        return now && a.type === 'togglePrayer' ? s => (s.tick < state.tick + lag ? { ...s } : now(s)) : now;
    };
/** Shows which protections were on by tick, a letter each: `.` for none. `split`: a tick starts between the off and the on of every flick. */
const watching = (timeline: BotWorldState[], lag: number, split = false) => {
    let shown = '';
    class Watched extends TimelineDriver {
        override async nextTick() {
            const s = await super.nextTick();
            const on = PRAYERS.filter((name, i) => name.startsWith('Protect') && prayerActive(s, i));
            shown += on[0]?.[14] ?? '.';
            return s;
        }
        override async send(action: BotAction) {
            if (split && action.type === 'togglePrayer' && action.reason.endsWith('flick on')) await this.nextTick();
            return super.send(action);
        }
    }
    return { driver: new Watched(timeline, { react: walking(late(lag)) }), shown: () => shown };
};
/** Plays `task` on `timeline`, and what `watching` shows of it. */
const bar = async (
    task: typeof waitTask | typeof disengageTask,
    params: object,
    timeline: BotWorldState[],
    lag: number,
    split = false,
) => {
    const { driver, shown } = watching(timeline, lag, split);
    await simulate(task as typeof waitTask, { params: params as { ticks: number }, driver });
    return shown();
};
const run = (f: Fight) => simulate(waitTask, { params: { ticks: 3 }, timeline: fight(f), react: walking(server) });
type Run = Awaited<ReturnType<typeof run>>;
const actions = (r: { driver: Run['driver'] }) => r.driver.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
const reasons = (r: { driver: Run['driver'] }) =>
    actions(r).flatMap(a => (a.type === 'togglePrayer' ? [a.reason] : []));
const onNow = (r: { driver: Run['driver'] }) => PRAYERS.filter((_, i) => r.driver.state().prayers.activePrayers[i]);

const low = (i: number) => (i < 10 ? 80 : 30);
const attacked = (on: number[], foe = 'Mountain Troll') => fight({ foe, on, ends: 20 }).slice(1);
const flee = (timeline: BotWorldState[], params = {}) =>
    simulate(disengageTask, { params, timeline, react: walking(server) });

/** `first` ends in the fight; `second` cannot start in one. */
const two = (task = waitTask) =>
    definePlan({
        name: 'test-plan',
        until: v => v.runs('second') >= 1,
        phases: [
            phase(task, { ticks: 3 }, { name: 'first', when: v => v.runs('first') === 0, onFail: 'continue' }),
            phase(waitTask, { ticks: 1 }, { name: 'second' }),
        ],
    });

/** `first` ends in the fight; `taker` can take it from tick `at` on, and stands in it. */
const takenAt = (at: number) => {
    const taker = { ...waitTask, name: 'taker', startInCombat: (_: unknown, s: BotWorldState) => s.tick >= at };
    return definePlan({
        name: 'test-plan',
        until: v => v.runs('taker') >= 1,
        phases: [
            phase(waitTask, { ticks: 3 }, { name: 'first', when: v => v.runs('first') === 0, onFail: 'continue' }),
            phase(taker as typeof waitTask, { ticks: 60 }, { name: 'taker' }),
        ],
    });
};

/** The ticks of its bites, HP low from tick `drop` on, each bite landing `lag` ticks after it. */
const bitesOf = async (at: number, drop: number, lag: number, food: number) => {
    const ate: number[] = [];
    const click = walking(late(lag));
    const r = await simulatePlan(takenAt(at), {
        timeline: fight({ hp: i => (i < drop ? 80 : 40), food }),
        react: (a, state) => {
            if (a.type !== 'useInventoryItem') return click(a, state);
            ate.push(state.tick);
            const eaten = server(a, state);
            return eaten && (s => (s.tick < state.tick + lag ? { ...s } : eaten(s)));
        },
    });
    return { r, ate };
};

/** As `server`, but a bite heals nothing: the hits keep pace with it. */
const bites: React = (a, s) => (a.type === 'useInventoryItem' ? consume(a, s) : server(a, s));

describe('a protection click that lands late', () => {
    test('is not undone by a second one: up from its landing to the end of the attack', async () => {
        for (const lag of [1, 2, 3]) {
            const settled = await bar(waitTask, { ticks: 3 }, fight({}), lag);
            const escaped = await bar(disengageTask, {}, fight({}).slice(1), lag);
            // The wait clicks on tick 3, the escape on tick 1; the attack ends on tick 30.
            expect([lag, settled.slice(3 + lag - 1, 29)]).toEqual([lag, 'e'.repeat(29 - 2 - lag)]);
            expect([lag, escaped.slice(lag - 1, 28)]).toEqual([lag, 'e'.repeat(29 - lag)]);
        }
    });
});

describe('the wait for a fight to end', () => {
    test('is under the protection against the attacker, flicked, and off again after it', async () => {
        const r = await run({});
        const sent = reasons(r);
        expect(sent[0]).toBe('Protect from Melee on');
        expect(sent.at(-1)).toBe('Protect from Melee off');
        // Off and on in pairs, often enough that the 5-tick drain timer never fires.
        const flicks = sent.filter(x => x.includes('flick'));
        expect(flicks.length).toBeGreaterThanOrEqual(2 * 6);
        expect(flicks.filter(x => x.endsWith('off'))).toHaveLength(flicks.length / 2);
        expect(onNow(r)).toEqual([]);
        expect(r.result.reason).toContain('fight settled');
        expect(r.result.prayersLeftOn).toBeUndefined();
    });

    test('protects a run with a flick of its own that ended before its prayers were on, and one flick runs at a time', async () => {
        const flicker = defineTask({
            name: 'flicker',
            description: 'test',
            params: z.object({}),
            guardsFor: p => [prayerFlickGuard('Protect from Melee', p)],
            outcomes: {},
            steps: [
                {
                    name: 'go',
                    when: () => true,
                    *run() {
                        yield* ticks(3);
                        return { done: 'went' };
                    },
                },
            ],
        });
        const r = await simulate(flicker, { params: {}, timeline: fight({}), react: walking(server) });
        const sent = reasons(r);
        expect(sent[0]).toBe('Protect from Melee on');
        const flicks = r.driver.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'togglePrayer' && c.action.reason?.includes('flick off') ? [c] : [],
        );
        expect(flicks.length).toBeGreaterThanOrEqual(6);
        // A flick every 3 ticks of about 24, not two of them.
        expect(flicks.length).toBeLessThanOrEqual(9);
        expect(onNow(r)).toEqual([]);
        expect(r.result.reason).toContain('fight settled');
    });

    test('prays against missiles beside a Thrower Troll', async () => {
        expect(reasons(await run({ foe: 'Thrower Troll' }))[0]).toBe('Protect from Missiles on');
    });

    test('clicks nothing beside an attacker that hits for next to nothing, or one it knows nothing of', async () => {
        for (const foe of ['Chicken', 'Hill giant', 'No such monster'])
            expect(reasons(await run({ foe })), foe).toEqual([]);
    });

    test('goes on through the fight with Dad under the prayer the plan keeps on, with no click of its own', async () => {
        const r = await run({ foe: 'Dad', points: 88, on: [MELEE], ends: 90 });
        expect(actions(r)).toEqual([]);
        expect(onNow(r)).toEqual(['Protect from Melee']);
        expect(r.result).toMatchObject({ status: 'done' });
        expect(r.result.reason).toMatch(/fight settled in 8\d ticks$/);
        const longer = await run({ foe: 'Dad', points: 88, on: [MELEE], ends: 140 });
        expect(actions(longer)).toEqual([]);
        expect(longer.result.reason).toEndWith(`still in combat after ${SETTLE_TICKS} ticks`);
    });

    test('a weak attacker beside the bot does not hide a Thrower Troll farther off', async () => {
        const timeline = fight({ foe: 'Chicken' }).map(s =>
            s.nearbyNpcs.length === 0
                ? s
                : {
                      ...s,
                      nearbyNpcs: [
                          ...s.nearbyNpcs,
                          ...world()
                              .npc('Thrower Troll', s.player!.worldX + 5, s.player!.worldZ, {
                                  attacking: true,
                                  index: 9,
                              })
                              .build().nearbyNpcs,
                      ],
                  },
        );
        const r = await simulate(waitTask, { params: { ticks: 3 }, timeline, react: walking(server) });
        expect(reasons(r)[0]).toBe('Protect from Missiles on');
    });

    test('a change of attacker never leaves the bot with no protection, whatever tick it falls on and however late the clicks land', async () => {
        for (const [at, lag] of [12, 13, 14].flatMap(t => [1, 2, 3].map(l => [t, l] as const))) {
            const other = fight({ foe: 'Thrower Troll' });
            const timeline = fight({}).map((s, i) => (i < at ? s : other[i]!));
            const bare: number[] = [];
            const react = walking(late(lag));
            const r = await simulate(waitTask, {
                params: { ticks: 3 },
                timeline,
                react: (a, s) => {
                    if (s.tick > at - 2 && s.tick < at + 8 && !s.prayers.activePrayers.includes(true))
                        bare.push(s.tick);
                    return react(a, s);
                },
            });
            expect(bare, `changed at ${at}, clicks after ${lag}`).toEqual([]);
            expect(onNow(r)).toEqual([]);
        }
    }, 30_000);

    test('the same where a tick starts between the clicks of every flick: the old prayer does not stay on', async () => {
        for (const [at, lag] of [12, 13, 14, 15].flatMap(t => [1, 2, 3].map(l => [t, l] as const))) {
            const other = fight({ foe: 'Thrower Troll' });
            const timeline = fight({}).map((s, i) => (i < at ? s : other[i]!));
            const shown = await bar(waitTask, { ticks: 3 }, timeline, lag, true);
            // Melee until the troll throws, Missiles from soon after to the end of the attack on tick 30.
            const right = shown.indexOf('i');
            expect([at, lag, right > 0 && right <= at + 4 + lag, shown.slice(right, 29).includes('e')], shown).toEqual([
                at,
                lag,
                true,
                false,
            ]);
        }
    }, 30_000);

    test('a fight taken in the wait is prayed through on: never bare, whatever tick it is taken on and however late the clicks land', async () => {
        for (const [at, lag] of [5, 6, 7, 8, 9, 10, 11].flatMap(t => [1, 2, 3].map(l => [t, l] as const))) {
            const plan = takenAt(at);
            const { driver, shown } = watching(fight({}), lag);
            const r = await simulatePlan(plan, { driver });
            const label = `taken at ${at}, clicks after ${lag}`;
            expect(r.runs.map(x => x.phase).slice(0, 2), label).toEqual(['first', 'taker']);
            expect(r.runs[0]!.result.reason, label).toContain('fight handed over after');
            // The wait clicks on tick 3; the attack ends on tick 30.
            expect(shown().slice(3 + lag - 1, 29), label).toBe('e'.repeat(29 - 2 - lag));
            expect(onNow(r), label).toEqual([]);
        }
    }, 30_000);

    test('a bite due around the tick the fight is taken on is eaten as in a wait that goes on: as soon, and as often', async () => {
        for (const at of [6, 8, 10])
            for (const drop of [at - 2, at - 1, at, at + 1, at + 2])
                for (const lag of [1, 2, 3]) {
                    const label = `taken at ${at}, low at ${drop}, landing after ${lag}`;
                    const taken = await bitesOf(at, drop, lag, 5);
                    const waited = await bitesOf(Infinity, drop, lag, 5);
                    expect(taken.r.runs[0]!.result.reason, label).toContain('fight handed over after');
                    expect(waited.r.runs[0]!.result.reason, label).toContain('fight settled');
                    expect(taken.ate.length, label).toBe(waited.ate.length);
                    expect(taken.ate[0]! - waited.ate[0]!, label).toBeLessThanOrEqual(1);
                }
    }, 60_000);

    test('low with nothing to eat: the fight is left, not taken', async () => {
        for (const drop of [5, 6, 7]) {
            const r = await simulatePlan(takenAt(7), {
                timeline: fight({ hp: i => (i < drop ? 80 : 30) }),
                react: walking(server),
            });
            expect(r.runs.map(x => x.phase).filter(p => p !== 'first')[0], `low at ${drop}`).toBe(ESCAPE_PHASE);
        }
    });

    test('it stops clicking when no click switches the prayer on', async () => {
        const r = await simulate(waitTask, { params: { ticks: 3 }, timeline: fight({}), react: walking() });
        expect(reasons(r)).toHaveLength(MAX_UNSEEN_CLICKS);
    });

    test('its first click is followed by the attack the click dropped', async () => {
        const timeline = fight({}).map(s =>
            s.nearbyNpcs.length === 0
                ? s
                : {
                      ...s,
                      player: {
                          ...s.player!,
                          combat: { ...s.player!.combat, targetType: 'npc' as const, targetIndex: 3 },
                      },
                  },
        );
        const r = await simulate(waitTask, { params: { ticks: 3 }, timeline, react: walking(server) });
        expect(
            actions(r)
                .slice(0, 2)
                .map(a => a.type),
        ).toEqual(['togglePrayer', 'interactNpc']);
    });

    test('leaves a prayer alone that does not protect, too', async () => {
        const r = await run({ on: [prayerIndex('Ultimate Strength')!] });
        expect(reasons(r)).toEqual([]);
    });

    test('ends after one bite at the eat line with no Prayer points left', async () => {
        const r = await run({ points: 0, hp: low, food: 14, ends: 140 });
        expect(actions(r).filter(a => a.type === 'useInventoryItem')).toHaveLength(1);
        expect(r.result).toMatchObject({ status: 'done', inCombat: true });
        expect(r.result.reason).toMatch(/still in combat after \d+ ticks, left at hp \d+\/87 with no Prayer points$/);
    });

    test('the same once the points run out in it', async () => {
        const timeline = fight({ hp: i => (i < 40 ? 80 : 30), food: 14, ends: 140 }).map((s, i) =>
            i < 30 ? s : { ...s, prayers: praying(0) },
        );
        const r = await simulate(waitTask, { params: { ticks: 3 }, timeline, react: walking(server) });
        expect(actions(r).filter(a => a.type === 'useInventoryItem')).toHaveLength(1);
        expect(r.result.reason).toContain('with no Prayer points');
    });

    test('with points it eats on and waits on', async () => {
        const r = await run({ hp: i => (i < 10 || i > 12 ? 80 : 30), food: 14, ends: 60 });
        expect(actions(r).filter(a => a.type === 'useInventoryItem').length).toBeGreaterThan(0);
        expect(r.result.reason).toContain('fight settled');
    });

    test('a wait that fails leaves its protection on and names it', async () => {
        const r = await run({ hp: low, ends: 140 });
        expect(r.result).toMatchObject({ status: 'failed', prayersLeftOn: ['Protect from Melee'] });
        expect(onNow(r)).toEqual(['Protect from Melee']);
    });
});

describe('the prayers `disengage` switches off', () => {
    test('are not the ones the plan had on', async () => {
        const r = await flee(attacked([MELEE]));
        expect(r.result.status).toBe('done');
        expect(reasons(r)).toEqual([]);
        expect(onNow(r)).toEqual(['Protect from Melee']);
    });

    test('are its own, and the ones the failed run handed on', async () => {
        const own = await flee(attacked([]));
        expect(reasons(own)).toEqual(['Protect from Melee on', 'Protect from Melee off']);
        const handed = await flee(attacked([MELEE]), { prayed: ['Protect from Melee'] });
        expect(onNow(handed)).toEqual([]);
    });

    test('and the plan’s is back on where its own took its place', async () => {
        const r = await flee(attacked([MELEE], 'Thrower Troll'));
        expect(actions(r).some(a => a.type === 'togglePrayer' && a.prayerIndex === MISSILES)).toBe(true);
        expect(onNow(r)).toEqual(['Protect from Melee']);
    });

    test('a plan whose phase fails in the wait has the protection off again once out', async () => {
        const plan = definePlan({
            name: 'test-plan',
            until: v => v.runs('second') >= 1,
            phases: [
                phase(waitTask, { ticks: 3 }, { name: 'first', when: v => v.runs('first') === 0, onFail: 'continue' }),
                phase(waitTask, { ticks: 1 }, { name: 'second' }),
            ],
        });
        const timeline = fight({ hp: i => (i < 10 ? 80 : 30), ends: 40, length: 400 });
        const r = await simulatePlan(plan, { timeline, react: walking(server) });
        expect(r.runs.map(x => x.phase).slice(0, 2)).toEqual(['first', ESCAPE_PHASE]);
        expect(onNow(r)).toEqual([]);
    });

    test('a failed wait whose last bite lifts HP over the eat line has it off again too', async () => {
        const timeline = fight({ hp: i => (i < 10 ? 80 : 30), food: 14, ends: 100, length: 400 });
        const r = await simulatePlan(two(), { timeline, react: walking(bites) });
        expect(r.runs[0]!.result).toMatchObject({ status: 'failed', prayersLeftOn: ['Protect from Melee'] });
        expect(r.runs.map(x => x.phase)).toContain(ESCAPE_PHASE);
        expect(onNow(r)).toEqual([]);
    });

    test('a second `disengage` switches off what a first left on when its time ran out', async () => {
        const timeline = attacked([]).slice(0, 1);
        const long = fight({ ends: 260, length: 700 }).slice(1);
        const r = await simulatePlan(two(), { timeline: [...timeline, ...long], react: walking(server) });
        expect(r.runs.filter(x => x.phase === ESCAPE_PHASE).length).toBeGreaterThan(1);
        expect(r.result.status).toBe('done');
        expect(onNow(r)).toEqual([]);
    });

    test('a wait that ends on an open dialog has it off once the dialog is gone', async () => {
        const talking = { ...waitTask, name: 'wait', allow: ['dialog' as const] } as typeof waitTask;
        const open = world().dialog({ text: 'Hello there.' }).build().dialog;
        const timeline = fight({ ends: 30, length: 200 }).map((s, i) =>
            i >= 28 && i < 45 ? { ...s, dialog: open } : s,
        );
        const def = definePlan({
            name: 'test-plan',
            until: v => v.runs('last') >= 1,
            phases: [
                phase(talking, { ticks: 3 }, { name: 'first', when: v => v.runs('first') === 0, onFail: 'continue' }),
                phase(talking, { ticks: 20 }, { name: 'mid', when: v => v.runs('mid') === 0 }),
                phase(waitTask, { ticks: 1 }, { name: 'last' }),
            ],
        });
        const r = await simulatePlan(def, { timeline, react: walking(server) });
        expect(r.runs[0]!.result.prayersLeftOn).toEqual(['Protect from Melee']);
        expect(r.runs.map(x => x.phase)).toEqual(['first', 'mid', PROTECTION_OFF_PHASE, 'last']);
        expect(onNow(r)).toEqual([]);
    });
});

/** Swings at a troll for ever, its prayer flicked, and gains nothing. */
const trapped = defineTask({
    name: 'trapped',
    description: 'test',
    params: z.object({}),
    guardsFor: p => [prayerFlickGuard('Protect from Melee', p)],
    outcomes: {},
    startInCombat: () => true,
    steps: [
        {
            name: 'swing',
            when: () => true,
            *run() {
                yield* ticks(3);
            },
        },
    ],
});

describe('a plan that ends for want of a gain in a fight', () => {
    const END = NO_GAIN_TICKS + NO_GAIN_AGAIN_TICKS;
    /** At 40% with nothing to eat as it ends, the troll on it for `more` ticks. */
    const stuckFight = (more: number) =>
        fight({ hp: i => (i <= END ? 80 - Math.floor(i / 200) : 35), ends: END + more, length: END + more + 50 });
    /** Played with the troll on it for `more` ticks after the end; `bare` is the longest its prayer was off in them. */
    const played = async (more: number) => {
        const till = END + more;
        let on = false;
        let since = 0;
        let bare = 0;
        const noted: React = (a, now) => {
            if (a.type === 'togglePrayer' && a.prayerIndex === MELEE && now.tick < till) {
                if (!on && now.tick >= END) bare = Math.max(bare, now.tick - Math.max(since, END));
                on = !on;
                since = now.tick;
            }
            return server(a, now);
        };
        const r = await simulatePlan(
            definePlan({ name: 'p', phases: [phase(trapped, {}, { onFail: 'retry' })], until: () => false }),
            { timeline: stuckFight(more), react: walking(noted) },
        );
        return { ...r, bare: on ? bare : Math.max(bare, till - since) };
    };

    test('gets away first, protected until nothing attacks it', async () => {
        for (const more of [30, 90]) {
            const r = await played(more);
            expect(r.result.code).toBe(NO_GAIN_CODE);
            expect(r.driver.state().tick).toBeGreaterThanOrEqual(END + more);
            expect(r.bare).toBeLessThanOrEqual(1);
            expect(onNow(r)).toEqual([]);
        }
    }, 30_000);

    test('disengages from one that never lets go of it', async () => {
        const r = await played(400);
        expect(r.runs.at(-1)!.phase).toBe(ESCAPE_PHASE);
        expect(r.result.code).toBe(NO_GAIN_CODE);
        expect(r.bare).toBeLessThanOrEqual(1);
    }, 30_000);

    /**
     * Trolls that hit for 5 each, every fourth tick from `from` on, while the bot is near and has no prayer against
     * them: one beside it, and with `thrower` one five tiles off.
     */
    class Trolls extends TimelineDriver {
        on = new Set<number>();
        tick = 0;
        at = { x: 3200, z: 3200 };
        goal: { x: number; z: number } | null = null;
        shown: BotWorldState;
        constructor(
            public hp: number,
            public points: number,
            readonly thrower: boolean,
            readonly from: number,
        ) {
            super([calm.build()]);
            this.shown = this.show();
        }
        get near() {
            return this.tick >= this.from && Math.hypot(this.at.x - 3200, this.at.z - 3200) < 10;
        }
        override state() {
            return this.shown;
        }
        override now() {
            return this.tick * 400;
        }
        override get ticksElapsed() {
            return this.tick;
        }
        override async send(a: BotAction) {
            if (a.type === 'togglePrayer' && !this.on.delete(a.prayerIndex) && this.points > 0) {
                // one protection at a time
                this.on.clear();
                this.on.add(a.prayerIndex);
            }
            if (a.type === 'walkTo') this.goal = { x: a.x, z: a.z };
            return { success: true, message: 'ok' };
        }
        override async nextTick() {
            await Promise.resolve();
            this.tick++;
            // it goes to and fro until then: one that stands still is stuck
            if (this.tick < this.from) this.at.z = 3200 + (Math.floor(this.tick / 8) % 2);
            for (let i = 0; i < 2 && this.goal; i++) {
                this.at.x += Math.sign(this.goal.x - this.at.x);
                this.at.z += Math.sign(this.goal.z - this.at.z);
            }
            if (this.near && this.tick % 5 === 0) this.points = Math.max(0, this.points - 1);
            if (this.points === 0) this.on.clear();
            if (this.near && this.tick % 4 === 0) {
                const hits = [MELEE, ...(this.thrower ? [MISSILES] : [])].filter(i => !this.on.has(i)).length;
                this.hp = Math.max(0, this.hp - 5 * hits);
            }
            return (this.shown = this.show());
        }
        show(): BotWorldState {
            const { near, at, tick } = this;
            let w = world()
                .tick(tick)
                .player({ at, hp: this.hp, maxHp: 99, inCombat: near, lastDamageTick: near ? tick : -1 });
            if (near) w = w.npcBeside('Mountain Troll', { attacking: true, index: 3 });
            if (near && this.thrower) w = w.npc('Thrower Troll', at.x + 5, at.z, { attacking: true, index: 4 });
            return { ...w.build(), prayers: praying(this.points, ...this.on) };
        }
    }

    test('gets away at once, with a prayer or without: the wait would be paid for in Hitpoints', async () => {
        // a walk that flees goes on at low HP with no food: no guard of its own ends a wait
        const walker = { ...trapped, guardsFor: () => [], keepGoingWithoutFood: () => true };
        const ordinary = { ...trapped, guardsFor: () => [] };
        for (const [task, hp, points, thrower] of [
            [walker, 30, 0, false],
            [walker, 30, 4, false],
            [walker, 30, 40, true],
            [ordinary, 99, 0, false],
            [ordinary, 99, 40, true],
        ] as const) {
            const driver = new Trolls(hp, points, thrower, END - 2);
            const { runs, result } = await simulatePlan(
                definePlan({ name: 'p', phases: [phase(task, {}, { onFail: 'retry' })], until: () => false }),
                { driver },
            );
            expect(runs.at(-1)!.phase).toBe(ESCAPE_PHASE);
            expect(result.code).toBe(NO_GAIN_CODE);
            expect(driver.near).toBe(false);
            const by = `${task === walker ? 'walker' : 'ordinary'} ${hp} hp, ${points} points, thrower ${thrower}`;
            expect({ by, lost: hp - driver.hp, ok: hp - driver.hp <= 15 }).toMatchObject({ by, ok: true });
            expect(driver.tick).toBeLessThan(END + 20);
        }
    }, 30_000);
});
