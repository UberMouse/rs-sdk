import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod/v4';
import type { LegFailure } from '../../lib/leg-failures';
import {
    codeHash,
    legFingerprint,
    readRouteFailures,
    routeFailureLedger,
    routeFailuresPath,
    routeFailuresTemp,
    writeRouteFailures,
} from '../../lib/route-failures';
import { defineTask } from '../../lib/task';

const rec = (leg: string, count: number): LegFailure => ({
    leg,
    phase: 'chop',
    reason: 'no log',
    count,
    planFingerprint: 'fp',
    lastRunId: 'run',
});

/** A ledger large and of changing size, so a write that is not atomic would be seen part-written. */
const bigFile = (i: number) => ({ r: { ['x'.repeat(50_000 + (i % 7) * 20_000)]: rec('x', i) } });

describe('route failures file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-failures-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    test('lives beside the route status, under the bot runs directory', () => {
        expect(routeFailuresPath('bob').endsWith(join('conductor', 'runs', 'bob', 'route-failures.json'))).toBe(true);
    });

    test('a missing file is empty, with no warning; a corrupt one empty with a warning', () => {
        expect(readRouteFailures(join(dir, 'none.json'))).toEqual({ file: {} });
        for (const text of ['{"part', '[]', 'null']) {
            const file = join(dir, 'corrupt.json');
            writeFileSync(file, text);
            const read = readRouteFailures(file);
            expect(read.file).toEqual({});
            expect(read.warning).toContain('taken as empty');
            const ledger = routeFailureLedger(file, 'r');
            expect(ledger.records).toEqual({});
            expect(ledger.readWarning).toBe(read.warning!);
        }
    });

    test("a route's ledger sets and clears its rows, stamps lastAt, and keeps other routes' records", () => {
        const file = join(dir, 'ledger', 'route-failures.json');
        writeRouteFailures(file, { other: { a: rec('a', 2) } });
        const ledger = routeFailureLedger(file, 'r');
        expect(ledger.records).toEqual({});
        ledger.set('leg', rec('leg', 1));
        ledger.set('leg/prep', rec('leg/prep', 2));
        const written = readRouteFailures(file).file;
        expect(written.other).toEqual({ a: rec('a', 2) });
        expect(written.r!.leg).toEqual({ ...rec('leg', 1), lastAt: expect.any(String) });
        expect(Number.isNaN(Date.parse(written.r!.leg!.lastAt!))).toBe(false);
        // a new process reads what the last one wrote
        expect(Object.keys(routeFailureLedger(file, 'r').records)).toEqual(['leg', 'leg/prep']);
        ledger.set('leg', null);
        ledger.set('leg/prep', null);
        expect(readRouteFailures(file).file).toEqual({ other: { a: rec('a', 2) } });
    });

    test('a write that cannot land throws (runRoute keeps it as a warning)', () => {
        const blocker = join(dir, 'blocker');
        writeFileSync(blocker, '');
        expect(() => routeFailureLedger(join(blocker, 'route-failures.json'), 'r').set('a', rec('a', 1))).toThrow();
    });

    test('the writer renames a temp file in the same directory over the file, so a reader never sees part of one', async () => {
        const file = join(dir, 'atomic', 'route-failures.json');
        expect(routeFailuresTemp(file)).not.toBe(file);
        expect(dirname(routeFailuresTemp(file))).toBe(dirname(file));
        // a temp file a crashed writer left is overwritten, not piled up beside the file
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(routeFailuresTemp(file), '{"part');
        writeRouteFailures(file, bigFile(0));
        expect(readdirSync(dirname(file))).toEqual(['route-failures.json']);
        const reader = Bun.spawn(
            [
                process.execPath,
                '-e',
                `const fs = require('node:fs'); let reads = 0, bad = 0;
                 for (const end = Date.now() + 1500; Date.now() < end; reads++)
                     try { JSON.parse(fs.readFileSync(process.argv[1], 'utf8')); } catch { bad++; }
                 console.log(JSON.stringify({ reads, bad }));`,
                file,
            ],
            { stdout: 'pipe' },
        );
        for (let i = 1; reader.exitCode === null; i++) {
            writeRouteFailures(file, bigFile(i));
            if (i % 20 === 0) await Bun.sleep(0);
        }
        const out = JSON.parse(await new Response(reader.stdout).text()) as { reads: number; bad: number };
        expect(out.reads).toBeGreaterThan(0);
        expect(out.bad).toBe(0);
        expect(JSON.parse(readFileSync(file, 'utf8'))).toHaveProperty('r');
    });
});

