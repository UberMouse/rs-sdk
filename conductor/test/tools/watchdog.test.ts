// tools/watchdog.ts as a program, on run logs of its own; what it judges by: test/lib/run-watchdog.test.ts.
import { describe, expect } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sideBySide } from '../side-by-side';

const DIR = join(import.meta.dir, '../fixtures/watchdog');
const WATERFALL = '2026-12-20T03-34-22-087Z-plan-waterfall-quest.ndjson';

const watch = (root: string, ...args: string[]) =>
    Bun.spawn(['bun', join(import.meta.dir, '../../tools/watchdog.ts'), 'botx', '--root', root, ...args], {
        stdout: 'pipe',
        stderr: 'ignore',
    });
async function run(root: string, ...args: string[]) {
    const p = watch(root, ...args);
    const said = await new Response(p.stdout).text();
    return { exitCode: await p.exited, said };
}
const live = () => {
    const root = mkdtempSync(join(tmpdir(), 'watchdog-'));
    mkdirSync(join(root, 'conductor/runs/botx'), { recursive: true });
    // no pid in the log and written just now: alive
    const lines = readFileSync(join(DIR, WATERFALL), 'utf8')
        .split('\n')
        .filter(l => l && !/"type":"(source|result)"/.test(l));
    writeFileSync(join(root, 'conductor/runs/botx', WATERFALL), lines.join('\n') + '\n');
    return root;
};

describe('the command', () => {
    sideBySide('--exit-on-finding prints the WATCHDOG lines and the evidence, and exits 2', async () => {
        const root = live();
        const r = await run(root, '--watch', '--exit-on-finding', '--interval', '1');
        expect(r.exitCode).toBe(2);
        const out = r.said;
        expect(out).toMatch(/^WATCHDOG botx loop waterfall-quest /m);
        expect(out).toContain('plan log:');
        expect(
            out
                .split('\n')
                .filter(l => l.startsWith('WATCHDOG '))
                .every(l =>
                    /^WATCHDOG \S+ (loop|stall|idle|overrun|short-trip|unmeasured|detour|visible-not-taken|danger) \S+ .+$/.test(
                        l,
                    ),
                ),
        ).toBe(true);
    });

    sideBySide(
        '--ignore drops a signal, and with none left --exit-on-finding exits 0 once no run is live',
        async () => {
            const root = live();
            const r = await run(
                root,
                '--ignore',
                'loop',
                '--ignore',
                'stall',
                '--ignore',
                'idle',
                '--ignore',
                'overrun',
            );
            expect(r.exitCode).toBe(0);
            expect(r.said).toBe('');
            expect((await run(root, '--ignore', 'bogus')).exitCode).toBe(2);
        },
    );

    sideBySide('--since-last does not report what an earlier watcher reported', async () => {
        const root = live();
        expect((await run(root, '--since-last')).said).toContain('WATCHDOG botx loop');
        expect((await run(root, '--since-last')).said).toBe('');
        expect((await run(root)).said).toContain('WATCHDOG botx loop');
    });

    sideBySide('a plan whose process died without a result is a crash: an idle line and exit 2', async () => {
        const root = live();
        const file = join(root, 'conductor/runs/botx', WATERFALL);
        // a pid no process has
        const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
        lines.splice(1, 0, JSON.stringify({ t: 1, type: 'source', pid: 2 ** 22 + 1 }));
        writeFileSync(file, lines.join('\n') + '\n');
        // a log already dead when the watcher starts (a deliberate stop) is no run and no crash
        const before = await run(root);
        expect(before.exitCode).toBe(0);
        expect(before.said).toBe('');
        // one written after the watcher started died under it
        const later = new Date(Date.now() + 60_000);
        utimesSync(file, later, later);
        const r = await run(root, '--watch', '--exit-on-finding', '--ignore', 'idle');
        expect(r.exitCode).toBe(2);
        expect(r.said).toMatch(/^WATCHDOG botx idle waterfall-quest process \d+ died without a result/m);
    });

    sideBySide('only the newest plan log counts: an older live one is not the bot run', async () => {
        const root = live();
        writeFileSync(
            join(root, 'conductor/runs/botx', '9999-plan-later.ndjson'),
            '{"t":1,"type":"start","plan":"x"}\n{"t":2,"type":"result"}\n',
        );
        expect((await run(root)).said).toBe('');
    });

    sideBySide('--json with --exit-on-finding or --since-last is refused', async () => {
        expect((await run(live(), '--json', '--since-last')).exitCode).toBe(2);
        expect((await run(live(), '--json', '--watch', '--exit-on-finding')).exitCode).toBe(2);
    });

    sideBySide('--exit-on-finding without --watch is a usage error', async () => {
        expect((await run(live(), '--exit-on-finding')).exitCode).toBe(2);
    });

    sideBySide('--digest-every prints it and exits 3 once the window has passed with no finding', async () => {
        const root = live();
        // the waterfall run is a loop: ignore every signal so only the digest can end the watch
        const ignore = ['loop', 'stall', 'idle', 'overrun', 'short-trip'].flatMap(s => ['--ignore', s]);
        const r = await run(
            root,
            '--watch',
            '--exit-on-finding',
            '--interval',
            '1',
            '--digest-every',
            '0.02',
            ...ignore,
        );
        expect(r.exitCode).toBe(3);
        const out = r.said;
        expect(out).toContain('DIGEST botx');
        expect(out).toContain('last 8 phase runs');
        expect(out).not.toMatch(/^WATCHDOG /m);
    });

    sideBySide('--digest-every needs --exit-on-finding and a positive number', async () => {
        expect((await run(live(), '--watch', '--digest-every', '5')).exitCode).toBe(2);
        expect((await run(live(), '--watch', '--exit-on-finding', '--digest-every', '0')).exitCode).toBe(2);
    });
});

