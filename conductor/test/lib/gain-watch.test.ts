import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { z } from 'zod/v4';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import { send, wait } from '../../core/op';
import {
    GainWatch,
    MAX_EXCUSED_TICKS,
    NO_GAIN_AGAIN_TICKS,
    NO_GAIN_CODE,
    NO_GAIN_ENDS,
    NO_GAIN_TICKS,
    MAX_STEP_TICKS,
    type QuietLine,
    REST_POINT_TICKS,
} from '../../lib/gain-watch';
import { definePlan, phase, type Phase, type PhaseOptions, type PlanDef, type PlanView } from '../../lib/plan';
import { defineTask } from '../../lib/task';
import waitTask from '../../tasks/wait';
import { act } from '../core/fixtures';
import { withQuestJournal } from '../journal';
import { consume } from '../react';
import { simulatePlan } from '../simulate';
import { attackedFrom, LUMBRIDGE, world, type World } from '../world';

const BASE = () => world().skill('Slayer', 20, 5000).skill('Agility', 1, 0).player({ hp: 40, maxHp: 53 });
/** `w` some ticks after tick 0. */
const at = (w: World, tick: number) => w.tick(tick).build();

/** What a watch makes of these states, each some ticks after the last. */
function quietAfter(states: World[], step = 100): number {
    const w = new GainWatch();
    states.forEach((s, i) => w.observe(at(s, i * step)));
    return w.quiet;
}

const hurt = (hp: number, food: number) =>
    BASE()
        .player({ hp, maxHp: 53, at: { x: LUMBRIDGE.x + (hp % 2), z: LUMBRIDGE.z } })
        .inv('Salmon', food, { id: 329 });
const drunk = (name: string, id: number) => BASE().inv(name, 1, { id });
const bones = (n: number) => (n ? BASE().inv('Big bones', n) : BASE());

/** The ticks until it is `over`, at most 20,000, for a bot that stands where and as hurt as this says. */
const ticksTillOver = (is: (tick: number) => { hp: number; east?: number }) => {
    const w = new GainWatch();
    for (let t = 0; t < 20_000; t += 10) {
        const { hp, east = 0 } = is(t);
        w.observe(at(BASE().player({ hp, maxHp: 99, at: { x: LUMBRIDGE.x + east, z: LUMBRIDGE.z } }), t));
        if (w.over()) return t;
    }
    return Infinity;
};

/** Back one by one in a fight to and fro. */
const fight = (tick: number) => ({ hp: 40 + Math.floor(tick / REST_POINT_TICKS), east: (tick / 10) % 2 });
/** Hitpoints coming back to 80, from 20. */
const healing = (tick: number) => Math.min(80, 20 + Math.floor(tick / REST_POINT_TICKS));
const healed = (v: PlanView) => v.hp.current >= v.hp.max;

/** Eadgar's Ruse as its journal says it, by what is in the pack. */
const read = (i: number) => withQuestJournal(at(BASE(), i * 100), 'eadgar', [i % 2 ? 'I have it' : 'I need it']);

