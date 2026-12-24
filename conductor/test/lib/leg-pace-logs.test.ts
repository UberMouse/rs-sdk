import { appendLegMet, appendLegRefill } from '../../lib/runs';
import { gotNowhere } from '../../lib/wake';
import { parseEvents } from '../../lib/run-logs';
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { recordingFile } from '../../core/drivers/recording';
import { paceFindings } from '../../lib/leg-pace';
import { loadPace } from '../../lib/leg-pace-logs';
import { reportOf } from '../../lib/leg-report-logs';
import { filledFrom, playedIn, withRuns } from '../../tools/lib/leg-pace';

interface Run {
    leg?: string;
    route?: string;
    /** The clock of its log began here. */
    t?: number;
    /** The account's Fishing XP at its start. */
    xp: number;
    ticks: number;
    gained: number;
    status?: string;
    deadEnd?: string;
    /** Findings its watchdog said. */
    said?: string[];
    task?: { key: string; left: number };
    /** Killed inside its phase, whose reports go up to `ticks`. */
    killed?: true;
    /** Its recording can't be read. */
    noRecording?: true;
}
const dir = () => mkdtempSync(join(tmpdir(), 'leg-pace-'));
/** Writes a plan run's log, its phase log and the recording; its file. */
function write(d: string, n: number, r: Run): string {
    const file = join(d, `2026-12-24T0${n}-00-00-000Z-plan-p.ndjson`);
    const phaseLog = join(d, `2026-12-24T0${n}-00-01-000Z-work.ndjson`);
    // the folder it was written in is not where it is now
    const logFile = `/gone/${phaseLog.slice(d.length + 1)}`;
    const events = [
        { t: r.t ?? 1, type: 'start', plan: 'p', phases: [{ phase: 'work', task: 'fishing' }] },
        { t: 2, type: 'source', ...(r.leg !== undefined && { route: { leg: r.leg, name: r.route } }) },
        { t: 3, type: 'phase-start', phase: 'work', tick: 0, logFile },
        ...(r.task ? [{ t: 4, type: 'slayer', event: 'gem', task: r.task, tick: 0 }] : []),
        ...(r.killed
            ? []
            : [{ t: 5, type: 'phase-end', phase: 'work', tick: r.ticks, xpGained: { Fishing: r.gained } }]),
        ...(r.said ?? []).map(key => ({ t: 6, type: 'watchdog', key, signal: key.split(':')[0] })),
        ...(r.status ? [{ t: 7, type: 'result', status: r.status, ...(r.deadEnd && { deadEnd: r.deadEnd }) }] : []),
    ];
    writeFileSync(file, events.map(e => JSON.stringify(e)).join('\n') + '\n');
    const report = { t: 5, type: 'progress', tick: r.ticks, gained: r.gained ? `Fishing +${r.gained}` : '' };
    writeFileSync(phaseLog, r.killed ? `${JSON.stringify(report)}\n` : '');
    if (r.noRecording) {
        writeFileSync(recordingFile(phaseLog), 'cut off');
        return file;
    }
    const state = { d: { skills: [{ name: 'Fishing', experience: r.xp }] } };
    writeFileSync(recordingFile(phaseLog), gzipSync(`${JSON.stringify({ d: {} })}\n${JSON.stringify(state)}\n`));
    return file;
}
const load = (d: string, n: number, r: Run) => {
    const file = write(d, n, r);
    return loadPace(file, parseEvents(readFileSync(file, 'utf8')));
};

const NOTHING = { legs: {}, kinds: {} };
const NONE = { road: 0, still: 0, failed: 0, work: 0 };
const mark = (tick: number, xp: number) => ({ tick, xp: { Fishing: xp }, away: 0, edge: true });
const batTask = (ticks: number) => ({ kind: 'bats', kills: 10, ticks, xp: 1000 });

