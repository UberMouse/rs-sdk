import { describe, expect, test } from 'bun:test';
import { namedPaths, foldersOf, resolveImport, TestGraph } from '../../../tools/lib/test-graph';

const graph = (sources: Record<string, string>): TestGraph =>
    new TestGraph({ files: new Set(Object.keys(sources)), read: f => sources[f]! });

const reached = (sources: Record<string, string>, ...changed: string[]): string[] => {
    const g = graph(sources);
    return Object.keys(sources).filter(f => f.endsWith('.test.ts') && g.reaches(changed, f));
};

describe('resolveImport', () => {
    const files = new Set(['conductor/lib/a.ts', 'conductor/lib/b/index.ts', 'server/webclient/src/io/P.ts', 'x.json']);
    test.each([
        ['conductor/lib/z.ts', './a', 'conductor/lib/a.ts'],
        ['conductor/lib/z.ts', './a.js', 'conductor/lib/a.ts'],
        ['conductor/lib/z.ts', './b', 'conductor/lib/b/index.ts'],
        ['conductor/plans/z.ts', '@conductor/lib/a', 'conductor/lib/a.ts'],
        ['server/webclient/src/z.ts', '#/io/P.js', 'server/webclient/src/io/P.ts'],
        ['conductor/z.ts', '../x.json', 'x.json'],
        ['conductor/z.ts', 'bun:test', null],
        ['conductor/z.ts', './gone', undefined],
    ])('%s: %s', (from, spec, found) => expect(resolveImport(files, from, spec)).toBe(found as string));
});

describe('namedPaths', () => {
    const files = new Set([
        'wiki/npcs/Rat.md',
        'conductor/test/fixtures/a.json',
        'conductor/roadmap.md',
        'server/content/x.pack',
    ]);
    const named = (source: string) => namedPaths(files, foldersOf(files), 'conductor/test/t.ts', source);
    test('a folder and a file, from the root or from beside the module', () => {
        expect(named("readFileSync(join(ROOT, 'wiki/npcs', `${n}.md`))")).toEqual(['wiki/npcs/']);
        expect(named("readFileSync(join(import.meta.dir, 'fixtures', n))")).toEqual(['conductor/test/fixtures/']);
        expect(named("readFileSync(join(ROOT, 'conductor/roadmap.md'))")).toEqual(['conductor/roadmap.md']);
    });
    test('the pieces of a join make one path', () => {
        expect(named("const C = join(ROOT, 'server', 'content');")).toContain('server/content/');
    });
    test('a bare name counts only where the disk is read, a top folder and a comment never', () => {
        expect(named("const word = 'fixtures';")).toEqual([]);
        expect(named("readdirSync('wiki')")).toEqual([]);
        expect(named("// readFileSync('wiki/npcs')")).toEqual([]);
        expect(named("import x from 'wiki/npcs';")).toEqual([]);
    });
});

describe('reaches', () => {
    const sources = {
        'conductor/test/a.test.ts': "import { a } from '../lib/a'; a();",
        'conductor/test/b.test.ts': "import { b } from '../lib/b'; b();",
        'conductor/test/types.test.ts': "import type { A } from '../lib/a'; const x: A = 1; export { x };",
        'conductor/test/all.test.ts':
            "const DIR = 'conductor/tasks'; for (const f of readdirSync(DIR)) await import(f);",
        'conductor/test/list.test.ts': "readdirSync('conductor/tasks').length;",
        'conductor/lib/a.ts': "import { deep } from './deep'; export const a = deep;",
        'conductor/lib/b.ts': 'export const b = 1;',
        'conductor/lib/deep.ts': 'export const deep = 1;',
        'conductor/tasks/one.ts': "import { b } from '../lib/b'; export default b;",
    };
    test('through imports of imports, not through a type', () => {
        expect(reached(sources, 'conductor/lib/deep.ts')).toEqual(['conductor/test/a.test.ts']);
    });
    test('through what a folder read at run time loads', () => {
        expect(reached(sources, 'conductor/lib/b.ts')).toEqual([
            'conductor/test/b.test.ts',
            'conductor/test/all.test.ts',
        ]);
    });
    test('a file one module only names is still followed for the one that runs it', () => {
        const both = {
            'conductor/test/n.test.ts': "import '../lib/names'; import '../lib/runs';",
            'conductor/lib/names.ts': "readFileSync('conductor/lib/code.ts');",
            'conductor/lib/runs.ts': "import { code } from './code'; code();",
            'conductor/lib/code.ts': "import { deep } from './deep'; export const code = deep;",
            'conductor/lib/deep.ts': 'export const deep = 1;',
        };
        expect(reached(both, 'conductor/lib/deep.ts')).toEqual(['conductor/test/n.test.ts']);
        const turned = { ...both, 'conductor/test/n.test.ts': "import '../lib/runs'; import '../lib/names';" };
        expect(reached(turned, 'conductor/lib/deep.ts')).toEqual(['conductor/test/n.test.ts']);
    });
    test('a program a module starts is followed, and a data file it names is not lost with its deletion', () => {
        const started = {
            'conductor/test/s.test.ts':
                "Bun.spawnSync(['bun', 'conductor/tools/watch.ts']); readFileSync('conductor/test/fixtures/a.json');",
            'conductor/tools/watch.ts': "import './lib/pid';",
            'conductor/tools/lib/pid.ts': '',
            // deleted: named, with nothing in it
            'conductor/test/fixtures/a.json': '',
        };
        expect(reached(started, 'conductor/tools/lib/pid.ts')).toHaveLength(1);
        expect(reached(started, 'conductor/test/fixtures/a.json')).toHaveLength(1);
    });
    test('a new or deleted file in a folder that is read', () => {
        expect(reached(sources, 'conductor/tasks/gone.ts')).toEqual([
            'conductor/test/all.test.ts',
            'conductor/test/list.test.ts',
        ]);
    });
    test('a test whose import leads nowhere runs whatever changed', () => {
        expect(reached({ 'conductor/test/x.test.ts': "import { y } from './gone'; y();" }, 'z.ts')).toHaveLength(1);
    });
});
