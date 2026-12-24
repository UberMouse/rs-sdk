import type { LogEvent } from '../../lib/run-logs';
import { describe, expect, test } from 'bun:test';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
    LOOT_MIN_SAMPLES,
    LOOT_REREAD_BYTES,
    loadLootSamples,
    lootFinding,
    resetLootCache,
    lootSamplesOf,
    visibleNotTaken,
    wantedNames,
    type LootSample,
    type LootSamples,
    type NearLoot,
} from '../../lib/loot-watch';
import { check, SIGNALS } from '../../lib/run-watchdog';

const BEAD: NearLoot = { name: 'Yellow bead', x: 3003, z: 3301 };
const T0 = 1_000_000;
const MS = 400;

/** One sample per tick; `at(i)` gives that tick's near items, combat flag and held count of the bead. */
function samples(n: number, at: (i: number) => { near?: NearLoot[]; inCombat?: boolean; held?: number }): LootSample[] {
    return Array.from({ length: n }, (_, i) => {
        const s = at(i);
        return {
            t: T0 + i * MS,
            tick: 100 + i,
            near: s.near ?? [],
            inCombat: s.inCombat ?? false,
            held: { 'Yellow bead': s.held ?? 0 },
        };
    });
}
const wrap = (s: LootSample[]): LootSamples => ({ wanted: ['Yellow bead'], samples: s });
const END = Number.MAX_SAFE_INTEGER;

/** A recording of states: deltas of the top-level keys, as the recorder writes them. */
const recording = (params: unknown, states: Record<string, unknown>[]): Uint8Array => {
    const lines = [{ k: 'h', v: 1, run: { task: 'combat', params }, at: T0 }, ...states.map(d => ({ k: 'p', d }))];
    return gzipSync(lines.map(l => JSON.stringify(l)).join('\n') + '\n');
};
const ground = (name: string, distance: number, reachable = true) => [
    { id: 1, name, count: 1, x: 5, z: 6, distance, reachable },
];

describe('visibleNotTaken', () => {
    test('fires at the LOOT_MIN_SAMPLES-th tick an item lies within reach untaken, and names it', () => {
        const hit = visibleNotTaken(wrap(samples(60, () => ({ near: [BEAD] }))), END);
        expect(hit).toMatchObject({
            name: 'Yellow bead',
            x: 3003,
            z: 3301,
            samples: LOOT_MIN_SAMPLES,
            tick: 100 + LOOT_MIN_SAMPLES - 1,
        });
        expect(hit!.t).toBe(T0 + (LOOT_MIN_SAMPLES - 1) * MS);
    });

    test('does not fire one tick short', () => {
        expect(visibleNotTaken(wrap(samples(LOOT_MIN_SAMPLES - 1, () => ({ near: [BEAD] }))), END)).toBeNull();
    });

    test('does not fire for samples after `now`', () => {
        const s = wrap(samples(60, () => ({ near: [BEAD] })));
        expect(visibleNotTaken(s, T0 + (LOOT_MIN_SAMPLES - 2) * MS)).toBeNull();
        expect(visibleNotTaken(s, T0 + (LOOT_MIN_SAMPLES - 1) * MS)).not.toBeNull();
    });

    test('an item taken restarts the count: the pack gaining its name resets the run', () => {
        // lies for 19 ticks, the pack gains one, it lies on (a second one dropped on the tile) for 19 more
        const s = samples(38, i => ({ near: [BEAD], held: i < 19 ? 0 : 1 }));
        expect(visibleNotTaken(wrap(s), END)).toBeNull();
    });

    test('an item that leaves reach resets the run', () => {
        const s = samples(60, i => ({ near: i === 15 ? [] : [BEAD] }));
        expect(visibleNotTaken(wrap(s), END)).toMatchObject({ tick: 100 + 15 + LOOT_MIN_SAMPLES });
    });

    test('a fight resets the run: combat loot waits for the kill', () => {
        const s = samples(60, i => ({ near: [BEAD], inCombat: i % 15 === 0 }));
        expect(visibleNotTaken(wrap(s), END)).toBeNull();
    });

    test('two tiles of the same name are counted apart', () => {
        const other: NearLoot = { ...BEAD, x: 3004 };
        const s = samples(60, i => ({ near: [i % 2 ? BEAD : other] }));
        expect(visibleNotTaken(wrap(s), END)).toBeNull();
    });
});

