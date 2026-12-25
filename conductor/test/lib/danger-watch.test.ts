import { describe, expect, test } from 'bun:test';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
    DANGER_CLEAR_TICKS,
    DANGER_MIN_TICKS,
    dangerAt,
    dangerFinding,
    dangerSamplesOf,
    loadDangerSamples,
    resetDangerCache,
    type DangerSample,
} from '../../lib/danger-watch';
import { POISON_LASTS_TICKS } from '../../lib/poison';
import { startLiveWatchdog } from '../../lib/live-watchdog';
import { SIGNALS } from '../../lib/run-watchdog';

const T0 = 1_000_000;
const MS = 400;
const END = Number.MAX_SAFE_INTEGER;

/** One sample per tick from `at(i)`; defaults to 20/99 HP, no food, in combat. */
function samples(n: number, at: (i: number) => Partial<DangerSample>): DangerSample[] {
    return Array.from({ length: n }, (_, i) => ({
        t: T0 + i * MS,
        tick: 100 + i,
        hp: 20,
        maxHp: 99,
        inCombat: true,
        noFood: true,
        poisoned: false,
        x: 3219,
        z: 3219,
        ...at(i),
    }));
}

/** A plan log whose one phase run is the combat phase `c` (run `r1`), still running unless `ended`. */
const events = (ended = false) => [
    { t: T0, type: 'start', plan: 'p', phases: [{ phase: 'c', task: 'combat' }] },
    { t: T0, type: 'phase-start', phase: 'c', runId: 'r1', logFile: 'x.ndjson' },
    ...(ended ? [{ t: T0 + 1, type: 'phase-end', phase: 'c', runId: 'r1', status: 'failed' }] : []),
];
const find = (s: DangerSample[] | undefined, now: number) => dangerFinding(events(), s, now);

