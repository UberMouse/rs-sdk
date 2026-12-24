// Loaded before a test file (`bun test --preload`), it notes what the file's tests depend on, for tools/lib/kept.ts: which
// functions of this repository they enter (each module gets a mark at the start of every function as it loads), and which
// files, folders and paths they look at (node:fs and Bun's own calls are wrapped). At the end RS_TRACE_OUT gets it.
import { afterAll, mock } from 'bun:test';
import { plugin } from 'bun';
import * as fs from 'node:fs';
import * as promises from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { moduleFor, type Seen } from './marks';

const ROOT = process.env.RS_TRACE_ROOT!;
const OUT = process.env.RS_TRACE_OUT!;
const DIR = process.env.RS_TRACE_DIR!;
// before anything is wrapped
const { readFileSync, writeFileSync } = fs;

const paths = new Set<string>();
let unknown: string | undefined;

/** Outside the checkout: what a test made itself, and the machine's own. */
const OTHERS = /^\/(tmp|proc|sys|dev|nix|etc|run|usr|bin)(\/|$)/;
/** The lockfile answers for them. */
const PACKAGES = /(^|\/)node_modules(\/|$)/;

function note(how: 'file' | 'there' | 'list' | 'tree' | 'glob', given: unknown, pattern = ''): void {
    if (typeof given === 'number' || given === undefined) return;
    const path = resolve(given instanceof URL ? fileURLToPath(given) : String(given));
    const own = relative(ROOT, path);
    const outside = own.startsWith('..') || isAbsolute(own);
    if (PACKAGES.test(path) || path === OUT || path.startsWith(DIR) || (outside && OTHERS.test(path))) return;
    if (own === '.git' || own.startsWith('.git/')) unknown ??= 'reads .git';
    paths.add(`${how} ${outside ? path : own}${pattern && `\0${pattern}`}`);
}

const hits = new Map<string, number[]>();
const names = new Map<string, string[]>();
(globalThis as Record<string, unknown>).rsTrace = (file: string): number[] => {
    let of = hits.get(file);
    if (!of) hits.set(file, (of = []));
    return of;
};

plugin({
    name: 'test-trace',
    setup(build) {
        build.onLoad({ filter: /^(?!.*\/node_modules\/).*\.(ts|tsx|json)$/ }, ({ path }) => {
            const contents = readFileSync(path, 'utf8');
            if (path.endsWith('.json')) {
                note('file', path);
                // bun's own json loader fails when a plugin hands it the text
                const value = JSON.parse(contents) as unknown;
                const named = typeof value === 'object' && !Array.isArray(value) ? value : {};
                return { exports: { ...named, default: value }, loader: 'object' };
            }
            const file = relative(ROOT, path);
            const loader = path.slice(path.lastIndexOf('.') + 1) as 'ts';
            // the test file itself, what is no TypeScript, and what does the marking, count whole
            if (
                file.startsWith('..') ||
                loader !== 'ts' ||
                /\.test\.ts$|^conductor\/tools\/lib\/(functions|marks)\.ts$/.test(file)
            ) {
                note('file', path);
                return { contents, loader };
            }
            const made = moduleFor(DIR, file, contents);
            names.set(file, made.names);
            return { contents: made.code, loader };
        });
    },
});

const WRITES =
    /^(write|append|mkdir|mkdtemp|rm|unlink|chmod|chown|utimes|ftruncate|truncate|close|fsync|fstat|futimes|watch|unwatch)/;
const howOf = (name: string): 'file' | 'there' | 'list' =>
    /^(readdir|opendir)/.test(name) ? 'list' : /^(exists|access|realpath)/.test(name) ? 'there' : 'file';

type Any = (...args: unknown[]) => unknown;
function wrapped(module: object): Record<string, unknown> {
    const out: Record<string, unknown> = { ...module };
    for (const [name, f] of Object.entries(out)) {
        if (typeof f !== 'function' || /^[A-Z_]/.test(name) || WRITES.test(name)) continue;
        const how = howOf(name);
        const real = f as Any;
        const wrap = function (this: unknown, ...args: unknown[]): unknown {
            const options = args[1] as { recursive?: boolean } | undefined;
            note(how === 'list' && options?.recursive ? 'tree' : how, args[0]);
            return real.apply(this, args);
        };
        out[name] = Object.assign(wrap, f);
    }
    return out;
}
const later = wrapped(promises);
later.default = later;
const now = wrapped(fs);
now.promises = later;
now.default = now;
for (const name of ['node:fs', 'fs']) void mock.module(name, () => now);
for (const name of ['node:fs/promises', 'fs/promises']) void mock.module(name, () => later);

