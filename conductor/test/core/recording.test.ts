import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseRecording, Recorder, StateDecoder } from '../../core/drivers/recording';
import { chopper, FakeGame, recordRun, RUN } from './fake-game';
import { worldState } from '../world';

describe('the recorder', () => {
    test('a write failure turns recording off with one warning, and the run carries on', async () => {
        const warnings: string[] = [];
        let writes = 0;
        const out = {
            write: () => {
                writes++;
                throw new Error('disk full');
            },
            close: () => {},
        };
        const { result, recorder } = await recordRun(chopper(), new FakeGame(), { out, warn: m => warnings.push(m) });
        expect(result.status).toBe('done');
        expect(warnings).toEqual(['recording off: disk full']);
        expect(writes).toBe(1);
        expect(recorder.recording).toBe(false);
    });

    test("a file it can't create is a warning and no recorder", () => {
        const dir = mkdtempSync(join(tmpdir(), 'replay-test-'));
        try {
            const blocker = join(dir, 'file');
            writeFileSync(blocker, '');
            const warnings: string[] = [];
            const run = { task: 'test', ...RUN, params: {}, stops: [] };
            expect(Recorder.toFile(join(blocker, 'run.ticks.ndjson.gz'), run, m => warnings.push(m))).toBeNull();
            expect(warnings).toHaveLength(1);
            expect(warnings[0]).toStartWith(`recording off: can't create ${blocker}/run.ticks.ndjson.gz: `);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a recording cut off mid-write reads up to its last whole record', async () => {
        const { recording } = await recordRun(chopper(), new FakeGame());
        const lines = [
            JSON.stringify(recording!.header),
            ...recording!.records.slice(0, 5).map(r => JSON.stringify({ ...r, w: undefined })),
        ];
        const bytes = gzipSync(lines.join('\n') + '\n');
        const cut = parseRecording(bytes.subarray(0, bytes.length - 12));
        expect(cut.truncated).toBe(true);
        expect(cut.records.length).toBeLessThan(5);
        expect(cut.records.length).toBeGreaterThan(0);
    });

    test('records the initial state, each publication, and each command with its result', async () => {
        const { result, recording } = await recordRun(chopper({ scans: true }), new FakeGame({ revisions: true }));
        const records = recording!.records;
        expect(recording!.header.run).toMatchObject({ task: 'chopper', ...RUN, params: {} });
        expect(records[0]).toMatchObject({ k: 'p', d: { tick: 100 } });
        const sent = records.filter(r => r.k === 'c');
        const settled = records.filter(r => r.k === 'r');
        expect(settled.map(r => r.k === 'r' && r.id)).toEqual(sent.map(r => r.k === 'c' && r.id));
        expect(sent.some(r => r.k === 'c' && r.cmd.type === 'scan')).toBe(true);
        expect(records.at(-1)).toMatchObject({ k: 'end', status: result.status, reason: result.reason });
        // Later publications carry only what changed: never the unchanged skills list of a tick.
        const later = records.filter(r => r.k === 'p').slice(1);
        expect(later.every(r => r.k === 'p' && ('tick' in r.d || 'revision' in r.d))).toBe(true);
        expect(later.some(r => r.k === 'p' && !('tick' in r.d))).toBe(true);
        expect(later.filter(r => r.k === 'p' && 'skills' in r.d).length).toBeLessThan(later.length / 2);
    });
});

describe('the recorder flush', () => {
    const run = { task: 'test', ...RUN, params: {}, stops: [] };
    const setup = () => {
        const chunks: Uint8Array[] = [];
        let now = 0;
        const rec = new Recorder(
            { write: b => chunks.push(b), close: () => {} },
            run,
            m => {
                throw new Error(m);
            },
            256 * 1024,
            5000,
            () => now,
        );
        return { chunks, rec, at: (t: number) => (now = t) };
    };

    test('a record 5 s or more after the last flush writes a member before close', () => {
        const { chunks, rec, at } = setup();
        at(4999);
        rec.tickError('a', false);
        expect(chunks.length).toBe(0);
        at(6000);
        rec.tickError('b', false);
        expect(chunks.length).toBe(1);
        at(10999);
        rec.tickError('c', false);
        expect(chunks.length).toBe(1);
        at(11000);
        rec.tickError('d', false);
        expect(chunks.length).toBe(2);
        rec.close();
        expect(chunks.length).toBe(2);
        const parsed = parseRecording(Buffer.concat(chunks));
        expect(parsed.records.map(r => (r.k === 'e' ? r.msg : r.k))).toEqual(['a', 'b', 'c', 'd']);
    });
});

describe('a publication record', () => {
    test("carries the recorder's clock as `at`", () => {
        const chunks: Uint8Array[] = [];
        let now = 1234;
        const rec = new Recorder(
            { write: b => chunks.push(b), close: () => {} },
            { task: 'test', ...RUN, params: {}, stops: [] },
            m => {
                throw new Error(m);
            },
            256 * 1024,
            5000,
            () => now,
        );
        rec.publish(worldState(5));
        now = 1500;
        rec.publish(worldState(6));
        rec.close();
        const records = parseRecording(Buffer.concat(chunks)).records;
        expect(records.map(r => (r.k === 'p' ? r.at : undefined))).toEqual([1234, 1500]);
    });
});

describe('a recording of many members', () => {
    test('cut at any byte it still reads, up to its last whole line', () => {
        const chunks: Uint8Array[] = [];
        const rec = new Recorder(
            { write: b => chunks.push(b), close: () => {} },
            { task: 'test', ...RUN, params: {}, stops: [] },
            m => {
                throw new Error(m);
            },
            1,
        );
        for (let i = 0; i < 5; i++) rec.tickError(`e${i}`, false);
        rec.close();
        expect(chunks.length).toBe(6);
        const all = Buffer.concat(chunks);
        let read = 0;
        for (let n = chunks[0]!.length; n <= all.length; n++) {
            const msgs = parseRecording(all.subarray(0, n)).records.map(r => (r.k === 'e' ? r.msg : r.k));
            expect(msgs).toEqual(['e0', 'e1', 'e2', 'e3', 'e4'].slice(0, msgs.length));
            expect(msgs.length).toBeGreaterThanOrEqual(read);
            read = msgs.length;
        }
        expect(read).toBe(5);
    });
});

describe('the state decoder', () => {
    test('decoded skills look up by name like live ones, and by index', () => {
        const skills = [
            { name: 'Attack', level: 1, baseLevel: 1, experience: 0 },
            { name: 'Woodcutting', level: 5, baseLevel: 5, experience: 388 },
            { name: 'Stat21', level: 1, baseLevel: 1, experience: 0 },
        ];
        const s = new StateDecoder().decode({ tick: 1, skills });
        // The SDK's types don't declare name keys; live code reaching them is what this mirrors.
        const byName = s.skills as unknown as Record<string, unknown>;
        expect(byName.Woodcutting).toEqual(skills[1]!);
        expect(s.skills.at(1)).toEqual(skills[1]!);
        expect(s.skills.length).toBe(3);
        expect(s.skills.find(k => k.name === 'Attack')?.level).toBe(1);
        expect(byName.Stat21).toBeUndefined();
        expect(JSON.parse(JSON.stringify(s.skills))).toEqual(skills);
    });
});