describe('wantedNames', () => {
    test('reads a combat loot list and a pickup items list, without the ammo', () => {
        expect(wantedNames({ loot: ['Red bead', 'Iron arrow'], ammo: 'iron arrow' })).toEqual(['Red bead']);
        expect(wantedNames({ items: [{ item: 'Prison key', count: 1 }] })).toEqual(['Prison key']);
    });
    test('a task with neither wants nothing', () => {
        expect(wantedNames({ target: 'Cow' })).toEqual([]);
        expect(wantedNames(undefined)).toEqual([]);
    });
});

describe('lootSamplesOf', () => {
    test("a sample is stamped with its record's `at`, else the last clock read, else its ticks", () => {
        const times = (...records: object[]) =>
            lootSamplesOf(
                gzipSync(
                    [{ k: 'h', v: 1, run: { task: 'combat', params: { loot: ['Yellow bead'] } }, at: T0 }, ...records]
                        .map(l => JSON.stringify(l))
                        .join('\n') + '\n',
                ),
            ).samples.map(s => s.t - T0);
        expect(times({ k: 'p', d: { tick: 5 } }, { k: 'p', d: { tick: 6 } })).toEqual([0, 400]);
        // `w`: deltas, the first from the header's `at`
        expect(
            times(
                { k: 'p', d: { tick: 5 }, w: [10] },
                { k: 'c', id: 0, tick: 5, w: [100, 100] },
                { k: 'p', d: { tick: 6 } },
            ),
        ).toEqual([10, 210]);
        expect(
            times({ k: 'p', at: T0 + 30, d: { tick: 5 }, w: [10] }, { k: 'p', at: T0 + 9000, d: { tick: 6 } }),
        ).toEqual([30, 9000]);
    });

    test('keeps only wanted, reachable items within one tile, with the tick, combat flag and held count', () => {
        const bytes = recording({ loot: ['Yellow bead'] }, [
            { tick: 10, player: { combat: { inCombat: false } }, inventory: [], groundItems: ground('Yellow bead', 1) },
            { tick: 11, groundItems: ground('Yellow bead', 2) },
            { tick: 12, groundItems: ground('Yellow bead', 0, false) },
            { tick: 13, groundItems: ground('Bones', 0) },
            {
                tick: 14,
                player: { combat: { inCombat: true } },
                inventory: [{ name: 'Yellow bead', count: 2 }],
                groundItems: ground('yellow bead', 0),
            },
        ]);
        const { wanted, samples: s } = lootSamplesOf(bytes);
        expect(wanted).toEqual(['Yellow bead']);
        expect(s.map(x => x.near.length)).toEqual([1, 0, 0, 0, 1]);
        expect(s.map(x => x.tick)).toEqual([10, 11, 12, 13, 14]);
        expect(s[0]!.t).toBe(T0);
        expect(s[4]).toMatchObject({ inCombat: true, held: { 'Yellow bead': 2 }, t: T0 + 4 * 400 });
    });

    test('a task that wants nothing has no samples', () => {
        expect(lootSamplesOf(recording({ target: 'Cow' }, [{ tick: 1 }])).samples).toEqual([]);
    });
});