describe('dangerAt', () => {
    test('fires at the DANGER_MIN_TICKS-th tick of low HP, no food, in combat', () => {
        const e = dangerAt(
            samples(40, () => ({})),
            END,
        );
        expect(e).toMatchObject({ ticks: 40, startTick: 100, tick: 100 + DANGER_MIN_TICKS - 1, hp: 20 });
    });

    test('a single hit does not fire: one short of the count is silent', () => {
        expect(
            dangerAt(
                samples(DANGER_MIN_TICKS - 1, () => ({})),
                END,
            ),
        ).toBeNull();
        expect(
            dangerAt(
                samples(40, i => (i < 3 ? {} : { hp: 80, inCombat: false })),
                END,
            ),
        ).toBeNull();
    });

    test('silent on low HP with food in the pack', () => {
        expect(
            dangerAt(
                samples(60, () => ({ noFood: false })),
                END,
            ),
        ).toBeNull();
    });

    test('silent above the HP line, and at the line fires (40% of 100)', () => {
        expect(
            dangerAt(
                samples(60, () => ({ hp: 41, maxHp: 100 })),
                END,
            ),
        ).toBeNull();
        expect(
            dangerAt(
                samples(60, () => ({ hp: 40, maxHp: 100 })),
                END,
            ),
        ).not.toBeNull();
        expect(
            dangerAt(
                samples(60, () => ({ hp: 50, maxHp: 100 })),
                END,
                { fraction: 0.5 },
            ),
        ).not.toBeNull();
    });

    test('silent at low HP out of combat while HP rises', () => {
        expect(
            dangerAt(
                samples(60, i => ({ inCombat: false, hp: 20 + Math.floor(i / 2) })),
                END,
            ),
        ).toBeNull();
    });

    test('silent at low HP out of combat with steady HP (resting, not in danger)', () => {
        expect(
            dangerAt(
                samples(60, () => ({ inCombat: false })),
                END,
            ),
        ).toBeNull();
    });

    test('fires out of combat when HP keeps falling', () => {
        const e = dangerAt(
            samples(60, i => ({ inCombat: false, hp: 30 - Math.floor(i / 4) })),
            END,
        );
        expect(e).not.toBeNull();
        expect(e!.inCombat).toBe(false);
    });

    test('fires when poisoned out of combat, and says so', () => {
        const f = find(
            samples(40, () => ({ inCombat: false, poisoned: true, hp: 22 })),
            END,
        );
        expect(f?.evidence).toContain('poisoned');
        expect(f?.evidence).toContain('HP 22/99');
        expect(f?.evidence).toContain('(3219,3219)');
    });

    test('fires once per episode: the finding is the same, and a second episode after a clear gap is a new key', () => {
        const one = samples(60, () => ({}));
        const a = find(one, END)!;
        const longer = samples(120, () => ({}));
        expect(find(longer, END)!.key).toBe(a.key);
        const two = samples(120, i => (i >= 30 && i < 30 + DANGER_CLEAR_TICKS + 5 ? { hp: 90, inCombat: false } : {}));
        const b = find(two, END)!;
        expect(b.key).not.toBe(a.key);
        // a short flicker is the same episode
        const flicker = samples(120, i => (i === 30 ? { inCombat: false, hp: 90 } : {}));
        expect(find(flicker, END)!.key).toBe(a.key);
    });

    test("the evidence is the episode's latest HP, position, poison and count; its key stays the start", () => {
        const s = samples(40, i => (i < 30 ? {} : { hp: 7, x: 3230, poisoned: true }));
        const early = find(s, T0 + (DANGER_MIN_TICKS - 1) * MS)!;
        const late = find(s, END)!;
        expect(late.key).toBe(early.key);
        expect(late.evidence).toContain('HP 7/99 with no food in the pack for 40 ticks (in combat, poisoned)');
        expect(late.evidence).toContain('at (3230,3219), poison yes');
        expect(late.detail).toMatchObject({ tick: 100 + DANGER_MIN_TICKS - 1, hp: 7, ticks: 40 });
    });

    test('one new danger tick after a resolved episode does not bring the old one back', () => {
        const s = samples(60, i => (i < 20 || i === 59 ? {} : { hp: 90, inCombat: false }));
        expect(dangerAt(s, END)).toBeNull();
    });

    test('a resolved episode is not reported: it fires while active, then null after 30 safe ticks', () => {
        const s = samples(60, i => (i >= 20 ? { hp: 90, inCombat: false } : {}));
        expect(dangerAt(s, T0 + 25 * MS)).not.toBeNull();
        expect(dangerAt(s, T0 + 20 * MS)).not.toBeNull();
        expect(dangerAt(s, T0 + 50 * MS)).toBeNull();
        expect(dangerAt(s, END)).toBeNull();
        expect(find(s, END)).toBeNull();
        expect(find(s, T0 + 25 * MS)!.evidence).toContain('HP');
    });

    test('does not fire for samples after `now`; repeated ticks count once', () => {
        const s = samples(40, () => ({}));
        expect(dangerAt(s, T0 + (DANGER_MIN_TICKS - 2) * MS)).toBeNull();
        const dup = s.flatMap(x => [x, { ...x }]).slice(0, 2 * (DANGER_MIN_TICKS - 1));
        expect(dangerAt(dup, END)).toBeNull();
    });

    test('no recording, no finding', () => {
        expect(find(undefined, END)).toBeNull();
    });

    test('a phase that has ended is still judged, and says so', () => {
        const f = dangerFinding(
            events(true),
            samples(40, () => ({})),
            END,
        )!;
        expect(f.evidence).toStartWith('c (combat, ended) HP 20/99');
        expect(f.detail).toMatchObject({ ended: true, runId: 'r1' });
    });

    test('is a listed signal', () => {
        expect(SIGNALS).toContain('danger');
    });
});

const eat = [{ text: 'Eat', opIndex: 1 }];
const item = (name: string, optionsWithIndex: unknown[] = []) => ({ slot: 0, id: 1, name, count: 1, optionsWithIndex });
const player = (hp: number, inCombat: boolean, worldX = 3219) => ({
    hp,
    maxHp: 99,
    worldX,
    worldZ: 3219,
    combat: { inCombat },
});
const recording = (states: Record<string, unknown>[], at = T0): Uint8Array =>
    gzipSync(
        [{ k: 'h', v: 1, run: { task: 'combat', params: {} }, at }, ...states.map(d => ({ k: 'p', d }))]
            .map(l => JSON.stringify(l))
            .join('\n') + '\n',
    );

const systemMessage = (text: string, tick: number) => ({ type: 0, text, sender: '', tick });

