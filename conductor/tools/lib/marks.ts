// What test-trace.ts shares with kept.ts. It is loaded before a test is watched, so nothing of this repository is imported
// here that a test could depend on: only what kept.ts counts into every pass (TRACER).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Module } from './functions';

/** What a run of a test file looked at. Paths are relative to the checkout; one outside it is whole. */
export interface Seen {
    /** By module, the functions entered. */
    modules: Record<string, string[]>;
    /** `<how> <path>`: `file` for its content, `there` for whether it is there, `list` for the names in a folder, `tree` for all below it,
     * and `glob` for those that a pattern finds from there on, the pattern behind a zero byte; `git <arguments>` for what git answers; `env <name>`. */
    paths: string[];
    /** What makes it impossible to say what it depends on. */
    unknown?: string;
}

export const hashOf = (...text: (string | Buffer)[]): string => {
    const hash = createHash('sha256');
    for (const t of text) hash.update(t).update('\0');
    return hash.digest('hex').slice(0, 16);
};

/** How a module is marked: another number, and all are made again. */
const RECIPE = '1';

/** The marked module for `source`: made once for all runs, as the compiler that takes it apart is slow to load. */
export function moduleFor(dir: string, file: string, source: string): Module {
    const kept = join(dir, 'modules', `${hashOf(RECIPE, file, source)}.json`);
    if (existsSync(kept)) return JSON.parse(readFileSync(kept, 'utf8')) as Module;
    const { moduleOf } = require('./functions') as typeof import('./functions');
    // a function may run before its module does, when two import each other
    const made = moduleOf(source, file, i => `(rsT||(rsT=rsTrace(${JSON.stringify(file)})))[${i}]=1`);
    // on the first line, so that no line moves
    made.code = `var rsT;${made.code.replace(/^#!.*/, '')}`;
    mkdirSync(join(dir, 'modules'), { recursive: true });
    writeFileSync(`${kept}.${process.pid}`, JSON.stringify(made));
    renameSync(`${kept}.${process.pid}`, kept);
    return made;
}