describe('the signal in check()', () => {
    const plan = 'imp-catcher';
    const events: LogEvent[] = [
        { t: T0 - 5000, type: 'start', plan, phases: [{ phase: 'imps', task: 'combat' }] },
        { t: T0 - 4000, type: 'phase-start', phase: 'imps', runId: 'r1', logFile: '/x/imps.ndjson' },
    ];
    const stuck = wrap(samples(60, () => ({ near: [BEAD] })));
    const now = T0 + 60 * MS;
    const found = (loot?: LootSamples) =>
        check({ events, now, ...(loot && { loot }) }).filter(f => f.signal === 'visible-not-taken');

    test('fires with the line a monitor matches, once per phase run', () => {
        const [f] = found(stuck);
        expect(f).toMatchObject({ signal: 'visible-not-taken', plan, key: 'visible-not-taken:r1' });
        expect(`WATCHDOG conductor5 ${f!.signal} ${f!.plan} ${f!.evidence}`).toMatch(
            /^WATCHDOG \S+ visible-not-taken imp-catcher imps \(combat\) wants Yellow bead/,
        );
    });

    test('is silent when the item was taken, without a recording, and between phases', () => {
        expect(found(wrap(samples(60, i => ({ near: i > 5 ? [] : [BEAD], held: i > 5 ? 1 : 0 }))))).toEqual([]);
        expect(found(undefined)).toEqual([]);
        const between = [
            ...events,
            { t: T0, type: 'phase-end', phase: 'imps', runId: 'r1', status: 'done', durationMs: 4000 },
        ];
        expect(check({ events: between, now, loot: stuck }).some(f => f.signal === 'visible-not-taken')).toBe(false);
    });

    test('lootFinding names the pack-independent facts only', () => {
        const f = lootFinding(plan, { name: 'imps', task: 'combat', runId: 'r1' }, stuck, END)!;
        expect(f.detail).toMatchObject({ item: 'Yellow bead', x: 3003, z: 3301, ticks: LOOT_MIN_SAMPLES });
        expect(f.evidence).not.toContain('\n');
    });
});

describe('the visible-not-taken signal is declared', () => {
    test('SIGNALS lists it', () => {
        expect(SIGNALS).toContain('visible-not-taken');
    });
});

const beadStates = (count: number, from = 0) =>
    Array.from({ length: count }, (_, i) => ({
        tick: from + i,
        player: { combat: { inCombat: false } },
        inventory: [],
        groundItems: ground('Yellow bead', 1),
    }));

