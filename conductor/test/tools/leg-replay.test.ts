import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Recording } from '../../core/drivers/recording';
import type { Leg } from '../../lib/route';
import type { RouteResult } from '../../lib/route-result';
import { REPO_ROOT } from '../../lib/env';
import { loadRoute, ROUTES_DIR } from '../../lib/run-cli';
import {
    changesSince,
    difference,
    formatTable,
    legEntries,
    legIndex,
    type LegPlanned,
    legSaves,
    type Now,
    nowOf,
    oneLegRoute,
    parseLog,
    planRuns,
    reachedFiles,
    replayPass,
    routeFileOrder,
    type Row,
    selectLegs,
    thenOf,
    totals,
} from '../../tools/lib/leg-replay';
import { vitalsOf } from '../../tools/lib/leg-vitals';

const root = mkdtempSync(join(tmpdir(), 'leg-replay-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A file with the kernel time `atS` seconds. */
function put(path: string, text: string, atS = 0) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    utimesSync(path, atS, atS);
}

const run = join(root, 'runs', 'acct');
/** The stamps run backwards on purpose: only the mtimes may order anything. */
const stamp = (n: number) => `2030-01-01T00-00-${String(60 - n).padStart(2, '0')}-000Z`;
const save = (n: number, leg: string, atS: number) =>
    put(join(run, 'saves', `${stamp(n)}-before-${leg}.sav`), 'x', atS);
function log(n: number, leg: string, atS: number, o: { status?: string; ticks?: number; tickEnd?: boolean } = {}) {
    const route = { name: 'r', runId: 'x', leg };
    const lines = [
        { type: 'source', route },
        { type: 'start', ...(o.tickEnd && { tickEnd: true }) },
        ...(o.status ? [{ type: 'result', status: o.status, timeShare: { total: o.ticks }, route }] : []),
    ];
    const name = leg.split('/').at(-1);
    put(join(run, `${stamp(n)}-plan-${name}.ndjson`), lines.map(l => JSON.stringify(l)).join('\n'), atS);
}

save(1, 'alpha', 100);
log(2, 'alpha/kit', 110, { status: 'done', ticks: 5 });
log(3, 'alpha', 120, { status: 'failed', ticks: 40 });
log(4, 'alpha', 130, { status: 'done', ticks: 60 });
// an earlier pass of beta, then the save of its latest one
log(5, 'beta', 150, { status: 'done', ticks: 999 });
save(6, 'beta', 200);
log(7, 'beta', 210, { status: 'done', ticks: 70, tickEnd: true });
save(8, 'gamma', 300);
log(9, 'gamma', 310);
save(10, 'gone', 400);
put(join(run, 'saves', `${stamp(11)}-pre-load.sav`), 'x', 500);
put(join(run, 'saves', `${stamp(12)}-ranged-40.sav`), 'x', 500);

describe('what the account played', () => {
    test('the newest save per leg in the order entered, or the picked one', () => {
        save(20, 'delta', 50);
        save(19, 'delta', 60);
        expect(legSaves(run).map(s => s.label)).toEqual(['delta', 'alpha', 'beta', 'gamma', 'gone']);
        expect(legSaves(run)[0]!.file).toStartWith(stamp(19));
        expect(legSaves(run, new Map([['delta', stamp(20)]]))[0]!.file).toStartWith(stamp(20));
        rmSync(join(run, 'saves', `${stamp(19)}-before-delta.sav`));
        rmSync(join(run, 'saves', `${stamp(20)}-before-delta.sav`));
    });

    test('a leg took every run of it and its preps since its save', () => {
        const runs = planRuns(run);
        const was = Object.fromEntries(legSaves(run).map(s => [s.label, thenOf(s, runs)]));
        expect(was.alpha).toEqual({ ticks: 60, extra: 45, status: 'done', runs: 2, failed: 1, mode: 'old' });
        expect(was.beta).toEqual({ ticks: 70, extra: 0, status: 'done', runs: 1, failed: 0, mode: 'tick-end' });
        expect(was.gamma).toEqual({ ticks: null, extra: null, status: 'unfinished', runs: 1, failed: 1, mode: 'old' });
        expect(was.gone).toEqual({ ticks: null, extra: null, status: 'no run found', runs: 0, failed: 0, mode: null });
    });
});

const leg = (name: string, o: Partial<Leg> = {}): Leg => ({ name, plan: name, until: () => false, ...o });

test('a leg name is looked up in the Iron Man parts first', () => {
    const files = routeFileOrder(['conductor4-finish.ts', 'ironman.ts', 'ironman-2-fishing.ts', 'notes.md']);
    expect(files).toEqual(['ironman-2-fishing.ts', 'ironman.ts', 'conductor4-finish.ts']);
    const index = legIndex(files.map(file => ({ file, legs: [leg('alpha', { plan: file })] })));
    expect(index.get('alpha')!.routeFile).toBe('ironman-2-fishing.ts');
    expect(index.has('gone')).toBe(false);
});

describe('changed detection', () => {
    const repo = join(root, 'repo');
    const src = (path: string, text: string) => put(join(repo, path), text);
    src(
        'conductor/plans/alpha.ts',
        `import { t } from '@conductor/tasks/walk';\nimport type { X } from '../lib/types';\nt;`,
    );
    src(
        'conductor/tasks/walk.ts',
        `import { op } from '../actions/go';\nimport { z } from 'zod';\nexport const t = [op, z];`,
    );
    src('conductor/actions/go.ts', 'export const op = 1;');
    src('conductor/lib/types.ts', 'export type X = number;');
    src('conductor/plans/kit.ts', 'export default 1;');
    src('conductor/tasks/chop.ts', 'export default 1;');

    test('the files a leg reaches: preps included, type-only imports not', () => {
        const found = {
            routeFile: join(repo, 'conductor/routes/r.ts'),
            leg: leg('alpha', { prep: [leg('kit')] }),
        };
        expect(reachedFiles(legEntries(found, repo), repo)).toEqual([
            'conductor/actions/go.ts',
            'conductor/plans/alpha.ts',
            'conductor/plans/kit.ts',
            'conductor/tasks/walk.ts',
        ]);
        const task = leg('chop', { plan: undefined, task: { name: 'chop' } as Leg['task'] });
        expect(legEntries({ routeFile: '/r.ts', leg: task }, repo)).toEqual([
            join(repo, 'conductor/tasks/chop.ts'),
            '/r.ts',
        ]);
    });

    test('commits after the save, by what they touched', () => {
        const commits = parseLog(
            '\x01aaa 300\n\nconductor/plans/alpha.ts\nconductor/actions/go.ts\n' +
                '\x01bbb 200\n\nconductor/tasks/walk.ts\n\x01ccc 200\n\nconductor/actions/go.ts\n' +
                '\x01ddd 200\n\ndocs/x.md\n\x01eee 100\n\nconductor/plans/alpha.ts\n',
        );
        const reached = ['conductor/plans/alpha.ts', 'conductor/tasks/walk.ts', 'conductor/actions/go.ts'];
        expect(changesSince(commits, reached, ['conductor/plans/alpha.ts'], 100_000)).toEqual({
            plan: ['aaa'],
            task: ['bbb'],
            shared: ['ccc'],
        });
    });
});

const planned = (label: string, o: Partial<LegPlanned> = {}): LegPlanned => ({
    save: { label, file: `${label}.sav`, path: `/s/${label}.sav`, mtimeMs: 0 },
    was: { ticks: 100, extra: 0, status: 'done', runs: 1, failed: 0, mode: 'tick-end' },
    found: { routeFile: '/r.ts', leg: leg(label) },
    changes: { plan: [], task: [], shared: [] },
    ...o,
});
const now = (o: Partial<Now> = {}): Now => ({
    ticks: 80,
    prepTicks: 0,
    status: 'done',
    mode: 'tick-end',
    xp: {},
    deaths: 0,
    lowestHp: 7,
    outsideTicks: 0,
    reason: '',
    logFiles: [],
    ...o,
});

test('--changed keeps the changed legs, own plan first, and says when nearly all are', () => {
    const legs = [
        planned('shared', { changes: { plan: [], task: [], shared: ['a'] } }),
        planned('own', { changes: { plan: ['b'], task: [], shared: [] } }),
        planned('same'),
        planned('noroute', { found: undefined }),
    ];
    const some = selectLegs(legs, true);
    expect(some.legs.map(l => l.save.label)).toEqual(['own', 'shared', 'noroute']);
    expect(some.notes).toEqual([]);
    expect(selectLegs(legs.slice(0, 2), true).notes[0]).toContain('2 of 2 route legs count as changed');
    expect(selectLegs(legs, false).legs).toHaveLength(4);
});

test('a failed leg does not stop the pass; a save with no route leg is not replayed', async () => {
    const asked: string[] = [];
    const rows = await replayPass([planned('a'), planned('b', { found: undefined }), planned('c'), planned('d')], {
        replay: async l => {
            asked.push(l.save.label);
            if (l.save.label === 'a') throw new Error('load.ts exited 1');
            return now();
        },
    });
    expect(asked).toEqual(['a', 'c', 'd']);
    expect(rows.map(r => r.now?.status)).toEqual(['replay-error', undefined, 'done', 'done']);
});

test('a route RESULT: ticks of the legs run, the bank open apart, and its mode', () => {
    const row = { leg: 'a', status: 'done', ticks: 52, timeShare: { total: 50 }, xpGained: { Mining: 3 } };
    const result = {
        ticks: 70,
        tickEnd: true,
        stop: { kind: 'complete', reason: 'every leg done' },
        legs: [{ ...row, leg: 'a/kit', logFile: '/l' }, row, { leg: 'b', status: 'skipped', ticks: 0, xpGained: {} }],
    } as unknown as RouteResult;
    expect(nowOf(result)).toMatchObject({
        ticks: 50,
        prepTicks: 50,
        status: 'done',
        mode: 'tick-end',
        xp: { Mining: 6 },
        outsideTicks: 0,
        logFiles: ['/l'],
    });
    expect(nowOf({ ...result, ticks: 130 }).outsideTicks).toBe(26);
    expect(nowOf({ ...result, legs: [] }).status).toBe('until already met');
});

test('the table: regressions first, sum over comparable legs only', () => {
    const rows: Row[] = [
        { ...planned('faster'), now: now() },
        {
            ...planned('othermode', {
                was: { ticks: 100, extra: 30, status: 'done', runs: 2, failed: 1, mode: 'old' },
            }),
            now: now(),
        },
        { ...planned('broke'), now: now({ status: 'cap', reason: 'reached ticks:200' }) },
        { ...planned('gone', { found: undefined }) },
    ];
    expect(rows.map(difference)).toEqual([-20, -20, '-', '-']);
    expect(totals(rows, true)).toEqual({ legs: 1, was: 100, now: 80, difference: -20 });
    expect(totals(rows)).toEqual({ legs: 2, was: 200, now: 160, difference: -40 });
    const lines = formatTable(rows, ['a note']).split('\n');
    expect(lines[0]).toBe('a note');
    expect(lines[1]).toStartWith('leg ');
    expect(lines.slice(2, 6).map(l => l.split(' ')[0])).toEqual(['broke', 'faster', 'othermode', 'gone']);
    expect(lines[2]).toContain('REGRESSED done -> cap');
    expect(lines[4]).toContain('done (2 runs) -> done');
    expect(lines[4]).toContain('old/tick-end');
    expect(lines[5]).toContain('no route leg');
    expect(lines[4]).toContain('-20 (mode changed too)');
    expect(lines[6]).toBe('sum, same mode (1 legs): then 100, now 80, difference -20');
    expect(lines[7]).toBe('sum, all (2 legs): then 200, now 160, difference -40');
    expect(lines[4]).toContain('-20 (mode changed too) *');
    expect(lines[8]).toBe('outside those sums, same legs: then fails+preps 30, preps now 0');
    expect(lines[10]).toBe('broke: reached ticks:200');
});

const rec = (...samples: [number, number | null][]) =>
    ({
        records: samples.map(([hp, died]) => ({
            k: 'p',
            t: 0,
            d: { inGame: true, player: { hp, maxHp: 10, lastDeathTick: died } },
        })),
    }) as unknown as Recording;

test('deaths and lowest HP over the recordings in order', () => {
    expect(vitalsOf([rec([10, null], [3, null]), rec([0, 50], [10, 50]), rec([10, 90])])).toEqual({
        deaths: 2,
        lowestHp: 0,
    });
    expect(vitalsOf([])).toEqual({ deaths: null, lowestHp: null });
});

test('the one-leg route of a leg loads as run-task would load it', async () => {
    const routeFile = join(ROUTES_DIR, 'ironman-1-start.ts');
    const { def } = await loadRoute(routeFile);
    const found = { routeFile, leg: def.legs[1]! };
    const path = join(root, 'one-leg.ts');
    writeFileSync(path, oneLegRoute(found, REPO_ROOT));
    const one = (await loadRoute(path)).def;
    expect(one.legs).toEqual([found.leg]);
    expect(one.name).toBe(`leg-replay-${found.leg.name}`);
});
