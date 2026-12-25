import { describe, expect, test } from 'bun:test';
import { AWAY_MS, freshAlarm, IDLE_MS, type Look, look, overLine, RESTARTS_AN_HOUR } from '../../lib/run-alarm';

const T0 = Date.parse('2026-12-23T00:00:00Z');
const MIN = 60_000;
const line = (min: number, text: string) => `${new Date(T0 + min * MIN).toISOString()} ${text}`;
const AT = { xp: 100, x: 3200, z: 3200, phase: 'p1' };
const START = [line(0, 'supervising route r'), line(0, 'route started')];

/** `n` starts of the route after the first, each for `why`. */
const restarted = (n: number, why: string) => [
    ...START,
    ...Array.from({ length: n }, (_, i) => [line(i + 1, why), line(i + 1, 'route started')]).flat(),
];

/** Looks each minute from `from` to `to`; the texts of the messages it left. */
function watch(from: number, to: number, at: (min: number) => Partial<Look>, state = freshAlarm(T0)) {
    for (let min = from; min <= to; min++) {
        const base: Look = {
            now: T0 + min * MIN,
            log: START,
            playing: { ...AT, xp: min },
            revived: null,
            diskFreeGb: 50,
        };
        state = look(state, { ...base, ...at(min) }, 'bot');
    }
    return { state, texts: state.outbox.map(m => m.text) };
}

const diedAt60And90 = (m: number) => [
    ...START,
    ...[60, 90].filter(x => x <= m).map(x => line(x, 'waiting for changed code or a route-reload: died')),
    line(m, 'could not log the bot out, its playtime may run: why'),
];

const nothingLeft = (m: number) => [
    ...START,
    ...Array.from({ length: Math.floor(m / 10) }, (_, i) => [
        line(i * 10 + 9, 'route started'),
        line(i * 10 + 10, `nothing left to play until this is fixed: leg: ${i} coins short`),
    ]).flat(),
];

/** Logged out from minute 5 on, for a shelf. */
const shelfWait = (until: number) =>
    watch(1, until, m => ({
        log: m < 5 ? START : [...START, line(5, 'waiting 15 minutes for a shelf (leg: why)')],
        playing: m < 5 ? { ...AT, xp: m } : null,
    })).texts;

const toAndFro = (m: number) => ({ playing: { ...AT, x: m % 2 } });

const every6 = (m: number) =>
    Array.from({ length: Math.floor(m / 6) + 1 }, (_, i) => [
        line(i * 6, 'route started'),
        line(i * 6 + 1, 'waiting 5 minutes for a shelf (leg: why)'),
    ]).flat();

/** What the state holds of the ticks without a gain after these lines. */
const after = (...said: string[]) =>
    watch(1, 9, () => ({ log: [...START, ...said.map((t, i) => line(i + 1, t))] })).state.noGainTicks;

const slowAfter = (...said: string[]) =>
    watch(1, 9, () => ({ log: [...START, ...said.map((t, i) => line(i + 1, t))] })).state.slow;

