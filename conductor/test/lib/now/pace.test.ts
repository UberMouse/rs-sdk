import { describe, expect, test } from 'bun:test';
import { type PaceReference, paceFindings } from '../../../lib/leg-pace';
import type { NowEvent, NowInput } from '../../../lib/now/now';
import { paceNow, poorKind, slowLine } from '../../../lib/now/pace';
import { REFERENCE_XP_PER_TICK } from '../../../lib/slayer/yield';
import { verdictOf } from '../../../tools/plan-view/now-panel';

const reference: PaceReference = {
    legs: {
        errand: [{ ticks: 1000, run: 'best' }],
        dig: [
            {
                ticks: 2000,
                run: 'best',
                skills: ['Mining'],
                lump: 0,
                curve: [
                    [0, 0],
                    [20_000, 2000],
                ],
            },
        ],
    },
    kinds: {},
};
/** A leg that has run so many ticks, for so much Mining XP or on a Slayer task of so many Hellhounds. */
function input(leg: string, ticks: number, xp = 0, task?: string): NowInput {
    const events: NowEvent[] = [
        { t: 1, type: 'start', phases: [{ phase: 'work', task: 'mining' }] },
        { t: 2, type: 'phase-start', phase: 'work', tick: 0 },
        ...(task ? [{ t: 3, type: 'slayer', event: 'assigned', tick: 0, task: { key: task, left: 80 } }] : []),
    ];
    const gained = xp ? `${task ? 'Slayer' : 'Mining'} +${xp}` : '';
    return {
        plan: 'p',
        events,
        phase: { open: true, events: [{ t: 4, type: 'progress', tick: ticks, gained }] },
        pace: { leg, startXp: {}, reference },
        about: null,
    } as unknown as NowInput;
}
/** A Slayer leg so many ticks after its last task ended. */
const untasked = (ticks: number): NowInput => {
    const i = input('slayer-99', ticks, 0, 'hellhounds');
    const events = [...i.events, { t: 4, type: 'slayer', event: 'completed', task: null, tick: 0 }];
    return { ...i, events } as NowInput;
};
const alarms = (i: NowInput) =>
    paceFindings({ plan: 'p', events: i.events, phaseEvents: i.phase!.events, pace: i.pace! }).filter(
        f => f.signal === 'lowrate',
    ).length;
const verdict = (i: NowInput) => verdictOf(paceNow(i)!)[1];

describe('the page and the alarm', () => {
    test('say Slow at the same tick, whatever the work', () => {
        for (const at of [
            (n: number) => input('errand', n),
            (n: number) => input('dig', n, 1000),
            (n: number) => input('slayer-99', n, 3000, 'hellhounds'),
            (n: number) => input('slayer-99', n, 0, 'aberrant specters'),
            untasked,
        ])
            for (let ticks = 100; ticks < 4000; ticks += 100)
                expect([ticks, paceNow(at(ticks))!.slow]).toEqual([ticks, alarms(at(ticks)) > 0]);
    });
    test('the words in between', () => {
        expect(verdict(input('dig', 100, 500))).toBe('Too early to say');
        expect(verdict(input('dig', 1000, 10_000))).toBe('On pace');
        expect(verdict(input('dig', 1000, 5000))).toBe('Behind the plan');
        expect(verdict(input('errand', 900))).toBe('Within the best time');
        expect(verdict(input('errand', 1200))).toBe('Over the best time');
    });
    test('the slow line has both figures and where the expected one is from', () => {
        expect(slowLine(paceNow(input('dig', 2000, 1000))!)).toBe(
            'Slow: 0.5 Mining XP a tick, 10.0 expected: dig in best',
        );
        expect(slowLine(paceNow(input('errand', 2000))!)).toBe(
            'Slow: 2,000 ticks on this part so far, 1,000 expected: the whole leg in best',
        );
    });
});

test('work without a figure has nothing to be held against, and none before the first state', () => {
    expect(paceNow(input('new', 9000))).toMatchObject({ slow: false, expected: null });
    expect(paceNow({ ...input('dig', 900), pace: null })).toBeNull();
});

test('a kind planned far under the average is poor, but not one of Turael, which no plan can swap', () => {
    const average = REFERENCE_XP_PER_TICK.bones;
    expect(poorKind('aberrant specters', 80, false)).toMatchObject({ average });
    expect(poorKind('hellhounds', 80, false)).toBeNull();
    expect(poorKind('bats', 80, false)).toBeNull();
});
