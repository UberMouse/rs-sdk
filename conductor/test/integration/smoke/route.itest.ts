import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { Items } from '../../../../sdk/test/utils/save-generator';
import { bankKey, bankRecordPath, lastTickPath } from '../../../lib/bank-record';
import { connectSdk, disconnectQuietly, REPO_ROOT } from '../../../lib/env';
import { legFingerprint, readRouteFailures, writeRouteFailures } from '../../../lib/route-failures';
import { loadRoute, loadRoutePlans } from '../../../lib/run-cli';
import { INVENTORY_SLOTS } from '../../../lib/util';
import { TREES } from '../../fixtures/routes/smoke';
import { itestTimeout, levelXp, runRoute, type TaskRun, withFixtureBot } from '../harness';

// Two task legs that each end on the first level they gain (the save stands 1 XP short of level 2 in both skills), then
// a leg whose plan fails at its start (plan-needs). The bot starts at the chop leg's trees.
const ROUTE = 'conductor/test/fixtures/routes/smoke.ts';
// One leg whose until reads the bank, seeded blocked: refused before the bank open.
const BANK_ROUTE = 'conductor/test/fixtures/routes/smoke-bank-repeat.ts';
// The chop leg (met by then) and a wait leg that outlasts the test, SIGTERMed as it starts.
const KILL_ROUTE = 'conductor/test/fixtures/routes/smoke-kill.ts';
/** Free slots: the chop leg's woodcutting run stops full after this many logs, which the burn leg burns. */
const FREE = 2;
const FILLER = INVENTORY_SLOTS - 2 - FREE;
/** Combat ~12: the Giant spiders between the trees and the fire field attack a combat-3 bot (plan.itest.ts). */
const COMBAT = { Attack: 10, Strength: 10, Defence: 10, Hitpoints: 12 };
/** A backstop per route run: the first chops and burns a couple of logs, the others end at once or are killed. */
const RUN_MINUTES = 5;

const lastLine = (stdout: string) => stdout.trimEnd().split('\n').at(-1) ?? '';
const lines = (stdout: string, prefix: string) => stdout.split('\n').filter(l => l.startsWith(prefix));
const legs = (run: TaskRun) => (run.result.legs as { leg: string; status: string }[]).map(l => [l.leg, l.status]);