describe('loadPace', () => {
    test("reads the account's XP from the first state that has some", () => {
        expect(load(dir(), 1, { leg: 'a', xp: 700, ticks: 5, gained: 0 })).toEqual({
            leg: 'a',
            startXp: { Fishing: 700 },
        });
    });
    test('a plan that is no leg has nothing to load', () => {
        expect(load(dir(), 1, { xp: 700, ticks: 5, gained: 0 })).toEqual({});
    });
    test('takes the tries since the leg was last done, with what they said and the Slayer task they left', () => {
        const d = dir();
        write(d, 1, { leg: 'a', xp: 50, ticks: 900, gained: 50, status: 'done' });
        write(d, 2, {
            leg: 'a',
            xp: 100,
            ticks: 30,
            gained: 10,
            status: 'failed',
            said: ['k'],
            task: { key: 'bats', left: 9 },
        });
        write(d, 3, { leg: 'b', xp: 110, ticks: 5000, gained: 0, status: 'failed' });
        write(d, 4, { leg: 'a', xp: 110, ticks: 40, gained: 20, task: { key: 'bats', left: 7 } });
        const p = load(d, 5, { leg: 'a', xp: 130, ticks: 5, gained: 0 })!;
        expect(p.before!.at(-1)).toMatchObject({ tick: 70, xp: { Fishing: 130 } });
        expect([...p.said!]).toEqual(['k']);
        expect(p.open).toMatchObject({ kind: 'bats', kills: 9 });
        expect(p.before![p.open!.from]!.tick).toBe(0);
    });
    test('an errand without a figure is said once, whatever leg it stands before', () => {
        const d = dir();
        const said = ['unmeasured:coins', 'loop:x'];
        write(d, 1, { leg: 'a/coins', xp: 5, ticks: 400, gained: 0, status: 'done', said });
        expect([...load(d, 2, { leg: 'b/coins', xp: 5, ticks: 5, gained: 0 })!.said!]).toEqual(['unmeasured:coins']);
    });
    test('a leg that met its goal in a death counts as done: the next try of it begins anew', () => {
        const d = dir();
        appendLegMet(write(d, 1, { leg: 'a', xp: 100, ticks: 900, gained: 50, status: 'failed' }));
        expect(load(d, 2, { leg: 'a', xp: 150, ticks: 5, gained: 0 })!.before).toBeUndefined();
    });
    describe('the reports of its tries', () => {
        const leg = 'bone-yard-prayer';
        const pace = {
            ticks: 5000,
            run: 'best',
            skills: ['Fishing'],
            curve: [
                [100, 0],
                [100_100, 5000],
            ] as [number, number][],
        };
        const report = (file: string) => reportOf(file, undefined, { legs: { [leg]: [pace] }, kinds: {} });
        const tryAt = (d: string, n: number, xp: number, gained: number) =>
            write(d, n, { leg, xp, ticks: 100, gained, status: 'failed', deadEnd: 'no-food' });

        test('XP, none and none again: the second says so, the third nothing', () => {
            const d = dir();
            const said = [tryAt(d, 1, 100, 40_000), tryAt(d, 2, 40_100, 0), tryAt(d, 3, 40_100, 0)].map(report);
            expect(said.map(l => l && / this time/.test(l))).toEqual([false, true, null]);
        });
        test('a fault with XP, a refill without and the fault without: the first of it that made none is said, the next not', () => {
            const d = dir();
            const at = (n: number, xp: number, gained: number) =>
                write(d, n, { leg, xp, ticks: 100, gained, status: 'failed' });
            const files = [at(1, 100, 40_000), tryAt(d, 2, 40_100, 0)];
            appendLegRefill(files[1]!);
            files.push(at(3, 40_100, 0), at(4, 40_100, 0));
            const said = files.map(report);
            expect(said[2]).toContain('none of its XP made this time; failed');
            expect(gotNowhere(said[2]!)).toBe(true);
            expect(said[3]).toBeNull();
        });
        test('an end the route fetches for is a planned one, read from the log it is marked in, and wakes nobody', () => {
            const file = tryAt(dir(), 1, 100, 0);
            expect(gotNowhere(report(file)!)).toBe(true);
            appendLegRefill(file);
            expect(report(file)).toContain('planned dead end no-food');
            expect(gotNowhere(report(file)!)).toBe(false);
        });
    });
    test('a try at more XP than now is of another life', () => {
        const d = dir();
        write(d, 1, { leg: 'a', xp: 9000, ticks: 30, gained: 0, status: 'failed' });
        expect(load(d, 2, { leg: 'a', xp: 100, ticks: 5, gained: 0 })!.before).toBeUndefined();
    });
    describe('a window reaches back over nothing that was not played', () => {
        const slow: Run = { leg: 'a', xp: 100, ticks: 5000, gained: 50, status: 'failed' };
        const next = (xp: number, over: Partial<Run> = {}): Run => ({ leg: 'a', xp, ticks: 5, gained: 0, ...over });
        const before = (d: string, r: Run) => load(d, 3, r).before?.at(-1);
        test('a try that ended with more XP than now, though it began with less', () => {
            const d = dir();
            write(d, 1, slow);
            expect(before(d, next(149))).toBeUndefined();
            expect(before(d, next(150))).toMatchObject({ tick: 5000, xp: { Fishing: 150 } });
        });
        test('nor over one whose start is not known and that made more than there is', () => {
            const d = dir();
            write(d, 1, { ...slow, noRecording: true });
            expect(before(d, next(49))).toBeUndefined();
            // and its marks end where this one begins, not over it
            expect(before(d, next(150))).toMatchObject({ tick: 5000, xp: { Fishing: 150 } });
        });
        test('a loaded save, whatever its XP', () => {
            const d = dir();
            mkdirSync(join(d, 'saves'));
            const saved = (at: string, label: string) =>
                writeFileSync(join(d, 'saves', `2026-12-24T${at}-00-00-000Z-${label}.sav`), '');
            write(d, 1, slow);
            saved('00', 'loaded');
            saved('02', 'before-a');
            expect(before(d, next(9000))).toMatchObject({ tick: 5000 });
            saved('02', 'loaded');
            expect(before(d, next(9000))).toBeUndefined();
        });
        test('a clock that went back', () => {
            const d = dir();
            write(d, 1, { ...slow, t: 100 });
            expect(before(d, next(150, { t: 99 }))).toBeUndefined();
            expect(before(d, next(150, { t: 100 }))).toMatchObject({ tick: 5000 });
        });
        test('and a leg that is slow over all its tries still alarms', () => {
            const d = dir();
            const leg = 'agility-99';
            write(d, 1, { ...slow, leg, xp: 0 });
            const file = write(d, 2, { ...slow, leg, xp: 50, gained: 0 });
            const events = parseEvents(readFileSync(file, 'utf8'));
            const found = paceFindings({ plan: 'p', events, phaseEvents: [], pace: loadPace(file, events) });
            expect(found.map(f => f.signal)).toEqual(['lowrate']);
            expect(found[0]!.detail.ticks).toBe(10_000);
        });
    });
    test("another route's leg of the same name is none of its tries", () => {
        const d = dir();
        write(d, 1, { leg: 'a', route: 'skill-x', xp: 5, ticks: 400, gained: 0, status: 'failed' });
        expect(load(d, 2, { leg: 'a', route: 'ironman', xp: 5, ticks: 5, gained: 0 }).before).toBeUndefined();
        expect(load(d, 3, { leg: 'a', route: 'skill-x', xp: 5, ticks: 5, gained: 0 })).toMatchObject({
            route: 'skill-x',
            before: expect.anything(),
        });
    });
    test('the ticks of tries killed inside their first phase add up', () => {
        const d = dir();
        write(d, 1, { leg: 'a', xp: 100, ticks: 400, gained: 0, killed: true });
        write(d, 2, { leg: 'a', xp: 100, ticks: 400, gained: 30, killed: true });
        const p = load(d, 3, { leg: 'a', xp: 130, ticks: 5, gained: 0 });
        expect(p.before!.at(-1)).toMatchObject({ tick: 800, xp: { Fishing: 130 } });
    });
    test('a try without a recording that can be read counts, from where the one before it ended', () => {
        const d = dir();
        write(d, 1, { leg: 'a', xp: 100, ticks: 400, gained: 20, killed: true });
        write(d, 2, { leg: 'a', xp: 120, ticks: 400, gained: 0, killed: true, noRecording: true });
        const p = load(d, 3, { leg: 'a', xp: 120, ticks: 5, gained: 0, noRecording: true });
        expect(p.guessed).toBe(true);
        expect(p.before!.at(-1)).toMatchObject({ tick: 800, xp: { Fishing: 120 } });
    });
    test('a first run whose recording is broken is still held to its leg', () => {
        const p = load(dir(), 1, { leg: 'a', xp: 100, ticks: 400, gained: 0, noRecording: true });
        expect(p).toEqual({ leg: 'a', guessed: true });
    });
});