const routeTag = (leg: string) => ({ name: 'r', runId: 'route-1', leg });
/** A process isRunTaskOf reads as `run-task.ts botx`: the route process the legs' logs name by pid. */
const routeProcess = () =>
    // no stdio: its sleep outlives a kill of the shell, and must not hold the test runner's output open
    Bun.spawn(['bash', '-c', 'sleep 60; :', 'run-task.ts', 'botx'], { stdio: ['ignore', 'ignore', 'ignore'] });

/** The live waterfall run (live()) as leg `leg` of process `pid`. */
const liveLeg = (root: string, pid: number, leg: string): string => {
    const lines = readFileSync(join(root, 'conductor/runs/botx', WATERFALL), 'utf8')
        .split('\n')
        .filter(Boolean);
    lines.unshift(JSON.stringify({ t: 1, type: 'source', pid, route: routeTag(leg) }));
    return lines.join('\n') + '\n';
};

describe('a route (run-task.ts --route): its legs are plan logs', () => {
    const ALL = ['loop', 'stall', 'idle', 'overrun', 'short-trip'].flatMap(s => ['--ignore', s]);
    sideBySide("a leg's DIGEST names the leg", async () => {
        const root = live();
        const proc = routeProcess();
        try {
            writeFileSync(join(root, 'conductor/runs/botx', WATERFALL), liveLeg(root, proc.pid, 'second'));
            const r = await run(
                root,
                '--watch',
                '--exit-on-finding',
                '--interval',
                '1',
                '--digest-every',
                '0.02',
                ...ALL,
            );
            expect(r.exitCode).toBe(3);
            expect(r.said).toMatch(/^DIGEST botx leg second$/m);
        } finally {
            proc.kill();
        }
    });

    sideBySide(
        'a route between legs for over 10 minutes is a finding: an idle line naming the leg, and exit 2',
        async () => {
            const root = live();
            const proc = routeProcess();
            try {
                // the leg's result 11 minutes ago, its process still running and no next leg log
                const resultAt = Date.now() - 11 * 60_000;
                const leg = [
                    { t: resultAt - 1000, type: 'source', pid: proc.pid, route: routeTag('first') },
                    { t: resultAt - 500, type: 'start', plan: 'chop' },
                    { t: resultAt, type: 'result', status: 'done', route: routeTag('first') },
                ];
                writeFileSync(
                    join(root, 'conductor/runs/botx', WATERFALL),
                    leg.map(e => JSON.stringify(e)).join('\n') + '\n',
                );
                const r = await run(root, '--watch', '--exit-on-finding', '--interval', '1');
                expect(r.exitCode).toBe(2);
                expect(r.said).toMatch(
                    new RegExp(
                        `^WATCHDOG botx idle chop route between legs for 66\\ds after leg first's result \\(process ${proc.pid} still runs\\)$`,
                        'm',
                    ),
                );
            } finally {
                proc.kill();
            }
        },
    );

    sideBySide(
        '--watch waits out a route between legs, then follows the next leg as it opens',
        async () => {
            const root = live();
            const dir = join(root, 'conductor/runs/botx');
            const proc = routeProcess();
            const leg1 = join(dir, WATERFALL);
            // the legs are the waterfall run, every signal ignored: only the run's state can end the watch
            const second = liveLeg(root, proc.pid, 'second');
            writeFileSync(leg1, liveLeg(root, proc.pid, 'first'));
            const watcher = watch(root, '--watch', '--exit-on-finding', '--interval', '1', ...ALL);
            try {
                await Bun.sleep(3000);
                expect(watcher.exitCode).toBeNull();
                // the first leg ends; a plan run's end would exit 0 here ("no live plan run left")
                appendFileSync(
                    leg1,
                    JSON.stringify({ t: 9, type: 'result', status: 'done', route: routeTag('first') }) + '\n',
                );
                await Bun.sleep(3000);
                expect(watcher.exitCode).toBeNull();
                // the second leg opens (its stamp sorts after the first's) and its process dies under it: a crash of it
                writeFileSync(join(dir, '9999-plan-waterfall-quest.ndjson'), second);
                proc.kill();
                expect(await watcher.exited).toBe(2);
                const out = await new Response(watcher.stdout).text();
                expect(out).toMatch(/^WATCHDOG botx idle waterfall-quest process \d+ died without a result/m);
                expect(out).toContain('9999-plan-waterfall-quest.ndjson');
            } finally {
                watcher.kill();
                proc.kill();
            }
        },
        30_000,
    );
});