describe('GainWatch', () => {
    test('XP and more of an item than was held since the last XP are gains', () => {
        expect(quietAfter([BASE(), BASE().skill('Slayer', 20, 5001)])).toBe(0);
        expect(quietAfter([BASE().inv('Coins', 5), BASE().inv('Coins', 6)])).toBe(0);
    });

    test('tiles, Hitpoints up and down, food eaten and doses drunk are none', () => {
        expect(quietAfter([hurt(40, 3), hurt(41, 3), hurt(20, 3), hurt(40, 2), hurt(41, 2)])).toBe(400);
        expect(
            quietAfter([
                drunk('Prayer potion(4)', 2434),
                drunk('Prayer potion(3)', 139),
                drunk('Prayer potion(1)', 143),
                drunk('Vial', 229),
            ]),
        ).toBe(300);
        expect(quietAfter([drunk('Cake', 1891), drunk('2/3 cake', 1893), drunk('Slice of cake', 1895)])).toBe(200);
    });

    test('what is dropped and picked up again is no gain', () => {
        expect(quietAfter([bones(1), bones(0), bones(1), bones(0), bones(1)])).toBe(400);
    });

    test('a client that counts from 0 again takes nothing off the count', () => {
        const w = new GainWatch();
        for (const tick of [1000, 1400, 0, 50]) w.observe(at(BASE(), tick));
        expect(w.quiet).toBe(450);
    });

    test('resting from a quarter of the Hitpoints to all of them is not too long, and nothing after it is let off', () => {
        const rested = 74 * REST_POINT_TICKS;
        const t = ticksTillOver(tick => ({ hp: Math.min(99, 25 + Math.floor(tick / REST_POINT_TICKS)) }));
        expect(t).toBeGreaterThanOrEqual(rested + NO_GAIN_TICKS);
        expect(t).toBeLessThan(rested + NO_GAIN_TICKS + 50);
    });

    test('a loop that is hurt and rests again ends, and Hitpoints that come back in a fight to and fro let nothing off', () => {
        // to 60 and back to 50 again and again: 99 points in all
        const loop = ticksTillOver(tick => ({ hp: 50 + (Math.floor(tick / REST_POINT_TICKS) % 11) }));
        expect(loop).toBeLessThan(110 * REST_POINT_TICKS + NO_GAIN_TICKS + 200);
        expect(ticksTillOver(fight)).toBe(NO_GAIN_TICKS);
    });

    test('a journal that goes to and fro between two texts is a gain once', () => {
        const w = new GainWatch();
        for (let i = 0; i < 40; i++) w.observe(read(i));
        expect(w.last).toMatchObject({ gain: 'journal' });
        expect(w.quiet).toBe(3800);
    });

    test("another client's count, or an outage, is no long time without a gain", () => {
        const w = new GainWatch();
        for (const tick of [8000, 0, 8001, 8002]) w.observe(at(BASE(), tick));
        expect(w.quiet).toBe(MAX_STEP_TICKS + 1);
    });

    test('a plan that begins has the whole time, whatever the one before it did not gain', () => {
        const w = new GainWatch();
        for (let t = 0; t <= 10_000; t += 100) w.observe(at(BASE(), t));
        w.strike(false);
        w.begin();
        expect(w.over(1)).toBe(false);
        // nor the ticks from the last state before it to its first
        for (let t = 10_500; t < 10_500 + NO_GAIN_TICKS; t += 100) w.observe(at(BASE(), t));
        expect(w.over()).toBe(false);
        w.observe(at(BASE(), 10_500 + NO_GAIN_TICKS));
        expect(w.over()).toBe(true);
    });

    test('a leg that slows to a crawl beside its own pace is said once, and that it is back', () => {
        const said: QuietLine[] = [];
        const w = new GainWatch(l => l.slow !== undefined && said.push(l));
        w.begin();
        let xp = 5000;
        for (let t = 0; t <= 60_000; t += 100) {
            const crawls = t > 15_000 && t <= 40_000;
            xp += crawls ? (t % 2900 === 0 ? 1 : 0) : 100;
            w.observe(at(BASE().skill('Slayer', 20, xp), t));
        }
        expect(said.map(l => !!l.slow)).toEqual([true, false]);
        expect(said[0]!.slow).toMatch(/ XP a 1,000 ticks, 1000 before$/);
    });

    test('says it each 1,000 ticks and once it gains again', () => {
        const said: QuietLine[] = [];
        const w = new GainWatch(l => said.push(l));
        w.at = 'plan/fight';
        for (let t = 0; t <= 2500; t += 10) w.observe(at(BASE(), t));
        w.observe(at(BASE().skill('Slayer', 20, 5001), 2510));
        expect(said).toEqual([1000, 2000, 0].map(ticks => ({ ticks, at: 'plan/fight' })));
    });
});

/** The recorded fight of 2026-12-24: to and fro between two tiles, Hitpoints going down and coming back, nothing hit. */
const trap = (more: Partial<Parameters<typeof defineTask>[0]> = {}) =>
    defineTask({
        name: 'trap',
        description: 'gain test: to and fro for ever',
        params: z.object({}),
        steps: [
            {
                name: 'fight',
                when: () => true,
                *run() {
                    yield* send(act('attack'));
                    yield* wait('a hit', () => false, 3);
                },
            },
        ],
        ...(more as object),
    });

