import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import ts from 'typescript';
import { installedPackages, outsideInputs } from '../../tools/typecheck';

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
