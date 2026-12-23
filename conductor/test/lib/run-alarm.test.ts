import { describe, expect, test } from 'bun:test';
import {
    AWAY_MS,
    freshAlarm,
    IDLE_MS,
    type Look,
    look,
    overLine,
    REARM_MS,
    RESTARTS_AN_HOUR,
} from '../../lib/run-alarm';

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

describe('the messages of a run', () => {
    test('a run that plays says nothing', () => {
        expect(watch(1, 300, () => ({})).texts).toEqual([]);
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

    test('a wait for a look is said once, though the supervisor says it every ten minutes; the next one again', () => {
        const idle = 'nothing left to play until this is fixed: leg: why';
        const log = (m: number) => [
            ...START,
            ...[5, 15, 25, 35].filter(x => x <= m).map(x => line(x, idle)),
            ...[60, 90].filter(x => x <= m).map(x => line(x, 'waiting for changed code or a route-reload: died')),
            line(m, 'could not log the bot out, its playtime may run: why'),
        ];
        const { texts } = watch(1, 120, m => ({ log: log(m), playing: m < 5 ? AT : null }));
        expect(texts.filter(t => t.includes('nothing left'))).toHaveLength(1);
        expect(texts.filter(t => t.includes('route-reload'))).toHaveLength(2);
        expect(texts).toHaveLength(3);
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
        for (const change of ['xp', 'x', 'phase'] as const)
            expect(
                watch(1, 60, m => ({ playing: { ...AT, [change]: change === 'phase' ? `p${m % 5}` : m } })).texts,
            ).toEqual([]);
    });

    test('a pause of the whole machine is no idle time', () => {
        const before = watch(1, 3, () => ({ playing: AT })).state;
        expect(watch(600, 602, () => ({ playing: AT }), before).texts).toEqual([]);
    });

    test('a bot nobody plays is said once, and not where a wait for a look was', () => {
        const down = [...START, line(1, 'the client does not start (try 1): refused')];
        const { texts } = watch(1, 100, () => ({ log: down, playing: null }));
        expect(texts).toHaveLength(1);
        expect(texts[0]).toContain(`${AWAY_MS / MIN} minutes`);
        expect(texts[0]).toContain('does not start');
    });

    test('a unit that was gone is said once in an hour, and said again after it', () => {
        const first = watch(1, 10, m => ({ revived: m < 4 ? true : null }));
        expect(first.texts).toHaveLength(1);
        const quiet = REARM_MS / MIN;
        expect(
            watch(11, 11 + quiet, m => ({ revived: m > 10 + quiet ? false : null }), first.state).texts,
        ).toHaveLength(2);
    });

    test('little disk is said', () => {
        expect(watch(1, 9, () => ({ diskFreeGb: 1.24 })).texts).toEqual([
            'The run of bot: only 1.2 GB of disk is free. With none left the run stops',
        ]);
    });

    test('every message has a key of its own', () => {
        const { state } = watch(1, 100, m => ({ playing: AT, diskFreeGb: 1, revived: m === 5 ? true : null }));
        expect(new Set(state.outbox.map(m => m.key)).size).toBe(state.outbox.length);
        expect(state.outbox).toHaveLength(3);
    });
});