test(
    'a route runs its legs back to back, stops on the failing one, resumes there, stops and then refuses a repeated identical failure (--retry runs it), checks read-only, and a kill reports the legs so far',
    async () => {
        const dir = mkdtempSync(join(tmpdir(), 'route-itest-'));
        const journal = join(dir, 'journal.jsonl');
        const journalLines = () =>
            existsSync(journal)
                ? readFileSync(journal, 'utf8')
                      .trim()
                      .split('\n')
                      .map(l => JSON.parse(l) as Record<string, string>)
                : [];
        try {
            await withFixtureBot(
                {
                    position: TREES,
                    skills: { Woodcutting: 1, Firemaking: 1, ...COMBAT },
                    inventory: [
                        { id: Items.BRONZE_AXE, count: 1 },
                        { id: Items.TINDERBOX, count: 1 },
                        ...Array.from({ length: FILLER }, () => ({ id: Items.BRONZE_BAR, count: 1 })),
                    ],
                },
                async ({ name, env }) => {
                    const timeoutMs = RUN_MINUTES * 60_000;

                    // 1. back to back, no LLM: a LEG line and a journal line per leg, the route RESULT last
                    const first = await runRoute(name, ROUTE, ['--journal', journal], { timeoutMs });
                    const detail1 = `${JSON.stringify(first.result)}\n${first.stderr}`;
                    expect(legs(first), detail1).toEqual([
                        ['chop', 'done'],
                        ['burn', 'done'],
                        ['fail', 'failed'],
                    ]);
                    expect(first.result.task).toBe('route:smoke-route');
                    expect(first.result.status).toBe('failed');
                    expect(first.result.stop).toMatchObject({ kind: 'failed', leg: 'fail', code: 'plan-needs' });
                    expect(lastLine(first.stdout)).toStartWith('RESULT ');
                    expect(lines(first.stdout, 'RESULT ')).toHaveLength(1);
                    expect(lines(first.stdout, 'LEG ')).toHaveLength(3);
                    expect(first.exitCode).toBe(1);
                    const j1 = journalLines();
                    expect(j1.map(l => l.command)).toEqual([
                        expect.stringContaining('(leg chop)'),
                        expect.stringContaining('(leg burn)'),
                        expect.stringContaining('(leg fail)'),
                    ]);
                    // --objective left out: the route's name
                    expect(j1.every(l => l.kind === 'run' && l.objective === 'smoke-route')).toBe(true);
                    expect(j1[2]!.code).toBe('plan-needs');

                    // 2. the same command resumes at the failing leg, the done ones skipped; it fails the same way
                    // again, so the route stops repeat-failure (route-failures.json, count 2)
                    const second = await runRoute(name, ROUTE, ['--journal', journal], { timeoutMs });
                    const detail2 = `${JSON.stringify(second.result)}\n${second.stderr}`;
                    expect(legs(second), detail2).toEqual([
                        ['chop', 'skipped'],
                        ['burn', 'skipped'],
                        ['fail', 'failed'],
                    ]);
                    expect(second.result.stop, detail2).toMatchObject({ kind: 'repeat-failure', leg: 'fail' });
                    expect(second.result.stop.reason, detail2).toContain('failed the same way 2 times in a row');
                    expect(second.result.stop.resume, detail2).toContain('--retry');
                    expect(second.exitCode).toBe(1);
                    expect(journalLines()).toHaveLength(4);
                    const ledger = join(REPO_ROOT, 'conductor/runs', name, 'route-failures.json');
                    const failCount = () =>
                        (JSON.parse(readFileSync(ledger, 'utf8')) as Record<string, Record<string, { count: number }>>)[
                            'smoke-route'
                        ]!.fail!.count;
                    expect(failCount()).toBe(2);

                    // 2b. the identical command again is refused before it acts: no LEG line, no journal line
                    const third = await runRoute(name, ROUTE, ['--journal', journal], { timeoutMs });
                    const detail2b = `${JSON.stringify(third.result)}\n${third.stderr}`;
                    expect(third.result.stop, detail2b).toMatchObject({ kind: 'repeat-failure', leg: 'fail' });
                    expect(third.result.status, detail2b).toBe('failed');
                    expect(third.result.legs, detail2b).toEqual([]);
                    expect(lines(third.stdout, 'LEG '), detail2b).toEqual([]);
                    expect(lastLine(third.stdout), detail2b).toStartWith('RESULT ');
                    expect(third.exitCode).toBe(1);
                    expect(journalLines()).toHaveLength(4);

                    // 3. --check acts on nothing: no run log, no move, no item change
                    const sdk = await connectSdk(env, 'observe');
                    try {
                        await sdk.waitForReady(30_000);
                        const before = sdk.getState()!;
                        const runsDir = join(REPO_ROOT, 'conductor/runs', name);
                        const logsBefore = readdirSync(runsDir).sort();
                        const check = await runRoute(name, ROUTE, ['--check'], { timeoutMs });
                        const detail3 = `${JSON.stringify(check.result)}\n${check.stderr}`;
                        expect(check.result, detail3).toMatchObject({ task: 'route:smoke-route', check: true });
                        expect(check.result.legs[2], detail3).toMatchObject({
                            leg: 'fail',
                            status: 'pending',
                            needsShort: ['1 Dragon longsword (held 0)'],
                            ok: false,
                            blocked: 'repeat-failure',
                            failure: { leg: 'fail', phase: 'plan-needs', count: 2 },
                        });
                        expect(check.exitCode).toBe(1);
                        expect(lines(check.stdout, 'LEG ')).toEqual([]);
                        expect(readdirSync(runsDir).sort()).toEqual(logsBefore);
                        const after = sdk.getState()!;
                        expect(after.tick).toBeGreaterThan(before.tick);
                        expect({ x: after.player?.worldX, z: after.player?.worldZ }).toEqual({
                            x: before.player?.worldX,
                            z: before.player?.worldZ,
                        });
                        expect(after.inventory).toEqual(before.inventory);
                        expect(journalLines()).toHaveLength(4);
                        expect(failCount()).toBe(2);
                    } finally {
                        await disconnectQuietly(sdk);
                    }

                    // 3b. --retry runs the blocked leg again: its count reset, the same failure counts 1, stop failed
                    const retried = await runRoute(name, ROUTE, ['--journal', journal, '--retry'], { timeoutMs });
                    const detail3b = `${JSON.stringify(retried.result)}\n${retried.stderr}`;
                    expect(retried.result.stop, detail3b).toMatchObject({
                        kind: 'failed',
                        leg: 'fail',
                        code: 'plan-needs',
                    });
                    expect(lines(retried.stdout, 'LEG '), detail3b).toHaveLength(1);
                    expect(journalLines()).toHaveLength(5);
                    expect(failCount()).toBe(1);

                    // 3c. a leg blocked repeat-failure whose until reads the bank is refused before the route's one
                    // bank open: no bank run (log, journal line), no move, and the status file left as the last run's
                    const { def: bankRoute } = await loadRoute(BANK_ROUTE, REPO_ROOT);
                    const { plans: bankPlans } = await loadRoutePlans(bankRoute, REPO_ROOT);
                    const bankLeg = bankRoute.legs[0]!;
                    const botRuns = join(REPO_ROOT, 'conductor/runs', name);
                    const ledgerFile = readRouteFailures(ledger).file;
                    ledgerFile['smoke-bank-repeat'] = {
                        banked: {
                            leg: 'banked',
                            phase: 'plan-needs',
                            reason: 'plan needs # Dragon longsword (held #)',
                            count: 2,
                            planFingerprint: legFingerprint(bankLeg, bankPlans.get(bankLeg)!.source),
                            lastRunId: null,
                        },
                    };
                    writeRouteFailures(ledger, ledgerFile);
                    const statusFile = join(botRuns, 'route-status.json');
                    const statusBefore = readFileSync(statusFile, 'utf8');
                    const watch = await connectSdk(env, 'observe');
                    try {
                        await watch.waitForReady(30_000);
                        const before = watch.getState()!;
                        // a bank as an earlier process left it: the refusal must keep it
                        const bankFile = bankRecordPath(name);
                        const left = { x: before.player!.worldX, z: before.player!.worldZ, key: bankKey(before) };
                        const counts = [['Bronze bar', 7]];
                        writeFileSync(bankFile, JSON.stringify({ server: env.server ?? '', ...left, counts }));
                        // The last tick a process saw goes at a start and is written again as it runs: this one ends first.
                        const files = () =>
                            readdirSync(botRuns)
                                .filter(f => f !== basename(lastTickPath(bankFile)))
                                .sort();
                        const filesBefore = files();
                        const journaled = journalLines().length;
                        const refused = await runRoute(name, BANK_ROUTE, ['--journal', journal], { timeoutMs });
                        const detail3c = `${JSON.stringify(refused.result)}\n${refused.stderr}`;
                        expect(refused.result.stop, detail3c).toMatchObject({ kind: 'repeat-failure', leg: 'banked' });
                        expect(refused.result.legs, detail3c).toEqual([]);
                        expect(lines(refused.stdout, 'LEG '), detail3c).toEqual([]);
                        expect(journalLines(), detail3c).toHaveLength(journaled);
                        expect(files(), detail3c).toEqual(filesBefore);
                        expect(JSON.parse(readFileSync(bankFile, 'utf8')).counts, detail3c).toEqual(counts);
                        expect(readFileSync(statusFile, 'utf8'), detail3c).toBe(statusBefore);
                        const after = watch.getState()!;
                        expect({ x: after.player?.worldX, z: after.player?.worldZ }).toEqual({
                            x: before.player?.worldX,
                            z: before.player?.worldZ,
                        });
                        expect(after.inventory).toEqual(before.inventory);
                    } finally {
                        await disconnectQuietly(watch);
                    }

                    // 4. SIGTERM, then SIGINT, mid-leg: the route RESULT with the legs so far, the killed leg journaled
                    // once, and the leg after it never started
                    for (const [signal, code] of [
                        ['SIGTERM', 143],
                        ['SIGINT', 130],
                    ] as const) {
                        const journaled = journalLines().length;
                        const killed = await runRoute(name, KILL_ROUTE, ['--journal', journal], {
                            timeoutMs,
                            term: { when: out => out.includes('[plan:wait] start:'), signal },
                        });
                        const detail = `${signal}: ${JSON.stringify(killed.result)}\n${killed.stderr}`;
                        expect(killed.result.stop, detail).toMatchObject({ kind: 'killed', leg: 'wait' });
                        expect(killed.result.stop.reason, detail).toBe(`killed by ${signal}`);
                        expect(killed.result.status, detail).toBe('stopped');
                        expect(legs(killed), detail).toEqual([
                            ['chop', 'skipped'],
                            ['wait', 'error'],
                        ]);
                        expect(lastLine(killed.stdout), detail).toStartWith('RESULT ');
                        expect(lines(killed.stdout, 'RESULT '), detail).toHaveLength(1);
                        expect(killed.exitCode, detail).toBe(code);
                        expect(`${killed.stdout}${killed.stderr}`, detail).not.toContain('[plan:after]');
                        expect(
                            journalLines()
                                .slice(journaled)
                                .map(l => l.command),
                            detail,
                        ).toEqual([expect.stringContaining('(leg wait)')]);
                    }
                },
                { connect: false, xp: { Woodcutting: levelXp(2) - 10, Firemaking: levelXp(2) - 10 } },
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    },
    itestTimeout({ taskMinutes: 5 * RUN_MINUTES }),
);