describe('dangerSamplesOf', () => {
    test('reads HP, combat, food (an Eat option) and position from the state deltas', () => {
        const s = dangerSamplesOf(
            recording([
                { tick: 5, player: player(30, false), inventory: [item('Shark', eat)] },
                { tick: 6, inventory: [item('Law rune')] },
                { tick: 7, player: player(28, true, 3220) },
            ]),
        );
        expect(s.map(x => [x.tick, x.hp, x.noFood, x.inCombat, x.x])).toEqual([
            [5, 30, false, false, 3219],
            [6, 30, true, false, 3219],
            [7, 28, true, true, 3220],
        ]);
        expect(s[2]!.t).toBe(T0 + 2 * MS);
    });

    test('a poison is told while it lasts, by the memory the run has', () => {
        const msg = [{ type: 0, text: 'You have been poisoned!', sender: '', tick: 10 }];
        const s = dangerSamplesOf(
            recording([
                { tick: 9, player: player(30, false), inventory: [] },
                { tick: 10, gameMessages: msg },
                { tick: 10 + POISON_LASTS_TICKS },
                { tick: 11 + POISON_LASTS_TICKS },
            ]),
        );
        expect(s.map(x => x.poisoned)).toEqual([false, true, true, false]);
    });

    test('a bank left open holds up the poison and does not end it', () => {
        const hit = { tick: 10, type: 'damage_taken', damage: 7, targetType: 'player', sourceIndex: -1, poison: true };
        const open = Array.from({ length: 90 }, (_, i) => ({ tick: 12 + i }));
        const s = dangerSamplesOf(
            recording([
                { tick: 10, player: player(30, false), inventory: [], combatEvents: [hit] },
                { tick: 11, modalOpen: true },
                ...open,
            ]),
        );
        expect(s.filter(x => !x.poisoned)).toEqual([]);
    });

    test('an antipoison drink or a death ends the poisoning', () => {
        const poisoned = systemMessage('You have been poisoned!', 10);
        for (const cure of ['You drink some of your antipoison potion.', 'Oh dear, you are dead!']) {
            const s = dangerSamplesOf(
                recording([
                    { tick: 10, player: player(30, false), inventory: [], gameMessages: [poisoned] },
                    { tick: 12, gameMessages: [poisoned, systemMessage(cure, 12)] },
                ]),
            );
            expect(s.map(x => x.poisoned)).toEqual([true, false]);
        }
    });

    test('records before the first real tick are skipped, so t is not offset by the tick count', () => {
        const s = dangerSamplesOf(
            recording([
                { player: player(30, false), inventory: [] },
                { tick: 5000, player: player(30, false) },
                { tick: 5001 },
            ]),
        );
        expect(s.map(x => x.tick)).toEqual([5000, 5001]);
        expect(s.map(x => x.t)).toEqual([T0, T0 + MS]);
    });

    test('a state before the player or pack is known gives no sample', () => {
        expect(dangerSamplesOf(recording([{ tick: 1 }, { tick: 2, player: player(5, true) }]))).toEqual([]);
    });
});

describe('the live watchdog', () => {
    test("feeds the running phase's recording to the danger signal and prints the line once", () => {
        resetDangerCache();
        const root = mkdtempSync(join(tmpdir(), 'live-watchdog-danger-'));
        mkdirSync(join(root, 'botx'), { recursive: true });
        const planFile = join(root, 'botx', 'plan.ndjson');
        const phaseLog = join(root, 'botx', 'phase.ndjson');
        const evs = [
            { t: T0 - 5000, type: 'start', plan: 'food-stock', phases: [{ phase: 'fight', task: 'combat' }] },
            { t: T0 - 4000, type: 'phase-start', phase: 'fight', runId: 'r1', logFile: phaseLog },
        ];
        writeFileSync(planFile, evs.map(e => JSON.stringify(e)).join('\n') + '\n');
        writeFileSync(phaseLog, '');
        const states = Array.from({ length: 40 }, (_, i) => ({
            tick: i,
            player: player(22, true),
            inventory: [],
        }));
        writeFileSync(join(root, 'botx', 'phase.ticks.ndjson.gz'), recording(states));
        const printed: string[] = [];
        const wd = startLiveWatchdog({
            bot: 'botx',
            planFile,
            runsRoot: root,
            print: l => printed.push(l),
            log: () => {},
            now: () => T0 + 40 * MS,
        });
        wd.tick();
        wd.tick();
        wd.finish();
        const lines = printed.filter(l => l.startsWith('WATCHDOG botx danger food-stock fight (combat) HP 22/99'));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('in combat');
    });

    test('a missing recording is silent', () => {
        resetDangerCache();
        expect(loadDangerSamples(join(tmpdir(), 'no-such-phase.ndjson'))).toBeUndefined();
    });
});

const until = async (seen: () => boolean) => {
    while (!seen()) await Bun.sleep(100);
};

