import { beforeAll, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Recorder } from '../../../core/drivers/recording';
import { commitOf, comparePlanFiles, treeOf } from '../../../tools/lib/plan-equiv';
import { world } from '../../world';

// A repo of one plan, whose requirement and place come from a plan helper, a shared file and a wiki fact.
const FILES: Record<string, string> = {
    'tsconfig.json': '{ "compilerOptions": { "paths": { "@conductor/*": ["./conductor/*"] } } }',
    'conductor/lib/plan/view.ts': 'export const planView = (state, ctx) => ({ state, last: ctx.last });',
    'conductor/lib/items.ts': "export const TOOL = 'Bronze axe';",
    'conductor/plans/lib/kit.ts': `import { TOOL } from '@conductor/lib/items';
        export const NEEDED = 3;
        export const ready = v => v.state.inventory.filter(i => i.name === TOOL).length >= NEEDED;`,
    'wiki/facts.json': '{ "x": 3222 }',
    'conductor/plans/chop.ts': `import { ready } from '@conductor/plans/lib/kit';
        import facts from '../../wiki/facts.json';
        const parse = data => ({ success: true, data });
        const plan = {
            name: 'chop',
            phases: [{ name: 'go', task: { name: 'travel', params: { safeParse: parse } }, params: facts, when: ready }],
        };
        Object.defineProperty(plan, Symbol.for('conductor.plan'), { value: true });
        export default plan;`,
};

const git = (repo: string, ...args: string[]) => {
    const run = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
    if (run.exitCode !== 0) throw new Error(run.stderr?.toString());
    return run.stdout.toString().trim();
};
const put = (repo: string, file: string, text: string) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
};

let made: string;
let runs: string;
let trees: string;
beforeAll(() => {
    const top = mkdtempSync(join(tmpdir(), 'plan-equiv-files-'));
    made = join(top, 'repo');
    for (const [file, text] of Object.entries(FILES)) put(made, file, text);
    git(made, 'init', '-q');
    git(made, 'add', '.');
    git(made, 'commit', '-qm', 'base');

    trees = join(top, 'trees');
    runs = join(top, 'runs');
    const at = (name: string) => join(runs, 'bot1', name);
    const run = { task: 'travel', bot: 'bot1', runId: 'r1', logFile: '', params: {}, stops: [] };
    const recorder = Recorder.toFile(at('r1.ticks.ndjson.gz'), run, () => {})!;
    for (let t = 0; t < 5; t++)
        recorder.publish(
            world()
                .tick(t)
                .player({ at: { x: 3200 + t, z: 3200 } })
                .build(),
        );
    recorder.close();
    writeFileSync(at('r0-plan-chop.ndjson'), JSON.stringify({ type: 'phase-start', phase: 'go', runId: 'r1' }));
});

/** What the comparison says when the working tree has `text` in `file` instead of what the base has. */
async function changed(file?: string, from = '', to = '') {
    // A folder for each: a module is loaded once a process.
    const repo = mkdtempSync(join(tmpdir(), 'plan-equiv-head-'));
    cpSync(made, repo, { recursive: true });
    if (file) {
        const text = readFileSync(join(repo, file), 'utf8');
        expect(text).toContain(from);
        writeFileSync(join(repo, file), text.replace(from, to));
    }
    const said: string[] = [];
    const totals = await comparePlanFiles({
        repo,
        base: commitOf(repo, 'HEAD')!,
        files: [],
        runsDirs: [runs],
        seed: 1,
        randomCases: 200,
        decisions: false,
        trees,
        say: line => said.push(line),
    });
    return { said, totals };
}

const WHEN = [expect.stringMatching(/^chop: behaviour: phase "go" when: \d+ case\(s\) differ/)];

describe('a plan against its version at a commit', () => {
    test('unchanged, it has no difference', async () => {
        const { said, totals } = await changed();
        expect(said).toEqual([]);
        expect(totals).toMatchObject({ differences: 0, failedLoads: 0, compared: 1, withRecordings: 1 });
    });

    test('a requirement changed in a plan helper is one', async () => {
        expect((await changed('conductor/plans/lib/kit.ts', 'NEEDED = 3', 'NEEDED = 4')).said).toEqual(WHEN);
    });

    test('an item changed in a shared file is one', async () => {
        expect((await changed('conductor/lib/items.ts', 'Bronze axe', 'Rune axe')).said).toEqual(WHEN);
    });

    test('a changed view is one', async () => {
        const { said } = await changed('conductor/lib/plan/view.ts', '({ state,', '({ state: { inventory: [] },');
        expect(said).toEqual(WHEN);
    });

    test('a changed wiki fact is one', async () => {
        const { said } = await changed('wiki/facts.json', '3222', '3223');
        expect(said).toEqual([expect.stringMatching(/^chop: structure: phase 0 \(go\) params:.*3222.*3223/)]);
    });
});

test('the copy of a commit is made once and holds the commit, not the working tree', () => {
    const repo = mkdtempSync(join(tmpdir(), 'plan-equiv-tree-'));
    cpSync(made, repo, { recursive: true });
    put(repo, 'conductor/lib/items.ts', 'changed');
    const sha = commitOf(repo, 'HEAD')!;
    const tree = treeOf(repo, sha, trees);
    expect(readFileSync(join(tree, 'conductor/lib/items.ts'), 'utf8')).toBe(FILES['conductor/lib/items.ts']!);
    expect(treeOf(repo, sha, trees)).toBe(tree);
    expect(commitOf(repo, 'no-such-ref')).toBeUndefined();
});

test('making a copy drops the ones left unused', () => {
    const [cache, long] = [
        mkdtempSync(join(tmpdir(), 'plan-equiv-cache-')),
        new Date(Date.now() - 5 * 24 * 3600 * 1000),
    ];
    for (const name of ['old', 'new']) mkdirSync(join(cache, name));
    utimesSync(join(cache, 'old'), long, long);
    const sha = commitOf(made, 'HEAD')!;
    treeOf(made, sha, cache);
    expect(readdirSync(cache).sort()).toEqual([sha, 'new'].sort());
});
