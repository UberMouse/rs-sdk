import { describe, expect, test } from 'bun:test';
import { type Ours, REPEATABLE, scoreFor, TEST_BOTS } from '../../lib/oom-scores';

const ours: Ours = {
    session: 's1',
    under: ['/repo/worktrees', '/repo-checks'],
    not: ['/.public-run', 'realbot', 'simplify-conductor'],
};
const score = (cmd: string, cwd = '/repo/worktrees/a', session: string | undefined = 's1') =>
    scoreFor({ argv: cmd.split(' '), cwd, session }, ours);

describe('scoreFor', () => {
    test('test runs, checks and replays go first', () => {
        for (const cmd of [
            '/nix/bin/bun test conductor/test/x.test.ts',
            'node node_modules/.bin/tsc -p .',
            '/x/typescript/lib/tsc --noEmit',
            'node_modules/.bin/oxlint --deny-warnings',
            'bun conductor/tools/typecheck.ts',
            'bun conductor/tools/replay.ts a.ticks.ndjson.gz',
        ])
            expect(score(cmd)).toBe(REPEATABLE);
    });
    test('in each of the folders, and a script out of a scratchpad wherever it is run', () => {
        expect(score('bun test x', '/repo-checks/1')).toBe(REPEATABLE);
        expect(score('bun /tmp/s/scratchpad/me/seeds.ts 5', '/repo')).toBe(REPEATABLE);
        expect(score('bun run ../me/seeds.ts', '/tmp/s/scratchpad/x')).toBe(REPEATABLE);
        // a test bot there is a test bot, and a scratchpad file as an argument is no script of it
        expect(score('bun conductor/run-task.ts b1', '/tmp/s/scratchpad/wt')).toBe(TEST_BOTS);
        expect(score('bun conductor/run-task.ts b1 --plan /tmp/s/scratchpad/p.ts', '/repo')).toBeNull();
        expect(score('bun /tmp/s/scratchpad/me/seeds.ts realbot', '/repo')).toBeNull();
        expect(score('bun /tmp/s/scratchpad/me/seeds.ts', '/repo', 's2')).toBeNull();
        expect(score('bash /tmp/s/scratchpad/me/run.sh', '/repo')).toBeNull();
    });
    test('then the servers and bots of the test instances', () => {
        for (const cmd of [
            'bun run src/app.ts',
            'bun --preload /repo/worktrees/a/conductor/local/clock/preload.ts src/app.ts',
            'bun run gateway.ts',
            'bun src/lite/runner.ts b1',
            'bun conductor/tools/supervise.ts b1 --route r',
            'bun conductor/run-task.ts b1 --route r --go-on',
        ])
            expect(score(cmd)).toBe(TEST_BOTS);
    });
    test('never the real run, another session, another folder or a shell', () => {
        expect(score('bun gateway.ts', '/repo/worktrees/a/.public-run/server/gateway')).toBeNull();
        expect(score('bun conductor/run-task.ts realbot --route r')).toBeNull();
        expect(score('bun test x', '/repo/worktrees/simplify-conductor')).toBeNull();
        expect(score('bun test x', '/repo/worktrees/a', 's2')).toBeNull();
        expect(scoreFor({ argv: ['bun', 'test'], cwd: '/repo/worktrees/a', session: undefined }, ours)).toBeNull();
        expect(score('bun test x', '/repo')).toBeNull();
        expect(score('bash -c bun test x')).toBeNull();
        expect(score('bun conductor/tools/run-host.ts check b1')).toBeNull();
    });
});
