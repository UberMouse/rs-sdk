import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRecording, Recorder, StateDecoder } from '../../core/drivers/recording';
import { chopper, FakeGame, recordRun, RUN } from './fake-game';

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
