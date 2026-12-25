import { parseEvents } from '../../lib/run-logs';
import { loadHistory, watchLogs } from '../../lib/watch-logs';
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { resetLootCache } from '../../lib/loot-watch';
import { startLiveWatchdog } from '../../lib/live-watchdog';
import { check, SIGNALS } from '../../lib/run-watchdog';

// The waterfall fish/bank loop (conductor4, 2026-12-20): a loop finding at the third cycle, as run-watchdog.test.ts pins.
const WATERFALL = '2026-12-20T03-34-22-087Z-plan-waterfall-quest.ndjson';
const events = parseEvents(readFileSync(join(import.meta.dir, '../fixtures/watchdog', WATERFALL), 'utf8')).filter(
    e => e.type !== 'result' && e.type !== 'source',
);
const LINE = /^WATCHDOG \S+ (loop|stall|idle|overrun|short-trip|unmeasured|detour|visible-not-taken|danger) \S+ .+$/;

/** A runs root holding `bot`'s plan log with these events; returns the plan log's path. */
function setup(evs = events) {
    const root = mkdtempSync(join(tmpdir(), 'live-watchdog-'));
    mkdirSync(join(root, 'botx'), { recursive: true });
    const planFile = join(root, 'botx', WATERFALL);
    writeFileSync(planFile, evs.map(e => JSON.stringify(e)).join('\n') + '\n');
    return { root, planFile };
}
const loopAt = events.find((_, i) =>
    check({ events: events.slice(0, i + 1), now: events[i]!.t }).some(f => f.signal === 'loop'),
)!.t;