const TOOL = join(import.meta.dir, '../../tools/watchdog.ts');
/** A watcher of `botx` under `root` that ends when process `owner` does (watchdog.ts WATCHDOG_EXIT_WITH). */
const spawnWatcher = (root: string, owner: number, args: string[]) =>
    Bun.spawn(['bun', TOOL, 'botx', '--root', root, '--watch', ...args], {
        stdout: 'pipe',
        env: { ...process.env, WATCHDOG_EXIT_WITH: String(owner) },
    });

describe('tools/watchdog.ts --watch', () => {
    test('a watcher with an owner ends when the owner is killed', async () => {
        const root = mkdtempSync(join(tmpdir(), 'watchdog-owner-'));
        mkdirSync(join(root, 'conductor/runs/botx'), { recursive: true });
        const owner = Bun.spawn(['sleep', '60']);
        const watcher = spawnWatcher(root, owner.pid, []);
        try {
            owner.kill('SIGKILL');
            await owner.exited;
            expect(await watcher.exited).toBe(0);
        } finally {
            owner.kill('SIGKILL');
            watcher.kill();
        }
    }, 30_000);

    test('the danger pass prints its line between checks, and nothing under --json', async () => {
        const root = mkdtempSync(join(tmpdir(), 'watchdog-danger-tool-'));
        const dir = join(root, 'conductor/runs/botx');
        mkdirSync(dir, { recursive: true });
        const phaseLog = join(dir, 'phase.ndjson');
        // no `source` pid and written just now: the run reads as live
        const now = Date.now();
        const evs = [
            { t: now, type: 'start', plan: 'food-stock', phases: [{ phase: 'fight', task: 'combat' }] },
            { t: now, type: 'phase-start', phase: 'fight', runId: 'r1', logFile: phaseLog },
        ];
        writeFileSync(
            join(dir, '2026-12-22T00-00-00-000Z-plan-food-stock.ndjson'),
            evs.map(e => JSON.stringify(e)).join('\n') + '\n',
        );
        const watch = (...args: string[]) => {
            const proc = spawnWatcher(root, process.pid, args);
            const out = { text: '' };
            const done = (async () => {
                const decoder = new TextDecoder();
                const reader = proc.stdout.getReader();
                for (let r = await reader.read(); !r.done; r = await reader.read())
                    out.text += decoder.decode(r.value, { stream: true });
            })();
            return { proc, out, done };
        };
        const json = watch('--json', '--as', 'json');
        const text = watch('--as', 'text');
        try {
            await until(() => json.out.text.includes('\n'));
            // the first checks are over before the recording appears, so only a danger pass can report it
            await Bun.sleep(1000);
            const states = Array.from({ length: 40 }, (_, i) => ({ tick: i, player: player(22, true), inventory: [] }));
            writeFileSync(join(dir, 'phase.ticks.ndjson.gz'), recording(states, now - 60_000));
            await until(() => text.out.text.includes('\n'));
            // the other watcher's pass is due about now too
            await Bun.sleep(1000);
        } finally {
            json.proc.kill();
            text.proc.kill();
            await Promise.all([json.done, text.done]);
        }
        expect(text.out.text).toStartWith('WATCHDOG botx danger food-stock fight (combat) HP 22/99');
        const lines = json.out.text.trimEnd().split('\n');
        expect(lines).toHaveLength(1);
        expect(JSON.parse(lines[0]!)).toMatchObject({ findings: [] });
    }, 30_000);
});

// conductor4 died at (3219,3219) at about 20:05Z on 2026-12-21; its runs are not in a checkout, so this runs only where
// the recording is (the main checkout's conductor/runs).
const REAL = join(import.meta.dir, '../../runs/conductor4/2026-12-21T20-03-44-282Z-travel.ndjson');
describe.skipIf(!existsSync(REAL.replace(/\.ndjson$/, '.ticks.ndjson.gz')))("conductor4's real recording", () => {
    test('the danger signal fires on the food-stock travel phase within its first 5 s of ticks', () => {
        resetDangerCache();
        const real = loadDangerSamples(REAL)!;
        // an old recording: no per-record times and two clock reads in all, so only ticks say when it fired
        const f = dangerFinding(
            [
                { t: 0, type: 'start', plan: 'food-stock', phases: [{ phase: 'travel', task: 'travel' }] },
                { t: 0, type: 'phase-start', phase: 'travel', runId: 'real', logFile: REAL },
            ],
            real,
            Number.MAX_SAFE_INTEGER,
        );
        expect(f).not.toBeNull();
        expect(f!.detail).toMatchObject({ inCombat: true });
        expect(f!.evidence).toMatch(/HP \d+\/99 with no food/);
        // 5 s of 200 ms ticks
        expect(Number(f!.detail.tick) - real[0]!.tick).toBeLessThanOrEqual(25);
    });
});

