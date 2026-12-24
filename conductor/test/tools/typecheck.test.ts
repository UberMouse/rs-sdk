import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import ts from 'typescript';
import { installedPackages, outsideInputs, withKept } from '../../tools/typecheck';

const ROOT = join(import.meta.dir, '..', '..', '..');
const at = (path: string) => join(ROOT, path);

test('a program of hashed folders and packages is covered', () => {
    const files = [at('conductor/lib/task.ts'), at('sdk/types.ts'), '/elsewhere/node_modules/zod/index.d.ts'];
    expect(outsideInputs(files)).toBeUndefined();
});

test.each(['server/engine/src/app.ts', 'conductor/runs/bot/plans/draft.ts', 'sdkx/a.ts'])(
    '%s in the program is not covered',
    path => {
        expect(outsideInputs([at('sdk/types.ts'), at(path)])).toBe(path);
    },
);

/** A tsconfig, comments and all. */
const config = (path: string): { include: string[]; extends: string; compilerOptions?: object } =>
    ts.parseConfigFileTextToJson(path, readFileSync(at(path), 'utf8')).config;

test('tsconfig.verify.json covers the per-folder configs editors use, with the same options', () => {
    const verify = config('tsconfig.verify.json');
    for (const path of ['conductor/tsconfig.json', 'wiki/world/tsconfig.json', 'wiki/tsconfig.generators.json']) {
        const part = config(path);
        expect(join(dirname(path), part.extends)).toBe('tsconfig.json');
        expect(part.compilerOptions).toBeUndefined();
        for (const include of part.include) expect(verify.include).toContain(join(dirname(path), include));
    }
});

test('the installed packages change with any version, nested and outer ones too', () => {
    const root = mkdtempSync(join(tmpdir(), 'typecheck-'));
    const install = (path: string, version: string) => {
        mkdirSync(join(root, path), { recursive: true });
        writeFileSync(join(root, path, 'package.json'), JSON.stringify({ version }));
    };
    install('node_modules/outer', '1.0.0');
    install('tree/node_modules/@types/a', '1.0.0');
    install('tree/node_modules/b/node_modules/c', '1.0.0');
    install('tree/node_modules/b', '1.0.0');
    const packages = () => installedPackages(join(root, 'tree'));
    expect(packages()).toEqual(expect.arrayContaining(['outer@1.0.0', '@types/a@1.0.0', 'b/c@1.0.0']));
    const before = packages();
    install('tree/node_modules/b/node_modules/c', '2.0.0');
    expect(packages()).not.toEqual(before);
    rmSync(root, { recursive: true, force: true });
});

const write = (root: string, files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), text);
    }
};

test('what the compiler learned hides no error, in this worktree or carried to another', () => {
    const top = mkdtempSync(join(tmpdir(), 'typecheck-kept-'));
    const shared = join(top, 'shared.tsbuildinfo');
    const compiler = Bun.resolveSync('typescript7/package.json', ROOT).replace('package.json', 'bin/tsc');
    /** What it finds, and whether it had anything to start from. */
    const errors = (root: string, key = 'ts 7') => {
        let said = '';
        let started = false;
        const code = withKept(root, shared, key, kept => {
            started = existsSync(kept);
            const run = Bun.spawnSync(
                [
                    process.execPath,
                    compiler,
                    '--noEmit',
                    '-p',
                    root,
                    '--singleThreaded',
                    '--incremental',
                    '--tsBuildInfoFile',
                    kept,
                ],
                { cwd: root },
            );
            said = run.stdout.toString();
            return run.exitCode;
        });
        return { red: code !== 0, started, files: [...said.matchAll(/^(\w+)\.ts\(/gm)].map(m => m[1]) };
    };
    const files = {
        'tsconfig.json':
            '{ "compilerOptions": { "strict": true, "skipLibCheck": true, "types": [] }, "include": ["*.ts"] }',
        'a.ts': 'export const size = () => 1;',
        'between.ts': "import { size } from './a';\nexport const twice = () => [size(), size()];",
        'far.ts': "import { twice } from './between';\nexport const n: number = twice()[0]!;",
    };
    const one = join(top, 'one');
    const two = join(top, 'two');
    write(one, files);
    expect(errors(one)).toEqual({ red: false, started: false, files: [] });
    // the type is inferred through a file that did not change
    write(one, { 'a.ts': "export const size = () => 'one';" });
    expect(errors(one).files).toEqual(['far']);
    // nothing changed since: the error is still told
    expect(errors(one).files).toEqual(['far']);
    // another worktree starts from what this one learned
    write(two, { ...files, 'far.ts': "import { twice } from './between';\nexport const n: string = twice()[0]!;" });
    expect(errors(two)).toEqual({ red: true, started: true, files: ['far'] });
    // of another compiler or lockfile, cut short, edited, no JSON at all: it looks at everything, and finds the error
    expect(errors(two, 'ts 8')).toEqual({ red: true, started: false, files: ['far'] });
    const mine = join(two, 'node_modules/.cache/typecheck.json');
    const good = readFileSync(mine, 'utf8');
    for (const bad of [good.slice(0, -40), good.replace('far.ts', 'fan.ts'), 'null', '{}', '']) {
        for (const file of [mine, shared]) writeFileSync(file, bad);
        expect(errors(two, 'ts 8')).toEqual({ red: true, started: false, files: ['far'] });
    }
    write(two, files);
    expect(errors(two, 'ts 8')).toEqual({ red: false, started: true, files: [] });
    rmSync(top, { recursive: true, force: true });
}, 60_000);