describe('the report of a leg the route has closed', () => {
    const done: Run = { leg: 'a', xp: 5, ticks: 9, gained: 0, status: 'done' };
    test('one played to its end without its goal is said, one whose goal holds is not', () => {
        expect(reportOf(write(dir(), 1, done), { leg: 'a', status: 'done', goalMet: false })).toContain('ENDED SHORT');
        const failed = write(dir(), 1, { ...done, status: 'failed' });
        expect(reportOf(failed)).toContain('ENDED SHORT');
        expect(reportOf(failed, { leg: 'a', status: 'done', goalMet: true })).toBeNull();
    });
    test('one that failed is said without its log too', () => {
        const failed = { leg: 'a', status: 'failed', code: 'deaths' };
        expect(reportOf('/gone/x-plan-p.ndjson', failed)).toBe('a ENDED SHORT: deaths; its log is gone');
        expect(reportOf(null, failed)).toBe('a ENDED SHORT: deaths; it ran no plan');
        expect(reportOf(null, { leg: 'a', status: 'skipped' })).toBeNull();
    });
});

const run = (name: string, ticks: number) => ({
    run: name,
    legs: [{ leg: 'a', run: name, marks: [mark(0, 0), mark(ticks, 0)], goals: [], slayer: false, parts: NONE }],
    tasks: [batTask(ticks)],
});

