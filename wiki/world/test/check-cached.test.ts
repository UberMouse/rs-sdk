import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { cachedCheck, DATA, importedFiles, stateKey, unknownReader, type CheckRun } from '../check-cached';
import { ROOT } from '../paths';

const root = mkdtempSync(join(tmpdir(), 'world-check-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
};
const key = (extra = ['1']) => stateKey(root, DATA, extra);

beforeEach(() => {
    rmSync(root, { recursive: true, force: true });
    write('wiki/npcs/man.md', 'a page\n');
    write('server/content/scripts/a.npc', '[man]\n');
});

describe('stateKey', () => {
    test('is the same for the same files', () => {
        expect(key()).toBe(key());
    });

    test.each<[string, () => void]>([
        ['a hand edit to a generated page', () => write('wiki/npcs/man.md', 'a page!\n')],
        ['an edit to the game content', () => write('server/content/scripts/a.npc', '[woman]\n')],
        ['a new file in a read folder', () => write('wiki/npcs/extra.md', '')],
        ['a removed page', () => rmSync(join(root, 'wiki/npcs/man.md'))],
        ['a renamed page', () => renameSync(join(root, 'wiki/npcs/man.md'), join(root, 'wiki/npcs/men.md'))],
    ])('changes with %s', (_name, change) => {
        const before = key();
        change();
        expect(key()).not.toBe(before);
    });

    test('changes with what is not a file (the content commit, the Bun version)', () => {
        expect(key(['2'])).not.toBe(key(['1']));
    });

    test('gives no key for a tree with a symlink, whose target it would not see', () => {
        symlinkSync(join(root, 'server/content/scripts/a.npc'), join(root, 'wiki/npcs/link.md'));
        expect(() => key()).toThrow('symlink');
    });

    test('ignores a file the check does not read', () => {
        const before = key();
        write('conductor/tasks/new.ts', 'export {};\n');
        expect(key()).toBe(before);
    });
});

test('every imported file that reads the disk is a known one', () => {
    expect(unknownReader(ROOT, importedFiles(ROOT))).toBeUndefined();
    write('sdk/new-reader.ts', "readFileSync('x');\n");
    expect(unknownReader(root, ['sdk/new-reader.ts'])).toBe('sdk/new-reader.ts');
});

test('the code hashed includes what build.ts imports outside wiki/, dynamic imports too', () => {
    const files = importedFiles(ROOT);
    for (const file of ['wiki/world/collision.ts', 'sdk/collision-data.ts', 'conductor/actions/paths.ts'])
        expect(files).toContain(file);
    expect(files.filter(f => f.includes('node_modules'))).toEqual([]);
});

const noGit = (): string => {
    throw new Error('no git');
};

describe('cachedCheck', () => {
    const cache = join(root, 'cache');
    let state = 'one';
    let ran = 0;
    let code = 0;
    let lines: string[] = [];
    const run = (over: Partial<CheckRun> = {}) =>
        cachedCheck({
            name: 'a check',
            key: () => state,
            check: () => (ran++, code),
            cache,
            full: false,
            log: line => lines.push(line),
            ...over,
        });

    beforeEach(() => {
        [state, ran, code, lines] = ['one', 0, 0, []];
    });

    test('skips a state that passed, and says so in one line', () => {
        expect(run()).toBe(0);
        expect(run()).toBe(0);
        expect(ran).toBe(1);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('SKIPPED');
    });

    test('runs again for another state, and with full', () => {
        run();
        state = 'two';
        run();
        run({ full: true });
        expect(ran).toBe(3);
    });

    test('records no failure', () => {
        code = 1;
        expect(run()).toBe(1);
        expect(run()).toBe(1);
        expect(ran).toBe(2);
    });

    test('a failing full run takes back the pass', () => {
        run();
        code = 1;
        run({ full: true });
        run();
        expect(ran).toBe(3);
    });

    test('records nothing the check says it cannot', () => {
        run({ unrecordable: () => 'it read elsewhere' });
        run();
        expect(ran).toBe(2);
    });

    test('records nothing when the inputs changed during the check', () => {
        run({ check: () => ((state = 'two'), 0) });
        state = 'one';
        run();
        expect(ran).toBe(1);
    });

    test('runs in full, and records nothing, when the inputs cannot be hashed', () => {
        run({ key: noGit });
        run({ key: noGit });
        expect(ran).toBe(2);
    });
});