/** The world by itself: a troll out of reach that drives the bot to and fro, its Hitpoints up and down. */
const toAndFro = (start: World, edit?: (s: World, tick: number) => World): BotWorldState[] => {
    const tiles = [0, 1].map(i => at(start.player({ at: { x: LUMBRIDGE.x + i, z: LUMBRIDGE.z }, hp: 40 - i }), 0));
    return Array.from({ length: 13_000 }, (_, tick) => {
        const s = { ...tiles[tick % 2]!, tick };
        return edit ? edit(world(s), tick).build() : s;
    });
};
const gainXp = (s: BotWorldState): BotWorldState => ({
    ...s,
    skills: s.skills.map(k => ({ ...k, experience: k.experience + 1 })),
});
const react = (a: BotAction, s: BotWorldState): Effect | undefined => (a.reason === 'gain' ? gainXp : consume(a, s));
const TRAPPED = toAndFro(BASE());

/** Gains 1 XP and is done. */
const gain = defineTask({
    name: 'gain',
    description: 'gain test: a kill',
    params: z.object({}),
    steps: [
        {
            name: 'gain',
            when: () => true,
            *run(ctx) {
                const xp = ctx.state().skills[0]!.experience;
                yield* send(act('gain'));
                yield* wait('xp', s => s.skills[0]!.experience > xp, 5);
                return { done: 'killed one' };
            },
        },
    ],
});

const play = async (phases: Phase[], timeline: BotWorldState[] = TRAPPED, progress?: (v: PlanView) => number) => {
    const r = await simulatePlan(definePlan({ name: 'p', phases, progress, until: () => false }), {
        timeline,
        react,
    });
    return { ...r, ran: r.runs.map(x => x.phase), ticks: r.driver.state().tick };
};
const trapped = (o: PhaseOptions = {}, task = trap()) => phase(task, {}, o);

/** The trap in a plan with this limit. */
const slow = (noGain: PlanDef['noGain']) => definePlan({ name: 'p', phases: [trapped()], until: () => false, noGain });

/** Under attack below the eat line as the time is up at 3000; the guard has eaten by 3002. */
const low = (w: World, tick: number) =>
    tick >= 2999 && tick < 3003
        ? attackedFrom(w.player({ hp: 5 }), tick).inv('Salmon', 3, { id: 329 })
        : w.inv('Salmon', 3, { id: 329 });
const waits = (n: number) =>
    Array.from({ length: n }, (_, i) =>
        phase(waitTask, { ticks: 1500 }, { name: `wait${i}`, when: v => v.runs(`wait${i}`) === 0 }),
    );

// 3,000 ticks and more of a whole plan
setDefaultTimeout(30_000);