describe('the reference of a run', () => {
    test('adds up the tries of a leg that got done, and leaves out one that did not', () => {
        const d = dir();
        write(d, 1, { leg: 'a', xp: 5, ticks: 100, gained: 10, status: 'failed' });
        write(d, 2, { leg: 'a', xp: 15, ticks: 200, gained: 10, status: 'done' });
        write(d, 3, { leg: 'b', xp: 20, ticks: 200, gained: 10, status: 'failed' });
        expect(withRuns(NOTHING, [playedIn(d)]).legs).toEqual({
            a: [{ ticks: 300, run: d.split('/').at(-1)!, parts: { ...NONE, work: 300 } }],
        });
    });
    test('a long leg with even XP gets a curve, one with a long gap only its ticks', () => {
        const even = Array.from({ length: 11 }, (_, i) => mark(i * 200, i * 1000));
        const leg = (marks: typeof even) => ({
            leg: 'a',
            run: 'r',
            marks,
            goals: ['fishing'],
            slayer: false,
            parts: NONE,
        });
        const of = (marks: typeof even) => withRuns(NOTHING, [{ run: 'r', legs: [leg(marks)], tasks: [] }]).legs.a![0]!;
        expect(of(even)).toMatchObject({ ticks: 2000, skills: ['Fishing'], lump: 200 });
        expect(of([...even, mark(3000, 11_000)]).curve).toBeUndefined();
        // the same XP in too short a leg
        expect(of(even.map(m => ({ ...m, tick: m.tick / 2 }))).curve).toBeUndefined();
    });
    test('a kind is held to the slowest of its tasks', () => {
        expect(withRuns(NOTHING, [{ run: 'r', legs: [], tasks: [batTask(360), batTask(560)] }]).kinds.bats).toEqual({
            xp: 100,
            ticks: 40,
            overhead: 160,
            tasks: 2,
            runs: ['r'],
        });
    });
    test('a run named again replaces its own figure, and the others stay', () => {
        const two = withRuns(NOTHING, [run('r', 360), run('s', 460)]);
        const again = withRuns(two, [run('r', 300)]);
        expect(again.legs.a!.map(p => [p.run, p.ticks])).toEqual([
            ['s', 460],
            ['r', 300],
        ]);
        expect(again.kinds.bats).toMatchObject({ tasks: 2, runs: ['r', 's'] });
        // an older plan's run is for what nothing else has
        expect(filledFrom(two, [run('old', 9)])).toEqual(two);
        expect(filledFrom(NOTHING, [run('old', 9)]).legs.a![0]!.ticks).toBe(9);
    });
    test("another route's leg of the same name stands beside it, and is filled in by itself", () => {
        const other = { ...run('x', 90), legs: run('x', 90).legs.map(l => ({ ...l, route: 'skill-x' })) };
        const both = withRuns(withRuns(NOTHING, [run('r', 360)]), [other]);
        expect(both.legs.a!.map(p => [p.run, p.route, p.ticks])).toEqual([
            ['r', undefined, 360],
            ['x', 'skill-x', 90],
        ]);
        expect(filledFrom(withRuns(NOTHING, [run('r', 360)]), [other])).toMatchObject({ legs: both.legs });
    });
});