const until = () => false;

describe('legFingerprint', () => {
    test("a plan leg's changes with its file's text or its params, not with anything else", () => {
        const a = legFingerprint({ name: 'a', plan: 'p', until }, 'source 1');
        expect(legFingerprint({ name: 'other', draft: 'd.ts', until }, 'source 1')).toBe(a);
        expect(legFingerprint({ name: 'a', plan: 'p', until }, 'source 2')).not.toBe(a);
        expect(legFingerprint({ name: 'a', plan: 'p', until, params: { n: 1 } }, 'source 1')).not.toBe(a);
    });

    test('the shared code counts: a repair in a task or a library is a fresh try', () => {
        const leg = { name: 'a', plan: 'p', until };
        expect(legFingerprint(leg, 'source', undefined, 'code 1')).not.toBe(
            legFingerprint(leg, 'source', undefined, 'code 2'),
        );
        const dir = mkdtempSync(join(tmpdir(), 'code-hash-'));
        try {
            mkdirSync(join(dir, 'sub'));
            writeFileSync(join(dir, 'sub/a.ts'), 'one');
            const was = codeHash([dir]);
            writeFileSync(join(dir, 'notes.md'), 'no code');
            expect(codeHash([dir])).toBe(was);
            writeFileSync(join(dir, 'sub/a.ts'), 'two');
            expect(codeHash([dir])).not.toBe(was);
        } finally {
            rmSync(dir, { recursive: true });
        }
    });

    test("a leg's route-file fields count: maxTicks, the requires keys, the prep names", () => {
        const leg = { name: 'a', plan: 'p', until };
        const a = legFingerprint(leg, 'source');
        expect(legFingerprint({ ...leg, maxTicks: 100 }, 'source')).not.toBe(a);
        expect(legFingerprint({ ...leg, requires: { 'Magic 5+': until } }, 'source')).not.toBe(a);
        expect(legFingerprint({ ...leg, prep: [{ name: 'kit', plan: 'k', until }] }, 'source')).not.toBe(a);
    });

    test('no file text to hash throws, rather than fingerprint the params alone', () => {
        expect(() => legFingerprint({ name: 'a', plan: 'p', until }, undefined)).toThrow('no file text for "p"');
        const task = defineTask({ name: 'nofile', description: 'x', params: z.object({}), steps: [] });
        expect(() => legFingerprint({ name: 'a', task, until }, undefined, tmpdir())).toThrow('task:nofile');
    });

    test("a task leg's is its catalog file's text and its params", () => {
        const dir = mkdtempSync(join(tmpdir(), 'route-failures-tasks-'));
        try {
            const task = defineTask({ name: 'fake', description: 'x', params: z.object({}), steps: [] });
            const leg = { name: 'a', task, params: { n: 1 }, until };
            writeFileSync(join(dir, 'fake.ts'), 'v1');
            const v1 = legFingerprint(leg, undefined, dir);
            expect(legFingerprint(leg, undefined, dir)).toBe(v1);
            writeFileSync(join(dir, 'fake.ts'), 'v2');
            expect(legFingerprint(leg, undefined, dir)).not.toBe(v1);
            expect(legFingerprint({ ...leg, params: { n: 2 } }, undefined, dir)).not.toBe(
                legFingerprint(leg, undefined, dir),
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