describe('loadLootSamples', () => {
    const dir = mkdtempSync(join(tmpdir(), 'loot-watch-'));
    let n = 0;
    /** A phase log path (no file written) and the recording path beside it. */
    const phase = () => {
        resetLootCache();
        const log = join(dir, `p${n++}.ndjson`);
        return { log, rec: log.replace(/\.ndjson$/, '') + '.ticks.ndjson.gz' };
    };
    const errors: string[] = [];
    const realError = console.error;
    const quiet = <T>(f: () => T): T => {
        errors.length = 0;
        console.error = (...a: unknown[]) => void errors.push(a.join(' '));
        try {
            return f();
        } finally {
            console.error = realError;
        }
    };

    test('reads a recording, serves the cache for an unchanged file, and reads again once it grew a lot', () => {
        const { log, rec } = phase();
        writeFileSync(rec, recording({ loot: ['Yellow bead'] }, beadStates(30)));
        const first = loadLootSamples(log)!;
        expect(first.samples).toHaveLength(30);
        expect(loadLootSamples(log)).toBe(first);
        // a small append: not worth a re-read
        appendFileSync(rec, gzipSync(JSON.stringify({ k: 'p', d: { tick: 99 } }) + '\n'));
        expect(loadLootSamples(log)).toBe(first);
        // a finished chunk: read again
        const big = Array.from({ length: LOOT_REREAD_BYTES }, () => Math.random().toString(36)).join('');
        appendFileSync(rec, gzipSync(JSON.stringify({ k: 'p', d: { tick: 100, junk: big } }) + '\n'));
        const again = loadLootSamples(log)!;
        expect(again).not.toBe(first);
        expect(again.samples.length).toBe(32);
    });

    test('a phase that wants nothing is decided from the header and never read whole again', () => {
        const { log, rec } = phase();
        writeFileSync(rec, recording({ target: 'Cow' }, [{ tick: 1 }]));
        const first = loadLootSamples(log)!;
        expect(first).toEqual({ wanted: [], samples: [] });
        const big = Array.from({ length: LOOT_REREAD_BYTES }, () => Math.random().toString(36)).join('');
        appendFileSync(rec, gzipSync(JSON.stringify({ k: 'p', d: { tick: 2, junk: big } }) + '\n'));
        expect(loadLootSamples(log)).toBe(first);
    });

    test('several files are cached together: alternating two never re-reads either', () => {
        const a = phase();
        const b = phase();
        writeFileSync(a.rec, recording({ loot: ['Yellow bead'] }, beadStates(3)));
        writeFileSync(b.rec, recording({ loot: ['Yellow bead'] }, beadStates(5)));
        const la = loadLootSamples(a.log)!;
        const lb = loadLootSamples(b.log)!;
        for (let i = 0; i < 3; i++) {
            expect(loadLootSamples(a.log)).toBe(la);
            expect(loadLootSamples(b.log)).toBe(lb);
        }
    });

    test('the cache keeps at most 16 files, oldest out', () => {
        const first = phase();
        writeFileSync(first.rec, recording({ loot: ['Yellow bead'] }, beadStates(1)));
        const l0 = loadLootSamples(first.log)!;
        for (let i = 0; i < 16; i++) {
            const p = { log: join(dir, `many${i}.ndjson`), rec: join(dir, `many${i}.ticks.ndjson.gz`) };
            writeFileSync(p.rec, recording({ loot: ['Yellow bead'] }, beadStates(1)));
            loadLootSamples(p.log);
        }
        expect(loadLootSamples(first.log)).not.toBe(l0);
    });

    test('a failed re-read waits for another LOOT_REREAD_BYTES of growth', () => {
        const { log, rec } = phase();
        writeFileSync(rec, recording({ loot: ['Yellow bead'] }, beadStates(3)));
        const first = loadLootSamples(log)!;
        const big = Array.from({ length: LOOT_REREAD_BYTES }, () => Math.random().toString(36)).join('');
        appendFileSync(rec, 'garbage that is not a gzip member ' + big);
        quiet(() => expect(loadLootSamples(log)).toBe(first));
        expect(errors).toHaveLength(1);
        // grown a little more: no retry, so no second line and the old samples stay
        appendFileSync(rec, 'more');
        quiet(() => expect(loadLootSamples(log)).toBe(first));
        expect(errors).toEqual([]);
    });

    test('a missing file is undefined and silent', () => {
        const { log } = phase();
        quiet(() => expect(loadLootSamples(log)).toBeUndefined());
        expect(errors).toEqual([]);
    });

    test('a header-only file gives no samples; an empty file is undefined and silent', () => {
        const { log, rec } = phase();
        writeFileSync(rec, recording({ loot: ['Yellow bead'] }, []));
        expect(loadLootSamples(log)).toEqual({ wanted: ['Yellow bead'], samples: [] });
        const e = phase();
        writeFileSync(e.rec, '');
        quiet(() => expect(loadLootSamples(e.log)).toBeUndefined());
        expect(errors).toEqual([]);
    });

    test('a truncated gzip keeps the samples before the cut and does not throw', () => {
        const { log, rec } = phase();
        const whole = Buffer.from(recording({ loot: ['Yellow bead'] }, beadStates(2000)));
        writeFileSync(rec, whole.subarray(0, Math.floor(whole.length * 0.6)));
        const got = quiet(() => loadLootSamples(log))!;
        expect(got.samples.length).toBeGreaterThan(0);
        expect(got.samples.length).toBeLessThan(2000);
    });

    test('garbage leaves one [loot-watch] stderr line per file, and undefined', () => {
        const { log, rec } = phase();
        writeFileSync(rec, 'not gzip at all');
        quiet(() => {
            expect(loadLootSamples(log)).toBeUndefined();
            expect(loadLootSamples(log)).toBeUndefined();
        });
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/^\[loot-watch\] cannot read /);
    });
});