describe('the messages of a run', () => {
    test('a run that plays says nothing', () => {
        expect(watch(1, 300, () => ({})).texts).toEqual([]);
    });

    test('holds the ticks without a gain that the run last said, until it gains again or a new route starts', () => {
        const quiet = ['no gain for 1000 ticks at slayer/fight', 'no gain for 2000 ticks at slayer/fight'];
        expect(after()).toBe(0);
        expect(after(...quiet)).toBe(2000);
        expect(after(...quiet, 'put off slayer (try 1): stuck: x')).toBe(2000);
        expect(after(...quiet, 'gaining again at slayer/fight')).toBe(0);
        expect(after(...quiet, 'route started')).toBe(0);
    });

    test('holds that a leg gains next to nothing, until it is back at its pace or a new route starts', () => {
        const slow = 'hardly any gain for 10000 ticks at slayer/fight: 1 XP a 1,000 ticks, 900 before';
        expect(slowAfter(slow, 'gaining again at slayer/fight')).toBe(slow);
        expect(slowAfter(slow, 'back at its pace at slayer/fight')).toBeUndefined();
        expect(slowAfter(slow, 'route started')).toBeUndefined();
    });

    test('holds the last error that nobody caught, with its stack, over the new start', () => {
        const again = 'crashed: nobody caught: b | Error: b | at fight.ts:1';
        for (const last of [`WATCHDOG bot ${again}`, again]) {
            const log = [...START, line(1, 'crashed: nobody caught: a'), line(2, last), line(3, 'route started')];
            const { state } = watch(1, 9, () => ({ log }));
            expect(state.crash).toEndWith(` UTC ${last}`);
        }
        expect(watch(1, 9, () => ({})).state.crash).toBeUndefined();
    });

    test('each end for good is said once, and tells the check it is over', () => {
        for (const end of ['route complete', 'stopped for good (leg: why)', 'route stopped at its --until (x)']) {
            const log = [...START, line(5, end), line(5, 'the bot is out of the world')];
            const { texts } = watch(1, 200, m => (m < 5 ? {} : { log, playing: null }));
            expect(texts).toHaveLength(1);
            expect(texts[0]).toContain(end);
            expect(overLine(log)).toBe(end);
        }
        expect(overLine([...START, line(5, 'stopped')])).toBeUndefined();
    });

    test('a wait for a look is said once each time, without a word of the bot nobody plays', () => {
        const { texts } = watch(1, 120, m => ({ log: diedAt60And90(m), playing: m < 60 ? { ...AT, xp: m } : null }));
        expect(texts).toHaveLength(2);
        for (const t of texts) expect(t).toContain('route-reload');
    });

    test('nothing left to play, every ten minutes with a reason that moves: once an hour', () => {
        const { texts } = watch(1, 129, m => ({ log: nothingLeft(m), playing: m < 10 ? { ...AT, xp: m } : null }));
        expect(texts).toHaveLength(2);
        expect(texts[0]).toContain('0 coins short');
    });

    test('more than a few restarts in an hour are said once; those of a changed code do not count', () => {
        const died = 'the client has exited: starting both again';
        const many = watch(30, 50, () => ({ log: restarted(RESTARTS_AN_HOUR + 1, died) }));
        expect(many.texts).toHaveLength(1);
        expect(many.texts[0]).toContain(`${RESTARTS_AN_HOUR + 1} times`);
        expect(many.texts[0]).toContain(died);
        expect(watch(30, 50, () => ({ log: restarted(RESTARTS_AN_HOUR, died) })).texts).toEqual([]);
        expect(watch(30, 50, () => ({ log: restarted(20, 'loading changed code (x)') })).texts).toEqual([]);
        expect(
            watch(30, 30, () => ({ log: Array.from({ length: 9 }, (_, i) => line(i, 'supervising route r')) })).texts,
        ).toHaveLength(1);
    });

    test('no progress: 1,000 ticks with no XP, no new tile and no new phase, while it plays', () => {
        const n = Math.ceil(IDLE_MS / MIN);
        expect(watch(1, n, () => ({ playing: AT })).texts).toEqual([]);
        const { texts } = watch(1, 60, () => ({ playing: AT }));
        expect(texts).toHaveLength(1);
        expect(texts[0]).toContain('(3200,3200)');
        // not over yet: said again each hour
        expect(watch(1, 190, () => ({ playing: AT })).texts).toHaveLength(4);
        for (const change of ['xp', 'x', 'phase'] as const)
            expect(
                watch(1, 35, m => ({ playing: { ...AT, [change]: change === 'phase' ? `p${m % 5}` : m } })).texts,
            ).toEqual([]);
    });

    test('a pause of the whole machine is no idle time', () => {
        const before = watch(1, 3, () => ({ playing: AT })).state;
        expect(watch(600, 602, () => ({ playing: AT }), before).texts).toEqual([]);
    });

    test('a bot nobody plays is said once, and not where a wait for a look was', () => {
        const down = [...START, line(1, 'the client does not start (try 1): refused')];
        const { texts } = watch(1, 60, () => ({ log: down, playing: null }));
        expect(texts).toHaveLength(1);
        expect(texts[0]).toContain(`${AWAY_MS / MIN} minutes`);
        expect(texts[0]).toContain('does not start');
    });

    test('what stopped, went on and stopped again is said both times, an hour apart', () => {
        // away 12 minutes, back for 40, then away for good
        const away = watch(1, 90, m => ({ playing: m <= 12 || m > 52 ? null : { ...AT, xp: m } }));
        expect(away.texts).toHaveLength(2);
        // stands still for 8 minutes, plays for 30, then stands still for good
        const idle = watch(1, 75, m => ({ playing: { ...AT, xp: m <= 8 ? 1 : Math.min(m, 38) } }));
        expect(idle.texts).toHaveLength(2);
    });

    test('a look that could not see the bot counts for nothing', () => {
        expect(watch(1, 11, m => ({ playing: m < 3 ? AT : undefined })).texts).toEqual([]);
        // and does not hide a bot that stands still
        expect(watch(1, 60, m => ({ playing: m % 2 ? AT : undefined })).texts).toHaveLength(1);
    });

    test('a bot that cannot be seen for ten minutes is said, and again each hour', () => {
        const { texts } = watch(1, 75, m => ({ playing: m < 3 ? AT : undefined }));
        expect(texts).toHaveLength(2);
        expect(texts[0]).toContain('could not be seen for 10 minutes');
    });

    test('busy with nothing to show for it: 40 minutes without XP or a leg done', () => {
        const { texts } = watch(1, 45, toAndFro);
        expect(texts).toHaveLength(1);
        expect(texts[0]).toContain('no XP and no leg done for 40 minutes');
        // a leg done, or XP, starts it anew
        expect(watch(1, 60, m => ({ ...toAndFro(m), legs: m < 30 ? 1 : 2 })).texts).toEqual([]);
        expect(watch(1, 60, m => ({ playing: { ...AT, x: m % 2, xp: m < 30 ? 1 : 2 } })).texts).toEqual([]);
        // one that stands still is said once, not twice
        expect(watch(1, 59, () => ({ playing: AT })).texts).toHaveLength(1);
    });

    test('a login that does not work after a wait for a look is said', () => {
        const log = [
            ...START,
            line(20, 'waiting for changed code or a route-reload: died'),
            line(60, 'starting a client: the client has exited'),
        ];
        const { texts } = watch(1, 75, m => ({
            log: log.filter(l => Date.parse(l.split(' ')[0]!) <= T0 + m * MIN),
            playing: m < 20 ? { ...AT, xp: m } : null,
        }));
        expect(texts).toHaveLength(2);
        expect(texts[1]).toContain('nobody has played the bot for 10 minutes');
    });

    test('a wait for a shelf is no message, one that it does not come back from is', () => {
        expect(shelfWait(24)).toEqual([]);
        expect(shelfWait(40)).toHaveLength(1);
    });

    test('waits for a shelf one after another get nowhere, and are no restarts', () => {
        const { texts } = watch(1, 100, m => ({
            log: every6(m).filter(l => Date.parse(l.split(' ')[0]!) <= T0 + m * MIN),
            playing: m % 6 ? null : { ...AT, x: m },
        }));
        expect(texts).toHaveLength(1);
        expect(texts[0]).toContain('no XP and no leg done');
    });

    test('troubles share one message an hour, and one that began in it is named in the next, over or not', () => {
        const { texts } = watch(1, 75, m => ({
            playing: m < 3 || m > 40 ? AT : undefined,
            revived: m === 20 ? { up: true } : null,
        }));
        expect(texts).toHaveLength(2);
        expect(texts[0]).toContain('could not be seen for 10 minutes');
        expect(texts[0]).not.toContain('were gone');
        expect(texts[1]).toContain('no progress');
        expect(texts[1]).toContain('Over by now: all its processes were gone');
    });

    test('after an outage that was told of, the time without a gain starts anew', () => {
        const { texts } = watch(1, 300, m => ({
            playing: m < 30 ? { ...AT, xp: m } : m < 90 ? null : { ...AT, xp: 29 + Math.max(0, m - 95), x: m },
        }));
        expect(texts).toHaveLength(1);
        expect(texts[0]).toContain('nobody has played');
    });

    test('a clock set back three hours does not silence it', () => {
        const { state } = watch(1, 20, () => ({ playing: AT }));
        const later = watch(-160, -140, () => ({ playing: AT }), { ...state, outbox: [] });
        expect(later.texts.length).toBeGreaterThan(0);
    });

    test('a unit that was gone is said, and that it could not be started again also right after', () => {
        const { texts } = watch(1, 10, m => ({
            revived: m === 2 ? { up: true } : m === 4 ? { up: false, why: 'b2 already plays' } : null,
        }));
        expect(texts).toHaveLength(2);
        expect(texts[0]).toContain('started again');
        expect(texts[1]).toContain('NOT running: b2 already plays');
    });

    test('little disk is said', () => {
        expect(watch(1, 9, () => ({ diskFreeGb: 1.24 })).texts).toEqual([
            'The run of bot: only 1.2 GB of disk is free. With none left the run stops',
        ]);
    });

    test('every message has a key of its own', () => {
        const { state } = watch(1, 100, m => ({ playing: AT, diskFreeGb: 1, revived: m === 5 ? { up: true } : null }));
        expect(new Set(state.outbox.map(m => m.key)).size).toBe(state.outbox.length);
        expect(state.outbox).toHaveLength(4);
    });
});

test('a script that may stand is no trouble for standing or for no XP, and is one for nobody playing it', () => {
    const still = { mayStand: true, playing: AT };
    expect(watch(1, 180, () => ({ playing: AT })).texts).not.toEqual([]);
    expect(watch(1, 180, () => still).texts).toEqual([]);
    expect(watch(1, 30, () => ({ ...still, playing: null })).texts.join()).toContain('nobody has played the bot');
});