describe('the in-process run watchdog', () => {
    test('prints a finding once, in the WATCHDOG line format, logs it, and keeps it for the RESULT', () => {
        const { root, planFile } = setup();
        const printed: string[] = [];
        const logged: Record<string, unknown>[] = [];
        const wd = startLiveWatchdog({
            bot: 'botx',
            planFile,
            runsRoot: root,
            print: l => printed.push(l),
            log: e => logged.push(e),
            now: () => loopAt,
        });
        expect(wd.tick()).toHaveLength(1);
        expect(wd.tick()).toEqual([]);
        const lines = wd.finish();
        expect(lines).toEqual(printed);
        expect(printed).toHaveLength(1);
        expect(printed[0]).toMatch(LINE);
        expect(printed[0]).toStartWith('WATCHDOG botx loop ');
        expect(logged).toMatchObject([{ type: 'watchdog', signal: 'loop', line: printed[0] }]);
        expect(SIGNALS).toContain(logged[0]!.signal as never);
    });

    test('a finding whose line fails to go out is printed at the next check', () => {
        const { root, planFile } = setup();
        const printed: string[] = [];
        let fails = true;
        const wd = startLiveWatchdog({
            bot: 'botx',
            planFile,
            runsRoot: root,
            print: l => {
                if (fails) throw new Error('no line');
                printed.push(l);
            },
            log: () => {},
            now: () => loopAt,
        });
        expect(wd.tick()).toEqual([]);
        fails = false;
        expect(wd.tick()).toHaveLength(1);
        wd.finish();
        expect(printed).toHaveLength(1);
    });

    test('a healthy run prints nothing', () => {
        const { root, planFile } = setup(events.slice(0, 3));
        const printed: string[] = [];
        const wd = startLiveWatchdog({
            bot: 'botx',
            planFile,
            runsRoot: root,
            print: l => printed.push(l),
            log: () => {},
            now: () => events[2]!.t,
        });
        expect(wd.finish()).toEqual([]);
        expect(printed).toEqual([]);
    });

    test('prints a DIGEST block every digestEveryMin game minutes, once per interval, never after a result', () => {
        const { root, planFile } = setup(events.slice(0, 3));
        const printed: string[] = [];
        const logged: Record<string, unknown>[] = [];
        let at = events[2]!.t;
        const wd = startLiveWatchdog({
            bot: 'botx',
            planFile,
            runsRoot: root,
            print: l => printed.push(l),
            log: e => logged.push(e),
            digestEveryMin: 10,
            now: () => at,
        });
        expect(wd.digest()).toEqual([]);
        at += 9 * 60_000;
        expect(wd.digest()).toEqual([]);
        at += 60_000;
        const lines = wd.digest();
        expect(lines[0]).toBe('DIGEST botx');
        expect(lines[1]).toStartWith('digest ');
        expect(printed).toEqual(lines);
        expect(logged).toMatchObject([{ type: 'digest', lines }]);
        expect(wd.digest()).toEqual([]);
        // a finished run needs no check-in
        writeFileSync(
            planFile,
            [...events.slice(0, 3), { t: at, type: 'result', status: 'done' }].map(e => JSON.stringify(e)).join('\n') +
                '\n',
        );
        at += 20 * 60_000;
        expect(wd.digest()).toEqual([]);
        wd.finish();
    });

    test("a route leg's DIGEST names the leg; the rest of the block is a plan's", () => {
        const { root, planFile } = setup(events.slice(0, 3));
        const blocks: string[][] = [];
        for (const leg of [undefined, 'prayer-99']) {
            let at = events[2]!.t;
            const wd = startLiveWatchdog({
                bot: 'botx',
                planFile,
                runsRoot: root,
                print: () => {},
                log: () => {},
                digestEveryMin: 10,
                ...(leg !== undefined && { leg }),
                now: () => at,
            });
            at += 10 * 60_000;
            blocks.push(wd.digest());
            wd.finish();
        }
        const [plain, leg] = blocks;
        expect(plain![0]).toBe('DIGEST botx');
        expect(leg![0]).toBe('DIGEST botx leg prayer-99');
        expect(leg!.slice(1)).toEqual(plain!.slice(1));
    });

    test('no digestEveryMin, or 0, prints no digest', () => {
        const { root, planFile } = setup(events.slice(0, 3));
        let at = events[2]!.t;
        for (const digestEveryMin of [undefined, 0]) {
            const wd = startLiveWatchdog({
                bot: 'botx',
                planFile,
                runsRoot: root,
                print: () => {},
                log: () => {},
                ...(digestEveryMin !== undefined && { digestEveryMin }),
                now: () => at,
            });
            at += 60 * 60_000;
            expect(wd.digest()).toEqual([]);
            wd.finish();
        }
    });

    test('a missing plan log is no finding and no throw', () => {
        const wd = startLiveWatchdog({
            bot: 'botx',
            planFile: join(tmpdir(), 'no-such-plan-log.ndjson'),
            runsRoot: join(tmpdir(), 'no-such-runs-root'),
            print: () => {},
            log: () => {},
        });
        expect(wd.finish()).toEqual([]);
    });

    test('history is read from the finished plan logs of every bot, once', () => {
        const { root } = setup([...events, { t: events.at(-1)!.t + 1, type: 'result', status: 'done' }]);
        const cache = new Map();
        loadHistory(root, cache);
        expect(cache.size).toBe(1);
    });

    test("the food in the bot's bank record is read with its logs", () => {
        const { root, planFile } = setup();
        const look = watchLogs(root);
        expect(look()(planFile, events).bankFood).toBeUndefined();
        writeFileSync(join(root, 'botx', 'bank.json'), JSON.stringify({ counts: [['Tuna', 69]] }));
        expect(look()(planFile, events).bankFood).toBe(69);
    });

    test('one look reads the history once for all its bots, the next look reads it again', () => {
        const { root, planFile } = setup([...events, { t: events.at(-1)!.t + 1, type: 'result', status: 'done' }]);
        const look = watchLogs(root);
        const fromLogs = look();
        const first = fromLogs(planFile, events).history!;
        expect(first.length).toBeGreaterThan(0);
        writeFileSync(planFile.replace('waterfall-quest', 'another'), readFileSync(planFile));
        expect(fromLogs(planFile, events).history).toBe(first);
        expect(look()(planFile, events).history).toHaveLength(2 * first.length);
    });

    test("feeds the running phase's recording to the visible-not-taken signal", () => {
        resetLootCache();
        const T = 1_000_000;
        const root = mkdtempSync(join(tmpdir(), 'live-watchdog-loot-'));
        mkdirSync(join(root, 'botx'), { recursive: true });
        const planFile = join(root, 'botx', 'plan.ndjson');
        const phaseLog = join(root, 'botx', 'phase.ndjson');
        const evs = [
            { t: T - 5000, type: 'start', plan: 'imp-catcher', phases: [{ phase: 'imps', task: 'combat' }] },
            { t: T - 4000, type: 'phase-start', phase: 'imps', runId: 'r1', logFile: phaseLog },
        ];
        writeFileSync(planFile, evs.map(e => JSON.stringify(e)).join('\n') + '\n');
        writeFileSync(phaseLog, '');
        const states = Array.from({ length: 40 }, (_, i) => ({
            k: 'p',
            d: {
                tick: i,
                inventory: [],
                groundItems: [{ id: 1, name: 'Yellow bead', count: 1, x: 5, z: 6, distance: 0, reachable: true }],
            },
        }));
        const lines = [{ k: 'h', v: 1, run: { task: 'combat', params: { loot: ['Yellow bead'] } }, at: T }, ...states];
        writeFileSync(
            join(root, 'botx', 'phase.ticks.ndjson.gz'),
            gzipSync(lines.map(l => JSON.stringify(l)).join('\n') + '\n'),
        );
        const printed: string[] = [];
        const wd = startLiveWatchdog({
            bot: 'botx',
            planFile,
            runsRoot: root,
            print: l => printed.push(l),
            log: () => {},
            now: () => T + 40 * 400,
        });
        wd.tick();
        wd.finish();
        expect(
            printed.some(l =>
                l.startsWith('WATCHDOG botx visible-not-taken imp-catcher imps (combat) wants Yellow bead'),
            ),
        ).toBe(true);
    });
});