const bun = Bun as unknown as Record<string, unknown>;
for (const name of ['file', 'mmap']) {
    const real = bun[name] as Any;
    bun[name] = (...args: unknown[]) => {
        note('file', args[0]);
        return real(...args);
    };
}
/** What git says of the game's content (wiki/world/content-hash.ts) is asked again later, as a file is read again. */
const isContentQuery = (args: unknown): args is string[] =>
    Array.isArray(args) && args[0] === 'git' && args.at(-2) === '--' && args.at(-1) === 'server/content';
/**
 * Which commit this is (conductor/lib/build.ts asks it as it loads, and with it every route test) is the one thing that
 * differs each time and that no test may turn on: it is answered here, always the same.
 */
const buildAnswer = (args: unknown, options: unknown): string | undefined => {
    if (!Array.isArray(args) || (options as { cwd?: unknown } | undefined)?.cwd !== ROOT) return undefined;
    const asked = args.join(' ');
    if (asked === 'git --no-optional-locks rev-parse --short=9 HEAD') return 'aaaaaaaaa';
    return asked.startsWith('git --no-optional-locks status --porcelain ') ? '' : undefined;
};
const env = new Proxy(process.env, {
    get(real, name) {
        if (typeof name === 'string') paths.add(`env ${name}`);
        return Reflect.get(real, name) as unknown;
    },
    has(real, name) {
        if (typeof name === 'string') paths.add(`env ${name}`);
        return Reflect.has(real, name);
    },
    ownKeys(real) {
        unknown ??= 'the whole environment';
        return Reflect.ownKeys(real);
    },
});
Object.defineProperty(process, 'env', { configurable: true, writable: true, value: env });
// node:child_process goes through these too
for (const name of ['spawn', 'spawnSync', 'build', '$']) {
    const real = bun[name] as Any;
    bun[name] = Object.assign((...args: unknown[]) => {
        const cmd = Array.isArray(args[0]) ? args[0] : (args[0] as { cmd?: unknown } | undefined)?.cmd;
        const build = name === 'spawnSync' ? buildAnswer(args[0], args[1]) : undefined;
        if (build !== undefined)
            return { success: true, exitCode: 0, stdout: Buffer.from(build), stderr: Buffer.alloc(0) };
        if (isContentQuery(cmd)) paths.add(`git ${cmd.slice(1).join('\0')}`);
        else unknown ??= `Bun.${name}`;
        return real(...args);
    }, real);
}
const RealGlob = Bun.Glob;
bun.Glob = class extends RealGlob {
    constructor(private readonly pattern: string) {
        super(pattern);
    }
    private seen(given?: string | Bun.GlobScanOptions): void {
        const { cwd = '.', ...rest } = typeof given === 'string' ? { cwd: given } : (given ?? {});
        if (Object.keys(rest).length) unknown ??= 'Bun.Glob with options';
        note('glob', cwd, this.pattern);
    }
    override scan(...args: Parameters<Bun.Glob['scan']>) {
        this.seen(args[0]);
        return super.scan(...args);
    }
    override scanSync(...args: Parameters<Bun.Glob['scanSync']>) {
        this.seen(args[0]);
        return super.scanSync(...args);
    }
};
globalThis.Worker = class extends Worker {
    constructor(...args: ConstructorParameters<typeof Worker>) {
        unknown ??= 'a worker';
        super(...args);
    }
};

afterAll(() => {
    const seen: Seen = {
        modules: Object.fromEntries([...names].map(([file, of]) => [file, of.filter((_, i) => hits.get(file)?.[i])])),
        paths: [...paths],
        ...(unknown !== undefined && { unknown }),
    };
    writeFileSync(join(OUT), JSON.stringify(seen));
});
