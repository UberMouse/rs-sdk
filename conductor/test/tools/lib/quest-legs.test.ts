import { describe, expect, test } from 'bun:test';
import { line, type Play, reached, readPlanLog, readRun, repeats, suspect } from '../../../tools/lib/quest-legs';

const out = [
    'run-task: something',
    'LEG {"leg":"lost-city/clear-pack","status":"done","reason":"","logFile":null}',
    'LEG {"leg":"lost-city","status":"done","reason":"plan until met","logFile":"/a-plan-lost-city.ndjson"}',
    'RESULT {"stop":{"kind":"complete","reason":"all legs met"}}',
].join('\n');

const play: Play = { leg: 'lost-city', ticks: 944, deaths: 0, status: 'done', goal: true, repeated: [], log: 'x' };

describe('quest legs', () => {
    test('a run reached its goal only when the route completed and the leg holds its until', () => {
        expect(reached(readRun(out), 'lost-city')).toBe(true);
        expect(
            reached(
                readRun(out.replace('"status":"done","reason":"plan', '"status":"stuck","reason":"plan')),
                'lost-city',
            ),
        ).toBe(false);
        expect(reached(readRun('LEG {"leg":"lost-city","status":"done"}'), 'lost-city')).toBe(false);
        expect(reached(readRun(out.replace('"logFile":"/a', '"goalMet":false,"logFile":"/a')), 'lost-city')).toBe(
            false,
        );
    });

    test('a plan log gives each phase its starts and counts deaths', () => {
        const log = [
            '{"type":"phase-start","phase":"a"}',
            '{"type":"phase-end","phase":"a","result":{"code":"died"}}',
            '{"type":"phase-start","phase":"a"}',
        ].join('\n');
        expect(readPlanLog(log)).toEqual({ phases: { a: 2 }, deaths: 1 });
    });

    test('only clearly more repeats than the reference are told', () => {
        expect(repeats({ a: 2, b: 5, c: 11, d: 3 }, { a: 1, b: 2, c: 9 })).toEqual(['b 5x/2', 'd 3x/0']);
    });

    test('a leg is played again when it fails, dies or is over 15% slower', () => {
        expect(suspect(play)).toBe(false);
        expect(suspect({ ...play, ticks: 1085 })).toBe(false);
        expect(suspect({ ...play, ticks: 1087 })).toBe(true);
        expect(suspect({ ...play, goal: false })).toBe(true);
        expect(suspect({ ...play, deaths: 1 })).toBe(true);
        expect(line(play)).toBe('lost-city: 944 ticks, ref 944, +0.0%, deaths 0, done, repeated none, log x');
    });
});
