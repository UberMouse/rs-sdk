// What a kept pass of a test file holds for (tools/lib/kept.ts), on a small checkout whose tests run with the real trace.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Files, keepPass, passedAt, sampleOf } from '../../../tools/lib/kept';
import type { Seen } from '../../../tools/lib/marks';

const base = mkdtempSync(join(tmpdir(), 'rs-kept-'));
const root = join(base, 'checkout');
const dir = join(base, 'kept');
afterAll(() => rmSync(base, { recursive: true, force: true }));

const TEST = 'conductor/test/a.test.ts';
const FILES: Record<string, string> = {
    'bun.lock': 'one',
    [TEST]: `import { expect, test } from 'bun:test';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import * as fs from 'fs';
import { Glob } from 'bun';
import { used } from '../lib/lib';
import rows from '../../data/rows.json';
import table, { n } from '../../data/table.json';
const at = (p: string) => join(import.meta.dir, '../..', p);
test('t', () => {
    expect(used(1)).toBe(3);
    expect([rows, table, n]).toEqual([[1], { 'a-b': 1, n: 2 }, 2]);
    expect(readFileSync(at('data/read.txt'), 'utf8')).toBe('r');
    expect(existsSync(at('data/absent.txt'))).toBe(false);
    expect(fs.readdirSync(at('data/listed')).length).toBe(1);
    expect(process.env.RS_KEPT_ASKED).toBeUndefined();
    expect(fs.readdirSync(at('data/tree'), { recursive: true }).length).toBe(2);
    expect([...new Glob('**/*.g').scanSync(at('data'))].length).toBe(1);
});`,
    'conductor/lib/lib.ts': `import { deep } from './deep';
import type { T } from './types';
export const FACTOR: T = 2;
export function used(n: number): number {
    return deep(n) * 1 + helper(FACTOR);
}
const helper = (n: number): number => n;
export const unused = (n: number): number => n + 100;
export class Box {
    size = 1;
    grow() { return this.size + 1; }
}`,
    'conductor/lib/deep.ts': `export const deep = (n: number) => n;
export const plans = [{ name: 'x', when: () => true }];`,
    'conductor/lib/types.ts': 'export type T = number;',
    'data/read.txt': 'r',
    'data/rows.json': '[1]',
    'data/table.json': '{ "a-b": 1, "n": 2 }',
    'data/other.txt': 'o',
    'data/listed/one': '1',
    'data/deep/x.g': '',
    'data/tree/in/leaf': '',
};
const put = (file: string, text: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
};

function trace(file: string): { code: number; seen: Seen } {
    const out = join(base, 'seen.json');
    const run = Bun.spawnSync(
        [process.execPath, 'test', '--preload', join(import.meta.dir, '../../../tools/lib/test-trace.ts'), `./${file}`],
        {
            cwd: root,
            env: { ...process.env, RS_TRACE_ROOT: root, RS_TRACE_OUT: out, RS_TRACE_DIR: dir },
            stderr: 'pipe',
        },
    );
    return { code: run.exitCode, seen: JSON.parse(readFileSync(out, 'utf8')) as Seen };
}
const holds = (): boolean => passedAt(new Files(root, dir), TEST) === 'then';

beforeAll(() => {
    for (const [file, text] of Object.entries(FILES)) put(file, text);
    const { code, seen } = trace(TEST);
    expect(code).toBe(0);
    keepPass(new Files(root, dir), TEST, 'then', seen);
});

/** Whether the pass still holds with `file` as `text`; everything is put back. */
function holdsWith(file: string, text: string | undefined): boolean {
    if (text === undefined) rmSync(join(root, file));
    else put(file, text);
    const answer = holds();
    if (FILES[file] === undefined) rmSync(join(root, file));
    else put(file, FILES[file]);
    expect(holds()).toBe(true);
    return answer;
}
const lib = (from: string, to: string): [string, string] => {
    const text = FILES['conductor/lib/lib.ts']!;
    expect(text).toContain(from);
    return ['conductor/lib/lib.ts', text.replace(from, to)];
};

test('it holds for what the test does not look at', () => {
    expect(holds()).toBe(true);
    expect(holdsWith(...lib('n + 100', 'n + 200'))).toBe(true);
    expect(holdsWith(...lib('this.size + 1', 'this.size + 2'))).toBe(true);
    expect(holdsWith(...lib('    return deep', '    // a comment\n    return   deep'))).toBe(true);
    expect(holdsWith('conductor/lib/deep.ts', FILES['conductor/lib/deep.ts']!.replace('=> true', '=> false'))).toBe(
        true,
    );
    expect(holdsWith('conductor/lib/types.ts', 'export type T = number | string;')).toBe(true);
    expect(holdsWith('data/other.txt', 'changed')).toBe(true);
    expect(holdsWith('data/listed/one', 'changed')).toBe(true);
});