const line = (l: unknown) => JSON.stringify(l) + '\n';
const header = line({ k: 'h', v: 1, run: { task: 'combat', params: {} }, at: T0 });
const state = (i: number) => line({ k: 'p', d: { tick: i, player: player(22, true), inventory: [] } });
const setup = () => {
    resetDangerCache();
    const log = join(mkdtempSync(join(tmpdir(), 'danger-tail-')), 'phase.ndjson');
    return { log, rec: log.replace(/\.ndjson$/, '.ticks.ndjson.gz') };
};

describe('reading a recording as it is written', () => {
    test('only whole members are taken; the one being written is read once it is complete', () => {
        const { log, rec } = setup();
        writeFileSync(rec, '');
        expect(loadDangerSamples(log)).toBeUndefined();
        writeFileSync(rec, gzipSync(header + state(0)));
        expect(loadDangerSamples(log)!.map(s => s.tick)).toEqual([0]);
        const next = gzipSync(state(1) + state(2));
        appendFileSync(rec, next.subarray(0, 12));
        expect(loadDangerSamples(log)!.map(s => s.tick)).toEqual([0]);
        appendFileSync(rec, next.subarray(12));
        expect(loadDangerSamples(log)!.map(s => s.tick)).toEqual([0, 1, 2]);
        expect(loadDangerSamples(log)!.map(s => s.tick)).toEqual([0, 1, 2]);
    });

    test('a file that already ends in a cut member gives what it holds', () => {
        const { log, rec } = setup();
        writeFileSync(rec, Buffer.concat([gzipSync(header + state(0)), gzipSync(state(1)).subarray(0, 12)]));
        expect(loadDangerSamples(log)!.map(s => s.tick)).toEqual([0]);
    });

    test("a sample is stamped with its record's own time, over the last clock read", () => {
        const s = dangerSamplesOf(
            gzipSync(
                header +
                    line({ k: 'p', at: T0 + 30, d: { tick: 5, player: player(30, false), inventory: [] }, w: [10] }) +
                    line({ k: 'p', at: T0 + 9000, d: { tick: 6 } }),
            ),
        );
        expect(s.map(x => x.t)).toEqual([T0 + 30, T0 + 9000]);
    });

    test('without it, with the last recorded clock read, not with an assumed tick length', () => {
        const s = dangerSamplesOf(
            gzipSync(
                header +
                    line({ k: 'p', d: { tick: 5, player: player(30, false), inventory: [] }, w: [10] }) +
                    line({ k: 'c', id: 0, tick: 5, w: [100, 100] }) +
                    line({ k: 'p', d: { tick: 6 } }),
            ),
        );
        expect(s.map(x => x.t)).toEqual([T0 + 10, T0 + 210]);
    });
});

describe('the live watchdog between its checks', () => {
    test('danger() reports the latest phase run, also once it has ended, and only once', () => {
        resetDangerCache();
        const root = mkdtempSync(join(tmpdir(), 'live-watchdog-ended-'));
        const planFile = join(root, 'plan.ndjson');
        const phaseLog = join(root, 'phase.ndjson');
        const evs = [
            { t: T0, type: 'start', plan: 'food-stock', phases: [{ phase: 'fight', task: 'combat' }] },
            { t: T0, type: 'phase-start', phase: 'fight', runId: 'r1', logFile: phaseLog },
            { t: T0 + 1, type: 'phase-end', phase: 'fight', runId: 'r1', status: 'failed' },
        ];
        writeFileSync(planFile, evs.map(e => JSON.stringify(e)).join('\n') + '\n');
        writeFileSync(
            join(root, 'phase.ticks.ndjson.gz'),
            recording(Array.from({ length: 20 }, (_, i) => ({ tick: i, player: player(17, true), inventory: [] }))),
        );
        const printed: string[] = [];
        const wd = startLiveWatchdog({
            bot: 'botx',
            planFile,
            runsRoot: root,
            print: l => printed.push(l),
            log: () => {},
            now: () => T0 + 20 * MS,
        });
        expect(wd.danger()).toHaveLength(1);
        expect(wd.danger()).toEqual([]);
        expect(wd.finish()).toEqual(printed);
        expect(printed[0]).toStartWith('WATCHDOG botx danger food-stock fight (combat, ended) HP 17/99');
    });
});
