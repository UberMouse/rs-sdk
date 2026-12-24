// A test that passed need not run again while all that it depends on is the same: the version of bun, the packages and the
// settings; of every module it loaded what runs at the top, and the functions it entered; and each file it read, folder it
// listed and path it looked for. tools/lib/test-trace.ts writes that down while a test runs. So a merge of two branches
// that were each tested runs only what the merge itself changed, and a change of a widely used module only the tests that
// enter what changed in it.
//
// Not kept: a test that starts another program or a worker, whose reads nobody sees, and one that did not pass.
// How it was held against what the tests really open: conductor/README.md, Tests.
import { createHash } from 'node:crypto';
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    utimesSync,
    writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { type Git, mainCheckout, writeWhole } from './check-store';
import type { Module } from './functions';

/** What a run of a test file looked at. Paths are relative to the checkout; one outside it is whole. */
export interface Seen {
    /** By module, the functions entered. */
    modules: Record<string, string[]>;
    /** `<how> <path>`: `file` for its content, `there` for whether it is there, `list` for the names in a folder,
     * and `glob` for those that a pattern finds from there on, the pattern behind a zero byte; `git <arguments>` for what git answers. */
    paths: string[];
    /** What makes it impossible to say what it depends on. */
    unknown?: string;
}

interface Pass {
    at: string;
    seen: Seen;
    /** The file in `lists/` with the paths of the game's content it looked at: hundreds of tests read the same two thousand. */
    list: string;
    digest: string;
}

/** Bumped when a pass kept by an older version of these tools says less than one of today. */
const VERSION = 1;
/** So many answers are kept for a test: a few branches at a time. */
const PASSES = 6;

export const keptDir = (git: Git): string =>
    process.env.RS_TEST_KEPT_DIR ?? join(mainCheckout(git), '.durable-state', 'test-kept');

const hashOf = (...text: (string | Buffer)[]): string => {
    const hash = createHash('sha256');
    for (const t of text) hash.update(t).update('\0');
    return hash.digest('hex').slice(0, 16);
};