test.each<[string, string, string | undefined]>([
    ['the test file', TEST, `${FILES[TEST]!}\n`],
    ['a table it imports', 'data/table.json', '{ "a-b": 1, "n": 2, "m": 3 }'],
    ['rows it imports', 'data/rows.json', '[1 ]'],
    ['a function it enters', ...lib('* 1', '* 2')],
    ['one entered through another', ...lib('=> n;', '=> n + 1;')],
    ['a constant', ...lib('= 2', '= 3')],
    ['a field of a class it does not use: it is not known to be so', ...lib('size = 1', 'size = 2')],
    ['an import', ...lib("'./deep'", "'./deep2'")],
    [
        'data at the top of a module it loads',
        'conductor/lib/deep.ts',
        FILES['conductor/lib/deep.ts']!.replace("'x'", "'y'"),
    ],
    ['a module that is gone', 'conductor/lib/deep.ts', undefined],
    ['a file it reads', 'data/read.txt', 's'],
    ['a file it looked for and did not find', 'data/absent.txt', ''],
    ['a folder it lists', 'data/listed/two', ''],
    ['a file far below a folder it lists whole', 'data/tree/in/new', ''],
    ['what a pattern finds', 'data/deep/y.g', ''],
    ['the packages', 'bun.lock', 'two'],
    ['a vendored module', 'server/vendor/x/x.js', ''],
])('it holds no more after a change of %s', (_, file, text) => {
    expect(holdsWith(file, text)).toBe(false);
});

test.each(['RS_KEPT_ASKED', 'RS_KEPT_OTHER'])('the environment: %s', name => {
    process.env[name] = 'x';
    expect(holds()).toBe(name === 'RS_KEPT_OTHER');
    delete process.env[name];
    expect(holds()).toBe(true);
});

test('another version of a package, whatever the lockfile says', () => {
    put('node_modules/some/package.json', '{ "version": "1.0.0" }');
    expect(holds()).toBe(false);
    rmSync(join(root, 'node_modules'), { recursive: true });
    expect(holds()).toBe(true);
});

test('the tracer loads nothing of this repository but what counts into every pass', () => {
    const tools = join(import.meta.dir, '../../../tools/lib');
    const own = (file: string): string[] =>
        new Bun.Transpiler({ loader: 'ts' })
            .scanImports(readFileSync(join(tools, file), 'utf8'))
            .map(i => i.path)
            .filter(p => p.startsWith('.'));
    expect(['test-trace.ts', 'marks.ts', 'functions.ts'].map(own)).toEqual([['./marks'], ['./functions'], []]);
});

test('which commit it is, is always the same for a watched test, and only for its own checkout', () => {
    put('conductor/lib/build.ts', readFileSync(join(import.meta.dir, '../../../lib/build.ts'), 'utf8'));
    put('conductor/lib/env.ts', `export const REPO_ROOT = '${root}';`);
    const asks = (folder: string) => {
        const says = `expect([BUILD, buildOf('${folder}')]).toEqual(['aaaaaaaaa', '${folder === root ? 'aaaaaaaaa' : 'unknown'}'])`;
        put(
            'conductor/test/build.test.ts',
            `import { expect, test } from 'bun:test'; import { BUILD, buildOf } from '../lib/build'; test('t', () => ${says});`,
        );
        const { code, seen } = trace('conductor/test/build.test.ts');
        expect(code).toBe(0);
        return seen.unknown;
    };
    expect(asks(root)).toBeUndefined();
    expect(asks('/')).toBe('Bun.spawnSync');
});

test('a test that starts a program is not kept: nobody saw what that read', () => {
    put(
        'conductor/test/spawns.test.ts',
        `import { test } from 'bun:test'; import { spawnSync } from 'node:child_process'; test('t', () => void spawnSync('true'));`,
    );
    const { code, seen } = trace('conductor/test/spawns.test.ts');
    expect(code).toBe(0);
    expect(seen.unknown).toBeDefined();
    const files = new Files(root, dir);
    keepPass(files, 'conductor/test/spawns.test.ts', 'then', seen);
    expect(passedAt(files, 'conductor/test/spawns.test.ts')).toBeUndefined();
});

test('some kept passes are run again: at least one, and no more than the time for it', () => {
    const all = Array.from({ length: 50 }, (_, n) => String(n));
    const some = sampleOf(all, () => 5, Math.random);
    expect(new Set(some).size).toBe(4);
    expect(sampleOf(['long'], () => 100, Math.random)).toEqual(['long']);
    expect(sampleOf([], () => 1, Math.random)).toEqual([]);
});