describe('a plan whose runs gain nothing', () => {
    test('ends the run, chooses again whatever onFail says, then ends itself, all within the limits', async () => {
        const r = await play([trapped()]);
        expect(r.ran).toEqual(['trap', 'trap']);
        expect(r.runs.map(x => [x.result.status, x.result.code])).toEqual([
            ['stuck', NO_GAIN_CODE],
            ['stuck', NO_GAIN_CODE],
        ]);
        expect(r.result.status).toBe('stuck');
        expect(r.result.code).toBe(NO_GAIN_CODE);
        expect(r.result.failedPhase).toBe('trap');
        expect(r.ticks).toBeGreaterThanOrEqual(NO_GAIN_TICKS + NO_GAIN_AGAIN_TICKS);
        expect(r.ticks).toBeLessThan(NO_GAIN_TICKS + NO_GAIN_AGAIN_TICKS + 50);
    });

    test('lets a phase that comes next take over after the first', async () => {
        const r = await play([trapped({ onFail: 'continue' }), phase(gain, {}, { when: v => !v.lastDone('gain') })]);
        expect(r.ran.slice(0, 3)).toEqual(['trap', 'gain', 'trap']);
    });

    test('a trap that opens for one kill each time ends the plan at the third end', async () => {
        const r = await play([
            phase(gain, {}, { when: v => v.last?.code === NO_GAIN_CODE }),
            trapped({ onFail: 'retry', maxFails: 99 }),
        ]);
        expect(r.ran).toEqual(['trap', 'gain', 'trap', 'gain', 'trap']);
        expect(NO_GAIN_ENDS).toBe(3);
        expect(r.result.code).toBe(NO_GAIN_CODE);
        expect(r.ticks).toBeLessThan(NO_GAIN_ENDS * (NO_GAIN_TICKS + 50));
    });

    test('is not ended in the ticks it is under attack below the eat line with food held', async () => {
        const r = await play([trapped()], toAndFro(BASE(), low));
        const stop = r.runs[0]!.events.find(e => e.type === 'external-stop');
        expect(stop).toMatchObject({ code: NO_GAIN_CODE, tick: 3002 });
    });

    test('a long walk with nothing gained, and a talk after it, end by themselves', async () => {
        const walk = defineTask({
            name: 'walk',
            description: 'gain test: a walk and a talk of 2,900 ticks',
            params: z.object({}),
            stepTimeoutMs: 3000 * 400,
            steps: [
                {
                    name: 'walk',
                    when: () => true,
                    *run() {
                        yield* wait('there', s => s.tick >= 2900, 2950);
                        return { done: 'there' };
                    },
                },
            ],
        });
        const r = await play([
            phase(walk, {}, { when: v => v.runs('walk') === 0 }),
            phase(gain, {}, { when: v => v.runs('gain') === 0 }),
        ]);
        expect(r.ran).toEqual(['walk', 'gain']);
        expect(r.runs.map(x => x.result.status)).toEqual(['done', 'done']);
    });

    test('a declared wait is not counted, up to a bound', async () => {
        const once = await play([...waits(2), phase(gain, {}, { when: v => v.runs('gain') === 0 })]);
        expect(once.runs.map(x => x.result.status)).toEqual(['done', 'done', 'done']);
        expect(MAX_EXCUSED_TICKS).toBe(3000);
        // for ever: the excused ticks, then the limit
        const forever = await play([
            phase(waitTask, { ticks: 1500 }, { until: v => v.state.tick % 1400 === 1399 }),
            trapped(),
        ]);
        expect(forever.result.code).toBe(NO_GAIN_CODE);
        expect(forever.ticks).toBeLessThan(MAX_EXCUSED_TICKS + NO_GAIN_TICKS + NO_GAIN_AGAIN_TICKS + 100);
    });

    test('a plan that rests in runs of `wait` for thousands of ticks goes on, and is not ended after it', async () => {
        const start = at(BASE(), 0);
        const resting = Array.from({ length: 9000 }, (_, tick) => ({
            ...start,
            tick,
            player: { ...start.player!, hp: healing(tick), maxHp: 80 },
        }));
        const rest = phase(
            waitTask,
            { ticks: 1000 },
            { name: 'rest', when: v => !healed(v), until: healed, onFail: 'retry' },
        );
        const r = await play(
            [rest, phase(gain, {}, { when: v => healed(v) && v.runs('gain') === 0 })],
            resting,
            v => v.hp.current,
        );
        expect(r.runs.at(-1)!.phase).toBe('gain');
        expect(r.runs.every(x => x.result.status === 'done')).toBe(true);
        expect(r.ticks).toBeGreaterThanOrEqual(6000);
    });

    test('a phase alone in its plan is chosen again though it `continue`s', async () => {
        const r = await play([trapped({ onFail: 'continue' })]);
        expect(r.ran).toEqual(['trap', 'trap']);
        expect(r.result.code).toBe(NO_GAIN_CODE);
    });

    test('a plan may state a longer limit with its reason, not a shorter one or none', async () => {
        const r = await simulatePlan(slow({ ticks: 5000, why: 'a test' }), { timeline: TRAPPED, react });
        expect(r.runs[0]!.result.durationMs / 400).toBeGreaterThanOrEqual(5000);
        expect(r.result.code).toBe(NO_GAIN_CODE);
        for (const noGain of [
            { ticks: 100, why: 'short' },
            { ticks: Infinity, why: 'none' },
            { ticks: 5000, why: ' ' },
        ])
            expect(() => slow(noGain)).toThrow('noGain');
    });
});