/** The marked module for `source`: made once for all runs, as the compiler that takes it apart is slow to load. */
export function moduleFor(dir: string, file: string, source: string): Module {
    const kept = join(dir, 'modules', `${hashOf(String(VERSION), file, source)}.json`);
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

/** The files as they are in the checkout `root`, each looked at once. */
export class Files {
    private readonly known = new Map<string, string>();
    private base: string | undefined;

    constructor(
        readonly root: string,
        readonly dir: string,
    ) {}

    /** What every test depends on. */
    private common(): string {
        const settings = ['bun.lock', 'package.json', 'tsconfig.json', 'conductor/tsconfig.json', 'bunfig.toml'];
        return (this.base ??= hashOf(
            String(VERSION),
            Bun.version,
            ...settings.map(f => this.look(`file ${f}`)),
            ...['server/webclient/bun.lock', 'server/webclient/tsconfig.json'].map(f => this.look(`file ${f}`)),
            // plain JavaScript that no trace sees load
            ...this.below('server/vendor').map(f => this.look(`file ${f}`)),
        ));
    }

    private below(folder: string): string[] {
        const at = join(this.root, folder);
        if (!existsSync(at)) return [];
        const all = readdirSync(at, { recursive: true, withFileTypes: true }).filter(e => e.isFile());
        return all.map(e => relative(this.root, join(e.parentPath, e.name))).sort();
    }

    private look(what: string): string {
        let found = this.known.get(what);
        if (found === undefined) this.known.set(what, (found = this.lookNow(what)));
        return found;
    }

    private lookNow(what: string): string {
        const how = what.slice(0, what.indexOf(' '));
        if (how === 'git')
            return hashOf(Bun.spawnSync(['git', ...what.slice(4).split('\0')], { cwd: this.root }).stdout.toString());
        const [given, pattern] = what.slice(how.length + 1).split('\0') as [string, string?];
        const path = join(given.startsWith('/') ? '' : this.root, given);
        const is = statSync(path, { throwIfNoEntry: false });
        if (!is) return '-';
        if (pattern !== undefined) return hashOf(...[...new Bun.Glob(pattern).scanSync(path)].sort());
        if (how === 'there') return is.isDirectory() ? 'folder' : 'file';
        if (is.isDirectory()) return how === 'list' ? hashOf(...readdirSync(path).sort()) : 'folder';
        return is.isFile() ? hashOf(readFileSync(path)) : 'other';
    }

    private readonly modules = new Map<string, { top: string; of: Map<string, string> } | undefined>();
    private module(file: string) {
        if (!this.modules.has(file)) {
            const path = join(this.root, file);
            const made = existsSync(path) ? moduleFor(this.dir, file, readFileSync(path, 'utf8')) : undefined;
            this.modules.set(
                file,
                made && { top: made.top, of: new Map(made.names.map((n, i) => [n, made.hashes[i]!])) },
            );
        }
        return this.modules.get(file);
    }

    private readonly lists = new Map<string, string>();
    private list(name: string): string {
        let found = this.lists.get(name);
        if (found === undefined) {
            const paths = JSON.parse(readFileSync(listFile(this.dir, name), 'utf8')) as string[];
            this.lists.set(name, (found = hashOf(...paths.map(p => this.look(p)))));
        }
        return found;
    }

    /** One hash of all that is in `seen` and `list`, as it is in these files. */
    digest(seen: Seen, list: string): string {
        const all = createHash('sha256').update(this.common());
        for (const file of Object.keys(seen.modules).sort()) {
            const made = this.module(file);
            all.update(`\n${file} ${made?.top}`);
            for (const name of seen.modules[file]!) all.update(` ${made?.of.get(name)}`);
        }
        for (const what of [...seen.paths].sort()) all.update(`\n${what} ${this.look(what)}`);
        return all.update(`\n${list} ${this.list(list)}`).digest('hex');
    }
}

const listFile = (dir: string, name: string): string => join(dir, 'lists', `${name}.json`);

const fileOf = (dir: string, test: string): string => join(dir, 'passes', `${test.replaceAll('/', '__')}.json`);

const passesOf = (dir: string, test: string): Pass[] => {
    try {
        return JSON.parse(readFileSync(fileOf(dir, test), 'utf8')) as Pass[];
    } catch {
        return [];
    }
};

const isContent = (path: string): boolean => /^\w+ server\/content\//.test(path);

/** Keeps that `test` passed on these files, having seen `seen`. */
export function keepPass(files: Files, test: string, at: string, seen: Seen): void {
    if (seen.unknown !== undefined) return;
    const content = seen.paths.filter(isContent).sort();
    const list = hashOf(...content);
    if (!existsSync(listFile(files.dir, list))) writeWhole(listFile(files.dir, list), content, 0);
    const own = { modules: seen.modules, paths: seen.paths.filter(p => !isContent(p)) };
    const digest = files.digest(own, list);
    const rest = passesOf(files.dir, test).filter(p => p.digest !== digest);
    writeWhole(fileOf(files.dir, test), [{ at, seen: own, list, digest }, ...rest].slice(0, PASSES), 0);
}

/** When `test` passed with all that it depends on as it is in these files; undefined when it must run. */
export const passedAt = (files: Files, test: string): string | undefined =>
    passesOf(files.dir, test).find(p => files.digest(p.seen, p.list) === p.digest)?.at;

/** Of the kept passes a check would use, those it runs again all the same, about `seconds` of them; `random` as Math.random. */
export function sampleOf(
    passed: readonly string[],
    secondsOf: (test: string) => number,
    random: () => number,
    seconds = 20,
): string[] {
    const left = [...passed];
    const out: string[] = [];
    for (let spent = 0; left.length;) {
        const [test] = left.splice(Math.floor(random() * left.length), 1) as [string];
        // at least one whatever it takes
        if (out.length && spent + secondsOf(test) > seconds) break;
        out.push(test);
        spent += secondsOf(test);
    }
    return out;
}

const wrongFile = (dir: string): string => join(dir, 'WRONG');
/** What a sample found: a kept pass of a test that fails. No pass is used as long as this is there. */
export const wrongPass = (dir: string): string | undefined =>
    existsSync(wrongFile(dir)) ? readFileSync(wrongFile(dir), 'utf8').trim() : undefined;
export const reportWrong = (dir: string, text: string): void => {
    mkdirSync(dir, { recursive: true });
    appendFileSync(wrongFile(dir), `${text}\n`);
};

const WEEK_MS = 7 * 24 * 3600_000;
/** Marked modules nobody made or asked for in a week go. */
export function prune(dir: string, now: number): void {
    const modules = join(dir, 'modules');
    const last = join(dir, 'pruned');
    if (!existsSync(modules) || now - (statSync(last, { throwIfNoEntry: false })?.mtimeMs ?? 0) < WEEK_MS / 7) return;
    writeFileSync(last, '');
    utimesSync(last, now / 1000, now / 1000);
    for (const name of readdirSync(modules)) {
        const at = join(modules, name);
        if (now - (statSync(at, { throwIfNoEntry: false })?.mtimeMs ?? now) > WEEK_MS) rmSync(at, { force: true });
    }
}
