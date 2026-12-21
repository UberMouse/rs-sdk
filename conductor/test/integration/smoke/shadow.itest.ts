import { expect, test } from 'bun:test';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Items } from '../../../../sdk/test/utils/save-generator';
import { REPO_ROOT } from '../../../lib/env';
import { routeStatusPath, writeRouteStatus } from '../../../lib/route-status';
import { runsDir } from '../../../lib/run-cli';
import { lastResult } from '../../../tools/shadow';
import { stopLiteClient } from '../../../tools/lib/client';
import { TREES } from '../../fixtures/routes/shadow-smoke';
import { freshBotName, itestTimeout, levelXp, withFixtureBot } from '../harness';

// The shadow smoke: the real driver (tools/shadow.ts) syncs a live bot's save onto instance 5, started at the shadow
// tick as conductor/local/shadow.sh starts it, with the real load.ts, and runs the route's one leg there through
// run-task.ts --route --shadow. Instance 5 is reserved for the shadow: one already up is refused, never touched.
const ROUTE = 'conductor/test/fixtures/routes/shadow-smoke.ts';
const INSTANCE = 5;
const TICK_MS = 100;
const GW_PORT = 7780 + INSTANCE * 10_000;
const WEB_PORT = 8888 + INSTANCE * 10_000;
/** Combat ~12: the Giant spiders near the trees attack a combat-3 bot (plan.itest.ts). */
const COMBAT = { Attack: 10, Strength: 10, Defence: 10, Hitpoints: 12 };
/** Instance start (a content pack check, the engine's world load) and the shadow's leg. */
const UP_MS = 150_000;
const SHADOW_MS = 5 * 60_000;

const listening = (port: number) =>
    spawnSync('ss', ['-ltn', `sport = :${port}`], { encoding: 'utf8' }).stdout.includes('LISTEN');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function startInstance(): Promise<void> {
    spawnSync('setsid', ['-f', 'bash', join(REPO_ROOT, 'conductor/local/up.sh'), '--instance', String(INSTANCE)], {
        cwd: REPO_ROOT,
        env: { ...process.env, NODE_TICKRATE: String(TICK_MS) },
        stdio: 'ignore',
    });
    for (const end = Date.now() + UP_MS; Date.now() < end; await sleep(1000))
        if (listening(GW_PORT) && listening(WEB_PORT)) return;
    throw new Error(`instance ${INSTANCE} did not come up; see conductor/runs/server-${INSTANCE}/`);
}

const tool = (args: string[]) => spawnSync('bun', args, { cwd: REPO_ROOT, encoding: 'utf8' });

test(
    'the shadow driver syncs a live save onto instance 5 and runs one leg there at the shadow tick',
    async () => {
        if (listening(GW_PORT))
            throw new Error(
                `instance ${INSTANCE} is already up: another shadow or worker uses it, so it is left alone`,
            );
        const dir = mkdtempSync(join(tmpdir(), 'shadow-itest-'));
        const findings = join(dir, 'findings.jsonl');
        const runJournal = join(dir, 'shadow-runs.jsonl');
        const worker = freshBotName();
        try {
            await startInstance();
            await withFixtureBot(
                {
                    position: TREES,
                    skills: { Woodcutting: 1, ...COMBAT },
                    inventory: [{ id: Items.BRONZE_AXE, count: 1 }],
                },
                async ({ name }) => {
                    // main is on the route's first leg, as its route runner's status file would say
                    writeRouteStatus(routeStatusPath(name), {
                        route: 'shadow-smoke',
                        leg: 0,
                        legName: 'chop',
                        status: 'running',
                        startTick: 0,
                        updatedAtTick: 0,
                    });
                    // the shadow worker account, on instance 5 (the driver's own load then starts its client)
                    const created = tool([
                        'conductor/tools/load.ts',
                        worker,
                        `bot:${name}`,
                        '--create',
                        '--instance',
                        String(INSTANCE),
                    ]);
                    expect(created.status, created.stderr).toBe(0);

                    const p = spawn(
                        'bun',
                        [
                            'conductor/tools/shadow.ts',
                            name,
                            worker,
                            '--route',
                            ROUTE,
                            '--journal',
                            findings,
                            '--run-journal',
                            runJournal,
                            '--instance',
                            String(INSTANCE),
                            '--poll-ms',
                            '500',
                        ],
                        { cwd: REPO_ROOT },
                    );
                    let stdout = '';
                    let stderr = '';
                    p.stdout.on('data', d => (stdout += String(d)));
                    p.stderr.on('data', d => (stderr += String(d)));
                    const exited = new Promise<number | null>(r => p.once('exit', code => r(code)));
                    try {
                        for (const end = Date.now() + SHADOW_MS; !stdout.includes('RESULT ') && Date.now() < end;)
                            await sleep(500);
                    } finally {
                        p.kill('SIGTERM');
                    }
                    const code = await exited;
                    const detail = `--- stdout ---\n${stdout.slice(-3000)}\n--- stderr ---\n${stderr.slice(-3000)}`;
                    expect(code, detail).toBe(0);
                    expect(stderr, detail).toContain('start: sync from main at leg chop');

                    const result = lastResult(stdout);
                    expect(result, detail).not.toBeNull();
                    expect(result!.task).toBe('route:shadow-smoke');
                    expect(result!.stop.kind, detail).toBe('complete');
                    const leg = result!.legs[0]!;
                    expect([leg.leg, leg.status]).toEqual(['chop', 'done']);
                    expect(typeof leg.stateAgeP95).toBe('number');
                    // the leg ran on the fast instance: the shared stack runs at 200 ms
                    expect(result!.tickMs).toBeLessThan(150);

                    // the driver's load put the worker there from the main bot's live save
                    const loaded = JSON.parse(readFileSync(join(runsDir(worker), 'loaded.json'), 'utf8'));
                    expect(loaded.instance).toBe(INSTANCE);
                    expect(loaded.source).toStartWith(`bot:${name}`);
                    // the leg journaled to the shadow's own journal, and no finding was filed
                    const runs = readFileSync(runJournal, 'utf8')
                        .trim()
                        .split('\n')
                        .map(l => JSON.parse(l));
                    expect(runs.map(l => l.kind)).toEqual(['run']);
                    expect(existsSync(findings)).toBe(false);
                    rmSync(routeStatusPath(name), { force: true });
                },
                { connect: false, xp: { Woodcutting: levelXp(2) - 10 } },
            );
        } finally {
            await stopLiteClient(worker);
            rmSync(join(REPO_ROOT, 'bots', worker), { recursive: true, force: true });
            rmSync(dir, { recursive: true, force: true });
            spawnSync('bash', [join(REPO_ROOT, 'conductor/local/down.sh'), '--instance', String(INSTANCE)], {
                cwd: REPO_ROOT,
                stdio: 'ignore',
            });
        }
    },
    itestTimeout({ extraMs: UP_MS + SHADOW_MS + 60_000 }),
);
